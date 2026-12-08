// Heritage designations (WG-30): read from Wikidata (P1435) through a fake network for places with a Wikidata id, on
// request; withdrawn and deprecated designations are left out; recently read places are skipped; merges carry them.
// Every place, id and answer is made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');
const heritage = require('../../places/heritage');

let srv, member;
const real = { ...heritage.state };
before(async () => { srv = await startTestServer(); });
after(async () => { Object.assign(heritage.state, real); await srv.close(); });

const claim = (id, extra = {}) => ({ mainsnak: { datavalue: { value: { id } } }, rank: 'normal', ...extra });
const ENTITIES = {
    Q99100001: { id: 'Q99100001', claims: { P1435: [claim('Q9259'), claim('Q99199001', { rank: 'preferred' })] } },
    Q99100002: { id: 'Q99100002', claims: { P1435: [claim('Q99199002', { qualifiers: { P582: [{}] } }), claim('Q99199003', { rank: 'deprecated' })] } },
    Q99100003: { id: 'Q99100003', claims: {} },
    Q9259: { id: 'Q9259', labels: { en: { value: 'World Heritage Site' } } },
    Q99199001: { id: 'Q99199001', labels: { en: { value: 'Made-up national monument' } } },
};
let calls;
beforeEach(async () => {
    await srv.reset();
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
    calls = [];
    heritage.state.now = () => Date.parse('2026-12-08T12:00:00Z');
    heritage.state.fetch = async (url) => {
        calls.push(url);
        const ids = new URL(url).searchParams.get('ids').split('|');
        return { ok: true, status: 200, json: async () => ({ entities: Object.fromEntries(ids.map(id => [id, ENTITIES[id] || { id, missing: '' }])) }) };
    };
});

const add = async (name, qid, lat) => (await srv.api('POST', '/api/places', { token: member.token, body: { name, lat, lon: 20, category: 'sight', ...(qid ? { refs: [{ provider: 'wikidata', externalId: qid }] } : {}) } })).json;
const read = (ids, force) => srv.api('POST', '/api/places/heritage', { token: member.token, body: { ids, ...(force ? { force } : {}) } });

test('designations are read for places with a Wikidata id; withdrawn and deprecated ones are left out', async () => {
    const castle = await add('Made-up Castle', 'Q99100001', 10);
    const abbey = await add('Made-up Abbey', 'Q99100002', 10.1);
    const cafe = await add('Made-up Cafe', null, 10.2);
    const res = await read([castle.id, abbey.id, cafe.id]);
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.equal(res.json.read, 2);
    const byId = Object.fromEntries(res.json.places.map(p => [p.id, p]));
    assert.deepEqual(byId[castle.id].designations, [
        { qid: 'Q99199001', label: 'Made-up national monument', worldHeritage: false, source: 'wikidata', read: '2026-12-08' },
        { qid: 'Q9259', label: 'World Heritage Site', worldHeritage: true, source: 'wikidata', read: '2026-12-08' },
    ]);
    assert.equal(byId[abbey.id].designations, undefined, 'an ended or deprecated designation does not count');
    assert.equal(byId[abbey.id].designationsRead, '2026-12-08', 'but the place says it was checked');
    assert.equal(byId[cafe.id].designationsRead, undefined, 'no Wikidata id, nothing read');
    assert.ok(calls.every(u => u.startsWith('https://www.wikidata.org/w/api.php?')));
    assert.ok(!calls.some(u => /Made-up/.test(u)), 'only Wikidata ids leave the server');

    calls = [];
    assert.equal((await read([castle.id])).json.read, 0, 'read today: skipped');
    assert.equal(calls.length, 0);
    assert.equal((await read([castle.id], true)).json.read, 1, 'force reads again');
});

test('a merge carries the designations; a bad request or an outage says so', async () => {
    const a = await add('Made-up Castle', 'Q99100001', 10);
    const b = await add('Made-up Castle Keep', null, 10.0001);
    await read([a.id]);
    const merged = await srv.api('POST', '/api/places/merge', { token: member.token, body: { targetId: b.id, sourceId: a.id } });
    assert.equal(merged.status, 200, JSON.stringify(merged.json));
    assert.equal(merged.json.target.designations.length, 2);
    const undone = await srv.api('POST', '/api/places/unmerge', { token: member.token, body: { targetId: b.id, sourceId: a.id } });
    assert.equal(undone.json.target.designations, undefined, 'unmerge gives them back');

    assert.equal((await read([])).status, 400);
    assert.equal((await srv.api('POST', '/api/places/heritage', { body: { ids: [a.id] } })).status, 401);
    heritage.state.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const c = await add('Made-up Tower', 'Q99100003', 11);
    const down = await read([c.id]);
    assert.equal(down.status, 502);
    assert.match(down.json.error, /Wikidata answered 503/);
});

test('a place cannot be given a made-up designation', async () => {
    const res = await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Fake', lat: 1, lon: 1, designations: [{ qid: 'Q9259', label: 'World Heritage Site', worldHeritage: false, source: 'wikidata', read: '2026-12-08' }] } });
    assert.equal(res.status, 400);
    assert.match(res.json.error, /worldHeritage/);
});
