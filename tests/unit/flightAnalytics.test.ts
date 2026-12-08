import { describe, expect, it } from 'vitest';
import type { Trip, User } from '../../types';
import {
    buildRecapExportPayload,
    computeAdvancedBreakdowns,
    computeAviationRecap,
    computeMemberProfiles,
    computePunctualityAnalytics,
    filterByAnalyticsHorizon,
    uniquePhysicalFlightCount,
} from '../../utils/flightAnalytics';
import { flight, record, tripOf } from './helpers';

const NOW = Date.parse('2026-12-08T12:00:00Z');

describe('ANA-01 & ANA-02 horizon scoping & unique physical flights', () => {
    it('isolates completed, upcoming, planned, and disruption horizons cleanly', () => {
        const done = record(flight('d1', 'BRU', 'LHR', '2025-05-01', '08:00', '2025-05-01', '08:20'));
        const upcoming = record(flight('u1', 'BRU', 'NRT', '2027-03-10', '13:00', '2027-03-11', '09:00', { bookingStatus: 'booked' }));
        const planned = record(flight('p1', 'AMS', 'SIN', '2027-06-01', '11:00', '2027-06-02', '06:00', { bookingStatus: 'planned' }));
        const cancelled = record(flight('c1', 'CDG', 'FCO', '2025-08-01', '09:00', '2025-08-01', '11:00', { operationalStatus: 'cancelled' }));

        const all = [done, upcoming, planned, cancelled];
        expect(filterByAnalyticsHorizon(all, 'completed', NOW).map(r => r.flight.id)).toEqual(['d1']);
        expect(filterByAnalyticsHorizon(all, 'upcoming', NOW).map(r => r.flight.id)).toEqual(['u1']);
        expect(filterByAnalyticsHorizon(all, 'planned', NOW).map(r => r.flight.id)).toEqual(['p1']);
        expect(filterByAnalyticsHorizon(all, 'disruptions', NOW).map(r => r.flight.id)).toEqual(['c1']);
    });

    it('deduplicates shared physical flights across passenger segments', () => {
        const legA = record(flight('s1', 'AMS', 'JFK', '2025-09-01', '10:00', '2025-09-01', '12:30', { flightInstanceId: 'KL641|AMS|JFK|2025-09-01|1000', passengers: ['u1'] }));
        const legB = record(flight('s2', 'AMS', 'JFK', '2025-09-01', '10:00', '2025-09-01', '12:30', { flightInstanceId: 'KL641|AMS|JFK|2025-09-01|1000', passengers: ['u2'] }));

        expect(uniquePhysicalFlightCount([legA, legB])).toBe(1);
        const adv = computeAdvancedBreakdowns([legA, legB], NOW);
        expect(adv.segmentCount).toBe(2);
        expect(adv.uniquePhysicalFlights).toBe(1);
    });
});

describe('ANA-03 punctuality boundaries & unverified exclusion', () => {
    it('classifies delay boundary buckets accurately and never treats missing-actual or estimated-only as on-time', () => {
        const records = [
            record(flight('b-early', 'AMS', 'LHR', '2025-01-10', '08:00', '2025-01-10', '08:30', { actualArrivalTime: '08:25' })), // -5m -> early
            record(flight('b-ontime', 'AMS', 'LHR', '2025-01-11', '08:00', '2025-01-11', '08:30', { actualArrivalTime: '08:44' })), // +14m -> onTime
            record(flight('b-minor15', 'AMS', 'LHR', '2025-01-12', '08:00', '2025-01-12', '08:30', { actualArrivalTime: '08:45' })), // +15m -> minor
            record(flight('b-major60', 'AMS', 'LHR', '2025-01-13', '08:00', '2025-01-13', '08:30', { actualArrivalTime: '09:30' })), // +60m -> major
            record(flight('b-severe180', 'AMS', 'LHR', '2025-01-14', '08:00', '2025-01-14', '08:30', { actualArrivalTime: '11:30' })), // +180m -> severe
            record(flight('b-est-only', 'AMS', 'LHR', '2025-01-15', '08:00', '2025-01-15', '08:30', { estimatedArrivalTime: '08:30' })), // unverified
            record(flight('b-missing', 'AMS', 'LHR', '2025-01-16', '08:00', '2025-01-16', '08:30')), // unverified
            record(flight('b-cancel', 'AMS', 'LHR', '2025-01-17', '08:00', '2025-01-17', '08:30', { operationalStatus: 'cancelled' })),
        ];

        const rep = computePunctualityAnalytics(records, 15, NOW);
        expect(rep.sampleSize).toBe(5);
        expect(rep.unverifiedCount).toBe(2);
        expect(rep.cancelledCount).toBe(1);
        expect(rep.buckets).toEqual({ early: 1, onTime: 1, minor: 1, major: 1, severe: 1 });
        expect(rep.onTimePct).toBe(40); // 2/5 verified flights < 15m
    });
});

describe('ANA-04 & ANA-05 member profiles & Year-in-Review recap', () => {
    it('computes per-member totals excluding payer-only companions and builds exportable recap', () => {
        const users: User[] = [{ id: 'u1', name: 'Alex' } as User];
        const trip: Trip = {
            ...tripOf('t-fam', 'Family Trip'),
            participants: ['u1'],
            companions: [
                { id: 'c-child', name: 'Maya', role: 'Family' },
                { id: 'c-payer', name: 'Corp Payer', role: 'Employer', isPayerOnly: true },
            ],
        };

        const r1 = record(flight('m1', 'BRU', 'JFK', '2025-04-10', '10:00', '2025-04-10', '13:00', { passengers: ['u1', 'c-child'] }), trip);
        const r2 = record(flight('m2', 'BRU', 'CDG', '2025-08-01', '09:00', '2025-08-01', '10:00', { passengers: ['u1'], actualArrivalTime: '10:02' }), trip);

        const profiles = computeMemberProfiles([r1, r2], users, NOW);
        expect(profiles.map(p => p.id)).toEqual(['u1', 'c-child']);
        expect(profiles[0]).toMatchObject({ completedCount: 2, soloCount: 1, togetherCount: 1, firstFlightDate: '2025-04-10' });
        expect(profiles[1]).toMatchObject({ name: 'Maya', isCompanion: true, completedCount: 1 });

        const recap = computeAviationRecap([r1, r2], '2025', NOW);
        expect(recap.completedFlights).toBe(2);
        expect(recap.achievements.some(a => a.id === 'first-flight' && a.unlocked)).toBe(true);
        const csv = buildRecapExportPayload(recap, 'csv');
        expect(csv).toContain('Methodology');
    });
});
