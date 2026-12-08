// Discovery (WG-06, decision D-21): places worth seeing around a point, from several sources at once. Pure and
// dependency-free like the other cores: the source registry with each source's licence and what may be kept, the
// requests sent to the live sources, the readers of their answers, and the merge that folds one real place seen by
// several sources into one result with every source listed and the reasons for its rank in words.
//
// Nothing here invents a fact. A tier (iconic, highlight, hidden gem, standard) comes only from a pack's editors;
// otherwise it is null. No popularity, ratings, prices or opening hours are made up; a source's own fields are kept
// as that source's, and the ranking says why in plain words (`why`).

import { comparePlaces } from '../places/placeCore.mjs';
import { R, haversineM, interpolate, isValidLatLon, pointArcM, splitLon, wrapLon } from '../geo/geoCore.mjs';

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

/**
 * How much OpenStreetMap mappers say about a place (WG-29 PR 5, after AdventureLog's OSM score): a link to Wikidata or
 * Wikipedia, a website, opening hours, a photo. Points are capped so an editor's pack rating still counts for more.
 */
export const OSM_NOTABILITY = Object.freeze({ wikidata: 8, wikipedia: 6, website: 4, hours: 3, image: 3, cap: 18 });
const NOTABILITY_WORDS = { wikidata: 'a Wikidata link', wikipedia: 'a Wikipedia link', website: 'a website', hours: 'opening hours', image: 'a photo' };

export function osmNotability(tags = {}) {
    const signals = [];
    if (WIKIDATA.test(tags.wikidata || '')) signals.push('wikidata');
    if (typeof tags.wikipedia === 'string' && /^[a-z-]{2,12}:.+/.test(tags.wikipedia)) signals.push('wikipedia');
    if (tags.website || tags['contact:website'] || tags.url) signals.push('website');
    if (tags.opening_hours) signals.push('hours');
    if (tags.image || tags.wikimedia_commons) signals.push('image');
    const points = Math.min(OSM_NOTABILITY.cap, signals.reduce((n, s) => n + OSM_NOTABILITY[s], 0));
    return { points, signals };
}

const listWords = (words) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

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
            notability: osmNotability(tags),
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
 * then packs, OSM, Wikipedia. `saved` = ids of the member's saved places. `measure` replaces the distance from
 * (lat, lon), as for a route (WG-07), and `distanceWords` says what the distance is from.
 */
export function mergeDiscovery(lists, { lat, lon, saved = new Set(), categories = [], measure = null, distanceWords = 'away' } = {}) {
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
        const distanceM = Math.round(measure ? measure(lead.lat, lead.lon) : haversineM(lat, lon, lead.lat, lead.lon));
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
        const osmPoi = bySource('osm');
        const notable = osmPoi?.notability;
        if (notable?.points) { score += notable.points; why.push(`OpenStreetMap has ${listWords(notable.signals.map(x => NOTABILITY_WORDS[x]))}`); }
        score -= Math.min(20, distanceM / 250);
        why.push(`${metres(distanceM)} ${distanceWords}`);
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

/* ------------------------------------------------------------ areas: map views and routes (WG-07) ------------------------------------------------------------ */
// WG-07 (decision D-22): the same discovery inside a map view (a box) or along a route (a line with a buffer). Every
// distance is spherical (geoCore, D-16), so a box or route that crosses 180° or runs far north measures right.
// Straight-line distance shortlists; a routed detour is worked out only for the best few, through the server's route
// store (cached, queued, upstream fair use), and an unknown detour stays unknown.

export const AREA_LIMITS = Object.freeze({
    boxDiagonalM: 300000, routeLengthM: 3000000, routePoints: 2000, bufferM: { min: 100, max: 25000, standard: 2000 },
    liveBoxDiagonalM: 10000, liveRouteLengthM: 300000, liveBufferM: 2000, livePoints: 100, detours: 8, maxBoxes: 40,
});
export const DETOUR_PROFILES = Object.freeze(['car', 'bike', 'foot']);

const lineLength = (line) => { let m = 0; for (let i = 1; i < line.length; i++) m += haversineM(line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]); return m; };
export const lineLengthM = lineLength;

/** Every n-th point so at most `max` remain; the ends are kept. */
export function thinLine(line, max) {
    if (line.length <= max) return line.slice();
    const out = [];
    const step = (line.length - 1) / (max - 1);
    for (let i = 0; i < max; i++) out.push(line[Math.round(i * step)]);
    return out;
}

/** The box's centre and half its diagonal. A box with w > e crosses 180°. */
export function boxCenter({ s, n, w, e }) {
    const span = e >= w ? e - w : e + 360 - w;
    const lon = wrapLon(w + span / 2);
    const lat = (s + n) / 2;
    return { lat, lon, halfDiagonalM: haversineM(s, w, n, w + span) / 2, spanLon: span };
}
export const boxContains = ({ s, n, w, e }, lat, lon) => lat >= s && lat <= n && (e >= w ? lon >= w && lon <= e : lon >= w || lon <= e);

/**
 * A checked area or a problem. Lines arrive in GeoJSON order ([lon, lat]) and come back as [lat, lon] (geoCore's order).
 * { kind: 'point', lat, lon, r } | { kind: 'box', s, n, w, e } | { kind: 'route', line, bufferM }; `profile` (car,
 * bike, foot) asks for routed detours (route) or routed distances (point).
 */
export function readArea(raw) {
    if (!raw || typeof raw !== 'object') return { problem: 'area must be an object' };
    const profile = raw.profile === undefined || raw.profile === null ? null : raw.profile;
    if (profile !== null && !DETOUR_PROFILES.includes(profile)) return { problem: `profile must be one of ${DETOUR_PROFILES.join(', ')}` };
    if (raw.kind === 'point') {
        const p = discoveryQueryProblem({ lat: raw.lat, lon: raw.lon, r: raw.r });
        return p ? { problem: p } : { area: { kind: 'point', lat: raw.lat, lon: raw.lon, r: raw.r, profile } };
    }
    if (raw.kind === 'box') {
        const { s, n, w, e } = raw;
        if (![s, n, w, e].every(num) || s < -90 || n > 90 || s >= n || w < -180 || w > 180 || e < -180 || e > 180 || w === e) return { problem: 'box needs s < n in -90..90 and w, e in -180..180' };
        const c = boxCenter({ s, n, w, e });
        if (c.halfDiagonalM * 2 > AREA_LIMITS.boxDiagonalM) return { problem: `the map view is too large: zoom in to at most ${AREA_LIMITS.boxDiagonalM / 1000} km across` };
        return { area: { kind: 'box', s, n, w, e, profile: null } };
    }
    if (raw.kind === 'route') {
        if (!Array.isArray(raw.line) || raw.line.length < 2 || raw.line.length > 20000) return { problem: 'line must hold 2 to 20000 [lon, lat] points' };
        const line = [];
        for (const pt of raw.line) {
            const lon = Array.isArray(pt) ? pt[0] : NaN, lat = Array.isArray(pt) ? pt[1] : NaN;
            if (!isValidLatLon(lat, lon)) return { problem: 'line points must be [lon, lat] in degrees' };
            const last = line[line.length - 1];
            if (!last || last[0] !== lat || last[1] !== lon) line.push([lat, lon]);
        }
        if (line.length < 2) return { problem: 'line must hold two different points' };
        const bufferM = raw.bufferM === undefined ? AREA_LIMITS.bufferM.standard : raw.bufferM;
        if (!num(bufferM) || bufferM < AREA_LIMITS.bufferM.min || bufferM > AREA_LIMITS.bufferM.max) return { problem: `bufferM must be ${AREA_LIMITS.bufferM.min} to ${AREA_LIMITS.bufferM.max} metres` };
        const thin = thinLine(line, AREA_LIMITS.routePoints);
        const lengthM = lineLength(thin);
        if (lengthM > AREA_LIMITS.routeLengthM) return { problem: `the route is too long: at most ${AREA_LIMITS.routeLengthM / 1000} km` };
        return { area: { kind: 'route', line: thin, bufferM, lengthM: Math.round(lengthM), profile } };
    }
    return { problem: "area kind must be 'point', 'box' or 'route'" };
}

const DEG = 180 / Math.PI;
/** Boxes (as splitLon gives them) that hold everything within `bufferM` of the line: one per stretch, at most `maxBoxes`. */
export function lineBoxes(line, bufferM, maxBoxes = AREA_LIMITS.maxBoxes) {
    const per = Math.max(2, Math.ceil((line.length - 1) / maxBoxes) + 1);
    const out = [];
    for (let i = 0; i < line.length - 1; i += per - 1) {
        const part = line.slice(i, i + per);
        // Longitudes unwrapped from the stretch's first point, so a stretch over 180° stays one narrow box.
        let prev = part[0][1];
        const lons = part.map(([, lon]) => { let x = lon; while (x - prev > 180) x -= 360; while (x - prev < -180) x += 360; prev = x; return x; });
        const lats = part.map(p => p[0]);
        const dLat = (bufferM / R) * DEG;
        const s = Math.max(-90, Math.min(...lats) - dLat), n = Math.min(90, Math.max(...lats) + dLat);
        const maxAbs = Math.max(Math.abs(s), Math.abs(n));
        if (maxAbs >= 89.9) { out.push({ s, n, w: -180, e: 180 }); continue; }
        const dLon = Math.min(180, dLat / Math.cos(maxAbs / DEG));
        out.push(...splitLon(s, n, Math.min(...lons) - dLon, Math.max(...lons) + dLon));
    }
    return out;
}

/** Where a point lies against a line: its distance from it and how far along the line its nearest spot is (metres). */
export function lineLocate(lat, lon, line) {
    let best = { offsetM: Infinity, alongM: 0 };
    let walked = 0;
    for (let i = 1; i < line.length; i++) {
        const [aLat, aLon] = line[i - 1], [bLat, bLon] = line[i];
        const seg = haversineM(aLat, aLon, bLat, bLon);
        const off = pointArcM(lat, lon, aLat, aLon, bLat, bLon);
        if (off < best.offsetM) {
            const toA = haversineM(lat, lon, aLat, aLon);
            const along = Math.max(0, Math.min(seg, Math.sqrt(Math.max(0, toA * toA - off * off))));
            best = { offsetM: off, alongM: walked + along };
        }
        walked += seg;
    }
    return { offsetM: Math.round(best.offsetM), alongM: Math.round(best.alongM) };
}

/** The point `m` metres along the line ([lat, lon]). */
export function pointAlong(line, m) {
    let left = Math.max(0, m);
    for (let i = 1; i < line.length; i++) {
        const [aLat, aLon] = line[i - 1], [bLat, bLon] = line[i];
        const seg = haversineM(aLat, aLon, bLat, bLon);
        if (left <= seg) return seg ? interpolate(aLat, aLon, bLat, bLon, left / seg) : [aLat, aLon];
        left -= seg;
    }
    return line[line.length - 1];
}

/**
 * The stretch of route a detour is measured on: from a point before the place to a point after it, far enough apart
 * (at least 5 km, or three times the place's distance from the route) that the road can leave and rejoin. Returns
 * [lat, lon] pairs.
 */
export function detourAnchors(line, lengthM, alongM, offsetM) {
    const span = Math.max(5000, offsetM * 3);
    const a = pointAlong(line, Math.max(0, alongM - span));
    const b = pointAlong(line, Math.min(lengthM, alongM + span));
    return { a, b };
}

/** A routed detour from the two route answers (direct a→b, via a→place→b). Unknown stays unknown. */
export function readDetour(direct, via) {
    const both = [direct, via];
    if (both.some(r => !r || r.status === 'error')) return { status: 'error', reason: (both.find(r => r && r.reason) || {}).reason || 'upstream_unavailable' };
    if (both.some(r => r.status === 'pending')) return { status: 'pending' };
    if (both.some(r => r.status !== 'ok')) return { status: 'none', reason: (both.find(r => r.status !== 'ok') || {}).reason || 'no_route' };
    return {
        status: 'ok',
        extraKm: Math.max(0, Math.round((via.distanceKm - direct.distanceKm) * 10) / 10),
        extraMin: Math.max(0, Math.round(via.durationMin - direct.durationMin)),
        attribution: via.attribution || null,
        ...(via.approximate || direct.approximate ? { approximate: true } : {}),
    };
}

/** A routed distance from the start (point areas), from one route answer. */
export function readRouted(r) {
    if (!r || r.status === 'error') return { status: 'error', reason: (r && r.reason) || 'upstream_unavailable' };
    if (r.status === 'pending') return { status: 'pending' };
    if (r.status !== 'ok') return { status: 'none', reason: r.reason || 'no_route' };
    return { status: 'ok', km: r.distanceKm, min: r.durationMin, attribution: r.attribution || null };
}

/** Overpass QL for named things to see within `r` metres of a line ([lat, lon] points, thinned for the query). */
export function overpassLineQuery(line, r) {
    const pts = thinLine(line, AREA_LIMITS.livePoints).map(([lat, lon]) => `${lat.toFixed(5)},${lon.toFixed(5)}`).join(',');
    const around = `around:${Math.round(r)},${pts}`;
    const parts = OSM_TAGS.map(([key, values]) => {
        const extra = key === 'amenity' ? '["wikidata"]' : '';
        return `nwr(${around})["${key}"~"^(${Object.keys(values).join('|')})$"]["name"]${extra};`;
    });
    return `[out:json][timeout:25];(${parts.join('')});out center tags ${DISCOVERY_LIMITS.perSource};`;
}
