'use strict';

/**
 * Durable PostgreSQL-Backed Flight Monitoring & Post-Flight Reconciliation Worker (DATA-06, FLT-13).
 *
 * Schedules checks per canonical physical flight instance rather than per browser tab or passenger,
 * uses atomic PostgreSQL lease claims (`FOR UPDATE SKIP LOCKED`), applies adaptive polling cadences,
 * merges verified operational fields with lock/private-field guards, emits occurrence-versioned
 * change events (`A -> B -> A` stays distinct, first observation never invents changes, PNR redacted),
 * and completes/archives flights cleanly only when final actuals arrive or a bounded post-arrival
 * terminal window expires.
 */

const crypto = require('crypto');
const { parseFlightNumber } = require('./flightLookup.js');
const { candidateToObservation, mergeFlightObservations, resolveFlightWithPolicy } = require('./aviationResolver.js');

const LEASE_DURATION_MS = 120_000;
const POST_ARRIVAL_MAX_WINDOW_MS = 48 * 3600_000;
const DAY_MS = 86400_000;

function extractPlaceCode(value) {
    const raw = String(value || '').trim();
    if (!raw) return '';
    if (/^[A-Za-z]{3,4}$/.test(raw)) return raw.toUpperCase();
    const paren = raw.match(/\(([A-Za-z]{3,4})\)\s*$/);
    if (paren) return paren[1].toUpperCase();
    const head = raw.split(/[,(\-–]/)[0].trim();
    return (head.length <= 4 ? head : head.slice(0, 3)).toUpperCase();
}

function buildCanonicalInstanceId(flight) {
    if (flight.flightInstanceId && String(flight.flightInstanceId).trim()) {
        return String(flight.flightInstanceId).trim();
    }
    const parsed = parseFlightNumber(flight.identifier || '');
    const num = parsed ? parsed.iata : String(flight.identifier || '').replace(/[\s-]+/g, '').toUpperCase();
    const org = extractPlaceCode(flight.origin);
    const dst = extractPlaceCode(flight.destination);
    const date = String(flight.departureDate || '').slice(0, 10);
    const hhmm = flight.departureTime ? String(flight.departureTime).replace(':', '').slice(0, 4) : '';
    return [num, org, dst, date, hhmm].filter(Boolean).join('|');
}

function scheduledDepUtcMs(flight) {
    if (flight.scheduledDepartureUtc) {
        const ms = Date.parse(flight.scheduledDepartureUtc);
        if (Number.isFinite(ms)) return ms;
    }
    if (!flight.departureDate) return null;
    const t = flight.departureTime && /^\d{2}:\d{2}/.test(flight.departureTime) ? flight.departureTime.slice(0, 5) : '12:00';
    const ms = Date.parse(`${flight.departureDate.slice(0, 10)}T${t}:00Z`);
    return Number.isFinite(ms) ? ms : null;
}

function scheduledArrUtcMs(flight) {
    if (flight.scheduledArrivalUtc) {
        const ms = Date.parse(flight.scheduledArrivalUtc);
        if (Number.isFinite(ms)) return ms;
    }
    const d = flight.arrivalDate || flight.departureDate;
    if (!d) return scheduledDepUtcMs(flight);
    const t = flight.arrivalTime && /^\d{2}:\d{2}/.test(flight.arrivalTime) ? flight.arrivalTime.slice(0, 5) : '18:00';
    const ms = Date.parse(`${d.slice(0, 10)}T${t}:00Z`);
    return Number.isFinite(ms) ? ms : scheduledDepUtcMs(flight);
}

/**
 * Adaptive polling interval per flight lifecycle horizon. Returns `null` when monitoring should stop/archive.
 */
function computeNextCheckIntervalMs(flight, now = Date.now(), opts = {}) {
    if (!flight || flight.mode !== 'Flight') return null;
    if (flight.monitorOptOut === true) return null;

    const opStatus = String(flight.operationalStatus || '').toLowerCase();
    const bookingStatus = String(flight.bookingStatus || '').toLowerCase();

    // Do not auto-poll speculative/unbooked wishlist legs unless user explicitly opted into watch
    if (bookingStatus === 'proposed' && flight.monitorOptIn !== true) return null;
    if (opStatus === 'cancelled' || bookingStatus === 'cancelled') return null;

    const hasActualOut = Boolean(flight.actualDepartureUtc || flight.actualDepartureTime);
    const hasActualIn = Boolean(flight.actualArrivalUtc || flight.actualArrivalTime);
    if ((opStatus === 'landed' || opStatus === 'diverted') && hasActualIn) {
        return null; // Post-flight reconciliation complete
    }

    const depMs = scheduledDepUtcMs(flight);
    if (depMs == null) return null;
    const arrMs = scheduledArrUtcMs(flight) ?? depMs;
    const estArrMs = flight.estimatedArrivalUtc ? Date.parse(flight.estimatedArrivalUtc) : null;
    const effectiveArrMs = Number.isFinite(estArrMs) && estArrMs > arrMs ? estArrMs : arrMs;

    const untilDepMs = depMs - now;
    const sinceArrMs = now - effectiveArrMs;

    // Far future (> 180 days): skip automated polling until closer
    if (untilDepMs > 180 * DAY_MS) return 30 * DAY_MS;
    if (untilDepMs > 30 * DAY_MS) return 7 * DAY_MS;
    if (untilDepMs > 7 * DAY_MS) return 24 * 3600_000;
    if (untilDepMs > 24 * 3600_000) return 6 * 3600_000;
    if (untilDepMs > 3 * 3600_000) return 45 * 60_000;

    // Within 3 hours of departure or airborne before effective arrival
    if (sinceArrMs < 0 || opStatus === 'active' || (hasActualOut && !hasActualIn && sinceArrMs < 12 * 3600_000)) {
        return opts.activeIntervalMs ?? 5 * 60_000;
    }

    // Past scheduled/estimated arrival: post-flight reconciliation with backoff until terminal cap
    if (sinceArrMs > POST_ARRIVAL_MAX_WINDOW_MS) {
        return null; // Bounded terminal timeout — never mark missing fields complete solely by clock
    }
    if (sinceArrMs < 2 * 3600_000) return 20 * 60_000;
    if (sinceArrMs < 12 * 3600_000) return 2 * 3600_000;
    return 12 * 3600_000;
}

function snapshotFromCandidate(c) {
    if (!c) return null;
    const depSched = c.departure?.scheduledUtc || c.departure?.scheduledLocal || null;
    const depEstOrAct = c.departure?.actualUtc || c.departure?.estimatedUtc || c.departure?.actualLocal || c.departure?.estimatedLocal || null;
    const arrSched = c.arrival?.scheduledUtc || c.arrival?.scheduledLocal || null;
    const arrEstOrAct = c.arrival?.actualUtc || c.arrival?.estimatedUtc || c.arrival?.actualLocal || c.arrival?.estimatedLocal || null;

    const depDelay = typeof c.departure?.delay === 'number'
        ? c.departure.delay
        : depSched && depEstOrAct && !Number.isNaN(Date.parse(depSched)) && !Number.isNaN(Date.parse(depEstOrAct))
            ? Math.round((Date.parse(depEstOrAct) - Date.parse(depSched)) / 60_000)
            : null;
    const arrDelay = typeof c.arrival?.delay === 'number'
        ? c.arrival.delay
        : arrSched && arrEstOrAct && !Number.isNaN(Date.parse(arrSched)) && !Number.isNaN(Date.parse(arrEstOrAct))
            ? Math.round((Date.parse(arrEstOrAct) - Date.parse(arrSched)) / 60_000)
            : null;

    return {
        status: c.status || 'unknown',
        depDelay,
        arrDelay,
        scheduledDeparture: depSched,
        scheduledArrival: arrSched,
        depTerminal: c.departure?.terminal || '',
        depGate: c.departure?.gate || '',
        arrTerminal: c.arrival?.terminal || '',
        arrGate: c.arrival?.gate || '',
        baggage: c.arrival?.baggage || '',
        aircraftModel: c.aircraft?.model || '',
        tailNumber: c.aircraft?.registration || '',
        hasActualIn: Boolean(c.arrival?.actualUtc || c.arrival?.actualLocal),
    };
}

/**
 * Generates privacy-clean, occurrence-versioned events by comparing previous and next snapshots.
 * Never invents transitions on the first observation and preserves A -> B -> A change sequences.
 */
function diffSnapshotToEvents(prev, next, meta = {}) {
    if (!next || !prev) return []; // First observation establishes baseline silently
    const events = [];
    const instanceId = meta.instanceId || '';
    const flightLabel = meta.flightNumber || 'Flight';
    const source = meta.source || 'monitor';
    const seq = Number(meta.seq || Date.now());
    const versionedKey = (type, val) => `${instanceId}|${type}|${String(val ?? '')}|${seq}`;

    if (prev.status !== next.status && next.status !== 'unknown') {
        if (next.status === 'cancelled') {
            events.push({
                eventType: 'cancelled',
                severity: 'bad',
                title: `${flightLabel} cancelled`,
                detail: 'Airline/provider reports this flight is cancelled.',
                oldValue: prev.status,
                newValue: 'cancelled',
                source,
                occurrenceKey: versionedKey('cancelled', 'cancelled'),
            });
        } else if (next.status === 'diverted') {
            events.push({
                eventType: 'diverted',
                severity: 'bad',
                title: `${flightLabel} diverted`,
                detail: 'Flight reported diverted from planned destination.',
                oldValue: prev.status,
                newValue: 'diverted',
                source,
                occurrenceKey: versionedKey('diverted', 'diverted'),
            });
        } else if (next.status === 'landed' && prev.status !== 'landed') {
            events.push({
                eventType: 'status',
                severity: 'info',
                title: `${flightLabel} landed`,
                detail: next.hasActualIn ? 'Confirmed arrival recorded.' : 'Status changed to landed; awaiting final actuals.',
                oldValue: prev.status,
                newValue: 'landed',
                source,
                occurrenceKey: versionedKey('status', 'landed'),
            });
        }
    }

    // Arrival/departure delay transitions (distinct: null/unknown vs explicit 0)
    const prevDelay = typeof prev.arrDelay === 'number' ? prev.arrDelay : typeof prev.depDelay === 'number' ? prev.depDelay : null;
    const nextDelay = typeof next.arrDelay === 'number' ? next.arrDelay : typeof next.depDelay === 'number' ? next.depDelay : null;

    if (prevDelay === null && nextDelay !== null && nextDelay >= 15) {
        events.push({
            eventType: 'delay',
            severity: nextDelay >= 60 ? 'bad' : 'warn',
            title: `${flightLabel} delayed ${nextDelay} min`,
            detail: 'Reported schedule variance detected.',
            oldValue: null,
            newValue: nextDelay,
            source,
            occurrenceKey: versionedKey('delay', nextDelay),
        });
    } else if (prevDelay !== null && nextDelay !== null) {
        if (nextDelay >= 15 && nextDelay - prevDelay >= 10) {
            events.push({
                eventType: 'delay',
                severity: nextDelay >= 60 ? 'bad' : 'warn',
                title: `${flightLabel} delayed ${nextDelay} min`,
                detail: `Increased from ${prevDelay} min delay.`,
                oldValue: prevDelay,
                newValue: nextDelay,
                source,
                occurrenceKey: versionedKey('delay', nextDelay),
            });
        } else if (prevDelay >= 15 && nextDelay <= 5) {
            events.push({
                eventType: 'on-time',
                severity: 'info',
                title: `${flightLabel} back on time`,
                detail: `Previous ${prevDelay} min delay recovered.`,
                oldValue: prevDelay,
                newValue: nextDelay,
                source,
                occurrenceKey: versionedKey('on-time', nextDelay),
            });
        }
    }

    // Gate, terminal, baggage, aircraft swap (A -> B -> A supported via occurrenceKey sequence)
    if (prev.depGate && next.depGate && prev.depGate !== next.depGate) {
        events.push({
            eventType: 'gate',
            severity: 'warn',
            title: `${flightLabel} gate changed to ${next.depGate}`,
            detail: `Previously Gate ${prev.depGate}.`,
            oldValue: prev.depGate,
            newValue: next.depGate,
            source,
            occurrenceKey: versionedKey('gate', `${prev.depGate}->${next.depGate}`),
        });
    }
    if (prev.depTerminal && next.depTerminal && prev.depTerminal !== next.depTerminal) {
        events.push({
            eventType: 'terminal',
            severity: 'warn',
            title: `${flightLabel} terminal changed to T${next.depTerminal}`,
            detail: `Previously Terminal ${prev.depTerminal}.`,
            oldValue: prev.depTerminal,
            newValue: next.depTerminal,
            source,
            occurrenceKey: versionedKey('terminal', `${prev.depTerminal}->${next.depTerminal}`),
        });
    }
    if (next.baggage && next.baggage !== prev.baggage) {
        events.push({
            eventType: 'baggage',
            severity: 'info',
            title: `${flightLabel} baggage belt ${next.baggage}`,
            detail: prev.baggage ? `Changed from belt ${prev.baggage}.` : 'Baggage carousel assigned.',
            oldValue: prev.baggage || null,
            newValue: next.baggage,
            source,
            occurrenceKey: versionedKey('baggage', next.baggage),
        });
    }
    if ((prev.tailNumber && next.tailNumber && prev.tailNumber !== next.tailNumber) || (prev.aircraftModel && next.aircraftModel && prev.aircraftModel !== next.aircraftModel)) {
        const oldAc = [prev.aircraftModel, prev.tailNumber].filter(Boolean).join(' · ');
        const newAc = [next.aircraftModel, next.tailNumber].filter(Boolean).join(' · ');
        events.push({
            eventType: 'aircraft_swap',
            severity: 'info',
            title: `${flightLabel} equipment updated to ${newAc}`,
            detail: `Previously ${oldAc}.`,
            oldValue: oldAc,
            newValue: newAc,
            source,
            occurrenceKey: versionedKey('aircraft_swap', newAc),
        });
    }

    return events;
}

function normalizeSubscriberList(refs) {
    return Array.isArray(refs) ? refs : [];
}

/**
 * Reconciles `flight_monitors` against authorized `flights` and `trips` collections.
 */
async function reconcileMonitorsFromStore(pool, now = Date.now()) {
    if (!pool || typeof pool.query !== 'function') return { synced: 0 };

    const [{ rows: flightRows }, { rows: tripRows }] = await Promise.all([
        pool.query('SELECT id, data FROM flights'),
        pool.query('SELECT id, data FROM trips'),
    ]);

    const grouped = new Map();
    const collect = (flight, tripId, tripRow) => {
        if (!flight || flight.mode !== 'Flight') return;
        const intervalMs = computeNextCheckIntervalMs(flight, now);
        if (intervalMs == null) return;
        const parsed = parseFlightNumber(flight.identifier || '');
        const flightNumber = parsed ? parsed.iata : String(flight.identifier || '').trim().toUpperCase();
        const depDate = String(flight.departureDate || '').slice(0, 10);
        if (!flightNumber || !depDate) return;

        const instanceId = buildCanonicalInstanceId(flight);
        if (!instanceId) return;

        const depMs = scheduledDepUtcMs(flight) ?? now;
        const subscriberUserIds = Array.isArray(flight.passengers) && flight.passengers.length > 0
            ? flight.passengers
            : tripRow?.ownerId ? [tripRow.ownerId] : tripRow?.participants || [];

        const entry = grouped.get(instanceId) || {
            instanceId,
            flightNumber,
            departureDate: depDate,
            origin: extractPlaceCode(flight.origin),
            destination: extractPlaceCode(flight.destination),
            intervalMs,
            priority: depMs - now < 24 * 3600_000 ? 100 : 50,
            subscriberRefs: [],
        };
        entry.intervalMs = Math.min(entry.intervalMs, intervalMs);
        entry.subscriberRefs.push({
            flightId: flight.id,
            tripId,
            userIds: subscriberUserIds.filter(Boolean),
        });
        grouped.set(instanceId, entry);
    };

    for (const r of flightRows) {
        collect(r.data, 'unassigned', null);
    }
    for (const r of tripRows) {
        const trip = r.data;
        if (!trip || trip.status === 'Cancelled' || trip.archived) continue;
        for (const t of trip.transports || []) {
            collect(t, trip.id, trip);
        }
    }

    const isoNow = new Date(now).toISOString();
    let synced = 0;
    for (const entry of grouped.values()) {
        const initialNext = new Date(now + Math.min(entry.intervalMs, 60_000)).toISOString();
        await pool.query(
            `INSERT INTO flight_monitors
               (instance_id, flight_number, departure_date, origin, destination, status, priority, next_check_at, subscriber_refs, created_at, updated_at)
             VALUES ($1, $2, $3, $4, $5, 'active', $6, $7, $8, $9, $9)
             ON CONFLICT (instance_id) DO UPDATE SET
               origin = COALESCE(NULLIF(flight_monitors.origin, ''), EXCLUDED.origin),
               destination = COALESCE(NULLIF(flight_monitors.destination, ''), EXCLUDED.destination),
               priority = EXCLUDED.priority,
               subscriber_refs = EXCLUDED.subscriber_refs,
               updated_at = EXCLUDED.updated_at`,
            [
                entry.instanceId,
                entry.flightNumber,
                entry.departureDate,
                entry.origin,
                entry.destination,
                entry.priority,
                initialNext,
                JSON.stringify(entry.subscriberRefs),
                isoNow,
            ]
        );
        synced++;
    }
    return { synced };
}

/**
 * Atomically claims due monitors using row locks (`FOR UPDATE SKIP LOCKED`) so concurrent workers never double-poll.
 */
async function claimDueMonitors(pool, workerId, now = Date.now(), limit = 10, instanceId) {
    const client = await pool.connect();
    const isoNow = new Date(now).toISOString();
    const leaseUntil = new Date(now + LEASE_DURATION_MS).toISOString();
    try {
        await client.query('BEGIN');
        const { rows } = await client.query(
            `SELECT * FROM flight_monitors
             WHERE ${instanceId
                 ? 'instance_id = $3'
                 : "status = 'active' AND paused = FALSE AND (next_check_at IS NULL OR next_check_at <= $1)"}
               AND (lease_until IS NULL OR lease_until <= $1)
             ORDER BY priority DESC, next_check_at ASC
             LIMIT $2
             FOR UPDATE SKIP LOCKED`,
            instanceId ? [isoNow, limit, instanceId] : [isoNow, limit]
        );
        if (rows.length > 0) {
            const ids = rows.map(r => r.instance_id);
            await client.query(
                `UPDATE flight_monitors
                 SET lease_until = $1, lease_owner = $2, updated_at = $3
                 WHERE instance_id = ANY($4::text[])`,
                [leaseUntil, workerId, isoNow, ids]
            );
        }
        await client.query('COMMIT');
        return rows;
    } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
    } finally {
        client.release();
    }
}

function matchBestCandidate(candidates, monitor) {
    if (!Array.isArray(candidates) || candidates.length === 0) return null;
    const sameRoute = candidates.filter(c =>
        c.confidence !== 'route-only'
        && (!monitor.origin || c.departure?.iata === monitor.origin)
        && (!monitor.destination || c.arrival?.iata === monitor.destination)
    );
    const identified = sameRoute.find(c => c.flightInstanceId === monitor.instance_id);
    if (identified) return identified;
    const savedClock = String(monitor.instance_id).match(/\|([0-9]{4})$/)?.[1];
    const dated = sameRoute.filter(c => {
        const scheduled = c.departure?.scheduledLocal;
        return scheduled?.slice(0, 10) === monitor.departure_date
            && (!savedClock || scheduled.slice(11, 16).replace(':', '') === savedClock);
    });
    return dated.length === 1 ? dated[0] : null;
}

async function applyObservationToSubscribers(client, refs, candidate, events, { instanceId, nowIso, withNextVersion, dispatchedEvents }) {
    const obs = candidateToObservation(candidate, { fetchedAt: nowIso });
    if (!obs) return 0;
    const touchedUsers = new Set();
    let eventsCreated = 0;
    const orderedRefs = normalizeSubscriberList(refs).filter(ref => ref?.flightId)
        .sort((a, b) => String(a.tripId || '').localeCompare(String(b.tripId || '')) || a.flightId.localeCompare(b.flightId));

    for (const ref of orderedRefs) {
        const independent = !ref.tripId || ref.tripId === 'unassigned';
        const table = independent ? 'flights' : 'trips';
        const id = independent ? ref.flightId : ref.tripId;
        const { rows } = await client.query(`SELECT id, data FROM ${table} WHERE id = $1 FOR UPDATE`, [id]);
        const record = rows[0]?.data;
        const flight = independent ? record : record?.transports?.find(t => t.id === ref.flightId);
        if (!flight || buildCanonicalInstanceId(flight) !== instanceId) continue;

        const { flight: merged } = mergeFlightObservations(flight, obs, { nowIso });
        const updated = independent ? merged : {
            ...record,
            transports: record.transports.map(t => t.id === ref.flightId ? merged : t),
        };
        await client.query(`UPDATE ${table} SET data = $1 WHERE id = $2`, [
            JSON.stringify(withNextVersion(table, updated, record)), id,
        ]);

        const userIds = Array.isArray(ref.userIds) && ref.userIds.length > 0 ? ref.userIds : ['workspace'];
        for (const uid of userIds) {
            if (touchedUsers.has(`${uid}|${ref.flightId}`)) continue;
            touchedUsers.add(`${uid}|${ref.flightId}`);
            for (const ev of events) {
                const id = `fev_${crypto.randomUUID()}`;
                await client.query(
                    `INSERT INTO flight_events
                       (id, instance_id, flight_id, trip_id, user_id, event_type, severity, title, detail, old_value, new_value, source, occurrence_key, created_at)
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
                    [
                        id,
                        instanceId,
                        ref.flightId,
                        ref.tripId || null,
                        uid,
                        ev.eventType,
                        ev.severity,
                        ev.title,
                        ev.detail || null,
                        ev.oldValue !== undefined ? JSON.stringify(ev.oldValue) : null,
                        ev.newValue !== undefined ? JSON.stringify(ev.newValue) : null,
                        ev.source || null,
                        ev.occurrenceKey,
                        nowIso,
                    ]
                );
                eventsCreated++;
                if (dispatchedEvents) {
                    dispatchedEvents.push({ userId: uid, title: ev.title, detail: ev.detail || '', tripId: ref.tripId || null, eventType: ev.eventType });
                }
            }
        }
    }
    return eventsCreated;
}

/**
 * Executes one durable monitor sweep: claims leased due monitors, checks external sources once per
 * canonical physical flight instance, updates subscribers, writes durable events, and schedules next check.
 */
async function runMonitorCycle({
    pool,
    workerId = `worker-${process.pid}`,
    now = Date.now(),
    resolver = resolveFlightWithPolicy,
    policyEngine,
    settings = {},
    env = process.env,
    aerodatabox = null,
    aviationstackKey = '',
    fetchImpl,
    limit = 10,
    instanceId,
    withTransaction,
    withNextVersion,
    onEventCreated,
} = {}) {
    if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
        return { checked: 0, updated: 0, eventsCreated: 0, archived: 0 };
    }

    const due = await claimDueMonitors(pool, workerId, now, limit, instanceId);
    let updated = 0;
    let eventsCreated = 0;
    let archived = 0;
    const nowIso = new Date(now).toISOString();

    for (const mon of due) {
        const refs = normalizeSubscriberList(mon.subscriber_refs);
        try {
            const lookupRes = await resolver(mon.flight_number, mon.departure_date, {
                policyEngine,
                settings,
                env,
                aerodatabox,
                aviationstackKey,
                fetchImpl,
                now,
            });

            const candidate = matchBestCandidate(lookupRes?.candidates || [], mon);
            if (candidate) {
                const nextSnap = snapshotFromCandidate(candidate);
                const events = diffSnapshotToEvents(mon.last_snapshot, nextSnap, {
                    instanceId: mon.instance_id,
                    flightNumber: mon.flight_number,
                    source: candidate.source,
                    seq: now,
                });

                // Determine adaptive next schedule using updated snapshot/timing
                const synthFlight = {
                    mode: 'Flight',
                    operationalStatus: candidate.status === 'active' ? 'active' : candidate.status,
                    departureDate: mon.departure_date,
                    scheduledDepartureUtc: candidate.departure?.scheduledUtc,
                    scheduledArrivalUtc: candidate.arrival?.scheduledUtc,
                    estimatedArrivalUtc: candidate.arrival?.estimatedUtc,
                    actualDepartureUtc: candidate.departure?.actualUtc,
                    actualArrivalUtc: candidate.arrival?.actualUtc,
                };
                const nextInterval = computeNextCheckIntervalMs(synthFlight, now);
                const nextStatus = nextInterval == null ? 'completed' : 'active';
                const nextCheckAt = nextInterval == null ? null : new Date(now + nextInterval).toISOString();
                const dispatchedEvents = [];
                eventsCreated += await withTransaction(async client => {
                    const count = await applyObservationToSubscribers(client, refs, candidate, events, {
                        instanceId: mon.instance_id,
                        nowIso,
                        withNextVersion,
                        dispatchedEvents,
                    });
                    await client.query(
                        `UPDATE flight_monitors
                         SET status = $1,
                             next_check_at = $2,
                             last_checked_at = $3,
                             last_success_at = $3,
                             lease_until = NULL,
                             lease_owner = NULL,
                             attempt_count = 0,
                             last_error = NULL,
                             last_provider = $4,
                             last_snapshot = $5,
                             updated_at = $3
                         WHERE instance_id = $6`,
                        [nextStatus, nextCheckAt, nowIso, candidate.source, JSON.stringify(nextSnap), mon.instance_id]
                    );
                    return count;
                });
                if (typeof onEventCreated === 'function' && dispatchedEvents.length > 0) {
                    for (const ev of dispatchedEvents) {
                        Promise.resolve(onEventCreated(ev)).catch(() => undefined);
                    }
                }
                updated++;
                if (nextStatus === 'completed') archived++;
            } else {
                const attempts = Number(mon.attempt_count || 0) + 1;
                const backoffMs = Math.min(6 * 3600_000, 15 * 60_000 * Math.pow(2, Math.min(attempts, 4)));
                const nextCheckAt = new Date(now + backoffMs).toISOString();
                await pool.query(
                    `UPDATE flight_monitors
                     SET next_check_at = $1,
                         last_checked_at = $2,
                         lease_until = NULL,
                         lease_owner = NULL,
                         attempt_count = $3,
                         last_error = $4,
                         updated_at = $2
                     WHERE instance_id = $5`,
                    [nextCheckAt, nowIso, attempts, lookupRes?.error || 'No matching candidate', mon.instance_id]
                );
            }
        } catch (err) {
            const attempts = Number(mon.attempt_count || 0) + 1;
            const nextCheckAt = new Date(now + 15 * 60_000).toISOString();
            await pool.query(
                `UPDATE flight_monitors
                 SET next_check_at = $1,
                     last_checked_at = $2,
                     lease_until = NULL,
                     lease_owner = NULL,
                     attempt_count = $3,
                     last_error = $4,
                     updated_at = $2
                 WHERE instance_id = $5`,
                [nextCheckAt, nowIso, attempts, err && err.message ? err.message : 'Monitor cycle error', mon.instance_id]
            );
        }
    }

    return { checked: due.length, updated, eventsCreated, archived };
}

module.exports = {
    buildCanonicalInstanceId,
    computeNextCheckIntervalMs,
    snapshotFromCandidate,
    diffSnapshotToEvents,
    reconcileMonitorsFromStore,
    claimDueMonitors,
    runMonitorCycle,
    POST_ARRIVAL_MAX_WINDOW_MS,
};
