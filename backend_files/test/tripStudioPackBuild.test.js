// The shared pack builder (tripStudio/packBuildCore.mjs, WG-29): the bundled packs rebuild byte-identical through it, a
// region pack spans two countries and time zones, and rule-made estimates say so. The region below is made up.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { createPackSources } = require('../tripStudio/packSources');

let build;
let core;
before(async () => {
    build = await import('../tripStudio/packBuildCore.mjs');
    core = await import('../tripStudio/packCore.mjs');
});

const TOOLS = path.join(__dirname, '..', '..', 'tools', 'trip-studio');
const readIn = (dir, f) => (fs.existsSync(path.join(dir, f)) ? JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) : undefined);
const inputsOf = (folder) => {
    const dir = path.join(TOOLS, folder);
    return {
        packJson: readIn(dir, 'pack.json'),
        curated: readIn(dir, 'curated.json'),
        seasons: readIn(dir, 'seasons.json'),
        picks: readIn(dir, 'picks.json'),
        wikidata: readIn(dir, 'snapshot/wikidata.json'),
        climate: readIn(dir, 'snapshot/climate.json'),
        hours: readIn(dir, 'snapshot/osm_hours.json'),
    };
};

test('the bundled packs rebuild byte-identical through the shared core', () => {
    for (const [folder, id] of [['japan', 'jp'], ['lebanon', 'lb']]) {
        const { json, result } = build.buildPack(inputsOf(folder));
        assert.equal(result.ok, true, `${folder}: ${result.errors.join('\n')}`);
        const committed = fs.readFileSync(path.join(__dirname, '..', 'tripStudio', 'packs', `${id}.json`), 'utf8');
        assert.equal(json, committed, `${folder} differs from packs/${id}.json`);
    }
});

// A made-up region across two made-up countries (ZY, ZZ) in two time zones.
const FIELDS = ['qid', 'rev', 'en', 'xx', 'desc', 'lat', 'lon', 'web', 'heritage', 'wikivoyage', 'wikipedia', 'image', 'artist', 'license', 'ratio'];
const row = (qid, en, desc, lat, lon, extra = {}) => FIELDS.map(f => ({ qid, rev: 1, en, xx: null, desc, lat, lon, web: null, heritage: null, wikivoyage: null, wikipedia: null, image: null, artist: null, license: null, ratio: null, ...extra })[f]);
const regionInputs = () => ({
    packJson: {
        id: 'zz-coast', version: '2026.12.08', title: 'Made-up Coast', description: 'A made-up region for tests.',
        countries: ['ZY', 'ZZ'], coverage: 'partial', travel: ['road'],
        build: { localLabel: 'xx' },
        sources: [
            { id: 'wikidata', name: 'Wikidata', url: 'https://www.wikidata.org/', license: 'CC0-1.0', attribution: null, retrieved: '2026-12-08' },
            { id: 'wandergrid-rules', name: 'WanderGrid pack builder rules', url: 'https://github.com/SamerBerjawi/WanderGrid/blob/main/docs/TRIP_STUDIO.md', license: 'editorial', attribution: 'Picks, durations and stay lengths come from the builder rules.', retrieved: '2026-12-08' },
            { id: 'wandergrid-editorial', name: 'WanderGrid editorial overlay', url: 'https://github.com/SamerBerjawi/WanderGrid/', license: 'editorial', attribution: null, retrieved: '2026-12-08' },
        ],
    },
    curated: {
        destinations: [
            { id: 'portvale', qid: 'Q900001', region: 'West', kind: 'base', countryCode: 'ZY', timezone: 'Europe/Paris', nights: [1, 2, 3], tags: ['iconic'], summary: 'A made-up harbour town on the west side.', basis: 'rule', rules: { nights: 'nights:places-per-night-4' } },
            { id: 'eastmere', qid: 'Q900002', region: 'East', kind: 'base', countryCode: 'ZZ', timezone: 'Europe/Madrid', nights: [1, 1, 2], tags: ['nature'], summary: 'A made-up lake town on the east side.' },
        ],
        activities: [
            { id: 'old-fort', qid: 'Q900011', dest: 'portvale', cats: ['culture-history'], dur: [45, 60, 90], setting: 'outdoor', priority: 'hidden-gem', gemReason: 'A listed monument with few language links.', summary: 'Made-up fort above the harbour.', basis: 'rule', rules: { duration: 'duration:castle', priority: 'priority:heritage-few-links' } },
            { id: 'lake-museum', qid: 'Q900012', dest: 'eastmere', cats: ['museums-art'], dur: [60, 90, 120], setting: 'indoor', priority: 'highlight', summary: 'A made-up museum about the lake.' },
        ],
    },
    wikidata: {
        retrieved: '2026-12-08', fields: FIELDS, heritageLabels: {},
        rows: [
            row('Q900001', 'Portvale', 'made-up town', 43.3, -2.0),
            row('Q900002', 'Eastmere', 'made-up town', 43.4, -1.5),
            row('Q900011', 'Old Fort', 'made-up fort', 43.31, -2.01),
            row('Q900012', 'Lake Museum', 'made-up museum', 43.41, -1.49),
        ],
    },
});

test('a region pack spans two countries and time zones, and rule-made estimates say so', () => {
    const { doc, result } = build.buildPack(regionInputs());
    assert.deepEqual(result.errors, []);
    const byId = Object.fromEntries(doc.destinations.map(d => [d.id, d]));
    assert.equal(byId['zz-coast:portvale'].countryCode, 'ZY');
    assert.equal(byId['zz-coast:portvale'].timezone, 'Europe/Paris');
    assert.equal(byId['zz-coast:eastmere'].countryCode, 'ZZ');
    assert.equal(byId['zz-coast:eastmere'].timezone, 'Europe/Madrid');
    // Rule-made: basis and rule id on the estimate, Wikidata credited for the summary, the rules credited for the rest.
    assert.deepEqual(byId['zz-coast:portvale'].stay, { min: 1, typical: 2, max: 3, basis: 'rule', rule: 'nights:places-per-night-4', unit: 'nights' });
    assert.ok(byId['zz-coast:portvale'].sources[0].fields.includes('summary'));
    assert.equal(byId['zz-coast:portvale'].sources.at(-1).id, 'wandergrid-rules');
    assert.equal(byId['zz-coast:eastmere'].stay.basis, 'editorial');
    assert.equal(byId['zz-coast:eastmere'].sources.at(-1).id, 'wandergrid-editorial');
    const fort = doc.places.find(p => p.id === 'zz-coast:portvale:old-fort');
    assert.deepEqual(fort.duration, { min: 45, typical: 60, max: 90, basis: 'rule', rule: 'duration:castle' });
    assert.deepEqual(fort.hiddenGem, { reason: 'A listed monument with few language links.', basis: 'rule', rule: 'priority:heritage-few-links' });
    assert.equal(doc.pack.build, undefined);
});

test('a destination without a country or time zone, or outside the pack, is refused', () => {
    const noZone = regionInputs();
    delete noZone.curated.destinations[1].timezone;
    assert.throws(() => build.buildPack(noZone), /eastmere: needs a countryCode and timezone/);
    const outside = regionInputs();
    outside.curated.destinations[1].countryCode = 'ZX';
    assert.throws(() => build.buildPack(outside), /country ZX is not in pack.json countries/);
});

test('the validator accepts rule estimates with a rule id and refuses unknown bases', () => {
    const { doc } = build.buildPack(regionInputs());
    const bad = JSON.parse(JSON.stringify(doc));
    bad.places[0].duration.basis = 'guess';
    assert.match(core.validatePack(bad).errors.join('\n'), /duration\.basis: must be editorial, sourced, rule/);
    const badRule = JSON.parse(JSON.stringify(doc));
    const fort = badRule.places.find(p => p.duration.basis === 'rule');
    fort.duration.rule = 'Not A Rule!';
    assert.match(core.validatePack(badRule).errors.join('\n'), /duration\.rule: a rule id/);
    const badGem = JSON.parse(JSON.stringify(doc));
    badGem.places.find(p => p.hiddenGem).hiddenGem.basis = 'vibes';
    assert.match(core.validatePack(badGem).errors.join('\n'), /hiddenGem\.basis/);
});

test('buildPack sanitizes overlong/markup Commons artist credits, bad ratios, unsafe URLs, and long OSM hours', () => {
    const inputs = regionInputs();
    inputs.packJson.sources.push(
        { id: 'commons', name: 'Wikimedia Commons', url: 'https://commons.wikimedia.org/', license: 'facts-only', attribution: null, retrieved: '2026-12-08' },
        { id: 'osm', name: 'OpenStreetMap', url: 'https://www.openstreetmap.org/', license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors', retrieved: '2026-12-08' },
    );
    const longArtist = `${'Photographer Name <tag> '.repeat(18)}extra credit`;
    assert.ok(longArtist.length > 350);
    inputs.wikidata.rows = [
        row('Q900001', 'Portvale', 'made-up town', 43.3, -2.0, {
            image: 'Portvale.jpg',
            artist: longArtist,
            license: 'CC BY-SA 4.0',
            ratio: 0.05, // out of allowed 0.1..10 range -> null
            web: 'http://localhost/internal', // unsafe private URL -> null
        }),
        row('Q900002', 'Eastmere', 'made-up town', 43.4, -1.5),
        row('Q900011', 'Old Fort', 'made-up fort', 43.31, -2.01, {
            image: 'Fort.jpg',
            artist: `${'Archivist Credit & Co. '.repeat(16)}\u0007`,
            license: 'CC BY 4.0',
            ratio: 15,
            web: 'https://192.168.1.10/fort',
        }),
        row('Q900012', 'Lake Museum', 'made-up museum', 43.41, -1.49, {
            image: 'EmptyAuthor.jpg',
            artist: '   <>   ', // empty after sanitization under CC BY 4.0 -> image dropped cleanly
            license: 'CC BY 4.0',
            ratio: 1.5,
        }),
    ];
    inputs.hours = {
        retrieved: '2026-12-08',
        hours: {
            Q900011: { osm: 'Mo-Su 09:00-17:00; '.repeat(35), ref: 'way/123' },
        },
    };

    const { doc, result, droppedImages } = build.buildPack(inputs);
    assert.deepEqual(result.errors, [], `unexpected validation errors: ${result.errors.join('\n')}`);
    assert.equal(result.ok, true);

    const portvale = doc.destinations.find(d => d.id === 'zz-coast:portvale');
    assert.ok(portvale.image);
    assert.ok(portvale.image.author.length >= 1 && portvale.image.author.length <= 300);
    assert.ok(portvale.image.author.endsWith('…'));
    assert.equal(/[<>]/.test(portvale.image.author), false);
    assert.equal(portvale.image.ratio, null);
    assert.equal(portvale.website, null);

    const fort = doc.places.find(p => p.id === 'zz-coast:portvale:old-fort');
    assert.ok(fort.image);
    assert.ok(fort.image.author.length >= 1 && fort.image.author.length <= 300);
    assert.ok(fort.image.author.endsWith('…'));
    assert.equal(fort.image.ratio, null);
    assert.equal(fort.website, null);
    assert.equal(fort.openingHours, null);

    const museum = doc.places.find(p => p.id === 'zz-coast:eastmere:lake-museum');
    assert.equal(museum.image, null);
    assert.ok(droppedImages.some(d => d.startsWith('EmptyAuthor.jpg')));
});

test('createPackSources cleans overlong and HTML Commons artist credits in images and commonsCategoryImage', async () => {
    const longHtmlArtist = `<a href="https://example.com">Author One</a> &lt;team&gt; ${'Studio Name '.repeat(30)}`;
    const fetchImpl = async (url) => {
        const u = String(url);
        const body = u.includes('generator=categorymembers')
            ? {
                query: {
                    pages: [{
                        title: 'File:Cat_View.jpg',
                        imageinfo: [{
                            width: 1600,
                            height: 1000,
                            extmetadata: {
                                Artist: { value: longHtmlArtist },
                                LicenseShortName: { value: 'CC BY-SA 4.0' },
                            },
                        }],
                    }],
                },
            }
            : {
                query: {
                    pages: [{
                        title: 'File:Direct_View.jpg',
                        imageinfo: [{
                            width: 1200,
                            height: 800,
                            extmetadata: {
                                Artist: { value: longHtmlArtist },
                                LicenseShortName: { value: 'CC BY 4.0' },
                            },
                        }],
                    }],
                },
            };
        return { ok: true, status: 200, json: async () => body };
    };
    const src = createPackSources({ fetchImpl, sleep: async () => {} });
    const direct = await src.images(['Direct_View.jpg']);
    assert.ok(direct['Direct_View.jpg'].artist.length <= 300);
    assert.ok(direct['Direct_View.jpg'].artist.endsWith('…'));
    assert.equal(/[<>]/.test(direct['Direct_View.jpg'].artist), false);

    const fromCat = await src.commonsCategoryImage('Test_Category');
    assert.ok(fromCat.artist.length <= 300);
    assert.ok(fromCat.artist.endsWith('…'));
    assert.equal(/[<>]/.test(fromCat.artist), false);
});
