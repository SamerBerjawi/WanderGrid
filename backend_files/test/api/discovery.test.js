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
beforeEach(() => { discovery.state.fetch = async () => { throw new Error('no network in this test'); }; discovery.state.now = realNow; });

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
