'use strict';
// The in-app pack builder's source fetchers (WG-29, decision D-34). They read Wikivoyage, Wikidata, Wikipedia,
// Wikimedia Commons, Wikimedia Pageviews, OpenStreetMap (QLever / Overpass), Nager.Date and Open-Meteo, only when an
// admin starts a build, and hand what they read to the rules (packRulesCore.mjs) and the builder (packBuildCore.mjs).
// Nothing here is cached in memory between builds: the build job keeps the answers with its draft, so a rebuild of
// the rules needs no new fetch.
//
// Fair use: one request at a time per host, a pause between requests (Wikimedia and Overpass ask for it), a User-Agent
// that names the app, bounded retries with Retry-After on transient errors, and Open-Meteo's archive limit respected
// (a 429 is reported, never retried in a loop).

const { createMirrors } = require('../overpassMirrors');
const COUNTRY_META = require('./countryMeta.json');

const rulesCore = import('./packRulesCore.mjs');
const tier2Core = import('./tier2Core.mjs');
const USER_AGENT_FOR_PACKS = 'WanderGrid/1.x pack builder (self-hosted travel planner; +https://github.com/SamerBerjawi/WanderGrid)';

const WIKIVOYAGE = 'https://en.wikivoyage.org/w/api.php';
const WIKIPEDIA = 'https://en.wikipedia.org/w/api.php';
const WIKIDATA = 'https://www.wikidata.org/w/api.php';
const SPARQL = 'https://query.wikidata.org/sparql';
const QLEVER_OSM = 'https://qlever.cs.uni-freiburg.de/api/osm-planet';
const QLEVER_WIKIDATA = 'https://qlever.cs.uni-freiburg.de/api/wikidata';
const COMMONS = 'https://commons.wikimedia.org/w/api.php';
const WIKIMEDIA_PV = 'https://wikimedia.org/api/rest_v1/metrics/pageviews/per-article/en.wikipedia/all-access/user';
const NAGER_HOLIDAYS = 'https://date.nager.at/api/v3/PublicHolidays';
const OPEN_METEO_ARCHIVE = 'https://archive-api.open-meteo.com/v1/archive';
const OVERPASS_MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];

const IMAGE_LICENSE_RE = /^(CC0|Public domain|CC BY(-SA)? \d\.\d( [a-z]{2})?)$/i;
const FREE_OF_CREDIT_RE = /^(CC0|Public domain)$/i;

const TIMEOUT_MS = 30_000;
const GAP_MS = {
    'en.wikivoyage.org': 200,
    'en.wikipedia.org': 200,
    'www.wikidata.org': 200,
    'query.wikidata.org': 1000,
    'qlever.cs.uni-freiburg.de': 500,
    'commons.wikimedia.org': 200,
    'wikimedia.org': 150,
    'date.nager.at': 300,
    'archive-api.open-meteo.com': 15_000,
    'overpass-api.de': 2000,
    'overpass.kumi.systems': 2000,
    'api.geoapify.com': 250,
};

class SourceError extends Error {
    constructor(message, { status = null, host = null, code = null, cause = null } = {}) {
        super(message, cause ? { cause } : undefined);
        this.name = 'SourceError';
        this.status = status;
        this.host = host;
        this.code = code;
    }
}

const chunk = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };
const stripHtml = (s) => String(s || '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;/g, "'")
    .replace(/&nbsp;|&lt;|&gt;/g, ' ')
    .replace(/[<>]|[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
const cleanArtist = (raw) => {
    const s = stripHtml(raw);
    if (!s) return null;
    if (s.length <= 300) return s;
    const cut = s.slice(0, 299);
    const space = cut.lastIndexOf(' ');
    const head = (space >= 150 ? cut.slice(0, space) : cut).trimEnd();
    return `${head || cut}…`;
};
const normName = (s) => String(s || '').normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const retryAfterMs = (res) => {
    const raw = res?.headers?.get?.('retry-after');
    if (raw == null || raw === '') return null;
    const secs = Number(raw);
    if (Number.isFinite(secs) && secs > 0) return Math.min(15_000, Math.max(1000, Math.round(secs * 1000)));
    return null;
};

const isUsableImage = (file, info) => Boolean(
    typeof file === 'string'
    && file.length > 0
    && file.length <= 300
    && !/[/\\]|\.\./.test(file)
    && !/[<>]|[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(file)
    && info
    && String(info.license || '').length <= 40
    && IMAGE_LICENSE_RE.test(info.license || '')
    && (info.artist || FREE_OF_CREDIT_RE.test(info.license || '')),
);

const extractOsmTags = (ref, t = {}) => ({
    ref,
    ...(t.opening_hours ? { opening_hours: t.opening_hours } : {}),
    ...(t.website ? { website: t.website } : {}),
    ...(t.wheelchair ? { wheelchair: t.wheelchair } : {}),
    ...(t.stroller ? { stroller: t.stroller } : {}),
    ...(t.fee ? { fee: t.fee } : {}),
    ...(t.reservation ? { reservation: t.reservation } : {}),
    ...(t.indoor ? { indoor: t.indoor } : {}),
    ...(t.seasonal ? { seasonal: t.seasonal } : {}),
    ...(t.sac_scale ? { sac_scale: t.sac_scale } : {}),
    ...(t.distance ? { distance: t.distance } : {}),
    ...(t.ascent ? { ascent: t.ascent } : {}),
    ...(t.ele ? { ele: t.ele } : {}),
    ...(t.roundtrip ? { roundtrip: t.roundtrip } : {}),
});
const osmSiteUrl = (v) => {
    if (typeof v !== 'string' || v.length > 2000) return null;
    try {
        const u = new URL(v.trim());
        const h = u.hostname.toLowerCase();
        if ((u.protocol !== 'https:' && u.protocol !== 'http:') || u.username || u.password || !h.includes('.') || h === 'localhost' || /^[\d.]+$/.test(h)) return null;
        return u.toString();
    } catch { return null; }
};

/**
 * @param {{ fetchImpl?: typeof fetch, sleep?: (ms: number) => Promise<void>, now?: () => number, overpassMirrors?: ReturnType<typeof createMirrors>, qleverMirrors?: ReturnType<typeof createMirrors>, climateBatchSize?: number }} [deps]
 */
const createPackSources = ({
    fetchImpl = (...a) => globalThis.fetch(...a),
    sleep = (ms) => new Promise(r => setTimeout(r, ms)),
    now = () => Date.now(),
    overpassMirrors = null,
    qleverMirrors = null,
    climateBatchSize = 4,
    geoapifyKey = '',
} = {}) => {
    const lastCall = new Map();
    const osmMirrors = overpassMirrors || createMirrors(OVERPASS_MIRRORS, { now });
    const qlMirrors = qleverMirrors || createMirrors([QLEVER_OSM], { now });
    let requests = 0;

    /** One paced HTTP request with bounded retry/backoff. Throws SourceError on failure or cancellation. */
    const getJson = async (url, { signal, method = 'GET', headers = {}, body, accept = 'application/json', retries = 2, retry429 = true } = {}) => {
        const host = new URL(url).host;
        for (let attempt = 0; attempt <= retries; attempt++) {
            const last = lastCall.get(host);
            const wait = last === undefined ? 0 : last + (GAP_MS[host] || 200) - now();
            if (wait > 0) await sleep(wait);
            lastCall.set(host, now());
            if (signal?.aborted) throw new SourceError('cancelled', { host, code: 'cancelled' });
            requests++;
            let res;
            try {
                res = await fetchImpl(url, {
                    method,
                    headers: { accept, 'User-Agent': USER_AGENT_FOR_PACKS, ...headers },
                    ...(body !== undefined ? { body } : {}),
                    signal: signal ? AbortSignal.any([signal, AbortSignal.timeout(TIMEOUT_MS)]) : AbortSignal.timeout(TIMEOUT_MS),
                });
            } catch (err) {
                if (signal?.aborted) throw new SourceError('cancelled', { host, code: 'cancelled', cause: err });
                const isTimeout = err?.name === 'TimeoutError' || err?.name === 'AbortError';
                const sourceErr = new SourceError(
                    isTimeout ? `${host} timed out after ${Math.round(TIMEOUT_MS / 1000)}s` : `${host} could not be reached`,
                    { host, code: isTimeout ? 'timeout' : 'network', cause: err },
                );
                if (attempt < retries) {
                    await sleep(Math.min(8000, 1000 * (2 ** attempt)));
                    if (signal?.aborted) throw new SourceError('cancelled', { host, code: 'cancelled', cause: err });
                    continue;
                }
                throw sourceErr;
            }
            if (!res.ok) {
                const retryable = [408, 500, 502, 503, 504].includes(res.status) || (res.status === 429 && retry429);
                if (retryable && attempt < retries) {
                    const delay = retryAfterMs(res) ?? Math.min(8000, 1000 * (2 ** attempt));
                    await sleep(delay);
                    if (signal?.aborted) throw new SourceError('cancelled', { host, code: 'cancelled' });
                    continue;
                }
                throw new SourceError(`${host} answered ${res.status}`, { status: res.status, host, code: `http_${res.status}` });
            }
            try {
                return await res.json();
            } catch (err) {
                throw new SourceError(`${host} sent an unreadable answer`, { host, code: 'parse', cause: err });
            }
        }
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

    /** Search Wikidata items by English (or specified) label via wbsearchentities. */
    const searchEntities = async (query, { language = 'en', limit = 8 } = {}, opts) => {
        const q = String(query || '').trim();
        if (q.length < 2) return [];
        const n = Math.min(20, Math.max(1, Number(limit) || 8));
        const lang = String(language || 'en').replace(/[^a-z-]/gi, '') || 'en';
        const url = `${WIKIDATA}?action=wbsearchentities&format=json&language=${encodeURIComponent(lang)}&uselang=${encodeURIComponent(lang)}&type=item&limit=${n}&search=${encodeURIComponent(q)}`;
        const data = await getJson(url, { ...opts, retries: 1 });
        return (data?.search || [])
            .filter(r => /^Q[1-9]\d*$/.test(r?.id || ''))
            .map(r => ({ qid: r.id, label: r.label || r.id, description: r.description || null }));
    };

    const sparql = async (query, opts) => {
        const data = await getJson(`${SPARQL}?format=json&query=${encodeURIComponent(query)}`, opts);
        return data?.results?.bindings || [];
    };
    const qidOf = (uri) => String(uri || '').split('/').pop();

    /** Countries by ISO code: Wikidata id, English Wikivoyage title and main language code. */
    const countries = async (codes, opts) => {
        const valid = codes.filter(c => /^[A-Z]{2}$/.test(c));
        const out = {};
        const unknown = [];
        for (const code of valid) {
            const meta = COUNTRY_META[code];
            if (meta) out[code] = { code, qid: meta.qid, voyageTitle: meta.voyageTitle, languages: [...meta.languages] };
            else unknown.push(code);
        }
        if (!unknown.length) return out;
        const list = unknown.map(c => `"${c}"`).join(' ');
        const rows = await sparql(`SELECT ?c ?code ?voyage ?lang WHERE { VALUES ?code { ${list} } ?c wdt:P297 ?code. OPTIONAL { ?voyage schema:about ?c; schema:isPartOf <https://en.wikivoyage.org/>. } OPTIONAL { ?c wdt:P37 ?l. ?l wdt:P218 ?lang. } }`, opts);
        for (const r of rows) {
            const code = r.code?.value;
            if (!code) continue;
            const cur = out[code] || { code, qid: qidOf(r.c?.value), voyageTitle: null, languages: [] };
            if (r.voyage?.value && !cur.voyageTitle) cur.voyageTitle = decodeURIComponent(r.voyage.value.split('/wiki/').pop()).replace(/_/g, ' ');
            if (r.lang?.value && !cur.languages.includes(r.lang.value)) cur.languages.push(r.lang.value);
            out[code] = cur;
        }
        for (const code of unknown) if (out[code]) out[code].languages.sort();
        return out;
    };

    /** Largest towns of a country by population (the fallback when Wikivoyage lists none). */
    const populousTowns = async (countryQid, limit, opts) => {
        const n = Number(limit) || 10;
        const bodyQuery = `SELECT ?item (MAX(?pop) AS ?p) WHERE { VALUES ?type { wd:Q515 wd:Q1549591 wd:Q3957 } ?item wdt:P17 wd:${countryQid}; wdt:P31 ?type; wdt:P1082 ?pop. } GROUP BY ?item ORDER BY DESC(?p) LIMIT ${n}`;
        try {
            const rows = await sparql(bodyQuery, opts);
            return rows.map(r => qidOf(r.item?.value)).filter(q => /^Q\d+$/.test(q));
        } catch (err) {
            if (err.message === 'cancelled' || opts?.signal?.aborted) throw err;
            const prefixed = `PREFIX wd: <http://www.wikidata.org/entity/>\nPREFIX wdt: <http://www.wikidata.org/prop/direct/>\n${bodyQuery}`;
            const data = await getJson(`${QLEVER_WIKIDATA}?query=${encodeURIComponent(prefixed)}`, { ...opts, accept: 'application/sparql-results+json', retries: 0 });
            const rows = data?.results?.bindings || [];
            return rows.map(r => qidOf(r.item?.value)).filter(q => /^Q\d+$/.test(q));
        }
    };

    const nearbyWikipedia = async (lat, lon, km, opts) => {
        const radiusM = Math.min(10000, Math.max(10, Math.round(km * 1000)));
        const url = `${WIKIPEDIA}?action=query&generator=geosearch&ggscoord=${lat}|${lon}&ggsradius=${radiusM}&ggslimit=200&prop=pageprops&ppprop=wikibase_item&format=json&formatversion=2`;
        const data = await getJson(url, opts);
        const qids = [];
        const seen = new Set();
        for (const page of data?.query?.pages || []) {
            const qid = page?.pageprops?.wikibase_item;
            if (/^Q\d+$/.test(String(qid || '')) && !seen.has(qid)) {
                seen.add(qid);
                qids.push(qid);
            }
        }
        return qids;
    };

    const nearbySparql = async (lat, lon, km, opts) => {
        const rows = await sparql(`SELECT ?item ?links WHERE { SERVICE wikibase:around { ?item wdt:P625 ?loc. bd:serviceParam wikibase:center "Point(${lon} ${lat})"^^geo:wktLiteral; wikibase:radius "${km}". } hint:Prior hint:runFirst true. ?item wikibase:sitelinks ?links. FILTER(?links >= 2) } ORDER BY DESC(?links) LIMIT 150`, { ...opts, retries: 1 });
        return rows.map(r => qidOf(r.item?.value)).filter(q => /^Q\d+$/.test(q));
    };

    /** Wikidata items near a point: fast English Wikipedia geosearch first, WDQS SPARQL fallback if empty or failing. */
    const nearby = async (lat, lon, km, opts) => {
        try {
            const qids = await nearbyWikipedia(lat, lon, km, opts);
            if (qids.length) return qids;
        } catch (err) {
            if (err.message === 'cancelled' || opts?.signal?.aborted) throw err;
        }
        return nearbySparql(lat, lon, km, opts);
    };

    /** Batched English Wikipedia lead extracts (2 sentences) and pageimage filenames, 20 titles per request. */
    const wikipediaEnrich = async (titles, opts) => {
        const out = {};
        const unique = [...new Set((titles || []).filter(Boolean))];
        for (const part of chunk(unique, 20)) {
            const url = `${WIKIPEDIA}?action=query&prop=extracts|pageimages&exintro=1&explaintext=1&exsentences=2&exlimit=20&piprop=name&pilimit=20&redirects=1&format=json&formatversion=2&titles=${part.map(encodeURIComponent).join('|')}`;
            const data = await getJson(url, { ...opts, retries: 1 });
            const normMap = new Map((data?.query?.normalized || []).map(x => [x.from, x.to]));
            const redirMap = new Map((data?.query?.redirects || []).map(x => [x.from, x.to]));
            const byPageTitle = new Map((data?.query?.pages || []).map(p => [p.title, p]));
            for (const reqTitle of part) {
                let resolved = normMap.get(reqTitle) || reqTitle;
                resolved = redirMap.get(resolved) || resolved;
                const page = byPageTitle.get(resolved);
                if (!page || page.missing) continue;
                out[reqTitle] = {
                    extract: typeof page.extract === 'string' && page.extract.trim() ? page.extract.trim() : null,
                    pageimage: typeof page.pageimage === 'string' && page.pageimage ? page.pageimage : null,
                };
            }
        }
        return out;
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
                    artist: cleanArtist(meta.Artist?.value),
                    license: stripHtml(meta.LicenseShortName?.value) || null,
                    ratio: info.width && info.height ? Math.round((info.width / info.height) * 100) / 100 : null,
                };
            }
        }
        return out;
    };

    /** Picks the best freely licensed landscape photo from a Wikimedia Commons category (`P373`). */
    const commonsCategoryImage = async (category, opts) => {
        if (!category) return null;
        const url = `${COMMONS}?action=query&generator=categorymembers&gcmtitle=${encodeURIComponent(`Category:${category}`)}&gcmtype=file&gcmlimit=6&prop=imageinfo&iiprop=extmetadata|size&format=json&formatversion=2`;
        const data = await getJson(url, { ...opts, retries: 0 });
        const candidates = [];
        for (const page of data?.query?.pages || []) {
            const info = page?.imageinfo?.[0];
            if (!info) continue;
            const file = String(page.title || '').replace(/^File:/, '');
            const meta = info.extmetadata || {};
            const parsed = {
                file,
                artist: cleanArtist(meta.Artist?.value),
                license: stripHtml(meta.LicenseShortName?.value) || null,
                ratio: info.width && info.height ? Math.round((info.width / info.height) * 100) / 100 : null,
                width: info.width || 0,
                height: info.height || 0,
            };
            if (!isUsableImage(file, parsed)) continue;
            candidates.push(parsed);
        }
        if (!candidates.length) return null;
        candidates.sort((a, b) => {
            const al = a.width >= a.height ? 1 : 0;
            const bl = b.width >= b.height ? 1 : 0;
            if (al !== bl) return bl - al;
            return b.width - a.width;
        });
        const best = candidates[0];
        return { file: best.file, artist: best.artist, license: best.license, ratio: best.ratio };
    };

    /** Monthly human pageviews on English Wikipedia for `title` over `[from, to]` (`YYYYMMDD`). */
    const pageviews = async (title, { from, to }, opts) => {
        if (!title) return null;
        const article = encodeURIComponent(String(title).replace(/ /g, '_'));
        try {
            const data = await getJson(`${WIKIMEDIA_PV}/${article}/monthly/${from}/${to}`, { ...opts, retries: 0 });
            return Array.isArray(data?.items) ? data.items : null;
        } catch (err) {
            if (err.message === 'cancelled' || opts?.signal?.aborted) throw err;
            return null;
        }
    };

    /** National/regional public holidays for `countryCode` in `year` from Nager.Date. */
    const holidays = async (countryCode, year, opts) => {
        try {
            const data = await getJson(`${NAGER_HOLIDAYS}/${year}/${countryCode}`, { ...opts, retries: 1 });
            return Array.isArray(data) ? data : [];
        } catch (err) {
            if (err.message === 'cancelled' || opts?.signal?.aborted) throw err;
            return [];
        }
    };

    /** UNESCO World Heritage sites in `countryQid` via Wikidata CirrusSearch (`P1435=Q9259`). */
    const unescoSites = async (countryQid, opts) => {
        if (!/^Q\d+$/.test(String(countryQid || ''))) return [];
        const srsearch = `haswbstatement:P1435=Q9259 haswbstatement:P17=${countryQid}`;
        const url = `${WIKIDATA}?action=query&list=search&srsearch=${encodeURIComponent(srsearch)}&srlimit=50&format=json`;
        const data = await getJson(url, { ...opts, retries: 1 });
        return (data?.query?.search || []).map(r => r.title).filter(q => /^Q\d+$/.test(q));
    };

    const osmTagsOverpass = async (qids, box, opts) => {
        const out = {};
        for (const part of chunk(qids, 60)) {
            const q = `[out:json][timeout:25];nwr["wikidata"~"^(${part.join('|')})$"](${box.south},${box.west},${box.north},${box.east});out tags;`;
            let data = null;
            let last = null;
            for (const mirror of osmMirrors.available()) {
                try {
                    data = await getJson(mirror, {
                        ...opts,
                        method: 'POST',
                        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                        body: `data=${encodeURIComponent(q)}`,
                        retries: 0,
                    });
                    osmMirrors.ok(mirror);
                    break;
                } catch (err) {
                    if (err.message === 'cancelled' || opts?.signal?.aborted) throw err;
                    last = err;
                    osmMirrors.fail(mirror);
                }
            }
            if (!data) throw last || new SourceError('OpenStreetMap could not be reached', { host: 'overpass', code: 'unavailable' });
            for (const el of data.elements || []) {
                const t = el.tags || {};
                if (!t.wikidata || out[t.wikidata]) continue;
                out[t.wikidata] = extractOsmTags(`${el.type}/${el.id}`, t);
            }
        }
        return out;
    };

    const osmTagsQlever = async (part, opts) => {
        const values = part.map(q => `"${q}"`).join(' ');
        const query = `PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:>
SELECT ?osm ?wd ?hours ?web ?wheelchair ?stroller ?fee ?reservation ?indoor ?seasonal ?sac ?dist ?ascent ?ele ?roundtrip WHERE {
  VALUES ?wd { ${values} }
  ?osm osmkey:wikidata ?wd.
  OPTIONAL { ?osm osmkey:opening_hours ?hours. }
  OPTIONAL { ?osm osmkey:website ?web. }
  OPTIONAL { ?osm osmkey:wheelchair ?wheelchair. }
  OPTIONAL { ?osm osmkey:stroller ?stroller. }
  OPTIONAL { ?osm osmkey:fee ?fee. }
  OPTIONAL { ?osm osmkey:reservation ?reservation. }
  OPTIONAL { ?osm osmkey:indoor ?indoor. }
  OPTIONAL { ?osm osmkey:seasonal ?seasonal. }
  OPTIONAL { ?osm osmkey:sac_scale ?sac. }
  OPTIONAL { ?osm osmkey:distance ?dist. }
  OPTIONAL { ?osm osmkey:ascent ?ascent. }
  OPTIONAL { ?osm osmkey:ele ?ele. }
  OPTIONAL { ?osm osmkey:roundtrip ?roundtrip. }
}`;
        const data = await getJson(QLEVER_OSM, {
            ...opts,
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            accept: 'application/sparql-results+json',
            body: `query=${encodeURIComponent(query)}`,
            retries: 0,
        });
        const out = {};
        for (const r of data?.results?.bindings || []) {
            const wd = r.wd?.value;
            if (!wd || out[wd]) continue;
            const ref = String(r.osm?.value || '').replace(/^https?:\/\/www\.openstreetmap\.org\//, '');
            if (!/^(node|way|relation)\/\d+$/.test(ref)) continue;
            out[wd] = extractOsmTags(ref, {
                opening_hours: r.hours?.value,
                website: r.web?.value,
                wheelchair: r.wheelchair?.value,
                stroller: r.stroller?.value,
                fee: r.fee?.value,
                reservation: r.reservation?.value,
                indoor: r.indoor?.value,
                seasonal: r.seasonal?.value,
                sac_scale: r.sac?.value,
                distance: r.dist?.value,
                ascent: r.ascent?.value,
                ele: r.ele?.value,
                roundtrip: r.roundtrip?.value,
            });
        }
        return out;
    };

    const runQleverOsm = async (query, opts) => {
        const data = await getJson(QLEVER_OSM, {
            ...opts,
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            accept: 'application/sparql-results+json',
            body: `query=${encodeURIComponent(query)}`,
            retries: 0,
        });
        qlMirrors.ok(QLEVER_OSM);
        return data?.results?.bindings || [];
    };

    /**
     * Named hiking routes (`route=hiking`) and major nature sites (`national_park`, `nature_reserve`, `waterfall`,
     * Wikidata-linked `peak`) near `(lat, lon)` via QLever OSM Planet. Non-fatal: returns `[]` if unavailable.
     */
    const osmNatureAndTrails = async (lat, lon, radiusKm = 15, opts = {}) => {
        if (!qlMirrors.available().length) return [];
        const c = await rulesCore;
        const box = boxAround([{ lat, lon }], Math.max(8, Math.min(30, Number(radiusKm) || 15)));
        const hikingQuery = `PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
PREFIX geof: <http://www.opengis.net/def/function/geosparql/>
SELECT ?e ?name ?nameEn ?sac ?dist ?ascent ?roundtrip ?wd ?site ?pt WHERE {
  ?e osmkey:route "hiking" ;
     osmkey:name ?name ;
     geo:hasGeometry/geo:asWKT ?geom .
  BIND(geof:centroid(?geom) AS ?pt)
  FILTER(geof:latitude(?pt) >= ${box.south} && geof:latitude(?pt) <= ${box.north} && geof:longitude(?pt) >= ${box.west} && geof:longitude(?pt) <= ${box.east})
  OPTIONAL { ?e <https://www.openstreetmap.org/wiki/Key:name:en> ?nameEn }
  OPTIONAL { ?e osmkey:sac_scale ?sac }
  OPTIONAL { ?e osmkey:distance ?dist }
  OPTIONAL { ?e osmkey:ascent ?ascent }
  OPTIONAL { ?e osmkey:roundtrip ?roundtrip }
  OPTIONAL { ?e osmkey:wikidata ?wd }
  OPTIONAL { ?e osmkey:website ?site }
} LIMIT 25`;
        const natureQuery = `PREFIX osmkey: <https://www.openstreetmap.org/wiki/Key:>
PREFIX geo: <http://www.opengis.net/ont/geosparql#>
PREFIX geof: <http://www.opengis.net/def/function/geosparql/>
SELECT ?e ?name ?nameEn ?kind ?ele ?wd ?site ?pt WHERE {
  { ?e osmkey:boundary "national_park" . BIND("national_park" AS ?kind) }
  UNION { ?e osmkey:leisure "nature_reserve" . BIND("nature_reserve" AS ?kind) }
  UNION { ?e osmkey:waterway "waterfall" . BIND("waterfall" AS ?kind) }
  UNION { ?e osmkey:natural "peak" ; osmkey:wikidata ?wdPeak . BIND("peak" AS ?kind) }
  ?e osmkey:name ?name ;
     geo:hasGeometry/geo:asWKT ?geom .
  BIND(geof:centroid(?geom) AS ?pt)
  FILTER(geof:latitude(?pt) >= ${box.south} && geof:latitude(?pt) <= ${box.north} && geof:longitude(?pt) >= ${box.west} && geof:longitude(?pt) <= ${box.east})
  OPTIONAL { ?e <https://www.openstreetmap.org/wiki/Key:name:en> ?nameEn }
  OPTIONAL { ?e osmkey:ele ?ele }
  OPTIONAL { ?e osmkey:wikidata ?wd }
  OPTIONAL { ?e osmkey:website ?site }
} LIMIT 25`;

        const raw = [];
        for (const [mode, query] of [['hiking', hikingQuery], ['nature', natureQuery]]) {
            if (!qlMirrors.available().length) break;
            try {
                const rows = await runQleverOsm(query, opts);
                for (const r of rows) raw.push({ mode, r });
            } catch (err) {
                if (err.message === 'cancelled' || opts?.signal?.aborted) throw err;
                qlMirrors.fail(QLEVER_OSM);
            }
        }
        const byName = new Map();
        for (const { mode, r } of raw) {
            const ref = String(r.e?.value || '').replace(/^https?:\/\/www\.openstreetmap\.org\//, '');
            if (!/^(node|way|relation)\/\d+$/.test(ref)) continue;
            const pt = c.parseWktPoint(r.pt?.value);
            if (!pt) continue;
            const distFromDest = c.kmBetween({ lat, lon }, pt);
            if (distFromDest > radiusKm) continue;
            const name = String(r.nameEn?.value || r.name?.value || '').trim();
            if (!name || name.length > 160 || /[<>]/.test(name)) continue;
            const wdMatch = /\b(Q[1-9]\d{0,11})$/.exec(String(r.wd?.value || '').trim());
            const wd = wdMatch ? wdMatch[1] : null;
            const kind = mode === 'hiking' ? 'hiking' : (r.kind?.value || 'nature_reserve');
            const trailTags = {
                ...(r.sac?.value ? { sac_scale: r.sac.value } : {}),
                ...(r.dist?.value ? { distance: r.dist.value } : {}),
                ...(r.ascent?.value ? { ascent: r.ascent.value } : {}),
                ...(r.ele?.value ? { ele: r.ele.value } : {}),
                ...(r.roundtrip?.value ? { roundtrip: r.roundtrip.value } : {}),
            };
            const trail = c.parseOsmTrail(trailTags);
            const site = osmSiteUrl(r.site?.value);
            const score = (wd ? 20 : 0)
                + (trail ? Object.keys(trail).length * 4 : 0)
                + (kind === 'national_park' || kind === 'nature_reserve' ? 8 : kind === 'waterfall' ? 6 : 4)
                - distFromDest * 0.1;
            const key = normName(name);
            if (!key) continue;
            const prev = byName.get(key);
            if (!prev || score > prev.score) {
                byName.set(key, { ref, name, kind, wd, lat: pt.lat, lon: pt.lon, site, trailTags, trail, score });
            }
        }
        return [...byName.values()].sort((a, b) => b.score - a.score || (a.name < b.name ? -1 : 1));
    };

    /**
     * OpenStreetMap tags (opening_hours, website, wheelchair, fee, reservation...) of features carrying these Wikidata
     * ids. Uses QLever OSM Planet first, falling back to Overpass mirrors via POST with shared mirror cooldowns.
     */
    const osmTags = async (qids, box, opts) => {
        const unique = [...new Set(qids)];
        const out = {};
        const fallback = [];
        for (const part of chunk(unique, 100)) {
            if (qlMirrors.available().length) {
                try {
                    Object.assign(out, await osmTagsQlever(part, opts));
                    qlMirrors.ok(QLEVER_OSM);
                    continue;
                } catch (err) {
                    if (err.message === 'cancelled' || opts?.signal?.aborted) throw err;
                    qlMirrors.fail(QLEVER_OSM);
                }
            }
            fallback.push(...part);
        }
        if (fallback.length) Object.assign(out, await osmTagsOverpass(fallback, box, opts));
        return out;
    };

    /** Monthly normals 1991-2020 at a point, with the grid point Open-Meteo used. 429 = limit reached (thrown). */
    const climate = async (lat, lon, opts) => {
        const c = await rulesCore;
        const url = `${OPEN_METEO_ARCHIVE}?latitude=${lat}&longitude=${lon}&start_date=1991-01-01&end_date=2020-12-31&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,daylight_duration&timezone=UTC`;
        const data = await getJson(url, { ...opts, retry429: false });
        const months = c.climateNormals(data?.daily);
        if (!months) return null;
        return { lat: data.latitude, lon: data.longitude, elev: Math.round(data.elevation ?? 0), months };
    };

    /** Monthly normals 1991-2020 for a batch of points (Open-Meteo multi-coordinate archive). */
    const climateBatch = async (points, opts) => {
        if (!points.length) return [];
        if (points.length === 1) return [await climate(points[0].lat, points[0].lon, opts)];
        const c = await rulesCore;
        const lats = points.map(p => p.lat).join(',');
        const lons = points.map(p => p.lon).join(',');
        const url = `${OPEN_METEO_ARCHIVE}?latitude=${lats}&longitude=${lons}&start_date=1991-01-01&end_date=2020-12-31&daily=temperature_2m_max,temperature_2m_min,precipitation_sum,daylight_duration&timezone=UTC`;
        const data = await getJson(url, { ...opts, retry429: false });
        const rows = Array.isArray(data) ? data : [data];
        return points.map((_, idx) => {
            const d = rows[idx];
            const months = c.climateNormals(d?.daily);
            if (!months) return null;
            return { lat: d.latitude, lon: d.longitude, elev: Math.round(d.elevation ?? 0), months };
        });
    };

    const geoapifyPlaces = async (lat, lon, opts) => {
        if (!geoapifyKey) return [];
        const t2 = await tier2Core;
        const req = t2.geoapifyRequest({ lat, lon, key: geoapifyKey });
        const data = await getJson(req.url, { ...opts, headers: req.headers, retries: 0 });
        return t2.readGeoapifyPlaces(data);
    };

    return {
        voyageWikitext,
        entities,
        searchEntities,
        countries,
        populousTowns,
        nearby,
        wikipediaEnrich,
        images,
        commonsCategoryImage,
        pageviews,
        holidays,
        unescoSites,
        osmTags,
        osmNatureAndTrails,
        geoapifyPlaces,
        hasGeoapify: Boolean(geoapifyKey),
        climate,
        climateBatch,
        climateBatchSize,
        requests: () => requests,
    };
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

const pageviewsWindow = () => {
    const now = new Date();
    const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)); // start of current month -> last complete month before
    end.setUTCDate(0);
    const start = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth() - 11, 1));
    const fmt = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
    return { from: fmt(start), to: fmt(end), year: now.getUTCFullYear() };
};

const CP_TTL_MS = 24 * 60 * 60 * 1000;

/**
 * Gathers everything a draft pack needs for one scope and applies the rules. Long: run it from a job.
 *
 * @param {ReturnType<typeof createPackSources>} src
 * @param {{ voyageTitle?: string, countries: { code: string, timezone: string }[], localLang?: string }} scope
 *   voyageTitle: a Wikivoyage country or region article; defaults to the first country's own article.
 * @param {{ onProgress?: (step: string, done: number, total: number) => void, signal?: AbortSignal, climate?: Record<string, object>, checkpoint?: object|null, onCheckpoint?: (cp: object) => void }} [opts]
 *   climate: normals already read (by destination QID), reused instead of asking Open-Meteo again.
 *   checkpoint / onCheckpoint: incremental stage snapshot so interrupted/failed builds resume from the last completed step.
 * @returns {Promise<{ scope: object, raw: object, curated: object, report: object[], wikidata: object, hours: object, climate: object, climateMissing: string[], warnings: string[] }>}
 */
async function gatherDraft(src, scope, { onProgress = () => {}, signal, climate: knownClimate = {}, checkpoint = null, onCheckpoint = null } = {}) {
    const rules = await rulesCore;
    const opts = { signal };
    const codes = scope.countries.map(c => c.code);
    const timezones = Object.fromEntries(scope.countries.map(c => [c.code, c.timezone]));
    const focus = ['balanced', 'nature-hiking', 'culture'].includes(scope.focus) ? scope.focus : 'balanced';
    const includeTrails = scope.includeTrails !== undefined ? Boolean(scope.includeTrails) : focus !== 'culture';
    const natureRadiusKm = Number.isInteger(scope.natureRadiusKm)
        ? Math.max(8, Math.min(30, scope.natureRadiusKm))
        : (focus === 'nature-hiking' ? 25 : focus === 'culture' ? 10 : 15);
    const scopeKey = JSON.stringify({ countries: codes, voyageTitle: scope.voyageTitle || null, focus, includeTrails, natureRadiusKm });
    const cpValid = Boolean(
        checkpoint && checkpoint.scopeKey === scopeKey && checkpoint.facts
        && (!checkpoint.savedAt || (Date.now() - Date.parse(checkpoint.savedAt)) < CP_TTL_MS),
    );
    const cp = cpValid ? checkpoint : {};
    const warnings = [...(cp.warnings || [])];

    onProgress('countries', 0, 1);
    const countryInfo = cp.countryInfo || await src.countries(codes, opts);
    const missing = codes.filter(c => !countryInfo[c]);
    if (missing.length) throw new SourceError(`Wikidata knows no country with the code ${missing.join(', ')}`);
    const countryOf = Object.fromEntries(Object.values(countryInfo).map(c => [c.qid, c.code]));
    // The local name column: the country's one official language; none for a country with several, or for a region.
    const localLang = cp.localLang || scope.localLang || (scope.countries.length === 1 && countryInfo[codes[0]].languages.length === 1 ? countryInfo[codes[0]].languages[0] : null);
    const languages = ['en', ...(localLang ? [localLang] : [])];

    const voyageTitle = cp.voyageTitle !== undefined ? cp.voyageTitle : (scope.voyageTitle || countryInfo[codes[0]].voyageTitle);
    const facts = { ...(cp.facts || {}) };
    const candidates = { ...(cp.candidates || {}) };
    const listed = { ...(cp.listed || {}) };
    const listedMeta = { ...(cp.listedMeta || {}) };
    const unlinkedListings = { ...(cp.unlinkedListings || {}) };
    const osmNature = { ...(cp.osmNature || {}) };
    const goNext = { ...(cp.goNext || {}) };
    let unescoDone = Boolean(cp.unescoDone);
    let unlinkedMatched = Boolean(cp.unlinkedMatched);
    const osm = { ...(cp.osm || {}) };
    const osmDone = new Set(cp.osmDone || []);
    const pageviewsByQid = { ...(cp.pageviewsByQid || {}) };
    const pageviewsDone = new Set(cp.pageviewsDone || []);
    const climateByQid = { ...(cp.climateByQid || {}), ...knownClimate };
    let destinations = Array.isArray(cp.destinations) ? cp.destinations : null;

    const emitCp = () => {
        if (!onCheckpoint) return;
        onCheckpoint({
            scopeKey,
            savedAt: new Date().toISOString(),
            countryInfo,
            voyageTitle,
            localLang,
            destinations,
            facts,
            candidates,
            listed,
            listedMeta,
            unlinkedListings,
            osmNature,
            goNext,
            unescoDone,
            unlinkedMatched,
            osm,
            osmDone: [...osmDone],
            pageviewsByQid,
            pageviewsDone: [...pageviewsDone],
            climateByQid,
            warnings,
        });
    };

    // 1. Destinations from the Wikivoyage article; sub-regions if it's a macro-region hub; largest towns as final fallback.
    onProgress('destinations', 0, 1);
    if (!destinations) {
        const page = voyageTitle ? await src.voyageWikitext(voyageTitle, opts) : null;
        destinations = page ? rules.readVoyageDestinations(page.wikitext) : [];
        if (!page) warnings.push(`Wikivoyage has no article "${voyageTitle || '(none)'}"`);
        if (page && destinations.length < 3 && rules.readVoyageRegions) {
            const regions = rules.readVoyageRegions(page.wikitext);
            if (regions.length) {
                const seenDest = new Set(destinations.map(d => d.title));
                const merged = [...destinations];
                const usedRegions = [];
                for (const reg of regions.slice(0, 4)) {
                    try {
                        const sub = await src.voyageWikitext(reg, opts);
                        if (!sub) continue;
                        const subDests = rules.readVoyageDestinations(sub.wikitext);
                        if (subDests.length) {
                            usedRegions.push(sub.title || reg);
                            for (const sd of subDests) {
                                if (!seenDest.has(sd.title)) {
                                    seenDest.add(sd.title);
                                    merged.push(sd);
                                }
                            }
                        }
                    } catch (err) {
                        if (err.message === 'cancelled' || signal?.aborted) throw err;
                    }
                }
                if (merged.length > destinations.length) {
                    destinations = merged;
                    warnings.push(`Wikivoyage article "${voyageTitle}" is a region hub; destinations were collected from sub-regions: ${usedRegions.join(', ')}`);
                }
            }
        }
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
        for (const e of Object.values(destEntities)) facts[e.id] = rules.entityFacts(e, localLang);
        emitCp();
    }

    // 2. Candidate places per destination: Wikivoyage listings, nearby Wikipedia/Wikidata items, and UNESCO heritage sites.
    const isInPackCountry = (f) => (f?.countries?.length ? f.countries : (f?.country ? [f.country] : [])).some(id => countryOf[id]);
    const usable = destinations.filter(d => d.qid && facts[d.qid] && facts[d.qid].lat !== null && isInPackCountry(facts[d.qid])).slice(0, rules.LIMITS.destinations + 4);
    let i = 0;
    for (const d of usable) {
        onProgress('places', i++, usable.length);
        if (candidates[d.qid]) continue;
        const f = facts[d.qid];
        const article = f.wikivoyage ? await src.voyageWikitext(f.wikivoyage, opts) : null;
        const allListings = article
            ? (rules.readVoyageAllListings ? rules.readVoyageAllListings(article.wikitext) : rules.readVoyageListings(article.wikitext))
            : [];
        if (article && rules.readVoyageGoNext) goNext[d.qid] = rules.readVoyageGoNext(article.wikitext);
        const linked = allListings.filter(l => l.qid);
        listed[d.qid] = linked.map(l => l.qid);
        listedMeta[d.qid] = Object.fromEntries(linked.map(l => [l.qid, l]));
        const rawUnlinked = allListings.filter(l => !l.qid && l.lat !== null && l.lon !== null);
        if (src.hasGeoapify && src.geoapifyPlaces && (linked.length + rawUnlinked.length) < 6) {
            try {
                const geo = await src.geoapifyPlaces(f.lat, f.lon, opts);
                for (const g of geo) {
                    const gname = normName(g.name);
                    const dup = rawUnlinked.some(u => rules.kmBetween(u, g) <= 0.15 && normName(u.name) === gname);
                    if (!dup) rawUnlinked.push(g);
                }
            } catch (err) {
                if (err.message === 'cancelled' || signal?.aborted) throw err;
            }
        }
        unlinkedListings[d.qid] = rawUnlinked;
        let near = [];
        try {
            near = await src.nearby(f.lat, f.lon, rules.LIMITS.placeRadiusKm, opts);
        } catch (err) {
            if (err.message === 'cancelled' || signal?.aborted) throw err;
            warnings.push(`Nearby places could not be read for ${f.en || d.title}; using Wikivoyage listings only`);
        }
        candidates[d.qid] = [...new Set([...listed[d.qid], ...near])];
        if (includeTrails && src.osmNatureAndTrails) {
            try {
                const natList = await src.osmNatureAndTrails(f.lat, f.lon, natureRadiusKm, opts);
                const extraOsm = [];
                for (const item of natList) {
                    if (item.wd) {
                        if (!candidates[d.qid].includes(item.wd)) candidates[d.qid].push(item.wd);
                        osm[item.wd] = { ...(osm[item.wd] || { ref: item.ref }), ...(item.trailTags || {}), ...(item.site && !osm[item.wd]?.website ? { website: item.site } : {}) };
                    } else if ((item.kind === 'hiking' && item.trail) || item.kind === 'national_park' || item.kind === 'nature_reserve' || item.kind === 'waterfall') {
                        extraOsm.push(item);
                    }
                }
                osmNature[d.qid] = extraOsm;
            } catch (err) {
                if (err.message === 'cancelled' || signal?.aborted) throw err;
            }
        }
        emitCp();
    }

    // Optional UNESCO World Heritage completeness sweep (non-fatal).
    if (!unescoDone && src.unescoSites && usable.length) {
        try {
            const unescoQids = [];
            for (const c of scope.countries) {
                unescoQids.push(...await src.unescoSites(countryInfo[c.code].qid, opts));
            }
            const unseenUnesco = [...new Set(unescoQids)].filter(q => !facts[q]);
            if (unseenUnesco.length) {
                const { entities: uEntities } = await src.entities({ ids: unseenUnesco, languages }, opts);
                for (const e of Object.values(uEntities)) facts[e.id] = rules.entityFacts(e, localLang);
            }
            for (const d of usable) {
                const df = facts[d.qid];
                for (const uq of unescoQids) {
                    const uf = facts[uq];
                    if (uf && uf.lat !== null && rules.kmBetween(df, uf) <= (rules.LIMITS.unescoRadiusKm || 12) && !candidates[d.qid].includes(uq)) {
                        candidates[d.qid].push(uq);
                    }
                }
            }
            unescoDone = true;
            emitCp();
        } catch (err) {
            if (err.message === 'cancelled' || signal?.aborted) throw err;
        }
    }

    const needed = [...new Set(Object.values(candidates).flat())].filter(q => !facts[q]);
    onProgress('facts', 0, needed.length);
    if (needed.length) {
        const { entities: placeEntities } = await src.entities({ ids: needed, languages }, opts);
        for (const e of Object.values(placeEntities)) facts[e.id] = rules.entityFacts(e, localLang);
        emitCp();
    }

    // Match unlinked Wikivoyage listings to nearby Wikidata candidates when proximity (< 150 m) and name agree.
    if (!unlinkedMatched) {
        for (const d of usable) {
            const remaining = [];
            for (const l of unlinkedListings[d.qid] || []) {
                const lname = normName(l.name);
                const matchQid = lname
                    ? candidates[d.qid].find(q => {
                        const cf = facts[q];
                        if (!cf || cf.lat === null || !cf.en) return false;
                        if (rules.kmBetween(l, cf) > 0.15) return false;
                        const cname = normName(cf.en);
                        return cname === lname || (lname.length >= 5 && (cname.includes(lname) || lname.includes(cname)));
                    })
                    : null;
                if (matchQid) {
                    if (!listed[d.qid].includes(matchQid)) listed[d.qid].push(matchQid);
                    if (!listedMeta[d.qid][matchQid]) listedMeta[d.qid][matchQid] = l;
                } else {
                    remaining.push(l);
                }
            }
            unlinkedListings[d.qid] = remaining;
        }
        unlinkedMatched = true;
        emitCp();
    }

    // 3. OpenStreetMap tags (hours, website, accessibility, booking...) for candidates with a known class.
    i = 0;
    for (const d of usable) {
        onProgress('hours', i++, usable.length);
        if (osmDone.has(d.qid)) continue;
        const f = facts[d.qid];
        const known = candidates[d.qid].filter(q => facts[q] && facts[q].lat !== null && (facts[q].classes.some(c => rules.PLACE_CLASSES[c]) || listed[d.qid].includes(q)));
        if (!known.length) { osmDone.add(d.qid); continue; }
        try {
            const fetchedOsm = await src.osmTags(known, boxAround([f, ...known.map(q => facts[q])], 1), opts);
            for (const [q, tags] of Object.entries(fetchedOsm)) {
                osm[q] = { ...(osm[q] || {}), ...tags };
            }
            osmDone.add(d.qid);
            emitCp();
        } catch (err) {
            if (err.message === 'cancelled' || signal?.aborted) throw err;
            warnings.push(`OpenStreetMap could not be read for ${f.en || d.title}; opening hours are left out there`);
            osmDone.add(d.qid);
        }
    }

    // 3b. Wikimedia Pageviews for usable destinations (non-fatal: popularity & seasonal interest curve).
    const pvWindow = pageviewsWindow();
    if (src.pageviews && rules.analyzePageviews) {
        let pvChanged = false;
        for (const d of usable) {
            if (pageviewsDone.has(d.qid)) continue;
            const title = facts[d.qid]?.wikipedia;
            if (!title) { pageviewsDone.add(d.qid); continue; }
            try {
                const items = await src.pageviews(title, pvWindow, opts);
                const summary = rules.analyzePageviews(items);
                if (summary) pageviewsByQid[d.qid] = summary;
                pageviewsDone.add(d.qid);
                pvChanged = true;
            } catch (err) {
                if (err.message === 'cancelled' || signal?.aborted) throw err;
            }
        }
        if (pvChanged) emitCp();
    }

    // 4. The rules pick and estimate.
    const { curated, report } = rules.applyRules({
        destinations,
        facts,
        candidates,
        listed,
        listedMeta,
        unlinkedListings,
        osmNature,
        goNext,
        osm,
        pageviews: pageviewsByQid,
        countryOf,
        timezones,
        options: { focus, includeTrails, natureRadiusKm },
    });

    // 5. Wikipedia summaries, photo waterfall, heritage labels, holidays & climate for what was kept.
    const keptQids = [...curated.destinations.map(d => d.qid), ...curated.activities.map(a => a.qid).filter(Boolean)];
    const kept = keptQids.map(q => facts[q]).filter(Boolean);

    onProgress('enrich', 0, 1);
    const wpPageImage = {};
    if (src.wikipediaEnrich) {
        try {
            const wpTitles = kept.map(f => f.wikipedia).filter(Boolean);
            const wpInfo = wpTitles.length ? await src.wikipediaEnrich(wpTitles, opts) : {};
            const infoByQid = {};
            for (const f of kept) {
                if (f.wikipedia && wpInfo[f.wikipedia]) infoByQid[f.qid] = wpInfo[f.wikipedia];
            }
            for (const d of curated.destinations) {
                const ext = rules.cleanSummary ? rules.cleanSummary(infoByQid[d.qid]?.extract) : infoByQid[d.qid]?.extract;
                if (ext && (d.summaryBy === 'rule' || ext.length > d.summary.length)) {
                    d.summary = ext;
                    d.summarySource = 'wikipedia';
                    delete d.summaryBy;
                }
            }
            for (const a of curated.activities) {
                if (!a.qid) continue;
                const ext = rules.cleanSummary ? rules.cleanSummary(infoByQid[a.qid]?.extract) : infoByQid[a.qid]?.extract;
                if (ext && (a.summaryBy === 'rule' || ext.length > a.summary.length)) {
                    a.summary = ext;
                    a.summarySource = 'wikipedia';
                    delete a.summaryBy;
                }
            }
            for (const f of kept) {
                const pi = infoByQid[f.qid]?.pageimage;
                if (pi) wpPageImage[f.qid] = pi;
            }
        } catch (err) {
            if (err.message === 'cancelled' || signal?.aborted) throw err;
        }
    }

    onProgress('images', 0, 1);
    const primaryAndWpFiles = [
        ...kept.map(f => f.image).filter(Boolean),
        ...kept.map(f => wpPageImage[f.qid]).filter(Boolean),
    ];
    const imageInfo = primaryAndWpFiles.length ? await src.images(primaryAndWpFiles, opts) : {};
    let catFallbacks = 0;
    const resolvedFacts = [];
    for (const f of kept) {
        let imgFile = f.image;
        if (!isUsableImage(imgFile, imageInfo[imgFile])) {
            const wpFile = wpPageImage[f.qid];
            if (isUsableImage(wpFile, imageInfo[wpFile])) {
                imgFile = wpFile;
            } else if (src.commonsCategoryImage && f.commonsCat && catFallbacks < 15) {
                catFallbacks++;
                try {
                    const catImg = await src.commonsCategoryImage(f.commonsCat, opts);
                    if (catImg) {
                        imgFile = catImg.file;
                        imageInfo[catImg.file] = { artist: catImg.artist, license: catImg.license, ratio: catImg.ratio };
                    }
                } catch (err) {
                    if (err.message === 'cancelled' || signal?.aborted) throw err;
                }
            }
        }
        resolvedFacts.push(imgFile !== f.image ? { ...f, image: imgFile } : f);
    }

    const heritageIds = [...new Set(kept.flatMap(f => f.heritage))];
    const { entities: heritageEntities } = heritageIds.length ? await src.entities({ ids: heritageIds }, opts) : { entities: {} };
    const heritageLabels = Object.fromEntries(Object.values(heritageEntities).map(e => [e.id, e.labels?.en?.value]).filter(([, l]) => l));
    const retrieved = new Date().toISOString().slice(0, 10);
    const wikidata = rules.snapshotRows(resolvedFacts, { images: imageInfo, localLabel: 'local', retrieved, heritageLabels });

    onProgress('holidays', 0, 1);
    const holidaysByCode = {};
    if (src.holidays) {
        for (const c of scope.countries) {
            try {
                const list = await src.holidays(c.code, pvWindow.year, opts);
                if (list.length) holidaysByCode[c.code] = list;
            } catch (err) {
                if (err.message === 'cancelled' || signal?.aborted) throw err;
            }
        }
    }
    const autoSeasons = [
        ...(rules.holidaySeasons ? rules.holidaySeasons(holidaysByCode, curated.destinations) : []),
        ...(rules.pageviewSeasons ? rules.pageviewSeasons(curated.destinations, pageviewsByQid) : []),
    ];
    curated.seasons = autoSeasons;

    const climate = { period: '1991-2020', retrieved, destinations: {} };
    const climateMissing = [];
    for (const d of curated.destinations) if (climateByQid[d.qid]) climate.destinations[d.id] = climateByQid[d.qid];
    const pendingClimate = curated.destinations.filter(d => !climateByQid[d.qid]);
    const batchSize = Math.max(1, Number(src.climateBatchSize) || 4);
    let doneClimate = curated.destinations.length - pendingClimate.length;
    for (const part of chunk(pendingClimate, batchSize)) {
        onProgress('climate', doneClimate, curated.destinations.length);
        try {
            const results = src.climateBatch
                ? await src.climateBatch(part.map(d => ({ lat: facts[d.qid].lat, lon: facts[d.qid].lon })), opts)
                : await Promise.all(part.map(d => src.climate(facts[d.qid].lat, facts[d.qid].lon, opts)));
            part.forEach((d, idx) => {
                const c = results?.[idx];
                if (c) {
                    climateByQid[d.qid] = { ...c, retrieved };
                    climate.destinations[d.id] = climateByQid[d.qid];
                } else {
                    climateMissing.push(d.qid);
                }
            });
            emitCp();
            doneClimate += part.length;
        } catch (err) {
            if (err.message === 'cancelled' || signal?.aborted) throw err;
            for (const d of part) if (!climateMissing.includes(d.qid)) climateMissing.push(d.qid);
            if (err.status === 429) {
                warnings.push('Open-Meteo\'s hourly limit was reached; the rest of the climate normals are fetched on the next build');
                break;
            }
            doneClimate += part.length;
        }
    }
    for (const d of curated.destinations) if (!climateByQid[d.qid] && !climateMissing.includes(d.qid)) climateMissing.push(d.qid);

    const hours = { retrieved, hours: {} };
    for (const a of curated.activities) {
        if (!a.qid) continue;
        const o = osm[a.qid];
        if (!o) continue;
        const hasSuit = Boolean(a.suitability || a.suitabilityNotes?.some(n => n.includes('OpenStreetMap')));
        const isOutdoor = Boolean(o.sac_scale || a.cats?.some(c => rules.OUTDOOR_NATURE_CATS?.includes(c)));
        const trail = isOutdoor && rules.parseOsmTrail ? rules.parseOsmTrail(o) : null;
        if (o.opening_hours || hasSuit || a.booking || trail) {
            hours.hours[a.qid] = {
                ...(o.opening_hours ? { osm: o.opening_hours } : {}),
                ...(trail ? { trail } : {}),
                ref: o.ref,
            };
        }
    }

    return {
        scope: { ...scope, voyageTitle: voyageTitle || null, localLang },
        raw: { destinations: usable, candidates, listed, osm, facts, countryOf, timezones },
        curated, report, wikidata, hours, climate, climateByQid, climateMissing, warnings,
    };
}

module.exports = { createPackSources, gatherDraft, boxAround, SourceError, USER_AGENT_FOR_PACKS, OVERPASS_MIRRORS, QLEVER_OSM, WIKIPEDIA };
