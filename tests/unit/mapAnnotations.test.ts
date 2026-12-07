import { beforeEach, describe, expect, it } from 'vitest';
import {
    annotationsToGeoJSON,
    computePolygonAreaKm2,
    createMapAnnotation,
    deleteMapAnnotation,
    loadMapAnnotations,
} from '../../utils/mapAnnotations';

describe('mapAnnotations (INF-05)', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('computes realistic spherical polygon areas on WGS84 and rejects <3 points', () => {
        expect(computePolygonAreaKm2([])).toBe(0);
        expect(computePolygonAreaKm2([[0, 0], [1, 0]])).toBe(0);

        // 1° × 1° patch at equator is ~111.195 km × ~111.195 km ≈ 12,364 km²
        const area = computePolygonAreaKm2([[0, 0], [1, 0], [1, 1], [0, 1]]);
        expect(area).toBeGreaterThan(12000);
        expect(area).toBeLessThan(12600);
    });

    it('validates WGS84 bounds, enforces per-user isolation, and emits GeoJSON collections', () => {
        const invalid = createMapAnnotation('u1', {
            name: 'Invalid Null Island / Out of range',
            kind: 'point',
            coordinates: [[200, 95]],
        });
        expect(invalid).toBeNull();

        const created = createMapAnnotation('u1', {
            name: 'Basecamp Ridge',
            kind: 'polygon',
            coordinates: [[11.8, 46.5], [11.9, 46.5], [11.9, 46.6]],
        });
        expect(created).not.toBeNull();
        expect(loadMapAnnotations('u1')).toHaveLength(1);
        expect(loadMapAnnotations('u2')).toHaveLength(0);

        const geo = annotationsToGeoJSON(loadMapAnnotations('u1'));
        expect(geo.polygons.features).toHaveLength(1);
        expect((geo.polygons.features[0].geometry as GeoJSON.Polygon).coordinates[0]).toHaveLength(4); // auto-closed ring

        deleteMapAnnotation('u1', created!.id);
        expect(loadMapAnnotations('u1')).toHaveLength(0);
    });
});
