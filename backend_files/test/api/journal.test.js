// Journal API (WG-18): owner-only (admins and fellow travellers included), never in a shared trip link, validated,
// and in the backup. All trips and people are made up.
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

const TRIP = { id: 'trip-journal', name: 'Made-up harbour days', startDate: '2027-05-07', endDate: '2027-05-09', status: 'Upcoming' };
const entry = (over = {}) => ({ id: 'journal-aaaaaaaa-0001', tripId: TRIP.id, date: '2027-05-07', title: 'Harbour day', body: 'A secret made-up line.', mood: 'good', ...over });

test('entries are private to their author, even on a shared trip and for admins', async () => {
    const trip = await srv.api('POST', '/api/trips', { token: member.token, body: { ...TRIP, participants: [member.user.id, other.user.id] } });
    assert.equal(trip.status, 201, JSON.stringify(trip.json));
    const res = await srv.api('POST', '/api/journal', { token: member.token, body: entry() });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal(res.json.ownerId, member.user.id);
    assert.equal((await srv.api('GET', '/api/journal', { token: member.token })).json.length, 1);
    assert.equal((await srv.api('GET', '/api/journal', { token: other.token })).json.length, 0, 'a fellow traveller does not see it');
    assert.equal((await srv.api('GET', '/api/journal', { token: admin.token })).json.length, 0, 'nor does an admin');
    assert.equal((await srv.api('PUT', `/api/journal/${res.json.id}`, { token: other.token, body: { ...res.json, title: 'x' } })).status, 403);
    assert.equal((await srv.api('DELETE', `/api/journal/${res.json.id}`, { token: admin.token })).status, 403);

    // The trip's public link carries the trip, never the journal.
    const share = await srv.api('POST', `/api/trips/${TRIP.id}/share`, { token: member.token });
    assert.ok([200, 201].includes(share.status), JSON.stringify(share.json));
    const pub = await srv.api('GET', `/api/public/trips/${share.json.token}`);
    assert.equal(pub.status, 200);
    assert.doesNotMatch(JSON.stringify(pub.json), /secret made-up line/);

    const edited = await srv.api('PUT', `/api/journal/${res.json.id}`, { token: member.token, body: { ...res.json, body: 'Changed.' } });
    assert.equal(edited.status, 200);
    assert.equal((await srv.api('DELETE', `/api/journal/${res.json.id}`, { token: member.token })).status, 200);
});

test('validation and backup', async () => {
    const bad = async (over) => (await srv.api('POST', '/api/journal', { token: member.token, body: entry(over) })).status;
    assert.equal(await bad({ id: 'nope' }), 400);
    assert.equal(await bad({ date: 'tomorrow' }), 400);
    assert.equal(await bad({ mood: 'ecstatic' }), 400);
    assert.equal(await bad({ title: '', body: '' }), 400);
    assert.equal((await srv.api('POST', '/api/journal', { token: member.token, body: entry() })).status, 201);
    const backup = await srv.api('GET', '/api/backup', { token: admin.token });
    assert.equal(backup.status, 200);
    assert.equal(backup.json.journal_entries.length, 1);
});
