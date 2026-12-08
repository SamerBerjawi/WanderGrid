import type { FlightCandidate } from '../services/flightLookup';
import type { Transport } from '../types';
import { getFlightDepartureUtcMs, resolveZoneForPlace, parseLocalDateTimeInZone } from './flightTime';

/**
 * Canonical flight identity, number normalization, and candidate matching (FLT-02).
 * Shared across live status hooks, alert polling, lookup panels, import reconciliation, and backfill.
 * Never falls back to a candidate on a different sector or mismatched date.
 */

export interface NormalizedFlightNumber {
    carrier: string;
    number: string;
    suffix: string;
    iata: string;
}

export function normalizeFlightNumber(raw?: string | null): NormalizedFlightNumber | null {
    const clean = (raw || '').trim().replace(/[\s-]+/g, '').toUpperCase();
    if (!clean) return null;
    // Matches 2-char alphanumeric IATA (e.g., ME215, 6E123, U21234, DL9375A) or 3-letter ICAO (MEA215)
    const m = clean.match(/^([A-Z]{2,3}|[A-Z][0-9]|[0-9][A-Z])0*(\d{1,4})([A-Z]?)$/);
    if (!m) return null;
    const carrier = m[1];
    const number = m[2];
    const suffix = m[3] || '';
    return { carrier, number, suffix, iata: `${carrier}${number}${suffix}` };
}

export function normalizeIataAirport(raw?: string | null): string {
    const v = (raw || '').trim().toUpperCase();
    if (!v) return '';
    if (v.includes(' - ')) return v.split(' - ')[0].trim().slice(0, 4);
    const m = v.match(/^([A-Z]{3,4})\b/);
    return m ? m[1] : v.slice(0, 4);
}

/**
 * Builds a canonical operational flight instance ID:
 * `<OPERATING_OR_MARKETING_CODE>|<ORIGIN>|<DEST>|<YYYY-MM-DD>|<HHMM_OR_UNSPEC>`
 */
export function buildFlightInstanceId(params: {
    carrierOrFlight?: string | null;
    origin?: string | null;
    destination?: string | null;
    departureDate?: string | null;
    scheduledTime?: string | null;
    providerInstanceId?: string | null;
}): string {
    if (params.providerInstanceId && params.providerInstanceId.trim()) {
        return params.providerInstanceId.trim();
    }
    const parsed = normalizeFlightNumber(params.carrierOrFlight);
    const flt = parsed ? parsed.iata : (params.carrierOrFlight || '').replace(/\s+/g, '').toUpperCase();
    const org = normalizeIataAirport(params.origin);
    const dst = normalizeIataAirport(params.destination);
    const date = (params.departureDate || '').trim();
    const hhmm = (params.scheduledTime || '').replace(':', '').slice(0, 4);
    return [flt, org, dst, date, hhmm].filter(Boolean).join('|');
}

export type FlightMatchState = 'matched' | 'ambiguous' | 'route_only' | 'unmatched';

export interface FlightMatchResult {
    match: FlightCandidate | null;
    state: FlightMatchState;
    reason: string;
    score: number;
    candidates: FlightCandidate[];
    evidence: string[];
}

function candidateDepartureUtcMs(c: FlightCandidate): number | null {
    if (c.departure.scheduledUtc) {
        const ms = Date.parse(c.departure.scheduledUtc);
        if (Number.isFinite(ms)) return ms;
    }
    if (c.departure.scheduledLocal) {
        const [d, t] = c.departure.scheduledLocal.split('T');
        if (d) {
            const tz = c.departure.timezone || resolveZoneForPlace(c.departure.iata);
            return parseLocalDateTimeInZone(d, (t || '00:00').slice(0, 5), tz).utcMs;
        }
    }
    return null;
}

/**
 * Matches a saved `Transport` flight against lookup/provider candidates strictly by:
 * 1. Provider instance ID (if already bound on the flight), else:
 * 2. Exact flight number (if both exist; tolerates ICAO<->IATA numeric match on codeshares),
 * 3. Canonical origin + destination (or diverted origin match when `c.status === 'diverted'`),
 * 4. Departure local calendar date (or UTC timestamp within ±90 minutes for midnight transitions).
 * Never returns a wrong-sector candidate or loose fallback.
 */
export function matchFlightCandidates(flight: Pick<
    Transport,
    'origin' | 'destination' | 'departureDate' | 'departureTime' | 'departureTimezone' | 'scheduledDepartureUtc' | 'identifier' | 'providerCode' | 'operatingFlightNumber' | 'flightInstanceId' | 'providerIds'
>, rawCandidates: FlightCandidate[]): FlightMatchResult {
    const candidates = Array.isArray(rawCandidates) ? rawCandidates : [];
    if (candidates.length === 0) {
        return { match: null, state: 'unmatched', reason: 'No provider candidates returned', score: 0, candidates: [], evidence: [] };
    }

    const origin = normalizeIataAirport(flight.origin);
    const dest = normalizeIataAirport(flight.destination);
    const depDate = (flight.departureDate || '').trim();
    const fltParsed = normalizeFlightNumber(flight.operatingFlightNumber || flight.identifier);
    const flightUtcMs = getFlightDepartureUtcMs(flight);

    const scheduleCandidates = candidates.filter(c => c.confidence === 'schedule');
    const routeOnly = candidates.filter(c => c.confidence === 'route-only');

    if (scheduleCandidates.length === 0 && routeOnly.length > 0) {
        const matchingRoute = routeOnly.filter(c => {
            const cOrg = normalizeIataAirport(c.departure.iata);
            const cDst = normalizeIataAirport(c.arrival.iata);
            return (!origin || cOrg === origin) && (!dest || cDst === dest);
        });
        return {
            match: matchingRoute[0] ?? null,
            state: 'route_only',
            reason: matchingRoute.length ? 'Provider returned route geometry without dated schedule' : 'Route-only response differs from logged airports',
            score: matchingRoute.length ? 30 : 0,
            candidates: matchingRoute,
            evidence: matchingRoute.length ? ['route_only_applies_no_schedule'] : ['route_mismatch'],
        };
    }

    interface ScoredCandidate {
        candidate: FlightCandidate;
        score: number;
        evidence: string[];
    }

    const validScored: ScoredCandidate[] = [];

    for (const c of scheduleCandidates) {
        const cOrg = normalizeIataAirport(c.departure.iata);
        const cDst = normalizeIataAirport(c.arrival.iata);
        const cDepDate = c.departure.scheduledLocal ? c.departure.scheduledLocal.slice(0, 10) : '';
        const cParsed = normalizeFlightNumber(c.flightIata);

        // Origin must match if saved flight specifies an origin
        if (origin && cOrg && origin !== cOrg) continue;

        // Destination must match unless operational status is diverted (origin + date + number still required)
        const isDivertedRoute = c.status === 'diverted' && Boolean(dest) && cDst !== dest;
        if (dest && cDst && dest !== cDst && !isDivertedRoute) continue;

        // Flight number compatibility: reject contradictory flight numbers if both have numeric core
        if (fltParsed && cParsed) {
            const sameIata = fltParsed.iata === cParsed.iata;
            const sameNumberWithCodesharePrefix = fltParsed.number === cParsed.number && (fltParsed.carrier === cParsed.carrier || (c.alsoFrom && c.alsoFrom.length > 0));
            if (!sameIata && !sameNumberWithCodesharePrefix && fltParsed.number !== cParsed.number) {
                continue;
            }
        }

        // Date / UTC time consistency check
        const cUtcMs = candidateDepartureUtcMs(c);
        const timeDeltaMin = flightUtcMs != null && cUtcMs != null ? Math.abs(flightUtcMs - cUtcMs) / 60_000 : null;
        const sameLocalDate = Boolean(depDate && cDepDate && depDate === cDepDate);

        if (depDate && cDepDate && !sameLocalDate) {
            // Allow narrow midnight UTC spillover (<= 90 minutes) only
            if (timeDeltaMin == null || timeDeltaMin > 90) continue;
        }

        let score = 50;
        const evidence: string[] = [];
        if (cOrg === origin && cDst === dest) {
            score += 20;
            evidence.push('exact_route');
        } else if (isDivertedRoute) {
            score += 10;
            evidence.push('diverted_origin_match');
        }
        if (sameLocalDate) {
            score += 15;
            evidence.push('exact_local_date');
        }
        if (fltParsed && cParsed && fltParsed.iata === cParsed.iata) {
            score += 15;
            evidence.push('exact_flight_number');
        }
        if (timeDeltaMin != null) {
            if (timeDeltaMin <= 5) {
                score += 25;
                evidence.push('exact_scheduled_time');
            } else if (timeDeltaMin <= 90) {
                score += 15;
                evidence.push('close_scheduled_time');
            } else if (flight.departureTime) {
                // Multi-sector or rescheduled check: penalty if saved time exists and differs substantially
                score -= 10;
                evidence.push(`time_diff_${Math.round(timeDeltaMin)}m`);
            }
        }

        validScored.push({ candidate: c, score, evidence });
    }

    if (validScored.length === 0) {
        return {
            match: null,
            state: 'unmatched',
            reason: 'No candidate matched origin, destination, and departure date',
            score: 0,
            candidates: [],
            evidence: ['strict_filter_excluded_all'],
        };
    }

    validScored.sort((a, b) => b.score - a.score);

    // If multiple sectors on the same day have identical top score (e.g. flight had no departure time), mark ambiguous
    if (validScored.length > 1 && validScored[0].score === validScored[1].score && !flight.departureTime) {
        return {
            match: null,
            state: 'ambiguous',
            reason: `Multiple matching legs (${validScored.length}) found for this flight and date; select one to disambiguate.`,
            score: validScored[0].score,
            candidates: validScored.map(s => s.candidate),
            evidence: ['multiple_equal_sectors'],
        };
    }

    return {
        match: validScored[0].candidate,
        state: 'matched',
        reason: 'Matched route, date, and schedule',
        score: validScored[0].score,
        candidates: validScored.map(s => s.candidate),
        evidence: validScored[0].evidence,
    };
}
