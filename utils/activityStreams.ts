/**
 * Hike, Bike, Run: streams, what a recording held along the way (distance, time, elevation, heart rate, cadence,
 * power and position), resampled so an activity's charts, splits and best efforts can be drawn without its full
 * recording. Pure functions, no I/O. Only imported files have streams (D-09); the Strava API sync stores totals.
 */
import type { ActivityStreams } from '../types';
import { decodePolyline, encodePolyline, haversineM, isValidPoint, type TrackPoint } from './activityTrack';

/** At most this many samples are kept: enough for a chart a screen wide, about 30 to 50 kB stored. */
export const MAX_SAMPLES = 1000;
/** The same moving rule as summarizeTrack: slower than this, or a gap longer than MAX_GAP_S, is a pause. */
const MOVING_SPEED_MS = 0.5;
const MAX_GAP_S = 120;

type Channel = 'e' | 'hr' | 'cad' | 'pw';
const CHANNELS: { key: Channel; of: (p: TrackPoint) => number | undefined; digits: number; min: number; max: number }[] = [
    { key: 'e', of: p => p.ele, digits: 1, min: -500, max: 9000 },
    { key: 'hr', of: p => p.hr, digits: 0, min: 20, max: 260 },
    { key: 'cad', of: p => p.cad, digits: 0, min: 1, max: 260 },
    { key: 'pw', of: p => p.pw, digits: 0, min: 1, max: 3000 },
];

const round = (v: number, digits: number) => Math.round(v * 10 ** digits) / 10 ** digits;

/**
 * Resamples a recording to at most `maxSamples` points evenly spaced by distance. Each sample takes the distance,
 * times and position of the last point of its stretch and the average of the stretch's elevation, heart rate,
 * cadence and power (which also smooths GPS elevation noise). Undefined for a recording without a usable route.
 */
export const buildStreams = (points: TrackPoint[], maxSamples = MAX_SAMPLES): ActivityStreams | undefined => {
    const pts = points.filter(isValidPoint);
    if (pts.length < 2) return undefined;

    // Distance and moving time from the start, per point, at full detail.
    const cumD = new Float64Array(pts.length);
    const cumM = new Float64Array(pts.length);
    const t0 = pts[0].t;
    let hasTimes = t0 !== undefined;
    for (let i = 1; i < pts.length; i++) {
        const d = haversineM(pts[i - 1], pts[i]);
        cumD[i] = cumD[i - 1] + d;
        cumM[i] = cumM[i - 1];
        const a = pts[i - 1].t, b = pts[i].t;
        if (a === undefined || b === undefined) { hasTimes = false; continue; }
        const dt = (b - a) / 1000;
        if (dt > 0 && dt <= MAX_GAP_S && d / dt >= MOVING_SPEED_MS) cumM[i] += dt;
    }
    const total = cumD[pts.length - 1];
    if (!(total >= 10)) return undefined;

    // Stretches end where the distance passes each step; the first sample is the start point on its own.
    // A recording that fits the budget keeps every point.
    let ends: number[];
    if (pts.length <= maxSamples) ends = pts.map((_, i) => i);
    else {
        const step = total / (maxSamples - 1);
        ends = [0];
        let target = step;
        for (let i = 1; i < pts.length - 1; i++) {
            if (cumD[i] >= target - 1e-6) {
                ends.push(i);
                while (target <= cumD[i] + 1e-6) target += step;
            }
        }
        ends.push(pts.length - 1);
    }

    const out: ActivityStreams = { v: 1, d: ends.map(i => Math.round(cumD[i])) };
    if (hasTimes) {
        out.t = ends.map(i => Math.round(((pts[i].t as number) - (t0 as number)) / 1000));
        out.m = ends.map(i => Math.round(cumM[i]));
    }
    for (const ch of CHANNELS) {
        let seen = 0;
        const values = ends.map((end, k) => {
            const from = k === 0 ? 0 : ends[k - 1] + 1;
            let sum = 0, count = 0;
            for (let i = from; i <= end; i++) {
                const v = ch.of(pts[i]);
                if (v !== undefined && Number.isFinite(v) && v >= ch.min && v <= ch.max) { sum += v; count++; }
            }
            if (!count) return null;
            seen++;
            return round(sum / count, ch.digits);
        });
        // A channel the device only wrote now and then (a few stray values) is noise, not a stream.
        if (seen >= Math.max(2, values.length * 0.1)) out[ch.key] = values;
    }
    out.p = encodePolyline(ends.map(i => [pts[i].lat, pts[i].lon] as [number, number]));
    return out;
};

/** The samples' positions as [lat, lon] pairs (one per sample), or none. */
export const streamPositions = (s: ActivityStreams | undefined): [number, number][] => (s?.p ? decodePolyline(s.p) : []);

/** The value of `ys` at distance `x`, interpolated between the samples around it. */
const atDistance = (d: number[], ys: number[], x: number): number => {
    if (x <= d[0]) return ys[0];
    const last = d.length - 1;
    if (x >= d[last]) return ys[last];
    let lo = 0, hi = last;
    while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (d[mid] <= x) lo = mid; else hi = mid; }
    const span = d[hi] - d[lo];
    return span > 0 ? ys[lo] + ((ys[hi] - ys[lo]) * (x - d[lo])) / span : ys[hi];
};

/** A channel with its gaps filled from the nearest value before (or, at the start, after) it. */
export const filled = (values: (number | null)[] | undefined): number[] | undefined => {
    if (!values) return undefined;
    const firstKnown = values.find((v): v is number => v !== null);
    if (firstKnown === undefined) return undefined;
    let prev = firstKnown;
    return values.map(v => (v === null ? prev : (prev = v)));
};

export interface Split {
    /** 1-based. */
    index: number;
    /** Length of the split in metres (the last one is usually shorter). */
    distanceM: number;
    /** Moving seconds (elapsed when the recording has no pauses worked out). */
    timeS: number;
    /** Seconds per kilometre over the split. */
    paceSPerKm: number;
    /** Metres up or down over the split. */
    elevationDeltaM?: number;
    avgHeartRate?: number;
}

/**
 * Splits of `unitM` metres (a kilometre by default) with their moving time, pace, climb and heart rate. A last
 * stretch shorter than 50 m is left out, as it says nothing about pace.
 */
export const splitsOf = (s: ActivityStreams | undefined, unitM = 1000): Split[] => {
    if (!s?.t || s.d.length < 2) return [];
    const time = s.m && s.m[s.m.length - 1] > 0 ? s.m : s.t;
    const ele = filled(s.e);
    const total = s.d[s.d.length - 1];
    const out: Split[] = [];
    for (let k = 1, from = 0; from < total; k++) {
        const to = Math.min(k * unitM, total);
        const len = to - from;
        if (len < 50 && k > 1) break;
        const timeS = atDistance(s.d, time, to) - atDistance(s.d, time, from);
        let avgHeartRate: number | undefined;
        if (s.hr) {
            let sum = 0, count = 0;
            for (let i = 0; i < s.d.length; i++) {
                const v = s.hr[i];
                if (s.d[i] > from && s.d[i] <= to && v !== null) { sum += v; count++; }
            }
            if (count) avgHeartRate = Math.round(sum / count);
        }
        out.push({
            index: k,
            distanceM: Math.round(len),
            timeS: Math.round(timeS),
            paceSPerKm: timeS > 0 ? Math.round((timeS / len) * 1000) : 0,
            elevationDeltaM: ele ? Math.round(atDistance(s.d, ele, to) - atDistance(s.d, ele, from)) : undefined,
            avgHeartRate,
        });
        from = to;
    }
    return out;
};

/**
 * Speed in metres per second at each sample, over a window of distance around it (a few dozen metres on a short
 * run, a few hundred on a long ride) so GPS jitter does not make the line jump. Null where the window has no time.
 */
export const speedSeries = (s: ActivityStreams | undefined): (number | null)[] => {
    if (!s?.t) return [];
    const time = s.m && s.m[s.m.length - 1] > 0 ? s.m : s.t;
    const total = s.d[s.d.length - 1];
    const n = s.d.length;
    // At least a sample and a half each side, so sparse recordings (a point every 30 m) still have a speed.
    const half = Math.max(Math.min(300, Math.max(30, total / 300)), (1.5 * total) / Math.max(1, n - 1));
    const out: (number | null)[] = new Array(n);
    let lo = 0, hi = 0;
    for (let i = 0; i < n; i++) {
        while (s.d[lo] < s.d[i] - half) lo++;
        while (hi < n - 1 && s.d[hi + 1] <= s.d[i] + half) hi++;
        const dt = time[hi] - time[lo];
        const dd = s.d[hi] - s.d[lo];
        out[i] = dt > 0 && dd > 0 ? round(dd / dt, 2) : null;
    }
    return out;
};

/** Heart rate zones as shares of a maximum: below 60 %, 60–70, 70–80, 80–90 and 90 % and up. */
export const HR_ZONE_BOUNDS = [0.6, 0.7, 0.8, 0.9];

/** Seconds spent in each of the five heart rate zones (a pause longer than two minutes counts for nothing). */
export const heartRateZones = (s: ActivityStreams | undefined, maxHeartRate: number): number[] => {
    const zones = [0, 0, 0, 0, 0];
    if (!s?.hr || !s.t || !(maxHeartRate > 0)) return zones;
    for (let i = 1; i < s.d.length; i++) {
        const hr = s.hr[i];
        if (hr === null) continue;
        const dt = Math.min(MAX_GAP_S, Math.max(0, s.t[i] - s.t[i - 1]));
        const share = hr / maxHeartRate;
        const z = HR_ZONE_BOUNDS.filter(b => share >= b).length;
        zones[z] += dt;
    }
    return zones.map(Math.round);
};

export interface BestEffort { distanceM: number; label: string; timeS: number }

/** The distances runners compare, in metres. */
export const EFFORT_DISTANCES: { distanceM: number; label: string }[] = [
    { distanceM: 400, label: '400 m' }, { distanceM: 1000, label: '1 km' }, { distanceM: 1609.344, label: '1 mile' },
    { distanceM: 5000, label: '5 km' }, { distanceM: 10000, label: '10 km' }, { distanceM: 21097.5, label: 'Half marathon' },
    { distanceM: 42195, label: 'Marathon' },
];

/**
 * The fastest stretch of each distance inside the activity, in elapsed seconds (as sport apps count best efforts).
 * Worked out on the resampled streams, so it is accurate to a sample or two.
 */
export const bestEfforts = (s: ActivityStreams | undefined, distances = EFFORT_DISTANCES): BestEffort[] => {
    if (!s?.t || s.d.length < 2) return [];
    const total = s.d[s.d.length - 1];
    const out: BestEffort[] = [];
    for (const { distanceM, label } of distances) {
        if (distanceM > total) break;
        let best = Infinity;
        // For each end sample, the start is where the distance is exactly `distanceM` earlier (interpolated).
        for (let k = 1; k < s.d.length; k++) {
            const startD = s.d[k] - distanceM;
            if (startD < 0) continue;
            const dt = s.t[k] - atDistance(s.d, s.t, startD);
            if (dt > 0 && dt < best) best = dt;
        }
        if (Number.isFinite(best)) out.push({ distanceM, label, timeS: Math.round(best) });
    }
    return out;
};

/** Lowest and highest point and the metres descended (with the same 3 m noise threshold as the climb). */
export const elevationStats = (s: ActivityStreams | undefined): { minM: number; maxM: number; lossM: number; gainM: number } | undefined => {
    const e = s?.e?.filter((v): v is number => v !== null);
    if (!e || e.length < 2) return undefined;
    let gain = 0, loss = 0;
    let lowBase = e[0], highBase = e[0];
    for (const v of e) {
        if (v < lowBase) lowBase = v; else if (v - lowBase >= 3) { gain += v - lowBase; lowBase = v; }
        if (v > highBase) highBase = v; else if (highBase - v >= 3) { loss += highBase - v; highBase = v; }
    }
    return { minM: Math.round(Math.min(...e)), maxM: Math.round(Math.max(...e)), lossM: Math.round(loss), gainM: Math.round(gain) };
};

/** Average of a channel, ignoring missing samples. */
export const channelAverage = (values: (number | null)[] | undefined): number | undefined => {
    const v = values?.filter((x): x is number => x !== null);
    return v && v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : undefined;
};
