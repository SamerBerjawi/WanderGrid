// Q6, "which admin-1 region holds this point" (WG-02): PostGIS against plain JS point-in-polygon.
// Boundaries: geoBoundaries gbOpen ADM1 (CC BY 4.0, https://www.geoboundaries.org), downloaded at run time into a
// cache folder and never committed.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { geometryBBox, geometryContains, percentile, prng } from './geo.mjs';

export const COUNTRIES = ['BEL', 'FRA', 'JPN', 'USA'];
const url = iso => `https://media.githubusercontent.com/media/wmgeolab/geoBoundaries/main/releaseData/gbOpen/${iso}/ADM1/geoBoundaries-${iso}-ADM1.geojson`;

export const loadBoundaries = async dir => {
    mkdirSync(dir, { recursive: true });
    const features = [];
    for (const iso of COUNTRIES) {
        const file = join(dir, `${iso}-ADM1.geojson`);
        if (!existsSync(file)) {
            const res = await fetch(url(iso), { signal: AbortSignal.timeout(300000) });
            if (!res.ok) throw new Error(`geoBoundaries ${iso}: HTTP ${res.status}`);
            writeFileSync(file, Buffer.from(await res.arrayBuffer()));
        }
        const fc = JSON.parse(readFileSync(file, 'utf8'));
        fc.features.forEach((f, i) => features.push({ id: `${iso}-${i}`, country: iso, name: f.properties.shapeName, geometry: f.geometry, bbox: geometryBBox(f.geometry) }));
    }
    return features;
};

export const regionPoints = (features, count, seed = 11) => {
    const rnd = prng(seed), pts = [];
    for (let i = 0; i < count; i++) {
        const b = features[Math.floor(rnd() * features.length)].bbox;
        pts.push([b.s + rnd() * (b.n - b.s), b.w + rnd() * (b.e - b.w)]);
    }
    return pts;
};

const jsLookup = (features, lat, lon) => features.filter(f => lat >= f.bbox.s && lat <= f.bbox.n && lon >= f.bbox.w && lon <= f.bbox.e
    && geometryContains(f.geometry, lon, lat)).map(f => f.id).sort();

export const runRegions = async (db, features, points) => {
    const out = { features: features.length, vertices: 0, points: points.length };
    for (const f of features) {
        const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
        for (const rings of polys) for (const ring of rings) out.vertices += ring.length;
    }
    // JS: time the lookups; the heap the parsed polygons take is measured around loadBoundaries (run.mjs).
    const jsTimes = [], js = [];
    for (const [lat, lon] of points) { const t = performance.now(); js.push(jsLookup(features, lat, lon)); jsTimes.push(performance.now() - t); }
    out.js = { p50: percentile(jsTimes, 50), p95: percentile(jsTimes, 95) };

    await db.query('DROP TABLE IF EXISTS regions');
    await db.query('CREATE TABLE regions (id text PRIMARY KEY, country text, name text, geom geometry(MultiPolygon, 4326))');
    let t = performance.now();
    for (const f of features) {
        await db.query('INSERT INTO regions VALUES ($1, $2, $3, ST_Multi(ST_SetSRID(ST_GeomFromGeoJSON($4), 4326)))', [f.id, f.country, f.name, JSON.stringify(f.geometry)]);
    }
    out.postgis = { loadMs: performance.now() - t };
    out.postgis.invalid = Number((await db.query('SELECT count(*) AS n FROM regions WHERE NOT ST_IsValid(geom)')).rows[0].n);
    t = performance.now();
    await db.query('CREATE INDEX regions_geom ON regions USING gist (geom)');
    await db.query('ANALYZE regions');
    out.postgis.indexMs = performance.now() - t;
    out.postgis.tableBytes = Number((await db.query(`SELECT pg_total_relation_size('regions') AS b`)).rows[0].b);
    const pgTimes = [];
    let agree = 0, disagree = 0;
    for (let i = 0; i < points.length; i++) {
        const [lat, lon] = points[i];
        const t0 = performance.now();
        const ids = (await db.query('SELECT id FROM regions WHERE ST_Covers(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)) ORDER BY id', [lat, lon])).rows.map(r => r.id);
        pgTimes.push(performance.now() - t0);
        if (ids.join() === js[i].join()) agree++; else disagree++;
    }
    out.postgis.p50 = percentile(pgTimes, 50);
    out.postgis.p95 = percentile(pgTimes, 95);
    out.agree = agree; out.disagree = disagree;
    out.inside = js.filter(x => x.length).length;
    return out;
};
