// Place backfill (WG-03 slice 3c): proposes shared places for what the member already has: trip activities and
// route stops with a position, and the places in their Trip Studio drafts. Pure: it only proposes. Nothing is
// written until the member accepts a proposal (components/new/places/BackfillSheet.tsx), and items that already
// carry a placeId, or Studio places already saved, are never proposed again.
import type { Trip } from '../types';
import type { PlaceCategory, PlaceRecord, PlaceRef } from '../backend_files/places/placeCore.mjs';
import { comparePlaces, findMatches, refKey } from '../backend_files/places/placeCore.mjs';

export type BackfillItemKind = 'activity' | 'stop' | 'studio';

/** One thing that could be linked to a place. Trip items get a `placeId`; Studio places only get saved. */
export interface BackfillItem {
    key: string;
    kind: BackfillItemKind;
    label: string;
    /** Trip items: the trip and item ids. Studio: the draft's name. */
    tripId?: string;
    tripName?: string;
    itemId?: string;
    draftName?: string;
    name: string;
    lat: number;
    lon: number;
    category?: PlaceCategory;
    countryCode?: string;
    refs?: PlaceRef[];
}

export type ProposalKind = 'link' | 'review' | 'new';

/** One real place, the items that are it, and what to do: link to a saved place, decide, or save a new one. */
export interface BackfillProposal {
    id: string;
    kind: ProposalKind;
    name: string;
    lat: number;
    lon: number;
    category?: PlaceCategory;
    countryCode?: string;
    refs: PlaceRef[];
    items: BackfillItem[];
    /** `link`: the saved place; `review`: the saved places it might be. */
    candidates: PlaceRecord[];
}

/** A Studio place as the backfill needs it (from the catalog). */
export interface StudioBackfillPlace { packId: string; id: string; name: string; lat: number | null; lon: number | null; categories: string[]; wikidata?: string | null; draftName: string }

const ACTIVITY_CATEGORY: Record<string, PlaceCategory> = {
    Dining: 'food', Museum: 'museum', Sightseeing: 'sight', Tour: 'sight', Outdoor: 'nature', Entertainment: 'venue', Shopping: 'shop', Nightlife: 'drink', Wellness: 'venue',
};
const STUDIO_CATEGORY: Record<string, PlaceCategory> = {
    'museums-art': 'museum', nature: 'nature', 'parks-gardens': 'nature', beaches: 'nature', wildlife: 'nature', 'hiking-adventure': 'nature',
    'food-markets': 'food', nightlife: 'drink', shopping: 'shop', 'theme-parks': 'venue', 'events-festivals': 'venue',
};
const ok = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** The member's trip items and Studio places that could be linked, skipping what is already linked or saved. */
export const backfillItems = (trips: Trip[], studio: StudioBackfillPlace[], places: PlaceRecord[]): BackfillItem[] => {
    const out: BackfillItem[] = [];
    for (const trip of trips) {
        for (const a of trip.activities || []) {
            if (a.placeId || !ok(a.coordinates?.lat) || !ok(a.coordinates?.lng)) continue;
            const name = (a.title || a.location || '').trim();
            if (!name) continue;
            out.push({
                key: `${trip.id}/activity/${a.id}`, kind: 'activity', label: a.title || name, tripId: trip.id, tripName: trip.name, itemId: a.id,
                name, lat: a.coordinates!.lat, lon: a.coordinates!.lng, category: ACTIVITY_CATEGORY[a.type || ''], countryCode: a.coordinates?.countryCode || undefined,
            });
        }
        for (const l of trip.locations || []) {
            if (l.placeId || !ok(l.coordinates?.lat) || !ok(l.coordinates?.lng) || !l.name?.trim()) continue;
            out.push({
                key: `${trip.id}/stop/${l.id}`, kind: 'stop', label: l.name, tripId: trip.id, tripName: trip.name, itemId: l.id,
                name: l.name.trim(), lat: l.coordinates!.lat, lon: l.coordinates!.lng, category: 'city', countryCode: l.coordinates?.countryCode || undefined,
            });
        }
    }
    const savedRefs = new Set(places.filter(p => !p.mergedInto).flatMap(p => (p.refs || []).map(refKey)));
    const seenStudio = new Set<string>();
    for (const s of studio) {
        if (!ok(s.lat) || !ok(s.lon)) continue;
        const ref: PlaceRef = { provider: 'studio', externalId: `${s.packId}:${s.id}` };
        const key = refKey(ref);
        if (!key || savedRefs.has(key) || seenStudio.has(key)) continue;
        seenStudio.add(key);
        const refs: PlaceRef[] = [ref];
        if (s.wikidata && /^Q[1-9][0-9]{0,11}$/.test(s.wikidata)) refs.push({ provider: 'wikidata', externalId: s.wikidata });
        out.push({
            key: `studio/${key}`, kind: 'studio', label: s.name, draftName: s.draftName, name: s.name, lat: s.lat, lon: s.lon,
            category: s.categories.map(c => STUDIO_CATEGORY[c]).find(Boolean) || 'sight', refs,
        });
    }
    return out;
};

/**
 * Groups items that are the same real place (a shared provider id, or `same` by name and position), then matches each
 * group against the saved places: a `same` saved place is a `link` proposal, a `maybe` one needs a `review`, none is
 * `new`. Groups are ordered link, review, new, then by name.
 */
export const backfillProposals = (items: BackfillItem[], places: PlaceRecord[]): BackfillProposal[] => {
    const groups: BackfillItem[][] = [];
    for (const item of items) {
        const home = groups.find(g => g.some(other => comparePlaces({ ...item, refs: item.refs || [] }, { ...other, refs: other.refs || [] }).verdict === 'same'));
        if (home) home.push(item); else groups.push([item]);
    }
    const live = places.filter(p => !p.mergedInto);
    const rank: Record<ProposalKind, number> = { link: 0, review: 1, new: 2 };
    return groups.map((group, i) => {
        const lead = group.find(g => g.kind === 'studio') || group[0];
        const refs = [...new Map(group.flatMap(g => g.refs || []).map(r => [refKey(r), r])).values()];
        const candidate = { name: lead.name, aliases: [...new Set(group.map(g => g.name))].filter(n => n !== lead.name), lat: lead.lat, lon: lead.lon, category: lead.category, countryCode: lead.countryCode, refs };
        const matches = findMatches(candidate, live, { limit: 3 });
        const same = matches.filter(m => m.verdict === 'same');
        const kind: ProposalKind = same.length === 1 ? 'link' : matches.length ? 'review' : 'new';
        return {
            id: `proposal-${i}`, kind, name: lead.name, lat: lead.lat, lon: lead.lon, category: lead.category, countryCode: lead.countryCode, refs, items: group,
            candidates: kind === 'link' ? [same[0].place] : matches.map(m => m.place),
        };
    }).sort((a, b) => rank[a.kind] - rank[b.kind] || a.name.localeCompare(b.name));
};

/** The trips changed by linking items to places: `links` maps item keys to place ids. Untouched trips are left out. */
export const applyLinks = (trips: Trip[], links: Map<string, string>): Trip[] => trips.flatMap(trip => {
    let changed = false;
    const link = <T extends { id: string; placeId?: string }>(kind: string, list: T[] | undefined) => (list || []).map(x => {
        const placeId = links.get(`${trip.id}/${kind}/${x.id}`);
        if (!placeId || x.placeId) return x;
        changed = true;
        return { ...x, placeId };
    });
    const next = { ...trip, activities: trip.activities && link('activity', trip.activities), locations: trip.locations && link('stop', trip.locations) };
    return changed ? [next] : [];
});
