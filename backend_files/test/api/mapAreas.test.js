// Hike, Bike, Run 3D city map: city areas built by tools/city-areas are listed and served to members.
// The area here is made up (in the ocean off 0,0).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startTestServer } = require('../helpers/testServer');
const http = require('http');
const { cleanIndex, areaCellFor } = require('../../mapAreas');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-areas-'));
const AREA = { name: 'sea', label: 'Open sea', origin: [0.01, 0.01], bounds: [-100, 100, -100, 100], trees: [[1, 2, 8, 3, 0]] };

let srv, member, admin, builder, builderCalls = [];
before(async () => {
    process.env.MAP_AREAS_DIR = dir;
    fs.writeFileSync(path.join(dir, 'sea.json'), JSON.stringify(AREA));
    fs.writeFileSync(path.join(dir, 'secret.json'), '{"not":"listed"}');
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ version: 1, areas: [
        { id: 'sea', label: 'Open sea', origin: [0.01, 0.01], bounds: [-100, 100, -100, 100], bytes: 100, built: '2026-12-05T00:00:00Z' },
        { id: '../etc', origin: [0, 0], bounds: [0, 1, 0, 1] },
        { id: 'nobounds', origin: [0, 0] },
        // Grid areas: one built before street detail (format 1), one current.
        { id: 'c9_9', label: 'Old', origin: [0.1024, 0.1024], bounds: [-650, 650, -650, 650] },
        { id: 'c10_10', label: 'Current', origin: [0.1132, 0.1132], bounds: [-650, 650, -650, 650], format: 5 },
    ] }));
    // A stand-in for tools/city-areas/builder.py.
    builder = http.createServer((req, res) => {
        let body = '';
        req.on('data', (c) => { body += c; });
        req.on('end', () => {
            builderCalls.push({ method: req.method, url: req.url, token: req.headers['x-builder-token'], body: body ? JSON.parse(body) : null });
            res.setHeader('Content-Type', 'application/json');
            if (req.method === 'POST') { res.statusCode = 202; return res.end(JSON.stringify({ id: JSON.parse(body).id, state: 'queued' })); }
            if (req.url === '/queue') return res.end(JSON.stringify({ queued: 2, running: 'c1_1', done: 3, failed: 0 }));
            res.end(JSON.stringify({ id: req.url.split('/').pop(), state: 'running' }));
        });
    });
    await new Promise((r) => builder.listen(0, '127.0.0.1', r));
    srv = await startTestServer();
    await srv.reset();
    admin = (await srv.api('POST', '/api/auth/register', { body: { name: 'Admin', email: 'admin@test.dev', password: 'admin-pass-1' } })).json;
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
});
after(async () => {
    delete process.env.MAP_AREAS_DIR; delete process.env.CITY_AREAS_BUILDER_URL; delete process.env.CITY_AREAS_BUILDER_TOKEN;
    await srv.close(); builder.close(); fs.rmSync(dir, { recursive: true, force: true });
});

test('members list the valid areas only', async () => {
    const res = await srv.api('GET', '/api/map/areas', { token: member.token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.areas.map((a) => a.id), ['sea', 'c9_9', 'c10_10']);
    assert.deepEqual(res.json.areas.map((a) => a.format), [1, 1, 5]);
    assert.deepEqual(res.json.areas[0].origin, [0.01, 0.01]);
    assert.equal((await srv.api('GET', '/api/map/areas')).status, 401);
});

test('an area is served by its id, and only listed ids', async () => {
    const res = await srv.api('GET', '/api/map/areas/sea', { token: member.token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json, AREA);
    for (const id of ['secret', 'missing', '..%2Findex', 'UPPER']) {
        assert.equal((await srv.api('GET', `/api/map/areas/${id}`, { token: member.token })).status, 404, id);
    }
    assert.equal((await srv.api('GET', '/api/map/areas/sea')).status, 401);
});

test('no folder or index means no areas', () => {
    assert.deepEqual(cleanIndex(null), []);
    assert.deepEqual(cleanIndex({ areas: [{ id: 'x', origin: [95, 0], bounds: [0, 1, 0, 1] }] }), []);
});

test('areas snap to a 1.2 km grid, the same cell wherever the camera lands in it', () => {
    const a = areaCellFor(0.001, 0.001), b = areaCellFor(0.009, 0.009);
    assert.equal(a.id, b.id);
    assert.equal(a.id, 'c0_0');
    assert.equal(areaCellFor(-0.001, -0.001).id, 'cm1_m1');
    assert.notEqual(areaCellFor(0.02, 0).id, a.id);
    assert.equal(a.half, 650);
});

test('admins ask the builder for the area around a place; members cannot', async () => {
    delete process.env.CITY_AREAS_BUILDER_URL;
    assert.equal((await srv.api('POST', '/api/map/areas/build', { token: admin.token, body: { lat: 0.3, lon: 0.3 } })).status, 503);
    process.env.CITY_AREAS_BUILDER_URL = `http://127.0.0.1:${builder.address().port}/`;
    process.env.CITY_AREAS_BUILDER_TOKEN = 'made-up-token';
    assert.equal((await srv.api('POST', '/api/map/areas/build', { token: member.token, body: { lat: 0.3, lon: 0.3 } })).status, 403);
    assert.equal((await srv.api('POST', '/api/map/areas/build', { token: admin.token, body: { lat: 'x' } })).status, 400);
    const res = await srv.api('POST', '/api/map/areas/build', { token: admin.token, body: { lat: 0.3, lon: 0.3, label: 'Open sea north' } });
    assert.equal(res.status, 202);
    const cell = areaCellFor(0.3, 0.3);
    assert.deepEqual(res.json, { id: cell.id, state: 'queued' });
    const call = builderCalls.at(-1);
    assert.equal(call.token, 'made-up-token');
    assert.deepEqual(call.body, { ...cell, label: 'Open sea north', priority: true });
    const st = await srv.api('GET', `/api/map/areas/build/${cell.id}`, { token: admin.token });
    assert.deepEqual(st.json, { id: cell.id, state: 'running' });
    assert.equal((await srv.api('GET', '/api/map/areas', { token: member.token })).json.builder, true);
});

test('explored places and visited cities are sent as one list: deduplicated, built ones skipped, in order', async () => {
    process.env.CITY_AREAS_BUILDER_URL = `http://127.0.0.1:${builder.address().port}`;
    builderCalls = [];
    const places = [{ lat: 0.5, lon: 0.5, label: 'Explored' }, { lat: 0.501, lon: 0.501 }, { lat: 0.0101, lon: 0.0101 }, { lat: 1.5, lon: 1.5, label: 'Visited city' }];
    const res = await srv.api('POST', '/api/map/areas/build', { token: admin.token, body: { places } });
    assert.equal(res.status, 202);
    assert.deepEqual(res.json.results.map((r) => r.id), [areaCellFor(0.5, 0.5).id, 'c0_0', areaCellFor(1.5, 1.5).id]);
    assert.ok(builderCalls.every((c) => c.body.priority === false));
    assert.deepEqual(builderCalls.map((c) => c.body.label), ['Explored', `Area near ${areaCellFor(0, 0).lat.toFixed(3)}, ${areaCellFor(0, 0).lon.toFixed(3)}`, 'Visited city']);
    assert.equal((await srv.api('POST', '/api/map/areas/build', { token: admin.token, body: { places: [] } })).status, 400);
    const q = await srv.api('GET', '/api/map/areas/queue', { token: admin.token });
    assert.deepEqual(q.json, { builder: true, queued: 2, running: 'c1_1', done: 3, failed: 0 });
    assert.equal((await srv.api('GET', '/api/map/areas/queue', { token: member.token })).status, 403);
});

test('grid areas built in an older format are built again; current ones are skipped', async () => {
    process.env.CITY_AREAS_BUILDER_URL = `http://127.0.0.1:${builder.address().port}`;
    const old = areaCellFor(0.1024, 0.1024), current = areaCellFor(0.1132, 0.1132);
    assert.deepEqual([old.id, current.id], ['c9_9', 'c10_10']);
    const res = await srv.api('POST', '/api/map/areas/build', { token: admin.token, body: { places: [{ lat: old.lat, lon: old.lon }, { lat: current.lat, lon: current.lon }] } });
    assert.deepEqual(res.json.results, [{ id: 'c9_9', state: 'queued' }, { id: 'c10_10', state: 'done' }]);
});
