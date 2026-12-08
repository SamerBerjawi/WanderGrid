import { describe, expect, it } from 'vitest';
import { hasPassengerOverlap, isMyFlight, resolveSegmentPassengers } from '../../utils/flightScope';
import { flight, independent, record, tripOf } from './helpers';

describe('passenger scope & ownership rules (FLT-12)', () => {
    const sam = { id: 'u-sam', email: 'sam@test.local', role: 'Partner' };
    const maya = { id: 'u-maya', email: 'maya@test.local', role: 'Partner' };
    const familyTrip = {
        ...tripOf('t-fam'),
        participants: ['u-sam', 'u-maya'],
        companions: [{ id: 'c-emp', name: 'Employer', role: 'Employer' as const, isPayerOnly: true, excludeFromAnalytics: true }],
    };

    it('treats explicit empty passengers array [] as authoritative (not inheriting everyone on trip)', () => {
        const leg = flight('1', 'BRU', 'NRT', '2026-04-10', '20:00', '2026-04-11', '16:00', { passengers: [] });
        expect(resolveSegmentPassengers(leg, familyTrip)).toEqual([]);
        expect(isMyFlight(record(leg, familyTrip), sam)).toBe(false);
    });

    it('inherits non-payer-only trip travellers only when passengers is undefined', () => {
        const leg = flight('1', 'BRU', 'NRT', '2026-04-10', '20:00', '2026-04-11', '16:00');
        expect(resolveSegmentPassengers(leg, familyTrip)).toEqual(['u-sam', 'u-maya']);
        expect(isMyFlight(record(leg, familyTrip), maya)).toBe(true);
    });

    it('scopes a trip flight strictly to explicit passengers when provided', () => {
        const samOnly = flight('1', 'LHR', 'JFK', '2026-05-01', '09:00', '2026-05-01', '12:00', { passengers: ['u-sam'] });
        expect(isMyFlight(record(samOnly, familyTrip), sam)).toBe(true);
        expect(isMyFlight(record(samOnly, familyTrip), maya)).toBe(false);
    });

    it('respects independent flight ownership when unassigned', () => {
        const owned = { ...flight('1', 'AMS', 'LHR', '2026-05-01', '09:00', '2026-05-01', '09:30'), ownerId: 'u-maya' };
        expect(isMyFlight(record(owned, independent), maya)).toBe(true);
        expect(isMyFlight(record(owned, independent), sam)).toBe(false);
    });

    it('detects passenger overlap accurately for grouping & connection checks', () => {
        const a = record(flight('1', 'AMS', 'FRA', '2026-05-01', '08:00', '2026-05-01', '09:15', { passengers: ['u-sam'] }), familyTrip);
        const b = record(flight('2', 'FRA', 'NRT', '2026-05-01', '11:30', '2026-05-02', '07:00', { passengers: ['u-maya'] }), familyTrip);
        const c = record(flight('3', 'FRA', 'NRT', '2026-05-01', '11:30', '2026-05-02', '07:00', { passengers: ['u-sam'] }), familyTrip);
        expect(hasPassengerOverlap(a, b)).toBe(false);
        expect(hasPassengerOverlap(a, c)).toBe(true);
    });
});
