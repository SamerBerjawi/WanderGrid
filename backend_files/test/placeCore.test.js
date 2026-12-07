// Place identity and matching (places/placeCore.mjs, WG-03). All places are made up.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');

let core;
before(async () => { core = await import('../places/placeCore.mjs'); });

// About 111 m per 0.001° of latitude.
const place = (over = {}) => ({ id: 'place-aaaaaaaa-0001', name: 'Fountain Square', lat: 10, lon: 20, category: 'sight', ...over });

test('folding and name similarity', () => {
    assert.equal(core.foldName('  Église Saint-Jean '), 'eglise saint jean');
    assert.equal(core.nameSimilarity('Église Saint-Jean', 'eglise saint jean'), 1);
    assert.equal(core.nameSimilarity('The Clock Tower', 'Clock Tower'), 1);
    assert.equal(core.nameSimilarity('Clock Tower', 'Old Clock Tower Museum'), 0.85);
    assert.ok(core.nameSimilarity('Clock Tower', 'Harbour Café') < 0.3);
});

test('a shared provider id is the same place even far apart and with other names', () => {
    const a = place({ refs: [{ provider: 'wikidata', externalId: 'Q123' }] });
    const b = place({ id: 'place-bbbbbbbb-0002', name: 'Something else', lat: 11, refs: [{ provider: 'wikidata', externalId: 'Q123' }] });
    const c = core.comparePlaces(a, b);
    assert.equal(c.verdict, 'same');
    assert.deepEqual(c.reasons, ['same wikidata id']);
});

test('two different ids from one provider are different places', () => {
    const a = place({ refs: [{ provider: 'osm', externalId: 'node/1' }] });
    const b = place({ id: 'place-bbbbbbbb-0002', refs: [{ provider: 'osm', externalId: 'node/2' }] });
    assert.equal(core.comparePlaces(a, b).verdict, 'different');
});

test('same name close by is the same; past 300 m never', () => {
    assert.equal(core.comparePlaces(place(), place({ id: 'place-bbbbbbbb-0002', lat: 10.0005 })).verdict, 'same');
    assert.equal(core.comparePlaces(place(), place({ id: 'place-bbbbbbbb-0002', lat: 10.0035 })).verdict, 'different');
});

test('a partly matching name, or contradicting details, is only maybe', () => {
    assert.equal(core.comparePlaces(place(), place({ id: 'place-bbbbbbbb-0002', name: 'Fountain Square Market', lat: 10.001 })).verdict, 'maybe');
    assert.equal(core.comparePlaces(place(), place({ id: 'place-bbbbbbbb-0002', lat: 10.0005, category: 'food' })).verdict, 'maybe');
    assert.equal(core.comparePlaces(place({ countryCode: 'AA' }), place({ id: 'place-bbbbbbbb-0002', countryCode: 'BB' })).verdict, 'different');
    assert.equal(core.comparePlaces(place(), place({ id: 'place-bbbbbbbb-0002', name: 'Harbour Café', lat: 10.001 })).verdict, 'different');
});

test('aliases count as names', () => {
    const b = place({ id: 'place-bbbbbbbb-0002', name: 'Plaza Fuente', aliases: ['Fountain Square'], lat: 10.0003 });
    assert.equal(core.comparePlaces(place(), b).verdict, 'same');
});

test('findMatches ranks same before maybe and skips merged places', () => {
    const pool = [
        place({ id: 'place-cccccccc-0003', name: 'Fountain Square Market', lat: 10.001 }),
        place({ id: 'place-bbbbbbbb-0002', lat: 10.0004 }),
        place({ id: 'place-dddddddd-0004', lat: 10.0001, mergedInto: 'place-bbbbbbbb-0002' }),
        place({ id: 'place-eeeeeeee-0005', name: 'Harbour Café' }),
    ];
    const m = core.findMatches({ name: 'Fountain Square', lat: 10, lon: 20, category: 'sight' }, pool);
    assert.deepEqual(m.map(x => [x.place.id, x.verdict]), [['place-bbbbbbbb-0002', 'same'], ['place-cccccccc-0003', 'maybe']]);
});

test('validation', () => {
    assert.equal(core.placeProblem(place()), null);
    assert.match(core.placeProblem(place({ id: 'nope' })), /id/);
    assert.match(core.placeProblem(place({ lat: 'x' })), /lat/);
    assert.match(core.placeProblem(place({ category: 'castle' })), /category/);
    assert.match(core.placeProblem(place({ refs: [{ provider: 'wikidata', externalId: 'Q1' }, { provider: 'wikidata', externalId: 'Q1' }] })), /twice/);
    assert.match(core.placeProblem(place({ refs: [{ provider: 'wikidata', externalId: 'Q1', name: 'copied' }] })), /only provider/);
    assert.match(core.placeProblem(place({ refs: [{ provider: 'yelp', externalId: '1' }] })), /known provider/);
    assert.match(core.placeProblem(JSON.parse('{"id":"place-aaaaaaaa-0001","name":"x","lat":1,"lon":1,"__proto__":{"a":1}}')), /__proto__/);
    assert.equal(core.savedPlaceProblem({ id: 'saved-aaaaaaaa-0001', placeId: 'place-aaaaaaaa-0001', rating: 5, tags: ['coffee'] }), null);
    assert.match(core.savedPlaceProblem({ id: 'saved-aaaaaaaa-0001', placeId: 'place-aaaaaaaa-0001', rating: 6 }), /rating/);
});

test('merge then unmerge gives both places back unchanged', () => {
    const target = place({ id: 'place-aaaaaaaa-0001', refs: [{ provider: 'osm', externalId: 'node/1' }] });
    const source = { id: 'place-bbbbbbbb-0002', name: 'Plaza Fuente', aliases: ['Fountain Sq'], lat: 10.0002, lon: 20, locality: 'Oldtown', refs: [{ provider: 'wikidata', externalId: 'Q9' }] };
    const m = core.mergePlaces(target, source);
    assert.equal(m.source.mergedInto, target.id);
    assert.deepEqual(m.target.aliases, ['Plaza Fuente', 'Fountain Sq']);
    assert.deepEqual(m.target.refs.map(core.refKey), ['osm:node/1', 'wikidata:Q9']);
    assert.equal(m.target.locality, 'Oldtown');
    assert.throws(() => core.mergePlaces(m.target, m.source), /already merged/);
    const u = core.unmergePlaces(m.target, m.source);
    assert.deepEqual(u.target, target.aliases ? target : { ...target, aliases: [] });
    assert.deepEqual(u.source, source);
});

test('resolvePlace follows merges and stops on loops', () => {
    const a = { id: 'a', mergedInto: 'b' }, b = { id: 'b', mergedInto: 'c' }, c = { id: 'c' };
    assert.equal(core.resolvePlace('a', new Map([['a', a], ['b', b], ['c', c]])).id, 'c');
    const x = { id: 'x', mergedInto: 'y' }, y = { id: 'y', mergedInto: 'x' };
    assert.ok(core.resolvePlace('x', new Map([['x', x], ['y', y]])));
});
