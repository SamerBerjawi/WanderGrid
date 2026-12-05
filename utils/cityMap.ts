/**
 * Hike, Bike, Run: the 3D city map (Mapbox Standard in Mapbox GL JS v3). Pure helpers: the Standard style
 * configuration per light, and the routes as GeoJSON. The stylised buildings, trees and street detail of the
 * Traquets build come later as a custom layer; this map is Mapbox Standard with the activities on top.
 */
import { cellToBoundary, cellToParent } from 'h3-js';
import type { MapPath } from './activityMap';

export const LIGHT_PRESETS = [
    { id: 'day', label: 'Day' },
    { id: 'dawn', label: 'Dawn' },
    { id: 'dusk', label: 'Dusk' },
    { id: 'night', label: 'Night' },
] as const;
export type LightPreset = (typeof LIGHT_PRESETS)[number]['id'];
export const isLightPreset = (v: unknown): v is LightPreset => LIGHT_PRESETS.some(p => p.id === v);

/** The Standard style's `basemap` configuration: 3D buildings, facades and landmark models, in the chosen light. */
export const standardConfig = (lightPreset: LightPreset) => ({
    lightPreset,
    show3dObjects: true,
    show3dBuildings: true,
    show3dFacades: true,
    show3dLandmarks: true,
    show3dTrees: true,
    showPointOfInterestLabels: true,
    showTransitLabels: false,
});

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

/** H3 resolution of the "neighbourhood" the 3D city map opens on: about 36 km², a few kilometres across. */
const FOCUS_RES = 6;

/**
 * Where the 3D city map opens: the bounds of the explored hexes in the neighbourhood with the most of them (usually
 * where the member lives). Framing every route instead would zoom out to a whole country or continent, where a
 * tilted 3D map shows only haze. Null without cells.
 */
export const cityFocus = (cells: string[]): [[number, number], [number, number]] | null => {
    if (cells.length === 0) return null;
    const groups = new Map<string, string[]>();
    for (const c of cells) {
        let parent: string;
        try { parent = cellToParent(c, FOCUS_RES); } catch { continue; }
        const g = groups.get(parent);
        if (g) g.push(c); else groups.set(parent, [c]);
    }
    let best: string[] | undefined;
    for (const g of groups.values()) if (!best || g.length > best.length) best = g;
    if (!best) return null;
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const c of best) for (const [lat, lng] of cellToBoundary(c)) {
        if (lng < w) w = lng;
        if (lng > e) e = lng;
        if (lat < s) s = lat;
        if (lat > n) n = lat;
    }
    return [[w, s], [e, n]];
};

/** The 3D city map is for streets and buildings: it never opens further out than this. */
export const CITY_MIN_ZOOM = 12.5;
