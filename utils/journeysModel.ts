import type { FlightBookingStatus, FlightCompletionBasis, FlightOperationalStatus, Transport, Trip } from '../types';
import { calculateDistance, getCoordinatesSync } from '../services/geocoding';
import { getPhysicalRunwaysSync } from '../services/airportRunwayDataset';
import { knownZone } from '../services/timezone';
import { resolveLegEnd } from './mapPoints';
import { footprintKg } from './footprint';
import { getCarrierName, getCityName, getFlightStatusTags, parseLocalDateInTimezone } from './flightData';
import {
    compareDepartureMs,
    computeFlightDelayMinutes,
    getFlightActualArrivalUtcMs,
    getFlightArrivalUtcMs,
    getFlightDepartureUtcMs,
    getFlightEstimatedArrivalUtcMs,
    resolveZoneForPlace,
} from './flightTime';
import { hasPassengerOverlap, resolveSegmentPassengers } from './flightScope';
import { includedItemCost } from './tripPeople';

/**
 * What the Flights and Road trips pages (and their sheet, table and board) need to know about one
 * journey: its status now, how long and how far it is, how a list sorts, and the totals shown in the
 * header. Mode-aware, so the same code serves flights, trains, buses, ferries and cars.
 */

export type JourneyRecord = { flight: Transport; trip: Trip };

export const isIndependent = (tripId: string) => tripId === 'unassigned' || tripId.startsWith('unassigned');

/**
 * Splits updated flights into `/api/batch` `upsertFlights` (standalone flights) and `upsertTrips`
 * (flights embedded inside a trip's `transports` array).
 */
export function partitionFlightUpdates(
    updates: ReadonlyArray<{ rec: JourneyRecord; nextFlight: Transport }>,
): { upsertTrips: Trip[]; upsertFlights: Transport[] } {
    const upsertFlights: Transport[] = [];
    const touchedTrips = new Map<string, Trip>();
    for (const { rec, nextFlight } of updates) {
        if (isIndependent(rec.trip.id)) {
            upsertFlights.push(nextFlight);
            continue;
        }
        let trip = touchedTrips.get(rec.trip.id);
        if (!trip) {
            trip = { ...rec.trip, transports: [...(rec.trip.transports || [])] };
            touchedTrips.set(trip.id, trip);
        }
        trip.transports = (trip.transports || []).map(t => (t.id === nextFlight.id ? nextFlight : t));
    }
    return { upsertTrips: Array.from(touchedTrips.values()), upsertFlights };
}

/**
 * IATA-style code when the value is short, otherwise the start of the place name. For a land or sea journey
 * (`mode` other than Flight) there are no codes: the label is the place's own name up to the first comma
 * ("Amsterdam", "Gare du Nord"), shortened with an ellipsis when it is long.
 */
export const placeCode = (value: string, mode?: string): string => {
    const v = (value || '').trim();
    if (!v) return '—';
    if (mode && mode !== 'Flight') {
        const name = v.split(/[,(]/)[0].trim() || v;
        return name.length <= 16 ? name : `${name.slice(0, 15)}…`;
    }
    if (/^[A-Za-z]{3,4}$/.test(v)) return v.toUpperCase();
    const paren = v.match(/\(([A-Za-z]{3,4})\)\s*$/);
    if (paren) return paren[1].toUpperCase();
    const head = v.split(/[,(\-–]/)[0].trim();
    return (head.length <= 4 ? head : head.slice(0, 3)).toUpperCase();
};

/** A readable place: the city for an airport code, the text itself otherwise. */
export const placeName = (value: string): string => {
    const v = (value || '').trim();
    if (!v) return '';
    return /^[A-Za-z]{3}$/.test(v) ? getCityName(v) || v : v;
};

export const carrierLabel = (t: Transport): string => (t.mode === 'Flight' ? getCarrierName(t.provider) || t.provider : t.provider) || '';

const depMs = (t: Transport) => getFlightDepartureUtcMs(t) ?? NaN;
const arrMs = (t: Transport) => getFlightArrivalUtcMs(t) ?? NaN;

/** Minutes the journey takes: the saved duration, or the gap between departure and arrival. */
export const journeyMinutes = (t: Transport): number => {
    if (t.duration && t.duration > 0) return t.duration;
    const gap = Math.round((arrMs(t) - depMs(t)) / 60000);
    return Number.isFinite(gap) && gap > 0 ? gap : 0;
};

export const formatMinutes = (minutes: number): string => {
    if (!minutes) return '—';
    const h = Math.floor(minutes / 60);
    const m = Math.round(minutes % 60);
    if (h === 0) return `${m}m`;
    return m === 0 ? `${h}h` : `${h}h ${m}m`;
};

type Point = { lat: number; lng: number; countryCode?: string };
const pointOf = (text: string, lat?: number, lng?: number): Point | undefined => {
    const known = getCoordinatesSync(text);
    const resolved = resolveLegEnd(text, lat, lng, () => known);
    if (!resolved) return undefined;
    return { lat: resolved[1], lng: resolved[0], countryCode: known?.countryCode };
};

/** Great-circle distance in km from the two places (saved distance first); 0 when a place can't be found. */
const kmCache = new Map<string, number>();
/** How much longer the real route is than the straight line, by mode (roads wind, rails less, sea lanes go round land). Flights fly the straight line. */
export const CIRCUITY: Record<string, number> = { Train: 1.2, Bus: 1.3, 'Car Rental': 1.3, 'Personal Car': 1.3, Ferry: 1.15, Cruise: 1.25 };

export const journeyKm = (t: Transport): number => {
    if (t.distance && t.distance > 0) return t.distance;
    // Looking two places up for every row on every render is slow for a long log: remember the answer.
    const key = `${getPhysicalRunwaysSync() ? '1' : '0'}|${t.origin}|${t.destination}|${t.originLat}|${t.originLng}|${t.destLat}|${t.destLng}`;
    const hit = kmCache.get(key);
    if (hit !== undefined) return hit;
    const a = pointOf(t.origin, t.originLat, t.originLng);
    const b = pointOf(t.destination, t.destLat, t.destLng);
    const km = a && b ? calculateDistance(a.lat, a.lng, b.lat, b.lng) * (t.mode === 'Flight' || !t.mode ? 1 : CIRCUITY[t.mode] ?? 1.25) : 0;
    if (km > 0) kmCache.set(key, km);
    return km;
};

export type JourneyState = 'scheduled' | 'travelling' | 'done' | 'cancelled';
export interface JourneyStatus {
    state: JourneyState;
    label: string;
    /** Minutes late (positive) or early (negative) against the schedule; 0 when on time or unknown. */
    delay: number;
    operationalState?: FlightOperationalStatus;
    bookingState?: FlightBookingStatus;
    confidence?: FlightCompletionBasis;
    isEstimated?: boolean;
    divertedTo?: string;
}

/** Minutes the arrival (or departure) differs from the schedule, timezone-corrected and rollover-safe. */
export const journeyDelay = (t: Transport): number => computeFlightDelayMinutes(t);

export const journeyStatus = (t: Transport, now = Date.now()): JourneyStatus => {
    const flight = t.mode === 'Flight';
    const bookingState: FlightBookingStatus = t.bookingStatus
        ?? (t.plan?.priority && t.plan.priority !== 'planned' && t.plan.bookingStatus !== 'booked' && t.plan.bookingStatus !== 'paid' ? 'planned' : 'booked');

    if (t.operationalStatus === 'cancelled' || getFlightStatusTags(t).label === 'CANCELED') {
        const opCancelled = t.operationalStatus === 'cancelled' || getFlightStatusTags(t).label === 'CANCELED';
        const bookingOnly = !t.operationalStatus && (bookingState === 'cancelled' || bookingState === 'refunded');
        return {
            state: 'cancelled',
            label: bookingOnly ? 'Booking cancelled' : 'Cancelled',
            delay: 0,
            operationalState: opCancelled ? 'cancelled' : 'unknown',
            bookingState: bookingOnly ? bookingState : t.bookingStatus,
            confidence: 'user_confirmed',
        };
    }
    if (bookingState === 'cancelled' || bookingState === 'refunded') {
        return {
            state: 'cancelled',
            label: bookingState === 'refunded' ? 'Refunded' : 'Booking cancelled',
            delay: 0,
            operationalState: t.operationalStatus || 'unknown',
            bookingState,
            confidence: 'user_confirmed',
        };
    }

    const delay = journeyDelay(t);
    const dep = depMs(t);
    const arr = arrMs(t);
    const estArr = getFlightEstimatedArrivalUtcMs(t);
    const actualArrival = flight ? getFlightActualArrivalUtcMs(t) : null;
    const effectiveArr = actualArrival ?? (estArr ?? (delay > 0 && Number.isFinite(arr) ? arr + delay * 60_000 : arr));

    if (t.operationalStatus === 'diverted') {
        return {
            state: 'done',
            label: t.divertedTo ? `Diverted → ${placeCode(t.divertedTo)}` : 'Diverted',
            delay,
            operationalState: 'diverted',
            bookingState,
            confidence: 'verified',
            divertedTo: t.divertedTo,
        };
    }
    if (t.operationalStatus === 'returned') {
        return { state: 'done', label: 'Returned', delay, operationalState: 'returned', bookingState, confidence: 'verified' };
    }
    if (t.operationalStatus === 'landed' || t.operationalStatus === 'arrived' || (flight ? actualArrival !== null : Boolean(t.actualArrivalTime)) || Boolean(t.userConfirmedFlown)) {
        return {
            state: 'done',
            label: flight ? 'Landed' : 'Arrived',
            delay,
            operationalState: t.operationalStatus === 'arrived' ? 'arrived' : 'landed',
            bookingState,
            confidence: t.userConfirmedFlown ? 'user_confirmed' : 'verified',
        };
    }
    if (t.operationalStatus === 'en_route' || t.operationalStatus === 'departed') {
        return {
            state: 'travelling',
            label: flight ? 'In the air' : 'On the way',
            delay,
            operationalState: t.operationalStatus,
            bookingState,
            confidence: 'verified',
        };
    }

    if (!Number.isFinite(dep)) {
        return {
            state: 'scheduled',
            label: 'Undated',
            delay: 0,
            operationalState: 'unknown',
            bookingState,
            confidence: 'unknown',
        };
    }

    if (t.operationalStatus === 'delayed' && !t.actualArrivalTime && !t.userConfirmedFlown) {
        if (t.actualDepartureTime) {
            return { state: 'travelling', label: flight ? 'In the air · delayed' : 'Delayed', delay, operationalState: 'delayed', bookingState, confidence: 'estimated', isEstimated: true };
        }
        return { state: 'scheduled', label: 'Delayed', delay, operationalState: 'delayed', bookingState, confidence: 'estimated', isEstimated: true };
    }

    if (Number.isFinite(effectiveArr) && effectiveArr <= now) {
        const hoursSince = (now - effectiveArr) / 3_600_000;
        const estimatedOnly = hoursSince <= 24;
        return {
            state: 'done',
            label: flight ? (estimatedOnly ? 'Est. landed' : 'Landed') : 'Arrived',
            delay,
            operationalState: 'landed',
            bookingState,
            confidence: t.completionBasis || (estimatedOnly ? 'estimated' : 'inferred'),
            isEstimated: estimatedOnly,
        };
    }

    if (dep <= now) {
        // Delayed flights still past scheduled departure but before expected arrival stay in-flight / delayed
        if (t.operationalStatus === 'delayed' && !t.actualDepartureTime) {
            return { state: 'scheduled', label: 'Delayed', delay, operationalState: 'delayed', bookingState, confidence: 'estimated', isEstimated: true };
        }
        return {
            state: 'travelling',
            label: flight ? 'In the air' : 'On the way',
            delay,
            operationalState: 'en_route',
            bookingState,
            confidence: 'estimated',
            isEstimated: true,
        };
    }

    return {
        state: 'scheduled',
        label: t.operationalStatus === 'boarding' ? 'Boarding' : t.operationalStatus === 'delayed' || delay >= 15 ? 'Delayed' : 'Scheduled',
        delay,
        operationalState: t.operationalStatus || (delay >= 15 ? 'delayed' : 'scheduled'),
        bookingState,
        confidence: t.operationalStatus ? 'verified' : 'estimated',
    };
};

/** Days from now to departure (negative when it has left, NaN if undated). */
export const daysToDeparture = (t: Transport, now = Date.now()): number => {
    const dep = depMs(t);
    return Number.isFinite(dep) ? Math.ceil((dep - now) / 86_400_000) : NaN;
};

export type JourneySortKey = 'date' | 'journey' | 'route' | 'duration' | 'distance' | 'cost';
export const SORT_LABEL: Record<JourneySortKey, string> = { date: 'Date', journey: 'Airline', route: 'Route', duration: 'Duration', distance: 'Distance', cost: 'Cost' };

/** Sorts records for the table and board. Date sorts by departure (undated last); everything else falls back to date. */
export const sortJourneys = (items: JourneyRecord[], key: JourneySortKey, asc: boolean): JourneyRecord[] => {
    const value = (r: JourneyRecord): number | string => {
        const t = r.flight;
        switch (key) {
            case 'journey': return `${carrierLabel(t).toLowerCase()} ${t.identifier || ''}`;
            case 'route': return `${placeCode(t.origin, t.mode)} ${placeCode(t.destination, t.mode)}`;
            case 'duration': return journeyMinutes(t);
            case 'distance': return journeyKm(t);
            case 'cost': return t.cost || 0;
            default: {
                const ms = depMs(t);
                return Number.isFinite(ms) ? ms : (asc ? Number.POSITIVE_INFINITY : Number.NEGATIVE_INFINITY);
            }
        }
    };
    const dir = asc ? 1 : -1;
    return [...items].sort((a, b) => {
        const va = value(a), vb = value(b);
        if (va < vb) return -dir;
        if (va > vb) return dir;
        const ma = depMs(a.flight), mb = depMs(b.flight);
        return compareDepartureMs(Number.isFinite(ma) ? ma : null, Number.isFinite(mb) ? mb : null, asc);
    });
};

export interface JourneyTotals {
    count: number;
    upcoming: number;
    cancelled?: number;
    flownCount?: number;
    flownKm?: number;
    flownMinutes?: number;
    costBearingCount?: number;
    km: number;
    minutes: number;
    airports: number;
    carriers: number;
    countries: number;
    cost: number;
}

const EARTH_KM = 40075;
export const aroundTheWorld = (km: number) => km / EARTH_KM;

/** The totals of a list of journeys. Cancelled segments are excluded from count, distance, time, places and cost. */
export const journeyTotals = (items: JourneyRecord[], now = Date.now()): JourneyTotals => {
    const places = new Set<string>();
    const carriers = new Set<string>();
    const countries = new Set<string>();
    const seenCostGroups = new Set<string>();
    let count = 0, km = 0, minutes = 0, upcoming = 0, cancelled = 0, cost = 0, costBearingCount = 0;
    let flownCount = 0, flownKm = 0, flownMinutes = 0;
    for (const { flight: t, trip } of items) {
        const st = journeyStatus(t, now);
        if (st.state === 'cancelled') { cancelled += 1; continue; }
        count += 1;
        const dep = depMs(t);
        if (Number.isFinite(dep) && dep >= now) upcoming += 1;
        const segKm = journeyKm(t);
        const segMin = journeyMinutes(t);
        km += segKm;
        minutes += segMin;
        if (st.state === 'done') {
            flownCount += 1;
            flownKm += segKm;
            flownMinutes += segMin;
        }
        const segCost = includedItemCost(t, isIndependent(trip.id) ? undefined : trip);
        if (segCost > 0) {
            if (!t.ticketCostGroupId || !seenCostGroups.has(t.ticketCostGroupId)) {
                if (t.ticketCostGroupId) seenCostGroups.add(t.ticketCostGroupId);
                cost += segCost;
                costBearingCount += 1;
            }
        }
        [t.origin, t.destination].forEach(p => { if (p?.trim()) places.add(placeCode(p, t.mode)); });
        if (t.provider?.trim()) carriers.add(carrierLabel(t).toLowerCase());
        const a = pointOf(t.origin, t.originLat, t.originLng);
        const b = pointOf(t.destination, t.destLat, t.destLng);
        [a, b].forEach(p => { if (p?.countryCode) countries.add(p.countryCode.toUpperCase()); });
    }
    return {
        count, upcoming, cancelled, flownCount, flownKm, flownMinutes, costBearingCount,
        km, minutes, airports: places.size, carriers: carriers.size, countries: countries.size, cost,
    };
};

/* ------------------------------------------------------------------ */
/* Years, journeys (flights that belong together) and layovers         */
/* ------------------------------------------------------------------ */

export const yearOf = (r: JourneyRecord): string => (r.flight.departureDate || '').slice(0, 4) || 'Undated';

export interface YearTotals { year: string; count: number; km: number; minutes: number; cost: number; co2: number }

/** A rule-of-thumb estimate (kg CO₂ for one passenger) from distance and cabin; not a measured figure. */
export const flightCo2 = (t: Transport): number => {
    if (journeyStatus(t).state === 'cancelled') return 0;
    return Math.round(footprintKg(t));
};

export const totalCo2 = (items: JourneyRecord[]): number => items.reduce((n, r) => n + flightCo2(r.flight), 0);

export interface RouteTally { key: string; from: string; to: string; count: number; km: number }

/** The route flown most often; a pair counts both ways (AMS→JFK and JFK→AMS are one route). */
export const mostFlownRoute = (items: JourneyRecord[]): RouteTally | null => {
    const map = new Map<string, RouteTally>();
    for (const r of items) {
        const { origin, destination } = r.flight;
        if (!origin?.trim() || !destination?.trim() || journeyStatus(r.flight).state === 'cancelled') continue;
        const a = placeCode(origin), b = placeCode(destination);
        if (a === b) continue;
        const [from, to] = a < b ? [a, b] : [b, a];
        const key = `${from}-${to}`;
        const row = map.get(key) ?? { key, from, to, count: 0, km: 0 };
        row.count += 1;
        row.km += journeyKm(r.flight);
        map.set(key, row);
    }
    return [...map.values()].sort((x, y) => y.count - x.count || y.km - x.km)[0] ?? null;
};

/** Percent change from the previous year to this one; null when there is nothing to compare with. */
export const yearChange = (years: YearTotals[], key: 'count' | 'km' | 'minutes' | 'cost' | 'co2', year: string): number | null => {
    const now = years.find(y => y.year === year);
    const before = years.find(y => y.year === String(Number(year) - 1));
    if (!now || !before || before[key] <= 0) return null;
    return Math.round(((now[key] - before[key]) / before[key]) * 100);
};

/** Flights, kilometres and time per year, oldest first, with the years in between that have none. */
export const totalsByYear = (items: JourneyRecord[]): YearTotals[] => {
    const map = new Map<string, YearTotals>();
    for (const r of items) {
        if (journeyStatus(r.flight).state === 'cancelled') continue;
        const year = yearOf(r);
        if (!/^\d{4}$/.test(year)) continue;
        const row = map.get(year) ?? { year, count: 0, km: 0, minutes: 0, cost: 0, co2: 0 };
        row.count += 1;
        row.co2 += flightCo2(r.flight);
        row.km += journeyKm(r.flight);
        row.minutes += journeyMinutes(r.flight);
        row.cost += includedItemCost(r.flight, isIndependent(r.trip.id) ? undefined : r.trip);
        map.set(year, row);
    }
    const years = [...map.keys()].map(Number).sort((a, b) => a - b);
    if (years.length === 0) return [];
    const out: YearTotals[] = [];
    for (let y = years[0]; y <= years[years.length - 1]; y++) out.push(map.get(String(y)) ?? { year: String(y), count: 0, km: 0, minutes: 0, cost: 0, co2: 0 });
    return out;
};

/** Minutes between one leg's arrival and the next leg's departure when they meet at the same place; 0 otherwise. */
export const layoverMinutes = (a: Transport, b: Transport): number => {
    if (!a.destination || !b.origin || a.destination.trim().toUpperCase() !== b.origin.trim().toUpperCase()) return 0;
    const gap = Math.floor((depMs(b) - arrMs(a)) / 60000);
    return Number.isFinite(gap) && gap > 0 ? gap : 0;
};

/** Splits chronological legs into the way out and the way back: the turnaround is the longest stay before a leg that returns to the start. */
export const splitLegs = (legs: JourneyRecord[]): { outbound: JourneyRecord[]; returns: JourneyRecord[] } => {
    const sorted = [...legs].sort((a, b) => depMs(a.flight) - depMs(b.flight));
    if (sorted.length < 2) return { outbound: sorted, returns: [] };
    const home = sorted[0].flight.origin;
    if (!sorted.some((r, i) => i > 0 && r.flight.destination === home)) return { outbound: sorted, returns: [] };
    let best = 1;
    let longest = -1;
    for (let k = 1; k < sorted.length; k++) {
        if (!sorted.slice(k).some(r => r.flight.destination === home)) continue;
        const stay = depMs(sorted[k].flight) - arrMs(sorted[k - 1].flight);
        if (stay > longest) { longest = stay; best = k; }
    }
    return { outbound: sorted.slice(0, best), returns: sorted.slice(best) };
};

/** What a journey is: one-way flights joined by connections, there and back, or several cities. */
export type JourneyShape = 'connection' | 'round-trip' | 'multi-city';

export interface JourneyGroup {
    id: string;
    trip: Trip;
    /** Chronological. */
    legs: JourneyRecord[];
    outbound: JourneyRecord[];
    returns: JourneyRecord[];
    shape: JourneyShape;
    /** Changes of plane inside a leg of the journey (connections of 24 hours or less). */
    stops: number;
    /** Where the group came from: a trip, a shared booking or itinerary, or found by matching the flights up. */
    source: 'trip' | 'booking' | 'detected' | 'manual';
}

export type JourneyUnit = { kind: 'single'; rec: JourneyRecord } | { kind: 'journey'; group: JourneyGroup };

/** The longest wait that still counts as a connection, and the longest stay between legs of one multi-city or return journey. */
const CONNECTION_MS = 24 * 3_600_000;
const STAY_MS = 21 * 86_400_000;
const SAME = (a: string, b: string, mode?: string) => placeCode(a, mode).toLowerCase() === placeCode(b, mode).toLowerCase();

const rejectedBetween = (a: Transport, b: Transport): boolean =>
    Boolean(a.rejectedJourneyPairs?.includes(b.id) || b.rejectedJourneyPairs?.includes(a.id));

/**
 * Finds the journeys among loose independent dated flights (not cancelled, not undated).
 * Uses an origin-indexed binary search map so 50,000-segment logs run in O(N log N).
 */
const detect = (flights: JourneyRecord[]): JourneyRecord[][] => {
    const dated = flights
        .filter(r => journeyStatus(r.flight).state !== 'cancelled' && Number.isFinite(depMs(r.flight)) && Number.isFinite(arrMs(r.flight)))
        .map(r => ({ r, dep: depMs(r.flight), arr: arrMs(r.flight), org: placeCode(r.flight.origin, r.flight.mode).toLowerCase(), dst: placeCode(r.flight.destination, r.flight.mode).toLowerCase() }))
        .sort((a, b) => a.dep - b.dep);

    const byOrigin = new Map<string, typeof dated>();
    for (const item of dated) {
        let bucket = byOrigin.get(item.org);
        if (!bucket) { bucket = []; byOrigin.set(item.org, bucket); }
        bucket.push(item);
    }

    const used = new Set<string>();
    const out: JourneyRecord[][] = [];

    const nextLeg = (last: typeof dated[number], maxGap: number): typeof dated[number] | undefined => {
        const candidates = byOrigin.get(last.dst);
        if (!candidates || candidates.length === 0) return undefined;
        // Binary search for first candidate with dep >= last.arr
        let lo = 0, hi = candidates.length;
        while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (candidates[mid].dep < last.arr) lo = mid + 1; else hi = mid;
        }
        const limit = last.arr + maxGap;
        for (let idx = lo; idx < candidates.length && candidates[idx].dep <= limit; idx++) {
            const c = candidates[idx];
            if (used.has(c.r.flight.id) || c.r.flight.id === last.r.flight.id) continue;
            if (rejectedBetween(last.r.flight, c.r.flight)) continue;
            if (!hasPassengerOverlap(last.r, c.r)) continue;
            return c;
        }
        return undefined;
    };

    for (const first of dated) {
        if (used.has(first.r.flight.id)) continue;
        const take = (list: typeof dated) => { list.forEach(x => used.add(x.r.flight.id)); out.push(list.map(x => x.r)); };

        const chain = [first];
        used.add(first.r.flight.id);
        let guard = 0;
        while (guard++ < 12) {
            const n = nextLeg(chain[chain.length - 1], STAY_MS);
            if (!n) break;
            chain.push(n);
            used.add(n.r.flight.id);
            if (n.dst === first.org) break;
        }
        chain.forEach(x => used.delete(x.r.flight.id));
        const home = chain.length > 1 && chain[chain.length - 1].dst === first.org;
        if (home) { take(chain); continue; }

        const conn = [first];
        used.add(first.r.flight.id);
        let connGuard = 0;
        while (connGuard++ < 12) {
            const n = nextLeg(conn[conn.length - 1], CONNECTION_MS);
            if (!n) break;
            conn.push(n);
            used.add(n.r.flight.id);
        }
        conn.forEach(x => used.delete(x.r.flight.id));
        take(conn);
    }
    return out.filter(g => g.length > 1);
};

/** Shape and stop count of a chronological set of legs. */
const describe = (legs: JourneyRecord[]): { shape: JourneyShape; stops: number; outbound: JourneyRecord[]; returns: JourneyRecord[] } => {
    const s = splitLegs(legs);
    const home = legs.length > 1 && SAME(legs[legs.length - 1].flight.destination, legs[0].flight.origin, legs[legs.length - 1].flight.mode);
    let stops = 0;
    legs.forEach((r, i) => { if (i > 0 && SAME(r.flight.origin, legs[i - 1].flight.destination, r.flight.mode) && depMs(r.flight) - arrMs(legs[i - 1].flight) <= CONNECTION_MS) stops += 1; });
    // Where the person stayed: a leg's destination when the next leg leaves later than a connection (or there is no next leg).
    const stays = new Set<string>();
    legs.forEach((r, i) => {
        const next = legs[i + 1];
        const connects = next && SAME(next.flight.origin, r.flight.destination, next.flight.mode) && depMs(next.flight) - arrMs(r.flight) <= CONNECTION_MS;
        const end = placeCode(r.flight.destination, r.flight.mode);
        if (!connects && end !== placeCode(legs[0].flight.origin, legs[0].flight.mode)) stays.add(end);
    });
    const shape: JourneyShape = stays.size >= 2 ? 'multi-city' : home && s.returns.length ? 'round-trip' : 'connection';
    return { shape, stops, outbound: s.outbound, returns: s.returns };
};

/**
 * Flights that belong together, so a journey reads as one row: the flights of one trip; independent flights
 * on the same booking (itinerary or confirmation code); and, for the rest, connections, returns and
 * multi-city journeys found by matching airports and dates (see `detect`). Two or more make a journey; the
 * rest stay single. The order of `items` is kept, each journey sitting where its first flight was.
 */
const PNR_MAX_WINDOW_MS = 45 * 86_400_000;

export const groupJourneys = (items: JourneyRecord[]): JourneyUnit[] => {
    const keyOf = (r: JourneyRecord): { key: string; source: JourneyGroup['source'] } | null => {
        if (!isIndependent(r.trip.id)) {
            if (r.flight.bookingGroupId) return { key: `trip:${r.trip.id}:bg:${r.flight.bookingGroupId}`, source: 'trip' };
            return { key: `trip:${r.trip.id}`, source: 'trip' };
        }
        if (journeyStatus(r.flight).state === 'cancelled' || !Number.isFinite(depMs(r.flight))) return null;
        if (r.flight.confirmationCode?.trim()) {
            const pnr = r.flight.confirmationCode.trim().toUpperCase();
            return { key: `pnr:${pnr}`, source: 'booking' };
        }
        if (r.flight.itineraryId) return { key: `it:${r.flight.itineraryId}`, source: 'booking' };
        return null;
    };
    // Choices made by hand come first: "alone" legs stay single, and legs sharing a `j:` key form one journey.
    const manual = new Map<string, JourneyRecord[]>();
    for (const r of items) { const k = r.flight.journeyKey; if (k?.startsWith('j:')) manual.set(k, [...(manual.get(k) || []), r]); }
    const joined = new Set<string>();
    for (const list of manual.values()) if (list.length >= 2) list.forEach(r => joined.add(r.flight.id));
    const pool = items.filter(r => r.flight.journeyKey !== 'alone' && !joined.has(r.flight.id));
    const buckets = new Map<string, { list: JourneyRecord[]; source: JourneyGroup['source'] }>();
    for (const r of pool) {
        const k = keyOf(r);
        if (k) { const b = buckets.get(k.key) ?? { list: [], source: k.source }; b.list.push(r); buckets.set(k.key, b); }
    }
    const placed = new Set<string>();
    const groups: { id: string; list: JourneyRecord[]; source: JourneyGroup['source']; trip: Trip }[] = [];
    for (const [id, b] of buckets) {
        if (b.list.length < 2) continue;
        if (b.source === 'booking' && id.startsWith('pnr:')) {
            // Split booking buckets if spans exceed 45 days or have disjoint travelers
            const sorted = [...b.list].sort((a, c) => (depMs(a.flight) || 0) - (depMs(c.flight) || 0));
            const subClusters: JourneyRecord[][] = [];
            for (const rec of sorted) {
                const match = subClusters.find(cl => {
                    const tail = cl[cl.length - 1];
                    const tA = depMs(tail.flight), tB = depMs(rec.flight);
                    const within = Number.isFinite(tA) && Number.isFinite(tB) && Math.abs(tB - tA) <= PNR_MAX_WINDOW_MS;
                    return within && hasPassengerOverlap(tail, rec) && !rejectedBetween(tail.flight, rec.flight);
                });
                if (match) match.push(rec); else subClusters.push([rec]);
            }
            subClusters.forEach((cl, idx) => {
                if (cl.length < 2) return;
                cl.forEach(r => placed.add(r.flight.id));
                groups.push({ id: idx === 0 ? id : `${id}#${idx}`, list: cl, source: 'booking', trip: cl[0].trip });
            });
            continue;
        }
        b.list.forEach(r => placed.add(r.flight.id));
        groups.push({ id, list: b.list, source: b.source, trip: b.list[0].trip });
    }
    for (const [id, list] of manual) {
        if (list.length < 2) continue;
        list.forEach(r => placed.add(r.flight.id));
        groups.push({ id, list, source: 'manual', trip: list[0].trip });
    }
    const loose = pool.filter(r => isIndependent(r.trip.id) && !placed.has(r.flight.id));
    for (const list of detect(loose)) {
        const sorted = [...list].sort((a, b) => (depMs(a.flight) || 0) - (depMs(b.flight) || 0));
        list.forEach(r => placed.add(r.flight.id));
        groups.push({ id: `auto:${sorted[0].flight.id}`, list, source: 'detected', trip: sorted[0].trip });
    }
    const byFlight = new Map<string, typeof groups[number]>();
    groups.forEach(g => g.list.forEach(r => byFlight.set(r.flight.id, g)));
    const seen = new Set<string>();
    const out: JourneyUnit[] = [];
    for (const r of items) {
        const g = byFlight.get(r.flight.id);
        if (!g) { out.push({ kind: 'single', rec: r }); continue; }
        if (seen.has(g.id)) continue;
        seen.add(g.id);
        const legs = [...g.list].sort((a, b) => compareDepartureMs(Number.isFinite(depMs(a.flight)) ? depMs(a.flight) : null, Number.isFinite(depMs(b.flight)) ? depMs(b.flight) : null, true));
        out.push({ kind: 'journey', group: { id: g.id, trip: g.trip, legs, source: g.source, ...describe(legs) } });
    }
    return out;
};

/**
 * Projects filtered `matchingIds` onto canonical `allUnits` so filtering preserves journey identity,
 * route titles, and hidden-segment counts instead of fracturing groups (FLT-07).
 */
export const projectGroupedJourneys = (
    allUnits: JourneyUnit[],
    matchingIds: Set<string>,
    mode: 'matching_segments' | 'whole_journeys' = 'matching_segments'
): { units: JourneyUnit[]; hiddenSegmentsByGroup: Record<string, number> } => {
    const units: JourneyUnit[] = [];
    const hiddenSegmentsByGroup: Record<string, number> = {};
    for (const u of allUnits) {
        if (u.kind === 'single') {
            if (matchingIds.has(u.rec.flight.id)) units.push(u);
            continue;
        }
        const matchedLegs = u.group.legs.filter(l => matchingIds.has(l.flight.id));
        if (matchedLegs.length === 0) continue;
        const hidden = u.group.legs.length - matchedLegs.length;
        if (hidden > 0) hiddenSegmentsByGroup[u.group.id] = hidden;
        if (mode === 'whole_journeys') {
            units.push(u);
        } else {
            units.push({
                kind: 'journey',
                group: {
                    ...u.group,
                    legs: matchedLegs,
                },
            });
        }
    }
    return { units, hiddenSegmentsByGroup };
};

/** The route of a journey as place codes: "AMS → JFK → AMS". */
export const journeyRoute = (legs: JourneyRecord[]): string[] => {
    const out: string[] = [];
    legs.forEach((r, i) => {
        if (i === 0) out.push(placeCode(r.flight.origin, r.flight.mode));
        else if (placeCode(legs[i - 1].flight.destination, legs[i - 1].flight.mode) !== placeCode(r.flight.origin, r.flight.mode)) out.push(placeCode(r.flight.origin, r.flight.mode));
        out.push(placeCode(r.flight.destination, r.flight.mode));
    });
    return out;
};

/** The two ends of a journey as [longitude, latitude], when both places are known. */
export const journeyEnds = (t: Transport): { from: [number, number]; to: [number, number] } | undefined => {
    const a = pointOf(t.origin, t.originLat, t.originLng);
    const b = pointOf(t.destination, t.destLat, t.destLng);
    return a && b ? { from: [a.lng, a.lat], to: [b.lng, b.lat] } : undefined;
};

/** `sea` marks a ferry or cruise route; `path` is its traced road, rail or sea lane once found. */
export interface RouteLine { from: [number, number]; to: [number, number]; count: number; label: string; /** The transport mode as saved, so a still map can trace the real road, rail or sea lane. */ mode?: string; sea?: boolean; /** Stops along the way with a position, in order. */ via?: [number, number][]; path?: [number, number][] }

/** Distinct routes (either direction counts as one) with how often they were flown. */
export const routeLines = (items: JourneyRecord[]): RouteLine[] => {
    const map = new Map<string, RouteLine>();
    for (const r of items) {
        if (journeyStatus(r.flight).state === 'cancelled') continue;
        const ends = journeyEnds(r.flight);
        if (!ends) continue;
        const a = placeCode(r.flight.origin, r.flight.mode), b = placeCode(r.flight.destination, r.flight.mode);
        const via: [number, number][] = r.flight.mode === 'Flight' ? [] : (r.flight.waypoints || []).filter(w => w.coordinates).map(w => [w.coordinates!.lng, w.coordinates!.lat] as [number, number]);
        // Stops are part of what makes a route the same route: Stockholm to Helsinki direct is not the same as via Åland.
        const key = [r.flight.mode || 'Flight', [a, b].sort().join('-'), via.map(v => v.join(',')).join(';')].join('|');
        const row = map.get(key);
        if (row) row.count += 1;
        else map.set(key, { ...ends, count: 1, label: `${a} to ${b}`, mode: r.flight.mode, sea: r.flight.mode === 'Ferry' || r.flight.mode === 'Cruise', via: via.length ? via : undefined });
    }
    return [...map.values()];
};

/** How far along a journey is, 0 to 1, by the clock; 0 before departure and 1 after arrival. */
export const journeyProgress = (t: Transport, now = Date.now()): number => {
    const dep = depMs(t), arr = arrMs(t);
    if (!Number.isFinite(dep) || !Number.isFinite(arr) || arr <= dep) return now >= arr ? 1 : 0;
    return Math.min(1, Math.max(0, (now - dep) / (arr - dep)));
};

/** True while a journey is under way, or leaves within `hours` (never true for undated or cancelled flights). */
export const isLiveWindow = (t: Transport, hours = 3, now = Date.now()): boolean => {
    if (journeyStatus(t, now).state === 'cancelled') return false;
    const dep = depMs(t), arr = arrMs(t);
    if (!Number.isFinite(dep)) return false;
    const effectiveEnd = Number.isFinite(arr) ? arr + 3_600_000 : dep + 6 * 3_600_000;
    return now >= dep - hours * 3_600_000 && now <= effectiveEnd;
};


/* ------------------------------------------------------------------ */
/* Breakdowns, filters and estimates                                    */
/* ------------------------------------------------------------------ */

export interface Tally { label: string; count: number; km: number; cost: number; key: string }

const tally = (items: JourneyRecord[], keysOf: (r: JourneyRecord) => { key: string; label: string }[]): Tally[] => {
    const map = new Map<string, Tally>();
    for (const r of items) {
        if (journeyStatus(r.flight).state === 'cancelled') continue;
        for (const { key, label } of keysOf(r)) {
            if (!key) continue;
            const row = map.get(key) ?? { key, label, count: 0, km: 0, cost: 0 };
            row.count += 1;
            row.km += journeyKm(r.flight);
            row.cost += includedItemCost(r.flight, isIndependent(r.trip.id) ? undefined : r.trip);
            map.set(key, row);
        }
    }
    return [...map.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
};

/** Flights per airline, most flown first. */
export const byCarrier = (items: JourneyRecord[]): Tally[] =>
    tally(items, r => { const name = carrierLabel(r.flight).trim(); return name ? [{ key: name.toLowerCase(), label: name }] : []; });

/** Visits per airport (each end of a flight counts), most visited first. */
export const byAirport = (items: JourneyRecord[]): Tally[] =>
    tally(items, r => [r.flight.origin, r.flight.destination].filter(p => p?.trim()).map(p => ({ key: placeCode(p, r.flight.mode), label: r.flight.mode && r.flight.mode !== 'Flight' ? placeName(p) : `${placeCode(p)} ${placeName(p)}`.trim() })));

/** Who flew a leg: explicit `passengers` is authoritative (`[]` stays empty); absent inherits trip travellers. */
export const passengersOf = (r: JourneyRecord): string[] =>
    resolveSegmentPassengers(r.flight, isIndependent(r.trip.id) ? undefined : r.trip);

/** Flights per person, most flown first; empty when fewer than two people appear anywhere. */
export const byPassenger = (items: JourneyRecord[], resolveName?: (id: string, trip: Trip) => string): Tally[] => {
    const rows = tally(items, r => passengersOf(r).filter(n => n?.trim()).map(n => {
        const label = (resolveName ? resolveName(n, r.trip) : n).trim();
        return { key: n.trim().toLowerCase(), label: label || n.trim() };
    }));
    return rows.length >= 2 ? rows : [];
};

/** Flights per cabin class. */
export const byClass = (items: JourneyRecord[]): Tally[] =>
    tally(items, r => [{ key: r.flight.travelClass || 'Unknown', label: r.flight.travelClass || 'No class' }]);

/**
 * An estimate of how long a flight takes (block time, gate to gate). The average speed rises with distance
 * because short hops spend most of the time climbing and descending: about 500 km/h over 100 km, 830 km/h
 * from roughly 2,700 km, plus 30 minutes of taxi and approach. Over 3,000 km the jet stream adds up to 7%
 * westbound and takes up to 7% off eastbound: `eastward` is the east-west share of the heading (+1 due east,
 * -1 due west). Checked against real schedules, it lands within about 10%.
 */
export const estimateMinutes = (km: number, eastward = 0): number => {
    if (!(km > 0)) return 0;
    const speed = Math.min(830, 500 + km * 0.12);
    const wind = 1 - 0.07 * Math.max(-1, Math.min(1, eastward)) * Math.min(1, Math.max(0, (km - 3000) / 3000));
    return Math.round(30 + (km / speed) * 60 * wind);
};

/** The east-west share of the initial heading from one place to another: +1 due east, -1 due west, 0 when unknown. */
export const eastwardShare = (t: Pick<Transport, 'origin' | 'destination' | 'originLat' | 'originLng' | 'destLat' | 'destLng'>): number => {
    const a = pointOf(t.origin, t.originLat, t.originLng);
    const b = pointOf(t.destination, t.destLat, t.destLng);
    if (!a || !b) return 0;
    const rad = Math.PI / 180;
    let dLon = (b.lng - a.lng) * rad;
    if (dLon > Math.PI) dLon -= 2 * Math.PI;
    if (dLon < -Math.PI) dLon += 2 * Math.PI;
    return Math.sin(Math.atan2(Math.sin(dLon) * Math.cos(b.lat * rad), Math.cos(a.lat * rad) * Math.sin(b.lat * rad) - Math.sin(a.lat * rad) * Math.cos(b.lat * rad) * Math.cos(dLon)));
};

/**
 * The same flight number logged before: its times are the best guess for another day (airlines keep a flight's
 * schedule for a season). Gives the newest earlier entry with times, or null.
 */
export const fromLog = (items: JourneyRecord[], flightNumber: string): Transport | null => {
    const want = flightNumber.replace(/\s|-/g, '').toUpperCase();
    if (!want) return null;
    const same = items
        .map(r => r.flight)
        .filter(t => (t.identifier || '').replace(/\s|-/g, '').toUpperCase() === want && t.departureTime && t.arrivalTime && t.origin && t.destination)
        .sort((a, b) => (b.departureDate || '').localeCompare(a.departureDate || ''));
    return same[0] ?? null;
};

export const zoneOf = (iata: string): string | undefined => resolveZoneForPlace(iata);

/**
 * Local arrival date and time at the destination for a flight that leaves at a local time and takes
 * `minutes`, using each airport's own time zone. Null when a time zone can't be found.
 */
export const localArrival = (origin: string, destination: string, date: string, time: string, minutes: number): { date: string; time: string } | null => {
    const from = zoneOf(origin), to = zoneOf(destination);
    if (!from || !to || !date || !time) return null;
    const leaves = parseLocalDateInTimezone(date, time, from).getTime();
    if (!Number.isFinite(leaves)) return null;
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: to, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(leaves + minutes * 60000));
    const get = (t: string) => parts.find(p => p.type === t)?.value || '';
    return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour')}:${get('minute')}` };
};

/**
 * Minutes that really pass between a local departure and a local arrival, using the time zone of each
 * place when both are known (a train from London to Paris arrives an hour "later" on the clock), and
 * the plain clock gap when not.
 */
export const elapsedMinutes = (origin: string, destination: string, depDate: string, depTime: string, arrDate: string, arrTime: string): number => {
    const clock = (Date.parse(`${arrDate}T${arrTime || '00:00'}:00Z`) - Date.parse(`${depDate}T${depTime || '00:00'}:00Z`)) / 60000;
    if (!Number.isFinite(clock)) return 0;
    const from = zoneOf(origin), to = zoneOf(destination);
    if (from && to && from !== to) {
        const dep = parseLocalDateInTimezone(depDate, depTime || '00:00', from).getTime();
        const arr = parseLocalDateInTimezone(arrDate, arrTime || '00:00', to).getTime();
        if (Number.isFinite(dep) && Number.isFinite(arr)) return Math.max(0, Math.round((arr - dep) / 60000));
    }
    return Math.max(0, Math.round(clock));
};

/* ------------------------------------------------------------------ */
/* Land and sea (Road trips)                                            */
/* ------------------------------------------------------------------ */

/** Average speeds in km/h the old Road trips page used to guess a distance or a time. */
export const MODE_SPEED_KMH: Record<string, number> = { Train: 120, Bus: 70, 'Car Rental': 90, 'Personal Car': 95, Cruise: 30, Ferry: 40, Flight: 800 };

/** A guess of how long a land or sea journey takes from its distance: the distance at the mode's average speed. */
export const estimateMinutesFor = (mode: string | undefined, km: number): number =>
    km > 0 ? Math.round((km / (MODE_SPEED_KMH[mode || ''] || 80)) * 60) : 0;

/** Journeys per mode, most used first. */
export const byMode = (items: JourneyRecord[]): Tally[] =>
    tally(items, r => [{ key: r.flight.mode, label: r.flight.mode }]);

/* ------------------------------------------------------------------ */
/* Progress of a journey under way, from real data when there is any    */
/* ------------------------------------------------------------------ */

export interface LiveInput {
    /** Where the aircraft or vehicle is now. */
    position?: { lat: number; lng: number } | null;
    /** Estimated (or actual) departure and arrival from a live source, as UTC ISO strings. */
    departureUtc?: string | null;
    arrivalUtc?: string | null;
}

export interface LiveProgress {
    /** 0 to 1 along the route. */
    progress: number;
    /** Estimated arrival, epoch ms. */
    etaMs: number | null;
    /** Minutes later (positive) or earlier than scheduled; 0 when unknown. */
    delayMin: number;
    /** What the progress came from. */
    basis: 'position' | 'times' | 'clock';
}

const haversine = (a: [number, number], b: [number, number]) => calculateDistance(a[1], a[0], b[1], b[0]);

/**
 * How far along a journey is and when it will arrive. The best answer is the real position (how far the
 * aircraft is along the great circle between its two airports); next the live estimated times; last the
 * schedule. A late flight shows its real ETA and delay instead of the schedule's.
 */
export const liveProgress = (t: Transport, live: LiveInput | undefined, now = Date.now()): LiveProgress => {
    const schedDep = depMs(t), schedArr = arrMs(t);
    const dep = live?.departureUtc ? Date.parse(live.departureUtc) : schedDep;
    const arr = live?.arrivalUtc ? Date.parse(live.arrivalUtc) : schedArr;
    const etaMs = Number.isFinite(arr) ? arr : null;
    const delayMin = etaMs != null && Number.isFinite(schedArr) ? Math.round((etaMs - schedArr) / 60000) : 0;
    const clamp = (n: number) => Math.min(1, Math.max(0, n));

    const ends = journeyEnds(t);
    if (live?.position && ends) {
        const pos: [number, number] = [live.position.lng, live.position.lat];
        const done = haversine(ends.from, pos);
        const left = haversine(pos, ends.to);
        if (done + left > 0) return { progress: clamp(done / (done + left)), etaMs, delayMin, basis: 'position' };
    }
    const span = (Number.isFinite(dep) && Number.isFinite(arr)) ? arr - dep : 0;
    const progress = span > 0 ? clamp((now - dep) / span) : now >= arr ? 1 : 0;
    return { progress, etaMs, delayMin, basis: live?.departureUtc || live?.arrivalUtc ? 'times' : 'clock' };
};

/** Minutes a flight takes from its local departure and arrival times, using each airport's own time zone; null when a zone is unknown. */
export const durationBetween = (origin: string, destination: string, depDate: string, depTime: string, arrDate: string, arrTime: string): number | null => {
    const from = zoneOf(origin), to = zoneOf(destination);
    if (!from || !to) return null;
    const dep = parseLocalDateInTimezone(depDate, depTime || '00:00', from).getTime();
    const arr = parseLocalDateInTimezone(arrDate || depDate, arrTime || '00:00', to).getTime();
    const mins = Math.round((arr - dep) / 60000);
    return Number.isFinite(mins) && mins > 0 ? mins : null;
};
