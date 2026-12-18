// Hike, Bike, Run (D-10): the Strava API sync. Strava is faked here; every athlete, activity and route is made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');
const { encodePolyline } = require('../../mapTrack');

let srv, admin, member;
const SECRET = 'fake-client-secret-0123456789';
const route = encodePolyline([[10.001, 20.001], [10.002, 20.003], [10.004, 20.002]]);

/** A fake www.strava.com: answers what a test puts in `strava.activities` and records every request. */
const strava = { calls: [], activities: [], deleted: new Set(), headers: {} };
let originalFetch;
const summary = (id, day, withRoute = true) => ({
    id, name: `Activity ${id}`, sport_type: 'Run', start_date: `${day}T08:00:00Z`, timezone: '(GMT+00:00) UTC',
    distance: 5000, moving_time: 1500, elapsed_time: 1600, map: { summary_polyline: withRoute ? route : '' },
});
const reply = (body, status = 200) => new Response(body === null ? null : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...strava.headers } });

before(async () => {
    srv = await startTestServer();
    originalFetch = global.fetch;
    global.fetch = async (input, init = {}) => {
        const url = new URL(typeof input === 'string' ? input : input.url || String(input));
        if (url.hostname !== 'www.strava.com') return originalFetch(input, init);
        const form = init.body ? Object.fromEntries(new URLSearchParams(String(init.body))) : {};
        strava.calls.push({ method: init.method || 'GET', path: url.pathname, query: Object.fromEntries(url.searchParams), form, auth: init.headers?.Authorization });
        if (url.pathname === '/oauth/token') {
            if (form.client_secret !== SECRET) return reply({ message: 'Bad Request' }, 400);
            return reply({ access_token: 'access-1', refresh_token: 'refresh-1', expires_at: Math.floor(Date.now() / 1000) + 21600, athlete: { id: 42, firstname: 'Test', lastname: 'Athlete' } });
        }
        if (url.pathname === '/oauth/deauthorize') return reply({ access_token: form.access_token });
        if (url.pathname === '/api/v3/athlete/activities') {
            const after = Number(url.searchParams.get('after'));
            const page = Number(url.searchParams.get('page'));
            const list = strava.activities.filter(a => Date.parse(a.start_date) / 1000 > after);
            return reply(page === 1 ? list : []);
        }
        const one = /^\/api\/v3\/activities\/(\d+)$/.exec(url.pathname);
        if (one) {
            const a = strava.activities.find(x => String(x.id) === one[1]);
            if (!a || strava.deleted.has(one[1])) return reply({ message: 'Record Not Found' }, 404);
            return reply({ ...a, calories: 300, map: { ...a.map, polyline: a.map.summary_polyline } });
        }
        if (url.pathname === '/api/v3/push_subscriptions' && init.method === 'POST') {
            // Strava checks the callback before it answers.
            const check = await originalFetch(`${srv.base}/api/strava/webhook?hub.mode=subscribe&hub.verify_token=${form.verify_token}&hub.challenge=abc`);
            const body = await check.json();
            if (body['hub.challenge'] !== 'abc') return reply({ message: 'callback url not verifiable' }, 400);
            return reply({ id: 9 }, 201);
        }
        if (/^\/api\/v3\/push_subscriptions\/\d+$/.test(url.pathname)) return reply(null, 204);
        return reply({ message: 'Not Found' }, 404);
    };
});
after(async () => { global.fetch = originalFetch; delete process.env.PUBLIC_URL; await srv.close(); });
beforeEach(async () => {
    await srv.reset();
    srv.__test.strava.__test.resetPause();
    Object.assign(strava, { calls: [], activities: [], deleted: new Set(), headers: {} });
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
    await srv.api('PATCH', '/api/settings', { token: admin.token, body: { stravaClientId: '12345', stravaClientSecret: SECRET } });
});

/** Waits for a sync to finish; with `previous` (an earlier status), for one that started after it. */
const waitForSync = async (token, previous) => {
    for (let i = 0; i < 200; i++) {
        const s = (await srv.api('GET', '/api/strava/status', { token })).json;
        if (previous && s.lastResult?.at === previous.lastResult?.at && s.lastError === previous.lastError) { await new Promise(r => setTimeout(r, 20)); continue; }
        if (!s.syncing && (s.lastResult || s.lastError)) return s;
        await new Promise(r => setTimeout(r, 20));
    }
    throw new Error('sync did not finish');
};

/** Connects the member's (fake) Strava account, syncing from `syncFrom`. */
const connect = async (token, syncFrom) => {
    const started = await srv.api('POST', '/api/strava/connect', { token, body: { syncFrom } });
    assert.equal(started.status, 200);
    const state = new URL(started.json.url).searchParams.get('state');
    const back = await callback(`state=${state}&code=code-1&scope=read,activity:read_all`);
    return { back, state, url: new URL(started.json.url) };
};

/** Strava's redirect back to the callback (not followed: the test server has no app page to land on). */
const callback = async (query) => {
    const res = await originalFetch(`${srv.base}/api/strava/callback?${query}`, { redirect: 'manual' });
    return { status: res.status, headers: res.headers };
};

const ids = async (token) => (await srv.api('GET', '/api/activities?fields=summary', { token })).json.map(a => a.id).sort();

test('the Strava app secret is held like the other keys and never reaches a browser or a backup', async () => {
    const s = (await srv.api('GET', '/api/settings', { token: admin.token })).json;
    assert.equal(s.stravaClientId, '12345');
    assert.equal(s.stravaClientSecret, '••••••••');
    assert.equal((await srv.api('PATCH', '/api/settings', { token: admin.token, body: { stravaClientId: 'abc' } })).status, 400);
    const backup = await srv.api('GET', '/api/backup', { token: admin.token, raw: true });
    assert.ok(!backup.text.includes(SECRET));
});

test('connecting sends the member to Strava with a one-time state and a callback on this instance', async () => {
    assert.equal((await srv.api('POST', '/api/strava/connect', { token: member.token, body: { syncFrom: '2099-01-01' } })).status, 400);
    const { back, state, url } = await connect(member.token, '2026-11-01');
    assert.equal(url.origin + url.pathname, 'https://www.strava.com/oauth/authorize');
    assert.equal(url.searchParams.get('client_id'), '12345');
    assert.equal(url.searchParams.get('scope'), 'read,activity:read_all');
    assert.match(url.searchParams.get('redirect_uri'), /\/api\/strava\/callback$/);
    assert.equal(back.status, 303);
    assert.equal(back.headers.get('location'), '/activities?strava=connected');
    const again = await callback(`state=${state}&code=code-1&scope=read,activity:read_all`);
    assert.equal(again.headers.get('location'), '/activities?strava=expired', 'a state works once');
    const status = await waitForSync(member.token);
    assert.equal(status.connected, true);
    assert.equal(status.athleteName, 'Test Athlete');
    assert.equal(status.syncFrom, '2026-11-01');
    const raw = JSON.stringify(status);
    assert.ok(!raw.includes('access-1') && !raw.includes('refresh-1'), 'tokens stay on the server');
    const backup = await srv.api('GET', '/api/backup', { token: admin.token, raw: true });
    assert.ok(!backup.text.includes('refresh-1'));
});

test('a refused or narrowed authorization connects nothing', async () => {
    const started = await srv.api('POST', '/api/strava/connect', { token: member.token, body: { syncFrom: '2026-11-01' } });
    const state = new URL(started.json.url).searchParams.get('state');
    const back = await callback(`state=${state}&code=code-1&scope=read`);
    assert.equal(back.headers.get('location'), '/activities?strava=scope');
    assert.equal((await srv.api('GET', '/api/strava/status', { token: member.token })).json.connected, false);
});

test('the first sync adds what is missing since the chosen day, skipping activities from the export', async () => {
    // Already imported from the Strava export: same Strava id.
    await srv.api('POST', '/api/activities', { token: member.token, body: { id: 'strava-111', sport: 'Run', startTime: '2026-11-03T08:00:00Z', source: 'export', externalId: '111', name: 'From the export' } });
    strava.activities = [summary(100, '2026-10-20'), summary(111, '2026-11-03'), summary(222, '2026-11-20'), summary(333, '2026-11-21', false)];
    await connect(member.token, '2026-11-01');
    const status = await waitForSync(member.token);
    assert.equal(status.lastError, null);
    assert.equal(status.lastResult.added, 2);
    assert.equal(status.lastResult.alreadyThere, 1);
    assert.deepEqual(await ids(member.token), ['strava-111', 'strava-222', 'strava-333'], 'nothing before the chosen day, nothing twice');
    const list = strava.calls.find(c => c.path === '/api/v3/athlete/activities');
    assert.equal(Number(list.query.after), Date.parse('2026-11-01T00:00:00Z') / 1000 - 1);
    const details = strava.calls.filter(c => /^\/api\/v3\/activities\//.test(c.path)).map(c => c.path);
    assert.deepEqual(details, ['/api/v3/activities/222'], 'details only for new activities with a route');
    const all = (await srv.api('GET', '/api/activities', { token: member.token })).json;
    const synced = all.find(a => a.id === 'strava-222');
    assert.equal(synced.source, 'strava');
    assert.equal(synced.ownerId, member.user.id);
    assert.equal(synced.track, route);
    assert.equal(synced.calories, 300);
    assert.equal(all.find(a => a.id === 'strava-111').name, 'From the export', 'the export copy is left alone');
    assert.deepEqual((await srv.api('GET', '/api/activities', { token: admin.token })).json, [], 'synced activities are private');

    // Later syncs only add new activities, listing from a week before the newest one seen.
    strava.calls = [];
    strava.activities.push(summary(444, '2026-12-01'));
    assert.equal((await srv.api('POST', '/api/strava/sync', { token: member.token })).status, 202);
    const next = await waitForSync(member.token, status);
    assert.equal(next.lastResult.added, 1);
    const after = Number(strava.calls.find(c => c.path === '/api/v3/athlete/activities').query.after);
    assert.equal(after, Date.parse('2026-11-21T08:00:00Z') / 1000 - 7 * 86400);
    assert.deepEqual(strava.calls.filter(c => /^\/api\/v3\/activities\//.test(c.path)).map(c => c.path), ['/api/v3/activities/444']);
});

test('a Strava activity that is the same workout as one from Apple Health is merged into it, not added (D-12)', async () => {
    // Recorded on the watch, imported from Apple Health first: 26 minutes from 07:59:30, no route, heart rate.
    const apple = { id: 'apple-1795247970-run', sport: 'Run', startTime: '2026-11-21T07:59:30.000Z', source: 'apple', elapsedTimeS: 1620, movingTimeS: 1560, distanceM: 5050, avgHeartRate: 151, maxHeartRate: 170 };
    assert.equal((await srv.api('POST', '/api/activities', { token: member.token, body: apple })).status, 201);
    strava.activities = [summary(222, '2026-11-20'), summary(333, '2026-11-21')];
    await connect(member.token, '2026-11-01');
    const status = await waitForSync(member.token);
    assert.equal(status.lastError, null);
    assert.equal(status.lastResult.added, 1);
    assert.equal(status.lastResult.matched, 1);
    assert.deepEqual(await ids(member.token), ['apple-1795247970-run', 'strava-222'], 'the Strava copy is not stored twice');
    const merged = (await srv.api('GET', '/api/activities/apple-1795247970-run', { token: member.token })).json;
    assert.equal(merged.distanceM, 5050, "the stored activity's own figures stay");
    assert.equal(merged.track, route, 'the route it lacked comes from Strava');
    assert.equal(merged.calories, 300);
    assert.deepEqual(merged.filledFrom, { calories: 'strava', track: 'strava' });
    assert.equal(merged.alsoFrom.length, 1);
    assert.deepEqual({ ...merged.alsoFrom[0] }, { id: 'strava-333', source: 'strava', externalId: '333', name: 'Activity 333', sport: 'Run', startTime: '2026-11-21T08:00:00.000Z', distanceM: 5000, movingTimeS: 1500, elapsedTimeS: 1600, calories: 300, hasTrack: true, hasStreams: false });

    // The next sync knows it by its Strava id and asks Strava for nothing more about it.
    strava.calls = [];
    assert.equal((await srv.api('POST', '/api/strava/sync', { token: member.token })).status, 202);
    const next = await waitForSync(member.token, status);
    assert.equal(next.lastResult.added, 0);
    assert.equal(next.lastResult.alreadyThere, 2);
    assert.deepEqual(strava.calls.filter(c => /^\/api\/v3\/activities\//.test(c.path)), []);
    assert.equal((await srv.api('GET', '/api/activities/apple-1795247970-run', { token: member.token })).json.alsoFrom.length, 1);
});

test('alsoFrom and filledFrom are checked like the rest of an activity', async () => {
    const base = { id: 'apple-1', sport: 'Walk', startTime: '2026-11-21T08:00:00Z', source: 'apple' };
    const bad = [
        { alsoFrom: 'strava-1' },
        { alsoFrom: [{ id: 'strava-1', source: 'garmin', sport: 'Run', startTime: '2026-11-21T08:00:00Z' }] },
        { alsoFrom: [{ id: 'strava-1', source: 'strava', sport: 'Run', startTime: '2026-11-21T08:00:00Z', distanceM: -5 }] },
        { alsoFrom: Array.from({ length: 9 }, (_, i) => ({ id: `strava-${i}`, source: 'strava', sport: 'Run', startTime: '2026-11-21T08:00:00Z' })) },
        { filledFrom: { name: 'strava' } },
        { filledFrom: { track: 'somewhere' } },
    ];
    for (const extra of bad) assert.equal((await srv.api('POST', '/api/activities', { token: member.token, body: { ...base, ...extra } })).status, 400, JSON.stringify(extra));
    const ok = { ...base, alsoFrom: [{ id: 'strava-1', source: 'strava', sport: 'Run', startTime: '2026-11-21T08:00:00Z', distanceM: 5000, hasTrack: true, device: 'Made-up Watch' }], filledFrom: { track: 'strava', heartRateLine: 'apple' } };
    assert.equal((await srv.api('POST', '/api/activities', { token: member.token, body: ok })).status, 201);
});

test('moving the sync-from day earlier backfills only what is missing', async () => {
    strava.activities = [summary(100, '2026-10-20'), summary(222, '2026-11-20')];
    await connect(member.token, '2026-11-01');
    await waitForSync(member.token);
    assert.deepEqual(await ids(member.token), ['strava-222']);
    const changed = await srv.api('PATCH', '/api/strava/connection', { token: member.token, body: { syncFrom: '2026-10-01' } });
    assert.equal(changed.status, 200);
    const s = await waitForSync(member.token);
    assert.equal(s.syncFrom, '2026-10-01');
    assert.deepEqual(await ids(member.token), ['strava-100', 'strava-222']);
});

test('the sync stops for Strava\'s rate limit, keeps what it saved, and says when it continues', async () => {
    strava.activities = [summary(222, '2026-11-20')];
    strava.headers = { 'X-ReadRateLimit-Usage': '95,300', 'X-ReadRateLimit-Limit': '100,1000' };
    await connect(member.token, '2026-11-01');
    const s = await waitForSync(member.token);
    assert.match(s.lastError, /request limit/);
    assert.equal(s.pendingMore, true);
    assert.deepEqual(await ids(member.token), []);
});

test('real-time updates: admins subscribe the webhook; events add, rename and delete synced activities', async () => {
    strava.activities = [summary(222, '2026-11-20')];
    await connect(member.token, '2026-11-01');
    await waitForSync(member.token);

    assert.equal((await srv.api('POST', '/api/strava/app/webhook', { token: member.token })).status, 403);
    assert.equal((await srv.api('POST', '/api/strava/app/webhook', { token: admin.token })).status, 400, 'Strava needs https');
    process.env.PUBLIC_URL = 'https://wandergrid.example';
    try {
        const on = await srv.api('POST', '/api/strava/app/webhook', { token: admin.token });
        assert.equal(on.status, 200, JSON.stringify(on.json));
        assert.equal(on.json.subscribedUrl, 'https://wandergrid.example/api/strava/webhook');
        const info = (await srv.api('GET', '/api/strava/app', { token: admin.token })).json;
        assert.equal(info.realtime, true);
        assert.equal(info.callbackDomain, 'wandergrid.example');
        assert.equal((await srv.api('GET', '/api/strava/status', { token: member.token })).json.realtime, true);
    } finally { delete process.env.PUBLIC_URL; }
    assert.equal((await srv.api('GET', '/api/strava/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=x')).status, 403);

    const event = (extra) => srv.api('POST', '/api/strava/webhook', { body: { object_type: 'activity', owner_id: 42, subscription_id: 9, event_time: 1, ...extra } });
    assert.equal((await event({ subscription_id: 8, aspect_type: 'create', object_id: 555 })).status, 403, 'unknown subscriptions are refused');

    strava.activities.push(summary(555, '2026-12-05'));
    assert.equal((await event({ aspect_type: 'create', object_id: 555 })).status, 200);
    const waitFor = async (check) => { for (let i = 0; i < 200; i++) { if (await check()) return; await new Promise(r => setTimeout(r, 20)); } throw new Error('timed out'); };
    await waitFor(async () => (await ids(member.token)).includes('strava-555'));

    await event({ aspect_type: 'update', object_id: 555, updates: { title: 'Renamed on Strava' } });
    await waitFor(async () => (await srv.api('GET', '/api/activities', { token: member.token })).json.find(a => a.id === 'strava-555')?.name === 'Renamed on Strava');

    // A delete is believed only once Strava no longer has the activity.
    await event({ aspect_type: 'delete', object_id: 222 });
    await new Promise(r => setTimeout(r, 100));
    assert.ok((await ids(member.token)).includes('strava-222'), 'still on Strava, so kept');
    strava.deleted.add('222');
    await event({ aspect_type: 'delete', object_id: 222 });
    await waitFor(async () => !(await ids(member.token)).includes('strava-222'));

    const off = await srv.api('DELETE', '/api/strava/app/webhook', { token: admin.token });
    assert.equal(off.status, 200);
    assert.equal((await srv.api('GET', '/api/strava/app', { token: admin.token })).json.realtime, false);
});

test('disconnecting tells Strava, forgets the tokens and keeps the activities', async () => {
    strava.activities = [summary(222, '2026-11-20')];
    await connect(member.token, '2026-11-01');
    await waitForSync(member.token);
    assert.equal((await srv.api('DELETE', '/api/strava/connection', { token: member.token })).status, 200);
    assert.ok(strava.calls.some(c => c.path === '/oauth/deauthorize' && c.form.access_token === 'access-1'));
    assert.equal((await srv.api('GET', '/api/strava/status', { token: member.token })).json.connected, false);
    assert.deepEqual(await ids(member.token), ['strava-222']);
    assert.equal((await srv.api('POST', '/api/strava/sync', { token: member.token })).status, 404);
});

test('an app Strava made inactive says so in words', async () => {
    strava.activities = [summary(222, '2026-11-20')];
    const real = global.fetch;
    global.fetch = async (input, init) => {
        const url = typeof input === 'string' ? input : input.url || String(input);
        if (String(url).includes('/api/v3/athlete/activities')) return reply({ message: 'Forbidden', errors: [{ resource: 'Application', field: 'Status', code: 'Inactive' }] }, 403);
        return real(input, init);
    };
    try {
        await connect(member.token, '2026-11-01');
        const s = await waitForSync(member.token);
        assert.match(s.lastError, /inactive.*subscription/);
    } finally { global.fetch = real; }
});

test('one Strava account feeds one member', async () => {
    await connect(member.token, '2026-11-01');
    await waitForSync(member.token);
    const { back } = await connect(admin.token, '2026-11-01');
    assert.equal(back.headers.get('location'), '/activities?strava=taken');
});

test('without the Strava app nobody can connect', async () => {
    await srv.api('PATCH', '/api/settings', { token: admin.token, body: { stravaClientSecret: '' } });
    const s = (await srv.api('GET', '/api/strava/status', { token: member.token })).json;
    assert.equal(s.available, false);
    assert.equal((await srv.api('POST', '/api/strava/connect', { token: member.token, body: { syncFrom: '2026-11-01' } })).status, 409);
});

test('standalone PWA OAuth returns a CSP-safe completion page instead of redirecting', async () => {
    const started = await srv.api('POST', '/api/strava/connect', { token: member.token, body: { syncFrom: '2026-11-01', standalone: true } });
    assert.equal(started.status, 200);
    const state = new URL(started.json.url).searchParams.get('state');
    const okRes = await originalFetch(`${srv.base}/api/strava/callback?state=${state}&code=code-1&scope=read,activity:read_all`, { redirect: 'manual' });
    assert.equal(okRes.status, 200);
    assert.match(okRes.headers.get('content-type') || '', /text\/html/i);
    assert.equal(okRes.headers.get('cache-control'), 'no-store');
    const okHtml = await okRes.text();
    assert.match(okHtml, /Strava connected/);
    assert.doesNotMatch(okHtml, /<script/i, 'must not contain inline scripts (SEC-011 CSP)');
    const status = await waitForSync(member.token);
    assert.equal(status.connected, true);

    const deniedStart = await srv.api('POST', '/api/strava/connect', { token: admin.token, body: { syncFrom: '2026-11-01', standalone: true } });
    const deniedState = new URL(deniedStart.json.url).searchParams.get('state');
    const deniedRes = await originalFetch(`${srv.base}/api/strava/callback?state=${deniedState}&error=access_denied`, { redirect: 'manual' });
    assert.equal(deniedRes.status, 200);
    assert.match(await deniedRes.text(), /Connection cancelled/);
});
