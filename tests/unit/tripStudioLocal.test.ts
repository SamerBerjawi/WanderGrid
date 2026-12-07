import { beforeEach, describe, expect, it } from 'vitest';
import {
    localDeleteDraft, localDestination, localDestinations, localDrafts, localInstall, localPacks, localPlace, localPlaces, localRemove, localSaveDraft,
} from '../../services/tripStudioLocal';

// Dev local mode answers from the bundled Japan pack with the server's shapes (backend_files/tripStudio/routes.js).
describe('Trip Studio in local mode', () => {
    beforeEach(() => localStorage.clear());

    it('lists the bundled pack, installs and removes it', async () => {
        let jp = (await localPacks()).find(p => p.id === 'jp')!;
        expect(jp.status).toBe('not-installed');
        expect(jp.manifest?.sources.length).toBeGreaterThan(3);
        expect((await localDestinations()).destinations).toEqual([]);
        await localInstall('jp');
        jp = (await localPacks()).find(p => p.id === 'jp')!;
        expect(jp.status).toBe('ready');
        await localRemove('jp');
        expect((await localPacks()).find(p => p.id === 'jp')!.status).toBe('not-installed');
    });

    it('explores destinations and places for a month', async () => {
        await localInstall('jp');
        const { destinations } = await localDestinations({ month: 4, year: 2027 });
        const kyoto = destinations.find(d => d.id === 'jp:kyoto')!;
        expect(kyoto.placeCount).toBeGreaterThan(5);
        expect(kyoto.climateMonth?.period).toBe('1991-2020');
        expect(kyoto.seasonHighlights.length).toBeGreaterThan(0);
        const detail = (await localDestination('jp:kyoto', 2027))!;
        expect(detail.seasonMonths.every(s => s.months.length === 12)).toBe(true);
        const april = await localPlaces({ destination: 'jp:kyoto', brief: { month: 4, year: 2027 }, limit: 60 });
        const august = await localPlaces({ destination: 'jp:kyoto', brief: { month: 8, year: 2027 }, limit: 60 });
        // Cherry-blossom variants show in April, not in August.
        const hanami = (r: typeof april) => r.places.filter(p => p.kind === 'variant' && p.seasons.some(s => s.includes('sakura')));
        expect(hanami(april).length).toBeGreaterThan(0);
        expect(hanami(august)).toEqual([]);
        const one = (await localPlace(april.places[0].id, { month: 4, year: 2027 }))!;
        expect(one.sources.length).toBeGreaterThan(0);
        expect(await localPlace('jp:nowhere', {})).toBeNull();
    });

    it('keeps drafts with versions and refuses a stale save', async () => {
        const created = await localSaveDraft({ id: 'd1', name: 'Idea', packId: 'jp', brief: {}, destinations: [], items: [] }, true);
        expect(created.version).toBe(1);
        const updated = await localSaveDraft({ ...created, name: 'Spring' }, false);
        expect(updated.version).toBe(2);
        await expect(localSaveDraft({ ...created, name: 'Stale' }, false)).rejects.toMatchObject({ status: 409 });
        expect((await localDrafts()).map(d => d.name)).toEqual(['Spring']);
        await localDeleteDraft('d1');
        expect(await localDrafts()).toEqual([]);
    });
});
