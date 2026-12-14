// Trip Studio catalog core (docs/TRIP_STUDIO.md, decision D-13): destination pack validation, search, filters and
// season windows. One dependency-free ES module for every runtime: the server loads it with import(), the app and local
// mode import it through Vite (like icsFeed.mjs). Pure: no clock, no randomness; "today" and dates are arguments, and
// every sort breaks ties on ids so the same input always gives the same output.

export const PACK_FORMAT = 'wandergrid-destination-pack';
export const PACK_MAJOR = 1;
export const MAX_PACK_BYTES = 8 * 1024 * 1024;
const MAX_DEPTH = 12;

/** The activity taxonomy. Ids are stable; labels are for display. A place may carry several. */
export const CATEGORIES = Object.freeze({
    iconic: 'Iconic sights',
    nature: 'Nature',
    'parks-gardens': 'Parks and gardens',
    beaches: 'Beaches',
    wildlife: 'Wildlife',
    'culture-history': 'Culture and history',
    heritage: 'Heritage',
    religious: 'Temples, shrines and churches',
    architecture: 'Architecture',
    'museums-art': 'Museums and art',
    'food-markets': 'Food and markets',
    shopping: 'Shopping',
    nightlife: 'Nightlife',
    family: 'Family',
    'theme-parks': 'Theme parks',
    'hiking-adventure': 'Hiking and adventure',
    wellness: 'Wellness and hot springs',
    photography: 'Photography',
    'events-festivals': 'Events and festivals',
    'tours-classes': 'Tours, classes and workshops',
    'local-traditions': 'Local traditions',
    unique: 'Unique experiences',
});

/** Ways of travel between stays a pack may offer the planner. */
export const TRAVEL_MODES = Object.freeze(['rail', 'road']);
export const PRIORITIES = Object.freeze(['iconic', 'highlight', 'standard', 'hidden-gem']);
export const PLACE_KINDS = Object.freeze(['site', 'experience', 'variant', 'event']);
export const DESTINATION_KINDS = Object.freeze(['base', 'daytrip', 'both']);
export const SETTINGS = Object.freeze(['indoor', 'outdoor', 'mixed']);
export const BOOKING = Object.freeze(['required', 'required-timed', 'required-dated', 'recommended', 'none']);
export const TRI = Object.freeze(['yes', 'no', 'limited', 'unknown']);
export const SEASON_KINDS = Object.freeze(['phenology', 'event', 'operating']);
export const CONFIDENCE = Object.freeze(['observed-normal', 'official', 'documented', 'approximate']);
/** Trail difficulty & route taxonomy (sourced from OpenStreetMap sac_scale / roundtrip when mapped). */
export const TRAIL_DIFFICULTIES = Object.freeze(['easy', 'moderate', 'challenging', 'alpine']);
export const TRAIL_ROUTE_TYPES = Object.freeze(['loop', 'out-and-back', 'point-to-point']);
/** Pack statuses as the API reports them. */
export const PACK_STATUSES = Object.freeze(['not-installed', 'importing', 'ready', 'stale', 'failed']);

/** Image licences a pack may use: free licences whose terms we can meet by showing a credit. */
export const IMAGE_LICENSE = /^(CC0|Public domain|CC BY(-SA)? \d\.\d( [a-z]{2})?)$/i;
/** Licences a source may declare (SPDX-like ids or plain names). */
const SOURCE_LICENSE = /^(CC0-1\.0|CC-BY-4\.0|CC-BY-SA-3\.0|CC-BY-SA-4\.0|ODbL-1\.0|Apache-2\.0|MIT|government-terms|facts-only|editorial)$/;

const ID = /^[a-z0-9][a-z0-9:_-]{0,119}$/;
const MMDD = /^(\d{2})-(\d{2})$/;
const YMD = /^(\d{4})-(\d{2})-(\d{2})$/;
const QID = /^Q[1-9]\d{0,11}$/;
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MARKUP = /[<>]/;
const PRIORITY_RANK = { iconic: 0, highlight: 1, 'hidden-gem': 2, standard: 3 };

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isStr = (v, max = 2000) => typeof v === 'string' && v.length > 0 && v.length <= max;
const optStr = (v, max = 2000) => v === undefined || v === null || isStr(v, max);

const daysInMonth = (m, y = 2024) => new Date(Date.UTC(y, m, 0)).getUTCDate();
export const validMonthDay = (s) => {
    const m = MMDD.exec(String(s || ''));
    if (!m) return false;
    const mo = Number(m[1]);
    const d = Number(m[2]);
    return mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(mo);
};
const validYmd = (s) => {
    const m = YMD.exec(String(s || ''));
    if (!m) return false;
    const y = Number(m[1]);
    const mo = Number(m[2]);
    const d = Number(m[3]);
    return y >= 1900 && y <= 2200 && mo >= 1 && mo <= 12 && d >= 1 && d <= daysInMonth(mo, y);
};

/** An http(s) URL to a named host (no IP literals, no localhost, no credentials). Packs never point at private hosts. */
export const isSafePublicUrl = (value) => {
    if (typeof value !== 'string' || value.length > 2000) return false;
    let u;
    try { u = new URL(value); } catch { return false; }
    if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
    if (u.username || u.password) return false;
    const host = u.hostname.toLowerCase();
    if (!host.includes('.') || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return false;
    if (/^[\d.]+$/.test(host) || host.startsWith('[') || host.includes(':')) return false;
    return true;
};

/** Depth and forbidden keys, checked before anything reads the document. */
const checkShape = (value, errors, path = '$', depth = 0) => {
    if (depth > MAX_DEPTH) { errors.push(`${path}: nested too deeply`); return; }
    if (Array.isArray(value)) { value.forEach((v, i) => checkShape(v, errors, `${path}[${i}]`, depth + 1)); return; }
    if (!isObj(value)) return;
    for (const key of Object.keys(value)) {
        if (BAD_KEYS.has(key)) { errors.push(`${path}: forbidden key "${key}"`); continue; }
        checkShape(value[key], errors, `${path}.${key}`, depth + 1);
    }
};

/** Text shown to people: plain text only. Markup is refused, never escaped and rendered. */
const text = (v, path, errors, { required = false, max = 2000 } = {}) => {
    if (v === undefined || v === null) { if (required) errors.push(`${path}: required`); return; }
    if (typeof v !== 'string' || v.length === 0 || v.length > max) { errors.push(`${path}: must be text of 1-${max} characters`); return; }
    if (MARKUP.test(v)) errors.push(`${path}: markup is not allowed`);
    // eslint-disable-next-line no-control-regex
    if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/.test(v)) errors.push(`${path}: control characters are not allowed`);
};

const checkSources = (list, path, sourceIds, errors) => {
    if (!Array.isArray(list) || list.length === 0) { errors.push(`${path}: at least one source is required`); return; }
    list.forEach((s, i) => {
        const p = `${path}[${i}]`;
        if (!isObj(s) || !sourceIds.has(s.id)) { errors.push(`${p}: unknown source id`); return; }
        if (s.fields !== undefined && (!Array.isArray(s.fields) || s.fields.some(f => !isStr(f, 60)))) errors.push(`${p}.fields: must be a list of field names`);
        text(s.ref, `${p}.ref`, errors, { max: 300 });
        if (s.url !== undefined && s.url !== null && !isSafePublicUrl(s.url)) errors.push(`${p}.url: must be a public http(s) URL`);
        if (s.retrieved !== undefined && s.retrieved !== null && !validYmd(s.retrieved)) errors.push(`${p}.retrieved: must be YYYY-MM-DD`);
        if (s.revision !== undefined && s.revision !== null && !(isNum(s.revision) || isStr(s.revision, 60))) errors.push(`${p}.revision: must be a number or text`);
    });
};

/** Editor's picks: a few articles elsewhere worth reading about a destination or place (links only, nothing copied). */
const checkPicks = (picks, path, errors) => {
    if (picks === undefined) return;
    if (!Array.isArray(picks) || picks.length > 5) { errors.push(`${path}: up to 5 { site, title, url }`); return; }
    picks.forEach((k, i) => {
        if (!isObj(k)) { errors.push(`${path}[${i}]: object required`); return; }
        text(k.site, `${path}[${i}].site`, errors, { required: true, max: 60 });
        text(k.title, `${path}[${i}].title`, errors, { required: true, max: 160 });
        if (!isSafePublicUrl(k.url) || !String(k.url).startsWith('https://')) errors.push(`${path}[${i}].url: public https URL`);
    });
};

const checkImage = (img, path, errors) => {
    if (img === undefined || img === null) return;
    if (!isObj(img)) { errors.push(`${path}: must be an object`); return; }
    text(img.file, `${path}.file`, errors, { required: true, max: 300 });
    if (typeof img.file === 'string' && /[/\\]|\.\./.test(img.file)) errors.push(`${path}.file: must be a bare Commons file name`);
    if (!isStr(img.license, 40) || !IMAGE_LICENSE.test(img.license)) errors.push(`${path}.license: missing or not a reusable licence`);
    if (img.author !== null && img.author !== undefined) text(img.author, `${path}.author`, errors, { max: 300 });
    if (img.license && !/^(CC0|Public domain)$/i.test(img.license) && !isStr(img.author, 300) && !isStr(img.credit, 300)) errors.push(`${path}: a credit (author) is required by its licence`);
    if (img.ratio !== undefined && img.ratio !== null && !(isNum(img.ratio) && img.ratio > 0.1 && img.ratio < 10)) errors.push(`${path}.ratio: out of range`);
};

const checkLatLon = (r, path, errors, warnings) => {
    const has = r.lat !== undefined && r.lat !== null;
    if (!has && (r.lon === undefined || r.lon === null)) { warnings.push(`${path}: no coordinates (not shown on the map)`); return; }
    if (!isNum(r.lat) || !isNum(r.lon) || Math.abs(r.lat) > 90 || Math.abs(r.lon) > 180) errors.push(`${path}: impossible coordinates`);
};

/** How an estimate was reached: an editor's judgement, a source, or a named rule of the pack builder (WG-29). */
export const RANGE_BASES = ['editorial', 'sourced', 'rule'];

const checkRange = (r, path, errors, { unit, max }) => {
    if (r === undefined || r === null) return;
    if (!isObj(r) || ![r.min, r.typical, r.max].every(isNum) || r.min < 0 || r.min > r.typical || r.typical > r.max || r.max > max) errors.push(`${path}: must be { min <= typical <= max } ${unit}`);
    if (isObj(r) && r.basis !== undefined && !RANGE_BASES.includes(r.basis)) errors.push(`${path}.basis: must be ${RANGE_BASES.join(', ')}`);
    // A rule-made estimate (WG-29 pack builder) names its rule, so the app can say how it was reached.
    if (isObj(r) && r.basis === 'rule' && r.rule !== undefined && !/^[a-z0-9:-]{1,60}$/.test(String(r.rule))) errors.push(`${path}.rule: a rule id`);
};

const checkWindow = (w, path, errors) => {
    if (!isObj(w)) { errors.push(`${path}: required`); return; }
    switch (w.type) {
        case 'normal':
            if (!validMonthDay(w.start) || !validMonthDay(w.end)) errors.push(`${path}: start and end must be MM-DD dates`);
            if (w.peak !== undefined && w.peak !== null && !validMonthDay(w.peak)) errors.push(`${path}.peak: must be MM-DD`);
            if (!(isNum(w.spreadDays) && w.spreadDays >= 0 && w.spreadDays <= 60)) errors.push(`${path}.spreadDays: 0-60 days`);
            break;
        case 'annual':
            if (!Array.isArray(w.ranges) || w.ranges.length === 0 || w.ranges.some(r => !isObj(r) || !validMonthDay(r.start) || !validMonthDay(r.end))) errors.push(`${path}.ranges: MM-DD ranges required`);
            break;
        case 'dated':
            if (!Array.isArray(w.ranges) || w.ranges.length === 0 || w.ranges.some(r => !isObj(r) || !validYmd(r.start) || !validYmd(r.end) || r.end < r.start)) errors.push(`${path}.ranges: YYYY-MM-DD ranges required`);
            break;
        case 'monthly':
            if (!(Number.isInteger(w.day) && w.day >= 1 && w.day <= 28)) errors.push(`${path}.day: 1-28`);
            break;
        case 'nth-weekday':
            if (!(Number.isInteger(w.month) && w.month >= 1 && w.month <= 12) || !(Number.isInteger(w.weekday) && w.weekday >= 0 && w.weekday <= 6)
                || !(Number.isInteger(w.nth) && w.nth >= 1 && w.nth <= 5) || !(Number.isInteger(w.days) && w.days >= 1 && w.days <= 14)) errors.push(`${path}: month 1-12, weekday 0-6, nth 1-5, days 1-14`);
            break;
        case 'varies':
            if (!Array.isArray(w.months) || w.months.length === 0 || w.months.some(m => !(Number.isInteger(m) && m >= 1 && m <= 12))) errors.push(`${path}.months: 1-12`);
            break;
        default:
            errors.push(`${path}.type: unknown window type`);
    }
};

/**
 * Checks a whole pack document. Returns { ok, errors, warnings, counts, manifest }. Nothing in a pack is trusted: the
 * install path calls this before writing anything, and refuses on any error.
 */
export const validatePack = (doc, { byteLength } = {}) => {
    const errors = [];
    const warnings = [];
    if (byteLength !== undefined && byteLength > MAX_PACK_BYTES) return { ok: false, errors: [`pack is larger than ${MAX_PACK_BYTES / 1024 / 1024} MB`], warnings, counts: null, manifest: null };
    if (!isObj(doc)) return { ok: false, errors: ['pack must be a JSON object'], warnings, counts: null, manifest: null };
    checkShape(doc, errors);
    if (errors.length) return { ok: false, errors: errors.slice(0, 50), warnings, counts: null, manifest: null };
    if (doc.format !== PACK_FORMAT) errors.push(`format must be "${PACK_FORMAT}"`);
    const major = Number(String(doc.schema_version || '').split('.')[0]);
    if (!/^\d+\.\d+\.\d+$/.test(String(doc.schema_version || '')) || major !== PACK_MAJOR) errors.push(`schema_version must be ${PACK_MAJOR}.x.y`);
    const pack = doc.pack;
    if (!isObj(pack)) return { ok: false, errors: [...errors, 'pack: manifest object required'], warnings, counts: null, manifest: null };
    if (!/^[a-z][a-z0-9-]{1,31}$/.test(String(pack.id || ''))) errors.push('pack.id: 2-32 lowercase letters, digits or hyphens');
    if (!/^\d{4}\.\d{2}\.\d{2}(\.\d+)?$/.test(String(pack.version || ''))) errors.push('pack.version: YYYY.MM.DD[.n]');
    text(pack.title, 'pack.title', errors, { required: true, max: 120 });
    text(pack.description, 'pack.description', errors, { max: 1000 });
    if (!Array.isArray(pack.countries) || pack.countries.length === 0 || pack.countries.some(c => !/^[A-Z]{2}$/.test(String(c)))) errors.push('pack.countries: ISO 3166-1 alpha-2 codes');
    if (!['partial', 'complete'].includes(pack.coverage)) errors.push('pack.coverage: partial or complete');
    // Ways of travel between stays the country offers (Lebanon has no passenger trains). Absent: train and car.
    if (pack.travel !== undefined && (!Array.isArray(pack.travel) || pack.travel.length === 0 || pack.travel.length > TRAVEL_MODES.length
        || pack.travel.some(t => !TRAVEL_MODES.includes(t)) || new Set(pack.travel).size !== pack.travel.length)) errors.push(`pack.travel: some of ${TRAVEL_MODES.join(', ')}`);
    const sourceIds = new Set();
    if (!Array.isArray(pack.sources) || pack.sources.length === 0) errors.push('pack.sources: at least one source');
    else pack.sources.forEach((s, i) => {
        const p = `pack.sources[${i}]`;
        if (!isObj(s) || !/^[a-z0-9-]{2,40}$/.test(String(s.id || ''))) { errors.push(`${p}.id: required`); return; }
        if (sourceIds.has(s.id)) errors.push(`${p}.id: duplicate`);
        sourceIds.add(s.id);
        text(s.name, `${p}.name`, errors, { required: true, max: 200 });
        if (!isSafePublicUrl(s.url)) errors.push(`${p}.url: must be a public http(s) URL`);
        if (!isStr(s.license, 40) || !SOURCE_LICENSE.test(s.license)) errors.push(`${p}.license: unknown licence (allowed: ${SOURCE_LICENSE.source})`);
        text(s.attribution, `${p}.attribution`, errors, { max: 500 });
        if (s.retrieved !== undefined && s.retrieved !== null && !validYmd(s.retrieved)) errors.push(`${p}.retrieved: YYYY-MM-DD`);
    });
    const prefix = `${pack.id}:`;
    const ids = new Set();
    const idOk = (id, path) => {
        if (!ID.test(String(id || '')) || !String(id).startsWith(prefix)) { errors.push(`${path}: id must match ${ID.source} and start with "${prefix}"`); return false; }
        if (ids.has(id)) { errors.push(`${path}: duplicate id ${id}`); return false; }
        ids.add(id);
        return true;
    };

    const dests = Array.isArray(doc.destinations) ? doc.destinations : [];
    const places = Array.isArray(doc.places) ? doc.places : [];
    const seasons = Array.isArray(doc.seasons) ? doc.seasons : [];
    const climate = Array.isArray(doc.climate) ? doc.climate : [];
    if (!Array.isArray(doc.destinations) || dests.length === 0) errors.push('destinations: at least one');
    if (dests.length > 5000 || places.length > 50000 || seasons.length > 5000 || climate.length > 5000) errors.push('pack has too many records');

    dests.forEach((d, i) => { const p = `destinations[${i}]`; if (!isObj(d)) errors.push(`${p}: object required`); else idOk(d.id, `${p}.id`); });
    seasons.forEach((s, i) => { const p = `seasons[${i}]`; if (!isObj(s)) errors.push(`${p}: object required`); else idOk(s.id, `${p}.id`); });
    places.forEach((r, i) => { const p = `places[${i}]`; if (!isObj(r)) errors.push(`${p}: object required`); else idOk(r.id, `${p}.id`); });
    if (errors.length) return { ok: false, errors: errors.slice(0, 50), warnings, counts: null, manifest: null };

    const destIds = new Set(dests.map(d => d.id));
    const seasonById = new Map(seasons.map(s => [s.id, s]));
    const placeById = new Map(places.map(r => [r.id, r]));

    dests.forEach((d, i) => {
        const p = `destinations[${i}]`;
        text(d.name, `${p}.name`, errors, { required: true, max: 200 });
        text(d.localName, `${p}.localName`, errors, { max: 200 });
        text(d.region, `${p}.region`, errors, { max: 120 });
        text(d.summary, `${p}.summary`, errors, { required: true, max: 600 });
        if (!/^[A-Z]{2}$/.test(String(d.countryCode || '')) || !pack.countries?.includes(d.countryCode)) errors.push(`${p}.countryCode: one of the pack's countries`);
        if (!isStr(d.timezone, 64) || !/^[A-Za-z_]+\/[A-Za-z_\-/]+$/.test(d.timezone)) errors.push(`${p}.timezone: IANA zone required`);
        if (!DESTINATION_KINDS.includes(d.kind)) errors.push(`${p}.kind: ${DESTINATION_KINDS.join(', ')}`);
        checkLatLon(d, p, errors, warnings);
        checkRange(d.stay, `${p}.stay`, errors, { unit: 'nights', max: 60 });
        if (d.dayTripFrom !== undefined && (!Array.isArray(d.dayTripFrom) || d.dayTripFrom.some(x => !destIds.has(x)))) errors.push(`${p}.dayTripFrom: unknown destination`);
        if (!Array.isArray(d.tags) || d.tags.some(t => !CATEGORIES[t])) errors.push(`${p}.tags: known categories only`);
        if (d.wikidata !== undefined && d.wikidata !== null && !QID.test(d.wikidata)) errors.push(`${p}.wikidata: Q-id`);
        checkImage(d.image, `${p}.image`, errors);
        if (d.links !== undefined && (!Array.isArray(d.links) || d.links.some(l => !isObj(l) || !isStr(l.label, 80) || !isSafePublicUrl(l.url)))) errors.push(`${p}.links: { label, url } with public URLs`);
        checkPicks(d.picks, `${p}.picks`, errors);
        checkSources(d.sources, `${p}.sources`, sourceIds, errors);
    });

    seasons.forEach((s, i) => {
        const p = `seasons[${i}]`;
        if (!SEASON_KINDS.includes(s.kind)) errors.push(`${p}.kind: ${SEASON_KINDS.join(', ')}`);
        text(s.label, `${p}.label`, errors, { required: true, max: 200 });
        text(s.note, `${p}.note`, errors, { max: 600 });
        if (!CONFIDENCE.includes(s.confidence)) errors.push(`${p}.confidence: ${CONFIDENCE.join(', ')}`);
        if (!Array.isArray(s.destinationIds) || s.destinationIds.length === 0 || s.destinationIds.some(x => !destIds.has(x))) errors.push(`${p}.destinationIds: known destinations`);
        checkWindow(s.window, `${p}.window`, errors);
        checkSources(s.sources, `${p}.sources`, sourceIds, errors);
    });

    const cats = new Set(Object.keys(CATEGORIES));
    places.forEach((r, i) => {
        const p = `places[${i}]`;
        if (!PLACE_KINDS.includes(r.kind)) errors.push(`${p}.kind: ${PLACE_KINDS.join(', ')}`);
        if (!destIds.has(r.destinationId)) errors.push(`${p}.destinationId: unknown destination`);
        if (r.parentId !== undefined && r.parentId !== null) {
            const parent = placeById.get(r.parentId);
            if (!parent || parent.id === r.id) errors.push(`${p}.parentId: unknown place`);
        }
        if (r.kind === 'variant' && !r.parentId) errors.push(`${p}.parentId: a variant needs its site`);
        if (r.kind === 'variant' && (!Array.isArray(r.seasons) || r.seasons.length === 0)) errors.push(`${p}.seasons: a variant needs its season`);
        text(r.name, `${p}.name`, errors, { required: true, max: 200 });
        text(r.localName, `${p}.localName`, errors, { max: 200 });
        text(r.summary, `${p}.summary`, errors, { required: true, max: 800 });
        if (!Array.isArray(r.categories) || r.categories.length === 0) errors.push(`${p}.categories: at least one`);
        else if (r.categories.some(c => !cats.has(c))) warnings.push(`${p}.categories: unknown category ignored`);
        if (r.setting !== undefined && r.setting !== null && !SETTINGS.includes(r.setting)) errors.push(`${p}.setting: ${SETTINGS.join(', ')} or null`);
        if (!PRIORITIES.includes(r.priority)) errors.push(`${p}.priority: ${PRIORITIES.join(', ')}`);
        if (r.priority === 'hidden-gem' && (!isObj(r.hiddenGem) || !isStr(r.hiddenGem.reason, 400))) errors.push(`${p}.hiddenGem.reason: a hidden gem needs its reason (absence of reviews is not one)`);
        if (r.hiddenGem) text(r.hiddenGem.reason, `${p}.hiddenGem.reason`, errors, { max: 400 });
        if (isObj(r.hiddenGem) && r.hiddenGem.basis !== undefined && !RANGE_BASES.includes(r.hiddenGem.basis)) errors.push(`${p}.hiddenGem.basis: must be ${RANGE_BASES.join(', ')}`);
        if (r.booking !== undefined && r.booking !== null && !BOOKING.includes(r.booking)) errors.push(`${p}.booking: ${BOOKING.join(', ')} or null`);
        checkRange(r.duration, `${p}.duration`, errors, { unit: 'minutes', max: 24 * 60 * 3 });
        checkLatLon(r, p, errors, warnings);
        for (const field of ['seasons', 'events']) {
            if (r[field] !== undefined && (!Array.isArray(r[field]) || r[field].some(x => !seasonById.has(x)))) errors.push(`${p}.${field}: unknown season`);
        }
        if (r.price !== undefined && r.price !== null) {
            const pr = r.price;
            if (!isObj(pr) || !isNum(pr.amount) || pr.amount < 0 || pr.amount > 1e7 || !/^[A-Z]{3}$/.test(String(pr.currency || '')) || !isStr(pr.asOf, 20) || !sourceIds.has(pr.source)) errors.push(`${p}.price: amount, currency, asOf and a source are required`);
        }
        if (r.openingHours !== undefined && r.openingHours !== null) {
            const oh = r.openingHours;
            if (!isObj(oh) || !isStr(oh.osm, 500) || MARKUP.test(oh.osm) || !sourceIds.has(oh.source)) errors.push(`${p}.openingHours: { osm, source } required`);
        }
        if (r.suitability !== undefined && r.suitability !== null) {
            const s = r.suitability;
            if (!isObj(s)) errors.push(`${p}.suitability: object`);
            else {
                for (const k of ['stroller', 'wheelchair']) if (s[k] !== undefined && !TRI.includes(s[k])) errors.push(`${p}.suitability.${k}: ${TRI.join(', ')}`);
                if (s.minAge !== undefined && s.minAge !== null && !(Number.isInteger(s.minAge) && s.minAge >= 0 && s.minAge <= 21)) errors.push(`${p}.suitability.minAge: 0-21 or null`);
                if (s.notes !== undefined && (!Array.isArray(s.notes) || s.notes.length > 10)) errors.push(`${p}.suitability.notes: list`);
                else (s.notes || []).forEach((n, k) => text(n, `${p}.suitability.notes[${k}]`, errors, { max: 300 }));
            }
        }
        if (r.heritage !== undefined && (!Array.isArray(r.heritage) || r.heritage.length > 12)) errors.push(`${p}.heritage: list`);
        else (r.heritage || []).forEach((h, k) => text(h, `${p}.heritage[${k}]`, errors, { max: 120 }));
        if (r.trail !== undefined && r.trail !== null) {
            const tr = r.trail;
            if (!isObj(tr)) errors.push(`${p}.trail: must be an object`);
            else {
                if (tr.difficulty !== undefined && tr.difficulty !== null && !TRAIL_DIFFICULTIES.includes(tr.difficulty)) errors.push(`${p}.trail.difficulty: ${TRAIL_DIFFICULTIES.join(', ')}`);
                if (tr.distanceKm !== undefined && tr.distanceKm !== null && !(isNum(tr.distanceKm) && tr.distanceKm > 0 && tr.distanceKm <= 5000)) errors.push(`${p}.trail.distanceKm: 0.1-5000 km`);
                if (tr.ascentM !== undefined && tr.ascentM !== null && !(isNum(tr.ascentM) && tr.ascentM >= 0 && tr.ascentM <= 15000)) errors.push(`${p}.trail.ascentM: 0-15000 m`);
                if (tr.elevationM !== undefined && tr.elevationM !== null && !(isNum(tr.elevationM) && tr.elevationM >= -500 && tr.elevationM <= 9000)) errors.push(`${p}.trail.elevationM: -500-9000 m`);
                if (tr.routeType !== undefined && tr.routeType !== null && !TRAIL_ROUTE_TYPES.includes(tr.routeType)) errors.push(`${p}.trail.routeType: ${TRAIL_ROUTE_TYPES.join(', ')}`);
                if (tr.sacScale !== undefined && tr.sacScale !== null) text(tr.sacScale, `${p}.trail.sacScale`, errors, { max: 40 });
            }
        }
        if (r.website !== undefined && r.website !== null && !isSafePublicUrl(r.website)) errors.push(`${p}.website: must be a public http(s) URL`);
        checkPicks(r.picks, `${p}.picks`, errors);
        if (r.wikidata !== undefined && r.wikidata !== null && !QID.test(r.wikidata)) errors.push(`${p}.wikidata: Q-id`);
        checkImage(r.image, `${p}.image`, errors);
        checkSources(r.sources, `${p}.sources`, sourceIds, errors);
    });

    const climateDest = new Set();
    climate.forEach((c, i) => {
        const p = `climate[${i}]`;
        if (!isObj(c) || !destIds.has(c.destinationId)) { errors.push(`${p}.destinationId: unknown destination`); return; }
        if (climateDest.has(c.destinationId)) errors.push(`${p}: duplicate climate for ${c.destinationId}`);
        climateDest.add(c.destinationId);
        if (!/^\d{4}-\d{4}$/.test(String(c.period || ''))) errors.push(`${p}.period: YYYY-YYYY`);
        if (!Array.isArray(c.months) || c.months.length !== 12) errors.push(`${p}.months: 12 months`);
        else c.months.forEach((m, k) => {
            if (!isObj(m) || ![m.tmax, m.tmin, m.precip].every(isNum) || m.tmax < -60 || m.tmax > 60 || m.tmin > m.tmax || m.precip < 0 || m.precip > 3000) errors.push(`${p}.months[${k}]: tmax, tmin and precip`);
        });
        checkSources(c.sources, `${p}.sources`, sourceIds, errors);
    });
    for (const d of dests) if (!climateDest.has(d.id)) warnings.push(`destination ${d.id} has no climate normals`);

    const counts = { destinations: dests.length, places: places.length, seasons: seasons.length, climate: climate.length };
    const manifest = isObj(pack) ? {
        id: pack.id, version: pack.version, title: pack.title, description: pack.description ?? null, countries: pack.countries,
        coverage: pack.coverage, builtAt: pack.builtAt ?? null, schemaVersion: doc.schema_version, sources: pack.sources, counts,
        travel: Array.isArray(pack.travel) && pack.travel.length ? pack.travel : [...TRAVEL_MODES],
    } : null;
    return { ok: errors.length === 0, errors: errors.slice(0, 50), warnings: warnings.slice(0, 50), counts, manifest };
};

// --- Text search ---

/** Lower case, accents and long vowels folded (Kyōto → kyoto), punctuation to spaces. */
export const foldText = (value) => String(value ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** The text a record is searched by. */
export const searchTextOf = (r) => foldText([r.name, r.localName, r.region, ...(r.categories || r.tags || []).map(c => CATEGORIES[c] || c), r.summary].filter(Boolean).join(' '));

const matchesQuery = (hay, q) => {
    const words = foldText(q).split(' ').filter(Boolean);
    return words.every(w => hay.includes(w));
};

// --- Season windows ---

const toDayOfYear = (mmdd) => {
    const [m, d] = mmdd.split('-').map(Number);
    let n = d;
    for (let k = 1; k < m; k++) n += daysInMonth(k, 2021); // a common year: 29 Feb maps onto 1 Mar's slot
    return n;
};
const dayDiff = (a, b) => {
    // Distance in days on a 365-day circle, signed so negative means "a is before b".
    let d = a - b;
    if (d > 182) d -= 365;
    if (d < -182) d += 365;
    return d;
};
const ymdParts = (iso) => { const m = YMD.exec(String(iso || '')); return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null; };
const weekdayOf = (y, m, d) => new Date(Date.UTC(y, m - 1, d)).getUTCDay();

/**
 * Whether a season window covers a calendar date (YYYY-MM-DD, a local date at the destination, never a UTC instant).
 * Returns { status: 'in' | 'edge' | 'out' | 'unknown', reason }. "edge" means it may or may not happen that day:
 * natural seasons vary from year to year, and some events are known only by month.
 */
export const seasonStatusOnDate = (season, isoDate) => {
    const parts = ymdParts(isoDate);
    if (!parts || !season?.window) return { status: 'unknown', reason: 'no date' };
    const [y, m, d] = parts;
    const w = season.window;
    const mmdd = `${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    switch (w.type) {
        case 'normal': {
            const day = toDayOfYear(mmdd);
            const s = toDayOfYear(w.start);
            const e = toDayOfYear(w.end);
            const inside = s <= e ? day >= s && day <= e : day >= s || day <= e;
            if (inside) return { status: 'in', reason: `within the ${w.period || 'long-term'} normal window` };
            const near = Math.min(Math.abs(dayDiff(day, s)), Math.abs(dayDiff(day, e)));
            if (near <= (w.spreadDays || 0)) return { status: 'edge', reason: 'just outside the normal window; varies from year to year' };
            return { status: 'out', reason: 'outside the normal window' };
        }
        case 'annual': {
            const day = toDayOfYear(mmdd);
            for (const r of w.ranges) {
                const s = toDayOfYear(r.start);
                const e = toDayOfYear(r.end);
                if (s <= e ? day >= s && day <= e : day >= s || day <= e) return { status: 'in', reason: 'on its yearly dates' };
            }
            return { status: 'out', reason: 'not on its yearly dates' };
        }
        case 'dated': {
            const years = new Set(w.ranges.flatMap(r => [Number(r.start.slice(0, 4)), Number(r.end.slice(0, 4))]));
            if (w.ranges.some(r => isoDate >= r.start && isoDate <= r.end)) return { status: 'in', reason: 'within the published dates' };
            if (!years.has(y)) return { status: 'unknown', reason: `dates for ${y} are not published in this pack` };
            return { status: 'out', reason: 'outside the published dates' };
        }
        case 'monthly':
            return d === w.day ? { status: 'in', reason: `held on the ${w.day} of each month` } : { status: 'out', reason: `held only on day ${w.day} of each month` };
        case 'nth-weekday': {
            if (m !== w.month) return { status: 'out', reason: 'other month' };
            // First day of the run: the nth given weekday of the month.
            let first = 1;
            while (weekdayOf(y, m, first) !== w.weekday) first++;
            const startDay = first + 7 * (w.nth - 1);
            if (startDay > daysInMonth(m, y)) return { status: 'unknown', reason: 'no such weekday this month' };
            return d >= startDay && d < startDay + w.days ? { status: 'in', reason: 'on its usual weekend' } : { status: 'out', reason: 'not on its usual days' };
        }
        case 'varies':
            return w.months.includes(m) ? { status: 'edge', reason: 'held in this month, exact dates vary by year' } : { status: 'out', reason: 'not held in this month' };
        default:
            return { status: 'unknown', reason: 'unknown window' };
    }
};

const ORDER = { in: 0, edge: 1, unknown: 2, out: 3 };

/** The best status over a date range (inclusive), checking every day: used for a trip's dates. Range is capped at 120 days. */
export const seasonStatusInRange = (season, startIso, endIso) => {
    const a = ymdParts(startIso);
    const b = ymdParts(endIso || startIso);
    if (!a || !b) return { status: 'unknown', reason: 'no dates' };
    let t = Date.UTC(a[0], a[1] - 1, a[2]);
    const end = Math.min(Date.UTC(b[0], b[1] - 1, b[2]), t + 119 * 86400000);
    let best = { status: 'out', reason: 'outside the window' };
    for (; t <= end; t += 86400000) {
        const iso = new Date(t).toISOString().slice(0, 10);
        const s = seasonStatusOnDate(season, iso);
        if (ORDER[s.status] < ORDER[best.status]) best = { ...s, date: iso };
        if (best.status === 'in') break;
    }
    return best;
};

/** The best status in a month of a given year. */
export const seasonStatusInMonth = (season, month, year) => {
    const m = String(month).padStart(2, '0');
    return seasonStatusInRange(season, `${year}-${m}-01`, `${year}-${m}-${String(daysInMonth(month, year)).padStart(2, '0')}`);
};

/**
 * The season status of a place for a trip window: a site without seasons is "always" (no constraint); a variant or
 * event takes the best status of its seasons and events. Returns null when there is no constraint.
 */
export const placeSeasonFit = (place, seasonsById, when) => {
    const ids = [...(place.seasons || []), ...(place.events || [])];
    if (ids.length === 0 || !when) return null;
    let best = null;
    for (const id of ids) {
        const s = seasonsById.get(id);
        if (!s) continue;
        const st = when.start ? seasonStatusInRange(s, when.start, when.end || when.start) : seasonStatusInMonth(s, when.month, when.year);
        if (!best || ORDER[st.status] < ORDER[best.status]) best = { ...st, seasonId: id, label: s.label };
    }
    return best;
};

/** Is this place gated by its season (variants and events only; a site's own seasons are highlights, not gates)? */
export const isSeasonGated = (place) => place.kind === 'variant' || place.kind === 'event';

// --- Filtering and ordering ---

/**
 * Filters and orders places. filters: { q, destinationId, categories[] (any of), setting, maxMinutes, priorities[],
 * kinds[], when: { month, year } | { start, end }, inSeasonOnly, includeOutOfSeason }. Out-of-season variants and
 * events are hidden unless includeOutOfSeason; a site is never hidden for its season. Returns the full ordered list
 * with `fit` attached; callers page it.
 */
export const filterPlaces = (places, seasonsById, filters = {}) => {
    const cats = new Set(filters.categories || []);
    const prios = new Set(filters.priorities || []);
    const kinds = new Set(filters.kinds || []);
    const diffs = new Set(Array.isArray(filters.difficulties) ? filters.difficulties : (filters.difficulty ? [filters.difficulty] : []));
    const out = [];
    for (const p of places) {
        if (filters.destinationId && p.destinationId !== filters.destinationId) continue;
        if (cats.size && !p.categories.some(c => cats.has(c))) continue;
        if (filters.setting && p.setting !== filters.setting && !(filters.setting !== 'mixed' && p.setting === 'mixed')) continue;
        if (filters.maxMinutes && (!p.duration || p.duration.min > filters.maxMinutes)) continue;
        if (prios.size && !prios.has(p.priority)) continue;
        if (kinds.size && !kinds.has(p.kind)) continue;
        if (diffs.size && (!p.trail?.difficulty || !diffs.has(p.trail.difficulty))) continue;
        if (filters.q && !matchesQuery(p.search || searchTextOf(p), filters.q)) continue;
        const fit = placeSeasonFit(p, seasonsById, filters.when);
        if (fit && isSeasonGated(p) && fit.status === 'out' && !filters.includeOutOfSeason) continue;
        if (filters.inSeasonOnly && (!fit || fit.status !== 'in')) continue;
        out.push({ place: p, fit });
    }
    // Iconic first, then highlights, then hidden gems and the rest; in-season variants before off-season ones; then name and id.
    out.sort((a, b) => (ORDER[a.fit?.status ?? 'in'] - ORDER[b.fit?.status ?? 'in'])
        || (PRIORITY_RANK[a.place.priority] - PRIORITY_RANK[b.place.priority])
        || a.place.name.localeCompare(b.place.name, 'en')
        || (a.place.id < b.place.id ? -1 : a.place.id > b.place.id ? 1 : 0));
    return out;
};

/** Destinations filtered by query, tag (any of) and kind; ordered by base first, then typical stay, then name. */
export const filterDestinations = (dests, filters = {}) => {
    const tags = new Set(filters.tags || []);
    const KIND = { base: 0, both: 1, daytrip: 2 };
    return dests
        .filter(d => (!filters.kind || d.kind === filters.kind || d.kind === 'both')
            && (!tags.size || d.tags.some(t => tags.has(t)))
            && (!filters.q || matchesQuery(d.search || searchTextOf(d), filters.q)))
        .sort((a, b) => (KIND[a.kind] - KIND[b.kind]) || ((b.stay?.typical ?? 0) - (a.stay?.typical ?? 0)) || a.name.localeCompare(b.name, 'en') || (a.id < b.id ? -1 : 1));
};

/** The climate month row of a destination, with its labelled source period. */
export const climateForMonth = (climate, month) => (climate && Array.isArray(climate.months) ? climate.months[month - 1] ?? null : null);

/** A Commons thumbnail URL for a file name (Special:FilePath redirects to the cached thumbnail). */
export const commonsThumbUrl = (file, width = 640) => `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(String(file).replace(/ /g, '_'))}?width=${width}`;
/** The Commons page of a file, for the credit link. */
export const commonsPageUrl = (file) => `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(String(file).replace(/ /g, '_'))}`;

// --- Read models (the API and local mode answer with the same shapes) ---

/** The trip window a query asks about: dates (start, end) or a month (month, year). Null when it names none. */
export const whenOf = (query, defaultYear) => {
    const q = query || {};
    const start = typeof q.start === 'string' && validYmd(q.start) ? q.start : null;
    if (start) return { start, end: typeof q.end === 'string' && validYmd(q.end) && q.end >= start ? q.end : start };
    const month = Number.parseInt(q.month, 10);
    if (!(month >= 1 && month <= 12)) return null;
    const year = Number.parseInt(q.year, 10);
    return { month, year: year >= 1900 && year <= 2200 ? year : defaultYear };
};

/** A place as lists show it: no sources detail and no long fields. */
export const placeCard = (p, fit) => ({
    id: p.id, destinationId: p.destinationId, kind: p.kind, parentId: p.parentId ?? null, concept: !!p.concept,
    name: p.name, localName: p.localName ?? null, categories: p.categories, summary: p.summary,
    lat: p.lat ?? null, lon: p.lon ?? null, duration: p.duration ?? null, setting: p.setting ?? null, priority: p.priority,
    hiddenGem: p.hiddenGem ?? null, booking: p.booking ?? null, image: p.image ?? null, heritage: p.heritage || [],
    trail: p.trail ?? null,
    seasons: p.seasons || [], events: p.events || [], hasHours: !!p.openingHours, hasPrice: !!p.price,
    fit: fit || null,
});

/** The seasons of a destination that are on (or may be on) during a trip window. */
export const seasonHighlights = (seasons, destinationId, when) => {
    if (!when) return [];
    return seasons
        .filter(s => s.destinationIds.includes(destinationId))
        .map(s => ({ id: s.id, label: s.label, kind: s.kind, ...(when.start ? seasonStatusInRange(s, when.start, when.end) : seasonStatusInMonth(s, when.month, when.year)) }))
        .filter(s => s.status === 'in' || s.status === 'edge')
        .sort((a, b) => (ORDER[a.status] - ORDER[b.status]) || (a.id < b.id ? -1 : 1));
};

/** A destination as the explorer lists it. */
export const destinationCard = (d, { climate = null, seasons = [], placeCount = 0, when = null } = {}) => ({
    id: d.id, name: d.name, localName: d.localName ?? null, region: d.region ?? null, countryCode: d.countryCode, kind: d.kind,
    stay: d.stay ?? null, dayTripFrom: d.dayTripFrom || [], tags: d.tags, summary: d.summary, image: d.image ?? null,
    lat: d.lat ?? null, lon: d.lon ?? null, placeCount,
    climateMonth: when?.month && climate ? { ...climateForMonth(climate, when.month), period: climate.period } : null,
    seasonHighlights: seasonHighlights(seasons, d.id, when),
});

/** Each season's status in the twelve months of a year: the destination's season calendar. */
export const seasonMonths = (seasons, year) => seasons.map(s => ({ id: s.id, months: Array.from({ length: 12 }, (_, i) => seasonStatusInMonth(s, i + 1, year).status) }));

/** The pack sources a place actually uses (its fields, its price and its seasons). */
export const sourcesUsedBy = (place, seasons, packSources) => {
    const used = new Set((place.sources || []).map(s => s.id));
    if (place.price?.source) used.add(place.price.source);
    if (place.openingHours?.source) used.add(place.openingHours.source);
    for (const s of seasons) for (const src of s.sources || []) used.add(src.id);
    return (packSources || []).filter(s => used.has(s.id));
};

const byId = (a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** Compares dotted numeric pack versions (`YYYY.MM.DD[.n]`), returning > 0 when a > b, < 0 when a < b, 0 when equal. */
export const compareVersions = (a, b) => {
    const pa = String(a || '').split('.').map(n => Number.parseInt(n, 10) || 0);
    const pb = String(b || '').split('.').map(n => Number.parseInt(n, 10) || 0);
    const len = Math.max(pa.length, pb.length);
    for (let i = 0; i < len; i++) {
        const diff = (pa[i] || 0) - (pb[i] || 0);
        if (diff !== 0) return diff;
    }
    return 0;
};

/**
 * An installed pack as a pack file again, from its stored manifest and records: what an admin downloads to keep, move
 * to another WanderGrid or check. Records come back sorted by id (the store keeps no order); the result re-installs.
 */
export const packFromCatalog = (manifest, { destinations = [], places = [], seasons = [], climate = [] } = {}) => {
    const pack = {
        id: manifest.id, version: manifest.version, title: manifest.title,
        ...(manifest.description ? { description: manifest.description } : {}),
        countries: manifest.countries,
        ...(Array.isArray(manifest.travel) && manifest.travel.length ? { travel: manifest.travel } : {}),
        coverage: manifest.coverage, sources: manifest.sources,
        ...(manifest.builtAt ? { builtAt: manifest.builtAt } : {}),
    };
    return {
        format: PACK_FORMAT, schema_version: manifest.schemaVersion || `${PACK_MAJOR}.0.0`, pack,
        destinations: [...destinations].sort(byId), places: [...places].sort(byId), seasons: [...seasons].sort(byId),
        climate: [...climate].sort((a, b) => (a.destinationId < b.destinationId ? -1 : a.destinationId > b.destinationId ? 1 : 0)),
    };
};

/**
 * Plain-text credits for a pack file: each source with its licence and attribution, then every image with its author
 * and licence. Shipped next to an exported pack so the attributions the licences ask for travel with the data.
 */
export const packCredits = (doc) => {
    const p = doc.pack;
    const lines = [`${p.title} destination pack, version ${p.version}`, ''];
    lines.push('Sources');
    for (const s of p.sources || []) {
        lines.push(`- ${s.name} (${s.url}). Licence: ${s.license}.${s.retrieved ? ` Retrieved ${s.retrieved}.` : ''}`);
        if (s.attribution) lines.push(`  ${s.attribution}`);
    }
    const images = [];
    const seen = new Set();
    for (const r of [...(doc.destinations || []), ...(doc.places || [])]) {
        const im = r.image;
        if (!im?.file || seen.has(im.file)) continue;
        seen.add(im.file);
        images.push(`- ${im.file}: ${im.credit || im.author || 'author not recorded'}, ${im.license} (${commonsPageUrl(im.file)})`);
    }
    if (images.length) lines.push('', `Images (Wikimedia Commons, ${images.length})`, ...images);
    return `${lines.join('\n')}\n`;
};
