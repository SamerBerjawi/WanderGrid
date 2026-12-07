import type { CountryResidenceStatus, Trip } from '../types';
import type { MapModel, LngLat } from '../components/new/map/mapModel';
import type { ScratchCityPin } from '../hooks/useExpeditionMapData';
import type { CountryOption } from './mapFilters';
import { getAirport } from '../services/airportIndex';
import { canonicalCountryName } from '../services/countryRegistry';
import { formatProperLocationName } from '../services/geocoding';
import { toLngLat } from './mapPoints';
import { computeShortestBounds } from './mapBounds';

/**
 * Unified local search, diacritic folding, ranking, and visible-area viewport filtering (UX-03).
 */

export type SearchEntryKind = 'trip' | 'journey' | 'airport' | 'place' | 'pin' | 'country';

export interface MapSearchEntry {
    id: string;
    kind: SearchEntryKind;
    group: string;
    label: string;
    keywords: string[];
    coords?: LngLat[];
    bounds?: [LngLat, LngLat] | null;
    tripId?: string;
    routeId?: string;
    placeId?: string;
    pinId?: string;
    countryCode?: string;
    countryName?: string;
}

const RECENT_STORAGE_PREFIX = 'wandergrid_map_recent_searches_v1';
const MAX_RECENTS = 6;

export const foldText = (value: string): string =>
    (value || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .trim();

/**
 * Antimeridian-aware check whether [lng, lat] lies inside [[west, south], [east, north]].
 */
export const isPointInBounds = (
    lng: number,
    lat: number,
    bounds: [LngLat, LngLat] | null | undefined,
): boolean => {
    if (!bounds) return true;
    const [[west, south], [east, north]] = bounds;
    if (lat < south || lat > north) return false;
    if (east - west >= 360) return true;
    // Test lng, lng+360, lng-360 so unwrapped Pacific bounds (e.g. [140, 202]) match [-157] too.
    return (
        (lng >= west && lng <= east) ||
        (lng + 360 >= west && lng + 360 <= east) ||
        (lng - 360 >= west && lng - 360 <= east)
    );
};

const tripCoordinates = (trip: Trip): LngLat[] => {
    const pts: LngLat[] = [];
    const main = toLngLat(trip.coordinates);
    if (main) pts.push(main);
    for (const loc of trip.locations || []) {
        const pt = toLngLat(loc.coordinates);
        if (pt) pts.push(pt);
    }
    for (const acc of trip.accommodations || []) {
        const pt = toLngLat(acc.coordinates);
        if (pt) pts.push(pt);
    }
    for (const tr of trip.transports || []) {
        const o = toLngLat({ lat: tr.originLat, lng: tr.originLng });
        const d = toLngLat({ lat: tr.destLat, lng: tr.destLng });
        if (o) pts.push(o);
        if (d) pts.push(d);
    }
    return pts;
};

export interface UnifiedSearchInput {
    trips: Trip[];
    model: MapModel;
    visitedPlaces: ScratchCityPin[];
    visitedCountryCodes: string[];
    countryStatusMap: Record<string, CountryResidenceStatus[] | CountryResidenceStatus>;
    countryOptions: CountryOption[];
}

export const buildUnifiedSearchEntries = ({
    trips,
    model,
    visitedPlaces,
    visitedCountryCodes,
    countryStatusMap,
    countryOptions,
}: UnifiedSearchInput): MapSearchEntry[] => {
    const entries: MapSearchEntry[] = [];

    // 1. All authorized trips (no arbitrary 200 cap; includes trips without transports!)
    for (const trip of trips) {
        if (trip.status === 'Cancelled') continue;
        const pts = tripCoordinates(trip);
        const label = trip.name.replace(/^Independent: /, '');
        const locKeywords = [
            trip.location || '',
            ...(trip.locations || []).map(l => l.name || ''),
            ...(trip.accommodations || []).map(a => a.name || ''),
        ].filter(Boolean);
        entries.push({
            id: `trip:${trip.id}`,
            kind: 'trip',
            group: 'Trips',
            label,
            keywords: [foldText(label), ...locKeywords.map(foldText), ...locKeywords],
            coords: pts,
            bounds: pts.length ? computeShortestBounds(pts) : null,
            tripId: trip.id,
        });
    }

    // 2. Individual journeys (searchable by flight/train number, airline/operator, endpoints)
    for (const route of model.routes) {
        const fromName = route.originLabel || formatProperLocationName(route.origin);
        const toName = route.destinationLabel || formatProperLocationName(route.destination);
        const identifiers = Array.from(new Set(route.legs.map(l => l.identifier).filter(Boolean))) as string[];
        const providers = Array.from(new Set(route.legs.map(l => l.provider).filter(Boolean))) as string[];
        const label = `${fromName} → ${toName}`;
        entries.push({
            id: `journey:${route.id}`,
            kind: 'journey',
            group: 'Routes & journeys',
            label,
            keywords: [
                foldText(label),
                foldText(route.origin),
                foldText(route.destination),
                ...identifiers.map(foldText),
                ...providers.map(foldText),
                ...identifiers,
                ...providers,
            ].filter(Boolean),
            coords: [route.from, route.to],
            bounds: computeShortestBounds([route.from, route.to]),
            routeId: route.id,
        });
    }

    // 3. Airports (with live IATA/ICAO/city/name metadata when loaded)
    for (const ap of model.airports) {
        const ref = getAirport(ap.id);
        const kws = [
            ap.id,
            ap.label,
            ref?.icao || '',
            ref?.city || '',
            ref?.name || '',
            ref?.country || '',
            ...(ap.memberIds ?? []),
        ].filter(Boolean);
        entries.push({
            id: `place:airport:${ap.id}`,
            kind: 'airport',
            group: 'Airports',
            label: ref?.city && !ap.label.toLowerCase().includes(ref.city.toLowerCase()) ? `${ap.label} (${ref.city})` : ap.label,
            keywords: [...kws.map(foldText), ...kws],
            coords: [ap.coords],
            placeId: ap.id,
        });
    }

    // 4. Overland / sea places
    for (const pl of model.places) {
        entries.push({
            id: `place:place:${pl.id}`,
            kind: 'place',
            group: 'Your places',
            label: pl.label,
            keywords: [foldText(pl.label), foldText(pl.id), pl.id],
            coords: [pl.coords],
            placeId: pl.id,
        });
    }

    // 5. Atlas & visited city pins
    for (const pin of visitedPlaces) {
        const kws = [pin.name, pin.countryCode || '', ...pin.statuses].filter(Boolean);
        entries.push({
            id: `pin:${pin.id}`,
            kind: 'pin',
            group: 'Atlas & visited cities',
            label: pin.name,
            keywords: [...kws.map(foldText), ...kws],
            coords: [[pin.lng, pin.lat]],
            pinId: pin.id,
        });
    }

    // 6. Countries (Atlas + trip countries)
    const countrySeen = new Map<string, string>();
    for (const opt of countryOptions) {
        countrySeen.set(opt.value.toUpperCase(), opt.label);
    }
    for (const code of visitedCountryCodes) {
        const upper = code.toUpperCase();
        if (!countrySeen.has(upper)) countrySeen.set(upper, canonicalCountryName(upper, upper));
    }
    for (const rawKey of Object.keys(countryStatusMap)) {
        const upper = rawKey.toUpperCase();
        if (upper.length === 2 || upper.startsWith('GB-')) {
            if (!countrySeen.has(upper)) countrySeen.set(upper, canonicalCountryName(upper, upper));
        }
    }
    countrySeen.forEach((name, code) => {
        entries.push({
            id: `country:${code}`,
            kind: 'country',
            group: 'Countries',
            label: name,
            keywords: [foldText(name), foldText(code), code],
            countryCode: code,
            countryName: name,
        });
    });

    return entries;
};

const scoreMatch = (entry: MapSearchEntry, needle: string): number => {
    if (!needle) return 1;
    const foldedLabel = foldText(entry.label);
    if (foldedLabel === needle) return 100;
    if (entry.keywords.some(k => k === needle)) return 95;
    if (foldedLabel.startsWith(needle)) return 80;
    if (entry.keywords.some(k => k.startsWith(needle))) return 70;
    if (foldedLabel.includes(` ${needle}`)) return 60;
    if (foldedLabel.includes(needle)) return 50;
    if (entry.keywords.some(k => k.includes(needle))) return 40;
    return 0;
};

export const rankLocalSearch = (
    entries: MapSearchEntry[],
    query: string,
    options?: { visibleBounds?: [LngLat, LngLat] | null; limit?: number },
): MapSearchEntry[] => {
    const needle = foldText(query);
    const limit = options?.limit ?? 40;
    const visibleBounds = options?.visibleBounds;

    const filtered = visibleBounds
        ? entries.filter(e => !e.coords?.length || e.coords.some(([lng, lat]) => isPointInBounds(lng, lat, visibleBounds)))
        : entries;

    if (!needle) {
        return filtered.slice(0, limit);
    }

    const scored: Array<{ entry: MapSearchEntry; score: number }> = [];
    for (const entry of filtered) {
        const score = scoreMatch(entry, needle);
        if (score > 0) scored.push({ entry, score });
    }

    scored.sort((a, b) => b.score - a.score || a.entry.label.localeCompare(b.entry.label));
    return scored.slice(0, limit).map(s => s.entry);
};

export interface RecentMapSearch {
    id: string;
    label: string;
    group: string;
}

const recentsKey = (userId: string) => `${RECENT_STORAGE_PREFIX}:${userId || 'anon'}`;

export const loadRecentMapSearches = (userId: string): RecentMapSearch[] => {
    try {
        if (typeof localStorage === 'undefined') return [];
        const raw = localStorage.getItem(recentsKey(userId));
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.filter(
            (x): x is RecentMapSearch =>
                Boolean(x) && typeof x.id === 'string' && typeof x.label === 'string' && typeof x.group === 'string'
        ).slice(0, MAX_RECENTS);
    } catch {
        return [];
    }
};

export const pushRecentMapSearch = (userId: string, item: RecentMapSearch): RecentMapSearch[] => {
    const prev = loadRecentMapSearches(userId).filter(x => x.id !== item.id);
    const next = [item, ...prev].slice(0, MAX_RECENTS);
    try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(recentsKey(userId), JSON.stringify(next));
    } catch {
        // storage unavailable
    }
    return next;
};

export const clearRecentMapSearches = (userId: string): void => {
    try {
        if (typeof localStorage !== 'undefined') localStorage.removeItem(recentsKey(userId));
    } catch {
        // storage unavailable
    }
};
