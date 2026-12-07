import { describe, expect, it } from 'vitest';
import { buildMapModel } from '../../components/new/map/mapModel';
import {
    computeCountryChoropleth,
    computeDistanceRings,
    computeHubAnalysis,
    computeTimeSpent,
    computeTravelPatterns,
    mergeDateIntervals,
} from '../../utils/mapAnalytics';
import type { ScratchCityPin } from '../../hooks/useExpeditionMapData';
import type { Trip } from '../../types';

describe('mapAnalytics (INT-03)', () => {
    const trips: Trip[] = [
        {
            id: 't1',
            name: 'Italy 1',
            location: 'Rome',
            startDate: '2025-07-01',
            endDate: '2025-07-06',
            status: 'Past',
            participants: ['u1'],
            coordinates: { lat: 41.9, lng: 12.49, countryCode: 'IT', country: 'Italy' },
            transports: [
                {
                    id: 'l1',
                    itineraryId: 'i1',
                    type: 'One-Way',
                    mode: 'Flight',
                    provider: 'BA',
                    identifier: 'BA550',
                    confirmationCode: '',
                    origin: 'LHR',
                    destination: 'FCO',
                    originLat: 51.47,
                    originLng: -0.45,
                    destLat: 41.8,
                    destLng: 12.24,
                    departureDate: '2025-07-01',
                    departureTime: '09:00',
                    arrivalDate: '2025-07-01',
                    arrivalTime: '12:30',
                    distance: 1440,
                    cost: 280,
                },
            ],
        },
        {
            id: 't2',
            name: 'Italy Overlap + Extended',
            location: 'Milan',
            startDate: '2025-07-04',
            endDate: '2025-07-10',
            status: 'Past',
            participants: ['u1'],
            excludeCostsFromAnalytics: true,
            coordinates: { lat: 45.46, lng: 9.19, countryCode: 'IT', country: 'Italy' },
            transports: [
                {
                    id: 'l2',
                    itineraryId: 'i2',
                    type: 'One-Way',
                    mode: 'Train',
                    provider: 'Trenitalia',
                    identifier: 'FR1',
                    confirmationCode: '',
                    origin: 'FCO',
                    destination: 'MXP',
                    originLat: 41.8,
                    originLng: 12.24,
                    destLat: 45.63,
                    destLng: 8.73,
                    departureDate: '2025-07-05',
                    departureTime: '10:00',
                    arrivalDate: '2025-07-05',
                    arrivalTime: '13:15',
                    distance: 520,
                    cost: 90, // excluded because trip excludeCostsFromAnalytics=true
                },
            ],
        },
        {
            id: 't-undated',
            name: 'Undated Italy',
            location: 'Florence',
            startDate: '',
            endDate: '',
            status: 'Past',
            participants: ['u1'],
            coordinates: { lat: 43.77, lng: 11.25, countryCode: 'IT', country: 'Italy' },
        },
    ];

    const pins: ScratchCityPin[] = [
        { id: 'p-rome', name: 'Rome', lat: 41.9, lng: 12.49, countryCode: 'IT', statuses: ['visited'], tripIds: ['t1'], source: 'both' },
    ];

    it('merges overlapping intervals so overlapping trips are not double-counted', () => {
        // July 1..6 (6 days) + July 4..10 (7 days) merged => July 1..10 = 10 days (not 13).
        expect(mergeDateIntervals([['2025-07-01', '2025-07-06'], ['2025-07-04', '2025-07-10']])).toBe(10);

        const timeSpent = computeTimeSpent(trips);
        const italy = timeSpent.rows.find(r => r.code === 'IT');
        expect(italy?.days).toBe(10);
        expect(timeSpent.undatedTripsCount).toBe(1);
    });

    it('builds country choropleth, hub analysis, geodesic rings, and travel patterns respecting cost exclusions', () => {
        const choropleth = computeCountryChoropleth(trips, pins, 'days');
        expect(choropleth.values.IT).toBe(10);
        expect(choropleth.values.DE).toBeUndefined(); // unvisited remains null/undefined, never 0

        const model = buildMapModel(trips, { mode: 'all', groupAirports: false, today: '2026-06-15' });
        const hubs = computeHubAnalysis(model);
        expect(hubs.rows[0].place.id).toBe('FCO');
        expect(hubs.rows[0].arrivals).toBe(1);
        expect(hubs.rows[0].departures).toBe(1);

        const rings = computeDistanceRings([-0.45, 51.47], 'London', model, [500, 1500, 3000]);
        expect(rings.geojson.features).toHaveLength(3);
        expect(rings.bands.find(b => b.radiusKm === 1500)?.placesCount).toBe(2); // FCO & MXP

        const continents = new Map([['IT', 'Europe'], ['GB', 'Europe']]);
        const patterns = computeTravelPatterns(trips, model, continents, 'EUR');
        expect(patterns.totalBookedCost).toBe(280); // t2 cost excluded cleanly
        expect(patterns.costedTripsCount).toBe(1);
        expect(patterns.co2TotalKg).toBeGreaterThan(0);
        expect(patterns.continents[0]).toEqual({ continent: 'Europe', count: 3 });
        expect(patterns.seasons.find(s => s.season === 'summer')?.count).toBe(2);
    });
});
