// API platform (WG-01, D-20): personal API tokens (hashed, scoped, expiring, revocable), the /api/v1 prefix, the
// OpenAPI document checked against real responses, and workspace modules. All people, trips and places are made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');
const { hashToken } = require('../../platform/apiTokens');

let srv, admin, member, other;
before(async () => { srv = await startTestServer(); });
after(async () => { await srv.close(); });
beforeEach(async () => {
    await srv.reset();
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
    other = (await srv.api('POST', '/api/auth/register', { body: { name: 'Other', email: 'other@test.dev', password: 'other-pass-1' } })).json;
});

const makeToken = async (who, scopes, extra = {}) => {
    const res = await srv.api('POST', '/api/api-tokens', { token: who.token, body: { name: 'Script', scopes, ...extra } });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    return res.json;
};
const call = (method, url, token, body) => srv.api(method, url, { token, body });

test('a token is shown once, stored only as a hash, and listed without its secret', async () => {
    const made = await makeToken(member, ['trips:read'], { expiresInDays: 30 });
    assert.match(made.token, /^wgt_[A-Za-z0-9_-]{43}$/);
    assert.equal(made.prefix, made.token.slice(0, 10));
    assert.deepEqual(made.scopes, ['trips:read']);
    const days = (Date.parse(made.expiresAt) - Date.parse(made.createdAt)) / 86400000;
    assert.equal(days, 30);
    assert.equal(made.userId, undefined);

    const list = await call('GET', '/api/api-tokens', member.token);
    assert.equal(list.status, 200);
    assert.equal(list.json.length, 1);
    assert.equal(list.json[0].token, undefined);
    assert.equal(JSON.stringify(list.json).includes(made.token), false);
    assert.equal(JSON.stringify(list.json).includes(hashToken(made.token)), false);
    // Someone else sees none of it.
    assert.equal((await call('GET', '/api/api-tokens', other.token)).json.length, 0);
    assert.equal((await call('DELETE', `/api/api-tokens/${made.id}`, other.token)).status, 404);
});

test('token requests are validated', async () => {
    const bad = [
        {}, { name: '', scopes: ['trips:read'] }, { name: 'x'.repeat(61), scopes: ['trips:read'] }, { name: 'S', scopes: [] },
        { name: 'S', scopes: ['admin'] }, { name: 'S', scopes: ['trips:read'], expiresInDays: 0 }, { name: 'S', scopes: ['trips:read'], expiresInDays: 9999 },
    ];
    for (const body of bad) assert.equal((await call('POST', '/api/api-tokens', member.token, body)).status, 400, JSON.stringify(body));
    const made = await makeToken(member, ['trips:read']);
    assert.equal((Date.parse(made.expiresAt) - Date.parse(made.createdAt)) / 86400000, 90, 'default is 90 days');
});

test('a token acts as its member, on /api and /api/v1, only within its scopes', async () => {
    await call('POST', '/api/trips', admin.token, { id: 'trip-shared', name: 'Made-up coast', participants: [member.user.id] });
    await call('POST', '/api/trips', admin.token, { id: 'trip-private', name: 'Someone else', participants: [admin.user.id], privacy: 'Private' });
    const { token } = await makeToken(member, ['trips:read']);

    const me = await call('GET', '/api/v1/auth/me', token);
    assert.equal(me.status, 200);
    assert.equal(me.json.id, member.user.id);
    assert.equal(me.headers.get('wandergrid-api-version'), '1');

    const trips = await call('GET', '/api/v1/trips', token);
    assert.equal(trips.status, 200);
    assert.deepEqual(trips.json.map(t => t.id), (await call('GET', '/api/trips', member.token)).json.map(t => t.id));
    assert.ok(!trips.json.some(t => t.id === 'trip-private'), 'no more than the member can see');
    assert.equal((await call('GET', '/api/trips', token)).status, 200);

    const write = await call('POST', '/api/v1/trips', token, { id: 'trip-new', name: 'New' });
    assert.equal(write.status, 403);
    assert.equal(write.json.scope, 'trips:write');
    assert.equal((await call('GET', '/api/v1/flights', token)).status, 403);
    assert.equal((await call('GET', '/api/v1/activities', token)).status, 403);
});

test('a token never reaches routes outside the API, even for an admin', async () => {
    const { token } = await makeToken(admin, ['trips:read', 'trips:write', 'places:read', 'places:write', 'visits:read', 'visits:write', 'activities:read', 'flights:read']);
    for (const [method, url, body] of [
        ['GET', '/api/settings'], ['PATCH', '/api/settings', { theme: 'dark' }], ['GET', '/api/users'], ['GET', '/api/backup'],
        ['POST', '/api/wipe'], ['GET', '/api/api-tokens'], ['POST', '/api/api-tokens', { name: 'More', scopes: ['trips:read'] }],
        ['POST', '/api/trips/bulk', []], ['POST', '/api/places/merge', {}], ['GET', '/api/leave'], ['GET', '/api/studio/drafts'],
        ['POST', '/api/auth/logout'], ['GET', '/api/calendar/token'],
    ]) {
        const res = await call(method, url, token, body);
        assert.equal(res.status, 403, `${method} ${url}`);
        assert.equal(res.json.error, 'API tokens cannot use this endpoint');
    }
});

test('scoped writes still obey record access: no cross-user changes', async () => {
    await call('POST', '/api/trips', admin.token, { id: 'trip-admin', name: 'Admin only', participants: [admin.user.id], privacy: 'Private' });
    const place = (await call('POST', '/api/places', member.token, { name: 'Made-up tower', lat: 10, lon: 20 })).json;
    const visit = (await call('POST', '/api/visits', member.token, { id: 'visit-aaaaaaaa-0001', placeId: place.id, outcome: 'visited', date: '2025-05-04' })).json;
    const { token } = await makeToken(other, ['trips:write', 'trips:read', 'visits:read', 'visits:write']);
    assert.equal((await call('PUT', '/api/v1/trips/trip-admin', token, { id: 'trip-admin', name: 'Taken', version: 1 })).status, 403);
    assert.equal((await call('DELETE', '/api/v1/trips/trip-admin', token)).status, 403);
    assert.equal((await call('GET', '/api/v1/visits', token)).json.length, 0);
    assert.equal((await call('DELETE', `/api/v1/visits/${visit.id}`, token)).status, 403);
    assert.equal((await call('GET', '/api/visits', member.token)).json.length, 1);
    // Its own writes work.
    const mine = await call('POST', '/api/v1/trips', token, { id: 'trip-other', name: 'Mine', participants: [other.user.id] });
    assert.equal(mine.status, 201, JSON.stringify(mine.json));
});

test('revoked, expired, unknown and malformed tokens are refused; a deleted member\'s tokens go', async () => {
    const made = await makeToken(member, ['trips:read']);
    assert.equal((await call('GET', '/api/v1/trips', made.token)).status, 200);
    const revoked = await call('DELETE', `/api/api-tokens/${made.id}`, member.token);
    assert.equal(revoked.status, 200);
    assert.ok(revoked.json.revokedAt);
    const after = await call('GET', '/api/v1/trips', made.token);
    assert.equal(after.status, 401);
    assert.equal(after.json.error, 'Invalid API token');
    assert.equal((await call('GET', '/api/api-tokens', member.token)).json[0].revokedAt, revoked.json.revokedAt, 'still listed as revoked');

    assert.equal((await call('GET', '/api/v1/trips', `wgt_${'A'.repeat(43)}`)).status, 401);
    assert.equal((await call('GET', '/api/v1/trips', 'wgt_short')).status, 401);

    const old = await makeToken(member, ['trips:read'], { expiresInDays: 7 });
    const realNow = Date.now;
    Date.now = () => realNow() + 8 * 86400000;
    try {
        const expired = await call('GET', '/api/v1/trips', old.token);
        assert.equal(expired.status, 401);
        assert.equal(expired.json.error, 'This API token has expired');
    } finally { Date.now = realNow; }

    const gone = await makeToken(other, ['trips:read']);
    assert.equal((await call('DELETE', `/api/users/${other.user.id}`, admin.token)).status, 200);
    assert.equal((await call('GET', '/api/v1/trips', gone.token)).status, 401);
});

test('a token takes the member\'s current role, not the one they had when it was made', async () => {
    const { token } = await makeToken(member, ['trips:read']);
    const users = (await call('GET', '/api/users', admin.token)).json;
    const m = users.find(u => u.id === member.user.id);
    assert.equal((await call('PUT', `/api/users/${m.id}`, admin.token, { ...m, role: 'Child' })).status, 200);
    const me = await call('GET', '/api/v1/auth/me', token);
    assert.equal(me.json.role, 'Child');
});

test('last use is recorded, at most once a minute', async () => {
    const made = await makeToken(member, ['trips:read']);
    assert.equal(made.lastUsedAt, null);
    await call('GET', '/api/v1/trips', made.token);
    await new Promise(r => setTimeout(r, 50));
    const first = (await call('GET', '/api/api-tokens', member.token)).json[0].lastUsedAt;
    assert.ok(first);
    await call('GET', '/api/v1/trips', made.token);
    await new Promise(r => setTimeout(r, 50));
    assert.equal((await call('GET', '/api/api-tokens', member.token)).json[0].lastUsedAt, first);
});

test('at most 20 active tokens per member', async () => {
    for (let i = 0; i < 20; i++) await makeToken(member, ['trips:read']);
    const res = await call('POST', '/api/api-tokens', member.token, { name: 'One more', scopes: ['trips:read'] });
    assert.equal(res.status, 409);
    const first = (await call('GET', '/api/api-tokens', member.token)).json[0];
    await call('DELETE', `/api/api-tokens/${first.id}`, member.token);
    assert.equal((await call('POST', '/api/api-tokens', member.token, { name: 'One more', scopes: ['trips:read'] })).status, 201);
});

test('tokens are not in backups', async () => {
    const made = await makeToken(member, ['trips:read']);
    const backup = await call('GET', '/api/backup', admin.token);
    assert.equal(backup.status, 200);
    const text = JSON.stringify(backup.json);
    assert.equal(text.includes(hashToken(made.token)), false);
    assert.equal(text.includes(made.id), false);
});

/* ------------------------------------------------------------ OpenAPI ------------------------------------------------------------ */

// Enough of JSON Schema for the document's own schemas: $ref, type (with null), required, properties, items, enum.
function validate(schema, value, spec, at = '$') {
    if (schema.$ref) return validate(spec.components.schemas[schema.$ref.split('/').pop()], value, spec, at);
    const types = schema.type ? [].concat(schema.type) : null;
    const typeOf = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
    if (types && !types.some(t => t === typeOf(value) || (t === 'number' && typeOf(value) === 'integer'))) return [`${at}: ${typeOf(value)} is not ${types.join('|')}`];
    if (schema.enum && !schema.enum.includes(value)) return [`${at}: ${value} not in enum`];
    const out = [];
    if (typeOf(value) === 'object') {
        for (const key of schema.required || []) if (!(key in value)) out.push(`${at}.${key} missing`);
        for (const [key, sub] of Object.entries(schema.properties || {})) if (value[key] !== undefined) out.push(...validate(sub, value[key], spec, `${at}.${key}`));
    }
    if (typeOf(value) === 'array' && schema.items) value.forEach((v, i) => out.push(...validate(schema.items, v, spec, `${at}[${i}]`)));
    return out;
}

test('the OpenAPI document lists exactly the token routes, and real responses match it', async () => {
    const all = ['trips:read', 'trips:write', 'flights:read', 'places:read', 'places:write', 'visits:read', 'visits:write', 'activities:read'];
    const { token } = await makeToken(member, all);
    assert.equal((await srv.api('GET', '/api/v1/openapi.json')).status, 401, 'not public');
    const res = await call('GET', '/api/v1/openapi.json', token);
    assert.equal(res.status, 200);
    const spec = res.json;
    assert.equal(spec.openapi, '3.1.0');
    assert.deepEqual(spec.servers, [{ url: '/api/v1' }]);
    const { SCOPE_RULES } = await import('../../platform/apiCore.mjs');
    const documented = Object.entries(spec.paths).flatMap(([p, ops]) => Object.keys(ops).map(m => `${m.toUpperCase()} /api${p.replace('{id}', ':id')}`)).sort();
    assert.deepEqual(documented, SCOPE_RULES.map(r => `${r.method} ${r.path}`).sort());
    for (const r of SCOPE_RULES) {
        const op = spec.paths[r.path.replace(/^\/api/, '').replace(':id', '{id}')][r.method.toLowerCase()];
        assert.equal(op['x-scope'], r.scope, `${r.method} ${r.path}`);
    }

    // Exercise every documented route with made-up data and check status and body against the document.
    await call('POST', '/api/trips', admin.token, { id: 'trip-1', name: 'Made-up coast', participants: [member.user.id], startDate: '2026-05-01', endDate: '2026-05-04' });
    await call('POST', '/api/activities', member.token, { id: 'act-1', sport: 'Run', name: 'Morning run', startTime: '2026-05-02T07:30:00Z', source: 'file', distanceM: 5000, movingTimeS: 1600, elapsedTimeS: 1700, track: '??_ibE_ibE', bbox: [0, 0, 0.02, 0.02], cells: ['8a754e64992ffff'] });
    const steps = [];
    const check = async (method, path, url, body, status) => {
        const r = await call(method, `/api/v1${url}`, token, body);
        const op = spec.paths[path][method.toLowerCase()];
        assert.ok(op.responses[String(r.status)], `${method} ${url}: ${r.status} is not documented (${JSON.stringify(r.json)})`);
        if (status) assert.equal(r.status, status, `${method} ${url}: ${JSON.stringify(r.json)}`);
        const schema = op.responses[String(r.status)].content['application/json'].schema;
        assert.deepEqual(validate(schema, r.json, spec), [], `${method} ${url}`);
        steps.push(`${method} ${path}`);
        return r.json;
    };
    await check('GET', '/auth/me', '/auth/me', undefined, 200);
    await check('GET', '/openapi.json', '/openapi.json', undefined, 200);
    await check('GET', '/trips', '/trips?limit=5&sort=asc', undefined, 200);
    const trip = await check('POST', '/trips', '/trips', { id: 'trip-2', name: 'Script trip', participants: [member.user.id] }, 201);
    await check('PUT', '/trips/{id}', '/trips/trip-2', { ...trip, name: 'Renamed' }, 200);
    await check('PUT', '/trips/{id}', '/trips/trip-2', { ...trip, name: 'Stale' }, 409);
    await check('DELETE', '/trips/{id}', '/trips/trip-2', undefined, 200);
    await check('GET', '/flights', '/flights', undefined, 200);
    const place = await check('POST', '/places', '/places', { name: 'Made-up tower', lat: 10, lon: 20, category: 'museum' }, 201);
    await check('GET', '/places', '/places', undefined, 200);
    await check('GET', '/places/near', `/places/near?lat=10&lon=20&r=500`, undefined, 200);
    await check('GET', '/places/near', `/places/near?lat=100&lon=20`, undefined, 400);
    await check('GET', '/places/{id}', `/places/${place.id}`, undefined, 200);
    await check('GET', '/places/{id}', '/places/no-such-place', undefined, 404);
    await check('GET', '/discover', '/discover?lat=10&lon=20&r=500', undefined, 200);
    await check('GET', '/discover', '/discover?lat=10&lon=200', undefined, 400);
    await check('POST', '/discover/area', '/discover/area', { area: { kind: 'route', line: [[19.99, 9.99], [20.01, 10.01]], bufferM: 500 } }, 200);
    await check('POST', '/discover/area', '/discover/area', { area: { kind: 'box', s: 10, n: 9, w: 20, e: 21 } }, 400);
    await check('POST', '/places/match', '/places/match', { name: 'Made-up tower', lat: 10, lon: 20 }, 200);
    await check('POST', '/places/heritage', '/places/heritage', { ids: [place.id] }, 200); // no Wikidata id: nothing is read
    await check('POST', '/places/heritage', '/places/heritage', { ids: [] }, 400);
    await check('PUT', '/places/{id}', `/places/${place.id}`, { ...place, name: 'Made-up tower (old)' }, 200);
    const saved = await check('POST', '/saved-places', '/saved-places', { id: 'saved-aaaaaaaa-0001', placeId: place.id, note: 'Nice' }, 201);
    await check('GET', '/saved-places', '/saved-places', undefined, 200);
    await check('PUT', '/saved-places/{id}', `/saved-places/${saved.id}`, { ...saved, note: 'Very nice' }, 200);
    const coll = await check('POST', '/collections', '/collections', { id: 'collection-aaaaaaaa-0001', name: 'Towers', kind: 'manual', placeIds: [place.id] }, 201);
    await check('GET', '/collections', '/collections', undefined, 200);
    await check('GET', '/collections/{id}/places', `/collections/${coll.id}/places`, undefined, 200);
    await check('PUT', '/collections/{id}', `/collections/${coll.id}`, { ...coll, name: 'Tall towers' }, 200);
    const visit = await check('POST', '/visits', '/visits', { id: 'visit-aaaaaaaa-0002', placeId: place.id, outcome: 'visited', date: '2026-05-02' }, 201);
    await check('GET', '/visits', '/visits', undefined, 200);
    await check('PUT', '/visits/{id}', `/visits/${visit.id}`, { ...visit, outcome: 'skipped' }, 200);
    await check('DELETE', '/visits/{id}', `/visits/${visit.id}`, undefined, 200);
    await check('DELETE', '/collections/{id}', `/collections/${coll.id}`, undefined, 200);
    await check('DELETE', '/saved-places/{id}', `/saved-places/${saved.id}`, undefined, 200);
    await check('GET', '/activities', '/activities', undefined, 200);
    await check('GET', '/activities/{id}', '/activities/act-1', undefined, 200);
    await check('GET', '/activities/{id}', '/activities/nope', undefined, 404);
    // Every documented operation was exercised at least once.
    const ops = Object.entries(spec.paths).flatMap(([p, o]) => Object.keys(o).map(m => `${m.toUpperCase()} ${p}`));
    assert.deepEqual([...new Set(steps)].sort(), ops.sort());

    // Errors match too.
    const { token: narrow } = await makeToken(member, ['places:read']);
    const denied = await call('GET', '/api/v1/trips', narrow);
    assert.deepEqual(validate(spec.paths['/trips'].get.responses['403'].content['application/json'].schema, denied.json, spec), []);
});

/* ------------------------------------------------------------ modules ------------------------------------------------------------ */

test('admins turn modules off; changes are refused, reads and data stay, and turning it on restores everything', async () => {
    const run = { id: 'act-1', sport: 'Run', name: 'Morning run', startTime: '2026-05-02T07:30:00Z', source: 'file', distanceM: 5000, movingTimeS: 1600, elapsedTimeS: 1700, track: '??_ibE_ibE', bbox: [0, 0, 0.02, 0.02], cells: ['8a754e64992ffff'] };
    assert.equal((await call('POST', '/api/activities', member.token, run)).status, 201);

    assert.equal((await call('PATCH', '/api/settings', member.token, { modules: { disabled: ['activities'] } })).status, 403, 'members cannot');
    for (const modules of [{ disabled: ['nope'] }, { disabled: 'activities' }, [], { disabled: [1] }]) {
        assert.equal((await call('PATCH', '/api/settings', admin.token, { modules })).status, 400, JSON.stringify(modules));
    }
    const off = await call('PATCH', '/api/settings', admin.token, { modules: { disabled: ['activities', 'studio'] } });
    assert.equal(off.status, 200);
    assert.deepEqual(off.json.modules, { disabled: ['activities', 'studio'] });
    assert.deepEqual((await call('GET', '/api/settings', member.token)).json.modules, { disabled: ['activities', 'studio'] });

    const refused = await call('POST', '/api/activities', member.token, { ...run, id: 'act-2' });
    assert.equal(refused.status, 403);
    assert.deepEqual(refused.json, { error: 'Moves is turned off for this workspace', module: 'activities' });
    assert.equal((await call('DELETE', '/api/activities/act-1', member.token)).status, 403, 'nothing is deleted while off');
    assert.equal((await call('POST', '/api/studio/plan', member.token, {})).status, 403);
    assert.equal((await call('DELETE', '/api/strava/connection', member.token)).status !== 403, true, 'disconnecting Strava stays possible');
    // Reading stays, for the app, for tokens, and in backups.
    assert.equal((await call('GET', '/api/activities', member.token)).json.length, 1);
    const { token } = await makeToken(member, ['activities:read']);
    assert.equal((await call('GET', '/api/v1/activities', token)).json.length, 1);
    assert.ok(JSON.stringify((await call('GET', '/api/backup', admin.token)).json).includes('act-1'));
    // Map stays on, and core features are untouched.
    assert.equal((await call('POST', '/api/trips', member.token, { id: 'trip-1', name: 'Core still works', participants: [member.user.id] })).status, 201);

    assert.equal((await call('PATCH', '/api/settings', admin.token, { modules: { disabled: [] } })).status, 200);
    assert.equal((await call('POST', '/api/activities', member.token, { ...run, id: 'act-2' })).status, 201);
    assert.equal((await call('GET', '/api/activities', member.token)).json.length, 2);
});
