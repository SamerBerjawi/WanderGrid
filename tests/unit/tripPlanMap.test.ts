// Map-first planning (WG-08): the trip's own records by day, numbered where they have a place; booked items never
// move; pins and saved places become ordinary activities. Trips and places are made up.
import { describe, expect, it } from 'vitest';
import type { Trip } from '../../types';
import { dayPath, moveActivityTo, pinnedActivity, planMapDays, planMapItems, savedPlacesNear } from '../../utils/tripPlanMap';

const trip = (): Trip => ({
    id: 't1', name: 'Made-up city trip', startDate: '2027-05-01', endDate: '2027-05-03',
    accommodations: [{ id: 's1', name: 'Imaginary Inn', address: '', type: 'Hotel', checkInDate: '2027-05-01', checkInTime: '15:00', checkOutDate: '2027-05-03', checkOutTime: '11:00', coordinates: { lat: 41.0, lng: 2.0 }, plan: { bookingStatus: 'booked' } }],
    transports: [{ id: 'l1', mode: 'Train', origin: 'Made-up Central', destination: 'Imaginary Harbour', departureDate: '2027-05-01', departureTime: '09:10', arrivalDate: '2027-05-01', arrivalTime: '11:20', originLat: 41.5, originLng: 2.5, destLat: 41.01, destLng: 2.01, duration: 130, distance: 180 } as any],
    activities: [
        { id: 'a1', date: '2027-05-01', time: '16:00', title: 'Tile museum', coordinates: { lat: 41.003, lng: 2.002 } },
        { id: 'a2', date: '2027-05-01', time: '', title: 'Concert', plan: { bookingStatus: 'booked' } },
        { id: 'a3', date: '', time: '', title: 'Lighthouse walk', coordinates: { lat: 41.02, lng: 2.03 }, plan: { bookingStatus: 'candidate' } },
        { id: 'a4', date: '2027-06-10', time: '', title: 'Outside the dates' },
    ],
} as unknown as Trip);

describe('tripPlanMap', () => {
    it('lists All, each day and Ideas', () => {
        const days = planMapDays(trip());
        expect(days.map(d => d.id)).toEqual(['all', '2027-05-01', '2027-05-02', '2027-05-03', 'ideas']);
        expect(days.find(d => d.id === 'ideas')!.count).toBe(2);
    });
    it('orders a day by time and numbers only located items; a leg shows its estimate', () => {
        const items = planMapItems(trip(), '2027-05-01');
        expect(items.map(i => [i.id, i.order])).toEqual([['l1', 1], ['s1', 2], ['a1', 3], ['a2', null]]);
        expect(items[0].detail).toBe('Depart 09:10 · 2 h 10 min · 180 km');
        expect(items[1]).toMatchObject({ kind: 'stay', detail: 'Check-in', locked: true });
        expect(items[3]).toMatchObject({ locked: true, lat: null });
        expect(dayPath(items)).toEqual([[2.5, 41.5], [2.01, 41.01], [2.0, 41.0], [2.002, 41.003]]);
        expect(planMapItems(trip(), 'ideas').map(i => [i.id, i.proposed])).toEqual([['a3', true], ['a4', false]]);
        const all = planMapItems(trip(), 'all');
        expect(all.filter(i => i.id === 's1')).toHaveLength(1);
    });
    it('moves only unbooked activities', () => {
        expect(moveActivityTo(trip(), 'a1', '2027-05-02')!.find(a => a.id === 'a1')!.date).toBe('2027-05-02');
        expect(moveActivityTo(trip(), 'a2', '2027-05-02')).toBeNull();
        expect(moveActivityTo(trip(), 'a1', '2027-05-01')).toBeNull();
    });
    it('makes a pinned place an idea activity and finds saved places near the trip', () => {
        expect(pinnedActivity({ name: '  Viewpoint ', lat: 41.1, lon: 2.1, date: '2027-05-02' }, () => 'act-x')).toEqual({
            id: 'act-x', date: '2027-05-02', time: '', title: 'Viewpoint', type: 'sightseeing', coordinates: { lat: 41.1, lng: 2.1 }, plan: { priority: 'recommended', bookingStatus: 'candidate' },
        });
        const t = { ...trip(), activities: [...trip().activities!, { id: 'a5', date: '', time: '', title: 'Linked', placeId: 'p-on' }] } as Trip;
        const near = savedPlacesNear([
            { id: 'p-near', name: 'Near Café', lat: 41.05, lon: 2.05 },
            { id: 'p-far', name: 'Far Fort', lat: 45, lon: 5 },
            { id: 'p-on', name: 'Already on it', lat: 41, lon: 2 },
        ], t);
        expect(near.map(n => n.place.id)).toEqual(['p-near']);
        expect(near[0].distanceM).toBeGreaterThan(3000);
    });
});
