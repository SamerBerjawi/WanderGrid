// Trip Studio drafts (docs/TRIP_STUDIO.md): pure helpers for the choices a person makes while exploring.
import type { StudioBrief, StudioDraft, StudioDraftItem, StudioItemState } from '../types/tripStudio';

/** A new, empty draft for a pack. Ids are made by the caller (tests pass fixed ones). */
export const newDraft = (id: string, packId: string, packVersion: string | undefined, brief: StudioBrief = {}, name = 'New trip idea'): StudioDraft => ({
    id, name, packId, ...(packVersion ? { packVersion } : {}), brief, destinations: [], items: [],
});

/** A name for a copy that no other draft has: "Japan idea (copy)", then "(copy 2)", "(copy 3)"… */
export const copyName = (name: string, taken: Iterable<string>): string => {
    const base = name.replace(/ \(copy(?: \d+)?\)$/, '').slice(0, 185);
    const names = new Set(taken);
    for (let n = 1; ; n++) {
        const candidate = `${base} (copy${n > 1 ? ` ${n}` : ''})`;
        if (!names.has(candidate)) return candidate;
    }
};

/**
 * A copy of a draft to try another itinerary: the same brief, route, choices, pins and own times under a new id and
 * name. It is a new record (no version, owner or dates) and is not linked to the trip made from the original.
 */
export const duplicateDraft = (draft: StudioDraft, id: string, takenNames: Iterable<string> = []): StudioDraft => {
    const { version: _v, ownerId: _o, createdAt: _c, updatedAt: _u, tripId: _t, ...rest } = draft;
    // Drafts are plain JSON, so a JSON copy shares nothing with the original.
    return { ...(JSON.parse(JSON.stringify(rest)) as typeof rest), id, name: copyName(draft.name, takenNames) };
};

/** The state a place has in a draft, or null when it has none. */
export const itemState = (draft: StudioDraft | null, placeId: string): StudioItemState | null =>
    draft?.items.find(i => i.placeId === placeId)?.state ?? null;

/**
 * Sets a place's state. Choosing the state it already has clears it (the buttons toggle). The item keeps a copy of
 * the place's name and destination, so the draft reads without the catalog.
 */
export const setItemState = (draft: StudioDraft, place: { id: string; name: string; destinationId: string }, state: StudioItemState): StudioDraft => {
    const current = draft.items.find(i => i.placeId === place.id);
    if (current?.state === state) return { ...draft, items: draft.items.filter(i => i.placeId !== place.id) };
    const item: StudioDraftItem = { ...(current || {}), placeId: place.id, state, name: place.name, destinationId: place.destinationId };
    return { ...draft, items: current ? draft.items.map(i => (i.placeId === place.id ? item : i)) : [...draft.items, item] };
};

export const removeItem = (draft: StudioDraft, placeId: string): StudioDraft => ({ ...draft, items: draft.items.filter(i => i.placeId !== placeId) });

/** Adds a destination with its typical stay, or removes it when it is already in. */
export const toggleDestination = (draft: StudioDraft, dest: { id: string; name: string; stay?: { typical: number } | null }): StudioDraft => {
    if (draft.destinations.some(d => d.id === dest.id)) return { ...draft, destinations: draft.destinations.filter(d => d.id !== dest.id) };
    return { ...draft, destinations: [...draft.destinations, { id: dest.id, name: dest.name, nights: Math.max(0, Math.round(dest.stay?.typical ?? 1)) }] };
};

export const setNights = (draft: StudioDraft, destinationId: string, nights: number): StudioDraft => ({
    ...draft,
    destinations: draft.destinations.map(d => (d.id === destinationId ? { ...d, nights: Math.max(0, Math.min(60, Math.round(nights))) } : d)),
});

export const countStates = (draft: StudioDraft | null) => {
    const out = { saved: 0, must: 0, skip: 0 };
    for (const i of draft?.items || []) out[i.state]++;
    return out;
};

export const totalNights = (draft: StudioDraft | null) => (draft?.destinations || []).reduce((n, d) => n + d.nights, 0);

/** The draft's chosen places grouped by destination, in the draft's destination order, then any others; skips last. */
export const groupItems = (draft: StudioDraft) => {
    const order = new Map(draft.destinations.map((d, i) => [d.id, i]));
    const groups = new Map<string, StudioDraftItem[]>();
    for (const item of draft.items) {
        const key = item.destinationId || '';
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(item);
    }
    const rank = { must: 0, saved: 1, skip: 2 } as const;
    return [...groups.entries()]
        .sort(([a], [b]) => (order.get(a) ?? 999) - (order.get(b) ?? 999) || a.localeCompare(b))
        .map(([destinationId, items]) => ({
            destinationId,
            items: [...items].sort((x, y) => rank[x.state] - rank[y.state] || (x.name || x.placeId).localeCompare(y.name || y.placeId)),
        }));
};

/** The query string a brief adds to catalog reads. */
export const briefQuery = (brief: StudioBrief | undefined): Record<string, string> => {
    if (!brief) return {};
    if (brief.start) return { start: brief.start, end: brief.end || brief.start };
    if (brief.month) return { month: String(brief.month), ...(brief.year ? { year: String(brief.year) } : {}) };
    return {};
};

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** "April 2027", "Any time". */
export const briefLabel = (brief: StudioBrief | undefined) => {
    if (brief?.month) return `${MONTH_NAMES[brief.month - 1]}${brief.year ? ` ${brief.year}` : ''}`;
    return 'Any time';
};

/** Great-circle distance in km. Shown as "straight line", never as a travel time. */
export const distanceKm = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
    const rad = Math.PI / 180;
    const dLat = (b.lat - a.lat) * rad;
    const dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** The other destinations within maxKm of one, nearest first (ties by id). */
export const nearbyDestinations = <T extends { id: string; lat: number | null; lon: number | null }>(from: T, all: T[], maxKm = 150, limit = 6) => {
    if (from.lat == null || from.lon == null) return [];
    return all
        .filter(d => d.id !== from.id && d.lat != null && d.lon != null)
        .map(d => ({ dest: d, km: distanceKm({ lat: from.lat!, lon: from.lon! }, { lat: d.lat!, lon: d.lon! }) }))
        .filter(x => x.km <= maxKm)
        .sort((a, b) => a.km - b.km || a.dest.id.localeCompare(b.dest.id))
        .slice(0, limit);
};

export interface StudioVisit { name: string; date: string | null; km: number }

/**
 * The member's visited cities (Atlas) near each destination: a visited city within maxKm of a destination's centre
 * counts as having been there. The nearest one is kept, with its visit date when the Atlas has one.
 */
export const visitsByDestination = (
    dests: { id: string; lat: number | null; lon: number | null }[],
    visited: { type?: string; name?: string; lat?: number; lng?: number; visitDate?: string; excluded?: boolean }[],
    maxKm = 20,
): Map<string, StudioVisit> => {
    const out = new Map<string, StudioVisit>();
    const cities = visited.filter(v => v && v.type === 'city' && !v.excluded && Number.isFinite(v.lat) && Number.isFinite(v.lng));
    for (const d of dests) {
        if (d.lat == null || d.lon == null) continue;
        let best: StudioVisit | null = null;
        for (const c of cities) {
            const k = distanceKm({ lat: d.lat, lon: d.lon }, { lat: c.lat!, lon: c.lng! });
            if (k <= maxKm && (!best || k < best.km)) best = { name: c.name || '', date: c.visitDate || null, km: k };
        }
        if (best) out.set(d.id, best);
    }
    return out;
};
