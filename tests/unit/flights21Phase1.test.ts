import { describe, expect, it } from 'vitest';
import type { Transport, Trip } from '../../types';
import { canonicalSegmentDistance } from '../../utils/flightMetrics';
import { countAirportVisits, filterRecordsByScope } from '../../utils/flightReportScope';
import { applyFlightFilters, DEFAULT_FLIGHT_FILTER } from '../../utils/flightFilters';
import type { JourneyRecord } from '../../utils/journeysModel';
import { buildLegVisualTiming, classifyLegSeparator, partitionMyFlights } from '../../utils/myFlightsModel';

const makeTrip = (overrides: Partial<Trip> = {}): Trip => ({
    id: 'unassigned',
    name: 'Independent Flights',
    location: '',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    status: 'Upcoming',
    participants: ['u1'],
    transports: [],
    accommodations: [],
    activities: [],
    locations: [],
    ...overrides,
});

const makeFlight = (overrides: Partial<Transport> = {}): Transport => ({
    id: `f-${Math.random().toString(36).slice(2, 7)}`,
    itineraryId: 'it-1',
    type: 'One-Way',
    mode: 'Flight',
    provider: 'Brussels Airlines',
    providerCode: 'SN',
    identifier: 'SN 2811',
    confirmationCode: '',
    origin: 'BRU',
    destination: 'PRG',
    originLat: 50.9014,
    originLng: 4.4844,
    destLat: 50.1008,
    destLng: 14.26,
    departureTimezone: 'Europe/Brussels',
    arrivalTimezone: 'Europe/Prague',
    departureDate: '2026-01-13',
    departureTime: '16:30',
    arrivalDate: '2026-01-13',
    arrivalTime: '17:55',
    ...overrides,
});

describe('Flights 2.1 Wave 1: Report scope, airport 8h dedup & My Flights journeys', () => {
    const NOW = Date.parse('2026-06-15T12:00:00Z');

    it('A19 & FUI-003: applies 8h (480 min) airport visit boundary strictly per traveler without merging unknown times', () => {
        const trip = makeTrip({ id: 'tr-1', name: 'EU Connect', status: 'Past', participants: ['u1', 'u2'] });
        const legIn = makeFlight({
            id: 'f-in',
            origin: 'BRU',
            destination: 'FRA',
            departureDate: '2026-01-10',
            departureTime: '08:00',
            arrivalDate: '2026-01-10',
            arrivalTime: '09:00',
            departureTimezone: 'Europe/Berlin',
            arrivalTimezone: 'Europe/Berlin',
            passengers: ['u1'],
        });
        // 479 minutes (7h 59m) -> deduped to 1 FRA visit in dedup_8h mode
        const legOutWithin = makeFlight({
            id: 'f-out-479',
            origin: 'FRA',
            destination: 'PRG',
            departureDate: '2026-01-10',
            departureTime: '16:59',
            arrivalDate: '2026-01-10',
            arrivalTime: '18:05',
            departureTimezone: 'Europe/Berlin',
            arrivalTimezone: 'Europe/Berlin',
            passengers: ['u1'],
        });
        // Exactly 480 minutes (8h 00m) -> counts as 2 visits
        const legOutAt8h = makeFlight({
            ...legOutWithin,
            id: 'f-out-480',
            departureTime: '17:00',
        });
        // Same timestamp gap on a DIFFERENT traveler (u2) -> never deduped against u1
        const legDiffPax = makeFlight({
            ...legOutWithin,
            id: 'f-out-u2',
            passengers: ['u2'],
        });
        // Unknown timestamp arrival -> never deduped
        const legNoTime = makeFlight({
            id: 'f-notime',
            origin: 'CDG',
            destination: 'FRA',
            departureDate: '2026-02-01',
            departureTime: '',
            arrivalDate: '2026-02-01',
            arrivalTime: '',
            passengers: ['u1'],
        });

        const dedupUnder = countAirportVisits([{ flight: legIn, trip }, { flight: legOutWithin, trip }], 'dedup_8h');
        const fraUnder = dedupUnder.find(a => a.code === 'FRA')!;
        expect(fraUnder.visits).toBe(1);
        expect(fraUnder.connectionsDeduped).toBe(1);

        const rawMovements = countAirportVisits([{ flight: legIn, trip }, { flight: legOutWithin, trip }], 'movements');
        expect(rawMovements.find(a => a.code === 'FRA')?.visits).toBe(2);

        const exactBoundary = countAirportVisits([{ flight: legIn, trip }, { flight: legOutAt8h, trip }], 'dedup_8h');
        expect(exactBoundary.find(a => a.code === 'FRA')?.visits).toBe(2);
        const lateInbound = { ...legIn, arrivalTime: '', actualArrivalUtc: '2026-01-10T08:01:00Z' };
        const actualConnection = countAirportVisits([{ flight: lateInbound, trip }, { flight: legOutAt8h, trip }], 'dedup_8h');
        expect(actualConnection.find(a => a.code === 'FRA')?.visits).toBe(1);

        const unrelatedPax = countAirportVisits([{ flight: legIn, trip }, { flight: legDiffPax, trip }], 'dedup_8h');
        expect(unrelatedPax.find(a => a.code === 'FRA')?.visits).toBe(2);

        const unknownTs = countAirportVisits([{ flight: legNoTime, trip }, { flight: legOutWithin, trip }], 'dedup_8h');
        expect(unknownTs.find(a => a.code === 'FRA')?.unknownTimestampCount).toBe(1);
        expect(unknownTs.find(a => a.code === 'FRA')?.visits).toBe(2);
    });

    it('FUI-003 & Baseline Risk #3: excludes partial tracks from full recorded track distance & respects unified scope', () => {
        const partialTrackFlight = makeFlight({
            id: 'f-partial',
            track: [
                [4.4844, 50.9014],
                [6.1, 50.7],
                [8.5, 50.4],
                [11.2, 50.2],
                [14.26, 50.1008],
            ],
            trackMetadata: {
                source: 'opensky',
                coverageRatio: 0.45,
                isPartial: true,
                segmentCount: 2,
            },
        });
        const dist = canonicalSegmentDistance(partialTrackFlight);
        expect(dist.source).not.toBe('track');
        expect(dist.source).toBe('great_circle');

        const tripPast = makeTrip({ id: 't-done', status: 'Past', participants: ['u1'] });
        const fFlown = makeFlight({ id: 'f-flown', departureDate: '2026-01-13', arrivalDate: '2026-01-13' });
        const fCancelled = makeFlight({ id: 'f-canc', departureDate: '2026-02-01', operationalStatus: 'cancelled' });
        const fFuture = makeFlight({ id: 'f-fut', departureDate: '2026-09-01', arrivalDate: '2026-09-01' });

        const scoped = filterRecordsByScope(
            [
                { flight: fFlown, trip: tripPast },
                { flight: fCancelled, trip: tripPast },
                { flight: fFuture, trip: makeTrip({ id: 't-up', status: 'Upcoming' }) },
            ],
            { horizon: 'completed', memberId: 'u1', period: 'all' },
            NOW,
        );
        expect(scoped.completedFlown.map(r => r.flight.id)).toEqual(['f-flown']);
        expect(scoped.cancelledCount).toBe(1);
        expect(scoped.upcomingCount).toBe(1);
    });

    it('A01–A08: partitions Active/Finished journeys, classifies separators without fake stays/flights, and preserves filters & status honesty', () => {
        const rtTrip = makeTrip({
            id: 't-prg',
            name: 'Brussels → Prague',
            startDate: '2026-01-13',
            endDate: '2026-01-16',
            status: 'Past',
            participants: ['u1'],
            accommodations: [{
                id: 'acc-1',
                name: 'Mosaic House Prague',
                address: 'Odboru 278/4, Prague',
                type: 'Hotel',
                checkInDate: '2026-01-13',
                checkInTime: '15:00',
                checkOutDate: '2026-01-16',
                checkOutTime: '11:00',
            }],
        });
        const outLeg = makeFlight({
            id: 'sn2811',
            identifier: 'SN 2811',
            origin: 'BRU',
            destination: 'PRG',
            departureDate: '2026-01-13',
            departureTime: '16:30',
            arrivalDate: '2026-01-13',
            arrivalTime: '17:55',
            actualArrivalTime: '2026-01-13T17:48',
        });
        const retLeg = makeFlight({
            id: 'sn2810',
            identifier: 'SN 2810',
            origin: 'PRG',
            destination: 'BRU',
            departureDate: '2026-01-16',
            departureTime: '11:40',
            arrivalDate: '2026-01-16',
            arrivalTime: '13:10',
            actualDepartureTime: '2026-01-16T11:43',
            actualArrivalTime: '2026-01-16T13:03',
        });

        // Unscheduled future flight (no actuals yet -> should stay neutral Scheduled/Upcoming, never green)
        const futureLeg = makeFlight({
            id: 'up-1',
            identifier: 'LH 100',
            origin: 'FRA',
            destination: 'MUC',
            departureDate: '2026-10-01',
            departureTime: '09:00',
            arrivalDate: '2026-10-01',
            arrivalTime: '10:05',
        });

        // Past elapsed flight WITHOUT verified actual timestamp -> must not strike scheduled time or turn green
        const elapsedUnverified = makeFlight({
            id: 'past-unverified',
            departureDate: '2026-03-01',
            departureTime: '10:00',
            arrivalDate: '2026-03-01',
            arrivalTime: '12:00',
        });

        // Open-jaw multi-city gap with NO flight between PRG and VIE
        const oj1 = makeFlight({
            id: 'oj-1',
            origin: 'BRU',
            destination: 'PRG',
            departureDate: '2026-04-01',
            departureTime: '08:00',
            arrivalDate: '2026-04-01',
            arrivalTime: '09:30',
        });
        const oj2 = makeFlight({
            id: 'oj-2',
            origin: 'VIE',
            destination: 'BRU',
            departureDate: '2026-04-05',
            departureTime: '18:00',
            arrivalDate: '2026-04-05',
            arrivalTime: '19:45',
        });

        // Connection with <24h layover
        const connA = makeFlight({
            id: 'conn-a',
            origin: 'BRU',
            destination: 'FRA',
            departureDate: '2026-08-01',
            departureTime: '07:00',
            arrivalDate: '2026-08-01',
            arrivalTime: '08:00',
            departureTimezone: 'Europe/Berlin',
            arrivalTimezone: 'Europe/Berlin',
        });
        const connB = makeFlight({
            id: 'conn-b',
            origin: 'FRA',
            destination: 'HND',
            departureDate: '2026-08-01',
            departureTime: '09:10',
            arrivalDate: '2026-08-02',
            arrivalTime: '06:00',
            departureTimezone: 'Europe/Berlin',
            arrivalTimezone: 'Asia/Tokyo',
        });

        const staySep = classifyLegSeparator({ flight: outLeg, trip: rtTrip }, { flight: retLeg, trip: rtTrip });
        expect(staySep.kind).toBe('destination_stay');
        expect(staySep.nights).toBe(3);
        expect(staySep.bookedStay?.name).toBe('Mosaic House Prague');

        const ojSep = classifyLegSeparator(
            { flight: oj1, trip: makeTrip({ id: 'oj', name: 'Central Europe', status: 'Past' }) },
            { flight: oj2, trip: makeTrip({ id: 'oj', name: 'Central Europe', status: 'Past' }) },
        );
        expect(ojSep.kind).toBe('ground_gap');
        expect(ojSep.label).toContain('Open-jaw gap');

        const connSep = classifyLegSeparator(
            { flight: connA, trip: makeTrip({ id: 'up-conn', status: 'Upcoming' }) },
            { flight: connB, trip: makeTrip({ id: 'up-conn', status: 'Upcoming' }) },
        );
        expect(connSep.kind).toBe('connection');
        expect(connSep.label).toContain('1h 10m layover');

        const allRecords: JourneyRecord[] = [
            { flight: outLeg, trip: rtTrip },
            { flight: retLeg, trip: rtTrip },
            { flight: futureLeg, trip: makeTrip({ id: 't-fut', name: 'MunichHop' }) },
            { flight: connA, trip: makeTrip({ id: 'up-conn', name: 'Tokyo Connection', status: 'Upcoming' }) },
            { flight: connB, trip: makeTrip({ id: 'up-conn', name: 'Tokyo Connection', status: 'Upcoming' }) },
        ];

        const filteredPrg = applyFlightFilters(allRecords, { ...DEFAULT_FLIGHT_FILTER, query: '2810' }, [], NOW);
        const part = partitionMyFlights(allRecords, filteredPrg, NOW);
        expect(part.finished).toHaveLength(1);
        expect(part.finished[0].hiddenLegCount).toBe(1);
        expect(part.finished[0].hiddenLegLabel).toBe('+1 other leg in journey');

        const unverifiedTiming = buildLegVisualTiming({ flight: elapsedUnverified, trip: makeTrip() }, NOW);
        expect(unverifiedTiming.arrTone).toBe('neutral');
        expect(unverifiedTiming.arrSuperseded).toBe(false);

        const futureTiming = buildLegVisualTiming({ flight: futureLeg, trip: makeTrip() }, NOW);
        expect(futureTiming.depTone).toBe('neutral');
        expect(futureTiming.centerLabel.startsWith('in ')).toBe(true);
    });
});
