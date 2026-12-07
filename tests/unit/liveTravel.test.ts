import { describe, expect, it } from 'vitest';
import type { Trip } from '../../types';
import { buildDays } from '../../utils/tripItinerary';
import { travelDay } from '../../utils/liveTravel';
import { resolveRoute, PATHS } from '../../utils/routes';
import { flight } from './helpers';

const today = '2027-03-05';
const fixture: Trip = {
    id: 'travel-1', name: 'Lisbon trip', location: 'Lisbon', startDate: today, endDate: '2027-03-08',
    status: 'Upcoming', participants: [],
    locations: [{ id: 'stop', name: 'Brussels', startDate: today, endDate: '2027-03-08', coordinates: { lat: 50.85, lng: 4.35, tz: 'Europe/Brussels' } }],
    activities: [
        { id: 'done', title: 'Breakfast', date: today, time: '08:00' },
        { id: 'draft', title: 'Proposed tour', date: today, time: '09:30', plan: { bookingStatus: 'unbooked' } },
        { id: 'untimed', title: 'Museum', date: today, time: '' },
    ],
    transports: [flight('fly', 'BRU', 'LIS', today, '12:00', '2027-03-06', '01:00')],
    accommodations: [
        { id: 'previous', name: 'Previous hotel', address: 'Old address', type: 'Hotel', checkInDate: '2027-03-04', checkOutDate: today, checkInTime: '15:00', checkOutTime: '08:00' },
        { id: 'tonight', name: 'Tonight hotel', address: 'New address', type: 'Hotel', checkInDate: today, checkOutDate: '2027-03-07', checkInTime: '16:00', checkOutTime: '10:00' },
    ],
};

describe('Live Travel Mode', () => {
    it('opens the day view for a trip with an encoded ID', () => {
        expect(resolveRoute(PATHS.travel('trip@home'))).toEqual({ page: 'travel', id: 'trip@home', redirectTo: null });
    });

    it('shows the next timed commitment and includes stays on check-in day but not check-out day', () => {
        const day = travelDay(fixture, buildDays(fixture), today, today, new Date('2027-03-05T10:00:00+01:00'));
        expect(day.next?.item.item.id).toBe('fly');
        expect(day.stays.map(stay => stay.id)).toEqual(['tonight']);
        expect(day.items.some(item => item.item.id === 'draft')).toBe(true);
    });

    it('keeps the overnight arrival visible on its day without treating it as a new commitment', () => {
        const later = travelDay(fixture, buildDays(fixture), '2027-03-06', today, new Date('2027-03-05T10:00:00+01:00'));
        expect(later.items).toMatchObject([{ kind: 'transport', part: 'arrive' }]);
        expect(later.next).toBeUndefined();
        expect(later.stays.map(stay => stay.id)).toEqual(['tonight']);
    });
});
