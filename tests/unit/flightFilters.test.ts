import { describe, expect, it } from 'vitest';
import type { User } from '../../types';
import {
    applyFlightFilters, buildFlightsUrlSearch, computeDataQualityCounts, countActiveFilters,
    DEFAULT_FLIGHT_FILTER, readFlightsUrlState, safeFlightSummaryText,
    type FlightFilterState,
} from '../../utils/flightFilters';
import { flight, independent, record, tripOf } from './helpers';

const users: User[] = [
    { id: 'u-alex', name: 'Alex' } as User,
    { id: 'u-sam', name: 'Sam' } as User,
];

const tripJapan = tripOf('trip-jp', 'Japan Autumn');

const sample = [
    record(flight('f1', 'Brussels (BRU)', 'Tokyo (NRT)', '2025-10-10', '13:10', '2025-10-11', '09:30', {
        provider: 'Brussels Airlines',
        identifier: 'SN 123',
        vehicleModel: 'Airbus A350-900',
        confirmationCode: 'PNR991',
        travelClass: 'Business',
        seatNumber: '4A',
        seatType: 'Window',
        favorite: true,
        tags: ['work', 'long-haul'],
        passengers: ['u-alex'],
        actualArrivalDate: '2025-10-11',
        actualArrivalTime: '09:55',
    }), tripJapan),
    record(flight('f2', 'London (LHR)', 'New York (JFK)', '2024-06-05', '10:00', '2024-06-05', '13:05', {
        provider: 'British Airways',
        identifier: 'BA 175',
        vehicleModel: 'Boeing 777-300ER',
        confirmationCode: 'BA777Z',
        travelClass: 'Economy',
        seatNumber: '32C',
        seatType: 'Aisle',
        tags: ['family'],
        passengers: ['u-sam'],
        actualArrivalTime: '13:05',
    }), independent),
    record(flight('f3', 'Paris (CDG)', 'Rome (FCO)', '', '', '', '', {
        provider: 'Air France',
        identifier: 'AF 1204',
        travelClass: 'Economy',
        passengers: ['u-alex'],
    }), independent),
];

const withFilter = (patch: Partial<FlightFilterState>): FlightFilterState => ({ ...DEFAULT_FLIGHT_FILTER, ...patch });

describe('applyFlightFilters', () => {
    it('supports tokenized search across route codes, flight numbers, aircraft, year, local PNR, trip and tags', () => {
        expect(applyFlightFilters(sample, withFilter({ query: 'BRU NRT' }), users).map(r => r.flight.id)).toEqual(['f1']);
        expect(applyFlightFilters(sample, withFilter({ query: 'SN123' }), users).map(r => r.flight.id)).toEqual(['f1']);
        expect(applyFlightFilters(sample, withFilter({ query: 'SN 123' }), users).map(r => r.flight.id)).toEqual(['f1']);
        expect(applyFlightFilters(sample, withFilter({ query: 'A350 2025' }), users).map(r => r.flight.id)).toEqual(['f1']);
        expect(applyFlightFilters(sample, withFilter({ query: 'PNR991' }), users).map(r => r.flight.id)).toEqual(['f1']);
        expect(applyFlightFilters(sample, withFilter({ query: 'Japan work' }), users).map(r => r.flight.id)).toEqual(['f1']);
        expect(applyFlightFilters(sample, withFilter({ query: 'Alex' }), users).map(r => r.flight.id)).toEqual(['f1', 'f3']);
    });

    it('filters directionally by origin and destination airport separately from any airport', () => {
        expect(applyFlightFilters(sample, withFilter({ originAirport: 'BRU' }), users).map(r => r.flight.id)).toEqual(['f1']);
        expect(applyFlightFilters(sample, withFilter({ destinationAirport: 'BRU' }), users)).toEqual([]);
        expect(applyFlightFilters(sample, withFilter({ airport: 'JFK' }), users).map(r => r.flight.id)).toEqual(['f2']);
    });

    it('filters by favorites, delayed 15m+, missing data, seat, aircraft, tag and trip scope', () => {
        expect(applyFlightFilters(sample, withFilter({ favoritesOnly: true }), users).map(r => r.flight.id)).toEqual(['f1']);
        expect(applyFlightFilters(sample, withFilter({ delayedOnly: true }), users).map(r => r.flight.id)).toEqual(['f1']);
        expect(applyFlightFilters(sample, withFilter({ missingDataOnly: true }), users).map(r => r.flight.id)).toEqual(['f3']);
        expect(applyFlightFilters(sample, withFilter({ seatFilter: 'Window' }), users).map(r => r.flight.id)).toEqual(['f1']);
        expect(applyFlightFilters(sample, withFilter({ seatFilter: 'unassigned' }), users).map(r => r.flight.id)).toEqual(['f3']);
        expect(applyFlightFilters(sample, withFilter({ aircraft: 'Boeing 777-300ER' }), users).map(r => r.flight.id)).toEqual(['f2']);
        expect(applyFlightFilters(sample, withFilter({ tag: 'family' }), users).map(r => r.flight.id)).toEqual(['f2']);
        expect(applyFlightFilters(sample, withFilter({ tripScope: 'independent' }), users).map(r => r.flight.id)).toEqual(['f2', 'f3']);
        expect(applyFlightFilters(sample, withFilter({ tripScope: 'assigned' }), users).map(r => r.flight.id)).toEqual(['f1']);
    });

    it('counts active filters accurately', () => {
        expect(countActiveFilters(DEFAULT_FLIGHT_FILTER)).toBe(0);
        expect(countActiveFilters(withFilter({ query: 'klm', favoritesOnly: true, originAirport: 'AMS' }))).toBe(3);
    });
});

describe('computeDataQualityCounts', () => {
    it('identifies undated flights, missing times, missing aircraft and unassigned trips', () => {
        expect(computeDataQualityCounts(sample)).toEqual({
            total: 3,
            undated: 1,
            missingTimes: 1,
            missingAircraft: 1,
            unassignedTrip: 2,
            needsAttention: 1,
        });
    });
});

describe('URL state & privacy guarantees', () => {
    it('roundtrips subview, safe filters and deep links while never exposing PNR or search queries', () => {
        const search = buildFlightsUrlSearch(
            'live',
            withFilter({ query: 'SECRET_PNR', airline: 'brussels airlines', favoritesOnly: true, delayedOnly: true }),
            'f1',
            null
        );
        expect(search).not.toContain('SECRET_PNR');
        const parsed = readFlightsUrlState(search, 'log');
        expect(parsed.subview).toBe('live');
        expect(parsed.flightId).toBe('f1');
        expect(parsed.filter).toMatchObject({ airline: 'brussels airlines', favoritesOnly: true, delayedOnly: true });
        expect(parsed.filter.query).toBeUndefined();
    });

    it('redacts booking codes and seats from the default shared summary', () => {
        const txt = safeFlightSummaryText({ ...sample[0].flight, seatNumber: '14A' });
        expect(txt).toContain('SN 123');
        expect(txt).toContain('BRU → NRT');
        expect(txt).not.toContain('PNR991');
        expect(txt).not.toContain('14A');
    });
});
