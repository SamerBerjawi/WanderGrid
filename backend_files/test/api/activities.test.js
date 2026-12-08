// Hike, Bike, Run (D-09): activities are personal. Only the owner reads them unless shared, admins included,
// and only the owner changes them. Every track and cell here is made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');

let srv, admin, partner;
before(async () => { srv = await startTestServer(); });
after(async () => { await srv.close(); });
beforeEach(async () => {
    await srv.reset();
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    partner = (await srv.api('POST', '/api/auth/register', { body: { name: 'Partner', email: 'partner@test.dev', password: 'partner-pass-1' } })).json;
});

// A synthetic run: an encoded polyline of a short line near 0,0 and two fake H3 cells.
const activity = (id, extra = {}) => ({
    id, sport: 'Run', name: 'Morning run', startTime: '2026-05-02T07:30:00Z', source: 'file',
    distanceM: 5012.4, movingTimeS: 1620, elapsedTimeS: 1700, elevationGainM: 42, avgHeartRate: 151,
    track: '??_ibE_ibE', bbox: [0, 0, 0.02, 0.02], cells: ['8a754e64992ffff', '8a754e649927fff'], ...extra,
});

test('the owner creates, reads, edits and deletes an activity', async () => {
    const created = await srv.api('POST', '/api/activities', { token: partner.token, body: activity('a1') });
    assert.equal(created.status, 201);
    assert.equal(created.json.ownerId, partner.user.id);
    assert.equal(created.json.version, 1);
    const read = await srv.api('GET', '/api/activities', { token: partner.token });
    assert.deepEqual(read.json.map(a => a.id), ['a1']);
    const put = await srv.api('PUT', '/api/activities/a1', { token: partner.token, body: { ...created.json, name: 'Easy run' } });
    assert.equal(put.status, 200);
    assert.equal(put.json.version, 2);
    assert.equal((await srv.api('DELETE', '/api/activities/a1', { token: partner.token })).status, 200);
    assert.deepEqual((await srv.api('GET', '/api/activities', { token: partner.token })).json, []);
});

test('nobody else sees a private activity, admins included; a shared one is visible to all', async () => {
    await srv.api('POST', '/api/activities', { token: partner.token, body: activity('private') });
    await srv.api('POST', '/api/activities', { token: partner.token, body: activity('open', { shared: true }) });
    const seenByAdmin = await srv.api('GET', '/api/activities', { token: admin.token });
    assert.deepEqual(seenByAdmin.json.map(a => a.id), ['open']);
    const seenByOwner = await srv.api('GET', '/api/activities', { token: partner.token });
    assert.deepEqual(seenByOwner.json.map(a => a.id).sort(), ['open', 'private']);
});

test('nobody but the owner changes, takes over or deletes an activity', async () => {
    const created = (await srv.api('POST', '/api/activities', { token: partner.token, body: activity('p1', { shared: true }) })).json;
    assert.equal((await srv.api('PUT', '/api/activities/p1', { token: admin.token, body: { ...created, name: 'Mine now' } })).status, 403);
    assert.equal((await srv.api('DELETE', '/api/activities/p1', { token: admin.token })).status, 403);
    const bulk = await srv.api('POST', '/api/activities/bulk', { token: admin.token, body: [activity('p1')] });
    assert.equal(bulk.status, 403);
    const put = await srv.api('PUT', '/api/activities/p1', { token: partner.token, body: { ...created, ownerId: admin.user.id } });
    assert.equal(put.json.ownerId, partner.user.id, 'the owner cannot be changed');
});

test('activities are checked for shape', async () => {
    const bad = [
        activity('b1', { sport: '' }),
        activity('b2', { startTime: '2026-05-02' }),
        activity('b3', { source: 'garmin-cloud' }),
        activity('b4', { distanceM: -1 }),
        activity('b5', { distanceM: 'far' }),
        activity('b6', { maxHeartRate: 400 }),
        activity('b7', { bbox: [10, 0, 0, 1] }),
        activity('b8', { cells: ['not-a-cell'] }),
        activity('b9', { shared: 'yes' }),
        activity('b10', { track: 'x'.repeat(600001) }),
        activity('b11', { cells: Array(40001).fill('8a754e64992ffff') }),
        JSON.parse('{"id":"b12","sport":"Run","startTime":"2026-05-02T07:30:00Z","extra":{"__proto__":{"x":1}}}'),
    ];
    for (const body of bad) assert.equal((await srv.api('POST', '/api/activities', { token: partner.token, body })).status, 400, body.id);
});

test('bulk import saves many activities in one go and caps the batch', async () => {
    const list = Array.from({ length: 30 }, (_, i) => activity(`bulk-${i}`, { startTime: `2026-05-${String(i % 28 + 1).padStart(2, '0')}T06:00:00Z` }));
    const r = await srv.api('POST', '/api/activities/bulk', { token: partner.token, body: list });
    assert.equal(r.status, 201);
    assert.equal(r.json.count, 30);
    assert.equal(r.json.versions['bulk-0'], 1);
    const all = (await srv.api('GET', '/api/activities', { token: partner.token })).json;
    assert.ok(all.every(a => a.ownerId === partner.user.id));
    const tooMany = Array.from({ length: 501 }, (_, i) => ({ id: `t${i}`, sport: 'Walk', startTime: '2026-05-02T07:30:00Z' }));
    assert.equal((await srv.api('POST', '/api/activities/bulk', { token: partner.token, body: tooMany })).status, 413);
});

test('the list view can leave out tracks and cells, filter by time and sort', async () => {
    await srv.api('POST', '/api/activities/bulk', { token: partner.token, body: [
        activity('jan', { startTime: '2026-01-10T08:00:00Z' }),
        activity('mar', { startTime: '2026-03-10T08:00:00Z' }),
        activity('jun', { startTime: '2026-06-10T08:00:00Z' }),
    ] });
    const summary = (await srv.api('GET', '/api/activities?fields=summary&sort=desc', { token: partner.token })).json;
    assert.deepEqual(summary.map(a => a.id), ['jun', 'mar', 'jan']);
    assert.equal(summary[0].track, undefined);
    assert.equal(summary[0].cells, undefined);
    assert.equal(summary[0].hasTrack, true);
    assert.equal(summary[0].cellCount, 2);
    const withCells = (await srv.api('GET', '/api/activities?fields=cells', { token: partner.token })).json;
    assert.equal(withCells[0].track, undefined);
    assert.equal(withCells[0].cells.length, 2);
    const forMap = (await srv.api('GET', '/api/activities?fields=map', { token: partner.token })).json;
    assert.equal(forMap[0].track, undefined);
    assert.equal(forMap[0].cells, undefined);
    assert.equal(forMap[0].mapTrack, '??_ibE_ibE');
    const spring = (await srv.api('GET', '/api/activities?after=2026-02-01&before=2026-04-01', { token: partner.token })).json;
    assert.deepEqual(spring.map(a => a.id), ['mar']);
});

test('activities go into backups and come back on restore', async () => {
    await srv.api('POST', '/api/activities', { token: partner.token, body: activity('kept') });
    const backup = await srv.api('GET', '/api/backup', { token: admin.token });
    assert.deepEqual(backup.json.activities.map(a => a.id), ['kept']);
    await srv.api('POST', '/api/wipe', { token: admin.token });
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    const job = await srv.restore(admin.token, { ...backup.json, restoreOptions: { mode: 'merge' } });
    assert.equal(job.json.status, 'Completed');
    const { rows } = await srv.pool.query('SELECT data FROM activities');
    assert.deepEqual(rows.map(r => r.data.id), ['kept']);
});

// Made-up streams: three samples along the same fake line.
const streams = (extra = {}) => ({ v: 1, d: [0, 500, 1000], t: [0, 160, 330], m: [0, 160, 320], e: [10, null, 14], hr: [140, 150, null], p: '??_ibE_ibE', ...extra });

test('one activity reads whole, with its streams; lists leave the streams out', async () => {
    await srv.api('POST', '/api/activities', { token: partner.token, body: activity('s1', { streams: streams() }) });
    const one = await srv.api('GET', '/api/activities/s1', { token: partner.token });
    assert.equal(one.status, 200);
    assert.deepEqual(one.json.streams, streams());
    assert.equal(one.json.track, '??_ibE_ibE');
    for (const fields of ['summary', 'cells', 'map']) {
        const list = (await srv.api('GET', `/api/activities?fields=${fields}`, { token: partner.token })).json;
        assert.equal(list[0].streams, undefined, fields);
        assert.equal(list[0].hasStreams, true, fields);
    }
});

test("someone else's private activity is not found, a shared one is", async () => {
    await srv.api('POST', '/api/activities', { token: partner.token, body: activity('hidden') });
    await srv.api('POST', '/api/activities', { token: partner.token, body: activity('seen', { shared: true }) });
    assert.equal((await srv.api('GET', '/api/activities/hidden', { token: admin.token })).status, 404);
    assert.equal((await srv.api('GET', '/api/activities/nope', { token: partner.token })).status, 404);
    assert.equal((await srv.api('GET', '/api/activities/seen', { token: admin.token })).status, 200);
    assert.equal((await srv.api('GET', '/api/activities/hidden')).status, 401);
});

test('streams are checked for shape', async () => {
    const bad = [
        streams({ v: 2 }),
        streams({ d: [0] }),
        streams({ d: Array(2001).fill(0) }),
        streams({ t: [0, 1] }),
        streams({ t: [0, null, 2] }),
        streams({ hr: [1, 'x', 2] }),
        streams({ speed: [1, 2, 3] }),
        streams({ toString: [1, 2, 3] }),
        streams({ p: 'x'.repeat(40001) }),
        [1, 2, 3],
    ];
    for (const [i, s] of bad.entries()) assert.equal((await srv.api('POST', '/api/activities', { token: partner.token, body: activity(`bs${i}`, { streams: s }) })).status, 400, `case ${i}`);
});

test('deleting many activities at once: all the owner\'s or none', async () => {
    await srv.api('POST', '/api/activities/bulk', { token: partner.token, body: [activity('p1'), activity('p2', { source: 'apple' }), activity('p3')] });
    await srv.api('POST', '/api/activities', { token: admin.token, body: activity('x1') });
    const list = async (token) => (await srv.api('GET', '/api/activities?fields=summary', { token })).json.map(a => a.id).sort();

    // One that isn't theirs refuses the whole request.
    assert.equal((await srv.api('POST', '/api/activities/delete', { token: partner.token, body: { ids: ['p1', 'x1'] } })).status, 403);
    assert.deepEqual(await list(partner.token), ['p1', 'p2', 'p3']);
    assert.deepEqual(await list(admin.token), ['x1']);

    for (const body of [{}, { ids: 'p1' }, { ids: [1] }]) assert.equal((await srv.api('POST', '/api/activities/delete', { token: partner.token, body })).status, 400);
    assert.equal((await srv.api('POST', '/api/activities/delete', { token: partner.token, body: { ids: Array.from({ length: 501 }, (_, i) => `n${i}`) } })).status, 413);

    const done = await srv.api('POST', '/api/activities/delete', { token: partner.token, body: { ids: ['p1', 'p2', 'gone'] } });
    assert.equal(done.status, 200);
    assert.deepEqual(await list(partner.token), ['p3']);
    assert.deepEqual(await list(admin.token), ['x1']);
});

test('deleting one source keeps a workout another source also recorded, under that source', async () => {
    const appleCopy = { id: 'apple-1777707000-run', source: 'apple', sport: 'Run', name: 'Outdoor run', startTime: '2026-05-02T07:30:00Z', distanceM: 5030, movingTimeS: 1625, avgHeartRate: 150, calories: 410, hasTrack: false, hasStreams: false, device: 'Watch' };
    // A Strava workout with Apple Health's copy merged in (it filled the calories), one with only Strava, one only Apple.
    await srv.api('POST', '/api/activities/bulk', { token: partner.token, body: [
        activity('strava-1', { source: 'export', calories: 400, alsoFrom: [appleCopy], filledFrom: { calories: 'apple' } }),
        activity('strava-2', { source: 'export', startTime: '2026-05-03T07:30:00Z' }),
        activity('apple-x', { source: 'apple', startTime: '2026-05-04T07:30:00Z', alsoFrom: [{ ...appleCopy, id: 'strava-3', source: 'export', startTime: '2026-05-04T07:30:00Z' }] }),
    ] });
    await srv.api('POST', '/api/activities', { token: admin.token, body: activity('strava-9', { source: 'export', alsoFrom: [appleCopy] }) });
    assert.equal((await srv.api('POST', '/api/activities/delete', { token: partner.token, body: { ids: ['strava-1'], source: 'nope' } })).status, 400);
    assert.equal((await srv.api('POST', '/api/activities/delete', { token: partner.token, body: { ids: ['strava-9'], source: 'export' } })).status, 403);

    const done = await srv.api('POST', '/api/activities/delete', { token: partner.token, body: { ids: ['strava-1', 'strava-2', 'apple-x'], source: 'export' } });
    assert.equal(done.status, 200);
    assert.deepEqual([done.json.deleted, done.json.kept], [1, 2]);
    const all = (await srv.api('GET', '/api/activities', { token: partner.token })).json.sort((a, b) => a.id.localeCompare(b.id));
    assert.deepEqual(all.map(a => a.id), ['apple-1777707000-run', 'apple-x']);
    const promoted = all[0];
    // Apple Health's copy is now the activity: its figures, no route (Strava's goes with Strava), still the partner's.
    assert.equal(promoted.source, 'apple');
    assert.equal(promoted.ownerId, partner.user.id);
    assert.equal(promoted.distanceM, 5030);
    assert.equal(promoted.calories, 410);
    assert.equal(promoted.track, undefined);
    assert.equal(promoted.cells, undefined);
    assert.equal(promoted.alsoFrom, undefined);
    assert.equal(promoted.filledFrom, undefined);
    // Apple's own activity just lost the Strava copy.
    assert.equal(all[1].alsoFrom, undefined);
    assert.equal(all[1].track, '??_ibE_ibE');
});

test('WG-21: a trip link is checked, kept on edit and in the list, and survives removing the stored source', async () => {
    const link = { tripId: 'trip-made-up', day: '2026-05-02', placeIds: ['place-1'], linkedAt: '2026-05-03T10:00:00.000Z' };
    const bad = async (trip) => (await srv.api('POST', '/api/activities', { token: partner.token, body: activity(`bad-${Math.random()}`, { trip }) })).status;
    assert.equal(await bad({ day: '2026-05-02', linkedAt: link.linkedAt }), 400, 'no trip id');
    assert.equal(await bad({ ...link, day: 'May 2' }), 400, 'bad day');
    assert.equal(await bad({ ...link, placeIds: Array.from({ length: 21 }, (_, i) => `p${i}`) }), 400, 'too many places');
    assert.equal(await bad({ ...link, extra: 1 }), 400, 'unknown field');
    assert.equal(await bad({ ...link, linkedAt: 'yesterday' }), 400, 'bad time');
    const merged = activity('export-1', { source: 'export', trip: link, alsoFrom: [{ id: 'apple-1', source: 'apple', sport: 'Run', startTime: '2026-05-02T07:30:05Z', distanceM: 5000 }] });
    const created = await srv.api('POST', '/api/activities', { token: partner.token, body: merged });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const list = await srv.api('GET', '/api/activities?fields=summary', { token: partner.token });
    assert.deepEqual(list.json[0].trip, link);
    const removed = await srv.api('POST', '/api/activities/delete', { token: partner.token, body: { ids: ['export-1'], source: 'export' } });
    assert.equal(removed.json.kept, 1);
    const after = await srv.api('GET', '/api/activities/apple-1', { token: partner.token });
    assert.deepEqual(after.json.trip, link, 'the link moves with the workout to the remaining source');
});
