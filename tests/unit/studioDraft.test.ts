import { describe, expect, it } from 'vitest';
import {
    briefLabel, briefQuery, copyName, countStates, duplicateDraft, groupItems, itemState, newDraft, removeItem, setItemState, setNights, toggleDestination, totalNights,
} from '../../utils/studioDraft';

// Trip Studio drafts: made-up ids, no real places.
const museum = { id: 'tp:harbour:museum', name: 'Harbour Museum', destinationId: 'tp:harbour' };
const market = { id: 'tp:harbour:market', name: 'Night Market', destinationId: 'tp:harbour' };
const walk = { id: 'tp:valley:walk', name: 'Valley Walk', destinationId: 'tp:valley' };

describe('Trip Studio drafts', () => {
    it('duplicates a draft as a new, unlinked record that shares nothing with the original', () => {
        const original = {
            ...setItemState(toggleDestination(newDraft('d1', 'tp', '2026.01.01', { start: '2027-04-01', nights: 5, travellers: { childAges: [6] } }, 'Harbour idea'), { id: 'tp:harbour', name: 'Harbour', stay: { typical: 3 } }), museum, 'must'),
            pins: [{ placeId: museum.id, date: '2027-04-02' }], transferTimes: [{ from: 'tp:harbour', to: 'tp:valley', hours: 2 }],
            tripId: 'trip-1', version: 4, ownerId: 'u1', createdAt: '2026-12-01T00:00:00Z', updatedAt: '2026-12-02T00:00:00Z',
        };
        const copy = duplicateDraft(original, 'd2', ['Harbour idea']);
        expect(copy.id).toBe('d2');
        expect(copy.name).toBe('Harbour idea (copy)');
        for (const k of ['version', 'ownerId', 'createdAt', 'updatedAt', 'tripId'] as const) expect(copy[k]).toBeUndefined();
        expect(copy.destinations).toEqual(original.destinations);
        expect(copy.items).toEqual(original.items);
        expect(copy.pins).toEqual(original.pins);
        expect(copy.transferTimes).toEqual(original.transferTimes);
        copy.brief.travellers!.childAges!.push(9); copy.items[0].state = 'skip'; copy.destinations[0].nights = 1;
        expect(original.brief.travellers!.childAges).toEqual([6]);
        expect(original.items[0].state).toBe('must');
        expect(original.destinations[0].nights).toBe(3);
    });

    it('names copies so no two drafts share a name', () => {
        expect(copyName('Japan idea', [])).toBe('Japan idea (copy)');
        expect(copyName('Japan idea', ['Japan idea (copy)'])).toBe('Japan idea (copy 2)');
        expect(copyName('Japan idea (copy)', ['Japan idea (copy)', 'Japan idea (copy 2)'])).toBe('Japan idea (copy 3)');
    });

    it('starts empty for a pack and month', () => {
        const d = newDraft('d1', 'tp', '2026.01.01', { month: 4, year: 2027 });
        expect(d).toEqual({ id: 'd1', name: 'New trip idea', packId: 'tp', packVersion: '2026.01.01', brief: { month: 4, year: 2027 }, destinations: [], items: [] });
        expect(countStates(d)).toEqual({ saved: 0, must: 0, skip: 0 });
    });

    it('sets, changes and clears a place state, keeping a copy of its name', () => {
        let d = newDraft('d1', 'tp', undefined);
        d = setItemState(d, museum, 'saved');
        expect(itemState(d, museum.id)).toBe('saved');
        expect(d.items[0]).toEqual({ placeId: museum.id, state: 'saved', name: 'Harbour Museum', destinationId: 'tp:harbour' });
        d = setItemState(d, museum, 'must');
        expect(d.items).toHaveLength(1);
        expect(itemState(d, museum.id)).toBe('must');
        d = setItemState(d, museum, 'must');
        expect(itemState(d, museum.id)).toBeNull();
        d = removeItem(setItemState(d, market, 'skip'), market.id);
        expect(d.items).toEqual([]);
    });

    it('adds destinations with their typical stay and bounds nights', () => {
        let d = newDraft('d1', 'tp', undefined);
        d = toggleDestination(d, { id: 'tp:harbour', name: 'Harbour Town', stay: { typical: 3 } });
        d = toggleDestination(d, { id: 'tp:valley', name: 'Valley', stay: null });
        expect(d.destinations).toEqual([{ id: 'tp:harbour', name: 'Harbour Town', nights: 3 }, { id: 'tp:valley', name: 'Valley', nights: 1 }]);
        expect(totalNights(setNights(d, 'tp:valley', 99))).toBe(63);
        expect(setNights(d, 'tp:valley', -2).destinations[1].nights).toBe(0);
        expect(toggleDestination(d, { id: 'tp:harbour', name: 'Harbour Town' }).destinations.map(x => x.id)).toEqual(['tp:valley']);
    });

    it('groups chosen places by the draft route, must-dos first and skips last', () => {
        let d = newDraft('d1', 'tp', undefined);
        d = toggleDestination(d, { id: 'tp:valley', name: 'Valley' });
        d = setItemState(setItemState(setItemState(d, market, 'skip'), museum, 'saved'), walk, 'must');
        const g = groupItems(d);
        expect(g.map(x => x.destinationId)).toEqual(['tp:valley', 'tp:harbour']);
        expect(g[1].items.map(i => i.state)).toEqual(['saved', 'skip']);
    });

    it('turns a brief into catalog query parameters and words', () => {
        expect(briefQuery({})).toEqual({});
        expect(briefQuery({ month: 4, year: 2027 })).toEqual({ month: '4', year: '2027' });
        expect(briefQuery({ start: '2027-04-01' })).toEqual({ start: '2027-04-01', end: '2027-04-01' });
        expect(briefLabel({ month: 11, year: 2027 })).toBe('November 2027');
        expect(briefLabel({})).toBe('Any time');
    });
});

describe('Trip Studio distances', () => {
    it('measures straight-line distance and lists nearby destinations nearest first', async () => {
        const { distanceKm, nearbyDestinations } = await import('../../utils/studioDraft');
        // Two made-up points one degree of latitude apart: about 111 km.
        expect(Math.round(distanceKm({ lat: 10, lon: 20 }, { lat: 11, lon: 20 }))).toBe(111);
        const a = { id: 'a', lat: 10, lon: 20 };
        const all = [a, { id: 'b', lat: 10.5, lon: 20 }, { id: 'c', lat: 10.2, lon: 20 }, { id: 'd', lat: 30, lon: 20 }, { id: 'e', lat: null, lon: null }];
        expect(nearbyDestinations(a, all).map(x => x.dest.id)).toEqual(['c', 'b']);
    });
});

describe('Trip Studio visits from the Atlas', () => {
    it('marks a destination when a visited city is near it, nearest first, and ignores countries and cleared ones', async () => {
        const { visitsByDestination } = await import('../../utils/studioDraft');
        const dests = [{ id: 'x:a', lat: 10, lon: 10 }, { id: 'x:b', lat: 20, lon: 20 }, { id: 'x:c', lat: null, lon: null }];
        const visited = [
            { type: 'city', name: 'Near A', lat: 10.05, lng: 10.05, visitDate: '2019-05-02' },
            { type: 'city', name: 'Nearer A', lat: 10.01, lng: 10.0 },
            { type: 'country', name: 'Land', lat: 20, lng: 20 },
            { type: 'city', name: 'Cleared', lat: 20, lng: 20, excluded: true },
        ];
        const v = visitsByDestination(dests, visited);
        expect([...v.keys()]).toEqual(['x:a']);
        expect(v.get('x:a')!.name).toBe('Nearer A');
        expect(v.get('x:a')!.date).toBeNull();
    });
});
