import { describe, expect, it } from 'vitest';
import { buildMapModel, placeMatchesRoute } from '../../components/new/map/mapModel';
import { buildPlaceFlows } from '../../components/new/map/placeFlows';
import {
    CANCELLED_TRIP,
    COORDINATE_EDGE_TRIP,
    DISTINCT_WAYPOINT_ROADS_TRIP,
    LONDON_AIRPORTS_TRIP,
    MIXED_STATUS_TRIP,
    REPEATED_CORRIDOR_TRIP,
    SAME_NAME_PLACES_TRIP,
    TEST_TODAY,
} from '../fixtures/mapFixtures';
import type { Trip } from '../../types';

describe('mapModel (MAP-05, MAP-06, MAP-09)', () => {
    it('accepts valid Equator (lat=0) and Prime Meridian (lng=0) while excluding (0,0) and NaN', () => {
        const model = buildMapModel([COORDINATE_EDGE_TRIP], {
            mode: 'all',
            groupAirports: false,
            today: TEST_TODAY,
        });
        expect(model.eligibleLegsCount).toBe(2);
        expect(model.missingGeometryCount).toBe(1);
        expect(model.legs).toHaveLength(1);
        expect(model.legs[0].from).toEqual([-78.4558, 0]);
        expect(model.legs[0].to).toEqual([0, 51.4769]);
    });

    it('keeps same-name cities in different countries separate (Paris FR vs Paris TX)', () => {
        const model = buildMapModel([SAME_NAME_PLACES_TRIP], {
            mode: 'all',
            groupAirports: false,
            today: TEST_TODAY,
        });
        expect(model.legs).toHaveLength(2);
        expect(model.routes).toHaveLength(2);
        const parisPlaces = model.places.filter(p => p.label.toLowerCase().includes('paris'));
        expect(parisPlaces).toHaveLength(2);
        expect(new Set(parisPlaces.map(p => p.id)).size).toBe(2);
    });

    it('preserves explicit non-flight coordinates instead of letting an offline name lookup overwrite them', () => {
        const customRoadTrip: Trip = {
            id: 'trip-custom-road',
            name: 'Custom Road',
            location: 'Local',
            startDate: '2025-05-01',
            endDate: '2025-05-02',
            status: 'Past',
            participants: [],
            transports: [
                {
                    id: 'road-custom-1',
                    itineraryId: 'it',
                    type: 'One-Way',
                    mode: 'Personal Car',
                    provider: 'Car',
                    identifier: '',
                    confirmationCode: '',
                    origin: 'LHR', // Even if named like an IATA code, ground coordinates stay intact
                    destination: 'Local Village',
                    originLat: 51.9,
                    originLng: -1.5,
                    destLat: 52.1,
                    destLng: -1.3,
                    departureDate: '2025-05-01',
                    departureTime: '09:00',
                    arrivalDate: '2025-05-01',
                    arrivalTime: '10:00',
                },
            ],
        };
        const model = buildMapModel([customRoadTrip], { mode: 'all', groupAirports: false, today: TEST_TODAY });
        expect(model.legs[0].from).toEqual([-1.5, 51.9]);
        expect(model.legs[0].to).toEqual([-1.3, 52.1]);
    });

    it('preserves distinct path variants for road trips with different waypoints between same endpoints', () => {
        const model = buildMapModel([DISTINCT_WAYPOINT_ROADS_TRIP], {
            mode: 'all',
            groupAirports: false,
            today: TEST_TODAY,
        });
        expect(model.legs).toHaveLength(2);
        expect(model.routes).toHaveLength(1);
        expect(model.routes[0].pathVariants).toHaveLength(2);
        expect(model.routes[0].totalDistanceKm).toBe(720 + 615);
    });

    it('preserves recorded track provenance and separates leg totals from representative distance', () => {
        const recordedTrip: Trip = {
            ...REPEATED_CORRIDOR_TRIP,
            transports: REPEATED_CORRIDOR_TRIP.transports!.map((t, idx) =>
                idx === 0 ? { ...t, track: [[4.4844, 50.901], [0.0, 45.0], [-9.1342, 38.7742]] } : t
            ),
        };
        const model = buildMapModel([recordedTrip], { mode: 'all', groupAirports: false, today: TEST_TODAY });
        expect(model.legs).toHaveLength(4);
        expect(model.legs[0].geometryProvenance).toBe('recorded');
        expect(model.legs[1].geometryProvenance).toBe('geodesic');
        expect(model.routes).toHaveLength(1);
        expect(model.routes[0].count).toBe(4);
        expect(model.routes[0].representativeDistanceKm).toBe(3150);
        expect(model.routes[0].totalDistanceKm).toBe(12600);
        expect(model.routes[0].directions).toEqual({ forward: 2, reverse: 2 });
        expect(model.totals.routes).toBe(4);
        expect(model.totals.distanceKm).toBe(12600);
    });

    it('excludes cancelled trips and computes per-leg status on mixed ongoing trips', () => {
        const model = buildMapModel([MIXED_STATUS_TRIP, CANCELLED_TRIP], {
            mode: 'all',
            groupAirports: false,
            today: TEST_TODAY,
        });
        expect(model.legs).toHaveLength(2);
        expect(model.legs[0].status).toBe('past');
        expect(model.legs[1].status).toBe('upcoming');
    });

    it('deduplicates only by explicit shared ID and preserves legitimate repeat legs without IDs', () => {
        const dupAndRepeatTrip: Trip = {
            id: 'trip-dup-test',
            name: 'Repeat Test',
            location: 'Test',
            startDate: '2025-05-01',
            endDate: '2025-05-05',
            status: 'Past',
            participants: [],
            transports: [
                {
                    id: 'same-id',
                    itineraryId: 'i1',
                    type: 'One-Way',
                    mode: 'Flight',
                    provider: 'Test',
                    identifier: 'T1',
                    confirmationCode: '',
                    origin: 'BRU',
                    destination: 'LHR',
                    originLat: 50.9,
                    originLng: 4.48,
                    destLat: 51.47,
                    destLng: -0.45,
                    departureDate: '2025-05-01',
                    departureTime: '08:00',
                    arrivalDate: '2025-05-01',
                    arrivalTime: '09:00',
                },
                {
                    id: 'same-id',
                    itineraryId: 'i1',
                    type: 'One-Way',
                    mode: 'Flight',
                    provider: 'Test',
                    identifier: 'T1',
                    confirmationCode: '',
                    origin: 'BRU',
                    destination: 'LHR',
                    originLat: 50.9,
                    originLng: 4.48,
                    destLat: 51.47,
                    destLng: -0.45,
                    departureDate: '2025-05-01',
                    departureTime: '08:00',
                    arrivalDate: '2025-05-01',
                    arrivalTime: '09:00',
                },
                {
                    id: '',
                    itineraryId: 'i2',
                    type: 'One-Way',
                    mode: 'Flight',
                    provider: 'Test',
                    identifier: 'T1',
                    confirmationCode: '',
                    origin: 'BRU',
                    destination: 'LHR',
                    originLat: 50.9,
                    originLng: 4.48,
                    destLat: 51.47,
                    destLng: -0.45,
                    departureDate: '2025-05-01',
                    departureTime: '18:00',
                    arrivalDate: '2025-05-01',
                    arrivalTime: '19:00',
                },
            ],
        };
        const model = buildMapModel([dupAndRepeatTrip], { mode: 'all', groupAirports: false, today: TEST_TODAY });
        expect(model.legs).toHaveLength(2);
    });

    it('keeps physical airport identity immutable during grouping and matches all cluster member routes', () => {
        const model = buildMapModel([LONDON_AIRPORTS_TRIP], {
            mode: 'all',
            groupAirports: true,
            today: TEST_TODAY,
        });
        const londonCluster = model.airports.find(a => a.isCluster);
        expect(londonCluster).toBeDefined();
        expect(londonCluster!.count).toBe(3);
        expect(londonCluster!.memberIds?.sort()).toEqual(['LCY', 'LGW', 'LHR']);
        expect(londonCluster!.members).toHaveLength(3);

        // Cluster connects to all three member routes (LHR-JFK, LGW-BCN, LCY-DUB)
        const matchedRoutes = model.routes.filter(r => placeMatchesRoute(londonCluster!, r));
        expect(matchedRoutes).toHaveLength(3);

        // Place flows roll up all cluster members accurately
        const flows = buildPlaceFlows(londonCluster!.id, model.routes, undefined, londonCluster!.memberIds);
        expect(flows.totals.out).toBe(3);
        expect(flows.outgoing.map(n => n.otherId).sort()).toEqual(['BCN', 'DUB', 'JFK']);

        // Physical coordinates on legs remain distinct and immutable
        const lgwLeg = model.legs.find(l => l.origin === 'LGW');
        expect(lgwLeg?.physicalFrom).toEqual([-0.1821, 51.1537]);
    });

    it('detects partial recorded tracks (>50km gap) and supports toggling recorded tracks off (INT-04)', () => {
        const partialTrackTrip: Trip = {
            id: 't-partial',
            name: 'Partial Track Flight',
            location: 'Paris',
            startDate: '2026-04-10',
            endDate: '2026-04-10',
            status: 'Past',
            participants: [],
            transports: [
                {
                    id: 'l-part',
                    itineraryId: 'ip1',
                    type: 'One-Way',
                    mode: 'Flight',
                    provider: 'AF',
                    identifier: 'AF100',
                    confirmationCode: '',
                    origin: 'LHR',
                    destination: 'CDG',
                    originLat: 51.47,
                    originLng: -0.45,
                    destLat: 49.01,
                    destLng: 2.55,
                    departureDate: '2026-04-10',
                    departureTime: '10:00',
                    arrivalDate: '2026-04-10',
                    arrivalTime: '12:00',
                    // Track stops mid-Channel (>100 km short of CDG)
                    track: [[-0.45, 51.47], [0.5, 50.8], [1.2, 50.2]],
                },
            ],
        };

        const withRecorded = buildMapModel([partialTrackTrip], {
            mode: 'all',
            groupAirports: false,
            preferRecordedTracks: true,
            today: TEST_TODAY,
        });
        expect(withRecorded.routes[0].geometryProvenance).toBe('recorded');
        expect(withRecorded.routes[0].isPartialTrack).toBe(true);
        expect(withRecorded.legs[0].trackPointCount).toBe(3);

        const calculatedOnly = buildMapModel([partialTrackTrip], {
            mode: 'all',
            groupAirports: false,
            preferRecordedTracks: false,
            today: TEST_TODAY,
        });
        expect(calculatedOnly.routes[0].geometryProvenance).toBe('geodesic');
        expect(calculatedOnly.legs[0].track).toBeUndefined();
        expect(calculatedOnly.legs[0].isPartialTrack).toBe(false);
    });
});
