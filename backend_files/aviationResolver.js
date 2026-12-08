'use strict';

/**
 * Normalized Aviation Resolver & Field-Level Provenance Engine (DATA-03).
 *
 * Orchestrates flight lookups under the provider policy/quota registry with single-flight
 * deduplication, strict user-lock and private-field protection, never-fill-actual-with-estimate
 * enforcement, explicit numeric zero preservation, and non-destructive conflict tracking.
 */

const { parseFlightNumber, resolveFlight } = require('./flightLookup.js');
const { createPolicyEngine } = require('./aviationProviders.js');

const PRIVATE_USER_FIELDS = new Set([
    'seatNumber',
    'seatType',
    'cost',
    'confirmationCode',
    'passengers',
    'notes',
    'diaryNote',
    'tags',
    'favorite',
    'rating',
    'airlineRating',
    'aircraftRating',
    'attachments',
    'tripId',
    'tripName',
    'bookingStatus',
]);

const MUTABLE_LIVE_FIELDS = new Set([
    'operationalStatus',
    'estimatedDepartureDate',
    'estimatedDepartureTime',
    'estimatedDepartureUtc',
    'estimatedArrivalDate',
    'estimatedArrivalTime',
    'estimatedArrivalUtc',
    'departureTerminal',
    'departureGate',
    'arrivalTerminal',
    'arrivalGate',
    'baggageClaim',
    'divertedTo',
]);

const CONFIDENCE_RANK = Object.freeze({
    user_confirmed: 6,
    verified_observed: 5,
    provider_reported: 4,
    inferred: 3,
    calculated: 2,
    user_entered: 2,
    legacy_unverified: 1,
    unknown: 0,
});

function hasMeaningfulValue(v) {
    if (v === 0) return true; // Explicit zero is valid data, never null
    if (v === null || v === undefined) return false;
    if (typeof v === 'string') return v.trim().length > 0;
    if (Array.isArray(v)) return v.length > 0;
    return true;
}

function valuesEqual(a, b) {
    if (a === b) return true;
    if (typeof a === 'string' && typeof b === 'string') return a.trim().toLowerCase() === b.trim().toLowerCase();
    return false;
}

/**
 * Converts a normalized lookup FlightCandidate into explicit operational fields + provenance metadata,
 * preserving strict separation between scheduled, estimated, and actual timestamps.
 */
function candidateToObservation(candidate, { observedAt, fetchedAt } = {}) {
    if (!candidate) return null;
    const nowIso = fetchedAt || new Date().toISOString();
    const fields = {};
    const fieldEventKinds = {};

    const statusMap = {
        scheduled: 'scheduled',
        active: 'active',
        landed: 'landed',
        cancelled: 'cancelled',
        diverted: 'diverted',
        unknown: undefined,
    };
    const mappedStatus = statusMap[candidate.status];
    if (mappedStatus) fields.operationalStatus = mappedStatus;

    if (candidate.flightInstanceId) fields.flightInstanceId = candidate.flightInstanceId;

    if (candidate.departure) {
        if (candidate.departure.timezone) fields.departureTimezone = candidate.departure.timezone;
        if (candidate.departure.terminal) fields.departureTerminal = candidate.departure.terminal;
        if (candidate.departure.gate) fields.departureGate = candidate.departure.gate;
        if (candidate.departure.scheduledUtc) fields.scheduledDepartureUtc = candidate.departure.scheduledUtc;
        if (candidate.departure.scheduledLocal) {
            fields.departureDate = candidate.departure.scheduledLocal.slice(0, 10);
            fields.departureTime = candidate.departure.scheduledLocal.slice(11, 16);
        }
        // Only copy estimated into estimated* and actual into actual*; never cross-promote.
        if (candidate.departure.estimatedLocal || candidate.departure.estimatedUtc) {
            if (candidate.departure.estimatedLocal) {
                fields.estimatedDepartureDate = candidate.departure.estimatedLocal.slice(0, 10);
                fields.estimatedDepartureTime = candidate.departure.estimatedLocal.slice(11, 16);
            }
            if (candidate.departure.estimatedUtc) fields.estimatedDepartureUtc = candidate.departure.estimatedUtc;
        }
        if (candidate.departure.actualLocal || candidate.departure.actualUtc) {
            if (candidate.departure.actualLocal) {
                fields.actualDepartureDate = candidate.departure.actualLocal.slice(0, 10);
                fields.actualDepartureTime = candidate.departure.actualLocal.slice(11, 16);
            }
            if (candidate.departure.actualUtc) fields.actualDepartureUtc = candidate.departure.actualUtc;
            fieldEventKinds.actualDepartureTime = candidate.departure.eventKind || 'out';
            fieldEventKinds.actualDepartureUtc = candidate.departure.eventKind || 'out';
        }
    }

    if (candidate.arrival) {
        if (candidate.arrival.timezone) fields.arrivalTimezone = candidate.arrival.timezone;
        if (candidate.arrival.terminal) fields.arrivalTerminal = candidate.arrival.terminal;
        if (candidate.arrival.gate) fields.arrivalGate = candidate.arrival.gate;
        if (candidate.arrival.baggage) fields.baggageClaim = candidate.arrival.baggage;
        if (candidate.arrival.scheduledUtc) fields.scheduledArrivalUtc = candidate.arrival.scheduledUtc;
        if (candidate.arrival.scheduledLocal) {
            fields.arrivalDate = candidate.arrival.scheduledLocal.slice(0, 10);
            fields.arrivalTime = candidate.arrival.scheduledLocal.slice(11, 16);
        }
        if (candidate.arrival.estimatedLocal || candidate.arrival.estimatedUtc) {
            if (candidate.arrival.estimatedLocal) {
                fields.estimatedArrivalDate = candidate.arrival.estimatedLocal.slice(0, 10);
                fields.estimatedArrivalTime = candidate.arrival.estimatedLocal.slice(11, 16);
            }
            if (candidate.arrival.estimatedUtc) fields.estimatedArrivalUtc = candidate.arrival.estimatedUtc;
        }
        if (candidate.arrival.actualLocal || candidate.arrival.actualUtc) {
            if (candidate.arrival.actualLocal) {
                fields.actualArrivalDate = candidate.arrival.actualLocal.slice(0, 10);
                fields.actualArrivalTime = candidate.arrival.actualLocal.slice(11, 16);
            }
            if (candidate.arrival.actualUtc) fields.actualArrivalUtc = candidate.arrival.actualUtc;
            fieldEventKinds.actualArrivalTime = candidate.arrival.eventKind || 'in';
            fieldEventKinds.actualArrivalUtc = candidate.arrival.eventKind || 'in';
        }
    }

    if (candidate.aircraft?.model) fields.vehicleModel = candidate.aircraft.model;
    if (candidate.aircraft?.registration) fields.tailNumber = candidate.aircraft.registration;
    if (candidate.aircraft?.icao24) fields.aircraftIcao24 = candidate.aircraft.icao24;

    return {
        source: candidate.source || 'unknown',
        sourceRecordId: candidate.flightInstanceId || candidate.flightIata || '',
        confidence: candidate.confidence === 'verified_observed'
            ? 'verified_observed'
            : candidate.confidence === 'route-only'
                ? 'inferred'
                : 'provider_reported',
        observedAt: observedAt || candidate.live?.updated || nowIso,
        fetchedAt: nowIso,
        restricted: Boolean(candidate.restricted),
        restrictions: candidate.restrictions || null,
        fields,
        fieldEventKinds,
    };
}

/**
 * Merges a normalized provider observation onto an existing flight record with field-level
 * provenance, lock protection, private-field isolation, and non-destructive conflict tracking.
 */
function mergeFlightObservations(currentFlight, observation, { allowOverwrite = false, nowIso } = {}) {
    const base = { ...(currentFlight || {}) };
    const existingProv = { ...(base.fieldProvenance || {}) };
    const obsFields = observation?.fields || {};
    const obsSource = observation?.source || 'unknown';
    const obsConf = observation?.confidence || 'provider_reported';
    const obsConfRank = CONFIDENCE_RANK[obsConf] ?? 1;
    const fetchedAt = observation?.fetchedAt || nowIso || new Date().toISOString();
    const observedAt = observation?.observedAt || fetchedAt;

    const appliedFields = [];
    const skippedLocked = [];
    const skippedPrivate = [];
    const conflicts = [];

    for (const [field, nextVal] of Object.entries(obsFields)) {
        if (!hasMeaningfulValue(nextVal)) continue;

        if (PRIVATE_USER_FIELDS.has(field)) {
            skippedPrivate.push(field);
            continue;
        }

        const prevProv = existingProv[field];
        if (prevProv && prevProv.locked) {
            skippedLocked.push(field);
            continue;
        }

        const prevVal = base[field];
        const hasPrev = hasMeaningfulValue(prevVal);

        if (!hasPrev) {
            base[field] = nextVal;
            existingProv[field] = {
                source: obsSource,
                sourceRecordId: observation?.sourceRecordId,
                observedAt,
                fetchedAt,
                confidence: obsConf,
                eventKind: observation?.fieldEventKinds?.[field],
                locked: false,
            };
            appliedFields.push(field);
            continue;
        }

        if (valuesEqual(prevVal, nextVal)) {
            existingProv[field] = {
                ...prevProv,
                source: prevProv?.source || obsSource,
                fetchedAt,
                observedAt: observedAt || prevProv?.observedAt,
            };
            continue;
        }

        const prevConf = prevProv?.confidence || 'user_entered';
        const prevRank = CONFIDENCE_RANK[prevConf] ?? 2;

        // Protect user_confirmed facts unless explicitly overridden; protect static identity/actuals on conflict
        const isDynamicUpdate = MUTABLE_LIVE_FIELDS.has(field) && prevConf !== 'user_confirmed';
        if (allowOverwrite || (isDynamicUpdate && obsConfRank >= prevRank) || (obsConfRank > prevRank && prevConf !== 'user_confirmed')) {
            base[field] = nextVal;
            existingProv[field] = {
                source: obsSource,
                sourceRecordId: observation?.sourceRecordId,
                observedAt,
                fetchedAt,
                confidence: obsConf,
                eventKind: observation?.fieldEventKinds?.[field],
                locked: false,
            };
            appliedFields.push(field);
        } else {
            conflicts.push({
                field,
                currentValue: prevVal,
                proposedValue: nextVal,
                currentSource: prevProv?.source || 'manual',
                currentConfidence: prevConf,
                proposedSource: obsSource,
                proposedConfidence: obsConf,
                detectedAt: fetchedAt,
            });
        }
    }

    base.fieldProvenance = existingProv;
    if (conflicts.length > 0) {
        const prevConflicts = Array.isArray(base.dataConflicts) ? base.dataConflicts : [];
        const byKey = new Map(prevConflicts.map(c => [`${c.field}|${String(c.proposedSource)}`, c]));
        for (const c of conflicts) byKey.set(`${c.field}|${String(c.proposedSource)}`, c);
        base.dataConflicts = Array.from(byKey.values());
    }

    return { flight: base, appliedFields, skippedLocked, skippedPrivate, conflicts };
}

const inFlightRequests = new Map();

/**
 * Policy-governed, single-flight-deduplicated resolver orchestrating flight lookup.
 */
async function resolveFlightWithPolicy(flight, date, deps = {}) {
    const parsed = parseFlightNumber(flight);
    const keyPart = parsed ? parsed.iata : String(flight || '').trim().toUpperCase();
    const policyEngine = deps.policyEngine || createPolicyEngine({ pool: deps.pool });
    const settings = {
        ...deps.settings,
        ...(deps.aerodatabox?.key ? { aeroDataBoxApiKey: deps.aerodatabox.key } : {}),
        ...(deps.aviationstackKey ? { aviationStackApiKey: deps.aviationstackKey } : {}),
    };
    const env = deps.env || process.env;
    const now = deps.now ?? Date.now();

    const [fsGate, adbGate, asGate, adsbdbGate] = await Promise.all([
        policyEngine.canUseProvider('flightstats_legacy', { settings, env, now }),
        policyEngine.canUseProvider('aerodatabox', { settings, env, now }),
        policyEngine.canUseProvider('aviationstack', { settings, env, now }),
        policyEngine.canUseProvider('adsbdb', { settings, env, now }),
    ]);

    const flightstatsOn = deps.flightstats !== undefined ? Boolean(deps.flightstats) : fsGate.allowed;
    const adbCfg = adbGate.allowed ? deps.aerodatabox : null;
    const asKey = asGate.allowed ? deps.aviationstackKey : '';

    const inflightKey = `${keyPart}|${date}|fs=${flightstatsOn ? 1 : 0}|adb=${adbCfg?.key ? 1 : 0}|as=${asKey ? 1 : 0}|adsbdb=${adsbdbGate.allowed ? 1 : 0}`;
    if (inFlightRequests.has(inflightKey)) {
        return inFlightRequests.get(inflightKey);
    }

    const work = (async () => {
        const res = await resolveFlight(flight, date, {
            fetchImpl: deps.fetchImpl,
            now,
            timeoutMs: deps.timeoutMs,
            flightstats: flightstatsOn,
            aerodatabox: adbCfg,
            aviationstackKey: asKey,
            adsbdb: adsbdbGate.allowed,
        });

        for (const attempt of res.attempts || []) {
            if (attempt.state === 'skipped') continue;
            const pid = attempt.source === 'flightstats' ? 'flightstats_legacy' : attempt.source;
            if (pid === 'adsbdb' && !adsbdbGate.allowed) continue;
            await policyEngine.recordUsage(pid, {
                calls: 1,
                ok: attempt.state !== 'error',
                now,
            });
        }

        return {
            ...res,
            policy: {
                flightstats_legacy: fsGate.status.state,
                aerodatabox: adbGate.status.state,
                aviationstack: asGate.status.state,
                adsbdb: adsbdbGate.status.state,
            },
        };
    })();

    inFlightRequests.set(inflightKey, work);
    try {
        return await work;
    } finally {
        inFlightRequests.delete(inflightKey);
    }
}

module.exports = {
    PRIVATE_USER_FIELDS,
    CONFIDENCE_RANK,
    candidateToObservation,
    mergeFlightObservations,
    resolveFlightWithPolicy,
};
