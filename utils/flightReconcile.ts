import type { Transport } from '../types';
import type { JourneyRecord } from './journeysModel';
import { normalizeFlightNumber, normalizeIataAirport } from './flightIdentity';
import { resolveSegmentPassengers } from './flightScope';

/**
 * Shared flight import & enrichment reconciliation engine (FLT-10).
 * Compares incoming segments against both intra-batch duplicates and the full authorized log,
 * classifying each row as `new`, `exact_duplicate`, `possible_duplicate`, `enrichment`, `conflict`,
 * or `invalid`, while treating different passengers on the same physical flight as distinct tickets.
 */

export type ReconcileClassification =
    | 'new'
    | 'exact_duplicate'
    | 'possible_duplicate'
    | 'enrichment'
    | 'conflict'
    | 'invalid';

export interface ReconcileFieldDiff {
    field: keyof Transport;
    label: string;
    existingValue: unknown;
    incomingValue: unknown;
}

export interface ReconciledImportRow {
    index: number;
    incoming: Transport;
    classification: ReconcileClassification;
    reasons: string[];
    matchedExisting?: JourneyRecord;
    enrichmentFields: ReconcileFieldDiff[];
    conflictFields: ReconcileFieldDiff[];
    withinBatchDuplicateOf?: number;
}

export interface ReconcileSummary {
    rows: ReconciledImportRow[];
    counts: Record<ReconcileClassification, number>;
}

const VALID_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const VALID_TIME_RE = /^\d{2}:\d{2}$/;

const ENRICHABLE_FIELDS: Array<{ key: keyof Transport; label: string }> = [
    { key: 'provider', label: 'Airline' },
    { key: 'providerCode', label: 'Airline code' },
    { key: 'confirmationCode', label: 'Confirmation' },
    { key: 'departureTime', label: 'Departure time' },
    { key: 'arrivalDate', label: 'Arrival date' },
    { key: 'arrivalTime', label: 'Arrival time' },
    { key: 'actualDepartureTime', label: 'Actual departure' },
    { key: 'actualArrivalTime', label: 'Actual arrival' },
    { key: 'departureTerminal', label: 'Departure terminal' },
    { key: 'departureGate', label: 'Departure gate' },
    { key: 'arrivalTerminal', label: 'Arrival terminal' },
    { key: 'arrivalGate', label: 'Arrival gate' },
    { key: 'arrivalBaggage', label: 'Baggage belt' },
    { key: 'seatNumber', label: 'Seat' },
    { key: 'travelClass', label: 'Class' },
    { key: 'vehicleModel', label: 'Aircraft' },
    { key: 'tailNumber', label: 'Tail number' },
    { key: 'duration', label: 'Duration' },
    { key: 'cost', label: 'Cost' },
    { key: 'notes', label: 'Notes' },
];

const normFlightNum = (t: Transport): string => {
    const parsed = normalizeFlightNumber(t.identifier);
    return parsed ? parsed.iata : (t.identifier || '').trim().replace(/[\s-]+/g, '').toUpperCase();
};

const normRoute = (t: Transport) => `${normalizeIataAirport(t.origin)}>${normalizeIataAirport(t.destination)}`;

const passengerSignature = (t: Transport, existingTrip?: JourneyRecord['trip']): string => {
    const list = resolveSegmentPassengers(t, existingTrip).map(x => x.toLowerCase()).sort();
    if (list.length > 0) return list.join(',');
    return t.seatNumber ? `seat:${t.seatNumber.trim().toUpperCase()}` : '';
};

const isPresent = (v: unknown): boolean => v !== undefined && v !== null && String(v).trim() !== '';

const batchIdentityKey = (t: Transport): string => {
    const route = normRoute(t);
    const date = (t.departureDate || '').trim();
    const flt = normFlightNum(t);
    const pax = passengerSignature(t);
    return [route, date, flt, pax].join('|');
};

export function validateIncomingFlight(t: Transport): string[] {
    const errors: string[] = [];
    const org = (t.origin || '').trim();
    const dst = (t.destination || '').trim();
    if (!org) errors.push('Missing origin');
    if (!dst) errors.push('Missing destination');
    if (t.mode === 'Flight') {
        if (org && !/^[A-Za-z]{3,4}/.test(org)) errors.push(`Unrecognized origin airport code "${org}"`);
        if (dst && !/^[A-Za-z]{3,4}/.test(dst)) errors.push(`Unrecognized destination airport code "${dst}"`);
    }
    if (!t.departureDate || !VALID_DATE_RE.test(t.departureDate.trim())) {
        errors.push(`Invalid or missing departure date "${t.departureDate || ''}"`);
    }
    if (t.departureTime && !VALID_TIME_RE.test(t.departureTime.trim())) {
        errors.push(`Invalid departure time "${t.departureTime}"`);
    }
    if (t.arrivalTime && !VALID_TIME_RE.test(t.arrivalTime.trim())) {
        errors.push(`Invalid arrival time "${t.arrivalTime}"`);
    }
    if (t.cost !== undefined && (!Number.isFinite(t.cost) || t.cost < 0)) {
        errors.push(`Invalid cost "${String(t.cost)}"`);
    }
    return errors;
}

export function reconcileIncomingFlights(
    incoming: Transport[],
    existingAuthorized: JourneyRecord[]
): ReconcileSummary {
    const counts: Record<ReconcileClassification, number> = {
        new: 0,
        exact_duplicate: 0,
        possible_duplicate: 0,
        enrichment: 0,
        conflict: 0,
        invalid: 0,
    };

    // Index existing records by route+date for O(1) bucket lookups
    const byRouteDate = new Map<string, JourneyRecord[]>();
    for (const rec of existingAuthorized) {
        const key = `${normRoute(rec.flight)}|${(rec.flight.departureDate || '').trim()}`;
        const list = byRouteDate.get(key) || [];
        list.push(rec);
        byRouteDate.set(key, list);
    }

    const seenInBatch = new Map<string, number>();
    const rows: ReconciledImportRow[] = [];

    for (let i = 0; i < incoming.length; i++) {
        const inc = incoming[i];
        const validationErrors = validateIncomingFlight(inc);
        if (validationErrors.length > 0) {
            counts.invalid += 1;
            rows.push({
                index: i,
                incoming: inc,
                classification: 'invalid',
                reasons: validationErrors,
                enrichmentFields: [],
                conflictFields: [],
            });
            continue;
        }

        const batchKey = batchIdentityKey(inc);
        const firstIdx = seenInBatch.get(batchKey);
        if (firstIdx !== undefined) {
            counts.exact_duplicate += 1;
            rows.push({
                index: i,
                incoming: inc,
                classification: 'exact_duplicate',
                reasons: [`Duplicate of row #${firstIdx + 1} in this file`],
                enrichmentFields: [],
                conflictFields: [],
                withinBatchDuplicateOf: firstIdx,
            });
            continue;
        }
        seenInBatch.set(batchKey, i);

        const routeDateKey = `${normRoute(inc)}|${inc.departureDate.trim()}`;
        const candidates = byRouteDate.get(routeDateKey) || [];

        if (candidates.length === 0) {
            counts.new += 1;
            rows.push({
                index: i,
                incoming: inc,
                classification: 'new',
                reasons: ['New flight record'],
                enrichmentFields: [],
                conflictFields: [],
            });
            continue;
        }

        const incFlt = normFlightNum(inc);
        const incPax = passengerSignature(inc);

        // Find best match on exact flight number + compatible passenger
        let exactMatch: JourneyRecord | undefined;
        let possibleMatch: JourneyRecord | undefined;

        for (const cand of candidates) {
            const cFlt = normFlightNum(cand.flight);
            const cPax = passengerSignature(cand.flight, cand.trip);
            const fltMatches = !incFlt || !cFlt || incFlt === cFlt;
            const paxConflicts = Boolean(incPax && cPax && incPax !== cPax);

            if (fltMatches && !paxConflicts) {
                exactMatch = cand;
                break;
            }
            if (!possibleMatch) possibleMatch = cand;
        }

        if (!exactMatch) {
            // Different passenger ticket or differing flight number on same route+date
            const samePaxConflict = candidates.some(c => {
                const cPax = passengerSignature(c.flight, c.trip);
                return incPax && cPax && incPax === cPax;
            });
            if (samePaxConflict) {
                counts.possible_duplicate += 1;
                rows.push({
                    index: i,
                    incoming: inc,
                    classification: 'possible_duplicate',
                    reasons: [`Same route & date (${inc.origin}→${inc.destination}, ${inc.departureDate}) with different flight number`],
                    matchedExisting: possibleMatch,
                    enrichmentFields: [],
                    conflictFields: [],
                });
            } else {
                // Separate passenger ticket on same physical flight -> distinct passenger record!
                counts.new += 1;
                rows.push({
                    index: i,
                    incoming: inc,
                    classification: 'new',
                    reasons: [`Separate passenger record on existing ${inc.origin}→${inc.destination} flight`],
                    matchedExisting: possibleMatch,
                    enrichmentFields: [],
                    conflictFields: [],
                });
            }
            continue;
        }

        // Compare field diffs against matched existing record
        const enrichmentFields: ReconcileFieldDiff[] = [];
        const conflictFields: ReconcileFieldDiff[] = [];

        for (const { key, label } of ENRICHABLE_FIELDS) {
            const exVal = exactMatch.flight[key];
            const inVal = inc[key];
            if (!isPresent(inVal)) continue;
            if (!isPresent(exVal)) {
                enrichmentFields.push({ field: key, label, existingValue: exVal, incomingValue: inVal });
            } else if (String(exVal).trim().toLowerCase() !== String(inVal).trim().toLowerCase()) {
                conflictFields.push({ field: key, label, existingValue: exVal, incomingValue: inVal });
            }
        }

        if (conflictFields.length > 0) {
            counts.conflict += 1;
            rows.push({
                index: i,
                incoming: inc,
                classification: 'conflict',
                reasons: [`Differs on ${conflictFields.map(c => c.label).join(', ')}`],
                matchedExisting: exactMatch,
                enrichmentFields,
                conflictFields,
            });
        } else if (enrichmentFields.length > 0) {
            counts.enrichment += 1;
            rows.push({
                index: i,
                incoming: inc,
                classification: 'enrichment',
                reasons: [`Adds ${enrichmentFields.map(e => e.label).join(', ')}`],
                matchedExisting: exactMatch,
                enrichmentFields,
                conflictFields: [],
            });
        } else {
            counts.exact_duplicate += 1;
            rows.push({
                index: i,
                incoming: inc,
                classification: 'exact_duplicate',
                reasons: ['Already in your authorized log'],
                matchedExisting: exactMatch,
                enrichmentFields: [],
                conflictFields: [],
            });
        }
    }

    return { rows, counts };
}

export function applyEnrichmentToTransport(existing: Transport, diff: ReconcileFieldDiff[]): Transport {
    const next: Record<string, unknown> = { ...existing };
    for (const d of diff) {
        if (!existing.fieldProvenance?.[String(d.field)]?.locked) {
            next[String(d.field)] = d.incomingValue;
        }
    }
    return next as unknown as Transport;
}

const neutralizeFormula = (value: unknown): string => {
    const str = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(str)) return `'${str}`;
    return str;
};

export function diagnosticsToCsv(rows: ReconciledImportRow[]): string {
    const esc = (v: unknown) => `"${neutralizeFormula(v).replace(/"/g, '""')}"`;
    const headers = ['Row', 'Classification', 'From', 'To', 'Date', 'Flight', 'Reasons', 'Existing ID'];
    const lines = [
        headers.map(esc).join(','),
        ...rows.map(r => [
            r.index + 1,
            r.classification,
            r.incoming.origin,
            r.incoming.destination,
            r.incoming.departureDate,
            r.incoming.identifier,
            r.reasons.join('; '),
            r.matchedExisting?.flight.id || '',
        ].map(esc).join(',')),
    ];
    return lines.join('\n');
}
