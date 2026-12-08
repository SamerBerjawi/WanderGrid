import { describe, expect, it } from 'vitest';
import { applyEnrichmentToTransport, diagnosticsToCsv, reconcileIncomingFlights } from '../../utils/flightReconcile';
import { FX_TRIPS } from '../fixtures/flightsFixtures';
import { flight, independent, record } from './helpers';

describe('import reconciliation engine (FLT-10)', () => {
    it('classifies new, intra-batch duplicate, existing duplicate, enrichment, conflict, and invalid rows', () => {
        const existing = [
            record(flight('ex-1', 'BEY', 'BRU', '2026-10-24', '07:05', '2026-10-24', '10:35', { identifier: 'ME215', seatNumber: '' }), independent),
            record(flight('ex-2', 'AMS', 'JFK', '2026-11-01', '10:30', '2026-11-01', '12:45', { identifier: 'KL641', departureGate: 'E4', passengers: ['u-sam'] }), FX_TRIPS.familyHoliday),
        ];

        const incoming = [
            flight('in-1', 'BEY', 'BRU', '2026-10-24', '07:05', '2026-10-24', '10:35', { identifier: 'ME215', seatNumber: '14A' }), // enriches ex-1 seatNumber
            flight('in-2', 'CDG', 'HND', '2026-12-01', '13:00', '2026-12-02', '09:00', { identifier: 'AF274' }), // new
            flight('in-3', 'CDG', 'HND', '2026-12-01', '13:00', '2026-12-02', '09:00', { identifier: 'AF274' }), // intra-batch duplicate of in-2
            flight('in-4', 'AMS', 'JFK', '2026-11-01', '10:30', '2026-11-01', '12:45', { identifier: 'KL641', departureGate: 'F9', passengers: ['u-sam'] }), // conflicts gate
            flight('in-5', 'AMS', 'JFK', '2026-11-01', '10:30', '2026-11-01', '12:45', { identifier: 'KL641', passengers: ['u-maya'] }), // separate passenger -> new!
            flight('in-6', '', 'JFK', 'invalid-date', '', '', ''), // invalid
        ];

        const res = reconcileIncomingFlights(incoming, existing);
        expect(res.rows.map(r => r.classification)).toEqual([
            'enrichment',
            'new',
            'exact_duplicate',
            'conflict',
            'new',
            'invalid',
        ]);
        expect(res.counts).toEqual({
            new: 2,
            exact_duplicate: 1,
            possible_duplicate: 0,
            enrichment: 1,
            conflict: 1,
            invalid: 1,
        });

        const enriched = applyEnrichmentToTransport(existing[0].flight, res.rows[0].enrichmentFields);
        expect(enriched.seatNumber).toBe('14A');
    });

    it('neutralizes spreadsheet formula characters in diagnostics CSV export', () => {
        const malicious = flight('bad-1', 'AMS', 'JFK', '2026-01-01', '10:00', '2026-01-01', '12:00', { identifier: '=CMD("evil")' });
        const summary = reconcileIncomingFlights([malicious], []);
        const csv = diagnosticsToCsv(summary.rows);
        expect(csv).toContain(`"'=CMD(""evil"")"`);
    });
});
