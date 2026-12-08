// Place capture API (WG-05): the short-link route and the `capture` provenance field. The resolver's network is
// replaced with a fake (its safety rules are tested in test/linkResolver.test.js). All links and places are made up.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');
const resolver = require('../../places/linkResolver');

let srv, member;
const realResolve = resolver.state.resolve;
before(async () => { srv = await startTestServer(); });
after(async () => { resolver.state.resolve = realResolve; await srv.close(); });
beforeEach(async () => {
    await srv.reset();
    resolver.state.resolve = realResolve;
    member = (await srv.api('POST', '/api/auth/register', { body: { name: 'Member', email: 'member@test.dev', password: 'member-pass-1' } })).json;
});

const PLACE = 'https://www.google.com/maps/place/Made+Up+Tower/@10.5,20.25,17z/data=!3d10.51!4d20.26';

test('resolve-link needs a session and a url', async () => {
    assert.equal((await srv.api('POST', '/api/places/resolve-link', { body: { url: 'https://maps.app.goo.gl/x' } })).status, 401);
    assert.equal((await srv.api('POST', '/api/places/resolve-link', { token: member.token, body: {} })).status, 400);
    assert.equal((await srv.api('POST', '/api/places/resolve-link', { token: member.token, body: { url: 42 } })).status, 400);
});

test('resolve-link refuses anything but allowlisted short links, without touching the network', async () => {
    for (const url of ['https://example.com/x', 'http://maps.app.goo.gl/x', 'https://169.254.169.254/latest/meta-data', PLACE]) {
        const res = await srv.api('POST', '/api/places/resolve-link', { token: member.token, body: { url } });
        assert.equal(res.status, 400, url);
        assert.match(res.json.error, /short Google Maps and Apple Maps links/);
    }
});

test('resolve-link returns the expanded URL and what it holds', async () => {
    const seen = [];
    resolver.state.resolve = async (url) => { seen.push(url); return { url: PLACE }; };
    const res = await srv.api('POST', '/api/places/resolve-link', { token: member.token, body: { url: 'https://maps.app.goo.gl/MadeUp' } });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    assert.deepEqual(res.json, { url: PLACE, link: { source: 'google', lat: 10.51, lon: 20.26, precision: 'pin', name: 'Made Up Tower' } });
    assert.deepEqual(seen, ['https://maps.app.goo.gl/MadeUp']);
});

test('resolver refusals keep their status and message', async () => {
    resolver.state.resolve = async () => { throw new resolver.ResolveError(422, 'The link leads somewhere other than a map'); };
    const res = await srv.api('POST', '/api/places/resolve-link', { token: member.token, body: { url: 'https://maps.app.goo.gl/MadeUp' } });
    assert.equal(res.status, 422);
    assert.equal(res.json.error, 'The link leads somewhere other than a map');
    resolver.state.resolve = async () => { throw new Error('socket hang up'); };
    assert.equal((await srv.api('POST', '/api/places/resolve-link', { token: member.token, body: { url: 'https://maps.app.goo.gl/MadeUp' } })).status, 502);
});

test('places keep their capture provenance; bad provenance is refused', async () => {
    const ok = await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Made Up Tower', lat: 10.51, lon: 20.26, capture: { kind: 'link', at: '2026-12-08T10:00:00.000Z' } } });
    assert.equal(ok.status, 201, JSON.stringify(ok.json));
    assert.deepEqual(ok.json.capture, { kind: 'link', at: '2026-12-08T10:00:00.000Z' });
    const file = await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Imaginary Park', lat: 10.6, lon: 20.3, capture: { kind: 'kml', at: '2026-12-08T10:00:00Z', file: 'trip.kmz' } } });
    assert.equal(file.status, 201);
    for (const capture of [{ kind: 'scrape', at: '2026-12-08T10:00:00Z' }, { kind: 'link', at: 'today' }, { kind: 'link', at: '2026-12-08T10:00:00Z', html: '<p>' }, 'link']) {
        const bad = await srv.api('POST', '/api/places', { token: member.token, body: { name: 'X', lat: 1, lon: 2, capture } });
        assert.equal(bad.status, 400, JSON.stringify(capture));
    }
});

test('importing the same Google place twice finds the first one instead of adding another', async () => {
    const refs = [{ provider: 'google', externalId: 'ChIJmadeUpPlaceId01' }];
    const first = await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Made Up Tower', lat: 10.51, lon: 20.26, refs, capture: { kind: 'csv', at: '2026-12-08T10:00:00Z', file: 'list.csv' } } });
    assert.equal(first.status, 201);
    const match = await srv.api('POST', '/api/places/match', { token: member.token, body: { name: 'Made Up Tower', lat: 10.51, lon: 20.26, refs } });
    assert.equal(match.json.matches[0].verdict, 'same');
    assert.equal(match.json.matches[0].place.id, first.json.id);
    const again = await srv.api('POST', '/api/places', { token: member.token, body: { name: 'Made Up Tower', lat: 10.51, lon: 20.26, refs } });
    assert.equal(again.status, 409);
    assert.equal(again.json.placeId, first.json.id);
    assert.equal((await srv.api('GET', '/api/places', { token: member.token })).json.length, 1);
});
