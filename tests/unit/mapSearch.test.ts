import { beforeEach, describe, expect, it } from 'vitest';
import { buildMapModel } from '../../components/new/map/mapModel';
import {
    buildUnifiedSearchEntries,
    clearRecentMapSearches,
    foldText,
    isPointInBounds,
    loadRecentMapSearches,
    pushRecentMapSearch,
    rankLocalSearch,
} from '../../utils/mapSearch';
import type { Trip } from '../../types';
import { TEST_TODAY } from '../fixtures/mapFixtures';

const tripNoTransports = (id: string, name: string, lat: number, lng: number): Trip => ({
    id,
    name,
    location: name,
    startDate: '2025-03-01',
    endDate: '2025-03-05',
    status: 'Past',
    participants: [],
    transports: [],
    coordinates: { lat, lng },
});

describe('mapSearch (UX-03)', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('folds diacritics cleanly so ASCII queries find accented names', () => {
        expect(foldText('Malmö')).toBe('malmo');
        expect(foldText('São Paulo')).toBe('sao paulo');
    });

    it('indexes >200 trips without truncation and includes trips without transport legs', () => {
        const manyTrips: Trip[] = Array.from({ length: 240 }, (_, i) =>
            tripNoTransports(`t-${i}`, i === 235 ? 'Malmö Weekend Escape' : `Trip ${i}`, 55.6, 13.0)
        );
        const model = buildMapModel([], { mode: 'all', groupAirports: false, today: TEST_TODAY });
        const entries = buildUnifiedSearchEntries({
            trips: manyTrips,
            model,
            visitedPlaces: [],
            visitedCountryCodes: ['SE'],
            countryStatusMap: { SE: ['visited'] },
            countryOptions: [],
        });

        const hits = rankLocalSearch(entries, 'malmo');
        expect(hits.some(h => h.tripId === 't-235')).toBe(true);
        const swedenHits = rankLocalSearch(entries, 'sweden');
        expect(swedenHits.some(h => h.kind === 'country' && h.countryCode === 'SE')).toBe(true);
    });

    it('supports visible-area bounding box filtering including unwrapped antimeridian bounds', () => {
        expect(isPointInBounds(-157.9, 21.3, [[140, 15], [210, 40]])).toBe(true); // Honolulu inside [140E, 150W]
        expect(isPointInBounds(2.35, 48.85, [[140, 15], [210, 40]])).toBe(false); // Paris outside

        const entries = buildUnifiedSearchEntries({
            trips: [
                tripNoTransports('t-tyo', 'Tokyo Trip', 35.68, 139.76),
                tripNoTransports('t-par', 'Paris Trip', 48.85, 2.35),
            ],
            model: buildMapModel([], { mode: 'all', groupAirports: false, today: TEST_TODAY }),
            visitedPlaces: [],
            visitedCountryCodes: [],
            countryStatusMap: {},
            countryOptions: [],
        });

        const inPacific = rankLocalSearch(entries, 'trip', { visibleBounds: [[130, 20], [160, 45]] });
        expect(inPacific.map(e => e.tripId)).toEqual(['t-tyo']);
    });

    it('scopes recent map searches per user', () => {
        pushRecentMapSearch('u1', { id: 'trip:1', label: 'Kyoto', group: 'Trips' });
        expect(loadRecentMapSearches('u1')).toHaveLength(1);
        expect(loadRecentMapSearches('u2')).toHaveLength(0);
        clearRecentMapSearches('u1');
        expect(loadRecentMapSearches('u1')).toHaveLength(0);
    });
});
