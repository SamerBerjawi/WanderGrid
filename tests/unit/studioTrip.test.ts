import { describe, expect, it } from 'vitest';
import { planTrip } from '../../backend_files/tripStudio/planCore.mjs';
import { readInterchange } from '../../utils/tripInterchangeSchema';
import { adaptInterchange, planImport } from '../../utils/tripInterchange';
import { planPlaces, planToInterchange, studioDraftIdOf, studioExternalId, withKnownPlaces } from '../../utils/studioTrip';

// Made-up places only (the repository is public).
const SRC = [{ id: 'editorial' }];
const catalog: any = {
    destinations: [
        { id: 'zz:port', name: 'Port Town', countryCode: 'NZ', timezone: 'Pacific/Auckland', kind: 'base', lat: -41.2, lon: 174.7, stay: { min: 1, typical: 2, max: 4 }, tags: [], summary: 'x', sources: SRC },
        { id: 'zz:vale', name: 'Green Vale', countryCode: 'NZ', timezone: 'Pacific/Auckland', kind: 'daytrip', dayTripFrom: ['zz:port'], lat: -41.5, lon: 175.1, tags: [], summary: 'x', sources: SRC },
        { id: 'zz:hill', name: 'Hill Town', countryCode: 'NZ', timezone: 'Pacific/Auckland', kind: 'base', lat: -39.9, lon: 176.0, stay: { min: 1, typical: 2, max: 3 }, tags: [], summary: 'x', sources: SRC },
    ],
    places: [
        { id: 'zz:port:museum', destinationId: 'zz:port', kind: 'site', name: 'Port Museum', categories: [], summary: 'x', lat: -41.21, lon: 174.71, priority: 'iconic', duration: { min: 60, typical: 120, max: 180 }, booking: 'required-timed', sources: SRC },
        { id: 'zz:port:lane', destinationId: 'zz:port', kind: 'site', name: 'Quiet Lane', categories: [], summary: 'x', lat: -41.22, lon: 174.72, priority: 'hidden-gem', duration: { min: 30, typical: 60, max: 90 }, sources: SRC },
        { id: 'zz:vale:walk', destinationId: 'zz:vale', kind: 'site', name: 'Vale Walk', categories: [], summary: 'x', lat: -41.51, lon: 175.11, priority: 'highlight', duration: { min: 60, typical: 120, max: 180 }, sources: SRC },
        { id: 'zz:hill:tower', destinationId: 'zz:hill', kind: 'site', name: 'Clock Tower', categories: [], summary: 'x', lat: -39.92, lon: 176.02, priority: 'standard', duration: { min: 30, typical: 60, max: 90 }, sources: SRC },
    ],
    seasons: [],
    climate: [],
};
const input = {
    brief: { start: '2027-02-01', nights: 5 },
    destinations: [{ id: 'zz:port', nights: 3 }, { id: 'zz:vale', nights: 0 }, { id: 'zz:hill', nights: 2 }],
    items: [
        { placeId: 'zz:port:museum', state: 'must' as const }, { placeId: 'zz:port:lane', state: 'saved' as const },
        { placeId: 'zz:vale:walk', state: 'must' as const }, { placeId: 'zz:hill:tower', state: 'saved' as const },
    ],
};

describe('Trip Studio plan into a trip', () => {
    const plan = planTrip(input, catalog);
    if (!plan.ok) throw new Error('fixture plan failed');
    const doc = planToInterchange({ id: 'studio-abc', name: 'Islands test' }, plan, { id: 'zz', title: 'Test pack', version: '1' }, '2027-01-01T00:00:00Z');

    it('writes a valid interchange file with nothing booked', () => {
        const read = readInterchange(JSON.stringify(doc));
        expect(read.ok).toBe(true);
        if (!read.ok) return;
        const a = adaptInterchange(read.value, { now: '2027-01-01T00:00:00Z' });
        expect(a.errors).toEqual([]);
        expect(a.externalId).toBe(studioExternalId('studio-abc'));
        expect(a.locations.map(l => l.name)).toEqual(['Port Town', 'Hill Town']);
        expect(a.accommodations).toEqual([]);
        expect(a.activities.map(x => x.title).sort()).toEqual(['Clock Tower', 'Port Museum', 'Quiet Lane', 'Vale Walk']);
        expect(a.activities.every(x => x.plan?.bookingStatus === 'unbooked' && x.plan?.timeStatus === 'unscheduled')).toBe(true);
        expect(a.activities.find(x => x.title === 'Port Museum')!.description).toMatch(/Needs booking/);
        expect(a.activities.find(x => x.title === 'Quiet Lane')!.plan?.hiddenGem).toBe(true);
        expect(a.transports.some(t => t.isExcursion)).toBe(true);
        expect(a.transports.find(t => !t.isExcursion)!.mode).toBe('Train');
        expect(a.plan.stays!.map(s => s.nights)).toEqual([3, 2]);
    });

    it('updates the same trip on a second import instead of adding copies', () => {
        const read = readInterchange(JSON.stringify(doc));
        if (!read.ok) throw new Error('unreadable');
        const first = planImport(adaptInterchange(read.value, {}), undefined, { tripId: 'trip-1' });
        expect(first.created).toBe(true);
        const again = planImport(adaptInterchange(read.value, {}), first.trip, {});
        expect(again.summary.added.activities).toBe(0);
        expect(again.trip.activities!.length).toBe(first.trip.activities!.length);
        expect(studioDraftIdOf(again.trip.plan?.source?.externalId)).toBe('studio-abc');
    });

    it('gives the made trip the pack\'s coordinates, so its map and route work without geocoding', () => {
        const read = readInterchange(JSON.stringify(doc));
        if (!read.ok) throw new Error('unreadable');
        const made = planImport(adaptInterchange(read.value, {}), undefined, { tripId: 'trip-1' }).trip;
        const places = planPlaces(plan);
        expect(places.map(p => p.name)).toEqual(expect.arrayContaining(['Port Town', 'Green Vale', 'Hill Town', 'Port Museum']));
        const trip = withKnownPlaces(made, places);
        expect(trip.coordinates).toEqual({ lat: -41.2, lng: 174.7 });
        expect(trip.locations!.find(l => l.name === 'Hill Town')!.coordinates).toEqual({ lat: -39.9, lng: 176.0 });
        expect(trip.activities!.find(a => a.title === 'Port Museum')!.coordinates).toEqual({ lat: -41.21, lng: 174.71 });
        const leg = trip.transports!.find(t => !t.isExcursion)!;
        expect([leg.originLat, leg.destLat, leg.originGeoKey]).toEqual([-41.2, -39.9, 'Port Town']);
        // Coordinates already on the trip are kept.
        const edited = { ...made, locations: made.locations!.map(l => ({ ...l, coordinates: { lat: 1, lng: 2 } })) };
        expect(withKnownPlaces(edited, places).locations!.every(l => l.coordinates!.lat === 1)).toBe(true);
    });
});
