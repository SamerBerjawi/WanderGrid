// Hike, Bike, Run: streams, splits and best efforts. Every track here is made up (straight lines near 0.1, 0.1).
import { describe, expect, it } from 'vitest';
import type { TrackPoint } from '../../utils/activityTrack';
import { bestEfforts, buildStreams, channelAverage, elevationStats, filled, heartRateZones, speedSeries, splitsOf, streamPositions } from '../../utils/activityStreams';
import { parseGpx, toSportActivity } from '../../utils/activityFiles';
import { T0, gpx, line } from './activityFixtures';

/** A made-up run north from 0.1, 0.1: one point a second at `speed` m/s for `seconds`, then an optional pause. */
const run = (seconds: number, speed = 3, opts: { pauseAt?: number; pauseS?: number; hr?: (i: number) => number; ele?: (i: number) => number } = {}): TrackPoint[] => {
    const degPerM = 1 / 111195;
    const pts: TrackPoint[] = [];
    let lat = 0.1, t = T0;
    for (let i = 0; i <= seconds; i++) {
        if (opts.pauseAt !== undefined && i === opts.pauseAt) t += (opts.pauseS ?? 0) * 1000;
        pts.push({ lat, lon: 0.1, t, ele: opts.ele ? opts.ele(i) : 50, hr: opts.hr ? opts.hr(i) : 150 });
        lat += speed * degPerM;
        t += 1000;
    }
    return pts;
};

describe('buildStreams', () => {
    it('keeps every point of a short recording, with distance, times and channels', () => {
        const s = buildStreams(line())!;
        expect(s.v).toBe(1);
        expect(s.d).toHaveLength(11);
        expect(s.d[0]).toBe(0);
        expect(s.d[10]).toBeGreaterThan(320);
        expect(s.t).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
        expect(s.e?.[3]).toBe(13);
        expect(s.hr?.[10]).toBe(150);
        expect(s.cad).toBeUndefined();
        expect(streamPositions(s)).toHaveLength(11);
        expect(streamPositions(s)[0]).toEqual([0.1, 0.1]);
    });

    it('resamples a long recording to the sample budget, averaging each stretch', () => {
        const s = buildStreams(run(3600, 3, { hr: i => (i % 2 ? 140 : 160) }), 500)!;
        expect(s.d.length).toBeLessThanOrEqual(500);
        expect(s.d.length).toBeGreaterThan(450);
        expect(s.d[s.d.length - 1]).toBeCloseTo(10800, -1);
        // Every sample but the first averages a stretch of alternating 140 and 160.
        expect(Math.abs((s.hr![100] as number) - 150)).toBeLessThanOrEqual(10);
        for (const key of ['t', 'm', 'e', 'hr'] as const) expect(s[key]).toHaveLength(s.d.length);
    });

    it('leaves pauses out of moving time', () => {
        const s = buildStreams(run(600, 3, { pauseAt: 300, pauseS: 600 }))!;
        expect(s.t![s.t!.length - 1]).toBe(1200);
        expect(s.m![s.m!.length - 1]).toBe(599);
    });

    it('has nothing for a recording without a route', () => {
        expect(buildStreams([])).toBeUndefined();
        expect(buildStreams([{ lat: 0.1, lon: 0.1, t: T0 }, { lat: 0.1, lon: 0.1, t: T0 + 1000 }])).toBeUndefined();
    });

    it('drops a channel with only stray values and out-of-range readings', () => {
        const pts = run(100).map((p, i) => ({ ...p, cad: i === 5 ? 80 : undefined, hr: i < 50 ? 400 : 150 }));
        const s = buildStreams(pts)!;
        expect(s.cad).toBeUndefined();
        expect(s.hr?.[10]).toBeNull();
        expect(s.hr?.[80]).toBe(150);
    });

    it('comes with every imported file', () => {
        const act = toSportActivity(parseGpx(gpx), { id: 'x', source: 'file' });
        expect(act.streams?.d).toHaveLength(11);
    });
});

describe('derived from streams', () => {
    it('splits by the kilometre with moving time, pace, climb and heart rate', () => {
        const s = buildStreams(run(1100, 3, { ele: i => 50 + i / 10, hr: i => (i < 400 ? 140 : 160) }))!;
        const splits = splitsOf(s);
        expect(splits.map(x => x.index)).toEqual([1, 2, 3, 4]);
        expect(splits[0].distanceM).toBe(1000);
        expect(splits[0].paceSPerKm).toBeCloseTo(333, -1);
        expect(splits[0].elevationDeltaM).toBeCloseTo(33, -1);
        expect(splits[0].avgHeartRate).toBe(140);
        expect(splits[3].distanceM).toBeCloseTo(300, -1);
        expect(splits[3].avgHeartRate).toBe(160);
    });

    it('counts a pause out of the split it happens in', () => {
        const splits = splitsOf(buildStreams(run(700, 3, { pauseAt: 100, pauseS: 900 })));
        expect(splits[0].timeS).toBeCloseTo(333, -1);
    });

    it('works out speed over a window', () => {
        const v = speedSeries(buildStreams(run(600, 4)));
        expect(v[100]).toBeCloseTo(4, 1);
        // A sparse recording (a point every 33 m) still has a speed at every sample.
        expect(speedSeries(buildStreams(line())).every(x => x !== null && x > 3 && x < 3.6)).toBe(true);
    });

    it('puts time into heart rate zones', () => {
        const z = heartRateZones(buildStreams(run(600, 3, { hr: i => (i < 300 ? 120 : 180) })), 200);
        // 120 is 60 % of 200 (zone 2), 180 is 90 % (zone 5).
        expect(z[1]).toBeGreaterThan(250);
        expect(z[4]).toBeGreaterThan(250);
        expect(z[0] + z[2] + z[3]).toBe(0);
    });

    it('finds the fastest stretch of each distance', () => {
        // 1 km at 5 m/s, then 1.2 km at 2.5 m/s.
        const pts = [...run(200, 5)];
        let { lat, t } = { lat: pts[pts.length - 1].lat, t: pts[pts.length - 1].t! };
        for (let i = 1; i <= 480; i++) { lat += 2.5 / 111195; t += 1000; pts.push({ lat, lon: 0.1, t }); }
        const efforts = bestEfforts(buildStreams(pts));
        expect(efforts.map(e => e.label)).toEqual(['400 m', '1 km', '1 mile']);
        expect(efforts[0].timeS).toBeCloseTo(80, -1);
        expect(efforts[1].timeS).toBeCloseTo(200, -1);
    });

    it('summarises elevation and channels', () => {
        const s = buildStreams(run(300, 3, { ele: i => 100 + 20 * Math.sin(i / 50) }))!;
        const e = elevationStats(s)!;
        expect(e.maxM).toBe(120);
        expect(e.minM).toBe(80);
        expect(e.gainM).toBeGreaterThan(30);
        expect(e.lossM).toBeGreaterThan(30);
        expect(channelAverage([140, null, 160])).toBe(150);
        expect(filled([null, 3, null, 5])).toEqual([3, 3, 3, 5]);
        expect(filled([null, null])).toBeUndefined();
    });
});
