import { getAirport } from '../services/airportIndex';
import type { Transport } from '../types';
import { filterRecordsByScope, resolveCarrierKey, type CarrierAttribution, type ScopedFlightDataset } from './flightReportScope';
import {
    getFlightActualArrivalUtcMs,
    getFlightActualDepartureUtcMs,
    getFlightArrivalUtcMs,
    getFlightDepartureUtcMs,
} from './flightTime';
import { carrierLabel, journeyStatus, placeCode, type JourneyRecord } from './journeysModel';

/**
 * Delay Report Intelligence Model (`FUI-046`..`FUI-052`, `A25`, `A26`).
 * Computes actual gate-vs-schedule deltas cleanly (never mixing estimates into actuals),
 * separates gross vs signed net performance, defines exact non-overlapping threshold buckets,
 * and evaluates personal airline/airport rankings with sample-size disclosures.
 */

export type DelayBucketKey = 'early' | 'onTime' | 'delay15to29' | 'delay30to44' | 'delay45plus';

export interface DelayFlightRow {
    flightId: string;
    date: string;
    originCode: string;
    destCode: string;
    airline: string;
    carrierCode: string;
    flightNumber: string;
    arrivalDeltaMin: number | null;
    departureDeltaMin: number | null;
    recoveredMin: number | null;
    taxiOutMin: number | null;
    taxiInMin: number | null;
}

export interface AirlineDelayRank {
    key: string;
    name: string;
    code: string;
    sampleCount: number;
    totalFlights: number;
    anyLateCount: number;
    conventionalLateCount: number;
    late15Pct: number;
    grossDelayMin: number;
    netDeltaMin: number;
    meanPositiveDelayMin: number | null;
    smallSample: boolean;
}

export interface AirportDelayRank {
    code: string;
    city: string;
    sampleCount: number;
    anyLateCount: number;
    conventionalLateCount: number;
    late15Pct: number;
    grossDelayMin: number;
    meanPositiveDelayMin: number | null;
    smallSample: boolean;
}

export interface DelayReportData {
    scoped: ScopedFlightDataset;
    airportBasis: 'arrival' | 'departure';
    attribution: CarrierAttribution;
    minSample: number;
    summary: {
        completedTotal: number;
        verifiedArrivalCount: number;
        unverifiedArrivalCount: number;
        verifiedDepartureCount: number;
        cancelledCount: number;
        divertedCount: number;
        anyLateCount: number;
        anyLatePct: number | null;
        conventionalLateCount: number;
        conventionalLatePct: number | null;
        onTimeWithin15Pct: number | null;
        grossArrivalDelayMin: number;
        netArrivalDeltaMin: number;
        meanPositiveDelayMin: number | null;
        overallMeanDeltaMin: number | null;
        overallMedianDeltaMin: number | null;
    };
    buckets: Record<DelayBucketKey, number>;
    topCarriersByGrossDelay: AirlineDelayRank[];
    airlineRankings: AirlineDelayRank[];
    airportRankings: AirportDelayRank[];
    records: {
        worstArrivalDelays: DelayFlightRow[];
        worstDepartureDelays: DelayFlightRow[];
        earliestArrivals: DelayFlightRow[];
        mostTimeRecovered: DelayFlightRow[];
        longestTaxiOut: DelayFlightRow[];
        longestTaxiIn: DelayFlightRow[];
        cancellations: JourneyRecord[];
        diversions: JourneyRecord[];
    };
}

export function classifyArrivalBucket(deltaMin: number): DelayBucketKey {
    if (deltaMin < 0) return 'early';
    if (deltaMin < 15) return 'onTime';
    if (deltaMin < 30) return 'delay15to29';
    if (deltaMin < 45) return 'delay30to44';
    return 'delay45plus';
}

function hasExplicitClock(raw?: string): boolean {
    return Boolean((raw || '').trim().match(/^\d{1,2}:\d{2}/));
}

function getExactGateArrivalDeltaMin(f: Transport): number | null {
    const hasActual = Boolean((f.actualArrivalUtc || '').trim() || (f.actualArrivalTime || '').trim());
    const hasSched = Boolean((f.scheduledArrivalUtc || '').trim() || hasExplicitClock(f.arrivalTime));
    if (!hasActual || !hasSched) return null;
    const act = getFlightActualArrivalUtcMs(f);
    const sch = getFlightArrivalUtcMs(f);
    if (act === null || sch === null) return null;
    return Math.round((act - sch) / 60_000);
}

function getExactGateDepartureDeltaMin(f: Transport): number | null {
    const hasActual = Boolean((f.actualDepartureUtc || '').trim() || (f.actualDepartureTime || '').trim());
    const hasSched = Boolean((f.scheduledDepartureUtc || '').trim() || hasExplicitClock(f.departureTime));
    if (!hasActual || !hasSched) return null;
    const act = getFlightActualDepartureUtcMs(f);
    const sch = getFlightDepartureUtcMs(f);
    if (act === null || sch === null) return null;
    return Math.round((act - sch) / 60_000);
}

export function buildDelayReport(
    allRecords: JourneyRecord[],
    options: {
        year?: string;
        travelerId?: string;
        attribution?: CarrierAttribution;
        airportBasis?: 'arrival' | 'departure';
        minSample?: number;
        now?: number;
    } = {},
): DelayReportData {
    const now = options.now ?? Date.now();
    const attribution: CarrierAttribution = options.attribution ?? 'operating';
    const airportBasis: 'arrival' | 'departure' = options.airportBasis ?? 'arrival';
    const minSample = Math.max(1, options.minSample ?? 1);

    const scoped = filterRecordsByScope(
        allRecords,
        {
            period: options.year || 'all',
            memberId: options.travelerId || 'all',
            horizon: 'completed',
            attribution,
        },
        now,
    );

    const completed = scoped.completedFlown;
    const cancellations = scoped.allInPeriod.filter(
        r => journeyStatus(r.flight, now).state === 'cancelled' || r.flight.bookingStatus === 'cancelled' || r.flight.bookingStatus === 'refunded',
    );
    const diversions = scoped.allInPeriod.filter(r => r.flight.operationalStatus === 'diverted');

    const buckets: Record<DelayBucketKey, number> = {
        early: 0,
        onTime: 0,
        delay15to29: 0,
        delay30to44: 0,
        delay45plus: 0,
    };

    const arrDeltas: number[] = [];
    const posArrDeltas: number[] = [];
    let verifiedDepartureCount = 0;
    let grossArrivalDelayMin = 0;
    let netArrivalDeltaMin = 0;
    let anyLateCount = 0;
    let conventionalLateCount = 0;

    const carrierAcc = new Map<string, {
        key: string;
        name: string;
        code: string;
        totalFlights: number;
        deltas: number[];
    }>();

    const airportAcc = new Map<string, number[]>();
    const rows: DelayFlightRow[] = [];

    for (const rec of completed) {
        const f = rec.flight;
        const arrDelta = getExactGateArrivalDeltaMin(f);
        const depDelta = getExactGateDepartureDeltaMin(f);
        const recoveredMin = arrDelta !== null && depDelta !== null && depDelta - arrDelta > 0
            ? depDelta - arrDelta
            : null;

        if (depDelta !== null) verifiedDepartureCount++;

        const originCode = placeCode(f.origin, 'Flight') || '—';
        const destCode = placeCode(f.destination, 'Flight') || '—';
        const cKeyRaw = resolveCarrierKey(rec, attribution);
        const cKey = cKeyRaw.trim().toUpperCase() || 'UNKNOWN';
        const cCode = (
            (attribution === 'operating' ? f.operatingCarrierCode : f.providerCode) ||
            f.providerCode ||
            f.operatingCarrierCode ||
            cKey
        ).toUpperCase();
        const cName = attribution === 'operating' && f.operatingCarrier?.trim()
            ? f.operatingCarrier.trim()
            : carrierLabel(f) || cKeyRaw;

        let ce = carrierAcc.get(cKey);
        if (!ce) {
            ce = { key: cKey, name: cName, code: cCode, totalFlights: 0, deltas: [] };
            carrierAcc.set(cKey, ce);
        }
        ce.totalFlights++;

        if (arrDelta !== null) {
            arrDeltas.push(arrDelta);
            netArrivalDeltaMin += arrDelta;
            if (arrDelta > 0) {
                grossArrivalDelayMin += arrDelta;
                posArrDeltas.push(arrDelta);
                anyLateCount++;
            }
            if (arrDelta >= 15) conventionalLateCount++;
            buckets[classifyArrivalBucket(arrDelta)]++;
            ce.deltas.push(arrDelta);
        }

        const airportTargetCode = airportBasis === 'departure' ? originCode : destCode;
        const airportDelta = airportBasis === 'departure' ? depDelta : arrDelta;
        if (airportTargetCode !== '—' && airportDelta !== null) {
            const list = airportAcc.get(airportTargetCode) || [];
            list.push(airportDelta);
            airportAcc.set(airportTargetCode, list);
        }

        rows.push({
            flightId: f.id,
            date: f.departureDate || '',
            originCode,
            destCode,
            airline: cName,
            carrierCode: cCode,
            flightNumber: f.identifier || '—',
            arrivalDeltaMin: arrDelta,
            departureDeltaMin: depDelta,
            recoveredMin,
            taxiOutMin: typeof f.taxiOutMinutes === 'number' && f.taxiOutMinutes >= 0 ? Math.round(f.taxiOutMinutes) : null,
            taxiInMin: typeof f.taxiInMinutes === 'number' && f.taxiInMinutes >= 0 ? Math.round(f.taxiInMinutes) : null,
        });
    }

    const sortedArr = arrDeltas.slice().sort((a, b) => a - b);
    const verifiedArrivalCount = arrDeltas.length;
    const mid = Math.floor(verifiedArrivalCount / 2);
    const overallMedianDeltaMin = verifiedArrivalCount === 0
        ? null
        : verifiedArrivalCount % 2 === 1
            ? sortedArr[mid]
            : Math.round((sortedArr[mid - 1] + sortedArr[mid]) / 2);

    const airlineAll: AirlineDelayRank[] = Array.from(carrierAcc.values())
        .filter(c => c.deltas.length > 0)
        .map(c => {
            const sample = c.deltas.length;
            const pos = c.deltas.filter(d => d > 0);
            const late15 = c.deltas.filter(d => d >= 15).length;
            const gross = pos.reduce((s, d) => s + d, 0);
            const net = c.deltas.reduce((s, d) => s + d, 0);
            return {
                key: c.key,
                name: c.name,
                code: c.code,
                sampleCount: sample,
                totalFlights: c.totalFlights,
                anyLateCount: pos.length,
                conventionalLateCount: late15,
                late15Pct: Math.round((late15 / sample) * 100),
                grossDelayMin: gross,
                netDeltaMin: net,
                meanPositiveDelayMin: pos.length > 0 ? Math.round(gross / pos.length) : null,
                smallSample: sample < 3,
            };
        });

    const topCarriersByGrossDelay = airlineAll
        .filter(a => a.grossDelayMin > 0)
        .slice()
        .sort((a, b) => b.grossDelayMin - a.grossDelayMin || b.sampleCount - a.sampleCount || a.name.localeCompare(b.name))
        .slice(0, 3);

    const airlineRankings = airlineAll
        .filter(a => a.sampleCount >= minSample)
        .slice()
        .sort((a, b) => b.late15Pct - a.late15Pct || b.grossDelayMin - a.grossDelayMin || a.name.localeCompare(b.name));

    const airportRankings: AirportDelayRank[] = Array.from(airportAcc.entries())
        .filter(([, list]) => list.length >= minSample)
        .map(([code, list]) => {
            const sample = list.length;
            const pos = list.filter(d => d > 0);
            const late15 = list.filter(d => d >= 15).length;
            const gross = pos.reduce((s, d) => s + d, 0);
            const ap = getAirport(code);
            return {
                code,
                city: ap?.city || code,
                sampleCount: sample,
                anyLateCount: pos.length,
                conventionalLateCount: late15,
                late15Pct: Math.round((late15 / sample) * 100),
                grossDelayMin: gross,
                meanPositiveDelayMin: pos.length > 0 ? Math.round(gross / pos.length) : null,
                smallSample: sample < 3,
            };
        })
        .sort((a, b) => b.late15Pct - a.late15Pct || b.grossDelayMin - a.grossDelayMin || a.code.localeCompare(b.code));

    return {
        scoped,
        airportBasis,
        attribution,
        minSample,
        summary: {
            completedTotal: completed.length,
            verifiedArrivalCount,
            unverifiedArrivalCount: Math.max(0, completed.length - verifiedArrivalCount),
            verifiedDepartureCount,
            cancelledCount: cancellations.length,
            divertedCount: diversions.length,
            anyLateCount,
            anyLatePct: verifiedArrivalCount > 0 ? Math.round((anyLateCount / verifiedArrivalCount) * 100) : null,
            conventionalLateCount,
            conventionalLatePct: verifiedArrivalCount > 0 ? Math.round((conventionalLateCount / verifiedArrivalCount) * 100) : null,
            onTimeWithin15Pct: verifiedArrivalCount > 0
                ? Math.round(((verifiedArrivalCount - conventionalLateCount) / verifiedArrivalCount) * 100)
                : null,
            grossArrivalDelayMin,
            netArrivalDeltaMin,
            meanPositiveDelayMin: posArrDeltas.length > 0 ? Math.round(grossArrivalDelayMin / posArrDeltas.length) : null,
            overallMeanDeltaMin: verifiedArrivalCount > 0 ? Math.round(netArrivalDeltaMin / verifiedArrivalCount) : null,
            overallMedianDeltaMin,
        },
        buckets,
        topCarriersByGrossDelay,
        airlineRankings,
        airportRankings,
        records: {
            worstArrivalDelays: rows.filter(r => (r.arrivalDeltaMin ?? 0) > 0).sort((a, b) => (b.arrivalDeltaMin ?? 0) - (a.arrivalDeltaMin ?? 0)).slice(0, 10),
            worstDepartureDelays: rows.filter(r => (r.departureDeltaMin ?? 0) > 0).sort((a, b) => (b.departureDeltaMin ?? 0) - (a.departureDeltaMin ?? 0)).slice(0, 10),
            earliestArrivals: rows.filter(r => (r.arrivalDeltaMin ?? 0) < 0).sort((a, b) => (a.arrivalDeltaMin ?? 0) - (b.arrivalDeltaMin ?? 0)).slice(0, 10),
            mostTimeRecovered: rows.filter(r => (r.recoveredMin ?? 0) > 0).sort((a, b) => (b.recoveredMin ?? 0) - (a.recoveredMin ?? 0)).slice(0, 10),
            longestTaxiOut: rows.filter(r => r.taxiOutMin !== null).sort((a, b) => (b.taxiOutMin ?? 0) - (a.taxiOutMin ?? 0)).slice(0, 10),
            longestTaxiIn: rows.filter(r => r.taxiInMin !== null).sort((a, b) => (b.taxiInMin ?? 0) - (a.taxiInMin ?? 0)).slice(0, 10),
            cancellations,
            diversions,
        },
    };
}
