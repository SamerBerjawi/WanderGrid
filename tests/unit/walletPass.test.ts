// WG-09: Apple Wallet passes, boarding-pass barcodes and cancellations. Passes, names and codes are made up.
import { describe, expect, it } from 'vitest';
import { isCancellation, parseBookings, readBcbp } from '../../utils/bookingParser';

const TODAY = '2026-01-15';
const pass = (o: Record<string, unknown>) => JSON.stringify({ formatVersion: 1, passTypeIdentifier: 'pass.test.example', serialNumber: 'x', teamIdentifier: 'T', organizationName: 'Example Air', description: 'Boarding pass', ...o });

describe('boarding-pass barcodes (IATA BCBP)', () => {
    it('reads two legs and keeps no passenger name', () => {
        const two = 'M2TRAVELLER/MADEUP    EQX7PLM BRUFRAXA 0101 062Y012A0042 100QX7PLM FRAJFKXA 0400 062J002C0007 100';
        const legs = readBcbp(two, TODAY);
        expect(legs.map(l => [l.identifier, l.origin, l.destination, l.departureDate, l.seatNumber])).toEqual([['XA 101', 'BRU', 'FRA', '2026-03-03', '12A'], ['XA 400', 'FRA', 'JFK', '2026-03-03', '2C']]);
        expect(JSON.stringify(legs)).not.toContain('TRAVELLER');
    });
    it('puts a day of the year already past into next year', () => {
        expect(readBcbp('M1TRAVELLER/MADEUP    EQX7PLM BRULISXA 1234 010Y012A0042 100', TODAY)[0].departureDate).toBe('2027-01-10');
    });
    it('ignores text that only looks like the start of one', () => {
        expect(readBcbp('M1 is a motorway', TODAY)).toEqual([]);
    });
});

describe('Apple Wallet passes', () => {
    it('a flight boarding pass is read from its barcode, with the pass time', () => {
        const r = parseBookings(pass({ relevantDate: '2026-03-03T06:05:00+01:00', barcodes: [{ format: 'PKBarcodeFormatQR', message: 'M1TRAVELLER/MADEUP    EQX7PLM BRULISXA 1234 062Y012A0042 100' }], boardingPass: { transitType: 'PKTransitTypeAir', primaryFields: [{ key: 'origin', value: 'BRU' }, { key: 'destination', value: 'LIS' }] } }), TODAY);
        expect(r.bookings).toHaveLength(1);
        expect(r.bookings[0]).toMatchObject({ kind: 'transport', source: 'wallet', transport: { identifier: 'XA 1234', origin: 'BRU', destination: 'LIS', departureDate: '2026-03-03', departureTime: '06:05', confirmationCode: 'QX7PLM', provider: 'Example Air' } });
    });
    it('a train pass without a BCBP barcode is read from its fields', () => {
        const r = parseBookings(pass({ organizationName: 'Example Rail', relevantDate: '2026-04-10T08:52:00+02:00', barcodes: [{ message: 'opaque-ticket-123' }], boardingPass: {
            transitType: 'PKTransitTypeTrain', primaryFields: [{ key: 'from', label: 'From', value: 'Made-up Central' }, { key: 'to', label: 'To', value: 'Imaginary North' }],
            auxiliaryFields: [{ key: 'train', label: 'Train', value: '9114' }, { key: 'seat', label: 'Seat', value: '61' }, { key: 'passenger', label: 'Passenger', value: 'Made Up' }],
        } }), TODAY);
        expect(r.bookings[0]).toMatchObject({ kind: 'transport', transport: { mode: 'Train', identifier: '9114', origin: 'Made-up Central', destination: 'Imaginary North', departureDate: '2026-04-10', departureTime: '08:52', seatNumber: '61' } });
        expect(JSON.stringify(r.bookings)).not.toContain('Made Up');
    });
    it('an event ticket becomes an activity; a voided pass is a cancellation; a store card is nothing', () => {
        const ev = parseBookings(pass({ organizationName: 'Imaginary Hall', relevantDate: '2026-03-05T20:00:00+00:00', eventTicket: { primaryFields: [{ key: 'event', value: 'Made-up Harbour Concert' }], secondaryFields: [{ key: 'venue', label: 'Venue', value: 'Imaginary Hall' }] } }), TODAY);
        expect(ev.bookings[0]).toMatchObject({ kind: 'activity', activity: { title: 'Made-up Harbour Concert', date: '2026-03-05', time: '20:00', location: 'Imaginary Hall' } });
        const voided = parseBookings(pass({ voided: true, relevantDate: '2026-03-05T20:00:00+00:00', eventTicket: { primaryFields: [{ key: 'event', value: 'Made-up Harbour Concert' }] } }), TODAY);
        expect(voided).toMatchObject({ bookings: [], cancelled: 1 });
        expect(parseBookings(pass({ storeCard: { primaryFields: [{ key: 'balance', value: '10' }] } }), TODAY).bookings).toEqual([]);
    });
});

describe('cancellations', () => {
    it('tells a cancellation from a cancellation policy', () => {
        expect(isCancellation('Your reservation has been cancelled.')).toBe(true);
        expect(isCancellation('Votre réservation a été annulée.')).toBe(true);
        expect(isCancellation('Ihre Buchung wurde storniert.')).toBe(true);
        expect(isCancellation('Free cancellation until 1 March. Cancellation policy applies.')).toBe(false);
        expect(isCancellation('If your flight is cancelled, we will rebook you.')).toBe(false);
        expect(isCancellation('Thanks', 'Cancellation of booking ABC123')).toBe(true);
    });
    it('a hotel confirmation with free cancellation is still imported', () => {
        const r = parseBookings(`Booking confirmation\nMade-up Garden Hotel\nCheck-in: 6 March 2026\nCheck-out: 9 March 2026\nFree cancellation until 4 March 2026.`, TODAY);
        expect(r.bookings).toHaveLength(1);
        expect(r.cancelled).toBeUndefined();
    });
});

describe('malformed input', () => {
    it('a broken pass.json or an unknown pass gives nothing, not an error', () => {
        expect(parseBookings('{"formatVersion": 1, "passTypeIdentifier": "pass.x", ', TODAY).bookings).toEqual([]);
        expect(parseBookings(pass({ boardingPass: { transitType: 'PKTransitTypeAir' } }), TODAY).bookings).toEqual([]);
    });
});
