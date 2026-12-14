/**
 * The in-app pack builder's rules (WG-29, decision D-34): from what the open sources say about a country or a region,
 * which destinations and places go into a draft pack, and the estimates they get. Pure and deterministic: no network,
 * no clock. Every value it makes carries the id of the rule that made it, so the app can say "Estimated by rule" and
 * the admin can see why a place is in. Facts no source gives (prices, crowds, festival dates) are never made up.
 *
 * Inputs come from packSources.js:
 *   - Wikivoyage wikitext: the country or region article ("Cities", "Other destinations"), each destination's article
 *     ("See", "Do", "Eat", "Drink", "Buy", "Go next"), parsed by readVoyageDestinations / readVoyageAllListings;
 *   - Wikidata entities (labels, descriptions, classes, coordinates, population, website, image, Commons category,
 *     heritage, sitelinks), reduced by entityFacts;
 *   - Wikipedia lead extracts and Wikimedia Pageviews monthly reader counts;
 *   - OpenStreetMap tags by Wikidata id (website, opening_hours, wheelchair, stroller, fee, reservation, indoor);
 *   - Nager.Date public holidays.
 */

export const RULES_VERSION = 2;

/* ------------------------------------------------------------------ text helpers */

/** Strip HTML/angle-bracket markup and clip cleanly at sentence or word boundary. */
export function cleanSummary(text, max = 550) {
    const s = String(text || '')
        .replace(/<[^>]*>/g, ' ')
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&nbsp;/g, ' ')
        .replace(/[<>]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!s) return null;
    if (s.length <= max) return s;
    const cut = s.slice(0, max - 1);
    const dot = cut.lastIndexOf('. ');
    if (dot >= Math.floor(max * 0.5)) return cut.slice(0, dot + 1).trim();
    return `${cut.replace(/\s+\S*$/, '').trim()}…`;
}

const safePublicUrl = (value) => {
    if (typeof value !== 'string' || value.length > 2000) return null;
    try {
        const u = new URL(value.trim());
        if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password) return null;
        const h = u.hostname.toLowerCase();
        if (!h.includes('.') || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal')) return null;
        if (/^[\d.]+$/.test(h) || h.startsWith('[') || h.includes(':')) return null;
        return u.toString();
    } catch {
        return null;
    }
};

/* ------------------------------------------------------------------ Wikivoyage wikitext */

const SECTION = /^(={2,})\s*([^=]+?)\s*\1\s*$/;
const LINK = /\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]/;
const QID = /^Q[1-9]\d{0,11}$/;

/** The lines of each top-level (==) section of a wikitext page, by lower-cased heading. */
const sections = (wikitext) => {
    const out = new Map();
    let current = null;
    for (const line of String(wikitext || '').split('\n')) {
        const m = line.match(SECTION);
        if (m && m[1].length === 2) { current = m[2].toLowerCase(); out.set(current, []); continue; }
        if (current && !(m && m[1].length < 2)) out.get(current).push(line);
    }
    return out;
};

/** Template parameters of one `{{name|a=b|c=d}}` call (top level only; nested templates are kept as text). */
export const templateParams = (call) => {
    const inner = String(call).replace(/^\{\{/, '').replace(/\}\}$/, '');
    const parts = [];
    let depth = 0;
    let buf = '';
    for (let i = 0; i < inner.length; i++) {
        const two = inner.slice(i, i + 2);
        if (two === '{{' || two === '[[') { depth++; buf += two; i++; continue; }
        if ((two === '}}' || two === ']]') && depth > 0) { depth--; buf += two; i++; continue; }
        if (inner[i] === '|' && depth === 0) { parts.push(buf); buf = ''; continue; }
        buf += inner[i];
    }
    parts.push(buf);
    const params = { _name: parts[0].trim().toLowerCase() };
    for (const p of parts.slice(1)) {
        const eq = p.indexOf('=');
        if (eq > 0) params[p.slice(0, eq).trim().toLowerCase()] = p.slice(eq + 1).trim();
    }
    return params;
};

/** Every top-level `{{…}}` call in a text, in order. */
export const templateCalls = (text) => {
    const calls = [];
    const s = String(text || '');
    let depth = 0;
    let start = -1;
    for (let i = 0; i < s.length - 1; i++) {
        const two = s.slice(i, i + 2);
        if (two === '{{') { if (depth === 0) start = i; depth++; i++; continue; }
        if (two === '}}' && depth > 0) { depth--; if (depth === 0) calls.push(s.slice(start, i + 2)); i++; }
    }
    return calls;
};

const cleanTitle = (t) => String(t || '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim();

/** Strip nested `{{…}}` templates, wiki links, bold/italic, and HTML from a Wikivoyage parameter string. */
const stripWikiText = (raw) => {
    let s = String(raw || '');
    // Drop nested templates from the inside out via depth tracking.
    let out = '';
    let depth = 0;
    for (let i = 0; i < s.length; i++) {
        if (s[i] === '{' && s[i + 1] === '{') { depth++; i++; continue; }
        if (s[i] === '}' && s[i + 1] === '}' && depth > 0) { depth--; i++; continue; }
        if (depth === 0) out += s[i];
    }
    s = out
        .replace(/\[\[(?:File|Image):[^\]]*\]\]/gi, '')
        .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, '$1')
        .replace(/\[\[([^\]]+)\]\]/g, '$1')
        .replace(/'''|''/g, '')
        .replace(/\[https?:\/\/[^\s\]]+\s+([^\]]+)\]/g, '$1')
        .replace(/\[https?:\/\/[^\s\]]+\]/g, '');
    return cleanSummary(s, 500) || '';
};

/**
 * The destinations a Wikivoyage country or region article lists: its "Cities" and "Other destinations" sections
 * (Wikivoyage keeps each to about nine, chosen by its editors). A line is a bullet with a `[[link]]` or a
 * `{{marker|name=[[link]]|wikidata=Q…}}`. Rule ids: `dest:voyage-cities`, `dest:voyage-other`.
 * @returns {{ title: string, qid: string|null, list: 'cities'|'other' }[]}
 */
export function readVoyageDestinations(wikitext) {
    const out = [];
    const seen = new Set();
    const secs = sections(wikitext);
    for (const [heading, list] of [['cities', 'cities'], ['other destinations', 'other']]) {
        for (const line of secs.get(heading) || []) {
            if (!/^\s*\*/.test(line)) continue;
            let title = null;
            let qid = null;
            const marker = templateCalls(line).map(templateParams).find(p => p._name === 'marker');
            if (marker) {
                const m = String(marker.name || '').match(LINK);
                title = m ? cleanTitle(m[1]) : null;
                qid = QID.test(marker.wikidata || '') ? marker.wikidata : null;
            }
            if (!title) {
                const m = line.match(LINK);
                title = m ? cleanTitle(m[1]) : null;
            }
            if (!title || /^(file|image|category):/i.test(title) || seen.has(title)) continue;
            seen.add(title);
            out.push({ title, qid, list });
        }
    }
    return out;
}

/**
 * Sub-region article titles from a Wikivoyage `==Regions==` section (bulleted `[[links]]` or `{{Regionlist}}` rows).
 * Used when a country/macro-region page is a hub with fewer than three `==Cities==` / `==Other destinations==` links.
 */
export function readVoyageRegions(wikitext) {
    const out = [];
    const seen = new Set();
    const regionLines = sections(wikitext).get('regions') || [];
    const add = (raw) => {
        const m = String(raw || '').match(LINK);
        const title = m ? cleanTitle(m[1]) : null;
        if (!title || /^(file|image|category):/i.test(title) || seen.has(title)) return;
        seen.add(title);
        out.push(title);
    };
    for (const call of templateCalls(regionLines.join('\n'))) {
        const p = templateParams(call);
        if (p._name !== 'regionlist') continue;
        for (const [k, v] of Object.entries(p)) {
            if (/^region\d+name$/.test(k)) add(v);
        }
    }
    for (const line of regionLines) {
        if (/^\s*\*/.test(line)) add(line);
    }
    return out;
}

const LISTING_TYPES = new Set(['see', 'do']);
/**
 * The "See" and "Do" listings of a destination article that carry a Wikidata id (`{{see|name=…|wikidata=Q…}}`,
 * `{{do …}}` or `{{listing|type=see …}}`). Listings without an id are left out: the builder only takes places it can
 * source. @returns {{ qid: string, name: string, type: 'see'|'do' }[]}
 */
export function readVoyageListings(wikitext) {
    const out = [];
    const seen = new Set();
    for (const call of templateCalls(wikitext)) {
        const p = templateParams(call);
        const type = p._name === 'listing' ? String(p.type || '').toLowerCase() : p._name;
        if (!LISTING_TYPES.has(type) || !QID.test(p.wikidata || '') || seen.has(p.wikidata)) continue;
        seen.add(p.wikidata);
        out.push({ qid: p.wikidata, name: String(p.name || '').replace(/\[\[|\]\]|'''|''/g, '').trim(), type });
    }
    return out;
}

const ALL_LISTING_TYPES = new Set(['see', 'do', 'eat', 'drink', 'buy']);
/**
 * All visitable/dining/shopping listings (`see`, `do`, `eat`, `drink`, `buy`, or `listing`), with or without a
 * Wikidata id, preserving coordinates, cleaned descriptions, hours, price notes, and official URLs.
 */
export function readVoyageAllListings(wikitext) {
    const out = [];
    const seenQid = new Set();
    const seenKey = new Set();
    for (const call of templateCalls(wikitext)) {
        const p = templateParams(call);
        const rawType = p._name === 'listing' ? String(p.type || 'see').toLowerCase() : p._name;
        if (!ALL_LISTING_TYPES.has(rawType)) continue;
        const qid = QID.test(p.wikidata || '') ? p.wikidata : null;
        const name = stripWikiText(p.name || '');
        if (!name && !qid) continue;
        if (qid) {
            if (seenQid.has(qid)) continue;
            seenQid.add(qid);
        } else {
            const key = `${rawType}:${name.toLowerCase()}`;
            if (seenKey.has(key)) continue;
            seenKey.add(key);
        }
        const lat = Number(p.lat);
        const lon = Number(p.long ?? p.lon);
        const validCoord = p.lat !== undefined && (p.long !== undefined || p.lon !== undefined)
            && Number.isFinite(lat) && Number.isFinite(lon)
            && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0);
        out.push({
            qid,
            name,
            type: rawType,
            lat: validCoord ? Math.round(lat * 1e6) / 1e6 : null,
            lon: validCoord ? Math.round(lon * 1e6) / 1e6 : null,
            content: stripWikiText(p.content || '') || null,
            hours: stripWikiText(p.hours || '') || null,
            price: stripWikiText(p.price || '') || null,
            url: safePublicUrl(p.url),
        });
    }
    return out;
}

/** Destination links from the `==Go next==` section of a Wikivoyage destination article. */
export function readVoyageGoNext(wikitext) {
    const out = [];
    const seen = new Set();
    for (const line of sections(wikitext).get('go next') || []) {
        if (!/^\s*\*/.test(line)) continue;
        const m = line.match(LINK);
        const title = m ? cleanTitle(m[1]) : null;
        if (!title || /^(file|image|category):/i.test(title) || seen.has(title)) continue;
        seen.add(title);
        out.push(title);
    }
    return out;
}

/* ------------------------------------------------------------------ Wikidata entities */

const claimValues = (entity, prop) => (entity?.claims?.[prop] || [])
    .filter(c => c?.rank !== 'deprecated' && c?.mainsnak?.snaktype === 'value')
    .map(c => c.mainsnak.datavalue?.value);
const firstValue = (entity, prop) => claimValues(entity, prop)[0];

/**
 * The facts the builder uses from one Wikidata entity (wbgetentities JSON), in the snapshot's shape.
 * `local` is the label in `localLang` (the country's language), when there is one.
 */
export function entityFacts(entity, localLang) {
    const coord = firstValue(entity, 'P625');
    const population = claimValues(entity, 'P1082').map(v => Number(v?.amount)).filter(Number.isFinite);
    const sitelinks = entity?.sitelinks || {};
    const countries = [...new Set(claimValues(entity, 'P17').map(v => v?.id).filter(Boolean))];
    return {
        qid: entity.id,
        rev: Number(entity.lastrevid) || null,
        en: entity.labels?.en?.value || null,
        local: (localLang && entity.labels?.[localLang]?.value) || null,
        desc: entity.descriptions?.en?.value || null,
        lat: Number.isFinite(coord?.latitude) ? Math.round(coord.latitude * 1e6) / 1e6 : null,
        lon: Number.isFinite(coord?.longitude) ? Math.round(coord.longitude * 1e6) / 1e6 : null,
        web: (claimValues(entity, 'P856').find(v => typeof v === 'string' && /^https?:\/\//.test(v))) || null,
        heritage: claimValues(entity, 'P1435').map(v => v?.id).filter(Boolean),
        classes: claimValues(entity, 'P31').map(v => v?.id).filter(Boolean),
        country: countries[0] || null,
        countries,
        population: population.length ? Math.max(...population) : null,
        image: typeof firstValue(entity, 'P18') === 'string' ? firstValue(entity, 'P18') : null,
        commonsCat: typeof firstValue(entity, 'P373') === 'string' ? firstValue(entity, 'P373') : null,
        wikivoyage: sitelinks.enwikivoyage?.title || null,
        wikipedia: sitelinks.enwiki?.title || null,
        // Language editions of Wikipedia that have an article: the plainest open measure of how well known a place is.
        wikipedias: Object.keys(sitelinks).filter(k => /^[a-z_]+wiki$/.test(k) && !['commonswiki', 'specieswiki', 'metawiki', 'wikidatawiki', 'mediawikiwiki', 'sourceswiki'].includes(k)).length,
    };
}

/* ------------------------------------------------------------------ classes, categories and estimates */

/**
 * Wikidata classes (P31) the builder takes as places to visit, with the Studio category, setting and duration rule
 * each gives. Durations are minutes { min, typical, max }.
 */
export const PLACE_CLASSES = Object.freeze({
    Q33506: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // museum
    Q207694: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // art museum
    Q1007870: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // art gallery
    Q588140: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // science museum
    Q17431399: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // national museum
    Q16735822: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // history museum
    Q2772772: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // military museum
    Q1970365: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // natural history museum
    Q170980: { cat: 'museums-art', setting: 'outdoor', dur: 'site' }, // open-air museum
    Q1235850: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // archaeological museum
    Q2087181: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // historic house museum
    Q1595639: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // maritime museum
    Q23413: { cat: 'culture-history', setting: 'mixed', dur: 'castle' }, // castle
    Q57821: { cat: 'culture-history', setting: 'outdoor', dur: 'castle' }, // fortification
    Q751876: { cat: 'culture-history', setting: 'mixed', dur: 'castle' }, // château
    Q57831: { cat: 'culture-history', setting: 'outdoor', dur: 'castle' }, // fort
    Q1785071: { cat: 'culture-history', setting: 'outdoor', dur: 'castle' }, // fortress
    Q16560: { cat: 'architecture', setting: 'mixed', dur: 'palace' }, // palace
    Q1802963: { cat: 'architecture', setting: 'mixed', dur: 'palace' }, // mansion
    Q839954: { cat: 'culture-history', setting: 'outdoor', dur: 'site' }, // archaeological site
    Q109607: { cat: 'culture-history', setting: 'outdoor', dur: 'site' }, // ruins
    Q4989906: { cat: 'culture-history', setting: 'outdoor', dur: 'monument' }, // monument
    Q5003624: { cat: 'culture-history', setting: 'outdoor', dur: 'monument' }, // memorial
    Q179700: { cat: 'culture-history', setting: 'outdoor', dur: 'monument' }, // statue
    Q15243209: { cat: 'culture-history', setting: 'outdoor', dur: 'site' }, // historic district
    Q25550691: { cat: 'architecture', setting: 'mixed', dur: 'monument' }, // historic building
    Q570116: { cat: 'unique', setting: 'mixed', dur: 'site' }, // tourist attraction
    Q23925393: { cat: 'culture-history', setting: 'outdoor', dur: 'monument' }, // city gate
    Q82117: { cat: 'culture-history', setting: 'outdoor', dur: 'monument' }, // city wall
    Q39614: { cat: 'culture-history', setting: 'outdoor', dur: 'monument' }, // cemetery / historic cemetery
    Q24354: { cat: 'local-traditions', setting: 'indoor', dur: 'site' }, // theatre
    Q153562: { cat: 'local-traditions', setting: 'indoor', dur: 'site' }, // opera house
    Q1254933: { cat: 'unique', setting: 'mixed', dur: 'site' }, // observatory
    Q39715: { cat: 'architecture', setting: 'outdoor', dur: 'monument' }, // lighthouse
    Q863454: { cat: 'architecture', setting: 'outdoor', dur: 'monument' }, // pier
    Q2977: { cat: 'religious', setting: 'indoor', dur: 'church' }, // cathedral
    Q16970: { cat: 'religious', setting: 'indoor', dur: 'church' }, // church building
    Q120560: { cat: 'religious', setting: 'indoor', dur: 'church' }, // basilica
    Q44613: { cat: 'religious', setting: 'mixed', dur: 'site' }, // monastery
    Q160742: { cat: 'religious', setting: 'mixed', dur: 'site' }, // abbey
    Q108325: { cat: 'religious', setting: 'indoor', dur: 'church' }, // chapel
    Q317557: { cat: 'religious', setting: 'indoor', dur: 'church' }, // parish church
    Q17379835: { cat: 'religious', setting: 'mixed', dur: 'site' }, // shrine
    Q32815: { cat: 'religious', setting: 'indoor', dur: 'church' }, // mosque
    Q34627: { cat: 'religious', setting: 'indoor', dur: 'church' }, // synagogue
    Q5393308: { cat: 'religious', setting: 'mixed', dur: 'site' }, // Buddhist temple
    Q845945: { cat: 'religious', setting: 'outdoor', dur: 'site' }, // Shinto shrine
    Q44539: { cat: 'religious', setting: 'mixed', dur: 'site' }, // temple
    Q22698: { cat: 'parks-gardens', setting: 'outdoor', dur: 'park' }, // park
    Q1107656: { cat: 'parks-gardens', setting: 'outdoor', dur: 'park' }, // garden
    Q167346: { cat: 'parks-gardens', setting: 'outdoor', dur: 'park' }, // botanical garden
    Q46169: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // national park
    Q179049: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // nature reserve
    Q34038: { cat: 'nature', setting: 'outdoor', dur: 'viewpoint' }, // waterfall
    Q35509: { cat: 'nature', setting: 'mixed', dur: 'site' }, // cave
    Q23397: { cat: 'nature', setting: 'outdoor', dur: 'park' }, // lake
    Q39816: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // valley
    Q133056: { cat: 'hiking-adventure', setting: 'outdoor', dur: 'nature' }, // mountain pass
    Q150784: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // canyon / gorge
    Q107679: { cat: 'nature', setting: 'outdoor', dur: 'viewpoint' }, // cliff
    Q23442: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // island
    Q185113: { cat: 'nature', setting: 'outdoor', dur: 'viewpoint' }, // cape
    Q39594: { cat: 'nature', setting: 'outdoor', dur: 'viewpoint' }, // bay
    Q207326: { cat: 'hiking-adventure', setting: 'outdoor', dur: 'nature' }, // summit
    Q35666: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // glacier
    Q158454: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // biosphere reserve
    Q728904: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // nature park
    Q473972: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // protected area
    Q170321: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // wetland
    Q4421: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // forest
    Q685309: { cat: 'nature', setting: 'outdoor', dur: 'nature' }, // forest
    Q8502: { cat: 'hiking-adventure', setting: 'outdoor', dur: 'nature' }, // mountain
    Q8072: { cat: 'hiking-adventure', setting: 'outdoor', dur: 'nature' }, // volcano
    Q46831: { cat: 'hiking-adventure', setting: 'outdoor', dur: 'nature' }, // mountain range
    Q2143825: { cat: 'hiking-adventure', setting: 'outdoor', dur: 'nature' }, // hiking trail
    Q628179: { cat: 'hiking-adventure', setting: 'outdoor', dur: 'nature' }, // trail
    Q13405588: { cat: 'hiking-adventure', setting: 'outdoor', dur: 'nature' }, // long-distance trail
    Q40080: { cat: 'beaches', setting: 'outdoor', dur: 'beach' }, // beach
    Q6017969: { cat: 'photography', setting: 'outdoor', dur: 'viewpoint' }, // scenic viewpoint
    Q177380: { cat: 'wellness', setting: 'outdoor', dur: 'site' }, // hot spring
    Q43501: { cat: 'family', setting: 'outdoor', dur: 'zoo' }, // zoo
    Q2281788: { cat: 'family', setting: 'indoor', dur: 'museum' }, // public aquarium
    Q194195: { cat: 'theme-parks', setting: 'outdoor', dur: 'theme-park' }, // amusement park
    Q174782: { cat: 'architecture', setting: 'outdoor', dur: 'monument' }, // square
    Q12518: { cat: 'architecture', setting: 'mixed', dur: 'monument' }, // tower
    Q12280: { cat: 'architecture', setting: 'outdoor', dur: 'monument' }, // bridge
    Q37654: { cat: 'food-markets', setting: 'mixed', dur: 'market' }, // market
    Q330284: { cat: 'food-markets', setting: 'indoor', dur: 'market' }, // market hall
    Q156362: { cat: 'food-markets', setting: 'mixed', dur: 'site' }, // winery
    Q131734: { cat: 'food-markets', setting: 'indoor', dur: 'site' }, // brewery
});

const LISTING_FALLBACK_CLASS = Object.freeze({
    see: { cat: 'culture-history', setting: 'mixed', dur: 'site' },
    do: { cat: 'unique', setting: 'mixed', dur: 'site' },
    eat: { cat: 'food-markets', setting: 'indoor', dur: 'market' },
    drink: { cat: 'nightlife', setting: 'indoor', dur: 'market' },
    buy: { cat: 'shopping', setting: 'indoor', dur: 'market' },
});

const NON_PLACE_CLASSES = new Set([
    'Q4167410', // Wikimedia disambiguation page
    'Q5', // human
    'Q515', // city
    'Q3957', // town
    'Q486972', // human settlement
    'Q6256', // country
    'Q3624078', // sovereign state
]);

/** Visit durations in minutes by rule id: [min, typical, max]. */
export const DURATIONS = Object.freeze({
    museum: [60, 90, 180],
    castle: [60, 90, 150],
    palace: [60, 90, 150],
    site: [45, 90, 150],
    monument: [15, 30, 60],
    church: [20, 30, 60],
    park: [30, 60, 120],
    nature: [120, 180, 360],
    viewpoint: [20, 30, 60],
    beach: [90, 180, 300],
    zoo: [120, 180, 300],
    'theme-park': [240, 360, 600],
    market: [45, 60, 120],
});

const toRad = (d) => (d * Math.PI) / 180;
/** Great-circle distance in km. */
export const kmBetween = (a, b) => {
    const dLat = toRad(b.lat - a.lat);
    const dLon = toRad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/**
 * How notable a place is, 0-100, from open signals only (after AdventureLog's OpenStreetMap score; no ratings are
 * stored or mixed in): Wikipedia language editions (up to 50), a Wikivoyage listing (15), a heritage designation (10),
 * an official website (8), opening hours in OpenStreetMap (5), an image (5), a Wikidata description (7), plus
 * optional Wikipedia annual pageviews bonus (up to 10).
 */
export function notability(f, { listed = false, osm = null, annualViews = 0 } = {}) {
    let score = Math.min(50, Math.round(18 * Math.log10((f.wikipedias || 0) + 1) * 10) / 10);
    if (listed) score += 15;
    if (f.heritage?.length) score += 10;
    if (f.web || osm?.website) score += 8;
    if (osm?.opening_hours) score += 5;
    if (f.image) score += 5;
    if (f.desc) score += 7;
    if (annualViews > 0) score += Math.min(10, Math.round(2.5 * Math.log10(annualViews / 1000 + 1) * 10) / 10);
    return Math.round(Math.min(100, score) * 10) / 10;
}

const classOf = (f) => f.classes.map(c => PLACE_CLASSES[c]).find(Boolean) || null;
const foldSimple = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const slug = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'place';
const cap = (s) => String(s || '').replace(/^(\p{Ll})/u, c => c.toUpperCase());

const TRI_VALUES = new Set(['yes', 'no', 'limited', 'unknown']);
export const osmSuitability = (osm) => {
    if (!osm) return null;
    const wheelchair = TRI_VALUES.has(osm.wheelchair) ? osm.wheelchair : 'unknown';
    const stroller = TRI_VALUES.has(osm.stroller) ? osm.stroller : 'unknown';
    return wheelchair !== 'unknown' || stroller !== 'unknown' ? { wheelchair, stroller } : null;
};
export const osmBooking = (osm) => {
    if (!osm?.reservation) return null;
    if (osm.reservation === 'required') return 'required';
    if (osm.reservation === 'recommended') return 'recommended';
    if (osm.reservation === 'no') return 'none';
    return null;
};

export const OUTDOOR_NATURE_CATS = Object.freeze(['hiking-adventure', 'nature', 'beaches', 'wildlife']);

const SAC_TO_DIFFICULTY = Object.freeze({
    hiking: 'easy',
    t1: 'easy',
    mountain_hiking: 'moderate',
    t2: 'moderate',
    demanding_mountain_hiking: 'challenging',
    t3: 'challenging',
    alpine_hiking: 'alpine',
    demanding_alpine_hiking: 'alpine',
    difficult_alpine_hiking: 'alpine',
    t4: 'alpine',
    t5: 'alpine',
    t6: 'alpine',
});

/** Parses `"POINT(lon lat)"` WKT coordinates from QLever GeoSPARQL centroids. */
export function parseWktPoint(wkt) {
    const m = /^POINT\s*\(\s*([-+]?\d+(?:\.\d+)?)\s+([-+]?\d+(?:\.\d+)?)\s*\)$/i.exec(String(wkt || '').trim());
    if (!m) return null;
    const lon = Number(m[1]);
    const lat = Number(m[2]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
    return { lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6 };
}

const parseDistanceKm = (raw) => {
    if (raw === undefined || raw === null) return null;
    const s = String(raw).trim().toLowerCase().replace(/,/g, '.');
    const m = /^(\d+(?:\.\d+)?)\s*(km|k|mi|miles?|m)?\b/.exec(s);
    if (!m) return null;
    let val = Number(m[1]);
    if (!Number.isFinite(val) || val <= 0) return null;
    const unit = m[2] || 'km';
    if (unit === 'mi' || unit.startsWith('mile')) val *= 1.60934;
    else if (unit === 'm') val /= 1000;
    if (val <= 0 || val > 5000) return null;
    return Math.round(val * 10) / 10;
};

const parseMeters = (raw, min, max) => {
    if (raw === undefined || raw === null) return null;
    const normalized = String(raw).trim().replace(/(\d),(\d{3})(?!\d)/g, '$1$2').replace(/,/g, '.');
    const m = /([-+]?\d+(?:\.\d+)?)/.exec(normalized);
    if (!m) return null;
    const val = Math.round(Number(m[1]));
    return Number.isFinite(val) && val >= min && val <= max ? val : null;
};

/** Extracts structured, strictly sourced hiking & elevation facts from OpenStreetMap tags. */
export function parseOsmTrail(osm) {
    if (!osm || typeof osm !== 'object') return null;
    const sacRaw = typeof osm.sac_scale === 'string' ? osm.sac_scale.trim() : '';
    const sacKey = sacRaw.toLowerCase();
    const difficulty = SAC_TO_DIFFICULTY[sacKey] || null;
    const distanceKm = parseDistanceKm(osm.distance);
    const ascentM = parseMeters(osm.ascent, 0, 15000);
    const elevationM = parseMeters(osm.ele, -500, 9000);
    const rtRaw = String(osm.roundtrip || '').trim().toLowerCase();
    const routeType = rtRaw === 'yes' || rtRaw === 'true' ? 'loop' : rtRaw === 'no' || rtRaw === 'false' ? 'point-to-point' : null;
    const sacScale = sacRaw && sacRaw.length <= 40 && !/[<>]/.test(sacRaw) ? sacRaw : null;
    const out = {
        ...(difficulty ? { difficulty } : {}),
        ...(distanceKm !== null ? { distanceKm } : {}),
        ...(ascentM !== null ? { ascentM } : {}),
        ...(elevationM !== null ? { elevationM } : {}),
        ...(routeType ? { routeType } : {}),
        ...(sacScale ? { sacScale } : {}),
    };
    return Object.keys(out).length ? out : null;
}

/** Transparent Naismith hiking duration estimate [min, typical, max] in minutes from distance & ascent. */
export function trailDuration(trail) {
    if (!trail || !(typeof trail.distanceKm === 'number' && trail.distanceKm > 0)) return null;
    const round15 = (m) => Math.max(30, Math.round(m / 15) * 15);
    const rawTyp = (trail.distanceKm / 4) * 60 + ((trail.ascentM || 0) / 600) * 60;
    const typical = round15(Math.max(30, Math.min(720, rawTyp)));
    const min = round15(Math.max(30, Math.min(typical, typical * 0.8)));
    const max = round15(Math.max(typical, Math.min(720, typical * 1.35)));
    return [min, typical, max];
}

/** Rule limits, kept together so the review screen can show them. */
export const LIMITS = Object.freeze({
    destinations: 12,
    placesPerDestination: 10,
    voyageExtrasPerDestination: 4,
    placeRadiusKm: 8,
    unescoRadiusKm: 12,
    minWikipedias: 2,
    dayTripKm: [20, 90],
    goNextMaxKm: 150,
    iconicMinWikipedias: 20,
    gemMaxWikipedias: 6,
});

/* ------------------------------------------------------------------ Pageviews & Holidays */

/**
 * Summarizes 12+ months of Wikimedia Pageviews monthly items into total annual views, 12 monthly averages,
 * peak months (`>= 1.25x` median) and quiet months (`<= 0.8x` median).
 */
export function analyzePageviews(items) {
    if (!Array.isArray(items) || items.length < 6) return null;
    const buckets = Array.from({ length: 12 }, () => ({ sum: 0, n: 0 }));
    let totalViews = 0;
    let totalMonths = 0;
    for (const it of items) {
        const ts = String(it?.timestamp || '');
        const m = Number(ts.slice(4, 6)) - 1;
        const v = Number(it?.views);
        if (m < 0 || m > 11 || !Number.isFinite(v) || v < 0) continue;
        buckets[m].sum += v;
        buckets[m].n++;
        totalViews += v;
        totalMonths++;
    }
    if (totalMonths < 6) return null;
    const months = buckets.map(b => (b.n ? Math.round(b.sum / b.n) : 0));
    const nonZero = months.filter(v => v > 0).sort((a, b) => a - b);
    if (nonZero.length < 6) return null;
    const median = nonZero[Math.floor(nonZero.length / 2)];
    const max = nonZero[nonZero.length - 1];
    const peakMonths = [];
    const quietMonths = [];
    months.forEach((v, i) => {
        if (v >= median * 1.25) peakMonths.push(i + 1);
        else if (v > 0 && v <= median * 0.8) quietMonths.push(i + 1);
    });
    const annualViews = Math.round((totalViews / totalMonths) * 12);
    return {
        annualViews,
        months,
        peakMonths,
        quietMonths,
        peakRatio: median > 0 ? Math.round((max / median) * 100) / 100 : 1,
    };
}

/** Builds `operating` season hints for destinations with strong seasonal Wikipedia reader spikes. */
export function pageviewSeasons(destinations, pageviewsByQid = {}) {
    const out = [];
    for (const d of destinations) {
        const pv = d.qid && pageviewsByQid[d.qid];
        if (!pv || pv.annualViews < 10_000 || pv.peakRatio < 1.35 || !pv.peakMonths.length || pv.peakMonths.length > 5) continue;
        out.push({
            id: `peak-${d.id}`,
            kind: 'operating',
            label: `Peak visitor interest in ${d.name}`,
            dest: [d.id],
            window: { type: 'varies', months: pv.peakMonths },
            confidence: 'approximate',
            source: 'wikimedia-pageviews',
            ref: d.name,
            note: 'Months with the highest Wikipedia reader interest over the last 12 months.',
        });
    }
    return out;
}

/** Converts Nager.Date public holidays per ISO country into valid `seasons` entries for `buildPack`. */
export function holidaySeasons(holidaysByCode = {}, destinations = []) {
    const destsByCountry = new Map();
    for (const d of destinations) {
        if (!destsByCountry.has(d.countryCode)) destsByCountry.set(d.countryCode, []);
        destsByCountry.get(d.countryCode).push(d.id);
    }
    const usedIds = new Set();
    const out = [];
    for (const [cc, list] of Object.entries(holidaysByCode)) {
        const destIds = destsByCountry.get(cc);
        if (!destIds?.length || !Array.isArray(list)) continue;
        const seenNames = new Set();
        const picked = list
            .filter(h => h && h.global !== false && /^\d{4}-\d{2}-\d{2}$/.test(String(h.date || '')) && h.name)
            .sort((a, b) => (a.date < b.date ? -1 : 1))
            .filter(h => {
                const k = String(h.name).toLowerCase();
                if (seenNames.has(k)) return false;
                seenNames.add(k);
                return true;
            })
            .slice(0, 10);
        for (const h of picked) {
            const label = cleanSummary(h.name, 160);
            if (!label) continue;
            const base = `holiday-${cc.toLowerCase()}-${slug(label).slice(0, 32)}`;
            let id = base;
            for (let n = 2; usedIds.has(id); n++) id = `${base}-${n}`;
            usedIds.add(id);
            const window = h.fixed === true
                ? { type: 'annual', ranges: [{ start: h.date.slice(5), end: h.date.slice(5) }] }
                : { type: 'dated', ranges: [{ start: h.date, end: h.date }] };
            out.push({
                id,
                kind: 'event',
                label,
                dest: destIds,
                window,
                confidence: 'official',
                source: 'nager',
                ref: `${cc} ${h.date}`,
                note: 'Public holiday; museums and shops may have reduced hours or higher crowds.',
            });
        }
    }
    return out;
}

/* ------------------------------------------------------------------ applyRules */

/**
 * Picks destinations and places and makes the curated overlay buildPack takes, from what the fetchers gathered.
 *
 * @param {object} input
 * @param {{ title: string, qid: string|null, list: 'cities'|'other'|'population' }[]} input.destinations  in source order
 * @param {Record<string, object>} input.facts      entityFacts by QID (destinations and candidate places)
 * @param {Record<string, string[]>} input.candidates  candidate place QIDs by destination QID (listings first)
 * @param {Record<string, Set<string>|string[]>} [input.listed]  QIDs listed by the destination's Wikivoyage article
 * @param {Record<string, Record<string, object>>} [input.listedMeta]  parsed Wikivoyage metadata by dest QID -> place QID
 * @param {Record<string, object[]>} [input.unlinkedListings]  Wikivoyage listings with coordinates but no QID
 * @param {Record<string, string[]>} [input.goNext]  destination titles linked from ==Go next== per dest QID
 * @param {Record<string, object>} [input.osm]      OpenStreetMap tags by QID
 * @param {Record<string, object>} [input.pageviews]  analyzePageviews output by QID
 * @param {Record<string, string>} [input.summaries]  cleaned Wikipedia extracts by QID
 * @param {Record<string, string>} input.countryOf  ISO code by Wikidata country QID (the countries the pack covers)
 * @param {Record<string, string>} input.timezones  IANA zone by ISO country code
 * @returns {{ curated: object, report: object[] }} curated for buildPack; report = one line per decision
 */
export function applyRules({
    destinations,
    facts,
    candidates,
    listed = {},
    listedMeta = {},
    unlinkedListings = {},
    osmNature = {},
    goNext = {},
    osm = {},
    pageviews = {},
    summaries = {},
    countryOf,
    timezones,
    options = {},
}) {
    const focus = ['balanced', 'nature-hiking', 'culture'].includes(options.focus) ? options.focus : 'balanced';
    const includeTrails = options.includeTrails !== undefined ? Boolean(options.includeTrails) : focus !== 'culture';
    const natureRadiusKm = Number.isInteger(options.natureRadiusKm)
        ? Math.max(8, Math.min(30, options.natureRadiusKm))
        : (focus === 'nature-hiking' ? 25 : focus === 'culture' ? 10 : 15);
    const maxPlaces = focus === 'nature-hiking' ? 12 : LIMITS.placesPerDestination;
    const minOutdoorSlots = focus === 'nature-hiking' ? 6 : focus === 'balanced' ? 2 : 0;
    const maxOsmNature = includeTrails ? (focus === 'nature-hiking' ? 4 : focus === 'balanced' ? 2 : 0) : 0;

    const report = [];
    const usedIds = new Set();
    const idFor = (base) => {
        let id = slug(base);
        for (let n = 2; usedIds.has(id); n++) id = `${slug(base)}-${n}`;
        usedIds.add(id);
        return id;
    };

    // --- Destinations: in the source's order, inside the pack's countries (checking all P17 claims), with coordinates.
    const dests = [];
    for (const d of destinations) {
        const f = d.qid && facts[d.qid];
        if (!f) { report.push({ rule: 'dest:unresolved', title: d.title, kept: false }); continue; }
        const countryIds = f.countries?.length ? f.countries : (f.country ? [f.country] : []);
        const code = countryIds.map(id => countryOf[id]).find(Boolean) || null;
        if (!code) { report.push({ rule: 'dest:outside-pack', qid: f.qid, title: d.title, kept: false }); continue; }
        if (f.lat === null) { report.push({ rule: 'dest:no-coordinates', qid: f.qid, title: d.title, kept: false }); continue; }
        if (dests.some(x => x.f.qid === f.qid)) continue;
        if (dests.length >= LIMITS.destinations) { report.push({ rule: 'dest:limit', qid: f.qid, title: d.title, kept: false }); continue; }
        dests.push({ d, f, code });
    }

    // --- Places per destination: a known class (or Wikivoyage-listed fallback), close enough, known enough; ranked.
    const takenPlaces = new Set();
    const placesByDest = new Map();
    const unlinkedByDest = new Map();
    const osmNatureByDest = new Map();
    for (const { f: df } of dests) {
        const listedSet = new Set(listed[df.qid] || []);
        const metaMap = listedMeta[df.qid] || {};
        const ranked = [];
        for (const qid of candidates[df.qid] || []) {
            const f = facts[qid];
            if (!f || takenPlaces.has(qid) || qid === df.qid) continue;
            const isListed = listedSet.has(qid);
            const meta = metaMap[qid] || null;
            let cls = classOf(f);
            if (!cls && isListed && !f.classes.some(c => NON_PLACE_CLASSES.has(c))) {
                cls = LISTING_FALLBACK_CLASS[meta?.type] || LISTING_FALLBACK_CLASS.see;
            }
            if (!cls) { report.push({ rule: 'place:class-unknown', qid, dest: df.qid, kept: false }); continue; }
            const isOutdoor = OUTDOOR_NATURE_CATS.includes(cls.cat);
            const maxKm = Math.max(
                LIMITS.placeRadiusKm,
                f.heritage?.includes('Q9259') ? LIMITS.unescoRadiusKm : 0,
                isOutdoor ? natureRadiusKm : 0,
            );
            if (f.lat === null || kmBetween(df, f) > maxKm) { report.push({ rule: 'place:too-far', qid, dest: df.qid, kept: false }); continue; }
            if (!isListed && f.wikipedias < LIMITS.minWikipedias) { report.push({ rule: 'place:little-known', qid, dest: df.qid, kept: false }); continue; }
            if (!f.en) continue;
            const pv = pageviews[qid];
            const baseScore = notability(f, { listed: isListed, osm: osm[qid], annualViews: pv?.annualViews || 0 });
            const score = focus === 'nature-hiking' && isOutdoor ? Math.round(Math.min(100, baseScore + 15) * 10) / 10 : baseScore;
            ranked.push({
                f,
                cls,
                isOutdoor,
                listed: isListed,
                meta,
                score,
            });
        }
        ranked.sort((a, b) => (b.score - a.score) || (b.f.wikipedias - a.f.wikipedias) || (a.f.qid < b.f.qid ? -1 : 1));
        let kept = ranked.slice(0, maxPlaces);
        let dropped = ranked.slice(maxPlaces);
        if (minOutdoorSlots > 0 && dropped.some(p => p.isOutdoor)) {
            const outdoorCount = kept.filter(p => p.isOutdoor).length;
            const deficit = minOutdoorSlots - outdoorCount;
            if (deficit > 0) {
                const promote = dropped.filter(p => p.isOutdoor).slice(0, deficit);
                const demoteIndices = [];
                for (let idx = kept.length - 1; idx >= 0 && demoteIndices.length < promote.length; idx--) {
                    if (!kept[idx].isOutdoor) demoteIndices.push(idx);
                }
                const demoteSet = new Set(demoteIndices);
                const promoteSet = new Set(promote);
                kept = [...kept.filter((_, idx) => !demoteSet.has(idx)), ...promote]
                    .sort((a, b) => (b.score - a.score) || (b.f.wikipedias - a.f.wikipedias) || (a.f.qid < b.f.qid ? -1 : 1));
                dropped = ranked.filter(p => !kept.includes(p));
            }
        }
        for (const p of dropped) report.push({ rule: 'place:limit', qid: p.f.qid, dest: df.qid, kept: false });
        for (const p of kept) takenPlaces.add(p.f.qid);
        placesByDest.set(df.qid, kept);

        // Unlinked Wikivoyage listings (eat/drink/buy/see/do with coordinates and description, no QID).
        const seenNames = new Set(kept.map(p => foldSimple(p.f.en)));
        const extras = [];
        for (const l of unlinkedListings[df.qid] || []) {
            if (extras.length >= LIMITS.voyageExtrasPerDestination) break;
            if (!l.name || l.lat === null || l.lon === null || !l.content) continue;
            if (kmBetween(df, l) > LIMITS.placeRadiusKm) continue;
            const norm = foldSimple(l.name);
            if (!norm || seenNames.has(norm)) continue;
            seenNames.add(norm);
            extras.push(l);
        }
        unlinkedByDest.set(df.qid, extras);

        // Unlinked OSM hiking trails and nature features within natureRadiusKm.
        const osmExtras = [];
        for (const item of osmNature[df.qid] || []) {
            if (osmExtras.length >= maxOsmNature) break;
            if (!item?.name || item.lat === null || item.lon === null) continue;
            if (kmBetween(df, item) > natureRadiusKm) continue;
            const norm = foldSimple(item.name);
            if (!norm || seenNames.has(norm)) continue;
            seenNames.add(norm);
            osmExtras.push(item);
        }
        osmNatureByDest.set(df.qid, osmExtras);
    }

    const keptDests = dests.filter(x => (placesByDest.get(x.f.qid) || []).length + (unlinkedByDest.get(x.f.qid) || []).length + (osmNatureByDest.get(x.f.qid) || []).length > 0);
    for (const x of dests) if (!keptDests.includes(x)) report.push({ rule: 'dest:no-places', qid: x.f.qid, title: x.d.title, kept: false });

    const destIdOf = new Map();
    for (const x of keptDests) destIdOf.set(x.f.qid, idFor(x.f.en || x.d.title));

    // --- Day trips: a destination within 20-90 km of a larger one, or linked via Wikivoyage ==Go next== within 150 km.
    const dayTripFrom = new Map();
    for (const a of keptDests) {
        const aCount = placesByDest.get(a.f.qid).length + unlinkedByDest.get(a.f.qid).length + osmNatureByDest.get(a.f.qid).length;
        const aNames = new Set([a.f.en, a.f.wikivoyage, a.d.title].filter(Boolean).map(s => s.toLowerCase()));
        const from = keptDests
            .filter(b => {
                if (b === a) return false;
                const bCount = placesByDest.get(b.f.qid).length + unlinkedByDest.get(b.f.qid).length + osmNatureByDest.get(b.f.qid).length;
                return bCount > aCount || (bCount === aCount && b.d.list === 'cities' && a.d.list !== 'cities');
            })
            .map(b => {
                const dKm = kmBetween(a.f, b.f);
                const linkedGoNext = (goNext[b.f.qid] || []).some(t => aNames.has(t.toLowerCase()));
                return { b, km: dKm, linkedGoNext };
            })
            .filter(({ km: dKm, linkedGoNext }) => (dKm >= LIMITS.dayTripKm[0] && dKm <= LIMITS.dayTripKm[1]) || (linkedGoNext && dKm <= LIMITS.goNextMaxKm))
            .sort((p, q) => p.km - q.km)
            .slice(0, 3)
            .map(({ b }) => destIdOf.get(b.f.qid));
        dayTripFrom.set(a.f.qid, from);
    }

    const curatedDests = [];
    const activities = [];
    for (const x of keptDests) {
        const places = placesByDest.get(x.f.qid);
        const extras = unlinkedByDest.get(x.f.qid) || [];
        const natExtras = osmNatureByDest.get(x.f.qid) || [];
        const n = places.length + extras.length + natExtras.length;
        // Nights: one per four places to see, between one and four; a short stop from a nearby base needs none.
        const typical = Math.max(1, Math.min(4, Math.round(n / 4)));
        const trips = dayTripFrom.get(x.f.qid);
        const kind = !trips.length ? 'base' : x.d.list === 'other' && n < 4 ? 'daytrip' : 'both';
        const nights = kind === 'daytrip' ? [0, 0, 1] : [Math.max(kind === 'both' ? 0 : 1, typical - 1), typical, typical + 1];
        const catCount = new Map();
        for (const p of places) catCount.set(p.cls.cat, (catCount.get(p.cls.cat) || 0) + 1);
        for (const l of extras) {
            const c = (LISTING_FALLBACK_CLASS[l.type] || LISTING_FALLBACK_CLASS.see).cat;
            catCount.set(c, (catCount.get(c) || 0) + 1);
        }
        for (const item of natExtras) {
            const c = item.kind === 'hiking' || item.kind === 'peak' ? 'hiking-adventure' : 'nature';
            catCount.set(c, (catCount.get(c) || 0) + 1);
        }
        const tags = [...catCount.entries()].sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : 1)).slice(0, 4).map(([c]) => c);
        const id = destIdOf.get(x.f.qid);
        const wikiSummary = cleanSummary(summaries[x.f.qid]);
        const destSummary = wikiSummary || (x.f.desc ? cap(x.f.desc) : null);
        curatedDests.push({
            id, qid: x.f.qid, region: null, kind, countryCode: x.code, timezone: timezones[x.code],
            nights, tags, dayTripFrom: trips,
            ...(destSummary ? { summary: destSummary } : { summary: `A destination with ${n} sights picked by the pack rules.`, summaryBy: 'rule' }),
            ...(wikiSummary ? { summarySource: 'wikipedia' } : {}),
            name: x.f.en || x.d.title,
            basis: 'rule', rules: { nights: kind === 'daytrip' ? 'nights:day-trip' : 'nights:places-per-night-4', pick: `dest:voyage-${x.d.list}` },
        });
        report.push({ rule: x.d.list === 'population' ? 'dest:population' : `dest:voyage-${x.d.list}`, qid: x.f.qid, title: x.d.title, kept: true, places: n, kind });

        places.forEach((p, i) => {
            const gem = p.f.heritage.length > 0 && p.f.wikipedias <= LIMITS.gemMaxWikipedias && i >= 2;
            const priority = i < 2 && p.f.wikipedias >= LIMITS.iconicMinWikipedias ? 'iconic' : gem ? 'hidden-gem' : i < 6 ? 'highlight' : 'standard';
            const priorityRule = priority === 'iconic' ? 'priority:top-2-well-known' : priority === 'highlight' ? 'priority:top-6' : priority === 'hidden-gem' ? 'priority:heritage-few-links' : 'priority:rest';
            const cats = [p.cls.cat, ...(p.f.heritage.length ? ['heritage'] : []), ...(priority === 'iconic' ? ['iconic'] : [])];
            const pid = idFor(p.f.en);
            const o = osm[p.f.qid] || null;
            const suit = osmSuitability(o);
            const booking = osmBooking(o);
            const setting = o?.indoor === 'yes' ? 'indoor' : o?.indoor === 'no' ? 'outdoor' : p.cls.setting;
            const suitabilityNotes = o?.fee === 'no' ? ['Free entry (OpenStreetMap)'] : [];
            const trail = (p.isOutdoor || o?.sac_scale) ? parseOsmTrail(o) : null;
            const tDur = p.cls.cat === 'hiking-adventure' ? trailDuration(trail) : null;
            const dur = tDur || [...DURATIONS[p.cls.dur]];
            const durRule = tDur ? 'duration:trail-naismith' : `duration:${p.cls.dur}`;

            const wikiText = cleanSummary(summaries[p.f.qid]);
            const voyageText = p.meta?.content ? cleanSummary(p.meta.content) : null;
            const descText = p.f.desc ? cap(p.f.desc) : null;
            let summary = null;
            let summarySource = null;
            if (wikiText && (!descText || wikiText.length > descText.length)) {
                summary = wikiText;
                summarySource = 'wikipedia';
            } else if (voyageText && (!descText || voyageText.length > descText.length)) {
                summary = voyageText;
                summarySource = 'wikivoyage';
            } else if (descText) {
                summary = descText;
            }
            const pickRule = p.listed ? 'place:voyage-listing' : p.f.heritage?.includes('Q9259') ? 'place:unesco' : 'place:wikidata-nearby';

            activities.push({
                id: pid, qid: p.f.qid, dest: id,
                cats: [...new Set(cats)],
                dur,
                setting,
                priority,
                ...(booking ? { booking } : {}),
                ...(suit ? { suitability: suit } : {}),
                ...(suitabilityNotes.length ? { suitabilityNotes } : {}),
                ...(trail ? { trail } : {}),
                ...(priority === 'hidden-gem' ? { gemReason: `A designated heritage site with articles in only ${p.f.wikipedias} Wikipedia language${p.f.wikipedias === 1 ? '' : 's'}.` } : {}),
                ...(summary ? { summary } : { summary: `A ${p.cls.dur.replace('-', ' ')} in ${x.f.en || x.d.title}.`, summaryBy: 'rule' }),
                ...(summarySource ? { summarySource } : {}),
                ...(summarySource === 'wikivoyage' && x.f.wikivoyage ? { voyagePage: x.f.wikivoyage } : {}),
                name: p.f.en,
                basis: 'rule',
                rules: { duration: durRule, priority: priorityRule, pick: pickRule },
                score: p.score,
            });
            report.push({ rule: pickRule, qid: p.f.qid, dest: x.f.qid, kept: true, score: p.score, priority });
        });

        for (const l of extras) {
            const cls = LISTING_FALLBACK_CLASS[l.type] || LISTING_FALLBACK_CLASS.see;
            const pid = idFor(l.name);
            const priority = (l.type === 'eat' || l.type === 'buy') && places.length < 4 ? 'highlight' : 'standard';
            const priorityRule = priority === 'highlight' ? 'priority:top-6' : 'priority:rest';
            const suitabilityNotes = l.price ? [`Wikivoyage price note: ${cleanSummary(l.price, 120)}`] : [];
            const srcTag = l.placeSource || 'wikivoyage';
            activities.push({
                id: pid, qid: null, dest: id,
                cats: [cls.cat],
                dur: [...DURATIONS[cls.dur]],
                setting: cls.setting,
                priority,
                summary: cleanSummary(l.content) || `${cap(l.name)} in ${x.f.en || x.d.title}.`,
                summarySource: srcTag,
                ...(l.placeSource ? { placeSource: l.placeSource } : {}),
                ...(l.wheelchair ? { suitability: { wheelchair: l.wheelchair, stroller: 'unknown' } } : {}),
                voyagePage: x.f.wikivoyage || null,
                lat: l.lat,
                lon: l.lon,
                ...(l.url ? { website: l.url } : {}),
                ...(suitabilityNotes.length ? { suitabilityNotes } : {}),
                name: cap(l.name),
                basis: 'rule',
                rules: { duration: `duration:${cls.dur}`, priority: priorityRule, pick: l.placeSource === 'geoapify' ? 'place:geoapify' : 'place:voyage-unlinked' },
                score: null,
            });
            report.push({ rule: l.placeSource === 'geoapify' ? 'place:geoapify' : 'place:voyage-unlinked', title: l.name, dest: x.f.qid, kept: true, priority });
        }

        for (const item of natExtras) {
            const pid = idFor(item.name);
            const isHiking = item.kind === 'hiking' || item.kind === 'peak';
            const cats = item.kind === 'waterfall' ? ['nature', 'photography'] : isHiking ? ['hiking-adventure', 'nature'] : ['nature', 'hiking-adventure'];
            const trail = item.trail || parseOsmTrail(item.trailTags);
            const tDur = isHiking ? trailDuration(trail) : null;
            const dur = tDur || [...DURATIONS[item.kind === 'waterfall' ? 'viewpoint' : 'nature']];
            const durRule = tDur ? 'duration:trail-naismith' : `duration:${item.kind === 'waterfall' ? 'viewpoint' : 'nature'}`;
            const pickRule = item.kind === 'hiking' ? 'place:osm-trail' : 'place:osm-nature';
            const destLabel = x.f.en || x.d.title;
            const parts = [
                trail?.distanceKm ? `${trail.distanceKm} km` : null,
                trail?.ascentM !== undefined && trail?.ascentM !== null ? `+${trail.ascentM} m ascent` : null,
                trail?.elevationM !== undefined && trail?.elevationM !== null ? `${trail.elevationM} m` : null,
                trail?.routeType ? trail.routeType : null,
                trail?.difficulty ? trail.difficulty : null,
            ].filter(Boolean);
            const noun = item.kind === 'hiking'
                ? 'Marked hiking route'
                : item.kind === 'national_park'
                    ? 'National park'
                    : item.kind === 'nature_reserve'
                        ? 'Nature reserve'
                        : item.kind === 'waterfall'
                            ? 'Waterfall'
                            : 'Mountain peak';
            const summary = `${noun} near ${destLabel}${parts.length ? ` (${parts.join(', ')})` : ''}, mapped on OpenStreetMap.`;
            activities.push({
                id: pid,
                qid: null,
                dest: id,
                cats,
                dur,
                setting: 'outdoor',
                priority: 'standard',
                ...(trail ? { trail } : {}),
                summary,
                summarySource: 'osm',
                placeSource: 'osm',
                osmRef: item.ref,
                lat: item.lat,
                lon: item.lon,
                ...(item.site ? { website: item.site } : {}),
                name: cap(item.name),
                basis: 'rule',
                rules: { duration: durRule, priority: 'priority:rest', pick: pickRule },
                score: null,
            });
            report.push({ rule: pickRule, title: item.name, dest: x.f.qid, kept: true, priority: 'standard' });
        }
    }

    return { curated: { destinations: curatedDests, activities, variants: [], experiences: [], events: [], seasons: [] }, report };
}

/**
 * The Wikidata snapshot buildPack reads, from entityFacts and Commons image details
 * (`images[file] = { artist, license, ratio }`). `local` goes in the column named by `localLabel`.
 */
export function snapshotRows(factsList, { images = {}, localLabel = 'local', retrieved, heritageLabels = {} }) {
    const fields = ['qid', 'rev', 'en', localLabel, 'desc', 'lat', 'lon', 'web', 'heritage', 'wikivoyage', 'wikipedia', 'image', 'artist', 'license', 'ratio'];
    const rows = [...factsList].sort((a, b) => (a.qid < b.qid ? -1 : 1)).map(f => {
        const img = f.image ? images[f.image] : null;
        return [f.qid, f.rev, f.en, f.local, f.desc, f.lat, f.lon, f.web, f.heritage.filter(h => heritageLabels[h]).join(' ') || null,
            f.wikivoyage, f.wikipedia, img ? f.image : null, img?.artist ?? null, img?.license ?? null, img?.ratio ?? null];
    });
    return { retrieved, fields, heritageLabels, rows };
}

/**
 * Monthly climate normals from Open-Meteo's daily archive (1991-2020): mean daily max and min (°C, 1 decimal), mean
 * monthly precipitation (mm, whole), mean days with at least 1 mm (1 decimal) and mean daylight hours (1 decimal).
 */
export function climateNormals(daily) {
    const sums = Array.from({ length: 12 }, () => ({ tmax: 0, tmin: 0, n: 0, precip: 0, wet: 0, daylight: 0, years: new Set() }));
    const t = daily?.time || [];
    for (let i = 0; i < t.length; i++) {
        const m = Number(String(t[i]).slice(5, 7)) - 1;
        const s = sums[m];
        if (!s) continue;
        const tmax = daily.temperature_2m_max?.[i];
        const tmin = daily.temperature_2m_min?.[i];
        const p = daily.precipitation_sum?.[i];
        const dl = daily.daylight_duration?.[i];
        if (![tmax, tmin, p, dl].every(Number.isFinite)) continue;
        s.tmax += tmax; s.tmin += tmin; s.precip += p; s.daylight += dl; s.n++;
        if (p >= 1) s.wet++;
        s.years.add(String(t[i]).slice(0, 4));
    }
    if (sums.some(s => s.n === 0)) return null;
    const r1 = (v) => Math.round(v * 10) / 10;
    return sums.map(s => [r1(s.tmax / s.n), r1(s.tmin / s.n), Math.round(s.precip / s.years.size), r1(s.wet / s.years.size), r1(s.daylight / s.n / 3600)]);
}
