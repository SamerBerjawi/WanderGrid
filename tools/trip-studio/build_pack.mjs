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
// The building itself is backend_files/tripStudio/packBuildCore.mjs, shared with the in-app pack builder (WG-29).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPack } from '../../backend_files/tripStudio/packBuildCore.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const country = process.argv[2] || 'japan';
const checkOnly = process.argv.includes('--check');
const dir = path.join(here, country);
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));

const optional = (f) => (fs.existsSync(path.join(dir, f)) ? read(f) : undefined);
const packJson = read('pack.json');
const meta = packJson;
const { json, result, droppedImages } = buildPack({
    packJson,
    curated: read('curated.json'),
    seasons: read('seasons.json'),
    picks: optional('picks.json'),
    wikidata: read('snapshot/wikidata.json'),
    climate: read('snapshot/climate.json'),
    hours: optional('snapshot/osm_hours.json'),
});
for (const f of droppedImages) console.warn(`image left out: ${f}`);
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
