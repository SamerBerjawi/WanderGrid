/**
 * Pack drafts made in the app (WG-29, decision D-34): the admin's edits on top of what the rules picked, the manifest a
 * published draft gets, and its version. Pure: no database, no network, no clock (dates are passed in).
 *
 * A draft keeps what the sources said (`gathered`, from packSources.gatherDraft) apart from what the admin changed
 * (`edits`), so a rebuild refreshes the first and keeps the second. An edited value is the admin's, not the rules':
 * it is marked `manual` and the built pack credits it to the editorial overlay, not to a rule.
 */
import { PRIORITIES, SEASON_KINDS, CATEGORIES, validMonthDay } from './packCore.mjs';

export const PACK_FOCUSES = Object.freeze(['balanced', 'nature-hiking', 'culture']);
export const DRAFT_STATUSES = Object.freeze(['building', 'ready', 'failed', 'cancelled']);
const ID = /^[a-z0-9][a-z0-9-]{0,63}$/;
const QID = /^Q[1-9]\d{0,11}$/;
const MARKUP = /[<>]/;
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max && !MARKUP.test(v);
const isRange = (r, max) => Array.isArray(r) && r.length === 3 && r.every(n => Number.isInteger(n) && n >= 0 && n <= max) && r[0] <= r[1] && r[1] <= r[2];
const isPublicUrl = (u) => { try { const x = new URL(u); return (x.protocol === 'https:' || x.protocol === 'http:') && !!x.hostname && x.hostname.includes('.'); } catch { return false; } };

export const EDIT_LIMITS = Object.freeze({ items: 400, added: 60, seasons: 40, summary: 600, name: 200, reason: 400 });

/**
 * What is wrong with an edits object, or null. Shape:
 *   destinations: { [id]: { off?, name?, summary?, nights?: [min, typical, max] } }
 *   places:       { [id]: { off?, name?, summary?, dur?: [min, typical, max] minutes, priority?, gemReason? } }
 *   added:        [{ id, qid, dest, entry }]  places the admin added by Wikidata id (entry made by the server)
 *   seasons:      [{ id, kind, label, dest: [ids], start: 'MM-DD', end: 'MM-DD', sourceName, sourceUrl, note? }]
 */
export function editsProblem(edits) {
    if (!isObj(edits)) return 'edits must be an object';
    const unknown = Object.keys(edits).filter(k => !['destinations', 'places', 'added', 'seasons'].includes(k));
    if (unknown.length) return `unknown edits: ${unknown.join(', ')}`;
    for (const table of ['destinations', 'places']) {
        const t = edits[table] ?? {};
        if (!isObj(t)) return `${table} must be an object`;
        if (Object.keys(t).length > EDIT_LIMITS.items) return `${table}: too many edits`;
        for (const [id, e] of Object.entries(t)) {
            if (!ID.test(id) || !isObj(e)) return `${table}.${id}: unknown entry`;
            const allowed = table === 'destinations' ? ['off', 'name', 'summary', 'nights'] : ['off', 'name', 'summary', 'dur', 'priority', 'gemReason'];
            const extra = Object.keys(e).filter(k => !allowed.includes(k));
            if (extra.length) return `${table}.${id}: unknown fields ${extra.join(', ')}`;
            if (e.off !== undefined && typeof e.off !== 'boolean') return `${table}.${id}.off: true or false`;
            if (e.name !== undefined && !isText(e.name, EDIT_LIMITS.name)) return `${table}.${id}.name: plain text up to ${EDIT_LIMITS.name} characters`;
            if (e.summary !== undefined && !isText(e.summary, EDIT_LIMITS.summary)) return `${table}.${id}.summary: plain text up to ${EDIT_LIMITS.summary} characters`;
            if (e.nights !== undefined && !isRange(e.nights, 30)) return `${table}.${id}.nights: [min, typical, max] nights, 0-30`;
            if (e.dur !== undefined && !isRange(e.dur, 24 * 60)) return `${table}.${id}.dur: [min, typical, max] minutes`;
            if (e.priority !== undefined && !PRIORITIES.includes(e.priority)) return `${table}.${id}.priority: ${PRIORITIES.join(', ')}`;
            if (e.gemReason !== undefined && !isText(e.gemReason, EDIT_LIMITS.reason)) return `${table}.${id}.gemReason: plain text`;
        }
    }
    const added = edits.added ?? [];
    if (!Array.isArray(added) || added.length > EDIT_LIMITS.added) return `added: up to ${EDIT_LIMITS.added} places`;
    for (const a of added) {
        if (!isObj(a) || !ID.test(a.id || '') || !QID.test(a.qid || '') || !ID.test(a.dest || '') || !isObj(a.entry)) return 'added: { id, qid, dest, entry }';
    }
    const seasons = edits.seasons ?? [];
    if (!Array.isArray(seasons) || seasons.length > EDIT_LIMITS.seasons) return `seasons: up to ${EDIT_LIMITS.seasons}`;
    for (const s of seasons) {
        if (!isObj(s) || !ID.test(s.id || '')) return 'seasons: each needs an id';
        if (!SEASON_KINDS.includes(s.kind)) return `seasons.${s.id}.kind: ${SEASON_KINDS.join(', ')}`;
        if (!isText(s.label, 120)) return `seasons.${s.id}.label: plain text`;
        if (!Array.isArray(s.dest) || !s.dest.length || s.dest.some(d => !ID.test(d))) return `seasons.${s.id}.dest: destination ids`;
        if (!validMonthDay(s.start) || !validMonthDay(s.end)) return `seasons.${s.id}: start and end as MM-DD`;
        // A window the admin adds must say where it comes from: nothing in a pack is unsourced.
        if (!isText(s.sourceName, 200) || !isPublicUrl(s.sourceUrl)) return `seasons.${s.id}: a source name and a public link`;
        if (s.note !== undefined && !isText(s.note, 400)) return `seasons.${s.id}.note: plain text`;
    }
    return null;
}

/**
 * The curated overlay and seasons buildPack takes: what the rules picked, with the admin's edits applied. Switched-off
 * destinations take their places with them; a day trip from a switched-off base is dropped.
 */
export function applyEdits(curated, edits = {}) {
    const dEdits = edits.destinations || {};
    const pEdits = edits.places || {};
    const destinations = [];
    for (const d of curated.destinations) {
        const e = dEdits[d.id] || {};
        if (e.off) continue;
        const manual = { ...(d.manual || {}) };
        const out = { ...d };
        if (e.name) { out.name = e.name; manual.name = true; }
        if (e.summary) { out.summary = e.summary; out.summaryBy = 'admin'; manual.summary = true; }
        if (e.nights) { out.nights = [...e.nights]; manual.nights = true; }
        if (Object.keys(manual).length) out.manual = manual;
        destinations.push(out);
    }
    const kept = new Set(destinations.map(d => d.id));
    for (const d of destinations) if (d.dayTripFrom?.length) d.dayTripFrom = d.dayTripFrom.filter(id => kept.has(id));

    const activities = [];
    const fromRules = curated.activities.map(a => ({ ...a }));
    const addedEntries = (edits.added || []).filter(a => kept.has(a.dest) && !fromRules.some(r => r.qid === a.qid)).map(a => ({ ...a.entry, id: a.id, qid: a.qid, dest: a.dest }));
    for (const a of [...fromRules, ...addedEntries]) {
        if (!kept.has(a.dest)) continue;
        const e = pEdits[a.id] || {};
        if (e.off) continue;
        const manual = { ...(a.manual || {}) };
        const out = { ...a };
        if (e.name) { out.name = e.name; manual.name = true; }
        if (e.summary) { out.summary = e.summary; out.summaryBy = 'admin'; manual.summary = true; }
        if (e.dur) { out.dur = [...e.dur]; manual.duration = true; }
        if (e.priority) { out.priority = e.priority; manual.priority = true; }
        if (out.priority === 'hidden-gem') {
            if (e.gemReason) { out.gemReason = e.gemReason; manual.priority = true; }
            if (!out.gemReason) out.priority = 'highlight';
        }
        if (Object.keys(manual).length) out.manual = manual;
        activities.push(out);
    }

    const autoSeasons = (curated.seasons || [])
        .filter(s => s.dest.some(d => kept.has(d)))
        .map(s => ({ ...s, dest: s.dest.filter(d => kept.has(d)) }));
    const adminSeasons = (edits.seasons || []).filter(s => s.dest.some(d => kept.has(d))).map((s, i) => ({
        id: s.id, kind: s.kind, label: s.label, dest: s.dest.filter(d => kept.has(d)),
        window: { type: 'annual', ranges: [{ start: s.start, end: s.end }] },
        confidence: 'documented', source: `admin-${i + 1}`, ref: s.sourceName, ...(s.note ? { note: s.note } : {}),
    }));
    const adminIds = new Set(adminSeasons.map(s => s.id));
    const seasons = [...autoSeasons.filter(s => !adminIds.has(s.id)), ...adminSeasons];
    return { curated: { ...curated, destinations, activities }, seasons: { seasons } };
}

/** The source registry of a built pack: what the builder read, plus one entry per source the admin named. */
export function draftSources(edits = {}, retrieved, { hasGeoapify = false } = {}) {
    const base = [
        { id: 'wikidata', name: 'Wikidata', url: 'https://www.wikidata.org/', license: 'CC0-1.0', attribution: null, retrieved },
        { id: 'commons', name: 'Wikimedia Commons', url: 'https://commons.wikimedia.org/', license: 'facts-only', attribution: 'Each image is credited to its author under its own licence, shown with the image.', retrieved },
        { id: 'wikivoyage', name: 'Wikivoyage (destinations, places and travel listings)', url: 'https://en.wikivoyage.org/', license: 'CC-BY-SA-4.0', attribution: 'Destination and place listings from Wikivoyage, CC BY-SA 4.0.', retrieved },
        { id: 'wikipedia', name: 'English Wikipedia (place and destination summaries)', url: 'https://en.wikipedia.org/', license: 'CC-BY-SA-4.0', attribution: 'Summaries from Wikipedia, CC BY-SA 4.0.', retrieved },
        { id: 'wikimedia-pageviews', name: 'Wikimedia Pageviews (monthly reader interest)', url: 'https://wikimedia.org/api/rest_v1/', license: 'CC0-1.0', attribution: null, retrieved },
        { id: 'nager', name: 'Nager.Date (public holidays)', url: 'https://date.nager.at/', license: 'MIT', attribution: null, retrieved },
        { id: 'osm', name: 'OpenStreetMap (opening hours, trails, nature features, accessibility and booking tags, via QLever / Overpass)', url: 'https://www.openstreetmap.org/', license: 'ODbL-1.0', attribution: '© OpenStreetMap contributors', retrieved },
        { id: 'open-meteo', name: 'Open-Meteo historical weather API (ERA5 reanalysis), monthly normals 1991-2020', url: 'https://open-meteo.com/en/docs/historical-weather-api', license: 'CC-BY-4.0', attribution: 'Weather data by Open-Meteo.com', retrieved },
        ...(hasGeoapify ? [{ id: 'geoapify', name: 'Geoapify Places (OpenStreetMap-derived POIs)', url: 'https://www.geoapify.com/', license: 'ODbL-1.0', attribution: 'Powered by Geoapify; © OpenStreetMap contributors', retrieved }] : []),
        { id: 'wandergrid-rules', name: 'WanderGrid pack builder rules', url: 'https://github.com/SamerBerjawi/WanderGrid/blob/main/docs/TRIP_STUDIO.md', license: 'editorial', attribution: 'Picks, categories, durations, stay lengths and priorities follow the builder rules; each value names its rule.', retrieved },
        { id: 'wandergrid-editorial', name: 'Edits by this WanderGrid\'s admin', url: 'https://github.com/SamerBerjawi/WanderGrid/blob/main/docs/TRIP_STUDIO.md', license: 'editorial', attribution: 'Values the admin changed in review.', retrieved },
    ];
    const admin = (edits.seasons || []).map((s, i) => ({ id: `admin-${i + 1}`, name: s.sourceName, url: s.sourceUrl, license: 'facts-only', attribution: null, retrieved }));
    return [...base, ...admin];
}

/**
 * The next version for a pack published on `today` (YYYY-MM-DD): YYYY.MM.DD, or YYYY.MM.DD.n when that day's version is
 * already installed, so servers always see a newer one.
 */
export function nextVersion(today, installedVersion) {
    const day = today.replace(/-/g, '.');
    if (!installedVersion || !installedVersion.startsWith(day)) return day;
    const n = Number(installedVersion.slice(day.length + 1)) || 0;
    return `${day}.${n + 1}`;
}

/** A pack id for a scope: the country code for one country, else the region's title. Bundled ids are not reused. */
export function packIdFor(scope, takenIds = []) {
    const base = scope.countries.length === 1 && !scope.voyageTitle
        ? scope.countries[0].code.toLowerCase()
        : String(scope.voyageTitle || scope.countries.map(c => c.code).join('-')).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || 'region';
    let id = /^[a-z]/.test(base) && base.length >= 2 ? base : `p-${base}`;
    for (let n = 2; takenIds.includes(id); n++) id = `${base.slice(0, 28)}-${n}`;
    return id;
}

/** A build request, checked: { title?, voyageTitle?, countries: [{ code, timezone }], focus?, includeTrails?, natureRadiusKm? }. Returns { scope } or { error }. */
export function readBuildRequest(body, { isTimeZone }) {
    if (!isObj(body)) return { error: 'Send the countries to build' };
    const countries = Array.isArray(body.countries) ? body.countries : [];
    if (!countries.length || countries.length > 6) return { error: 'Pick one to six countries' };
    const seen = new Set();
    for (const c of countries) {
        if (!isObj(c) || !/^[A-Z]{2}$/.test(c.code || '')) return { error: 'Each country needs its two-letter code' };
        if (seen.has(c.code)) return { error: `${c.code} is listed twice` };
        seen.add(c.code);
        if (!isTimeZone(c.timezone)) return { error: `${c.code}: pick its time zone` };
    }
    const voyageTitle = body.voyageTitle === undefined || body.voyageTitle === null || body.voyageTitle === '' ? null : String(body.voyageTitle).trim();
    if (voyageTitle !== null && (!isText(voyageTitle, 120) || /[[\]{}|#]/.test(voyageTitle))) return { error: 'The Wikivoyage article title is not valid' };
    if (countries.length > 1 && !voyageTitle) return { error: 'A pack across several countries needs its Wikivoyage region article' };
    const title = body.title ? String(body.title).trim() : null;
    if (title !== null && !isText(title, 120)) return { error: 'The title is not valid' };
    if (body.focus !== undefined && body.focus !== null && !PACK_FOCUSES.includes(body.focus)) return { error: 'Pack focus is not valid' };
    if (body.includeTrails !== undefined && typeof body.includeTrails !== 'boolean') return { error: 'includeTrails must be true or false' };
    let natureRadiusKm;
    if (body.natureRadiusKm !== undefined && body.natureRadiusKm !== null) {
        if (!Number.isInteger(body.natureRadiusKm) || body.natureRadiusKm < 8 || body.natureRadiusKm > 30) {
            return { error: 'Outdoor radius must be 8 to 30 km' };
        }
        natureRadiusKm = body.natureRadiusKm;
    }
    const focus = body.focus && PACK_FOCUSES.includes(body.focus) ? body.focus : undefined;
    return {
        scope: {
            voyageTitle,
            title,
            countries: countries.map(c => ({ code: c.code, timezone: c.timezone })),
            ...(focus && focus !== 'balanced' ? { focus } : {}),
            ...(body.includeTrails !== undefined ? { includeTrails: body.includeTrails } : {}),
            ...(natureRadiusKm !== undefined ? { natureRadiusKm } : {}),
        },
    };
}

/** The pack.json a draft builds with. */
export function draftManifest(draft, { version, retrieved }) {
    const countries = draft.scope.countries.map(c => c.code);
    const title = draft.title || draft.scope.title || draft.scope.voyageTitle || countries.join(', ');
    const hasGeoapify = Boolean(draft.gathered?.curated?.activities?.some(a => a.placeSource === 'geoapify'));
    return {
        id: draft.packId,
        version,
        title,
        description: `${title}, built in WanderGrid from Wikivoyage, Wikidata, OpenStreetMap and Open-Meteo by written rules and reviewed by this server's admin. Partial coverage: places and estimates follow the rules; prices, crowds and festival dates are only there when the admin added them with a source.`,
        countries,
        coverage: 'partial',
        build: { localLabel: 'local' },
        sources: draftSources(draft.edits, retrieved, { hasGeoapify }),
    };
}

/** Used categories, for the review screen's picker. */
export const CATEGORY_IDS = Object.freeze(Object.keys(CATEGORIES));
