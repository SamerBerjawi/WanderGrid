import { describe, expect, it } from 'vitest';
import { evaluateConnection } from '../../utils/flightConnections';
import { flight, tripOf } from './helpers';

describe('evaluateConnection (LIVE-02 / FLT-15)', () => {
    const now = Date.parse('2026-12-08T08:00:00Z');
    const trip = tripOf('t1', 'Europe');

    it('detects terminal switches at major hubs and increases required MCT heuristic', () => {
        const inbound = flight('c1', 'JFK', 'LHR', '2026-12-08', '19:00', '2026-12-09', '07:00', {
            departureTimezone: 'America/New_York',
            arrivalTimezone: 'Europe/London',
            arrivalTerminal: '3',
        });
        const onward = flight('c2', 'LHR', 'CDG', '2026-12-09', '08:30', '2026-12-09', '10:45', {
            departureTimezone: 'Europe/London',
            arrivalTimezone: 'Europe/Paris',
            departureTerminal: '5',
        });

        const res = evaluateConnection(inbound, onward, { trip, now });
        expect(res.transferType).toBe('terminal_change');
        expect(res.mctSource).toBe('heuristic_hub_table');
        expect(res.availableMinutes).toBe(90);
        // LHR domesticIntl (75) or intlIntl (90) + 30 terminal change -> at_risk for 90m available
        expect(res.status).toBe('at_risk');
        expect(res.riskReasons.some(r => r.includes('Terminal change T3 → T5'))).toBe(true);
    });

    it('detects cross-airport ground transfers (LHR -> LGW) and self-transfer buffers', () => {
        const inbound = flight('g1', 'AMS', 'LHR', '2026-12-09', '09:00', '2026-12-09', '09:30', {
            departureTimezone: 'Europe/Amsterdam',
            arrivalTimezone: 'Europe/London',
            confirmationCode: 'PNR111',
        });
        const onward = flight('g2', 'LGW', 'MAD', '2026-12-09', '12:00', '2026-12-09', '15:30', {
            departureTimezone: 'Europe/London',
            arrivalTimezone: 'Europe/Madrid',
            confirmationCode: 'PNR222',
        });

        const res = evaluateConnection(inbound, onward, { trip, now });
        expect(res.transferType).toBe('airport_change');
        expect(res.isSelfTransfer).toBe(true);
        expect(res.isProtectedBooking).toBe(false);
        expect(res.availableMinutes).toBe(150);
        // Cross airport + self-transfer buffer > 150m -> at_risk
        expect(res.status).toBe('at_risk');
    });

    it('accounts for delayed onward departure, what-if inbound delay slider, and family buffer', () => {
        const inbound = flight('d1', 'BRU', 'FRA', '2026-12-09', '08:00', '2026-12-09', '09:00', {
            departureTimezone: 'Europe/Berlin',
            arrivalTimezone: 'Europe/Berlin',
            arrivalTerminal: '1',
        });
        const onward = flight('d2', 'FRA', 'SIN', '2026-12-09', '10:30', '2026-12-10', '06:00', {
            departureTimezone: 'Europe/Berlin',
            arrivalTimezone: 'Asia/Singapore',
            departureTerminal: '1',
            estimatedDepartureDate: '2026-12-09',
            estimatedDepartureTime: '11:30',
        });

        // 09:00 -> 11:30 estimated onward = 150m available
        const baseRes = evaluateConnection(inbound, onward, { trip, now });
        expect(baseRes.availableMinutes).toBe(150);
        expect(baseRes.status).toBe('comfortable');

        // +90m simulated inbound delay drops 150m -> 60m vs FRA baseline + family buffer
        const simRes = evaluateConnection(inbound, onward, {
            trip,
            now,
            whatIfInboundDelayMin: 90,
            mobilityOrFamilyExtra: true,
        });
        expect(simRes.availableMinutes).toBe(60);
        expect(simRes.status).toBe('at_risk');
    });

    it('ignores non-overlapping passengers, expired flights, cancelled flights, and unrelated airports', () => {
        const a = flight('x1', 'JFK', 'AMS', '2026-12-09', '18:00', '2026-12-10', '08:00', { passengers: ['u-alice'] });
        const b = flight('x2', 'AMS', 'FCO', '2026-12-10', '09:30', '2026-12-10', '11:45', { passengers: ['u-bob'] });
        expect(evaluateConnection(a, b, { trip, now }).status).toBe('unrelated_passengers');

        const cancelledA = { ...a, passengers: ['u-alice'], operationalStatus: 'cancelled' as const };
        const matchB = { ...b, passengers: ['u-alice'] };
        expect(evaluateConnection(cancelledA, matchB, { trip, now }).status).toBe('cancelled');

        const pastOut = flight('p2', 'AMS', 'FCO', '2026-12-01', '09:30', '2026-12-01', '11:45');
        const pastIn = flight('p1', 'JFK', 'AMS', '2026-11-30', '18:00', '2026-12-01', '08:00');
        expect(evaluateConnection(pastIn, pastOut, { trip, now }).status).toBe('expired');
    });

    it('marks negative overlap as critical_risk without claiming definitive missed outcome', () => {
        const a = flight('n1', 'BRU', 'MAD', '2026-12-09', '10:00', '2026-12-09', '12:30');
        const b = flight('n2', 'MAD', 'BOG', '2026-12-09', '12:00', '2026-12-09', '17:00');
        const res = evaluateConnection(a, b, { trip, now });
        expect(res.status).toBe('critical_risk');
        expect(res.availableMinutes).toBe(-30);
    });
});
