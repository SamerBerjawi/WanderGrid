import { describe, expect, it } from 'vitest';
import type { Trip } from '../../types';
import { addDayTripStop, chainDayTrip, compileRoute, dayTripStops, dayTripTitle, loadRoute, newDayTrip, setDayTripReturn } from '../../utils/tripRoute';

const ss = { name: 'San Sebastian', lat: 43.32, lng: -1.98 };
const trip = { id: 't', name: 'Basque', startDate: '2026-06-01', endDate: '2026-06-05', transports: [], locations: [] } as unknown as Trip;

describe('multi-stop day trips', () => {
    const build = () => {
        let s = newDayTrip(ss, '2026-06-02');
        s = chainDayTrip({ ...s, segments: s.segments.map((g, i) => (i === 0 ? { ...g, destination: 'Zumaia', destLat: 43.29, destLng: -2.25 } : g)) });
        s = addDayTripStop(s);
        const stop = dayTripStops(s)[1];
        return chainDayTrip({ ...s, segments: s.segments.map(g => (g.id === stop.id ? { ...g, destination: 'Getaria', destLat: 43.30, destLng: -2.20 } : g)) });
    };

    it('chains the stops and returns to the start', () => {
        const s = build();
        expect(s.segments.map(g => `${g.origin}>${g.destination}`)).toEqual(['San Sebastian>Zumaia', 'Zumaia>Getaria', 'Getaria>San Sebastian']);
        expect(s.segments.every(g => g.date === '2026-06-02')).toBe(true);
        expect(dayTripTitle(s)).toBe('Day trip to Zumaia and Getaria');
    });

    it('saves and loads back the same day trip, with every stop as a place', () => {
        const { transports, locations } = compileRoute(trip, [build()]);
        expect(transports.map(t => t.departureTime)).toEqual(['09:00', '12:00', '18:00']);
        expect(locations.map(l => l.name)).toEqual(['Zumaia', 'Getaria']);
        const [loaded] = loadRoute({ ...trip, transports, locations });
        expect(loaded.kind).toBe('daytrip');
        expect(loaded.returns).toBe(true);
        expect(dayTripStops(loaded).map(g => g.destination)).toEqual(['Zumaia', 'Getaria']);
    });

    it('drops and restores the way back', () => {
        const off = setDayTripReturn(build(), false);
        expect(off.segments.map(g => g.destination)).toEqual(['Zumaia', 'Getaria']);
        const on = setDayTripReturn(off, true);
        expect(on.segments[2]).toMatchObject({ origin: 'Getaria', destination: 'San Sebastian' });
    });
});

describe('stops keep their place links (WG-03)', () => {
    it('a re-saved route keeps a stop linked to a saved place', () => {
        let s = newDayTrip({ name: 'Harbourtown', lat: 10, lng: 20 }, '2026-06-02');
        s = chainDayTrip({ ...s, segments: s.segments.map((g, i) => (i === 0 ? { ...g, destination: 'Hilltop', destLat: 10.2, destLng: 20.1 } : g)) });
        const first = compileRoute(trip, [s]);
        const linked = { ...trip, transports: first.transports, locations: first.locations.map(l => ({ ...l, placeId: 'place-aaaaaaaa-0001' })) };
        const again = compileRoute(linked, loadRoute(linked));
        expect(again.locations.map(l => [l.name, l.placeId])).toEqual([['Hilltop', 'place-aaaaaaaa-0001']]);
    });
});
