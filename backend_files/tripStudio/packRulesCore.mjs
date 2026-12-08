/**
 * The in-app pack builder's rules (WG-29, decision D-34): from what the open sources say about a country or a region,
 * which destinations and places go into a draft pack, and the estimates they get. Pure and deterministic: no network,
 * no clock. Every value it makes carries the id of the rule that made it, so the app can say "Estimated by rule" and
 * the admin can see why a place is in. Facts no source gives (prices, crowds, festival dates) are never made up.
 *
 * Inputs come from packSources.js:
 *   - Wikivoyage wikitext: the country or region article ("Cities", "Other destinations") and each destination's article
 *     ("See" and "Do" listings that carry a Wikidata id), parsed by readVoyageDestinations / readVoyageListings;
 *   - Wikidata entities (labels, descriptions, classes, coordinates, population, website, image, heritage, sitelinks),
 *     reduced by entityFacts;
 *   - OpenStreetMap tags by Wikidata id (website, opening_hours), for the notability score.
 */

export const RULES_VERSION = 1;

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
        country: firstValue(entity, 'P17')?.id || null,
        population: population.length ? Math.max(...population) : null,
        image: typeof firstValue(entity, 'P18') === 'string' ? firstValue(entity, 'P18') : null,
        wikivoyage: sitelinks.enwikivoyage?.title || null,
        wikipedia: sitelinks.enwiki?.title || null,
        // Language editions of Wikipedia that have an article: the plainest open measure of how well known a place is.
        wikipedias: Object.keys(sitelinks).filter(k => /^[a-z_]+wiki$/.test(k) && !['commonswiki', 'specieswiki', 'metawiki', 'wikidatawiki', 'mediawikiwiki', 'sourceswiki'].includes(k)).length,
    };
}

/* ------------------------------------------------------------------ classes, categories and estimates */

/**
 * Wikidata classes (P31) the builder takes as places to visit, with the Studio category, setting and duration rule
 * each gives. An item none of whose classes is here is left out. Durations are minutes { min, typical, max }.
 */
export const PLACE_CLASSES = Object.freeze({
    Q33506: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // museum
    Q207694: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // art museum
    Q1007870: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // art gallery
    Q588140: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // science museum
    Q17431399: { cat: 'museums-art', setting: 'indoor', dur: 'museum' }, // national museum
    Q23413: { cat: 'culture-history', setting: 'mixed', dur: 'castle' }, // castle
    Q57821: { cat: 'culture-history', setting: 'outdoor', dur: 'castle' }, // fortification
    Q16560: { cat: 'architecture', setting: 'mixed', dur: 'palace' }, // palace
    Q839954: { cat: 'culture-history', setting: 'outdoor', dur: 'site' }, // archaeological site
    Q109607: { cat: 'culture-history', setting: 'outdoor', dur: 'site' }, // ruins
    Q4989906: { cat: 'culture-history', setting: 'outdoor', dur: 'monument' }, // monument
    Q2977: { cat: 'religious', setting: 'indoor', dur: 'church' }, // cathedral
    Q16970: { cat: 'religious', setting: 'indoor', dur: 'church' }, // church building
    Q120560: { cat: 'religious', setting: 'indoor', dur: 'church' }, // basilica
    Q44613: { cat: 'religious', setting: 'mixed', dur: 'site' }, // monastery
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
    Q8502: { cat: 'hiking-adventure', setting: 'outdoor', dur: 'nature' }, // mountain
    Q40080: { cat: 'beaches', setting: 'outdoor', dur: 'beach' }, // beach
    Q6017969: { cat: 'photography', setting: 'outdoor', dur: 'viewpoint' }, // scenic viewpoint
    Q43501: { cat: 'family', setting: 'outdoor', dur: 'zoo' }, // zoo
    Q2281788: { cat: 'family', setting: 'indoor', dur: 'museum' }, // public aquarium
    Q194195: { cat: 'theme-parks', setting: 'outdoor', dur: 'theme-park' }, // amusement park
    Q174782: { cat: 'architecture', setting: 'outdoor', dur: 'monument' }, // square
    Q12518: { cat: 'architecture', setting: 'mixed', dur: 'monument' }, // tower
    Q12280: { cat: 'architecture', setting: 'outdoor', dur: 'monument' }, // bridge
    Q37654: { cat: 'food-markets', setting: 'mixed', dur: 'market' }, // market
});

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
 * an official website (8), opening hours in OpenStreetMap (5), an image (5), a Wikidata description (7).
 */
export function notability(f, { listed = false, osm = null } = {}) {
    let score = Math.min(50, Math.round(18 * Math.log10((f.wikipedias || 0) + 1) * 10) / 10);
    if (listed) score += 15;
    if (f.heritage?.length) score += 10;
    if (f.web || osm?.website) score += 8;
    if (osm?.opening_hours) score += 5;
    if (f.image) score += 5;
    if (f.desc) score += 7;
    return Math.round(Math.min(100, score) * 10) / 10;
}

const classOf = (f) => f.classes.map(c => PLACE_CLASSES[c]).find(Boolean) || null;
const slug = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'place';
const cap = (s) => String(s || '').replace(/^(\p{Ll})/u, c => c.toUpperCase());

/** Rule limits, kept together so the review screen can show them. */
export const LIMITS = Object.freeze({
    destinations: 12,
    placesPerDestination: 10,
    placeRadiusKm: 8,
    minWikipedias: 2,
    dayTripKm: [20, 90],
    iconicMinWikipedias: 20,
    gemMaxWikipedias: 6,
});

/**
 * Picks destinations and places and makes the curated overlay buildPack takes, from what the fetchers gathered.
 *
 * @param {object} input
 * @param {{ title: string, qid: string|null, list: 'cities'|'other'|'population' }[]} input.destinations  in source order
 * @param {Record<string, object>} input.facts      entityFacts by QID (destinations and candidate places)
 * @param {Record<string, string[]>} input.candidates  candidate place QIDs by destination QID (listings first)
 * @param {Record<string, Set<string>|string[]>} [input.listed]  QIDs listed by the destination's Wikivoyage article
 * @param {Record<string, object>} [input.osm]      OpenStreetMap tags by QID
 * @param {Record<string, string>} input.countryOf  ISO code by Wikidata country QID (the countries the pack covers)
 * @param {Record<string, string>} input.timezones  IANA zone by ISO country code
 * @returns {{ curated: object, report: object[] }} curated for buildPack; report = one line per decision
 */
export function applyRules({ destinations, facts, candidates, listed = {}, osm = {}, countryOf, timezones }) {
    const report = [];
    const usedIds = new Set();
    const idFor = (base) => {
        let id = slug(base);
        for (let n = 2; usedIds.has(id); n++) id = `${slug(base)}-${n}`;
        usedIds.add(id);
        return id;
    };

    // --- Destinations: in the source's order, inside the pack's countries, with coordinates.
    const dests = [];
    for (const d of destinations) {
        const f = d.qid && facts[d.qid];
        if (!f) { report.push({ rule: 'dest:unresolved', title: d.title, kept: false }); continue; }
        const code = countryOf[f.country];
        if (!code) { report.push({ rule: 'dest:outside-pack', qid: f.qid, title: d.title, kept: false }); continue; }
        if (f.lat === null) { report.push({ rule: 'dest:no-coordinates', qid: f.qid, title: d.title, kept: false }); continue; }
        if (dests.some(x => x.f.qid === f.qid)) continue;
        if (dests.length >= LIMITS.destinations) { report.push({ rule: 'dest:limit', qid: f.qid, title: d.title, kept: false }); continue; }
        dests.push({ d, f, code });
    }

    // --- Places per destination: a known class, close enough, known enough; ranked by notability.
    const takenPlaces = new Set();
    const placesByDest = new Map();
    for (const { f: df } of dests) {
        const listedSet = new Set(listed[df.qid] || []);
        const ranked = [];
        for (const qid of candidates[df.qid] || []) {
            const f = facts[qid];
            if (!f || takenPlaces.has(qid) || qid === df.qid) continue;
            const cls = classOf(f);
            const isListed = listedSet.has(qid);
            if (!cls) { report.push({ rule: 'place:class-unknown', qid, dest: df.qid, kept: false }); continue; }
            if (f.lat === null || kmBetween(df, f) > LIMITS.placeRadiusKm) { report.push({ rule: 'place:too-far', qid, dest: df.qid, kept: false }); continue; }
            if (!isListed && f.wikipedias < LIMITS.minWikipedias) { report.push({ rule: 'place:little-known', qid, dest: df.qid, kept: false }); continue; }
            if (!f.en) continue;
            ranked.push({ f, cls, listed: isListed, score: notability(f, { listed: isListed, osm: osm[qid] }) });
        }
        ranked.sort((a, b) => (b.score - a.score) || (b.f.wikipedias - a.f.wikipedias) || (a.f.qid < b.f.qid ? -1 : 1));
        const kept = ranked.slice(0, LIMITS.placesPerDestination);
        for (const p of ranked.slice(LIMITS.placesPerDestination)) report.push({ rule: 'place:limit', qid: p.f.qid, dest: df.qid, kept: false });
        for (const p of kept) takenPlaces.add(p.f.qid);
        placesByDest.set(df.qid, kept);
    }

    const keptDests = dests.filter(x => (placesByDest.get(x.f.qid) || []).length > 0);
    for (const x of dests) if (!keptDests.includes(x)) report.push({ rule: 'dest:no-places', qid: x.f.qid, title: x.d.title, kept: false });

    const destIdOf = new Map();
    for (const x of keptDests) destIdOf.set(x.f.qid, idFor(x.f.en || x.d.title));

    // --- Day trips: a destination within 20-90 km of a larger one (more places) can be visited from it.
    const dayTripFrom = new Map();
    for (const a of keptDests) {
        const from = keptDests
            .filter(b => b !== a && (placesByDest.get(b.f.qid).length > placesByDest.get(a.f.qid).length || (placesByDest.get(b.f.qid).length === placesByDest.get(a.f.qid).length && b.d.list === 'cities' && a.d.list !== 'cities')))
            .map(b => ({ b, km: kmBetween(a.f, b.f) }))
            .filter(({ km }) => km >= LIMITS.dayTripKm[0] && km <= LIMITS.dayTripKm[1])
            .sort((p, q) => p.km - q.km)
            .slice(0, 3)
            .map(({ b }) => destIdOf.get(b.f.qid));
        dayTripFrom.set(a.f.qid, from);
    }

    const curatedDests = [];
    const activities = [];
    for (const x of keptDests) {
        const places = placesByDest.get(x.f.qid);
        const n = places.length;
        // Nights: one per four places to see, between one and four; a short stop from a nearby base needs none.
        const typical = Math.max(1, Math.min(4, Math.round(n / 4)));
        const trips = dayTripFrom.get(x.f.qid);
        // Within reach of a larger destination: a day trip from there, or also a base of its own when it has enough to see.
        const kind = !trips.length ? 'base' : x.d.list === 'other' && n < 4 ? 'daytrip' : 'both';
        const nights = kind === 'daytrip' ? [0, 0, 1] : [Math.max(kind === 'both' ? 0 : 1, typical - 1), typical, typical + 1];
        const catCount = new Map();
        for (const p of places) catCount.set(p.cls.cat, (catCount.get(p.cls.cat) || 0) + 1);
        const tags = [...catCount.entries()].sort((a, b) => (b[1] - a[1]) || (a[0] < b[0] ? -1 : 1)).slice(0, 4).map(([c]) => c);
        const id = destIdOf.get(x.f.qid);
        curatedDests.push({
            id, qid: x.f.qid, region: null, kind, countryCode: x.code, timezone: timezones[x.code],
            nights, tags, dayTripFrom: trips,
            ...(x.f.desc ? { summary: cap(x.f.desc) } : { summary: `A destination with ${n} sights picked by the pack rules.`, summaryBy: 'rule' }),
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
            activities.push({
                id: pid, qid: p.f.qid, dest: id,
                cats: [...new Set(cats)],
                dur: [...DURATIONS[p.cls.dur]],
                setting: p.cls.setting,
                priority,
                ...(priority === 'hidden-gem' ? { gemReason: `A designated heritage site with articles in only ${p.f.wikipedias} Wikipedia language${p.f.wikipedias === 1 ? '' : 's'}.` } : {}),
                ...(p.f.desc ? { summary: cap(p.f.desc) } : { summary: `A ${p.cls.dur.replace('-', ' ')} in ${x.f.en || x.d.title}.`, summaryBy: 'rule' }),
                name: p.f.en,
                basis: 'rule',
                rules: { duration: `duration:${p.cls.dur}`, priority: priorityRule, pick: p.listed ? 'place:voyage-listing' : 'place:wikidata-nearby' },
                score: p.score,
            });
            report.push({ rule: p.listed ? 'place:voyage-listing' : 'place:wikidata-nearby', qid: p.f.qid, dest: x.f.qid, kept: true, score: p.score, priority });
        });
    }

    return { curated: { destinations: curatedDests, activities, variants: [], experiences: [], events: [] }, report };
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
