// Visits and collections (places/visitCore.mjs, places/collectionCore.mjs, WG-04). All places, trips and people are made up.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');

let v, c;
before(async () => {
    v = await import('../places/visitCore.mjs');
    c = await import('../places/collectionCore.mjs');
});

const visit = (over = {}) => ({ id: 'visit-aaaaaaaa-0001', placeId: 'place-aaaaaaaa-0001', outcome: 'visited', date: '2025-05-04', ...over });
const place = (id, over = {}) => ({ id: `place-aaaaaaaa-${id}`, name: `Place ${id}`, lat: 10, lon: 20, category: 'sight', countryCode: 'PT', ...over });

test('visit validation: outcome, date by precision, time, trip link, rating', () => {
    assert.equal(v.visitProblem(visit()), null);
    assert.equal(v.visitProblem(visit({ precision: 'month', date: '2025-05' })), null);
    assert.equal(v.visitProblem(visit({ precision: 'year', date: '2019' })), null);
    assert.match(v.visitProblem(visit({ precision: 'month', date: '2025-05-04' })), /YYYY-MM/);
    assert.match(v.visitProblem(visit({ date: '2025-13-01' })), /date/);
    assert.match(v.visitProblem(visit({ outcome: 'planned' })), /outcome/);
    assert.equal(v.visitProblem(visit({ time: '09:30', timezone: 'Europe/Lisbon' })), null);
    assert.match(v.visitProblem(visit({ precision: 'year', date: '2019', time: '09:30' })), /day precision/);
    assert.match(v.visitProblem(visit({ timezone: 'not a zone!' })), /timezone/);
    assert.match(v.visitProblem(visit({ tripId: 'trip-1' })), /together/);
    assert.equal(v.visitProblem(visit({ tripId: 'trip-1', itemId: 'a1', itemKind: 'activity' })), null);
    assert.match(v.visitProblem(visit({ itemKind: 'activity' })), /itemKind/);
    assert.match(v.visitProblem(visit({ rating: 6 })), /rating/);
    assert.match(v.visitProblem(visit({ outcome: 'skipped', rating: 4 })), /rated/);
    assert.match(v.visitProblem(visit({ placeId: 'Fountain' })), /placeId/);
    assert.match(v.visitProblem(JSON.parse('{"id":"visit-aaaaaaaa-0001","placeId":"place-aaaaaaaa-0001","outcome":"visited","date":"2025-05-04","x":{"__proto__":{}}}')), /__proto__/);
});

const trip = {
    id: 'trip-1', name: 'Spring trip', participants: ['u1', 'u2'],
    activities: [
        { id: 'a1', date: '2025-05-04', time: '10:00', title: 'Tower', placeId: 'place-aaaaaaaa-0001' },
        { id: 'a2', date: '2025-05-05', time: '', title: 'Market', placeId: 'place-aaaaaaaa-0002', participants: ['u2'] },
        { id: 'a3', date: '2025-05-20', time: '', title: 'Garden', placeId: 'place-aaaaaaaa-0003' },
        { id: 'a4', date: '2025-05-04', time: '', title: 'Unlinked' },
    ],
    accommodations: [{ id: 's1', name: 'Inn', checkInDate: '2025-05-03', checkOutDate: '2025-05-06', placeId: 'place-aaaaaaaa-0004' }],
    locations: [{ id: 'l1', name: 'Old Town', startDate: '2025-05-03', endDate: '2025-05-21', placeId: 'place-aaaaaaaa-0005' }],
};

test('linked trip items respect who takes part and skip unlinked items', () => {
    const items = v.linkedTripItems([trip], 'u1');
    assert.deepEqual(items.map(i => i.itemId).sort(), ['a1', 'a3', 'l1', 's1']);
    assert.ok(v.linkedTripItems([trip], 'u2').some(i => i.itemId === 'a2'));
    const merged = v.linkedTripItems([trip], 'u1', id => (id === 'place-aaaaaaaa-0001' ? 'place-aaaaaaaa-0009' : id));
    assert.equal(merged.find(i => i.itemId === 'a1').placeId, 'place-aaaaaaaa-0009');
});

test('a date passing never confirms: past items become prompts, answered items drop out', () => {
    const items = v.linkedTripItems([trip], 'u1');
    const today = '2025-05-10';
    const s = v.visitStatus(items, [], today);
    assert.deepEqual(s.prompts.map(i => i.itemId).sort(), ['a1', 's1']);
    assert.deepEqual(s.planned.map(i => i.itemId).sort(), ['a3', 'l1'], 'a stop still running is planned');
    const answered = v.visitStatus(items, [visit({ tripId: 'trip-1', itemId: 'a1', outcome: 'skipped' })], today);
    assert.deepEqual(answered.prompts.map(i => i.itemId), ['s1']);
    // Without an answer nothing is a visit, however old the trip.
    assert.equal(v.visitSummary([]).size, 0);
});

test('answering a prompt writes a day visit tied to the trip item', () => {
    const [item] = v.linkedTripItems([trip], 'u1').filter(i => i.itemId === 'a1');
    const rec = v.visitFromPrompt(item, 'visited', { id: 'visit-aaaaaaaa-0002', rating: 5, timezone: 'Europe/Lisbon' });
    assert.equal(v.visitProblem(rec), null);
    assert.deepEqual([rec.date, rec.time, rec.tripId, rec.itemId, rec.itemKind, rec.source, rec.rating], ['2025-05-04', '10:00', 'trip-1', 'a1', 'activity', 'trip', 5]);
    const skipped = v.visitFromPrompt(item, 'skipped', { id: 'visit-aaaaaaaa-0003', rating: 5 });
    assert.equal(skipped.rating, undefined, 'a skipped visit carries no rating');
    assert.equal(v.tripItemKey(rec), 'trip-1/a1');
});

test('summary counts repeat visits, the last one and the best rating per surviving place', () => {
    const list = [
        visit({ id: 'visit-aaaaaaaa-0001', date: '2023-07-02', rating: 3 }),
        visit({ id: 'visit-aaaaaaaa-0002', date: '2025-05-04', rating: 5 }),
        visit({ id: 'visit-aaaaaaaa-0003', date: '2024', precision: 'year', outcome: 'skipped' }),
        visit({ id: 'visit-aaaaaaaa-0004', placeId: 'place-aaaaaaaa-0002', date: '2024-02', precision: 'month' }),
    ];
    const sum = v.visitSummary(list, id => (id === 'place-aaaaaaaa-0002' ? 'place-aaaaaaaa-0001' : id));
    const s = sum.get('place-aaaaaaaa-0001');
    assert.equal(s.visited, 3);
    assert.equal(s.skipped, 1);
    assert.equal(s.last.id, 'visit-aaaaaaaa-0002');
    assert.equal(s.bestRating, 5);
    assert.deepEqual([...s.months].sort((a, b) => a - b), [2, 5, 7]);
    assert.deepEqual(v.sortVisits(list).map(x => x.date), ['2025-05-04', '2024-02', '2024', '2023-07-02']);
});

test('collection validation: manual lists and versioned smart rules', () => {
    const manual = { id: 'collection-aaaaaaaa-0001', name: 'Lisbon cafés', kind: 'manual', placeIds: ['place-aaaaaaaa-0001'] };
    assert.equal(c.collectionProblem(manual), null);
    assert.match(c.collectionProblem({ ...manual, placeIds: ['place-aaaaaaaa-0001', 'place-aaaaaaaa-0001'] }), /only once/);
    assert.match(c.collectionProblem({ ...manual, name: ' ' }), /name/);
    assert.match(c.collectionProblem({ ...manual, rule: { v: 1, match: 'all', conditions: [] } }), /no rule/);
    const smart = { id: 'collection-aaaaaaaa-0002', name: 'Museums to see', kind: 'smart', rule: { v: 1, match: 'all', conditions: [{ field: 'category', values: ['museum'] }, { field: 'state', values: ['not_visited'] }] } };
    assert.equal(c.collectionProblem(smart), null);
    assert.match(c.collectionProblem({ ...smart, rule: { ...smart.rule, v: 2 } }), /version/);
    assert.match(c.collectionProblem({ ...smart, rule: { ...smart.rule, conditions: [{ field: 'weather', values: ['sunny'] }] } }), /field/);
    assert.match(c.collectionProblem({ ...smart, rule: { ...smart.rule, conditions: [{ field: 'category', values: ['castle'] }] } }), /category/);
    assert.match(c.collectionProblem({ ...smart, rule: { ...smart.rule, conditions: [{ field: 'month', values: [13] }] } }), /month/);
    assert.match(c.collectionProblem({ ...smart, rule: { ...smart.rule, conditions: [{ field: 'near', lat: 95, lon: 0, km: 2 }] } }), /near/);
    assert.match(c.collectionProblem({ ...smart, rule: { ...smart.rule, conditions: [{ field: 'rating', min: 0 }] } }), /rating/);
    assert.match(c.collectionProblem({ ...smart, placeIds: [] }), /no placeIds/);
});

const world = () => {
    const places = [
        place('0001', { name: 'Tile Museum', category: 'museum' }),
        place('0002', { name: 'Coach Museum', category: 'museum', lat: 10.01 }),
        place('0003', { name: 'Harbour Café', category: 'food', countryCode: 'ES', lat: 10, lon: 179.99 }),
        place('0004', { name: 'Old Copy', category: 'museum', mergedInto: 'place-aaaaaaaa-0001' }),
        place('0005', { name: 'Not mine', category: 'museum' }),
    ];
    const saved = [
        { id: 'saved-aaaaaaaa-0001', placeId: 'place-aaaaaaaa-0001', tags: ['Rainy day'], rating: 4 },
        { id: 'saved-aaaaaaaa-0002', placeId: 'place-aaaaaaaa-0002', tags: ['rainy day'] },
        { id: 'saved-aaaaaaaa-0003', placeId: 'place-aaaaaaaa-0003' },
    ];
    const visits = [
        visit({ id: 'visit-aaaaaaaa-0001', placeId: 'place-aaaaaaaa-0004', date: '2024-12-01', rating: 5 }),
        visit({ id: 'visit-aaaaaaaa-0002', placeId: 'place-aaaaaaaa-0003', date: '2025-08-10', outcome: 'skipped' }),
    ];
    return c.ruleContext({ places, saved, visits });
};
const rule = (conditions, match = 'all') => ({ v: 1, match, conditions });
const names = (list) => list.map(p => p.name);

test('smart rules look only at my places and follow merges', () => {
    const ctx = world();
    assert.deepEqual(names(c.evaluateRule(rule([{ field: 'category', values: ['museum'] }]), ctx)), ['Coach Museum', 'Tile Museum'], 'merged and unrelated places are left out');
    assert.deepEqual(names(c.evaluateRule(rule([{ field: 'state', values: ['visited'] }]), ctx)), ['Tile Museum'], 'a visit to the merged copy counts for the survivor');
    assert.deepEqual(names(c.evaluateRule(rule([{ field: 'state', values: ['not_visited'] }]), ctx)), ['Coach Museum', 'Harbour Café']);
    assert.deepEqual(names(c.evaluateRule(rule([{ field: 'state', values: ['skipped'] }]), ctx)), ['Harbour Café']);
    assert.deepEqual(names(c.evaluateRule(rule([{ field: 'tag', values: ['RAINY DAY'] }]), ctx)), ['Coach Museum', 'Tile Museum']);
    assert.deepEqual(names(c.evaluateRule(rule([{ field: 'country', values: ['ES'] }]), ctx)), ['Harbour Café']);
    assert.deepEqual(names(c.evaluateRule(rule([{ field: 'month', values: [12] }]), ctx)), ['Tile Museum']);
    assert.deepEqual(names(c.evaluateRule(rule([{ field: 'rating', min: 4 }]), ctx)), ['Tile Museum']);
    assert.deepEqual(names(c.evaluateRule(rule([{ field: 'near', lat: 10, lon: -179.99, km: 5 }]), ctx)), ['Harbour Café'], 'distance works across 180°');
    assert.deepEqual(names(c.evaluateRule(rule([{ field: 'category', values: ['food'] }, { field: 'rating', min: 4 }], 'any'), ctx)), ['Harbour Café', 'Tile Museum']);
    assert.deepEqual(c.evaluateRule(rule([{ field: 'weather', values: ['x'] }]), ctx), [], 'an invalid rule selects nothing');
});

test('manual collections keep order, follow merges and never hold a place twice', () => {
    const ctx = world();
    const col = { id: 'collection-aaaaaaaa-0001', name: 'List', kind: 'manual', placeIds: ['place-aaaaaaaa-0002', 'place-aaaaaaaa-0004', 'place-aaaaaaaa-0001', 'place-aaaaaaaa-9999'] };
    assert.deepEqual(names(c.collectionPlaces(col, ctx)), ['Coach Museum', 'Tile Museum']);
    const added = c.withPlace({ ...col, placeIds: ['place-aaaaaaaa-0004'] }, 'place-aaaaaaaa-0001', ctx.resolve);
    assert.deepEqual(added.placeIds, ['place-aaaaaaaa-0001'], 'adding the survivor of a merged entry does not duplicate it');
    const removed = c.withoutPlace({ ...col, placeIds: ['place-aaaaaaaa-0004', 'place-aaaaaaaa-0002'] }, 'place-aaaaaaaa-0001', ctx.resolve);
    assert.deepEqual(removed.placeIds, ['place-aaaaaaaa-0002']);
});
