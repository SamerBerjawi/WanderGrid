import type { LegMode, MapRoute } from '../components/new/map/mapModel';
import { placeNameFromKey } from './mapPoints';

/**
 * Links that open the New map focused on something (MAP-03). Other pages use
 * these instead of building query strings. MapNew is the page at /map.
 *
 *   ?from=JFK&to=CDG[&mode=flight]  unambiguous route selection (either direction)
 *   ?routeId=<id>                   canonical route ID
 *   ?route=JFK-CDG                  legacy route format (still supported)
 *   ?trip=<tripId>                  frame the trip and emphasise its routes
 *   ?focus=lat,lng[,zoom]           fly to a validated coordinate
 */
export const MAP_PATH = '/map';

const VALID_MODES: ReadonlySet<string> = new Set(['flight', 'rail', 'road', 'sea']);

export interface MapLinkOptions {
    /** Origin and destination as stored on the transport (IATA code or place name). */
    route?: [string, string];
    mode?: LegMode;
    routeId?: string;
    tripId?: string;
    flightId?: string;
    airport?: string;
    focus?: { lat: number; lng: number; zoom?: number };
}

export const mapLink = ({ route, mode, routeId, tripId, flightId, airport, focus }: MapLinkOptions = {}): string => {
    const params = new URLSearchParams();
    if (routeId) {
        params.set('routeId', routeId);
    } else if (route) {
        params.set('from', route[0].trim().toUpperCase());
        params.set('to', route[1].trim().toUpperCase());
        if (mode) params.set('mode', mode);
    }
    if (tripId) params.set('trip', tripId);
    if (flightId) params.set('flightId', flightId);
    if (airport) params.set('airport', airport.trim().toUpperCase());
    if (focus && Number.isFinite(focus.lat) && Number.isFinite(focus.lng) && Math.abs(focus.lat) <= 90 && Math.abs(focus.lng) <= 180) {
        const parts: string[] = [
            Number(focus.lat).toFixed(4).replace(/\.?0+$/, ''),
            Number(focus.lng).toFixed(4).replace(/\.?0+$/, ''),
        ];
        if (focus.zoom !== undefined && Number.isFinite(focus.zoom)) {
            const clampedZoom = Math.max(0, Math.min(22, focus.zoom));
            parts.push(Number(clampedZoom).toFixed(2).replace(/\.?0+$/, ''));
        }
        params.set('focus', parts.join(','));
    }
    const query = params.toString();
    return query ? `${MAP_PATH}?${query}` : MAP_PATH;
};

export interface MapLinkTarget {
    route?: [string, string];
    rawRoute?: string;
    mode?: LegMode;
    routeId?: string;
    tripId?: string;
    flightId?: string;
    airport?: string;
    focus?: { lat: number; lng: number; zoom?: number };
    malformedFocus?: boolean;
}

/** Reads a map link's target from a query string (the inverse of `mapLink`). */
export const readMapLink = (search: string): MapLinkTarget => {
    const params = new URLSearchParams(search);
    const out: MapLinkTarget = {};

    const routeId = params.get('routeId')?.trim();
    if (routeId) out.routeId = routeId;

    const from = params.get('from')?.trim();
    const to = params.get('to')?.trim();
    const rawMode = params.get('mode')?.trim().toLowerCase();
    if (rawMode && VALID_MODES.has(rawMode)) out.mode = rawMode as LegMode;

    if (from && to) {
        out.route = [from, to];
    } else {
        const route = params.get('route')?.trim();
        if (route) {
            out.rawRoute = route;
            const parts = route.split('-');
            if (parts.length >= 2) {
                const mid = Math.floor(parts.length / 2);
                const a = parts.slice(0, mid).join('-').trim();
                const b = parts.slice(mid).join('-').trim();
                if (a && b) out.route = [a, b];
            }
        }
    }

    const trip = params.get('trip')?.trim();
    if (trip) out.tripId = trip;

    const flightId = params.get('flightId')?.trim();
    if (flightId) out.flightId = flightId;

    const airport = params.get('airport')?.trim().toUpperCase();
    if (airport) out.airport = airport;

    const focus = params.get('focus')?.trim();
    if (focus) {
        const tokens = focus.split(',');
        const lat = Number(tokens[0]);
        const lng = Number(tokens[1]);
        const rawZoom = tokens[2] !== undefined ? Number(tokens[2]) : undefined;
        const validCoords =
            tokens.length >= 2 &&
            tokens.length <= 3 &&
            tokens[0].trim() !== '' &&
            tokens[1].trim() !== '' &&
            Number.isFinite(lat) &&
            Number.isFinite(lng) &&
            Math.abs(lat) <= 90 &&
            Math.abs(lng) <= 180;
        const validZoom = rawZoom === undefined || (Number.isFinite(rawZoom) && rawZoom >= 0 && rawZoom <= 22);
        if (validCoords && validZoom) {
            out.focus = { lat, lng, zoom: rawZoom };
        } else {
            out.malformedFocus = true;
        }
    }

    return out;
};

export interface LinkResolution {
    status: 'visible' | 'hidden_by_filters' | 'not_found';
    route?: MapRoute;
    tripRouteIds?: string[];
}

const routeMatchesEndpoints = (r: MapRoute, a: string, b: string): boolean => {
    const o = placeNameFromKey(r.origin).toUpperCase();
    const d = placeNameFromKey(r.destination).toUpperCase();
    return (o === a && d === b) || (o === b && d === a);
};

const findRouteInList = (routes: MapRoute[], target: MapLinkTarget): MapRoute | undefined => {
    if (target.routeId) {
        const byId = routes.find(r => r.id === target.routeId);
        if (byId) return byId;
    }

    const candidates: [string, string][] = [];
    if (target.route) {
        candidates.push([target.route[0].trim().toUpperCase(), target.route[1].trim().toUpperCase()]);
    }
    if (target.rawRoute) {
        const raw = target.rawRoute.toUpperCase();
        for (let i = 1; i < raw.length - 1; i++) {
            if (raw[i] === '-') {
                const a = raw.slice(0, i).trim();
                const b = raw.slice(i + 1).trim();
                if (a && b) candidates.push([a, b]);
            }
        }
    }

    for (const [a, b] of candidates) {
        if (target.mode) {
            const exact = routes.find(r => r.mode === target.mode && routeMatchesEndpoints(r, a, b));
            if (exact) return exact;
        }
        const anyMode = routes.find(r => routeMatchesEndpoints(r, a, b));
        if (anyMode) return anyMode;
    }

    return undefined;
};

/**
 * Resolve a deep link against filtered routes first, then against unfiltered authorized routes
 * so links to upcoming or filtered-out targets are never silently dropped (MAP-03).
 */
export const resolveMapLinkTarget = (
    target: MapLinkTarget,
    filteredRoutes: MapRoute[],
    unfilteredRoutes: MapRoute[],
): LinkResolution => {
    if (target.routeId || target.route || target.rawRoute) {
        const inFiltered = findRouteInList(filteredRoutes, target);
        if (inFiltered) return { status: 'visible', route: inFiltered };
        const inUnfiltered = findRouteInList(unfilteredRoutes, target);
        if (inUnfiltered) return { status: 'hidden_by_filters', route: inUnfiltered };
        return { status: 'not_found' };
    }

    if (target.flightId) {
        const inFiltered = filteredRoutes.find(r => r.legs.some(l => l.legId === target.flightId));
        if (inFiltered) return { status: 'visible', route: inFiltered };
        const inUnfiltered = unfilteredRoutes.find(r => r.legs.some(l => l.legId === target.flightId));
        if (inUnfiltered) return { status: 'hidden_by_filters', route: inUnfiltered };
        return { status: 'not_found' };
    }

    if (target.tripId) {
        const inFiltered = filteredRoutes.filter(r => r.legs.some(l => l.tripId === target.tripId));
        if (inFiltered.length) return { status: 'visible', tripRouteIds: inFiltered.map(r => r.id) };
        const inUnfiltered = unfilteredRoutes.filter(r => r.legs.some(l => l.tripId === target.tripId));
        if (inUnfiltered.length) return { status: 'hidden_by_filters', tripRouteIds: inUnfiltered.map(r => r.id) };
        return { status: 'not_found' };
    }

    if (target.airport) {
        const code = target.airport.toUpperCase();
        const matchesAirport = (r: MapRoute) =>
            r.origin.toUpperCase() === code ||
            r.destination.toUpperCase() === code ||
            placeNameFromKey(r.origin).toUpperCase() === code ||
            placeNameFromKey(r.destination).toUpperCase() === code;
        const inFiltered = filteredRoutes.filter(matchesAirport);
        if (inFiltered.length) return { status: 'visible', tripRouteIds: inFiltered.map(r => r.id) };
        const inUnfiltered = unfilteredRoutes.filter(matchesAirport);
        if (inUnfiltered.length) return { status: 'hidden_by_filters', tripRouteIds: inUnfiltered.map(r => r.id) };
        return { status: 'not_found' };
    }

    return { status: 'not_found' };
};
