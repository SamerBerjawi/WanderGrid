import type { Transport, Trip, TripClassification, User } from '../types';
import { canonicalCountryName } from '../services/countryRegistry';
import { calculateDistance } from '../services/geocoding';
import { isPastTrip } from './tripsModel';
import { resolveLegEnd, resolveNonFlightLegEnd, type LngLat } from './mapPoints';
import type { CountryIndex } from './countryLookup';
import { personName, TRIP_CLASSIFICATIONS, tripClassification } from './tripPeople';

export interface CountryOption {
    label: string;
    value: string;
}

export type MapFilterScope = 'matching_legs' | 'matching_trips';
export type FilterLegMode = 'flight' | 'rail' | 'road' | 'sea';
export type TravelSeason = 'spring' | 'summer' | 'autumn' | 'winter';
export type CabinFilterValue = 'Economy' | 'Premium Economy' | 'Business' | 'First' | 'Unknown';
export type ProvenanceFilterValue = 'recorded' | 'calculated' | 'geodesic';

export const UNKNOWN_PROVIDER_VALUE = '__unknown__';

export interface MapFilterState {
    statusFilter: 'all' | 'Past' | 'Upcoming' | 'Planning';
    yearFilter: string;
    countryFilter: string[];
    depFilter: string[];
    arrFilter: string[];
    dateFrom: string;
    dateTo: string;
    filterScope?: MapFilterScope;
    modeFilter?: FilterLegMode[];
    seasonFilter?: TravelSeason[];
    providerFilter?: string[];
    cabinFilter?: CabinFilterValue[];
    classificationFilter?: TripClassification[];
    memberFilter?: string[];
    memberMatch?: 'any' | 'all';
    minDistanceKm?: number | null;
    maxDistanceKm?: number | null;
    provenanceFilter?: ProvenanceFilterValue[];
}

export interface FilterFacets {
    modes: Array<{ value: FilterLegMode; label: string }>;
    providers: Array<{ value: string; label: string }>;
    cabins: Array<{ value: CabinFilterValue; label: string }>;
    classifications: Array<{ value: TripClassification; label: string }>;
    members: Array<{ value: string; label: string }>;
    provenances: Array<{ value: ProvenanceFilterValue; label: string }>;
}

export interface FilterStats {
    eligibleTrips: number;
    eligibleLegs: number;
    visibleTrips: number;
    visibleLegs: number;
}

type CoordLookup = (name: string) => { lat: number; lng: number } | undefined;

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}/;

/** Extract YYYY-MM-DD calendar day without UTC timezone shift. */
export const isoDay = (value?: string): string => {
    if (!value || typeof value !== 'string') return '';
    const trimmed = value.trim();
    return ISO_DAY_RE.test(trimmed) ? trimmed.slice(0, 10) : '';
};

/** Extract YYYY calendar year without UTC timezone shift. */
export const yearOfIso = (value?: string): string => {
    const day = isoDay(value);
    return day ? day.slice(0, 4) : '';
};

const SEA_KEYWORDS = ['cruise', 'ferry', 'boat', 'ship'];
const ROAD_KEYWORDS = ['car', 'drive', 'driving', 'bus', 'road', 'taxi'];

export const legModeOfTransport = (raw?: string): FilterLegMode | null => {
    const m = (raw || 'Flight').trim().toLowerCase();
    if (m === 'flight' || m === 'air' || m === 'plane') return 'flight';
    if (m.includes('train') || m.includes('rail')) return 'rail';
    if (SEA_KEYWORDS.some(s => m.includes(s))) return 'sea';
    if (ROAD_KEYWORDS.some(s => m.includes(s))) return 'road';
    return null;
};

/** Extract astronomical/meteorological calendar season from YYYY-MM-DD without timezone shifts. */
export const seasonOfIso = (value?: string): TravelSeason | '' => {
    const day = isoDay(value);
    if (!day) return '';
    const month = Number(day.slice(5, 7));
    if (month >= 3 && month <= 5) return 'spring';
    if (month >= 6 && month <= 8) return 'summer';
    if (month >= 9 && month <= 11) return 'autumn';
    if (month === 12 || month === 1 || month === 2) return 'winter';
    return '';
};

const legProvenanceOf = (tr: Transport, mode: FilterLegMode | null): ProvenanceFilterValue => {
    if (Array.isArray(tr.track) && tr.track.length >= 2) return 'recorded';
    return mode === 'flight' ? 'geodesic' : 'calculated';
};

const legMembersOf = (tr: Transport, trip: Trip): string[] => {
    if (Array.isArray(tr.passengers) && tr.passengers.length > 0) return tr.passengers;
    if (Array.isArray(trip.participants) && trip.participants.length > 0) return trip.participants;
    return [];
};

const membersMatchFilter = (ids: string[], filterIds: string[], matchMode: 'any' | 'all'): boolean => {
    if (ids.length === 0) return false;
    const set = new Set(ids);
    return matchMode === 'all'
        ? filterIds.every(id => set.has(id))
        : filterIds.some(id => set.has(id));
};

const legDistanceKmOf = (tr: Transport, mode: FilterLegMode | null, lookup: CoordLookup): number | null => {
    if (typeof tr.distance === 'number' && Number.isFinite(tr.distance) && tr.distance > 0) {
        return tr.distance;
    }
    const resolve = mode === 'flight' ? resolveLegEnd : resolveNonFlightLegEnd;
    const from = resolve(tr.origin, tr.originLat, tr.originLng, lookup);
    const to = resolve(tr.destination, tr.destLat, tr.destLng, lookup);
    if (!from || !to) return null;
    const d = calculateDistance(from[1], from[0], to[1], to[0]);
    return Number.isFinite(d) && d > 0 ? d : null;
};

/** Collect sorted facet options across all non-cancelled trips so active selections never vanish. */
export const collectFilterFacets = (trips: Trip[], users: User[] = []): FilterFacets => {
    const modeSet = new Set<FilterLegMode>();
    const providerMap = new Map<string, string>();
    let hasUnknownProvider = false;
    const cabinSet = new Set<CabinFilterValue>();
    const classificationSet = new Set<TripClassification>();
    const memberMap = new Map<string, string>();
    const provenanceSet = new Set<ProvenanceFilterValue>();

    for (const trip of trips) {
        if (trip.status === 'Cancelled') continue;
        classificationSet.add(tripClassification(trip));

        for (const pid of trip.participants || []) {
            if (!pid || memberMap.has(pid)) continue;
            memberMap.set(pid, personName(pid, trip, users));
        }

        for (const tr of trip.transports || []) {
            const lm = legModeOfTransport(tr.mode);
            if (lm) modeSet.add(lm);
            provenanceSet.add(legProvenanceOf(tr, lm));

            const prov = (tr.provider || '').trim();
            if (prov) providerMap.set(prov.toLowerCase(), prov);
            else hasUnknownProvider = true;

            if (tr.travelClass) cabinSet.add(tr.travelClass);
            else if (lm === 'flight') cabinSet.add('Unknown');

            for (const pid of tr.passengers || []) {
                if (!pid) continue;
                if (!memberMap.has(pid)) memberMap.set(pid, personName(pid, trip, users));
            }
        }
    }

    const MODE_ORDER: Array<{ value: FilterLegMode; label: string }> = [
        { value: 'flight', label: 'Flight' },
        { value: 'rail', label: 'Rail' },
        { value: 'road', label: 'Road' },
        { value: 'sea', label: 'Sea' },
    ];
    const CABIN_ORDER: CabinFilterValue[] = ['Economy', 'Premium Economy', 'Business', 'First', 'Unknown'];
    const PROV_LABELS: Record<ProvenanceFilterValue, string> = {
        recorded: 'Recorded track',
        calculated: 'Routed path',
        geodesic: 'Great-circle',
    };

    const providers = Array.from(providerMap.entries())
        .map(([, label]) => ({ value: label, label }))
        .sort((a, b) => a.label.localeCompare(b.label));
    if (hasUnknownProvider) providers.push({ value: UNKNOWN_PROVIDER_VALUE, label: 'Unknown operator' });

    const cabins = CABIN_ORDER.filter(c => cabinSet.has(c)).map(c => ({ value: c, label: c === 'Unknown' ? 'Unknown cabin' : c }));
    const classifications = TRIP_CLASSIFICATIONS.filter(c => classificationSet.has(c)).map(c => ({ value: c, label: c }));
    const members = Array.from(memberMap.entries())
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label));
    const modes = MODE_ORDER.filter(m => modeSet.has(m.value));
    const provenances = (['recorded', 'calculated', 'geodesic'] as ProvenanceFilterValue[])
        .filter(p => provenanceSet.has(p))
        .map(value => ({ value, label: PROV_LABELS[value] }));

    return { modes, providers, cabins, classifications, members, provenances };
};

export const countActiveFilters = (f: MapFilterState): number =>
    (f.statusFilter !== 'all' ? 1 : 0) +
    (f.yearFilter !== 'all' ? 1 : 0) +
    (f.countryFilter.length > 0 ? 1 : 0) +
    (f.depFilter.length > 0 ? 1 : 0) +
    (f.arrFilter.length > 0 ? 1 : 0) +
    (f.dateFrom || f.dateTo ? 1 : 0) +
    ((f.modeFilter?.length ?? 0) > 0 ? 1 : 0) +
    ((f.seasonFilter?.length ?? 0) > 0 ? 1 : 0) +
    ((f.providerFilter?.length ?? 0) > 0 ? 1 : 0) +
    ((f.cabinFilter?.length ?? 0) > 0 ? 1 : 0) +
    ((f.classificationFilter?.length ?? 0) > 0 ? 1 : 0) +
    ((f.memberFilter?.length ?? 0) > 0 ? 1 : 0) +
    (f.minDistanceKm != null || f.maxDistanceKm != null ? 1 : 0) +
    ((f.provenanceFilter?.length ?? 0) > 0 ? 1 : 0);

export const countFilterStats = (allTrips: Trip[], filteredTrips: Trip[]): FilterStats => {
    const activeAll = allTrips.filter(t => t.status !== 'Cancelled');
    const eligibleLegs = activeAll.reduce((sum, t) => sum + (t.transports?.length || 0), 0);
    const visibleLegs = filteredTrips.reduce((sum, t) => sum + (t.transports?.length || 0), 0);
    return {
        eligibleTrips: activeAll.length,
        eligibleLegs,
        visibleTrips: filteredTrips.length,
        visibleLegs,
    };
};

/** Inclusive overlap between two calendar date intervals [aStart, aEnd] and [bStart, bEnd]. */
export const rangesOverlap = (aStart: string, aEnd: string, bStart: string, bEnd: string): boolean => {
    if (!bStart && !bEnd) return true;
    const start = aStart || aEnd;
    const end = aEnd || aStart;
    if (!start || !end) return false;
    if (bStart && end < bStart) return false;
    if (bEnd && start > bEnd) return false;
    return true;
};

const normPlace = (v?: string): string => (v || '').trim().toUpperCase();

const resolveCountryCodeAt = (
    name: string | undefined,
    lat: unknown,
    lng: unknown,
    countryIndex: CountryIndex,
    lookup: CoordLookup
): { code: string; label: string } | null => {
    const pt: LngLat | null = resolveLegEnd(name, lat, lng, lookup);
    if (!pt) return null;
    const hit = countryIndex.find(pt[0], pt[1]);
    if (!hit?.code) return null;
    return { code: hit.code, label: canonicalCountryName(hit.code, hit.name) };
};

/** Collect sorted unique countries (ISO2 code + canonical name) touched by any transport endpoint. */
export const collectTripCountries = (
    trips: Trip[],
    countryIndex: CountryIndex | null,
    lookup: CoordLookup
): CountryOption[] => {
    if (!countryIndex) return [];
    const byCode = new Map<string, string>();

    for (const trip of trips) {
        for (const tr of trip.transports || []) {
            const o = resolveCountryCodeAt(tr.origin, tr.originLat, tr.originLng, countryIndex, lookup);
            if (o && !byCode.has(o.code)) byCode.set(o.code, o.label);
            const d = resolveCountryCodeAt(tr.destination, tr.destLat, tr.destLng, countryIndex, lookup);
            if (d && !byCode.has(d.code)) byCode.set(d.code, d.label);
        }
    }

    return Array.from(byCode.entries())
        .map(([value, label]) => ({ value, label }))
        .sort((a, b) => a.label.localeCompare(b.label));
};

const effectiveLegStatus = (trip: Trip, tr: Transport, today: string): 'Past' | 'Upcoming' | 'Planning' => {
    if (isPastTrip(trip, today)) return 'Past';
    if (trip.status === 'Planning') return 'Planning';
    const dep = isoDay(tr.departureDate);
    if (dep) return dep < today ? 'Past' : 'Upcoming';
    return 'Upcoming';
};

const tripMatchesTripLevelDates = (trip: Trip, yearFilter: string, dateFrom: string, dateTo: string): boolean => {
    const tStart = isoDay(trip.startDate);
    const tEnd = isoDay(trip.endDate) || tStart;
    if (yearFilter !== 'all') {
        if (!rangesOverlap(tStart, tEnd, `${yearFilter}-01-01`, `${yearFilter}-12-31`)) return false;
    }
    if (dateFrom || dateTo) {
        if (!rangesOverlap(tStart, tEnd, isoDay(dateFrom), isoDay(dateTo))) return false;
    }
    return true;
};

const legMatchesFilters = (
    tr: Transport,
    trip: Trip,
    filters: MapFilterState,
    countrySet: Set<string> | null,
    depSet: Set<string> | null,
    arrSet: Set<string> | null,
    providerSet: Set<string> | null,
    countryIndex: CountryIndex | null,
    lookup: CoordLookup,
    today: string
): boolean => {
    const {
        statusFilter,
        yearFilter,
        dateFrom,
        dateTo,
        modeFilter,
        seasonFilter,
        cabinFilter,
        classificationFilter,
        memberFilter,
        memberMatch = 'any',
        minDistanceKm,
        maxDistanceKm,
        provenanceFilter,
    } = filters;

    if (statusFilter !== 'all') {
        if (effectiveLegStatus(trip, tr, today) !== statusFilter) return false;
    }

    const lStart = isoDay(tr.departureDate) || isoDay(trip.startDate);
    const lEnd = isoDay(tr.arrivalDate) || isoDay(tr.departureDate) || isoDay(trip.endDate) || isoDay(trip.startDate);

    if (yearFilter !== 'all') {
        if (!rangesOverlap(lStart, lEnd, `${yearFilter}-01-01`, `${yearFilter}-12-31`)) return false;
    }

    if (dateFrom || dateTo) {
        if (!rangesOverlap(lStart, lEnd, isoDay(dateFrom), isoDay(dateTo))) return false;
    }

    const legMode = legModeOfTransport(tr.mode);
    if (modeFilter && modeFilter.length > 0) {
        if (!legMode || !modeFilter.includes(legMode)) return false;
    }

    if (seasonFilter && seasonFilter.length > 0) {
        const season = seasonOfIso(lStart);
        if (!season || !seasonFilter.includes(season)) return false;
    }

    if (classificationFilter && classificationFilter.length > 0) {
        if (!classificationFilter.includes(tripClassification(trip))) return false;
    }

    if (providerSet) {
        const prov = (tr.provider || '').trim().toLowerCase();
        const key = prov || UNKNOWN_PROVIDER_VALUE;
        if (!providerSet.has(key)) return false;
    }

    if (cabinFilter && cabinFilter.length > 0) {
        const cabin: CabinFilterValue = tr.travelClass ?? 'Unknown';
        if (!cabinFilter.includes(cabin)) return false;
    }

    if (memberFilter && memberFilter.length > 0) {
        if (!membersMatchFilter(legMembersOf(tr, trip), memberFilter, memberMatch)) return false;
    }

    if (minDistanceKm != null || maxDistanceKm != null) {
        const dist = legDistanceKmOf(tr, legMode, lookup);
        if (dist == null) return false;
        if (minDistanceKm != null && dist < minDistanceKm) return false;
        if (maxDistanceKm != null && dist > maxDistanceKm) return false;
    }

    if (provenanceFilter && provenanceFilter.length > 0) {
        if (!provenanceFilter.includes(legProvenanceOf(tr, legMode))) return false;
    }

    if (countrySet && countryIndex) {
        const o = resolveCountryCodeAt(tr.origin, tr.originLat, tr.originLng, countryIndex, lookup);
        const d = resolveCountryCodeAt(tr.destination, tr.destLat, tr.destLng, countryIndex, lookup);
        if (!((o != null && countrySet.has(o.code)) || (d != null && countrySet.has(d.code)))) {
            return false;
        }
    }

    if (depSet && !depSet.has(normPlace(tr.origin))) return false;
    if (arrSet && !arrSet.has(normPlace(tr.destination))) return false;

    return true;
};

/**
 * Filter trips for the map (MAP-02 & UX-04):
 * - Default scope (`matching_legs`): every active facet must match the same transport leg.
 * - Opt-in scope (`matching_trips`): keeps all legs of any trip that has at least one matching leg.
 * - Calendar date overlaps and seasons are evaluated without UTC timezone shifts.
 */
export const filterTripsForMap = (
    trips: Trip[],
    filters: MapFilterState,
    countryIndex: CountryIndex | null,
    lookup: CoordLookup,
    today: string = new Date().toISOString().split('T')[0]
): Trip[] => {
    const {
        statusFilter,
        yearFilter,
        countryFilter,
        depFilter,
        arrFilter,
        dateFrom,
        dateTo,
        filterScope = 'matching_legs',
        modeFilter,
        seasonFilter,
        providerFilter,
        cabinFilter,
        classificationFilter,
        memberFilter,
        memberMatch = 'any',
        minDistanceKm,
        maxDistanceKm,
        provenanceFilter,
    } = filters;

    const countrySet = countryFilter.length > 0 && countryIndex ? new Set(countryFilter.map(c => c.trim().toUpperCase())) : null;
    const depSet = depFilter.length > 0 ? new Set(depFilter.map(normPlace).filter(Boolean)) : null;
    const arrSet = arrFilter.length > 0 ? new Set(arrFilter.map(normPlace).filter(Boolean)) : null;
    const providerSet = providerFilter && providerFilter.length > 0
        ? new Set(providerFilter.map(p => (p === UNKNOWN_PROVIDER_VALUE ? UNKNOWN_PROVIDER_VALUE : p.trim().toLowerCase())).filter(Boolean))
        : null;
    const hasLegOnlyFacet = Boolean(
        countrySet || depSet || arrSet ||
        (modeFilter && modeFilter.length > 0) ||
        providerSet ||
        (cabinFilter && cabinFilter.length > 0) ||
        minDistanceKm != null ||
        maxDistanceKm != null ||
        (provenanceFilter && provenanceFilter.length > 0)
    );

    const result: Trip[] = [];

    for (const trip of trips) {
        if (trip.status === 'Cancelled') continue;

        const transports = trip.transports || [];

        if (transports.length === 0) {
            if (hasLegOnlyFacet) continue;
            if (statusFilter !== 'all') {
                const isPast = isPastTrip(trip, today);
                if (statusFilter === 'Past' && !isPast) continue;
                if (statusFilter === 'Upcoming' && (isPast || trip.status !== 'Upcoming')) continue;
                if (statusFilter === 'Planning' && (isPast || trip.status !== 'Planning')) continue;
            }
            if (!tripMatchesTripLevelDates(trip, yearFilter, dateFrom, dateTo)) continue;
            if (seasonFilter && seasonFilter.length > 0) {
                const season = seasonOfIso(trip.startDate);
                if (!season || !seasonFilter.includes(season)) continue;
            }
            if (classificationFilter && classificationFilter.length > 0 && !classificationFilter.includes(tripClassification(trip))) continue;
            if (memberFilter && memberFilter.length > 0) {
                const participants = Array.isArray(trip.participants) ? trip.participants : [];
                if (!membersMatchFilter(participants, memberFilter, memberMatch)) continue;
            }
            result.push(trip);
            continue;
        }

        const matched = transports.filter(tr =>
            legMatchesFilters(tr, trip, filters, countrySet, depSet, arrSet, providerSet, countryIndex, lookup, today)
        );

        if (matched.length === 0) continue;

        if (filterScope === 'matching_trips') {
            result.push(trip);
        } else {
            result.push(matched.length === transports.length ? trip : { ...trip, transports: matched });
        }
    }

    return result;
};
