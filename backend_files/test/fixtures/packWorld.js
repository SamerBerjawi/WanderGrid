// A made-up country ("Fakeland", code ZZ) as Wikivoyage, Wikidata, Commons, Overpass and Open-Meteo would describe
// it, served by a fake fetch for the in-app pack builder tests (WG-29). Every name, id and number here is invented.

const snak = (value) => ({ rank: 'normal', mainsnak: { snaktype: 'value', datavalue: { value } } });
const item = (id, { en, xx = null, desc = null, lat = null, lon = null, classes = [], pop = null, web = null, image = null, heritage = [], country = 'Q990000', wikis = 0, voyage = null }) => ({
    id, lastrevid: 1000 + Number(id.slice(1)) % 1000,
    labels: { en: { value: en }, ...(xx ? { xx: { value: xx } } : {}) },
    descriptions: desc ? { en: { value: desc } } : {},
    claims: {
        ...(lat !== null ? { P625: [snak({ latitude: lat, longitude: lon })] } : {}),
        P31: classes.map(c => snak({ id: c })),
        ...(pop ? { P1082: [snak({ amount: `+${pop}` })] } : {}),
        ...(web ? { P856: [snak(web)] } : {}),
        ...(image ? { P18: [snak(image)] } : {}),
        P1435: heritage.map(h => snak({ id: h })),
        P17: [snak({ id: country })],
    },
    sitelinks: {
        ...Object.fromEntries(Array.from({ length: wikis }, (_, i) => [`${['en', 'fr', 'de', 'es', 'it', 'nl', 'pt', 'pl', 'sv', 'ja', 'zh', 'ru', 'ar', 'ko', 'tr', 'cs', 'fi', 'da', 'no', 'hu', 'ro', 'el', 'he', 'uk', 'ca'][i]}wiki`, { title: en }])),
        ...(voyage ? { enwikivoyage: { title: voyage } } : {}),
    },
});

// Destinations: Alpha City (capital, many sights), Beta Town (40 km away), Gamma Lake (60 km away, few sights),
// Delta Port (outside the country: dropped), and a listed destination Wikidata does not know.
const ENTITIES = [
    item('Q990001', { en: 'Alpha City', xx: 'Alfa', desc: 'capital of Fakeland', lat: 50.0, lon: 4.0, classes: ['Q515'], pop: 900000, wikis: 25, voyage: 'Alpha City' }),
    item('Q990002', { en: 'Beta Town', desc: 'town in Fakeland', lat: 50.36, lon: 4.0, classes: ['Q515'], pop: 80000, wikis: 12, voyage: 'Beta Town' }),
    item('Q990003', { en: 'Gamma Lake', desc: 'lake town in Fakeland', lat: 49.46, lon: 4.0, classes: ['Q515'], pop: 5000, wikis: 6, voyage: 'Gamma Lake' }),
    item('Q990004', { en: 'Delta Port', desc: 'port in Otherland', lat: 51.0, lon: 4.0, classes: ['Q515'], wikis: 8, country: 'Q980000', voyage: 'Delta Port' }),
    // Alpha City's places
    item('Q991001', { en: 'Alpha Museum', desc: 'national museum of Fakeland', lat: 50.01, lon: 4.01, classes: ['Q33506'], web: 'https://museum.example/', image: 'Alpha Museum.jpg', wikis: 22 }),
    item('Q991002', { en: 'Alpha Castle', desc: 'medieval castle', lat: 50.02, lon: 3.99, classes: ['Q23413'], image: 'Alpha Castle.jpg', heritage: ['Q9259'], wikis: 21 }),
    item('Q991003', { en: 'Old Gate', desc: 'city gate', lat: 50.005, lon: 4.005, classes: ['Q4989906'], heritage: ['Q9259'], wikis: 3 }),
    item('Q991004', { en: 'Alpha Cathedral', desc: 'cathedral in Alpha City', lat: 50.0, lon: 4.002, classes: ['Q2977'], wikis: 9 }),
    item('Q991005', { en: 'Alpha Park', desc: null, lat: 50.03, lon: 4.03, classes: ['Q22698'], wikis: 4 }),
    item('Q991006', { en: 'Alpha Stadium', desc: 'football stadium', lat: 50.04, lon: 4.0, classes: ['Q483110'], wikis: 15 }),
    item('Q991007', { en: 'Far Abbey', xx: 'Ferne Abtei', desc: 'abbey far away', lat: 50.3, lon: 4.6, classes: ['Q44613'], heritage: ['Q11409137'], wikis: 10 }),
    item('Q991008', { en: 'Tiny Chapel', desc: 'chapel', lat: 50.001, lon: 4.001, classes: ['Q16970'], wikis: 1 }),
    item('Q991009', { en: 'Alpha Market', desc: 'covered market', lat: 50.002, lon: 4.0, classes: ['Q37654'], wikis: 5 }),
    item('Q991010', { en: 'Alpha Tower', desc: 'observation tower', lat: 50.006, lon: 3.998, classes: ['Q12518'], wikis: 7 }),
    item('Q991011', { en: 'Alpha Bridge', desc: 'stone bridge', lat: 50.007, lon: 3.997, classes: ['Q12280'], wikis: 6 }),
    item('Q991012', { en: 'Alpha Square', desc: 'main square', lat: 50.0005, lon: 4.0005, classes: ['Q174782'], wikis: 8 }),
    item('Q991013', { en: 'Alpha Zoo', desc: 'city zoo', lat: 50.05, lon: 4.05, classes: ['Q43501'], wikis: 5 }),
    item('Q991014', { en: 'Alpha Garden', desc: 'botanical garden', lat: 50.012, lon: 4.02, classes: ['Q167346'], wikis: 4 }),
    // Beta Town's places
    item('Q992001', { en: 'Beta Palace', desc: 'royal palace', lat: 50.361, lon: 4.001, classes: ['Q16560'], wikis: 14 }),
    item('Q992002', { en: 'Beta Church', desc: 'parish church', lat: 50.362, lon: 4.0, classes: ['Q16970'], wikis: 3 }),
    item('Q992003', { en: 'Beta Museum', desc: 'town museum', lat: 50.359, lon: 3.999, classes: ['Q33506'], wikis: 4 }),
    item('Q992004', { en: 'Beta Fort', desc: 'star fort', lat: 50.37, lon: 4.01, classes: ['Q57821'], wikis: 5 }),
    // Gamma Lake's place
    item('Q993001', { en: 'Gamma Falls', desc: 'waterfall', lat: 49.461, lon: 4.002, classes: ['Q34038'], wikis: 3 }),
    // Heritage labels
    { id: 'Q9259', labels: { en: { value: 'UNESCO World Heritage Site' } }, descriptions: {}, claims: {}, sitelinks: {} },
    { id: 'Q11409137', labels: { en: { value: 'UNESCO World Heritage in Danger' } }, descriptions: {}, claims: {}, sitelinks: {} },
];

const WIKIVOYAGE = {
    Fakeland: `Fakeland is a made-up country.\n\n==Regions==\n* [[North Fakeland]]\n\n==Cities==\n* [[Alpha City]] — the capital\n* {{marker|type=city|name=[[Beta Town]]|lat=50.36|long=4.0|wikidata=Q990002}} — palace town\n* [[Unknown Place]] — not in Wikidata\n* [[Delta Port]] — across the border\n\n==Other destinations==\n* [[Gamma Lake]] — waterfalls\n* [[File:Map.png]]\n\n==Understand==\nText.`,
    'Grand Fakeland': `Grand Fakeland is a macro-region hub.\n\n==Regions==\n{{Regionlist\n| region1name=[[North Fakeland]]\n| region2name=[[South Fakeland]]\n}}\n* [[West Fakeland]]\n\n==Cities==\n* [[Alpha City]]\n`,
    'North Fakeland': `==Cities==\n* [[Beta Town]]\n==Other destinations==\n* [[Gamma Lake]]\n`,
    'South Fakeland': `==Cities==\n* [[Alpha City]]\n`,
    'West Fakeland': `==Cities==\n* [[Delta Port]]\n`,
    'Alpha City': `==See==\n* {{see | name=Alpha Museum | wikidata=Q991001 | content=Big museum.}}\n* {{see|name=[[Alpha Castle]]|wikidata=Q991002}}\n* {{listing|type=see|name=Old Gate|wikidata=Q991003|content={{tc|nested}} text}}\n* {{see|name=No id here}}\n==Do==\n* {{do|name=Alpha Zoo|wikidata=Q991013}}\n==Eat==\n* {{eat|name=Food Hall|wikidata=Q999999}}`,
    'Beta Town': `==See==\n* {{see|name=Beta Palace|wikidata=Q992001}}`,
    'Gamma Lake': `==Do==\n* {{do|name=Gamma Falls|wikidata=Q993001}}`,
    'Delta Port': `==See==\n`,
};

const NEARBY = {
    '4 50': ['Q991001', 'Q991002', 'Q991003', 'Q991004', 'Q991005', 'Q991006', 'Q991007', 'Q991008', 'Q991009', 'Q991010', 'Q991011', 'Q991012', 'Q991013', 'Q991014', 'Q990001'],
    '4 50.36': ['Q992001', 'Q992002', 'Q992003', 'Q992004', 'Q990002'],
    '4 49.46': ['Q993001', 'Q990003'],
};

const DAILY = (() => {
    const time = [];
    const tmax = [];
    const tmin = [];
    const precip = [];
    const daylight = [];
    for (let y = 1991; y <= 2020; y++) {
        for (let m = 1; m <= 12; m++) {
            for (let d = 1; d <= 28; d++) {
                time.push(`${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`);
                tmax.push(10 + m);
                tmin.push(m);
                precip.push(d % 4 === 0 ? 2 : 0);
                daylight.push((8 + m / 2) * 3600);
            }
        }
    }
    return { time, temperature_2m_max: tmax, temperature_2m_min: tmin, precipitation_sum: precip, daylight_duration: daylight };
})();

const json = (body, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body });

/**
 * A fetch for the made-up world. `opts.failClimateAfter`: answer 429 after that many Open-Meteo calls;
 * `opts.overpassDown`: every Overpass mirror answers 504. `calls` records each URL.
 */
function packWorldFetch(opts = {}) {
    const calls = [];
    let climateCalls = 0;
    const byId = Object.fromEntries(ENTITIES.map(e => [e.id, e]));
    const fetchImpl = async (url, init = {}) => {
        calls.push(url);
        const u = new URL(url);
        const q = u.searchParams;
        if (u.host === 'en.wikivoyage.org') {
            const text = WIKIVOYAGE[q.get('page')];
            return json(text === undefined ? { error: { code: 'missingtitle' } } : { parse: { title: q.get('page'), wikitext: text } });
        }
        if (u.host === 'en.wikipedia.org') {
            if (q.get('prop')?.includes('extracts')) {
                if (!opts.wikiEnrich) return json({ query: { pages: [] } });
                const pages = String(q.get('titles') || '').split('|').map(t => {
                    if (t === 'Alpha Castle') return { title: t, extract: 'Alpha Castle is a hilltop medieval fortress overlooking the river in Alpha City.', pageimage: 'Alpha Castle WP.jpg' };
                    return { title: t, extract: `${t} is a noted landmark in Fakeland.` };
                });
                return json({ query: { pages } });
            }
            if (opts.wikiGeoDown) return json({}, 503);
            const [lat, lon] = String(q.get('ggscoord') || '').split('|').map(Number);
            const list = NEARBY[`${lon} ${lat}`] || [];
            return json({ query: { pages: list.map((id, i) => ({ pageid: i + 1, title: id, pageprops: { wikibase_item: id } })) } });
        }
        if (u.host === 'www.wikidata.org') {
            if (q.get('action') === 'wbsearchentities') {
                const term = String(q.get('search') || '').toLowerCase();
                const search = ENTITIES
                    .filter(e => e.id.startsWith('Q99') && String(e.labels?.en?.value || '').toLowerCase().includes(term))
                    .slice(0, Number(q.get('limit')) || 8)
                    .map(e => ({ id: e.id, label: e.labels.en.value, description: e.descriptions?.en?.value || null }));
                return json({ search });
            }
            if (q.get('list') === 'search') {
                return json({ query: { search: opts.unesco ? opts.unesco.map(id => ({ title: id })) : [] } });
            }
            const entities = {};
            if (q.get('ids')) for (const id of q.get('ids').split('|')) entities[id] = byId[id] || { id, missing: '' };
            if (q.get('titles')) {
                for (const t of q.get('titles').split('|')) {
                    const e = ENTITIES.find(x => x.sitelinks?.enwikivoyage?.title === t);
                    entities[e ? e.id : `-${t}`] = e || { site: 'enwikivoyage', title: t, missing: '' };
                }
            }
            return json({ entities });
        }
        if (u.host === 'query.wikidata.org') {
            if (opts.sparqlDown) return json({}, 504);
            const query = q.get('query');
            if (query.includes('wdt:P297')) {
                return json({ results: { bindings: [
                    { c: { value: 'http://www.wikidata.org/entity/Q990000' }, code: { value: 'ZZ' }, voyage: { value: 'https://en.wikivoyage.org/wiki/Fakeland' }, lang: { value: 'xx' } },
                ] } });
            }
            if (query.includes('wikibase:around')) {
                const m = query.match(/Point\(([-\d.]+) ([-\d.]+)\)/);
                const list = NEARBY[`${Number(m[1])} ${Number(m[2])}`] || [];
                return json({ results: { bindings: list.map(id => ({ item: { value: `http://www.wikidata.org/entity/${id}` } })) } });
            }
            if (query.includes('wdt:P1082')) return json({ results: { bindings: [{ item: { value: 'http://www.wikidata.org/entity/Q990001' } }] } });
            return json({ results: { bindings: [] } });
        }
        if (u.host === 'qlever.cs.uni-freiburg.de') {
            const bodyParams = init?.body ? new URLSearchParams(String(init.body)) : null;
            const query = bodyParams?.get('query') || q.get('query') || '';
            if (u.pathname.includes('wikidata')) {
                if (opts.qleverWikidataDown) return json({}, 504);
                if (query.includes('wdt:P1082')) return json({ results: { bindings: [{ item: { value: 'http://www.wikidata.org/entity/Q990001' } }] } });
                return json({ results: { bindings: [] } });
            }
            if (opts.qleverDown || opts.overpassDown) return json({}, 504);
            const bindings = [];
            if (query.includes('Q991001')) bindings.push({
                osm: { type: 'uri', value: 'https://www.openstreetmap.org/way/11' },
                wd: { type: 'literal', value: 'Q991001' },
                hours: { type: 'literal', value: 'Tu-Su 10:00-18:00' },
                web: { type: 'literal', value: 'https://museum.example/' },
                wheelchair: { type: 'literal', value: 'yes' },
                fee: { type: 'literal', value: 'yes' },
            });
            if (query.includes('Q992001')) bindings.push({
                osm: { type: 'uri', value: 'https://www.openstreetmap.org/relation/22' },
                wd: { type: 'literal', value: 'Q992001' },
                hours: { type: 'literal', value: 'Mo-Su 09:00-17:00' },
            });
            return json({ results: { bindings } });
        }
        if (u.host === 'commons.wikimedia.org') {
            if (q.get('generator') === 'categorymembers') {
                if (!opts.commonsCatImage) return json({ query: { pages: [] } });
                return json({ query: { pages: [{ title: `File:${opts.commonsCatImage}`, imageinfo: [{ width: 1600, height: 1000, extmetadata: { Artist: { value: 'Cat Photographer' }, LicenseShortName: { value: 'CC BY-SA 4.0' } } }] }] } });
            }
            const pages = String(q.get('titles') || '').split('|').filter(Boolean).map(t => ({
                title: t,
                imageinfo: [{ width: 1200, height: 800, extmetadata: { Artist: { value: '<a href="//x">Ann Example</a>' }, LicenseShortName: { value: t.includes('Castle') && !t.includes('WP') ? 'GFDL' : 'CC BY-SA 4.0' } } }],
            }));
            return json({ query: { pages } });
        }
        if (u.host === 'wikimedia.org') {
            if (!opts.pageviews) return json({}, 404);
            const items = opts.pageviews;
            return json({ items });
        }
        if (u.host === 'date.nager.at') {
            return json(opts.holidays || []);
        }
        if (u.host === 'overpass-api.de' || u.host === 'overpass.kumi.systems') {
            if (opts.overpassDown) return json({}, 504);
            const bodyParams = init?.body ? new URLSearchParams(String(init.body)) : null;
            const data = bodyParams?.get('data') || q.get('data') || '';
            const elements = [];
            if (data.includes('Q991001')) elements.push({ type: 'way', id: 11, tags: { wikidata: 'Q991001', opening_hours: 'Tu-Su 10:00-18:00', website: 'https://museum.example/' } });
            if (data.includes('Q992001')) elements.push({ type: 'relation', id: 22, tags: { wikidata: 'Q992001', opening_hours: 'Mo-Su 09:00-17:00' } });
            return json({ elements });
        }
        if (u.host === 'archive-api.open-meteo.com') {
            climateCalls++;
            if (opts.failClimateAfter !== undefined && climateCalls > opts.failClimateAfter) return json({ error: true, reason: 'limit' }, 429);
            const lats = String(q.get('latitude') || '').split(',').map(Number);
            const lons = String(q.get('longitude') || '').split(',').map(Number);
            const row = (lat, lon) => ({ latitude: lat + 0.01, longitude: lon - 0.01, elevation: 55.4, daily: DAILY });
            return json(lats.length > 1 ? lats.map((lat, i) => row(lat, lons[i])) : row(lats[0], lons[0]));
        }
        return json({}, 404);
    };
    return { fetchImpl, calls };
}

module.exports = { packWorldFetch, ENTITIES, WIKIVOYAGE, DAILY };
