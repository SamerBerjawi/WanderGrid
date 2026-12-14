// Trip Studio API: destination packs (admins install, members read) and owner-only drafts.
// The uploaded pack is made up (test/fixtures/studioPack.js); the bundled pack is the real Japan pack.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');
const { studioPack } = require('../fixtures/studioPack');
const { parseSpec, encodePolyline6 } = require('../../routeStore');

let srv, admin, member;
before(async () => { srv = await startTestServer(); });
after(async () => { await srv.close(); });
beforeEach(async () => {
    await srv.reset();
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
});

const waitJob = async (jobId, token) => {
    for (let i = 0; i < 400; i++) {
        const job = (await srv.api('GET', `/api/jobs/status/${jobId}`, { token })).json;
        if (job?.status === 'Completed' || job?.status === 'Failed') return job;
        await new Promise((r) => setTimeout(r, 25));
    }
    throw new Error('job did not finish');
};
const upload = (doc, token = admin.token) => srv.api('POST', '/api/studio/packs/upload', {
    token, body: typeof doc === 'string' ? doc : JSON.stringify(doc), headers: { 'Content-Type': 'application/octet-stream' },
});
const installUpload = async (doc) => {
    const res = await upload(doc);
    assert.equal(res.status, 202, JSON.stringify(res.json));
    return waitJob(res.json.jobId, admin.token);
};

test('the catalog needs a session and starts empty', async () => {
    assert.equal((await srv.api('GET', '/api/studio/packs')).status, 401);
    const packs = (await srv.api('GET', '/api/studio/packs', { token: member.token })).json.packs;
    const jp = packs.find(p => p.id === 'jp');
    assert.equal(jp.status, 'not-installed');
    assert.equal(jp.bundled, true);
    assert.ok(jp.manifest.sources.length > 0);
    assert.deepEqual((await srv.api('GET', '/api/studio/destinations', { token: member.token })).json.destinations, []);
});

test('only admins install, upload or remove packs', async () => {
    assert.equal((await srv.api('POST', '/api/studio/packs/jp/install', { token: member.token })).status, 403);
    assert.equal((await upload(studioPack(), member.token)).status, 403);
    assert.equal((await srv.api('DELETE', '/api/studio/packs/jp', { token: member.token })).status, 403);
    assert.equal((await srv.api('POST', '/api/studio/packs/nope/install', { token: admin.token })).status, 404);
});

test('installing the bundled Japan pack makes its destinations and places readable to members', async () => {
    const started = await srv.api('POST', '/api/studio/packs/jp/install', { token: admin.token });
    assert.equal(started.status, 202);
    const job = await waitJob(started.json.jobId, admin.token);
    assert.equal(job.status, 'Completed', JSON.stringify(job));
    const jp = (await srv.api('GET', '/api/studio/packs', { token: member.token })).json.packs.find(p => p.id === 'jp');
    assert.equal(jp.status, 'ready');
    assert.equal(jp.installed.origin, 'bundled');
    const dests = (await srv.api('GET', '/api/studio/destinations?month=4&year=2027', { token: member.token })).json.destinations;
    const kyoto = dests.find(d => d.id === 'jp:kyoto');
    assert.ok(kyoto.placeCount > 5);
    assert.ok(kyoto.climateMonth && typeof kyoto.climateMonth.tmax === 'number');
    assert.ok(kyoto.seasonHighlights.some(s => /cherry|sakura/i.test(s.label)), JSON.stringify(kyoto.seasonHighlights));
    const detail = (await srv.api('GET', '/api/studio/destinations/jp:kyoto', { token: member.token })).json;
    assert.equal(detail.seasonMonths.every(s => s.months.length === 12), true);
    const places = (await srv.api('GET', '/api/studio/places?destination=jp:kyoto&limit=60', { token: member.token })).json;
    assert.ok(places.total > 5);
    const place = (await srv.api('GET', `/api/studio/places/${encodeURIComponent(places.places[0].id)}`, { token: member.token })).json;
    assert.ok(place.sources.length > 0);
    // Reinstalling the same file changes nothing.
    const again = await waitJob((await srv.api('POST', '/api/studio/packs/jp/install', { token: admin.token })).json.jobId, admin.token);
    assert.equal(again.status, 'Completed');
    assert.equal(again.result?.unchanged, true, JSON.stringify(again));
});

test('an uploaded pack installs, filters by season and updates atomically', async () => {
    assert.equal((await installUpload(studioPack())).status, 'Completed');
    const q = (url) => srv.api('GET', url, { token: member.token }).then(r => r.json);
    assert.deepEqual((await q('/api/studio/places?pack=tp&month=7&year=2027')).places.map(p => p.id), ['tp:harbour:museum', 'tp:valley:walk', 'tp:harbour:market']);
    const jan = await q('/api/studio/places?pack=tp&month=1&year=2027&inSeason=1');
    assert.deepEqual(jan.places.map(p => p.id), ['tp:valley:bloom-walk']);
    assert.equal((await q('/api/studio/places?pack=tp&q=market')).total, 1);
    assert.equal((await q('/api/studio/places?pack=tp&cats=museums-art')).total, 1);
    // A new version replaces the rows: a place it drops is gone, one it adds appears.
    const v2 = studioPack();
    v2.pack.version = '2026.02.01';
    v2.places = v2.places.filter(p => p.id !== 'tp:harbour:market');
    assert.equal((await installUpload(v2)).status, 'Completed');
    assert.equal((await q('/api/studio/places?pack=tp&all=1')).total, 4);
    const row = (await q('/api/studio/packs')).packs.find(p => p.id === 'tp');
    assert.equal(row.installed.version, '2026.02.01');
    assert.equal(row.previousVersion ?? null, null); // not exposed in the list; kept in the row
});

test('bad uploads are refused and the last good version stays', async () => {
    assert.equal((await installUpload(studioPack())).status, 'Completed');
    assert.equal((await upload('{not json')).status, 400);
    const bad = studioPack();
    bad.pack.version = '2026.03.01';
    bad.places[0].summary = '<script>x</script>';
    const res = await upload(bad);
    assert.equal(res.status, 422);
    assert.ok(res.json.details.some(e => /markup/.test(e)));
    const row = (await srv.api('GET', '/api/studio/packs', { token: admin.token })).json.packs.find(p => p.id === 'tp');
    assert.equal(row.status, 'ready');
    assert.equal(row.installed.version, '2026.01.01');
    assert.equal((await srv.api('GET', '/api/studio/places?pack=tp&all=1', { token: member.token })).json.total, 5);
});

test('an installed pack exports as a pack file that installs again (admins only)', async () => {
    assert.equal((await srv.api('GET', '/api/studio/packs/tp/export', { token: admin.token })).status, 404);
    assert.equal((await installUpload(studioPack())).status, 'Completed');
    assert.equal((await srv.api('GET', '/api/studio/packs/tp/export', { token: member.token })).status, 403);
    const res = await srv.api('GET', '/api/studio/packs/tp/export', { token: admin.token });
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-disposition'), /attachment; filename="tp-2026\.01\.01\.json"/);
    const original = studioPack();
    const doc = res.json;
    const ids = (list) => list.map(r => r.id).sort();
    assert.equal(doc.format, original.format);
    assert.deepEqual(doc.pack.sources, original.pack.sources);
    assert.deepEqual(doc.places.map(p => p.id), ids(original.places));
    assert.deepEqual(doc.places.find(p => p.id === 'tp:harbour:museum'), original.places.find(p => p.id === 'tp:harbour:museum'));
    assert.equal(doc.destinations.length, original.destinations.length);
    // The file round-trips: removed, then uploaded again, it serves the same places.
    assert.equal((await srv.api('DELETE', '/api/studio/packs/tp', { token: admin.token })).status, 200);
    assert.equal((await installUpload(doc)).status, 'Completed');
    assert.equal((await srv.api('GET', '/api/studio/places?pack=tp&all=1', { token: member.token })).json.total, original.places.length);
});

test('pack credits name each source licence and every image author', async () => {
    const { packCredits, packFromCatalog, validatePack } = await import('../../tripStudio/packCore.mjs');
    const doc = studioPack();
    doc.places[0].image = { file: 'Harbour view.jpg', author: 'A. Tester', license: 'CC BY-SA 4.0', ratio: 1.5 };
    const text = packCredits(doc);
    assert.match(text, /Test editors \(https:\/\/example\.org\/\)\. Licence: editorial\. Retrieved 2026-01-01\./);
    assert.match(text, /Harbour view\.jpg: A\. Tester, CC BY-SA 4\.0 \(https:\/\/commons\.wikimedia\.org\/wiki\/File:Harbour_view\.jpg\)/);
    // Rebuilding from a manifest keeps a valid document.
    const { manifest } = validatePack(doc);
    assert.equal(validatePack(packFromCatalog(manifest, doc)).ok, true);
});

test('live details: sources listed without keys, nothing paid called until a key is set, keys stay masked', async () => {
    const providers = (await srv.api('GET', '/api/studio/providers', { token: member.token })).json.providers;
    assert.deepEqual(providers.map(p => [p.id, p.configured, p.needsKey]), [['tripadvisor', false, true], ['google', false, true], ['wikipedia', true, false], ['osm', true, false], ['commons', true, false]]);
    assert.ok(providers.every(p => p.storage && p.credit), 'each source says what is kept and how it is credited');
    assert.equal((await srv.api('GET', '/api/studio/places/tp:nope/live', { token: member.token })).status, 404);
    assert.equal((await installUpload(studioPack())).status, 'Completed');
    const live = await srv.api('GET', '/api/studio/places/tp:harbour:museum/live?providers=tripadvisor,google,wikipedia', { token: member.token });
    assert.equal(live.status, 200);
    assert.equal(live.headers.get('x-robots-tag'), 'noindex');
    assert.deepEqual(live.json.results.map(r => [r.provider, r.status]), [['tripadvisor', 'not-configured'], ['google', 'not-configured'], ['wikipedia', 'no-match']]);
    // The placeholder key: saved by an admin, held by the server, shown to nobody.
    await srv.api('PATCH', '/api/settings', { token: admin.token, body: { tripadvisorApiKey: 'ta-made-up-key' } });
    const s = (await srv.api('GET', '/api/settings', { token: admin.token })).json;
    assert.equal(s.tripadvisorApiKey, '••••••••');
    assert.equal(s.configuredKeys.tripadvisorApiKey, true);
    assert.equal(s.configuredKeys.googlePlacesApiKey, false);
    assert.equal((await srv.api('GET', '/api/studio/providers', { token: member.token })).json.providers[0].configured, true);
    assert.equal((await srv.api('POST', '/api/integrations/test-key/tripadvisor', { token: member.token })).status, 403);
    const noGoogle = (await srv.api('POST', '/api/integrations/test-key/google', { token: admin.token })).json;
    assert.equal(noGoogle.success, false);
    assert.match(noGoogle.message, /No key/);
});

test('open sources: inputs are checked before anything is fetched', async () => {
    assert.equal((await srv.api('GET', '/api/studio/advice/JP')).status, 401);
    assert.equal((await srv.api('GET', '/api/studio/advice/japan', { token: member.token })).status, 400);
    assert.equal((await srv.api('GET', '/api/studio/destinations/tp:nowhere/guide', { token: member.token })).status, 404);
    assert.equal((await srv.api('GET', '/api/studio/destinations/tp:nowhere/forecast', { token: member.token })).status, 404);
    const bad = await srv.api('POST', '/api/studio/transit', { token: member.token, body: { legs: [
        { id: 'a', from: { lat: 95, lon: 0 }, to: { lat: 1, lon: 1 }, date: '2027-04-01' },
        { id: 'b', from: { lat: 1, lon: 1 }, to: { lat: 2, lon: 2 }, date: 'soon' },
    ] } });
    assert.equal(bad.status, 200);
    assert.deepEqual(bad.json.legs.map(l => [l.id, l.status]), [['a', 'invalid'], ['b', 'invalid']]);
    assert.equal(bad.json.source.name, 'Transitous');
});

test('removing a pack removes its catalog rows and nothing else', async () => {
    assert.equal((await installUpload(studioPack())).status, 'Completed');
    const draft = await srv.api('POST', '/api/studio/drafts', { token: member.token, body: { id: 'd1', name: 'Harbour weekend', packId: 'tp', items: [{ placeId: 'tp:harbour:museum', state: 'must' }] } });
    assert.equal(draft.status, 201, JSON.stringify(draft.json));
    assert.equal((await srv.api('DELETE', '/api/studio/packs/tp', { token: admin.token })).status, 200);
    assert.equal((await srv.api('GET', '/api/studio/places?pack=tp&all=1', { token: member.token })).json.total, 0);
    const drafts = (await srv.api('GET', '/api/studio/drafts', { token: member.token })).json;
    assert.equal(drafts.length, 1);
    assert.equal(drafts[0].items[0].placeId, 'tp:harbour:museum');
});

test('drafts are owner-only, validated and versioned', async () => {
    const body = { id: 'draft-1', name: 'Spring in Kyoto', packId: 'jp', brief: { month: 4, year: 2027 }, destinations: [{ id: 'jp:kyoto', nights: 4 }], items: [{ placeId: 'jp:kyoto:kinkaku-ji', state: 'saved' }] };
    const created = await srv.api('POST', '/api/studio/drafts', { token: member.token, body });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.equal(created.json.ownerId, member.user.id);
    // Others, the admin included, neither see nor change it.
    assert.deepEqual((await srv.api('GET', '/api/studio/drafts', { token: admin.token })).json, []);
    assert.equal((await srv.api('PUT', '/api/studio/drafts/draft-1', { token: admin.token, body: { ...created.json, name: 'Taken' } })).status, 403);
    assert.equal((await srv.api('DELETE', '/api/studio/drafts/draft-1', { token: admin.token })).status, 403);
    // Owner updates; a stale version conflicts.
    const updated = await srv.api('PUT', '/api/studio/drafts/draft-1', { token: member.token, body: { ...created.json, items: [...body.items, { placeId: 'jp:kyoto:fushimi-inari-taisha', state: 'must' }] } });
    assert.equal(updated.status, 200, JSON.stringify(updated.json));
    assert.equal((await srv.api('PUT', '/api/studio/drafts/draft-1', { token: member.token, body: { ...created.json, name: 'Stale' } })).status, 409);
    // Validation.
    const bad = (b) => srv.api('POST', '/api/studio/drafts', { token: member.token, body: { id: 'x', name: 'x', ...b } }).then(r => r.status);
    assert.equal(await bad({ items: [{ placeId: 'jp:a', state: 'maybe' }] }), 400);
    assert.equal(await bad({ destinations: [{ id: 'jp:a', nights: 999 }] }), 400);
    assert.equal(await bad({ items: 'nope' }), 400);
    assert.equal(await bad({ pins: [{ placeId: 'jp:a', date: 'soon' }] }), 400);
    assert.equal((await srv.api('DELETE', '/api/studio/drafts/draft-1', { token: member.token })).status, 200);
});

test('the planner plans a draft from the installed pack only', async () => {
    const body = {
        packId: 'tp', brief: { start: '2027-01-02', nights: 3, pace: 'balanced' },
        destinations: [{ id: 'tp:harbour', nights: 3 }, { id: 'tp:valley', nights: 0 }],
        items: [{ placeId: 'tp:harbour:museum', state: 'must' }, { placeId: 'tp:valley:bloom-walk', state: 'must' }],
        windows: { from: '2027-01-01', to: '2027-03-31', nights: 3 },
    };
    assert.equal((await srv.api('POST', '/api/studio/plan', { body })).status, 401);
    assert.equal((await srv.api('POST', '/api/studio/plan', { token: member.token, body })).status, 404, 'pack not installed yet');
    assert.equal((await srv.api('POST', '/api/studio/plan', { token: member.token, body: { ...body, packId: '../x' } })).status, 400);
    await installUpload(studioPack());
    const res = await srv.api('POST', '/api/studio/plan', { token: member.token, body });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.plan.ok, true);
    assert.deepEqual(res.json.plan.stays.map(s => s.destinationId), ['tp:harbour']);
    assert.equal(res.json.plan.summary.mustPlaced, 2);
    assert.equal(res.json.months.length, 12);
    assert.equal(res.json.alternatives.length, 3);
    assert.ok(res.json.windows.length >= 1);
    assert.deepEqual(res.json.pack, { id: 'tp', version: '2026.01.01' });
});

test('the planner uses stored routes and your own times, and says which', async () => {
    // An earlier test queued the same rail leg; where the runner can reach (or fail to reach) the router, that lookup
    // may finish with an error and put the leg in the in-memory backoff, which outlives srv.reset(). Let it settle and
    // clear the backoff so this test starts with nothing known about the leg.
    const routes = srv.__test.routeService;
    await Promise.allSettled([...routes._internals.inFlight.values()]);
    routes.clearBackoff();
    await installUpload(studioPack());
    const body = {
        packId: 'tp', brief: { start: '2027-01-02', nights: 3 },
        destinations: [{ id: 'tp:harbour', nights: 3 }, { id: 'tp:valley', nights: 0 }],
        items: [{ placeId: 'tp:valley:walk', state: 'must' }],
    };
    // Nothing stored yet: the day trip is a straight-line estimate and the rail leg is queued (offline here).
    const first = (await srv.api('POST', '/api/studio/plan', { token: member.token, body })).json;
    const tripDay = (r) => r.plan.days.find(d => d.dayTrip);
    assert.equal(tripDay(first).dayTrip.basis, 'estimate');
    assert.equal(first.routesPending, 1);
    // A stored rail route for the pair: 60 km of track at 120 km/h plus 1 h = 1 h 30 each way.
    const spec = parseSpec({ id: 'x', mode: 'rail', coords: [[174.7, -41.2], [175.1, -41.5]] });
    await srv.pool.query('INSERT INTO cached_routes (route_key, payload) VALUES ($1, $2)',
        [spec.key, JSON.stringify({ status: 'ok', geometry: encodePolyline6([[174.7, -41.2], [175.1, -41.5]]), distanceKm: 60, durationMin: 90, attribution: 'test' })]);
    const second = (await srv.api('POST', '/api/studio/plan', { token: member.token, body })).json;
    assert.equal(tripDay(second).dayTrip.basis, 'routed');
    assert.equal(tripDay(second).dayTrip.hours, 3);
    assert.equal(second.routesPending, 0);
    // The person's own time wins.
    const third = (await srv.api('POST', '/api/studio/plan', { token: member.token, body: { ...body, transferTimes: [{ from: 'tp:valley', to: 'tp:harbour', hours: 0.75 }] } })).json;
    assert.equal(tripDay(third).dayTrip.basis, 'own');
    assert.equal(tripDay(third).dayTrip.hours, 1.5);
});

test('Phase 4: catalog cache invalidates cleanly on pack update/delete and open endpoints report unavailable with no-store', async () => {
    assert.equal((await installUpload(studioPack())).status, 'Completed');
    // Populate catalogCache via browse + plan reads.
    const dest1 = await srv.api('GET', '/api/studio/destinations?pack=tp', { token: member.token });
    assert.equal(dest1.json.destinations.length, 2);

    // Re-upload updated version with modified destination summary: cache must invalidate immediately.
    const updated = studioPack({ version: '2026.02.01' });
    updated.destinations[0].summary = 'Updated harbour summary.';
    assert.equal((await installUpload(updated)).status, 'Completed');
    const detail = await srv.api('GET', '/api/studio/destinations/tp:harbour', { token: member.token });
    assert.equal(detail.json.destination.summary, 'Updated harbour summary.');

    // Guide & forecast when external hosts are blocked report status: 'unavailable' with Cache-Control: no-store.
    const g = await srv.api('GET', '/api/studio/destinations/tp:harbour/guide', { token: member.token });
    assert.equal(g.status, 200);
    assert.equal(g.json.status, 'unavailable');
    assert.equal(g.json.guide, null);
    assert.match(String(g.headers.get('cache-control')), /no-store/);

    const f = await srv.api('GET', '/api/studio/destinations/tp:harbour/forecast', { token: member.token });
    assert.equal(f.status, 200);
    assert.equal(f.json.status, 'unavailable');
    assert.equal(f.json.forecast, null);
    assert.match(String(f.headers.get('cache-control')), /no-store/);

    // Deleting the pack clears the cache cleanly too.
    assert.equal((await srv.api('DELETE', '/api/studio/packs/tp', { token: admin.token })).status, 200);
    assert.equal((await srv.api('GET', '/api/studio/destinations/tp:harbour', { token: member.token })).status, 404);
});

test('Phase 5: /api/studio/events stays idle without key and returns validated cached events with Ticketmaster key', async () => {
    // 1. Without a Ticketmaster key, returns configured: false and zero network requests.
    const unconf = await srv.api('GET', '/api/studio/events?lat=35.68&lon=139.76&start=2026-10-01&end=2026-10-05', { token: member.token });
    assert.equal(unconf.status, 200);
    assert.deepEqual(unconf.json, { configured: false, events: [], source: null });

    // 2. With a key set in Settings, validates dates/coords and returns parsed + cached Ticketmaster events.
    await srv.api('PATCH', '/api/settings', { token: admin.token, body: { ticketmasterApiKey: 'tm-key-1' } });
    const bad = await srv.api('GET', '/api/studio/events?lat=35.68&lon=139.76&start=2026-10-10&end=2026-10-01', { token: member.token });
    assert.equal(bad.status, 400);

    const origFetch = global.fetch;
    let tmCalls = 0;
    global.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input?.url || '';
        if (url.includes('app.ticketmaster.com')) {
            tmCalls++;
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    _embedded: {
                        events: [{
                            id: 'tm-1',
                            name: 'Harbour Jazz Night',
                            dates: { start: { localDate: '2026-10-03', localTime: '20:00:00' } },
                            _embedded: { venues: [{ name: 'Harbour Arena' }] },
                            classifications: [{ genre: { name: 'Jazz' } }],
                            url: 'https://tickets.example.org/tm-1',
                        }],
                    },
                }),
            };
        }
        return origFetch(input, init);
    };
    try {
        const res1 = await srv.api('GET', '/api/studio/events?lat=35.68&lon=139.76&start=2026-10-01&end=2026-10-05', { token: member.token });
        assert.equal(res1.status, 200);
        assert.equal(res1.json.configured, true);
        assert.equal(res1.json.status, 'ok');
        assert.equal(res1.json.events.length, 1);
        assert.equal(res1.json.events[0].name, 'Harbour Jazz Night');

        const res2 = await srv.api('GET', '/api/studio/events?lat=35.68&lon=139.76&start=2026-10-01&end=2026-10-05', { token: member.token });
        assert.equal(res2.status, 200);
        assert.equal(tmCalls, 1, 'second lookup served from open cache');
    } finally {
        global.fetch = origFetch;
    }
});

test('/api/studio/places filters by trail difficulty and returns trail metadata on place cards', async () => {
    const doc = studioPack();
    const walk = doc.places.find(p => p.id === 'tp:valley:walk');
    walk.trail = { difficulty: 'moderate', distanceKm: 9.5, ascentM: 340, routeType: 'loop' };
    assert.equal((await installUpload(doc)).status, 'Completed');

    const mod = await srv.api('GET', '/api/studio/places?pack=tp&difficulty=moderate', { token: member.token });
    assert.equal(mod.status, 200);
    assert.deepEqual(mod.json.places.map(p => p.id), ['tp:valley:walk']);
    assert.deepEqual(mod.json.places[0].trail, { difficulty: 'moderate', distanceKm: 9.5, ascentM: 340, routeType: 'loop' });

    const alp = await srv.api('GET', '/api/studio/places?pack=tp&difficulty=alpine', { token: member.token });
    assert.equal(alp.status, 200);
    assert.equal(alp.json.total, 0);
});
