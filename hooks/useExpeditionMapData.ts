import { useEffect, useState, useMemo } from 'react';
import { resolveCountryCode, countryId, mergeCountryRecords, excludedCountryCodes, ukNationsFromCities, isUKConstituent, normalizeCountryCode } from '../services/countryRegistry';
import { affectsCollections } from './useWanderSync';
import { dataService } from '../services/mockDb';
import { runAfterFirstPaint, mapWithConcurrency } from '../services/utils';
import { Trip, VisitedItem, CountryResidenceStatus, getResidenceStatuses } from '../types';
import type { MapAppearanceSettings } from '../types/mapAppearance';
import { isPastTrip, todayISO } from '../utils/tripsModel';
import { getCoordinates, getCoordinatesSync, airportRow, calculateDistance, farFromTrip, formatProperLocationName, refineUKCountry } from '../services/geocoding';
import { getPhysicalRunways } from '../services/airportRunwayDataset';
import { resolveLegEnd } from '../utils/mapPoints';
import { countScratchCountries, isLayoverOnly, scratchToggles } from '../components/new/map/mapScratch';
import { isFlightLeg } from '../utils/legMode';
import { useCountryIndex } from './useReplaySettings';
import { collectTripCountries, filterTripsForMap } from '../utils/mapFilters';

export type ScratchAppearanceFilters = Pick<
    MapAppearanceSettings,
    'showLivedCountries' | 'showVisitedCountries' | 'showLayoverCountries' | 'showWishlistCountries'
>;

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
    visitedPlaces: { lat: number; lng: number; name: string }[];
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
    const placeMap = new Map<string, { lat: number; lng: number; name: string }>();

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
        if (hasVisited && item.countryCode) {
            let cityCountry = normalizeCountryCode(item.countryCode);
            if (cityCountry === 'GB') {
                const refined = normalizeCountryCode(refineUKCountry(item.name || '', 'United Kingdom', 'GB').countryCode);
                if (refined) cityCountry = refined;
            }
            if (cityCountry && cityCountry !== 'XX' && !excludedCodes.has(cityCountry)) {
                countrySet.add(cityCountry);
            }
        }
        if (item.type === 'city' && item.lat && item.lng) {
            placeMap.set(`${item.lat.toFixed(3)},${item.lng.toFixed(3)}`, {
                lat: item.lat,
                lng: item.lng,
                name: formatProperLocationName(item.name),
            });
        }
    });

    const destinationCountries = new Set<string>();
    const layoverCandidateCountries = new Set<string>();
    const activeVisitedTrips = (trips || []).filter(trip => isTripVisitedByToday(trip, today));

    // Track explicit layover flight landings so a connecting unassigned flight from that same airport isn't treated as a destination stay.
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

            if (tr.originLat && tr.originLng && tr.origin) {
                placeMap.set(`${tr.originLat.toFixed(3)},${tr.originLng.toFixed(3)}`, {
                    lat: tr.originLat,
                    lng: tr.originLng,
                    name: formatProperLocationName(tr.origin),
                });
            }
            if (tr.destLat && tr.destLng && tr.destination) {
                placeMap.set(`${tr.destLat.toFixed(3)},${tr.destLng.toFixed(3)}`, {
                    lat: tr.destLat,
                    lng: tr.destLng,
                    name: formatProperLocationName(tr.destination),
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

    // Auto-detect layover-only countries: in layoverCandidateCountries, but NEVER stayed as a destination.
    layoverCandidateCountries.forEach(code => {
        if (!destinationCountries.has(code) && !excludedCodes.has(code) && !statusByCode[code]) {
            statusMap[code] = 'layover';
            statusByCode[code] = ['layover'];
        }
    });

    // Run after layover auto-detection so a layover-only country (even with a tracked city in it) is never counted as visited.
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

/**
 * Data loading for the Expedition Map (trips + flights + road trips with resolved coordinates, visited
 * countries, filters and per-mode metrics). Copied from views/ExpeditionMapView.tsx for the Golden Hour map.
 */

const GEO_CONCURRENCY_LIMIT = 6;
const COORD_CACHE_KEY = 'wandergrid_coord_cache_v2';
const LEGACY_COORD_CACHE_KEY = 'wandergrid_coord_cache';
let coordCache: Map<string, { lat: number, lng: number }> | null = null;

const getCoordCache = () => {
    if (coordCache) return coordCache;
    try {
        localStorage.removeItem(LEGACY_COORD_CACHE_KEY);
        const stored = localStorage.getItem(COORD_CACHE_KEY);
        coordCache = stored ? new Map(JSON.parse(stored)) : new Map();
    } catch {
        coordCache = new Map();
    }
    return coordCache!;
};

const saveCoordCache = (cache: Map<string, { lat: number, lng: number }>) => {
    try {
        localStorage.setItem(COORD_CACHE_KEY, JSON.stringify(Array.from(cache.entries())));
    } catch (e) {
        console.warn("Failed to save coord cache", e);
    }
};

export const useExpeditionMapData = (scratchAppearance?: ScratchAppearanceFilters) => {
    const [trips, setTrips] = useState<Trip[]>([]);
    const [, setLoading] = useState(true);
    const [visitedCountryCodes, setVisitedCountryCodes] = useState<string[]>([]);
    const [countryStatusMap, setCountryStatusMap] = useState<Record<string, CountryResidenceStatus[] | CountryResidenceStatus>>({});
    const [countryStatusesByCode, setCountryStatusesByCode] = useState<Record<string, CountryResidenceStatus[]>>({});
    const [visitedPlaces, setVisitedPlaces] = useState<{ lat: number; lng: number; name: string }[]>([]);
    const [refreshTrigger, setRefreshTrigger] = useState(0);

    // Filters
    const [statusFilter, setStatusFilter] = useState<'all' | 'Past' | 'Upcoming' | 'Planning'>('Past');
    const [yearFilter, setYearFilter] = useState<string>('all');
    const [countryFilter, setCountryFilter] = useState<string[]>([]);
    const [depFilter, setDepFilter] = useState<string[]>([]);
    const [arrFilter, setArrFilter] = useState<string[]>([]);
    const [dateFrom, setDateFrom] = useState<string>('');
    const [dateTo, setDateTo] = useState<string>('');
    const handleClearFilters = () => {
        setStatusFilter('all');
        setYearFilter('all');
        setCountryFilter([]);
        setDepFilter([]);
        setArrFilter([]);
        setDateFrom('');
        setDateTo('');
    };

    const activeFilterCount =
        (statusFilter !== 'all' ? 1 : 0) +
        (yearFilter !== 'all' ? 1 : 0) +
        (countryFilter.length > 0 ? 1 : 0) +
        (depFilter.length > 0 ? 1 : 0) +
        (arrFilter.length > 0 ? 1 : 0) +
        (dateFrom || dateTo ? 1 : 0);

    const countryIndex = useCountryIndex(trips.length > 0);

    const handleRefresh = () => {
        setLoading(true);
        try {
            localStorage.removeItem('wandergrid_coord_cache_v2');
            localStorage.removeItem('wandergrid_coord_cache');
            localStorage.removeItem('wandergrid_geo_cache_v5');
            localStorage.removeItem('wandergrid_geo_cache_v4');
            localStorage.removeItem('wandergrid_geo_cache_v3');
            localStorage.removeItem('wandergrid_geo_cache_v2');
            localStorage.removeItem('wandergrid_geo_cache_v1');
            localStorage.removeItem('wandergrid_place_registry_v2');
            if (coordCache) {
                coordCache.clear();
            }
        } catch (e) {
            console.warn(e);
        }
        setRefreshTrigger(prev => prev + 1);
    };
    // Load Data
    useEffect(() => {
        setLoading(true);
        Promise.all([
            dataService.getTrips(),
            dataService.getFlights(),
            dataService.getRoadTrips()
        ]).then(([loadedTrips, loadedFlights, loadedRoadTrips]) => {
            const coordCache = getCoordCache();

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
                        coordCache.set(clean, { lat: syncRes.lat, lng: syncRes.lng });
                        return { lat: syncRes.lat, lng: syncRes.lng };
                    }
                }
                const cached = coordCache.get(clean) || coordCache.get(uppercaseLoc);
                if (cached) return { lat: cached.lat, lng: cached.lng };

                const syncRes = getCoordinatesSync(clean);
                if (syncRes) {
                    coordCache.set(clean, { lat: syncRes.lat, lng: syncRes.lng });
                    return { lat: syncRes.lat, lng: syncRes.lng };
                }
                return null;
            };

            type Near = { lat: number; lng: number } | undefined;
            /**
             * A ground or sea leg is looked up near its trip (`near`, the trip's own location): a stored end far from
             * it may be a namesake found before ("Airport hotel" in the Algarve for a Basque trip), and gives way to a
             * match near the trip when there is one.
             */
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
                        const c = enriched.originLat && enriched.originLng
                            ? resolveLegEnd(key, enriched.originLat, enriched.originLng, lookup)
                            : (() => { const hit = findSync(key); return hit ? [hit.lng, hit.lat] as [number, number] : null; })();
                        if (c) {
                            enriched.originLng = c[0];
                            enriched.originLat = c[1];
                        }
                    }
                    if (enriched.destination) {
                        const key = isFlight && /^[A-Za-z]{3}$/.test(enriched.destination.trim()) ? enriched.destination.trim().toUpperCase() : enriched.destination;
                        const c = enriched.destLat && enriched.destLng
                            ? resolveLegEnd(key, enriched.destLat, enriched.destLng, lookup)
                            : (() => { const hit = findSync(key); return hit ? [hit.lng, hit.lat] as [number, number] : null; })();
                        if (c) {
                            enriched.destLng = c[0];
                            enriched.destLat = c[1];
                        }
                    }
                    return enriched;
                });
            };

            const flightsByTripIdMap = new Map<string, any[]>();
            (loadedFlightsCombined || []).forEach(f => {
                const tId = f.tripId;
                if (tId && tId !== 'unassigned') {
                    if (!flightsByTripIdMap.has(tId)) {
                        flightsByTripIdMap.set(tId, []);
                    }
                    flightsByTripIdMap.get(tId)!.push(f);
                }
            });

            const initialTrips = (loadedTrips || []).map(t => {
                const assignedFlights = flightsByTripIdMap.get(t.id) || [];
                const existingTransports = t.transports || [];
                const mergedTransports = [...existingTransports];

                assignedFlights.forEach(af => {
                    const isDup = existingTransports.some(et =>
                        (et.id && et.id === af.id) ||
                        (et.identifier === af.identifier && et.departureDate === af.departureDate && et.origin === af.origin)
                    );
                    if (!isDup) {
                        mergedTransports.push(af);
                    }
                });

                return {
                    ...t,
                    transports: processTransportsSync(mergedTransports, t.coordinates)
                };
            });

            const initialFlights = processTransportsSync(loadedFlightsCombined || []);

            const makeSyntheticTrips = (flightsList: any[]) => {
                const unassignedFlights = (flightsList || []).filter(f => !f.tripId || f.tripId === 'unassigned');
                return unassignedFlights.map((flight) => {
                    const date = flight.departureDate || '';
                    const todayStr = new Date().toISOString().split('T')[0];
                    const isPast = date < todayStr;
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
                            mode: flight.mode || 'Flight'
                        }],
                        privacy: 'Public' as const,
                    };
                });
            };

            setTrips([...initialTrips, ...makeSyntheticTrips(initialFlights)]);
            setLoading(false);

            runAfterFirstPaint(async () => {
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

                let coordsDirty = false;

                const resolveCoordsAsync = async (locName: string) => {
                    if (!locName) return null;
                    let c = /^[A-Z]{3}$/.test(locName) ? undefined : coordCache.get(locName);
                    if (!c) {
                        const res = await getCoordinates(locName);
                        if (res) {
                            c = { lat: res.lat, lng: res.lng };
                            coordCache.set(locName, c);
                            coordsDirty = true;
                        }
                    }
                    return c;
                };

                const resolveEndpoint = async (rawName: string | undefined, storedLat: unknown, storedLng: unknown, isFlight: boolean, near: ReturnType<typeof nearTrip>) => {
                    if (!rawName) return null;
                    const trimmed = rawName.trim();
                    const lookupKey = isFlight && /^[A-Za-z]{3}$/.test(trimmed) ? trimmed.toUpperCase() : trimmed;
                    if (near.bias && farFromTrip(storedLat, storedLng, near.near)) {
                        const c = await getCoordinates(lookupKey, near.bias);
                        if (c && !farFromTrip(c.lat, c.lng, near.near)) return { lat: c.lat, lng: c.lng };
                    }
                    const repaired = resolveLegEnd(lookupKey, storedLat, storedLng, near.lookup);
                    if (repaired) return { lat: repaired[1], lng: repaired[0] };
                    if (near.bias) {
                        const c = await getCoordinates(lookupKey, near.bias);
                        return c ? { lat: c.lat, lng: c.lng } : null;
                    }
                    return resolveCoordsAsync(lookupKey);
                };

                const enrichTransportAsync = async (tr: any, near?: Near) => {
                    const scope = nearTrip(tr, near);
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
                    return enriched;
                };

                const asyncEnrichedFlights = await mapWithConcurrency(loadedFlightsCombined || [], tr => enrichTransportAsync(tr), GEO_CONCURRENCY_LIMIT);

                const asyncEnrichedTrips = await mapWithConcurrency(loadedTrips || [], async (t) => {
                    if (!t.transports) return t;
                    const enrichedTransports = await mapWithConcurrency(t.transports, tr => enrichTransportAsync(tr, t.coordinates), GEO_CONCURRENCY_LIMIT);
                    return { ...t, transports: enrichedTransports };
                }, GEO_CONCURRENCY_LIMIT);

                if (coordsDirty) {
                    saveCoordCache(coordCache);
                }

                const enrichedFlightsByTripId = new Map<string, any[]>();
                (asyncEnrichedFlights || []).forEach(f => {
                    const tId = f.tripId;
                    if (tId && tId !== 'unassigned') {
                        if (!enrichedFlightsByTripId.has(tId)) {
                            enrichedFlightsByTripId.set(tId, []);
                        }
                        enrichedFlightsByTripId.get(tId)!.push(f);
                    }
                });

                const asyncEnrichedTripsMerged = asyncEnrichedTrips.map(trip => {
                    const assignedFlights = enrichedFlightsByTripId.get(trip.id) || [];
                    const existingTransports = trip.transports || [];
                    const mergedTransports = [...existingTransports];

                    assignedFlights.forEach(af => {
                        const isDup = existingTransports.some(et =>
                            (et.id && et.id === af.id) ||
                            (et.identifier === af.identifier && et.departureDate === af.departureDate && et.origin === af.origin)
                        );
                        if (!isDup) {
                            mergedTransports.push(af);
                        }
                    });

                    return {
                        ...trip,
                        transports: mergedTransports
                    };
                });

                setTrips([...asyncEnrichedTripsMerged, ...makeSyntheticTrips(asyncEnrichedFlights)]);
            });

        }).catch(err => {
            console.error("Failed to load map data", err);
            setLoading(false);
        });
    }, [refreshTrigger]);

    // Visited countries calculation
    useEffect(() => {
        const processGeoData = async () => {
            try {
                const visited = await dataService.getVisited();
                const derived = deriveScratchCountryData(visited || [], trips);
                setVisitedCountryCodes(derived.visitedCountryCodes);
                setCountryStatusMap(derived.countryStatusMap);
                setCountryStatusesByCode(derived.countryStatusesByCode);
                setVisitedPlaces(derived.visitedPlaces);
            } catch (err) {
                console.warn("Could not query Visited collection:", err);
            }
        };

        processGeoData();

        const handleDbUpdate = (e: Event) => {
            if (affectsCollections(e, ['visited', 'trips', 'flights'])) processGeoData();
        };
        window.addEventListener('wandergrid_db_updated', handleDbUpdate);
        return () => window.removeEventListener('wandergrid_db_updated', handleDbUpdate);
    }, [trips]);

    const handleUpdateCountryStatus = async (countryCode: string, countryName: string, status: CountryResidenceStatus | CountryResidenceStatus[] | 'none') => {
        try {
            const visitedList = await dataService.getVisited();
            const upperCode = (countryCode || '').toUpperCase();
            const upperName = (countryName || '').toUpperCase();

            // Every stored record for this country, whatever id or spelling it was saved with.
            const matches = (visitedList || []).filter((v: any) => v.type === 'country' && resolveCountryCode(v) === resolveCountryCode({ code: countryCode, name: countryName }));
            const existing = matches[0];

            const isNone = status === 'none' || (Array.isArray(status) && status.length === 0);

            if (isNone) {
                // Keep a marker instead of deleting: otherwise trips (or a stored UK parent record) would
                // immediately mark the country as visited again.
                if (existing) {
                    await dataService.updateVisited({
                        ...existing,
                        excluded: true,
                        residenceStatus: undefined,
                        residenceStatuses: [],
                        isTransit: false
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
                        isManual: true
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
                        name: countryName || existing.name
                    });
                    // Fold any stale copies into the surviving record.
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
                        visitDate: new Date().toISOString().split('T')[0]
                    });
                }
            }

            setCountryStatusMap(prev => {
                const next = { ...prev };
                if (isNone) {
                    // An empty list is an explicit "cleared", distinct from "no entry" (which falls back to trips).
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

            window.dispatchEvent(new CustomEvent('wandergrid_db_updated'));
        } catch (e) {
            console.error("Failed to update country status:", e);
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
            destinations: Array.from(destinations).sort().map(a => ({ label: formatProperLocationName(a), value: a }))
        };
    }, [trips]);

    const uniqueCountries = useMemo(
        () => collectTripCountries(trips, countryIndex, getCoordinatesSync),
        [trips, countryIndex]
    );

    const years = useMemo(() => {
        const yearSet = new Set<string>();
        trips.forEach(t => {
            if (t.startDate) {
                const y = new Date(t.startDate).getFullYear().toString();
                if (!isNaN(Number(y))) yearSet.add(y);
            }
        });
        return Array.from(yearSet).sort((a, b) => b.localeCompare(a));
    }, [trips]);

    // Filter Trips
    const filteredTrips = useMemo(
        () => filterTripsForMap(
            trips,
            { statusFilter, yearFilter, countryFilter, depFilter, arrFilter, dateFrom, dateTo },
            countryIndex,
            getCoordinatesSync
        ),
        [trips, statusFilter, yearFilter, countryFilter, depFilter, arrFilter, dateFrom, dateTo, countryIndex]
    );

    // Summary Metrics & Accurate Expedition Type Tallies (Counts & Distance)
    const expeditionTypeMetrics = useMemo(() => {
        let flightsCount = 0;
        let flightsDist = 0;

        let landSeaCount = 0;
        let landSeaDist = 0;

        filteredTrips.forEach(t => {
            (t.transports || []).forEach(tr => {
                const mode = (tr.mode || 'Flight').trim().toLowerCase();
                const isFlight = mode === 'flight' || mode === 'air' || mode === 'plane';
                const isLandSea = ['train', 'rail', 'bus', 'car', 'road', 'drive', 'driving', 'taxi', 'ferry', 'cruise', 'boat', 'ship'].some(m => mode.includes(m));

                let dist = tr.distance || 0;
                if (!dist && tr.originLat && tr.originLng && tr.destLat && tr.destLng) {
                    dist = calculateDistance(tr.originLat, tr.originLng, tr.destLat, tr.destLng);
                }

                if (isFlight) {
                    flightsCount++;
                    flightsDist += dist;
                } else if (isLandSea) {
                    landSeaCount++;
                    landSeaDist += dist;
                }
            });

            // Handle trips with extrapolated flight journeys or flight indicators where transports array is empty
            if (!t.transports?.length && (t as any).isExtrapolated) {
                flightsCount++;
            }
        });

        const allCount = flightsCount + landSeaCount;
        const allDist = flightsDist + landSeaDist;
        const toggles = scratchToggles(scratchAppearance || {});
        const scratchCount = countScratchCountries(visitedCountryCodes, countryStatusesByCode, toggles);

        return {
            flights: {
                count: flightsCount,
                distanceStr: `${Math.round(flightsDist).toLocaleString()} km`
            },
            land_sea: {
                count: landSeaCount,
                distanceStr: `${Math.round(landSeaDist).toLocaleString()} km`
            },
            scratch: {
                count: scratchCount,
                distanceStr: `${scratchCount} countries`
            },
            all: {
                count: allCount,
                distanceStr: `${Math.round(allDist).toLocaleString()} km`
            },
            none: {
                count: 0,
                distanceStr: '0 km'
            },
            activeSectorsCount: allCount,
            totalDistanceKm: Math.round(allDist)
        };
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
        trips, filteredTrips, expeditionTypeMetrics, years, uniqueAirports, uniqueCountries,
        visitedCountryCodes, countryStatusMap, countryStatusesByCode, visitedPlaces,
        statusFilter, setStatusFilter, yearFilter, setYearFilter, countryFilter, setCountryFilter, depFilter, setDepFilter, arrFilter, setArrFilter,
        dateFrom, setDateFrom, dateTo, setDateTo, activeFilterCount,
        handleClearFilters, handleRefresh, handleUpdateCountryStatus,
    };
};
