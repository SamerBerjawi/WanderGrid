// Hike, Bike, Run 3D city map: the Mapbox token is public (pk.), set by an admin or the host, read by members.
// The tokens here are made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');

const PK = 'pk.eyJ1IjoibWFkZS11cCJ9.madeUpMadeUpMadeUp12';
const SK = 'sk.eyJ1IjoibWFkZS11cCJ9.madeUpMadeUpMadeUp12';

let srv, admin, partner;
before(async () => { srv = await startTestServer(); });
after(async () => { delete process.env.INTEGRATIONS_MAPBOX_TOKEN; await srv.close(); });
beforeEach(async () => {
    delete process.env.INTEGRATIONS_MAPBOX_TOKEN;
    await srv.reset();
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    partner = (await srv.api('POST', '/api/auth/register', { body: { name: 'Partner', email: 'partner@test.dev', password: 'partner-pass-1' } })).json;
});

test('no token means no 3D city map', async () => {
    const res = await srv.api('GET', '/api/map/config', { token: partner.token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, { mapboxToken: null, mapboxTokenSource: 'none' });
    assert.equal((await srv.api('GET', '/api/map/config')).status, 401);
});

test('an admin saves a public token and members read it', async () => {
    assert.equal((await srv.api('PATCH', '/api/settings', { token: admin.token, body: { mapboxAccessToken: PK } })).status, 200);
    const res = await srv.api('GET', '/api/map/config', { token: partner.token });
    assert.deepEqual(res.json, { mapboxToken: PK, mapboxTokenSource: 'workspace' });
    assert.equal((await srv.api('PATCH', '/api/settings', { token: partner.token, body: { mapboxAccessToken: PK } })).status, 403);
});

test('secret and malformed tokens are refused', async () => {
    for (const bad of [SK, 'pk.short', 'not-a-token']) {
        const res = await srv.api('PATCH', '/api/settings', { token: admin.token, body: { mapboxAccessToken: bad } });
        assert.equal(res.status, 400, bad);
        assert.match(res.json.error, /pk\./);
    }
    assert.equal((await srv.api('PUT', '/api/settings', { token: admin.token, body: { orgName: 'Org', mapboxAccessToken: SK } })).status, 400);
    // An empty value clears it.
    assert.equal((await srv.api('PATCH', '/api/settings', { token: admin.token, body: { mapboxAccessToken: '' } })).status, 200);
});

test('the host can set the token in the environment; a secret one there is not handed out', async () => {
    process.env.INTEGRATIONS_MAPBOX_TOKEN = PK;
    assert.deepEqual((await srv.api('GET', '/api/map/config', { token: partner.token })).json, { mapboxToken: PK, mapboxTokenSource: 'env' });
    process.env.INTEGRATIONS_MAPBOX_TOKEN = SK;
    assert.equal((await srv.api('GET', '/api/map/config', { token: partner.token })).json.mapboxToken, null);
});
