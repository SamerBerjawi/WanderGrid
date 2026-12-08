// Heritage designations on places (WG-30, closing WG-24's heritage gap): what Wikidata says a place is designated as
// (property P1435, "heritage designation"), read for places that carry a Wikidata id, only when a member asks. A
// designation is a fact with its source and the day it was read; nothing is guessed from names or descriptions. Pure:
// the server (places/heritage.js) does the network and storage.

export const WORLD_HERITAGE = 'Q9259';
export const HERITAGE_PROPERTY = 'P1435';
export const DESIGNATION_LIMIT = 12;
const QID = /^Q[1-9][0-9]{0,11}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The designations in a Wikidata entity's claims: P1435 values that are not deprecated and have no end time (P582,
 * "end time": the designation was withdrawn). Preferred-rank values come first. Returns [{ qid }].
 */
export function readDesignationIds(entity) {
    const claims = entity?.claims?.[HERITAGE_PROPERTY];
    if (!Array.isArray(claims)) return [];
    const out = [];
    const ranked = [...claims].sort((a, b) => (b?.rank === 'preferred') - (a?.rank === 'preferred'));
    for (const c of ranked) {
        if (!c || c.rank === 'deprecated') continue;
        if (c.qualifiers?.P582?.length) continue;
        const id = c.mainsnak?.datavalue?.value?.id;
        if (QID.test(id || '') && !out.includes(id)) out.push(id);
    }
    return out.slice(0, DESIGNATION_LIMIT);
}

/** The stored designations: { qid, label, worldHeritage, source: 'wikidata', read }. `labels` maps qid -> English label. */
export function toDesignations(ids, labels, read) {
    return ids.map(qid => ({ qid, label: String(labels[qid] || qid).slice(0, 160), worldHeritage: qid === WORLD_HERITAGE, source: 'wikidata', read }));
}

/** The problem with a place's `designations` (and `designationsRead`), or null. */
export function designationsProblem(list, read) {
    if (list === undefined || list === null) return read === undefined || read === null || DAY.test(String(read)) ? null : 'designationsRead must be a day (YYYY-MM-DD)';
    if (!Array.isArray(list) || list.length > DESIGNATION_LIMIT) return `designations must be a list of at most ${DESIGNATION_LIMIT}`;
    for (const d of list) {
        if (!d || typeof d !== 'object' || Array.isArray(d)) return 'each designation must be an object';
        if (Object.keys(d).some(k => !['qid', 'label', 'worldHeritage', 'source', 'read'].includes(k))) return 'designations hold qid, label, worldHeritage, source and read';
        if (!QID.test(d.qid || '')) return 'a designation needs its Wikidata id';
        if (typeof d.label !== 'string' || !d.label.trim() || d.label.length > 160 || /[<>]/.test(d.label)) return 'a designation needs a plain label';
        if (typeof d.worldHeritage !== 'boolean' || d.worldHeritage !== (d.qid === WORLD_HERITAGE)) return 'worldHeritage must match the World Heritage id';
        if (d.source !== 'wikidata') return 'designations come from Wikidata';
        if (!DAY.test(String(d.read || ''))) return 'a designation needs the day it was read';
    }
    if (read !== undefined && read !== null && !DAY.test(String(read))) return 'designationsRead must be a day (YYYY-MM-DD)';
    return null;
}

/** The place's Wikidata id, or null. */
export const wikidataOf = (place) => (Array.isArray(place?.refs) ? place.refs.find(r => r?.provider === 'wikidata' && QID.test(r.externalId || ''))?.externalId || null : null);

/** Whether a place's designations should be read again: never read, or read more than `days` ago. */
export const needsRead = (place, today, days = 30) => {
    if (!wikidataOf(place)) return false;
    if (!place.designationsRead) return true;
    return (Date.parse(today) - Date.parse(place.designationsRead)) / 86400000 >= days;
};
