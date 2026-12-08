// API platform core (WG-01, D-20): token route rules and the module registry.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../platform/apiCore.mjs');

test('the /api/v1 prefix maps onto /api, nothing else is rewritten', async () => {
    const { canonicalApiPath } = await load();
    assert.equal(canonicalApiPath('/api/v1/trips'), '/api/trips');
    assert.equal(canonicalApiPath('/api/v1'), '/api');
    assert.equal(canonicalApiPath('/api/v10/trips'), '/api/v10/trips');
    assert.equal(canonicalApiPath('/api/trips'), '/api/trips');
});

test('token access: literal routes win over ids, unknown routes and methods are closed', async () => {
    const { tokenAccess, hasScope } = await load();
    assert.deepEqual(tokenAccess('GET', '/api/places/near'), { allowed: true, scope: 'places:read' });
    assert.deepEqual(tokenAccess('GET', '/api/v1/places/place-abc123'), { allowed: true, scope: 'places:read' });
    assert.deepEqual(tokenAccess('POST', '/api/places/match'), { allowed: true, scope: 'places:read' });
    assert.deepEqual(tokenAccess('POST', '/api/places'), { allowed: true, scope: 'places:write' });
    assert.deepEqual(tokenAccess('HEAD', '/api/trips'), { allowed: true, scope: 'trips:read' });
    assert.deepEqual(tokenAccess('GET', '/api/auth/me'), { allowed: true, scope: null });
    for (const [m, p] of [['PATCH', '/api/trips/t1'], ['POST', '/api/trips/bulk'], ['GET', '/api/trips/t1/share'], ['GET', '/api/settings'], ['POST', '/api/places/merge'], ['GET', '/api/api-tokens'], ['DELETE', '/api/places/x'], ['GET', '/api/places/a/b']]) {
        assert.equal(tokenAccess(m, p).allowed, false, `${m} ${p}`);
    }
    assert.equal(hasScope(['trips:read'], 'trips:read'), true);
    assert.equal(hasScope(['trips:write'], 'trips:read'), false, 'write does not include read');
    assert.equal(hasScope([], null), true);
});

test('token state', async () => {
    const { tokenState } = await load();
    const now = Date.parse('2026-12-08T12:00:00Z');
    assert.equal(tokenState({ expiresAt: '2026-12-09T00:00:00Z' }, now), 'active');
    assert.equal(tokenState({ expiresAt: '2026-12-08T12:00:00Z' }, now), 'expired');
    assert.equal(tokenState({ expiresAt: '2027-01-01T00:00:00Z', revokedAt: '2026-12-01T00:00:00Z' }, now), 'revoked');
    assert.equal(tokenState(null, now), 'revoked');
});

test('module writes: reads are never blocked; allowed writes stay open', async () => {
    const { moduleForWrite } = await load();
    assert.equal(moduleForWrite('POST', '/api/activities'), 'activities');
    assert.equal(moduleForWrite('PUT', '/api/v1/activities/a1'), 'activities');
    assert.equal(moduleForWrite('GET', '/api/activities'), null);
    assert.equal(moduleForWrite('POST', '/api/strava/sync'), 'activities');
    assert.equal(moduleForWrite('DELETE', '/api/strava/connection'), null);
    assert.equal(moduleForWrite('POST', '/api/strava/webhook'), null);
    assert.equal(moduleForWrite('POST', '/api/studio/plan'), 'studio');
    assert.equal(moduleForWrite('POST', '/api/studios'), null, 'prefix means a whole path segment');
    assert.equal(moduleForWrite('POST', '/api/map/shares'), 'map');
    assert.equal(moduleForWrite('DELETE', '/api/map/shares/abc'), null, 'a public link can always be taken down');
    assert.equal(moduleForWrite('POST', '/api/map/areas/build'), null, 'the Moves 3D map builds areas too');
    assert.equal(moduleForWrite('POST', '/api/trips'), null);
});

test('modules settings: shape, unknown ids, and dependencies', async () => {
    const { modulesProblem, disabledModules } = await load();
    assert.equal(modulesProblem(undefined), null);
    assert.equal(modulesProblem({}), null);
    assert.equal(modulesProblem({ disabled: [] }), null);
    assert.equal(modulesProblem({ disabled: ['map', 'studio'] }), null);
    assert.match(modulesProblem([]), /object/);
    assert.match(modulesProblem({ disabled: 'map' }), /list/);
    assert.match(modulesProblem({ disabled: ['trips'] }), /Unknown module: trips/);
    // A dependency can only be off once what needs it is off.
    const reg = [
        { id: 'a', label: 'A', requires: [], routes: ['/api/a'], writeAllowed: [] },
        { id: 'b', label: 'B', requires: ['a'], routes: ['/api/b'], writeAllowed: [] },
    ];
    assert.equal(modulesProblem({ disabled: ['a'] }, reg), 'B needs A: turn B off first');
    assert.equal(modulesProblem({ disabled: ['a', 'b'] }, reg), null);
    assert.equal(modulesProblem({ disabled: ['b'] }, reg), null);
    assert.deepEqual(disabledModules({ modules: { disabled: ['studio', 'nope'] } }), ['studio']);
    assert.deepEqual(disabledModules({}), []);
});
