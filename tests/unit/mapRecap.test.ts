import { describe, expect, it } from 'vitest';
import { buildMapModel } from '../../components/new/map/mapModel';
import { buildTravelRecap } from '../../utils/mapRecap';
import type { Trip, User, VisitedItem } from '../../types';

const users: User[] = [
    { id: 'u1', name: 'Samer Berjawi', email: 'samer@example.com', role: 'Admin', leaveBalance: 20, takenLeave: 0, allowance: 20 },
    { id: 'u2', name: 'Lina Berjawi', email: 'lina@example.com', role: 'Partner', leaveBalance: 20, takenLeave: 0, allowance: 20 },
];

const trips: Trip[] = [
    {
        id: 't-2025',
        name: 'Summer Japan',
        kind: 'trip',
        status: 'Past',
        location: 'Tokyo',
        startDate: '2025-07-01',
        endDate: '2025-07-10',
        participants: ['u1', 'u2'],
        transports: [
            {
                id: 'f1',
                itineraryId: 'it-1',
                type: 'One-Way',
                mode: 'Flight',
                origin: 'BRU',
                destination: 'NRT',
                departureDate: '2025-07-01',
                departureTime: '10:00',
                arrivalDate: '2025-07-02',
                arrivalTime: '08:00',
                originLat: 50.9,
                originLng: 4.48,
                destLat: 35.76,
                destLng: 140.39,
                distance: 9500,
                provider: 'ANA',
                identifier: 'NH232',
                confirmationCode: 'AAA111',
            },
        ],
    },
    {
        id: 't-2026',
        name: 'Lisbon Weekend',
        kind: 'trip',
        status: 'Past',
        location: 'Lisbon',
        startDate: '2026-03-03',
        endDate: '2026-03-06',
        participants: ['u1'],
        transports: [
            {
                id: 'f2',
                itineraryId: 'it-2',
                type: 'One-Way',
                mode: 'Flight',
                origin: 'BRU',
                destination: 'LIS',
                departureDate: '2026-03-03',
                departureTime: '09:00',
                arrivalDate: '2026-03-03',
                arrivalTime: '11:45',
                originLat: 50.9,
                originLng: 4.48,
                destLat: 38.77,
                destLng: -9.13,
                distance: 1700,
                provider: 'TAP',
                identifier: 'TP641',
                confirmationCode: 'BBB222',
            },
        ],
    },
    {
        id: 't-cancel',
        name: 'Canceled Hop',
        kind: 'trip',
        status: 'Cancelled',
        location: 'Madrid',
        startDate: '2026-05-01',
        endDate: '2026-05-02',
        participants: ['u1'],
        transports: [],
    },
];

const visitedItems: VisitedItem[] = [
    { id: 'v1', name: 'Japan', code: 'JP', type: 'country', residenceStatus: 'visited' },
];

const countryCodeOf = (lng: number) =>
    lng < 0 ? { code: 'PT', name: 'Portugal' } : lng > 100 ? { code: 'JP', name: 'Japan' } : { code: 'BE', name: 'Belgium' };

describe('buildTravelRecap (STORY-02)', () => {
    const model = buildMapModel(trips, { mode: 'all', groupAirports: false, today: '2026-06-15' });

    it('computes deterministic annual metrics, first-visit countries, and excludes canceled trips', () => {
        const recap2026 = buildTravelRecap({
            trips,
            visitedItems,
            model,
            users,
            countryCodeOf,
            options: { template: 'annual', year: 2026 },
        });

        expect(recap2026.headline).toBe('Your 2026 in motion');
        expect(recap2026.totals.trips).toBe(1);
        expect(recap2026.totals.journeys).toBe(1);
        expect(recap2026.totals.distanceKm).toBe(1700);
        expect(recap2026.totals.travelDays).toBe(4);
        // Belgium already visited in 2025, Portugal first reached in 2026
        expect(recap2026.firstVisitCountries).toEqual([{ code: 'PT', name: 'Portugal' }]);
        expect(recap2026.candidateTrips.some(t => t.id === 't-cancel')).toBe(false);
    });

    it('honors manual trip exclusion and privacy redaction toggles', () => {
        const redacted = buildTravelRecap({
            trips,
            visitedItems,
            model,
            users,
            countryCodeOf,
            options: {
                template: 'annual',
                year: 2025,
                includePeople: false,
                includeDates: false,
                includeLocations: false,
            },
        });
        expect(redacted.peopleNames).toEqual([]);
        expect(redacted.totals.travelDays).toBeNull();
        expect(redacted.mostVisitedPlaces).toEqual([]);
        expect(redacted.photos).toEqual([]);
        expect(redacted.longestJourney?.origin).toBe('Redacted origin');

        const excluded = buildTravelRecap({
            trips,
            visitedItems,
            model,
            users,
            countryCodeOf,
            options: {
                template: 'annual',
                year: 2025,
                excludedTripIds: ['t-2025'],
            },
        });
        expect(excluded.totals.journeys).toBe(0);
        expect(excluded.totals.distanceKm).toBe(0);
    });
});
