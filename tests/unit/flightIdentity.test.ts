import { describe, expect, it } from 'vitest';
import { buildFlightInstanceId, matchFlightCandidates, normalizeFlightNumber } from '../../utils/flightIdentity';
import { FX_CANDIDATES, FX_FLIGHTS } from '../fixtures/flightsFixtures';

describe('flightIdentity & strict candidate matching (FLT-02)', () => {
    it('normalizes IATA, alphanumeric carriers, zero-padded numbers, and ICAO callsigns', () => {
        expect(normalizeFlightNumber('me 0215')).toEqual({ carrier: 'ME', number: '215', suffix: '', iata: 'ME215' });
        expect(normalizeFlightNumber('6E-123')).toEqual({ carrier: '6E', number: '123', suffix: '', iata: '6E123' });
        expect(normalizeFlightNumber('U21234')).toEqual({ carrier: 'U2', number: '1234', suffix: '', iata: 'U21234' });
        expect(normalizeFlightNumber('MEA215A')).toEqual({ carrier: 'MEA', number: '215', suffix: 'A', iata: 'MEA215A' });
    });

    it('builds stable operational flight instance IDs', () => {
        expect(buildFlightInstanceId({
            carrierOrFlight: 'ME215',
            origin: 'BEY - Beirut',
            destination: 'BRU',
            departureDate: '2026-10-24',
            scheduledTime: '07:05',
        })).toBe('ME215|BEY|BRU|2026-10-24|0705');
    });

    it('never falls back to wrong sector (multi-sector BA15 LHR->SIN rejects SIN->SYD)', () => {
        const res = matchFlightCandidates(FX_FLIGHTS.multiSectorFirst, [FX_CANDIDATES.wrongSector]);
        expect(res.state).toBe('unmatched');
        expect(res.match).toBeNull();
    });

    it('never treats route-only ADSBdb data as a dated operational schedule match', () => {
        const res = matchFlightCandidates(FX_FLIGHTS.direct, [FX_CANDIDATES.routeOnlyAdsbdb]);
        expect(res.state).toBe('route_only');
    });

    it('flags ambiguous when multiple equal-score sectors match an undated-time flight', () => {
        const legA = {
            ...FX_CANDIDATES.estimatedOnly,
            departure: { ...FX_CANDIDATES.estimatedOnly.departure, scheduledLocal: '2026-10-24T07:05' },
        };
        const legB = {
            ...FX_CANDIDATES.estimatedOnly,
            departure: { ...FX_CANDIDATES.estimatedOnly.departure, scheduledLocal: '2026-10-24T17:05' },
        };
        const noTimeFlight = { ...FX_FLIGHTS.direct, departureTime: '' };
        const res = matchFlightCandidates(noTimeFlight, [legA, legB]);
        expect(res.state).toBe('ambiguous');
        expect(res.match).toBeNull();
        expect(res.candidates).toHaveLength(2);
    });

    it('matches a diverted flight when origin, number, and departure date match', () => {
        const res = matchFlightCandidates(FX_FLIGHTS.direct, [FX_CANDIDATES.divertedCandidate]);
        expect(res.state).toBe('matched');
        expect(res.match?.status).toBe('diverted');
        expect(res.match?.arrival.iata).toBe('CDG');
    });
});
