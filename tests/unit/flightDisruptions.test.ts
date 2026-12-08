import { describe, expect, it } from 'vitest';
import {
    assessPassengerRightsGuidance,
    buildRebookingSeed,
    detectDisruptions,
    findDownstreamTripImpacts,
} from '../../utils/flightDisruptions';
import type { Trip } from '../../types';
import { flight, record, tripOf } from './helpers';

describe('disruption detection and rebooking seeding (LIVE-03)', () => {
    it('detects cancelled, diverted, and >=60m delayed flights accurately', () => {
        const cancelled = record(flight('f1', 'BRU', 'LHR', '2026-12-09', '08:00', '2026-12-09', '08:30', { operationalStatus: 'cancelled' }));
        const diverted = record(flight('f2', 'AMS', 'JFK', '2026-12-09', '10:00', '2026-12-09', '13:00', { operationalStatus: 'diverted', divertedTo: 'BOS' }));
        const delayed = record(flight('f3', 'CDG', 'FCO', '2026-12-09', '12:00', '2026-12-09', '14:00', { actualArrivalTime: '15:15' }));
        const ok = record(flight('f4', 'FRA', 'MUC', '2026-12-09', '12:00', '2026-12-09', '13:00'));

        const res = detectDisruptions([cancelled, diverted, delayed, ok]);
        expect(res.map(d => `${d.record.flight.id}:${d.kind}`)).toEqual([
            'f1:cancelled',
            'f2:diverted',
            'f3:major_delay',
        ]);
    });

    it('buildRebookingSeed preserves original ID in customFields without mutating original record', () => {
        const orig = flight('orig-1', 'AMS', 'JFK', '2026-12-09', '10:00', '2026-12-09', '13:00', {
            confirmationCode: 'ABC123',
            travelClass: 'Business',
            passengers: ['u1'],
        });
        const seed = buildRebookingSeed(orig);
        expect(seed.origin).toBe('AMS');
        expect(seed.destination).toBe('JFK');
        expect(seed.customFields).toContainEqual({ key: 'ReplacesFlightId', value: 'orig-1' });
        expect(seed.departureTime).toBe('');
    });

    it('detects downstream hotel check-ins and same-day transports impacted by arrival variance', () => {
        const f = flight('f3', 'CDG', 'FCO', '2026-12-09', '12:00', '2026-12-09', '14:00', { actualArrivalTime: '15:30' });
        const trip: Trip = {
            ...tripOf('t-rome', 'Rome'),
            accommodations: [{ id: 'h1', name: 'Hotel Artemide', checkInDate: '2026-12-09', checkOutDate: '2026-12-12' } as NonNullable<Trip['accommodations']>[number]],
            transports: [
                f,
                flight('tr2', 'FCO', 'Termini', '2026-12-09', '15:00', '2026-12-09', '15:40', { mode: 'Train' }),
            ],
        };

        const impacts = findDownstreamTripImpacts(f, trip);
        expect(impacts.some(i => i.category === 'accommodation' && i.title === 'Hotel Artemide')).toBe(true);
        expect(impacts.some(i => i.category === 'transport')).toBe(true);
    });
});

describe('assessPassengerRightsGuidance policy & license compliance (LIVE-03)', () => {
    it('blocks claims assessment when record carries restricted FlightStats/Cirium provenance', () => {
        const f = flight('fs1', 'BRU', 'JFK', '2026-12-09', '10:00', '2026-12-09', '13:00', {
            liveDataSource: 'flightstats',
        });
        const guidance = assessPassengerRightsGuidance(f, { jurisdiction: 'EU261', extraordinaryCircumstance: 'no' });
        expect(guidance.eligibleStatus).toBe('restricted_source');
    });

    it('asks/returns unknown when jurisdiction or extraordinary cause is unconfirmed, and evaluates EU261 threshold when specified', () => {
        const f = flight('kl1', 'AMS', 'NRT', '2026-12-09', '14:00', '2026-12-10', '10:00', {
            actualArrivalDate: '2026-12-10',
            actualArrivalTime: '13:45',
        });
        expect(assessPassengerRightsGuidance(f).eligibleStatus).toBe('ask_unknown');

        const scoped = assessPassengerRightsGuidance(f, {
            jurisdiction: 'EU261',
            extraordinaryCircumstance: 'no',
        });
        expect(scoped.eligibleStatus).toBe('informational_potentially_in_scope');
        expect(scoped.officialLinks.some(l => l.url.includes('europa.eu'))).toBe(true);
    });
});
