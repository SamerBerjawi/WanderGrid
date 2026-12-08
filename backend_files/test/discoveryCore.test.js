// Discovery core (WG-06, D-21): reading OSM and Wikipedia answers, merging one place seen by several sources, ranking
// with reasons, and never inventing a tier. Every place, id and answer here is made up.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../discovery/discoveryCore.mjs');

const OVERPASS = {
    elements: [
        { type: 'node', id: 101, lat: 10.0005, lon: 20.0005, tags: { tourism: 'museum', name: 'Made-up Tile Museum', 'name:en': 'Tile Museum', wikidata: 'Q900001', opening_hours: 'Tu-Su 10:00-18:00' } },
        { type: 'way', id: 202, center: { lat: 10.002, lon: 20.002 }, tags: { leisure: 'park', name: 'Imaginary Park' } },
        { type: 'node', id: 303, lat: 10.003, lon: 20.003, tags: { amenity: 'place_of_worship', name: 'Plain Chapel' } },
        { type: 'node', id: 304, lat: 10.003, lon: 20.003, tags: { amenity: 'place_of_worship', name: 'Old Abbey', wikidata: 'Q900004' } },
        { type: 'node', id: 404, lat: 10.004, lon: 20.004, tags: { tourism: 'museum' } },
        { type: 'node', id: 505, tags: { tourism: 'museum', name: 'No position' } },
        { type: 'node', id: 606, lat: 10.006, lon: 20.006, tags: { shop: 'bakery', name: 'Bread' } },
    ],
};

test('Overpass: named things to see, with their category and id; the rest is dropped', async () => {
    const { readOverpassPois, overpassAroundQuery } = await load();
    const pois = readOverpassPois(OVERPASS, 'en');
    assert.deepEqual(pois.map(p => [p.sourceId, p.name, p.category]), [
        ['node/101', 'Tile Museum', 'museum'], ['way/202', 'Imaginary Park', 'nature'], ['node/304', 'Old Abbey', 'sight'],
    ]);
    assert.equal(pois[0].wikidata, 'Q900001');
    assert.equal(pois[0].facts.openingHours, 'Tu-Su 10:00-18:00');
    assert.equal(pois[0].url, 'https://www.openstreetmap.org/node/101');
    assert.deepEqual(readOverpassPois(null), []);
    const q = overpassAroundQuery(10, 20, 1000);
    assert.match(q, /around:1000,10\.000000,20\.000000/);
    assert.match(q, /\["amenity"~"\^\(theatre\|place_of_worship\|marketplace\)\$"\]\["name"\]\["wikidata"\]/);
});

test('Wikipedia: titles, positions and Wikidata ids only', async () => {
    const { readWikipediaGeo, wikipediaGeoRequest } = await load();
    const body = { query: { pages: [
        { pageid: 1, title: 'Tile Museum (Made-up)', coordinates: [{ lat: 10.0006, lon: 20.0004 }], pageprops: { wikibase_item: 'Q900001' } },
        { pageid: 2, title: 'No coordinates' },
        { pageid: 3, title: 'Imaginary Bridge', coordinates: [{ lat: 10.01, lon: 20.01 }] },
    ] } };
    const pois = readWikipediaGeo(body, 'en');
    assert.deepEqual(pois.map(p => [p.sourceId, p.wikidata]), [['en:Tile Museum (Made-up)', 'Q900001'], ['en:Imaginary Bridge', null]]);
    assert.equal(pois[0].url, 'https://en.wikipedia.org/wiki/Tile_Museum%20(Made-up)'.replace('%20', '_'));
    const req = wikipediaGeoRequest(10, 20, 50000, 'xx-evil');
    assert.equal(req.lang, 'en');
    assert.match(req.url, /ggsradius=10000/, 'Wikipedia caps the radius at 10 km');
});

test('merge: one place from library, pack, OSM and Wikipedia becomes one result with every source and its reasons', async () => {
    const { mergeDiscovery, packPoi, libraryPoi, readOverpassPois, readWikipediaGeo } = await load();
    const lib = libraryPoi({ id: 'place-aaaaaaaa-0001', name: 'Tile Museum', lat: 10.0005, lon: 20.0005, category: 'museum', refs: [{ provider: 'wikidata', externalId: 'Q900001' }] });
    const pack = packPoi({ id: 'zz:town:tile-museum', name: 'Tile Museum', lat: 10.0004, lon: 20.0006, categories: ['museums-art'], priority: 'highlight', wikidata: 'Q900001', summary: 'Blue tiles.', duration: { typical: 90 } });
    const gem = packPoi({ id: 'zz:town:quiet-garden', name: 'Quiet Garden', lat: 10.008, lon: 20.008, categories: ['parks-gardens'], priority: 'hidden-gem', hiddenGem: { reason: 'A walled garden behind the library.' } });
    const osm = readOverpassPois(OVERPASS);
    const wp = readWikipediaGeo({ query: { pages: [{ title: 'Tile Museum (Made-up)', coordinates: [{ lat: 10.0006, lon: 20.0004 }], pageprops: { wikibase_item: 'Q900001' } }] } });
    const results = mergeDiscovery([[lib], [pack, gem], osm, wp], { lat: 10, lon: 20, saved: new Set(['place-aaaaaaaa-0001']) });
    const tile = results[0];
    assert.equal(tile.name, 'Tile Museum', 'the library name wins');
    assert.deepEqual(tile.sources.map(s => s.source), ['library', 'packs', 'osm', 'wikipedia']);
    assert.equal(tile.placeId, 'place-aaaaaaaa-0001');
    assert.equal(tile.saved, true);
    assert.equal(tile.tier, 'highlight');
    assert.equal(tile.facts.summary, 'Blue tiles.');
    assert.equal(tile.facts.openingHours, 'Tu-Su 10:00-18:00', 'kept as the OSM fact it is');
    assert.deepEqual(tile.why.slice(0, 4), ["The ZZ pack's editors rate it a highlight", 'In your saved places', 'Found by 4 sources', 'Has a Wikipedia article']);
    const garden = results.find(r => r.name === 'Quiet Garden');
    assert.equal(garden.tier, 'hidden-gem');
    assert.equal(garden.facts.hiddenGemReason, 'A walled garden behind the library.');
    // Without an editor, no tier: an OSM park stays unrated.
    assert.equal(results.find(r => r.name === 'Imaginary Park').tier, null);
    assert.equal(results.length, 4);
    // Distinct ids from one provider are never merged even when close and alike.
    const two = mergeDiscovery([[
        { source: 'osm', sourceId: 'node/1', name: 'Twin Tower', lat: 10, lon: 20, category: 'sight', wikidata: null, facts: {}, url: null },
        { source: 'osm', sourceId: 'node/2', name: 'Twin Tower', lat: 10.0001, lon: 20, category: 'sight', wikidata: null, facts: {}, url: null },
    ]], { lat: 10, lon: 20 });
    assert.equal(two.length, 2);
});

test('categories filter; Wikipedia-only results (no category) stay', async () => {
    const { mergeDiscovery, readOverpassPois, readWikipediaGeo } = await load();
    const wp = readWikipediaGeo({ query: { pages: [{ title: 'Imaginary Bridge', coordinates: [{ lat: 10.01, lon: 20.01 }] }] } });
    const r = mergeDiscovery([readOverpassPois(OVERPASS), wp], { lat: 10, lon: 20, categories: ['museum'] });
    assert.deepEqual(r.map(x => x.name).sort(), ['Imaginary Bridge', 'Tile Museum']);
});

test('a result becomes a library place with its ids and provenance, nothing more', async () => {
    const { mergeDiscovery, readOverpassPois, resultToPlace } = await load();
    const [museum] = mergeDiscovery([readOverpassPois(OVERPASS)], { lat: 10, lon: 20, categories: ['museum'] });
    const place = resultToPlace(museum, '2026-12-08T12:00:00.000Z');
    assert.deepEqual(place, {
        name: 'Tile Museum', lat: 10.0005, lon: 20.0005, category: 'museum',
        refs: [{ provider: 'wikidata', externalId: 'Q900001' }, { provider: 'osm', externalId: 'node/101' }],
        capture: { kind: 'discovery', at: '2026-12-08T12:00:00.000Z' },
    });
});

test('query checks', async () => {
    const { discoveryQueryProblem } = await load();
    assert.equal(discoveryQueryProblem({ lat: 10, lon: 20, r: 1000 }), null);
    assert.match(discoveryQueryProblem({ lat: 91, lon: 20, r: 1000 }), /lat and lon/);
    assert.match(discoveryQueryProblem({ lat: 10, lon: 20, r: 10 }), /r must be/);
    assert.match(discoveryQueryProblem({ lat: 10, lon: 20, r: 60000 }), /r must be/);
});

/* ------------------------------------------------------------ WG-07 areas ------------------------------------------------------------ */

test('readArea checks boxes, routes and profiles; lines come in [lon, lat] and leave as [lat, lon]', async () => {
    const c = await load();
    assert.equal(c.readArea({ kind: 'box', s: 50.8, n: 50.9, w: 4.3, e: 4.4 }).area.kind, 'box');
    assert.match(c.readArea({ kind: 'box', s: 50, n: 49, w: 4, e: 5 }).problem, /s < n/);
    assert.match(c.readArea({ kind: 'box', s: 40, n: 50, w: 0, e: 10 }).problem, /too large/);
    const across = c.readArea({ kind: 'box', s: -17, n: -16.9, w: 179.95, e: -179.95 });
    assert.ok(across.area, 'a box over 180° is fine');
    assert.ok(c.boxContains(across.area, -16.95, 179.99) && c.boxContains(across.area, -16.95, -179.99) && !c.boxContains(across.area, -16.95, 0));
    const r = c.readArea({ kind: 'route', line: [[4.35, 50.85], [4.35, 50.85], [4.40, 50.90]], bufferM: 1000, profile: 'car' });
    assert.deepEqual(r.area.line, [[50.85, 4.35], [50.90, 4.40]], 'repeated point dropped, order swapped');
    assert.equal(r.area.profile, 'car');
    assert.ok(Math.abs(r.area.lengthM - 6560) < 50, String(r.area.lengthM));
    assert.match(c.readArea({ kind: 'route', line: [[0, 0], [1, 1]], bufferM: 50 }).problem, /bufferM/);
    assert.match(c.readArea({ kind: 'route', line: [[0, 0], [1, 1]], profile: 'plane' }).problem, /profile/);
    assert.match(c.readArea({ kind: 'route', line: [[0, 0], [40, 0]] }).problem, /too long/);
    assert.match(c.readArea({ kind: 'route', line: [[0, 100], [1, 1]] }).problem, /\[lon, lat\]/);
    assert.match(c.readArea({ kind: 'circle' }).problem, /kind/);
    const long = Array.from({ length: 5000 }, (_, i) => [i / 5000, 0]);
    assert.equal(c.readArea({ kind: 'route', line: long }).area.line.length, c.AREA_LIMITS.routePoints);
});

test('lineLocate and lineBoxes are spherical, including over 180° and far north', async () => {
    const c = await load();
    // A line across the antimeridian at Fiji; a place just east of 180°.
    const fiji = [[-16.8, 179.8], [-16.8, -179.8]];
    const at = c.lineLocate(-16.81, -179.95, fiji);
    assert.ok(at.offsetM > 1000 && at.offsetM < 1200, String(at.offsetM));
    assert.ok(at.alongM > 26000 && at.alongM < 28000, String(at.alongM), 'measured across 180°, not around the world');
    const boxes = c.lineBoxes(fiji, 2000);
    assert.equal(boxes.length, 2, 'split at 180°');
    assert.ok(boxes.some(b => b.w <= 179.9 && b.e === 180) && boxes.some(b => b.w === -180 && b.e >= -179.9));
    // Far north: a degree of longitude is short, so the boxes widen in longitude.
    const north = c.lineBoxes([[78.2, 15.6], [78.3, 15.7]], 5000)[0];
    assert.ok(north.e - north.w > 0.4, JSON.stringify(north));
    // Many points stay within the box limit.
    const many = Array.from({ length: 2000 }, (_, i) => [45, 5 + i / 1000]);
    assert.ok(c.lineBoxes(many, 1000).length <= c.AREA_LIMITS.maxBoxes);
});

test('detour anchors sit on the route around the place; readDetour keeps unknown unknown', async () => {
    const c = await load();
    const line = [[50, 4], [50, 5]];
    const L = c.lineLengthM(line);
    const { a, b } = c.detourAnchors(line, L, L / 2, 1000);
    assert.ok(Math.abs(a[1] - (4.5 - 5000 / L)) < 0.01 && Math.abs(b[1] - (4.5 + 5000 / L)) < 0.01, JSON.stringify({ a, b }));
    const end = c.detourAnchors(line, L, 0, 4000);
    assert.deepEqual(end.a, [50, 4], 'clamped to the start');
    const ok = (km, min) => ({ status: 'ok', distanceKm: km, durationMin: min, attribution: 'routing' });
    assert.deepEqual(c.readDetour(ok(10, 9), ok(14.26, 15)), { status: 'ok', extraKm: 4.3, extraMin: 6, attribution: 'routing' });
    assert.deepEqual(c.readDetour(ok(10, 9), { status: 'pending' }), { status: 'pending' });
    assert.deepEqual(c.readDetour(ok(10, 9), { status: 'none', reason: 'no_route' }), { status: 'none', reason: 'no_route' });
    assert.equal(c.readDetour(undefined, ok(1, 1)).status, 'error');
    assert.deepEqual(c.readRouted(ok(1.2, 15)), { status: 'ok', km: 1.2, min: 15, attribution: 'routing' });
});

test('the Overpass query along a route is a linestring around, thinned to the live limit', async () => {
    const c = await load();
    const line = Array.from({ length: 500 }, (_, i) => [45 + i / 1000, 5]);
    const q = c.overpassLineQuery(line, 2000);
    const around = q.match(/around:2000,([^)]*)\)/)[1].split(',');
    assert.equal(around.length, c.AREA_LIMITS.livePoints * 2);
    assert.equal(around[0], '45.00000');
    assert.equal(around[around.length - 2], '45.49900', 'the end is kept');
});

test('OSM notability: Wikidata, Wikipedia, website, hours and photo add points, capped below a pack rating; words say which', async () => {
    const c = await load();
    assert.deepEqual(c.osmNotability({}), { points: 0, signals: [] });
    assert.deepEqual(c.osmNotability({ wikidata: 'Q1', website: 'https://x.example/' }), { points: 12, signals: ['wikidata', 'website'] });
    assert.equal(c.osmNotability({ wikidata: 'nope', wikipedia: 'Some title', url: 'https://x.example/' }).points, c.OSM_NOTABILITY.website, 'a bad Wikidata id and a Wikipedia tag without a language do not count');
    const all = c.osmNotability({ wikidata: 'Q1', wikipedia: 'en:Made-up Hall', website: 'https://x.example/', opening_hours: 'Mo-Su 09:00-17:00', image: 'https://img.example/a.jpg' });
    assert.equal(all.points, c.OSM_NOTABILITY.cap);
    assert.ok(all.points < 25, 'below a hidden gem or better from a pack');

    // Two made-up viewpoints the same distance away: the one mappers say more about ranks first, and says why.
    const body = { elements: [
        { type: 'node', id: 1, lat: 50.001, lon: 4.0, tags: { tourism: 'viewpoint', name: 'Bare Lookout' } },
        { type: 'node', id: 2, lat: 49.999, lon: 4.0, tags: { tourism: 'viewpoint', name: 'Known Lookout', wikidata: 'Q99000002', opening_hours: '24/7', wikimedia_commons: 'File:Made-up.jpg' } },
    ] };
    const pois = c.readOverpassPois(body);
    assert.deepEqual(pois.find(p => p.name === 'Known Lookout').notability, { points: 14, signals: ['wikidata', 'hours', 'image'] });
    const ranked = c.mergeDiscovery([pois], { lat: 50, lon: 4 });
    assert.deepEqual(ranked.map(r => r.name), ['Known Lookout', 'Bare Lookout']);
    assert.ok(ranked[0].why.includes('OpenStreetMap has a Wikidata link, opening hours and a photo'), ranked[0].why.join(' | '));
    assert.ok(!ranked[1].why.some(w => w.startsWith('OpenStreetMap has')));
});
