// Collections (WG-04): a member's named lists of places. A manual collection keeps the places the member put in it, in
// their order; a smart collection keeps a rule and is worked out each time it is read, so it cannot hold a place
// twice and follows edits, merges and catalog updates without being rewritten. Rules have a version and a fixed list
// of fields; anything else is refused. Pure: the server, the app and local mode share this module.
import { PLACE_ID, PLACE_CATEGORIES, LIMITS, resolvePlace } from './placeCore.mjs';
import { haversineM, isValidLatLon } from '../geo/geoCore.mjs';
import { visitSummary } from './visitCore.mjs';

export const COLLECTION_ID = /^collection-[0-9a-z][0-9a-z-]{5,80}$/;
export const COLLECTION_KINDS = Object.freeze(['manual', 'smart']);
export const RULE_VERSION = 1;
export const RULE_FIELDS = Object.freeze(['category', 'tag', 'country', 'state', 'month', 'rating', 'near']);
/** My relation to a place: saved it, been there, saved but not been yet, or skipped it (and never been). */
export const PLACE_STATES = Object.freeze(['saved', 'visited', 'not_visited', 'skipped']);
export const COLLECTION_LIMITS = Object.freeze({ name: 120, description: 1000, places: 2000, conditions: 12, values: 50 });

const DANGEROUS = new Set(['__proto__', 'constructor', 'prototype']);
const hasDangerousKey = (v, depth = 0) => !!v && typeof v === 'object' && depth <= 8 && Object.keys(v).some(k => DANGEROUS.has(k) || hasDangerousKey(v[k], depth + 1));
const isText = (v, max) => v === undefined || v === null || (typeof v === 'string' && v.length <= max);
const COUNTRY = /^[A-Z]{2}$/;

const valuesProblem = (field, values, check, what) => {
    if (!Array.isArray(values) || values.length === 0 || values.length > COLLECTION_LIMITS.values) return `${field} needs 1 to ${COLLECTION_LIMITS.values} values`;
    if (!values.every(check)) return `${field} values must be ${what}`;
    return null;
};

/** One condition's problem, or null. */
export const conditionProblem = (c) => {
    if (!c || typeof c !== 'object' || Array.isArray(c)) return 'each condition must be an object';
    if (!RULE_FIELDS.includes(c.field)) return `field must be one of ${RULE_FIELDS.join(', ')}`;
    switch (c.field) {
        case 'category': return valuesProblem('category', c.values, v => PLACE_CATEGORIES.includes(v), `one of ${PLACE_CATEGORIES.join(', ')}`);
        case 'tag': return valuesProblem('tag', c.values, v => typeof v === 'string' && v.trim() && v.length <= LIMITS.tag, `words of at most ${LIMITS.tag} characters`);
        case 'country': return valuesProblem('country', c.values, v => typeof v === 'string' && COUNTRY.test(v), 'two-letter country codes');
        case 'state': return valuesProblem('state', c.values, v => PLACE_STATES.includes(v), `one of ${PLACE_STATES.join(', ')}`);
        case 'month': return valuesProblem('month', c.values, v => Number.isInteger(v) && v >= 1 && v <= 12, 'months 1 to 12');
        case 'rating': return Number.isInteger(c.min) && c.min >= 1 && c.min <= 5 ? null : 'rating needs min 1 to 5';
        case 'near': {
            if (!isValidLatLon(c.lat, c.lon)) return 'near needs a valid lat and lon';
            if (typeof c.km !== 'number' || !(c.km > 0) || c.km > 20000) return 'near needs km between 0 and 20000';
            if (!isText(c.label, 200)) return 'near label must be text';
            if (c.placeId !== undefined && c.placeId !== null && (typeof c.placeId !== 'string' || !PLACE_ID.test(c.placeId))) return 'near placeId must be a place id';
            return null;
        }
        default: return 'unknown field';
    }
};

/** A smart rule's problem, or null. */
export const ruleProblem = (rule) => {
    if (!rule || typeof rule !== 'object' || Array.isArray(rule)) return 'rule must be an object';
    if (rule.v !== RULE_VERSION) return `rule version must be ${RULE_VERSION}`;
    if (rule.match !== 'all' && rule.match !== 'any') return 'rule match must be all or any';
    if (!Array.isArray(rule.conditions) || rule.conditions.length === 0 || rule.conditions.length > COLLECTION_LIMITS.conditions) return `rule needs 1 to ${COLLECTION_LIMITS.conditions} conditions`;
    for (const c of rule.conditions) { const p = conditionProblem(c); if (p) return p; }
    return null;
};

/** A collection record's problem, or null. Server and local mode both call this before storing. */
export const collectionProblem = (r) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return 'collection must be an object';
    if (typeof r.id !== 'string' || !COLLECTION_ID.test(r.id)) return 'id must look like collection-<uuid>';
    if (typeof r.name !== 'string' || !r.name.trim() || r.name.length > COLLECTION_LIMITS.name) return `name is required (max ${COLLECTION_LIMITS.name} characters)`;
    if (!isText(r.description, COLLECTION_LIMITS.description)) return `description must be text (max ${COLLECTION_LIMITS.description} characters)`;
    if (!COLLECTION_KINDS.includes(r.kind)) return 'kind must be manual or smart';
    if (r.kind === 'manual') {
        if (!Array.isArray(r.placeIds) || r.placeIds.length > COLLECTION_LIMITS.places) return `placeIds must be a list (max ${COLLECTION_LIMITS.places})`;
        if (!r.placeIds.every(id => typeof id === 'string' && PLACE_ID.test(id))) return 'placeIds must be place ids';
        if (new Set(r.placeIds).size !== r.placeIds.length) return 'a place can be in a collection only once';
        if (r.rule !== undefined && r.rule !== null) return 'a manual collection has no rule';
    } else {
        const p = ruleProblem(r.rule);
        if (p) return p;
        if (r.placeIds !== undefined && r.placeIds !== null) return 'a smart collection has no placeIds';
    }
    if (hasDangerousKey(r)) return 'keys named __proto__, constructor or prototype are not allowed';
    return null;
};

/** A manual list with duplicates removed (also after merges, when `resolve` is given), order kept. */
export const dedupePlaceIds = (ids, resolve = (id) => id) => {
    const seen = new Set();
    const out = [];
    for (const id of ids || []) { const r = resolve(id); if (r && !seen.has(r)) { seen.add(r); out.push(r); } }
    return out;
};

/**
 * What a rule needs to know about the member: the household's places, the member's saved places and visits.
 * Smart collections look only at the member's own places: saved, or with a visit.
 */
export const ruleContext = ({ places, saved, visits }) => {
    const byId = new Map((places || []).map(p => [p.id, p]));
    const resolve = (id) => resolvePlace(id, byId)?.id || null;
    const savedByPlace = new Map();
    for (const s of saved || []) { const id = resolve(s.placeId); if (id && !savedByPlace.has(id)) savedByPlace.set(id, s); }
    const summary = visitSummary(visits || [], (id) => resolve(id) || id);
    const mine = new Set([...savedByPlace.keys(), ...[...summary.keys()].filter(id => byId.has(id))]);
    return { byId, resolve, savedByPlace, summary, mine };
};

const stateOf = (id, ctx) => {
    const s = ctx.summary.get(id);
    const states = [];
    if (ctx.savedByPlace.has(id)) states.push('saved');
    if (s?.visited) states.push('visited');
    else if (ctx.savedByPlace.has(id)) states.push('not_visited');
    if (s?.skipped && !s.visited) states.push('skipped');
    return states;
};

const fold = (t) => String(t).trim().toLowerCase();

/** Whether one place meets one condition. */
export const meets = (place, c, ctx) => {
    const id = place.id;
    switch (c.field) {
        case 'category': return !!place.category && c.values.includes(place.category);
        case 'tag': {
            const tags = new Set((ctx.savedByPlace.get(id)?.tags || []).map(fold));
            return c.values.some(v => tags.has(fold(v)));
        }
        case 'country': return !!place.countryCode && c.values.includes(String(place.countryCode).toUpperCase());
        case 'state': { const states = stateOf(id, ctx); return c.values.some(v => states.includes(v)); }
        case 'month': { const months = ctx.summary.get(id)?.months; return !!months && c.values.some(m => months.has(m)); }
        case 'rating': {
            const own = ctx.savedByPlace.get(id)?.rating ?? ctx.summary.get(id)?.bestRating ?? null;
            return own !== null && own >= c.min;
        }
        case 'near': return haversineM(c.lat, c.lon, place.lat, place.lon) <= c.km * 1000;
        default: return false;
    }
};

const byName = (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id);

/** The places a smart rule selects from the member's own places, by name. */
export const evaluateRule = (rule, ctx) => {
    if (ruleProblem(rule)) return [];
    const out = [];
    for (const id of ctx.mine) {
        const place = ctx.byId.get(id);
        if (!place || place.mergedInto) continue;
        const hits = rule.conditions.map(c => meets(place, c, ctx));
        if (rule.match === 'all' ? hits.every(Boolean) : hits.some(Boolean)) out.push(place);
    }
    return out.sort(byName);
};

/**
 * The places in a collection, as live records. Manual: in the member's order, merged places followed to the place
 * they became, duplicates and missing places dropped. Smart: the rule over the member's places.
 */
export const collectionPlaces = (collection, ctx) => {
    if (!collection) return [];
    if (collection.kind === 'smart') return evaluateRule(collection.rule, ctx);
    return dedupePlaceIds(collection.placeIds, ctx.resolve).map(id => ctx.byId.get(id)).filter(p => p && !p.mergedInto);
};

/** A manual collection with a place added at the end (no-op when it is already there, also via a merge). */
export const withPlace = (collection, placeId, resolve = (id) => id) => {
    const ids = dedupePlaceIds(collection.placeIds, resolve);
    const id = resolve(placeId) || placeId;
    return ids.includes(id) ? { ...collection, placeIds: ids } : { ...collection, placeIds: [...ids, id] };
};

/** A manual collection without a place (or any id that resolves to it). */
export const withoutPlace = (collection, placeId, resolve = (id) => id) => {
    const target = resolve(placeId) || placeId;
    return { ...collection, placeIds: (collection.placeIds || []).filter(id => id !== placeId && resolve(id) !== target) };
};
