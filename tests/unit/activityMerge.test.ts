// Hike, Bike, Run (D-12): one workout from two sources is stored once. All activities here are made up.
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import type { SportActivity } from '../../types';
import { heartRateByTime, knownIds, mergeDuplicate } from '../../utils/activityMerge';
import { matchScore } from '../../utils/activityMatch';
import { buildStreams } from '../../utils/activityStreams';
import { line } from './activityFixtures';

const strava: SportActivity = {
    id: 'strava-9', source: 'export', externalId: '9', sport: 'Run', name: 'Lunch loop', startTime: '2026-05-02T07:30:00.000Z',
    distanceM: 335, movingTimeS: 100, elapsedTimeS: 100, track: 'abc', bbox: [0.1, 0.1, 0.1, 0.103],
    streams: buildStreams(line().map(p => ({ ...p, hr: undefined }))),
};
const apple: SportActivity = {
    id: 'apple-1777707005-run', source: 'apple', sport: 'Run', startTime: '2026-05-02T07:30:05.000Z',
    distanceM: 342, movingTimeS: 95, elapsedTimeS: 100, avgHeartRate: 145, maxHeartRate: 150, calories: 21,
    streams: buildStreams(line().map(p => ({ ...p, t: p.t! + 5000 }))),
};

describe('mergeDuplicate', () => {
    it('keeps the stored activity, fills what it lacks and keeps the other copy', () => {
        const m = mergeDuplicate(strava, apple, 'Apple Watch')!;
        expect(m).toMatchObject({ id: 'strava-9', name: 'Lunch loop', distanceM: 335, movingTimeS: 100, avgHeartRate: 145, maxHeartRate: 150, calories: 21, track: 'abc' });
        expect(m.filledFrom).toEqual({ avgHeartRate: 'apple', maxHeartRate: 'apple', calories: 'apple', heartRateLine: 'apple' });
        expect(m.alsoFrom).toEqual([{ id: 'apple-1777707005-run', source: 'apple', sport: 'Run', startTime: '2026-05-02T07:30:05.000Z', distanceM: 342, movingTimeS: 95, elapsedTimeS: 100, avgHeartRate: 145, maxHeartRate: 150, calories: 21, hasTrack: false, hasStreams: true, device: 'Apple Watch' }]);
        // The watch's heart rate, shifted by the 5 s between the two starts, lands on the Strava samples.
        expect(m.streams!.hr![0]).toBe(140);
        expect(m.streams!.hr![10]).toBe(149);
        expect(m.streams!.d).toEqual(strava.streams!.d);
        expect(knownIds(m)).toEqual(['strava-9', 'apple-1777707005-run']);
    });

    it('is a no-op for a source already merged', () => {
        const m = mergeDuplicate(strava, apple)!;
        expect(mergeDuplicate(m, apple)).toBeNull();
    });

    it('takes the route and streams when the stored one has none', () => {
        const bare: SportActivity = { id: 'apple-1', source: 'apple', sport: 'Walk', startTime: '2026-05-02T07:30:00.000Z', movingTimeS: 100 };
        const m = mergeDuplicate(bare, { ...strava, cells: ['8a1fb46622dffff'] })!;
        expect(m).toMatchObject({ track: 'abc', bbox: strava.bbox, cells: ['8a1fb46622dffff'], distanceM: 335, elapsedTimeS: 100, movingTimeS: 100 });
        expect(m.filledFrom).toEqual({ distanceM: 'export', elapsedTimeS: 'export', track: 'export', streams: 'export' });
    });

    it('lays a heart-rate line only where the recordings share time', () => {
        const far = { ...apple.streams!, t: apple.streams!.t!.map(t => t + 3600) };
        expect(heartRateByTime(strava.streams!, strava.startTime, far, apple.startTime)).toBeUndefined();
    });
});

describe('server copy (backend_files/activityMatch.js)', () => {
    const server = createRequire(import.meta.url)('../../backend_files/activityMatch.js');
    const base = { id: 'a', sport: 'Run', startTime: '2026-05-04T05:00:00Z', elapsedTimeS: 2400, distanceM: 8100 };
    const cases = [
        { id: 'b', sport: 'Run', startTime: '2026-05-04T05:00:30Z', elapsedTimeS: 2430, distanceM: 8000 },
        { id: 'b', sport: 'TrailRun', startTime: '2026-05-04T05:10:00Z', elapsedTimeS: 1800 },
        { id: 'b', sport: 'Ride', startTime: '2026-05-04T05:00:00Z', elapsedTimeS: 2400 },
        { id: 'b', sport: 'Workout', startTime: '2026-05-04T05:20:00Z', elapsedTimeS: 2400 },
        { id: 'b', sport: 'Run', startTime: '2026-05-04T05:35:00Z', elapsedTimeS: 2400 },
        { id: 'b', sport: 'Run', startTime: '2026-05-04T05:00:00Z', elapsedTimeS: 2400, distanceM: 21000 },
        { id: 'b', sport: 'Walk', startTime: '2026-05-04T05:01:00Z' },
        { id: 'b', sport: 'Hike', startTime: '2026-05-04T05:00:00Z', elapsedTimeS: 2400 },
    ];
    it('scores matches like the browser', () => {
        for (const c of cases) expect(server.matchScore(base, c)).toBeCloseTo(matchScore(base, c), 6);
        const walk = { ...base, sport: 'Walk', elapsedTimeS: undefined };
        expect(server.matchScore(walk, cases[6])).toBeCloseTo(matchScore(walk, cases[6]), 6);
    });
    it('merges totals and the route like the browser', () => {
        const { streams: _s, ...plain } = strava;
        const { streams: _a, ...applePlain } = apple;
        expect(server.mergeDuplicate(applePlain, plain)).toEqual(mergeDuplicate(applePlain, plain));
        expect(server.mergeDuplicate(plain, applePlain)).toEqual(mergeDuplicate(plain, applePlain));
    });
});
