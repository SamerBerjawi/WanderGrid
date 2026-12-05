/**
 * Hike, Bike, Run: the 3D city map (Mapbox Standard in Mapbox GL JS v3). Pure helpers: the Standard style
 * configuration per light, the routes as GeoJSON and the messages between the page and the map's frame. No H3 or
 * map-library imports here: the frame (city-map.html) imports this file and must stay apart from MapLibre's chunk.
 * The stylised buildings, trees and street detail of the Traquets build come later as a custom layer.
 */
import type { MapPath } from './activityMap';

export const LIGHT_PRESETS = [
    { id: 'day', label: 'Day' },
    { id: 'dawn', label: 'Dawn' },
    { id: 'dusk', label: 'Dusk' },
    { id: 'night', label: 'Night' },
] as const;
export type LightPreset = (typeof LIGHT_PRESETS)[number]['id'];
export const isLightPreset = (v: unknown): v is LightPreset => LIGHT_PRESETS.some(p => p.id === v);

/**
 * The Standard style's `basemap` configuration: 3D buildings, facades and landmark models, in the chosen light.
 * Inside one of our city areas (`covered`) Mapbox's ordinary buildings, facades and trees make way for ours; its
 * landmark models stay.
 */
export const standardConfig = (lightPreset: LightPreset, covered = false) => ({
    lightPreset,
    show3dObjects: true,
    show3dBuildings: !covered,
    show3dFacades: !covered,
    show3dLandmarks: true,
    show3dTrees: !covered,
    showPointOfInterestLabels: true,
    showTransitLabels: false,
});

/** A city area as GET /api/map/areas lists it: centre [lat, lon] and bounds [xmin, xmax, zmin, zmax] in metres. */
export interface CityArea {
    id: string;
    label: string;
    origin: [number, number];
    bounds: [number, number, number, number];
}

/** Routes as GeoJSON lines with their id and sport group, for line layers. */
export const routesGeoJson = (paths: MapPath[]): GeoJSON.FeatureCollection<GeoJSON.LineString, { id: string; group: string }> => ({
    type: 'FeatureCollection',
    features: paths.map(p => ({ type: 'Feature', properties: { id: p.id, group: p.group }, geometry: { type: 'LineString', coordinates: p.path } })),
});

/** A Mapbox line-color expression: one colour per sport group. */
export const groupColorExpression = (colors: Record<string, string>, fallback: string): unknown[] =>
    ['match', ['get', 'group'], ...Object.entries(colors).flat(), fallback];

/** True when a Mapbox error says the token is missing, wrong or not allowed on this site. */
export const isTokenError = (e: unknown): boolean => {
    const err = (e as { error?: { status?: number; message?: string } })?.error;
    return err?.status === 401 || err?.status === 403 || /access token|invalid token|not authori[sz]ed|unauthori[sz]ed|forbidden/i.test(err?.message || '');
};

/** The 3D city map is for streets and buildings: it never opens further out than this. */
export const CITY_MIN_ZOOM = 12.5;

/* ------------------------------------------------------------------ frame messages */

/**
 * The 3D city map runs in its own same-origin frame (`city-map.html`): MapLibre (the flat map, in the page) and
 * Mapbox GL JS both register serialisable classes on shared built-ins such as `Object`, so in one window Mapbox's
 * worker messages fail ("qh[n].omit") and only part of the style draws. The page and the frame talk with these.
 */
export interface CityMapState {
    token: string;
    paths: MapPath[];
    explored: GeoJSON.FeatureCollection | null;
    bounds: [[number, number], [number, number]] | null;
    colors: Record<string, string>;
    exploredColor: string;
    lightPreset: LightPreset;
    selectedId: string | null;
}

/** A message without its `source` tag, per variant. */
export type Untagged<T> = T extends unknown ? Omit<T, 'source'> : never;

/** Page to frame. `init` creates the map; `update` changes it (a new token needs a new frame). */
export type CityMapCommand =
    | { source: 'hbr-city'; type: 'init'; state: CityMapState }
    | { source: 'hbr-city'; type: 'update'; state: Partial<Omit<CityMapState, 'token'>> };

/** Frame to page. */
export type CityMapEvent =
    | { source: 'hbr-city'; type: 'ready' }
    | { source: 'hbr-city'; type: 'select'; pick: { id: string; x: number; y: number } | null }
    | { source: 'hbr-city'; type: 'tokenError' }
    /** Our city areas: how many the server lists (null when the list could not be read) and the one in view. */
    | { source: 'hbr-city'; type: 'areas'; count: number | null; inside: string | null }
    | { source: 'hbr-city'; type: 'error'; message: string };

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;

/** The frame's command, or null for any other message. */
export const asCityMapCommand = (data: unknown): CityMapCommand | null => {
    if (!isObj(data) || data.source !== 'hbr-city' || !isObj(data.state)) return null;
    if (data.type === 'init') return typeof data.state.token === 'string' && isLightPreset(data.state.lightPreset) ? data as unknown as CityMapCommand : null;
    if (data.type === 'update') return data.state.lightPreset === undefined || isLightPreset(data.state.lightPreset) ? data as unknown as CityMapCommand : null;
    return null;
};

/** The page's event from the frame, or null for any other message. */
export const asCityMapEvent = (data: unknown): CityMapEvent | null => {
    if (!isObj(data) || data.source !== 'hbr-city') return null;
    switch (data.type) {
        case 'ready': case 'tokenError': return data as unknown as CityMapEvent;
        case 'error': return typeof data.message === 'string' ? data as unknown as CityMapEvent : null;
        case 'areas': return (data.count === null || typeof data.count === 'number') && (data.inside === null || typeof data.inside === 'string') ? data as unknown as CityMapEvent : null;
        case 'select': {
            const p = data.pick;
            if (p === null) return data as unknown as CityMapEvent;
            return isObj(p) && typeof p.id === 'string' && typeof p.x === 'number' && typeof p.y === 'number' ? data as unknown as CityMapEvent : null;
        }
        default: return null;
    }
};
