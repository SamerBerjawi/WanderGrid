import { describe, expect, it } from 'vitest';
import {
    actualBlockMinutes,
    compareDepartureMs,
    computeFlightDelayMinutes,
    getFlightDepartureUtcMs,
    parseLocalDateTimeInZone,
    resolveRolloverDate,
    scheduledBlockMinutes,
    stripEphemeralFlightFields,
} from '../../utils/flightTime';
import { getFlightArrivalUtcDate, getFlightDepartureUtcDate } from '../../utils/flightData';
import { FX_FLIGHTS } from '../fixtures/flightsFixtures';

describe('flightTime DST & timezone conversion (FLT-04)', () => {
    it('accurately converts across BRU, JFK, NRT, AKL, HNL and half/quarter-hour zones', () => {
        const bruSummer = parseLocalDateTimeInZone('2026-07-01', '10:00', 'Europe/Brussels');
        expect(bruSummer.instant?.toISOString()).toBe('2026-07-01T08:00:00.000Z');
        expect(bruSummer.ambiguous).toBe(false);
        expect(bruSummer.nonexistent).toBe(false);

        const jfkWinter = parseLocalDateTimeInZone('2026-01-15', '09:30', 'America/New_York');
        expect(jfkWinter.instant?.toISOString()).toBe('2026-01-15T14:30:00.000Z');

        const nrt = parseLocalDateTimeInZone('2026-08-11', '14:55', 'Asia/Tokyo');
        expect(nrt.instant?.toISOString()).toBe('2026-08-11T05:55:00.000Z');

        const hnl = parseLocalDateTimeInZone('2026-08-10', '11:30', 'Pacific/Honolulu');
        expect(hnl.instant?.toISOString()).toBe('2026-08-10T21:30:00.000Z');

        const delHalfHour = parseLocalDateTimeInZone('2026-06-01', '12:00', 'Asia/Kolkata');
        expect(delHalfHour.instant?.toISOString()).toBe('2026-06-01T06:30:00.000Z');

        const ktmQuarterHour = parseLocalDateTimeInZone('2026-06-01', '12:00', 'Asia/Kathmandu');
        expect(ktmQuarterHour.instant?.toISOString()).toBe('2026-06-01T06:15:00.000Z');

        const aklDst = parseLocalDateTimeInZone('2026-01-10', '18:00', 'Pacific/Auckland');
        expect(aklDst.instant?.toISOString()).toBe('2026-01-10T05:00:00.000Z');
    });

    it('detects DST spring-forward gaps and fall-back ambiguous wall times', () => {
        // US Eastern 2026-03-08: 02:30 does not exist (jumps 02:00 -> 03:00)
        const springGap = parseLocalDateTimeInZone('2026-03-08', '02:30', 'America/New_York');
        expect(springGap.nonexistent).toBe(true);

        // Brussels 2026-10-25: 02:30 occurs twice (CEST then CET)
        const fallOverlap = parseLocalDateTimeInZone('2026-10-25', '02:30', 'Europe/Brussels');
        expect(fallOverlap.nonexistent).toBe(false);
        expect(fallOverlap.ambiguous).toBe(true);
    });

    it('resolves midnight-rollover actual delay (+90m instead of -1350m)', () => {
        expect(resolveRolloverDate('2026-05-10', '23:30', '01:00')).toBe('2026-05-11');
        expect(resolveRolloverDate('2026-05-10', '00:15', '23:55')).toBe('2026-05-09');
        expect(computeFlightDelayMinutes(FX_FLIGHTS.overnightRolloverDelay)).toBe(90);
    });

    it('separates scheduled block vs actual block duration', () => {
        const f = {
            ...FX_FLIGHTS.direct,
            departureTimezone: 'Asia/Beirut',
            arrivalTimezone: 'Europe/Brussels',
            actualDepartureTime: '07:15',
            actualArrivalTime: '11:00',
        };
        expect(scheduledBlockMinutes(f)).toBe(270);
        expect(actualBlockMinutes(f)).toBe(285);
    });
});

describe('missing dates without 2026-05-24 fabrication (FLT-05)', () => {
    it('returns invalid Date(NaN) and null UTC ms instead of hardcoded 2026-05-24', () => {
        const dep = getFlightDepartureUtcDate(FX_FLIGHTS.undatedFlight);
        const arr = getFlightArrivalUtcDate(FX_FLIGHTS.undatedFlight);
        expect(Number.isNaN(dep.getTime())).toBe(true);
        expect(Number.isNaN(arr.getTime())).toBe(true);
        expect(getFlightDepartureUtcMs(FX_FLIGHTS.undatedFlight)).toBeNull();
    });

    it('sorts undated flights deterministically after dated flights', () => {
        const msA = getFlightDepartureUtcMs(FX_FLIGHTS.direct);
        const msU = getFlightDepartureUtcMs(FX_FLIGHTS.undatedFlight);
        expect(compareDepartureMs(msU, msA, true)).toBeGreaterThan(0);
        expect(compareDepartureMs(msA, msU, false)).toBeLessThan(0);
    });

    it('strips ephemeral flight-instance fields on clone/return', () => {
        const stripped = stripEphemeralFlightFields({
            ...FX_FLIGHTS.direct,
            actualDepartureTime: '07:10',
            actualArrivalTime: '10:40',
            departureGate: 'B7',
            tailNumber: 'T7-ME8',
            seatNumber: '14A',
            passengers: ['u-sam'],
            flightInstanceId: 'ME215|BEY|BRU|2026-10-24',
            track: [[35, 33], [4, 50]],
        });
        expect(stripped.actualDepartureTime).toBeUndefined();
        expect(stripped.actualArrivalTime).toBeUndefined();
        expect(stripped.departureGate).toBeUndefined();
        expect(stripped.tailNumber).toBeUndefined();
        expect(stripped.seatNumber).toBeUndefined();
        expect(stripped.passengers).toBeUndefined();
        expect(stripped.flightInstanceId).toBeUndefined();
        expect(stripped.track).toBeUndefined();
        expect(stripped.provider).toBe('Middle East Airlines');
    });
});
