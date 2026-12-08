'use strict';

const { test, describe, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { clearUpstreamCache } = require('../upstream.js');
const { resetBreakers } = require('../flightLookup.js');
const { createPolicyEngine } = require('../aviationProviders.js');
const { candidateToObservation, mergeFlightObservations, resolveFlightWithPolicy } = require('../aviationResolver.js');

describe('candidateToObservation separation & zero preservation (DATA-03)', () => {
    test('keeps estimated and actual strictly separated and never writes estimated into actual', () => {
        const obs = candidateToObservation({
            source: 'aerodatabox',
            confidence: 'schedule',
            status: 'active',
            flightIata: 'KL641',
            flightInstanceId: 'KL641|AMS|JFK|2026-12-08|1320',
            departure: {
                iata: 'AMS',
                scheduledLocal: '2026-12-08T13:20',
                scheduledUtc: '2026-12-08T12:20:00Z',
                actualLocal: '2026-12-08T13:34',
                actualUtc: '2026-12-08T12:34:00Z',
                terminal: '2',
                gate: 'E4',
                timezone: 'Europe/Amsterdam',
            },
            arrival: {
                iata: 'JFK',
                scheduledLocal: '2026-12-08T15:50',
                scheduledUtc: '2026-12-08T20:50:00Z',
                estimatedLocal: '2026-12-08T16:12',
                estimatedUtc: '2026-12-08T21:12:00Z',
                actualLocal: null,
                actualUtc: null,
                terminal: '4',
                baggage: '5',
            },
            aircraft: { model: 'Boeing 787-10', registration: 'PH-BKA' },
        });

        assert.equal(obs.fields.actualDepartureTime, '13:34');
        assert.equal(obs.fields.estimatedArrivalTime, '16:12');
        assert.equal(obs.fields.actualArrivalTime, undefined);
        assert.equal(obs.fields.actualArrivalUtc, undefined);
        assert.equal(obs.fields.tailNumber, 'PH-BKA');
    });
});

describe('mergeFlightObservations protection invariants (DATA-03)', () => {
    test('never overwrites user-locked fields or private user fields, and records conflicts cleanly', () => {
        const existing = {
            id: 'f1',
            mode: 'Flight',
            origin: 'AMS',
            destination: 'JFK',
            departureGate: 'D12',
            vehicleModel: 'Boeing 777-200ER',
            tailNumber: 'PH-BQA',
            seatNumber: '12A',
            confirmationCode: 'PNR123',
            cost: 890,
            tags: ['work'],
            fieldProvenance: {
                departureGate: { source: 'Manual', confidence: 'user_confirmed', locked: true },
                tailNumber: { source: 'Manual', confidence: 'user_confirmed', locked: false },
            },
        };

        const obs = {
            source: 'aerodatabox',
            sourceRecordId: 'KL641|AMS|JFK|2026-12-08|1320',
            confidence: 'provider_reported',
            observedAt: '2026-12-08T12:00:00Z',
            fetchedAt: '2026-12-08T12:01:00Z',
            fields: {
                departureGate: 'E8',
                arrivalGate: 'B22',
                tailNumber: 'PH-BKB',
                seatNumber: '99Z',
                confirmationCode: 'HACK',
                cost: 99999,
            },
        };

        const res = mergeFlightObservations(existing, obs);
        // Locked gate untouched
        assert.equal(res.flight.departureGate, 'D12');
        assert.deepEqual(res.skippedLocked, ['departureGate']);
        // Private user fields untouched
        assert.equal(res.flight.seatNumber, '12A');
        assert.equal(res.flight.confirmationCode, 'PNR123');
        assert.equal(res.flight.cost, 890);
        assert.deepEqual(res.skippedPrivate.sort(), ['confirmationCode', 'cost', 'seatNumber']);
        // Empty operational field populated with full provenance
        assert.equal(res.flight.arrivalGate, 'B22');
        assert.equal(res.flight.fieldProvenance.arrivalGate.source, 'aerodatabox');
        // User-confirmed tail not silently clobbered — conflict recorded instead
        assert.equal(res.flight.tailNumber, 'PH-BQA');
        assert.equal(res.conflicts.length, 1);
        assert.equal(res.conflicts[0].field, 'tailNumber');
        assert.equal(res.conflicts[0].proposedValue, 'PH-BKB');
    });
});

describe('resolveFlightWithPolicy single-flight dedup & policy gating', () => {
    beforeEach(() => { clearUpstreamCache(); resetBreakers(); });

    test('skips the route fallback when ADSBdb is disabled', async () => {
        let calls = 0;
        const result = await resolveFlightWithPolicy('SN501', '2027-05-01', {
            settings: { aviationPolicy: { providers: { adsbdb: { enabled: false } } } },
            fetchImpl: async () => { calls++; throw new Error('Unexpected upstream fetch'); },
        });
        assert.equal(result.policy.adsbdb, 'disabled');
        assert.deepEqual(result.candidates, []);
        assert.equal(calls, 0);
    });

    test('coalesces concurrent identical lookups into one upstream fetch and tracks quota usage', async () => {
        let calls = 0;
        const fetchImpl = async () => {
            calls++;
            await new Promise(r => setTimeout(r, 15));
            return {
                ok: true,
                status: 200,
                headers: new Headers({ 'content-type': 'application/json' }),
                text: async () => JSON.stringify({
                    response: {
                        flightroute: {
                            callsign_iata: 'SN501',
                            airline: { name: 'Brussels Airlines', iata: 'SN', icao: 'BEL' },
                            origin: { iata_code: 'BRU', name: 'Brussels' },
                            destination: { iata_code: 'JFK', name: 'New York JFK' },
                        },
                    },
                }),
            };
        };

        const policyEngine = createPolicyEngine();
        const [a, b] = await Promise.all([
            resolveFlightWithPolicy('SN501', '2027-05-01', { policyEngine, fetchImpl, now: Date.parse('2026-12-08T10:00:00Z') }),
            resolveFlightWithPolicy('SN 501', '2027-05-01', { policyEngine, fetchImpl, now: Date.parse('2026-12-08T10:00:00Z') }),
        ]);

        assert.equal(calls, 1);
        assert.equal(a.candidates[0].departure.iata, 'BRU');
        assert.equal(b.candidates[0].arrival.iata, 'JFK');
        assert.equal(a.policy.flightstats_legacy, 'disabled');
        const usage = await policyEngine.getUsage('adsbdb', Date.parse('2026-12-08T10:00:00Z'));
        assert.equal(usage.dayCalls, 1);
    });
});
