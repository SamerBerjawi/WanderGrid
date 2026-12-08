import { describe, expect, it } from 'vitest';
import {
    buildProposedFlightSeed,
    compareItineraryPatterns,
    findDestinationGateways,
} from '../../utils/flightPlanning';
import { computeFlightMetrics } from '../../utils/flightMetrics';
import type { Transport, Trip } from '../../types';

describe('INTEG-03: Trip Studio aviation planning contracts', () => {
    it('discovers destination gateways ranked by major tier and heuristic ground transfer time', () => {
        const gateways = findDestinationGateways({
            lat: 35.6762,
            lng: 139.6503, // central Tokyo
            airports: [
                { iata: 'HND', name: 'Tokyo Haneda', city: 'Tokyo', countryCode: 'JP', lat: 35.5494, lng: 139.7798, type: 'large_airport' },
                { iata: 'NRT', name: 'Tokyo Narita', city: 'Narita', countryCode: 'JP', lat: 35.7647, lng: 140.3864, type: 'large_airport' },
                { iata: 'IBR', name: 'Ibaraki Airport', city: 'Omitama', countryCode: 'JP', lat: 36.1811, lng: 140.4153, type: 'medium_airport' },
            ],
            maxRadiusKm: 180,
            limit: 5,
        });

        expect(gateways.map(g => g.iata)).toEqual(['HND', 'NRT', 'IBR']);
        expect(gateways[0].transferBasis).toBe('heuristic_distance_estimate');
        expect(gateways[0].estimatedGroundTransferMin).toBeGreaterThanOrEqual(15);
        expect(gateways[0].estimatedGroundTransferMin).toBeLessThan(gateways[1].estimatedGroundTransferMin);
    });

    it('compares Brussels-Tokyo-Seoul-Brussels open-jaw vs return with zero live keys, family advisories, and planned seed exclusion', () => {
        const result = compareItineraryPatterns({
            home: { iata: 'BRU', lat: 50.9014, lng: 4.4844, label: 'Brussels' },
            destinations: [
                { iata: 'HND', label: 'Tokyo', lat: 35.5494, lng: 139.7798, stayNights: 6 },
                { iata: 'ICN', label: 'Seoul', lat: 37.4602, lng: 126.4407, stayNights: 4 },
            ],
            preferences: { childAges: [3], stroller: true },
        });

        expect(result.faresAvailable).toBe(false);
        expect(result.scheduleCoverage).toBe('estimated_geometry');
        expect(result.recommendedPattern === 'open_jaw' || result.recommendedPattern === 'reverse_open_jaw').toBe(true);

        const ret = result.options.find(o => o.pattern === 'return')!;
        const oj = result.options.find(o => o.pattern === 'open_jaw')!;
        expect(ret.backtrackingKm).toBeGreaterThan(1000);
        expect(oj.backtrackingKm).toBe(0);
        expect(oj.complexityScore).toBeLessThan(ret.complexityScore);
        expect(oj.advisories.some(a => a.includes('stroller'))).toBe(true);
        expect(oj.flightLegs.every(l => l.faresAvailable === false && l.scheduleCoverage === 'estimated_geometry')).toBe(true);

        const proposedSeed = buildProposedFlightSeed(oj.flightLegs[0], {
            departureDate: '2026-04-10',
            travelClass: 'Economy',
        });
        expect(proposedSeed.bookingStatus).toBe('planned');
        expect(proposedSeed.monitorEligible).toBe(false);
        expect(proposedSeed.source).toBe('trip_studio_proposal');

        const proposedTrip: Trip = {
            id: 'studio-draft-1',
            name: 'Tokyo & Seoul Draft',
            startDate: '2026-04-10',
            endDate: '2026-04-20',
            location: 'Japan & Korea',
            status: 'Planning',
            participants: ['u1'],
            transports: [proposedSeed as Transport],
        };
        const metrics = computeFlightMetrics([{ flight: proposedSeed as Transport, trip: proposedTrip }], Date.parse('2026-12-08T00:00:00Z'));
        expect(metrics.counts.flown).toBe(0);
        expect(metrics.counts.proposed).toBe(1);
    });
});
