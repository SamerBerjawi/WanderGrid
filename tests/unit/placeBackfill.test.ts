import { describe, expect, it } from 'vitest';
import type { Trip } from '../../types';
import type { PlaceRecord } from '../../backend_files/places/placeCore.mjs';
import { applyLinks, backfillItems, backfillProposals } from '../../utils/placeBackfill';

// Made-up trips and places. About 111 m per 0.001° of latitude.
const gallery: PlaceRecord = { id: 'place-aaaaaaaa-0001', name: 'Fountain Square Gallery', lat: 10, lon: 20, category: 'museum' };
const trip = (id: string, over: Partial<Trip> = {}) => ({
    id, name: `Trip ${id}`, startDate: '2027-05-01', endDate: '2027-05-03',
    activities: [
        { id: 'a1', title: 'Fountain Square Gallery', type: 'Museum', date: '2027-05-01', time: '10:00', location: '', coordinates: { lat: 10.0002, lng: 20 } },
        { id: 'a2', title: 'Harbour Café', type: 'Dining', date: '2027-05-01', time: '13:00', location: '', coordinates: { lat: 10.02, lng: 20.02 } },
        { id: 'a3', title: 'No position', type: 'Activity', date: '2027-05-01', time: '15:00', location: '' },
    ],
    locations: [{ id: 's1', name: 'Harbourtown', startDate: '2027-05-01', endDate: '2027-05-03', coordinates: { lat: 10.5, lng: 20.5 } }],
    ...over,
}) as unknown as Trip;

describe('place backfill', () => {
    it('collects positioned, unlinked items and unsaved Studio places only', () => {
        const linked = trip('t2', { activities: [{ id: 'a9', title: 'Linked', type: 'Activity', date: '2027-05-01', time: '', location: '', coordinates: { lat: 1, lng: 1 }, placeId: gallery.id }] as Trip['activities'], locations: [] });
        const studio = [
            { packId: 'xx', id: 'p1', name: 'Harbour Café', lat: 10.02, lon: 20.0201, categories: ['food-markets'], draftName: 'Draft' },
            { packId: 'xx', id: 'p2', name: 'Saved already', lat: 1, lon: 1, categories: [], draftName: 'Draft' },
        ];
        const places = [{ ...gallery, id: 'place-bbbbbbbb-0002', name: 'Saved already', lat: 1, lon: 1, refs: [{ provider: 'studio' as const, externalId: 'xx:p2' }] }];
        const items = backfillItems([trip('t1'), linked], studio, places);
        expect(items.map(i => i.key)).toEqual(['t1/activity/a1', 't1/activity/a2', 't1/stop/s1', 'studio/studio:xx:p1']);
    });

    it('groups the same place across trips and Studio, and sorts link, review, new', () => {
        const items = backfillItems([trip('t1'), trip('t2')], [{ packId: 'xx', id: 'p1', name: 'Harbour Café', lat: 10.02, lon: 20.0201, categories: ['food-markets'], draftName: 'Draft' }], [gallery]);
        const proposals = backfillProposals(items, [gallery]);
        expect(proposals.map(p => [p.kind, p.name, p.items.length])).toEqual([
            ['link', 'Fountain Square Gallery', 2],
            ['new', 'Harbour Café', 3],
            ['new', 'Harbourtown', 2],
        ]);
        expect(proposals[0].candidates[0].id).toBe(gallery.id);
        // The Studio place leads its group, so its pack id travels with the new place.
        expect(proposals[1].refs).toEqual([{ provider: 'studio', externalId: 'xx:p1' }]);
    });

    it('a near place with a different name is only a review', () => {
        const items = backfillItems([trip('t1', { activities: [{ id: 'a1', title: 'Fountain Square Gallery Shop', type: 'Shopping', date: '2027-05-01', time: '', location: '', coordinates: { lat: 10.0004, lng: 20 } }] as Trip['activities'], locations: [] })], [], [gallery]);
        const [p] = backfillProposals(items, [gallery]);
        expect(p.kind).toBe('review');
        expect(p.candidates.map(c => c.id)).toEqual([gallery.id]);
    });

    it('applyLinks changes only the linked items, and running again proposes nothing linked', () => {
        const t = trip('t1');
        const changed = applyLinks([t, trip('t2')], new Map([['t1/activity/a1', gallery.id]]));
        expect(changed.map(x => x.id)).toEqual(['t1']);
        expect(changed[0].activities!.map(a => a.placeId)).toEqual([gallery.id, undefined, undefined]);
        expect(backfillItems(changed, [], [gallery]).map(i => i.key)).toEqual(['t1/activity/a2', 't1/stop/s1']);
    });
});
