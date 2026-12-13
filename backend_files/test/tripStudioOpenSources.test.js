// Trip Studio: no-key open sources (tripStudio/openSourcesCore.mjs, openSources.js). Every answer below is made up in
// the shape each service documents; nothing reaches the network.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createOpenSources, tzOffsetForDate } = require('../tripStudio/openSources');

const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });
const fakeFetch = (routes) => {
    const calls = [];
    const fn = async (url, init = {}) => {
        calls.push({ url, init });
        for (const [re, answer] of routes) if (re.test(url)) return typeof answer === 'function' ? answer(url, init) : answer;
        throw new Error(`unexpected call ${url}`);
    };
    fn.calls = calls;
    return fn;
};

const WIKIVOYAGE = { query: { pages: [{ title: 'Harbour Town', extract: 'Harbour Town is a made-up port.\n\n== Understand ==\nIt has ships.\n\n== Get around ==\nWalk.\n=== By tram ===\nOne line.\n\n== See ==\nThe museum.\n\n== Talk ==\nLocal words.\n' }] } };
const FCDO = { title: 'Harbourland travel advice', base_path: '/foreign-travel-advice/harbourland', public_updated_at: '2026-11-01T10:00:00Z', details: { alert_status: ['avoid_all_but_essential_travel_to_parts'], change_description: 'Updated the safety section.' } };
const US = [
    { Title: 'Japan - Level 1: Exercise Normal Precautions', Link: 'https://travel.state.gov/made-up/japan.html', Category: ['JA'], Summary: '<p>Exercise normal precautions.</p>', Updated: '2026-11-30T00:00:00-05:00' },
    { Title: 'Lebanon - Level 3: Reconsider Travel', Link: 'https://travel.state.gov/made-up/lebanon.html', Category: ['LE'], Summary: '<p>Reconsider travel.</p>', Updated: '2026-10-01T00:00:00-04:00' },
];
const FORECAST = { timezone: 'Asia/Tokyo', daily: { time: ['2026-12-08', '2026-12-09'], weather_code: [0, 63], temperature_2m_max: [12.1, 9.4], temperature_2m_min: [3.2, 5], precipitation_sum: [0, 8.2], precipitation_probability_max: [5, 90] } };
const TRANSIT = { itineraries: [
    { duration: 9000, transfers: 1, startTime: '2027-04-03T00:10:00Z', endTime: '2027-04-03T02:40:00Z', legs: [{ mode: 'WALK' }, { mode: 'HIGHSPEED_RAIL', routeShortName: 'Nozomi' }, { mode: 'SUBWAY', routeShortName: 'K' }] },
    { duration: 12000, transfers: 0, legs: [{ mode: 'BUS', routeShortName: '7' }] },
] };

describe('open source readers', async () => {
    const c = await import('../tripStudio/openSourcesCore.mjs');

    test('Wikivoyage keeps the lead and the travel sections, and drops the rest', () => {
        const g = c.readWikivoyage(WIKIVOYAGE);
        assert.equal(g.lead, 'Harbour Town is a made-up port.');
        assert.deepEqual(g.sections.map(s => s.title), ['Understand', 'Get around', 'See']);
        assert.equal(g.sections[1].text, 'Walk.\nBy tram\nOne line.');
        assert.equal(g.url, 'https://en.wikivoyage.org/wiki/Harbour_Town');
        assert.equal(c.readWikivoyage({ query: { pages: [{ title: 'Nowhere', missing: true }] } }), null);
    });

    test('travel advice: UK alerts in words, the US level by country name', () => {
        const uk = c.readFcdo(FCDO);
        assert.equal(uk.url, 'https://www.gov.uk/foreign-travel-advice/harbourland');
        assert.deepEqual(uk.alerts, ['Advises against all but essential travel to parts of the country']);
        assert.equal(uk.level, 3);
        assert.equal(c.readFcdo({ ...FCDO, details: { alert_status: [] } }).level, null, 'no alert, no level');
        const lb = c.readUsState(US, 'LB');
        assert.equal(lb.level, 3);
        assert.equal(lb.label, 'Reconsider Travel');
        assert.equal(lb.summary, 'Reconsider travel.');
        assert.equal(c.readUsState(US, 'JP').level, 1);
        assert.equal(c.readUsState(US, 'FR'), null);
        assert.equal(c.fcdoSlug('JP'), 'japan');
        assert.equal(c.fcdoSlug('US'), 'usa');
        assert.equal(c.fcdoSlug('GB'), null);
    });

    test('forecast days, Commons photos with free licences only, the quickest transit journey', () => {
        const f = c.readForecast(FORECAST);
        assert.deepEqual(f.days[1], { date: '2026-12-09', tmax: 9.4, tmin: 5, precipMm: 8.2, precipChance: 90, code: 63, label: 'Rain' });
        const photos = c.readCommons({ query: { pages: [
            { index: 2, title: 'File:B.jpg', imageinfo: [{ mime: 'image/jpeg', thumburl: 'https://upload.wikimedia.org/b.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:B.jpg', thumbwidth: 640, thumbheight: 480, extmetadata: { LicenseShortName: { value: 'CC BY-SA 4.0' }, Artist: { value: '<a href="x">B. Maker</a>' } } }] },
            { index: 1, title: 'File:A.jpg', imageinfo: [{ mime: 'image/jpeg', thumburl: 'https://upload.wikimedia.org/a.jpg', descriptionurl: 'https://commons.wikimedia.org/wiki/File:A.jpg', extmetadata: { LicenseShortName: { value: 'GFDL' } } }] },
            { index: 3, title: 'File:C.svg', imageinfo: [{ mime: 'image/svg+xml', thumburl: 'https://upload.wikimedia.org/c.png', descriptionurl: 'https://commons.wikimedia.org/wiki/File:C.svg', extmetadata: { LicenseShortName: { value: 'CC0' } } }] },
        ] } });
        assert.deepEqual(photos.map(p => [p.file, p.author, p.license, p.ratio]), [['B.jpg', 'B. Maker', 'CC BY-SA 4.0', 1.33]]);
        const t = c.readTransit(TRANSIT);
        assert.deepEqual(t, { minutes: 150, transfers: 1, modes: ['HIGHSPEED_RAIL', 'SUBWAY'], lines: ['Nozomi', 'K'], departure: '2027-04-03T00:10:00Z', arrival: '2027-04-03T02:40:00Z' });
        assert.equal(c.readTransit({ itineraries: [{ duration: 600, legs: [{ mode: 'WALK' }] }] }), null, 'walking only is not public transport');
    });

    test('OpenStreetMap tags that matter for a visit, from the best-tagged element', () => {
        const o = c.readOverpass({ elements: [
            { type: 'node', id: 2, tags: { name: 'x' } },
            { type: 'way', id: 1, tags: { opening_hours: 'Mo-Su 09:00-17:00', fee: 'no', wheelchair: 'limited', 'check_date:opening_hours': '2026-05-01' } },
        ] });
        assert.equal(o.url, 'https://www.openstreetmap.org/way/1');
        assert.deepEqual(o.facts.map(f => f.value), ['Mo-Su 09:00-17:00', 'Free', 'Limited']);
        assert.equal(o.checked, '2026-05-01');
        assert.equal(c.overpassQuery('Q1; out'), null, 'only a plain Wikidata id goes into a query');
    });

    test('read-more links search the site for the name and country; Rick Steves only in Europe', () => {
        const jp = c.readMoreLinks('Kyoto', 'JP');
        assert.ok(!jp.some(l => l.id === 'ricksteves'));
        assert.equal(jp.find(l => l.id === 'lonelyplanet').url, 'https://duckduckgo.com/?q=site%3Alonelyplanet.com%20Kyoto%20Japan');
        assert.ok(c.readMoreLinks('San Sebastián', 'ES').some(l => l.id === 'ricksteves'));
        assert.deepEqual([...new Set(jp.map(l => l.group))], ['General', 'Blogs']);
    });
});

describe('open source service', () => {
    test('caches each answer for its source\'s hours and does not cache failures', async () => {
        const at = { t: Date.parse('2026-12-07T12:00:00Z') };
        let fail = true;
        const f = fakeFetch([
            [/wikivoyage\.org/, () => (fail ? json(503, {}) : json(200, WIKIVOYAGE))],
            [/open-meteo\.com/, json(200, FORECAST)],
        ]);
        const open = createOpenSources({ fetchImpl: f, now: () => at.t });
        await assert.rejects(open.guide(['Harbour Town']));
        fail = false;
        assert.equal((await open.guide(['Harbour Town'])).sections.length, 3);
        await open.guide(['Harbour Town']);
        assert.equal(f.calls.filter(c => /wikivoyage/.test(c.url)).length, 2);
        await open.forecast(35, 135);
        at.t += 4 * 3600000;
        await open.forecast(35, 135);
        assert.equal(f.calls.filter(c => /open-meteo/.test(c.url)).length, 2, 'forecasts refresh after 3 hours');
    });

    test('a failing Overpass mirror rests for two minutes; both resting means no request', async () => {
        const at = { t: Date.parse('2026-12-08T12:00:00Z') };
        let up = false;
        const f = fakeFetch([[/overpass/, () => (up ? json(200, { elements: [{ type: 'node', id: 1, tags: { wikidata: 'Q990001', opening_hours: 'Mo-Fr 09:00-17:00' } }] }) : json(504, {}))]]);
        const open = createOpenSources({ fetchImpl: f, now: () => at.t });
        await assert.rejects(open.osm('Q990001'));
        assert.deepEqual(f.calls.map(c => new URL(c.url).host), ['overpass-api.de', 'overpass.kumi.systems']);
        await assert.rejects(open.osm('Q990002'), e => e.name === 'MirrorsResting');
        assert.equal(f.calls.length, 2, 'nothing asked while both rest');
        at.t += 2 * 60 * 1000 + 1;
        up = true;
        assert.ok(await open.osm('Q990001'));
        assert.equal(new URL(f.calls[2].url).host, 'overpass-api.de');
    });

    test('advice puts the UK first and leaves out what a source does not have', async () => {
        const open = createOpenSources({ fetchImpl: fakeFetch([[/gov\.uk\/api\/content\/foreign-travel-advice\/lebanon/, json(200, { ...FCDO, base_path: '/foreign-travel-advice/lebanon' })], [/gov\.uk/, json(404, {})], [/state\.gov/, json(200, US)]]) });
        assert.deepEqual((await open.advice('LB')).map(a => [a.source, a.level]), [['fcdo', 3], ['us-state', 3]]);
        assert.deepEqual((await open.advice('JP')).map(a => a.source), ['us-state']);
    });

    test('Transitous gets an identifying User-Agent and a daily cap', async () => {
        const f = fakeFetch([[/transitous\.org/, json(200, TRANSIT)]]);
        const open = createOpenSources({ fetchImpl: f });
        const j = await open.transit({ lat: 35, lon: 135.7 }, { lat: 34.7, lon: 135.5 }, '2027-04-03T09:00:00+09:00');
        assert.equal(j.minutes, 150);
        assert.match(f.calls[0].init.headers['User-Agent'], /WanderGrid.*github\.com/);
        for (let i = 0; i < 299; i++) await open.transit({ lat: 35, lon: 135 + i / 100 }, { lat: 34, lon: 135 }, '2027-04-03T09:00:00+09:00');
        await assert.rejects(open.transit({ lat: 1, lon: 1 }, { lat: 2, lon: 2 }, '2027-04-03T09:00:00+09:00'), e => e.status === 429);
    });

    test('Phase 4: tzOffsetForDate computes DST/fractional UTC offsets and studio_open_cache persists across restarts', () => {
        assert.equal(tzOffsetForDate('Asia/Tokyo', '2026-07-01'), '+09:00');
        assert.equal(tzOffsetForDate('Europe/Madrid', '2026-01-15'), '+01:00');
        assert.equal(tzOffsetForDate('Europe/Madrid', '2026-07-15'), '+02:00');
        assert.equal(tzOffsetForDate('Asia/Kolkata', '2026-05-01'), '+05:30');
        assert.equal(tzOffsetForDate('Invalid/Zone', '2026-05-01'), null);
    });

    test('Phase 4: persistent DB cache preserves open-source answers and Transitous daily count across instances', async () => {
        const table = new Map();
        const pool = {
            query: async (sql, params) => {
                if (/SELECT value, expires_at/.test(sql)) {
                    const row = table.get(params[0]);
                    return { rows: row ? [row] : [] };
                }
                if (/INSERT INTO studio_open_cache/.test(sql)) {
                    table.set(params[0], { value: JSON.parse(params[1]), expires_at: params[2] });
                    return { rows: [] };
                }
                return { rows: [] };
            },
        };
        const at = { t: Date.parse('2026-12-07T12:00:00Z') };
        const f1 = fakeFetch([[/wikivoyage\.org/, json(200, WIKIVOYAGE)], [/transitous\.org/, json(200, TRANSIT)]]);
        const open1 = createOpenSources({ fetchImpl: f1, now: () => at.t, pool });
        assert.equal((await open1.guide(['Harbour Town'])).sections.length, 3);
        await open1.transit({ lat: 35, lon: 135.7 }, { lat: 34.7, lon: 135.5 }, '2027-04-03T09:00:00+09:00');
        assert.equal(f1.calls.length, 2);

        // Fresh openSources instance (simulating server restart) reads warm cache from DB without hitting upstream.
        const f2 = fakeFetch([]);
        const open2 = createOpenSources({ fetchImpl: f2, now: () => at.t + 60000, pool });
        assert.equal((await open2.guide(['Harbour Town'])).sections.length, 3);
        assert.equal((await open2.transit({ lat: 35, lon: 135.7 }, { lat: 34.7, lon: 135.5 }, '2027-04-03T09:00:00+09:00')).minutes, 150);
        assert.equal(f2.calls.length, 0);
        assert.equal(table.get('transitous:day:2026-12-07')?.value?.count, 1);
    });

    test('Phase 4: POST /api/studio/transit resolves origin IANA timezone and runs legs concurrently', async () => {
        const seen = [];
        let active = 0;
        let maxActive = 0;
        const handlers = new Map();
        const app = { get: (p, h) => handlers.set(`GET ${p}`, h), post: (p, h) => handlers.set(`POST ${p}`, h) };
        const pool = {
            query: async () => ({ rows: [{ id: 'jp:tokyo', data: { id: 'jp:tokyo', timezone: 'Asia/Tokyo' } }] }),
        };
        const fetchImpl = async (url) => {
            active++;
            maxActive = Math.max(maxActive, active);
            seen.push(url);
            await new Promise(r => setTimeout(r, 15));
            active--;
            return json(200, TRANSIT);
        };
        const { registerOpenSourceRoutes } = require('../tripStudio/openSources');
        registerOpenSourceRoutes(app, { pool, sendError: (res, err) => { throw err; }, open: createOpenSources({ fetchImpl }) });
        const handler = handlers.get('POST /api/studio/transit');
        let bodyOut = null;
        const res = { set: () => {}, json: (b) => { bodyOut = b; } };
        await handler({
            body: {
                legs: [
                    { id: 'jp:tokyo>jp:kyoto', from: { lat: 35.68, lon: 139.76 }, to: { lat: 35.01, lon: 135.76 }, date: '2026-07-01' },
                    { id: 'tp:a>tp:b', timezone: 'America/New_York', from: { lat: 40.71, lon: -74.0 }, to: { lat: 42.36, lon: -71.05 }, date: '2026-07-01' },
                    { id: 'tp:c>tp:d', from: { lat: 48.85, lon: 2.35 }, to: { lat: 45.76, lon: 4.83 }, date: '2026-07-01' },
                ],
            },
        }, res);
        assert.equal(bodyOut.legs.length, 3);
        assert.ok(seen.some(u => decodeURIComponent(u).includes('2026-07-01T09:00:00+09:00')));
        assert.ok(seen.some(u => decodeURIComponent(u).includes('2026-07-01T09:00:00-04:00')));
        assert.ok(maxActive > 1, `expected concurrent transit calls, got maxActive=${maxActive}`);
    });
});
