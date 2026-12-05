// Hike, Bike, Run 3D city map: city areas built by tools/city-areas are listed and served to members.
// The area here is made up (in the ocean off 0,0).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { startTestServer } = require('../helpers/testServer');
const { cleanIndex } = require('../../mapAreas');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wg-areas-'));
const AREA = { name: 'sea', label: 'Open sea', origin: [0.01, 0.01], bounds: [-100, 100, -100, 100], trees: [[1, 2, 8, 3, 0]] };

let srv, member;
before(async () => {
    process.env.MAP_AREAS_DIR = dir;
    fs.writeFileSync(path.join(dir, 'sea.json'), JSON.stringify(AREA));
    fs.writeFileSync(path.join(dir, 'secret.json'), '{"not":"listed"}');
    fs.writeFileSync(path.join(dir, 'index.json'), JSON.stringify({ version: 1, areas: [
        { id: 'sea', label: 'Open sea', origin: [0.01, 0.01], bounds: [-100, 100, -100, 100], bytes: 100, built: '2026-12-05T00:00:00Z' },
        { id: '../etc', origin: [0, 0], bounds: [0, 1, 0, 1] },
        { id: 'nobounds', origin: [0, 0] },
    ] }));
    srv = await startTestServer();
    await srv.reset();
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
});
after(async () => { delete process.env.MAP_AREAS_DIR; await srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('members list the valid areas only', async () => {
    const res = await srv.api('GET', '/api/map/areas', { token: member.token });
    assert.equal(res.status, 200);
    assert.deepEqual(res.json.areas.map((a) => a.id), ['sea']);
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
