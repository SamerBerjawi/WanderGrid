import { describe, expect, it } from 'vitest';
import type { Trip } from '../../types';
import { tripIcsName, tripToIcs } from '../../utils/tripIcs';
import { flight } from './helpers';

const trip = {
    id: 'trip-1', name: 'Lisbon, Portugal', icon: '🌴', location: 'Lisbon', startDate: '2026-12-01', endDate: '2026-12-08', status: 'Upcoming', description: 'Winter sun',
    participants: [],
    transports: [flight('f1', 'AMS', 'LIS', '2026-12-01', '09:00', '2026-12-01', '11:30', { confirmationCode: 'XYZ789' })],
    accommodations: [{ id: 'a1', name: 'Hotel; Central', address: 'Rua 1, Lisbon', type: 'Hotel', checkInDate: '2026-12-01', checkInTime: '15:00', checkOutDate: '2026-12-08', checkOutTime: '11:00', confirmationCode: 'H123' }],
    activities: [
        { id: 'x1', date: '2026-12-03', time: '19:30', title: 'Fado dinner', location: 'Alfama' },
        { id: 'x2', date: '2026-12-04', time: '', title: 'Free day' },
    ],
} as unknown as Trip;

const out = tripToIcs(trip, new Date('2026-10-23T00:00:00Z')).replace(/\r\n /g, '');

describe('tripToIcs', () => {
    it('writes the trip, its flight, check-in, check-out and activities as separate events', () => {
        expect(out.match(/BEGIN:VEVENT/g)).toHaveLength(6);
        expect(out).toContain('UID:trip-1@wandergrid.app');
        expect(out).toContain('UID:f1@wandergrid.app');
        expect(out).toContain('UID:a1-in@wandergrid.app');
        expect(out).toContain('UID:a1-out@wandergrid.app');
        expect(out).toContain('UID:x1@wandergrid.app');
    });
    it('makes the trip an all-day event with an exclusive end and the stay two timed events', () => {
        expect(out).toContain('DTSTART;VALUE=DATE:20261201');
        expect(out).toContain('DTEND;VALUE=DATE:20261209');
        expect(out).toContain('DTSTART:20261201T150000');
        expect(out).toContain('DTSTART:20261208T110000');
    });
    it('keeps the flight at its real UTC time and the activity at a floating local time', () => {
        expect(out).toMatch(/DTSTART:20261201T\d{6}Z/);
        expect(out).toContain('DTSTART:20261203T193000');
        expect(out).toContain('DTEND:20261203T203000');
    });
    it('treats an activity without a time as an all-day event', () => {
        expect(out).toContain('DTSTART;VALUE=DATE:20261204');
    });
    it('escapes text, folds long lines and ends every line with CRLF', () => {
        expect(out).toContain('Hotel\\; Central');
        tripToIcs(trip).split('\r\n').forEach(l => expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(80));
        expect(tripToIcs(trip).endsWith('END:VCALENDAR\r\n')).toBe(true);
    });
    it('skips records with no usable date instead of breaking the file', () => {
        const bad = { ...trip, startDate: '', activities: [{ id: 'z', date: 'soon', time: '', title: 'x' }], accommodations: [] } as unknown as Trip;
        const text = tripToIcs(bad);
        expect(text).not.toContain('UID:trip-1@');
        expect(text).not.toContain('UID:z@');
    });
});

describe('tripToIcs for a Private trip', () => {
    it('still writes the trip and its bookings (it is the signed-in person\'s own file)', () => {
        const text = tripToIcs({ ...trip, privacy: 'Private' } as Trip);
        expect(text.match(/BEGIN:VEVENT/g)).toHaveLength(6);
        expect(text).toContain('UID:trip-1@wandergrid.app');
    });
});

describe('tripIcsName', () => {
    it('makes a safe file name', () => {
        expect(tripIcsName(trip)).toBe('lisbon-portugal.ics');
        expect(tripIcsName({ ...trip, name: '' } as Trip)).toBe('trip.ics');
    });
});

describe('tripToIcs timezone and duration handling', () => {
    it('uses departureTimezone/arrivalTimezone and duration fallback for LIS → BRU', () => {
        const winterTrip = {
            id: 't-winter', name: 'Winter', location: 'Lisbon', startDate: '2027-01-20', endDate: '2027-01-22', status: 'Upcoming',
            participants: [],
            transports: [
                flight('tp6774', 'LIS', 'BRU', '2027-01-22', '13:40', '2027-01-22', '17:30', {
                    departureTimezone: 'Europe/Lisbon',
                    arrivalTimezone: 'Europe/Brussels',
                }),
                flight('tp-dur', 'LIS', 'BRU', '2027-01-22', '13:40', '2027-01-22', '', {
                    duration: 170,
                    departureTimezone: 'Europe/Lisbon',
                    arrivalTimezone: 'Europe/Brussels',
                }),
            ],
            accommodations: [],
            activities: [],
        } as unknown as Trip;
        const ics = tripToIcs(winterTrip, new Date('2026-12-01T00:00:00Z')).replace(/\r\n /g, '');
        const blocks = ics.split('BEGIN:VEVENT\r\n').slice(1);
        const fl = blocks.find(b => b.includes('UID:tp6774@wandergrid.app')) || '';
        const dur = blocks.find(b => b.includes('UID:tp-dur@wandergrid.app')) || '';
        expect(fl).toContain('DTSTART:20270122T134000Z');
        expect(fl).toContain('DTEND:20270122T163000Z');
        expect(dur).toContain('DTSTART:20270122T134000Z');
        expect(dur).toContain('DTEND:20270122T163000Z');
    });

    it('converts summer stays and activities to UTC using icsContext placeTz', () => {
        const summerTrip = {
            id: 't-summer', name: 'Paris Summer', location: 'Paris, France', startDate: '2027-07-10', endDate: '2027-07-12', status: 'Upcoming',
            participants: [],
            transports: [],
            accommodations: [{
                id: 's1', name: 'Hotel Marais', address: '12 Rue de Rivoli, Paris', type: 'Hotel',
                checkInDate: '2027-07-10', checkInTime: '15:00', checkOutDate: '2027-07-12', checkOutTime: '11:00',
            }],
            activities: [{ id: 'ac1', date: '2027-07-11', time: '20:00', title: 'Dinner' }],
        } as unknown as Trip;
        const ics = tripToIcs(summerTrip, new Date('2026-12-01T00:00:00Z')).replace(/\r\n /g, '');
        const blocks = ics.split('BEGIN:VEVENT\r\n').slice(1);
        // Paris in July is CEST (UTC+2)
        expect(blocks.find(b => b.includes('UID:s1-in@wandergrid.app'))).toContain('DTSTART:20270710T130000Z');
        expect(blocks.find(b => b.includes('UID:s1-out@wandergrid.app'))).toContain('DTSTART:20270712T090000Z');
        expect(blocks.find(b => b.includes('UID:ac1@wandergrid.app'))).toContain('DTSTART:20270711T180000Z');
    });
});
