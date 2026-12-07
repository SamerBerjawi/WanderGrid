// Visits and collections API (WG-04): owner-only records (admins not exempt), one visit per trip item, repeat
// visits, merged places, a collection's resolved places, backup and restore. All places, trips and people are made up.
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

const addPlace = async (over = {}) => (await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Tile Museum', lat: 10, lon: 20, category: 'museum', ...over } })).json;
let n = 0;
const vid = () => `visit-aaaaaaaa-${String(++n).padStart(4, '0')}`;
const visit = (placeId, over = {}) => ({ id: vid(), placeId, outcome: 'visited', date: '2025-05-04', ...over });
const post = (path, body, token = member.token) => srv.api('POST', path, { token, body });

test('visits are owner-only: other members and admins neither read nor change them', async () => {
    const p = await addPlace();
    const body = visit(p.id, { rating: 5, note: 'Blue tiles' });
    const res = await post('/api/visits', body);
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal(res.json.ownerId, member.user.id);
    assert.equal((await srv.api('GET', '/api/visits', { token: member.token })).json.length, 1);
    assert.equal((await srv.api('GET', '/api/visits', { token: other.token })).json.length, 0);
    assert.equal((await srv.api('GET', '/api/visits', { token: admin.token })).json.length, 0);
    assert.equal((await srv.api('PUT', `/api/visits/${body.id}`, { token: admin.token, body: { ...res.json, note: 'x' } })).status, 403);
    assert.equal((await srv.api('DELETE', `/api/visits/${body.id}`, { token: other.token })).status, 403);
    const forged = await srv.api('PUT', `/api/visits/${body.id}`, { token: member.token, body: { ...res.json, ownerId: other.user.id } });
    assert.equal(forged.json.ownerId, member.user.id, 'the owner cannot be changed');
    assert.equal((await srv.api('GET', '/api/visits')).status, 401);
});

test('validation: outcome, precision, ratings only on visits that happened', async () => {
    const p = await addPlace();
    assert.equal((await post('/api/visits', visit(p.id, { outcome: 'planned' }))).status, 400);
    assert.equal((await post('/api/visits', visit(p.id, { precision: 'month', date: '2025-05-04' }))).status, 400);
    assert.equal((await post('/api/visits', visit(p.id, { outcome: 'skipped', rating: 3 }))).status, 400);
    assert.equal((await post('/api/visits', visit(p.id, { precision: 'year', date: '2019' }))).status, 201);
});

test('repeat visits are separate; one visit per trip item, a second answer is refused with the existing id', async () => {
    const p = await addPlace();
    assert.equal((await post('/api/visits', visit(p.id, { date: '2023-07-02', rating: 3 }))).status, 201);
    assert.equal((await post('/api/visits', visit(p.id, { date: '2025-05-04', rating: 5 }))).status, 201);
    const first = visit(p.id, { tripId: 'trip-1', itemId: 'a1', itemKind: 'activity', source: 'trip' });
    assert.equal((await post('/api/visits', first)).status, 201);
    const again = await post('/api/visits', visit(p.id, { tripId: 'trip-1', itemId: 'a1', outcome: 'canceled' }));
    assert.equal(again.status, 409);
    assert.equal(again.json.visitId, first.id);
    // Another member answering for the same trip item is their own visit.
    assert.equal((await post('/api/visits', visit(p.id, { tripId: 'trip-1', itemId: 'a1' }), other.token)).status, 201);
    // Moving a visit onto an item that already has one is refused too.
    const loose = (await post('/api/visits', visit(p.id, { tripId: 'trip-1', itemId: 'a2' }))).json;
    assert.equal((await srv.api('PUT', `/api/visits/${loose.id}`, { token: member.token, body: { ...loose, itemId: 'a1' } })).status, 409);
    assert.equal((await srv.api('GET', '/api/visits', { token: member.token })).json.length, 4);
});

test('collections are owner-only and their places are resolved by the server', async () => {
    const tile = await addPlace();
    const coach = await addPlace({ name: 'Coach Museum', lat: 11 });
    const cafe = await addPlace({ name: 'Harbour Café', lat: 12, category: 'food' });
    for (const p of [tile, coach, cafe]) await post('/api/saved-places', { id: `saved-${p.id.slice(6)}`, placeId: p.id });
    await post('/api/visits', visit(tile.id));
    const manual = { id: 'collection-aaaaaaaa-0001', name: 'Favourites', kind: 'manual', placeIds: [cafe.id, tile.id] };
    assert.equal((await post('/api/collections', manual)).status, 201);
    const smart = { id: 'collection-aaaaaaaa-0002', name: 'Museums to see', kind: 'smart', rule: { v: 1, match: 'all', conditions: [{ field: 'category', values: ['museum'] }, { field: 'state', values: ['not_visited'] }] } };
    assert.equal((await post('/api/collections', smart)).status, 201);
    assert.equal((await post('/api/collections', { ...smart, id: 'collection-aaaaaaaa-0003', rule: { ...smart.rule, v: 9 } })).status, 400);

    const m = await srv.api('GET', `/api/collections/${manual.id}/places`, { token: member.token });
    assert.deepEqual(m.json.map(p => p.name), ['Harbour Café', 'Tile Museum']);
    const s = await srv.api('GET', `/api/collections/${smart.id}/places`, { token: member.token });
    assert.deepEqual(s.json.map(p => p.name), ['Coach Museum']);

    // A second visit or an edit is followed without rewriting the collection.
    await post('/api/visits', visit(coach.id));
    assert.deepEqual((await srv.api('GET', `/api/collections/${smart.id}/places`, { token: member.token })).json, []);

    assert.equal((await srv.api('GET', '/api/collections', { token: admin.token })).json.length, 0);
    assert.equal((await srv.api('GET', `/api/collections/${manual.id}/places`, { token: other.token })).status, 404);
    assert.equal((await srv.api('GET', `/api/collections/${manual.id}/places`, { token: admin.token })).status, 404);
    assert.equal((await srv.api('PUT', `/api/collections/${manual.id}`, { token: admin.token, body: { ...manual, name: 'x' } })).status, 403);
});

test('merging places keeps visits and manual collections pointing at the surviving place; unmerge gives them back', async () => {
    const tile = await addPlace();
    const copy = await addPlace({ name: 'Tile Museum (copy)', lat: 10.0001 });
    await post('/api/visits', visit(copy.id, { rating: 4 }));
    await post('/api/collections', { id: 'collection-aaaaaaaa-0001', name: 'List', kind: 'manual', placeIds: [tile.id, copy.id] });
    const merged = await post('/api/places/merge', { targetId: tile.id, sourceId: copy.id });
    assert.equal(merged.status, 200, JSON.stringify(merged.json));
    const list = (await srv.api('GET', '/api/collections/collection-aaaaaaaa-0001/places', { token: member.token })).json;
    assert.deepEqual(list.map(p => p.id), [tile.id], 'both entries resolve to one place');
    const visited = { id: 'collection-aaaaaaaa-0002', name: 'Been', kind: 'smart', rule: { v: 1, match: 'all', conditions: [{ field: 'state', values: ['visited'] }] } };
    await post('/api/collections', visited);
    assert.deepEqual((await srv.api('GET', `/api/collections/${visited.id}/places`, { token: member.token })).json.map(p => p.id), [tile.id]);
    const un = await post('/api/places/unmerge', { targetId: tile.id, sourceId: copy.id });
    assert.equal(un.status, 200, JSON.stringify(un.json));
    const back = (await srv.api('GET', '/api/collections/collection-aaaaaaaa-0001/places', { token: member.token })).json;
    assert.deepEqual(back.map(p => p.id), [tile.id, copy.id]);
    // The visit record itself was never rewritten.
    assert.equal((await srv.api('GET', '/api/visits', { token: member.token })).json[0].placeId, copy.id);
});

test('backup and restore keep visits and collections', async () => {
    const p = await addPlace();
    await post('/api/visits', visit(p.id, { rating: 5 }));
    await post('/api/collections', { id: 'collection-aaaaaaaa-0001', name: 'Favourites', kind: 'manual', placeIds: [p.id] });
    const backup = (await srv.api('GET', '/api/backup', { token: admin.token })).json;
    assert.equal(backup.visits.length, 1);
    assert.equal(backup.collections.length, 1);
    await post('/api/visits', visit(p.id, { date: '2026-01-01' }));
    const started = await srv.api('POST', '/api/restore', { token: admin.token, body: { data: backup, restoreOptions: { mode: 'replace', selectedCategories: { places: true } } } });
    assert.equal(started.status, 202, JSON.stringify(started.json));
    for (let i = 0; i < 200; i++) {
        const job = (await srv.api('GET', `/api/jobs/status/${started.json.jobId}`, { token: admin.token })).json;
        if (job.status === 'Completed') break;
        assert.notEqual(job.status, 'Failed', job.error);
        await new Promise(r => setTimeout(r, 25));
    }
    const visits = (await srv.api('GET', '/api/visits', { token: member.token })).json;
    assert.deepEqual(visits.map(v => v.rating), [5]);
    assert.equal((await srv.api('GET', '/api/collections', { token: member.token })).json[0].name, 'Favourites');
});
