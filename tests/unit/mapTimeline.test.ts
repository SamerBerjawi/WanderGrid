import { describe, expect, it } from 'vitest';
import { buildTemporalSnapshot, timelineBounds } from '../../utils/mapTimeline';
import type { Trip, VisitedItem } from '../../types';

describe('mapTimeline (INT-01)', () => {
    const trips: Trip[] = [
        {
            id: 't-2023',
            name: 'Lisbon 2023',
            location: 'Lisbon',
            startDate: '2023-06-10',
            endDate: '2023-06-15',
            status: 'Past',
            participants: ['u1'],
            coordinates: { lat: 38.72, lng: -9.14, countryCode: 'PT', country: 'Portugal' },
            transports: [
                {
                    id: 'l-2023',
                    itineraryId: 'i1',
                    type: 'One-Way',
                    mode: 'Flight',
                    provider: 'TAP',
                    identifier: 'TP1353',
                    confirmationCode: '',
                    origin: 'LHR',
                    destination: 'LIS',
                    originLat: 51.47,
                    originLng: -0.45,
                    destLat: 38.78,
                    destLng: -9.13,
                    departureDate: '2023-06-10',
                    departureTime: '09:00',
                    arrivalDate: '2023-06-10',
                    arrivalTime: '11:45',
                    distance: 1580,
                },
            ],
        },
        {
            id: 't-2025-layover',
            name: 'Tokyo via Doha',
            location: 'Tokyo',
            startDate: '2025-05-01',
            endDate: '2025-05-12',
            status: 'Past',
            participants: ['u1'],
            coordinates: { lat: 35.68, lng: 139.65, countryCode: 'JP', country: 'Japan' },
            transports: [
                {
                    id: 'l-2025-a',
                    itineraryId: 'i2',
                    type: 'One-Way',
                    mode: 'Flight',
                    provider: 'Qatar Airways',
                    identifier: 'QR4',
                    confirmationCode: '',
                    origin: 'LHR',
                    destination: 'DOH',
                    originLat: 51.47,
                    originLng: -0.45,
                    destLat: 25.27,
                    destLng: 51.61,
                    departureDate: '2025-05-01',
                    departureTime: '10:00',
                    arrivalDate: '2025-05-01',
                    arrivalTime: '19:00',
                    isLayover: true,
                    distance: 5200,
                },
                {
                    id: 'l-2025-b',
                    itineraryId: 'i2',
                    type: 'One-Way',
                    mode: 'Flight',
                    provider: 'Qatar Airways',
                    identifier: 'QR806',
                    confirmationCode: '',
                    origin: 'DOH',
                    destination: 'HND',
                    originLat: 25.27,
                    originLng: 51.61,
                    destLat: 35.55,
                    destLng: 139.78,
                    departureDate: '2025-05-02',
                    departureTime: '02:00',
                    arrivalDate: '2025-05-02',
                    arrivalTime: '18:00',
                    distance: 8250,
                },
            ],
        },
    ];

    const visitedItems: VisitedItem[] = [
        // Undated manual Atlas entry (e.g. childhood trip) should NOT be back-projected by default.
        {
            id: 'v-manual',
            type: 'country',
            code: 'ES',
            name: 'Spain',
            residenceStatuses: ['visited'],
            isManual: true,
        },
        {
            id: 'v-dated',
            type: 'country',
            code: 'FR',
            name: 'France',
            residenceStatuses: ['lived_past'],
            visitDate: '2024-03-01',
            isManual: true,
        },
    ];

    it('bounds min/max dates cleanly without leaking future cutoff metrics', () => {
        const bounds = timelineBounds(trips, visitedItems, '2026-06-15');
        expect(bounds.minDate).toBe('2023-06-10');
        expect(bounds.years).toEqual(['2023', '2024', '2025']);

        // Cutoff end of 2023: MUST only include Portugal/GB from 2023; NO France (2024), NO Japan (2025), NO undated Spain.
        const end2023 = buildTemporalSnapshot(trips, visitedItems, {
            enabled: true,
            mode: 'cumulative',
            startDate: '2023-01-01',
            cutoffDate: '2023-12-31',
            includeUndatedManual: false,
        }, '2026-06-15');

        expect(end2023.visitedCountryCodes).toEqual(['GB-ENG', 'PT']);
        expect(end2023.firstVisitCountries).toEqual(['GB-ENG', 'PT']);
        expect(end2023.summary.legs).toBe(1);
        expect(end2023.summary.uniqueTrips).toBe(1);
        expect(end2023.undatedManualCountries).toEqual(['ES']);
        expect(end2023.undatedManualCount).toBe(1);
    });

    it('excludes later stops, cancelled legs, and unconfirmed past plans from historical visits', () => {
        const lisbon = trips[0];
        const leg = lisbon.transports![0];
        const source: Trip[] = [
            { ...lisbon, locations: [{ name: 'Tokyo', startDate: '2023-06-14', coordinates: { lat: 35.6, lng: 139.7, countryCode: 'JP', country: 'Japan' } }] as Trip['locations'] },
            { ...lisbon, id: 'cancelled-leg', transports: [{ ...leg, id: 'canceled', bookingStatus: 'cancelled' }] },
            { ...lisbon, id: 'unconfirmed', intent: 'planned' },
            { ...trips[1], id: 'overnight', startDate: '2023-06-11', transports: [{ ...leg, id: 'overnight', departureDate: '2023-06-11', arrivalDate: '2023-06-12' }] },
        ];
        const snap = buildTemporalSnapshot(source, [], {
            enabled: true, mode: 'cumulative', cutoffDate: '2023-06-11', startDate: '', includeUndatedManual: false,
        }, '2026-06-15');
        expect(snap.visitedCountryCodes).toEqual(['GB-ENG', 'PT']);
        expect(snap.summary.legs).toBe(1);
        expect(snap.summary.uniqueTrips).toBe(1);
    });

    it('never counts airport layovers as confirmed visited and keeps period-only & compare modes consistent', () => {
        const end2025 = buildTemporalSnapshot(trips, visitedItems, {
            enabled: true,
            mode: 'cumulative',
            startDate: '2023-01-01',
            cutoffDate: '2025-12-31',
            compareYear: '2023',
            includeUndatedManual: false,
        }, '2026-06-15');

        // QA (Doha layover) must remain layover only, NOT confirmed visited!
        expect(end2025.visitedCountryCodes).toEqual(['FR', 'GB-ENG', 'JP', 'PT']);
        expect(end2025.countryStatusMap.QA).toEqual(['layover']);
        expect(end2025.compareSummary?.year).toBe('2023');
        expect(end2025.compareSummary?.legs).toBe(1);

        // Period-only 2025 excludes 2023 Lisbon & 2024 France
        const only2025 = buildTemporalSnapshot(trips, visitedItems, {
            enabled: true,
            mode: 'period',
            startDate: '2025-01-01',
            cutoffDate: '2025-12-31',
            includeUndatedManual: false,
        }, '2026-06-15');

        expect(only2025.visitedCountryCodes).toEqual(['GB-ENG', 'JP']);
        expect(only2025.summary.legs).toBe(2);
        expect(only2025.summary.uniqueTrips).toBe(1);

        // Opt-in includeUndatedManual adds ES
        const withManual = buildTemporalSnapshot(trips, visitedItems, {
            enabled: true,
            mode: 'cumulative',
            startDate: '2023-01-01',
            cutoffDate: '2025-12-31',
            includeUndatedManual: true,
        }, '2026-06-15');
        expect(withManual.visitedCountryCodes).toEqual(['ES', 'FR', 'GB-ENG', 'JP', 'PT']);
    });
});
