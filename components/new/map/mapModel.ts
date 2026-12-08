import type { PredefinedMapMode, Trip } from '../../../types';
import { isPastTrip, tripIntent } from '../../../utils/tripsModel';
import { formatProperLocationName, calculateDistance, getCoordinatesSync } from '../../../services/geocoding';
import {
    canonicalPlaceKey,
    placeNameFromKey,
    resolveLegEnd,
    resolveNonFlightLegEnd,
    toLngLat,
} from '../../../utils/mapPoints';
import { collectWaypointPoints, computeShortestBounds, sampleTrackPoints } from '../../../utils/mapBounds';
import { readFlightTrack } from '../../../utils/flightTrack';

/**
 * Turns trips (with resolved transport coordinates, from useExpeditionMapData) into what the map
 * draws: legs, routes aggregated per corridor, airports and other places, and the bounds to frame.
 */

export type LegMode = 'flight' | 'rail' | 'road' | 'sea';
export type LegStatus = 'past' | 'upcoming' | 'planning';
export type LngLat = [number, number];
export type GeometryProvenance = 'recorded' | 'calculated' | 'geodesic';
export type DistanceProvenance = 'recorded' | 'calculated' | 'estimated' | 'unknown';

export interface RoutePathVariant {
    id: string;
    waypoints?: any[];
    track?: LngLat[];
    from: LngLat;
    to: LngLat;
    legKeys: string[];
    count: number;
    distanceKm: number;
    geometryProvenance: GeometryProvenance;
    isPartialTrack?: boolean;
    trackPointCount?: number;
}

export interface MapLeg {
    key: string;
    legId?: string;
    tripId: string;
    tripName: string;
    sourceEntity?: 'trip' | 'flight' | 'roadtrip';
    sourceId?: string;
    status: LegStatus;
    mode: LegMode;
    rawMode: string;
    origin: string;
    destination: string;
    originLabel?: string;
    destinationLabel?: string;
    from: LngLat;
    to: LngLat;
    /** Immutable physical coordinates before any visual airport clustering. */
    physicalFrom?: LngLat;
    physicalTo?: LngLat;
    date?: string;
    arrivalDate?: string;
    provider?: string;
    identifier?: string;
    corridorId: string;
    waypoints?: any[];
    waypointsKey?: string;
    track?: LngLat[];
    isPartialTrack?: boolean;
    trackPointCount?: number;
    distanceKm: number;
    distanceKnown?: boolean;
    distanceProvenance?: DistanceProvenance;
    geometryProvenance?: GeometryProvenance;
    isLayover?: boolean;
    passengers?: string[];
}

export interface MapRoute {
    id: string;
    corridorId: string;
    mode: LegMode;
    rawMode: string;
    from: LngLat;
    to: LngLat;
    origin: string;
    destination: string;
    originLabel?: string;
    destinationLabel?: string;
    count: number;
    distinctTripCount?: number;
    status: LegStatus;
    legs: MapLeg[];
    waypoints?: any[];
    pathVariants?: RoutePathVariant[];
    /** Representative corridor distance (first/median variant). */
    representativeDistanceKm?: number;
    /** Sum of all individual leg distances in this corridor. */
    totalDistanceKm?: number;
    /** Preserved for backward compatibility (equals representativeDistanceKm). */
    distanceKm: number;
    directions?: { forward: number; reverse: number };
    geometryProvenance?: GeometryProvenance;
    isPartialTrack?: boolean;
}

export interface MapPlace {
    id: string;
    label: string;
    coords: LngLat;
    count: number;
    kind: 'airport' | 'place';
    isCluster?: boolean;
    memberIds?: string[];
    members?: MapPlace[];
}

export interface MapModel {
    legs: MapLeg[];
    routes: MapRoute[];
    airports: MapPlace[];
    places: MapPlace[];
    bounds: [LngLat, LngLat] | null;
    totals: { routes: number; distanceKm: number };
    eligibleLegsCount?: number;
    missingGeometryCount?: number;
    missingGeometryByMode?: { flight: number; land_sea: number };
    unknownDistanceCount?: number;
}

const SEA = ['cruise', 'ferry', 'boat', 'ship'];
const ROAD = ['car', 'drive', 'driving', 'bus', 'road', 'taxi'];

export const legModeOf = (raw?: string): LegMode | null => {
    const m = (raw || 'Flight').trim().toLowerCase();
    if (m === 'flight' || m === 'air' || m === 'plane') return 'flight';
    if (m.includes('train') || m.includes('rail')) return 'rail';
    if (SEA.some(s => m.includes(s))) return 'sea';
    if (ROAD.some(s => m.includes(s))) return 'road';
    return null;
};

const STATUS_RANK: Record<LegStatus, number> = { past: 0, planning: 1, upcoming: 2 };

export const legStatusOf = (trip: Trip, t: NonNullable<Trip['transports']>[number], today: string): LegStatus | null => {
    if (trip.status === 'Cancelled') return null;
    if (t.bookingStatus === 'cancelled' || t.bookingStatus === 'refunded' || t.bookingStatus === 'missed' || t.operationalStatus === 'cancelled') {
        return null;
    }
    if (t.bookingStatus === 'planned') return 'planning';

    const depDate = t.departureDate;
    const isIndependentPlaceholder = trip.id.startsWith('independent-flight-') || trip.id.startsWith('independent-road-trip-');

    if (t.operationalStatus === 'delayed' || t.operationalStatus === 'en_route' || t.operationalStatus === 'departed') return 'upcoming';
    if (t.actualArrivalTime || t.actualArrivalUtc || t.operationalStatus === 'landed' || t.operationalStatus === 'arrived') return 'past';

    if (!isIndependentPlaceholder) {
        if (tripIntent(trip) === 'planned' && !['booked', 'rebooked'].includes(t.bookingStatus || '')) return 'planning';
        if (isPastTrip(trip, today)) return 'past';
    }

    // Ongoing, upcoming, or independent trip: respect individual leg departure dates when present.
    if (depDate && /^\d{4}-\d{2}-\d{2}/.test(depDate)) {
        return depDate.slice(0, 10) < today ? 'past' : 'upcoming';
    }
    return 'upcoming';
};

const waypointsSignature = (waypoints?: any[]): string => {
    if (!Array.isArray(waypoints) || waypoints.length === 0) return '';
    return waypoints
        .map(w => {
            const pt = toLngLat(w?.coordinates ?? w);
            return pt ? `${pt[1].toFixed(3)},${pt[0].toFixed(3)}` : String(w?.name || '').trim().toUpperCase();
        })
        .filter(Boolean)
        .join(';');
};

const validTrackOf = (track?: unknown): LngLat[] | undefined => {
    if (!Array.isArray(track) || track.length < 2) return undefined;
    const pts: LngLat[] = [];
    for (const raw of track) {
        const pt = toLngLat(raw);
        if (pt) pts.push(pt);
    }
    return pts.length >= 2 ? pts : undefined;
};

/**
 * Check whether a place (or airport cluster) connects to a route via any of its legs.
 */
export const placeMatchesRoute = (
    place: Pick<MapPlace, 'id' | 'memberIds'>,
    route: Pick<MapRoute, 'origin' | 'destination' | 'legs'>,
): boolean => {
    const ids = new Set(place.memberIds?.length ? place.memberIds : [place.id]);
    if (ids.has(route.origin) || ids.has(route.destination)) return true;
    return route.legs.some(l => ids.has(l.origin) || ids.has(l.destination));
};

/**
 * Greedy clustering of airports closer than `km`: the busiest one becomes the cluster head
 * while keeping every individual member's immutable record in `members`.
 */
const clusterAirports = (airports: Map<string, MapPlace>, km: number) => {
    const sorted = Array.from(airports.values()).sort((a, b) => b.count - a.count || a.id.localeCompare(b.id));
    const parent = new Map<string, MapPlace>();
    const heads: MapPlace[] = [];

    sorted.forEach(a => {
        const head = heads.find(h => calculateDistance(h.coords[1], h.coords[0], a.coords[1], a.coords[0]) < km);
        if (head) {
            head.count += a.count;
            if (!head.label.includes(a.label)) head.label = `${head.label} · ${a.label}`;
            head.isCluster = true;
            head.memberIds = [...(head.memberIds ?? [head.id]), a.id];
            head.members = [...(head.members ?? []), { ...a }];
            parent.set(a.id, head);
        } else {
            const copy: MapPlace = {
                ...a,
                isCluster: false,
                memberIds: [a.id],
                members: [{ ...a }],
            };
            heads.push(copy);
            parent.set(a.id, copy);
        }
    });

    return { heads, parent };
};

export interface MapModelOptions {
    mode: PredefinedMapMode;
    groupAirports: boolean;
    /** Route types drawn on the scratch map (it has none unless asked). */
    scratchRoutes?: ('flight' | 'land' | 'sea')[];
    /** Granular switches active in Land & Sea mode (default: road, rail, sea). */
    landSeaModes?: ('road' | 'rail' | 'sea')[];
    /** Use recorded tracks when available (default true; false shows calculated/great-circle paths). */
    preferRecordedTracks?: boolean;
    today?: string;
}

const sourceEntityOf = (tripId: string): 'trip' | 'flight' | 'roadtrip' => {
    if (tripId.startsWith('independent-flight-')) return 'flight';
    if (tripId.startsWith('independent-road-trip-')) return 'roadtrip';
    return 'trip';
};

export const buildMapModel = (
    trips: Trip[],
    { mode, groupAirports, scratchRoutes = [], landSeaModes, preferRecordedTracks = true, today = new Date().toISOString().split('T')[0] }: MapModelOptions
): MapModel => {
    const activeLandSea = Array.isArray(landSeaModes) ? new Set(landSeaModes) : null;
    const legs: MapLeg[] = [];
    const seenIds = new Set<string>();
    const placeRegistry = new Map<string, Array<{ id: string; coords: LngLat }>>();

    let eligibleLegsCount = 0;
    let missingGeometryCount = 0;
    const missingGeometryByMode = { flight: 0, land_sea: 0 };
    let unknownDistanceCount = 0;

    // A leg end is drawn only with real coordinates (never a missing value defaulted to 0, 0), and an exact
    // offline match for its flight IATA/label wins over a stored point that disagrees with it.
    const looked = new Map<string, { lat: number; lng: number } | undefined>();
    const lookup = (name: string) => {
        if (!looked.has(name)) looked.set(name, getCoordinatesSync(name));
        return looked.get(name);
    };

    trips.forEach(trip => {
        (trip.transports || []).forEach((t, i) => {
            const legMode = legModeOf(t.mode);
            if (!legMode) return;
            const status = legStatusOf(trip, t, today);
            if (!status) return;
            if (mode === 'none') return;
            if (mode === 'scratch' && !scratchRoutes.includes(legMode === 'flight' ? 'flight' : legMode === 'sea' ? 'sea' : 'land')) return;
            if (mode === 'flights' && legMode !== 'flight') return;
            if (mode === 'land_sea') {
                if (legMode === 'flight') return;
                if (activeLandSea && !activeLandSea.has(legMode)) return;
            }
            if (!t.origin || !t.destination) return;

            // Only dedupe when two linked sources share the same explicit database transport ID.
            if (t.id) {
                if (seenIds.has(t.id)) return;
                seenIds.add(t.id);
            }

            eligibleLegsCount += 1;

            const isFlight = legMode === 'flight';
            const from = isFlight
                ? resolveLegEnd(t.origin, t.originLat, t.originLng, lookup)
                : resolveNonFlightLegEnd(t.origin, t.originLat, t.originLng, lookup);
            const to = isFlight
                ? resolveLegEnd(t.destination, t.destLat, t.destLng, lookup)
                : resolveNonFlightLegEnd(t.destination, t.destLat, t.destLng, lookup);

            if (!from || !to) {
                missingGeometryCount += 1;
                if (isFlight) missingGeometryByMode.flight += 1;
                else missingGeometryByMode.land_sea += 1;
                return;
            }

            const oId = canonicalPlaceKey(t.origin, from, isFlight, placeRegistry);
            const dId = canonicalPlaceKey(t.destination, to, isFlight, placeRegistry);
            const corridorId = oId < dId ? `${oId}<->${dId}` : `${dId}<->${oId}`;
            const rawTrack = validTrackOf(t.track);
            const trackUnverified = Boolean(t.trackMetadata && (t.trackMetadata.source === 'unverified' || t.trackMetadata.coverageRatio <= 0));
            // This map's recorded path is a single line. Use its estimate for disconnected observations.
            const hasTrackGaps = (t.trackMetadata?.segmentCount ?? 0) > 1
                || Boolean(t.trackTelemetry?.length && readFlightTrack(t).length !== 1);
            const trackAllowed = preferRecordedTracks && !trackUnverified && !hasTrackGaps;
            const track = trackAllowed ? rawTrack : undefined;
            const wpSig = waypointsSignature(t.waypoints);
            const isPartialTrack = Boolean(
                track &&
                track.length >= 2 &&
                (t.trackMetadata?.isPartial ||
                    calculateDistance(track[0][1], track[0][0], from[1], from[0]) > 50 ||
                    calculateDistance(track[track.length - 1][1], track[track.length - 1][0], to[1], to[0]) > 50)
            );
            const trackPointCount = rawTrack?.length ?? 0;
            const geometryProvenance: GeometryProvenance = track
                ? 'recorded'
                : legMode === 'flight'
                    ? 'geodesic'
                    : 'calculated';

            const hasExplicitDistance = typeof t.distance === 'number' && Number.isFinite(t.distance) && t.distance > 0;
            const hasFullTrackDistance =
                !hasExplicitDistance && !hasTrackGaps &&
                t.trackMetadata &&
                !t.trackMetadata.isPartial &&
                t.trackMetadata.coverageRatio >= 0.85 &&
                typeof t.trackMetadata.actualDistanceKm === 'number' &&
                Number.isFinite(t.trackMetadata.actualDistanceKm) &&
                t.trackMetadata.actualDistanceKm > 0;
            const hasRecordedDistance = hasExplicitDistance || hasFullTrackDistance;
            const estimatedDist = calculateDistance(from[1], from[0], to[1], to[0]);
            const distanceKm = hasExplicitDistance
                ? t.distance!
                : hasFullTrackDistance
                    ? t.trackMetadata!.actualDistanceKm!
                    : estimatedDist;
            const distanceKnown = hasRecordedDistance || Number.isFinite(estimatedDist);
            if (!hasRecordedDistance && estimatedDist <= 0) {
                unknownDistanceCount += 1;
            }
            const distanceProvenance: DistanceProvenance = hasRecordedDistance
                ? 'recorded'
                : Number.isFinite(estimatedDist) && estimatedDist > 0
                    ? 'estimated'
                    : 'unknown';

            const srcEntity = sourceEntityOf(trip.id);
            const srcId = srcEntity === 'trip' ? trip.id : (t.id || trip.id);

            legs.push({
                key: `${trip.id}:${t.id || i}`,
                legId: t.id,
                tripId: trip.id,
                tripName: trip.name,
                sourceEntity: srcEntity,
                sourceId: srcId,
                status,
                mode: legMode,
                rawMode: t.mode || 'Flight',
                origin: oId,
                destination: dId,
                originLabel: formatProperLocationName(t.origin),
                destinationLabel: formatProperLocationName(t.destination),
                from,
                to,
                physicalFrom: from,
                physicalTo: to,
                date: t.departureDate,
                arrivalDate: t.arrivalDate,
                provider: t.provider,
                identifier: t.identifier,
                corridorId,
                waypoints: t.waypoints,
                waypointsKey: wpSig,
                track,
                isPartialTrack,
                trackPointCount,
                distanceKm,
                distanceKnown,
                distanceProvenance,
                geometryProvenance,
                isLayover: Boolean(t.isLayover),
                passengers: t.passengers,
            });
        });
    });

    // Endpoints: airports for flights, places for land and sea (always keyed by canonical ID).
    const airports = new Map<string, MapPlace>();
    const places = new Map<string, MapPlace>();
    const bump = (map: Map<string, MapPlace>, id: string, displayLabel: string | undefined, coords: LngLat, kind: MapPlace['kind']) => {
        const existing = map.get(id);
        if (existing) existing.count += 1;
        else {
            const cleanName = placeNameFromKey(id);
            map.set(id, {
                id,
                label: displayLabel || formatProperLocationName(cleanName),
                coords,
                count: 1,
                kind,
            });
        }
    };
    legs.forEach(l => {
        const target = l.mode === 'flight' ? airports : places;
        const kind = l.mode === 'flight' ? 'airport' : 'place';
        bump(target, l.origin, l.originLabel, l.physicalFrom ?? l.from, kind);
        bump(target, l.destination, l.destinationLabel, l.physicalTo ?? l.to, kind);
    });

    let airportList = Array.from(airports.values());
    if (groupAirports && airportList.length > 1) {
        const { heads, parent } = clusterAirports(airports, 60);
        airportList = heads;
        legs.forEach(l => {
            if (l.mode !== 'flight') return;
            const po = parent.get(l.origin);
            const pd = parent.get(l.destination);
            // Snap visual endpoints only; physicalFrom/physicalTo & origin/destination stay immutable.
            if (po) l.from = po.coords;
            if (pd) l.to = pd.coords;
        });
    }

    // Routes: one corridor per canonical endpoint pair + mode, preserving distinct path variants.
    const routes = new Map<string, MapRoute>();
    const routeTrips = new Map<string, Set<string>>();
    const routeVariants = new Map<string, Map<string, RoutePathVariant>>();

    legs.forEach(l => {
        const id = `${l.mode}:${l.corridorId}`;
        const variantSig = l.track
            ? `track:${l.key}`
            : `wp:${l.origin}->${l.destination}:${l.waypointsKey || 'direct'}`;

        let r = routes.get(id);
        if (r) {
            r.count += 1;
            r.legs.push(l);
            r.totalDistanceKm = (r.totalDistanceKm ?? r.distanceKm) + l.distanceKm;
            if (STATUS_RANK[l.status] > STATUS_RANK[r.status]) r.status = l.status;
            if (l.origin === r.origin && l.destination === r.destination) {
                r.directions!.forward += 1;
            } else {
                r.directions!.reverse += 1;
            }
            if (l.geometryProvenance === 'recorded') {
                r.geometryProvenance = 'recorded';
                if (l.isPartialTrack) r.isPartialTrack = true;
            }
            routeTrips.get(id)!.add(l.tripId);
        } else {
            r = {
                id,
                corridorId: l.corridorId,
                mode: l.mode,
                rawMode: l.rawMode,
                from: l.from,
                to: l.to,
                origin: l.origin,
                destination: l.destination,
                originLabel: l.originLabel,
                destinationLabel: l.destinationLabel,
                count: 1,
                distinctTripCount: 1,
                status: l.status,
                legs: [l],
                waypoints: l.waypoints,
                representativeDistanceKm: l.distanceKm,
                totalDistanceKm: l.distanceKm,
                distanceKm: l.distanceKm,
                directions: { forward: 1, reverse: 0 },
                geometryProvenance: l.geometryProvenance,
                isPartialTrack: l.isPartialTrack,
            };
            routes.set(id, r);
            routeTrips.set(id, new Set([l.tripId]));
            routeVariants.set(id, new Map());
        }

        const vMap = routeVariants.get(id)!;
        const existingVar = vMap.get(variantSig);
        if (existingVar) {
            existingVar.count += 1;
            existingVar.legKeys.push(l.key);
        } else {
            vMap.set(variantSig, {
                id: `${id}#v${vMap.size}`,
                waypoints: l.waypoints,
                track: l.track,
                from: l.from,
                to: l.to,
                legKeys: [l.key],
                count: 1,
                distanceKm: l.distanceKm,
                geometryProvenance: l.geometryProvenance ?? 'geodesic',
                isPartialTrack: l.isPartialTrack,
                trackPointCount: l.trackPointCount,
            });
        }
    });

    routes.forEach((r, id) => {
        r.distinctTripCount = routeTrips.get(id)?.size ?? 1;
        r.pathVariants = Array.from(routeVariants.get(id)?.values() ?? []);
        r.totalDistanceKm = Math.round(r.totalDistanceKm ?? r.distanceKm);
    });

    const pts: LngLat[] = legs.flatMap(l => [
        l.from,
        l.to,
        ...collectWaypointPoints(l.waypoints),
        ...sampleTrackPoints(l.track),
    ]);
    const bounds = computeShortestBounds(pts);

    return {
        legs,
        routes: Array.from(routes.values()),
        airports: airportList,
        places: Array.from(places.values()),
        bounds,
        totals: {
            routes: legs.length,
            distanceKm: Math.round(legs.reduce((s, l) => s + (l.distanceKm || 0), 0)),
        },
        eligibleLegsCount,
        missingGeometryCount,
        missingGeometryByMode,
        unknownDistanceCount,
    };
};
