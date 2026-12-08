import type { Activity, Trip } from '../types';
import type { Place, PlaceCard, StudioPlaceDetail } from '../types/tripStudio';
import type { LngLat } from '../components/new/map/mapModel';
import { distanceKm } from './studioDraft';
import { pointLineM } from '../backend_files/geo/geoCore.mjs';
import { collectWaypointPoints } from './mapBounds';

/**
 * Pure Trip Studio integration helpers for WanderGrid Map 2.0 (STUDIO-01..STUDIO-04).
 * Consumes Trip Studio types cleanly without creating a competing catalog or editing Trip Studio files.
 */

export interface RankedDiscoveryPlace {
    place: PlaceCard;
    distanceKm: number;
    distanceLabel: string;
}

export interface ContextualRecommendation {
    reasons: string[];
    caveats: string[];
    suggestIndoorAlternatives: boolean;
}

const normLng = (lng: number): number => {
    let x = lng;
    while (x > 180) x -= 360;
    while (x < -180) x += 360;
    return x;
};

export const discoveryPlacesToGeoJSON = (
    places: PlaceCard[],
    selectedId?: string | null,
    savedIds?: Set<string>,
): GeoJSON.FeatureCollection => {
    const features: GeoJSON.Feature[] = [];
    for (const p of places) {
        if (typeof p.lat !== 'number' || typeof p.lon !== 'number' || !Number.isFinite(p.lat) || !Number.isFinite(p.lon)) {
            continue;
        }
        features.push({
            type: 'Feature',
            id: p.id,
            properties: {
                id: p.id,
                name: p.name,
                priority: p.priority,
                setting: p.setting ?? 'mixed',
                selected: p.id === selectedId,
                saved: Boolean(savedIds?.has(p.id)),
            },
            geometry: {
                type: 'Point',
                coordinates: [p.lon, p.lat],
            },
        });
    }
    return { type: 'FeatureCollection', features };
};

export const filterPlacesByViewport = (
    places: PlaceCard[],
    bounds: [LngLat, LngLat] | null,
): PlaceCard[] => {
    if (!bounds) return places;
    const [[rawWest, south], [rawEast, north]] = bounds;
    const west = normLng(rawWest);
    const east = normLng(rawEast);
    const crossesDateline = rawEast - rawWest >= 360 ? false : east < west;

    return places.filter(p => {
        if (typeof p.lat !== 'number' || typeof p.lon !== 'number') return false;
        if (p.lat < south || p.lat > north) return false;
        if (rawEast - rawWest >= 360) return true;
        const lng = normLng(p.lon);
        return crossesDateline ? (lng >= west || lng <= east) : (lng >= west && lng <= east);
    });
};

export const findNearbyCatalogPlaces = (
    center: LngLat,
    places: PlaceCard[],
    radiusKm: number,
    limit = 25,
): RankedDiscoveryPlace[] => {
    const out: RankedDiscoveryPlace[] = [];
    for (const p of places) {
        if (typeof p.lat !== 'number' || typeof p.lon !== 'number') continue;
        const km = distanceKm({ lat: center[1], lon: center[0] }, { lat: p.lat, lon: p.lon });
        if (km <= radiusKm) {
            out.push({
                place: p,
                distanceKm: Number(km.toFixed(1)),
                distanceLabel: `${km < 1 ? '<1' : Math.round(km)} km (straight-line)`,
            });
        }
    }
    return out
        .sort((a, b) => a.distanceKm - b.distanceKm || a.place.id.localeCompare(b.place.id))
        .slice(0, limit);
};

/** Spherical distance (km) from a point to the route, made of great-circle arcs (geoCore, D-16): right across 180° and far north. */
const minDistanceToRouteKm = (pt: [number, number], routePts: LngLat[]): number =>
    pointLineM(pt[1], pt[0], routePts.map(([lng, lat]) => [lat, lng] as [number, number])) / 1000;

/**
 * The route as one ordered line ([lng, lat]) for corridor discovery (WG-07): the first traced variant's track when
 * there is one, else from, the waypoints and to. Never the mixed point cloud collectRoutePoints gives for bounds.
 */
export const routeLineOf = (route: { from: LngLat; to: LngLat; waypoints?: unknown[]; pathVariants?: Array<{ track?: LngLat[] }> }): LngLat[] => {
    const track = route.pathVariants?.find(v => Array.isArray(v.track) && v.track.length > 1)?.track;
    if (track) return [...track];
    return [route.from, ...collectWaypointPoints(route.waypoints), route.to];
};

/** Which profile a route's detours are routed for: road legs by car; rail, sea and flights get straight-line distance only. */
export const routeDetourProfile = (mode: string): 'car' | null => (mode === 'road' ? 'car' : null);

export const findCorridorCatalogPlaces = (
    routePts: LngLat[],
    places: PlaceCard[],
    corridorKm = 25,
    limit = 25,
): RankedDiscoveryPlace[] => {
    if (routePts.length === 0) return [];
    const out: RankedDiscoveryPlace[] = [];
    for (const p of places) {
        if (typeof p.lat !== 'number' || typeof p.lon !== 'number') continue;
        const km = minDistanceToRouteKm([p.lon, p.lat], routePts);
        if (km <= corridorKm) {
            out.push({
                place: p,
                distanceKm: Number(km.toFixed(1)),
                distanceLabel: `${km < 1 ? '<1' : Math.round(km)} km off corridor`,
            });
        }
    }
    return out
        .sort((a, b) => a.distanceKm - b.distanceKm || a.place.id.localeCompare(b.place.id))
        .slice(0, limit);
};

export const buildContextualRecommendation = (detail: StudioPlaceDetail): ContextualRecommendation => {
    const reasons: string[] = [];
    const caveats: string[] = [];
    const { place, fit, seasons } = detail;

    if (place.priority === 'iconic') reasons.push('Iconic highlight in Trip Studio catalog.');
    else if (place.priority === 'hidden-gem') reasons.push(place.hiddenGem?.reason || 'Catalog-curated hidden gem.');
    else if (place.priority === 'highlight') reasons.push('Notable highlight for this destination.');

    if (place.heritage?.length) {
        reasons.push(`Heritage designation: ${place.heritage.join(', ')}.`);
    }

    if (fit) {
        if (fit.status === 'in') reasons.push(`${fit.label}: ${fit.reason}`);
        else if (fit.status === 'edge') caveats.push(`${fit.label}: ${fit.reason} (shoulder season).`);
        else if (fit.status === 'out') caveats.push(`${fit.label}: ${fit.reason}.`);
    }

    if (place.booking === 'required' || place.booking === 'required-timed' || place.booking === 'required-dated') {
        caveats.push(`Advance booking noted (${place.booking.replace('-', ' ')}).`);
    }

    if (place.setting === 'outdoor' && (fit?.status === 'out' || seasons.some(s => s.kind === 'phenology'))) {
        caveats.push('Primarily outdoor experience; check weather or browse indoor alternatives.');
    }

    const suggestIndoorAlternatives = Boolean(
        place.setting === 'outdoor' && (fit?.status === 'out' || fit?.status === 'edge')
    );

    return { reasons, caveats, suggestIndoorAlternatives };
};

export const appendCatalogPlaceToTrip = (
    trip: Trip,
    place: Place,
    date?: string,
): { nextTrip: Trip; duplicate: boolean } => {
    const existing = trip.activities ?? [];
    const catalogTag = `[Trip Studio: ${place.id}]`;
    const normTitle = place.name.trim().toLowerCase();

    const duplicate = existing.some(a => {
        if (a.description?.includes(catalogTag)) return true;
        if (a.title.trim().toLowerCase() === normTitle) {
            if (a.coordinates && typeof place.lat === 'number' && typeof place.lon === 'number') {
                return distanceKm({ lat: a.coordinates.lat, lon: a.coordinates.lng }, { lat: place.lat, lon: place.lon }) < 0.5;
            }
            return true;
        }
        return false;
    });

    if (duplicate) return { nextTrip: trip, duplicate: true };

    const newActivity: Activity = {
        id: `act-studio-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        date: date || trip.startDate || '',
        time: '',
        title: place.name,
        location: place.destinationId,
        description: `${place.summary ? `${place.summary} ` : ''}${catalogTag}`.trim(),
        type: 'sightseeing',
        ...(typeof place.lat === 'number' && typeof place.lon === 'number'
            ? { coordinates: { lat: place.lat, lng: place.lon } }
            : {}),
        plan: {
            priority: 'recommended',
            bookingStatus: 'candidate',
        },
    };

    return {
        duplicate: false,
        nextTrip: {
            ...trip,
            activities: [...existing, newActivity],
        },
    };
};
