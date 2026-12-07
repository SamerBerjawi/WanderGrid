/**
 * Hike, Bike, Run (D-09): what the activity map draws, as pure functions. Routes come from the light copies
 * (`?fields=map`), explored hexes from the cells the page already has.
 */
import { cellsToMultiPolygon } from 'h3-js';
import type { SportActivityMapItem } from '../types';
import { decodePolyline } from './activityTrack';
import { sportGroup, type SportGroup } from './activityStats';

export interface MapPath {
    id: string;
    group: SportGroup;
    /** [lng, lat] pairs, the order deck.gl wants. */
    path: [number, number][];
}

/** The routes of the given activities (in their order), skipping those without one. */
export const mapPaths = (items: Pick<SportActivityMapItem, 'id' | 'sport' | 'mapTrack'>[]): MapPath[] => {
    const out: MapPath[] = [];
    for (const a of items) {
        if (!a.mapTrack) continue;
        const coords = decodePolyline(a.mapTrack);
        if (coords.length < 2) continue;
        out.push({ id: a.id, group: sportGroup(a.sport), path: coords.map(([lat, lon]) => [lon, lat]) });
    }
    return out;
};

/** [[west, south], [east, north]] around every route, or null when there is none. */
export const pathsBounds = (paths: MapPath[]): [[number, number], [number, number]] | null => {
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const p of paths) for (const [lon, lat] of p.path) {
        if (lon < w) w = lon;
        if (lon > e) e = lon;
        if (lat < s) s = lat;
        if (lat > n) n = lat;
    }
    return Number.isFinite(w) ? [[w, s], [e, n]] : null;
};

/** Every distinct hex the activities passed through. */
export const exploredCells = (items: { cells?: string[] }[]): string[] => {
    const all = new Set<string>();
    for (const a of items) for (const c of a.cells || []) all.add(c);
    return [...all];
};

/**
 * The explored area as one GeoJSON MultiPolygon: neighbouring hexes merge, so the map draws a few outlines
 * instead of thousands of hexagons. Holes (unexplored pockets) are kept.
 */
export const exploredGeoJson = (cells: string[]): GeoJSON.FeatureCollection => ({
    type: 'FeatureCollection',
    features: cells.length ? [{ type: 'Feature', properties: {}, geometry: { type: 'MultiPolygon', coordinates: cellsToMultiPolygon(cells, true) } }] : [],
});

/** Basemaps the activity map offers: the member's own default, then the common ones of the main map. */
export const ACTIVITY_BASEMAPS = [
    { id: 'default', label: 'Default' },
    { id: 'liberty', label: 'Streets' },
    { id: 'positron', label: 'Light' },
    { id: 'dark', label: 'Dark' },
    { id: 'satellite', label: 'Satellite' },
    // Mapbox Standard in 3D (components/new/activities/ActivityCityMap.tsx); offered only with a Mapbox token.
    { id: 'city3d', label: '3D city' },
] as const;
export type ActivityBasemap = (typeof ACTIVITY_BASEMAPS)[number]['id'];
export const isActivityBasemap = (v: unknown): v is ActivityBasemap => ACTIVITY_BASEMAPS.some(b => b.id === v);
