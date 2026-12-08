'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const {
    computeNextCheckIntervalMs,
    diffSnapshotToEvents,
    runMonitorCycle,
    POST_ARRIVAL_MAX_WINDOW_MS,
} = require('../flightMonitor.js');

describe('computeNextCheckIntervalMs adaptive cadence (DATA-06)', () => {
    const now = Date.parse('2026-12-08T12:00:00Z');

    test('skips proposed/unbooked unless opted in, and stops when landed with actual arrival', () => {
        assert.equal(computeNextCheckIntervalMs({
            mode: 'Flight', bookingStatus: 'proposed', departureDate: '2026-12-08', departureTime: '14:00',
        }, now), null);

        assert.ok(computeNextCheckIntervalMs({
            mode: 'Flight', bookingStatus: 'proposed', monitorOptIn: true, departureDate: '2026-12-08', departureTime: '14:00',
        }, now) > 0);

        assert.equal(computeNextCheckIntervalMs({
            mode: 'Flight', operationalStatus: 'landed', actualArrivalUtc: '2026-12-08T11:30:00Z', departureDate: '2026-12-08',
        }, now), null);
    });

    test('accelerates cadence as departure nears and backs off post-arrival until terminal cap', () => {
        const far = computeNextCheckIntervalMs({ mode: 'Flight', scheduledDepartureUtc: '2027-01-20T12:00:00Z' }, now);
        const day = computeNextCheckIntervalMs({ mode: 'Flight', scheduledDepartureUtc: '2026-12-10T12:00:00Z' }, now);
        const close = computeNextCheckIntervalMs({ mode: 'Flight', scheduledDepartureUtc: '2026-12-08T13:30:00Z', scheduledArrivalUtc: '2026-12-08T16:00:00Z' }, now);
        const postMissing = computeNextCheckIntervalMs({ mode: 'Flight', scheduledDepartureUtc: '2026-12-08T08:00:00Z', scheduledArrivalUtc: '2026-12-08T11:30:00Z' }, now);
        const pastCap = computeNextCheckIntervalMs({ mode: 'Flight', scheduledDepartureUtc: '2026-12-05T08:00:00Z', scheduledArrivalUtc: new Date(now - POST_ARRIVAL_MAX_WINDOW_MS - 60_000).toISOString() }, now);

        assert.ok(far > day && day > close);
        assert.equal(close, 5 * 60_000);
        assert.equal(postMissing, 20 * 60_000);
        assert.equal(pastCap, null);
    });
});

describe('diffSnapshotToEvents versioning & privacy (DATA-06 / LIVE-01)', () => {
    const base = {
        status: 'scheduled', depDelay: 0, arrDelay: 0, depTerminal: '1', depGate: 'A1', arrTerminal: '2', arrGate: 'B4', baggage: '', aircraftModel: 'A320', tailNumber: 'OO-SNA', hasActualIn: false,
    };

    test('never invents transitions on first observation, and distinguishes A -> B -> A transitions', () => {
        assert.deepEqual(diffSnapshotToEvents(null, base, { instanceId: 'SN1|BRU|LHR', flightNumber: 'SN1', seq: 1 }), []);

        const stepB = { ...base, depGate: 'B12', arrDelay: 25 };
        const ev1 = diffSnapshotToEvents(base, stepB, { instanceId: 'SN1|BRU|LHR', flightNumber: 'SN1', seq: 100 });
        assert.equal(ev1.length, 2);
        assert.equal(ev1[0].eventType, 'delay');
        assert.equal(ev1[1].eventType, 'gate');

        const stepBackA = { ...stepB, depGate: 'A1', arrDelay: 0 };
        const ev2 = diffSnapshotToEvents(stepB, stepBackA, { instanceId: 'SN1|BRU|LHR', flightNumber: 'SN1', seq: 200 });
        assert.equal(ev2.length, 2);
        assert.equal(ev2[0].eventType, 'on-time');
        assert.equal(ev2[1].eventType, 'gate');
        assert.notEqual(ev1[1].occurrenceKey, ev2[1].occurrenceKey);

        for (const e of [...ev1, ...ev2]) {
            const txt = `${e.title} ${e.detail}`;
            assert.ok(!/PNR|seat|loyalty/i.test(txt));
        }
    });
});

describe('runMonitorCycle with multi-worker lease locking & post-flight completion (DATA-06)', () => {
    function createMockPool() {
        const monitors = new Map();
        const flights = new Map();
        const trips = new Map();
        const events = [];
        const lockedIds = new Set();

        return {
            monitors,
            flights,
            trips,
            events,
            async connect() {
                const heldByClient = [];
                return {
                    async query(sql, params) {
                        if (sql === 'BEGIN') return { rows: [] };
                        if (sql === 'COMMIT' || sql === 'ROLLBACK') {
                            for (const id of heldByClient) lockedIds.delete(id);
                            heldByClient.length = 0;
                            return { rows: [] };
                        }
                        if (sql.includes('FROM flight_monitors') && sql.includes('FOR UPDATE SKIP LOCKED')) {
                            const [isoNow, limit, instanceId] = params;
                            const due = [];
                            for (const m of monitors.values()) {
                                if (lockedIds.has(m.instance_id)) continue;
                                const eligible = instanceId
                                    ? m.instance_id === instanceId
                                    : m.status === 'active' && !m.paused && (!m.next_check_at || m.next_check_at <= isoNow);
                                if (eligible && (!m.lease_until || m.lease_until <= isoNow)) {
                                    lockedIds.add(m.instance_id);
                                    heldByClient.push(m.instance_id);
                                    due.push({ ...m });
                                }
                            }
                            return { rows: due.slice(0, limit) };
                        }
                        if (sql.includes('UPDATE flight_monitors') && sql.includes('SET lease_until')) {
                            const [leaseUntil, owner, updatedAt, ids] = params;
                            for (const id of ids) {
                                const m = monitors.get(id);
                                if (m) { m.lease_until = leaseUntil; m.lease_owner = owner; m.updated_at = updatedAt; }
                            }
                            return { rows: [] };
                        }
                        return { rows: [] };
                    },
                    release() {},
                };
            },
            async query(sql, params) {
                if (sql.startsWith('SELECT id, data FROM flights')) {
                    const f = flights.get(params[0]);
                    return { rows: f ? [{ id: params[0], data: f }] : [] };
                }
                if (sql.startsWith('UPDATE flights SET data')) {
                    flights.set(params[1], JSON.parse(params[0]));
                    return { rows: [] };
                }
                if (sql.startsWith('INSERT INTO flight_events')) {
                    events.push({ id: params[0], instance_id: params[1], user_id: params[4], event_type: params[5], title: params[7] });
                    return { rows: [] };
                }
                if (sql.startsWith('UPDATE flight_monitors') && sql.includes('SET status =')) {
                    const m = monitors.get(params[5]);
                    if (m) {
                        m.status = params[0];
                        m.next_check_at = params[1];
                        m.last_checked_at = params[2];
                        m.last_success_at = params[2];
                        m.lease_until = null;
                        m.lease_owner = null;
                        m.last_provider = params[3];
                        m.last_snapshot = JSON.parse(params[4]);
                    }
                    return { rows: [] };
                }
                return { rows: [] };
            },
        };
    }

    test('a manual check polls only its target and respects an existing lease without resuming polling', async () => {
        const pool = createMockPool();
        const now = Date.parse('2026-12-08T10:00:00Z');
        pool.monitors.set('other', { instance_id: 'other', flight_number: 'KL200', status: 'active' });
        pool.monitors.set('target', {
            instance_id: 'target', flight_number: 'KL100', status: 'active', paused: true,
            lease_until: new Date(now + 60_000).toISOString(),
        });
        const lookups = [];
        const resolver = async number => {
            lookups.push(number);
            return { candidates: [] };
        };
        const options = { pool, resolver, now, limit: 1, instanceId: 'target' };
        assert.equal((await runMonitorCycle(options)).checked, 0);
        pool.monitors.get('target').lease_until = null;
        assert.equal((await runMonitorCycle(options)).checked, 1);
        assert.deepEqual(lookups, ['KL100']);
        assert.equal(pool.monitors.get('target').paused, true);
    });

    test('completes post-flight reconciliation while browser closed & prevents multi-worker double-poll', async () => {
        const pool = createMockPool();
        const instanceId = 'KL100|AMS|LHR|2026-12-08|0900';
        pool.flights.set('f1', {
            id: 'f1',
            mode: 'Flight',
            identifier: 'KL100',
            origin: 'AMS',
            destination: 'LHR',
            departureDate: '2026-12-08',
            departureTime: '09:00',
            confirmationCode: 'KEEPME',
            seatNumber: '4F',
            fieldProvenance: { departureGate: { source: 'Manual', confidence: 'user_confirmed', locked: true } },
            departureGate: 'D99',
        });
        pool.monitors.set(instanceId, {
            instance_id: instanceId,
            flight_number: 'KL100',
            departure_date: '2026-12-08',
            origin: 'AMS',
            destination: 'LHR',
            status: 'active',
            priority: 100,
            paused: false,
            next_check_at: '2026-12-08T10:00:00.000Z',
            lease_until: null,
            last_snapshot: { status: 'active', depDelay: 0, arrDelay: 0, depGate: 'D1', arrGate: '', baggage: '', depTerminal: '', arrTerminal: '', aircraftModel: '', tailNumber: '', hasActualIn: false },
            subscriber_refs: [{ flightId: 'f1', tripId: 'unassigned', userIds: ['u-alex'] }],
        });

        let providerCalls = 0;
        const mockResolver = async () => {
            providerCalls++;
            return {
                ok: true,
                candidates: [{
                    source: 'aerodatabox',
                    confidence: 'schedule',
                    status: 'cancelled',
                    flightInstanceId: 'KL100|AMS|LHR|2026-12-07|0900',
                    departure: { iata: 'AMS', scheduledLocal: '2026-12-07T09:00' },
                    arrival: { iata: 'LHR' },
                }, {
                    source: 'aerodatabox',
                    confidence: 'schedule',
                    status: 'landed',
                    flightIata: 'KL100',
                    flightInstanceId: instanceId,
                    departure: { iata: 'AMS', scheduledUtc: '2026-12-08T08:00:00Z', actualLocal: '2026-12-08T09:05', actualUtc: '2026-12-08T08:05:00Z', gate: 'D2', delay: 5 },
                    arrival: { iata: 'LHR', scheduledUtc: '2026-12-08T08:25:00Z', actualLocal: '2026-12-08T08:30', actualUtc: '2026-12-08T08:30:00Z', baggage: '6', delay: 5 },
                    aircraft: { model: 'Boeing 737-800', registration: 'PH-BXA' },
                }],
            };
        };

        const now = Date.parse('2026-12-08T10:05:00Z');
        const { withNextVersion } = require('../records.js')({ pool });
        const withTransaction = fn => fn({
            query(sql, params) {
                if (/^SELECT id, data FROM flights/.test(sql)) assert.match(sql, /FOR UPDATE/);
                return pool.query(sql, params);
            },
        });
        const [r1, r2] = await Promise.all([
            runMonitorCycle({ pool, withTransaction, withNextVersion, workerId: 'worker-a', now, resolver: mockResolver }),
            runMonitorCycle({ pool, withTransaction, withNextVersion, workerId: 'worker-b', now, resolver: mockResolver }),
        ]);

        assert.equal(pool.flights.get('f1').version, 1);
        assert.equal(providerCalls, 1);
        assert.equal(r1.checked + r2.checked, 1);
        assert.equal(pool.monitors.get(instanceId).status, 'completed');

        const updatedFlight = pool.flights.get('f1');
        assert.equal(updatedFlight.actualArrivalTime, '08:30');
        assert.equal(updatedFlight.arrivalBaggage ?? updatedFlight.baggageClaim, '6');
        assert.equal(updatedFlight.tailNumber, 'PH-BXA');
        // Locked & private fields untouched
        assert.equal(updatedFlight.departureGate, 'D99');
        assert.equal(updatedFlight.confirmationCode, 'KEEPME');
        assert.equal(updatedFlight.seatNumber, '4F');
        // Durable events persisted for subscriber
        assert.ok(pool.events.some(e => e.user_id === 'u-alex' && e.event_type === 'status'));
        assert.ok(pool.events.some(e => e.user_id === 'u-alex' && e.event_type === 'baggage'));
    });
});
