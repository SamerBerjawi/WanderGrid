import { describe, expect, it } from 'vitest';
import type { Trip } from '../../types';
import { buildDays } from '../../utils/tripItinerary';
import { dateIn, liveItems, nextAction, ticketsOf, transfersAhead, tripToday, tripsUnderWay, tripZoneOn } from '../../utils/liveDay';
import type { VisitRecord } from '../../backend_files/places/visitCore.mjs';

const TOKYO = { lat: 35.68, lng: 139.76, tz: 'Asia/Tokyo' };
const trip = (over: Partial<Trip> = {}): Trip => ({
    id: 'trip-live', name: 'Made-up Tokyo days', startDate: '2027-03-05', endDate: '2027-03-08', status: 'Upcoming', participants: ['me', 'pal'],
    transports: [
        { id: 'leg-in', itineraryId: 'j', type: 'One-Way', mode: 'Train', provider: 'Made-up Rail', identifier: 'X1', confirmationCode: 'RAIL-1', origin: 'Airport', destination: 'Tokyo',
          departureDate: '2027-03-05', departureTime: '09:00', arrivalDate: '2027-03-05', arrivalTime: '10:00', seatNumber: '4A' },
        { id: 'leg-gone', itineraryId: 'j', type: 'One-Way', mode: 'Bus', provider: 'Made-up Bus', identifier: '', confirmationCode: 'BUS-9', origin: 'Tokyo', destination: 'Lake',
          departureDate: '2027-03-06', departureTime: '08:00', arrivalDate: '2027-03-06', arrivalTime: '10:00', bookingStatus: 'cancelled' },
        { id: 'leg-night', itineraryId: 'j', type: 'One-Way', mode: 'Train', provider: 'Made-up Sleeper', identifier: 'N7', confirmationCode: '', origin: 'Tokyo', destination: 'North',
          departureDate: '2027-03-07', departureTime: '22:30', arrivalDate: '2027-03-08', arrivalTime: '06:10', passengers: ['pal'] },
    ],
    accommodations: [{ id: 'stay', name: 'Made-up Inn', address: '1 Pretend Street', type: 'Hotel', checkInDate: '2027-03-05', checkInTime: '15:00', checkOutDate: '2027-03-08', checkOutTime: '10:00',
        confirmationCode: 'INN-5', coordinates: TOKYO, placeId: 'place-inn' }],
    activities: [
        { id: 'act-temple', date: '2027-03-05', time: '11:00', title: 'Made-up Temple', placeId: 'place-temple', coordinates: TOKYO },
        { id: 'act-market', date: '2027-03-05', time: '13:00', title: 'Made-up Market', coordinates: TOKYO, plan: { bookingStatus: 'unbooked', timeStatus: 'tentative' } },
        { id: 'act-show', date: '2027-03-05', time: '19:00', title: 'Made-up Show', placeId: 'place-show', coordinates: TOKYO, plan: { bookingStatus: 'paid' } },
        { id: 'act-cafe', date: '2027-03-05', time: '', title: 'Made-up Cafe', placeId: 'place-cafe' },
    ],
    ...over,
} as Trip);

const visit = (itemId: string, outcome: VisitRecord['outcome']): VisitRecord => ({ id: `visit-${itemId}`, placeId: 'p', outcome, date: '2027-03-05', tripId: 'trip-live', itemId });

describe('live trip day (WG-14)', () => {
    it('uses the trip-local date, not the device date', () => {
        const t = trip();
        expect(tripZoneOn(t, '2027-03-06')).toBe('Asia/Tokyo');
        // 16:30 UTC on the 5th is 01:30 on the 6th in Tokyo.
        expect(dateIn('Asia/Tokyo', new Date('2027-03-05T16:30:00Z'))).toBe('2027-03-06');
        expect(tripToday(t, new Date('2027-03-05T16:30:00Z'))).toEqual({ date: '2027-03-06', zone: 'Asia/Tokyo' });
        // No known zone: the device date.
        const bare = trip({ accommodations: [] });
        expect(tripToday(bare, new Date(2027, 2, 5, 12)).zone).toBeNull();
        expect(tripToday(bare, new Date(2027, 2, 5, 12)).date).toBe('2027-03-05');
    });

    it('never confirms by the clock: past items stay unconfirmed until answered', () => {
        const t = trip();
        const days = buildDays(t);
        const now = new Date('2027-03-05T05:00:00Z'); // 14:00 in Tokyo
        const items = liveItems(t, days, '2027-03-05', [visit('act-temple', 'visited')], 'me', now, () => undefined);
        const by = (id: string) => items.find(i => i.entry.item.id === id)!;
        expect(by('act-temple').state).toBe('done');
        expect(by('act-market')).toMatchObject({ state: 'unconfirmed', proposed: true, fixed: undefined });
        expect(by('act-market').answer).toBeUndefined(); // no place to record a visit at
        expect(by('act-show')).toMatchObject({ state: 'upcoming', fixed: 'Booked' });
        expect(by('act-show').answer).toMatchObject({ placeId: 'place-show', kind: 'activity' });
        expect(by('act-cafe').state).toBe('untimed');
        expect(by('stay').answer).toMatchObject({ placeId: 'place-inn', kind: 'stay', itemId: 'stay' });
        expect(by('leg-in')).toMatchObject({ state: 'unconfirmed', fixed: 'Booking reference', answer: undefined });

        const skipped = liveItems(t, days, '2027-03-05', [visit('act-temple', 'canceled')], 'me', now)[0];
        expect(liveItems(t, days, '2027-03-05', [visit('act-temple', 'skipped')], 'me', now).find(i => i.entry.item.id === 'act-temple')!.state).toBe('skipped');
        expect(skipped).toBeTruthy();
    });

    it('marks cancelled legs and keeps other travellers’ legs out', () => {
        const t = trip();
        const days = buildDays(t);
        const now = new Date('2027-03-05T00:00:00Z');
        expect(liveItems(t, days, '2027-03-06', [], 'me', now).find(i => i.entry.item.id === 'leg-gone')!.state).toBe('cancelled');
        expect(liveItems(t, days, '2027-03-07', [], 'me', now).some(i => i.entry.item.id === 'leg-night')).toBe(false);
        // The overnight leg shows its arrival on the next day for the traveller on it.
        expect(liveItems(t, days, '2027-03-08', [], 'pal', now).find(i => i.entry.item.id === 'leg-night')!.entry).toMatchObject({ part: 'arrive' });
    });

    it('finds the next committed action, skipping plans and answered items', () => {
        const t = trip();
        const days = buildDays(t);
        const next = nextAction(t, days, '2027-03-05', [], 'me', new Date('2027-03-05T02:30:00Z')); // 11:30 Tokyo
        expect(next?.item.entry.item.id).toBe('stay'); // check-in 15:00; the 13:00 market is only a plan
        const later = nextAction(t, days, '2027-03-05', [], 'me', new Date('2027-03-05T09:00:00Z')); // 18:00 Tokyo
        expect(later?.item.entry.item.id).toBe('act-show');
    });

    it('lists tickets from the trip’s own bookings and transfers ahead', () => {
        const t = trip();
        const tickets = ticketsOf(t, 'me');
        expect(tickets.map(x => x.id)).toEqual(['leg-in', 'stay', 'act-show', 'leg-gone']);
        expect(tickets[0].rows).toContainEqual(['Seat', '4A']);
        expect(tickets.find(x => x.id === 'leg-gone')!.cancelled).toBe(true);
        expect(ticketsOf(t, 'pal').some(x => x.id === 'leg-night')).toBe(false); // no reference, seat or gate

        const days = buildDays(t);
        const ahead = transfersAhead(t, days, '2027-03-05', 'me', new Date('2027-03-05T00:00:00Z'));
        expect(ahead.map(a => [a.leg.id, a.cancelled])).toEqual([['leg-in', false], ['leg-gone', true]]);
    });

    it('finds every trip under way, by each trip’s own date', () => {
        const a = trip();
        const b = trip({ id: 'trip-b', name: 'Made-up work trip', startDate: '2027-03-06', endDate: '2027-03-06', accommodations: [], participants: ['me'] });
        const c = trip({ id: 'trip-c', name: 'Not mine', participants: ['pal'] });
        const now = new Date('2027-03-05T16:30:00Z');
        const list = tripsUnderWay([a, b, c], now, t => (t.participants || []).includes('me'));
        expect(list.map(x => [x.trip.id, x.date, x.day])).toEqual([['trip-live', '2027-03-06', 2]]);
        const cancelled = tripsUnderWay([{ ...a, status: 'Cancelled' }], now, () => true);
        expect(cancelled).toEqual([]);
    });
});
