// Dawarich API (WG-20): admin allow-list, member connection (key never returned), sync for a trip with the network
// replaced, masking, per-member separation, reject, delete and disconnect. All data is made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');
const dawarich = require('../../dawarich/dawarich');

let srv, admin, member, other;
const realFetch = dawarich.state.fetch;
const calls = [];
const T0 = Date.parse('2027-05-07T08:00:00Z') / 1000;
const POINTS = [];
for (let i = 0; i < 20; i++) POINTS.push({ latitude: 41.14 + i * 0.00075, longitude: -8.61, timestamp: T0 + i * 60 });
for (let i = 0; i < 30; i++) POINTS.push({ latitude: 41.15425, longitude: -8.61, timestamp: T0 + 1200 + i * 60 });

const reply = (body, status = 200, headers = {}) => ({ ok: status < 400, status, json: async () => body, headers: { get: (k) => headers[k.toLowerCase()] ?? null } });

before(async () => { srv = await startTestServer(); });
after(async () => { dawarich.state.fetch = realFetch; await srv.close(); });
beforeEach(async () => {
    calls.length = 0;
    dawarich.state.fetch = async (url, init) => {
        calls.push({ url: String(url), auth: init?.headers?.Authorization });
        if (init?.headers?.Authorization !== 'Bearer good-key') return reply({ error: 'unauthorized' }, 401);
        const u = new URL(url);
        if (u.searchParams.get('per_page') === '1') return reply(POINTS.slice(0, 1), 200, { 'x-total-pages': '50' });
        return reply(u.searchParams.get('page') === '1' ? POINTS : [], 200, { 'x-total-pages': '1' });
    };
    await srv.reset();
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
    other = (await srv.api('POST', '/api/auth/register', { body: { name: 'Other', email: 'other@test.dev', password: 'other-pass-1' } })).json;
});

const TRIP = { id: 'trip-recorded', name: 'Made-up Porto', startDate: '2027-05-07', endDate: '2027-05-08', status: 'Upcoming' };

test('only an instance the admin allowed; the key is checked and never returned', async () => {
    const link = (body, token = member.token) => srv.api('PUT', '/api/dawarich/link', { token, body });
    assert.match((await link({ url: 'https://dawarich.example.test', apiKey: 'good-key' })).json.error, /not allowed any/);
    assert.equal((await srv.api('PATCH', '/api/settings', { token: admin.token, body: { dawarichHosts: ['dawarich.example.test'] } })).status, 200);
    assert.equal((await link({ url: 'https://evil.example.test', apiKey: 'good-key' })).status, 400);
    assert.equal((await link({ url: 'file:///etc/passwd', apiKey: 'good-key' })).status, 400);
    assert.match((await link({ url: 'https://dawarich.example.test', apiKey: 'bad-key' })).json.error, /refused the API key/);
    const ok = await link({ url: 'https://dawarich.example.test/', apiKey: 'good-key', zonesText: '41.14, -8.61, 100' });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.connected, true);
    assert.equal(ok.json.url, 'https://dawarich.example.test');
    assert.doesNotMatch(JSON.stringify(ok.json), /good-key/);
    assert.doesNotMatch(JSON.stringify((await srv.api('GET', '/api/dawarich/link', { token: member.token })).json), /good-key/);
    assert.equal((await srv.api('GET', '/api/dawarich/link', { token: other.token })).json.connected, false);
    assert.ok(calls.every(c => !c.url.includes('good-key')), 'the key travels in the header, not the address');
});

test('sync for a trip: window, masking, stops; separate per member; reject, delete and disconnect', async () => {
    await srv.api('PATCH', '/api/settings', { token: admin.token, body: { dawarichHosts: ['dawarich.example.test'] } });
    assert.equal((await srv.api('POST', '/api/trips', { token: member.token, body: { ...TRIP, participants: [member.user.id, other.user.id] } })).status, 201);
    assert.equal((await srv.api('POST', `/api/dawarich/trips/${TRIP.id}/sync`, { token: member.token })).status, 400, 'not connected yet');
    await srv.api('PUT', '/api/dawarich/link', { token: member.token, body: { url: 'https://dawarich.example.test', apiKey: 'good-key', zonesText: '41.14, -8.61, 100' } });

    const sync = await srv.api('POST', `/api/dawarich/trips/${TRIP.id}/sync`, { token: member.token });
    assert.equal(sync.status, 200, JSON.stringify(sync.json));
    const track = sync.json.track;
    const pageCall = calls.find(c => c.url.includes('page=1') && c.url.includes('start_at'));
    assert.match(pageCall.url, /start_at=2027-05-06T00%3A00%3A00.000Z/);
    assert.match(pageCall.url, /end_at=2027-05-09T23%3A59%3A59.000Z/);
    assert.ok(track.dropped.masked >= 1, 'points near the hidden area are dropped');
    assert.equal(track.stops.length, 1);
    assert.equal(track.ownerId, member.user.id);

    assert.equal((await srv.api('GET', `/api/dawarich/trips/${TRIP.id}`, { token: other.token })).json.track, null, 'a fellow traveller has their own (empty) track');
    assert.equal((await srv.api('GET', `/api/dawarich/trips/${TRIP.id}`, { token: admin.token })).status, 404, 'an admin not on the trip sees nothing');

    const rej = await srv.api('POST', `/api/dawarich/trips/${TRIP.id}/reject`, { token: member.token, body: { stopKey: track.stops[0].key } });
    assert.deepEqual(rej.json.track.rejected, [track.stops[0].key]);
    const backup = await srv.api('GET', '/api/backup', { token: admin.token });
    assert.equal(backup.json.location_tracks, undefined, 'recorded history is not in backups');

    assert.equal((await srv.api('DELETE', `/api/dawarich/trips/${TRIP.id}`, { token: member.token })).status, 200);
    assert.equal((await srv.api('GET', `/api/dawarich/trips/${TRIP.id}`, { token: member.token })).json.track, null);
    await srv.api('POST', `/api/dawarich/trips/${TRIP.id}/sync`, { token: member.token });
    const off = await srv.api('DELETE', '/api/dawarich/link', { token: member.token });
    assert.equal(off.json.deletedTracks, 1);
    assert.equal((await srv.api('GET', '/api/dawarich/link', { token: member.token })).json.connected, false);
});
