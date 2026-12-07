// Trip Studio planner (tripStudio/planCore.mjs): stays, day trips, scheduling rules, months and date windows.
// The fixture pack is made up (test/fixtures/studioPack.js) and extended here with an invented second town.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { studioPack } = require('./fixtures/studioPack');

let plan;
before(async () => { plan = await import('../tripStudio/planCore.mjs'); });

const SRC = [{ id: 'editorial', fields: ['summary'], ref: 'test fixture' }];
const catalog = () => {
    const p = studioPack();
    p.destinations.push({ id: 'tp:hills', name: 'Hill Town', countryCode: 'NZ', timezone: 'Pacific/Auckland', kind: 'base', lat: -39.9, lon: 176.0,
        stay: { min: 1, typical: 2, max: 3, basis: 'editorial' }, tags: ['nature'], summary: 'An invented hill town.', sources: SRC });
    p.places.push(
        { id: 'tp:hills:gallery', destinationId: 'tp:hills', kind: 'site', name: 'Hill Gallery', categories: ['museums-art'], summary: 'Invented gallery.',
            lat: -39.91, lon: 176.01, priority: 'standard', duration: { min: 60, typical: 90, max: 120, basis: 'editorial' }, openingHours: { osm: 'Tu-Su 10:00-17:00; Mo off', source: 'editorial' }, sources: SRC },
        { id: 'tp:hills:tower', destinationId: 'tp:hills', kind: 'site', name: 'Clock Tower', categories: ['architecture'], summary: 'Invented tower.',
            lat: -39.92, lon: 176.02, priority: 'highlight', duration: { min: 30, typical: 60, max: 90, basis: 'editorial' }, booking: 'required-timed', sources: SRC },
    );
    return p;
};
const draft = (brief, extra = {}) => ({
    brief,
    destinations: [{ id: 'tp:harbour', nights: 2 }, { id: 'tp:valley', nights: 0 }, { id: 'tp:hills', nights: 2 }],
    items: [
        { placeId: 'tp:harbour:museum', state: 'must' }, { placeId: 'tp:harbour:market', state: 'saved' },
        { placeId: 'tp:harbour:fair', state: 'must' }, { placeId: 'tp:valley:walk', state: 'saved' },
        { placeId: 'tp:valley:bloom-walk', state: 'must' }, { placeId: 'tp:hills:gallery', state: 'must' },
        { placeId: 'tp:hills:tower', state: 'saved' }, { placeId: 'tp:harbour:nowhere', state: 'must', name: 'Gone' },
    ],
    ...extra,
});

test('reads OpenStreetMap opening days it understands and says unknown otherwise', () => {
    const days = (s) => { const r = plan.readOpeningHours(s); return r.open ? [...r.open].sort().join('') : null; };
    assert.equal(days('Mo off; Tu-Su 09:30-17:00; Dec 28-Jan 01 off'), '023456');
    assert.deepEqual(plan.readOpeningHours('Mo off; Tu-Su 09:30-17:00; Dec 28-Jan 01 off').closedDates, [{ start: '12-28', end: '01-01' }]);
    assert.equal(days('Mo, We-Th 09:30-17:00; Fr-Su 09:30-20:00'), '013456');
    assert.equal(days('Apr-Sep 09:30-17:30; Oct-Mar 09:30-16:30; Mo off'), '023456');
    assert.equal(days('24/7'), '0123456');
    assert.equal(days('Su off'), null, 'only a closed day says nothing about the others');
    assert.equal(days('sunrise-sunset'), null);
    assert.equal(days(''), null);
    const h = plan.readOpeningHours('Tu-Su 10:00-17:00; Mo off');
    assert.equal(plan.openOnDate(h, '2027-01-04').status, 'closed'); // a Monday
    assert.equal(plan.openOnDate(h, '2027-01-05').status, 'open');
    assert.equal(plan.openOnDate(plan.readOpeningHours(null), '2027-01-05').status, 'unknown');
});

test('needs dates and a destination before it plans', () => {
    assert.equal(plan.planTrip(draft({}), catalog()).error, 'needs-dates');
    assert.equal(plan.planTrip({ ...draft({ start: '2027-01-01', nights: 3 }), destinations: [] }, catalog()).error, 'needs-destinations');
});

test('plans stays, a day trip, transfers and days, deterministically', () => {
    const input = draft({ start: '2027-01-02', nights: 4, pace: 'balanced' });
    const a = plan.planTrip(input, catalog());
    const b = plan.planTrip(JSON.parse(JSON.stringify(input)), catalog());
    assert.deepEqual(a, b, 'same input, same plan');
    assert.equal(a.ok, true);
    assert.deepEqual(a.stays.map(s => [s.destinationId, s.nights, s.from]), [['tp:harbour', 2, '2027-01-02'], ['tp:hills', 2, '2027-01-04']]);
    assert.deepEqual(a.stays[0].dayTrips.map(t => t.destinationId), ['tp:valley'], 'the valley is a day trip from the harbour');
    assert.equal(a.transfers.length, 1);
    assert.equal(a.transfers[0].basis, 'estimate');
    assert.ok(a.transfers[0].km > 100 && a.transfers[0].hours >= 2);
    assert.equal(a.days.length, 5);
    assert.equal(a.days[0].capacity, 3.5, 'arrival is half a day');
    const tripDay = a.days.find(d => d.dayTrip);
    assert.equal(tripDay.dayTrip.destinationId, 'tp:valley');
    const bloom = tripDay.items.find(i => i.placeId === 'tp:valley:bloom-walk');
    assert.ok(bloom, 'the bloom is in season in early January');
    assert.ok(bloom.why.includes('Also covers Valley Walk'), 'the walk and the walk in bloom are one visit');
    assert.ok(!a.days.some(d => d.items.some(i => i.placeId === 'tp:valley:walk')));
    // Out-of-season event and unknown place are left out with reasons; a Must do left out is a warning.
    // Two harbour days, one of them the valley day trip: the saved market does not fit at a balanced pace.
    assert.deepEqual(a.leftOut.map(l => l.placeId).sort(), ['tp:harbour:fair', 'tp:harbour:market', 'tp:harbour:nowhere']);
    assert.match(a.leftOut.find(l => l.placeId === 'tp:harbour:market').reason, /not enough time/);
    assert.ok(!a.warnings.some(w => /Night Market/.test(w.message)), 'a saved place left out is not a warning');
    assert.match(a.leftOut.find(l => l.placeId === 'tp:harbour:fair').reason, /outside the published dates/);
    assert.ok(a.warnings.some(w => w.kind === 'left-out' && /Harbour Fair/.test(w.message)));
    assert.ok(a.warnings.some(w => w.kind === 'booking' && /Clock Tower/.test(w.message)));
    // The gallery is closed on Mondays: 2027-01-04 is a Monday, so it goes on the 5th or 6th.
    const galleryDay = a.days.find(d => d.items.some(i => i.placeId === 'tp:hills:gallery'));
    assert.notEqual(galleryDay.date, '2027-01-04');
    // Every placed item says why, and a missing duration is called an assumption.
    const longer = plan.planTrip({ ...input, brief: { ...input.brief, nights: 5 }, destinations: [{ id: 'tp:harbour', nights: 3 }, { id: 'tp:valley', nights: 0 }, { id: 'tp:hills', nights: 2 }] }, catalog());
    const market = longer.days.flatMap(d => d.items).find(i => i.placeId === 'tp:harbour:market');
    assert.ok(market, 'it fits with a third night at the harbour');
    assert.ok(market.why.some(w => /2 h assumed/.test(w)));
    assert.ok(market.why.some(w => /Hours unknown/.test(w)));
});

test('pins win, outside dates or on a closed day they warn', () => {
    const input = draft({ start: '2027-01-02', nights: 4 }, { pins: [{ placeId: 'tp:hills:gallery', date: '2027-01-04' }, { placeId: 'tp:hills:tower', date: '2027-03-01' }] });
    const a = plan.planTrip(input, catalog());
    assert.ok(a.days.find(d => d.date === '2027-01-04').items.some(i => i.placeId === 'tp:hills:gallery' && i.why.includes('Pinned by you')));
    assert.ok(a.warnings.some(w => w.kind === 'pin' && /Hill Gallery/.test(w.message) && /Monday/.test(w.message)));
    assert.ok(a.warnings.some(w => w.kind === 'pin' && /outside the trip/.test(w.message)));
});

test('nights are shared to fit the trip, at least one per stay', () => {
    const a = plan.planTrip(draft({ start: '2027-01-02', nights: 2 }), catalog());
    assert.deepEqual(a.stays.map(s => s.nights), [1, 1]);
    const c = plan.planTrip(draft({ start: '2027-01-02', nights: 7 }), catalog());
    assert.equal(c.stays.reduce((n, s) => n + s.nights, 0), 7);
});

test('the three paces and the months are explained', () => {
    const input = draft({ start: '2027-01-02', nights: 4 });
    const alts = plan.planAlternatives(input, catalog());
    assert.deepEqual(alts.map(x => x.pace), ['relaxed', 'balanced', 'intensive']);
    const months = plan.monthOverview(input, catalog(), 2027);
    assert.equal(months.length, 12);
    assert.ok(months[0].seasonal.in.some(x => x.placeId === 'tp:valley:bloom-walk'));
    assert.ok(months[1].seasonal.in.some(x => x.placeId === 'tp:harbour:fair'), 'the fair is in February 2027');
    assert.ok(months[5].seasonal.out.length >= 2);
    assert.ok(months[0].score > months[5].score);
    assert.equal(months[0].climate.find(c => c.destinationId === 'tp:hills').comfort.level, 'unknown', 'no climate stays unknown');
});

test('date windows prefer seasons, then fewer leave days', () => {
    const w = plan.dateWindows(draft({}), catalog(), { from: '2027-01-01', to: '2027-03-31', nights: 3, freeDates: ['2027-02-08'] });
    assert.ok(w.length >= 2);
    assert.ok(w[0].inSeason.length >= 1, JSON.stringify(w[0]));
    for (let i = 1; i < w.length; i++) assert.ok(Math.abs(plan.daysBetween(w[0].start, w[i].start)) >= 2, 'windows do not overlap much');
    assert.deepEqual(plan.dateWindows(draft({}), catalog(), { from: 'x', to: '2027-03-31', nights: 3 }), []);
});

test('planResponse reads only known fields from an untrusted body', () => {
    const r = plan.planResponse({ brief: { start: '2027-01-02', nights: 4, pace: 'warp', evil: 1 }, destinations: [{ id: 'tp:harbour', nights: 'x' }], items: 'nope', pins: [{ placeId: 1 }], windows: { from: '2027-01-01', to: '2027-02-01', nights: 3, freeDates: ['bad'] } }, catalog(), { year: 2027 });
    assert.equal(r.input.brief.pace, 'balanced');
    assert.equal(r.input.brief.evil, undefined);
    assert.deepEqual(r.input.items, []);
    assert.deepEqual(r.input.pins, []);
    assert.equal(r.plan.ok, true);
    assert.equal(r.year, 2027);
    assert.ok(Array.isArray(r.windows));
});

test('a leg is your time, else routed, else a straight line, and says which', () => {
    const a = { id: 'a', lat: 0, lon: 0 };
    const b = { id: 'b', lat: 0, lon: 1 }; // about 111 km
    assert.equal(plan.legEstimate(a, b, {}).basis, 'estimate');
    const routes = new Map([['rail|a|b', { mode: 'rail', km: 240, minutes: 300 }], ['road|a|b', { mode: 'road', km: 130, minutes: 95 }]]);
    const rail = plan.legEstimate(b, a, { routes, travel: 'rail' });
    assert.deepEqual([rail.basis, rail.hours], ['routed', 3], '240 km of track at 120 km/h plus 1 h, either way round');
    const road = plan.legEstimate(a, b, { routes, travel: 'road' });
    assert.deepEqual([road.basis, road.hours], ['routed', 1.75], '95 min driving plus 15 min, to the quarter hour');
    const own = plan.legEstimate(a, b, { routes, travel: 'rail', own: new Map([[plan.pairKey('b', 'a'), { hours: 2.2 }]]) });
    assert.deepEqual([own.basis, own.hours], ['own', 2.25]);
});

test('a pack without trains plans by car whatever the brief asks', () => {
    const body = { brief: { start: '2027-01-02', nights: 4, travel: 'rail' }, destinations: [{ id: 'tp:harbour', nights: 4 }], items: [] };
    assert.equal(plan.planResponse(body, catalog(), { year: 2027 }).input.brief.travel, 'rail');
    assert.equal(plan.planResponse(body, catalog(), { year: 2027, travelModes: ['road'] }).input.brief.travel, 'road');
    assert.equal(plan.planResponse({ ...body, brief: { ...body.brief, travel: 'road' } }, catalog(), { year: 2027, travelModes: ['rail', 'road'] }).input.brief.travel, 'road');
});
