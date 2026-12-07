import { describe, expect, it } from 'vitest';
import type { Trip } from '../../types';
import { datedItems, daysBetween, shiftTrip } from '../../utils/tripShift';

// A made-up trip with one of everything that has a date.
const trip: Trip = {
    id: 't1', name: 'Sample trip', location: 'Harbour Town', startDate: '2027-03-30', endDate: '2027-04-02', status: 'Planning', participants: ['u1'],
    excludedDates: ['2027-04-01'],
    transports: [{
        id: 'l1', itineraryId: 'i1', type: 'One-Way', mode: 'Flight', provider: 'Sample Air', identifier: 'SA1', confirmationCode: '', origin: 'AAA', destination: 'BBB',
        departureDate: '2027-03-30', departureTime: '23:10', arrivalDate: '2027-03-31', arrivalTime: '06:05', actualDepartureTime: '23:40', departureGate: 'B4', tailNumber: 'X-ABCD', track: [[1, 2]], departureTerminal: '1',
    }],
    accommodations: [{ id: 's1', name: 'Sample Inn', type: 'Hotel', address: '', checkInDate: '2027-03-31', checkInTime: '15:00', checkOutDate: '2027-04-02', checkOutTime: '11:00', confirmationCode: '' }],
    activities: [{ id: 'a1', title: 'Walk', type: 'Activity', date: '2027-04-01', time: '10:00', location: '', description: '' }],
    locations: [{ id: 'p1', name: 'Harbour Town', startDate: '2027-03-30', endDate: '2027-04-02' }],
    expenses: [{ id: 'x1', date: '2027-01-10', amount: 10, currency: 'EUR', description: 'Deposit', paidBy: 'u1', splitAmong: ['u1'] } as any],
    plan: {
        days: [{ date: '2027-03-31', title: 'Arrive' } as any],
        stays: [{ checkIn: '2027-03-31', checkOut: '2027-04-02', status: 'unbooked', candidates: [] }],
        dayTrips: [{ date: '2027-04-01', title: 'Island' } as any],
    },
};

describe('moving a trip to other dates', () => {
    it('counts days across months and years, either way', () => {
        expect(daysBetween('2027-03-30', '2027-04-06')).toBe(7);
        expect(daysBetween('2027-01-02', '2026-12-30')).toBe(-3);
        expect(daysBetween(undefined, '2027-01-01')).toBe(0);
    });

    it('moves every date on the trip by the same days, across a month end', () => {
        const t = shiftTrip(trip, 3);
        expect([t.startDate, t.endDate]).toEqual(['2027-04-02', '2027-04-05']);
        expect([t.transports![0].departureDate, t.transports![0].arrivalDate]).toEqual(['2027-04-02', '2027-04-03']);
        expect([t.transports![0].departureTime, t.transports![0].arrivalTime]).toEqual(['23:10', '06:05']);
        expect([t.accommodations![0].checkInDate, t.accommodations![0].checkOutDate]).toEqual(['2027-04-03', '2027-04-05']);
        expect(t.activities![0].date).toBe('2027-04-04');
        expect([t.locations![0].startDate, t.locations![0].endDate]).toEqual(['2027-04-02', '2027-04-05']);
        expect(t.plan!.days![0].date).toBe('2027-04-03');
        expect([t.plan!.stays![0].checkIn, t.plan!.stays![0].checkOut]).toEqual(['2027-04-03', '2027-04-05']);
        expect(t.plan!.dayTrips![0].date).toBe('2027-04-04');
        expect(t.excludedDates).toEqual(['2027-04-04']);
        expect(t.expenses![0].date).toBe('2027-01-10');
        expect(trip.startDate).toBe('2027-03-30');
    });

    it('drops what was recorded on the old day of a flight and keeps the booking', () => {
        const leg = shiftTrip(trip, -1).transports![0];
        for (const k of ['actualDepartureTime', 'departureGate', 'tailNumber', 'track'] as const) expect(leg[k]).toBeUndefined();
        expect(leg).toMatchObject({ identifier: 'SA1', departureTerminal: '1', departureDate: '2027-03-29' });
    });

    it('changes nothing for 0 days, and counts what has dates', () => {
        expect(shiftTrip(trip, 0)).toBe(trip);
        expect(datedItems(trip)).toEqual({ legs: 1, stays: 1, activities: 1, days: 1, stops: 1 });
    });
});
