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
