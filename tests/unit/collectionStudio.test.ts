import { describe, expect, it } from 'vitest';
import { addCandidates, splitByPack } from '../../utils/collectionStudio';
import type { StudioDraft } from '../../types/tripStudio';

// Collections supply candidates to a Studio draft of the same pack (WG-04). Places are made up.
const place = (id: string, refs: { provider: 'studio' | 'wikidata'; externalId: string }[] = []) => ({ id: `place-aaaaaaaa-${id}`, name: `Place ${id}`, lat: 1, lon: 2, refs });

describe('collections into Trip Studio', () => {
    it('keeps only places with this pack id', () => {
        const s = splitByPack([
            place('0001', [{ provider: 'studio', externalId: 'jp:kinkakuji' }]),
            place('0002', [{ provider: 'studio', externalId: 'lb:baalbek' }, { provider: 'wikidata', externalId: 'Q1' }]),
            place('0003'),
        ], 'jp');
        expect(s.inPack.map(x => x.catalogId)).toEqual(['kinkakuji']);
        expect(s.notInPack.map(p => p.id)).toEqual(['place-aaaaaaaa-0002', 'place-aaaaaaaa-0003']);
    });

    it('adds as Saved and leaves what the draft already has', () => {
        const draft = { id: 'd', name: 'Idea', packId: 'jp', brief: {}, destinations: [], items: [{ placeId: 'a', state: 'must' as const, name: 'A' }] } as unknown as StudioDraft;
        const { draft: next, added } = addCandidates(draft, [{ id: 'a', name: 'A', destinationId: 'x' }, { id: 'b', name: 'B', destinationId: 'x' }, { id: 'b', name: 'B', destinationId: 'x' }]);
        expect(added).toBe(1);
        expect(next.items).toEqual([{ placeId: 'a', state: 'must', name: 'A' }, { placeId: 'b', state: 'saved', name: 'B', destinationId: 'x' }]);
        expect(addCandidates(next, [{ id: 'a', name: 'A', destinationId: 'x' }]).draft).toBe(next);
    });
});
