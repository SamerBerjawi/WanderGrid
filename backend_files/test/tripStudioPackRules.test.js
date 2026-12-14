// The in-app pack builder's rules and source fetchers (WG-29): Wikivoyage parsing, Wikidata facts, the notability
// score, climate normals, and a whole draft gathered from a made-up country (test/fixtures/packWorld.js) that builds
// into a valid pack. No real service is called.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { packWorldFetch, ENTITIES, WIKIVOYAGE, DAILY } = require('./fixtures/packWorld');
const { createPackSources, gatherDraft, boxAround } = require('../tripStudio/packSources');

let rules;
let build;
before(async () => {
    rules = await import('../tripStudio/packRulesCore.mjs');
    build = await import('../tripStudio/packBuildCore.mjs');
});

const noWait = async () => {};
const SCOPE = { countries: [{ code: 'ZZ', timezone: 'Europe/Brussels' }] };
const PACK_JSON = {
    id: 'zz', version: '2026.12.08', title: 'Fakeland', countries: ['ZZ'], coverage: 'partial', build: { localLabel: 'local' },
    sources: [
        { id: 'wikidata', name: 'Wikidata', url: 'https://www.wikidata.org/', license: 'CC0-1.0', attribution: null, retrieved: '2026-12-08' },
        { id: 'commons', name: 'Wikimedia Commons', url: 'https://commons.wikimedia.org/', license: 'facts-only', attribution: 'Credited per image.', retrieved: '2026-12-08' },
        { id: 'osm', name: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors', retrieved: '2026-12-08' },
        { id: 'open-meteo', name: 'Open-Meteo', url: 'https://open-meteo.com/', license: 'CC-BY-4.0', attribution: 'Weather data by Open-Meteo.com', retrieved: '2026-12-08' },
        { id: 'wandergrid-rules', name: 'WanderGrid pack builder rules', url: 'https://github.com/SamerBerjawi/WanderGrid/', license: 'editorial', attribution: null, retrieved: '2026-12-08' },
    ],
};

test('Wikivoyage: destinations from Cities and Other destinations, listings with a Wikidata id', () => {
    assert.deepEqual(rules.readVoyageDestinations(WIKIVOYAGE.Fakeland), [
        { title: 'Alpha City', qid: null, list: 'cities' },
        { title: 'Beta Town', qid: 'Q990002', list: 'cities' },
        { title: 'Unknown Place', qid: null, list: 'cities' },
        { title: 'Delta Port', qid: null, list: 'cities' },
        { title: 'Gamma Lake', qid: null, list: 'other' },
    ]);
    // See and Do only, with an id; a nested template inside a parameter does not break the parse.
    assert.deepEqual(rules.readVoyageListings(WIKIVOYAGE['Alpha City']), [
        { qid: 'Q991001', name: 'Alpha Museum', type: 'see' },
        { qid: 'Q991002', name: 'Alpha Castle', type: 'see' },
        { qid: 'Q991003', name: 'Old Gate', type: 'see' },
        { qid: 'Q991013', name: 'Alpha Zoo', type: 'do' },
    ]);
    assert.deepEqual(rules.templateParams('{{see|name=A|content={{x|y=z}} and [[b|c]]}}'), { _name: 'see', name: 'A', content: '{{x|y=z}} and [[b|c]]' });
    assert.deepEqual(rules.readVoyageDestinations('no sections here'), []);
});

test('Wikidata facts: labels, coordinates, population, website, heritage, Wikipedia editions', () => {
    const f = rules.entityFacts(ENTITIES.find(e => e.id === 'Q990001'), 'xx');
    assert.equal(f.en, 'Alpha City');
    assert.equal(f.local, 'Alfa');
    assert.equal(f.lat, 50);
    assert.equal(f.population, 900000);
    assert.equal(f.wikivoyage, 'Alpha City');
    assert.equal(f.wikipedias, 25);
    assert.equal(f.country, 'Q990000');
    const castle = rules.entityFacts(ENTITIES.find(e => e.id === 'Q991002'), null);
    assert.deepEqual(castle.heritage, ['Q9259']);
    assert.equal(castle.local, null);
});

test('notability rewards open signals only, capped at 100', () => {
    const f = { wikipedias: 0, heritage: [], web: null, image: null, desc: null };
    assert.equal(rules.notability(f), 0);
    assert.equal(rules.notability({ ...f, desc: 'x' }), 7);
    assert.equal(rules.notability({ ...f, wikipedias: 9 }), 18);
    const full = rules.notability({ wikipedias: 1000, heritage: ['Q9259'], web: 'https://x.example', image: 'a.jpg', desc: 'x' }, { listed: true, osm: { opening_hours: 'Mo-Su 09:00-17:00' } });
    assert.equal(full, 100);
});

test('climate normals: monthly means from the daily archive', () => {
    const m = rules.climateNormals(DAILY);
    assert.equal(m.length, 12);
    // January: max 11, min 1, 7 wet days of 2 mm = 14 mm a month, daylight 8.5 h.
    assert.deepEqual(m[0], [11, 1, 14, 7, 8.5]);
    assert.deepEqual(m[11], [22, 12, 14, 7, 14]);
    assert.equal(rules.climateNormals({ time: [] }), null);
});

test('a whole draft from a made-up country: picks, estimates, reasons, and a valid pack', async () => {
    const { fetchImpl, calls } = packWorldFetch();
    const g = await gatherDraft(createPackSources({ fetchImpl, sleep: noWait }), SCOPE);
    const dests = Object.fromEntries(g.curated.destinations.map(d => [d.id, d]));
    assert.deepEqual(Object.keys(dests), ['alpha-city', 'beta-town', 'gamma-lake']);
    assert.equal(dests['alpha-city'].kind, 'base');
    assert.equal(dests['beta-town'].kind, 'both');
    assert.deepEqual(dests['beta-town'].dayTripFrom, ['alpha-city']);
    assert.equal(dests['gamma-lake'].kind, 'daytrip');
    assert.deepEqual(dests['gamma-lake'].nights, [0, 0, 1]);
    assert.equal(dests['alpha-city'].timezone, 'Europe/Brussels');
    assert.equal(dests['alpha-city'].summary, 'Capital of Fakeland');

    const places = Object.fromEntries(g.curated.activities.map(a => [a.qid, a]));
    assert.equal(places.Q991001.priority, 'iconic');
    assert.equal(places.Q991001.rules.pick, 'place:voyage-listing');
    assert.deepEqual(places.Q991001.dur, [60, 90, 180]);
    assert.equal(places.Q991003.priority, 'hidden-gem');
    assert.match(places.Q991003.gemReason, /heritage site with articles in only 3 Wikipedia languages/);
    assert.ok(places.Q991003.cats.includes('heritage'));
    assert.equal(places.Q991004.rules.pick, 'place:wikidata-nearby');
    // Left out, each with its reason: a stadium (class not a sight), an abbey 30 km away, a little-known chapel,
    // the eleventh place of a city, a destination Wikidata does not know, one across the border.
    const out = Object.fromEntries(g.report.filter(r => !r.kept).map(r => [r.qid || r.title, r.rule]));
    assert.equal(out.Q991006, 'place:class-unknown');
    assert.equal(out.Q991007, 'place:too-far');
    assert.equal(out.Q991008, 'place:little-known');
    assert.equal(out.Q991005, 'place:limit');
    assert.equal(out['Unknown Place'], 'dest:unresolved');
    assert.equal(out.Q990004, 'dest:outside-pack');
    assert.equal(Object.keys(places).length, 15);

    // Opening hours from OpenStreetMap, climate for every destination, the GFDL image left out by the builder.
    assert.deepEqual(g.hours.hours.Q991001, { osm: 'Tu-Su 10:00-18:00', ref: 'way/11' });
    assert.deepEqual(Object.keys(g.climate.destinations).sort(), ['alpha-city', 'beta-town', 'gamma-lake']);
    assert.deepEqual(g.climateMissing, []);

    const { doc, result, droppedImages } = build.buildPack({ packJson: PACK_JSON, curated: g.curated, wikidata: g.wikidata, climate: g.climate, hours: g.hours });
    assert.deepEqual(result.errors, []);
    assert.deepEqual(droppedImages, ['Alpha Castle.jpg (licence GFDL)']);
    const museum = doc.places.find(p => p.wikidata === 'Q991001');
    assert.equal(museum.duration.basis, 'rule');
    assert.equal(museum.duration.rule, 'duration:museum');
    assert.equal(museum.image.author, 'Ann Example');
    assert.equal(museum.openingHours.osm, 'Tu-Su 10:00-18:00');
    assert.ok(museum.sources[0].fields.includes('summary'));
    // A place Wikidata gave no description gets a plain rule-made one, credited to the rules.
    assert.ok(doc.places.every(p => p.summary.length > 0));

    // Fair use: a User-Agent on every call is set by the fetcher; the calls stay few for a small country.
    assert.ok(calls.length < 40, `${calls.length} calls`);
});

test('the largest towns stand in when Wikivoyage lists too few destinations', async () => {
    const { fetchImpl } = packWorldFetch();
    const g = await gatherDraft(createPackSources({ fetchImpl, sleep: noWait }), { ...SCOPE, voyageTitle: 'Delta Port' });
    assert.ok(g.warnings.some(w => /largest towns by population/.test(w)));
    assert.deepEqual(g.curated.destinations.map(d => d.id), ['alpha-city']);
    assert.equal(g.curated.destinations[0].rules.pick, 'dest:voyage-population');
});

test('Open-Meteo\'s limit leaves climate for later; known climate is reused; Overpass down only drops hours', async () => {
    const first = packWorldFetch({ failClimateAfter: 1, overpassDown: true });
    const g = await gatherDraft(createPackSources({ fetchImpl: first.fetchImpl, sleep: noWait, climateBatchSize: 1 }), SCOPE);
    assert.equal(Object.keys(g.climate.destinations).length, 1);
    assert.equal(g.climateMissing.length, 2);
    assert.ok(g.warnings.some(w => /hourly limit/.test(w)));
    assert.ok(g.warnings.some(w => /OpenStreetMap could not be read/.test(w)));
    assert.deepEqual(g.hours.hours, {});

    const second = packWorldFetch();
    const again = await gatherDraft(createPackSources({ fetchImpl: second.fetchImpl, sleep: noWait, climateBatchSize: 1 }), SCOPE, { climate: g.climateByQid });
    assert.equal(Object.keys(again.climate.destinations).length, 3);
    assert.equal(second.calls.filter(u => u.includes('open-meteo')).length, 2);
});

test('requests are paced per host, carry a User-Agent, and can be cancelled', async () => {
    let clock = 0;
    const waits = [];
    const seen = [];
    const fetchImpl = async (url, init) => { seen.push(init.headers['User-Agent']); return { ok: true, status: 200, json: async () => ({ parse: { title: 'x', wikitext: '' } }) }; };
    const src = createPackSources({ fetchImpl, now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms; } });
    await src.voyageWikitext('A');
    await src.voyageWikitext('B');
    assert.deepEqual(waits, [200]);
    assert.match(seen[0], /^WanderGrid\/1\.x pack builder/);
    const ctrl = new AbortController();
    ctrl.abort();
    await assert.rejects(src.voyageWikitext('C', { signal: ctrl.signal }), /cancelled/);
});

test('a box around points is padded on every side', () => {
    const b = boxAround([{ lat: 50, lon: 4 }, { lat: 50.1, lon: 4.2 }], 10);
    assert.ok(b.south < 50 && b.north > 50.1 && b.west < 4 && b.east > 4.2);
});

test('static country metadata resolves known ISO codes with zero network requests', async () => {
    const { fetchImpl, calls } = packWorldFetch();
    const src = createPackSources({ fetchImpl, sleep: noWait });
    const res = await src.countries(['ES', 'JP', 'LB']);
    assert.equal(calls.length, 0);
    assert.equal(res.ES.qid, 'Q29');
    assert.equal(res.ES.voyageTitle, 'Spain');
    assert.equal(res.JP.qid, 'Q17');
    assert.equal(res.LB.qid, 'Q822');

    const withUnknown = await src.countries(['ES', 'ZZ']);
    assert.equal(withUnknown.ES.qid, 'Q29');
    assert.equal(withUnknown.ZZ.qid, 'Q990000');
    assert.equal(calls.length, 1);
});

test('nearby uses Wikipedia geosearch first, falls back to WDQS, and degrades gracefully if both fail', async () => {
    const primary = packWorldFetch();
    const g1 = await gatherDraft(createPackSources({ fetchImpl: primary.fetchImpl, sleep: noWait }), SCOPE);
    assert.equal(primary.calls.filter(u => u.includes('query.wikidata.org') && u.includes('around')).length, 0);
    assert.ok(primary.calls.some(u => u.includes('en.wikipedia.org') && u.includes('geosearch')));
    assert.equal(g1.curated.activities.length, 15);

    const fallback = packWorldFetch({ wikiGeoDown: true });
    const g2 = await gatherDraft(createPackSources({ fetchImpl: fallback.fetchImpl, sleep: noWait }), SCOPE);
    assert.ok(fallback.calls.some(u => u.includes('query.wikidata.org') && u.includes('around')));
    assert.equal(g2.curated.activities.length, 15);

    const base = packWorldFetch({ wikiGeoDown: true });
    const failAround = async (url, init) => {
        if (url.includes('query.wikidata.org') && url.includes('around')) return { ok: false, status: 504, json: async () => ({}) };
        return base.fetchImpl(url, init);
    };
    const g3 = await gatherDraft(createPackSources({ fetchImpl: failAround, sleep: noWait }), SCOPE);
    assert.ok(g3.warnings.some(w => /Nearby places could not be read/.test(w)));
    assert.ok(g3.curated.activities.length > 0, 'Wikivoyage listings still populate the draft');
});

test('osmTags uses QLever OSM first and falls back to Overpass via POST', async () => {
    const seen = [];
    const world = packWorldFetch({ qleverDown: true });
    const recordingFetch = async (url, init = {}) => {
        seen.push({ url, method: init.method, body: init.body });
        return world.fetchImpl(url, init);
    };
    const g = await gatherDraft(createPackSources({ fetchImpl: recordingFetch, sleep: noWait }), SCOPE);
    assert.deepEqual(g.hours.hours.Q991001, { osm: 'Tu-Su 10:00-18:00', ref: 'way/11' });
    const overpassCall = seen.find(c => c.url.includes('overpass-api.de'));
    assert.ok(overpassCall);
    assert.equal(overpassCall.method, 'POST');
    assert.match(String(overpassCall.body), /^data=/);
});

test('climateBatch resolves all destinations in one request and skips known climate on rebuild', async () => {
    const world = packWorldFetch();
    const g = await gatherDraft(createPackSources({ fetchImpl: world.fetchImpl, sleep: noWait, climateBatchSize: 4 }), SCOPE);
    assert.equal(Object.keys(g.climate.destinations).length, 3);
    assert.equal(world.calls.filter(u => u.includes('open-meteo')).length, 1);

    const world2 = packWorldFetch();
    await gatherDraft(createPackSources({ fetchImpl: world2.fetchImpl, sleep: noWait, climateBatchSize: 4 }), SCOPE, { climate: g.climateByQid });
    assert.equal(world2.calls.filter(u => u.includes('open-meteo')).length, 0);
});

test('retries honor Retry-After, TimeoutError reports timed out, and Open-Meteo 429 never retries', async () => {
    const waits = [];
    let attempt = 0;
    const srcRetry = createPackSources({
        sleep: async (ms) => { waits.push(ms); },
        fetchImpl: async () => {
            attempt++;
            if (attempt === 1) return { ok: false, status: 503, headers: { get: (k) => (k.toLowerCase() === 'retry-after' ? '3' : null) }, json: async () => ({}) };
            return { ok: true, status: 200, json: async () => ({ parse: { title: 'Test', wikitext: '' } }) };
        },
    });
    const page = await srcRetry.voyageWikitext('Test');
    assert.equal(page.title, 'Test');
    assert.equal(attempt, 2);
    assert.ok(waits.includes(3000));

    let omCalls = 0;
    const src429 = createPackSources({
        sleep: async () => {},
        fetchImpl: async () => { omCalls++; return { ok: false, status: 429, json: async () => ({}) }; },
    });
    await assert.rejects(src429.climate(43, -2), /429/);
    assert.equal(omCalls, 1);

    const srcTimeout = createPackSources({
        sleep: async () => {},
        fetchImpl: async () => { const e = new Error('timed out'); e.name = 'TimeoutError'; throw e; },
    });
    await assert.rejects(srcTimeout.voyageWikitext('Test'), (err) => err.code === 'timeout' && /timed out after 30s/.test(err.message));
});

test('Phase 2: readVoyageAllListings parses eat/drink/buy/see/do with & without QID, and readVoyageGoNext parses Go next', () => {
    const wt = `==See==
* {{see|name=Old Square|wikidata=Q123|lat=43.3|long=-1.9|content=Main [[square|plaza]] with {{nested|x}} '''arches'''.}}
==Eat==
* {{eat|name=Bar Nestor|lat=43.32|long=-1.98|price=€15|content=Famous tortilla and txuleta <br>served daily.}}
==Drink==
* {{drink|name=Cider House|lat=43.31|long=-1.99|content=Traditional Basque sidrería.}}
==Buy==
* {{buy|name=Bretxa Market|lat=43.321|long=-1.983|content=Fresh produce and cheeses.}}
==Go next==
* [[Bilbao]] — 1 hr west
* [[Getaria]]`;
    const all = rules.readVoyageAllListings(wt);
    assert.equal(all.length, 4);
    assert.equal(all[0].qid, 'Q123');
    assert.equal(all[0].content, 'Main plaza with arches.');
    assert.equal(all[1].type, 'eat');
    assert.equal(all[1].qid, null);
    assert.equal(all[1].price, '€15');
    assert.equal(all[1].content, 'Famous tortilla and txuleta served daily.');
    assert.deepEqual(rules.readVoyageGoNext(wt), ['Bilbao', 'Getaria']);
});

test('Phase 2: expanded PLACE_CLASSES, multi-P17 matching, and Wikivoyage-listed fallback', () => {
    const facts = {
        Q10: { qid: 'Q10', en: 'Border Town', desc: 'town', lat: 43.3, lon: -1.8, classes: ['Q515'], country: 'Q98', countries: ['Q98', 'Q29'], heritage: [], wikipedias: 10, wikivoyage: null, wikipedia: null, web: null, image: null },
        Q20: { qid: 'Q20', en: 'Opera House', desc: 'historic theatre', lat: 43.31, lon: -1.81, classes: ['Q153562'], country: 'Q29', countries: ['Q29'], heritage: [], wikipedias: 6, wikivoyage: null, wikipedia: null, web: null, image: null },
        Q30: { qid: 'Q30', en: 'Pintxos Spot', desc: 'tapas bar', lat: 43.305, lon: -1.805, classes: ['Q11707'], country: 'Q29', countries: ['Q29'], heritage: [], wikipedias: 0, wikivoyage: null, wikipedia: null, web: null, image: null },
    };
    const { curated } = rules.applyRules({
        destinations: [{ title: 'Border Town', qid: 'Q10', list: 'cities' }],
        facts,
        candidates: { Q10: ['Q20', 'Q30'] },
        listed: { Q10: ['Q30'] },
        listedMeta: { Q10: { Q30: { qid: 'Q30', type: 'eat', content: 'Classic pintxos bar in the old town.' } } },
        countryOf: { Q29: 'ES' },
        timezones: { ES: 'Europe/Madrid' },
    });
    assert.equal(curated.destinations.length, 1);
    assert.equal(curated.activities.length, 2);
    assert.ok(curated.activities.some(a => a.qid === 'Q20' && a.cats.includes('local-traditions')));
    assert.ok(curated.activities.some(a => a.qid === 'Q30' && a.cats.includes('food-markets')));
});

test('Phase 2: Pageviews seasonality, Nager holidays, Wikipedia summaries, photo waterfall, OSM suitability & unlinked Wikivoyage buildPack', async () => {
    const items = Array.from({ length: 12 }, (_, i) => ({
        timestamp: `2025${String(i + 1).padStart(2, '0')}0100`,
        views: i >= 5 && i <= 7 ? 30000 : 10000,
    }));
    const pv = rules.analyzePageviews(items);
    assert.ok(pv.peakMonths.includes(6) && pv.peakMonths.includes(7) && pv.peakMonths.includes(8));
    assert.ok(pv.peakRatio >= 2.5);

    const holidays = [
        { date: '2026-01-01', name: 'New Year Day', fixed: true, global: true },
        { date: '2026-04-03', name: 'Good Friday', fixed: false, global: true },
    ];
    const world = packWorldFetch({ wikiEnrich: true, pageviews: items, holidays });
    const baseFetch = world.fetchImpl;
    // Give Alpha City and Alpha Castle Wikipedia titles + an unlinked Wikivoyage eat listing in Alpha City.
    const enrichedFetch = async (url, init) => {
        if (url.includes('en.wikivoyage.org') && url.includes('Alpha%20City')) {
            return {
                ok: true, status: 200,
                json: async () => ({
                    parse: {
                        title: 'Alpha City',
                        wikitext: `${WIKIVOYAGE['Alpha City']}\n* {{eat|name=Alpha Bistro|lat=50.004|long=4.004|price=€20|content=Neighborhood bistro serving local stews.}}`,
                    },
                }),
            };
        }
        const res = await baseFetch(url, init);
        if (url.includes('www.wikidata.org') && url.includes('wbgetentities')) {
            const body = await res.json();
            if (body.entities?.Q990001) body.entities.Q990001.sitelinks = { ...body.entities.Q990001.sitelinks, enwiki: { title: 'Alpha City' } };
            if (body.entities?.Q991002) body.entities.Q991002.sitelinks = { ...body.entities.Q991002.sitelinks, enwiki: { title: 'Alpha Castle' } };
            return { ok: true, status: 200, json: async () => body };
        }
        return res;
    };

    const g = await gatherDraft(createPackSources({ fetchImpl: enrichedFetch, sleep: noWait }), SCOPE);
    const bistro = g.curated.activities.find(a => a.name === 'Alpha Bistro');
    assert.ok(bistro, 'unlinked Wikivoyage eat listing is included');
    assert.equal(bistro.qid, null);
    assert.equal(bistro.rules.pick, 'place:voyage-unlinked');

    const draftCore = await import('../tripStudio/packDraftCore.mjs');
    const draft = { id: 'pd-1', packId: 'zz', title: 'Fakeland', scope: g.scope, edits: {} };
    const { curated, seasons } = draftCore.applyEdits(g.curated, {});
    const packJson = draftCore.draftManifest(draft, { version: '2026.12.13', retrieved: g.wikidata.retrieved });
    const built = build.buildPack({ packJson, curated, seasons, wikidata: g.wikidata, climate: g.climate, hours: g.hours });
    assert.deepEqual(built.result.errors, [], JSON.stringify(built.result.errors));
    assert.equal(built.result.ok, true);

    const castle = built.doc.places.find(p => p.wikidata === 'Q991002');
    assert.match(castle.summary, /hilltop medieval fortress/);
    assert.ok(castle.sources.some(s => s.id === 'wikipedia' && s.fields.includes('summary')));
    assert.equal(castle.image?.file, 'Alpha Castle WP.jpg', 'GFDL P18 falls back to CC BY-SA Wikipedia pageimage');

    const museum = built.doc.places.find(p => p.wikidata === 'Q991001');
    assert.equal(museum.suitability.wheelchair, 'yes');

    const bistroPlace = built.doc.places.find(p => p.name === 'Alpha Bistro');
    assert.equal(bistroPlace.wikidata, null);
    assert.ok(bistroPlace.sources.some(s => s.id === 'wikivoyage' && s.fields.includes('summary')));

    assert.ok(built.doc.seasons.some(s => s.label === 'New Year Day' && s.window.type === 'annual'));
    assert.ok(built.doc.seasons.some(s => s.label === 'Good Friday' && s.window.type === 'dated'));
    assert.ok(built.doc.seasons.some(s => s.id.startsWith('zz:peak-') && s.window.type === 'varies'));
});

test('Phase 3: readVoyageRegions hub detection and gatherDraft checkpoint resume', async () => {
    const regions = rules.readVoyageRegions(WIKIVOYAGE['Grand Fakeland']);
    assert.deepEqual(regions, ['North Fakeland', 'South Fakeland', 'West Fakeland']);

    const hubWorld = packWorldFetch();
    const gHub = await gatherDraft(createPackSources({ fetchImpl: hubWorld.fetchImpl, sleep: noWait }), { ...SCOPE, voyageTitle: 'Grand Fakeland' });
    assert.ok(gHub.warnings.some(w => /region hub/.test(w)));
    assert.deepEqual(gHub.curated.destinations.map(d => d.id).sort(), ['alpha-city', 'beta-town', 'gamma-lake']);

    // Checkpointing: abort during climate step after capturing destinations, places, facts and OSM.
    let savedCp = null;
    const partialWorld = packWorldFetch({ failClimateAfter: 0 });
    let abortOnClimate = false;
    const ctrl = new AbortController();
    const first = await gatherDraft(createPackSources({ fetchImpl: partialWorld.fetchImpl, sleep: noWait, climateBatchSize: 1 }), SCOPE, {
        signal: ctrl.signal,
        onCheckpoint: (cp) => { savedCp = cp; },
        onProgress: (step) => { if (step === 'climate' && !abortOnClimate) { abortOnClimate = true; ctrl.abort(); } },
    }).catch(e => e);
    assert.equal(first.message, 'cancelled');
    assert.ok(savedCp && Array.isArray(savedCp.destinations) && Object.keys(savedCp.osm || {}).length > 0);

    // Resuming from savedCp skips destination/place discovery & OSM calls completely!
    const resumeWorld = packWorldFetch();
    const gResumed = await gatherDraft(createPackSources({ fetchImpl: resumeWorld.fetchImpl, sleep: noWait }), SCOPE, { checkpoint: savedCp });
    assert.equal(gResumed.curated.destinations.length, 3);
    assert.equal(gResumed.curated.activities.length, 15);
    assert.equal(resumeWorld.calls.filter(u => u.includes('en.wikivoyage.org')).length, 0, 'resumed build does not re-fetch Wikivoyage');
    assert.equal(resumeWorld.calls.filter(u => u.includes('qlever') || u.includes('overpass')).length, 0, 'resumed build does not re-fetch OSM');
});

test('Phase 5: Geoapify enriches sparse destinations when configured and builds a valid pack', async () => {
    const base = packWorldFetch().fetchImpl;
    const withGeo = async (url, init) => {
        if (String(url).includes('api.geoapify.com')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    features: [{
                        properties: {
                            name: 'Gamma Harbour Cafe',
                            lat: 49.462,
                            lon: 4.003,
                            categories: ['catering.restaurant'],
                            facilities: { wheelchair: true },
                            website: 'https://gammacafe.example.org/',
                        },
                    }],
                }),
            };
        }
        return base(url, init);
    };
    const g = await gatherDraft(createPackSources({ fetchImpl: withGeo, sleep: noWait, geoapifyKey: 'geo-test' }), SCOPE);
    const cafe = g.curated.activities.find(a => a.name === 'Gamma Harbour Cafe');
    assert.ok(cafe, 'Geoapify adds POI to sparse Gamma Lake destination');
    assert.equal(cafe.placeSource, 'geoapify');
    assert.equal(cafe.suitability?.wheelchair, 'yes');

    const draftCore = await import('../tripStudio/packDraftCore.mjs');
    const draft = { id: 'pd-geo', packId: 'zz', title: 'Fakeland', scope: g.scope, edits: {}, gathered: g };
    const { curated, seasons } = draftCore.applyEdits(g.curated, {});
    const packJson = draftCore.draftManifest(draft, { version: '2026.12.13', retrieved: g.wikidata.retrieved });
    assert.ok(packJson.sources.some(s => s.id === 'geoapify'));
    const built = build.buildPack({ packJson, curated, seasons, wikidata: g.wikidata, climate: g.climate, hours: g.hours });
    assert.deepEqual(built.result.errors, [], JSON.stringify(built.result.errors));
    const cafeDoc = built.doc.places.find(p => p.name === 'Gamma Harbour Cafe');
    assert.ok(cafeDoc.sources.some(s => s.id === 'geoapify'));
});

test('Hiking & Nature: parseOsmTrail, trailDuration, nature-hiking focus, and QLever trail discovery', async () => {
    // 1. Expanded Wikidata classes + OSM trail parsing & Naismith duration.
    assert.equal(rules.PLACE_CLASSES.Q8072.cat, 'hiking-adventure');
    assert.equal(rules.PLACE_CLASSES.Q158454.cat, 'nature');
    assert.equal(rules.PLACE_CLASSES.Q628179.cat, 'hiking-adventure');

    const trail = rules.parseOsmTrail({
        sac_scale: 'mountain_hiking',
        distance: '8.7 km',
        ascent: '600 m',
        ele: '1,420 m',
        roundtrip: 'yes',
    });
    assert.deepEqual(trail, {
        difficulty: 'moderate',
        distanceKm: 8.7,
        ascentM: 600,
        elevationM: 1420,
        routeType: 'loop',
        sacScale: 'mountain_hiking',
    });
    const dur = rules.trailDuration(trail);
    assert.ok(Array.isArray(dur) && dur[0] <= dur[1] && dur[1] <= dur[2] && dur[1] >= 180);
    assert.equal(rules.parseOsmTrail({ opening_hours: '24/7' }), null);

    // 2. gatherDraft with nature-hiking focus discovers OSM trails & nature reserves within wider radius.
    const base = packWorldFetch().fetchImpl;
    const hikeWorld = async (url, init) => {
        const u = String(url);
        if (u.includes('qlever.cs.uni-freiburg.de/api/osm-planet')) {
            const q = decodeURIComponent(String(init?.body || ''));
            if (q.includes('route "hiking"')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        results: {
                            bindings: [{
                                e: { value: 'https://www.openstreetmap.org/relation/777001' },
                                name: { value: 'Ridge Loop Trail' },
                                sac: { value: 'demanding_mountain_hiking' },
                                dist: { value: '12.4 km' },
                                ascent: { value: '750' },
                                roundtrip: { value: 'yes' },
                                site: { value: 'https://trails.example.org/ridge' },
                                pt: { value: 'POINT(4.18 50.05)' }, // ~14 km from Alpha City (50.0, 4.0)
                            }],
                        },
                    }),
                };
            }
            if (q.includes('nature_reserve')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        results: {
                            bindings: [{
                                e: { value: 'https://www.openstreetmap.org/way/777002' },
                                name: { value: 'Silver Gorge Reserve' },
                                kind: { value: 'nature_reserve' },
                                pt: { value: 'POINT(4.15 50.02)' },
                            }],
                        },
                    }),
                };
            }
        }
        return base(url, init);
    };

    const g = await gatherDraft(createPackSources({ fetchImpl: hikeWorld, sleep: noWait }), {
        ...SCOPE,
        focus: 'nature-hiking',
        includeTrails: true,
        natureRadiusKm: 25,
    });
    const ridge = g.curated.activities.find(a => a.name === 'Ridge Loop Trail');
    assert.ok(ridge, 'discovers unlinked OSM hiking route beyond urban 8km radius');
    assert.equal(ridge.placeSource, 'osm');
    assert.deepEqual(ridge.cats, ['hiking-adventure', 'nature']);
    assert.equal(ridge.trail.difficulty, 'challenging');
    assert.equal(ridge.trail.distanceKm, 12.4);
    assert.equal(ridge.trail.ascentM, 750);
    assert.equal(ridge.rules.duration, 'duration:trail-naismith');
    assert.equal(ridge.rules.pick, 'place:osm-trail');

    const reserve = g.curated.activities.find(a => a.name === 'Silver Gorge Reserve');
    assert.ok(reserve && reserve.placeSource === 'osm' && reserve.rules.pick === 'place:osm-nature');

    const draftCore = await import('../tripStudio/packDraftCore.mjs');
    const draft = { id: 'pd-hike', packId: 'zz', title: 'Fakeland Trails', scope: g.scope, edits: {}, gathered: g };
    const { curated, seasons } = draftCore.applyEdits(g.curated, {});
    const packJson = draftCore.draftManifest(draft, { version: '2026.12.14', retrieved: g.wikidata.retrieved });
    const built = build.buildPack({ packJson, curated, seasons, wikidata: g.wikidata, climate: g.climate, hours: g.hours });
    assert.deepEqual(built.result.errors, [], JSON.stringify(built.result.errors));
    const ridgeDoc = built.doc.places.find(p => p.name === 'Ridge Loop Trail');
    assert.equal(ridgeDoc.trail.difficulty, 'challenging');
    assert.ok(ridgeDoc.sources.some(s => s.id === 'osm' && s.fields.includes('trail')));
});
