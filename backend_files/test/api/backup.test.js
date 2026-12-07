const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');

let srv, token;
before(async () => { srv = await startTestServer(); });
after(async () => { await srv.close(); });
beforeEach(async () => {
    await srv.reset();
    const admin = await srv.api('POST', '/api/auth/register', {
        body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' },
    });
    token = admin.json.token;
    const flight = await srv.api('POST', '/api/flights', { token, body: { id: 'moving', origin: 'BRU', destination: 'BER' } });
    assert.equal(flight.status, 201);
});

async function download() {
    const backup = await srv.api('GET', '/api/backup', { token });
    assert.equal(backup.status, 200);
    return backup.json;
}

async function downloadJob() {
    const started = await srv.api('POST', '/api/jobs/backup', { token });
    assert.equal(started.status, 202);
    for (let attempt = 0; attempt < 100; attempt++) {
        const { json } = await srv.api('GET', '/api/jobs/status/' + started.json.jobId, { token });
        assert.notEqual(json.status, 'Failed', json.error);
        if (json.status === 'Completed') return json.result;
        await new Promise(resolve => setTimeout(resolve, 10));
    }
    assert.fail('Backup job did not finish');
}

test('direct and background routes export the same sanitized collections', async () => {
    const direct = await download();
    const background = await downloadJob();
    assert.deepEqual(background, direct);
    assert.deepEqual(direct.flights.map(f => f.id), ['moving']);
    assert.equal(direct.users[0].password, undefined);
});

test('both routes keep one snapshot when a flight moves between collection reads', {
    skip: !process.env.TEST_DATABASE_URL && 'Requires real PostgreSQL isolation',
}, async () => {
    for (const getBackup of [download, downloadJob]) {
        const connect = srv.pool.connect;
        let moved = false;
        srv.pool.connect = async function (...args) {
            if (typeof args[0] === 'function') return connect.apply(this, args);
            const client = await connect.apply(this, args);
            const query = client.query;
            client.query = function (sql, ...rest) {
                if (sql !== 'SELECT data FROM trips' || moved) return query.call(this, sql, ...rest);
                moved = true;
                return query.call(this, sql, ...rest).then(async rows => {
                    const result = await srv.api('POST', '/api/batch', { token, body: {
                        upsertTrips: [{ id: 'destination', name: 'Saved trip', transports: [{ id: 'moving' }] }],
                        deleteFlights: ['moving'],
                    } });
                    assert.equal(result.status, 200);
                    return rows;
                });
            };
            const release = client.release;
            client.release = function (...releaseArgs) {
                client.query = query;
                return release.apply(this, releaseArgs);
            };
            return client;
        };
        try {
            const captured = await getBackup();
            assert.ok(moved);
            assert.deepEqual(captured.trips, []);
            assert.deepEqual(captured.flights.map(f => f.id), ['moving']);
        } finally {
            srv.pool.connect = connect;
        }
        const afterMove = await getBackup();
        assert.deepEqual(afterMove.flights, []);
        assert.deepEqual(afterMove.trips[0].transports.map(f => f.id), ['moving']);
        const reset = await srv.api('POST', '/api/batch', { token, body: {
            upsertFlights: [{ id: 'moving', origin: 'BRU', destination: 'BER' }],
            deleteTrips: ['destination'],
        } });
        assert.equal(reset.status, 200);
    }
});
