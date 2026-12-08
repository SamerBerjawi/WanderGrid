import { beforeEach, describe, expect, it } from 'vitest';
import {
    localCollectionPlaces, localCollections, localCreatePlace, localDeleteCollection, localDeleteVisit, localSaveCollection, localSaveSaved, localSaveVisit, localVisits,
} from '../../services/placesLocal';

// Visits and collections in dev local mode answer with the server's rules (WG-04). Places are made up.
describe('visits and collections in local mode', () => {
    beforeEach(() => localStorage.clear());
    const museum = { name: 'Tile Museum', lat: 10, lon: 20, category: 'museum' as const };

    it('keeps repeat visits and one visit per trip item', async () => {
        const p = await localCreatePlace(museum);
        await localSaveVisit({ id: 'visit-aaaaaaaa-0001', placeId: p.id, outcome: 'visited', date: '2023-07-02', rating: 3 }, true);
        await localSaveVisit({ id: 'visit-aaaaaaaa-0002', placeId: p.id, outcome: 'visited', date: '2025-05-04', tripId: 'trip-1', itemId: 'a1' }, true);
        await expect(localSaveVisit({ id: 'visit-aaaaaaaa-0003', placeId: p.id, outcome: 'skipped', date: '2025-05-04', tripId: 'trip-1', itemId: 'a1' }, true))
            .rejects.toMatchObject({ status: 409, visitId: 'visit-aaaaaaaa-0002' });
        await expect(localSaveVisit({ id: 'visit-aaaaaaaa-0004', placeId: p.id, outcome: 'skipped', date: '2025-05-04', rating: 2 }, true)).rejects.toMatchObject({ status: 400 });
        expect((await localVisits()).length).toBe(2);
        await localDeleteVisit('visit-aaaaaaaa-0001');
        expect((await localVisits()).map(v => v.id)).toEqual(['visit-aaaaaaaa-0002']);
    });

    it('works out manual and smart collections with the shared core', async () => {
        const tile = await localCreatePlace(museum);
        const coach = await localCreatePlace({ ...museum, name: 'Coach Museum', lat: 11 });
        await localSaveSaved({ id: 'saved-aaaaaaaa-0001', placeId: tile.id }, true);
        await localSaveSaved({ id: 'saved-aaaaaaaa-0002', placeId: coach.id }, true);
        await localSaveVisit({ id: 'visit-aaaaaaaa-0001', placeId: tile.id, outcome: 'visited', date: '2025-05-04' }, true);
        await localSaveCollection({ id: 'collection-aaaaaaaa-0001', name: 'To see', kind: 'smart', rule: { v: 1, match: 'all', conditions: [{ field: 'state', values: ['not_visited'] }] } }, true);
        await localSaveCollection({ id: 'collection-aaaaaaaa-0002', name: 'Mine', kind: 'manual', placeIds: [coach.id, tile.id] }, true);
        expect((await localCollectionPlaces('collection-aaaaaaaa-0001')).map(p => p.name)).toEqual(['Coach Museum']);
        expect((await localCollectionPlaces('collection-aaaaaaaa-0002')).map(p => p.name)).toEqual(['Coach Museum', 'Tile Museum']);
        await expect(localSaveCollection({ id: 'collection-aaaaaaaa-0003', name: 'Bad', kind: 'manual', placeIds: [tile.id, tile.id] }, true)).rejects.toMatchObject({ status: 400 });
        await localDeleteCollection('collection-aaaaaaaa-0002');
        expect((await localCollections()).length).toBe(1);
    });
});
