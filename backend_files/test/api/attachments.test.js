// Attachments (WG-30, C-06): files kept in a mounted folder (a temporary folder here), typed by their bytes, private to
// the member who added them, removed with what they belong to, never in a backup. Every file and trip is made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startTestServer } = require('../helpers/testServer');
const attachments = require('../../attachments/attachments');

let srv, admin, member, other, dir;
const realDir = attachments.state.dir;
before(async () => { srv = await startTestServer(); });
after(async () => { attachments.state.dir = realDir; await srv.close(); });
beforeEach(async () => {
    await srv.reset();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-att-'));
    attachments.state.dir = dir;
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
    other = (await srv.api('POST', '/api/auth/register', { body: { name: 'Other', email: 'other@test.dev', password: 'other-pass-1' } })).json;
});

const PDF = Buffer.from('%PDF-1.4\n% made-up booking confirmation\n%%EOF\n');
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
const GPX = Buffer.from('<?xml version="1.0"?>\n<gpx version="1.1" creator="made-up"><trk><name>Made-up loop</name></trk></gpx>');
const HTML = Buffer.from('<html><script>alert(1)</script></html>');

const upload = async (token, query, buf, type = 'application/octet-stream') => {
    const res = await fetch(`${srv.base}/api/attachments?${new URLSearchParams(query)}`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': type }, body: buf });
    return { status: res.status, json: await res.json().catch(() => null) };
};
const download = (token, id, q = '') => fetch(`${srv.base}/api/attachments/${id}/file${q}`, { headers: { Authorization: `Bearer ${token}` } });
const trip = async (token, id, participants) => srv.api('POST', '/api/trips', { token, body: { id, name: 'Made-up coast', startDate: '2027-05-07', endDate: '2027-05-09', status: 'Upcoming', participants } });
const storedFiles = () => {
    const out = [];
    const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { if (e.name === '.tmp') continue; const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else out.push(p); } };
    walk(dir);
    return out;
};

test('a booking PDF is stored by a server-made key, typed by its bytes, and read back intact', async () => {
    assert.equal((await trip(member.token, 'trip-a', [member.user.id])).status, 201);
    const res = await upload(member.token, { kind: 'trip', entity: 'trip-a', item: 'item-1', name: '../../etc/Booking "x".pdf', label: 'Hotel confirmation' }, PDF, 'text/html');
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.match(res.json.id, /^att-[0-9a-f-]{36}$/);
    assert.equal(res.json.mediaType, 'application/pdf', 'the declared type is ignored; the bytes decide');
    assert.equal(res.json.name, 'Booking x.pdf', 'no path, no quotes');
    assert.equal(res.json.itemId, 'item-1');
    assert.equal(res.json.storageKey, undefined, 'the key stays on the server');
    const files = storedFiles();
    assert.equal(files.length, 1);
    assert.ok(files[0].endsWith(res.json.id) && files[0].startsWith(dir));
    assert.equal(fs.statSync(files[0]).mode & 0o777, 0o600);

    const got = await download(member.token, res.json.id);
    assert.equal(got.status, 200);
    assert.ok(Buffer.from(await got.arrayBuffer()).equals(PDF));
    assert.equal(got.headers.get('content-type'), 'application/pdf');
    assert.equal(got.headers.get('x-content-type-options'), 'nosniff');
    assert.match(got.headers.get('content-security-policy'), /sandbox/);
    assert.match(got.headers.get('content-disposition'), /^inline/);
    assert.match((await download(member.token, res.json.id, '?download=1')).headers.get('content-disposition'), /^attachment/);

    const list = await srv.api('GET', '/api/attachments?kind=trip&entity=trip-a', { token: member.token });
    assert.deepEqual(list.json.attachments.map(a => a.id), [res.json.id]);
    assert.equal((await srv.api('PATCH', `/api/attachments/${res.json.id}`, { token: member.token, body: { label: 'Made-up hotel' } })).json.label, 'Made-up hotel');
});

test('files are private to who added them, admins and fellow travellers included', async () => {
    await trip(member.token, 'trip-shared', [member.user.id, other.user.id]);
    const mine = (await upload(member.token, { kind: 'trip', entity: 'trip-shared', name: 'pass.png' }, PNG)).json;
    for (const who of [other, admin]) {
        assert.equal((await download(who.token, mine.id)).status, 404);
        assert.equal((await srv.api('GET', '/api/attachments?kind=trip&entity=trip-shared', { token: who.token })).json.attachments.length, 0);
        assert.equal((await srv.api('DELETE', `/api/attachments/${mine.id}`, { token: who.token })).status, 404);
        assert.equal((await srv.api('PATCH', `/api/attachments/${mine.id}`, { token: who.token, body: { label: 'x' } })).status, 404);
    }
    // A fellow traveller who may edit the trip adds their own file; the member does not see it.
    const theirs = await upload(other.token, { kind: 'trip', entity: 'trip-shared', name: 'theirs.pdf' }, PDF);
    assert.equal(theirs.status, 201, JSON.stringify(theirs.json));
    assert.equal((await srv.api('GET', '/api/attachments?kind=trip&entity=trip-shared', { token: member.token })).json.attachments.length, 1);
    // Someone with no write access to the trip cannot attach to it.
    await trip(admin.token, 'trip-private', [admin.user.id]);
    assert.equal((await upload(member.token, { kind: 'trip', entity: 'trip-private', name: 'x.pdf' }, PDF)).status, 404);
    assert.equal((await download(member.token, 'att-not-an-id')).status, 404);
});

test('each kind takes only its own types; unknown bytes are refused', async () => {
    await trip(member.token, 'trip-a', [member.user.id]);
    const act = await srv.api('POST', '/api/activities', { token: member.token, body: { id: 'a1', sport: 'Run', name: 'Made-up run', startTime: '2026-05-02T07:30:00Z', source: 'file', distanceM: 5000, movingTimeS: 1600, elapsedTimeS: 1700 } });
    assert.equal(act.status, 201, JSON.stringify(act.json));
    assert.equal((await upload(member.token, { kind: 'trip', entity: 'trip-a', name: 'page.pdf' }, HTML)).status, 415, 'HTML named .pdf');
    assert.equal((await upload(member.token, { kind: 'trip', entity: 'trip-a', name: 'loop.gpx' }, GPX)).status, 415, 'a track is not a trip file');
    assert.equal((await upload(member.token, { kind: 'activity', entity: 'a1', name: 'loop.gpx' }, GPX)).status, 201);
    assert.equal((await upload(member.token, { kind: 'activity', entity: 'a1', name: 'x.pdf' }, PDF)).status, 415);
    assert.equal((await upload(other.token, { kind: 'activity', entity: 'a1', name: 'loop.gpx' }, GPX)).status, 404, 'only the owner attaches to a workout');
    assert.equal((await upload(member.token, { kind: 'activity', entity: 'a1', item: 'i', name: 'loop.gpx' }, GPX)).status, 400);
    assert.equal((await upload(member.token, { kind: 'house', entity: 'a1', name: 'loop.gpx' }, GPX)).status, 400);
    assert.equal((await upload(member.token, { kind: 'trip', entity: 'trip-a', name: 'empty.pdf' }, Buffer.alloc(0))).status, 400);
});

test('a changed file is refused by its checksum; a missing one says so', async () => {
    await trip(member.token, 'trip-a', [member.user.id]);
    const a = (await upload(member.token, { kind: 'trip', entity: 'trip-a', name: 'a.pdf' }, PDF)).json;
    const [file] = storedFiles();
    fs.writeFileSync(file, Buffer.concat([PDF, Buffer.from('tampered')]));
    assert.equal((await download(member.token, a.id)).status, 409);
    fs.unlinkSync(file);
    assert.equal((await download(member.token, a.id)).status, 410);
});

test('files go with their trip, their owner, or when deleted; stray files are swept', async () => {
    await trip(member.token, 'trip-a', [member.user.id]);
    await trip(member.token, 'trip-b', [member.user.id]);
    const a = (await upload(member.token, { kind: 'trip', entity: 'trip-a', name: 'a.pdf' }, PDF)).json;
    const b = (await upload(member.token, { kind: 'trip', entity: 'trip-b', name: 'b.pdf' }, PDF)).json;
    const c = (await upload(member.token, { kind: 'trip', entity: 'trip-b', name: 'c.png' }, PNG)).json;
    assert.equal(storedFiles().length, 3);
    assert.equal((await srv.api('DELETE', `/api/attachments/${c.id}`, { token: member.token })).status, 200);
    assert.equal(storedFiles().length, 2);
    assert.equal((await srv.api('DELETE', '/api/trips/trip-a', { token: member.token })).status, 200);
    const stray = path.join(dir, 'ab', 'cd', 'att-abcdabcd-0000-4000-8000-000000000000');
    fs.mkdirSync(path.dirname(stray), { recursive: true });
    fs.writeFileSync(stray, PDF);
    const swept = await attachments.lastRegistered.sweep();
    assert.equal(swept.rows, 1);
    assert.deepEqual(storedFiles().map(f => path.basename(f)), [b.id]);
    assert.equal((await download(member.token, a.id)).status, 404);
});

test('without a storage folder the routes say files are not set up', async () => {
    attachments.state.dir = null;
    assert.equal((await srv.api('GET', '/api/attachments/status', { token: member.token })).json.enabled, false);
    await trip(member.token, 'trip-a', [member.user.id]);
    assert.equal((await upload(member.token, { kind: 'trip', entity: 'trip-a', name: 'a.pdf' }, PDF)).status, 503);
    assert.equal((await srv.api('GET', '/api/attachments/status')).status, 401, 'signed in only');
    attachments.state.dir = dir;
    assert.deepEqual((await srv.api('GET', '/api/attachments/status', { token: member.token })).json, { enabled: true, configured: true, writable: true, limits: { fileBytes: 25 * 1024 * 1024 } });
});

test('personal API tokens cannot reach files', async () => {
    const made = (await srv.api('POST', '/api/api-tokens', { token: member.token, body: { name: 'Script', scopes: ['trips:read', 'trips:write'] } })).json;
    assert.ok(made.token, 'token made');
    await trip(member.token, 'trip-a', [member.user.id]);
    assert.equal((await srv.api('GET', '/api/attachments?kind=trip&entity=trip-a', { token: made.token })).status, 403);
    assert.equal((await upload(made.token, { kind: 'trip', entity: 'trip-a', name: 'a.pdf' }, PDF)).status, 403);
});

test('attachments are not in a backup', async () => {
    await trip(member.token, 'trip-a', [member.user.id]);
    await upload(member.token, { kind: 'trip', entity: 'trip-a', name: 'a.pdf' }, PDF);
    const backup = await srv.api('GET', '/api/backup', { token: admin.token, raw: true });
    assert.equal(backup.status, 200);
    assert.ok(!/att-[0-9a-f]{8}-/.test(backup.text) && !/attachments/.test(Object.keys(backup.json || {}).join(',')));
});
