/**
 * Deterministic Visit History & Evidence Engine for WanderGrid Atlas 2.0
 * (`A20-011`..`A20-015`, `ATL-01`..`ATL-08`, `ATL-14`, `ATL-15`, `ATL-19`).
 *
 * Strictly enforces:
 * 1. Future travel, tentative itineraries, unbooked plans, skipped activities, and cancelled records NEVER become visits.
 * 2. Airport connections count as transit only; flight arrival without stay/activity is unconfirmed arrival evidence.
 * 3. Partial/unknown historical dates are preserved without inventing today() or January 1.
 * 4. Repeat visits & border re-entry (`A -> B -> A`) remain independent visit events.
 * 5. Overlapping hotel/residence stays union cleanly per traveler & geography (never double-counting days/nights).
 * 6. Rejected candidate fingerprints remain suppressed across scans unless material evidence changes.
 * 7. Source deletions/cancellations reconcile derived evidence without touching manual independent visits.
 * 8. Legacy migration is additive, idempotent, dry-run inspectable, and preserves notes/IDs/exclusions/unknown dates.
 */

import type {
    Accommodation,
    Activity,
    AtlasConfirmationState,
    AtlasDatePrecision,
    AtlasEvidenceLink,
    AtlasEvidenceSourceKind,
    AtlasPlaceKind,
    AtlasResidenceInterval,
    AtlasVisitEvent,
    AtlasVisitKind,
    Transport,
    Trip,
    VisitedItem,
} from '../types';
import { getResidenceStatuses } from '../types';
import type { VisitRecord } from '../services/places';
import { canonicalCountryName, normalizeCountryCode } from '../services/countryRegistry';
import { cleanCityName } from '../services/geocoding';
import { airportRow } from '../services/geocoding';
import { splitIndependentPlaces } from './atlasIdentity';

export type RecordClassification = 'confirmed_visit' | 'candidate_visit' | 'transit' | 'unconfirmed_arrival' | 'upcoming' | 'excluded_non_visit';

export interface ClassifiedEvidence {
    classification: RecordClassification;
    placeKey: string;
    placeKind: AtlasPlaceKind;
    placeName: string;
    countryCode?: string;
    evidence: AtlasEvidenceLink;
}

export interface EpisodeSummary {
    placeKey: string;
    firstKnownDate?: string;
    firstKnownPrecision?: AtlasDatePrecision;
    lastKnownDate?: string;
    lastKnownPrecision?: AtlasDatePrecision;
    confirmedVisitCount: number;
    transitCount: number;
    upcomingCount: number;
    candidateCount: number;
    knownDays: number;
    knownNights: number;
    unknownDurationCount: number;
    hasUndatedEvents: boolean;
}

export interface LegacyMigrationReport {
    totalStored: number;
    migratedCount: number;
    unchangedCount: number;
    preservedUnknownDates: number;
    preservedWishlistCount: number;
    preservedLayoverCount: number;
    excludedMarkersCount: number;
    ukParentCount: number;
    ambiguousCityNames: string[];
    dryRun: boolean;
}

const DAY_MS = 86_400_000;

export const inferDatePrecision = (raw?: string | null): AtlasDatePrecision => {
    const s = (raw || '').trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return 'day';
    if (/^\d{4}-\d{2}$/.test(s)) return 'month';
    if (/^\d{4}$/.test(s)) return 'year';
    return 'unknown';
};

export const normalizePartialDate = (raw?: string | null): { date?: string; precision: AtlasDatePrecision } => {
    const s = (raw || '').trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return { date: s.slice(0, 10), precision: 'day' };
    if (/^\d{4}-\d{2}$/.test(s)) return { date: s, precision: 'month' };
    if (/^\d{4}$/.test(s)) return { date: s, precision: 'year' };
    return { date: undefined, precision: 'unknown' };
};

export const isFutureDate = (raw: string | undefined, todayIso: string): boolean => {
    if (!raw) return false;
    const { date, precision } = normalizePartialDate(raw);
    if (!date) return false;
    const todayYear = todayIso.slice(0, 4);
    const todayMonth = todayIso.slice(0, 7);
    if (precision === 'day') return date > todayIso;
    if (precision === 'month') return date > todayMonth;
    if (precision === 'year') return date > todayYear;
    return false;
};

export const evidenceFingerprint = (parts: Array<string | number | undefined | null>): string => {
    const norm = parts.map(p => (p === undefined || p === null ? '' : String(p).trim().toLowerCase())).join('|');
    let hash = 2166136261;
    for (let i = 0; i < norm.length; i++) {
        hash ^= norm.charCodeAt(i);
        hash = Math.imul(hash, 16777619);
    }
    return `ev_${(hash >>> 0).toString(36)}`;
};

const todayFallbackIso = (): string => new Date().toISOString().slice(0, 10);

const isPlanUnconfirmed = (plan?: { bookingStatus?: string; state?: string } | null): boolean =>
    !!plan && (
        plan.bookingStatus === 'unbooked' ||
        plan.bookingStatus === 'candidate' ||
        plan.state === 'candidate' ||
        plan.state === 'skipped'
    );

export const evaluateTripEligibility = (trip: Trip, todayIso = todayFallbackIso()): {
    status: 'completed' | 'active' | 'upcoming' | 'tentative' | 'cancelled';
    reason: string;
} => {
    if (trip.status === 'Cancelled' || trip.intent === 'cancelled') {
        return { status: 'cancelled', reason: 'Trip was cancelled' };
    }
    if (trip.status === 'Planning' || trip.intent === 'planned') {
        return { status: 'tentative', reason: 'Tentative/planning itinerary is not a confirmed visit' };
    }
    if (trip.startDate && isFutureDate(trip.startDate, todayIso)) {
        return { status: 'upcoming', reason: `Trip starts in the future (${trip.startDate})` };
    }
    if (trip.endDate && trip.endDate.slice(0, 10) > todayIso) {
        return { status: 'active', reason: 'Trip is currently in progress' };
    }
    if (trip.status === 'Upcoming' && !trip.startDate) {
        return { status: 'upcoming', reason: 'Trip marked Upcoming' };
    }
    return { status: 'completed', reason: 'Confirmed trip in completed period' };
};

export const evaluateStayEligibility = (
    stay: Accommodation,
    trip: Trip,
    todayIso = todayFallbackIso(),
): RecordClassification => {
    const tripEval = evaluateTripEligibility(trip, todayIso);
    if (tripEval.status === 'cancelled' || tripEval.status === 'tentative') return 'excluded_non_visit';
    if (isPlanUnconfirmed(stay.plan)) return 'excluded_non_visit';
    if (!stay.checkInDate && tripEval.status === 'upcoming') return 'upcoming';
    if (stay.checkInDate && isFutureDate(stay.checkInDate, todayIso)) return 'upcoming';
    const end = stay.checkOutDate || stay.checkInDate;
    if (end && isFutureDate(end, todayIso) && stay.checkInDate && stay.checkInDate.slice(0, 10) <= todayIso) {
        return 'confirmed_visit';
    }
    if (end && !isFutureDate(end, todayIso)) {
        // Stay has a confirmation code or completed non-plan booking on completed trip.
        return stay.confirmationCode || tripEval.status === 'completed' ? 'confirmed_visit' : 'candidate_visit';
    }
    return tripEval.status === 'upcoming' ? 'upcoming' : 'candidate_visit';
};

export const evaluateActivityEligibility = (
    activity: Activity,
    trip: Trip,
    placesVisits: VisitRecord[] = [],
    todayIso = todayFallbackIso(),
): RecordClassification => {
    const tripEval = evaluateTripEligibility(trip, todayIso);
    if (tripEval.status === 'cancelled' || tripEval.status === 'tentative') return 'excluded_non_visit';
    if (isPlanUnconfirmed(activity.plan)) return 'excluded_non_visit';

    const linkedVisit = placesVisits.find(v => v.tripId === trip.id && v.itemId === activity.id);
    if (linkedVisit) {
        if (linkedVisit.outcome === 'visited') return 'confirmed_visit';
        if (linkedVisit.outcome === 'skipped' || linkedVisit.outcome === 'canceled') return 'excluded_non_visit';
    }
    if (activity.date && isFutureDate(activity.date, todayIso)) return 'upcoming';
    if (!activity.date && tripEval.status === 'upcoming') return 'upcoming';
    // Activity on completed trip without explicit Places VisitRecord is candidate unless explicitly confirmed elsewhere
    return tripEval.status === 'completed' && Boolean(activity.date) ? 'candidate_visit' : 'upcoming';
};

export const evaluateFlightEligibility = (
    flight: Partial<Transport> & { status?: string; date?: string; isLayover?: boolean; layover?: boolean; destCountryCode?: string; destCity?: string },
    trip?: Trip,
    todayIso = todayFallbackIso(),
): RecordClassification => {
    if (flight.status === 'Cancelled' || flight.operationalStatus === 'cancelled' || flight.bookingStatus === 'cancelled' || flight.bookingStatus === 'missed' || flight.bookingStatus === 'refunded') {
        return 'excluded_non_visit';
    }
    if (trip) {
        const te = evaluateTripEligibility(trip, todayIso);
        if (te.status === 'cancelled' || te.status === 'tentative') return 'excluded_non_visit';
    }
    if (flight.bookingStatus === 'planned' || isPlanUnconfirmed(flight.plan)) return 'excluded_non_visit';

    const flightDate = flight.arrivalDate || flight.departureDate || flight.date;
    if (flightDate && isFutureDate(flightDate, todayIso) && flight.operationalStatus !== 'arrived' && flight.operationalStatus !== 'landed' && !flight.userConfirmedFlown) {
        return 'upcoming';
    }
    if (flight.isLayover || flight.layover) return 'transit';
    return 'unconfirmed_arrival';
};

export const evaluateGroundTransportEligibility = (
    leg: Partial<Transport> & { status?: string; date?: string },
    trip?: Trip,
    todayIso = todayFallbackIso(),
): RecordClassification => {
    if (leg.status === 'Cancelled' || leg.bookingStatus === 'cancelled') return 'excluded_non_visit';
    if (trip) {
        const te = evaluateTripEligibility(trip, todayIso);
        if (te.status === 'cancelled' || te.status === 'tentative') return 'excluded_non_visit';
    }
    const d = leg.arrivalDate || leg.departureDate || leg.date;
    if (d && isFutureDate(d, todayIso)) return 'upcoming';
    if (leg.isLayover) return 'transit';
    return 'candidate_visit';
};

const flightArrivalCountry = (f: any): string | undefined => {
    const raw = normalizeCountryCode(f.destCountryCode || '');
    if (raw && raw !== 'XX') return raw;
    const ap = airportRow(String(f.destination || '').trim().toUpperCase());
    return ap?.iso ? normalizeCountryCode(ap.iso) : undefined;
};

/**
 * Extracts deterministic classified geographical evidence across trips, stays, activities,
 * independent transports, road trips, and confirmed Places WG-04 VisitRecords.
 * Never performs GPS track analysis or photography inspection.
 */
export const collectAtlasEvidence = ({
    trips = [],
    flights = [],
    roadTrips = [],
    placesVisits = [],
    placesById = new Map<string, { id: string; name: string; countryCode?: string; lat?: number; lon?: number }>(),
    todayIso = todayFallbackIso(),
}: {
    trips?: Trip[];
    flights?: any[];
    roadTrips?: any[];
    placesVisits?: VisitRecord[];
    placesById?: Map<string, { id: string; name: string; countryCode?: string; lat?: number; lon?: number }>;
    todayIso?: string;
}): ClassifiedEvidence[] => {
    const out: ClassifiedEvidence[] = [];

    for (const v of placesVisits) {
        if (v.outcome !== 'visited') continue;
        const p = placesById.get(v.placeId);
        const countryCode = p?.countryCode ? normalizeCountryCode(p.countryCode) : undefined;
        const placeKey = countryCode && countryCode !== 'XX'
            ? `country:${countryCode}`
            : `place:${v.placeId}`;
        const dateNorm = normalizePartialDate(v.date);
        const fp = evidenceFingerprint(['places_visit', v.id, v.placeId, dateNorm.date]);
        out.push({
            classification: 'confirmed_visit',
            placeKey,
            placeKind: countryCode ? 'country' : 'poi',
            placeName: p?.name || v.placeId,
            countryCode,
            evidence: {
                id: `ev_pv_${v.id}`,
                sourceKind: 'places_visit',
                sourceId: v.id,
                tripId: v.tripId ?? undefined,
                itemId: v.itemId ?? undefined,
                label: p ? `Visited ${p.name}` : 'Confirmed place visit',
                date: dateNorm.date,
                precision: v.precision || dateNorm.precision,
                fingerprint: fp,
                reason: 'Confirmed member visit record in Places',
            },
        });
    }

    for (const trip of trips) {
        const tripEval = evaluateTripEligibility(trip, todayIso);
        const participants = Array.isArray(trip.participants) ? trip.participants : undefined;

        if (tripEval.status !== 'cancelled' && tripEval.status !== 'tentative') {
            // Secondary destinations & route stops (`ATL-14`) + stays + activities
            for (const stay of trip.accommodations || []) {
                const cls = evaluateStayEligibility(stay, trip, todayIso);
                if (cls === 'excluded_non_visit') continue;
                const code = normalizeCountryCode(stay.coordinates?.countryCode || trip.coordinates?.countryCode || '');
                const validCode = code && code !== 'XX' ? code : undefined;
                if (!validCode) continue;
                const startNorm = normalizePartialDate(stay.checkInDate);
                const endNorm = normalizePartialDate(stay.checkOutDate);
                const fp = evidenceFingerprint(['stay', trip.id, stay.id, validCode, startNorm.date, endNorm.date, cls]);
                out.push({
                    classification: cls,
                    placeKey: `country:${validCode}`,
                    placeKind: 'country',
                    placeName: canonicalCountryName(validCode),
                    countryCode: validCode,
                    evidence: {
                        id: `ev_stay_${stay.id}`,
                        sourceKind: 'stay',
                        sourceId: stay.id,
                        tripId: trip.id,
                        itemId: stay.id,
                        label: `Stay: ${stay.name || trip.name}`,
                        date: startNorm.date,
                        endDate: endNorm.date,
                        precision: startNorm.precision,
                        travelerIds: stay.participants?.length ? stay.participants : participants,
                        fingerprint: fp,
                        reason: cls === 'upcoming' ? `Upcoming stay in ${trip.name}` : `Stay in ${trip.name}`,
                    },
                });
            }

            for (const act of trip.activities || []) {
                const cls = evaluateActivityEligibility(act, trip, placesVisits, todayIso);
                if (cls === 'excluded_non_visit') continue;
                const code = normalizeCountryCode(act.coordinates?.countryCode || trip.coordinates?.countryCode || '');
                const validCode = code && code !== 'XX' ? code : undefined;
                if (!validCode) continue;
                const dateNorm = normalizePartialDate(act.date);
                const fp = evidenceFingerprint(['activity', trip.id, act.id, validCode, dateNorm.date, cls]);
                out.push({
                    classification: cls,
                    placeKey: `country:${validCode}`,
                    placeKind: 'country',
                    placeName: canonicalCountryName(validCode),
                    countryCode: validCode,
                    evidence: {
                        id: `ev_act_${act.id}`,
                        sourceKind: 'activity',
                        sourceId: act.id,
                        tripId: trip.id,
                        itemId: act.id,
                        label: `Activity: ${act.title || act.location || trip.name}`,
                        date: dateNorm.date,
                        precision: dateNorm.precision,
                        travelerIds: act.participants?.length ? act.participants : participants,
                        fingerprint: fp,
                        reason: cls === 'confirmed_visit' ? `Confirmed activity on ${trip.name}` : `Activity on ${trip.name}`,
                    },
                });
            }

            for (const loc of trip.locations || []) {
                const code = normalizeCountryCode(loc.coordinates?.countryCode || '');
                const validCode = code && code !== 'XX' ? code : undefined;
                if (!validCode) continue;
                const dateNorm = normalizePartialDate(loc.startDate || trip.startDate);
                const endNorm = normalizePartialDate(loc.endDate || trip.endDate);
                const cls: RecordClassification = tripEval.status === 'upcoming' || isFutureDate(dateNorm.date, todayIso)
                    ? 'upcoming'
                    : 'candidate_visit';
                const fp = evidenceFingerprint(['trip_loc', trip.id, loc.id, validCode, dateNorm.date, endNorm.date, cls]);
                out.push({
                    classification: cls,
                    placeKey: `country:${validCode}`,
                    placeKind: 'country',
                    placeName: canonicalCountryName(validCode),
                    countryCode: validCode,
                    evidence: {
                        id: `ev_loc_${loc.id}`,
                        sourceKind: 'trip',
                        sourceId: trip.id,
                        tripId: trip.id,
                        itemId: loc.id,
                        label: `Stop: ${loc.name}`,
                        date: dateNorm.date,
                        endDate: endNorm.date,
                        precision: dateNorm.precision,
                        travelerIds: participants,
                        fingerprint: fp,
                        reason: cls === 'upcoming' ? `Upcoming destination stop on ${trip.name}` : `Destination stop on ${trip.name}`,
                    },
                });
            }

            // Primary trip destination fallback only if unambiguous single country AND trip lacks granular stays/activities/locations in that country (`AT-06`, `AT-28`)
            const fragments = trip.location ? splitIndependentPlaces(trip.location) : [];
            const primCode = normalizeCountryCode(trip.coordinates?.countryCode || '');
            const hasGranularInCountry = primCode && primCode !== 'XX' && (
                (trip.accommodations || []).some(a => normalizeCountryCode(a.coordinates?.countryCode || trip.coordinates?.countryCode || '') === primCode)
                || (trip.activities || []).some(a => normalizeCountryCode(a.coordinates?.countryCode || trip.coordinates?.countryCode || '') === primCode)
                || (trip.locations || []).some(l => normalizeCountryCode(l.coordinates?.countryCode || '') === primCode)
            );
            if (primCode && primCode !== 'XX' && fragments.length <= 1 && !hasGranularInCountry) {
                const startNorm = normalizePartialDate(trip.startDate);
                const endNorm = normalizePartialDate(trip.endDate);
                const cls: RecordClassification = tripEval.status === 'upcoming'
                    ? 'upcoming'
                    : tripEval.status === 'completed'
                        ? 'candidate_visit'
                        : 'candidate_visit';
                const fp = evidenceFingerprint(['trip_main', trip.id, primCode, startNorm.date, endNorm.date, cls]);
                out.push({
                    classification: cls,
                    placeKey: `country:${primCode}`,
                    placeKind: 'country',
                    placeName: canonicalCountryName(primCode),
                    countryCode: primCode,
                    evidence: {
                        id: `ev_trip_${trip.id}`,
                        sourceKind: 'trip',
                        sourceId: trip.id,
                        tripId: trip.id,
                        label: `Trip: ${trip.name || trip.location}`,
                        date: startNorm.date,
                        endDate: endNorm.date,
                        precision: startNorm.precision,
                        travelerIds: participants,
                        fingerprint: fp,
                        reason: tripEval.reason,
                    },
                });
            }
        }
    }

    for (const f of flights) {
        if (!f) continue;
        const cls = evaluateFlightEligibility(f, undefined, todayIso);
        if (cls === 'excluded_non_visit') continue;
        const code = flightArrivalCountry(f);
        if (!code) continue;
        const dateNorm = normalizePartialDate(f.arrivalDate || f.departureDate || f.date);
        const srcKind: AtlasEvidenceSourceKind = cls === 'transit' ? 'flight_connection' : 'flight_arrival';
        const fp = evidenceFingerprint([srcKind, f.id, code, dateNorm.date, cls]);
        out.push({
            classification: cls,
            placeKey: `country:${code}`,
            placeKind: 'country',
            placeName: canonicalCountryName(code),
            countryCode: code,
            evidence: {
                id: `ev_flt_${f.id}`,
                sourceKind: srcKind,
                sourceId: f.id,
                tripId: f.tripId,
                label: `${f.identifier || 'Flight'} to ${f.destCity || f.destination || code}`,
                date: dateNorm.date,
                precision: dateNorm.precision,
                travelerIds: Array.isArray(f.passengers) ? f.passengers : f.ownerId ? [f.ownerId] : undefined,
                fingerprint: fp,
                reason: cls === 'transit'
                    ? 'Airport connection — transit only'
                    : cls === 'upcoming'
                        ? 'Upcoming scheduled flight'
                        : 'Flight arrival (unconfirmed stay/visit)',
            },
        });
    }

    for (const r of roadTrips) {
        if (!r) continue;
        const cls = evaluateGroundTransportEligibility(r, undefined, todayIso);
        if (cls === 'excluded_non_visit') continue;
        const code = normalizeCountryCode(r.countryCode || '');
        if (!code || code === 'XX') continue;
        const dateNorm = normalizePartialDate(r.arrivalDate || r.departureDate || r.date);
        const fp = evidenceFingerprint(['ground_transport', r.id, code, dateNorm.date, cls]);
        out.push({
            classification: cls,
            placeKey: `country:${code}`,
            placeKind: 'country',
            placeName: canonicalCountryName(code),
            countryCode: code,
            evidence: {
                id: `ev_rt_${r.id}`,
                sourceKind: 'ground_transport',
                sourceId: r.id,
                tripId: r.tripId,
                label: r.name || `${r.origin || ''} -> ${r.destination || ''}`,
                date: dateNorm.date,
                precision: dateNorm.precision,
                travelerIds: r.ownerId ? [r.ownerId] : undefined,
                fingerprint: fp,
                reason: cls === 'upcoming' ? 'Upcoming overland journey' : 'Overland journey record',
            },
        });
    }

    return out;
};

const parseDayUtc = (iso?: string): number | null => {
    if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
    const t = Date.parse(`${iso.slice(0, 10)}T00:00:00Z`);
    return Number.isFinite(t) ? t : null;
};

const daysBetween = (a: string, b: string): number | null => {
    const ta = parseDayUtc(a);
    const tb = parseDayUtc(b);
    if (ta === null || tb === null) return null;
    return Math.round((tb - ta) / DAY_MS);
};

/**
 * Computes non-overlapping day & night totals across stay/visit intervals (`AT-28`).
 * Intervals with partial/unknown dates increment `unknownDurationCount` rather than inventing days.
 */
export const computeNonOverlappingDuration = (
    intervals: Array<{ startDate?: string; endDate?: string }>,
): { knownDays: number; knownNights: number; unknownDurationCount: number } => {
    const dayRanges: Array<[number, number]> = [];
    const nightRanges: Array<[number, number]> = [];
    let unknownDurationCount = 0;

    for (const iv of intervals) {
        const s = parseDayUtc(iv.startDate);
        const e = parseDayUtc(iv.endDate || iv.startDate);
        if (s === null || e === null || e < s) {
            unknownDurationCount += 1;
            continue;
        }
        dayRanges.push([s, e]); // inclusive calendar days
        if (e > s) nightRanges.push([s, e - DAY_MS]); // nights checked in before checkout day
    }

    const unionCount = (ranges: Array<[number, number]>): number => {
        if (ranges.length === 0) return 0;
        const sorted = [...ranges].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
        let total = 0;
        let [curS, curE] = sorted[0];
        for (let i = 1; i < sorted.length; i++) {
            const [ns, ne] = sorted[i];
            if (ns <= curE + DAY_MS) {
                curE = Math.max(curE, ne);
            } else {
                total += Math.round((curE - curS) / DAY_MS) + 1;
                curS = ns;
                curE = ne;
            }
        }
        total += Math.round((curE - curS) / DAY_MS) + 1;
        return total;
    };

    return {
        knownDays: unionCount(dayRanges),
        knownNights: unionCount(nightRanges),
        unknownDurationCount,
    };
};

/**
 * Computes total residence days up to `asOfDate`, respecting open-ended residence intervals (`AT-29`).
 */
export const computeResidenceDuration = (
    intervals: AtlasResidenceInterval[],
    asOfDate = todayFallbackIso(),
): { days: number; unknownCount: number; activeAsOfDate: boolean } => {
    const clamped: Array<{ startDate?: string; endDate?: string }> = [];
    let activeAsOfDate = false;
    for (const r of intervals) {
        if (!r.startDate) { clamped.push({}); continue; }
        const start = r.startDate.slice(0, 10);
        if (start > asOfDate) continue;
        const end = r.openEnded || !r.endDate ? asOfDate : (r.endDate.slice(0, 10) > asOfDate ? asOfDate : r.endDate.slice(0, 10));
        if (r.openEnded || (r.endDate ? r.endDate.slice(0, 10) >= asOfDate : true)) activeAsOfDate = true;
        clamped.push({ startDate: start, endDate: end });
    }
    const { knownDays, unknownDurationCount } = computeNonOverlappingDuration(clamped);
    return { days: knownDays, unknownCount: unknownDurationCount, activeAsOfDate };
};

export const formatPartialVisitDate = (date?: string, precision: AtlasDatePrecision = 'day'): string => {
    if (!date || precision === 'unknown') return 'Date unknown';
    if (precision === 'year') return date.slice(0, 4);
    if (precision === 'month') return date.slice(0, 7);
    return date.slice(0, 10);
};

/**
 * Groups raw evidence links for one traveler + place into independent visit episodes (`AT-05`, `AT-06`, `AT-07`).
 * - Evidence items separated by a gap (> 1 day) or by a foreign re-entry boundary become separate visit episodes.
 * - Overlapping/same-window evidence (`stay` + `activity` + `flight_arrival`) consolidates into one visit event.
 * - Undated events stay separate from dated events and never invent a year.
 */
export const reconcileVisitEpisodes = (
    placeKey: string,
    placeKind: AtlasPlaceKind,
    existingManualEvents: AtlasVisitEvent[],
    items: ClassifiedEvidence[],
    rejectionFingerprints: Record<string, string> = {},
): AtlasVisitEvent[] => {
    const keptManual = existingManualEvents.filter(e => e.provenance === 'manual' || e.manualLock);
    const derivedItems = items.filter(i =>
        i.placeKey === placeKey &&
        i.classification !== 'upcoming' &&
        i.classification !== 'excluded_non_visit',
    );

    const isSuppressed = (ev: AtlasEvidenceLink) =>
        Boolean(rejectionFingerprints[ev.id] && rejectionFingerprints[ev.id] === ev.fingerprint);

    const activeItems = derivedItems.filter(i => !isSuppressed(i.evidence));

    // Separate transit-only items from stay/visit items
    const visitItems = activeItems.filter(i => i.classification === 'confirmed_visit' || i.classification === 'candidate_visit');
    const transitItems = activeItems.filter(i => i.classification === 'transit');
    const arrivalItems = activeItems.filter(i => i.classification === 'unconfirmed_arrival');

    const episodes: AtlasVisitEvent[] = [...keptManual];

    const datedVisits = visitItems
        .filter(i => i.evidence.date)
        .sort((a, b) => (a.evidence.date || '').localeCompare(b.evidence.date || ''));
    const undatedVisits = visitItems.filter(i => !i.evidence.date);

    let currentGroup: ClassifiedEvidence[] = [];
    const flushGroup = () => {
        if (currentGroup.length === 0) return;
        const dates = currentGroup.map(g => g.evidence.date!).sort();
        const ends = currentGroup.map(g => g.evidence.endDate || g.evidence.date!).sort();
        const startDate = dates[0];
        const endDate = ends[ends.length - 1];
        const hasConfirmed = currentGroup.some(g => g.classification === 'confirmed_visit');
        const hasStay = currentGroup.some(g => g.evidence.sourceKind === 'stay');
        const kind: AtlasVisitKind = hasStay ? 'overnight' : 'visit';
        const confirmation: AtlasConfirmationState = hasConfirmed ? 'confirmed' : 'candidate';
        const precision = inferDatePrecision(startDate);
        const fp = evidenceFingerprint([placeKey, startDate, endDate, ...currentGroup.map(g => g.evidence.fingerprint)]);

        // Do not create a duplicate event if an identical manual event already covers this date window
        const coveredByManual = keptManual.some(m =>
            m.confirmation === 'confirmed' && m.startDate && startDate && m.startDate.slice(0, 7) === startDate.slice(0, 7),
        );
        if (!coveredByManual) {
            episodes.push({
                id: `ve_${fp}`,
                placeKey,
                placeKind,
                kind,
                confirmation,
                precision,
                startDate,
                endDate,
                participants: currentGroup.find(g => g.evidence.travelerIds?.length)?.evidence.travelerIds,
                evidence: currentGroup.map(g => g.evidence),
                provenance: 'derived',
                confidence: hasConfirmed ? 'high' : 'medium',
            });
        }
        currentGroup = [];
    };

    for (const item of datedVisits) {
        if (currentGroup.length === 0) {
            currentGroup.push(item);
            continue;
        }
        const prevEnd = currentGroup[currentGroup.length - 1].evidence.endDate || currentGroup[currentGroup.length - 1].evidence.date!;
        const gap = daysBetween(prevEnd, item.evidence.date!);
        // Same day or within 1 day & same trip -> merge; >1 day gap or explicit re-entry boundary -> separate visit
        const sameTrip = currentGroup[0].evidence.tripId && item.evidence.tripId && currentGroup[0].evidence.tripId === item.evidence.tripId;
        if (gap !== null && gap <= 1 && (sameTrip || item.evidence.sourceKind === 'places_visit' || item.evidence.sourceKind === 'stay')) {
            currentGroup.push(item);
        } else {
            flushGroup();
            currentGroup.push(item);
        }
    }
    flushGroup();

    for (const u of undatedVisits) {
        episodes.push({
            id: `ve_${u.evidence.fingerprint}`,
            placeKey,
            placeKind,
            kind: 'visit',
            confirmation: u.classification === 'confirmed_visit' ? 'confirmed' : 'candidate',
            precision: 'unknown',
            evidence: [u.evidence],
            provenance: 'derived',
            confidence: 'low',
        });
    }

    for (const tr of transitItems) {
        episodes.push({
            id: `ve_tr_${tr.evidence.fingerprint}`,
            placeKey,
            placeKind,
            kind: 'transit',
            confirmation: 'confirmed',
            precision: tr.evidence.precision || inferDatePrecision(tr.evidence.date),
            startDate: tr.evidence.date,
            endDate: tr.evidence.endDate,
            evidence: [tr.evidence],
            provenance: 'derived',
            confidence: 'high',
        });
    }

    for (const arr of arrivalItems) {
        // Attach unconfirmed arrival if it does not already sit within an active visit episode
        const covered = episodes.some(e =>
            e.kind !== 'transit' && e.startDate && arr.evidence.date && e.startDate.slice(0, 7) === arr.evidence.date.slice(0, 7),
        );
        if (!covered) {
            episodes.push({
                id: `ve_arr_${arr.evidence.fingerprint}`,
                placeKey,
                placeKind,
                kind: 'unconfirmed',
                confirmation: 'candidate',
                precision: arr.evidence.precision || inferDatePrecision(arr.evidence.date),
                startDate: arr.evidence.date,
                endDate: arr.evidence.endDate,
                evidence: [arr.evidence],
                provenance: 'derived',
                confidence: 'low',
            });
        }
    }

    return episodes;
};

export const summarizePlaceEpisodes = (events: AtlasVisitEvent[], upcomingCount = 0): EpisodeSummary => {
    const confirmedVisits = events.filter(e =>
        e.confirmation === 'confirmed' &&
        e.kind !== 'transit' &&
        e.kind !== 'unconfirmed',
    );
    const dated = confirmedVisits
        .filter(e => Boolean(e.startDate))
        .sort((a, b) => (a.startDate || '').localeCompare(b.startDate || ''));

    const stays = confirmedVisits.flatMap(e =>
        e.evidence.filter(ev => ev.sourceKind === 'stay').map(ev => ({ startDate: ev.date, endDate: ev.endDate || ev.date })),
    );
    const stayDuration = stays.length > 0 ? computeNonOverlappingDuration(stays) : null;
    const duration = computeNonOverlappingDuration(
        confirmedVisits.map(e => ({ startDate: e.startDate, endDate: e.endDate || e.startDate })),
    );

    const first = dated[0];
    const last = dated[dated.length - 1];

    return {
        placeKey: events[0]?.placeKey || '',
        firstKnownDate: first?.startDate,
        firstKnownPrecision: first?.precision,
        lastKnownDate: last?.endDate || last?.startDate,
        lastKnownPrecision: last?.precision,
        confirmedVisitCount: confirmedVisits.length,
        transitCount: events.filter(e => e.kind === 'transit').length,
        upcomingCount,
        candidateCount: events.filter(e => e.confirmation === 'candidate').length,
        knownDays: duration.knownDays,
        knownNights: stayDuration ? stayDuration.knownNights : duration.knownNights,
        unknownDurationCount: duration.unknownDurationCount,
        hasUndatedEvents: confirmedVisits.some(e => !e.startDate || e.precision === 'unknown'),
    };
};

export const isCandidateSuppressed = (
    evidence: Pick<AtlasEvidenceLink, 'id' | 'fingerprint'>,
    item?: Pick<VisitedItem, 'rejectedEvidenceKeys' | 'rejectionFingerprints'>,
): boolean => {
    if (!item) return false;
    if (item.rejectionFingerprints?.[evidence.id]) {
        return item.rejectionFingerprints[evidence.id] === evidence.fingerprint;
    }
    return Boolean(item.rejectedEvidenceKeys?.includes(evidence.fingerprint));
};

/**
 * Reconciles derived visit events when sources change or are deleted/cancelled (`AT-48`):
 * - Retains all `manual` / `manualLock` / `migrated` visit events even if linked source disappears.
 * - Drops obsolete `derived` events whose source is no longer present or is excluded.
 */
export const reconcileItemAfterSourceChange = (
    item: VisitedItem,
    freshEvidence: ClassifiedEvidence[],
): VisitedItem => {
    const placeKey = item.type === 'country'
        ? `country:${normalizeCountryCode(item.code)}`
        : `city:${cleanCityName(item.name, item.countryCode).toLowerCase()}_${(item.countryCode || 'XX').toLowerCase()}`;
    const existingEvents = item.visitEvents || [];
    const preserved = existingEvents.filter(e => e.provenance === 'manual' || e.provenance === 'migrated' || e.provenance === 'imported' || e.manualLock);
    const merged = reconcileVisitEpisodes(placeKey, item.entityKind || item.type, preserved, freshEvidence, item.rejectionFingerprints || {});
    return {
        ...item,
        visitEvents: merged,
    };
};

/**
 * Dry-run & idempotent additive migration for legacy `VisitedItem` records (`A20-015`, `AT-27`).
 * Never discards notes, IDs, exclusions, unknown dates, or manual provenance, and never invents visit dates.
 */
export const planLegacyAtlasMigration = (
    items: VisitedItem[] | null | undefined,
): { migrated: VisitedItem[]; report: LegacyMigrationReport } => {
    const list = (items || []).filter(Boolean);
    let migratedCount = 0;
    let unchangedCount = 0;
    let preservedUnknownDates = 0;
    let preservedWishlistCount = 0;
    let preservedLayoverCount = 0;
    let excludedMarkersCount = 0;
    let ukParentCount = 0;
    const ambiguousCityNames: string[] = [];

    const migrated = list.map(item => {
        if (item.excluded) excludedMarkersCount += 1;
        if (item.type === 'country' && normalizeCountryCode(item.code) === 'GB') ukParentCount += 1;
        if (item.type === 'city' && (!item.countryCode || item.countryCode === 'XX')) ambiguousCityNames.push(item.name);

        const statuses = getResidenceStatuses(item);
        const hasVisited = statuses.some(s => s === 'visited' || s === 'lived_past' || s === 'lived_current');
        const hasWishlist = statuses.includes('wishlist');
        const hasLayover = statuses.includes('layover') || item.isTransit === true;
        if (hasWishlist) preservedWishlistCount += 1;
        if (hasLayover) preservedLayoverCount += 1;
        const dateNorm = normalizePartialDate(item.visitDate);
        if (!dateNorm.date) preservedUnknownDates += 1;

        if ((item.atlasSchemaVersion ?? 0) >= 2 && Array.isArray(item.visitEvents)) {
            unchangedCount += 1;
            return item;
        }

        migratedCount += 1;
        const placeKey = item.type === 'country'
            ? `country:${normalizeCountryCode(item.code)}`
            : `city:${cleanCityName(item.name, item.countryCode).toLowerCase()}_${(item.countryCode || 'XX').toLowerCase()}`;

        const visitEvents: AtlasVisitEvent[] = [...(item.visitEvents || [])];
        if (!item.excluded && visitEvents.length === 0) {
            if (hasVisited) {
                visitEvents.push({
                    id: `mig_${item.id}`,
                    placeKey,
                    placeKind: item.type,
                    kind: statuses.some(s => s.startsWith('lived_')) ? 'residence' : 'visit',
                    confirmation: 'confirmed',
                    precision: dateNorm.precision,
                    startDate: dateNorm.date,
                    note: item.notes,
                    provenance: item.isManual === false ? 'migrated' : 'manual',
                    evidence: [],
                });
            } else if (hasLayover) {
                visitEvents.push({
                    id: `mig_tr_${item.id}`,
                    placeKey,
                    placeKind: item.type,
                    kind: 'transit',
                    confirmation: 'confirmed',
                    precision: dateNorm.precision,
                    startDate: dateNorm.date,
                    note: item.notes,
                    provenance: 'migrated',
                    evidence: [],
                });
            }
        }

        const wishlistMeta = item.wishlistMeta || (hasWishlist
            ? {
                lifecycle: hasVisited ? 'fulfilled' as const : 'saved' as const,
                notes: item.notes,
                revisitIntent: hasVisited,
            }
            : undefined);

        return {
            ...item,
            entityKind: item.entityKind || item.type,
            visitPrecision: item.visitPrecision || dateNorm.precision,
            residenceStatuses: statuses,
            visitEvents,
            ...(wishlistMeta ? { wishlistMeta } : {}),
            atlasSchemaVersion: 2,
        };
    });

    return {
        migrated,
        report: {
            totalStored: list.length,
            migratedCount,
            unchangedCount,
            preservedUnknownDates,
            preservedWishlistCount,
            preservedLayoverCount,
            excludedMarkersCount,
            ukParentCount,
            ambiguousCityNames: Array.from(new Set(ambiguousCityNames)),
            dryRun: true,
        },
    };
};

export const applyLegacyAtlasMigration = (items: VisitedItem[] | null | undefined) => {
    const res = planLegacyAtlasMigration(items);
    return { ...res, report: { ...res.report, dryRun: false } };
};
