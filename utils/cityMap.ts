/**
 * Hike, Bike, Run: the 3D city map (Mapbox Standard in Mapbox GL JS v3). Pure helpers: the Standard style
 * configuration per light, and the routes as GeoJSON. The stylised buildings, trees and street detail of the
 * Traquets build come later as a custom layer; this map is Mapbox Standard with the activities on top.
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
