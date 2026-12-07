/**
 * Hike, Bike, Run (D-09): totals and records over activities, like the stats pages of Strava or Apple Fitness.
 * Pure functions over activity summaries; dates are taken from the ISO start time (UTC day).
 */
import type { SportActivitySummary } from '../types';

type Act = Pick<SportActivitySummary, 'id' | 'sport' | 'startTime'> & Partial<Pick<SportActivitySummary, 'distanceM' | 'movingTimeS' | 'elapsedTimeS' | 'elevationGainM' | 'name'>>;

/** Sport groups the page filters by. Anything not listed falls under Other. */
export const SPORT_GROUPS = {
    run: ['Run', 'TrailRun', 'VirtualRun'],
    ride: ['Ride', 'EBike', 'GravelRide', 'MountainBikeRide', 'VirtualRide', 'EMountainBikeRide'],
    hike: ['Hike', 'Walk', 'Mountaineering', 'Snowshoe'],
    swim: ['Swim'],
} as const;
export type SportGroup = keyof typeof SPORT_GROUPS | 'other';

export const sportGroup = (sport: string): SportGroup => {
    for (const [group, sports] of Object.entries(SPORT_GROUPS)) if ((sports as readonly string[]).includes(sport)) return group as SportGroup;
    return 'other';
};

export interface Totals {
    count: number;
    distanceM: number;
    movingTimeS: number;
    elevationGainM: number;
    /** Distinct days with at least one activity. */
    activeDays: number;
}

const dayOf = (a: Act) => a.startTime.slice(0, 10);

export const totalsOf = (acts: Act[]): Totals => ({
    count: acts.length,
    distanceM: Math.round(acts.reduce((s, a) => s + (a.distanceM || 0), 0)),
    movingTimeS: Math.round(acts.reduce((s, a) => s + (a.movingTimeS ?? a.elapsedTimeS ?? 0), 0)),
    elevationGainM: Math.round(acts.reduce((s, a) => s + (a.elevationGainM || 0), 0)),
    activeDays: new Set(acts.map(dayOf)).size,
});

export interface ActivityFilter {
    year?: number;
    group?: SportGroup;
}

export const filterActivities = <T extends Act>(acts: T[], f: ActivityFilter = {}): T[] =>
    acts.filter(a => (f.year === undefined || a.startTime.startsWith(String(f.year))) && (f.group === undefined || sportGroup(a.sport) === f.group));

/** Years with activities, newest first. */
export const yearsOf = (acts: Act[]): number[] => [...new Set(acts.map(a => Number(a.startTime.slice(0, 4))))].filter(Number.isFinite).sort((a, b) => b - a);

/** Totals per calendar month of a year (index 0 = January). */
export const monthlyTotals = (acts: Act[], year: number): Totals[] =>
    Array.from({ length: 12 }, (_, m) => totalsOf(acts.filter(a => a.startTime.startsWith(`${year}-${String(m + 1).padStart(2, '0')}`))));

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10);

/** Longest run of consecutive active days, and the current one (ending today or yesterday). */
export const streaks = (acts: Act[], today: string): { longest: number; current: number } => {
    const days = [...new Set(acts.map(dayOf))].sort();
    let longest = 0, run = 0, prev = '';
    for (const d of days) {
        run = prev && addDays(prev, 1) === d ? run + 1 : 1;
        longest = Math.max(longest, run);
        prev = d;
    }
    const have = new Set(days);
    let start = have.has(today) ? today : have.has(addDays(today, -1)) ? addDays(today, -1) : '';
    let current = 0;
    while (start && have.has(start)) { current++; start = addDays(start, -1); }
    return { longest, current };
};

/**
 * Eddington number: the largest E such that on E different days you covered at least E kilometres (activities of
 * the same day add up). Usually reported for rides; pass the activities to count.
 */
export const eddington = (acts: Act[]): number => {
    const perDay = new Map<string, number>();
    for (const a of acts) perDay.set(dayOf(a), (perDay.get(dayOf(a)) || 0) + (a.distanceM || 0) / 1000);
    const km = [...perDay.values()].sort((a, b) => b - a);
    let e = 0;
    while (e < km.length && km[e] >= e + 1) e++;
    return e;
};

export interface Records {
    longest?: Act;
    highestClimb?: Act;
    longestTime?: Act;
    /** Fastest average pace over runs of at least 5 km (seconds per km). */
    fastestRun?: { activity: Act; secondsPerKm: number };
}

const maxBy = (acts: Act[], f: (a: Act) => number | undefined): Act | undefined => {
    let best: Act | undefined, bestV = 0;
    for (const a of acts) { const v = f(a) || 0; if (v > bestV) { best = a; bestV = v; } }
    return best;
};

export const records = (acts: Act[]): Records => {
    const runs = acts.filter(a => sportGroup(a.sport) === 'run' && (a.distanceM || 0) >= 5000 && (a.movingTimeS || 0) > 0);
    let fastestRun: Records['fastestRun'];
    for (const a of runs) {
        const pace = a.movingTimeS! / (a.distanceM! / 1000);
        if (!fastestRun || pace < fastestRun.secondsPerKm) fastestRun = { activity: a, secondsPerKm: Math.round(pace) };
    }
    return {
        longest: maxBy(acts, a => a.distanceM),
        highestClimb: maxBy(acts, a => a.elevationGainM),
        longestTime: maxBy(acts, a => a.movingTimeS ?? a.elapsedTimeS),
        fastestRun,
    };
};

/** Activities per day for a year heatmap: { 'YYYY-MM-DD': count }. */
export const dailyCounts = (acts: Act[], year: number): Record<string, number> => {
    const out: Record<string, number> = {};
    for (const a of acts) if (a.startTime.startsWith(String(year))) out[dayOf(a)] = (out[dayOf(a)] || 0) + 1;
    return out;
};

/* --------------------------------------------------------------- display --------------------------------------------------------------- */

/** "12.3 km" (one decimal under 100 km), "0.8 km", "1,204 km". */
export const formatDistance = (m: number | undefined): string => {
    if (m === undefined || !Number.isFinite(m)) return '–';
    const km = m / 1000;
    return km >= 100 ? `${Math.round(km).toLocaleString('en-US')} km` : `${km.toFixed(1)} km`;
};

/** "45m", "1h 05m", "312h". */
export const formatDuration = (s: number | undefined): string => {
    if (s === undefined || !Number.isFinite(s)) return '–';
    const h = Math.floor(s / 3600);
    const m = Math.round((s % 3600) / 60);
    if (h >= 100) return `${h.toLocaleString('en-US')}h`;
    if (h === 0) return `${m}m`;
    return `${h}h ${String(m === 60 ? 59 : m).padStart(2, '0')}m`;
};

/** "5:02 /km". */
export const formatPace = (secondsPerKm: number): string => `${Math.floor(secondsPerKm / 60)}:${String(Math.round(secondsPerKm % 60)).padStart(2, '0')} /km`;

/** "Morning run" style fallback names are left to the source; this only labels the sport ("Trail run", "E-bike"). */
const SPORT_LABELS: Record<string, string> = {
    Run: 'Run', TrailRun: 'Trail run', VirtualRun: 'Virtual run', Ride: 'Ride', EBike: 'E-bike', GravelRide: 'Gravel ride',
    MountainBikeRide: 'Mountain bike', VirtualRide: 'Virtual ride', Hike: 'Hike', Walk: 'Walk', Swim: 'Swim',
    NordicSki: 'Nordic ski', AlpineSki: 'Alpine ski', Snowshoe: 'Snowshoe', Mountaineering: 'Mountaineering', Workout: 'Workout', Other: 'Other',
    // Apple Health workouts (D-12).
    WeightTraining: 'Strength training', HIIT: 'HIIT', Crossfit: 'Cross training', StairStepper: 'Stair stepper', RockClimbing: 'Climbing',
    Kayaking: 'Paddling', Sail: 'Sailing', IceSkate: 'Skating', MartialArts: 'Martial arts', TableTennis: 'Table tennis', DiscGolf: 'Disc sports',
    StandUpPaddling: 'Stand-up paddling', Wheelchair: 'Wheelchair', Handcycle: 'Handcycle', WaterSport: 'Water sports', Multisport: 'Multisport',
};
export const sportLabel = (sport: string): string => SPORT_LABELS[sport] || sport.replace(/([a-z])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`).replace(/^./, c => c.toUpperCase());
