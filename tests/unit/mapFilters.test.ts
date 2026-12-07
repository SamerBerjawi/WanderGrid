import { describe, expect, it } from 'vitest';
import { buildCountryIndex } from '../../utils/countryLookup';
import {
    collectFilterFacets,
    collectTripCountries,
    countActiveFilters,
    countFilterStats,
    filterTripsForMap,
    seasonOfIso,
    UNKNOWN_PROVIDER_VALUE,
    type MapFilterState,
} from '../../utils/mapFilters';
import type { Trip, Transport, User } from '../../types';

const square = (x0: number, y0: number, x1: number, y1: number) => [
    [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]],
];

const index = buildCountryIndex({
    features: [
        { properties: { ISO_A2: 'GB', NAME: 'United Kingdom' }, geometry: { type: 'Polygon', coordinates: square(-6, 50, 2, 59) } },
        { properties: { ISO_A2: 'FR', NAME: 'France' }, geometry: { type: 'Polygon', coordinates: square(-4, 42, 7, 50) } },
        { properties: { ISO_A2: 'IT', NAME: 'Italy' }, geometry: { type: 'Polygon', coordinates: square(8, 37, 18, 47) } },
    ],
});

const COORDS: Record<string, { lat: number; lng: number }> = {
    LHR: { lat: 51.47, lng: -0.45 },
    CDG: { lat: 49.01, lng: 2.55 },
    FCO: { lat: 41.8, lng: 12.24 },
    MXP: { lat: 45.63, lng: 8.73 },
};
const lookup = (name: string) => COORDS[name];

const leg = (id: string, origin: string, destination: string): Transport => ({
    id,
    itineraryId: id,
    type: 'One-Way',
    mode: 'Flight',
    provider: 'Test',
    identifier: id,
    confirmationCode: '',
    origin,
    destination,
    departureDate: '2026-05-01',
    departureTime: '10:00',
    arrivalDate: '2026-05-01',
    arrivalTime: '12:00',
});

const trip = (id: string, transports: Transport[], overrides: Partial<Trip> = {}): Trip => ({
    id,
    name: `Trip ${id}`,
    location: '',
    startDate: '2026-05-01',
    endDate: '2026-05-10',
    status: 'Upcoming',
    participants: [],
    transports,
    ...overrides,
});

const baseFilters = (patch: Partial<MapFilterState> = {}): MapFilterState => ({
    statusFilter: 'all',
    yearFilter: 'all',
    countryFilter: [],
    depFilter: [],
    arrFilter: [],
    dateFrom: '',
    dateTo: '',
    ...patch,
});

describe('mapFilters', () => {
    const sampleTrips: Trip[] = [
        trip('t1', [
            leg('l1', 'LHR', 'CDG'), // GB -> FR (no Italy)
            leg('l2', 'CDG', 'FCO'), // FR -> IT (to Italy)
            leg('l3', 'FCO', 'MXP'), // IT -> IT (within Italy)
            leg('l4', 'MXP', 'LHR'), // IT -> GB (from Italy)
        ]),
        trip('t2', [
            leg('l5', 'LHR', 'CDG'), // GB -> FR only
        ]),
    ];

    it('collects sorted unique countries touched by trip transports', () => {
        const countries = collectTripCountries(sampleTrips, index, lookup);
        expect(countries).toEqual([
            { value: 'FR', label: 'France' },
            { value: 'IT', label: 'Italy' },
            { value: 'GB', label: 'United Kingdom' },
        ]);
    });

    it('shows only routes from, to, and within the selected country', () => {
        const filtered = filterTripsForMap(
            sampleTrips,
            baseFilters({ countryFilter: ['IT'] }),
            index,
            lookup,
            '2026-01-01'
        );

        expect(filtered).toHaveLength(1);
        expect(filtered[0].id).toBe('t1');
        expect(filtered[0].transports?.map(t => t.id)).toEqual(['l2', 'l3', 'l4']);
    });

    it('supports selecting multiple countries', () => {
        const filtered = filterTripsForMap(
            sampleTrips,
            baseFilters({ countryFilter: ['FR', 'IT'] }),
            index,
            lookup,
            '2026-01-01'
        );

        expect(filtered).toHaveLength(2);
        expect(filtered[0].transports?.map(t => t.id)).toEqual(['l1', 'l2', 'l3', 'l4']);
        expect(filtered[1].transports?.map(t => t.id)).toEqual(['l5']);
    });

    it('returns all trips and transports when countryFilter is empty', () => {
        const filtered = filterTripsForMap(sampleTrips, baseFilters(), index, lookup, '2026-01-01');
        expect(filtered).toHaveLength(2);
        expect(filtered[0].transports).toHaveLength(4);
    });

    it('combines countryFilter with origin/destination filters', () => {
        const filtered = filterTripsForMap(
            sampleTrips,
            baseFilters({ countryFilter: ['IT'], depFilter: ['LHR'] }),
            index,
            lookup,
            '2026-01-01'
        );
        // t1's IT-touching legs are l2 (CDG->FCO), l3 (FCO->MXP), l4 (MXP->LHR): none originate at LHR.
        expect(filtered).toHaveLength(0);
    });

    it('requires depFilter and arrFilter to match the SAME leg by default (matching_legs scope)', () => {
        // t1 has LHR->CDG and MXP->LHR, but NO leg from LHR to MXP or LHR to FCO
        const filtered = filterTripsForMap(
            sampleTrips,
            baseFilters({ depFilter: ['LHR'], arrFilter: ['FCO'] }),
            index,
            lookup,
            '2026-01-01'
        );
        expect(filtered).toHaveLength(0);

        // Same leg LHR -> CDG matches both depFilter: LHR and arrFilter: CDG
        const sameLeg = filterTripsForMap(
            sampleTrips,
            baseFilters({ depFilter: ['lhr'], arrFilter: ['cdg'] }),
            index,
            lookup,
            '2026-01-01'
        );
        expect(sameLeg).toHaveLength(2);
        expect(sameLeg[0].transports?.map(t => t.id)).toEqual(['l1']);
        expect(sameLeg[1].transports?.map(t => t.id)).toEqual(['l5']);
    });

    it('supports opt-in matching_trips scope to return the entire trip when at least one leg matches', () => {
        const filtered = filterTripsForMap(
            sampleTrips,
            baseFilters({ countryFilter: ['IT'], filterScope: 'matching_trips' }),
            index,
            lookup,
            '2026-01-01'
        );
        expect(filtered).toHaveLength(1);
        expect(filtered[0].id).toBe('t1');
        expect(filtered[0].transports?.map(t => t.id)).toEqual(['l1', 'l2', 'l3', 'l4']);
    });

    it('matches trips spanning New Year in both years and trims legs by calendar date', () => {
        const nyTrip = trip('ny', [
            { ...leg('ny1', 'Brussels', 'Vienna'), departureDate: '2025-12-28', arrivalDate: '2025-12-29' },
            { ...leg('ny2', 'Vienna', 'Brussels'), departureDate: '2026-01-04', arrivalDate: '2026-01-05' },
        ], { startDate: '2025-12-28', endDate: '2026-01-05', status: 'Past' });

        const y2025 = filterTripsForMap([nyTrip], baseFilters({ yearFilter: '2025' }), null, lookup, '2026-06-15');
        expect(y2025).toHaveLength(1);
        expect(y2025[0].transports?.map(t => t.id)).toEqual(['ny1']);

        const y2026 = filterTripsForMap([nyTrip], baseFilters({ yearFilter: '2026' }), null, lookup, '2026-06-15');
        expect(y2026).toHaveLength(1);
        expect(y2026[0].transports?.map(t => t.id)).toEqual(['ny2']);

        const overlapRange = filterTripsForMap(
            [nyTrip],
            baseFilters({ dateFrom: '2025-12-30', dateTo: '2026-01-04' }),
            null,
            lookup,
            '2026-06-15'
        );
        expect(overlapRange).toHaveLength(1);
        expect(overlapRange[0].transports?.map(t => t.id)).toEqual(['ny2']);
    });

    it('filters mixed-status ongoing trips per leg date and excludes cancelled trips', () => {
        const ongoing = trip('ongoing', [
            { ...leg('out', 'LHR', 'CDG'), departureDate: '2026-06-10', arrivalDate: '2026-06-10' },
            { ...leg('ret', 'CDG', 'LHR'), departureDate: '2026-06-20', arrivalDate: '2026-06-20' },
        ], { startDate: '2026-06-10', endDate: '2026-06-20', status: 'Upcoming' });
        const cancelled = trip('can', [leg('c1', 'LHR', 'CDG')], { status: 'Cancelled' });

        const pastOnly = filterTripsForMap([ongoing, cancelled], baseFilters({ statusFilter: 'Past' }), index, lookup, '2026-06-15');
        expect(pastOnly).toHaveLength(1);
        expect(pastOnly[0].transports?.map(t => t.id)).toEqual(['out']);

        const upcomingOnly = filterTripsForMap([ongoing, cancelled], baseFilters({ statusFilter: 'Upcoming' }), index, lookup, '2026-06-15');
        expect(upcomingOnly).toHaveLength(1);
        expect(upcomingOnly[0].transports?.map(t => t.id)).toEqual(['ret']);
    });

    it('filters by transport mode, season, operator, cabin class, classification, distance and provenance (UX-04)', () => {
        const users: User[] = [
            { id: 'u1', name: 'Alice', role: 'Admin', leaveBalance: 20, takenLeave: 0, allowance: 20 },
            { id: 'u2', name: 'Bob', role: 'Partner', leaveBalance: 20, takenLeave: 0, allowance: 20 },
        ];
        const bizFlight: Transport = {
            ...leg('f-biz', 'LHR', 'FCO'),
            mode: 'Flight',
            provider: 'British Airways',
            travelClass: 'Business',
            departureDate: '2026-07-12', // summer
            arrivalDate: '2026-07-12',
            distance: 1450,
            track: [[-0.45, 51.47], [5.0, 46.0], [12.24, 41.8]],
            passengers: ['u1'],
        };
        const eurostar: Transport = {
            ...leg('r-train', 'LHR', 'CDG'),
            mode: 'Train',
            provider: '',
            travelClass: undefined,
            departureDate: '2026-10-05', // autumn
            arrivalDate: '2026-10-05',
            distance: 344,
            passengers: ['u1', 'u2'],
        };
        const standalone: Transport = {
            ...leg('f-solo', 'CDG', 'MXP'),
            mode: 'Flight',
            provider: 'Air France',
            departureDate: '2026-01-10', // winter
            arrivalDate: '2026-01-10',
        };

        const tFam = trip('t-fam', [bizFlight, eurostar], { classification: 'Family', participants: ['u1', 'u2'] });
        const tSolo = trip('independent-flight-1', [standalone], { classification: 'Personal', participants: [] });

        expect(seasonOfIso('2026-07-12')).toBe('summer');
        expect(seasonOfIso('2026-12-01')).toBe('winter');
        expect(seasonOfIso('missing')).toBe('');

        const rails = filterTripsForMap([tFam, tSolo], baseFilters({ modeFilter: ['rail'] }), index, lookup, '2026-01-01');
        expect(rails.map(t => t.transports?.map(x => x.id))).toEqual([['r-train']]);

        const summerRecorded = filterTripsForMap(
            [tFam, tSolo],
            baseFilters({ seasonFilter: ['summer'], provenanceFilter: ['recorded'], cabinFilter: ['Business'] }),
            index,
            lookup,
            '2026-01-01'
        );
        expect(summerRecorded).toHaveLength(1);
        expect(summerRecorded[0].transports?.map(x => x.id)).toEqual(['f-biz']);

        const unknownProvider = filterTripsForMap(
            [tFam, tSolo],
            baseFilters({ providerFilter: [UNKNOWN_PROVIDER_VALUE] }),
            index,
            lookup,
            '2026-01-01'
        );
        expect(unknownProvider.map(t => t.transports?.map(x => x.id))).toEqual([['r-train']]);

        const longDist = filterTripsForMap(
            [tFam, tSolo],
            baseFilters({ minDistanceKm: 1000, classificationFilter: ['Family'] }),
            index,
            lookup,
            '2026-01-01'
        );
        expect(longDist.map(t => t.transports?.map(x => x.id))).toEqual([['f-biz']]);

        // Traveler filtering: standalone with empty participants/passengers must NEVER be attributed to u1.
        const anyBob = filterTripsForMap([tFam, tSolo], baseFilters({ memberFilter: ['u2'], memberMatch: 'any' }), index, lookup, '2026-01-01');
        expect(anyBob.map(t => t.transports?.map(x => x.id))).toEqual([['r-train']]);

        const allTogether = filterTripsForMap([tFam, tSolo], baseFilters({ memberFilter: ['u1', 'u2'], memberMatch: 'all' }), index, lookup, '2026-01-01');
        expect(allTogether.map(t => t.transports?.map(x => x.id))).toEqual([['r-train']]);

        const u1Only = filterTripsForMap([tFam, tSolo], baseFilters({ memberFilter: ['u1'] }), index, lookup, '2026-01-01');
        expect(u1Only).toHaveLength(1);
        expect(u1Only[0].id).toBe('t-fam');

        const facets = collectFilterFacets([tFam, tSolo], users);
        expect(facets.modes.map(m => m.value)).toEqual(['flight', 'rail']);
        expect(facets.providers.map(p => p.value)).toContain(UNKNOWN_PROVIDER_VALUE);
        expect(facets.members).toEqual([
            { value: 'u1', label: 'Alice' },
            { value: 'u2', label: 'Bob' },
        ]);

        const stats = countFilterStats([tFam, tSolo], longDist);
        expect(stats).toEqual({ eligibleTrips: 2, eligibleLegs: 3, visibleTrips: 1, visibleLegs: 1 });
        expect(countActiveFilters(baseFilters({ modeFilter: ['flight'], minDistanceKm: 500 }))).toBe(2);
    });
});
