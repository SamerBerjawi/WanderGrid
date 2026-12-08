import { beforeEach, describe, expect, it } from 'vitest';
import {
    localCreatePlace, localDeleteSaved, localMatch, localMerge, localNear, localPlace, localPlaces, localSavePlace, localSaved, localSaveSaved,
} from '../../services/placesLocal';

// Dev local mode answers with the server's shapes and rules (backend_files/places/routes.js). Places are made up.
describe('places in local mode', () => {
    beforeEach(() => localStorage.clear());
    const square = { name: 'Fountain Square', lat: 10, lon: 20, category: 'sight' as const };

    it('creates, finds nearby and matches without writing', async () => {
        const p = await localCreatePlace({ ...square, refs: [{ provider: 'osm', externalId: 'node/7' }] });
        expect(p.id).toMatch(/^place-/);
        expect(p.version).toBe(1);
        await localCreatePlace({ ...square, name: 'Far away', lat: 11 });
        expect((await localNear(10.001, 20, 300)).map(m => m.place.id)).toEqual([p.id]);
        const m = await localMatch({ name: 'fountain square', lat: 10.0002, lon: 20, category: 'sight' });
        expect(m.map(x => [x.place.id, x.verdict])).toEqual([[p.id, 'same']]);
        expect((await localPlaces()).length).toBe(2);
    });

    it('keeps one provider id on one live place and guards versions', async () => {
        const p = await localCreatePlace({ ...square, refs: [{ provider: 'wikidata', externalId: 'Q42' }] });
        await expect(localCreatePlace({ ...square, lat: 12, refs: [{ provider: 'wikidata', externalId: 'Q42' }] })).rejects.toMatchObject({ status: 409, placeId: p.id });
        const saved = await localSavePlace({ ...p, name: 'Fountain Sq.' });
        expect(saved.version).toBe(2);
        await expect(localSavePlace({ ...p, name: 'Stale' })).rejects.toMatchObject({ status: 409 });
        await expect(localCreatePlace({ ...square, lat: 99 })).rejects.toMatchObject({ status: 400 });
    });

    it('merges and unmerges', async () => {
        const t = await localCreatePlace(square);
        const s = await localCreatePlace({ ...square, name: 'Plaza Fuente', lat: 10.0002, refs: [{ provider: 'wikidata', externalId: 'Q9' }] });
        const merged = await localMerge(t.id, s.id, 'merge');
        expect(merged.source.mergedInto).toBe(t.id);
        expect((await localPlaces()).map(p => p.id)).toEqual([t.id]);
        expect((await localMatch({ refs: [{ provider: 'wikidata', externalId: 'Q9' }] }))[0].place.id).toBe(t.id);
        await localMerge(t.id, s.id, 'unmerge');
        expect((await localPlace(s.id)).mergedInto).toBeUndefined();
        expect((await localPlace(t.id)).aliases).toEqual([]);
    });

    it('saved places validate and delete', async () => {
        const p = await localCreatePlace(square);
        await localSaveSaved({ id: 'saved-aaaaaaaa-0001', placeId: p.id, rating: 5 }, true);
        await expect(localSaveSaved({ id: 'saved-aaaaaaaa-0002', placeId: p.id, rating: 7 }, true)).rejects.toMatchObject({ status: 400 });
        expect((await localSaved()).length).toBe(1);
        await localDeleteSaved('saved-aaaaaaaa-0001');
        expect(await localSaved()).toEqual([]);
    });
});
