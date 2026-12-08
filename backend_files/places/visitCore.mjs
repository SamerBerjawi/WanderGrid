// Visits (WG-04): what a member actually did at a place, kept apart from what a trip planned.
//
// A visit record exists only when the member says something happened: they went (`visited`), they chose not to go
// (`skipped`), or it fell through (`canceled`). "Planned" and "Did you go?" are worked out from trip items linked to
// a place (WG-03 `placeId`), never stored, so a date passing can never turn a plan into a confirmed visit. Atlas
// country and city history is untouched. Pure: the server, the app and local mode share this module.
import { PLACE_ID, LIMITS } from './placeCore.mjs';

export const VISIT_ID = /^visit-[0-9a-z][0-9a-z-]{5,80}$/;
export const VISIT_OUTCOMES = Object.freeze(['visited', 'skipped', 'canceled']);
export const VISIT_PRECISIONS = Object.freeze(['day', 'month', 'year']);
export const VISIT_SOURCES = Object.freeze(['manual', 'trip']);
export const VISIT_ITEM_KINDS = Object.freeze(['activity', 'stop', 'stay']);

const DATE_BY_PRECISION = {
    day: /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/,
    month: /^\d{4}-(0[1-9]|1[0-2])$/,
    year: /^\d{4}$/,
};
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIMEZONE = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/;
const DANGEROUS = new Set(['__proto__', 'constructor', 'prototype']);
const hasDangerousKey = (v, depth = 0) => !!v && typeof v === 'object' && depth <= 8 && Object.keys(v).some(k => DANGEROUS.has(k) || hasDangerousKey(v[k], depth + 1));
const isText = (v, max) => v === undefined || v === null || (typeof v === 'string' && v.length <= max);
const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200;

/** A visit record's problem, or null. Server and local mode both call this before storing. */
export const visitProblem = (r) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return 'visit must be an object';
    if (typeof r.id !== 'string' || !VISIT_ID.test(r.id)) return 'id must look like visit-<uuid>';
    if (typeof r.placeId !== 'string' || !PLACE_ID.test(r.placeId)) return 'placeId must be a place id';
    if (!VISIT_OUTCOMES.includes(r.outcome)) return `outcome must be one of ${VISIT_OUTCOMES.join(', ')}`;
    const precision = r.precision ?? 'day';
    if (!VISIT_PRECISIONS.includes(precision)) return `precision must be one of ${VISIT_PRECISIONS.join(', ')}`;
    if (typeof r.date !== 'string' || !DATE_BY_PRECISION[precision].test(r.date)) return `date must look like ${precision === 'day' ? 'YYYY-MM-DD' : precision === 'month' ? 'YYYY-MM' : 'YYYY'} for precision ${precision}`;
    if (r.time !== undefined && r.time !== null) {
        if (precision !== 'day') return 'a time needs day precision';
        if (typeof r.time !== 'string' || !TIME.test(r.time)) return 'time must look like HH:MM';
    }
    if (r.timezone !== undefined && r.timezone !== null && (typeof r.timezone !== 'string' || !TIMEZONE.test(r.timezone))) return 'timezone must be an IANA name such as Europe/Brussels';
    const hasTrip = r.tripId !== undefined && r.tripId !== null;
    const hasItem = r.itemId !== undefined && r.itemId !== null;
    if (hasTrip !== hasItem) return 'tripId and itemId go together';
    if (hasTrip && (!isId(r.tripId) || !isId(r.itemId))) return 'tripId and itemId must be ids';
    if (r.itemKind !== undefined && r.itemKind !== null && (!hasTrip || !VISIT_ITEM_KINDS.includes(r.itemKind))) return `itemKind must be one of ${VISIT_ITEM_KINDS.join(', ')} and needs a trip item`;
    if (r.rating !== undefined && r.rating !== null) {
        if (!(Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5)) return 'rating must be 1 to 5';
        if (r.outcome !== 'visited') return 'only a visit that happened can be rated';
    }
    if (!isText(r.note, LIMITS.note)) return `note must be text (max ${LIMITS.note} characters)`;
    if (r.source !== undefined && r.source !== null && !VISIT_SOURCES.includes(r.source)) return `source must be one of ${VISIT_SOURCES.join(', ')}`;
    if (hasDangerousKey(r)) return 'keys named __proto__, constructor or prototype are not allowed';
    return null;
};

/** The key that makes "one visit per member per trip item": null for a visit not tied to a trip item. */
export const tripItemKey = (v) => (v && v.tripId && v.itemId ? `${v.tripId}/${v.itemId}` : null);

/** Newest first. Dates of different precision compare as text, so 2024 sorts before 2024-05 within the same year. */
export const sortVisits = (visits) => [...visits].sort((a, b) =>
    (b.date || '').localeCompare(a.date || '') || (b.time || '').localeCompare(a.time || '') || a.id.localeCompare(b.id));

/** The year of a visit (for the timeline), or null. */
export const visitYear = (v) => (v && typeof v.date === 'string' && /^\d{4}/.test(v.date) ? Number(v.date.slice(0, 4)) : null);

/** The months (1–12) a visit counts for: one for day/month precision, none for a year. */
export const visitMonth = (v) => (v && typeof v.date === 'string' && v.date.length >= 7 ? Number(v.date.slice(5, 7)) : null);

const travelsOn = (participants, memberId) => !Array.isArray(participants) || participants.length === 0 || !memberId || participants.includes(memberId);

/**
 * Trip items linked to a place that the member takes part in: activities (their date), stays (check-in to check-out)
 * and route stops (start to end). `resolve` maps a place id to its surviving id after merges.
 */
export const linkedTripItems = (trips, memberId, resolve = (id) => id) => {
    const out = [];
    for (const trip of trips || []) {
        if (!trip || !trip.id) continue;
        const base = { tripId: trip.id, tripName: trip.name || '' };
        for (const a of trip.activities || []) {
            if (!a?.placeId || !a.date || !travelsOn(a.participants, memberId)) continue;
            out.push({ ...base, itemId: a.id, kind: 'activity', placeId: resolve(a.placeId), name: a.title || a.location || '', date: a.date, endDate: a.date, time: a.time || null });
        }
        for (const s of trip.accommodations || []) {
            if (!s?.placeId || !s.checkInDate || !travelsOn(s.participants, memberId)) continue;
            out.push({ ...base, itemId: s.id, kind: 'stay', placeId: resolve(s.placeId), name: s.name || '', date: s.checkInDate, endDate: s.checkOutDate || s.checkInDate, time: null });
        }
        for (const l of trip.locations || []) {
            if (!l?.placeId || !l.startDate) continue;
            out.push({ ...base, itemId: l.id, kind: 'stop', placeId: resolve(l.placeId), name: l.name || '', date: l.startDate, endDate: l.endDate || l.startDate, time: null });
        }
    }
    return out.filter(i => i.itemId && /^\d{4}-\d{2}-\d{2}/.test(i.date));
};

/**
 * Splits linked trip items into `planned` (not over yet) and `prompts` ("Did you go?": over, and the member has not
 * answered). Answered items are left out of both. Nothing here writes a visit: only the member's answer does.
 * `today` is the member's local date (YYYY-MM-DD).
 */
export const visitStatus = (items, visits, today) => {
    const answered = new Set((visits || []).map(tripItemKey).filter(Boolean));
    const planned = [];
    const prompts = [];
    for (const item of items) {
        if (answered.has(`${item.tripId}/${item.itemId}`)) continue;
        const end = (item.endDate || item.date).slice(0, 10);
        if (end >= today) planned.push(item);
        else prompts.push(item);
    }
    const byDate = (a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name);
    return { planned: planned.sort(byDate), prompts: prompts.sort((a, b) => byDate(b, a)) };
};

/**
 * The visit that answering a prompt writes. A day-precision date from the item, the trip item link, `source: 'trip'`.
 * A multi-day stay or stop records its first day; the member can edit it.
 */
export const visitFromPrompt = (item, outcome, { id, rating, note, timezone } = {}) => ({
    id,
    placeId: item.placeId,
    outcome,
    date: item.date.slice(0, 10),
    precision: 'day',
    ...(item.time && TIME.test(item.time) ? { time: item.time } : {}),
    ...(timezone ? { timezone } : {}),
    tripId: item.tripId,
    itemId: item.itemId,
    itemKind: item.kind,
    ...(outcome === 'visited' && rating ? { rating } : {}),
    ...(note ? { note } : {}),
    source: 'trip',
});

/** A member's visits counted per surviving place: how many times visited, the last visit, the best rating. */
export const visitSummary = (visits, resolve = (id) => id) => {
    const out = new Map();
    for (const v of sortVisits(visits || [])) {
        const id = resolve(v.placeId);
        const s = out.get(id) || { visited: 0, skipped: 0, canceled: 0, last: null, bestRating: null, months: new Set() };
        s[v.outcome] += 1;
        if (v.outcome === 'visited') {
            if (!s.last) s.last = v;
            if (v.rating && (!s.bestRating || v.rating > s.bestRating)) s.bestRating = v.rating;
            const m = visitMonth(v);
            if (m) s.months.add(m);
        }
        out.set(id, s);
    }
    return out;
};
