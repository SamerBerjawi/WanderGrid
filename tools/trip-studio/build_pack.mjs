#!/usr/bin/env node
// Builds a destination pack (docs/TRIP_STUDIO.md §3) from a country folder: the editorial overlay (curated.json), the
// season windows (seasons.json) and the source snapshots (snapshot/*.json). Offline and deterministic: the same inputs
// give byte-identical output. The pack is validated with the same packCore.mjs the server installs with.
//
//   node tools/trip-studio/build_pack.mjs japan            → backend_files/tripStudio/packs/jp.json
//   node tools/trip-studio/build_pack.mjs lebanon          → backend_files/tripStudio/packs/lb.json
//   node tools/trip-studio/build_pack.mjs japan --check    → validate only
//
// Nothing here is specific to one country: pack.json's `build` block names the country code, time zone and the
// snapshot column that holds the local-language name; curated.json carries names that differ from Wikidata's label.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { validatePack, PACK_FORMAT, IMAGE_LICENSE } from '../../backend_files/tripStudio/packCore.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const country = process.argv[2] || 'japan';
const checkOnly = process.argv.includes('--check');
const dir = path.join(here, country);
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

const { build, ...meta } = read('pack.json');
if (!build || !/^[A-Z]{2}$/.test(build.countryCode || '') || !build.timezone) throw new Error('pack.json needs build.countryCode (ISO 3166-1 alpha-2) and build.timezone');
// The snapshot column with the local-language label ("ja", "ar"…); none means no local name.
const localOf = (r) => (build.localLabel ? r[build.localLabel] || null : null);
// Words dropped from the end of an English label when the curated entry gives no name (Japan: " Temple").
const dropSuffix = build.dropNameSuffix ? new RegExp(`${build.dropNameSuffix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`) : null;
const curated = read('curated.json');
const seasonsIn = read('seasons.json');
const wd = read('snapshot/wikidata.json');
const climateIn = read('snapshot/climate.json');
// Opening hours from OpenStreetMap (ODbL), by Wikidata id. Optional: without the file every place's hours stay unknown.
// Editor's picks: hand-picked article links by curated id (optional file).
const picksIn = fs.existsSync(path.join(dir, 'picks.json')) ? read('picks.json') : { destinations: {}, places: {} };
const picksOf = (table, id) => (picksIn[table] && picksIn[table][id] ? { picks: picksIn[table][id] } : {});
const hoursIn = fs.existsSync(path.join(dir, 'snapshot/osm_hours.json')) ? read('snapshot/osm_hours.json') : { retrieved: null, hours: {} };

const P = meta.id;
const pid = (...parts) => [P, ...parts].join(':');

// Snapshot rows by QID.
const rows = new Map(wd.rows.map(r => [r[0], Object.fromEntries(wd.fields.map((f, i) => [f, r[i]]))]));
const need = (qid, what) => {
    const r = rows.get(qid);
    if (!r) throw new Error(`${what}: ${qid} is not in the Wikidata snapshot`);
    return r;
};

const wikidataSource = (r, fields) => ({ id: 'wikidata', fields, ref: r.qid, revision: r.rev, retrieved: wd.retrieved, url: `https://www.wikidata.org/wiki/${r.qid}` });
// An image whose licence asks for a credit but whose author Commons does not state is left out (a placeholder shows).
const FREE_OF_CREDIT = /^(CC0|Public domain)$/i;
const droppedImages = [];
const imageOf = (r) => {
    if (!r.image) return null;
    // Only licences the pack format accepts (free licences met by a credit); others (GFDL, Free Art…) are left out.
    // The pack format refuses file names with path characters ("/", "\\", ".."), even when Commons allows them.
    if (/[/\\]|\.\./.test(r.image)) { droppedImages.push(`${r.image} (file name the pack format refuses)`); return null; }
    if (!IMAGE_LICENSE.test(r.license || '')) { droppedImages.push(`${r.image} (licence ${r.license || 'unknown'})`); return null; }
    if (!r.artist && !FREE_OF_CREDIT.test(r.license || '')) { droppedImages.push(`${r.image} (no author stated for its licence)`); return null; }
    return { file: r.image, author: r.artist || null, license: r.license, ratio: r.ratio ?? null };
};
const heritageOf = (r) => (r.heritage ? r.heritage.split(' ').map(q => wd.heritageLabels[q]).filter(Boolean) : []);
const linksOf = (r) => [
    ...(r.wikivoyage ? [{ label: 'Wikivoyage', url: `https://en.wikivoyage.org/wiki/${encodeURIComponent(r.wikivoyage.replace(/ /g, '_'))}` }] : []),
    ...(r.wikipedia ? [{ label: 'Wikipedia', url: `https://en.wikipedia.org/wiki/${encodeURIComponent(r.wikipedia.replace(/ /g, '_'))}` }] : []),
];
const sourcesFor = (r, { coords = true, image = true } = {}) => {
    const fields = ['name', 'localName', 'website', 'heritage', ...(coords && r.lat !== null ? ['lat', 'lon'] : [])];
    const list = [wikidataSource(r, fields)];
    if (image && r.image) list.push({ id: 'commons', fields: ['image'], ref: `File:${r.image}`, url: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(r.image.replace(/ /g, '_'))}`, retrieved: wd.retrieved });
    list.push({ id: 'wandergrid-editorial', fields: ['summary', 'categories', 'duration', 'priority', 'hiddenGem', 'setting', 'booking', 'suitability.notes'] });
    return list;
};
const range = (a, unit) => ({ min: a[0], typical: a[1], max: a[2], basis: 'editorial', ...(unit ? { unit } : {}) });
const suitability = (notes) => ({ stroller: 'unknown', wheelchair: 'unknown', minAge: null, notes: notes || [] });

// --- Destinations ---
const destinations = curated.destinations.map(d => {
    const r = need(d.qid, `destination ${d.id}`);
    return {
        id: pid(d.id),
        name: d.name || r.en,
        localName: localOf(r),
        countryCode: build.countryCode,
        region: d.region,
        timezone: build.timezone,
        lat: r.lat,
        lon: r.lon,
        kind: d.kind,
        stay: range(d.nights, 'nights'),
        dayTripFrom: (d.dayTripFrom || []).map(x => pid(x)),
        tags: d.tags,
        summary: d.summary,
        image: imageOf(r),
        wikidata: r.qid,
        website: r.web || null,
        links: linksOf(r),
        sources: sourcesFor(r),
        ...picksOf('destinations', d.id),
    };
});
const destIds = new Set(destinations.map(d => d.id));
for (const id of Object.keys(picksIn.destinations || {})) if (!curated.destinations.some(d => d.id === id)) throw new Error(`picks.json: unknown destination ${id}`);
for (const id of Object.keys(picksIn.places || {})) if (![...curated.activities, ...curated.experiences, ...curated.events].some(a => a.id === id)) throw new Error(`picks.json: unknown place ${id}`);

// --- Seasons ---
const SOURCE_URL = Object.fromEntries(meta.sources.map(s => [s.id, s.url]));
const seasons = seasonsIn.seasons.map(s => ({
    id: pid(s.id),
    kind: s.kind,
    label: s.label,
    destinationIds: s.dest.map(x => pid(x)),
    window: s.window,
    confidence: s.confidence,
    note: s.note,
    sources: [{ id: s.source, ref: s.ref, url: SOURCE_URL[s.source] || null }],
}));
const seasonIds = new Set(seasons.map(s => s.id));
const sid = (x) => { const id = pid(x); if (!seasonIds.has(id)) throw new Error(`unknown season ${x}`); return id; };

const osmSource = (h) => ({ id: 'osm', fields: ['openingHours'], ref: h.ref, url: `https://www.openstreetmap.org/${h.ref}`, retrieved: hoursIn.retrieved });

// --- Places ---
const places = [];
const placeFrom = (a, kind, extra = {}) => {
    const r = need(a.qid, `place ${a.id}`);
    const destId = pid(a.dest);
    if (!destIds.has(destId)) throw new Error(`place ${a.id}: unknown destination ${a.dest}`);
    // Concepts and events without a point of their own are not put on the map at their article's coordinates.
    const ownPoint = kind === 'site' && r.lat !== null;
    return {
        id: pid(a.dest, a.id),
        destinationId: destId,
        kind,
        parentId: null,
        concept: !!a.concept,
        name: a.name || (dropSuffix ? r.en.replace(dropSuffix, '') : r.en).replace(/^(\w)/, c => c.toUpperCase()),
        localName: localOf(r),
        categories: a.cats,
        summary: a.summary,
        lat: ownPoint ? r.lat : null,
        lon: ownPoint ? r.lon : null,
        duration: range(a.dur),
        setting: a.setting || null,
        priority: a.priority || 'standard',
        hiddenGem: a.priority === 'hidden-gem' ? { reason: a.gemReason, basis: 'editorial' } : null,
        booking: a.booking || null,
        // Only a site's own OSM object gives hours: an experience or an event at the same Wikidata item does not.
        openingHours: kind === 'site' && hoursIn.hours[r.qid] ? { osm: hoursIn.hours[r.qid].osm, source: 'osm' } : null,
        price: a.price || null,
        seasons: [],
        events: (a.events || []).map(sid),
        suitability: suitability(a.suitabilityNotes),
        heritage: heritageOf(r),
        website: r.web || null,
        image: imageOf(r),
        wikidata: r.qid,
        links: linksOf(r),
        sources: [...sourcesFor(r, { coords: ownPoint }), ...(kind === 'site' && hoursIn.hours[r.qid] ? [osmSource(hoursIn.hours[r.qid])] : [])],
        ...picksOf('places', a.id),
        ...extra,
    };
};
for (const a of curated.activities) places.push(placeFrom(a, a.kind === 'experience' ? 'experience' : 'site'));
for (const e of curated.experiences) places.push(placeFrom({ ...e, priority: e.priority || 'standard' }, 'experience'));
for (const e of curated.events) {
    const p = placeFrom(e, 'event');
    p.seasons = [sid(e.season)];
    places.push(p);
}
const byLocal = new Map(curated.activities.map(a => [a.id, a]));
for (const v of curated.variants) {
    const parent = byLocal.get(v.of);
    if (!parent) throw new Error(`variant ${v.id}: unknown site ${v.of}`);
    const parentPlace = places.find(p => p.id === pid(parent.dest, parent.id));
    const season = seasons.find(s => s.id === sid(v.season));
    places.push({
        ...parentPlace,
        id: pid(parent.dest, v.id),
        kind: 'variant',
        parentId: parentPlace.id,
        name: `${season.label.replace(/ in .*$/, '')} at ${parentPlace.name}`,
        categories: [...new Set([...v.cats, ...parentPlace.categories.filter(c => c !== 'iconic')])],
        summary: v.summary,
        duration: range(v.dur),
        priority: 'highlight',
        hiddenGem: null,
        seasons: [season.id],
        events: [],
        sources: [...parentPlace.sources.filter(s => s.id !== 'wandergrid-editorial'), { id: 'wandergrid-editorial', fields: ['summary', 'categories', 'duration'] }],
    });
}

// --- Climate normals ---
const climate = Object.entries(climateIn.destinations).map(([key, c]) => ({
    destinationId: pid(key),
    period: climateIn.period,
    kind: 'reanalysis-normal',
    grid: { lat: c.lat, lon: c.lon, elevation: c.elev },
    months: c.months.map(m => ({ tmax: m[0], tmin: m[1], precip: m[2], wetDays: m[3], daylightH: m[4] })),
    sources: [{ id: 'open-meteo', ref: `ERA5 via Open-Meteo historical API, ${climateIn.period}, grid ${c.lat}, ${c.lon}`, retrieved: c.retrieved || climateIn.retrieved }],
}));

places.sort((a, b) => (a.id < b.id ? -1 : 1));
destinations.sort((a, b) => (a.id < b.id ? -1 : 1));
seasons.sort((a, b) => (a.id < b.id ? -1 : 1));
climate.sort((a, b) => (a.destinationId < b.destinationId ? -1 : 1));

const doc = {
    format: PACK_FORMAT,
    schema_version: '1.0.0',
    pack: { ...meta, builtAt: meta.version.replace(/\./g, '-').slice(0, 10) },
    destinations,
    places,
    seasons,
    climate,
};
const json = `${JSON.stringify(doc, null, 1)}\n`;
for (const f of [...new Set(droppedImages)]) console.warn(`image left out: ${f}`);
const result = validatePack(doc, { byteLength: Buffer.byteLength(json) });
for (const w of result.warnings) console.warn(`warning: ${w}`);
if (!result.ok) {
    for (const e of result.errors) console.error(`error: ${e}`);
    process.exit(1);
}
console.log(`${meta.id} ${meta.version}: ${JSON.stringify(result.counts)}, ${(Buffer.byteLength(json) / 1024).toFixed(0)} kB`);
if (!checkOnly) {
    const out = path.join(here, '..', '..', 'backend_files', 'tripStudio', 'packs', `${meta.id}.json`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, json);
    console.log(`wrote ${path.relative(process.cwd(), out)}`);
}
