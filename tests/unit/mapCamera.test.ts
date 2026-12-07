import { beforeEach, describe, expect, it } from 'vitest';
import {
    createCameraBookmark,
    deleteCameraBookmark,
    loadCameraBookmarks,
    loadSavedCamera,
    measurePolylineKm,
    saveCameraState,
    validateCameraState,
} from '../../utils/mapCamera';

describe('mapCamera (UX-06)', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('validates camera bounds and rejects NaN or out-of-range states', () => {
        expect(validateCameraState({ center: [13.4, 52.5], zoom: 5, bearing: 15, pitch: 20, projection: 'flat' })).toEqual({
            center: [13.4, 52.5],
            zoom: 5,
            bearing: 15,
            pitch: 20,
            projection: 'flat',
        });
        expect(validateCameraState({ center: [200, 10], zoom: 4, bearing: 0, pitch: 0 })).toBeNull();
        expect(validateCameraState({ center: [10, 95], zoom: 4, bearing: 0, pitch: 0 })).toBeNull();
        expect(validateCameraState({ center: [10, 10], zoom: NaN, bearing: 0, pitch: 0 })).toBeNull();
        expect(validateCameraState({ center: [10, 10], zoom: 4, bearing: 0, pitch: 120 })).toBeNull();
    });

    it('persists camera states scoped per user and per workspace mode', () => {
        saveCameraState('user-a', 'all', { center: [-0.45, 51.47], zoom: 6, bearing: 0, pitch: 0, projection: 'globe' });
        saveCameraState('user-a', 'flights', { center: [139.77, 35.55], zoom: 4, bearing: 10, pitch: 5, projection: 'flat' });
        saveCameraState('user-b', 'all', { center: [-73.78, 40.64], zoom: 7, bearing: 0, pitch: 0 });

        expect(loadSavedCamera('user-a', 'all')?.center).toEqual([-0.45, 51.47]);
        expect(loadSavedCamera('user-a', 'flights')?.center).toEqual([139.77, 35.55]);
        expect(loadSavedCamera('user-b', 'all')?.center).toEqual([-73.78, 40.64]);
        expect(loadSavedCamera('user-b', 'flights')).toBeNull();
    });

    it('manages named camera bookmarks per user', () => {
        const b1 = createCameraBookmark('user-a', 'Europe Hub', { center: [8.5, 47.4], zoom: 5.5, bearing: 0, pitch: 0 });
        const b2 = createCameraBookmark('user-a', 'Tokyo Bay', { center: [139.8, 35.6], zoom: 9, bearing: 12, pitch: 20 });
        createCameraBookmark('user-b', 'Private Spot', { center: [2.3, 48.8], zoom: 10, bearing: 0, pitch: 0 });

        expect(b1).not.toBeNull();
        expect(b2).not.toBeNull();
        expect(loadCameraBookmarks('user-a').map(b => b.name)).toEqual(['Tokyo Bay', 'Europe Hub']);
        expect(loadCameraBookmarks('user-b').map(b => b.name)).toEqual(['Private Spot']);

        deleteCameraBookmark('user-a', b1!.id);
        expect(loadCameraBookmarks('user-a').map(b => b.name)).toEqual(['Tokyo Bay']);
        expect(loadCameraBookmarks('user-b')).toHaveLength(1);
    });

    it('computes geodesic polyline distance accurately across multi-segment and antimeridian legs', () => {
        expect(measurePolylineKm([])).toEqual({ totalKm: 0, segmentsKm: [] });
        expect(measurePolylineKm([[-0.45, 51.47]])).toEqual({ totalKm: 0, segmentsKm: [] });

        // LHR -> CDG (~344 km) -> FCO (~1,100 km)
        const multi = measurePolylineKm([[-0.454, 51.47], [2.548, 49.01], [12.239, 41.8]]);
        expect(multi.segmentsKm).toHaveLength(2);
        expect(multi.segmentsKm[0]).toBeGreaterThan(330);
        expect(multi.segmentsKm[0]).toBeLessThan(360);
        expect(multi.totalKm).toBeCloseTo(multi.segmentsKm[0] + multi.segmentsKm[1], 5);

        // Pacific crossing across antimeridian (Tokyo -> Honolulu ~6,190 km, shortest geodesic not 300deg wrap)
        const pacific = measurePolylineKm([[139.77, 35.55], [-157.92, 21.32]]);
        expect(pacific.totalKm).toBeGreaterThan(6000);
        expect(pacific.totalKm).toBeLessThan(6500);
    });
});
