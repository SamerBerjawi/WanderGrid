// Trip Studio phase 4: outside sources of live place details (tripStudio/providersCore.mjs, providers.js).
// Every answer here is made up in the shape the providers document; nothing reaches the network.
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { createProviderService } = require('../tripStudio/providers');

const place = {
    id: 'tp:harbour:museum', name: 'Harbour Maritime Museum', localName: null, lat: 10.5, lon: 20.5,
    links: [{ label: 'Wikipedia', url: 'https://en.wikipedia.org/wiki/Harbour_Maritime_Museum' }],
};

/** A pool that keeps catalog_links rows in a Map and answers the two queries providers.js makes. */
const fakePool = () => {
    const rows = new Map();
    return {
        rows,
        async query(sql, params) {
            if (/^SELECT/.test(sql)) { const r = rows.get(`${params[0]}|${params[1]}`); return { rows: r ? [r] : [] }; }
            rows.set(`${params[0]}|${params[1]}`, { external_id: params[2], checked_at: params[3] });
            return { rows: [] };
        },
    };
};

const json = (status, body) => ({ status, ok: status >= 200 && status < 300, json: async () => body });

/** A fetch that answers by URL pattern and records every call. */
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

const TA_SEARCH = { data: [
    { location_id: '111', name: 'Harbour Maritime Museum', distance: '0.05' },
    { location_id: '222', name: 'Harbour Fish Market', distance: '0.4' },
] };
const TA_DETAILS = {
    location_id: '111', name: 'Harbour Maritime Museum', web_url: 'https://www.tripadvisor.com/Attraction_Review-made-up',
    rating: '4.5', num_reviews: '1234', rating_image_url: 'https://www.tripadvisor.com/img/made-up-4.5.svg',
    ranking_data: { ranking_string: '#3 of 40 things to do in Harbour Town' }, hours: { weekday_text: ['Monday: 09:00 - 17:00'] },
};
const G_SEARCH = { places: [
    { id: 'gid-far', displayName: { text: 'Harbour Maritime Museum' }, location: { latitude: 11.5, longitude: 20.5 } },
    { id: 'gid-1', displayName: { text: 'Harbour Maritime Museum' }, location: { latitude: 10.5005, longitude: 20.5004 } },
] };
const G_DETAILS = {
    id: 'gid-1', displayName: { text: 'Harbour Maritime Museum' }, rating: 4.6, userRatingCount: 980, googleMapsUri: 'https://maps.google.com/?cid=made-up',
    priceLevel: 'PRICE_LEVEL_INEXPENSIVE', businessStatus: 'OPERATIONAL', currentOpeningHours: { openNow: false },
    regularOpeningHours: { weekdayDescriptions: ['Monday: 9:00 AM – 5:00 PM'] },
};
const WIKI = { type: 'standard', title: 'Harbour Maritime Museum', extract: 'A made-up museum of ships.', content_urls: { desktop: { page: 'https://en.wikipedia.org/wiki/Harbour_Maritime_Museum' } } };

const service = (keys, fetchImpl, pool = fakePool(), at = { t: Date.parse('2026-12-07T12:00:00Z') }) => ({
    pool, at,
    svc: createProviderService({ pool, fetchImpl, now: () => at.t, workspaceSecret: async (k) => keys[k] || '', readWorkspaceSettings: async () => ({ currency: 'EUR' }) }),
});

describe('provider core', async () => {
    const c = await import('../tripStudio/providersCore.mjs');

    test('matches the same place nearby, never a far or differently named one', () => {
        assert.equal(c.bestMatch(place, [{ id: 'a', name: 'Harbour Maritime Museum', km: 0.1 }])?.id, 'a');
        assert.equal(c.bestMatch(place, [{ id: 'a', name: 'Harbour Maritime Museum', km: 12 }]), null);
        assert.equal(c.bestMatch(place, [{ id: 'a', name: 'Central Bakery', km: 0.05 }]), null);
        assert.equal(c.bestMatch(place, [{ id: 'a', name: 'Maritime Museum', lat: 10.5003, lon: 20.5 }])?.id, 'a');
        assert.equal(c.bestMatch({ ...place, localName: 'Musée maritime' }, [{ id: 'b', name: 'Musee Maritime', km: 0.2 }])?.id, 'b');
        assert.equal(c.bestMatch(place, [{ id: 'z', name: 'Harbour Maritime Museum' }])?.id, 'z', 'no distance: only an exact name');
    });

    test('reads each answer into the shared shape; what a source did not give stays null', () => {
        const ta = c.readDetails('tripadvisor', TA_DETAILS, { asOf: 'x' });
        assert.equal(ta.rating, 4.5);
        assert.equal(ta.reviewCount, 1234);
        assert.equal(ta.ranking, '#3 of 40 things to do in Harbour Town');
        assert.equal(ta.openNow, null);
        const g = c.readDetails('google', G_DETAILS);
        assert.equal(g.priceLevel, '$');
        assert.equal(g.openNow, false);
        assert.equal(g.status, null, 'operational says nothing');
        assert.equal(c.readDetails('google', { businessStatus: 'CLOSED_PERMANENTLY' }).status, 'Permanently closed');
        assert.equal(c.readDetails('tripadvisor', { web_url: 'http://insecure.example/' }).url, null);
        assert.equal(c.readDetails('wikipedia', WIKI).summary, 'A made-up museum of ships.');
        assert.equal(c.readDetails('wikipedia', { type: 'disambiguation', extract: 'x' }).summary, null);
    });

    test('requests carry the key where the source wants it and nothing personal', () => {
        const s = c.searchRequest('tripadvisor', place, { key: 'K', referer: 'https://trips.example.test/' });
        assert.match(s.url, /searchQuery=Harbour\+Maritime\+Museum/);
        assert.match(s.url, /latLong=10.5%2C20.5/);
        assert.equal(s.headers.Referer, 'https://trips.example.test/');
        const g = c.searchRequest('google', place, { key: 'K' });
        assert.equal(g.method, 'POST');
        assert.equal(g.headers['X-Goog-Api-Key'], 'K');
        assert.deepEqual(JSON.parse(g.body).locationBias.circle.center, { latitude: 10.5, longitude: 20.5 });
        assert.match(c.detailsRequest('google', 'gid-1', { key: 'K' }).headers['X-Goog-FieldMask'], /rating,userRatingCount/);
        assert.deepEqual(c.wikipediaArticle(place), { lang: 'en', title: 'Harbour_Maritime_Museum' });
    });
});

describe('provider service', () => {
    test('without keys only Wikipedia answers; paid sources say they are not set up and are never called', async () => {
        const f = fakeFetch([[/wikipedia\.org/, json(200, WIKI)]]);
        const { svc } = service({}, f);
        const out = await svc.live(place);
        assert.deepEqual(out.map(r => [r.provider, r.status]), [['tripadvisor', 'not-configured'], ['google', 'not-configured'], ['wikipedia', 'ok'], ['osm', 'not-configured'], ['commons', 'not-configured']]);
        assert.equal(f.calls.length, 1);
        assert.equal(out[2].details.summary, 'A made-up museum of ships.');
        const status = await svc.status();
        assert.deepEqual(status.map(s => [s.id, s.configured]), [['tripadvisor', false], ['google', false], ['wikipedia', true], ['osm', true], ['commons', true]]);
    });

    test('matches once, keeps only the id, then asks for details alone', async () => {
        const f = fakeFetch([
            [/tripadvisor\.com\/api\/v1\/location\/search/, json(200, TA_SEARCH)],
            [/tripadvisor\.com\/api\/v1\/location\/111\/details/, json(200, TA_DETAILS)],
            [/places:searchText/, json(200, G_SEARCH)],
            [/places\/gid-1/, json(200, G_DETAILS)],
            [/wikipedia\.org/, json(200, WIKI)],
        ]);
        const { svc, pool } = service({ tripadvisorApiKey: 'ta-key', googlePlacesApiKey: 'g-key' }, f);
        const paid = { providers: ['tripadvisor', 'google', 'wikipedia'] };
        const first = await svc.live(place, paid);
        assert.deepEqual(first.map(r => r.status), ['ok', 'ok', 'ok']);
        assert.equal(first[0].details.rating, 4.5);
        assert.equal(first[1].details.reviewCount, 980);
        assert.deepEqual([...pool.rows.entries()].map(([k, v]) => [k, v.external_id]), [['tp:harbour:museum|tripadvisor', '111'], ['tp:harbour:museum|google', 'gid-1']]);
        for (const row of pool.rows.values()) assert.deepEqual(Object.keys(row).sort(), ['checked_at', 'external_id'], 'nothing but the id is stored');
        const before = f.calls.length;
        await svc.live(place, paid);
        const again = f.calls.slice(before).map(c => c.url);
        assert.equal(again.length, 2, 'details only; Wikipedia comes from memory');
        assert.ok(again.every(u => !/search/.test(u)));
        assert.ok(!JSON.stringify(first).includes('ta-key') && !JSON.stringify(first).includes('g-key'), 'keys never come back');
    });

    test('no match is remembered for a while, then asked again', async () => {
        const f = fakeFetch([[/location\/search/, json(200, { data: [{ location_id: '9', name: 'Somewhere Else', distance: '3' }] })]]);
        const { svc, at } = service({ tripadvisorApiKey: 'k' }, f);
        assert.equal((await svc.live(place, { providers: ['tripadvisor'] }))[0].status, 'no-match');
        assert.equal((await svc.live(place, { providers: ['tripadvisor'] }))[0].status, 'no-match');
        assert.equal(f.calls.length, 1);
        at.t += 31 * 86400000;
        await svc.live(place, { providers: ['tripadvisor'] });
        assert.equal(f.calls.length, 2);
    });

    test('a refused key or a reached limit says so; a network failure says the source could not be reached', async () => {
        const { svc } = service({ tripadvisorApiKey: 'k', googlePlacesApiKey: 'g' }, fakeFetch([
            [/location\/search/, json(401, {})],
            [/places:searchText/, json(429, {})],
        ]));
        const [ta, g] = await svc.live(place, { providers: ['tripadvisor', 'google'] });
        assert.equal(ta.status, 'error');
        assert.match(ta.message, /refused the key/);
        assert.match(g.message, /limit/);
        const down = service({ googlePlacesApiKey: 'g' }, async () => { throw new Error('offline'); });
        const [d] = await down.svc.live(place, { providers: ['google'] });
        assert.match(d.message, /could not be reached/);
        const timedOut = service({ googlePlacesApiKey: 'g' }, async () => {
            const err = new Error('timed out');
            err.name = 'TimeoutError';
            throw err;
        });
        const [to] = await timedOut.svc.live(place, { providers: ['google'] });
        assert.match(to.message, /timed out/);
    });

    test('Phase 4: liveWithMeta counts uncached upstream calls accurately for quota fairness', async () => {
        const f = fakeFetch([[/wikipedia\.org/, json(200, WIKI)]]);
        const { svc } = service({}, f);
        const first = await svc.liveWithMeta(place, { providers: ['wikipedia', 'tripadvisor'] });
        assert.equal(first.uncachedCalls, 1, 'wikipedia miss counted once; unconfigured tripadvisor not counted');
        const second = await svc.liveWithMeta(place, { providers: ['wikipedia', 'tripadvisor'] });
        assert.equal(second.uncachedCalls, 0, 'warm wikipedia cache does not burn hourly quota');
    });
});

describe('open sources through the live details', () => {
    test('OpenStreetMap and Commons answer through the open-source service, never with a guess', async () => {
        const open = {
            osm: async (q) => (q === 'Q1' ? { url: 'https://www.openstreetmap.org/way/1', website: null, checked: '2026-05-01', facts: [{ label: 'Opening hours', value: 'Mo-Su 09:00-17:00' }] } : null),
            photos: async () => [{ file: 'Harbour.jpg', thumb: 'https://upload.wikimedia.org/x.jpg', url: 'https://commons.wikimedia.org/wiki/File:Harbour.jpg', author: 'A. Tester', license: 'CC BY-SA 4.0', ratio: 1.5 }],
        };
        const svc = createProviderService({ pool: fakePool(), open, workspaceSecret: async () => '', fetchImpl: async () => { throw new Error('no network'); } });
        const [osm, commons] = await svc.live({ ...place, wikidata: 'Q1' }, { providers: ['osm', 'commons'] });
        assert.equal(osm.status, 'ok');
        assert.equal(osm.details.facts[0].value, 'Mo-Su 09:00-17:00');
        assert.equal(osm.details.checked, '2026-05-01');
        assert.equal(commons.details.photos[0].author, 'A. Tester');
        const [none] = await svc.live({ ...place, wikidata: null }, { providers: ['osm'] });
        assert.equal(none.status, 'no-match');
    });
});
