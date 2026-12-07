import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveCountryCode, countryId, mergeCountryRecords, excludedCountryCodes, ukNationsFromCities, isUKConstituent, normalizeCountryCode } from '../services/countryRegistry';
import { affectsCollections } from './useWanderSync';
import { dataService } from '../services/mockDb';
import { runAfterFirstPaint, mapWithConcurrency } from '../services/utils';
import { Trip, TripClassification, User, VisitedItem, CountryResidenceStatus, getResidenceStatuses } from '../types';
import type { MapAppearanceSettings } from '../types/mapAppearance';
import { isPastTrip, todayISO } from '../utils/tripsModel';
import { getCoordinates, getCoordinatesSync, airportRow, farFromTrip, formatProperLocationName, refineUKCountry } from '../services/geocoding';
import { getPhysicalRunways } from '../services/airportRunwayDataset';
import { isFiniteCoordinate, resolveLegEnd, resolveNonFlightLegEnd } from '../utils/mapPoints';
import { isLayoverOnly, scratchToggles } from '../components/new/map/mapScratch';
import { isFlightLeg } from '../utils/legMode';
import { useCountryIndex } from './useReplaySettings';
import {
    collectFilterFacets,
    collectTripCountries,
    countActiveFilters,
    countFilterStats,
    filterTripsForMap,
    yearOfIso,
    type CabinFilterValue,
    type FilterLegMode,
    type MapFilterScope,
    type ProvenanceFilterValue,
    type TravelSeason,
} from '../utils/mapFilters';
import { computeMapMetrics } from '../utils/mapMetrics';

export type ScratchAppearanceFilters = Pick<
    MapAppearanceSettings,
    'showLivedCountries' | 'showVisitedCountries' | 'showLayoverCountries' | 'showWishlistCountries'
>;

export interface ScratchCityPin {
    id: string;
    name: string;
    lat: number;
    lng: number;
    countryCode?: string;
    statuses: CountryResidenceStatus[];
    tripIds: string[];
    source: 'atlas' | 'trip' | 'both';
    coLocated?: Array<{ id: string; name: string; source: 'atlas' | 'trip'; countryCode?: string }>;
}

const geoIsoOf = (raw?: string | null): string => {
    const key = (raw || '').trim().toUpperCase();
    if (!key) return '';
    const entry = airportRow(key);
    const iso = normalizeCountryCode(entry?.iso || entry?.countryCode);
    return iso && iso !== 'XX' ? iso : '';
};

const isExplicitLayoverLeg = (tr: any): boolean => tr?.isLayover === true || tr?.layover === true;

const isTripVisitedByToday = (trip: Trip, today: string): boolean => {
    if (trip.status === 'Cancelled' || trip.status === 'Planning') return false;
    if (isPastTrip(trip, today)) return true;
    return Boolean(trip.startDate && trip.startDate <= today);
};

const sortTransportsChronologically = (transports: NonNullable<Trip['transports']>) =>
    transports
        .map((tr, idx) => ({ tr, idx, key: `${tr.departureDate || ''}|${tr.departureTime || ''}` }))
        .sort((a, b) => (a.key !== b.key ? a.key.localeCompare(b.key) : a.idx - b.idx))
        .map(entry => entry.tr);

export interface ScratchCountryData {
    visitedCountryCodes: string[];
    countryStatusMap: Record<string, CountryResidenceStatus[] | CountryResidenceStatus>;
    countryStatusesByCode: Record<string, CountryResidenceStatus[]>;
    visitedPlaces: ScratchCityPin[];
}

/**
 * Pure computation of scratch map countries, residence/layover/wishlist status maps, and city pins.
 * City records never override country statuses, layover-only countries are kept out of visitedCountryCodes,
 * and cancelled, planning, or future trips do not mark countries as visited yet.
 */
export const deriveScratchCountryData = (
    visited: VisitedItem[],
    trips: Trip[],
    today = todayISO(),
): ScratchCountryData => {
    const countrySet = new Set<string>();
    const statusMap: Record<string, CountryResidenceStatus[] | CountryResidenceStatus> = {};
    const statusByCode: Record<string, CountryResidenceStatus[]> = {};
    const placeMap = new Map<string, ScratchCityPin>();

    const addPin = (entry: {
        id: string;
        name: string;
        lat: number;
        lng: number;
        countryCode?: string;
        statuses?: CountryResidenceStatus[];
        tripId?: string;
        source: 'atlas' | 'trip';
    }) => {
        if (!isFiniteCoordinate(entry.lat, entry.lng)) return;
        const bucket = `${entry.lat.toFixed(3)},${entry.lng.toFixed(3)}`;
        const existing = placeMap.get(bucket);
        if (!existing) {
            placeMap.set(bucket, {
                id: entry.id,
                name: entry.name,
                lat: entry.lat,
                lng: entry.lng,
                countryCode: entry.countryCode,
                statuses: entry.statuses ? [...entry.statuses] : [],
                tripIds: entry.tripId ? [entry.tripId] : [],
                source: entry.source,
            });
            return;
        }
        if (existing.source !== entry.source) existing.source = 'both';
        if (entry.countryCode && !existing.countryCode) existing.countryCode = entry.countryCode;
        if (entry.statuses?.length) {
            existing.statuses = Array.from(new Set([...existing.statuses, ...entry.statuses]));
        }
        if (entry.tripId && !existing.tripIds.includes(entry.tripId)) {
            existing.tripIds.push(entry.tripId);
        }
        const sameName = existing.name.toLowerCase() === entry.name.toLowerCase();
        if (!sameName) {
            const co = existing.coLocated ?? [];
            if (!co.some(c => c.id === entry.id || c.name.toLowerCase() === entry.name.toLowerCase())) {
                co.push({ id: entry.id, name: entry.name, source: entry.source, countryCode: entry.countryCode });
                existing.coLocated = co;
            }
        }
    };

    const excludedCodes = excludedCountryCodes(visited);
    const ukNations = ukNationsFromCities(visited, n => refineUKCountry(n, 'United Kingdom', 'GB').countryCode);
    const countryRecords = mergeCountryRecords(visited, { ukConstituentsFor: () => ukNations });
    const cityRecords = (visited || []).filter(i => i && i.type !== 'country');

    countryRecords.forEach(item => {
        const canonical = resolveCountryCode(item);
        const name = item.name ? item.name.toUpperCase() : (item.countryName ? item.countryName.toUpperCase() : '');
        const statuses = getResidenceStatuses(item);
        const statusKey = canonical && canonical !== 'XX' ? canonical : (name ? `NAME:${name}` : '');

        if (canonical && canonical !== 'XX') statusMap[canonical] = statuses;
        if (name) statusMap[name] = statuses;
        if (statusKey) statusByCode[statusKey] = statuses;

        const hasVisited = statuses.some(s => s === 'visited' || s === 'lived_current' || s === 'lived_past');
        if (hasVisited && canonical && canonical !== 'XX') {
            countrySet.add(canonical);
        }
    });

    cityRecords.forEach(item => {
        const statuses = getResidenceStatuses(item);
        const hasVisited = statuses.some(s => s === 'visited' || s === 'lived_current' || s === 'lived_past');
        let resolvedCountry: string | undefined;
        if (item.countryCode) {
            let cityCountry = normalizeCountryCode(item.countryCode);
            if (cityCountry === 'GB') {
                const refined = normalizeCountryCode(refineUKCountry(item.name || '', 'United Kingdom', 'GB').countryCode);
                if (refined) cityCountry = refined;
            }
            if (cityCountry && cityCountry !== 'XX') resolvedCountry = cityCountry;
            if (hasVisited && resolvedCountry && !excludedCodes.has(resolvedCountry)) {
                countrySet.add(resolvedCountry);
            }
        }
        if (item.type === 'city' && isFiniteCoordinate(item.lat, item.lng)) {
            addPin({
                id: `atlas:${item.id || `${item.name.toLowerCase()}@${item.lat!.toFixed(3)},${item.lng!.toFixed(3)}`}`,
                name: formatProperLocationName(item.name),
                lat: item.lat!,
                lng: item.lng!,
                countryCode: resolvedCountry,
                statuses,
                source: 'atlas',
            });
        }
    });

    const destinationCountries = new Set<string>();
    const layoverCandidateCountries = new Set<string>();
    const activeVisitedTrips = (trips || []).filter(trip => isTripVisitedByToday(trip, today));

    const explicitLayoverArrivals = new Set<string>();
    activeVisitedTrips.forEach(trip => {
        (trip.transports || []).forEach(tr => {
            if (!isFlightLeg(tr) || !isExplicitLayoverLeg(tr)) return;
            const destCode = (tr.destination || '').trim().toUpperCase();
            const arrDate = tr.arrivalDate || tr.departureDate || trip.startDate || '';
            if (destCode) explicitLayoverArrivals.add(`${destCode}|${arrDate}`);
        });
    });

    activeVisitedTrips.forEach(trip => {
        if (trip.location) {
            const iso = geoIsoOf(trip.location);
            if (iso) destinationCountries.add(iso);
        }
        trip.locations?.forEach(l => {
            if (l.name) {
                const iso = geoIsoOf(l.name);
                if (iso) destinationCountries.add(iso);
            }
        });

        const sortedTransports = sortTransportsChronologically(trip.transports || []);
        sortedTransports.forEach((tr, idx) => {
            const originCode = tr.origin?.trim().toUpperCase() || '';
            const destCode = tr.destination?.trim().toUpperCase() || '';
            const originIso = geoIsoOf(originCode);
            const destIso = geoIsoOf(destCode);
            const isFlight = isFlightLeg(tr);

            const prev = idx > 0 ? sortedTransports[idx - 1] : null;
            const prevIsFlight = Boolean(prev) && isFlightLeg(prev);
            const prevDestCode = prev?.destination?.trim().toUpperCase() || '';
            const prevDestIso = geoIsoOf(prevDestCode);
            const prevIsLayover = Boolean(prev) && isExplicitLayoverLeg(prev);
            const isSameAirportConnection = Boolean(prevDestCode) && prevDestCode === originCode;
            const isSameCountryLayoverConnection = prevIsLayover && Boolean(prevDestIso) && prevDestIso === originIso;
            const depDate = tr.departureDate || trip.startDate || '';
            const isConnection = isFlight && (
                (prevIsFlight && (isSameAirportConnection || isSameCountryLayoverConnection))
                || (Boolean(originCode) && explicitLayoverArrivals.has(`${originCode}|${depDate}`))
            );

            if (originIso && !isConnection) {
                destinationCountries.add(originIso);
            }

            if (isFlight) {
                const next = idx < sortedTransports.length - 1 ? sortedTransports[idx + 1] : null;
                const nextIsFlight = Boolean(next) && isFlightLeg(next);
                const nextOriginCode = next?.origin?.trim().toUpperCase() || '';
                const nextOriginIso = geoIsoOf(nextOriginCode);
                const explicitLayover = isExplicitLayoverLeg(tr);
                const isIntermediateFlight = nextIsFlight && (
                    nextOriginCode === destCode
                    || (explicitLayover && Boolean(nextOriginIso) && nextOriginIso === destIso)
                );

                if (destIso) {
                    if (isIntermediateFlight || explicitLayover) {
                        layoverCandidateCountries.add(destIso);
                    } else {
                        destinationCountries.add(destIso);
                    }
                }
            } else if (destIso) {
                destinationCountries.add(destIso);
            }

            if (isFiniteCoordinate(tr.originLat, tr.originLng) && tr.origin) {
                addPin({
                    id: `trip-place:${tr.origin.trim().toLowerCase()}@${tr.originLat!.toFixed(3)},${tr.originLng!.toFixed(3)}`,
                    name: formatProperLocationName(tr.origin),
                    lat: tr.originLat!,
                    lng: tr.originLng!,
                    countryCode: originIso || undefined,
                    tripId: trip.id,
                    source: 'trip',
                });
            }
            if (isFiniteCoordinate(tr.destLat, tr.destLng) && tr.destination) {
                addPin({
                    id: `trip-place:${tr.destination.trim().toLowerCase()}@${tr.destLat!.toFixed(3)},${tr.destLng!.toFixed(3)}`,
                    name: formatProperLocationName(tr.destination),
                    lat: tr.destLat!,
                    lng: tr.destLng!,
                    countryCode: destIso || undefined,
                    tripId: trip.id,
                    source: 'trip',
                });
            }
        });
    });

    excludedCodes.forEach(code => {
        statusMap[code] = [];
        statusByCode[code] = [];
        countrySet.delete(code);
    });
    destinationCountries.forEach(code => {
        if (!excludedCodes.has(code)) countrySet.add(code);
    });

    layoverCandidateCountries.forEach(code => {
        if (!destinationCountries.has(code) && !excludedCodes.has(code) && !statusByCode[code]) {
            statusMap[code] = 'layover';
            statusByCode[code] = ['layover'];
        }
    });

    Object.entries(statusByCode).forEach(([key, value]) => {
        if (isLayoverOnly(value)) countrySet.delete(key);
    });

    if (countrySet.has('GB')) {
        countrySet.delete('GB');
        if (!Array.from(countrySet).some(isUKConstituent)) {
            const targets = ukNations.length > 0 ? ukNations : ['GB-ENG'];
            targets.forEach(n => { if (!excludedCodes.has(n)) countrySet.add(n); });
        }
    }
    countrySet.delete('XX');

    return {
        visitedCountryCodes: Array.from(countrySet),
        countryStatusMap: statusMap,
        countryStatusesByCode: statusByCode,
        visitedPlaces: Array.from(placeMap.values()),
    };
};

const GEO_CONCURRENCY_LIMIT = 4;
const COORD_CACHE_KEY_PREFIX = 'wandergrid_coord_cache_v2';
const LEGACY_COORD_CACHE_KEY = 'wandergrid_coord_cache';
let coordCache: Map<string, { lat: number; lng: number }> | null = null;
let coordCacheOwner: string | null = null;

export const activeSessionUserId = (): string => {
    try {
        if (typeof localStorage === 'undefined') return 'anon';
        const raw = localStorage.getItem('wandergrid_session_user');
        if (!raw) return 'anon';
        const parsed = JSON.parse(raw);
        return typeof parsed?.id === 'string' && parsed.id ? parsed.id : 'anon';
    } catch {
        return 'anon';
    }
};

export const getCoordCache = (userId = activeSessionUserId()) => {
    if (coordCache && coordCacheOwner === userId) return coordCache;
    coordCacheOwner = userId;
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.removeItem(LEGACY_COORD_CACHE_KEY);
            const stored = localStorage.getItem(`${COORD_CACHE_KEY_PREFIX}:${userId}`);
            coordCache = stored ? new Map(JSON.parse(stored)) : new Map();
        } else {
            coordCache = new Map();
        }
    } catch {
        coordCache = new Map();
    }
    return coordCache!;
};

const saveCoordCache = (cache: Map<string, { lat: number; lng: number }>, userId = activeSessionUserId()) => {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(`${COORD_CACHE_KEY_PREFIX}:${userId}`, JSON.stringify(Array.from(cache.entries())));
        }
    } catch (e) {
        console.warn('Failed to save coord cache', e);
    }
};

export const __resetCoordCacheForTest = () => {
    coordCache = null;
    coordCacheOwner = null;
};

const sanitizeMapError = (err: unknown): string => {
    if (err instanceof Error && /network|fetch|timeout|abort|offline/i.test(err.message)) {
        return 'Could not reach the server. Check your connection and try again.';
    }
    return 'Could not load map data right now. Please try again.';
};

export const useExpeditionMapData = (scratchAppearance?: ScratchAppearanceFilters) => {
    const [trips, setTrips] = useState<Trip[]>([]);
    const [users, setUsers] = useState<User[]>([]);
    const tripsRef = useRef<Trip[]>([]);
    tripsRef.current = trips;

    const [loading, setLoading] = useState(true);
    const [enriching, setEnriching] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [isStale, setIsStale] = useState(false);

    const [visitedCountryCodes, setVisitedCountryCodes] = useState<string[]>([]);
    const [countryStatusMap, setCountryStatusMap] = useState<Record<string, CountryResidenceStatus[] | CountryResidenceStatus>>({});
    const [countryStatusesByCode, setCountryStatusesByCode] = useState<Record<string, CountryResidenceStatus[]>>({});
    const [visitedPlaces, setVisitedPlaces] = useState<ScratchCityPin[]>([]);
    const [visitedItems, setVisitedItems] = useState<VisitedItem[]>([]);
    const [refreshTrigger, setRefreshTrigger] = useState(0);

    // Filters
    const [statusFilter, setStatusFilter] = useState<'all' | 'Past' | 'Upcoming' | 'Planning'>('Past');
    const [yearFilter, setYearFilter] = useState<string>('all');
    const [countryFilter, setCountryFilter] = useState<string[]>([]);
    const [depFilter, setDepFilter] = useState<string[]>([]);
    const [arrFilter, setArrFilter] = useState<string[]>([]);
    const [dateFrom, setDateFrom] = useState<string>('');
    const [dateTo, setDateTo] = useState<string>('');
    const [filterScope, setFilterScope] = useState<MapFilterScope>('matching_legs');
    const [modeFilter, setModeFilter] = useState<FilterLegMode[]>([]);
    const [seasonFilter, setSeasonFilter] = useState<TravelSeason[]>([]);
    const [providerFilter, setProviderFilter] = useState<string[]>([]);
    const [cabinFilter, setCabinFilter] = useState<CabinFilterValue[]>([]);
    const [classificationFilter, setClassificationFilter] = useState<TripClassification[]>([]);
    const [memberFilter, setMemberFilter] = useState<string[]>([]);
    const [memberMatch, setMemberMatch] = useState<'any' | 'all'>('any');
    const [minDistanceKm, setMinDistanceKm] = useState<number | null>(null);
    const [maxDistanceKm, setMaxDistanceKm] = useState<number | null>(null);
    const [provenanceFilter, setProvenanceFilter] = useState<ProvenanceFilterValue[]>([]);

    const handleClearFilters = useCallback(() => {
        setStatusFilter('all');
        setYearFilter('all');
        setCountryFilter([]);
        setDepFilter([]);
        setArrFilter([]);
        setDateFrom('');
        setDateTo('');
        setFilterScope('matching_legs');
        setModeFilter([]);
        setSeasonFilter([]);
        setProviderFilter([]);
        setCabinFilter([]);
        setClassificationFilter([]);
        setMemberFilter([]);
        setMemberMatch('any');
        setMinDistanceKm(null);
        setMaxDistanceKm(null);
        setProvenanceFilter([]);
    }, []);

    const activeFilterCount = useMemo(
        () => countActiveFilters({
            statusFilter,
            yearFilter,
            countryFilter,
            depFilter,
            arrFilter,
            dateFrom,
            dateTo,
            filterScope,
            modeFilter,
            seasonFilter,
            providerFilter,
            cabinFilter,
            classificationFilter,
            memberFilter,
            memberMatch,
            minDistanceKm,
            maxDistanceKm,
            provenanceFilter,
        }),
        [
            statusFilter, yearFilter, countryFilter, depFilter, arrFilter, dateFrom, dateTo, filterScope,
            modeFilter, seasonFilter, providerFilter, cabinFilter, classificationFilter, memberFilter, memberMatch,
            minDistanceKm, maxDistanceKm, provenanceFilter,
        ]
    );

    const countryIndex = useCountryIndex(trips.length > 0);
    const loadSeqRef = useRef(0);
    const selfWritingVisitedRef = useRef(false);

    const handleRefresh = useCallback(() => {
        setLoading(true);
        setError(null);
        const userId = activeSessionUserId();
        try {
            localStorage.removeItem(`${COORD_CACHE_KEY_PREFIX}:${userId}`);
            localStorage.removeItem('wandergrid_coord_cache_v2');
            localStorage.removeItem('wandergrid_coord_cache');
            localStorage.removeItem('wandergrid_geo_cache_v5');
            localStorage.removeItem('wandergrid_geo_cache_v4');
            localStorage.removeItem('wandergrid_geo_cache_v3');
            localStorage.removeItem('wandergrid_geo_cache_v2');
            localStorage.removeItem('wandergrid_geo_cache_v1');
            localStorage.removeItem('wandergrid_place_registry_v2');
            if (coordCache) coordCache.clear();
        } catch (e) {
            console.warn(e);
        }
        setRefreshTrigger(prev => prev + 1);
    }, []);

    // Load and enrich trips/flights/roadTrips with stale-request protection and bounded concurrency (MAP-07, MAP-12)
    useEffect(() => {
        const seq = ++loadSeqRef.current;
        let alive = true;
        const userId = activeSessionUserId();

        setLoading(true);
        setError(null);

        Promise.all([
            dataService.getTrips(),
            dataService.getFlights(),
            dataService.getRoadTrips(),
            dataService.getUsers().catch(() => [] as User[]),
        ]).then(([loadedTrips, loadedFlights, loadedRoadTrips, loadedUsers]) => {
            if (!alive || seq !== loadSeqRef.current) return;
            setUsers(Array.isArray(loadedUsers) ? loadedUsers : []);

            const cache = getCoordCache(userId);
            const flightIds = new Set((loadedFlights || []).map(f => f.id));
            const combinedFlights = [...(loadedFlights || [])];
            (loadedRoadTrips || []).forEach(rt => {
                if (!flightIds.has(rt.id)) {
                    combinedFlights.push(rt);
                    flightIds.add(rt.id);
                }
            });
            const loadedFlightsCombined = combinedFlights;

            const getLocalCoordsSync = (place: string) => {
                if (!place) return null;
                const clean = place.trim();
                const uppercaseLoc = clean.toUpperCase();
                if (/^[A-Z]{3}$/.test(clean)) {
                    const syncRes = getCoordinatesSync(clean);
                    if (syncRes) {
                        cache.set(clean, { lat: syncRes.lat, lng: syncRes.lng });
                        return { lat: syncRes.lat, lng: syncRes.lng };
                    }
                }
                const cached = cache.get(clean) || cache.get(uppercaseLoc);
                if (cached) return { lat: cached.lat, lng: cached.lng };

                const syncRes = getCoordinatesSync(clean);
                if (syncRes) {
                    cache.set(clean, { lat: syncRes.lat, lng: syncRes.lng });
                    return { lat: syncRes.lat, lng: syncRes.lng };
                }
                return null;
            };

            type Near = { lat: number; lng: number } | undefined;
            const nearTrip = (tr: any, near: Near) => {
                if (!near || isFlightLeg(tr)) return { leg: tr, lookup: getCoordinatesSync };
                const bias = { lat: near.lat, lon: near.lng };
                return { leg: tr, lookup: (name: string) => getCoordinatesSync(name, bias), bias, near };
            };

            const processTransportsSync = (transports: any[], near?: Near) => {
                return (transports || []).map(tr => {
                    const { leg, lookup, bias } = nearTrip(tr, near);
                    const enriched = { ...leg };
                    const isFlight = isFlightLeg(enriched);
                    const findSync = (key: string) => {
                        if (!bias) return getLocalCoordsSync(key);
                        const hit = lookup(key);
                        return hit ? { lat: hit.lat, lng: hit.lng } : null;
                    };
                    if (enriched.origin) {
                        const key = isFlight && /^[A-Za-z]{3}$/.test(enriched.origin.trim()) ? enriched.origin.trim().toUpperCase() : enriched.origin;
                        const hasOrigin = isFiniteCoordinate(enriched.originLat, enriched.originLng);
                        const c = hasOrigin
                            ? (isFlight
                                ? resolveLegEnd(key, enriched.originLat, enriched.originLng, lookup)
                                : resolveNonFlightLegEnd(key, enriched.originLat, enriched.originLng, lookup))
                            : (() => { const hit = findSync(key); return hit ? [hit.lng, hit.lat] as [number, number] : null; })();
                        if (c) {
                            enriched.originLng = c[0];
                            enriched.originLat = c[1];
                        }
                    }
                    if (enriched.destination) {
                        const key = isFlight && /^[A-Za-z]{3}$/.test(enriched.destination.trim()) ? enriched.destination.trim().toUpperCase() : enriched.destination;
                        const hasDest = isFiniteCoordinate(enriched.destLat, enriched.destLng);
                        const c = hasDest
                            ? (isFlight
                                ? resolveLegEnd(key, enriched.destLat, enriched.destLng, lookup)
                                : resolveNonFlightLegEnd(key, enriched.destLat, enriched.destLng, lookup))
                            : (() => { const hit = findSync(key); return hit ? [hit.lng, hit.lat] as [number, number] : null; })();
                        if (c) {
                            enriched.destLng = c[0];
                            enriched.destLat = c[1];
                        }
                    }
                    return enriched;
                });
            };

            const mergeAssignedFlights = (baseTrips: Trip[], flightsList: any[], syncOnly: boolean) => {
                const flightsByTripIdMap = new Map<string, any[]>();
                (flightsList || []).forEach(f => {
                    const tId = f.tripId;
                    if (tId && tId !== 'unassigned') {
                        const list = flightsByTripIdMap.get(tId);
                        if (list) list.push(f);
                        else flightsByTripIdMap.set(tId, [f]);
                    }
                });

                return (baseTrips || []).map(t => {
                    const assignedFlights = flightsByTripIdMap.get(t.id) || [];
                    const existingTransports = t.transports || [];
                    const mergedTransports = [...existingTransports];

                    assignedFlights.forEach(af => {
                        const isDup = existingTransports.some(et =>
                            (Boolean(et.id) && et.id === af.id) ||
                            (Boolean(et.identifier) && et.identifier === af.identifier && et.departureDate === af.departureDate && et.origin === af.origin)
                        );
                        if (!isDup) mergedTransports.push(af);
                    });

                    return {
                        ...t,
                        transports: syncOnly ? processTransportsSync(mergedTransports, t.coordinates) : mergedTransports,
                    };
                });
            };

            const makeSyntheticTrips = (flightsList: any[]) => {
                const unassignedFlights = (flightsList || []).filter(f => !f.tripId || f.tripId === 'unassigned');
                return unassignedFlights.map((flight) => {
                    const date = flight.departureDate || '';
                    const todayStr = todayISO();
                    const isPast = Boolean(date && date < todayStr);
                    const isFlightMode = isFlightLeg(flight);

                    return {
                        id: isFlightMode ? `independent-flight-${flight.id}` : `independent-road-trip-${flight.id}`,
                        name: isFlightMode
                            ? `Independent: ${flight.provider} ${flight.identifier || 'Flight'}`
                            : `Independent: ${flight.provider} ${flight.identifier || flight.mode || 'Road Trip'}`,
                        location: `${formatProperLocationName(flight.origin)} ➔ ${formatProperLocationName(flight.destination)}`,
                        startDate: date,
                        endDate: flight.arrivalDate || date,
                        status: (flight.status === 'Cancelled' ? 'Cancelled' : (isPast ? 'Past' : 'Upcoming')) as Trip['status'],
                        participants: [],
                        transports: [{
                            ...flight,
                            mode: flight.mode || 'Flight',
                        }],
                        privacy: 'Public' as const,
                    };
                });
            };

            const initialTrips = mergeAssignedFlights(loadedTrips || [], loadedFlightsCombined, true);
            const initialFlights = processTransportsSync(loadedFlightsCombined || []);

            setTrips([...initialTrips, ...makeSyntheticTrips(initialFlights)]);
            setLoading(false);
            setIsStale(false);
            setEnriching(true);

            runAfterFirstPaint(async () => {
                if (!alive || seq !== loadSeqRef.current) return;
                try {
                    const allLegs = [
                        ...(loadedFlightsCombined || []),
                        ...(loadedTrips || []).flatMap(t => t.transports || []),
                    ];
                    const needsRunways = allLegs.some(tr => {
                        if (!isFlightLeg(tr)) return false;
                        return [tr.origin, tr.destination].some(end => {
                            const code = (end || '').trim().toUpperCase();
                            return /^[A-Z]{3}$/.test(code) && !airportRow(code);
                        });
                    });
                    if (needsRunways) {
                        await getPhysicalRunways().catch(() => null);
                    }
                    if (!alive || seq !== loadSeqRef.current) return;

                    let coordsDirty = false;
                    const inFlightCoords = new Map<string, Promise<{ lat: number; lng: number } | null>>();

                    const resolveCoordsAsync = (locName: string, bias?: { lat: number; lon: number }) => {
                        if (!locName) return Promise.resolve(null);
                        const biasKey = bias ? `${bias.lat.toFixed(1)},${bias.lon.toFixed(1)}` : 'global';
                        const dedupeKey = `${locName.trim().toUpperCase()}|${biasKey}`;

                        if (!bias && !/^[A-Z]{3}$/.test(locName)) {
                            const cached = cache.get(locName);
                            if (cached) return Promise.resolve(cached);
                        }

                        const existing = inFlightCoords.get(dedupeKey);
                        if (existing) return existing;

                        const p = getCoordinates(locName, bias)
                            .then(res => {
                                if (!res) return null;
                                const pt = { lat: res.lat, lng: res.lng };
                                if (!bias) {
                                    cache.set(locName, pt);
                                    coordsDirty = true;
                                }
                                return pt;
                            })
                            .catch(() => null);
                        inFlightCoords.set(dedupeKey, p);
                        return p;
                    };

                    const resolveEndpoint = async (
                        rawName: string | undefined,
                        storedLat: unknown,
                        storedLng: unknown,
                        isFlight: boolean,
                        near: ReturnType<typeof nearTrip>,
                    ) => {
                        if (!rawName) return null;
                        const trimmed = rawName.trim();
                        const lookupKey = isFlight && /^[A-Za-z]{3}$/.test(trimmed) ? trimmed.toUpperCase() : trimmed;
                        if (near.bias && farFromTrip(storedLat, storedLng, near.near)) {
                            const c = await resolveCoordsAsync(lookupKey, near.bias);
                            if (c && !farFromTrip(c.lat, c.lng, near.near)) return c;
                        }
                        const repaired = isFlight
                            ? resolveLegEnd(lookupKey, storedLat, storedLng, near.lookup)
                            : resolveNonFlightLegEnd(lookupKey, storedLat, storedLng, near.lookup);
                        if (repaired) return { lat: repaired[1], lng: repaired[0] };
                        if (near.bias) {
                            return resolveCoordsAsync(lookupKey, near.bias);
                        }
                        return resolveCoordsAsync(lookupKey);
                    };

                    // Single flat bounded queue across all transports (no nested concurrency multiplication).
                    const flatTasks: Array<{ target: any; near?: Near; apply: (enriched: any) => void }> = [];
                    const enrichedFlights = (loadedFlightsCombined || []).map(f => ({ ...f }));
                    enrichedFlights.forEach((f, idx) => {
                        flatTasks.push({
                            target: f,
                            apply: val => { enrichedFlights[idx] = val; },
                        });
                    });

                    const enrichedTrips = (loadedTrips || []).map(t => {
                        const copy = { ...t, transports: (t.transports || []).map(tr => ({ ...tr })) };
                        copy.transports.forEach((tr, idx) => {
                            flatTasks.push({
                                target: tr,
                                near: copy.coordinates,
                                apply: val => { copy.transports[idx] = val; },
                            });
                        });
                        return copy;
                    });

                    await mapWithConcurrency(flatTasks, async task => {
                        if (!alive || seq !== loadSeqRef.current) return;
                        const scope = nearTrip(task.target, task.near);
                        const enriched = { ...scope.leg };
                        const isFlight = isFlightLeg(enriched);
                        const o = await resolveEndpoint(enriched.origin, enriched.originLat, enriched.originLng, isFlight, scope);
                        if (o) {
                            enriched.originLat = o.lat;
                            enriched.originLng = o.lng;
                        }
                        const d = await resolveEndpoint(enriched.destination, enriched.destLat, enriched.destLng, isFlight, scope);
                        if (d) {
                            enriched.destLat = d.lat;
                            enriched.destLng = d.lng;
                        }
                        task.apply(enriched);
                    }, GEO_CONCURRENCY_LIMIT);

                    if (!alive || seq !== loadSeqRef.current) return;
                    if (coordsDirty) saveCoordCache(cache, userId);

                    const merged = mergeAssignedFlights(enrichedTrips, enrichedFlights, false);
                    setTrips([...merged, ...makeSyntheticTrips(enrichedFlights)]);
                } finally {
                    if (alive && seq === loadSeqRef.current) setEnriching(false);
                }
            });
        }).catch(err => {
            if (!alive || seq !== loadSeqRef.current) return;
            console.error('Failed to load map data', err);
            setError(sanitizeMapError(err));
            setIsStale(tripsRef.current.length > 0);
            setLoading(false);
            setEnriching(false);
        });

        return () => { alive = false; };
    }, [refreshTrigger]);

    // Subscribe to collection changes (debounced) so edits/imports/deletes synchronize live (MAP-12)
    useEffect(() => {
        let timer: ReturnType<typeof setTimeout> | null = null;
        const onDbUpdated = (e: Event) => {
            if (!affectsCollections(e, ['trips', 'flights'])) return;
            if (timer) clearTimeout(timer);
            timer = setTimeout(() => {
                timer = null;
                setRefreshTrigger(prev => prev + 1);
            }, 250);
        };
        window.addEventListener('wandergrid_db_updated', onDbUpdated);
        return () => {
            if (timer) clearTimeout(timer);
            window.removeEventListener('wandergrid_db_updated', onDbUpdated);
        };
    }, []);

    // Visited countries calculation
    useEffect(() => {
        let alive = true;
        let timer: ReturnType<typeof setTimeout> | null = null;

        const processGeoData = async () => {
            try {
                const visited = await dataService.getVisited();
                if (!alive) return;
                setVisitedItems(visited || []);
                const derived = deriveScratchCountryData(visited || [], trips);
                setVisitedCountryCodes(derived.visitedCountryCodes);
                setCountryStatusMap(derived.countryStatusMap);
                setCountryStatusesByCode(derived.countryStatusesByCode);
                setVisitedPlaces(derived.visitedPlaces);
            } catch (err) {
                console.warn('Could not query Visited collection:', err);
            }
        };

        void processGeoData();

        const handleDbUpdate = (e: Event) => {
            if (selfWritingVisitedRef.current) {
                selfWritingVisitedRef.current = false;
                return;
            }
            if (affectsCollections(e, ['visited', 'trips', 'flights'])) {
                if (timer) clearTimeout(timer);
                timer = setTimeout(() => {
                    timer = null;
                    void processGeoData();
                }, 150);
            }
        };
        window.addEventListener('wandergrid_db_updated', handleDbUpdate);
        return () => {
            alive = false;
            if (timer) clearTimeout(timer);
            window.removeEventListener('wandergrid_db_updated', handleDbUpdate);
        };
    }, [trips]);

    const handleUpdateCountryStatus = async (countryCode: string, countryName: string, status: CountryResidenceStatus | CountryResidenceStatus[] | 'none') => {
        try {
            const visitedList = await dataService.getVisited();
            const upperCode = (countryCode || '').toUpperCase();
            const upperName = (countryName || '').toUpperCase();

            const matches = (visitedList || []).filter((v: any) => v.type === 'country' && resolveCountryCode(v) === resolveCountryCode({ code: countryCode, name: countryName }));
            const existing = matches[0];

            const isNone = status === 'none' || (Array.isArray(status) && status.length === 0);

            if (isNone) {
                if (existing) {
                    await dataService.updateVisited({
                        ...existing,
                        excluded: true,
                        residenceStatus: undefined,
                        residenceStatuses: [],
                        isTransit: false,
                    });
                    for (const dup of matches.slice(1)) {
                        await dataService.deleteVisited(dup.id);
                    }
                } else if (upperCode) {
                    await dataService.addVisited({
                        id: countryId(upperCode),
                        type: 'country',
                        code: upperCode,
                        name: countryName,
                        excluded: true,
                        residenceStatuses: [],
                        isManual: true,
                    });
                }
            } else {
                const statuses: CountryResidenceStatus[] = Array.isArray(status) ? status : [status];
                const isTransit = statuses.includes('layover');
                const primaryStatus = statuses[0] || 'visited';

                if (existing) {
                    await dataService.updateVisited({
                        ...existing,
                        residenceStatus: primaryStatus,
                        residenceStatuses: statuses,
                        isTransit,
                        excluded: false,
                        name: countryName || existing.name,
                    });
                    for (const dup of matches.slice(1)) {
                        await dataService.deleteVisited(dup.id);
                    }
                } else {
                    await dataService.addVisited({
                        id: upperCode ? countryId(upperCode) : `visited-country-${Date.now()}`,
                        type: 'country',
                        code: upperCode,
                        name: countryName,
                        residenceStatus: primaryStatus,
                        residenceStatuses: statuses,
                        isTransit,
                        excluded: false,
                        isManual: true,
                        visitDate: todayISO(),
                    });
                }
            }

            setCountryStatusMap(prev => {
                const next = { ...prev };
                if (isNone) {
                    if (upperCode) next[upperCode] = [];
                    if (upperName) next[upperName] = [];
                } else {
                    const statuses: CountryResidenceStatus[] = Array.isArray(status) ? status : [status];
                    if (upperCode) next[upperCode] = statuses;
                    if (upperName) next[upperName] = statuses;
                }
                return next;
            });

            const statuses: CountryResidenceStatus[] = !isNone ? (Array.isArray(status) ? status : [status]) : [];
            const canonical = resolveCountryCode({ code: countryCode, name: countryName }) || (upperName ? `NAME:${upperName}` : '');
            if (canonical) {
                setCountryStatusesByCode(prev => ({
                    ...prev,
                    [canonical]: statuses,
                }));
            }
            const hasVisited = statuses.some(s => s === 'visited' || s === 'lived_current' || s === 'lived_past');

            if (hasVisited) {
                if (upperCode && !visitedCountryCodes.includes(upperCode)) {
                    setVisitedCountryCodes(prev => [...prev, upperCode]);
                }
            } else {
                setVisitedCountryCodes(prev => prev.filter(c => c !== upperCode));
            }

            selfWritingVisitedRef.current = true;
            window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: ['visited'] } }));
        } catch (e) {
            console.error('Failed to update country status:', e);
        }
    };

    // Unique filter options
    const uniqueAirports = useMemo(() => {
        const origins = new Set<string>();
        const destinations = new Set<string>();

        trips.forEach(t => {
            t.transports?.forEach(tr => {
                if (tr.origin) origins.add(tr.origin);
                if (tr.destination) destinations.add(tr.destination);
            });
        });

        return {
            origins: Array.from(origins).sort().map(a => ({ label: formatProperLocationName(a), value: a })),
            destinations: Array.from(destinations).sort().map(a => ({ label: formatProperLocationName(a), value: a })),
        };
    }, [trips]);

    const uniqueCountries = useMemo(
        () => collectTripCountries(trips, countryIndex, getCoordinatesSync),
        [trips, countryIndex]
    );

    const years = useMemo(() => {
        const yearSet = new Set<string>();
        trips.forEach(t => {
            const ys = yearOfIso(t.startDate);
            const ye = yearOfIso(t.endDate);
            if (ys) yearSet.add(ys);
            if (ye) yearSet.add(ye);
            (t.transports || []).forEach(tr => {
                const yd = yearOfIso(tr.departureDate);
                const ya = yearOfIso(tr.arrivalDate);
                if (yd) yearSet.add(yd);
                if (ya) yearSet.add(ya);
            });
        });
        return Array.from(yearSet).sort((a, b) => b.localeCompare(a));
    }, [trips]);

    const filterFacets = useMemo(
        () => collectFilterFacets(trips, users),
        [trips, users]
    );

    const filteredTrips = useMemo(
        () => filterTripsForMap(
            trips,
            {
                statusFilter,
                yearFilter,
                countryFilter,
                depFilter,
                arrFilter,
                dateFrom,
                dateTo,
                filterScope,
                modeFilter,
                seasonFilter,
                providerFilter,
                cabinFilter,
                classificationFilter,
                memberFilter,
                memberMatch,
                minDistanceKm,
                maxDistanceKm,
                provenanceFilter,
            },
            countryIndex,
            getCoordinatesSync
        ),
        [
            trips, statusFilter, yearFilter, countryFilter, depFilter, arrFilter, dateFrom, dateTo, filterScope,
            modeFilter, seasonFilter, providerFilter, cabinFilter, classificationFilter, memberFilter, memberMatch,
            minDistanceKm, maxDistanceKm, provenanceFilter, countryIndex,
        ]
    );

    const filterStats = useMemo(
        () => countFilterStats(trips, filteredTrips),
        [trips, filteredTrips]
    );

    const expeditionTypeMetrics = useMemo(() => {
        const toggles = scratchToggles(scratchAppearance || {});
        return computeMapMetrics(
            filteredTrips,
            { visitedCountryCodes, countryStatusesByCode, toggles },
        );
    }, [
        filteredTrips,
        visitedCountryCodes,
        countryStatusesByCode,
        scratchAppearance?.showVisitedCountries,
        scratchAppearance?.showLivedCountries,
        scratchAppearance?.showLayoverCountries,
        scratchAppearance?.showWishlistCountries,
    ]);

    return {
        trips,
        users,
        filteredTrips,
        filterFacets,
        filterStats,
        expeditionTypeMetrics,
        years,
        uniqueAirports,
        uniqueCountries,
        visitedCountryCodes,
        countryStatusMap,
        countryStatusesByCode,
        visitedPlaces,
        visitedItems,
        loading,
        enriching,
        error,
        isStale,
        retry: handleRefresh,
        statusFilter,
        setStatusFilter,
        yearFilter,
        setYearFilter,
        countryFilter,
        setCountryFilter,
        depFilter,
        setDepFilter,
        arrFilter,
        setArrFilter,
        dateFrom,
        setDateFrom,
        dateTo,
        setDateTo,
        filterScope,
        setFilterScope,
        modeFilter,
        setModeFilter,
        seasonFilter,
        setSeasonFilter,
        providerFilter,
        setProviderFilter,
        cabinFilter,
        setCabinFilter,
        classificationFilter,
        setClassificationFilter,
        memberFilter,
        setMemberFilter,
        memberMatch,
        setMemberMatch,
        minDistanceKm,
        setMinDistanceKm,
        maxDistanceKm,
        setMaxDistanceKm,
        provenanceFilter,
        setProvenanceFilter,
        activeFilterCount,
        handleClearFilters,
        handleRefresh,
        handleUpdateCountryStatus,
    };
};
