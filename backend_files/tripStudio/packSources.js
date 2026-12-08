'use strict';
// The in-app pack builder's source fetchers (WG-29, decision D-34). They read Wikivoyage, Wikidata, Wikimedia Commons,
// OpenStreetMap (Overpass) and Open-Meteo, only when an admin starts a build, and hand what they read to the rules
// (packRulesCore.mjs) and the builder (packBuildCore.mjs). Nothing here is cached in memory between builds: the build
// job keeps the answers with its draft, so a rebuild of the rules needs no new fetch.
//
// Fair use: one request at a time per host, a pause between requests (Wikimedia and Overpass ask for it), a User-Agent
// that names the app, and Open-Meteo's archive limit respected (a 429 is reported, never retried in a loop).

const rulesCore = import('./packRulesCore.mjs');
const USER_AGENT_FOR_PACKS = 'WanderGrid/1.x pack builder (self-hosted travel planner; +https://github.com/SamerBerjawi/WanderGrid)';

const WIKIVOYAGE = 'https://en.wikivoyage.org/w/api.php';
const WIKIDATA = 'https://www.wikidata.org/w/api.php';
const SPARQL = 'https://query.wikidata.org/sparql';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const OPEN_METEO_ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
const OVERPASS_MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
const MIRROR_COOLDOWN_MS = 120_000;

const TIMEOUT_MS = 30_000;
const GAP_MS = { 'en.wikivoyage.org': 200, 'www.wikidata.org': 200, 'query.wikidata.org': 1000, 'commons.wikimedia.org': 200, 'archive-api.open-meteo.com': 15_000, 'overpass-api.de': 2000, 'overpass.kumi.systems': 2000 };

class SourceError extends Error {
    constructor(message, { status = null, host = null } = {}) { super(message); this.status = status; this.host = host; }
}

const chunk = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
const stripHtml = (s) => String(s || '').replace(/<[^>]*>/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * @param {{ fetchImpl?: typeof fetch, sleep?: (ms: number) => Promise<void>, now?: () => number }} [deps]
 */
const createPackSources = ({ fetchImpl = (...a) => globalThis.fetch(...a), sleep = (ms) => new Promise(r => setTimeout(r, ms)), now = () => Date.now() } = {}) => {
    const lastCall = new Map();
    const mirrorDownUntil = new Map();
    let requests = 0;

    /** One GET, paced per host. Throws SourceError on a network failure or a non-2xx answer. */
    const getJson = async (url, { signal } = {}) => {
        const host = new URL(url).host;
        const last = lastCall.get(host);
        const wait = last === undefined ? 0 : last + (GAP_MS[host] || 200) - now();
        if (wait > 0) await sleep(wait);
        lastCall.set(host, now());
        if (signal?.aborted) throw new SourceError('cancelled', { host });
        requests++;
        let res;
        try {
            res = await fetchImpl(url, {
                headers: { accept: 'application/json', 'User-Agent': USER_AGENT_FOR_PACKS },
                signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS),
            });
        } catch (err) {
            throw new SourceError(signal?.aborted ? 'cancelled' : `${host} could not be reached`, { host });
        }
        if (!res.ok) throw new SourceError(`${host} answered ${res.status}`, { status: res.status, host });
        try { return await res.json(); } catch { throw new SourceError(`${host} sent an unreadable answer`, { host }); }
    };

    /** A Wikivoyage page's wikitext, or null when there is no such page. */
    const voyageWikitext = async (title, opts) => {
        const url = `${WIKIVOYAGE}?action=parse&format=json&formatversion=2&prop=wikitext&redirects=1&page=${encodeURIComponent(title)}`;
        const data = await getJson(url, opts);
        if (data?.error) return null;
        return typeof data?.parse?.wikitext === 'string' ? { title: data.parse.title || title, wikitext: data.parse.wikitext } : null;
    };

    /** Wikidata entities by id, or by English Wikivoyage title (`site: 'enwikivoyage'`), 50 per request. */
    const entities = async ({ ids = [], titles = [], languages = ['en'] }, opts) => {
        const out = {};
        const props = 'labels|descriptions|claims|sitelinks|info';
        const lang = [...new Set(languages.filter(Boolean))].join('|');
        for (const part of chunk([...new Set(ids)], 50)) {
            const data = await getJson(`${WIKIDATA}?action=wbgetentities&format=json&props=${props}&languages=${encodeURIComponent(lang)}&ids=${part.join('|')}`, opts);
            for (const e of Object.values(data?.entities || {})) if (e && !e.missing && e.id) out[e.id] = e;
        }
        const byTitle = {};
        for (const part of chunk([...new Set(titles)], 50)) {
            const data = await getJson(`${WIKIDATA}?action=wbgetentities&format=json&props=${props}&languages=${encodeURIComponent(lang)}&sites=enwikivoyage&normalize=1&titles=${part.map(encodeURIComponent).join('|')}`, opts);
            for (const e of Object.values(data?.entities || {})) {
                if (!e || e.missing !== undefined || !e.id) continue;
                out[e.id] = e;
                const t = e.sitelinks?.enwikivoyage?.title;
                if (t) byTitle[t] = e.id;
            }
        }
        return { entities: out, byTitle };
    };

    const sparql = async (query, opts) => {
        const data = await getJson(`${SPARQL}?format=json&query=${encodeURIComponent(query)}`, opts);
        return data?.results?.bindings || [];
    };
    const qidOf = (uri) => String(uri || '').split('/').pop();

    /** Countries by ISO code: Wikidata id, English Wikivoyage title and main language code. */
    const countries = async (codes, opts) => {
        const list = codes.filter(c => /^[A-Z]{2}$/.test(c)).map(c => `"${c}"`).join(' ');
        if (!list) return {};
        const rows = await sparql(`SELECT ?c ?code ?voyage ?lang WHERE { VALUES ?code { ${list} } ?c wdt:P297 ?code. OPTIONAL { ?voyage schema:about ?c; schema:isPartOf <https://en.wikivoyage.org/>. } OPTIONAL { ?c wdt:P37 ?l. ?l wdt:P218 ?lang. } }`, opts);
        const out = {};
        for (const r of rows) {
            const code = r.code?.value;
            if (!code) continue;
            const cur = out[code] || { code, qid: qidOf(r.c?.value), voyageTitle: null, languages: [] };
            if (r.voyage?.value && !cur.voyageTitle) cur.voyageTitle = decodeURIComponent(r.voyage.value.split('/wiki/').pop()).replace(/_/g, ' ');
            if (r.lang?.value && !cur.languages.includes(r.lang.value)) cur.languages.push(r.lang.value);
            out[code] = cur;
        }
        for (const c of Object.values(out)) c.languages.sort();
        return out;
    };

    /** Largest towns of a country by population (the fallback when Wikivoyage lists none). */
    const populousTowns = async (countryQid, limit, opts) => {
        const rows = await sparql(`SELECT ?item (MAX(?pop) AS ?p) WHERE { ?item wdt:P17 wd:${countryQid}; wdt:P31/wdt:P279* wd:Q515; wdt:P1082 ?pop. } GROUP BY ?item ORDER BY DESC(?p) LIMIT ${Number(limit) || 10}`, opts);
        return rows.map(r => qidOf(r.item?.value)).filter(q => /^Q\d+$/.test(q));
    };

    /** Wikidata items with coordinates within `km` of a point and at least two sitelinks, best known first. */
    const nearby = async (lat, lon, km, opts) => {
        const rows = await sparql(`SELECT ?item ?links WHERE { SERVICE wikibase:around { ?item wdt:P625 ?loc. bd:serviceParam wikibase:center "Point(${lon} ${lat})"^^geo:wktLiteral; wikibase:radius "${km}". } ?item wikibase:sitelinks ?links. FILTER(?links >= 2) } ORDER BY DESC(?links) LIMIT 150`, opts);
        return rows.map(r => qidOf(r.item?.value)).filter(q => /^Q\d+$/.test(q));
    };

    /** Commons details for image files: author, licence and width/height ratio. */
    const images = async (files, opts) => {
        const out = {};
        for (const part of chunk([...new Set(files)], 40)) {
            const data = await getJson(`${COMMONS}?action=query&format=json&formatversion=2&prop=imageinfo&iiprop=extmetadata|size&titles=${part.map(f => encodeURIComponent(`File:${f}`)).join('|')}`, opts);
            for (const page of data?.query?.pages || []) {
                const info = page?.imageinfo?.[0];
                if (!info) continue;
                const file = String(page.title || '').replace(/^File:/, '');
                const meta = info.extmetadata || {};
                out[file] = {
                    artist: stripHtml(meta.Artist?.value) || null,
                    license: stripHtml(meta.LicenseShortName?.value) || null,
                    ratio: info.width && info.height ? Math.round((info.width / info.height) * 100) / 100 : null,
                };
            }
        }
        return out;
    };

    /**
     * OpenStreetMap tags (opening_hours, website) of features that carry one of these Wikidata ids, inside a box.
     * Tries each Overpass mirror; a mirror that failed is skipped for two minutes.
     */
    const osmTags = async (qids, box, opts) => {
        const out = {};
        for (const part of chunk([...new Set(qids)], 60)) {
            const q = `[out:json][timeout:25];nwr["wikidata"~"^(${part.join('|')})$"](${box.south},${box.west},${box.north},${box.east});out tags;`;
            let data = null;
            let last = null;
            for (const mirror of OVERPASS_MIRRORS) {
                if ((mirrorDownUntil.get(mirror) || 0) > now()) continue;
                try {
                    data = await getJson(`${mirror}?data=${encodeURIComponent(q)}`, opts);
                    break;
                } catch (err) {
                    if (err.message === 'cancelled') throw err;
                    last = err;
                    mirrorDownUntil.set(mirror, now() + MIRROR_COOLDOWN_MS);
                }
            }
            if (!data) throw last || new SourceError('OpenStreetMap could not be reached', { host: 'overpass' });
            for (const el of data.elements || []) {
                const t = el.tags || {};
                if (!t.wikidata || out[t.wikidata]) continue;
                out[t.wikidata] = { ref: `${el.type}/${el.id}`, ...(t.opening_hours ? { opening_hours: t.opening_hours } : {}), ...(t.website ? { website: t.website } : {}) };
            }
        }
        return out;
    };

    /** Monthly normals 1991-2020 at a point, with the grid point Open-Meteo used. 429 = limit reached (thrown). */
    const climate = async (lat, lon, opts) => {
        const c = await rulesCore;
        const url = `${OPEN_METEO_ARCHIVE}?latitude=${lat}&longitude=${lon}&start_date=1991-01-01&end_date=2020-12-31&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,daylight_duration&timezone=UTC`;
        const data = await getJson(url, opts);
        const months = c.climateNormals(data?.daily);
        if (!months) return null;
        return { lat: data.latitude, lon: data.longitude, elev: Math.round(data.elevation ?? 0), months };
    };

    return { voyageWikitext, entities, countries, populousTowns, nearby, images, osmTags, climate, requests: () => requests };
};

/** A box around points, padded by `padKm`. */
const boxAround = (points, padKm = 10) => {
    const lats = points.map(p => p.lat);
    const lons = points.map(p => p.lon);
    const dLat = padKm / 111;
    const midLat = (Math.min(...lats) + Math.max(...lats)) / 2;
    const dLon = padKm / (111 * Math.max(0.1, Math.cos((midLat * Math.PI) / 180)));
    const r = (v) => Math.round(v * 1e4) / 1e4;
    return { south: r(Math.min(...lats) - dLat), west: r(Math.min(...lons) - dLon), north: r(Math.max(...lats) + dLat), east: r(Math.max(...lons) + dLon) };
};

/**
 * Gathers everything a draft pack needs for one scope and applies the rules. Long: run it from a job.
 *
 * @param {ReturnType<typeof createPackSources>} src
 * @param {{ voyageTitle?: string, countries: { code: string, timezone: string }[], localLang?: string }} scope
 *   voyageTitle: a Wikivoyage country or region article; defaults to the first country's own article.
 * @param {{ onProgress?: (step: string, done: number, total: number) => void, signal?: AbortSignal, climate?: Record<string, object> }} [opts]
 *   climate: normals already read (by destination QID), reused instead of asking Open-Meteo again.
 * @returns {Promise<{ scope: object, raw: object, curated: object, report: object[], wikidata: object, hours: object, climate: object, climateMissing: string[], warnings: string[] }>}
 */
async function gatherDraft(src, scope, { onProgress = () => {}, signal, climate: knownClimate = {} } = {}) {
    const rules = await rulesCore;
    const warnings = [];
    const opts = { signal };
    const codes = scope.countries.map(c => c.code);
    const timezones = Object.fromEntries(scope.countries.map(c => [c.code, c.timezone]));

    onProgress('countries', 0, 1);
    const countryInfo = await src.countries(codes, opts);
    const missing = codes.filter(c => !countryInfo[c]);
    if (missing.length) throw new SourceError(`Wikidata knows no country with the code ${missing.join(', ')}`);
    const countryOf = Object.fromEntries(Object.values(countryInfo).map(c => [c.qid, c.code]));
    // The local name column: the country's one official language; none for a country with several, or for a region.
    const localLang = scope.localLang || (scope.countries.length === 1 && countryInfo[codes[0]].languages.length === 1 ? countryInfo[codes[0]].languages[0] : null);
    const languages = ['en', ...(localLang ? [localLang] : [])];

    // 1. Destinations from the Wikivoyage article; the largest towns when it lists too few.
    onProgress('destinations', 0, 1);
    const voyageTitle = scope.voyageTitle || countryInfo[codes[0]].voyageTitle;
    const page = voyageTitle ? await src.voyageWikitext(voyageTitle, opts) : null;
    let destinations = page ? rules.readVoyageDestinations(page.wikitext) : [];
    if (!page) warnings.push(`Wikivoyage has no article "${voyageTitle || '(none)'}"`);
    if (destinations.length < 3) {
        warnings.push('Wikivoyage lists fewer than three destinations; the largest towns by population are used instead');
        const towns = [];
        for (const c of scope.countries) towns.push(...await src.populousTowns(countryInfo[c.code].qid, rules.LIMITS.destinations, opts));
        destinations = towns.map(qid => ({ title: qid, qid, list: 'population' }));
    }
    const { entities: destEntities, byTitle } = await src.entities({
        ids: destinations.filter(d => d.qid).map(d => d.qid),
        titles: destinations.filter(d => !d.qid).map(d => d.title),
        languages,
    }, opts);
    destinations = destinations.map(d => ({ ...d, qid: d.qid || byTitle[d.title] || null }));
    const facts = {};
    for (const e of Object.values(destEntities)) facts[e.id] = rules.entityFacts(e, localLang);

    // 2. Candidate places per destination: its Wikivoyage See/Do listings, then well-known Wikidata items nearby.
    const usable = destinations.filter(d => d.qid && facts[d.qid] && facts[d.qid].lat !== null && countryOf[facts[d.qid].country]).slice(0, rules.LIMITS.destinations + 4);
    const candidates = {};
    const listed = {};
    let i = 0;
    for (const d of usable) {
        onProgress('places', i++, usable.length);
        const f = facts[d.qid];
        const article = f.wikivoyage ? await src.voyageWikitext(f.wikivoyage, opts) : null;
        const listings = article ? rules.readVoyageListings(article.wikitext) : [];
        listed[d.qid] = listings.map(l => l.qid);
        const near = await src.nearby(f.lat, f.lon, rules.LIMITS.placeRadiusKm, opts);
        candidates[d.qid] = [...new Set([...listed[d.qid], ...near])];
    }
    const needed = [...new Set(Object.values(candidates).flat())].filter(q => !facts[q]);
    onProgress('facts', 0, needed.length);
    const { entities: placeEntities } = await src.entities({ ids: needed, languages }, opts);
    for (const e of Object.values(placeEntities)) facts[e.id] = rules.entityFacts(e, localLang);

    // 3. OpenStreetMap tags (hours, website) for the candidates that have a known class, per destination.
    const osm = {};
    i = 0;
    for (const d of usable) {
        onProgress('hours', i++, usable.length);
        const f = facts[d.qid];
        const known = candidates[d.qid].filter(q => facts[q] && facts[q].lat !== null && facts[q].classes.some(c => rules.PLACE_CLASSES[c]));
        if (!known.length) continue;
        try { Object.assign(osm, await src.osmTags(known, boxAround([f, ...known.map(q => facts[q])], 1), opts)); } catch (err) {
            if (err.message === 'cancelled') throw err;
            warnings.push(`OpenStreetMap could not be read for ${f.en || d.title}; opening hours are left out there`);
        }
    }

    // 4. The rules pick and estimate.
    const { curated, report } = rules.applyRules({ destinations, facts, candidates, listed, osm, countryOf, timezones });

    // 5. Images, heritage labels and climate for what was kept.
    const keptQids = [...curated.destinations.map(d => d.qid), ...curated.activities.map(a => a.qid)];
    const kept = keptQids.map(q => facts[q]);
    onProgress('images', 0, 1);
    const imageInfo = await src.images(kept.map(f => f.image).filter(Boolean), opts);
    const heritageIds = [...new Set(kept.flatMap(f => f.heritage))];
    const { entities: heritageEntities } = heritageIds.length ? await src.entities({ ids: heritageIds }, opts) : { entities: {} };
    const heritageLabels = Object.fromEntries(Object.values(heritageEntities).map(e => [e.id, e.labels?.en?.value]).filter(([, l]) => l));
    const retrieved = new Date().toISOString().slice(0, 10);
    const wikidata = rules.snapshotRows(kept, { images: imageInfo, localLabel: 'local', retrieved, heritageLabels });

    const climate = { period: '1991-2020', retrieved, destinations: {} };
    const climateMissing = [];
    const climateByQid = { ...knownClimate };
    i = 0;
    for (const d of curated.destinations) {
        onProgress('climate', i++, curated.destinations.length);
        if (!climateByQid[d.qid]) {
            try {
                const c = await src.climate(facts[d.qid].lat, facts[d.qid].lon, opts);
                if (c) climateByQid[d.qid] = { ...c, retrieved };
            } catch (err) {
                if (err.message === 'cancelled') throw err;
                climateMissing.push(d.qid);
                if (err.status === 429) { warnings.push('Open-Meteo\'s hourly limit was reached; the rest of the climate normals are fetched on the next build'); break; }
            }
        }
        if (climateByQid[d.qid]) climate.destinations[d.id] = climateByQid[d.qid];
    }
    for (const d of curated.destinations.slice(i)) if (!climateByQid[d.qid] && !climateMissing.includes(d.qid)) climateMissing.push(d.qid);

    const hours = { retrieved, hours: {} };
    for (const a of curated.activities) if (osm[a.qid]?.opening_hours) hours.hours[a.qid] = { osm: osm[a.qid].opening_hours, ref: osm[a.qid].ref };

    return {
        scope: { ...scope, voyageTitle: voyageTitle || null, localLang },
        raw: { destinations: usable, candidates, listed, osm, facts, countryOf, timezones },
        curated, report, wikidata, hours, climate, climateByQid, climateMissing, warnings,
    };
}

module.exports = { createPackSources, gatherDraft, boxAround, SourceError, USER_AGENT_FOR_PACKS, OVERPASS_MIRRORS };
