import { beforeEach, describe, expect, it } from 'vitest';
import { clearUserMapCaches, formatBytes, inspectUserMapCaches } from '../../utils/mapResilience';

describe('mapResilience (INF-04)', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('inspects and clears caches scoped per user without touching sibling users', () => {
        localStorage.setItem('wandergrid_coord_cache_v3:u1', JSON.stringify({ LHR: { lat: 51.47, lng: -0.45 } }));
        localStorage.setItem('wandergrid_map_recent_searches_v1:u1', JSON.stringify([{ id: 'trip:1', label: 'Rome', group: 'Trips' }]));
        localStorage.setItem('wandergrid_coord_cache_v3:u2', JSON.stringify({ CDG: { lat: 49.01, lng: 2.55 } }));
        localStorage.setItem('wandergrid_overland_routes_v5', JSON.stringify({ 'car:1': 'abc' }));

        const summary = inspectUserMapCaches('u1');
        expect(summary.coordCacheEntries).toBe(1);
        expect(summary.recentSearchesCount).toBe(1);
        expect(summary.overlandRoutesCount).toBe(1);
        expect(summary.approxBytes).toBeGreaterThan(0);

        clearUserMapCaches('u1');

        expect(localStorage.getItem('wandergrid_coord_cache_v3:u1')).toBeNull();
        expect(localStorage.getItem('wandergrid_map_recent_searches_v1:u1')).toBeNull();
        expect(localStorage.getItem('wandergrid_overland_routes_v5')).toBeNull();
        // Sibling user cache MUST stay untouched!
        expect(localStorage.getItem('wandergrid_coord_cache_v3:u2')).not.toBeNull();
    });

    it('formats byte counts clearly across units', () => {
        expect(formatBytes(0)).toBe('0 B');
        expect(formatBytes(512)).toBe('512 B');
        expect(formatBytes(2048)).toBe('2.0 KB');
        expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
    });
});
