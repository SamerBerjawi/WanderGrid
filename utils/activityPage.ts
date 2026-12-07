/**
 * Hike, Bike, Run: what the page builds from the activity list besides the totals (activityStats.ts): the daily
 * series behind the training card, the route thumbnails, and the list's months and search. Pure functions.
 */
import type { SportActivitySummary } from '../types';
import { decodePolyline } from './activityTrack';
import { sportGroup, sportLabel, type SportGroup } from './activityStats';
/** One day of the Metric Card's series (components/kokonutui/metric-card.tsx). */
export interface MetricPoint { date: string; parts: number[] }

type Act = Pick<SportActivitySummary, 'id' | 'sport' | 'startTime'> & Partial<Pick<SportActivitySummary, 'name' | 'distanceM' | 'movingTimeS' | 'elapsedTimeS' | 'elevationGainM'>>;

export type TrainingMetric = 'distance' | 'time' | 'climb';

/** The sport groups in the order the page lists them. */
export const GROUP_ORDER: SportGroup[] = ['run', 'ride', 'hike', 'swim', 'other'];
export const GROUP_LABEL: Record<SportGroup, string> = { run: 'Run', ride: 'Ride', hike: 'Hike & walk', swim: 'Swim', other: 'Other' };

const valueOf = (a: Act, metric: TrainingMetric): number =>
    metric === 'distance' ? (a.distanceM || 0) / 1000 : metric === 'time' ? (a.movingTimeS ?? a.elapsedTimeS ?? 0) / 3600 : a.elevationGainM || 0;

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Daily values of a metric (km, hours or metres climbed) for the `days` days up to `today`, split by sport group,
 * for the Metric Card. The card takes at most four segments, so a fifth group present is folded into the last one.
 */
export const trainingSeries = (acts: Act[], today: string, days: number, metric: TrainingMetric): { segments: string[]; groups: SportGroup[]; data: MetricPoint[] } => {
    const present = GROUP_ORDER.filter(g => acts.some(a => sportGroup(a.sport) === g));
    const groups = present.length ? present : (['run'] as SportGroup[]);
    const slots = groups.slice(0, 4);
    const slotOf = (g: SportGroup) => Math.min(slots.length - 1, groups.indexOf(g));
    const segments = slots.map((g, i) => (i === 3 && groups.length > 4 ? 'Other sports' : GROUP_LABEL[g]));
    const first = addDays(today, -(days - 1));
    const byDay = new Map<string, number[]>();
    for (const a of acts) {
        const day = a.startTime.slice(0, 10);
        if (day < first || day > today) continue;
        const parts = byDay.get(day) || slots.map(() => 0);
        parts[slotOf(sportGroup(a.sport))] += valueOf(a, metric);
        byDay.set(day, parts);
    }
    const data: MetricPoint[] = [];
    for (let i = 0; i < days; i++) {
        const date = addDays(first, i);
        data.push({ date, parts: (byDay.get(date) || slots.map(() => 0)).map(v => Math.round(v * 100) / 100) });
    }
    return { segments, groups: slots.map((g, i) => (i === 3 && groups.length > 4 ? 'other' : g)), data };
};

/**
 * An SVG path of a route fitted into a `size` square with `pad` around it (north up, longitudes shrunk by the
 * latitude so shapes keep their proportions). Empty when there is no route.
 */
export const routeThumbPath = (encoded: string | undefined, size = 40, pad = 4): string => {
    if (!encoded) return '';
    const pts = decodePolyline(encoded);
    if (pts.length < 2) return '';
    let s = Infinity, n = -Infinity, w = Infinity, e = -Infinity;
    for (const [lat, lon] of pts) { s = Math.min(s, lat); n = Math.max(n, lat); w = Math.min(w, lon); e = Math.max(e, lon); }
    const k = Math.cos((((s + n) / 2) * Math.PI) / 180);
    const spanX = (e - w) * k, spanY = n - s;
    const span = Math.max(spanX, spanY) || 1e-9;
    const scale = (size - pad * 2) / span;
    const offX = pad + (size - pad * 2 - spanX * scale) / 2;
    const offY = pad + (size - pad * 2 - spanY * scale) / 2;
    return pts.map(([lat, lon], i) => `${i ? 'L' : 'M'}${(offX + (lon - w) * k * scale).toFixed(1)} ${(offY + (n - lat) * scale).toFixed(1)}`).join('');
};

/** Activities grouped by calendar month (YYYY-MM), keeping the order they come in. */
export const byMonth = <T extends Act>(acts: T[]): { month: string; items: T[] }[] => {
    const out: { month: string; items: T[] }[] = [];
    for (const a of acts) {
        const month = a.startTime.slice(0, 7);
        const last = out[out.length - 1];
        if (last && last.month === month) last.items.push(a); else out.push({ month, items: [a] });
    }
    return out;
};

/** Activities whose name or sport contains every word of the query (case and accents ignored). */
export const searchActivities = <T extends Act>(acts: T[], query: string): T[] => {
    const fold = (s: string) => s.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase();
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return acts;
    return acts.filter(a => {
        const text = fold(`${a.name || ''} ${sportLabel(a.sport)} ${a.sport}`);
        return words.every(w => text.includes(w));
    });
};
