import { describe, expect, it } from 'vitest';
import {
    attributeTripMembers,
    compareTwoTravelers,
    filterTripsByTravelerScope,
} from '../../utils/mapTravelers';
import type { Trip, User } from '../../types';

describe('mapTravelers (INT-02)', () => {
    const users: User[] = [
        { id: 'u1', name: 'Alice', role: 'Admin', leaveBalance: 20, takenLeave: 0, allowance: 20 },
        { id: 'u2', name: 'Bob', role: 'Partner', leaveBalance: 20, takenLeave: 0, allowance: 20 },
    ];

    const trips: Trip[] = [
        {
            id: 'shared-trip',
            name: 'Family Rome',
            location: 'Rome',
            startDate: '2025-07-01',
            endDate: '2025-07-05',
            status: 'Past',
            participants: ['u1', 'u2'],
            transports: [
                {
                    id: 'l-shared',
                    itineraryId: 'i1',
                    type: 'One-Way',
                    mode: 'Flight',
                    provider: 'BA',
                    identifier: 'BA554',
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
                },
                {
                    id: 'l-alice-only',
                    itineraryId: 'i2',
                    type: 'One-Way',
                    mode: 'Train',
                    provider: 'Trenitalia',
                    identifier: 'FR9612',
                    confirmationCode: '',
                    origin: 'FCO',
                    destination: 'MXP',
                    originLat: 41.8,
                    originLng: 12.24,
                    destLat: 45.63,
                    destLng: 8.73,
                    departureDate: '2025-07-03',
                    departureTime: '10:00',
                    arrivalDate: '2025-07-03',
                    arrivalTime: '13:30',
                    passengers: ['u1'],
                    distance: 520,
                },
            ],
        },
        {
            id: 'bob-trip',
            name: 'Bob Berlin',
            location: 'Berlin',
            startDate: '2025-09-10',
            endDate: '2025-09-12',
            status: 'Past',
            participants: ['u2'],
            transports: [
                {
                    id: 'l-bob',
                    itineraryId: 'i3',
                    type: 'One-Way',
                    mode: 'Flight',
                    provider: 'LH',
                    identifier: 'LH175',
                    confirmationCode: '',
                    origin: 'CDG',
                    destination: 'BER',
                    originLat: 49.01,
                    originLng: 2.55,
                    destLat: 52.37,
                    destLng: 13.52,
                    departureDate: '2025-09-10',
                    departureTime: '14:00',
                    arrivalDate: '2025-09-10',
                    arrivalTime: '15:50',
                    distance: 880,
                },
            ],
        },
        {
            // Standalone flight with no participants/passengers: MUST NOT be attributed to Alice or Bob.
            id: 'independent-flight-9',
            name: 'Independent: Oslo',
            location: 'Oslo',
            startDate: '2025-11-01',
            endDate: '2025-11-01',
            status: 'Past',
            participants: [],
            transports: [
                {
                    id: 'l-unattributed',
                    itineraryId: 'i4',
                    type: 'One-Way',
                    mode: 'Flight',
                    provider: 'SAS',
                    identifier: 'SK804',
                    confirmationCode: '',
                    origin: 'LHR',
                    destination: 'OSL',
                    originLat: 51.47,
                    originLng: -0.45,
                    destLat: 60.19,
                    destLng: 11.1,
                    departureDate: '2025-11-01',
                    departureTime: '11:00',
                    arrivalDate: '2025-11-01',
                    arrivalTime: '14:15',
                    distance: 1200,
                },
            ],
        },
    ];

    it('never attributes standalone or unattributed records to a specific member', () => {
        expect(attributeTripMembers(trips[2], trips[2].transports![0])).toEqual([]);

        const alice = filterTripsByTravelerScope(trips, { mode: 'selected', memberIds: ['u1'] });
        expect(alice.trips.map(t => t.id)).toEqual(['shared-trip']);
        expect(alice.unattributedLegs).toBe(1);

        const shared = filterTripsByTravelerScope(trips, { mode: 'shared' });
        expect(shared.trips).toHaveLength(1);
        expect(shared.trips[0].transports?.map(l => l.id)).toEqual(['l-shared']);
    });

    it('compares two travelers showing shared vs exclusive corridors and countries cleanly', () => {
        const cmp = compareTwoTravelers(trips, 'u1', 'u2', users, '2026-06-15');
        expect(cmp.memberAName).toBe('Alice');
        expect(cmp.memberBName).toBe('Bob');
        expect(cmp.statsA.legs).toBe(2);
        expect(cmp.statsB.legs).toBe(2);
        expect(cmp.sharedStats.legs).toBe(1);
        expect(cmp.overlapCountries).toEqual(['GB-ENG', 'IT']);
        expect(cmp.onlyBCountries).toEqual(['DE', 'FR']);
        expect(cmp.onlyACountries).toEqual([]);
        expect(cmp.unattributedLegs).toBe(1);

        const ownershipValues = Object.values(cmp.routeOwnership);
        expect(ownershipValues).toContain('shared'); // LHR<->FCO
        expect(ownershipValues).toContain('a'); // FCO<->MXP
        expect(ownershipValues).toContain('b'); // CDG<->BER
    });
});
