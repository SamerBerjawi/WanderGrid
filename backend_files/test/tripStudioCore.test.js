// Trip Studio catalog core (tripStudio/packCore.mjs): pack validation, season windows and filtering.
// The fixture pack is made up (test/fixtures/studioPack.js).
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const { studioPack } = require('./fixtures/studioPack');

let core;
before(async () => { core = await import('../tripStudio/packCore.mjs'); });

const clone = (v) => JSON.parse(JSON.stringify(v));

test('the fixture and every bundled pack validate', () => {
    assert.deepEqual(core.validatePack(studioPack()).errors, []);
    const dir = require('node:path').join(__dirname, '..', 'tripStudio', 'packs');
    const files = require('node:fs').readdirSync(dir).filter(f => f.endsWith('.json')).sort();
    assert.deepEqual(files, ['jp.json', 'lb.json']);
    for (const f of files) {
        const doc = require(`../tripStudio/packs/${f}`);
        const r = core.validatePack(doc, { byteLength: JSON.stringify(doc).length });
        assert.equal(r.ok, true, `${f}: ${r.errors.join('\n')}`);
        assert.equal(doc.pack.id, f.replace('.json', ''));
        assert.ok(r.counts.destinations >= 10 && r.counts.places >= 60, f);
        // Build options stay in the builder; every destination is in the pack's own country.
        assert.equal(doc.pack.build, undefined, f);
        for (const d of doc.destinations) assert.ok(doc.pack.countries.includes(d.countryCode), d.id);
        // Every place has at least one source, and every image that needs a credit has one.
        for (const p of doc.places) {
            assert.ok(p.sources.length > 0, p.id);
            if (p.image && !/^(CC0|Public domain)$/i.test(p.image.license)) assert.ok(p.image.author, p.id);
        }
    }
});

test('malicious and malformed packs are refused before anything is read', () => {
    const bad = (mutate) => { const d = clone(studioPack()); mutate(d); return core.validatePack(d); };
    assert.equal(core.validatePack(null).ok, false);
    assert.equal(core.validatePack([]).ok, false);
    assert.match(core.validatePack(studioPack(), { byteLength: 9 * 1024 * 1024 }).errors[0], /larger/);
    assert.match(core.validatePack(JSON.parse('{"__proto__":{"x":1},"format":"wandergrid-destination-pack"}')).errors.join(), /forbidden key/);
    let deep = {}; const root = deep; for (let i = 0; i < 20; i++) { deep.a = {}; deep = deep.a; }
    assert.match(core.validatePack({ ...studioPack(), extra: root }).errors.join(), /nested too deeply/);
    assert.match(bad(d => { d.places[0].summary = '<img src=x onerror=alert(1)>'; }).errors.join(), /markup/);
    assert.match(bad(d => { d.places[0].website = 'javascript:alert(1)'; }).errors.join(), /public http/);
    assert.match(bad(d => { d.places[0].website = 'http://192.168.1.10/'; }).errors.join(), /public http/);
    assert.match(bad(d => { d.places[0].website = 'https://user:pw@example.org/'; }).errors.join(), /public http/);
    assert.match(bad(d => { d.places[0].id = 'other:museum'; }).errors.join(), /start with "tp:"/);
    assert.match(bad(d => { d.places[1].id = d.places[0].id; }).errors.join(), /duplicate id/);
    assert.match(bad(d => { d.places[0].destinationId = 'tp:nowhere'; }).errors.join(), /unknown destination/);
    assert.match(bad(d => { d.places[4].seasons = ['tp:nope']; }).errors.join(), /unknown season/);
    assert.match(bad(d => { d.pack.travel = ['plane']; }).errors.join(), /pack\.travel/);
    assert.match(bad(d => { d.pack.travel = []; }).errors.join(), /pack\.travel/);
    assert.deepEqual(core.validatePack(studioPack()).manifest.travel, ['rail', 'road']);
    assert.deepEqual(core.validatePack({ ...studioPack(), pack: { ...studioPack().pack, travel: ['road'] } }).manifest.travel, ['road']);
    assert.match(bad(d => { d.places[0].sources = [{ id: 'made-up-source' }]; }).errors.join(), /unknown source/);
    assert.match(bad(d => { d.places[0].lat = 123; }).errors.join(), /impossible coordinates/);
    assert.match(bad(d => { d.places[0].image = { file: 'a.jpg', license: 'All rights reserved' }; }).errors.join(), /licence/);
    assert.match(bad(d => { d.places[0].image = { file: 'a.jpg', license: 'CC BY-SA 4.0' }; }).errors.join(), /credit/);
    assert.match(bad(d => { d.places[0].image = { file: '../x.jpg', license: 'CC0' }; }).errors.join(), /bare Commons file/);
    assert.match(bad(d => { d.places[1].hiddenGem = null; }).errors.join(), /hidden gem needs its reason/);
    assert.match(bad(d => { d.places[0].price = { amount: 10, currency: 'NZD' }; }).errors.join(), /asOf and a source/);
    assert.match(bad(d => { d.climate[0].months.pop(); }).errors.join(), /12 months/);
    assert.match(bad(d => { d.seasons[0].window = { type: 'normal', start: '02-30', end: '03-01', spreadDays: 3 }; }).errors.join(), /MM-DD/);
    assert.match(bad(d => { d.schema_version = '2.0.0'; }).errors.join(), /schema_version/);
    assert.match(bad(d => { d.pack.sources[0].license = 'proprietary'; }).errors.join(), /unknown licence/);
    // Editor's picks: a few https links with a site and a title, nothing else.
    const pick = { site: 'Made-up Travel Blog', title: 'Two days by the harbour', url: 'https://blog.example.org/harbour' };
    assert.deepEqual(bad(d => { d.destinations[0].picks = [pick]; d.places[0].picks = [pick]; }).errors, []);
    assert.match(bad(d => { d.destinations[0].picks = [{ ...pick, url: 'http://blog.example.org/' }]; }).errors.join(), /picks\[0\]\.url/);
    assert.match(bad(d => { d.places[0].picks = [{ ...pick, url: 'javascript:alert(1)' }]; }).errors.join(), /picks\[0\]\.url/);
    assert.match(bad(d => { d.places[0].picks = [{ ...pick, title: '<b>x</b>' }]; }).errors.join(), /markup/);
    assert.match(bad(d => { d.places[0].picks = Array(6).fill(pick); }).errors.join(), /up to 5/);
});

test('season windows: across the new year, at the edges and when dates are not published', () => {
    const [bloom, fair] = studioPack().seasons;
    assert.equal(core.seasonStatusOnDate(bloom, '2026-12-31').status, 'in');
    assert.equal(core.seasonStatusOnDate(bloom, '2027-01-05').status, 'in');
    assert.equal(core.seasonStatusOnDate(bloom, '2027-01-14').status, 'edge');
    assert.equal(core.seasonStatusOnDate(bloom, '2026-12-16').status, 'edge');
    assert.equal(core.seasonStatusOnDate(bloom, '2027-06-01').status, 'out');
    assert.equal(core.seasonStatusInMonth(bloom, 1, 2027).status, 'in');
    assert.equal(core.seasonStatusInMonth(bloom, 7, 2027).status, 'out');
    // A dated window knows only the years it lists: another year is unknown, not "no".
    assert.equal(core.seasonStatusOnDate(fair, '2027-02-06').status, 'in');
    assert.equal(core.seasonStatusOnDate(fair, '2027-03-06').status, 'out');
    assert.equal(core.seasonStatusOnDate(fair, '2028-02-06').status, 'unknown');
    assert.equal(core.seasonStatusInRange(fair, '2027-02-01', '2027-02-05').status, 'in');
    // Other window types.
    assert.equal(core.seasonStatusOnDate({ window: { type: 'monthly', day: 21 } }, '2026-03-21').status, 'in');
    assert.equal(core.seasonStatusOnDate({ window: { type: 'varies', months: [5] } }, '2026-05-10').status, 'edge');
    // Third Saturday (weekday 6) of October 2026 is the 17th; a two-day run covers the 17th and 18th.
    const nth = { window: { type: 'nth-weekday', month: 10, weekday: 6, nth: 3, days: 2 } };
    assert.equal(core.seasonStatusOnDate(nth, '2026-10-18').status, 'in');
    assert.equal(core.seasonStatusOnDate(nth, '2026-10-19').status, 'out');
    assert.equal(core.seasonStatusOnDate(bloom, 'not-a-date').status, 'unknown');
});

test('filtering hides out-of-season variants and events, never sites, and orders iconic first', () => {
    const doc = studioPack();
    const seasons = new Map(doc.seasons.map(s => [s.id, s]));
    const ids = (r) => r.map(x => x.place.id);
    const july = core.filterPlaces(doc.places, seasons, { when: { month: 7, year: 2027 } });
    assert.deepEqual(ids(july), ['tp:harbour:museum', 'tp:valley:walk', 'tp:harbour:market']);
    const jan = core.filterPlaces(doc.places, seasons, { when: { month: 1, year: 2027 } });
    assert.ok(ids(jan).includes('tp:valley:bloom-walk'));
    assert.equal(jan.find(x => x.place.id === 'tp:valley:bloom-walk').fit.status, 'in');
    const all = core.filterPlaces(doc.places, seasons, { when: { month: 7, year: 2027 }, includeOutOfSeason: true });
    assert.equal(all.length, 5);
    assert.equal(all.at(-1).fit.status, 'out');
    // No dates: nothing is hidden and nothing has a fit.
    assert.equal(core.filterPlaces(doc.places, seasons, {}).length, 5);
    assert.deepEqual(ids(core.filterPlaces(doc.places, seasons, { q: 'kowhai' })), []);
    assert.deepEqual(ids(core.filterPlaces(doc.places, seasons, { q: 'market' })), ['tp:harbour:market']);
    assert.deepEqual(ids(core.filterPlaces(doc.places, seasons, { categories: ['museums-art'] })), ['tp:harbour:museum']);
    assert.deepEqual(ids(core.filterPlaces(doc.places, seasons, { setting: 'indoor' })), ['tp:harbour:museum']);
    assert.deepEqual(ids(core.filterPlaces(doc.places, seasons, { maxMinutes: 30 })), []);
    assert.deepEqual(core.filterDestinations(doc.destinations, { q: 'kowhai' }).map(d => d.id), ['tp:valley']);
    assert.deepEqual(core.filterDestinations(doc.destinations, {}).map(d => d.id), ['tp:harbour', 'tp:valley']);
});

test('Commons links are built from the file name only', () => {
    assert.equal(core.commonsThumbUrl('A b.jpg', 320), 'https://commons.wikimedia.org/wiki/Special:FilePath/A_b.jpg?width=320');
    assert.equal(core.commonsPageUrl('A b.jpg'), 'https://commons.wikimedia.org/wiki/File:A_b.jpg');
});

test('Phase 4: compareVersions compares numeric dotted segments accurately', () => {
    assert.ok(core.compareVersions('2026.12.13.10', '2026.12.13.2') > 0);
    assert.ok(core.compareVersions('2026.12.13.2', '2026.12.13.10') < 0);
    assert.ok(core.compareVersions('2026.12.13.1', '2026.12.13') > 0);
    assert.equal(core.compareVersions('2026.12.13', '2026.12.13'), 0);
});

test('trail validation, difficulty filtering, and placeCard projection', () => {
    const doc = clone(studioPack());
    doc.places[2].trail = {
        difficulty: 'moderate',
        distanceKm: 11.4,
        ascentM: 520,
        elevationM: 1240,
        routeType: 'loop',
        sacScale: 'mountain_hiking',
    };
    assert.deepEqual(core.validatePack(doc).errors, []);

    const bad = (mut) => { const d = clone(doc); mut(d); return core.validatePack(d).errors.join(); };
    assert.match(bad(d => { d.places[2].trail.difficulty = 'extreme'; }), /trail\.difficulty/);
    assert.match(bad(d => { d.places[2].trail.distanceKm = -2; }), /trail\.distanceKm/);
    assert.match(bad(d => { d.places[2].trail.routeType = 'zigzag'; }), /trail\.routeType/);

    const seasons = new Map(doc.seasons.map(s => [s.id, s]));
    const mod = core.filterPlaces(doc.places, seasons, { difficulties: ['moderate'] });
    assert.deepEqual(mod.map(x => x.place.id), [doc.places[2].id]);
    assert.equal(core.placeCard(mod[0].place, mod[0].fit).trail.distanceKm, 11.4);
    assert.equal(core.filterPlaces(doc.places, seasons, { difficulties: ['alpine'] }).length, 0);
});
