// Discover nearby API (WG-06, D-21): library and installed pack places without any network; OpenStreetMap and
// Wikipedia only when asked, through a fake network here; outages, quotas and caching; tokens need places:read.
// The pack is the shipped Japan pack; every other place and answer is made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');
const discovery = require('../../discovery/discovery');

let srv, admin, member;
const realFetch = discovery.state.fetch;
const realNow = discovery.state.now;
before(async () => {
    srv = await startTestServer();
    await srv.reset();
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    const started = await srv.api('POST', '/api/studio/packs/jp/install', { token: admin.token });
    for (let i = 0; i < 400; i++) {
        const job = (await srv.api('GET', `/api/jobs/status/${started.json.jobId}`, { token: admin.token })).json;
        if (job.status === 'Completed' || job.status === 'Failed') { assert.equal(job.status, 'Completed', job.error); break; }
        await new Promise(r => setTimeout(r, 25));
    }
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
});
after(async () => { discovery.state.fetch = realFetch; discovery.state.now = realNow; await srv.close(); });
beforeEach(() => { discovery.state.fetch = async () => { throw new Error('no network in this test'); }; discovery.state.now = realNow; discovery.state.mirrors = null; });

// Hakone Open-Air Museum in the Japan pack (a highlight there).
const HAKONE = { lat: 35.24472, lon: 139.05151 };
const get = (q, token = member.token) => srv.api('GET', `/api/discover?${new URLSearchParams(q)}`, { token });
const json = (body) => ({ ok: true, status: 200, json: async () => body });

test('library and pack places answer with no network; live sources are skipped unless asked', async () => {
    let calls = 0;
    discovery.state.fetch = async () => { calls++; throw new Error('must not be called'); };
    const res = await get({ lat: HAKONE.lat, lon: HAKONE.lon, r: 2000 });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(calls, 0);
    const museum = res.json.results.find(r => r.name === 'Hakone Open-Air Museum');
    assert.ok(museum, 'pack place found');
    assert.equal(museum.tier, 'highlight');
    assert.equal(museum.placeId, null);
    assert.deepEqual(res.json.sources.map(s => [s.id, s.status]), [['library', 'ok'], ['packs', 'ok'], ['osm', 'skipped'], ['wikipedia', 'skipped']]);
});

test('OSM and Wikipedia when asked: merged with the pack place; one failing source leaves the rest', async () => {
    discovery.state.fetch = async (url) => {
        if (String(url).includes('overpass')) {
            return json({ elements: [
                { type: 'node', id: 7001, lat: HAKONE.lat + 0.0002, lon: HAKONE.lon, tags: { tourism: 'museum', name: 'Hakone Open-Air Museum', wikidata: 'Q1134422' } },
                { type: 'node', id: 7002, lat: HAKONE.lat + 0.003, lon: HAKONE.lon + 0.003, tags: { natural: 'waterfall', name: 'Made-up Falls' } },
            ] });
        }
        throw new Error('Wikipedia is down');
    };
    const res = await get({ lat: HAKONE.lat, lon: HAKONE.lon, r: 2000, live: 'osm,wikipedia' });
    assert.equal(res.status, 200);
    const museum = res.json.results.find(r => r.name === 'Hakone Open-Air Museum');
    assert.deepEqual(museum.sources.map(s => s.source), ['packs', 'osm']);
    assert.ok(res.json.results.some(r => r.name === 'Made-up Falls' && r.tier === null));
    const st = Object.fromEntries(res.json.sources.map(s => [s.id, s.status]));
    assert.deepEqual(st, { library: 'ok', packs: 'ok', osm: 'ok', wikipedia: 'error' });
    assert.equal(res.json.sources.find(s => s.id === 'osm').credit, '© OpenStreetMap contributors, ODbL.');
});

test('saving a result links it next time; the member\'s saved places are marked', async () => {
    const place = (await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Hakone Open-Air Museum', lat: HAKONE.lat, lon: HAKONE.lon, category: 'museum', refs: [{ provider: 'wikidata', externalId: 'Q1134422' }], capture: { kind: 'discovery', at: '2026-12-08T12:00:00.000Z' } } })).json;
    assert.ok(place.id);
    await srv.api('POST', '/api/saved-places', { token: member.token, body: { id: 'saved-aaaaaaaa-0001', placeId: place.id } });
    const res = await get({ lat: HAKONE.lat, lon: HAKONE.lon, r: 2000 });
    const hit = res.json.results.find(r => r.placeId === place.id);
    assert.ok(hit);
    assert.deepEqual(hit.sources.map(s => s.source), ['library', 'packs']);
    assert.equal(hit.saved, true);
    assert.ok(hit.why.includes('In your saved places'));
    // Admin has not saved it: in the library, not saved.
    const theirs = (await get({ lat: HAKONE.lat, lon: HAKONE.lon, r: 2000 }, admin.token)).json.results.find(r => r.placeId === place.id);
    assert.equal(theirs.saved, false);
});

test('live answers are cached; the daily quota stops requests and says so', async () => {
    let calls = 0;
    discovery.state.fetch = async () => { calls++; return json({ query: { pages: [] } }); };
    const q = { lat: 1.234, lon: 5.678, r: 1000, live: 'wikipedia' };
    await get(q);
    await get(q);
    assert.equal(calls, 1, 'second answer from the cache');
    let day = Date.parse('2030-01-01T00:00:00Z');
    discovery.state.now = () => day;
    let last;
    for (let i = 0; i < 2001; i++) {
        last = (await get({ lat: 1, lon: 1 + i / 1000, r: 100, live: 'wikipedia' })).json.sources.find(s => s.id === 'wikipedia').status;
        if (last === 'quota') break;
    }
    assert.equal(last, 'quota');
    day += 86400000;
    assert.equal((await get({ lat: 2, lon: 2, r: 100, live: 'wikipedia' })).json.sources.find(s => s.id === 'wikipedia').status, 'ok', 'a new day, a new quota');
});

test('bad queries are refused; signed-out callers too; tokens need places:read', async () => {
    for (const q of [{ lat: 'x', lon: 1 }, { lat: 1, lon: 1, r: 10 }, { lat: 1, lon: 1, cats: 'food' }, { lat: 1, lon: 1, live: 'google' }]) {
        assert.equal((await get(q)).status, 400, JSON.stringify(q));
    }
    assert.equal((await srv.api('GET', '/api/discover?lat=1&lon=1')).status, 401);
    const narrow = (await srv.api('POST', '/api/api-tokens', { token: member.token, body: { name: 'T', scopes: ['trips:read'] } })).json.token;
    assert.equal((await get({ lat: 1, lon: 1 }, narrow)).status, 403);
    const ok = (await srv.api('POST', '/api/api-tokens', { token: member.token, body: { name: 'P', scopes: ['places:read'] } })).json.token;
    assert.equal((await get({ lat: 1, lon: 1 }, ok)).status, 200);
});

/* ------------------------------------------------------------ WG-07: map views and routes ------------------------------------------------------------ */

const area = (body, token = member.token) => srv.api('POST', '/api/discover/area', { token, body });

test('a map view finds pack and library places inside it only; live sources wait for a small view', async () => {
    const inside = (await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Made-up Ropeway Station', lat: HAKONE.lat + 0.01, lon: HAKONE.lon + 0.01, category: 'sight' } })).json;
    const outside = (await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Made-up Far Shrine', lat: HAKONE.lat + 0.2, lon: HAKONE.lon, category: 'sight' } })).json;
    let calls = 0;
    discovery.state.fetch = async () => { calls++; throw new Error('must not be called'); };
    const box = { kind: 'box', s: HAKONE.lat - 0.05, n: HAKONE.lat + 0.05, w: HAKONE.lon - 0.05, e: HAKONE.lon + 0.05 };
    const res = await area({ area: box, live: ['osm', 'wikipedia'] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const names = res.json.results.map(r => r.name);
    assert.ok(names.includes('Hakone Open-Air Museum') && names.includes(inside.name));
    assert.ok(!names.includes(outside.name));
    assert.equal(calls, 0, 'an 11 km view is too large for live sources');
    const osm = res.json.sources.find(s => s.id === 'osm');
    assert.equal(osm.status, 'skipped');
    assert.match(osm.reason, /Zoom in/);
    assert.deepEqual(res.json.area, { kind: 'box', ...Object.fromEntries(['s', 'n', 'w', 'e'].map(k => [k, box[k]])) });
    assert.ok(res.json.results.every(r => r.why.some(w => / from the middle of the map$/.test(w))));
    assert.equal((await area({ area: { kind: 'box', s: 30, n: 40, w: 130, e: 140 } })).status, 400);
});

test('along a route: places within the buffer, distance from the route and position along it; OSM asked along the line', async () => {
    // A made-up road line passing 300 m west of the museum, 20 km long.
    const line = [[HAKONE.lon - 0.0033, HAKONE.lat - 0.09], [HAKONE.lon - 0.0033, HAKONE.lat + 0.09]];
    let body = '';
    discovery.state.fetch = async (url, init) => {
        body = decodeURIComponent(String(init.body));
        return json({ elements: [
            { type: 'node', id: 8101, lat: HAKONE.lat, lon: HAKONE.lon - 0.0033 + 0.004, tags: { tourism: 'viewpoint', name: 'Made-up View' } },
            { type: 'node', id: 8102, lat: HAKONE.lat, lon: HAKONE.lon + 0.2, tags: { tourism: 'viewpoint', name: 'Made-up Faraway View' } },
        ] });
    };
    const res = await area({ area: { kind: 'route', line, bufferM: 1000 }, live: ['osm', 'wikipedia'] });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.match(body, /around:1000,/, 'a linestring around');
    const museum = res.json.results.find(r => r.name === 'Hakone Open-Air Museum');
    assert.ok(museum.distanceM > 250 && museum.distanceM < 350, String(museum.distanceM));
    assert.ok(Math.abs(museum.alongM - 10000) < 300, String(museum.alongM));
    assert.ok(museum.why.includes('300 m from the route') || museum.why.some(w => / from the route$/.test(w)));
    assert.ok(res.json.results.some(r => r.name === 'Made-up View'));
    assert.ok(!res.json.results.some(r => r.name === 'Made-up Faraway View'), 'an answer outside the buffer is dropped');
    const st = Object.fromEntries(res.json.sources.map(s => [s.id, [s.status, s.reason]]));
    assert.equal(st.osm[0], 'ok');
    assert.equal(st.wikipedia[0], 'skipped');
    assert.match(st.wikipedia[1], /not along a route/);
    assert.equal(res.json.area.kind, 'route');
    assert.equal(res.json.results[0].detour, undefined, 'no profile, no detours');
});

test('a long route is searched in places and packs only; one over the limit is refused', async () => {
    let calls = 0;
    discovery.state.fetch = async () => { calls++; throw new Error('no'); };
    // Tokyo to Hakone and on to Kyoto, about 400 km of straight segments.
    const line = [[139.69, 35.69], [139.05, 35.24], [135.76, 35.01]];
    const res = await area({ area: { kind: 'route', line, bufferM: 5000 }, live: ['osm'] });
    assert.equal(res.status, 200);
    assert.equal(calls, 0);
    assert.match(res.json.sources.find(s => s.id === 'osm').reason, /searched in your places and packs only/);
    assert.ok(res.json.results.some(r => r.name === 'Hakone Open-Air Museum'));
    assert.ok(res.json.results.length > 3, 'pack places along the way');
    const tooLong = await area({ area: { kind: 'route', line: [[0, 0], [40, 0]] } });
    assert.equal(tooLong.status, 400);
    assert.match(tooLong.json.error, /too long/);
});

test('a route over 180° finds places on both sides without circling the world', async () => {
    const east = (await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Made-up Reef East', lat: -16.79, lon: -179.9, category: 'nature' } })).json;
    const west = (await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Made-up Reef West', lat: -16.81, lon: 179.9, category: 'nature' } })).json;
    await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Made-up Reef Greenwich', lat: -16.8, lon: 0, category: 'nature' } });
    const res = await area({ area: { kind: 'route', line: [[179.8, -16.8], [-179.8, -16.8]], bufferM: 3000 } });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.deepEqual(res.json.results.map(r => r.name).sort(), [east.name, west.name].sort());
    const e = res.json.results.find(r => r.name === east.name);
    assert.ok(e.alongM > 30000 && e.alongM < 34000, String(e.alongM));
});

test('routed detours for the first results come from the route store; pending, missing and unknown stay distinct', async () => {
    const asked = [];
    const answers = new Map();
    const routeService = {
        resolveMany: async (list) => {
            asked.push(...list);
            return Object.fromEntries(list.map(r => [r.id, answers.get(r.id) || { status: 'pending' }]));
        },
    };
    const d = discovery.createDiscovery({ pool: srv.pool, routeService });
    const c = await import('../../discovery/discoveryCore.mjs');
    const line = [[HAKONE.lon - 0.0033, HAKONE.lat - 0.09], [HAKONE.lon - 0.0033, HAKONE.lat + 0.09]];
    const { area: a } = c.readArea({ kind: 'route', line, bufferM: 2000, profile: 'car' });
    const first = await d.discoverArea({ area: a, categories: [], liveSources: [], lang: 'en', user: member.user });
    assert.equal(first.pending, true);
    assert.ok(first.results.length >= 1);
    const n = Math.min(first.results.length, c.AREA_LIMITS.detours);
    assert.equal(asked.length, n * 2, 'a direct and a via route per result');
    const via = asked.find(r => r.id === '0:v');
    assert.equal(via.coords.length, 3);
    assert.equal(via.profile, 'car');
    assert.deepEqual(via.coords[1], [first.results[0].lon, first.results[0].lat]);
    assert.ok(first.results.slice(0, n).every(r => r.detour.status === 'pending'));

    answers.set('0:d', { status: 'ok', distanceKm: 10, durationMin: 12, attribution: 'made-up routing' });
    answers.set('0:v', { status: 'ok', distanceKm: 11.4, durationMin: 16 });
    if (n > 1) { answers.set('1:d', { status: 'ok', distanceKm: 10, durationMin: 12 }); answers.set('1:v', { status: 'none', reason: 'no_route' }); }
    const again = await d.discoverArea({ area: a, categories: [], liveSources: [], lang: 'en', user: member.user });
    assert.deepEqual(again.results[0].detour, { status: 'ok', extraKm: 1.4, extraMin: 4, attribution: null });
    if (n > 1) assert.deepEqual(again.results[1].detour, { status: 'none', reason: 'no_route' });

    // A point with a walking profile: routed distance from the start; no route store means "unavailable", not zero.
    answers.clear();
    const { area: p } = c.readArea({ kind: 'point', lat: HAKONE.lat, lon: HAKONE.lon, r: 2000, profile: 'foot' });
    const walk = await d.discoverArea({ area: p, categories: [], liveSources: [], lang: 'en', user: member.user });
    assert.equal(asked.at(-1).profile, 'foot');
    assert.equal(asked.at(-1).coords.length, 2);
    assert.ok(walk.results.slice(0, n).every(r => r.routed && r.routed.status === 'pending'));
    const none = await discovery.createDiscovery({ pool: srv.pool }).discoverArea({ area: p, categories: [], liveSources: [], lang: 'en', user: member.user });
    assert.deepEqual(none.results[0].routed, { status: 'error', reason: 'routing_unavailable' });
});

test('a failing Overpass mirror rests for two minutes; with both resting OSM is not asked and says so', async () => {
    let t = Date.parse('2026-12-08T12:00:00Z');
    discovery.state.now = () => t;
    const asked = [];
    let up = false;
    discovery.state.fetch = async (url) => {
        if (String(url).includes('wikipedia')) return json({ query: { geosearch: [] } });
        asked.push(new URL(url).host);
        if (!up) return { ok: false, status: 504, json: async () => ({}) };
        return json({ elements: [{ type: 'node', id: 7101, lat: HAKONE.lat + 0.101, lon: HAKONE.lon, tags: { tourism: 'viewpoint', name: 'Made-up Lookout', website: 'https://lookout.example/', opening_hours: '24/7', wikidata: 'Q99000001' } }] });
    };
    const ask = (lat) => get({ lat, lon: HAKONE.lon, r: 1000, live: 'osm' });
    const first = await ask(HAKONE.lat);
    assert.deepEqual(asked, ['overpass-api.de', 'overpass.kumi.systems'], 'both mirrors tried once');
    assert.equal(first.json.sources.find(s => s.id === 'osm').status, 'error');

    const second = await ask(HAKONE.lat + 0.05); // another spot: not cached
    assert.equal(asked.length, 2, 'no mirror asked while both rest');
    assert.equal(second.json.sources.find(s => s.id === 'osm').status, 'resting');

    t += 2 * 60 * 1000 + 1;
    up = true;
    const third = await ask(HAKONE.lat + 0.1);
    assert.deepEqual(asked.slice(2), ['overpass-api.de'], 'after the cooldown the first mirror is asked again');
    const lookout = third.json.results.find(r => r.name === 'Made-up Lookout');
    assert.ok(lookout.why.some(w => /OpenStreetMap has a Wikidata link, a website and opening hours/.test(w)), lookout.why.join(' | '));
});
