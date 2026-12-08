import { describe, expect, it } from 'vitest';
import { comparableYearChange, computeFlightMetrics } from '../../utils/flightMetrics';
import { FX_TRIPS } from '../fixtures/flightsFixtures';
import { flight, record, tripOf } from './helpers';

describe('canonical flight metrics & costs (FLT-11)', () => {
    const now = Date.parse('2026-06-15T12:00:00Z');

    it('separates flown, upcoming, in-air, cancelled, and undated flights accurately', () => {
        const items = [
            record(flight('1', 'AMS', 'JFK', '2026-01-10', '10:00', '2026-01-10', '12:30', { cost: 500, distance: 5847, duration: 480 })),
            record(flight('2', 'JFK', 'AMS', '2026-09-10', '18:00', '2026-09-11', '07:30', { cost: 600, distance: 5847, duration: 450 })), // future
            record(flight('3', 'AMS', 'LHR', '2026-02-01', '08:00', '2026-02-01', '08:20', { cost: 200, distance: 370, customFields: [{ key: 'canceled', value: 'TRUE' }] })), // cancelled
            record(flight('4', 'CDG', 'FCO', '', '', '', '')), // undated
        ];

        const summary = computeFlightMetrics(items, now);
        expect(summary.counts.logged).toBe(4);
        expect(summary.counts.flown).toBe(1);
        expect(summary.counts.upcoming).toBe(1);
        expect(summary.counts.cancelled).toBe(1);
        expect(summary.counts.undated).toBe(1);
        // Cancelled flights excluded from flown distance & time; future flights in planned only
        expect(summary.flown.km).toBe(5847);
        expect(summary.planned.km).toBe(5847);
        // Cost excludes cancelled flight #3 and divides by costBearingCount (2), not logged count (4)
        expect(summary.costs.total).toBe(1100);
        expect(summary.costs.costBearingCount).toBe(2);
        expect(summary.costs.averagePerCostBearing).toBe(550);
    });

    it('deduplicates PNR fares via ticketCostGroupId and honors excludeFromAnalytics', () => {
        const trip = { ...tripOf('t-biz'), companions: [{ id: 'emp', name: 'Employer', role: 'Employer' as const, isPayerOnly: true, excludeFromAnalytics: true }] };
        const items = [
            record(flight('1', 'AMS', 'FRA', '2025-02-01', '08:00', '2025-02-01', '09:15', { cost: 900, ticketCostGroupId: 'pnr-xyz', distance: 365 })),
            record(flight('2', 'FRA', 'NRT', '2025-02-01', '12:00', '2025-02-02', '08:00', { cost: 900, ticketCostGroupId: 'pnr-xyz', distance: 9350 })),
            record(flight('3', 'LHR', 'JFK', '2025-05-01', '10:00', '2025-05-01', '13:00', { cost: 2200, paidBy: 'emp', distance: 5540 }), trip),
        ];

        const summary = computeFlightMetrics(items, now);
        expect(summary.costs.total).toBe(900);
        expect(summary.costs.costBearingCount).toBe(1);
        expect(summary.costs.excludedCount).toBe(1);
    });

    it('prefers verified flown track distance over great circle when plausible', () => {
        const t = flight('1', 'AMS', 'LHR', '2026-03-01', '09:00', '2026-03-01', '09:30', {
            track: [
                [4.76, 52.31],
                [3.50, 52.10],
                [2.20, 51.90],
                [1.00, 51.70],
                [-0.45, 51.47],
            ],
        });
        const summary = computeFlightMetrics([record(t, FX_TRIPS.unassigned)], now);
        expect(summary.flown.recordedTrackKmCount).toBe(1);
        expect(summary.flown.km).toBeGreaterThan(350);
    });

    it('computes comparable YTD year-over-year percentage without comparing partial year vs full year', () => {
        const items = [
            record(flight('1', 'AMS', 'JFK', '2025-02-01', '10:00', '2025-02-01', '12:00', { distance: 5000 })),
            record(flight('2', 'AMS', 'JFK', '2025-11-01', '10:00', '2025-11-01', '12:00', { distance: 5000 })), // after June cutoff
            record(flight('3', 'AMS', 'JFK', '2026-03-01', '10:00', '2026-03-01', '12:00', { distance: 5000 })),
        ];
        // As of 2026-06-15, YTD 2026 (1 flight) vs Jan-Jun 15 2025 (1 flight) = 0% instead of -50%
        expect(comparableYearChange(items, 'count', '2026', new Date('2026-06-15T12:00:00Z'))).toBe(0);
    });
});
