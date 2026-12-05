// Hike, Bike, Run (D-09): what the activity map draws. Every route here is made up (in the ocean off 0,0).
import { describe, expect, it } from 'vitest';
import { latLngToCell, gridDisk } from 'h3-js';
import { exploredCells, exploredGeoJson, isActivityBasemap, mapPaths, pathsBounds } from '../../utils/activityMap';
import { encodePolyline, mapTrackOf, MAP_TRACK_CHARS, decodePolyline } from '../../utils/activityTrack';

const line = (lat0: number, lon0: number, n = 3) => encodePolyline(Array.from({ length: n }, (_, i) => [lat0 + i * 0.01, lon0 + i * 0.02] as [number, number]));

describe('activityMap', () => {
    it('turns light tracks into [lng, lat] paths grouped by sport, skipping missing ones', () => {
        const paths = mapPaths([
            { id: 'a', sport: 'Ride', mapTrack: line(0.1, 0.2) },
            { id: 'b', sport: 'Run' },
            { id: 'c', sport: 'Hike', mapTrack: encodePolyline([[0.5, 0.5]]) },
            { id: 'd', sport: 'Kitesurf', mapTrack: line(-0.3, -0.4, 2) },
        ]);
        expect(paths.map(p => [p.id, p.group])).toEqual([['a', 'ride'], ['d', 'other']]);
        expect(paths[0].path[0]).toEqual([0.2, 0.1]);
        expect(paths[0].path[2]).toEqual([0.24, 0.12]);
    });

    it('bounds every route', () => {
        expect(pathsBounds(mapPaths([{ id: 'a', sport: 'Run', mapTrack: line(0.1, 0.2) }, { id: 'b', sport: 'Run', mapTrack: line(-0.3, -0.4, 2) }])))
            .toEqual([[-0.4, -0.3], [0.24, 0.12]]);
        expect(pathsBounds([])).toBeNull();
    });

    it('unions explored hexes', () => {
        expect(exploredCells([{ cells: ['x', 'y'] }, {}, { cells: ['y', 'z'] }]).sort()).toEqual(['x', 'y', 'z']);
    });

    it('merges neighbouring hexes into one outline', () => {
        const ring = gridDisk(latLngToCell(0.1, 0.1, 10), 1);
        const fc = exploredGeoJson(ring);
        expect(fc.features).toHaveLength(1);
        const geom = fc.features[0].geometry as GeoJSON.MultiPolygon;
        expect(geom.coordinates).toHaveLength(1);
        // Seven hexes, one outer ring of 18 edges (closed, so 19 points), [lng, lat] order.
        expect(geom.coordinates[0][0]).toHaveLength(19);
        expect(Math.abs(geom.coordinates[0][0][0][0] - 0.1)).toBeLessThan(0.01);
        expect(exploredGeoJson([]).features).toEqual([]);
    });

    it('knows its basemaps', () => {
        expect(isActivityBasemap('satellite')).toBe(true);
        expect(isActivityBasemap('city3d')).toBe(true);
        expect(isActivityBasemap('3d')).toBe(false);
    });

    it('simplifies a stored track like the server does', () => {
        const dense = encodePolyline(Array.from({ length: 6000 }, (_, i) => [i * 0.00005, (i % 2) * 0.0004 + Math.sin(i / 300) * 0.01] as [number, number]));
        const light = mapTrackOf(dense)!;
        expect(light.length).toBeLessThanOrEqual(MAP_TRACK_CHARS);
        expect(decodePolyline(light)[0]).toEqual([0, 0]);
        expect(mapTrackOf(undefined)).toBeUndefined();
        expect(mapTrackOf(encodePolyline([[1, 1]]))).toBeUndefined();
    });
});
