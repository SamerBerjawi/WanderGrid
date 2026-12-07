import { beforeEach, describe, expect, it } from 'vitest';
import { __resetCoordCacheForTest, getCoordCache } from '../../hooks/useExpeditionMapData';
import { isFiniteCoordinate, resolveNonFlightLegEnd } from '../../utils/mapPoints';

describe('mapLifecycle & account isolation (MAP-07, MAP-12)', () => {
    beforeEach(() => {
        localStorage.clear();
        __resetCoordCacheForTest();
    });

    it('isolates coordinate cache entries by active user ID when switching accounts', () => {
        const cacheUserA = getCoordCache('user-a');
        cacheUserA.set('PrivateHome', { lat: 48.8566, lng: 2.3522 });
        expect(getCoordCache('user-a').get('PrivateHome')).toEqual({ lat: 48.8566, lng: 2.3522 });

        const cacheUserB = getCoordCache('user-b');
        expect(cacheUserB.get('PrivateHome')).toBeUndefined();
    });

    it('accepts valid 0-degree Equator and Prime Meridian coordinates while rejecting (0, 0)', () => {
        expect(isFiniteCoordinate(0, -78.4558)).toBe(true);
        expect(isFiniteCoordinate(51.4769, 0)).toBe(true);
        expect(isFiniteCoordinate(0, 0)).toBe(false);
        expect(isFiniteCoordinate(null, 10)).toBe(false);
        expect(isFiniteCoordinate(undefined, undefined)).toBe(false);

        expect(resolveNonFlightLegEnd('Mitad del Mundo', 0, -78.4558, () => ({ lat: 10, lng: 10 }))).toEqual([-78.4558, 0]);
        expect(resolveNonFlightLegEnd('Greenwich', 51.4769, 0, () => ({ lat: 10, lng: 10 }))).toEqual([0, 51.4769]);
    });
});
