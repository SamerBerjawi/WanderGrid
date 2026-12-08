import { describe, expect, it } from 'vitest';
import { buildMapModel } from '../../components/new/map/mapModel';
import { replaySteps } from '../../utils/mapReplay';
import { mapLink, readMapLink, resolveMapLinkTarget } from '../../utils/mapLinks';
import { computeFlightMetrics } from '../../utils/flightMetrics';
import type { Transport, Trip } from '../../types';

const makeTrip = (id: string, transports: Transport[], over: Partial<Trip> = {}): Trip => ({
    id,
    name: over.name || 'Test Trip',
    startDate: over.startDate || '2026-06-01',
    endDate: over.endDate || '2026-06-05',
    location: over.location || 'Paris',
    status: over.status || 'Past',
    participants: over.participants || ['u1'],
    transports,
});

const makeFlight = (id: string, over: Partial<Transport> = {}): Transport => ({
    id,
    itineraryId: 'it1',
    type: 'One-Way',
    mode: 'Flight',
    provider: 'KLM',
    identifier: 'KL100',
    confirmationCode: '',
    origin: 'JFK',
    destination: 'LHR',
    departureDate: '2026-06-01',
    departureTime: '10:00',
    arrivalDate: '2026-06-01',
    arrivalTime: '12:00',
    ...over,
});

describe('INTEG-01: Flights 2.0 <-> Map 2.0 & Atlas integration', () => {
    it('syncs saved full recorded track + actual arrival consistently across Map, Replay, and Flight metrics', () => {
        const flight = makeFlight('fl-integ-1', {
            origin: 'JFK',
            destination: 'LHR',
            originLat: 40.6413,
            originLng: -73.7781,
            destLat: 51.47,
            destLng: -0.4543,
            departureDate: '2026-06-01',
            departureTime: '18:00',
            arrivalDate: '2026-06-02',
            arrivalTime: '06:20',
            actualArrivalTime: '05:20',
            actualArrivalUtc: '2026-06-02T05:20:00Z',
            operationalStatus: 'landed',
            bookingStatus: 'booked',
            distance: 5541,
            track: [[-73.7781, 40.6413], [-40, 50], [-0.4543, 51.47]],
            trackMetadata: {
                source: 'manual_gpx',
                coverageRatio: 1,
                isPartial: false,
                segmentCount: 1,
                actualDistanceKm: 5580,
                importedAt: '2026-06-02T07:00:00Z',
            },
        });

        const trip = makeTrip('trip-lhr-1', [flight], { status: 'Past' });
        const model = buildMapModel([trip], { mode: 'flights', groupAirports: false, today: '2026-07-01' });
        expect(model.legs).toHaveLength(1);
        expect(model.legs[0].status).toBe('past');
        expect(model.legs[0].geometryProvenance).toBe('recorded');
        expect(model.legs[0].isPartialTrack).toBe(false);
        expect(model.legs[0].distanceKm).toBe(5541);

        const steps = replaySteps(model.routes, 'chronological');
        expect(steps).toHaveLength(1);
        expect(steps[0].legKeys).toContain('trip-lhr-1:fl-integ-1');

        const metrics = computeFlightMetrics([{ flight, trip }], Date.parse('2026-07-01T00:00:00Z'));
        expect(metrics.counts.flown).toBe(1);
        expect(metrics.flown.km).toBe(5541);
    });

    it('uses trackMetadata actualDistanceKm when explicit distance is missing, falls back on unverified tracks, and flags partial tracks', () => {
        const partialFlight = makeFlight('fl-partial', {
            origin: 'JFK',
            destination: 'CDG',
            originLat: 40.6413,
            originLng: -73.7781,
            destLat: 49.0097,
            destLng: 2.5479,
            departureDate: '2026-05-01',
            track: [[-73.7781, 40.6413], [-50, 46], [-10, 48.5], [2.5479, 49.0097]],
            trackMetadata: {
                source: 'opensky',
                coverageRatio: 0.65,
                isPartial: true,
                segmentCount: 1,
            },
        });
        const unverifiedFlight = makeFlight('fl-unverified', {
            origin: 'CDG',
            destination: 'FCO',
            originLat: 49.0097,
            originLng: 2.5479,
            destLat: 41.8003,
            destLng: 12.2389,
            departureDate: '2026-05-02',
            track: [[2.5479, 49.0097], [12.2389, 41.8003]],
            trackMetadata: {
                source: 'unverified',
                coverageRatio: 0,
                isPartial: true,
                segmentCount: 1,
            },
        });
        const fullMetaDistFlight = makeFlight('fl-full-meta', {
            origin: 'FCO',
            destination: 'ATH',
            originLat: 41.8003,
            originLng: 12.2389,
            destLat: 37.9364,
            destLng: 23.9445,
            departureDate: '2026-05-03',
            track: [[12.2389, 41.8003], [23.9445, 37.9364]],
            trackMetadata: {
                source: 'manual_kml',
                coverageRatio: 1,
                isPartial: false,
                segmentCount: 1,
                actualDistanceKm: 1095,
            },
        });

        const trip = makeTrip('trip-tracks', [partialFlight, unverifiedFlight, fullMetaDistFlight]);
        const model = buildMapModel([trip], { mode: 'flights', groupAirports: false, today: '2026-06-01' });

        const p = model.legs.find(l => l.legId === 'fl-partial')!;
        expect(p.geometryProvenance).toBe('recorded');
        expect(p.isPartialTrack).toBe(true);

        const u = model.legs.find(l => l.legId === 'fl-unverified')!;
        expect(u.geometryProvenance).toBe('geodesic');
        expect(u.track).toBeUndefined();

        const f = model.legs.find(l => l.legId === 'fl-full-meta')!;
        expect(f.distanceKm).toBe(1095);
        expect(f.distanceProvenance).toBe('recorded');
    });

    it('excludes cancelled/refunded/missed flights, honors independent past vs planned flights, and keeps delayed flights upcoming', () => {
        const cancelled = makeFlight('fl-cxl', { origin: 'JFK', destination: 'LHR', originLat: 40.64, originLng: -73.78, destLat: 51.47, destLng: -0.45, departureDate: '2026-05-01', bookingStatus: 'cancelled' });
        const delayedPastSched = makeFlight('fl-del', { origin: 'LHR', destination: 'CDG', originLat: 51.47, originLng: -0.45, destLat: 49.01, destLng: 2.55, departureDate: '2026-05-01', operationalStatus: 'delayed' });
        const planned = makeFlight('fl-plan', { origin: 'CDG', destination: 'BER', originLat: 49.01, originLng: 2.55, destLat: 52.36, destLng: 13.5, departureDate: '2026-05-02', bookingStatus: 'planned' });
        const indepPast = makeFlight('fl-indep', { origin: 'BER', destination: 'MUC', originLat: 52.36, originLng: 13.5, destLat: 48.35, destLng: 11.78, departureDate: '2026-05-02', bookingStatus: 'booked' });

        const regularTrip = makeTrip('trip-mixed', [cancelled, delayedPastSched, planned], { status: 'Upcoming' });
        const indepTrip = makeTrip('independent-flight-fl-indep', [indepPast], { status: 'Planning' });

        const model = buildMapModel([regularTrip, indepTrip], { mode: 'flights', groupAirports: false, today: '2026-06-01' });
        expect(model.legs.map(l => l.legId)).toEqual(['fl-del', 'fl-plan', 'fl-indep']);
        expect(model.legs.find(l => l.legId === 'fl-del')?.status).toBe('upcoming');
        expect(model.legs.find(l => l.legId === 'fl-plan')?.status).toBe('planning');
        expect(model.legs.find(l => l.legId === 'fl-indep')?.status).toBe('past');

        // Replay must never include planning or active-delayed upcoming legs as historical past segments
        const steps = replaySteps(model.routes, 'chronological');
        expect(steps.flatMap(s => s.legKeys)).toEqual(['independent-flight-fl-indep:fl-indep']);
    });

    it('resolves deep links by flightId and airport even when hidden by active map filters', () => {
        const fl1 = makeFlight('fl-deep-1', { origin: 'AMS', destination: 'NRT', originLat: 52.31, originLng: 4.76, destLat: 35.76, destLng: 140.39, departureDate: '2027-01-10', bookingStatus: 'booked' });
        const trip = makeTrip('trip-deep', [fl1], { status: 'Upcoming' });
        const model = buildMapModel([trip], { mode: 'flights', groupAirports: false, today: '2026-12-08' });

        const link = mapLink({ flightId: 'fl-deep-1' });
        const parsed = readMapLink(link.split('?')[1]);
        expect(parsed.flightId).toBe('fl-deep-1');

        const hiddenRes = resolveMapLinkTarget(parsed, [], model.routes);
        expect(hiddenRes.status).toBe('hidden_by_filters');
        expect(hiddenRes.route?.legs[0].legId).toBe('fl-deep-1');

        const apParsed = readMapLink(mapLink({ airport: 'nrt' }).split('?')[1]);
        expect(apParsed.airport).toBe('NRT');
        expect(resolveMapLinkTarget(apParsed, model.routes, model.routes).status).toBe('visible');
    });
});
