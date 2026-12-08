import type { AnalyticsHorizon } from './flightAnalytics';
import { filterByAnalyticsHorizon } from './flightAnalytics';
import { resolveSegmentPassengers } from './flightScope';
import { getFlightArrivalUtcMs, getFlightDepartureUtcMs } from './flightTime';
import { journeyStatus, placeCode, type JourneyRecord } from './journeysModel';

/**
 * Unified Aviation Report Scope & Airport Visit Methodology (`FUI-003`).
 * Guarantees identical period, traveler, horizon, and attribution filtering across
 * Passport, Delay Report, Aircraft Report, Airline/Airport profiles, and Visual Exports.
 */

export type CarrierAttribution = 'operating' | 'marketing';
export type AirportVisitMode = 'dedup_8h' | 'movements';

export interface FlightReportScope {
    memberId: string | 'all';
    period: 'all' | string;
    horizon: AnalyticsHorizon;
    attribution: CarrierAttribution;
    airportVisitMode: AirportVisitMode;
}

export const DEFAULT_REPORT_SCOPE: FlightReportScope = {
    memberId: 'all',
    period: 'all',
    horizon: 'completed',
    attribution: 'operating',
    airportVisitMode: 'dedup_8h',
};

export interface ScopedFlightDataset {
    scope: FlightReportScope;
    /** Matching records before horizon filter (after member + period filters). */
    allInPeriod: JourneyRecord[];
    /** Records matching member + period + horizon. */
    records: JourneyRecord[];
    completedFlown: JourneyRecord[];
    cancelledCount: number;
    divertedCount: number;
    proposedCount: number;
    upcomingCount: number;
    yearsAvailable: string[];
}

const DEPARTURE_YEAR_RE = /^(\d{4})/;

export function flightLocalYear(record: JourneyRecord): string | null {
    const m = (record.flight.departureDate || '').match(DEPARTURE_YEAR_RE);
    return m ? m[1] : null;
}

/** Filters canonical flight segments deterministically under one unified scope contract (FUI-003). */
export function filterRecordsByScope(
    allRecords: JourneyRecord[],
    scope: Partial<FlightReportScope> = {},
    now = Date.now(),
): ScopedFlightDataset {
    const merged: FlightReportScope = { ...DEFAULT_REPORT_SCOPE, ...scope };

    const memberFiltered = merged.memberId === 'all'
        ? allRecords
        : allRecords.filter(r => resolveSegmentPassengers(r.flight, r.trip).includes(merged.memberId));

    const yearSet = new Set<string>();
    for (const r of memberFiltered) {
        const y = flightLocalYear(r);
        if (y) yearSet.add(y);
    }
    const yearsAvailable = Array.from(yearSet).sort((a, b) => b.localeCompare(a));

    const allInPeriod = merged.period === 'all'
        ? memberFiltered
        : memberFiltered.filter(r => flightLocalYear(r) === merged.period);

    let cancelledCount = 0;
    let divertedCount = 0;
    let proposedCount = 0;
    let upcomingCount = 0;
    const completedFlown: JourneyRecord[] = [];

    for (const r of allInPeriod) {
        const cancelled = journeyStatus(r.flight, now).state === 'cancelled'
            || r.flight.bookingStatus === 'cancelled'
            || r.flight.bookingStatus === 'refunded';
        if (cancelled) {
            cancelledCount++;
            continue;
        }
        if (r.flight.operationalStatus === 'diverted') {
            divertedCount++;
        }
        const isInd = r.trip.id === 'unassigned' || r.trip.id.startsWith('unassigned');
        const isProposed = r.flight.bookingStatus === 'planned' || (!r.flight.bookingStatus && !isInd && r.trip.status === 'Planning');
        if (isProposed) {
            proposedCount++;
            continue;
        }
        const st = journeyStatus(r.flight, now);
        if (st.state === 'done') completedFlown.push(r);
        else upcomingCount++;
    }

    const records = filterByAnalyticsHorizon(allInPeriod, merged.horizon, now);

    return {
        scope: merged,
        allInPeriod,
        records,
        completedFlown,
        cancelledCount,
        divertedCount,
        proposedCount,
        upcomingCount,
        yearsAvailable,
    };
}

export interface AirportVisitStat {
    code: string;
    visits: number;
    departures: number;
    arrivals: number;
    connectionsDeduped: number;
    unknownTimestampCount: number;
}

const CONNECTION_DEDUP_MS = 8 * 60 * 60 * 1000; // Strictly < 480 min counts as one visit in dedup_8h mode

/**
 * Counts airport visits with configurable 8-hour connection deduplication (`FUI-030`, `A19`).
 * Independent of the 24h stay/transit classification and never mutates Atlas visited state.
 */
export function countAirportVisits(
    records: JourneyRecord[],
    mode: AirportVisitMode = 'dedup_8h',
): AirportVisitStat[] {
    interface Movement {
        code: string;
        kind: 'arrival' | 'departure';
        atMs: number | null;
        passengersKey: string;
    }

    const stats = new Map<string, AirportVisitStat>();
    const byAirportTraveler = new Map<string, Movement[]>();

    const ensure = (code: string) => {
        let cur = stats.get(code);
        if (!cur) {
            cur = { code, visits: 0, departures: 0, arrivals: 0, connectionsDeduped: 0, unknownTimestampCount: 0 };
            stats.set(code, cur);
        }
        return cur;
    };

    for (const r of records) {
        if (journeyStatus(r.flight).state === 'cancelled' || r.flight.bookingStatus === 'cancelled' || r.flight.bookingStatus === 'refunded') continue;
        const fromCode = placeCode(r.flight.origin, r.flight.mode);
        const toCode = placeCode(r.flight.destination, r.flight.mode);
        const pax = resolveSegmentPassengers(r.flight, r.trip).slice().sort().join(',') || 'workspace';
        const hasDepClock = Boolean((r.flight.departureTime || '').trim() || r.flight.actualDepartureTime || r.flight.scheduledDepartureUtc);
        const hasArrClock = Boolean(
            (r.flight.arrivalTime || '').trim()
            || r.flight.actualArrivalTime
            || r.flight.scheduledArrivalUtc
            || (r.flight.duration && r.flight.duration > 0 && hasDepClock)
        );
        const depMs = hasDepClock ? getFlightDepartureUtcMs(r.flight) : null;
        const arrMs = hasArrClock ? getFlightArrivalUtcMs(r.flight) : null;

        if (fromCode) {
            const st = ensure(fromCode);
            st.departures += 1;
            const key = `${fromCode}::${pax}`;
            const list = byAirportTraveler.get(key) || [];
            list.push({ code: fromCode, kind: 'departure', atMs: depMs, passengersKey: pax });
            byAirportTraveler.set(key, list);
        }
        if (toCode) {
            const st = ensure(toCode);
            st.arrivals += 1;
            const key = `${toCode}::${pax}`;
            const list = byAirportTraveler.get(key) || [];
            list.push({ code: toCode, kind: 'arrival', atMs: arrMs, passengersKey: pax });
            byAirportTraveler.set(key, list);
        }
    }

    for (const list of byAirportTraveler.values()) {
        if (!list.length) continue;
        const st = stats.get(list[0].code)!;
        if (mode === 'movements') {
            st.visits += list.length;
            continue;
        }
        const unknown = list.filter(m => m.atMs === null);
        const timed = list.filter((m): m is Movement & { atMs: number } => m.atMs !== null)
            .sort((a, b) => a.atMs - b.atMs);

        st.unknownTimestampCount += unknown.length;
        st.visits += unknown.length; // Missing timestamps stay separate and are never inferred into connections

        let i = 0;
        while (i < timed.length) {
            const cur = timed[i];
            const next = timed[i + 1];
            if (
                cur.kind === 'arrival'
                && next
                && next.kind === 'departure'
                && next.atMs >= cur.atMs
                && next.atMs - cur.atMs < CONNECTION_DEDUP_MS
            ) {
                st.visits += 1;
                st.connectionsDeduped += 1;
                i += 2;
            } else {
                st.visits += 1;
                i += 1;
            }
        }
    }

    return Array.from(stats.values()).sort((a, b) => b.visits - a.visits || a.code.localeCompare(b.code));
}

export function resolveCarrierKey(record: JourneyRecord, attribution: CarrierAttribution): string {
    const f = record.flight;
    if (attribution === 'operating') {
        return f.operatingCarrierCode || f.providerCode || f.provider || 'Unknown';
    }
    return f.providerCode || f.provider || f.operatingCarrierCode || 'Unknown';
}
