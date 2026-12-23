import {
    AtlasPrivacyScope, AtlasResidenceInterval, AtlasVisitEvent, AtlasWishlistMeta,
    CountryResidenceStatus, Trip, VisitedItem, getResidenceStatuses,
} from '../types';
import { getRegion } from '../services/geoData';
import { cleanCityName, formatPlaceName, resolvePlaceName, getCoordinates, airportRow } from '../services/geocoding';
import { cityKey, isUnknownPlaceName, mergeCityRecords, splitCombinedPlaces, type AirportInfo } from '../services/cityRegistry';
import {
    canonicalCountryName, countryId, excludedCountryCodes, findCountryRecord, normalizeCountryCode, type MergedCountry,
} from '../services/countryRegistry';
import { COUNTING_STANDARDS } from './atlasStandards';
import { isValidCoords, splitIndependentPlaces, toFiniteCoord } from './atlasIdentity';
import {
    evaluateFlightEligibility,
    evaluateGroundTransportEligibility,
    evaluateTripEligibility,
    evidenceFingerprint,
    isCandidateSuppressed,
    isFutureDate,
    normalizePartialDate,
} from './atlasVisitEngine';

/**
 * Atlas data rules (visited countries and cities), shared by the New Atlas page. Pure functions over
 * the data layer: no UI.
 */

/** UN Member States count (`un_members`); prefer `computeStandardCoverage` for any configurable standard (`ATL-12`). */
export const WORLD_COUNTRY_COUNT = COUNTING_STANDARDS.un_members.eligibleCodes.length;

export type AtlasSource = 'flight' | 'trip' | 'layover' | 'roadtrip' | 'stay' | 'activity';

export interface ScanCountry {
    code: string;
    name: string;
    source: AtlasSource;
    date?: string;
    reason?: string;
    fingerprint?: string;
    /** True when the country currently exists only as wishlist or layover in Atlas (`ATL-08`). */
    updatesExisting?: boolean;
}
export interface ScanCity {
    name: string;
    countryCode: string;
    countryName: string;
    source: AtlasSource;
    date?: string;
    lat?: number;
    lng?: number;
    reason?: string;
    fingerprint?: string;
}
export interface ScanResult { countries: ScanCountry[]; cities: ScanCity[] }

const currentIsoDate = () => new Date().toISOString().split('T')[0];

export const resolveAirportCity = (code: string): AirportInfo | undefined => {
    const ap = airportRow(code);
    if (!ap?.city) return undefined;
    return { city: ap.city, countryCode: ap.iso, lat: ap.lat, lng: ap.lon };
};

const statuses = (item: VisitedItem) => getResidenceStatuses(item);
export const isVisitedCountry = (item: VisitedItem) => statuses(item).some(s => s === 'visited' || s === 'lived_past' || s === 'lived_current');
export const isLayoverCountry = (item: VisitedItem) => statuses(item).includes('layover') || item.isTransit === true;
export const isWishlistCountry = (item: VisitedItem) => statuses(item).includes('wishlist');

/** Region of a country code; UK nations count as Northern Europe like the UK itself. */
export const regionOf = (code?: string) => {
    const c = normalizeCountryCode(code || '');
    return getRegion(c.startsWith('GB-') ? 'GB' : c);
};

/** Groups items by region, regions in alphabetical order with "Unknown" last; items by name. */
export const groupByRegion = <T extends { name: string }>(items: T[], codeOf: (item: T) => string | undefined) => {
    const groups = new Map<string, T[]>();
    items.forEach(item => {
        const region = regionOf(codeOf(item));
        groups.set(region, [...(groups.get(region) || []), item]);
    });
    return Array.from(groups.entries())
        .map(([region, list]) => ({ region, items: list.sort((a, b) => a.name.localeCompare(b.name)) }))
        .sort((a, b) => (a.region === 'Unknown' ? 1 : b.region === 'Unknown' ? -1 : a.region.localeCompare(b.region)));
};

/**
 * Every city the user has confirmed or historically visited (`ATL-01`..`ATL-04`, `ATL-20`):
 * manual cities + confirmed past trips & secondary stops + completed overland road trips + explicit city arrivals
 * (excluding future scheduled trips/flights, tentative plans, cancelled records, and airport connections).
 */
export const buildTrackedCities = (
    visited: VisitedItem[],
    trips: Trip[],
    flights: any[],
    roadTrips: any[],
    todayIso = currentIsoDate(),
) => {
    const cityMap = new Map<string, VisitedItem>();
    // A place with no usable name is told apart by where it is, not by its name, so two "Unknown" stops stay two places.
    const keyOf = (name: string, code?: string, at?: { lat?: number; lng?: number }, regionCode?: string) => {
        const where = isUnknownPlaceName(name) && isValidCoords(at?.lat, at?.lng)
            ? `@${toFiniteCoord(at!.lat)!.toFixed(2)},${toFiniteCoord(at!.lng)!.toFixed(2)}`
            : '';
        const reg = regionCode ? `_${regionCode.toUpperCase()}` : '';
        return `${name.toLowerCase()}${where}_${(code || 'XX').toLowerCase()}${reg}`;
    };
    const add = (key: string, item: VisitedItem) => { if (!cityMap.has(key)) cityMap.set(key, item); };

    visited.filter(item => {
        if (item.type !== 'city' || item.excluded) return false;
        const st = getResidenceStatuses(item);
        if (st.length > 0 && !st.some(s => s === 'visited' || s.startsWith('lived_'))) return false;
        return true;
    }).forEach(item => {
        const city = cleanCityName(item.name, item.countryCode);
        cityMap.set(keyOf(city, item.countryCode, item, item.regionCode), {
            ...item,
            name: formatPlaceName(city),
            countryName: item.countryName ? formatPlaceName(item.countryName) : item.countryName,
        });
    });

    trips.forEach(t => {
        const te = evaluateTripEligibility(t, todayIso);
        if (te.status === 'cancelled' || te.status === 'tentative' || te.status === 'upcoming') return;

        // Multi-destination locations avoid blindly inheriting trip-level country across distinct places (`ATL-04`).
        const fragments = t.location ? splitIndependentPlaces(t.location) : [];
        const single = fragments.length === 1;
        fragments.forEach(frag => {
            const rawCode = frag.countryHint || (single ? t.coordinates?.countryCode : undefined) || 'XX';
            const code = normalizeCountryCode(rawCode) || 'XX';
            const city = cleanCityName(frag.city, code !== 'XX' ? code : undefined);
            const coords = single && isValidCoords(t.coordinates?.lat, t.coordinates?.lng) ? t.coordinates : undefined;
            const dateNorm = normalizePartialDate(t.endDate || t.startDate);
            add(keyOf(city, code, coords), {
                id: `trip_city_${keyOf(city, code, coords)}`,
                type: 'city',
                code,
                name: formatPlaceName(city),
                countryCode: code,
                countryName: code !== 'XX' ? canonicalCountryName(code) : (single && t.coordinates?.country ? formatPlaceName(t.coordinates.country) : undefined),
                visitDate: dateNorm.date,
                ...(dateNorm.precision ? { visitPrecision: dateNorm.precision } : {}),
                lat: coords?.lat,
                lng: coords?.lng,
                notes: `Trip: ${t.name || t.location}`,
                isManual: false,
            });
        });

        t.locations?.forEach(l => {
            if (!l.name) return;
            const d = l.endDate || l.startDate || t.endDate;
            if (isFutureDate(d, todayIso)) return;
            const code = normalizeCountryCode(l.coordinates?.countryCode || '') || 'XX';
            const city = cleanCityName(l.name, code !== 'XX' ? code : undefined);
            const coords = isValidCoords(l.coordinates?.lat, l.coordinates?.lng) ? l.coordinates : undefined;
            const dateNorm = normalizePartialDate(d);
            add(keyOf(city, code, coords), {
                id: `trip_loc_${t.id}_${l.id || keyOf(city, code, coords)}`,
                type: 'city',
                code,
                name: formatPlaceName(city),
                countryCode: code,
                ...(code !== 'XX' ? { countryName: canonicalCountryName(code) } : {}),
                visitDate: dateNorm.date,
                lat: coords?.lat,
                lng: coords?.lng,
                notes: `Stop in ${t.name}`,
                isManual: false,
            });
        });

        t.transports?.forEach(tr => tr.waypoints?.forEach(wp => {
            if (!wp.name) return;
            const wd = wp.visitDate || tr.departureDate || t.startDate;
            if (isFutureDate(wd, todayIso)) return;
            const code = normalizeCountryCode(wp.coordinates?.countryCode || '') || 'XX';
            const city = cleanCityName(wp.name, code !== 'XX' ? code : undefined);
            const coords = isValidCoords(wp.coordinates?.lat, wp.coordinates?.lng) ? wp.coordinates : undefined;
            const dateNorm = normalizePartialDate(wd);
            add(keyOf(city, code, coords), {
                id: `transport_wp_${t.id}_${wp.id || keyOf(city, code, coords)}`,
                type: 'city',
                code,
                name: formatPlaceName(city),
                countryCode: code,
                ...(code !== 'XX' ? { countryName: canonicalCountryName(code) } : {}),
                visitDate: dateNorm.date,
                lat: coords?.lat,
                lng: coords?.lng,
                notes: `Stop on ${tr.origin} → ${tr.destination}`,
                isManual: false,
            });
        }));
    });

    roadTrips.forEach(r => {
        const cls = evaluateGroundTransportEligibility(r, undefined, todayIso);
        if (cls === 'excluded_non_visit' || cls === 'upcoming' || cls === 'transit') return;
        const point = (name: string | undefined, id: string, date?: string, lat?: number, lng?: number, cCode?: string) => {
            if (!name || isFutureDate(date, todayIso)) return;
            const code = normalizeCountryCode(cCode || '') || 'XX';
            const city = cleanCityName(name, code !== 'XX' ? code : r.countryCode);
            const coords = isValidCoords(lat, lng) ? { lat: toFiniteCoord(lat)!, lng: toFiniteCoord(lng)! } : undefined;
            const dateNorm = normalizePartialDate(date);
            add(keyOf(city, code, coords), {
                id: `${id}_${keyOf(city, code, coords)}`,
                type: 'city',
                code,
                name: formatPlaceName(city),
                countryCode: code,
                ...(code !== 'XX' ? { countryName: canonicalCountryName(code) } : {}),
                visitDate: dateNorm.date,
                lat: coords?.lat,
                lng: coords?.lng,
                notes: `Road trip: ${r.name || `${r.origin} → ${r.destination}`}`,
                isManual: false,
            });
        };
        point(r.origin, 'rt_origin', r.departureDate || r.date, r.originLat ?? r.lat, r.originLng ?? r.lng, r.originCountryCode || r.countryCode);
        point(r.destination, 'rt_dest', r.arrivalDate || r.date, r.destLat ?? r.lat, r.destLng ?? r.lng, r.destCountryCode || r.countryCode);
        r.waypoints?.forEach((wp: any) => point(wp.name, `rt_wp_${wp.id || ''}`, wp.visitDate || r.departureDate || r.date, wp.coordinates?.lat, wp.coordinates?.lng, wp.coordinates?.countryCode));
    });

    flights.forEach(f => {
        const cls = evaluateFlightEligibility(f, undefined, todayIso);
        // Never turn future scheduled flights or airport connections into visited cities (`ATL-02`, `ATL-03`).
        if (cls === 'excluded_non_visit' || cls === 'upcoming' || cls === 'transit') return;
        // Require either explicit destination city, confirmed flow status, or airport-to-city match with arrival context
        const name = f.destCity || f.destination;
        if (!name) return;
        const code = normalizeCountryCode(f.destCountryCode || airportRow(String(f.destination || '').trim().toUpperCase())?.iso || 'XX') || 'XX';
        const city = cleanCityName(name, code !== 'XX' ? code : undefined);
        const coords = isValidCoords(f.destLat, f.destLng) ? { lat: toFiniteCoord(f.destLat)!, lng: toFiniteCoord(f.destLng)! } : undefined;
        const dateNorm = normalizePartialDate(f.arrivalDate || f.date);
        add(keyOf(city, code, coords), {
            id: `flight_city_${keyOf(city, code, coords)}`,
            type: 'city',
            code,
            name: formatPlaceName(city),
            countryCode: code,
            countryName: code !== 'XX' ? canonicalCountryName(code) : (f.destCountry ? formatPlaceName(f.destCountry) : undefined),
            visitDate: dateNorm.date,
            lat: coords?.lat,
            lng: coords?.lng,
            notes: `Flight arrival to ${f.destination || city}`,
            isManual: false,
        });
    });

    return mergeCityRecords(Array.from(cityMap.values()), { resolveAirport: resolveAirportCity });
};

/** Merged records carry bookkeeping ids; never persist them. */
export const toStored = (item: VisitedItem): VisitedItem => {
    const { duplicateIds: _dup, ...rest } = item as MergedCountry;
    return rest;
};

/** The stored duplicates a merged record stands for (to delete alongside it). */
export const duplicateIdsOf = (item: VisitedItem, visited: VisitedItem[]) => {
    const stored = new Set(visited.map(v => v.id));
    return ((item as MergedCountry).duplicateIds || []).filter(id => stored.has(id));
};

/**
 * A wishlist or layover country becomes a visited one, keeping any lived statuses,
 * preserving historical dates without fabricating `today()` (`ATL-07`), and retaining wishlist lineage (`ATL-19`).
 */
export const promoteToVisited = (item: VisitedItem, keepDate = true, explicitVisitDate?: string): VisitedItem => {
    const prev = statuses(item);
    const hadWishlist = prev.includes('wishlist');
    const next = prev.filter(s => s !== 'wishlist' && s !== 'layover');
    const list: CountryResidenceStatus[] = next.length > 0 ? next : ['visited'];
    const preservedDate = explicitVisitDate || (keepDate ? item.visitDate : item.visitDate);
    return {
        ...toStored(item),
        residenceStatus: list[0],
        residenceStatuses: list,
        isTransit: false,
        visitDate: preservedDate,
        ...(hadWishlist ? {
            wishlistMeta: {
                ...(item.wishlistMeta || { lifecycle: 'fulfilled' as const }),
                lifecycle: 'fulfilled' as const,
                ...(preservedDate ? { fulfilledAt: preservedDate } : {}),
            },
        } : {}),
    };
};

export interface CountryDraft {
    code: string;
    name: string;
    statuses: CountryResidenceStatus[];
    visitDate?: string;
    notes?: string;
    visitEvents?: AtlasVisitEvent[];
    residenceIntervals?: AtlasResidenceInterval[];
    wishlistMeta?: AtlasWishlistMeta;
    tags?: string[];
    rating?: number;
    favorite?: boolean;
    privacy?: AtlasPrivacyScope;
}

/** The record to store for a country, reusing an existing record for the same country (and optional owner). */
export const countryRecordFor = (
    draft: CountryDraft,
    visited: VisitedItem[],
    editing?: VisitedItem,
    ownerId?: string,
): { record: VisitedItem; existing?: VisitedItem } => {
    const code = normalizeCountryCode(draft.code);
    const list: CountryResidenceStatus[] = draft.statuses.length > 0 ? draft.statuses : ['visited'];
    const existing = editing ? undefined : findCountryRecord(visited, code, draft.name, ownerId);
    const target = editing || existing;
    return {
        existing: target,
        record: {
            ...(target ? toStored(target) : {}),
            id: target?.id || countryId(code, ownerId),
            ...(ownerId && !target?.ownerId ? { ownerId } : {}),
            type: 'country',
            entityKind: 'country',
            code,
            name: canonicalCountryName(code, draft.name),
            visitDate: draft.visitDate,
            notes: draft.notes,
            ...(draft.visitEvents !== undefined ? { visitEvents: draft.visitEvents } : {}),
            ...(draft.residenceIntervals !== undefined ? { residenceIntervals: draft.residenceIntervals } : {}),
            ...(draft.wishlistMeta !== undefined ? { wishlistMeta: draft.wishlistMeta } : {}),
            ...(draft.tags !== undefined ? { tags: draft.tags } : {}),
            ...(draft.rating !== undefined ? { rating: draft.rating } : {}),
            ...(draft.favorite !== undefined ? { favorite: draft.favorite } : {}),
            ...(draft.privacy !== undefined ? { privacy: draft.privacy } : {}),
            isTransit: !list.some(s => s === 'visited' || s.startsWith('lived_')) && list.includes('layover'),
            residenceStatus: list[0],
            residenceStatuses: list,
            excluded: false,
            isManual: target ? target.isManual : true,
        },
    };
};

export interface CityDraft {
    name: string;
    countryCode: string;
    countryName: string;
    visitDate?: string;
    notes?: string;
    lat?: number;
    lng?: number;
    regionCode?: string;
    regionName?: string;
    visitEvents?: AtlasVisitEvent[];
    tags?: string[];
    rating?: number;
    favorite?: boolean;
    privacy?: AtlasPrivacyScope;
}

/** The record to store for a city, geocoding it only when coordinates are not finite (`ATL-20`). */
export const cityRecordFor = async (draft: CityDraft, editing?: VisitedItem): Promise<VisitedItem> => {
    let lat = isValidCoords(draft.lat, draft.lng) ? toFiniteCoord(draft.lat) : undefined;
    let lng = isValidCoords(draft.lat, draft.lng) ? toFiniteCoord(draft.lng) : undefined;
    if (lat === undefined || lng === undefined) {
        const coords = await getCoordinates(`${draft.name}, ${draft.countryName}`).catch(() => undefined);
        if (coords && isValidCoords(coords.lat, coords.lng)) { lat = coords.lat; lng = coords.lng; }
    }
    const slug = cityKey(draft.name).replace(/\s+/g, '_') || 'city';
    const normCode = normalizeCountryCode(draft.countryCode);
    const deterministicId = `city_${slug}_${(normCode || 'xx').toLowerCase()}`;
    return {
        ...(editing ? toStored(editing) : {}),
        id: editing?.id || deterministicId,
        type: 'city',
        entityKind: 'city',
        code: draft.name,
        name: draft.name,
        countryCode: normCode,
        countryName: draft.countryName,
        ...(draft.regionCode !== undefined ? { regionCode: draft.regionCode } : {}),
        ...(draft.regionName !== undefined ? { regionName: draft.regionName } : {}),
        ...(draft.visitEvents !== undefined ? { visitEvents: draft.visitEvents } : {}),
        ...(draft.tags !== undefined ? { tags: draft.tags } : {}),
        ...(draft.rating !== undefined ? { rating: draft.rating } : {}),
        ...(draft.favorite !== undefined ? { favorite: draft.favorite } : {}),
        ...(draft.privacy !== undefined ? { privacy: draft.privacy } : {}),
        lat,
        lng,
        visitDate: draft.visitDate,
        notes: draft.notes,
        isManual: editing ? editing.isManual : true,
    };
};

/** Resolves free text ("Porto, Portugal") to a city draft, keeping unknown date empty rather than inventing today (`ATL-07`). */
export const resolveCityText = async (text: string): Promise<CityDraft | null> => {
    const res = await resolvePlaceName(text.trim()).catch(() => null);
    if (!res?.city) return null;
    if (!res.countryCode || res.country === 'Unknown') return null;
    const code = normalizeCountryCode(res.countryCode);
    if (code === 'XX') return null;
    return {
        name: cleanCityName(res.city, code),
        countryCode: code,
        countryName: code !== 'XX' ? canonicalCountryName(code, res.country || '') : res.country || '',
        visitDate: undefined,
    };
};

export interface ScanOptions {
    todayIso?: string;
    concurrency?: number;
    signal?: AbortSignal;
    placesVisits?: any[];
}

/**
 * Looks through completed historical flights, road trips, and trips for unrecorded countries/cities or
 * wishlist/transit upgrades (`ATL-01`..`ATL-08`, `ATL-17`, `ATL-20`).
 * Bounded concurrency + request coalescing; respects manual exclusions and rejection fingerprints.
 */
export const scanHistory = async (
    visited: VisitedItem[],
    countryRecords: VisitedItem[],
    trips: Trip[],
    flights: any[],
    roadTrips: any[],
    options: ScanOptions = {},
): Promise<ScanResult> => {
    const todayIso = options.todayIso || currentIsoDate();
    const concurrency = Math.max(1, Math.min(8, options.concurrency ?? 4));
    const signal = options.signal;

    const existingCountryByCode = new Map(countryRecords.map(c => [normalizeCountryCode(c.code), c]));
    const excludedCodes = excludedCountryCodes(visited);
    const cities = visited.filter(item => item.type === 'city');
    const knownCityKeys = new Set(cities.map(c => `${cityKey(cleanCityName(c.name, c.countryCode))}_${(normalizeCountryCode(c.countryCode || 'XX') || 'xx').toLowerCase()}`));

    const foundCountries: Record<string, ScanCountry> = {};
    const foundCities: Record<string, ScanCity> = {};
    const resolveMemo = new Map<string, Promise<any>>();

    const cachedResolve = (text: string) => {
        const key = text.trim().toLowerCase();
        if (!resolveMemo.has(key)) {
            resolveMemo.set(key, resolvePlaceName(text.trim()).catch(() => null));
        }
        return resolveMemo.get(key)!;
    };

    interface Task {
        raw: string;
        source: AtlasSource;
        date?: string;
        latFallback?: number;
        lngFallback?: number;
        reason?: string;
    }
    const queue: Task[] = [];

    for (const f of flights) {
        if (!f) continue;
        const cls = evaluateFlightEligibility(f, undefined, todayIso);
        if (cls === 'excluded_non_visit' || cls === 'upcoming') continue;
        const isTransit = cls === 'transit';
        if (f.origin && !f.layover && !isTransit) {
            queue.push({ raw: f.origin, source: 'flight', date: f.departureDate || f.date, latFallback: f.originLat, lngFallback: f.originLng, reason: 'Historical flight origin' });
        }
        if (f.destination) {
            queue.push({
                raw: f.destCity || f.destination,
                source: isTransit ? 'layover' : 'flight',
                date: f.arrivalDate || f.date,
                latFallback: f.destLat,
                lngFallback: f.destLng,
                reason: isTransit ? 'Airport connection' : 'Historical flight arrival',
            });
        }
    }

    for (const r of roadTrips) {
        if (!r) continue;
        const cls = evaluateGroundTransportEligibility(r, undefined, todayIso);
        if (cls === 'excluded_non_visit' || cls === 'upcoming') continue;
        if (r.origin) queue.push({ raw: r.origin, source: 'roadtrip', date: r.departureDate || r.date, latFallback: r.originLat ?? r.lat, lngFallback: r.originLng ?? r.lng, reason: 'Overland origin' });
        if (r.destination) queue.push({ raw: r.destination, source: 'roadtrip', date: r.arrivalDate || r.date, latFallback: r.destLat ?? r.lat, lngFallback: r.destLng ?? r.lng, reason: 'Overland destination' });
    }

    for (const t of trips) {
        const te = evaluateTripEligibility(t, todayIso);
        if (te.status === 'cancelled' || te.status === 'tentative' || te.status === 'upcoming') continue;
        if (t.location) {
            for (const frag of splitIndependentPlaces(t.location)) {
                queue.push({ raw: frag.raw, source: 'trip', date: t.endDate || t.startDate, latFallback: t.coordinates?.lat, lngFallback: t.coordinates?.lng, reason: `Trip: ${t.name}` });
            }
        }
        for (const l of t.locations || []) {
            if (l.name && !isFutureDate(l.endDate || l.startDate || t.endDate, todayIso)) {
                queue.push({ raw: l.name, source: 'trip', date: l.endDate || l.startDate || t.endDate, latFallback: l.coordinates?.lat, lngFallback: l.coordinates?.lng, reason: `Trip stop in ${t.name}` });
            }
        }
        for (const s of t.accommodations || []) {
            if (s.address && !isFutureDate(s.checkOutDate || s.checkInDate, todayIso)) {
                queue.push({ raw: s.address, source: 'stay', date: s.checkInDate, latFallback: s.coordinates?.lat, lngFallback: s.coordinates?.lng, reason: `Confirmed stay: ${s.name}` });
            }
        }
    }

    const processTask = async (task: Task) => {
        if (signal?.aborted) return;
        const res = await cachedResolve(task.raw);
        if (signal?.aborted || !res?.city) return;
        const code = normalizeCountryCode(res.countryCode || 'XX');
        const city = cleanCityName(res.city, code);
        const countryName = code !== 'XX' ? canonicalCountryName(code, res.country || 'Unknown') : res.country || 'Unknown';
        const cKey = `${cityKey(city)}_${code.toLowerCase()}`;
        const dateNorm = normalizePartialDate(task.date);
        const fp = evidenceFingerprint([task.source, code, city, dateNorm.date]);

        if (code !== 'XX' && !excludedCodes.has(code)) {
            const existingCountry = existingCountryByCode.get(code);
            const alreadyConfirmedVisited = existingCountry ? isVisitedCountry(existingCountry) : false;
            const upgradesExisting = Boolean(existingCountry && !alreadyConfirmedVisited && task.source !== 'layover');
            const suppressed = isCandidateSuppressed({ id: `cand_country_${code}`, fingerprint: fp }, existingCountry);

            if ((!existingCountry || upgradesExisting) && !suppressed && !foundCountries[code]) {
                foundCountries[code] = {
                    code,
                    name: countryName,
                    source: task.source,
                    date: dateNorm.date,
                    reason: upgradesExisting ? `Upgrade from wishlist/transit (${task.reason || task.source})` : task.reason,
                    fingerprint: fp,
                    updatesExisting: upgradesExisting,
                };
            }
        }

        // Airport connections NEVER generate a visited city (`ATL-03`) and same-name cities in other countries stay separate (`ATL-05`).
        if (task.source !== 'layover' && !knownCityKeys.has(cKey) && !foundCities[cKey]) {
            const coords = (res as any).coordinates || res;
            const lat = isValidCoords(task.latFallback, task.lngFallback)
                ? toFiniteCoord(task.latFallback)
                : isValidCoords(coords?.lat, coords?.lng ?? coords?.lon)
                    ? toFiniteCoord(coords?.lat)
                    : undefined;
            const lng = isValidCoords(task.latFallback, task.lngFallback)
                ? toFiniteCoord(task.lngFallback)
                : isValidCoords(coords?.lat, coords?.lng ?? coords?.lon)
                    ? toFiniteCoord(coords?.lng ?? coords?.lon)
                    : undefined;
            foundCities[cKey] = {
                name: city,
                countryCode: code,
                countryName,
                source: task.source,
                date: dateNorm.date,
                lat,
                lng,
                reason: task.reason,
                fingerprint: fp,
            };
        }
    };

    // Bounded worker pool (`ATL-17`)
    let cursor = 0;
    const workers = Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
        while (cursor < queue.length && !signal?.aborted) {
            const idx = cursor++;
            await processTask(queue[idx]);
        }
    });
    await Promise.all(workers);

    return { countries: Object.values(foundCountries), cities: Object.values(foundCities) };
};

/**
 * Records to bulk-insert/update for chosen scan suggestions.
 * Uses deterministic stable IDs so repeated imports are strictly idempotent (`ATL-18`, `AT-26`)
 * and validates coordinates finitely so 0° lat/lng is preserved (`ATL-20`).
 */
export const scanImportRecords = async (
    scan: ScanResult,
    chosenCountries: Set<string>,
    chosenCities: Set<string>,
    countryRecords: VisitedItem[],
    ownerId?: string,
    existingCities: VisitedItem[] = [],
): Promise<VisitedItem[]> => {
    const out: VisitedItem[] = [];
    const existingCityById = new Set(existingCities.map(c => c.id));
    for (const c of scan.countries) {
        if (!chosenCountries.has(c.code)) continue;
        const existing = findCountryRecord(countryRecords, c.code, c.name, ownerId);
        if (existing && isVisitedCountry(existing)) continue;
        if (existing && c.updatesExisting && c.source !== 'layover') {
            out.push(promoteToVisited(existing, true, c.date));
            continue;
        }
        if (existing) continue;
        out.push({
            id: countryId(c.code, ownerId),
            ...(ownerId ? { ownerId } : {}),
            type: 'country',
            entityKind: 'country',
            code: normalizeCountryCode(c.code),
            name: canonicalCountryName(c.code, c.name),
            ...(c.date ? { visitDate: c.date } : {}),
            isTransit: c.source === 'layover',
            residenceStatus: c.source === 'layover' ? 'layover' : 'visited',
            residenceStatuses: [c.source === 'layover' ? 'layover' : 'visited'],
            isManual: false,
            notes: `Found in your ${c.source === 'roadtrip' ? 'road trip' : c.source} history`,
        });
    }
    for (const c of scan.cities) {
        if (!chosenCities.has(cityScanKey(c))) continue;
        let lat = isValidCoords(c.lat, c.lng) ? toFiniteCoord(c.lat) : undefined;
        let lng = isValidCoords(c.lat, c.lng) ? toFiniteCoord(c.lng) : undefined;
        if (lat === undefined || lng === undefined) {
            const coords = await getCoordinates(`${c.name}, ${c.countryName}`).catch(() => undefined);
            if (coords && isValidCoords(coords.lat, coords.lng)) { lat = coords.lat; lng = coords.lng; }
        }
        const slug = cityKey(c.name).replace(/\s+/g, '_') || 'city';
        const codePart = (normalizeCountryCode(c.countryCode || 'XX') || 'xx').toLowerCase();
        const ownerPart = ownerId ? `__${ownerId.trim().replace(/[^A-Za-z0-9._-]/g, '_')}` : '';
        const stableId = `city_${slug}_${codePart}${ownerPart}`;
        if (existingCityById.has(stableId)) continue;
        out.push({
            id: stableId,
            ...(ownerId ? { ownerId } : {}),
            type: 'city',
            entityKind: 'city',
            code: c.name,
            name: c.name,
            countryCode: c.countryCode,
            countryName: c.countryName,
            lat,
            lng,
            ...(c.date ? { visitDate: c.date } : {}),
            isManual: false,
            notes: `Found in your ${c.source === 'roadtrip' ? 'road trip' : c.source} history`,
        });
    }
    return out;
};

export const cityScanKey = (c: { name: string; countryCode: string }) => `${c.name.toLowerCase()}_${c.countryCode.toLowerCase()}`;

/** True when two country codes mean the same place (a UK nation matches the UK). */
export const sameCountry = (a?: string, b?: string) => {
    if (!a || !b) return false;
    const x = normalizeCountryCode(a);
    const y = normalizeCountryCode(b);
    if (x === 'XX' || y === 'XX') return false;
    const base = (c: string) => (c.startsWith('GB-') ? 'GB' : c);
    return base(x) === base(y);
};

export interface CountryActivity {
    trips: Trip[];
    flights: any[];
    roadTrips: any[];
    upcomingTrips: Trip[];
    upcomingFlights: any[];
    upcomingRoadTrips: any[];
    /** Latest confirmed historical/active date among them (ISO), excluding future travel (`ATL-15`). */
    lastDate?: string;
}

/** Country a flight lands in: its stored code, or the destination airport's country. */
const flightArrivalCountry = (f: any): string | undefined => {
    if (f.destCountryCode) return f.destCountryCode;
    return airportRow(String(f.destination || '').trim().toUpperCase())?.iso || undefined;
};

const tripTouchesCountry = (trip: Trip, code: string): boolean => {
    if (sameCountry(trip.coordinates?.countryCode, code)) return true;
    if (trip.locations?.some(l => sameCountry(l.coordinates?.countryCode, code))) return true;
    if (trip.accommodations?.some(a => sameCountry(a.coordinates?.countryCode, code))) return true;
    if (trip.activities?.some(a => sameCountry(a.coordinates?.countryCode, code))) return true;
    if (trip.transports?.some(tr => sameCountry(flightArrivalCountry(tr), code) || tr.waypoints?.some(w => sameCountry(w.coordinates?.countryCode, code)))) return true;
    return false;
};

/**
 * Historical/active vs upcoming travel log for a country (`ATL-14`, `ATL-15`).
 * Inspects primary destination plus secondary stops, stays, activities, and legs; separates future travel from historical `lastDate`.
 */
export const activityForCountry = (
    code: string,
    trips: Trip[],
    flights: any[],
    roadTrips: any[],
    todayIso = currentIsoDate(),
): CountryActivity => {
    const matchedTrips = trips
        .filter(x => x.status !== 'Cancelled' && x.status !== 'Planning' && x.intent !== 'planned' && tripTouchesCountry(x, code))
        .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || ''));
    const upcomingTrips = matchedTrips.filter(t => isFutureDate(t.startDate, todayIso) || evaluateTripEligibility(t, todayIso).status === 'upcoming');
    const histTrips = matchedTrips.filter(t => !upcomingTrips.includes(t));

    const matchedFlights = flights
        .filter(x => x.status !== 'Cancelled' && x.operationalStatus !== 'cancelled' && sameCountry(flightArrivalCountry(x), code))
        .sort((a, b) => String(b.arrivalDate || b.date || '').localeCompare(String(a.arrivalDate || a.date || '')));
    const upcomingFlights = matchedFlights.filter(f => evaluateFlightEligibility(f, undefined, todayIso) === 'upcoming');
    const histFlights = matchedFlights.filter(f => !upcomingFlights.includes(f));

    const matchedRoadTrips = roadTrips
        .filter(x => x.status !== 'Cancelled' && sameCountry(x.countryCode, code))
        .sort((a, b) => String(b.arrivalDate || b.date || '').localeCompare(String(a.arrivalDate || a.date || '')));
    const upcomingRoadTrips = matchedRoadTrips.filter(r => evaluateGroundTransportEligibility(r, undefined, todayIso) === 'upcoming');
    const histRoadTrips = matchedRoadTrips.filter(r => !upcomingRoadTrips.includes(r));

    const histDates = [
        ...histTrips.map(x => {
            const d = x.endDate || x.startDate;
            return d && d.slice(0, 10) > todayIso ? x.startDate : d;
        }),
        ...histFlights.map(x => x.arrivalDate || x.date),
        ...histRoadTrips.map(x => x.arrivalDate || x.date),
    ].filter(d => Boolean(d) && !isFutureDate(String(d), todayIso)).map(String).sort();

    return {
        trips: histTrips,
        flights: histFlights,
        roadTrips: histRoadTrips,
        upcomingTrips,
        upcomingFlights,
        upcomingRoadTrips,
        lastDate: histDates.at(-1),
    };
};
