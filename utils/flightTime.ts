import type { Transport } from '../types';
import { airportIndexGeneration, getAirport } from '../services/airportIndex';
import { getCoordinatesSync } from '../services/geocoding';
import { knownZone } from '../services/timezone';

/**
 * DST-aware timezone, UTC instant, midnight-rollover delay, and duration helpers (FLT-04 / FLT-05).
 * Never fabricates missing dates (e.g., never falls back to '2026-05-24'). Missing dates produce
 * `utcMs: null` / invalid `Date(NaN)` so undated flights sort consistently and are never treated as live.
 */

export interface ZonedParseResult {
    instant: Date | null;
    utcMs: number | null;
    ambiguous: boolean;
    nonexistent: boolean;
    zoneUsed: string | null;
    hasTime: boolean;
}

const VALID_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const VALID_TIME_RE = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/;
const ISO_WITH_TZ_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{1,2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;
const ISO_LOCAL_RE = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}:\d{2}(?::\d{2})?)$/;

interface ExtractedDateClock {
    date?: string;
    time?: string;
    utcMs?: number;
}

/**
 * Extracts a calendar date, wall clock, or explicit UTC instant from plain `HH:mm`,
 * local ISO datetimes (`YYYY-MM-DDTHH:mm`), or zoned ISO strings (`...Z`, `...+02:00`).
 */
export function extractDateAndClock(raw?: string | null): ExtractedDateClock | null {
    const text = (raw || '').trim();
    if (!text) return null;
    if (ISO_WITH_TZ_RE.test(text)) {
        const parsed = Date.parse(text.replace(' ', 'T'));
        if (Number.isFinite(parsed)) return { utcMs: parsed };
    }
    const localM = text.match(ISO_LOCAL_RE);
    if (localM) return { date: localM[1], time: localM[2] };
    if (VALID_TIME_RE.test(text)) return { time: text };
    return null;
}

function findCustomActualField(flight: Partial<Transport>, gate: 'departure' | 'arrival'): string | undefined {
    const fields = flight.customFields;
    if (!Array.isArray(fields) || fields.length === 0) return undefined;
    const isArr = gate === 'arrival';
    const match = fields.find(f => {
        const k = (f?.key || '').trim().toLowerCase();
        return isArr
            ? k === 'actual_arrival' || k.includes('actual arrival')
            : k === 'actual_departure' || k.includes('actual departure');
    });
    const val = match?.value?.trim();
    return val || undefined;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();
const dayOffsetCache = new Map<string, { same: true; offsetMs: number } | { same: false }>();
let zonePlaceCacheGen = -1;
const zonePlaceCache = new Map<string, string | undefined>();
function getFormatter(timeZone: string): Intl.DateTimeFormat {
    let fmt = formatterCache.get(timeZone);
    if (!fmt) {
        fmt = new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
            hourCycle: 'h23',
        });
        formatterCache.set(timeZone, fmt);
    }
    return fmt;
}

function readPartsInZone(utcMs: number, timeZone: string) {
    const parts = getFormatter(timeZone).formatToParts(new Date(utcMs));
    const map: Record<string, string> = {};
    for (const p of parts) map[p.type] = p.value;
    const hr = map.hour === '24' ? '00' : map.hour;
    return {
        year: Number(map.year),
        month: Number(map.month),
        day: Number(map.day),
        hour: Number(hr),
        minute: Number(map.minute),
        second: Number(map.second || '0'),
        asUtcMs: Date.UTC(
            Number(map.year),
            Number(map.month) - 1,
            Number(map.day),
            Number(hr),
            Number(map.minute),
            Number(map.second || '0')
        ),
    };
}

export function formatFlightClock(utcMs: number | null, place: string, explicitZone?: string): string | undefined {
    if (utcMs === null) return undefined;
    const zone = resolveZoneForPlace(place, explicitZone);
    if (zone) {
        try {
            const { hour, minute } = readPartsInZone(utcMs, zone);
            return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
        } catch { /* Fall back to the explicitly labelled UTC clock for invalid saved zones. */ }
    }
    return `${new Date(utcMs).toISOString().slice(11, 16)} UTC`;
}

/**
 * Looks up the IANA timezone for an airport/place code cleanly without external calls.
 */
export function resolveZoneForPlace(place?: string, explicitTz?: string): string | undefined {
    if (explicitTz && explicitTz.includes('/')) return explicitTz;
    const raw = (place || '').trim().toUpperCase();
    if (!raw) return undefined;
    const gen = airportIndexGeneration();
    if (gen !== zonePlaceCacheGen) {
        zonePlaceCacheGen = gen;
        zonePlaceCache.clear();
    }
    if (zonePlaceCache.has(raw)) return zonePlaceCache.get(raw);
    let resolved: string | undefined;
    const codeMatch = raw.match(/^([A-Z]{3})\b/) || raw.match(/\b([A-Z]{3})\b/);
    const code = /^[A-Z]{3}$/.test(raw) ? raw : codeMatch?.[1];
    if (code) {
        resolved = getAirport(code)?.tz || knownZone(code);
    }
    if (!resolved) resolved = getCoordinatesSync(place || '')?.tz || knownZone(raw);
    if (zonePlaceCache.size < 20_000) zonePlaceCache.set(raw, resolved);
    return resolved;
}

/**
 * Two-pass iterative conversion of an airport-local calendar date and time into a UTC instant.
 * Explicitly flags DST fall-back ambiguities (same wall clock occurs twice) and spring-forward
 * gaps (non-existent wall clock). Returns `instant: null` if date is missing or invalid.
 */
export function parseLocalDateTimeInZone(
    dateStr?: string | null,
    timeStr?: string | null,
    timeZoneId?: string | null
): ZonedParseResult {
    const cleanDate = (dateStr || '').trim();
    const dateM = cleanDate.match(VALID_DATE_RE);
    if (!dateM) {
        return { instant: null, utcMs: null, ambiguous: false, nonexistent: false, zoneUsed: timeZoneId || null, hasTime: false };
    }
    const yr = Number(dateM[1]);
    const mo = Number(dateM[2]);
    const dy = Number(dateM[3]);

    // Validate calendar month/day validity (reject 2026-02-30 etc.)
    const checkCal = new Date(Date.UTC(yr, mo - 1, dy));
    if (checkCal.getUTCFullYear() !== yr || checkCal.getUTCMonth() !== mo - 1 || checkCal.getUTCDate() !== dy) {
        return { instant: null, utcMs: null, ambiguous: false, nonexistent: false, zoneUsed: timeZoneId || null, hasTime: false };
    }

    const cleanTime = (timeStr || '').trim();
    const timeM = cleanTime.match(VALID_TIME_RE);
    const hasTime = Boolean(timeM);
    const hr = timeM ? Math.min(23, Math.max(0, Number(timeM[1]))) : 0;
    const min = timeM ? Math.min(59, Math.max(0, Number(timeM[2]))) : 0;
    const sec = timeM && timeM[3] ? Math.min(59, Math.max(0, Number(timeM[3]))) : 0;

    const targetAsUtc = Date.UTC(yr, mo - 1, dy, hr, min, sec);

    if (!timeZoneId) {
        // Without a timezone, fall back to UTC-equivalent instant for deterministic comparison across environments
        return {
            instant: new Date(targetAsUtc),
            utcMs: targetAsUtc,
            ambiguous: false,
            nonexistent: false,
            zoneUsed: null,
            hasTime,
        };
    }

    try {
        const dayKey = `${timeZoneId}|${cleanDate}`;
        let dayInfo = dayOffsetCache.get(dayKey);
        if (!dayInfo) {
            const noonUtc = Date.UTC(yr, mo - 1, dy, 12, 0, 0);
            const tA = noonUtc - 26 * 3_600_000;
            const tB = noonUtc + 26 * 3_600_000;
            const oA = readPartsInZone(tA, timeZoneId).asUtcMs - tA;
            const oB = readPartsInZone(tB, timeZoneId).asUtcMs - tB;
            dayInfo = oA === oB ? { same: true, offsetMs: oA } : { same: false };
            if (dayOffsetCache.size > 30_000) dayOffsetCache.clear();
            dayOffsetCache.set(dayKey, dayInfo);
        }

        if (dayInfo.same) {
            const instantMs = targetAsUtc - dayInfo.offsetMs;
            return {
                instant: new Date(instantMs),
                utcMs: instantMs,
                ambiguous: false,
                nonexistent: false,
                zoneUsed: timeZoneId,
                hasTime,
            };
        }

        // DST transition window: full two-pass convergence + +/- 1h ambiguity/nonexistence detection
        const p1 = readPartsInZone(targetAsUtc, timeZoneId);
        let candidate = targetAsUtc - (p1.asUtcMs - targetAsUtc);
        const p2 = readPartsInZone(candidate, timeZoneId);
        const diff2 = p2.asUtcMs - targetAsUtc;
        if (diff2 !== 0) {
            candidate -= diff2;
        }
        const finalParts = readPartsInZone(candidate, timeZoneId);
        const nonexistent = finalParts.asUtcMs !== targetAsUtc;

        let ambiguous = false;
        if (!nonexistent) {
            const earlier = readPartsInZone(candidate - 3_600_000, timeZoneId);
            const later = readPartsInZone(candidate + 3_600_000, timeZoneId);
            const candidateOffset = finalParts.asUtcMs - candidate;
            const earlierOffset = earlier.asUtcMs - (candidate - 3_600_000);
            const laterOffset = later.asUtcMs - (candidate + 3_600_000);
            if (earlierOffset !== candidateOffset) {
                const altEarlier = candidate - (earlierOffset - candidateOffset);
                if (altEarlier !== candidate && readPartsInZone(altEarlier, timeZoneId).asUtcMs === targetAsUtc) {
                    ambiguous = true;
                }
            }
            if (!ambiguous && laterOffset !== candidateOffset) {
                const altLater = candidate - (laterOffset - candidateOffset);
                if (altLater !== candidate && readPartsInZone(altLater, timeZoneId).asUtcMs === targetAsUtc) {
                    ambiguous = true;
                }
            }
        }

        return {
            instant: new Date(candidate),
            utcMs: candidate,
            ambiguous,
            nonexistent,
            zoneUsed: timeZoneId,
            hasTime,
        };
    } catch {
        return {
            instant: new Date(targetAsUtc),
            utcMs: targetAsUtc,
            ambiguous: false,
            nonexistent: false,
            zoneUsed: null,
            hasTime,
        };
    }
}

/**
 * Returns the UTC timestamp (ms) of the scheduled (or explicit UTC) departure, or `null` if undated.
 */
export function getFlightDepartureUtcMs(flight: Pick<Transport, 'origin' | 'departureDate' | 'departureTime' | 'departureTimezone' | 'scheduledDepartureUtc'>): number | null {
    if (flight.scheduledDepartureUtc) {
        const parsed = Date.parse(flight.scheduledDepartureUtc);
        if (Number.isFinite(parsed)) return parsed;
    }
    if (!flight.departureDate) return null;
    const tz = resolveZoneForPlace(flight.origin, flight.departureTimezone);
    return parseLocalDateTimeInZone(flight.departureDate, flight.departureTime || '00:00', tz).utcMs;
}

/**
 * Returns the UTC timestamp (ms) of the scheduled (or explicit UTC) arrival, or `null` if undated.
 */
export function getFlightArrivalUtcMs(flight: Pick<Transport, 'destination' | 'departureDate' | 'departureTime' | 'arrivalDate' | 'arrivalTime' | 'arrivalTimezone' | 'scheduledArrivalUtc' | 'origin' | 'departureTimezone' | 'scheduledDepartureUtc' | 'duration'>): number | null {
    if (flight.scheduledArrivalUtc) {
        const parsed = Date.parse(flight.scheduledArrivalUtc);
        if (Number.isFinite(parsed)) return parsed;
    }
    const arrDate = flight.arrivalDate || flight.departureDate;
    if (!arrDate) return null;
    if (!flight.arrivalDate && !flight.arrivalTime && flight.duration && flight.duration > 0) {
        const dep = getFlightDepartureUtcMs(flight);
        if (dep != null) return dep + flight.duration * 60_000;
    }
    const tz = resolveZoneForPlace(flight.destination, flight.arrivalTimezone);
    return parseLocalDateTimeInZone(arrDate, flight.arrivalTime || '00:00', tz).utcMs;
}

/**
 * Shifts a YYYY-MM-DD calendar date by `deltaDays`.
 */
export function shiftYmd(ymd: string, deltaDays: number): string {
    const m = (ymd || '').trim().match(VALID_DATE_RE);
    if (!m) return ymd;
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays));
    return d.toISOString().slice(0, 10);
}

/**
 * Resolves the actual local date when an actual time is recorded without an explicit actual date.
 * Example: scheduled `2026-05-10` `23:30`, actual `01:00` -> `2026-05-11` (+90m delay instead of -1350m).
 * Also handles early arrival before midnight: scheduled `00:15`, actual `23:55` -> previous day (-20m).
 */
export function resolveRolloverDate(
    scheduledDate?: string,
    scheduledTime?: string,
    actualTime?: string,
    explicitActualDate?: string
): string | undefined {
    if (explicitActualDate && VALID_DATE_RE.test(explicitActualDate.trim())) return explicitActualDate.trim();
    const parsedActual = extractDateAndClock(actualTime);
    if (parsedActual?.date) return parsedActual.date;
    if (!scheduledDate || !VALID_DATE_RE.test(scheduledDate.trim())) return undefined;
    const parsedSched = extractDateAndClock(scheduledTime);
    const sTime = parsedSched?.time;
    const aTime = parsedActual?.time;
    if (!sTime || !aTime) return scheduledDate.trim();

    const sm = sTime.match(VALID_TIME_RE);
    const am = aTime.match(VALID_TIME_RE);
    if (!sm || !am) return scheduledDate.trim();

    const sMin = Number(sm[1]) * 60 + Number(sm[2]);
    const aMin = Number(am[1]) * 60 + Number(am[2]);
    const rawDiff = aMin - sMin;

    // If raw difference exceeds -12 hours, actual time rolled past midnight onto the next day.
    if (rawDiff < -720) return shiftYmd(scheduledDate, 1);
    // If raw difference exceeds +18 hours, flight departed slightly early before 00:00 local.
    if (rawDiff > 1080) return shiftYmd(scheduledDate, -1);
    return scheduledDate.trim();
}

function resolveActualTimestampUtcMs(flight: Partial<Transport>, gate: 'departure' | 'arrival'): number | null {
    const isArr = gate === 'arrival';
    const explicitUtc = isArr ? flight.actualArrivalUtc : flight.actualDepartureUtc;
    if (explicitUtc) {
        const parsed = Date.parse(explicitUtc);
        if (Number.isFinite(parsed)) return parsed;
    }
    const rawActual = (isArr ? flight.actualArrivalTime : flight.actualDepartureTime) || findCustomActualField(flight, gate);
    const parsedActual = extractDateAndClock(rawActual);
    if (!parsedActual) return null;
    if (parsedActual.utcMs !== undefined) return parsedActual.utcMs;

    const baseDate = isArr ? (flight.arrivalDate || flight.departureDate) : flight.departureDate;
    const explicitDate = isArr ? flight.actualArrivalDate : flight.actualDepartureDate;
    const schedTime = isArr ? flight.arrivalTime : flight.departureTime;
    const date = parsedActual.date
        || resolveRolloverDate(baseDate, schedTime, parsedActual.time, explicitDate);
    if (!date || !parsedActual.time) return null;
    const tz = resolveZoneForPlace((isArr ? flight.destination : flight.origin) || '', isArr ? flight.arrivalTimezone : flight.departureTimezone);
    return parseLocalDateTimeInZone(date, parsedActual.time, tz).utcMs;
}

export function getFlightActualDepartureUtcMs(flight: Partial<Transport>): number | null {
    return resolveActualTimestampUtcMs(flight, 'departure');
}

export function getFlightActualArrivalUtcMs(flight: Partial<Transport>): number | null {
    return resolveActualTimestampUtcMs(flight, 'arrival');
}

export function getFlightEstimatedDepartureUtcMs(flight: Partial<Transport>): number | null {
    if (flight.estimatedDepartureUtc) {
        const parsed = Date.parse(flight.estimatedDepartureUtc);
        if (Number.isFinite(parsed)) return parsed;
    }
    const parsedEst = extractDateAndClock(flight.estimatedDepartureTime);
    if (!parsedEst) return null;
    if (parsedEst.utcMs !== undefined) return parsedEst.utcMs;
    if (!flight.departureDate || !parsedEst.time) return null;
    const date = parsedEst.date || resolveRolloverDate(flight.departureDate, flight.departureTime, parsedEst.time, flight.estimatedDepartureDate);
    if (!date) return null;
    const tz = resolveZoneForPlace(flight.origin || '', flight.departureTimezone);
    return parseLocalDateTimeInZone(date, parsedEst.time, tz).utcMs;
}

export function getFlightEstimatedArrivalUtcMs(flight: Partial<Transport>): number | null {
    if (flight.estimatedArrivalUtc) {
        const parsed = Date.parse(flight.estimatedArrivalUtc);
        if (Number.isFinite(parsed)) return parsed;
    }
    const parsedEst = extractDateAndClock(flight.estimatedArrivalTime);
    if (!parsedEst) return null;
    if (parsedEst.utcMs !== undefined) return parsedEst.utcMs;
    const baseDate = flight.arrivalDate || flight.departureDate;
    if (!baseDate || !parsedEst.time) return null;
    const date = parsedEst.date || resolveRolloverDate(baseDate, flight.arrivalTime, parsedEst.time, flight.estimatedArrivalDate);
    if (!date) return null;
    const tz = resolveZoneForPlace(flight.destination || '', flight.arrivalTimezone);
    return parseLocalDateTimeInZone(date, parsedEst.time, tz).utcMs;
}

/** Actual gate performance requires a recorded clock on both sides of the comparison. */
export function getActualGateDelayMinutes(flight: Transport, gate: 'departure' | 'arrival'): number | null {
    const arrival = gate === 'arrival';
    const utc = arrival ? flight.scheduledArrivalUtc : flight.scheduledDepartureUtc;
    const clock = arrival ? flight.arrivalTime : flight.departureTime;
    const parsedClock = extractDateAndClock(clock);
    if (!Number.isFinite(Date.parse(utc || '')) && !parsedClock) return null;
    const scheduled = arrival ? getFlightArrivalUtcMs(flight) : getFlightDepartureUtcMs(flight);
    const actual = arrival ? getFlightActualArrivalUtcMs(flight) : getFlightActualDepartureUtcMs(flight);
    return scheduled === null || actual === null ? null : Math.round((actual - scheduled) / 60_000);
}

/**
 * Computes arrival or departure delay in minutes using timezone-corrected UTC instants
 * and midnight-rollover awareness. Returns 0 when unknown.
 */
export function computeFlightDelayMinutes(flight: Partial<Transport>): number {
    const schedArr = getFlightArrivalUtcMs(flight as Transport);
    const actualArr = getFlightActualArrivalUtcMs(flight);
    if (schedArr != null && actualArr != null) {
        return Math.round((actualArr - schedArr) / 60_000);
    }
    const estArr = getFlightEstimatedArrivalUtcMs(flight);
    if (schedArr != null && estArr != null) {
        return Math.round((estArr - schedArr) / 60_000);
    }
    const schedDep = getFlightDepartureUtcMs(flight as Transport);
    const actualDep = getFlightActualDepartureUtcMs(flight);
    if (schedDep != null && actualDep != null) {
        return Math.round((actualDep - schedDep) / 60_000);
    }
    const estDep = getFlightEstimatedDepartureUtcMs(flight);
    if (schedDep != null && estDep != null) {
        return Math.round((estDep - schedDep) / 60_000);
    }
    return 0;
}

/**
 * Scheduled gate-to-gate block duration in minutes (saved duration if positive, else UTC instant diff).
 */
export function scheduledBlockMinutes(flight: Partial<Transport>): number | null {
    if (typeof flight.duration === 'number' && flight.duration > 0) return Math.round(flight.duration);
    const dep = getFlightDepartureUtcMs(flight as Transport);
    const arr = getFlightArrivalUtcMs(flight as Transport);
    if (dep == null || arr == null) return null;
    const diff = Math.round((arr - dep) / 60_000);
    return diff > 0 ? diff : null;
}

/**
 * Actual block duration in minutes when both actual departure and actual arrival instants are known.
 */
export function actualBlockMinutes(flight: Partial<Transport>): number | null {
    if (typeof flight.actualBlockMinutes === 'number' && flight.actualBlockMinutes > 0) {
        return Math.round(flight.actualBlockMinutes);
    }
    const dep = getFlightActualDepartureUtcMs(flight);
    const arr = getFlightActualArrivalUtcMs(flight);
    if (dep == null || arr == null) return null;
    const diff = Math.round((arr - dep) / 60_000);
    return diff > 0 ? diff : null;
}

/**
 * Safe sorting helper: dated records sort cleanly by departure UTC ms; undated records sort deterministically last.
 */
export function compareDepartureMs(aMs: number | null, bMs: number | null, asc = true): number {
    if (aMs == null && bMs == null) return 0;
    if (aMs == null) return 1;
    if (bMs == null) return -1;
    return asc ? aMs - bMs : bMs - aMs;
}

/**
 * Strips flight-instance-specific ephemeral fields when cloning/duplicating a leg or creating a return seed (FLT-05).
 */
export function stripEphemeralFlightFields(t: Transport): Partial<Transport> {
    const out: Record<string, unknown> = { ...t };
    const stripKeys = [
        'id', 'version', 'actualDepartureDate', 'actualDepartureTime', 'actualDepartureUtc',
        'actualArrivalDate', 'actualArrivalTime', 'actualArrivalUtc',
        'estimatedDepartureDate', 'estimatedDepartureTime', 'estimatedDepartureUtc',
        'estimatedArrivalDate', 'estimatedArrivalTime', 'estimatedArrivalUtc',
        'departureGate', 'departureTerminal', 'arrivalGate', 'arrivalTerminal', 'arrivalBaggage',
        'tailNumber', 'track', 'flightInstanceId', 'providerIds', 'liveDataSource',
        'operationalStatus', 'completionBasis', 'statusObservedAt', 'statusFreshness',
        'fieldProvenance', 'actualBlockMinutes', 'airborneMinutes', 'userConfirmedFlown',
        'divertedTo', 'seatNumber', 'seatType', 'isExitRow', 'journeyKey', 'passengers',
    ];
    for (const k of stripKeys) delete out[k];
    if (Array.isArray(t.customFields)) {
        out.customFields = t.customFields.filter(cf => !['canceled', 'cancelled', 'actual_departure', 'actual_arrival'].includes(cf.key.toLowerCase()));
    }
    return out as Partial<Transport>;
}
