import { describe, expect, it } from 'vitest';
import { clampLat, collectRoutePoints, computeShortestBounds, normalizeLng } from '../../utils/mapBounds';

describe('mapBounds (MAP-04)', () => {
    it('returns null for empty points and exact box for a single point', () => {
        expect(computeShortestBounds([])).toBeNull();
        expect(computeShortestBounds([[4.48, 50.9]])).toEqual([[4.48, 50.9], [4.48, 50.9]]);
    });

    it('frames 179E to 179W across the antimeridian with a 2 degree span', () => {
        const bounds = computeShortestBounds([
            [179, -16.8],
            [-179, -13.8],
        ]);
        expect(bounds).not.toBeNull();
        const [[west, south], [east, north]] = bounds!;
        expect(west).toBeCloseTo(179, 4);
        expect(east).toBeCloseTo(181, 4);
        expect(east - west).toBeCloseTo(2, 4);
        expect(south).toBeCloseTo(-16.8, 4);
        expect(north).toBeCloseTo(-13.8, 4);
    });

    it('frames Tokyo to Honolulu across the Pacific without spanning the globe', () => {
        const bounds = computeShortestBounds([
            [140.3864, 35.7647], // NRT
            [-157.9225, 21.3187], // HNL
        ]);
        expect(bounds).not.toBeNull();
        const [[west], [east]] = bounds!;
        expect(west).toBeCloseTo(140.3864, 4);
        expect(east).toBeCloseTo(202.0775, 4);
        expect(east - west).toBeLessThan(65);
    });

    it('frames standard Atlantic routes (JFK to CDG) normally without unwrapping', () => {
        const bounds = computeShortestBounds([
            [-73.7781, 40.6413],
            [2.5479, 49.0097],
        ]);
        expect(bounds).not.toBeNull();
        const [[west, south], [east, north]] = bounds!;
        expect(west).toBeCloseTo(-73.7781, 4);
        expect(east).toBeCloseTo(2.5479, 4);
        expect(south).toBeCloseTo(40.6413, 4);
        expect(north).toBeCloseTo(49.0097, 4);
    });

    it('handles near-global datasets deterministically and clamps polar latitudes', () => {
        const bounds = computeShortestBounds([
            [-150, -89],
            [-75, 0],
            [0, 10],
            [75, 20],
            [145, 89],
        ]);
        expect(bounds).toEqual([[-179, -85], [179, 85]]);
        expect(clampLat(90)).toBe(85);
        expect(clampLat(-90)).toBe(-85);
        expect(normalizeLng(365)).toBeCloseTo(5, 6);
        expect(normalizeLng(-185)).toBeCloseTo(175, 6);
    });

    it('collects route waypoints and tracks into geometry-aware bounds', () => {
        const pts = collectRoutePoints({
            from: [-122.4194, 37.7749],
            to: [-118.2437, 34.0522],
            waypoints: [{ coordinates: { lat: 36.2704, lng: -121.8081 } }],
            track: [[-122.4, 37.7], [-120.5, 36.0], [-118.24, 34.05]],
        });
        expect(pts.length).toBeGreaterThanOrEqual(6);
        const bounds = computeShortestBounds(pts);
        expect(bounds).not.toBeNull();
        expect(bounds![0][0]).toBeCloseTo(-122.4194, 4);
    });
});
