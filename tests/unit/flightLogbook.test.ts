import { describe, expect, it } from 'vitest';
import {
    buildAircraftCatalog,
    buildAirlinePassport,
    buildAirportPassport,
    classifyAircraft,
    resolveHistoricalAlliance,
} from '../../utils/flightLogbook';
import { flight, independent, record, tripOf } from './helpers';

const NOW = Date.parse('2026-12-08T12:00:00Z');

describe('LOG-01 aircraft classification, airframes & coverage', () => {
    it('classifies manufacturer and body class accurately', () => {
        expect(classifyAircraft('Airbus A350-900')).toEqual({ manufacturer: 'Airbus', bodyClass: 'wide-body' });
        expect(classifyAircraft('Boeing 737-800')).toEqual({ manufacturer: 'Boeing', bodyClass: 'narrow-body' });
        expect(classifyAircraft('Embraer E190')).toEqual({ manufacturer: 'Embraer', bodyClass: 'regional' });
        expect(classifyAircraft('Dash 8 Q400')).toEqual({ manufacturer: 'Bombardier / De Havilland', bodyClass: 'regional' });
    });

    it('tracks unique airframes without fabricating historic tails and reports accurate coverage counts', () => {
        const records = [
            record(flight('a1', 'BRU', 'NRT', '2025-10-10', '13:00', '2025-10-11', '08:00', {
                vehicleModel: 'Airbus A350-900',
                tailNumber: 'oo-sfa',
                provider: 'Brussels Airlines',
                actualArrivalTime: '08:05',
            })),
            record(flight('a2', 'NRT', 'BRU', '2025-10-20', '10:00', '2025-10-20', '16:00', {
                vehicleModel: 'Airbus A350-900',
                provider: 'Brussels Airlines',
            })),
            record(flight('a3', 'AMS', 'LHR', '2025-11-01', '09:00', '2025-11-01', '09:30', {
                provider: 'KLM',
            })),
        ];

        const cat = buildAircraftCatalog(records, NOW);
        expect(cat.coverage).toEqual({ completedTotal: 3, withAircraftType: 2, withTailNumber: 1 });
        expect(cat.models).toHaveLength(1);
        expect(cat.models[0].tails).toEqual(['OO-SFA']);
        expect(cat.airframes).toHaveLength(1);
        expect(cat.airframes[0].registration).toBe('OO-SFA');
        expect(cat.airframes[0].completedCount).toBe(1);
    });
});

describe('LOG-02 airline passport & effective-date historical alliances', () => {
    it('resolves SK Star Alliance before Sept 2024 and SkyTeam afterwards', () => {
        expect(resolveHistoricalAlliance('SK', '2023-05-10')).toBe('Star Alliance');
        expect(resolveHistoricalAlliance('SK', '2024-08-31')).toBe('Star Alliance');
        expect(resolveHistoricalAlliance('SK', '2024-09-01')).toBe('SkyTeam');
        expect(resolveHistoricalAlliance('QR', '2010-01-01')).toBeNull();
        expect(resolveHistoricalAlliance('QR', '2015-01-01')).toBe('Oneworld');
    });

    it('computes airline stats and punctuality strictly from legs with actual arrivals', () => {
        const records = [
            record(flight('k1', 'AMS', 'LHR', '2025-05-01', '08:00', '2025-05-01', '08:30', {
                provider: 'KLM', identifier: 'KL1001', actualArrivalTime: '08:35', cost: 220,
            })),
            record(flight('k2', 'LHR', 'AMS', '2025-05-04', '10:00', '2025-05-04', '12:20', {
                provider: 'KLM', identifier: 'KL1002', actualArrivalTime: '13:00', cost: 180,
            })),
            record(flight('k3', 'AMS', 'CDG', '2025-06-01', '09:00', '2025-06-01', '10:20', {
                provider: 'KLM', identifier: 'KL1227', // no actual arrival
            })),
        ];

        const passport = buildAirlinePassport(records, NOW);
        expect(passport).toHaveLength(1);
        expect(passport[0].alliances).toEqual(['SkyTeam']);
        expect(passport[0].punctualitySampleSize).toBe(2);
        expect(passport[0].onTimePct).toBe(50);
        expect(passport[0].totalCost).toBe(400);
    });
});

describe('LOG-03 airport passport stay vs transit distinction', () => {
    it('distinguishes intermediate layovers from destination stays', () => {
        const trip = tripOf('t-trip', 'Italy via LHR');
        const records = [
            record(flight('j1', 'New York (JFK)', 'London (LHR)', '2025-07-10', '20:00', '2025-07-11', '08:00', {
                departureTimezone: 'America/New_York', arrivalTimezone: 'Europe/London',
            }), trip),
            record(flight('j2', 'London (LHR)', 'Rome (FCO)', '2025-07-11', '10:30', '2025-07-11', '14:00', {
                departureTimezone: 'Europe/London', arrivalTimezone: 'Europe/Rome',
            }), trip),
        ];

        const airports = buildAirportPassport(records, NOW);
        const lhr = airports.find(a => a.code === 'LHR');
        const fco = airports.find(a => a.code === 'FCO');
        const jfk = airports.find(a => a.code === 'JFK');

        expect(lhr).toBeDefined();
        expect(lhr?.transitOnly).toBe(true);
        expect(lhr?.transitCount).toBe(1);
        expect(fco?.transitOnly).toBe(false);
        expect(jfk?.transitOnly).toBe(false);
    });
});
