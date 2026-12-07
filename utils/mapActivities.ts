import type { SportActivityMapItem } from '../types';
import { mapPaths } from './activityMap';
import { sportGroup } from './activityStats';
import { isoDay, rangesOverlap } from './mapFilters';

/**
 * Authorized activity overlay filtering and GeoJSON projection (INT-05).
 * Summarizes as points at world/regional scales and draws simplified recorded tracks zoomed in.
 * Never asserts unrecorded areas are unexplored or fabricates coordinates for trackless activities.
 */

export type ActivityOverlaySport = 'hike' | 'bike' | 'run' | 'other';

export const activityOverlayBucket = (sport: string): ActivityOverlaySport => {
    const group = sportGroup(sport);
    if (group === 'hike' || group === 'run') return group;
    if (group === 'ride') return 'bike';
    return 'other';
};

export interface ActivityFilterOptions {
    sports?: ActivityOverlaySport[];
    year?: string;
    dateFrom?: string;
    dateTo?: string;
    cutoffDate?: string;
    startDate?: string;
}

export const filterActivitiesForMap = (
    items: SportActivityMapItem[],
    options: ActivityFilterOptions = {},
): SportActivityMapItem[] => {
    const allowedSports = options.sports?.length ? new Set(options.sports) : null;
    const year = options.year && options.year !== 'all' ? options.year : '';

    return (items || []).filter(item => {
        if (allowedSports && !allowedSports.has(activityOverlayBucket(item.sport))) {
            return false;
        }
        const day = isoDay(item.startTime);
        if (year && (!day || day.slice(0, 4) !== year)) return false;
        if ((options.dateFrom || options.dateTo) && (!day || !rangesOverlap(day, day, isoDay(options.dateFrom), isoDay(options.dateTo)))) {
            return false;
        }
        if (options.cutoffDate && (!day || day > isoDay(options.cutoffDate))) {
            return false;
        }
        if (options.startDate && (!day || day < isoDay(options.startDate))) {
            return false;
        }
        return true;
    });
};

export const activityAnchorCoord = (
    item: SportActivityMapItem,
    pathCoords?: [number, number][],
): [number, number] | null => {
    if (pathCoords && pathCoords.length > 0) {
        return pathCoords[Math.floor(pathCoords.length / 2)];
    }
    if (Array.isArray(item.bbox) && item.bbox.length === 4) {
        const [w, s, e, n] = item.bbox;
        if ([w, s, e, n].every(Number.isFinite)) {
            return [(w + e) / 2, (s + n) / 2];
        }
    }
    return null;
};

export const buildActivitiesGeoJSON = (
    items: SportActivityMapItem[],
): { points: GeoJSON.FeatureCollection; lines: GeoJSON.FeatureCollection } => {
    const decoded = new Map(mapPaths(items).map(p => [p.id, p.path] as const));
    const pointFeatures: GeoJSON.Feature[] = [];
    const lineFeatures: GeoJSON.Feature[] = [];

    for (const item of items || []) {
        const path = decoded.get(item.id);
        const bucket = activityOverlayBucket(item.sport);
        const label = item.name?.trim() || item.sport;
        if (path && path.length >= 2) {
            lineFeatures.push({
                type: 'Feature',
                id: item.id,
                properties: { id: item.id, label, sport: item.sport, bucket },
                geometry: { type: 'LineString', coordinates: path },
            });
        }
        const anchor = activityAnchorCoord(item, path);
        if (anchor) {
            pointFeatures.push({
                type: 'Feature',
                id: item.id,
                properties: { id: item.id, label, sport: item.sport, bucket },
                geometry: { type: 'Point', coordinates: anchor },
            });
        }
    }

    return {
        points: { type: 'FeatureCollection', features: pointFeatures },
        lines: { type: 'FeatureCollection', features: lineFeatures },
    };
};
