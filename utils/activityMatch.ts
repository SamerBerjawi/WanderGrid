/**
 * Hike, Bike, Run (D-12): finds the stored activity that a newly imported one duplicates, when the same workout
 * reaches WanderGrid from two sources (a run recorded on the watch is in Apple Health and, synced, on Strava). One
 * person can't do two activities at once, so two activities whose times mostly overlap and whose sports agree are
 * the same one. Pure functions; `backend_files/activityMatch.js` is the server's copy for the Strava sync.
 */
import type { SportActivitySummary } from '../types';
import { sportGroup } from './activityStats';

type Matchable = Pick<SportActivitySummary, 'id' | 'sport' | 'startTime'> & Partial<Pick<SportActivitySummary, 'elapsedTimeS' | 'movingTimeS' | 'distanceM' | 'ownerId'>>;

/** Without a duration, two starts this close are the same activity. */
const START_TOLERANCE_S = 120;
/** At least this share of the shorter activity must overlap the other. */
const MIN_OVERLAP = 0.5;
/** Sports that say only "a workout" and so agree with any other. */
const GENERIC = new Set(['Workout', 'Other']);

const span = (a: Matchable): [number, number] => {
    const start = Date.parse(a.startTime);
    const dur = a.elapsedTimeS || a.movingTimeS || 0;
    return [start, start + dur * 1000];
};

export const sportsAgree = (a: string, b: string): boolean => a === b || GENERIC.has(a) || GENERIC.has(b) || (sportGroup(a) === sportGroup(b) && sportGroup(a) !== 'other');

/**
 * How well two activities match, from 0 (not the same) to 1 (the same times exactly): the overlap as a share of the
 * shorter one. Distances that disagree by more than half (both measured, over 500 m) rule a match out.
 */
export const matchScore = (a: Matchable, b: Matchable): number => {
    if (!sportsAgree(a.sport, b.sport)) return 0;
    const [s1, e1] = span(a), [s2, e2] = span(b);
    if (!Number.isFinite(s1) || !Number.isFinite(s2)) return 0;
    const da = a.distanceM || 0, db = b.distanceM || 0;
    if (da > 500 && db > 500 && Math.max(da, db) / Math.min(da, db) > 1.5) return 0;
    if (e1 === s1 || e2 === s2) return Math.abs(s1 - s2) <= START_TOLERANCE_S * 1000 ? 1 - Math.abs(s1 - s2) / (START_TOLERANCE_S * 2000) : 0;
    const overlap = Math.min(e1, e2) - Math.max(s1, s2);
    if (overlap <= 0) return 0;
    const share = overlap / Math.min(e1 - s1, e2 - s2);
    return share >= MIN_OVERLAP ? Math.min(1, share) : 0;
};

/**
 * Indexes activities by day so each import looks at a handful of candidates, not every activity ever recorded.
 * Activities added while importing go in with `add`, so two workouts in one export that are the same one match too.
 */
export class ActivityMatcher<T extends Matchable> {
    private byDay = new Map<number, T[]>();

    constructor(list: T[] = []) { for (const a of list) this.add(a); }

    add(a: T) {
        const [s, e] = span(a);
        if (!Number.isFinite(s)) return;
        for (let d = Math.floor(s / 864e5); d <= Math.floor(Math.max(s, e) / 864e5); d++) {
            const list = this.byDay.get(d);
            if (list) list.push(a); else this.byDay.set(d, [a]);
        }
    }

    /** The best match for `a` among the indexed activities, if any (only among `ownerId`'s own when given). */
    find(a: Matchable, ownerId?: string): T | undefined {
        const [s, e] = span(a);
        if (!Number.isFinite(s)) return undefined;
        let best: T | undefined;
        let bestScore = 0;
        const seen = new Set<T>();
        for (let d = Math.floor(s / 864e5) - 1; d <= Math.floor(Math.max(s, e) / 864e5); d++) {
            for (const c of this.byDay.get(d) || []) {
                if (seen.has(c) || c.id === a.id) continue;
                seen.add(c);
                if (ownerId && c.ownerId && c.ownerId !== ownerId) continue;
                const score = matchScore(a, c);
                if (score > bestScore) { best = c; bestScore = score; }
            }
        }
        return best;
    }
}
