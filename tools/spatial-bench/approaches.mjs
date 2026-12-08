// The approaches under test (WG-02). Stock Postgres 15 holds one table with every candidate index; PostGIS holds
// its own. Each approach answers the same questions; candidates from an index are always checked exactly (in SQL or
// here), so every approach must return exactly the reference answer.
import { getHexagonEdgeLengthAvg, gridDisk, latLngToCell } from 'h3-js';
import { R, boxesAround, haversineM, pointLineM } from './geo.mjs';

const HAV = (lat, lon) => `2*${R}*asin(least(1, sqrt(power(sin(radians(lat - ${lat})/2),2) + cos(radians(${lat}))*cos(radians(lat))*power(sin(radians(lon - ${lon})/2),2))))`;
const H3_RES = [9, 7, 5, 3];
const big = h => BigInt('0x' + h).toString();

/** H3 cells within `r` of a point at a resolution that keeps the disk small; null means "no useful filter". */
export const h3Cover = (lat, lon, r, maxK = 40) => {
    for (const res of H3_RES) {
        const edge = getHexagonEdgeLengthAvg(res, 'm');
        const k = Math.ceil((r + 3 * edge) / (Math.sqrt(3) * 0.65 * edge)) + 1;
        if (k <= maxK) return { res, cells: gridDisk(latLngToCell(lat, lon, res), k).map(big) };
    }
    return null;
};

/** Viewport as one or two boxes inside [-180, 180]. */
const viewportBoxes = v => (v.w <= v.e ? [v] : [{ ...v, e: 180 }, { ...v, w: -180 }]);

/** Merge per-vertex boxes into one box per chunk of vertices where none crosses 180°. */
const corridorBoxes = (line, reach, chunk = 5) => {
    const out = [];
    for (let i = 0; i < line.length; i += chunk) {
        const boxes = line.slice(i, i + chunk + 1).flatMap(([la, lo]) => boxesAround(la, lo, reach));
        if (boxes.length === Math.min(chunk + 1, line.length - i)) {
            out.push({ s: Math.min(...boxes.map(b => b.s)), n: Math.max(...boxes.map(b => b.n)), w: Math.min(...boxes.map(b => b.w)), e: Math.max(...boxes.map(b => b.e)) });
        } else out.push(...boxes);
    }
    return out;
};

const corridorDiscs = (line, reach, chunk = 5) => {
    const out = [];
    for (let i = 0; i < line.length; i += chunk) {
        const part = line.slice(i, i + chunk + 1), c = part[Math.floor(part.length / 2)];
        out.push({ lat: c[0], lon: c[1], r: Math.max(...part.map(p => haversineM(c[0], c[1], p[0], p[1]))) + reach });
    }
    return out;
};

const exactCorridor = (rows, line, buffer) => {
    const seen = new Set(), ids = [];
    for (const r of rows) if (!seen.has(r.id)) { seen.add(r.id); if (pointLineM(r.lat, r.lon, line) <= buffer) ids.push(r.id); }
    return ids;
};

const boxArrays = boxes => [boxes.map(b => b.s), boxes.map(b => b.n), boxes.map(b => b.w), boxes.map(b => b.e)];

/** k nearest by asking for a growing radius until it holds k places. */
const expandingKnn = async (radiusRows, lat, lon, k) => {
    for (let r = 1000; ; r *= 4) {
        const rows = await radiusRows(lat, lon, Math.min(r, Math.PI * R));
        if (rows.length >= k || r >= Math.PI * R) {
            return rows.map(x => ({ id: x.id, d: haversineM(lat, lon, x.lat, x.lon) })).sort((a, b) => a.d - b.d || a.id - b.id).slice(0, k);
        }
    }
};

const ids = res => res.rows.map(r => r.id);

// ---------------------------------------------------------------- stock Postgres

export const stock = {
    async setup(db) {
        await db.query('DROP TABLE IF EXISTS places');
        await db.query('CREATE EXTENSION IF NOT EXISTS cube');
        await db.query('CREATE EXTENSION IF NOT EXISTS earthdistance');
        // earthdistance's sphere is 6,378,168 m by default; the documented way to change it is to redefine earth().
        await db.query(`CREATE OR REPLACE FUNCTION earth() RETURNS float8 LANGUAGE SQL IMMUTABLE PARALLEL SAFE AS 'SELECT ${R}::float8'`);
        await db.query(`CREATE TABLE places (id int PRIMARY KEY, name text NOT NULL, cat smallint NOT NULL,
            lat float8 NOT NULL, lon float8 NOT NULL, p point NOT NULL, h9 bigint, h7 bigint, h5 bigint, h3 bigint)`);
    },
    async load(db, P) {
        const t0 = performance.now();
        const cells = H3_RES.map(() => new Array(P.count));
        for (let i = 0; i < P.count; i++) H3_RES.forEach((res, j) => { cells[j][i] = big(latLngToCell(P.lat[i], P.lon[i], res)); });
        const h3Ms = performance.now() - t0;
        const t1 = performance.now();
        for (let s = 0; s < P.count; s += 20000) {
            const e = Math.min(P.count, s + 20000);
            await db.query(`INSERT INTO places (id, name, cat, lat, lon, p, h9, h7, h5, h3)
                SELECT id, name, cat, lat, lon, point(lon, lat), h9, h7, h5, h3 FROM unnest($1::int[], $2::text[], $3::smallint[],
                $4::float8[], $5::float8[], $6::bigint[], $7::bigint[], $8::bigint[], $9::bigint[]) AS t(id, name, cat, lat, lon, h9, h7, h5, h3)`,
            [Array.from(P.id.subarray(s, e)), P.name.slice(s, e), Array.from(P.cat.subarray(s, e)), Array.from(P.lat.subarray(s, e)),
                Array.from(P.lon.subarray(s, e)), ...cells.map(c => c.slice(s, e))]);
        }
        const insertMs = performance.now() - t1;
        const index = {};
        const build = async (name, sql) => { const t = performance.now(); await db.query(sql); index[name] = { ms: performance.now() - t, bytes: Number((await db.query(`SELECT pg_relation_size('${name}') AS b`)).rows[0].b) }; };
        await build('places_latlon', 'CREATE INDEX places_latlon ON places (lat, lon)');
        await build('places_point', 'CREATE INDEX places_point ON places USING gist (p)');
        await build('places_h9', 'CREATE INDEX places_h9 ON places (h9)');
        await build('places_h7', 'CREATE INDEX places_h7 ON places (h7)');
        await build('places_h5', 'CREATE INDEX places_h5 ON places (h5)');
        await build('places_h3', 'CREATE INDEX places_h3 ON places (h3)');
        await build('places_earth', 'CREATE INDEX places_earth ON places USING gist (ll_to_earth(lat, lon))');
        await db.query('VACUUM ANALYZE places');
        const table = Number((await db.query(`SELECT pg_table_size('places') AS b`)).rows[0].b);
        return { h3Ms, insertMs, index, tableBytes: table };
    },
};

const boxWhere = (boxes, col, from) => boxes.map((b, i) => col === 'p'
    ? `p <@ box(point($${from + 4 * i + 2}, $${from + 4 * i}), point($${from + 4 * i + 3}, $${from + 4 * i + 1}))`
    : `(lat BETWEEN $${from + 4 * i} AND $${from + 4 * i + 1} AND lon BETWEEN $${from + 4 * i + 2} AND $${from + 4 * i + 3})`).join(' OR ');
const boxParams = boxes => boxes.flatMap(b => [b.s, b.n, b.w, b.e]);

const makeBoxApproach = (key, label, col) => {
    const radiusRows = (db, cols) => async (lat, lon, r) => {
        const boxes = boxesAround(lat, lon, r);
        return (await db.query(`SELECT ${cols} FROM places WHERE (${boxWhere(boxes, col, 4)}) AND ${HAV('$1', '$2')} <= $3`, [lat, lon, r, ...boxParams(boxes)])).rows;
    };
    return {
        key, label, db: 'stock', indexes: [col === 'p' ? 'places_point' : 'places_latlon'],
        radius: (db, lat, lon, r) => radiusRows(db, 'id')(lat, lon, r).then(rows => rows.map(x => x.id)),
        knn: (db, lat, lon, k) => expandingKnn(radiusRows(db, 'id, lat, lon'), lat, lon, k),
        viewport: async (db, v) => { const b = viewportBoxes(v); return ids(await db.query(`SELECT id FROM places WHERE ${boxWhere(b, col, 1)}`, boxParams(b))); },
        corridor: async (db, line, buffer) => {
            const boxes = corridorBoxes(line, buffer + 1000);
            const join = col === 'p' ? 'p.p <@ box(point(b.w, b.s), point(b.e, b.n))' : 'p.lat BETWEEN b.s AND b.n AND p.lon BETWEEN b.w AND b.e';
            const rows = (await db.query(`SELECT p.id, p.lat, p.lon FROM unnest($1::float8[], $2::float8[], $3::float8[], $4::float8[]) AS b(s, n, w, e)
                JOIN places p ON ${join}`, boxArrays(boxes))).rows;
            return exactCorridor(rows, line, buffer);
        },
    };
};

export const A = makeBoxApproach('A', 'Plain: B-tree (lat, lon)', 'latlon');
export const A2 = makeBoxApproach('A2', 'Plain: built-in point + GiST', 'p');

const h3RadiusRows = (db, cols) => async (lat, lon, r) => {
    const cover = h3Cover(lat, lon, r);
    if (!cover) return (await db.query(`SELECT ${cols} FROM places WHERE ${HAV('$1', '$2')} <= $3`, [lat, lon, r])).rows;
    return (await db.query(`SELECT ${cols} FROM places WHERE h${cover.res} = ANY($4::bigint[]) AND ${HAV('$1', '$2')} <= $3`, [lat, lon, r, cover.cells])).rows;
};

export const B = {
    key: 'B', label: 'H3 cells (res 9/7/5/3) + B-tree', db: 'stock', indexes: ['places_h9', 'places_h7', 'places_h5', 'places_h3'],
    radius: (db, lat, lon, r) => h3RadiusRows(db, 'id')(lat, lon, r).then(rows => rows.map(x => x.id)),
    knn: (db, lat, lon, k) => expandingKnn(h3RadiusRows(db, 'id, lat, lon'), lat, lon, k),
    viewport: null,
    corridor: async (db, line, buffer) => {
        const cells = new Set();
        let res = 7;
        for (const [la, lo] of line) { const c = h3Cover(la, lo, buffer + 1000, 6); res = c.res; c.cells.forEach(x => cells.add(x)); }
        // Every vertex uses the same resolution because buffer + 1 km is the same for all of them.
        const rows = (await db.query(`SELECT id, lat, lon FROM places WHERE h${res} = ANY($1::bigint[])`, [[...cells]])).rows;
        return exactCorridor(rows, line, buffer);
    },
};

const earthRows = (db, cols) => async (lat, lon, r) => (await db.query(
    `SELECT ${cols} FROM places WHERE earth_box(ll_to_earth($1, $2), $3) @> ll_to_earth(lat, lon)
     AND earth_distance(ll_to_earth($1, $2), ll_to_earth(lat, lon)) <= $3`, [lat, lon, r])).rows;

export const C = {
    key: 'C', label: 'cube + earthdistance (stock contrib) + GiST', db: 'stock', indexes: ['places_earth'],
    radius: (db, lat, lon, r) => earthRows(db, 'id')(lat, lon, r).then(rows => rows.map(x => x.id)),
    knn: async (db, lat, lon, k) => (await db.query(
        `SELECT id, earth_distance(ll_to_earth($1, $2), ll_to_earth(lat, lon)) AS d FROM places
         ORDER BY ll_to_earth(lat, lon) <-> ll_to_earth($1, $2) LIMIT $3`, [lat, lon, k])).rows.map(x => ({ id: x.id, d: x.d })),
    viewport: null,
    corridor: async (db, line, buffer) => {
        const discs = corridorDiscs(line, buffer + 1000);
        const rows = (await db.query(`SELECT p.id, p.lat, p.lon FROM unnest($1::float8[], $2::float8[], $3::float8[]) AS c(lat, lon, r)
            JOIN places p ON earth_box(ll_to_earth(c.lat, c.lon), c.r) @> ll_to_earth(p.lat, p.lon)`,
        [discs.map(d => d.lat), discs.map(d => d.lon), discs.map(d => d.r)])).rows;
        return exactCorridor(rows, line, buffer);
    },
};

// ---------------------------------------------------------------- PostGIS

export const postgis = {
    async setup(db) {
        await db.query('CREATE EXTENSION IF NOT EXISTS postgis');
        await db.query('DROP TABLE IF EXISTS places');
        await db.query(`CREATE TABLE places (id int PRIMARY KEY, name text NOT NULL, cat smallint NOT NULL,
            geog geography(Point, 4326) NOT NULL, geom geometry(Point, 4326) NOT NULL)`);
    },
    async load(db, P) {
        const t1 = performance.now();
        for (let s = 0; s < P.count; s += 20000) {
            const e = Math.min(P.count, s + 20000);
            await db.query(`INSERT INTO places (id, name, cat, geog, geom)
                SELECT id, name, cat, ST_MakePoint(lon, lat)::geography, ST_SetSRID(ST_MakePoint(lon, lat), 4326)
                FROM unnest($1::int[], $2::text[], $3::smallint[], $4::float8[], $5::float8[]) AS t(id, name, cat, lat, lon)`,
            [Array.from(P.id.subarray(s, e)), P.name.slice(s, e), Array.from(P.cat.subarray(s, e)), Array.from(P.lat.subarray(s, e)), Array.from(P.lon.subarray(s, e))]);
        }
        const insertMs = performance.now() - t1;
        const index = {};
        const build = async (name, sql) => { const t = performance.now(); await db.query(sql); index[name] = { ms: performance.now() - t, bytes: Number((await db.query(`SELECT pg_relation_size('${name}') AS b`)).rows[0].b) }; };
        await build('places_geog', 'CREATE INDEX places_geog ON places USING gist (geog)');
        await build('places_geom', 'CREATE INDEX places_geom ON places USING gist (geom)');
        await db.query('VACUUM ANALYZE places');
        const table = Number((await db.query(`SELECT pg_table_size('places') AS b`)).rows[0].b);
        return { insertMs, index, tableBytes: table };
    },
};

const lineWkt = line => `LINESTRING(${line.map(([la, lo]) => `${lo} ${la}`).join(',')})`;

export const D = {
    key: 'D', label: 'PostGIS geography + GiST', db: 'postgis', indexes: ['places_geog', 'places_geom'],
    radius: async (db, lat, lon, r) => ids(await db.query(
        'SELECT id FROM places WHERE ST_DWithin(geog, ST_MakePoint($2, $1)::geography, $3, false)', [lat, lon, r])),
    knn: async (db, lat, lon, k) => (await db.query(
        `SELECT id, ST_Distance(geog, ST_MakePoint($2, $1)::geography, false) AS d FROM places
         ORDER BY geog <-> ST_MakePoint($2, $1)::geography LIMIT $3`, [lat, lon, k])).rows.map(x => ({ id: x.id, d: x.d })),
    // ST_Intersects, not a bare &&: the index compares float4 boxes, so && alone can return points just outside.
    viewport: async (db, v) => {
        const b = viewportBoxes(v);
        return ids(await db.query(`SELECT id FROM places WHERE ${b.map((_, i) => `ST_Intersects(geom, ST_MakeEnvelope($${4 * i + 3}, $${4 * i + 1}, $${4 * i + 4}, $${4 * i + 2}, 4326))`).join(' OR ')}`, boxParams(b)));
    },
    corridor: async (db, line, buffer) => ids(await db.query(
        'SELECT id FROM places WHERE ST_DWithin(geog, ST_GeogFromText($1), $2, false)', [lineWkt(line), buffer])),
};

/** PostGIS with the route cut into ~10 km pieces first, so the index sees small boxes instead of one long one. */
export const D2 = {
    key: 'D2', label: 'PostGIS, route split into 10 km pieces', db: 'postgis', indexes: ['places_geog'],
    radius: null, knn: null, viewport: null,
    corridor: async (db, line, buffer) => {
        const pieces = [];
        for (let i = 0; i < line.length - 1; i += 5) pieces.push(lineWkt(line.slice(i, i + 6)));
        return ids(await db.query(`SELECT DISTINCT p.id FROM unnest($1::text[]) AS w(wkt)
            JOIN places p ON ST_DWithin(p.geog, ST_GeogFromText(w.wkt), $2, false)`, [pieces, buffer]));
    },
};

/** PostGIS radius and nearest as named prepared statements: Postgres reuses the plan, which skips PostGIS's
 *  planning cost (about 2 ms per query here) once the generic plan kicks in. */
export const D3 = {
    key: 'D3', label: 'PostGIS, prepared statements', db: 'postgis', indexes: ['places_geog'],
    radius: async (db, lat, lon, r) => ids(await db.query({ name: 'd3_radius',
        text: 'SELECT id FROM places WHERE ST_DWithin(geog, ST_MakePoint($2, $1)::geography, $3, false)', values: [lat, lon, r] })),
    knn: async (db, lat, lon, k) => (await db.query({ name: 'd3_knn',
        text: `SELECT id, ST_Distance(geog, ST_MakePoint($2, $1)::geography, false) AS d FROM places
         ORDER BY geog <-> ST_MakePoint($2, $1)::geography LIMIT $3`, values: [lat, lon, k] })).rows.map(x => ({ id: x.id, d: x.d })),
    viewport: null, corridor: null,
};

export const APPROACHES = [A, A2, B, C, D, D2, D3];
