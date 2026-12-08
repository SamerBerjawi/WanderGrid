// Places API (WG-03): shared place identities, provider ids, nearby search, match preview, merge/unmerge, saved
// places, trip item links and backup/restore. All places and positions are made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');

let srv, admin, member, other;
before(async () => { srv = await startTestServer(); });
after(async () => { await srv.close(); });
beforeEach(async () => {
    await srv.reset();
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
    other = (await srv.api('POST', '/api/auth/register', { body: { name: 'Other', email: 'other@test.dev', password: 'other-pass-1' } })).json;
});

const add = (body, token = member.token) => srv.api('POST', '/api/places', { token, body });
const square = (over = {}) => ({ name: 'Fountain Square', lat: 10, lon: 20, category: 'sight', ...over });

test('places need a session; members add and everyone reads', async () => {
    assert.equal((await srv.api('GET', '/api/places')).status, 401);
    const res = await add(square());
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.match(res.json.id, /^place-/);
    assert.equal(res.json.createdBy, member.user.id);
    assert.equal(res.json.version, 1);
    const list = (await srv.api('GET', '/api/places', { token: other.token })).json;
    assert.deepEqual(list.map(p => p.id), [res.json.id]);
    assert.equal((await srv.api('GET', `/api/places/${res.json.id}`, { token: other.token })).json.name, 'Fountain Square');
    assert.equal((await srv.api('GET', '/api/places/place-missing-000', { token: other.token })).status, 404);
});

test('validation rejects bad positions, categories and copied provider data', async () => {
    assert.equal((await add(square({ lat: 95 }))).status, 400);
    assert.equal((await add(square({ category: 'castle' }))).status, 400);
    assert.equal((await add(square({ refs: [{ provider: 'wikidata', externalId: 'Q1', rating: 4.5 }] }))).status, 400);
    assert.equal((await add(square({ id: 'not-a-place' }))).status, 400);
});

test('a provider id belongs to one live place', async () => {
    const first = (await add(square({ refs: [{ provider: 'wikidata', externalId: 'Q42' }] }))).json;
    const dup = await add(square({ name: 'Elsewhere', lat: 11, refs: [{ provider: 'wikidata', externalId: 'Q42' }] }), other.token);
    assert.equal(dup.status, 409);
    assert.equal(dup.json.placeId, first.id);
    // Nothing half-written: the failed place is not stored.
    assert.equal((await srv.api('GET', '/api/places', { token: other.token })).json.length, 1);
});

test('only the creator or an admin edits a place; versions guard edits', async () => {
    const p = (await add(square())).json;
    assert.equal((await srv.api('PUT', `/api/places/${p.id}`, { token: other.token, body: { ...p, name: 'Mine now' } })).status, 403);
    const ok = await srv.api('PUT', `/api/places/${p.id}`, { token: member.token, body: { ...p, name: 'Fountain Sq.', createdBy: other.user.id } });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.version, 2);
    assert.equal(ok.json.createdBy, member.user.id, 'the creator cannot be changed');
    assert.equal((await srv.api('PUT', `/api/places/${p.id}`, { token: admin.token, body: { ...p, name: 'Stale' } })).status, 409);
    assert.equal((await srv.api('PUT', `/api/places/${p.id}`, { token: admin.token, body: { ...ok.json, name: 'Fixed' } })).json.name, 'Fixed');
});

test('nearby: nearest first, within the radius, across 180°', async () => {
    const a = (await add(square({ name: 'East edge', lat: -16.8, lon: 179.999 }))).json;
    const b = (await add(square({ name: 'West edge', lat: -16.8, lon: -179.999 }))).json;
    await add(square({ name: 'Far', lat: -16.8, lon: 179.9 }));
    const near = (await srv.api('GET', '/api/places/near?lat=-16.8&lon=179.9995&r=500', { token: other.token })).json;
    assert.deepEqual(near.map(m => m.place.id), [a.id, b.id]);
    assert.ok(near[0].distanceM < near[1].distanceM);
    assert.equal((await srv.api('GET', '/api/places/near?lat=x&lon=1', { token: other.token })).status, 400);
    assert.equal((await srv.api('GET', '/api/places/near?lat=1&lon=1&r=999999', { token: other.token })).status, 400);
});

test('match preview finds same and maybe places and writes nothing', async () => {
    const p = (await add(square({ refs: [{ provider: 'osm', externalId: 'node/7' }] }))).json;
    await add(square({ name: 'Fountain Square Market', lat: 10.001 }));
    const byPos = (await srv.api('POST', '/api/places/match', { token: other.token, body: { name: 'fountain square', lat: 10.0003, lon: 20, category: 'sight' } })).json;
    assert.deepEqual(byPos.matches.map(m => [m.place.name, m.verdict]), [['Fountain Square', 'same'], ['Fountain Square Market', 'maybe']]);
    const byRef = (await srv.api('POST', '/api/places/match', { token: other.token, body: { refs: [{ provider: 'osm', externalId: 'node/7' }] } })).json;
    assert.equal(byRef.matches[0].place.id, p.id);
    assert.equal(byRef.matches[0].verdict, 'same');
    assert.equal((await srv.api('POST', '/api/places/match', { token: other.token, body: { name: 'x' } })).status, 400);
    assert.equal((await srv.api('GET', '/api/places', { token: other.token })).json.length, 2);
});

test('merge moves provider ids to the survivor; unmerge undoes it exactly', async () => {
    const t = (await add(square({ refs: [{ provider: 'osm', externalId: 'node/1' }] }))).json;
    const s = (await add(square({ name: 'Plaza Fuente', lat: 10.0002, locality: 'Oldtown', refs: [{ provider: 'wikidata', externalId: 'Q9' }] }))).json;
    assert.equal((await srv.api('POST', '/api/places/merge', { token: other.token, body: { targetId: t.id, sourceId: s.id } })).status, 403);
    assert.equal((await srv.api('POST', '/api/places/merge', { token: member.token, body: { targetId: t.id, sourceId: s.id, targetVersion: 99 } })).status, 409);
    const m = await srv.api('POST', '/api/places/merge', { token: member.token, body: { targetId: t.id, sourceId: s.id } });
    assert.equal(m.status, 200, JSON.stringify(m.json));
    assert.equal(m.json.source.mergedInto, t.id);
    assert.deepEqual(m.json.target.aliases, ['Plaza Fuente']);
    // The live list hides the merged place; asking by id still finds it (old links resolve).
    assert.deepEqual((await srv.api('GET', '/api/places', { token: member.token })).json.map(p => p.id), [t.id]);
    assert.equal((await srv.api('GET', `/api/places?ids=${s.id}`, { token: member.token })).json[0].mergedInto, t.id);
    const byRef = (await srv.api('POST', '/api/places/match', { token: member.token, body: { refs: [{ provider: 'wikidata', externalId: 'Q9' }] } })).json;
    assert.equal(byRef.matches[0].place.id, t.id);
    assert.equal((await srv.api('PUT', `/api/places/${s.id}`, { token: member.token, body: { ...m.json.source } })).status, 409);
    assert.equal((await srv.api('POST', '/api/places/merge', { token: member.token, body: { targetId: t.id, sourceId: s.id } })).status, 409);

    const u = await srv.api('POST', '/api/places/unmerge', { token: member.token, body: { targetId: t.id, sourceId: s.id } });
    assert.equal(u.status, 200, JSON.stringify(u.json));
    assert.equal(u.json.source.mergedInto, undefined);
    assert.deepEqual(u.json.target.aliases, []);
    assert.equal(u.json.target.locality, undefined);
    const back = (await srv.api('POST', '/api/places/match', { token: member.token, body: { refs: [{ provider: 'wikidata', externalId: 'Q9' }] } })).json;
    assert.equal(back.matches[0].place.id, s.id);
});

test('saved places are owner-only, admins included', async () => {
    const p = (await add(square())).json;
    const body = { id: 'saved-aaaaaaaa-0001', placeId: p.id, note: 'Go early', tags: ['coffee'], rating: 4 };
    const res = await srv.api('POST', '/api/saved-places', { token: member.token, body });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal(res.json.ownerId, member.user.id);
    assert.equal((await srv.api('GET', '/api/saved-places', { token: member.token })).json.length, 1);
    assert.equal((await srv.api('GET', '/api/saved-places', { token: admin.token })).json.length, 0);
    assert.equal((await srv.api('PUT', `/api/saved-places/${body.id}`, { token: admin.token, body: { ...body, note: 'x' } })).status, 403);
    assert.equal((await srv.api('POST', '/api/saved-places', { token: member.token, body: { ...body, id: 'saved-aaaaaaaa-0002', rating: 9 } })).status, 400);
    assert.equal((await srv.api('DELETE', `/api/saved-places/${body.id}`, { token: member.token })).status, 200);
});

test('trip items may link to a place id, and only to one', async () => {
    const p = (await add(square())).json;
    const trip = { id: 'trip-1', name: 'Test', participants: [member.user.id], activities: [{ id: 'a1', title: 'Square', placeId: p.id }] };
    assert.equal((await srv.api('POST', '/api/trips', { token: member.token, body: trip })).status, 201);
    const bad = { ...trip, id: 'trip-2', locations: [{ id: 'l1', name: 'x', placeId: 'Fountain Square' }] };
    assert.equal((await srv.api('POST', '/api/trips', { token: member.token, body: bad })).status, 400);
});

test('backup and restore keep places, merges, provider ids and saved places', async () => {
    const t = (await add(square({ refs: [{ provider: 'osm', externalId: 'node/1' }] }))).json;
    const s = (await add(square({ name: 'Plaza Fuente', lat: 10.0002, refs: [{ provider: 'wikidata', externalId: 'Q9' }] }))).json;
    await srv.api('POST', '/api/places/merge', { token: member.token, body: { targetId: t.id, sourceId: s.id } });
    await srv.api('POST', '/api/saved-places', { token: member.token, body: { id: 'saved-aaaaaaaa-0001', placeId: t.id, note: 'Go early' } });
    const backup = (await srv.api('GET', '/api/backup', { token: admin.token })).json;
    assert.equal(backup.places.length, 2);
    assert.equal(backup.saved_places.length, 1);

    await srv.api('POST', '/api/places', { token: member.token, body: square({ name: 'Added after backup', lat: 30 }) });
    const started = await srv.api('POST', '/api/restore', { token: admin.token, body: { data: backup, restoreOptions: { mode: 'replace', selectedCategories: { places: true } } } });
    assert.equal(started.status, 202, JSON.stringify(started.json));
    for (let i = 0; i < 200; i++) {
        const job = (await srv.api('GET', `/api/jobs/status/${started.json.jobId}`, { token: admin.token })).json;
        if (job.status === 'Completed') break;
        assert.notEqual(job.status, 'Failed', job.error);
        await new Promise(r => setTimeout(r, 25));
    }
    const live = (await srv.api('GET', '/api/places', { token: member.token })).json;
    assert.deepEqual(live.map(p => p.id), [t.id]);
    const byRef = (await srv.api('POST', '/api/places/match', { token: member.token, body: { refs: [{ provider: 'wikidata', externalId: 'Q9' }] } })).json;
    assert.equal(byRef.matches[0].place.id, t.id, 'the id index is rebuilt with merges applied');
    assert.equal((await srv.api('GET', '/api/saved-places', { token: member.token })).json[0].note, 'Go early');

    const broken = { ...backup, places: [{ id: 'place-zzzzzzzz-0009', name: 'x', lat: 200, lon: 0 }] };
    assert.equal((await srv.api('POST', '/api/restore', { token: admin.token, body: { data: broken } })).status, 400);
});

test('saving the same place twice does not duplicate it', async () => {
    const body = square({ id: 'place-aaaaaaaa-0001' });
    assert.equal((await add(body)).status, 201);
    assert.equal((await add(body)).status, 409);
    assert.equal((await srv.api('GET', '/api/places', { token: member.token })).json.length, 1);
});

test('removing a Studio pack leaves places that point at it, and trips that link them', async () => {
    const started = await srv.api('POST', '/api/studio/packs/jp/install', { token: admin.token });
    assert.equal(started.status, 202);
    for (let i = 0; i < 400; i++) {
        const job = (await srv.api('GET', `/api/jobs/status/${started.json.jobId}`, { token: admin.token })).json;
        if (job.status === 'Completed' || job.status === 'Failed') { assert.equal(job.status, 'Completed', job.error); break; }
        await new Promise(r => setTimeout(r, 25));
    }
    const p = (await add(square({ name: 'Made-up temple', refs: [{ provider: 'studio', externalId: 'jp:some-place' }] }))).json;
    const trip = { id: 'trip-1', name: 'Test', participants: [member.user.id], activities: [{ id: 'a1', title: 'Made-up temple', placeId: p.id }] };
    assert.equal((await srv.api('POST', '/api/trips', { token: member.token, body: trip })).status, 201);
    assert.equal((await srv.api('DELETE', '/api/studio/packs/jp', { token: admin.token })).status, 200);
    const kept = (await srv.api('GET', `/api/places/${p.id}`, { token: member.token })).json;
    assert.deepEqual(kept.refs, [{ provider: 'studio', externalId: 'jp:some-place' }]);
    const trips = (await srv.api('GET', '/api/trips', { token: member.token })).json;
    assert.equal(trips.find(t => t.id === 'trip-1').activities[0].placeId, p.id);
});
