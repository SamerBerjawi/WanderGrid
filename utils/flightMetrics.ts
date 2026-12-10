import type { Transport, Trip } from '../types';
import { calculateDistance, getCoordinatesSync } from '../services/geocoding';
import { isCostExcluded } from './tripPeople';
import {
    actualBlockMinutes,
    getFlightArrivalUtcMs,
    getFlightDepartureUtcMs,
    getFlightEstimatedArrivalUtcMs,
    scheduledBlockMinutes,
} from './flightTime';
import { resolveLegEnd } from './mapPoints';
import { getActiveCurrency } from './formatters';
import { readFlightTrack, validateAndSegmentTrack } from './flightTrack';

/**
 * Canonical flight metrics & cost selectors (FLT-11).
 * Separates flown (completed), upcoming, in-air, proposed, cancelled, diverted, and undated records;
 * distinguishes recorded tracks vs great-circle estimates; avoids double-counting PNR-level fares;
 * and excludes cancelled flights cleanly across counts, distance, duration, and costs.
 */

export type MetricJourneyInput = { flight: Transport; trip: Trip };

export interface FlightMetricsSummary {
    counts: {
        logged: number;
        flown: number;
        flownVerified: number;
        flownUserConfirmed: number;
        flownInferred: number;
        upcoming: number;
        inAir: number;
        proposed: number;
        cancelled: number;
        diverted: number;
        undated: number;
    };
    flown: {
        km: number;
        minutes: number;
        airborneMinutes: number;
        actualMinutesCount: number;
        airports: number;
        stayAirports: number;
        connectionAirports: number;
        countries: number;
        stayCountries: number;
        carriers: number;
        corridors: number;
        recordedTrackKmCount: number;
        estimatedDistanceCount: number;
    };
    planned: {
        km: number;
        minutes: number;
        airports: number;
        countries: number;
        carriers: number;
    };
    costs: {
        total: number;
        averagePerCostBearing: number;
        costBearingCount: number;
        unknownCostCount: number;
        excludedCount: number;
        refundedTotal: number;
        currencies: string[];
        hasMixedCurrencies: boolean;
    };
}

const isIndependentTrip = (id: string) => id === 'unassigned' || id.startsWith('unassigned');

const isCancelledFlight = (t: Transport): boolean => {
    if (t.operationalStatus === 'cancelled' || t.bookingStatus === 'cancelled' || t.bookingStatus === 'refunded') return true;
    if (t.isApproximate) return true;
    return Boolean(t.customFields?.some(f => f.key.toLowerCase() === 'canceled' && f.value.toUpperCase() === 'TRUE'));
};

const haversineTrackKm = (track: [number, number][]): number => {
    let sum = 0;
    for (let i = 1; i < track.length; i++) {
        sum += calculateDistance(track[i - 1][1], track[i - 1][0], track[i][1], track[i][0]);
    }
    return sum;
};

const resolvePoint = (text: string, lat?: number, lng?: number) => {
    const known = getCoordinatesSync(text);
    const resolved = resolveLegEnd(text, lat, lng, () => known);
    if (!resolved) return undefined;
    return { lat: resolved[1], lng: resolved[0], countryCode: known?.countryCode };
};

export function canonicalSegmentDistance(t: Transport): { km: number; source: 'track' | 'saved' | 'great_circle' | 'unknown' } {
    const a = resolvePoint(t.origin, t.originLat, t.originLng);
    const b = resolvePoint(t.destination, t.destLat, t.destLng);
    const gc = a && b ? calculateDistance(a.lat, a.lng, b.lat, b.lng) : 0;

    if ((t.trackTelemetry?.length || t.track?.length || 0) >= 5 && t.trackMetadata?.isPartial !== true) {
        const segments = readFlightTrack(t);
        const points = segments.length === 1 ? segments[0] : [];
        const validated = validateAndSegmentTrack(
            points,
            a ? [a.lng, a.lat] : null,
            b ? [b.lng, b.lat] : null,
        );
        if (!validated.isPartial && validated.actualDistanceKm !== null && validated.actualDistanceKm > 0) {
            return { km: validated.actualDistanceKm, source: 'track' };
        }
        // Preserve compatibility with clean dense local coordinate tracks when segment-validated without gaps
        const trackKm = haversineTrackKm(validated.flatLonLat);
        if (validated.gapCount === 0 && trackKm > 0 && (gc === 0 || (trackKm >= gc * 0.8 && trackKm <= gc * 3.0))) {
            return { km: Math.round(trackKm), source: 'track' };
        }
    }
    if (typeof t.distance === 'number' && t.distance > 0) {
        return { km: t.distance, source: 'saved' };
    }
    if (gc > 0) {
        const circuity: Record<string, number> = { Train: 1.2, Bus: 1.3, 'Car Rental': 1.3, 'Personal Car': 1.3, Ferry: 1.15, Cruise: 1.25 };
        const factor = !t.mode || t.mode === 'Flight' ? 1 : circuity[t.mode] ?? 1.25;
        return { km: gc * factor, source: 'great_circle' };
    }
    return { km: 0, source: 'unknown' };
}

/**
 * A flight the member only proposed (planned, or an unbooked option). The trip's own status does not
 * decide it: flights on a trip still marked Planning that have flown are flown, so every report counts alike.
 */
export const isProposedFlight = (t: Transport): boolean => Boolean(
    t.bookingStatus === 'planned' ||
    (t.plan?.priority && t.plan.priority !== 'planned' && t.plan.bookingStatus !== 'booked' && t.plan.bookingStatus !== 'paid')
);

/**
 * Classifies each flight into flown, in-air, upcoming, cancelled, proposed, or undated, and
 * calculates consistent canonical metrics.
 */
export function computeFlightMetrics(items: MetricJourneyInput[], now = Date.now()): FlightMetricsSummary {
    const counts = {
        logged: items.length,
        flown: 0,
        flownVerified: 0,
        flownUserConfirmed: 0,
        flownInferred: 0,
        upcoming: 0,
        inAir: 0,
        proposed: 0,
        cancelled: 0,
        diverted: 0,
        undated: 0,
    };

    const flownAirports = new Set<string>();
    const flownCountries = new Set<string>();
    const flownCarriers = new Set<string>();
    const flownCorridors = new Set<string>();
    const plannedAirports = new Set<string>();
    const plannedCountries = new Set<string>();
    const plannedCarriers = new Set<string>();

    let flownKm = 0;
    let flownMinutes = 0;
    let airborneTotal = 0;
    let actualMinutesCount = 0;
    let recordedTrackKmCount = 0;
    let estimatedDistanceCount = 0;

    let plannedKm = 0;
    let plannedMinutes = 0;

    let costTotal = 0;
    let costBearingCount = 0;
    let unknownCostCount = 0;
    let excludedCount = 0;
    let refundedTotal = 0;
    const currencies = new Set<string>();
    const seenCostGroups = new Set<string>();

    const placeKey = (val: string) => {
        const v = (val || '').trim().toUpperCase();
        if (!v) return '';
        const m = v.match(/^([A-Z]{3,4})\b/);
        return m ? m[1] : v;
    };

    for (const { flight: t, trip } of items) {
        const isProposed = isProposedFlight(t);
        if (isProposed) {
            counts.proposed += 1;
        }

        if (isCancelledFlight(t)) {
            counts.cancelled += 1;
            if (typeof t.refundAmount === 'number' && t.refundAmount > 0) refundedTotal += t.refundAmount;
            continue;
        }

        if (t.operationalStatus === 'diverted') {
            counts.diverted += 1;
        }

        const excluded = isCostExcluded(t, isIndependentTrip(trip.id) ? undefined : trip);
        if (excluded) {
            excludedCount += 1;
        } else if (typeof t.cost === 'number' && Number.isFinite(t.cost)) {
            if (t.ticketCostGroupId) {
                if (!seenCostGroups.has(t.ticketCostGroupId)) {
                    seenCostGroups.add(t.ticketCostGroupId);
                    costTotal += t.cost;
                    costBearingCount += 1;
                }
            } else {
                costTotal += t.cost;
                costBearingCount += 1;
            }
            currencies.add((t.originalCurrency || getActiveCurrency()).toUpperCase());
        } else {
            unknownCostCount += 1;
        }
        if (typeof t.refundAmount === 'number' && t.refundAmount > 0) refundedTotal += t.refundAmount;

        const depMs = getFlightDepartureUtcMs(t);
        const arrMs = getFlightArrivalUtcMs(t);
        const estArr = getFlightEstimatedArrivalUtcMs(t);
        const effectiveArr = t.actualArrivalTime ? arrMs : (estArr ?? arrMs);

        if (depMs == null) {
            counts.undated += 1;
            continue;
        }

        const opDone = t.operationalStatus === 'landed' || t.operationalStatus === 'arrived' || Boolean(t.userConfirmedFlown) || Boolean(t.actualArrivalTime);
        const isFlown = opDone || (!isProposed && effectiveArr != null && effectiveArr <= now && t.operationalStatus !== 'en_route' && t.operationalStatus !== 'departed' && t.operationalStatus !== 'delayed');
        const isInAir = !isProposed && !isFlown && (t.operationalStatus === 'en_route' || t.operationalStatus === 'departed' || (depMs <= now && (effectiveArr == null || effectiveArr > now)));

        const dist = canonicalSegmentDistance(t);
        const actualMin = actualBlockMinutes(t);
        const schedMin = scheduledBlockMinutes(t) || 0;
        const mins = actualMin ?? schedMin;

        const oCode = placeKey(t.origin);
        const dCode = placeKey(t.destination);
        const oPt = resolvePoint(t.origin, t.originLat, t.originLng);
        const dPt = resolvePoint(t.destination, t.destLat, t.destLng);
        const carrierKey = (t.providerCode || t.provider || '').trim().toLowerCase();

        if (isFlown) {
            counts.flown += 1;
            if (t.actualDepartureTime || t.actualArrivalTime || t.operationalStatus === 'landed' || t.operationalStatus === 'arrived') {
                counts.flownVerified += 1;
            } else if (t.userConfirmedFlown) {
                counts.flownUserConfirmed += 1;
            } else {
                counts.flownInferred += 1;
            }
            flownKm += dist.km;
            if (dist.source === 'track') recordedTrackKmCount += 1;
            else if (dist.km > 0) estimatedDistanceCount += 1;
            flownMinutes += mins;
            if (actualMin != null) actualMinutesCount += 1;
            if (typeof t.airborneMinutes === 'number' && t.airborneMinutes > 0) airborneTotal += t.airborneMinutes;

            if (oCode) flownAirports.add(oCode);
            if (dCode) flownAirports.add(dCode);
            if (oPt?.countryCode) flownCountries.add(oPt.countryCode.toUpperCase());
            if (dPt?.countryCode) flownCountries.add(dPt.countryCode.toUpperCase());
            if (carrierKey) flownCarriers.add(carrierKey);
            if (oCode && dCode && oCode !== dCode) flownCorridors.add([oCode, dCode].sort().join('-'));
        } else {
            if (!isProposed) {
                if (isInAir) counts.inAir += 1;
                else counts.upcoming += 1;
            }
            plannedKm += dist.km;
            plannedMinutes += mins;
            if (oCode) plannedAirports.add(oCode);
            if (dCode) plannedAirports.add(dCode);
            if (oPt?.countryCode) plannedCountries.add(oPt.countryCode.toUpperCase());
            if (dPt?.countryCode) plannedCountries.add(dPt.countryCode.toUpperCase());
            if (carrierKey) plannedCarriers.add(carrierKey);
        }
    }

    return {
        counts,
        flown: {
            km: flownKm,
            minutes: flownMinutes,
            airborneMinutes: airborneTotal,
            actualMinutesCount,
            airports: flownAirports.size,
            stayAirports: flownAirports.size,
            connectionAirports: 0,
            countries: flownCountries.size,
            stayCountries: flownCountries.size,
            carriers: flownCarriers.size,
            corridors: flownCorridors.size,
            recordedTrackKmCount,
            estimatedDistanceCount,
        },
        planned: {
            km: plannedKm,
            minutes: plannedMinutes,
            airports: plannedAirports.size,
            countries: plannedCountries.size,
            carriers: plannedCarriers.size,
        },
        costs: {
            total: costTotal,
            averagePerCostBearing: costBearingCount > 0 ? costTotal / costBearingCount : 0,
            costBearingCount,
            unknownCostCount,
            excludedCount,
            refundedTotal,
            currencies: Array.from(currencies),
            hasMixedCurrencies: currencies.size > 1,
        },
    };
}

/**
 * Comparable year-over-year percentage change:
 * When comparing `targetYear === currentCalendarYear`, restricts prior year's comparison window to `<= MM-DD`
 * of `now` so January-May of this year is compared fairly against January-May of last year.
 */
export function comparableYearChange(
    items: MetricJourneyInput[],
    metric: 'count' | 'km' | 'minutes' | 'cost',
    targetYear: string,
    now = new Date()
): number | null {
    const yr = Number(targetYear);
    if (!Number.isFinite(yr) || yr < 1900) return null;
    const prevYear = String(yr - 1);
    const isCurrentYear = yr === now.getFullYear();
    const cutoffMmDd = isCurrentYear
        ? `${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
        : '12-31';

    let currVal = 0;
    let prevVal = 0;

    for (const { flight: t, trip } of items) {
        if (isCancelledFlight(t)) continue;
        const d = t.departureDate || '';
        const y = d.slice(0, 4);
        if (y !== targetYear && y !== prevYear) continue;
        const mmdd = d.slice(5, 10);
        if (isCurrentYear && mmdd > cutoffMmDd) continue;

        let inc = 0;
        if (metric === 'count') inc = 1;
        else if (metric === 'km') inc = canonicalSegmentDistance(t).km;
        else if (metric === 'minutes') inc = actualBlockMinutes(t) ?? scheduledBlockMinutes(t) ?? 0;
        else if (metric === 'cost') {
            const excluded = isCostExcluded(t, isIndependentTrip(trip.id) ? undefined : trip);
            inc = !excluded && typeof t.cost === 'number' ? t.cost : 0;
        }

        if (y === targetYear) currVal += inc;
        else prevVal += inc;
    }

    if (prevVal <= 0) return null;
    return Math.round(((currVal - prevVal) / prevVal) * 100);
}
