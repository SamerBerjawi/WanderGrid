// Planned routes API (WG-12): owner-only records (admins not exempt), validation, the Moves switch, backup, and the
// elevation lookup with the network replaced. All routes and people are made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');
const elevation = require('../../outdoor/elevation');

let srv, admin, member, other;
const realFetch = elevation.state.fetch;
before(async () => { srv = await startTestServer(); });
after(async () => { elevation.state.fetch = realFetch; await srv.close(); });
beforeEach(async () => {
    elevation.state.fetch = async () => { throw new Error('no network in this test'); };
    await srv.reset();
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
    other = (await srv.api('POST', '/api/auth/register', { body: { name: 'Other', email: 'other@test.dev', password: 'other-pass-1' } })).json;
});

let n = 0;
const route = (over = {}) => ({ id: `route-aaaaaaaa-${String(++n).padStart(4, '0')}`, name: 'Made-up ridge loop', sport: 'hike', source: 'drawn', points: [[46.0, 7.0, 1200], [46.01, 7.01, 1350], [46.0, 7.0, 1200]], elevationSource: 'open-meteo', ...over });
const post = (body, token = member.token) => srv.api('POST', '/api/planned-routes', { token, body });

test('planned routes are owner-only: other members and admins neither read nor change them', async () => {
    const body = route();
    const res = await post(body);
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal(res.json.ownerId, member.user.id);
    assert.equal((await srv.api('GET', '/api/planned-routes', { token: member.token })).json.length, 1);
    assert.equal((await srv.api('GET', '/api/planned-routes', { token: other.token })).json.length, 0);
    assert.equal((await srv.api('GET', '/api/planned-routes', { token: admin.token })).json.length, 0);
    assert.equal((await srv.api('PUT', `/api/planned-routes/${body.id}`, { token: admin.token, body: { ...res.json, name: 'x' } })).status, 403);
    assert.equal((await srv.api('DELETE', `/api/planned-routes/${body.id}`, { token: other.token })).status, 403);
    const linked = await srv.api('PUT', `/api/planned-routes/${body.id}`, { token: member.token, body: { ...res.json, activityId: 'act-made-up-1' } });
    assert.equal(linked.status, 200);
    assert.equal(linked.json.activityId, 'act-made-up-1');
    assert.equal((await srv.api('GET', '/api/activities', { token: member.token })).json.length, 0, 'linking creates no activity');
    assert.equal((await srv.api('DELETE', `/api/planned-routes/${body.id}`, { token: member.token })).status, 200);
});

test('validation: id, sport, points, elevations and a day only with a trip', async () => {
    assert.equal((await post(route({ sport: 'run' }))).status, 400);
    assert.equal((await post(route({ points: [[46, 7]] }))).status, 400);
    assert.equal((await post(route({ points: [[46, 7], [95, 7]] }))).status, 400);
    assert.equal((await post(route({ points: [[46, 7, 12000], [46.1, 7, 0]] }))).status, 400);
    assert.equal((await post(route({ date: '2027-06-01' }))).status, 400);
    assert.equal((await post(route({ id: 'nope' }))).status, 400);
    assert.equal((await post(route({ points: [[46, 7, null], [46.1, 7]], elevationSource: 'none', tripId: 'trip-x', date: '2027-06-01', source: 'gpx' }))).status, 201);
});

test('the Moves switch refuses changes but keeps reading; backup carries planned routes', async () => {
    assert.equal((await post(route())).status, 201);
    const off = await srv.api('PATCH', '/api/settings', { token: admin.token, body: { modules: { disabled: ['activities'] } } });
    assert.equal(off.status, 200, JSON.stringify(off.json));
    assert.equal((await post(route())).status, 403);
    assert.equal((await srv.api('GET', '/api/planned-routes', { token: member.token })).status, 200);
    assert.equal((await srv.api('POST', '/api/outdoor/elevation', { token: member.token, body: { points: [[46, 7]] } })).status, 403);
    assert.equal((await srv.api('PATCH', '/api/settings', { token: admin.token, body: { modules: { disabled: [] } } })).status, 200);
    assert.equal((await post(route())).status, 201);
    const backup = await srv.api('GET', '/api/backup', { token: admin.token });
    assert.equal(backup.status, 200);
    assert.equal(backup.json.planned_routes.length, 2);
});

test('elevation: looked up in chunks of 100, cached, unknown kept as null, failures and bad input said', async () => {
    const urls = [];
    elevation.state.fetch = async (url) => {
        urls.push(url);
        const lats = new URL(url).searchParams.get('latitude').split(',');
        return { ok: true, json: async () => ({ elevation: lats.map((_, i) => (i === 1 ? 'x' : 100 + i)) }) };
    };
    const points = Array.from({ length: 150 }, (_, i) => [46 + i / 1000, 7]);
    const res = await srv.api('POST', '/api/outdoor/elevation', { token: member.token, body: { points } });
    assert.equal(res.status, 200);
    assert.equal(res.json.status, 'ok');
    assert.equal(res.json.elevations.length, 150);
    assert.equal(res.json.elevations[0], 100);
    assert.equal(res.json.elevations[1], null);
    assert.match(res.json.attribution, /Copernicus/);
    assert.equal(urls.length, 2);
    await srv.api('POST', '/api/outdoor/elevation', { token: member.token, body: { points: points.slice(0, 10) } });
    assert.equal(urls.length, 2, 'cached positions are not asked again');
    elevation.state.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const failed = await srv.api('POST', '/api/outdoor/elevation', { token: member.token, body: { points: [[10, 10]] } });
    assert.deepEqual([failed.json.status, failed.json.elevations], ['error', [null]]);
    assert.equal((await srv.api('POST', '/api/outdoor/elevation', { token: member.token, body: { points: [] } })).status, 400);
    assert.equal((await srv.api('POST', '/api/outdoor/elevation', { token: member.token, body: { points: [[91, 0]] } })).status, 400);
    assert.equal((await srv.api('POST', '/api/outdoor/elevation', { body: { points: [[1, 1]] } })).status, 401);
});
