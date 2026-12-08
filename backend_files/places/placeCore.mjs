// Places (WG-03): one identity for a real-world place, shared by the household, and the rules for telling whether two
// records are the same place. Pure, no dependencies beyond the shared geo core: the server, the app and local mode use
// this one module, so a match preview and a stored link agree.
//
// Matching never merges on its own. An exact provider id (Wikidata, OSM, a Studio pack place, ...) is the strongest
// evidence; otherwise distance (within 300 m), name and alias similarity, category and locality decide between
// `same`, `maybe` and `different`. Only `same` may be linked inside a user action without a review; `maybe` is shown
// for the person to decide. See docs/WANDERGRID_MASTER_ROADMAP.md, WG-03.
import { haversineM, isValidLatLon } from '../geo/geoCore.mjs';
import { captureProblem } from './captureCore.mjs';
import { designationsProblem } from './heritageCore.mjs';

export const PLACE_ID = /^place-[0-9a-z][0-9a-z-]{5,80}$/;
export const SAVED_PLACE_ID = /^saved-[0-9a-z][0-9a-z-]{5,80}$/;

/** Coarse kinds, enough to stop a station and a café beside it from matching. */
export const PLACE_CATEGORIES = Object.freeze(['sight', 'museum', 'nature', 'food', 'drink', 'shop', 'stay', 'transport', 'venue', 'city', 'other']);

/**
 * Providers whose ids a place may carry. Only ids are stored (D-14): no copied names, ratings or photos.
 * `studio` ids are `<packId>:<placeId>` from a Trip Studio pack.
 */
export const PLACE_PROVIDERS = Object.freeze({
    studio: /^[a-z][a-z0-9-]{1,31}:[A-Za-z0-9._:-]{1,160}$/,
    wikidata: /^Q[1-9][0-9]{0,11}$/,
    osm: /^(node|way|relation)\/[1-9][0-9]{0,15}$/,
    google: /^[A-Za-z0-9_-]{10,300}$/,
    tripadvisor: /^[1-9][0-9]{0,15}$/,
    geonames: /^[1-9][0-9]{0,15}$/,
});

/** Within this distance a place can be the same; past it, never. */
export const MATCH_RADIUS_M = 300;
export const LIMITS = Object.freeze({ name: 200, aliases: 20, refs: 20, locality: 120, note: 2000, tags: 20, tag: 40 });

/** Lower-case, accents off, punctuation to spaces. */
export const foldName = (value) => String(value ?? '')
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// Words that say what a place is rather than which one it is; dropped before names are compared.
const GENERIC = new Set(['the', 'le', 'la', 'les', 'l', 'de', 'du', 'des', 'of', 'and', 'et', 'van', 'het', 'der', 'die', 'das', 'el', 'il', 'lo', 'di', 'del', 'da']);
const tokens = (name) => foldName(name).split(' ').filter(t => t && !GENERIC.has(t));

const bigrams = (s) => {
    const out = new Map();
    const t = ` ${s} `;
    for (let i = 0; i < t.length - 1; i++) { const g = t.slice(i, i + 2); out.set(g, (out.get(g) || 0) + 1); }
    return out;
};
const dice = (a, b) => {
    if (!a || !b) return 0;
    if (a === b) return 1;
    const A = bigrams(a), B = bigrams(b);
    let shared = 0, total = 0;
    for (const [g, n] of A) { total += n; if (B.has(g)) shared += Math.min(n, B.get(g)); }
    for (const n of B.values()) total += n;
    return total ? (2 * shared) / total : 0;
};

/**
 * How alike two names are, 0..1. Equal after folding is 1; one name's words all inside the other's is 0.85 (e.g.
 * "Atomium" and "The Atomium Brussels"); otherwise the bigram Dice coefficient of the folded, generic-free names.
 */
export const nameSimilarity = (a, b) => {
    const fa = foldName(a), fb = foldName(b);
    if (!fa || !fb) return 0;
    if (fa === fb) return 1;
    const ta = tokens(a), tb = tokens(b);
    const ja = ta.join(' '), jb = tb.join(' ');
    if (ja && ja === jb) return 1;
    if (ta.length && tb.length) {
        const [small, big] = ta.length <= tb.length ? [ta, new Set(tb)] : [tb, new Set(ta)];
        if (small.every(t => big.has(t))) return 0.85;
    }
    return Math.round(dice(ja || fa, jb || fb) * 1000) / 1000;
};

/** Every name a place goes by. */
export const namesOf = (p) => [p?.name, ...(Array.isArray(p?.aliases) ? p.aliases : [])].filter(n => typeof n === 'string' && n.trim());

const bestNameScore = (a, b) => {
    let best = 0;
    for (const x of namesOf(a)) for (const y of namesOf(b)) { const s = nameSimilarity(x, y); if (s > best) best = s; }
    return best;
};

/** `provider:externalId` for a valid ref, else null. */
export const refKey = (ref) => {
    if (!ref || typeof ref !== 'object') return null;
    const pattern = PLACE_PROVIDERS[ref.provider];
    if (!pattern || typeof ref.externalId !== 'string' || !pattern.test(ref.externalId)) return null;
    return `${ref.provider}:${ref.externalId}`;
};

const refsOf = (p) => (Array.isArray(p?.refs) ? p.refs : []).filter(r => refKey(r));

/**
 * Whether `a` and `b` are the same place. Returns { verdict, distanceM, nameScore, reasons }:
 *  - `same`: a shared provider id, or a near-identical name very close by with nothing contradicting it;
 *  - `maybe`: close and alike enough for a person to decide;
 *  - `different`: everything else, including two different ids from the same provider.
 */
export const comparePlaces = (a, b) => {
    const reasons = [];
    const distanceM = isValidLatLon(a?.lat, a?.lon) && isValidLatLon(b?.lat, b?.lon) ? Math.round(haversineM(a.lat, a.lon, b.lat, b.lon) * 10) / 10 : null;
    const nameScore = bestNameScore(a, b);
    const ra = refsOf(a), rb = refsOf(b);
    const keysB = new Set(rb.map(refKey));
    const shared = ra.find(r => keysB.has(refKey(r)));
    if (shared) return { verdict: 'same', distanceM, nameScore, reasons: [`same ${shared.provider} id`] };
    const conflicting = ra.find(r => rb.some(s => s.provider === r.provider && s.provider !== 'studio'));
    if (conflicting) return { verdict: 'different', distanceM, nameScore, reasons: [`different ${conflicting.provider} ids`] };

    if (distanceM === null) return { verdict: 'different', distanceM, nameScore, reasons: ['no position'] };
    if (distanceM > MATCH_RADIUS_M) return { verdict: 'different', distanceM, nameScore, reasons: [`${Math.round(distanceM)} m apart`] };
    reasons.push(`${Math.round(distanceM)} m apart`);
    if (a.countryCode && b.countryCode && String(a.countryCode).toUpperCase() !== String(b.countryCode).toUpperCase()) {
        return { verdict: 'different', distanceM, nameScore, reasons: [...reasons, 'different countries'] };
    }
    let penalty = 0;
    if (a.category && b.category && a.category !== b.category) { penalty += 0.15; reasons.push('different categories'); }
    if (a.locality && b.locality && foldName(a.locality) !== foldName(b.locality)) { penalty += 0.1; reasons.push('different localities'); }
    reasons.push(nameScore >= 1 ? 'same name' : `names ${Math.round(nameScore * 100)}% alike`);
    const score = nameScore - penalty;
    if ((score >= 0.95 && distanceM <= 150) || (score >= 0.85 && distanceM <= 50)) return { verdict: 'same', distanceM, nameScore, reasons };
    if (score >= 0.5 || (nameScore >= 0.3 && distanceM <= 30)) return { verdict: 'maybe', distanceM, nameScore, reasons };
    return { verdict: 'different', distanceM, nameScore, reasons };
};

const VERDICT_RANK = { same: 0, maybe: 1, different: 2 };

/**
 * The places in `pool` that could be `candidate`, best first, `different` ones left out. Places merged into another
 * are skipped: their survivor stands for them.
 */
export const findMatches = (candidate, pool, { limit = 10 } = {}) => pool
    .filter(p => p && !p.mergedInto && p.id !== candidate?.id)
    .map(place => ({ place, ...comparePlaces(candidate, place) }))
    .filter(m => m.verdict !== 'different')
    .sort((x, y) => VERDICT_RANK[x.verdict] - VERDICT_RANK[y.verdict] || y.nameScore - x.nameScore || (x.distanceM ?? 1e9) - (y.distanceM ?? 1e9))
    .slice(0, limit);

/** Follows `mergedInto` to the surviving place. Stops on a loop or a missing place. */
export const resolvePlace = (id, byId) => {
    const seen = new Set();
    let current = byId.get(id) || null;
    while (current && current.mergedInto && !seen.has(current.id)) {
        seen.add(current.id);
        const next = byId.get(current.mergedInto);
        if (!next) break;
        current = next;
    }
    return current;
};

const isText = (v, max) => v === undefined || v === null || (typeof v === 'string' && v.length <= max);
const DANGEROUS = new Set(['__proto__', 'constructor', 'prototype']);
const hasDangerousKey = (v, depth = 0) => !!v && typeof v === 'object' && depth <= 8 && Object.keys(v).some(k => DANGEROUS.has(k) || hasDangerousKey(v[k], depth + 1));

/** A shared place record's problem, or null. Server and local mode both call this before storing. */
export const placeProblem = (r) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return 'place must be an object';
    if (typeof r.id !== 'string' || !PLACE_ID.test(r.id)) return 'id must look like place-<uuid>';
    if (typeof r.name !== 'string' || !r.name.trim() || r.name.length > LIMITS.name) return `name is required (max ${LIMITS.name} characters)`;
    if (!isValidLatLon(r.lat, r.lon)) return 'lat/lon must be a position in degrees';
    if (r.aliases !== undefined && r.aliases !== null) {
        if (!Array.isArray(r.aliases) || r.aliases.length > LIMITS.aliases || !r.aliases.every(a => typeof a === 'string' && a.trim() && a.length <= LIMITS.name)) return `aliases must be a list of at most ${LIMITS.aliases} names`;
    }
    if (r.category !== undefined && r.category !== null && !PLACE_CATEGORIES.includes(r.category)) return `category must be one of ${PLACE_CATEGORIES.join(', ')}`;
    if (r.countryCode !== undefined && r.countryCode !== null && (typeof r.countryCode !== 'string' || !/^[A-Za-z]{2}$/.test(r.countryCode))) return 'countryCode must be two letters';
    if (!isText(r.locality, LIMITS.locality)) return `locality must be text (max ${LIMITS.locality} characters)`;
    if (r.refs !== undefined && r.refs !== null) {
        if (!Array.isArray(r.refs) || r.refs.length > LIMITS.refs) return `refs must be a list of at most ${LIMITS.refs}`;
        const keys = new Set();
        for (const ref of r.refs) {
            const key = refKey(ref);
            if (!key) return `each ref needs a known provider (${Object.keys(PLACE_PROVIDERS).join(', ')}) and a valid id`;
            if (Object.keys(ref).some(k => k !== 'provider' && k !== 'externalId')) return 'refs hold only provider and externalId';
            if (keys.has(key)) return `ref ${key} is listed twice`;
            keys.add(key);
        }
    }
    if (r.mergedInto !== undefined && r.mergedInto !== null && (typeof r.mergedInto !== 'string' || !PLACE_ID.test(r.mergedInto) || r.mergedInto === r.id)) return 'mergedInto must be another place id';
    // How the place first came in (WG-05): a pasted link, coordinates, a Plus Code, a searched name or a file.
    if (r.capture !== undefined && r.capture !== null) { const p = captureProblem(r.capture); if (p) return p; }
    // Heritage designations read from Wikidata (WG-30).
    { const p = designationsProblem(r.designations, r.designationsRead); if (p) return p; }
    if (hasDangerousKey(r)) return 'keys named __proto__, constructor or prototype are not allowed';
    return null;
};

/** A personal saved-place record's problem, or null. */
export const savedPlaceProblem = (r) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return 'saved place must be an object';
    if (typeof r.id !== 'string' || !SAVED_PLACE_ID.test(r.id)) return 'id must look like saved-<uuid>';
    if (typeof r.placeId !== 'string' || !PLACE_ID.test(r.placeId)) return 'placeId must be a place id';
    if (!isText(r.note, LIMITS.note)) return `note must be text (max ${LIMITS.note} characters)`;
    if (r.tags !== undefined && r.tags !== null) {
        if (!Array.isArray(r.tags) || r.tags.length > LIMITS.tags || !r.tags.every(t => typeof t === 'string' && t.trim() && t.length <= LIMITS.tag)) return `tags must be a list of at most ${LIMITS.tags} short words`;
    }
    if (r.rating !== undefined && r.rating !== null && !(Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5)) return 'rating must be 1 to 5';
    if (hasDangerousKey(r)) return 'keys named __proto__, constructor or prototype are not allowed';
    return null;
};

const uniqueNames = (list, exclude) => {
    const seen = new Set(exclude.map(foldName));
    const out = [];
    for (const n of list) { const f = foldName(n); if (f && !seen.has(f)) { seen.add(f); out.push(n); } }
    return out;
};

/**
 * Merges `source` into `target`. The target gains the source's names as aliases, its provider ids and any of
 * category, country and locality it lacks; it remembers exactly what it gained so `unmergePlaces` can give it back.
 * The source is kept, marked `mergedInto`, so links to it still resolve and the merge can be undone.
 */
export const mergePlaces = (target, source) => {
    if (!target || !source || target.id === source.id) throw new Error('merge needs two different places');
    if (target.mergedInto || source.mergedInto) throw new Error('a place that is already merged cannot be merged again');
    const targetKeys = new Set(refsOf(target).map(refKey));
    const addedRefs = refsOf(source).filter(r => !targetKeys.has(refKey(r))).map(r => ({ provider: r.provider, externalId: r.externalId }));
    const addedAliases = uniqueNames(namesOf(source), namesOf(target)).slice(0, Math.max(0, LIMITS.aliases - (target.aliases || []).length));
    const filled = {};
    for (const field of ['category', 'countryCode', 'locality']) if (!target[field] && source[field]) filled[field] = source[field];
    // Designations travel with the Wikidata id they were read for.
    if (!target.designations?.length && source.designations?.length) { filled.designations = source.designations; filled.designationsRead = source.designationsRead; }
    const merged = [...(Array.isArray(target.merged) ? target.merged : []), { id: source.id, addedAliases, addedRefs, filled: Object.keys(filled) }];
    return {
        target: { ...target, ...filled, aliases: [...(target.aliases || []), ...addedAliases], refs: [...refsOf(target), ...addedRefs].slice(0, LIMITS.refs), merged },
        source: { ...source, mergedInto: target.id },
    };
};

/** Undoes `mergePlaces`: the target gives back what it gained from `source`, and the source stands alone again. */
export const unmergePlaces = (target, source) => {
    const entry = (target?.merged || []).find(m => m.id === source?.id);
    if (!entry || source.mergedInto !== target.id) throw new Error('these places are not merged');
    const dropAliases = new Set(entry.addedAliases.map(foldName));
    const dropRefs = new Set(entry.addedRefs.map(refKey));
    const next = { ...target, aliases: (target.aliases || []).filter(a => !dropAliases.has(foldName(a))), refs: refsOf(target).filter(r => !dropRefs.has(refKey(r))), merged: target.merged.filter(m => m !== entry) };
    for (const field of entry.filled) if (JSON.stringify(next[field]) === JSON.stringify(source[field])) delete next[field];
    if (!next.merged.length) delete next.merged;
    const { mergedInto, ...rest } = source;
    return { target: next, source: rest };
};
