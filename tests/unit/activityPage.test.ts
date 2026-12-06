// Hike, Bike, Run: the page's training series, route thumbnails, months and search. Made-up activities only.
import { describe, expect, it } from 'vitest';
import { byMonth, routeThumbPath, searchActivities, trainingSeries } from '../../utils/activityPage';
import { encodePolyline } from '../../utils/activityTrack';

const act = (id: string, sport: string, startTime: string, extra: Record<string, unknown> = {}) => ({ id, sport, startTime, ...extra });

describe('activityPage', () => {
    it('sums each day by sport for the training card, oldest first', () => {
        const acts = [
            act('a', 'Run', '2026-12-06T07:00:00Z', { distanceM: 5000, movingTimeS: 1800, elevationGainM: 40 }),
            act('b', 'Ride', '2026-12-06T15:00:00Z', { distanceM: 20000, movingTimeS: 3600 }),
            act('c', 'Run', '2026-12-04T07:00:00Z', { distanceM: 10000 }),
            act('old', 'Run', '2026-01-01T07:00:00Z', { distanceM: 9000 }),
        ];
        const { segments, groups, data } = trainingSeries(acts, '2026-12-06', 7, 'distance');
        expect(segments).toEqual(['Run', 'Ride']);
        expect(groups).toEqual(['run', 'ride']);
        expect(data).toHaveLength(7);
        expect(data[0].date).toBe('2026-11-30');
        expect(data[6]).toEqual({ date: '2026-12-06', parts: [5, 20] });
        expect(data[4]).toEqual({ date: '2026-12-04', parts: [10, 0] });
        expect(trainingSeries(acts, '2026-12-06', 7, 'time').data[6].parts).toEqual([0.5, 1]);
        expect(trainingSeries(acts, '2026-12-06', 7, 'climb').data[6].parts).toEqual([40, 0]);
    });

    it('folds a fifth sport group into the fourth segment', () => {
        const acts = ['Run', 'Ride', 'Hike', 'Swim', 'Workout'].map((s, i) => act(String(i), s, '2026-12-06T07:00:00Z', { distanceM: 1000 }));
        const { segments, data } = trainingSeries(acts, '2026-12-06', 1, 'distance');
        expect(segments).toEqual(['Run', 'Ride', 'Hike & walk', 'Other sports']);
        expect(data[0].parts).toEqual([1, 1, 1, 2]);
    });

    it('draws a route thumbnail inside its box, north up', () => {
        const d = routeThumbPath(encodePolyline([[0.1, 0.1], [0.11, 0.1], [0.11, 0.12]]), 40, 4);
        const pts = d.slice(1).split('L').map(p => p.split(' ').map(Number));
        expect(pts).toHaveLength(3);
        for (const [x, y] of pts) { expect(x).toBeGreaterThanOrEqual(4); expect(x).toBeLessThanOrEqual(36); expect(y).toBeGreaterThanOrEqual(4); expect(y).toBeLessThanOrEqual(36); }
        // The second point is north of the first, so higher up.
        expect(pts[1][1]).toBeLessThan(pts[0][1]);
        expect(routeThumbPath(undefined)).toBe('');
        expect(routeThumbPath(encodePolyline([[0.1, 0.1]]))).toBe('');
    });

    it('groups by month and searches names and sports', () => {
        const acts = [act('a', 'Run', '2026-12-06T07:00:00Z', { name: 'Café run' }), act('b', 'Ride', '2026-12-01T07:00:00Z', { name: 'Lake loop' }), act('c', 'TrailRun', '2026-11-30T07:00:00Z')];
        expect(byMonth(acts).map(m => [m.month, m.items.length])).toEqual([['2026-12', 2], ['2026-11', 1]]);
        expect(searchActivities(acts, 'cafe').map(a => a.id)).toEqual(['a']);
        expect(searchActivities(acts, 'trail run').map(a => a.id)).toEqual(['c']);
        expect(searchActivities(acts, 'ride lake').map(a => a.id)).toEqual(['b']);
        expect(searchActivities(acts, '  ')).toHaveLength(3);
    });
});
