// Pack drafts built in the app (WG-29, D-34): admin-only; a build reads a made-up country through a fake network
// (test/fixtures/packWorld.js), the admin edits, adds a place and a season, rebuilds without losing edits, publishes
// into the catalog, cancels, deletes; drafts are in the backup. No real service is called.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');
const packDrafts = require('../../tripStudio/packDrafts');
const { packWorldFetch } = require('../fixtures/packWorld');

let srv, admin, member;
const real = { ...packDrafts.state };
before(async () => { srv = await startTestServer(); });
after(async () => { Object.assign(packDrafts.state, real); await srv.close(); });
beforeEach(async () => {
    await srv.reset();
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
    packDrafts.state.fetch = packWorldFetch().fetchImpl;
    packDrafts.state.sleep = async () => {};
    packDrafts.state.now = () => Date.parse('2026-12-08T12:00:00Z');
});

const BUILD = { countries: [{ code: 'ZZ', timezone: 'Europe/Brussels' }] };
const as = (token) => (method, url, body) => srv.api(method, url, { token, body });
const waitReady = async (id) => {
    for (let i = 0; i < 400; i++) {
        const d = (await as(admin.token)('GET', `/api/studio/pack-drafts/${id}`)).json;
        if (d.status !== 'building') return d;
        await new Promise(r => setTimeout(r, 10));
    }
    throw new Error('the build did not finish');
};
const built = async () => {
    const started = await as(admin.token)('POST', '/api/studio/pack-drafts', BUILD);
    assert.equal(started.status, 202, JSON.stringify(started.json));
    return waitReady(started.json.id);
};

test('only admins build, read and publish drafts; requests are checked', async () => {
    const m = as(member.token);
    assert.equal((await m('GET', '/api/studio/pack-drafts')).status, 403);
    assert.equal((await m('POST', '/api/studio/pack-drafts', BUILD)).status, 403);
    const a = as(admin.token);
    assert.equal((await a('POST', '/api/studio/pack-drafts', {})).status, 400);
    assert.match((await a('POST', '/api/studio/pack-drafts', { countries: [{ code: 'ZZ', timezone: 'Mars/Olympus' }] })).json.error, /time zone/);
    assert.match((await a('POST', '/api/studio/pack-drafts', { countries: [{ code: 'ZZ', timezone: 'Europe/Brussels' }, { code: 'ZY', timezone: 'Europe/Paris' }] })).json.error, /region article/);
    assert.equal((await a('GET', '/api/studio/pack-drafts/pd-00000000-0000-0000-0000-000000000000')).status, 404);
    assert.equal((await a('GET', '/api/studio/pack-drafts/not-an-id')).status, 404);
});

test('a build makes a reviewable draft that would publish a valid pack', async () => {
    const d = await built();
    assert.equal(d.status, 'ready', d.error);
    assert.equal(d.packId, 'zz');
    assert.equal(d.check.ok, true, JSON.stringify(d.check.errors));
    assert.deepEqual(d.check.counts, { destinations: 3, places: 15, seasons: 0, climate: 3 });
    assert.ok(d.gathered.report.some(r => r.rule === 'place:too-far' && !r.kept));
    const museum = d.pack.places.find(p => p.wikidata === 'Q991001');
    assert.equal(museum.duration.basis, 'rule');
    assert.equal(museum.duration.rule, 'duration:museum');
    // Listed without the heavy parts.
    const list = (await as(admin.token)('GET', '/api/studio/pack-drafts')).json.drafts;
    assert.equal(list.length, 1);
    assert.deepEqual(list[0].counts, { destinations: 3, places: 15 });
    assert.equal(list[0].gathered, undefined);
    // Nothing is in the catalog before publishing.
    assert.equal((await as(member.token)('GET', '/api/studio/destinations?pack=zz')).json.destinations?.length || 0, 0);
});

test('edits, an added place and a sourced season shape the pack; edits survive a rebuild; publish installs it', async () => {
    const a = as(admin.token);
    const d = await built();
    const museumId = d.gathered.curated.activities.find(x => x.qid === 'Q991001').id;
    const zooId = d.gathered.curated.activities.find(x => x.qid === 'Q991013').id;

    // Bad edits are refused with the reason.
    assert.match((await a('PATCH', `/api/studio/pack-drafts/${d.id}`, { edits: { places: { [museumId]: { dur: [90, 60, 30] } } } })).json.error, /dur/);
    assert.match((await a('PATCH', `/api/studio/pack-drafts/${d.id}`, { edits: { seasons: [{ id: 'fest', kind: 'event', label: 'Fest', dest: ['alpha-city'], start: '07-01', end: '07-10' }] } })).json.error, /source/);
    assert.match((await a('PATCH', `/api/studio/pack-drafts/${d.id}`, { edits: { places: { [museumId]: { summary: '<b>x</b>' } } } })).json.error, /plain text/);

    // A place added by its Wikidata id (the far abbey the rules left out), to Beta Town.
    const added = await a('POST', `/api/studio/pack-drafts/${d.id}/places`, { qid: 'Q991007', dest: 'beta-town' });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    assert.equal((await a('POST', `/api/studio/pack-drafts/${d.id}/places`, { qid: 'Q991007', dest: 'beta-town' })).status, 409);
    assert.equal((await a('POST', `/api/studio/pack-drafts/${d.id}/places`, { qid: 'Q991001', dest: 'beta-town' })).status, 409);
    const abbey = added.json.edits.added[0];

    const edits = {
        destinations: { 'alpha-city': { name: 'Alpha', nights: [2, 3, 5] } },
        places: { [zooId]: { off: true }, [museumId]: { summary: 'The country\'s main museum, rewritten by the admin.', dur: [90, 120, 180] } },
        added: [abbey],
        seasons: [{ id: 'harbour-fest', kind: 'event', label: 'Harbour festival', dest: ['alpha-city'], start: '07-01', end: '07-10', sourceName: 'Made-up festival site', sourceUrl: 'https://festival.example.org/dates' }],
    };
    // A client cannot invent an added place.
    assert.equal((await a('PATCH', `/api/studio/pack-drafts/${d.id}`, { edits: { ...edits, added: [{ ...abbey, qid: 'Q1' }] } })).status, 400);
    const saved = await a('PATCH', `/api/studio/pack-drafts/${d.id}`, { edits, title: 'Fakeland highlights' });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(saved.json.check.ok, true, JSON.stringify(saved.json.check.errors));
    const alpha = saved.json.pack.destinations.find(x => x.id === 'zz:alpha-city');
    assert.equal(alpha.name, 'Alpha');
    assert.deepEqual(alpha.stay, { min: 2, typical: 3, max: 5, basis: 'editorial', unit: 'nights' });
    assert.ok(alpha.sources.some(s => s.id === 'wandergrid-editorial' && s.fields.includes('stay')));
    assert.equal(saved.json.pack.places.some(p => p.wikidata === 'Q991013'), false, 'the zoo is switched off');
    const museum = saved.json.pack.places.find(p => p.wikidata === 'Q991001');
    assert.equal(museum.duration.basis, 'editorial');
    assert.ok(museum.sources.find(s => s.id === 'wandergrid-editorial').fields.includes('summary'));
    assert.equal(museum.sources.find(s => s.id === 'wikidata').fields.includes('summary'), false);
    assert.ok(saved.json.pack.places.some(p => p.wikidata === 'Q991007' && p.destinationId === 'zz:beta-town'));
    assert.equal(saved.json.pack.seasons[0].sources[0].url, 'https://festival.example.org/dates');

    // Rebuild: fresh sources, same edits, and what changed.
    const re = await a('POST', `/api/studio/pack-drafts/${d.id}/rebuild`);
    assert.equal(re.status, 202);
    const after = await waitReady(d.id);
    assert.equal(after.status, 'ready');
    assert.deepEqual(after.edits.places[zooId], { off: true });
    assert.equal(after.pack.places.some(p => p.wikidata === 'Q991013'), false);
    assert.deepEqual(after.changes, { destinationsAdded: [], destinationsRemoved: [], placesAdded: [], placesRemoved: [], hoursChanged: [] });

    // Publish: installed in the catalog under the draft's pack id, versioned by day.
    const pub = await a('POST', `/api/studio/pack-drafts/${d.id}/publish`);
    assert.equal(pub.status, 200, JSON.stringify(pub.json));
    assert.equal(pub.json.version, '2026.12.08');
    const packs = (await as(member.token)('GET', '/api/studio/packs')).json.packs;
    const zz = packs.find(p => p.id === 'zz');
    assert.equal(zz.status, 'ready');
    assert.equal(zz.installed.origin, 'builder');
    assert.equal(zz.manifest.title, 'Fakeland highlights');
    const again = await a('POST', `/api/studio/pack-drafts/${d.id}/publish`);
    assert.equal(again.json.version, '2026.12.08.1');
});

test('a running build can be cancelled; only one build runs at a time; drafts are in the backup and can be deleted', async () => {
    const a = as(admin.token);
    let release;
    const gate = new Promise(r => { release = r; });
    const world = packWorldFetch().fetchImpl;
    packDrafts.state.fetch = async (url, init) => { await gate; return world(url, init); };
    const started = await a('POST', '/api/studio/pack-drafts', BUILD);
    assert.equal(started.status, 202);
    assert.equal((await a('POST', '/api/studio/pack-drafts', BUILD)).status, 409);
    assert.equal((await a('POST', `/api/studio/pack-drafts/${started.json.id}/cancel`)).status, 200);
    release();
    const d = await waitReady(started.json.id);
    assert.equal(d.status, 'cancelled');
    assert.equal((await a('POST', `/api/studio/pack-drafts/${d.id}/cancel`)).status, 409);

    packDrafts.state.fetch = packWorldFetch().fetchImpl;
    const second = await built();
    assert.equal(second.packId, 'zz-2', 'a second draft of the same country gets its own pack id');
    const backup = (await a('GET', '/api/backup')).json;
    assert.equal(backup.studio_pack_drafts.length, 2);
    assert.equal((await a('DELETE', `/api/studio/pack-drafts/${d.id}`)).status, 200);
    assert.equal((await a('GET', '/api/studio/pack-drafts')).json.drafts.length, 1);
});

test('a source failure fails the build with its reason; a rebuild that fails keeps the last good draft', async () => {
    const a = as(admin.token);
    packDrafts.state.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const started = await a('POST', '/api/studio/pack-drafts', BUILD);
    const failed = await waitReady(started.json.id);
    assert.equal(failed.status, 'failed');
    assert.match(failed.error, /query\.wikidata\.org answered 503/);

    packDrafts.state.fetch = packWorldFetch().fetchImpl;
    const good = await built();
    packDrafts.state.fetch = async () => { throw new Error('offline'); };
    await a('POST', `/api/studio/pack-drafts/${good.id}/rebuild`);
    const after = await waitReady(good.id);
    assert.equal(after.status, 'failed');
    assert.match(after.error, /could not be reached/);
    assert.equal(after.check.ok, true, 'the last good result is still there');
});

test('TimeoutError reports timed out on the draft and logs structured failure details', async () => {
    const a = as(admin.token);
    const logged = [];
    const origError = console.error;
    console.error = (...args) => { logged.push(args.map(x => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')); };
    try {
        packDrafts.state.fetch = async () => {
            const e = new Error('The operation was aborted due to timeout');
            e.name = 'TimeoutError';
            throw e;
        };
        const started = await a('POST', '/api/studio/pack-drafts', BUILD);
        const failed = await waitReady(started.json.id);
        assert.equal(failed.status, 'failed');
        assert.match(failed.error, /query\.wikidata\.org timed out after 30s/);
        assert.ok(logged.some(line => line.includes('Pack builder failed') && line.includes('query.wikidata.org') && line.includes(started.json.id)), `Expected structured log, got: ${logged.join('\n')}`);
    } finally {
        console.error = origError;
    }
});

test('Phase 3: Wikidata search-place, enriched addPlace (local + heritage), and editable failed-draft scope', async () => {
    const a = as(admin.token);

    // 1. Place search endpoint (registered ahead of /:id route)
    const searched = await a('GET', '/api/studio/pack-drafts/search-place?q=Abbey');
    assert.equal(searched.status, 200);
    assert.ok(searched.json.results.some(r => r.qid === 'Q991007' && r.label === 'Far Abbey'));

    // 2. addPlace hydrates local label & missing heritage designation label
    const d = await built();
    const added = await a('POST', `/api/studio/pack-drafts/${d.id}/places`, { qid: 'Q991007', dest: 'beta-town' });
    assert.equal(added.status, 201, JSON.stringify(added.json));
    const abbey = added.json.pack.places.find(p => p.wikidata === 'Q991007');
    assert.equal(abbey.localName, 'Ferne Abtei');
    assert.deepEqual(abbey.heritage, ['UNESCO World Heritage in Danger']);

    // Cannot edit scope once draft has been built
    const scopeBlocked = await a('PATCH', `/api/studio/pack-drafts/${d.id}`, { scope: BUILD });
    assert.equal(scopeBlocked.status, 409);

    // 3. Failed draft before gather lets admin edit scope & retry cleanly
    packDrafts.state.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const badStart = await a('POST', '/api/studio/pack-drafts', { countries: [{ code: 'ZZ', timezone: 'Europe/Brussels' }], voyageTitle: 'Wrong Region' });
    const failed = await waitReady(badStart.json.id);
    assert.equal(failed.status, 'failed');

    const fixedScope = await a('PATCH', `/api/studio/pack-drafts/${failed.id}`, {
        scope: { countries: [{ code: 'ZZ', timezone: 'Europe/Brussels' }], voyageTitle: 'Fakeland', title: 'Fixed Fakeland' },
    });
    assert.equal(fixedScope.status, 200, JSON.stringify(fixedScope.json));
    assert.equal(fixedScope.json.scope.voyageTitle, 'Fakeland');
    assert.equal(fixedScope.json.title, 'Fixed Fakeland');

    packDrafts.state.fetch = packWorldFetch().fetchImpl;
    assert.equal((await a('POST', `/api/studio/pack-drafts/${failed.id}/rebuild`)).status, 202);
    const recovered = await waitReady(failed.id);
    assert.equal(recovered.status, 'ready', recovered.error);
    assert.equal(recovered.title, 'Fixed Fakeland');
    assert.equal(recovered.scope.voyageTitle, 'Fakeland');
    assert.equal(recovered.check.ok, true);
});

test('Phase 5: optional Geoapify enrichment in build and Gemini grounded polish in review', async () => {
    const a = as(admin.token);
    const world = packWorldFetch().fetchImpl;

    // 1. Geoapify disabled -> ai-enrich returns 400 when no Gemini key is set.
    const d = await built();
    assert.equal(d.aiAvailable, false);
    const noKey = await a('POST', `/api/studio/pack-drafts/${d.id}/ai-enrich`);
    assert.equal(noKey.status, 400);
    assert.match(noKey.json.error, /Gemini API key/);

    // 2. Configure Gemini + Geoapify keys in Settings; mock upstream fetch; verify AI polish validates and updates edits.
    await a('PATCH', '/api/settings', { geminiApiKey: 'gem-k', geoapifyApiKey: 'geo-k' });
    const dFull = (await a('GET', `/api/studio/pack-drafts/${d.id}`)).json;
    assert.equal(dFull.aiAvailable, true);
    const targetPlace = dFull.gathered.curated.activities[0];

    packDrafts.state.fetch = async (url, init) => {
        if (String(url).includes('generativelanguage.googleapis.com')) {
            return {
                ok: true,
                status: 200,
                json: async () => ({
                    candidates: [{
                        content: {
                            parts: [{
                                text: JSON.stringify({
                                    destinations: { 'alpha-city': { summary: 'Alpha City pairs grand museums with riverside parks.' } },
                                    places: { [targetPlace.id]: { summary: `${targetPlace.name} anchors the cultural quarter with notable collections.` } },
                                }),
                            }],
                        },
                    }],
                }),
            };
        }
        return world(url, init);
    };

    const polished = await a('POST', `/api/studio/pack-drafts/${d.id}/ai-enrich`);
    assert.equal(polished.status, 200, JSON.stringify(polished.json));
    assert.deepEqual(polished.json.aiUpdated, { destinations: 1, places: 1 });
    assert.equal(polished.json.check.ok, true);
    assert.equal(polished.json.pack.destinations.find(x => x.id === 'zz:alpha-city').summary, 'Alpha City pairs grand museums with riverside parks.');
});

test('Hiking & Nature options: validates focus/radius, persists scope options, and builds OSM trail places', async () => {
    const a = as(admin.token);
    assert.equal((await a('POST', '/api/studio/pack-drafts', { ...BUILD, focus: 'invalid' })).status, 400);
    assert.equal((await a('POST', '/api/studio/pack-drafts', { ...BUILD, natureRadiusKm: 50 })).status, 400);

    const world = packWorldFetch().fetchImpl;
    packDrafts.state.fetch = async (url, init) => {
        if (String(url).includes('qlever.cs.uni-freiburg.de/api/osm-planet')) {
            const q = decodeURIComponent(String(init?.body || ''));
            if (q.includes('route "hiking"')) {
                return {
                    ok: true,
                    status: 200,
                    json: async () => ({
                        results: {
                            bindings: [{
                                e: { value: 'https://www.openstreetmap.org/relation/888111' },
                                name: { value: 'Lakeside Path' },
                                sac: { value: 'hiking' },
                                dist: { value: '6.2 km' },
                                ascent: { value: '180 m' },
                                roundtrip: { value: 'yes' },
                                pt: { value: 'POINT(4.02 50.01)' },
                            }],
                        },
                    }),
                };
            }
        }
        return world(url, init);
    };

    const started = await a('POST', '/api/studio/pack-drafts', {
        ...BUILD,
        focus: 'nature-hiking',
        includeTrails: true,
        natureRadiusKm: 25,
    });
    assert.equal(started.status, 202, JSON.stringify(started.json));
    assert.equal(started.json.scope.focus, 'nature-hiking');
    assert.equal(started.json.scope.includeTrails, true);
    assert.equal(started.json.scope.natureRadiusKm, 25);

    const done = await waitReady(started.json.id);
    assert.equal(done.status, 'ready', done.error);
    assert.equal(done.check.ok, true, JSON.stringify(done.check.errors));
    const trail = done.pack.places.find(p => p.name === 'Lakeside Path');
    assert.ok(trail, 'OSM hiking route built into draft pack');
    assert.deepEqual(trail.trail, { difficulty: 'easy', distanceKm: 6.2, ascentM: 180, routeType: 'loop', sacScale: 'hiking' });
});
