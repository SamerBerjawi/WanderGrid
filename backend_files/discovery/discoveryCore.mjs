// Discovery (WG-06, decision D-21): places worth seeing around a point, from several sources at once. Pure and
// dependency-free like the other cores: the source registry with each source's licence and what may be kept, the
// requests sent to the live sources, the readers of their answers, and the merge that folds one real place seen by
// several sources into one result with every source listed and the reasons for its rank in words.
//
// Nothing here invents a fact. A tier (iconic, highlight, hidden gem, standard) comes only from a pack's editors;
// otherwise it is null. No popularity, ratings, prices or opening hours are made up; a source's own fields are kept
// as that source's, and the ranking says why in plain words (`why`).

import { comparePlaces } from '../places/placeCore.mjs';
import { haversineM } from '../geo/geoCore.mjs';

/**
 * Sources, in the order they are shown. `live` sources are asked only when the member presses the button (D-14),
 * through the server, with a daily quota and a memory cache; their answers are never stored. `keeps` says what a
 * saved place may take from the source.
 */
export const DISCOVERY_SOURCES = Object.freeze([
    { id: 'library', name: 'Your places', live: false, license: null, credit: null, url: null, keeps: 'everything (it is yours)' },
    { id: 'packs', name: 'Trip Studio packs', live: false, license: 'per pack', credit: 'From installed Trip Studio packs; see each pack\'s credits.', url: null, keeps: 'name, position, pack id' },
    {
        id: 'osm', name: 'OpenStreetMap', live: true, license: 'ODbL-1.0', credit: '© OpenStreetMap contributors, ODbL.',
        url: 'https://www.openstreetmap.org/copyright', cacheHours: 24, perDay: 500, keeps: 'name, position and the OSM id, with attribution',
    },
    {
        id: 'wikipedia', name: 'Wikipedia', live: true, license: 'CC BY-SA 4.0', credit: 'Article titles and positions from Wikipedia, CC BY-SA 4.0.',
        url: 'https://www.wikipedia.org/', cacheHours: 24, perDay: 2000, keeps: 'title, position and the Wikidata id',
    },
]);
export const sourceById = (id) => DISCOVERY_SOURCES.find(s => s.id === id) || null;

export const DISCOVERY_LIMITS = Object.freeze({ radiusM: 50000, liveRadiusM: 5000, wikipediaRadiusM: 10000, results: 150, perSource: 200 });
export const DISCOVERY_CATEGORIES = Object.freeze(['sight', 'museum', 'nature', 'venue']);
export const TIERS = Object.freeze(['iconic', 'highlight', 'hidden-gem', 'standard']);

const num = (v) => typeof v === 'number' && Number.isFinite(v);
const WIKIDATA = /^Q[1-9][0-9]{0,11}$/;

/* ------------------------------------------------------------ OpenStreetMap ------------------------------------------------------------ */

// Tags that mark something to see or do, and the library category each becomes.
const OSM_TAGS = [
    ['tourism', { museum: 'museum', gallery: 'museum', attraction: 'sight', viewpoint: 'sight', artwork: 'sight', zoo: 'venue', aquarium: 'venue', theme_park: 'venue' }],
    ['historic', { castle: 'sight', monument: 'sight', memorial: 'sight', ruins: 'sight', archaeological_site: 'sight', fort: 'sight', palace: 'sight', city_gate: 'sight', manor: 'sight', tower: 'sight' }],
    ['leisure', { park: 'nature', garden: 'nature', nature_reserve: 'nature' }],
    ['natural', { peak: 'nature', waterfall: 'nature', beach: 'nature', cave_entrance: 'nature', spring: 'nature' }],
    ['amenity', { theatre: 'venue', place_of_worship: 'sight', marketplace: 'venue' }],
];
// Parks, nature and buildings in daily use only count with a name (and worship places with a Wikidata id).
const NEEDS_WIKIDATA = new Set(['amenity=place_of_worship']);

export const OVERPASS_URLS = Object.freeze(['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter']);

/** Overpass QL for named things to see within `r` metres. */
export function overpassAroundQuery(lat, lon, r) {
    const around = `around:${Math.round(r)},${lat.toFixed(6)},${lon.toFixed(6)}`;
    const parts = OSM_TAGS.map(([key, values]) => {
        const extra = key === 'amenity' ? '["wikidata"]' : '';
        return `nwr(${around})["${key}"~"^(${Object.keys(values).join('|')})$"]["name"]${extra};`;
    });
    return `[out:json][timeout:20];(${parts.join('')});out center tags ${DISCOVERY_LIMITS.perSource};`;
}

const osmCategory = (tags) => {
    for (const [key, values] of OSM_TAGS) {
        const v = tags[key];
        if (v && values[v] && (!NEEDS_WIKIDATA.has(`${key}=${v}`) || WIKIDATA.test(tags.wikidata || ''))) return { category: values[v], kind: `${key}=${v}` };
    }
    return null;
};

/** Overpass JSON into results. Unnamed, unpositioned or untagged elements are dropped. */
export function readOverpassPois(body, lang = 'en') {
    const out = [];
    for (const el of (body && Array.isArray(body.elements) ? body.elements : [])) {
        const tags = el.tags || {};
        const lat = num(el.lat) ? el.lat : el.center?.lat;
        const lon = num(el.lon) ? el.lon : el.center?.lon;
        const name = String(tags[`name:${lang}`] || tags.name || '').trim();
        const cat = osmCategory(tags);
        if (!name || !num(lat) || !num(lon) || !cat || !['node', 'way', 'relation'].includes(el.type) || !Number.isInteger(el.id)) continue;
        const sourceId = `${el.type}/${el.id}`;
        out.push({
            source: 'osm', sourceId, name: name.slice(0, 200), lat, lon, category: cat.category,
            wikidata: WIKIDATA.test(tags.wikidata || '') ? tags.wikidata : null,
            facts: { osmTag: cat.kind, ...(tags.opening_hours ? { openingHours: String(tags.opening_hours).slice(0, 200) } : {}), ...(tags.wheelchair ? { wheelchair: String(tags.wheelchair) } : {}) },
            url: `https://www.openstreetmap.org/${sourceId}`,
        });
    }
    return out;
}

/* ------------------------------------------------------------ Wikipedia ------------------------------------------------------------ */

const LANG = /^[a-z]{2,3}$/;

/** Articles with a position near a point (title, position, Wikidata id only). */
export function wikipediaGeoRequest(lat, lon, r, lang = 'en') {
    const l = LANG.test(lang) ? lang : 'en';
    const q = new URLSearchParams({
        action: 'query', format: 'json', formatversion: '2', generator: 'geosearch',
        ggscoord: `${lat.toFixed(6)}|${lon.toFixed(6)}`, ggsradius: String(Math.min(Math.round(r), DISCOVERY_LIMITS.wikipediaRadiusM)), ggslimit: '50',
        prop: 'coordinates|pageprops', ppprop: 'wikibase_item', origin: '*',
    });
    return { url: `https://${l}.wikipedia.org/w/api.php?${q}`, lang: l };
}

export function readWikipediaGeo(body, lang = 'en') {
    const pages = body && body.query && Array.isArray(body.query.pages) ? body.query.pages : [];
    const out = [];
    for (const p of pages) {
        const c = Array.isArray(p.coordinates) ? p.coordinates[0] : null;
        const title = String(p.title || '').trim();
        if (!title || !c || !num(c.lat) || !num(c.lon)) continue;
        const wikidata = p.pageprops && WIKIDATA.test(p.pageprops.wikibase_item || '') ? p.pageprops.wikibase_item : null;
        out.push({
            source: 'wikipedia', sourceId: `${lang}:${title}`.slice(0, 200), name: title.slice(0, 200), lat: c.lat, lon: c.lon, category: null, wikidata,
            facts: {}, url: `https://${lang}.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, '_'))}`,
        });
    }
    return out;
}

/* ------------------------------------------------------------ local sources ------------------------------------------------------------ */

const STUDIO_CATEGORY = {
    'museums-art': 'museum', nature: 'nature', 'parks-gardens': 'nature', beaches: 'nature', wildlife: 'nature', 'hiking-adventure': 'nature',
    'food-markets': 'food', nightlife: 'drink', shopping: 'shop', 'theme-parks': 'venue', 'events-festivals': 'venue',
};

/** A pack place (catalog record) as a result. Its tier is its editors' priority. */
export function packPoi(p) {
    const cat = (p.categories || []).map(c => STUDIO_CATEGORY[c]).find(Boolean) || 'sight';
    return {
        source: 'packs', sourceId: p.id, name: p.name, lat: p.lat, lon: p.lon, category: cat,
        wikidata: WIKIDATA.test(p.wikidata || '') ? p.wikidata : null,
        tier: TIERS.includes(p.priority) ? p.priority : null,
        facts: {
            ...(p.summary ? { summary: String(p.summary).slice(0, 300) } : {}),
            ...(p.duration && num(p.duration.typical) ? { minutes: p.duration.typical } : {}),
            ...(p.priority === 'hidden-gem' && p.hiddenGem?.reason ? { hiddenGemReason: String(p.hiddenGem.reason).slice(0, 300) } : {}),
        },
        url: null,
    };
}

/** A library place as a result. */
export function libraryPoi(place) {
    return {
        source: 'library', sourceId: place.id, name: place.name, lat: place.lat, lon: place.lon, category: place.category || null,
        wikidata: (place.refs || []).find(r => r.provider === 'wikidata')?.externalId || null, refs: place.refs || [], facts: {}, url: null,
    };
}

/* ------------------------------------------------------------ merge and rank ------------------------------------------------------------ */

const refsOfPoi = (p) => {
    const refs = [...(p.refs || [])];
    if (p.wikidata) refs.push({ provider: 'wikidata', externalId: p.wikidata });
    if (p.source === 'osm') refs.push({ provider: 'osm', externalId: p.sourceId });
    if (p.source === 'packs') refs.push({ provider: 'studio', externalId: p.sourceId });
    return refs;
};

const TIER_SCORE = { iconic: 40, highlight: 30, 'hidden-gem': 25, standard: 10 };
const TIER_WORDS = { iconic: 'iconic', highlight: 'a highlight', 'hidden-gem': 'a hidden gem', standard: 'listed' };
const metres = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);

/**
 * Folds the sources' results into one list. Two results are one place when they share an id (Wikidata, OSM, pack)
 * or when the place matcher calls them the same (name and distance, WG-03). The library wins the name and position,
 * then packs, OSM, Wikipedia. `saved` = ids of the member's saved places.
 */
export function mergeDiscovery(lists, { lat, lon, saved = new Set(), categories = [] } = {}) {
    const order = ['library', 'packs', 'osm', 'wikipedia'];
    const all = lists.flat().filter(p => p && num(p.lat) && num(p.lon) && p.name)
        .sort((a, b) => order.indexOf(a.source) - order.indexOf(b.source));
    const groups = [];
    for (const poi of all) {
        const refs = refsOfPoi(poi);
        const like = { name: poi.name, lat: poi.lat, lon: poi.lon, refs };
        const hit = groups.find(g => g.members.some(m => comparePlaces(like, m.like).verdict === 'same'));
        if (hit) hit.members.push({ poi, like });
        else groups.push({ members: [{ poi, like }] });
    }
    const results = groups.map(({ members }) => {
        const lead = members[0].poi;
        const bySource = (s) => members.find(m => m.poi.source === s)?.poi;
        const lib = bySource('library'), pack = bySource('packs');
        const category = lead.category || members.map(m => m.poi.category).find(Boolean) || null;
        const tier = pack ? pack.tier : null;
        const distanceM = Math.round(haversineM(lat, lon, lead.lat, lead.lon));
        const sources = [];
        for (const m of members) if (!sources.some(s => s.source === m.poi.source && s.sourceId === m.poi.sourceId)) sources.push({ source: m.poi.source, sourceId: m.poi.sourceId, url: m.poi.url });
        const facts = Object.assign({}, ...members.slice().reverse().map(m => m.poi.facts || {}));
        const wikidata = members.map(m => m.poi.wikidata).find(Boolean) || null;
        const isSaved = Boolean(lib && saved.has(lib.sourceId));
        const why = [];
        let score = 0;
        if (tier) { score += TIER_SCORE[tier]; why.push(`The ${pack.sourceId.split(':')[0].toUpperCase()} pack's editors rate it ${TIER_WORDS[tier]}`); }
        if (isSaved) { score += 15; why.push('In your saved places'); } else if (lib) { score += 8; why.push('Already in the places library'); }
        const distinct = new Set(sources.map(s => s.source)).size;
        if (distinct > 1) { score += 5 * (distinct - 1); why.push(`Found by ${distinct} sources`); }
        if (sources.some(s => s.source === 'wikipedia')) { score += 5; why.push('Has a Wikipedia article'); }
        score -= Math.min(20, distanceM / 250);
        why.push(`${metres(distanceM)} away`);
        return {
            key: sources.map(s => `${s.source}:${s.sourceId}`).sort()[0],
            name: lead.name, lat: lead.lat, lon: lead.lon, category, tier, distanceM, wikidata,
            placeId: lib ? lib.sourceId : null, saved: isSaved, sources, facts, why, score: Math.round(score * 10) / 10,
            refs: dedupeRefs(members.flatMap(m => m.like.refs)),
        };
    });
    return results
        .filter(r => !categories.length || (r.category && categories.includes(r.category)) || (!r.category && r.sources.every(s => s.source === 'wikipedia')))
        .sort((a, b) => b.score - a.score || a.distanceM - b.distanceM || a.name.localeCompare(b.name))
        .slice(0, DISCOVERY_LIMITS.results);
}

function dedupeRefs(refs) {
    const seen = new Set();
    const out = [];
    for (const r of refs) {
        const k = `${r.provider}:${r.externalId}`;
        // A place carries one id per provider; the first (the library's, then the pack's) wins.
        if (seen.has(k) || out.some(o => o.provider === r.provider)) continue;
        seen.add(k);
        out.push({ provider: r.provider, externalId: r.externalId });
    }
    return out;
}

/** The library record a result becomes when saved: name, position, category, ids, provenance. */
export function resultToPlace(result, at) {
    const keep = result.refs.filter(r => r.provider !== 'wikipedia');
    return {
        name: result.name, lat: result.lat, lon: result.lon,
        ...(result.category ? { category: result.category } : {}),
        refs: keep,
        capture: { kind: 'discovery', at },
    };
}

/** Problem with a discovery query, or null. */
export function discoveryQueryProblem({ lat, lon, r }) {
    if (!num(lat) || !num(lon) || lat < -90 || lat > 90 || lon < -180 || lon > 180) return 'lat and lon must be a position in degrees';
    if (!num(r) || r < 50 || r > DISCOVERY_LIMITS.radiusM) return `r must be 50 to ${DISCOVERY_LIMITS.radiusM} metres`;
    return null;
}
