// Trip Studio phase 4 (docs/TRIP_STUDIO.md section 11): outside sources of live place details. Pure and dependency-
// free like packCore.mjs: the registry (what each source offers, its key, what its terms let us keep and the credit it
// needs), the requests we send, the matching of a pack place to a source's own record, and the reading of each
// answer into one plain shape. The server (providers.js) does the fetching; tests feed recorded made-up answers.
//
// Rules every source here follows:
// - A pack place is matched to the source's record by name and distance; only that record's id is stored (all three
//   commercial terms allow keeping ids). Everything else is fetched when a member asks and is not stored, except
//   Wikipedia's openly licensed summary, which is kept in memory for a week.
// - Each source is shown on its own, with its own credit and link back: ratings from different sources are never
//   combined, averaged or used to sort the catalog (Tripadvisor's terms forbid it, and it would mix basis).
// - Nothing personal is sent: the place's name, coordinates and a language only.

/** @typedef {'tripadvisor' | 'google' | 'wikipedia' | 'osm' | 'commons'} ProviderId */

export const PROVIDERS = [
    {
        id: 'tripadvisor',
        name: 'Tripadvisor',
        kind: 'commercial',
        key: { setting: 'tripadvisorApiKey', env: 'INTEGRATIONS_TRIPADVISOR_KEY' },
        offers: ['rating', 'reviewCount', 'ranking', 'priceLevel', 'hours', 'link'],
        storage: 'Only the Tripadvisor location id is kept. Ratings, rankings and hours are fetched when you open them and never stored.',
        credit: 'Ratings and rankings from Tripadvisor travellers.',
        terms: 'https://tripadvisor-content-api.readme.io/reference/api-master-terms',
        signup: 'https://www.tripadvisor.com/developers',
        notes: 'Content API: 5,000 free calls a month, then billed to the key owner. Shown on its own with the Tripadvisor bubbles and a link back; never mixed with other ratings.',
    },
    {
        id: 'google',
        name: 'Google Maps',
        kind: 'commercial',
        key: { setting: 'googlePlacesApiKey', env: 'INTEGRATIONS_GOOGLE_PLACES_KEY' },
        offers: ['rating', 'reviewCount', 'priceLevel', 'hours', 'openNow', 'businessStatus', 'website', 'link'],
        storage: 'Only the Google place id is kept. Ratings, hours and status are fetched when you open them and never stored.',
        credit: 'Place details from Google Maps.',
        terms: 'https://developers.google.com/maps/documentation/places/web-service/policies',
        signup: 'https://console.cloud.google.com/apis/library/places.googleapis.com',
        notes: 'Places API (New). Each call is billed per Google\'s price list after its monthly free usage. Shown in a card, not on the map (Google allows its places only on a Google map).',
    },
    {
        id: 'wikipedia',
        name: 'Wikipedia',
        kind: 'open',
        key: null,
        offers: ['summary', 'link'],
        storage: 'The summary is kept in the server\'s memory for up to 7 days.',
        credit: 'Text from Wikipedia, CC BY-SA 4.0.',
        terms: 'https://foundation.wikimedia.org/wiki/Policy:Terms_of_Use',
        signup: null,
        notes: 'No key. Used for places whose pack record links a Wikipedia article.',
    },
    {
        id: 'osm',
        name: 'OpenStreetMap',
        kind: 'open',
        key: null,
        offers: ['hours', 'fee', 'wheelchair', 'website', 'link'],
        storage: 'Today\'s tags are kept in the server\'s memory for a day.',
        credit: '© OpenStreetMap contributors, ODbL.',
        terms: 'https://www.openstreetmap.org/copyright',
        signup: null,
        notes: 'No key. Read live through Overpass for places with a Wikidata id, so a change mapped since the pack was built shows.',
    },
    {
        id: 'commons',
        name: 'Wikimedia Commons',
        kind: 'open',
        key: null,
        offers: ['photos'],
        storage: 'The list of photos is kept in the server\'s memory for 7 days; the photos load from Wikimedia.',
        credit: 'Photos from Wikimedia Commons, each credited to its author under its own licence.',
        terms: 'https://commons.wikimedia.org/wiki/Commons:Reusing_content_outside_Wikimedia',
        signup: null,
        notes: 'No key. Geotagged photos taken within about 150 m of the place, free licences only.',
    },
];

export const PROVIDER_IDS = PROVIDERS.map(p => p.id);
export const providerById = (id) => PROVIDERS.find(p => p.id === id) || null;

/** How long a stored match (or "no match") is trusted before asking the source again, in days. */
export const MATCH_TTL_DAYS = 90;
export const NO_MATCH_TTL_DAYS = 30;
export const WIKIPEDIA_TTL_MS = 7 * 86400000;

// --- Matching ---

const fold = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase();
const STOP = new Set(['the', 'of', 'and', 'a', 'an', 'de', 'du', 'la', 'le', 'les', 'el', 'al', 'at', 'in']);
const tokens = (s) => fold(s).split(/[^\p{L}\p{N}]+/u).filter(t => t && !STOP.has(t));

/** Shared words over the shorter name's words: 1 = one name contains the other's words. */
export const nameSimilarity = (a, b) => {
    const ta = new Set(tokens(a));
    const tb = new Set(tokens(b));
    if (!ta.size || !tb.size) return 0;
    let shared = 0;
    for (const t of ta) if (tb.has(t)) shared++;
    return shared / Math.min(ta.size, tb.size);
};

export const distanceKm = (lat1, lon1, lat2, lon2) => {
    const r = Math.PI / 180;
    const dLat = (lat2 - lat1) * r;
    const dLon = (lon2 - lon1) * r;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1 * r) * Math.cos(lat2 * r) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/**
 * The candidate that is this place, or null. A candidate is { id, name, lat?, lon?, km? } (km when the source gives
 * a distance instead of coordinates). Names are compared with the place's name and local name. Closer and better
 * named wins; a far or differently named record is never taken (unknown beats wrong).
 */
export const bestMatch = (place, candidates) => {
    let best = null;
    for (const c of candidates || []) {
        if (!c || !c.id || !c.name) continue;
        const km = Number.isFinite(c.km) ? c.km
            : (Number.isFinite(c.lat) && Number.isFinite(c.lon) && Number.isFinite(place.lat) && Number.isFinite(place.lon)) ? distanceKm(place.lat, place.lon, c.lat, c.lon) : null;
        const sim = Math.max(nameSimilarity(place.name, c.name), place.localName ? nameSimilarity(place.localName, c.name) : 0);
        const ok = km === null
            ? sim >= 0.99
            : (sim >= 0.99 && km <= 5) || (sim >= 0.5 && km <= 1.5) || (sim >= 0.34 && km <= 0.3);
        if (!ok) continue;
        const score = sim * 2 - (km ?? 1) / 5;
        if (!best || score > best.score || (score === best.score && String(c.id) < String(best.id))) best = { id: String(c.id), name: c.name, km, sim, score };
    }
    return best ? { id: best.id, name: best.name, km: best.km === null ? null : Math.round(best.km * 1000) / 1000, similarity: Math.round(best.sim * 100) / 100 } : null;
};

// --- Requests ---

const TA_BASE = 'https://api.content.tripadvisor.com/api/v1';
const GOOGLE_BASE = 'https://places.googleapis.com/v1';
const GOOGLE_DETAIL_FIELDS = 'id,displayName,rating,userRatingCount,googleMapsUri,websiteUri,priceLevel,businessStatus,regularOpeningHours.weekdayDescriptions,currentOpeningHours.openNow';

const lang2 = (language) => (/^[a-z]{2}$/.test(String(language || '')) ? language : 'en');

/** The search request that finds a place's record at a source: { url, method, headers, body? }. */
export const searchRequest = (providerId, place, { key, language, referer } = {}) => {
    const lang = lang2(language);
    if (providerId === 'tripadvisor') {
        const u = new URL(`${TA_BASE}/location/search`);
        u.searchParams.set('key', key);
        u.searchParams.set('searchQuery', String(place.name).slice(0, 120));
        if (Number.isFinite(place.lat) && Number.isFinite(place.lon)) {
            u.searchParams.set('latLong', `${place.lat},${place.lon}`);
            u.searchParams.set('radius', '5');
            u.searchParams.set('radiusUnit', 'km');
        }
        u.searchParams.set('language', lang);
        return { url: u.toString(), method: 'GET', headers: { accept: 'application/json', ...(referer ? { Referer: referer } : {}) } };
    }
    if (providerId === 'google') {
        const body = { textQuery: String(place.name).slice(0, 120), maxResultCount: 5, languageCode: lang };
        if (Number.isFinite(place.lat) && Number.isFinite(place.lon)) body.locationBias = { circle: { center: { latitude: place.lat, longitude: place.lon }, radius: 2000 } };
        return {
            url: `${GOOGLE_BASE}/places:searchText`, method: 'POST', body: JSON.stringify(body),
            headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.id,places.displayName,places.location' },
        };
    }
    throw new Error(`No search for ${providerId}`);
};

/** The details request for a matched record. */
export const detailsRequest = (providerId, externalId, { key, language, currency, referer } = {}) => {
    const lang = lang2(language);
    if (providerId === 'tripadvisor') {
        const u = new URL(`${TA_BASE}/location/${encodeURIComponent(externalId)}/details`);
        u.searchParams.set('key', key);
        u.searchParams.set('language', lang);
        u.searchParams.set('currency', /^[A-Z]{3}$/.test(String(currency || '')) ? currency : 'EUR');
        return { url: u.toString(), method: 'GET', headers: { accept: 'application/json', ...(referer ? { Referer: referer } : {}) } };
    }
    if (providerId === 'google') {
        const u = new URL(`${GOOGLE_BASE}/places/${encodeURIComponent(externalId)}`);
        u.searchParams.set('languageCode', lang);
        return { url: u.toString(), method: 'GET', headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': GOOGLE_DETAIL_FIELDS } };
    }
    throw new Error(`No details for ${providerId}`);
};

/** The Wikipedia article a pack place links to, as { lang, title }, or null. */
export const wikipediaArticle = (place) => {
    for (const l of place.links || []) {
        const m = /^https:\/\/([a-z]{2,3})\.wikipedia\.org\/wiki\/([^?#]+)$/.exec(String(l.url || ''));
        if (m) return { lang: m[1], title: decodeURIComponent(m[2]) };
    }
    return null;
};

export const wikipediaRequest = ({ lang, title }) => ({
    url: `https://${lang}.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(title.replace(/ /g, '_'))}`,
    method: 'GET',
    headers: { accept: 'application/json', 'Api-User-Agent': 'WanderGrid (self-hosted travel planner; Trip Studio)' },
});

// --- Reading answers ---

const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const text = (v, max = 400) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const httpsUrl = (v) => { try { const u = new URL(String(v)); return u.protocol === 'https:' ? u.toString() : null; } catch { return null; } };

/** Candidates from a search answer, as bestMatch takes them. */
export const readCandidates = (providerId, body) => {
    if (providerId === 'tripadvisor') {
        return (Array.isArray(body?.data) ? body.data : []).slice(0, 10).map(r => ({
            id: r.location_id != null ? String(r.location_id) : null, name: text(r.name, 200), km: num(r.distance),
        }));
    }
    if (providerId === 'google') {
        return (Array.isArray(body?.places) ? body.places : []).slice(0, 10).map(r => ({
            id: text(r.id, 300), name: text(r.displayName?.text, 200), lat: num(r.location?.latitude), lon: num(r.location?.longitude),
        }));
    }
    return [];
};

const GOOGLE_PRICE = { PRICE_LEVEL_FREE: 'Free', PRICE_LEVEL_INEXPENSIVE: '$', PRICE_LEVEL_MODERATE: '$$', PRICE_LEVEL_EXPENSIVE: '$$$', PRICE_LEVEL_VERY_EXPENSIVE: '$$$$' };
const GOOGLE_STATUS = { OPERATIONAL: null, CLOSED_TEMPORARILY: 'Temporarily closed', CLOSED_PERMANENTLY: 'Permanently closed' };

/**
 * One source's details in the shape the place sheet shows. Fields a source did not give are null (unknown), never
 * zero or false. `asOf` is when we fetched it: Tripadvisor rankings must say their month.
 */
export const readDetails = (providerId, body, { asOf } = {}) => {
    const base = { provider: providerId, name: null, url: null, rating: null, reviewCount: null, ratingImage: null, ranking: null, priceLevel: null, hours: null, openNow: null, status: null, website: null, summary: null, facts: null, photos: null, checked: null, asOf: asOf || null };
    if (!body || typeof body !== 'object') return base;
    if (providerId === 'tripadvisor') {
        return {
            ...base,
            name: text(body.name, 200),
            url: httpsUrl(body.web_url),
            rating: num(body.rating),
            reviewCount: num(body.num_reviews),
            ratingImage: httpsUrl(body.rating_image_url),
            ranking: text(body.ranking_data?.ranking_string, 200),
            priceLevel: text(body.price_level, 10),
            hours: Array.isArray(body.hours?.weekday_text) ? body.hours.weekday_text.map(h => text(h, 120)).filter(Boolean).slice(0, 7) : null,
            website: httpsUrl(body.website),
        };
    }
    if (providerId === 'google') {
        return {
            ...base,
            name: text(body.displayName?.text, 200),
            url: httpsUrl(body.googleMapsUri),
            rating: num(body.rating),
            reviewCount: num(body.userRatingCount),
            priceLevel: GOOGLE_PRICE[body.priceLevel] ?? null,
            hours: Array.isArray(body.regularOpeningHours?.weekdayDescriptions) ? body.regularOpeningHours.weekdayDescriptions.map(h => text(h, 120)).filter(Boolean).slice(0, 7) : null,
            openNow: typeof body.currentOpeningHours?.openNow === 'boolean' ? body.currentOpeningHours.openNow : null,
            status: body.businessStatus in GOOGLE_STATUS ? GOOGLE_STATUS[body.businessStatus] : null,
            website: httpsUrl(body.websiteUri),
        };
    }
    if (providerId === 'wikipedia') {
        if (body.type === 'disambiguation') return base;
        return { ...base, name: text(body.title, 200), url: httpsUrl(body.content_urls?.desktop?.page), summary: text(body.extract, 1200) };
    }
    return base;
};

/** What went wrong, from an HTTP status: a short reason the sheet can show. */
export const failureOf = (providerId, status) => {
    const name = providerById(providerId)?.name || providerId;
    if (status === 401 || status === 403) return { status: 'error', message: `${name} refused the key (check it, and any address restriction on it, in Settings)` };
    if (status === 429) return { status: 'error', message: `${name}'s call limit is reached for now` };
    if (status === 404) return { status: 'no-match', message: `${name} has no record for this place` };
    return { status: 'error', message: `${name} answered HTTP ${status}` };
};
