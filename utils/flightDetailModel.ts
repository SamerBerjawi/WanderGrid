import type { Transport, Trip, User } from '../types';
import {
    formatFlightClock,
    scheduledBlockMinutes,
    actualBlockMinutes,
    computeFlightDelayMinutes,
    getFlightDepartureUtcMs,
    getFlightArrivalUtcMs,
    getFlightActualDepartureUtcMs,
    getFlightActualArrivalUtcMs,
    getFlightEstimatedDepartureUtcMs,
    getFlightEstimatedArrivalUtcMs,
} from './flightTime';
import { canonicalSegmentDistance } from './flightMetrics';
import { cardsForFlight, maskLoyaltyNumber, programLabel } from './loyalty';
import { placeCode, type JourneyRecord } from './journeysModel';

export interface TimetableTimeEntry {
    scheduled?: string;
    estimated?: string;
    actual?: string;
    delayMin?: number | null;
}

export interface DetailedTimetable {
    departure: {
        gate: TimetableTimeEntry;
        takeoff: { scheduled?: string; actual?: string };
        taxiOutMinutes: number | null;
        terminal?: string;
        gateCode?: string;
        timezone?: string;
    };
    arrival: {
        landing: { scheduled?: string; actual?: string };
        gate: TimetableTimeEntry;
        taxiInMinutes: number | null;
        terminal?: string;
        gateCode?: string;
        baggage?: string;
        timezone?: string;
    };
    blockTime: {
        scheduledMinutes: number | null;
        actualMinutes: number | null;
        airborneMinutes: number | null;
        deltaMinutes: number | null;
    };
    hasAnyActual: boolean;
    hasAnyEstimated: boolean;
}

export interface InboundRotationState {
    status: 'live' | 'completed' | 'unavailable';
    normalizedTail: string | null;
    priorFlight: Transport | null;
    turnaroundMinutes: number | null;
    inboundDelayMinutes: number | null;
    atRisk: boolean;
    reason: string;
}

export interface RoutePersonalHistory {
    originCode: string;
    destCode: string;
    directionalCount: number;
    corridorCount: number;
    previousCorridorCount: number;
    totalDistanceKm: number;
    totalFlightMinutes: number;
    airlines: string[];
    otherFlights: Transport[];
}

export interface AirlineCardInfo {
    carrierName: string;
    carrierCode: string | null;
    operatingLabel: string | null;
    flightNumber: string;
    loyaltyCards: Array<{
        memberName: string;
        programLabel: string;
        tier?: string;
        maskedNumber: string;
        rawNumber: string;
    }>;
}

const HISTORICAL_WEATHER_CUTOFF_MS = 12 * 3_600_000;

function parseClockMinutes(hhmm?: string): number | null {
    if (!hhmm) return null;
    const m = hhmm.trim().match(/^(\d{1,2}):(\d{2})/);
    if (!m) return null;
    const hh = Number(m[1]);
    const mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return hh * 60 + mm;
}

function clockDiffMinutes(earlier?: string, later?: string): number | null {
    const a = parseClockMinutes(earlier);
    const b = parseClockMinutes(later);
    if (a === null || b === null) return null;
    let diff = b - a;
    if (diff < -720) diff += 1440;
    if (diff < 0 || diff > 240) return null;
    return diff;
}

function normalizeTail(raw?: string): string | null {
    if (!raw) return null;
    const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    return cleaned.length >= 3 ? cleaned : null;
}

/**
 * Blocks live METAR / today's weather chips for historical flights (>12h post-arrival) or approximate past years.
 */
export function isHistoricalWeatherInapplicable(flight: Partial<Transport>, nowMs = Date.now()): boolean {
    const currentYear = new Date(nowMs).getUTCFullYear();
    if (flight.isApproximate && typeof flight.approximateYear === 'number' && flight.approximateYear < currentYear) {
        return true;
    }

    const observedArrival = getFlightActualArrivalUtcMs(flight) ?? getFlightEstimatedArrivalUtcMs(flight);
    if (observedArrival !== null) return nowMs - observedArrival > HISTORICAL_WEATHER_CUTOFF_MS;

    const schedArr = flight.scheduledArrivalUtc || flight.arrivalTime?.trim()
        ? getFlightArrivalUtcMs(flight as Transport)
        : flight.arrivalDate && /^\d{4}-\d{2}-\d{2}$/.test(flight.arrivalDate.trim())
            ? Date.parse(`${flight.arrivalDate.trim()}T23:59:59Z`)
            : flight.departureDate && /^\d{4}-\d{2}-\d{2}$/.test(flight.departureDate.trim())
                ? Date.parse(`${flight.departureDate.trim()}T23:59:59Z`)
                : null;

    if (schedArr !== null && Number.isFinite(schedArr) && nowMs - schedArr > HISTORICAL_WEATHER_CUTOFF_MS) {
        return true;
    }

    return false;
}

/**
 * Builds gate-to-gate & wheels-off/wheels-on OOOI timetable while strictly keeping Scheduled,
 * Estimated, and Actual fields separate.
 */
export function buildDetailedTimetable(flight: Transport): DetailedTimetable {
    const schedDepMs = flight.departureTime || flight.scheduledDepartureUtc ? getFlightDepartureUtcMs(flight) : null;
    const actualDepMs = getFlightActualDepartureUtcMs(flight);
    const estDepMs = getFlightEstimatedDepartureUtcMs(flight);

    const schedArrMs = flight.arrivalTime || flight.scheduledArrivalUtc ? getFlightArrivalUtcMs(flight) : null;
    const actualArrMs = getFlightActualArrivalUtcMs(flight);
    const estArrMs = getFlightEstimatedArrivalUtcMs(flight);
    const depClock = (ms: number | null) => formatFlightClock(ms, flight.origin, flight.departureTimezone);
    const arrClock = (ms: number | null) => formatFlightClock(ms, flight.destination, flight.arrivalTimezone);

    const depDelayMin =
        schedDepMs !== null && actualDepMs !== null
            ? Math.round((actualDepMs - schedDepMs) / 60_000)
            : schedDepMs !== null && estDepMs !== null
                ? Math.round((estDepMs - schedDepMs) / 60_000)
                : null;

    const arrDelayMin =
        schedArrMs !== null && actualArrMs !== null
            ? Math.round((actualArrMs - schedArrMs) / 60_000)
            : schedArrMs !== null && estArrMs !== null
                ? Math.round((estArrMs - schedArrMs) / 60_000)
                : null;

    const taxiOutMinutes =
        typeof flight.taxiOutMinutes === 'number' && flight.taxiOutMinutes >= 0
            ? Math.round(flight.taxiOutMinutes)
            : clockDiffMinutes(flight.actualDepartureTime, flight.actualTakeoffTime);

    const taxiInMinutes =
        typeof flight.taxiInMinutes === 'number' && flight.taxiInMinutes >= 0
            ? Math.round(flight.taxiInMinutes)
            : clockDiffMinutes(flight.actualLandingTime, flight.actualArrivalTime);

    const schedBlock = scheduledBlockMinutes(flight);
    const actBlock = actualBlockMinutes(flight);
    const airborne =
        typeof flight.airborneMinutes === 'number' && flight.airborneMinutes > 0
            ? Math.round(flight.airborneMinutes)
            : (actBlock !== null && taxiOutMinutes !== null && taxiInMinutes !== null &&
                actBlock > taxiOutMinutes + taxiInMinutes
                  ? actBlock - taxiOutMinutes - taxiInMinutes
                  : null);

    return {
        departure: {
            gate: {
                scheduled: flight.departureTime || depClock(schedDepMs),
                estimated: flight.estimatedDepartureTime || depClock(estDepMs),
                actual: flight.actualDepartureTime || depClock(actualDepMs),
                delayMin: depDelayMin,
            },
            takeoff: {
                scheduled: flight.scheduledTakeoffTime || undefined,
                actual: flight.actualTakeoffTime || undefined,
            },
            taxiOutMinutes,
            terminal: flight.departureTerminal || undefined,
            gateCode: flight.departureGate || undefined,
            timezone: flight.departureTimezone || undefined,
        },
        arrival: {
            landing: {
                scheduled: flight.scheduledLandingTime || undefined,
                actual: flight.actualLandingTime || undefined,
            },
            gate: {
                scheduled: flight.arrivalTime || arrClock(schedArrMs),
                estimated: flight.estimatedArrivalTime || arrClock(estArrMs),
                actual: flight.actualArrivalTime || arrClock(actualArrMs),
                delayMin: arrDelayMin,
            },
            taxiInMinutes,
            terminal: flight.arrivalTerminal || undefined,
            gateCode: flight.arrivalGate || undefined,
            baggage: flight.arrivalBaggage || undefined,
            timezone: flight.arrivalTimezone || undefined,
        },
        blockTime: {
            scheduledMinutes: schedBlock,
            actualMinutes: actBlock,
            airborneMinutes: airborne,
            deltaMinutes: schedBlock !== null && actBlock !== null ? actBlock - schedBlock : null,
        },
        hasAnyActual: Boolean(
            actualDepMs !== null ||
                flight.actualTakeoffTime ||
                flight.actualLandingTime ||
                actualArrMs !== null
        ),
        hasAnyEstimated: estDepMs !== null || estArrMs !== null,
    };
}

/**
 * Matches verified inbound aircraft rotation using tail registration and airport continuity.
 * Never fabricates inbound aircraft links when tail registration is absent or ambiguous.
 */
export function buildInboundRotationState(
    flight: Transport,
    allFlights: Transport[],
    nowMs = Date.now()
): InboundRotationState {
    const tail = normalizeTail(flight.tailNumber);
    const flightDepMs = getFlightDepartureUtcMs(flight);
    const flightArrMs = getFlightActualArrivalUtcMs(flight) ?? getFlightArrivalUtcMs(flight);
    const isCompleted =
        Boolean(flight.actualArrivalTime || flight.actualArrivalUtc || flight.operationalStatus === 'landed') ||
        (flightArrMs !== null && flightArrMs < nowMs - 3_600_000);

    if (!tail) {
        return {
            status: 'unavailable',
            normalizedTail: null,
            priorFlight: null,
            turnaroundMinutes: null,
            inboundDelayMinutes: null,
            atRisk: false,
            reason: 'Tail registration not recorded for this flight',
        };
    }

    if (flightDepMs === null) {
        return {
            status: isCompleted ? 'completed' : 'unavailable',
            normalizedTail: tail,
            priorFlight: null,
            turnaroundMinutes: null,
            inboundDelayMinutes: null,
            atRisk: false,
            reason: 'Departure timestamp needed to match inbound turnaround',
        };
    }

    const targetOrigin = placeCode(flight.origin || '', 'Flight') || (flight.origin || '').trim().toUpperCase();
    const candidates = (allFlights || [])
        .filter(other => {
            if (!other || other.id === flight.id || other.mode !== 'Flight') return false;
            if (other.operationalStatus === 'cancelled') return false;
            if (normalizeTail(other.tailNumber) !== tail) return false;
            const otherDest = placeCode(other.destination || '', 'Flight') || (other.destination || '').trim().toUpperCase();
            if (targetOrigin && otherDest && otherDest !== targetOrigin) return false;
            const otherArrMs = getFlightActualArrivalUtcMs(other) ?? getFlightEstimatedArrivalUtcMs(other) ?? getFlightArrivalUtcMs(other);
            if (otherArrMs === null) return false;
            const gapMs = flightDepMs - otherArrMs;
            return gapMs >= 0 && gapMs <= 24 * 3_600_000;
        })
        .sort((a, b) => {
            const aArr = getFlightActualArrivalUtcMs(a) ?? getFlightArrivalUtcMs(a) ?? 0;
            const bArr = getFlightActualArrivalUtcMs(b) ?? getFlightArrivalUtcMs(b) ?? 0;
            return bArr - aArr;
        });

    if (candidates.length === 0) {
        return {
            status: isCompleted ? 'completed' : 'unavailable',
            normalizedTail: tail,
            priorFlight: null,
            turnaroundMinutes: null,
            inboundDelayMinutes: null,
            atRisk: false,
            reason: isCompleted
                ? `Completed flight operated by ${tail} (no earlier turnaround leg in logbook)`
                : `No prior recorded leg for ${tail} within 24h`,
        };
    }

    const prior = candidates[0];
    const priorArrMs = getFlightActualArrivalUtcMs(prior) ?? getFlightEstimatedArrivalUtcMs(prior) ?? getFlightArrivalUtcMs(prior)!;
    const turnaroundMinutes = Math.round((flightDepMs - priorArrMs) / 60_000);
    const inboundDelay = computeFlightDelayMinutes(prior);
    const atRisk = !isCompleted && (inboundDelay >= 15 || turnaroundMinutes < 45);

    return {
        status: isCompleted ? 'completed' : 'live',
        normalizedTail: tail,
        priorFlight: prior,
        turnaroundMinutes,
        inboundDelayMinutes: inboundDelay,
        atRisk,
        reason: isCompleted
            ? `Historical turnaround from ${placeCode(prior.origin)}`
            : `Inbound ${prior.identifier || tail} arrives ${turnaroundMinutes}m before departure`,
    };
}

/**
 * Summarizes the traveler's personal history on this directional route & bidirectional corridor.
 */
export function buildRoutePersonalHistory(flight: Transport, allFlights: Transport[]): RoutePersonalHistory {
    const originCode = placeCode(flight.origin || '', 'Flight') || (flight.origin || '').trim().toUpperCase() || '—';
    const destCode = placeCode(flight.destination || '', 'Flight') || (flight.destination || '').trim().toUpperCase() || '—';

    const corridorMatches: Transport[] = [];
    let directionalCount = 0;
    let totalDistanceKm = 0;
    let totalFlightMinutes = 0;
    const airlines = new Set<string>();

    for (const f of allFlights || []) {
        if (!f || f.mode !== 'Flight' || f.operationalStatus === 'cancelled') continue;
        const o = placeCode(f.origin || '', 'Flight') || (f.origin || '').trim().toUpperCase();
        const d = placeCode(f.destination || '', 'Flight') || (f.destination || '').trim().toUpperCase();
        if (!o || !d) continue;

        const sameDir = o === originCode && d === destCode;
        const revDir = o === destCode && d === originCode;
        if (!sameDir && !revDir) continue;

        corridorMatches.push(f);
        if (sameDir) directionalCount++;

        const distKm = canonicalSegmentDistance(f).km;
        if (distKm > 0) totalDistanceKm += distKm;
        const mins = actualBlockMinutes(f) ?? scheduledBlockMinutes(f) ?? 0;
        if (mins > 0) totalFlightMinutes += mins;
        if (f.provider?.trim()) airlines.add(f.provider.trim());
    }

    const otherFlights = corridorMatches
        .filter(f => f.id !== flight.id)
        .sort((a, b) => (getFlightDepartureUtcMs(b) ?? 0) - (getFlightDepartureUtcMs(a) ?? 0));

    return {
        originCode,
        destCode,
        directionalCount,
        corridorCount: corridorMatches.length,
        previousCorridorCount: otherFlights.length,
        totalDistanceKm: Math.round(totalDistanceKm),
        totalFlightMinutes: Math.round(totalFlightMinutes),
        airlines: Array.from(airlines),
        otherFlights,
    };
}

/**
 * Builds truthful carrier & frequent-flyer context without fabricating unverified support links/phones.
 */
export function buildAirlineCardInfo(
    recordOrFlight: Pick<JourneyRecord, 'flight' | 'trip'> | Transport,
    members: User[] = []
): AirlineCardInfo {
    const record: Pick<JourneyRecord, 'flight' | 'trip'> & { flight: Transport } =
        'flight' in recordOrFlight
            ? recordOrFlight
            : { flight: recordOrFlight, trip: { id: 'unassigned', name: '' } as Trip };
    const flight: Transport = record.flight;

    const carrierName = flight.provider?.trim() || 'Unknown Airline';
    const identMatch = (flight.identifier || '').trim().toUpperCase().match(/^([A-Z]{2}|[A-Z]\d|\d[A-Z])\s*\d/);
    const carrierCode = (flight.providerCode || identMatch?.[1] || '').trim().toUpperCase() || null;

    let operatingLabel: string | null = null;
    if (flight.operatingCarrier && flight.operatingCarrier.trim().toLowerCase() !== carrierName.toLowerCase()) {
        operatingLabel = flight.operatingFlightNumber
            ? `Operated by ${flight.operatingCarrier.trim()} (${flight.operatingFlightNumber.trim()})`
            : `Operated by ${flight.operatingCarrier.trim()}`;
    } else if (flight.operatingCarrierCode && carrierCode && flight.operatingCarrierCode.toUpperCase() !== carrierCode) {
        operatingLabel = flight.operatingFlightNumber
            ? `Operated by ${flight.operatingCarrierCode.toUpperCase()} ${flight.operatingFlightNumber}`
            : `Operated by ${flight.operatingCarrierCode.toUpperCase()}`;
    }

    const matchedCards = cardsForFlight(record, members).map(({ member, program }) => ({
        memberName: member.name,
        programLabel: programLabel(program),
        tier: program.tier?.trim() || undefined,
        maskedNumber: maskLoyaltyNumber(program.number),
        rawNumber: program.number.trim(),
    }));

    return {
        carrierName,
        carrierCode,
        operatingLabel,
        flightNumber: flight.identifier?.trim() || '—',
        loyaltyCards: matchedCards,
    };
}
