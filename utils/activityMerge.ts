/**
 * Hike, Bike, Run (D-12): one workout from two sources is stored once. The activity already stored stays as it is
 * (its id, name and the member's edits), keeps a short copy of what each other source recorded (`alsoFrom`), and takes
 * from them only what it lacks: a total it has no value for, the route, the streams, or a heart-rate line (a phone
 * recording on Strava plus the watch's heart rate from Apple Health). `filledFrom` says which source gave what, so
 * the page can tell. Pure functions; `backend_files/activityMatch.js` has the server's copy for the Strava sync.
 */
import type { ActivitySourceCopy, ActivityStreams, SportActivity, SportActivitySummary } from '../types';

/** Totals copied into a source's copy, and filled in on the stored activity when it has none. */
export const COMPARED_TOTALS = ['distanceM', 'movingTimeS', 'elapsedTimeS', 'elevationGainM', 'avgHeartRate', 'maxHeartRate', 'calories'] as const;
/** At most this many other sources are kept per activity (a few apps can write the same workout). */
export const MAX_SOURCES = 8;

type AnyActivity = SportActivity | SportActivitySummary;

/** A source's copy of the workout: its id (so a re-import knows it), name, sport, start and totals. */
export const sourceCopy = (a: AnyActivity, device?: string): ActivitySourceCopy => {
    const copy: ActivitySourceCopy = { id: a.id, source: a.source || 'manual', sport: a.sport, startTime: a.startTime };
    if (a.externalId) copy.externalId = a.externalId;
    if (a.name) copy.name = a.name;
    for (const k of COMPARED_TOTALS) if (typeof a[k] === 'number') copy[k] = a[k];
    copy.hasTrack = 'track' in a ? !!a.track : !!(a as SportActivitySummary).hasTrack;
    copy.hasStreams = 'streams' in a ? !!a.streams : !!(a as SportActivitySummary).hasStreams;
    if (device) copy.device = device.slice(0, 100);
    return copy;
};

/** Every id an activity is known by: its own and those of the sources merged into it. */
export const knownIds = (a: Pick<AnyActivity, 'id' | 'alsoFrom'>): string[] => [a.id, ...(a.alsoFrom || []).map(c => c.id)];

/**
 * The heart-rate line of `from` laid on the samples of `onto` by clock time (each sample takes the nearest heart rate
 * within 30 s). Undefined when the two recordings don't share enough time to be worth it.
 */
export const heartRateByTime = (onto: ActivityStreams, ontoStart: string, from: ActivityStreams, fromStart: string): (number | null)[] | undefined => {
    if (!onto.t || !from.t || !from.hr) return undefined;
    const shift = (Date.parse(fromStart) - Date.parse(ontoStart)) / 1000;
    const ft = from.t.map(t => t + shift);
    const hr = from.hr;
    let j = 0;
    let found = 0;
    const out = onto.t.map(t => {
        while (j + 1 < ft.length && ft[j + 1] <= t) j++;
        let best: number | null = null, bestGap = 31;
        for (const k of [j, j + 1]) {
            if (k >= ft.length || hr[k] === null) continue;
            const gap = Math.abs(ft[k] - t);
            if (gap < bestGap) { best = hr[k]; bestGap = gap; }
        }
        if (best !== null) found++;
        return best;
    });
    return found >= Math.max(2, out.length * 0.5) ? out : undefined;
};

/**
 * `stored` with what `incoming` (the same workout from another source) adds. Returns null when it adds nothing new
 * (that source is already merged). `stored` must be the whole activity (track and streams included) to fill those.
 */
export const mergeDuplicate = (stored: SportActivity, incoming: SportActivity, device?: string): SportActivity | null => {
    if (knownIds(stored).includes(incoming.id)) return null;
    const next: SportActivity = { ...stored };
    const filled = { ...(stored.filledFrom || {}) };
    const src = incoming.source || 'manual';
    for (const k of COMPARED_TOTALS) {
        if (typeof next[k] !== 'number' && typeof incoming[k] === 'number') { next[k] = incoming[k]; filled[k] = src; }
    }
    if (!next.timezone && incoming.timezone) next.timezone = incoming.timezone;
    if (!next.track && incoming.track) {
        next.track = incoming.track;
        if (incoming.bbox) next.bbox = incoming.bbox;
        if (incoming.cells) next.cells = incoming.cells;
        filled.track = src;
    }
    if (!next.streams && incoming.streams) {
        next.streams = incoming.streams;
        filled.streams = src;
    } else if (next.streams && !next.streams.hr && incoming.streams?.hr) {
        const hr = heartRateByTime(next.streams, next.startTime, incoming.streams, incoming.startTime);
        if (hr) { next.streams = { ...next.streams, hr }; filled.heartRateLine = src; }
    }
    next.alsoFrom = [...(stored.alsoFrom || []), sourceCopy(incoming, device)].slice(-MAX_SOURCES);
    if (Object.keys(filled).length) next.filledFrom = filled;
    return next;
};
