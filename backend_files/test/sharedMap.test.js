'use strict';
const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { TOKEN_PATTERN, createHandlers, sanitizeMapSnapshot } = require('../sharedMap');

const mockRes = () => {
    const out = { statusCode: 200, headers: {}, body: null };
    return {
        status(c) { out.statusCode = c; return this; },
        setHeader(k, v) { out.headers[k] = v; },
        json(v) { out.body = v; return this; },
        out,
    };
};

describe('sharedMap (STORY-04)', () => {
    it('strips private tracks, notes, trip IDs, providers, and rounds coordinates by default', () => {
        const { snapshot, error } = sanitizeMapSnapshot({
            title: 'Spring Trip\x00 Map',
            mode: 'flights',
            totals: { journeys: 3, corridors: 2, distanceKm: 4200, countriesCount: 2 },
            routes: [{
                from: [4.4844, 50.901],
                to: [-9.1342, 38.7742],
                mode: 'flight',
                count: 2,
                distanceKm: 1700,
                tripId: 'secret-trip-id',
                provider: 'SecretAir',
                origin: 'Home base',
                destination: 'Private destination',
                track: [[4.4844, 50.901], [-9.1342, 38.7742]],
            }],
            places: [{ coords: [4.4844, 50.901], label: 'Home Base', count: 5, workspaceId: 'ws-99' }],
            countries: ['be', 'PT', 'invalid-code'],
        });
        assert.equal(error, undefined);
        assert.equal(snapshot.title, 'Spring Trip Map');
        assert.deepEqual(snapshot.routes[0].from, [4.5, 50.9]);
        assert.equal(snapshot.routes[0].tripId, undefined);
        assert.equal(snapshot.routes[0].track, undefined);
        assert.equal(snapshot.places[0].workspaceId, undefined);
        assert.equal(snapshot.routes[0].origin, undefined);
        assert.equal(snapshot.routes[0].destination, undefined);
        assert.equal(snapshot.places[0].label, 'Visited stop');
        assert.deepEqual(snapshot.countries, ['BE', 'PT']);
    });

    it('enforces owner checks on revoke, noindex headers, and 404 on invalid/expired tokens', async () => {
        const rows = [];
        const pool = {
            async query(sql, params) {
                if (sql.includes('SELECT COUNT(*)::int AS n FROM map_shares')) {
                    const count = rows.filter(r => r.owner_id === params[0]).length;
                    return { rows: [{ n: count }] };
                }
                if (sql.includes('INSERT INTO map_shares')) {
                    rows.push({ token: params[0], owner_id: params[1], title: params[2], snapshot: JSON.parse(params[3]), expires_at: params[4], created_at: new Date().toISOString() });
                    return { rows: [] };
                }
                if (sql.includes('SELECT owner_id FROM map_shares')) {
                    const hit = rows.find(r => r.token === params[0]);
                    return { rows: hit ? [{ owner_id: hit.owner_id }] : [] };
                }
                if (sql.includes('DELETE FROM map_shares')) {
                    const idx = rows.findIndex(r => r.token === params[0]);
                    if (idx >= 0) rows.splice(idx, 1);
                    return { rows: [] };
                }
                if (sql.includes('FROM map_shares WHERE token = $1')) {
                    const hit = rows.find(r => r.token === params[0]);
                    return { rows: hit ? [hit] : [] };
                }
                return { rows: [] };
            },
        };
        const h = createHandlers({ pool, withTransaction: fn => fn(pool), sendError: (res, _e, code, msg) => res.status(code).json({ error: msg }) });

        const createRes = mockRes();
        await h.create({ user: { id: 'u1', role: 'Member' }, body: { snapshot: { title: 'Demo', routes: [], places: [] }, expiresInDays: 7 } }, createRes);
        assert.equal(createRes.out.statusCode, 201);
        assert.ok(TOKEN_PATTERN.test(createRes.out.body.token));

        const pubRes = mockRes();
        await h.publicView({ params: { token: createRes.out.body.token } }, pubRes);
        assert.equal(pubRes.out.statusCode, 200);
        assert.equal(pubRes.out.headers['X-Robots-Tag'], 'noindex, nofollow');

        const badRes = mockRes();
        await h.publicView({ params: { token: 'too-short' } }, badRes);
        assert.equal(badRes.out.statusCode, 404);

        const forbidRes = mockRes();
        await h.revoke({ user: { id: 'u2', role: 'Member' }, params: { token: createRes.out.body.token } }, forbidRes);
        assert.equal(forbidRes.out.statusCode, 403);

        const revokeRes = mockRes();
        await h.revoke({ user: { id: 'u1', role: 'Member' }, params: { token: createRes.out.body.token } }, revokeRes);
        assert.equal(revokeRes.out.statusCode, 200);
        assert.equal(rows.length, 0);
    });

    it('enforces the per-user active share limit (50) with HTTP 429', async () => {
        const pool = {
            async query(sql) {
                if (sql.startsWith('SELECT id FROM users')) return { rows: [{ id: 'u1' }] };
                if (sql.includes('SELECT COUNT(*)::int AS n FROM map_shares')) {
                    return { rows: [{ n: 50 }] };
                }
                throw new Error('Unexpected query');
            },
        };
        const h = createHandlers({ pool, withTransaction: fn => fn(pool), sendError: (res, _e, code, msg) => res.status(code).json({ error: msg }) });
        const cappedRes = mockRes();
        await h.create({ user: { id: 'u1', role: 'Member' }, body: { snapshot: { title: 'Too Many', routes: [], places: [] } } }, cappedRes);
        assert.equal(cappedRes.out.statusCode, 429);
    });
});
