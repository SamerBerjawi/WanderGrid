// Hike, Bike, Run (D-12): one workout from two sources, side by side. Made-up figures.
import { describe, expect, it } from 'vitest';
import { compareSources, sourcesLine } from '../../utils/activitySources';
import { mergeDuplicate } from '../../utils/activityMerge';
import type { SportActivity } from '../../types';

const strava: SportActivity = { id: 'strava-9', source: 'export', sport: 'Run', startTime: '2026-05-02T07:30:00.000Z', distanceM: 8100, movingTimeS: 2400, elapsedTimeS: 2460, elevationGainM: 40, track: 'abc' };
const apple: SportActivity = { id: 'apple-1-run', source: 'apple', sport: 'Run', startTime: '2026-05-02T07:30:05.000Z', distanceM: 8000, movingTimeS: 2410, elapsedTimeS: 2450, elevationGainM: 42, avgHeartRate: 151, maxHeartRate: 172, calories: 610 };

describe('compareSources', () => {
    it('is null for an activity from one source', () => {
        expect(compareSources(strava)).toBeNull();
    });

    it('lines the sources up, marks differences, what was used and where it came from', () => {
        const merged = mergeDuplicate(strava, apple, 'Apple Watch')!;
        const c = compareSources(merged)!;
        expect(c.columns.map(x => [x.name, x.primary, x.device, x.hasTrack])).toEqual([['Strava export', true, undefined, true], ['Apple Health', false, 'Apple Watch', false]]);
        const row = (k: string) => c.rows.find(r => r.key === k)!;
        expect(row('distanceM')).toMatchObject({ differs: true, partial: false });
        expect(row('distanceM').cells[1]).toEqual({ text: '8.0 km', used: false, delta: '−1.2%' });
        // Within measuring noise: no difference shown.
        expect(row('movingTimeS').differs).toBe(false);
        expect(row('movingTimeS').cells[1].delta).toBeUndefined();
        expect(row('elevationGainM').differs).toBe(false);
        // Strava had no heart rate: the activity uses Apple's, and Strava's cell is empty.
        expect(row('avgHeartRate')).toMatchObject({ partial: true, differs: false });
        expect(row('avgHeartRate').cells).toEqual([{ used: false }, { text: '151 bpm', used: true }]);
        expect(c.notes).toEqual(['Heart rate and calories come from Apple Health (Apple Watch).']);
        expect(sourcesLine(merged)).toBe('Strava export and Apple Health');
    });

    it('says when the route came from the other source', () => {
        const merged = mergeDuplicate({ ...apple, track: undefined }, strava)!;
        const c = compareSources(merged)!;
        expect(c.columns.map(x => x.hasTrack)).toEqual([false, true]);
        expect(c.notes).toEqual(['Route comes from Strava export.']);
        expect(c.rows.find(r => r.key === 'avgHeartRate')!.cells).toEqual([{ text: '151 bpm', used: false }, { used: false }]);
    });
});

describe('deleting by source', () => {
    const acts = [
        { id: 'strava-1', source: 'export' as const, ownerId: 'me', alsoFrom: [{ id: 'apple-0', source: 'apple' as const, sport: 'Run', startTime: '2026-05-02T07:30:00Z' }] },
        { id: 'strava-2', source: 'strava' as const, ownerId: 'me' },
        { id: 'apple-1', source: 'apple' as const, ownerId: 'me' },
        { id: 'apple-2', source: 'apple' as const, ownerId: 'me' },
        { id: 'apple-3', source: 'apple' as const, ownerId: 'someone' },
        { id: 'm-1', ownerId: 'me' },
    ];
    it('offers each source the caller has, then all, never counting shared ones', async () => {
        const { deleteChoices, idsToDelete } = await import('../../utils/activitySources');
        expect(deleteChoices(acts, 'me')).toEqual([
            { scope: 'export', label: 'Strava export', count: 1, kept: 1 },
            { scope: 'strava', label: 'Strava', count: 1, kept: 0 },
            { scope: 'apple', label: 'Apple Health', count: 3, kept: 1 },
            { scope: 'manual', label: 'Added by hand', count: 1, kept: 0 },
            { scope: 'all', label: 'All activities', count: 5, kept: 0 },
        ]);
        // Apple Health's copy merged into a Strava activity counts too: removing Apple Health takes it off that one.
        expect(idsToDelete(acts, 'apple', 'me')).toEqual(['strava-1', 'apple-1', 'apple-2']);
        expect(idsToDelete(acts, 'all', 'me')).not.toContain('apple-3');
        expect(deleteChoices([], 'me')).toEqual([]);
    });
});
