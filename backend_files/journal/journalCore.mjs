// Travel journal (WG-18, D-30): a member's own daily entries for a trip, kept apart from the trip's shared notes.
// An entry belongs to one member (owner-only, admins included) and one trip day; it can point at places, the
// member's visits (WG-04) and trip items, but never copies them. Media are references only (no file is stored
// here: the attachment contract C-06 decides where files live). Pure: shared by the server and the app.
import { PLACE_ID } from '../places/placeCore.mjs';
import { VISIT_ID } from '../places/visitCore.mjs';

export const JOURNAL_ID = /^journal-[0-9a-z][0-9a-z-]{5,80}$/;
export const MOODS = Object.freeze(['great', 'good', 'okay', 'tired', 'rough']);
export const MOOD_TEXT = Object.freeze({ great: 'Great', good: 'Good', okay: 'Okay', tired: 'Tired', rough: 'Rough' });
export const JOURNAL_LIMITS = Object.freeze({ title: 200, body: 20000, highlights: 5, highlight: 200, links: 50, media: 20, ref: 500, caption: 300 });
export const MEDIA_KINDS = Object.freeze(['photo', 'video', 'file']);

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const TIMEZONE = /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/;
const DANGEROUS = new Set(['__proto__', 'constructor', 'prototype']);
const hasDangerousKey = (v, depth = 0) => !!v && typeof v === 'object' && depth <= 8 && Object.keys(v).some(k => DANGEROUS.has(k) || hasDangerousKey(v[k], depth + 1));
const isText = (v, max) => v === undefined || v === null || (typeof v === 'string' && v.length <= max);
const isId = (v) => typeof v === 'string' && v.length > 0 && v.length <= 200;
const listOf = (v, ok, max) => v === undefined || v === null || (Array.isArray(v) && v.length <= max && v.every(ok));

/** A journal entry's problem, or null. */
export const journalProblem = (r) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return 'entry must be an object';
    if (typeof r.id !== 'string' || !JOURNAL_ID.test(r.id)) return 'id must look like journal-<uuid>';
    if (!isId(r.tripId)) return 'tripId must be a trip id';
    if (typeof r.date !== 'string' || !DAY.test(r.date)) return 'date must look like YYYY-MM-DD';
    if (r.timezone !== undefined && r.timezone !== null && (typeof r.timezone !== 'string' || !TIMEZONE.test(r.timezone))) return 'timezone must be an IANA name such as Europe/Brussels';
    if (!isText(r.title, JOURNAL_LIMITS.title)) return `title must be text (max ${JOURNAL_LIMITS.title} characters)`;
    if (!isText(r.body, JOURNAL_LIMITS.body)) return `body must be text (max ${JOURNAL_LIMITS.body} characters)`;
    if (!(r.title && String(r.title).trim()) && !(r.body && String(r.body).trim()) && !(Array.isArray(r.highlights) && r.highlights.length)) return 'an entry needs a title, some text or a highlight';
    if (r.mood !== undefined && r.mood !== null && !MOODS.includes(r.mood)) return `mood must be one of ${MOODS.join(', ')}`;
    if (!listOf(r.highlights, (h) => typeof h === 'string' && h.trim() && h.length <= JOURNAL_LIMITS.highlight, JOURNAL_LIMITS.highlights)) return `highlights: up to ${JOURNAL_LIMITS.highlights}, each up to ${JOURNAL_LIMITS.highlight} characters`;
    if (!listOf(r.placeIds, (id) => typeof id === 'string' && PLACE_ID.test(id), JOURNAL_LIMITS.links)) return 'placeIds must be place ids';
    if (!listOf(r.visitIds, (id) => typeof id === 'string' && VISIT_ID.test(id), JOURNAL_LIMITS.links)) return 'visitIds must be visit ids';
    if (!listOf(r.itemIds, isId, JOURNAL_LIMITS.links)) return 'itemIds must be trip item ids';
    if (!listOf(r.media, (m) => m && typeof m === 'object' && MEDIA_KINDS.includes(m.kind) && typeof m.ref === 'string' && m.ref.length > 0 && m.ref.length <= JOURNAL_LIMITS.ref && isText(m.caption, JOURNAL_LIMITS.caption), JOURNAL_LIMITS.media)) return 'media must be references ({kind, ref, caption})';
    if (hasDangerousKey(r)) return 'keys named __proto__, constructor or prototype are not allowed';
    return null;
};

/** Oldest day first; within a day, in the order written. */
export const sortEntries = (entries) => [...entries].sort((a, b) =>
    a.date.localeCompare(b.date) || (a.createdAt || '').localeCompare(b.createdAt || '') || a.id.localeCompare(b.id));

/** Entries grouped by day: [{ date, entries }], oldest first. */
export const entriesByDay = (entries) => {
    const out = [];
    for (const e of sortEntries(entries)) {
        const last = out[out.length - 1];
        if (last && last.date === e.date) last.entries.push(e);
        else out.push({ date: e.date, entries: [e] });
    }
    return out;
};

const mdEscape = (s) => String(s).replace(/([\\`*_[\]#])/g, '\\$1');

/**
 * The trip's journal as Markdown: a heading per day, then each entry (title, mood, highlights, text, linked
 * places). `placeName` resolves a place id; unknown ids are left out. Media are listed as references.
 */
export const journalMarkdown = (tripName, entries, { placeName = () => null, dayLabel = (d) => d } = {}) => {
    const lines = [`# ${mdEscape(tripName)}: journal`, ''];
    for (const { date, entries: list } of entriesByDay(entries)) {
        lines.push(`## ${dayLabel(date)}`, '');
        for (const e of list) {
            if (e.title) lines.push(`### ${mdEscape(e.title)}`, '');
            if (e.mood) lines.push(`Mood: ${MOOD_TEXT[e.mood] || e.mood}`, '');
            if (e.highlights?.length) { lines.push('Highlights:'); e.highlights.forEach((h) => lines.push(`- ${mdEscape(h)}`)); lines.push(''); }
            if (e.body) lines.push(e.body.trim(), '');
            const names = (e.placeIds || []).map((id) => placeName(id)).filter(Boolean);
            if (names.length) lines.push(`Places: ${names.map(mdEscape).join(', ')}`, '');
            if (e.media?.length) { lines.push('Media:'); e.media.forEach((m) => lines.push(`- ${m.kind}: ${m.ref}${m.caption ? ` (${mdEscape(m.caption)})` : ''}`)); lines.push(''); }
        }
    }
    return `${lines.join('\n').trimEnd()}\n`;
};
