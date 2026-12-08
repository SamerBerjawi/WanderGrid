// Collections into Trip Studio (WG-04 slice 4c): a collection can supply candidate places to a draft, never become a
// trip. A draft belongs to one pack, so only places that carry that pack's id (`studio` provider id
// `<packId>:<placeId>`, kept when a Studio place is saved) can join it; the rest are listed as not in this pack.
import type { PlaceRecord } from '../backend_files/places/placeCore.mjs';
import type { StudioDraft, StudioDraftItem } from '../types/tripStudio';

export interface PackSplit {
    /** The pack's own place id for each place that is in the pack. */
    inPack: { place: PlaceRecord; catalogId: string }[];
    notInPack: PlaceRecord[];
}

export const splitByPack = (places: PlaceRecord[], packId: string): PackSplit => {
    const inPack: PackSplit['inPack'] = [];
    const notInPack: PlaceRecord[] = [];
    const prefix = `${packId}:`;
    for (const place of places) {
        const ref = (place.refs || []).find(r => r.provider === 'studio' && r.externalId.startsWith(prefix));
        if (ref) inPack.push({ place, catalogId: ref.externalId.slice(prefix.length) });
        else notInPack.push(place);
    }
    return { inPack, notInPack };
};

/**
 * Adds catalog places to a draft as Saved, leaving any place the draft already has exactly as it is (a Must do
 * stays Must do, a Skip stays skipped). Returns the draft and how many were added.
 */
export const addCandidates = (draft: StudioDraft, cards: { id: string; name: string; destinationId: string }[]): { draft: StudioDraft; added: number } => {
    const have = new Set(draft.items.map(i => i.placeId));
    const fresh: StudioDraftItem[] = [];
    for (const c of cards) {
        if (have.has(c.id)) continue;
        have.add(c.id);
        fresh.push({ placeId: c.id, state: 'saved', name: c.name, destinationId: c.destinationId });
    }
    return { draft: fresh.length ? { ...draft, items: [...draft.items, ...fresh] } : draft, added: fresh.length };
};
