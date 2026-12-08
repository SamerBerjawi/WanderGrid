import { describe, expect, it } from 'vitest';
import type { User } from '../../types';
import { buildFlightChecklist, buildTravelDayTimeline } from '../../utils/flightPrep';
import { maskLoyaltyNumber, suggestProgramsForFlight, summarizeLoyaltyLedger } from '../../utils/loyalty';
import { flight, record, tripOf } from './helpers';

describe('PREP-01 & PREP-02 travel-day timeline and checklist', () => {
    const f = flight('pr1', 'AMS', 'JFK', '2026-12-09', '10:00', '2026-12-09', '13:00', {
        departureTimezone: 'Europe/Amsterdam',
        arrivalTimezone: 'America/New_York',
        departureTerminal: '2',
        departureGate: 'E5',
    });

    it('builds chronological estimated travel-day milestones + official entry checklist when international', () => {
        const steps = buildTravelDayTimeline(f, { international: true, checkedBag: true, groundTransitMinutes: 60 });
        expect(steps[0].id).toBe('leave-home');
        expect(steps[0].basis).toBe('estimate');
        expect(steps.some(s => s.id === 'departure' && s.localTime === '10:00')).toBe(true);

        const items = buildFlightChecklist(f, { international: true, hasInfantOrChild: true, travelingWithPet: true });
        expect(items.some(i => i.id === 'passport-entry' && i.externalUrl?.includes('iatatravelcentre'))).toBe(true);
        expect(items.some(i => i.id === 'family-seating')).toBe(true);
        expect(items.some(i => i.id === 'pet-compliance')).toBe(true);
    });
});

describe('LOY-01 loyalty masking, alliance crediting & ledger split', () => {
    it('masks frequent flyer numbers and suggests matching or alliance partner programs', () => {
        expect(maskLoyaltyNumber('1234567890')).toBe('••••••7890');
        expect(maskLoyaltyNumber('999')).toBe('999');

        const members: User[] = [{
            id: 'u1',
            name: 'Sam',
            loyalty: [
                { id: 'lp1', kind: 'airline', provider: 'LH', programme: 'Miles & More', number: '9920123456' },
            ],
        } as unknown as User];

        // Brussels Airlines (SN) belongs to Star Alliance on 2025-10-10 — matches LH Miles & More
        const r = record(flight('sn1', 'BRU', 'NRT', '2025-10-10', '13:00', '2025-10-11', '08:00', {
            provider: 'Brussels Airlines',
            providerCode: 'SN',
            passengers: ['u1'],
        }), tripOf('t1', 'Japan'));

        const suggestions = suggestProgramsForFlight(r, members);
        expect(suggestions).toHaveLength(1);
        expect(suggestions[0].matchType).toBe('alliance_partner');
        expect(suggestions[0].alliance).toBe('Star Alliance');
    });

    it('keeps confirmed vs estimated ledger balances distinct', () => {
        const summary = summarizeLoyaltyLedger([
            { id: '1', programId: 'lp1', date: '2025-10-11', kind: 'earn', pointsDelta: 5000, statusPointsDelta: 2500, basis: 'confirmed' },
            { id: '2', programId: 'lp1', date: '2026-12-09', kind: 'earn', pointsDelta: 1200, statusPointsDelta: 600, basis: 'estimated' },
            { id: '3', programId: 'lp1', date: '2025-11-01', kind: 'redeem', pointsDelta: 1000, basis: 'confirmed' },
        ]);
        expect(summary).toEqual({
            confirmedRedeemable: 4000,
            estimatedRedeemable: 1200,
            confirmedStatus: 2500,
            estimatedStatus: 600,
        });
    });
});
