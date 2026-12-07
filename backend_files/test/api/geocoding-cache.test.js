const { before, after, test } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');

let srv;
before(async () => { srv = await startTestServer(); });
after(async () => { await srv.close(); });

test('refreshing a cold expired geocoding row updates the database timestamp and warm result', async t => {
    const auth = await srv.api('POST', '/api/auth/register', {
        body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' },
    });
    const query = 'fixture town for cache refresh';
    const old = '2000-01-01T00:00:00.000Z';
    await srv.pool.query('INSERT INTO geocoding_cache (query, results, created_at) VALUES ($1, $2, $3)', [query, '[]', old]);

    const fetch = global.fetch;
    t.mock.method(global, 'fetch', async (url, options) => {
        if (String(url).startsWith('https://geocoding-api.open-meteo.com/')) {
            return Response.json({ results: [{ name: 'Fixture Town', latitude: 50, longitude: 4, country_code: 'BE' }] });
        }
        return fetch(url, options);
    });

    const path = '/api/proxy/geocoding?q=' + encodeURIComponent(query);
    const refreshed = await srv.api('GET', path, { token: auth.json.token });
    assert.equal(refreshed.status, 200);
    assert.equal(refreshed.headers.get('x-cache'), 'MISS');
    assert.equal(refreshed.json.results[0].name, 'Fixture Town');
    const { rows } = await srv.pool.query('SELECT results, created_at FROM geocoding_cache WHERE query = $1', [query]);
    assert.ok(new Date(rows[0].created_at) > new Date(old));
    assert.deepEqual(rows[0].results, refreshed.json.results);
    const warm = await srv.api('GET', path, { token: auth.json.token });
    assert.equal(warm.headers.get('x-cache'), 'RAM');
    assert.deepEqual(warm.json.results, refreshed.json.results);
});
