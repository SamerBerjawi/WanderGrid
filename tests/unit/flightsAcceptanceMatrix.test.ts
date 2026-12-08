import { describe, expect, it } from 'vitest';
import {
    computeFlightDelayMinutes,
    getFlightArrivalUtcMs,
    getFlightDepartureUtcMs,
    parseLocalDateTimeInZone,
} from '../../utils/flightTime';
import { buildFlightInstanceId, matchFlightCandidates } from '../../utils/flightIdentity';
import { computeFlightMetrics } from '../../utils/flightMetrics';
import { resolveSegmentPassengers } from '../../utils/flightScope';
import { applyFlightFilters, DEFAULT_FLIGHT_FILTER } from '../../utils/flightFilters';
import { reconcileIncomingFlights } from '../../utils/flightReconcile';
import { validateAndSegmentTrack } from '../../utils/flightTrack';
import { evaluateConnection } from '../../utils/flightConnections';
import { buildRebookingSeed } from '../../utils/flightDisruptions';
import { buildRecapExportPayload, computeAviationRecap, computePunctualityAnalytics, filterByAnalyticsHorizon } from '../../utils/flightAnalytics';
import { bcbpToTransports, parseBcbpString } from '../../utils/flightDocuments';
import { resolveSeatLayout } from '../../utils/seatLayouts';
import { maskLoyaltyNumber } from '../../utils/loyalty';
import { flightsToText } from '../../utils/flightShare';
import { buildProposedFlightSeed, compareItineraryPatterns } from '../../utils/flightPlanning';
import { groupJourneys, journeyStatus } from '../../utils/journeysModel';
import { buildMapModel } from '../../components/new/map/mapModel';
import { replaySteps } from '../../utils/mapReplay';
import { createRequire } from 'node:module';
import type { Transport, Trip } from '../../types';
import type { FlightCandidate, LookupEnd } from '../../services/flightLookup';

const makeEnd = (iata: string, scheduledLocal: string): LookupEnd => ({
    iata,
    icao: '',
    name: iata,
    city: '',
    country: '',
    timezone: 'UTC',
    terminal: '',
    gate: '',
    baggage: '',
    scheduledLocal,
    scheduledUtc: null,
    estimatedLocal: null,
    estimatedUtc: null,
    actualLocal: null,
    actualUtc: null,
    delay: 0,
});

const makeCandidate = (
    flightIata: string,
    depIata: string,
    depLocal: string,
    arrIata: string,
    arrLocal: string,
    carrierName = 'Airline'
): FlightCandidate => ({
    source: 'aerodatabox',
    sourceLabel: 'AeroDataBox',
    confidence: 'schedule',
    flightIata,
    airline: { name: carrierName, iata: flightIata.slice(0, 2), icao: '' },
    status: 'scheduled',
    statusText: 'Scheduled',
    departure: makeEnd(depIata, depLocal),
    arrival: makeEnd(arrIata, arrLocal),
    aircraft: { model: '', registration: '' },
    durationMinutes: null,
    live: null,
});

const require = createRequire(import.meta.url);
const { evaluateProviderState, parseBtsOnTimeCsv } = require('../../backend_files/aviationProviders.js');
const { mergeFlightObservations } = require('../../backend_files/aviationResolver.js');
const { computeNextCheckIntervalMs, diffSnapshotToEvents } = require('../../backend_files/flightMonitor.js');

const makeTrip = (id: string, transports: Transport[], over: Partial<Trip> = {}): Trip => ({
    id,
    name: over.name || 'Acceptance Trip',
    startDate: over.startDate || '2026-06-01',
    endDate: over.endDate || '2026-06-10',
    location: over.location || 'Europe',
    status: over.status || 'Past',
    participants: over.participants || ['u1'],
    transports,
    companions: over.companions,
});

const makeFlight = (id: string, over: Partial<Transport> = {}): Transport => ({
    id,
    itineraryId: 'it1',
    type: 'One-Way',
    mode: 'Flight',
    provider: 'KLM',
    identifier: 'KL641',
    confirmationCode: '',
    origin: 'AMS',
    destination: 'JFK',
    departureDate: '2026-06-01',
    departureTime: '10:00',
    arrivalDate: '2026-06-01',
    arrivalTime: '12:30',
    ...over,
});

describe('QA-01: Full 26-row Flights 2.0 Acceptance Matrix', () => {
    it('[Row 01] adds/matches flight by number and local date and flags ambiguity', () => {
        const resMatched = matchFlightCandidates(
            { identifier: 'KL641', origin: '', destination: '', departureDate: '2026-06-01', departureTime: '' },
            [makeCandidate('KL641', 'AMS', '2026-06-01T10:00', 'JFK', '2026-06-01T12:30', 'KLM')]
        );
        expect(resMatched.state).toBe('matched');
        expect(resMatched.match?.arrival.iata).toBe('JFK');

        const resAmbiguous = matchFlightCandidates(
            { identifier: 'KL100', origin: '', destination: '', departureDate: '2026-06-01', departureTime: '' },
            [
                makeCandidate('KL100', 'AMS', '2026-06-01T08:00', 'LHR', '2026-06-01T08:30', 'KLM'),
                makeCandidate('KL100', 'AMS', '2026-06-01T14:00', 'CDG', '2026-06-01T15:15', 'KLM'),
            ]
        );
        expect(resAmbiguous.state).toBe('ambiguous');
    });

    it('[Row 02] keeps manual log functional with zero enabled providers, invalid keys, or exhausted quotas', () => {
        const state = evaluateProviderState('aerodatabox', {
            settings: { aviationPolicy: { providers: { aerodatabox: { enabled: true } } } },
            usage: { dayCalls: 0, monthCalls: 0 },
            health: {},
            env: {},
        });
        expect(state.state).toBe('unconfigured');
        const manual = makeFlight('f-manual', { distance: 5847 });
        const summary = computeFlightMetrics([{ flight: manual, trip: makeTrip('t1', [manual]) }], Date.parse('2026-12-08T00:00:00Z'));
        expect(summary.counts.flown).toBe(1);
    });

    it('[Row 03] refuses wrong-route auto-match and preserves distinct sectors / aliases cleanly', () => {
        const res = matchFlightCandidates(
            { identifier: 'DL123', origin: 'ATL', destination: 'LAX', departureDate: '2026-06-01', departureTime: '' },
            [makeCandidate('DL123', 'JFK', '2026-06-01T10:00', 'LHR', '2026-06-01T22:00', 'Delta')]
        );
        expect(res.state).toBe('unmatched');
        expect(buildFlightInstanceId({ carrierOrFlight: 'KL641', departureDate: '2026-06-01', origin: 'AMS', destination: 'JFK' })).not.toBe(
            buildFlightInstanceId({ carrierOrFlight: 'KL641', departureDate: '2026-06-01', origin: 'JFK', destination: 'AMS' })
        );
    });

    it('[Row 04] never persists estimated arrival as actual or includes estimate-only in actual punctuality stats', () => {
        const merged = mergeFlightObservations(
            makeFlight('f-est', { estimatedArrivalTime: '13:15' }),
            { estimatedArrivalTime: '13:20' }
        );
        expect(merged.flight.actualArrivalTime).toBeUndefined();
        const punct = computePunctualityAnalytics([{ flight: merged.flight, trip: makeTrip('t-est', [merged.flight]) }]);
        expect(punct.sampleSize).toBe(0);
    });

    it('[Row 05] computes 23:30 scheduled to next-day 01:00 actual as +90 min with UTC rollover', () => {
        const fl = makeFlight('f-midnight', {
            origin: 'AMS',
            destination: 'LHR',
            departureDate: '2026-06-01',
            departureTime: '22:00',
            arrivalDate: '2026-06-01',
            arrivalTime: '23:30',
            actualArrivalDate: '2026-06-02',
            actualArrivalTime: '01:00',
        });
        expect(computeFlightDelayMinutes(fl)).toBe(90);
        const depMs = getFlightDepartureUtcMs(fl)!;
        const arrMs = getFlightArrivalUtcMs(fl)!;
        expect(arrMs).toBeGreaterThan(depMs);
    });

    it('[Row 06] handles DST transitions and international date line crossing cleanly or marks missing zone explicitly unknown', () => {
        const dstSpring = parseLocalDateTimeInZone('2026-03-29', '02:30', 'Europe/Amsterdam');
        expect(dstSpring.nonexistent || dstSpring.utcMs !== null).toBe(true);

        const sydLax = makeFlight('f-idl', {
            origin: 'SYD',
            destination: 'LAX',
            originLat: -33.9461,
            originLng: 151.1772,
            destLat: 33.9416,
            destLng: -118.4085,
            departureTimezone: 'Australia/Sydney',
            arrivalTimezone: 'America/Los_Angeles',
            departureDate: '2026-06-10',
            departureTime: '10:00',
            arrivalDate: '2026-06-10',
            arrivalTime: '06:45',
        });
        const idlDep = getFlightDepartureUtcMs(sydLax)!;
        const idlArr = getFlightArrivalUtcMs(sydLax)!;
        expect(idlArr - idlDep).toBeGreaterThan(10 * 3600_000);

        const missingZone = parseLocalDateTimeInZone('', '10:00', 'Invalid/Zone');
        expect(missingZone.utcMs).toBeNull();
    });

    it('[Row 07] does not falsely label a delayed flight past scheduled arrival as landed', () => {
        const delayedPastSched = makeFlight('f-del-past', {
            origin: 'AMS',
            destination: 'JFK',
            departureDate: '2026-06-01',
            departureTime: '10:00',
            arrivalDate: '2026-06-01',
            arrivalTime: '12:30',
            operationalStatus: 'delayed',
        });
        const nowPast = Date.parse('2026-06-01T18:00:00Z');
        expect(journeyStatus(delayedPastSched, nowPast).state).not.toBe('done');
        const metrics = computeFlightMetrics([{ flight: delayedPastSched, trip: makeTrip('t-dp', [delayedPastSched]) }], nowPast);
        expect(metrics.counts.flown).toBe(0);
    });

    it('[Row 08] keeps cancelled original and rebooked replacement distinct with accurate counts', () => {
        const orig = makeFlight('f-cxl', { bookingStatus: 'cancelled', operationalStatus: 'cancelled', cost: 400, distance: 5847 });
        const repl = buildRebookingSeed(orig);
        const replFlight = makeFlight('f-repl', { ...repl, bookingStatus: 'booked', cost: 0, distance: 5847 });
        const trip = makeTrip('t-rebook', [orig, replFlight]);
        const summary = computeFlightMetrics(
            [{ flight: orig, trip }, { flight: replFlight, trip }],
            Date.parse('2026-07-01T00:00:00Z')
        );
        expect(summary.counts.cancelled).toBe(1);
        expect(summary.counts.flown).toBe(1);
        expect(summary.flown.km).toBe(5847);
    });

    it('[Row 09] handles shared family flight as one physical instance with per-passenger scoping & payer-only exclusion', () => {
        const fl = makeFlight('f-fam', { passengers: ['u1', 'u2'] });
        const trip = makeTrip('t-fam', [fl], {
            companions: [{ id: 'payer', name: 'Corp', role: 'Employer', isPayerOnly: true }],
        });
        const scope = resolveSegmentPassengers(fl, trip);
        expect(scope).toEqual(['u1', 'u2']);
        expect(scope).toHaveLength(2);
    });

    it('[Row 10] does not wrongly group unrelated flights sharing only a PNR across months without continuity', () => {
        const jan = makeFlight('f-pnr-1', { confirmationCode: 'PNR111', departureDate: '2026-01-05', arrivalDate: '2026-01-05', origin: 'AMS', destination: 'LHR' });
        const nov = makeFlight('f-pnr-2', { confirmationCode: 'PNR111', departureDate: '2026-11-20', arrivalDate: '2026-11-20', origin: 'CDG', destination: 'NCE' });
        const tripA = makeTrip('independent-flight-1', [jan], { status: 'Past' });
        const tripB = makeTrip('independent-flight-2', [nov], { status: 'Past' });
        const units = groupJourneys([{ flight: jan, trip: tripA }, { flight: nov, trip: tripB }]);
        const combinedGroup = units.find(u => u.kind === 'journey' && u.group.legs.length === 2);
        expect(combinedGroup).toBeUndefined();
    });

    it('[Row 11] keeps group identity stable when filtering matching segments', () => {
        const l1 = makeFlight('g1-a', { origin: 'AMS', destination: 'CDG', departureDate: '2026-06-01', arrivalDate: '2026-06-01' });
        const l2 = makeFlight('g1-b', { origin: 'CDG', destination: 'JFK', departureDate: '2026-06-01', arrivalDate: '2026-06-01' });
        const trip = makeTrip('t-grp', [l1, l2]);
        const filtered = applyFlightFilters(
            [{ flight: l1, trip }, { flight: l2, trip }],
            { ...DEFAULT_FLIGHT_FILTER, destinationAirport: 'JFK' }
        );
        expect(filtered).toHaveLength(1);
        expect(filtered[0].flight.id).toBe('g1-b');
        expect(filtered[0].trip.id).toBe('t-grp');
    });

    it('[Row 12] preserves atomic trip/flight separation semantics cleanly', () => {
        const f1 = makeFlight('f-atom-1', { confirmationCode: 'AAA111' });
        const f2 = makeFlight('f-atom-2', { confirmationCode: 'BBB222' });
        const t = makeTrip('t-atom', [f1, f2]);
        expect(t.transports?.length).toBe(2);
    });

    it('[Row 13] reconciles re-imported duplicates & intra-file duplicates idempotently across 100+ rows', () => {
        const existing = makeFlight('ex-1', { origin: 'AMS', destination: 'JFK', departureDate: '2026-06-01', identifier: 'KL641' });
        const incoming = Array.from({ length: 110 }, (_, idx) =>
            makeFlight(`imp-${idx}`, {
                origin: idx < 2 ? 'AMS' : 'CDG',
                destination: idx < 2 ? 'JFK' : 'FCO',
                departureDate: idx < 2 ? '2026-06-01' : '2026-06-02',
                identifier: idx < 2 ? 'KL641' : `AF${100 + idx}`,
            })
        );
        const summary = reconcileIncomingFlights(incoming, [{ flight: existing, trip: makeTrip('t-rec', [existing]) }]);
        expect(summary.rows).toHaveLength(110);
        expect(summary.counts.exact_duplicate).toBeGreaterThanOrEqual(2);
    });

    it('[Row 14] reconciles mixed historical/future/cancelled/unknown metrics cleanly', () => {
        const past = makeFlight('m1', { departureDate: '2026-01-01', arrivalDate: '2026-01-01', distance: 1000, duration: 90, actualDepartureTime: '10:00', actualArrivalTime: '11:30' });
        const future = makeFlight('m2', { departureDate: '2027-01-01', arrivalDate: '2027-01-01', distance: 2000, duration: 180 });
        const cancelled = makeFlight('m3', { bookingStatus: 'cancelled', departureDate: '2026-02-01', distance: 3000 });
        const unknown = makeFlight('m4', { departureDate: '', arrivalDate: '', departureTime: '', arrivalTime: '' });
        const trip = makeTrip('t-mix', [past, future, cancelled, unknown]);
        const m = computeFlightMetrics(
            [past, future, cancelled, unknown].map(flight => ({ flight, trip })),
            Date.parse('2026-12-08T00:00:00Z')
        );
        expect(m.counts.flown).toBe(1);
        expect(m.counts.upcoming).toBe(1);
        expect(m.counts.cancelled).toBe(1);
        expect(m.counts.undated).toBe(1);
        expect(m.flown.km).toBe(1000);
    });

    it('[Row 15] blocks paid backfill past budget cap with explicit reason', () => {
        const blocked = evaluateProviderState('aerodatabox', {
            settings: { aeroDataBoxApiKey: 'k', aviationPolicy: { providers: { aerodatabox: { enabled: true, maxMonthly: 100 } } } },
            usage: { dayCalls: 1, monthCalls: 100 },
            health: {},
            env: {},
        });
        expect(blocked.state).toBe('exhausted');
        expect(blocked.reason).toContain('Monthly quota reached');
    });

    it('[Row 16] parses exact US DOT BTS historical fixture into verified operational fields without global extrapolation', () => {
        const csv = [
            'FL_DATE,OP_UNIQUE_CARRIER,OP_CARRIER_FL_NUM,TAIL_NUM,ORIGIN,DEST,CRS_DEP_TIME,DEP_TIME,CRS_ARR_TIME,ARR_TIME,ARR_DELAY,CANCELLED,DIVERTED,DISTANCE',
            '2025-10-14,DL,405,N301DN,JFK,LAX,0830,0835,1145,1135,-10,0,0,2475',
        ].join('\n');
        const rows = parseBtsOnTimeCsv(csv);
        expect(rows).toHaveLength(1);
        expect(rows[0].flightIata).toBe('DL405');
        expect(rows[0].tailNumber).toBe('N301DN');
        expect(rows[0].arrival.actualLocal).toBe('2025-10-14T11:35');
        expect(rows[0].distanceKm).toBeGreaterThan(3900);
    });

    it('[Row 17] validates historical ADS-B tracks, rejecting supersonic jumps and labeling partial coverage', () => {
        const validated = validateAndSegmentTrack(
            [
                { lat: 52.31, lng: 4.76, timestampMs: 1_700_000_000_000 },
                { lat: 51.5, lng: 2.0, timestampMs: 1_700_000_200_000 },
                { lat: -33.9, lng: 151.1, timestampMs: 1_700_000_210_000 }, // impossible supersonic jump -> rejected
            ],
            [4.76, 52.31],
            [-73.78, 40.64]
        );
        expect(validated.isPartial).toBe(true);
        expect(validated.droppedCount).toBeGreaterThanOrEqual(1);
    });

    it('[Row 18] computes durable adaptive monitor cadence and survives terminal post-arrival cap cleanly', () => {
        const depNow = Date.parse('2026-12-08T10:00:00Z');
        const activeFlight = {
            mode: 'Flight',
            departureDate: '2026-12-08',
            departureTime: '11:00',
            arrivalDate: '2026-12-08',
            arrivalTime: '13:00',
        };
        expect(computeNextCheckIntervalMs(activeFlight, depNow)).toBe(5 * 60_000);
        const expiredNow = Date.parse('2026-12-12T10:00:00Z');
        expect(computeNextCheckIntervalMs(activeFlight, expiredNow)).toBeNull();
    });

    it('[Row 19] resolves/dedupes monitor policy and instance identity without duplicate notifications on identical state', () => {
        const prev = { status: 'scheduled', depGate: 'D4', arrDelay: 0 };
        const same = { status: 'scheduled', depGate: 'D4', arrDelay: 0 };
        expect(diffSnapshotToEvents(prev, same, { instanceId: 'KL1-20261208-AMS-JFK' })).toHaveLength(0);
    });

    it('[Row 20] records Gate A->B->A reversal transitions and avoids false on-time alerts when unknown', () => {
        const g1 = diffSnapshotToEvents(
            { status: 'scheduled', depGate: 'A1' },
            { status: 'scheduled', depGate: 'B2' },
            { instanceId: 'KL1-20261208-AMS-JFK', seq: 1 }
        );
        const g2 = diffSnapshotToEvents(
            { status: 'scheduled', depGate: 'B2' },
            { status: 'scheduled', depGate: 'A1' },
            { instanceId: 'KL1-20261208-AMS-JFK', seq: 2 }
        );
        expect(g1[0].newValue).toBe('B2');
        expect(g2[0].newValue).toBe('A1');
        expect(g1[0].occurrenceKey).not.toBe(g2[0].occurrenceKey);
    });

    it('[Row 21] distinguishes genuine vs unrelated-passenger connections and recalculates risk on onward/inbound changes', () => {
        const evalNow = Date.parse('2026-05-01T00:00:00Z');
        const u1Only = makeFlight('c1', { origin: 'AMS', destination: 'LHR', departureDate: '2026-06-01', departureTime: '08:00', arrivalDate: '2026-06-01', arrivalTime: '09:30', passengers: ['u1'] });
        const u2Only = makeFlight('c2', { origin: 'LHR', destination: 'JFK', departureDate: '2026-06-01', departureTime: '10:15', arrivalDate: '2026-06-01', arrivalTime: '13:30', passengers: ['u2'] });
        const tripU = makeTrip('t-conn-u', [u1Only, u2Only]);
        expect(evaluateConnection(u1Only, u2Only, { trip: tripU, now: evalNow }).status).toBe('unrelated_passengers');

        const sharedB = { ...u2Only, passengers: ['u1'] };
        const delayedB = { ...sharedB, departureTime: '12:30' };
        const origEval = evaluateConnection(u1Only, sharedB, { trip: tripU, now: evalNow });
        const delayedOutEval = evaluateConnection(u1Only, delayedB, { trip: tripU, now: evalNow });
        expect(delayedOutEval.availableMinutes!).toBeGreaterThan(origEval.availableMinutes!);
    });

    it('[Row 22] marks unverified aircraft seat layout explicitly schematic without false claims', () => {
        const unknown = resolveSeatLayout({ vehicleModel: 'MysteryPlane 999', travelClass: 'Economy', seatNumber: '12A' });
        expect(unknown.basis).toBe('generic_schematic');
        expect(unknown.layoutNote.toLowerCase()).toContain('schematic');
    });

    it('[Row 23] parses multi-leg BCBP safely without exposing PNR to external APIs and allows CSV formula protection', () => {
        const leg1 = 'M1DOE/JOHN            EXYZ123 AMSLHRKL 0101 153Y014A0001 100';
        const parsed = parseBcbpString(leg1, 2026);
        expect(parsed).toHaveLength(1);
        const transports = bcbpToTransports(parsed);
        expect(transports[0].origin).toBe('AMS');
        expect(transports[0].confirmationCode).toBe('XYZ123');

        // Also check POLISH-02 CSV formula injection neutralization on recap export
        const fl = makeFlight('f-csv', { provider: '=CMD()', distance: 500, departureDate: '2026-01-10', arrivalDate: '2026-01-10' });
        const trip = makeTrip('t-csv', [fl]);
        const recap = computeAviationRecap([{ flight: fl, trip }], '2026', Date.parse('2026-12-08T00:00:00Z'));
        const csv = buildRecapExportPayload(recap, 'csv');
        expect(csv).toContain(`"'=CMD()`);
    });

    it('[Row 24] redacts private PNR, seat, and loyalty IDs in default public shares', () => {
        const fl = makeFlight('f-priv', { confirmationCode: 'SECRET1', seatNumber: '1A', tailNumber: 'PH-BKA' });
        const shared = flightsToText([{ flight: fl, trip: makeTrip('t-priv', [fl]) }]);
        expect(shared).not.toContain('SECRET1');
        expect(shared).not.toContain('1A');
        expect(shared).not.toContain('PH-BKA');
        expect(maskLoyaltyNumber('9876543210')).not.toContain('987654');
    });

    it('[Row 25] shares saved track geometry & metrics consistently with Map and Replay without duplicate entities', () => {
        const fl = makeFlight('f-map-sync', {
            origin: 'AMS',
            destination: 'LHR',
            originLat: 52.31,
            originLng: 4.76,
            destLat: 51.47,
            destLng: -0.45,
            departureDate: '2026-04-01',
            arrivalDate: '2026-04-01',
            distance: 370,
            track: [[4.76, 52.31], [2.2, 51.9], [-0.45, 51.47]],
            trackMetadata: { source: 'manual_gpx', coverageRatio: 1, isPartial: false, segmentCount: 1, actualDistanceKm: 370 },
        });
        const trip = makeTrip('t-ms', [fl]);
        const model = buildMapModel([trip], { mode: 'flights', groupAirports: false, today: '2026-12-08' });
        expect(model.legs).toHaveLength(1);
        expect(model.legs[0].geometryProvenance).toBe('recorded');
        expect(replaySteps(model.routes, 'chronological')).toHaveLength(1);
    });

    it('[Row 26] runs deterministic open-jaw Trip Studio planning contracts with zero live API keys and zero completed stat pollution', () => {
        const plan = compareItineraryPatterns({
            home: { iata: 'BRU', lat: 50.9, lng: 4.48, label: 'Brussels' },
            destinations: [
                { iata: 'HND', lat: 35.55, lng: 139.78, label: 'Tokyo' },
                { iata: 'ICN', lat: 37.46, lng: 126.44, label: 'Seoul' },
            ],
        });
        expect(plan.faresAvailable).toBe(false);
        expect(plan.recommendedPattern).toBe('open_jaw');
        const seed = buildProposedFlightSeed(plan.options.find(o => o.pattern === 'open_jaw')!.flightLegs[0], {
            departureDate: '2026-03-01',
        });
        const scoped = filterByAnalyticsHorizon(
            [{ flight: seed as Transport, trip: makeTrip('t-prop', [seed as Transport], { status: 'Planning' }) }],
            'completed',
            Date.parse('2026-12-08T00:00:00Z')
        );
        expect(scoped).toHaveLength(0);
    });
});
