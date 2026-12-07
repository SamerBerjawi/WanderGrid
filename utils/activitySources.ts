/**
 * Hike, Bike, Run (D-12): what each source recorded for an activity that reached WanderGrid from more than one (a run
 * on Strava and in Apple Health), side by side, with the differences and the extras marked. Pure functions over the
 * stored activity: its own figures, `alsoFrom` (the other sources' copies) and `filledFrom` (what it took from them).
 */
import type { ActivityFillable, SportActivity, SportActivitySource, SportActivitySummary } from '../types';
import { formatDistance, formatDuration } from './activityStats';

type Act = Pick<SportActivitySummary, 'id' | 'sport' | 'startTime' | 'source' | 'alsoFrom' | 'filledFrom'> & Partial<Pick<SportActivity, 'distanceM' | 'movingTimeS' | 'elapsedTimeS' | 'elevationGainM' | 'avgHeartRate' | 'maxHeartRate' | 'calories'>> & { hasTrack?: boolean; hasStreams?: boolean; track?: string; streams?: unknown };

/** A source's name as people know it. */
export const SOURCE_NAMES: Record<SportActivitySource, string> = { export: 'Strava export', strava: 'Strava', file: 'File', apple: 'Apple Health', manual: 'Added by hand' };
export const sourceName = (s: SportActivitySource | undefined) => SOURCE_NAMES[s || 'manual'] || 'Unknown';

type Metric = 'distanceM' | 'movingTimeS' | 'elapsedTimeS' | 'elevationGainM' | 'avgHeartRate' | 'maxHeartRate' | 'calories';
const METRICS: { key: Metric; label: string; format: (v: number) => string; /** Smaller differences are measuring noise, not a difference worth pointing at. */ same: (a: number, b: number) => boolean }[] = [
    { key: 'distanceM', label: 'Distance', format: formatDistance, same: (a, b) => Math.abs(a - b) <= Math.max(20, 0.01 * Math.max(a, b)) },
    { key: 'movingTimeS', label: 'Moving time', format: formatDuration, same: (a, b) => Math.abs(a - b) <= Math.max(30, 0.01 * Math.max(a, b)) },
    { key: 'elapsedTimeS', label: 'Elapsed time', format: formatDuration, same: (a, b) => Math.abs(a - b) <= Math.max(30, 0.01 * Math.max(a, b)) },
    { key: 'elevationGainM', label: 'Climb', format: v => `${Math.round(v).toLocaleString('en-US')} m`, same: (a, b) => Math.abs(a - b) <= Math.max(5, 0.05 * Math.max(a, b)) },
    { key: 'avgHeartRate', label: 'Avg heart rate', format: v => `${Math.round(v)} bpm`, same: (a, b) => Math.abs(a - b) <= 2 },
    { key: 'maxHeartRate', label: 'Max heart rate', format: v => `${Math.round(v)} bpm`, same: (a, b) => Math.abs(a - b) <= 2 },
    { key: 'calories', label: 'Calories', format: v => `${Math.round(v).toLocaleString('en-US')} kcal`, same: (a, b) => Math.abs(a - b) <= Math.max(10, 0.05 * Math.max(a, b)) },
];

export interface SourceColumn {
    id: string;
    source: SportActivitySource;
    name: string;
    /** The watch or app, when the source said. */
    device?: string;
    /** The activity's own source (the one shown), not a merged copy. */
    primary: boolean;
    hasTrack: boolean;
    hasStreams: boolean;
}

export interface SourceCell {
    /** Formatted value, or undefined when this source didn't record it. */
    text?: string;
    /** Signed difference from the shown value ("+1.2%", "−3 bpm"), when it differs. */
    delta?: string;
    /** The shown activity uses this source's value (it had none of its own). */
    used: boolean;
}

export interface SourceRow { key: Metric; label: string; cells: SourceCell[]; /** The sources disagree beyond measuring noise. */ differs: boolean; /** Only some sources recorded it. */ partial: boolean }

export interface SourceComparison {
    columns: SourceColumn[];
    rows: SourceRow[];
    /** Sentences on what came from where: "Heart rate and calories come from Apple Health (Apple Watch)." */
    notes: string[];
}

const percent = (v: number, ref: number) => `${v >= ref ? '+' : '−'}${Math.abs(((v - ref) / ref) * 100).toFixed(Math.abs((v - ref) / ref) < 0.1 ? 1 : 0)}%`;

const FILL_WORDS: Record<ActivityFillable, string> = {
    distanceM: 'distance', movingTimeS: 'moving time', elapsedTimeS: 'elapsed time', elevationGainM: 'climb', avgHeartRate: 'heart rate',
    maxHeartRate: 'heart rate', calories: 'calories', track: 'route', streams: 'charts', heartRateLine: 'heart-rate chart',
};
export const list = (words: string[]) => (words.length < 2 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`);

/** The comparison for an activity with other sources merged in; null when it has only its own. */
export const compareSources = (act: Act): SourceComparison | null => {
    const copies = act.alsoFrom || [];
    if (!copies.length) return null;
    const filled = act.filledFrom || {};
    const columns: SourceColumn[] = [
        { id: act.id, source: act.source || 'manual', name: sourceName(act.source), primary: true, hasTrack: (act.hasTrack ?? !!act.track) && !filled.track, hasStreams: (act.hasStreams ?? !!act.streams) && !filled.streams },
        ...copies.map(c => ({ id: c.id, source: c.source, name: sourceName(c.source), device: c.device, primary: false, hasTrack: !!c.hasTrack, hasStreams: !!c.hasStreams })),
    ];
    // The shown activity's own value: none for one it took from another source.
    const own = (k: Metric) => (filled[k] ? undefined : act[k]);
    const rows: SourceRow[] = [];
    for (const m of METRICS) {
        const values = [own(m.key), ...copies.map(c => c[m.key])];
        if (values.every(v => typeof v !== 'number')) continue;
        const shown = act[m.key];
        const known = values.filter((v): v is number => typeof v === 'number');
        const differs = known.some(v => !m.same(v, known[0]));
        const cells = values.map((v, i): SourceCell => {
            if (typeof v !== 'number') return { used: false };
            const used = i > 0 && !!filled[m.key] && typeof shown === 'number' && v === shown && columns[i].source === filled[m.key];
            const cell: SourceCell = { text: m.format(v), used };
            if (i > 0 && typeof shown === 'number' && shown > 0 && !used && !m.same(v, shown)) {
                cell.delta = /HeartRate$/.test(m.key) ? `${v >= shown ? '+' : '−'}${Math.round(Math.abs(v - shown))} bpm` : percent(v, shown);
            }
            return cell;
        });
        rows.push({ key: m.key, label: m.label, cells, differs, partial: known.length < values.length });
    }
    // What came from where, one sentence per source.
    const bySource = new Map<SportActivitySource, Set<string>>();
    for (const [k, src] of Object.entries(filled) as [ActivityFillable, SportActivitySource][]) {
        const words = bySource.get(src) || new Set<string>();
        words.add(FILL_WORDS[k]);
        bySource.set(src, words);
    }
    const notes = [...bySource.entries()].map(([src, words]) => {
        const device = copies.find(c => c.source === src && c.device)?.device;
        const what = list([...words]);
        return `${what[0].toUpperCase()}${what.slice(1)} ${words.size === 1 && !what.endsWith('s') ? 'comes' : 'come'} from ${sourceName(src)}${device ? ` (${device})` : ''}.`;
    });
    return { columns, rows, notes };
};

/** "Strava export and Apple Health": every source of an activity, for its subtitle. */
export const sourcesLine = (act: Pick<Act, 'source' | 'alsoFrom'>): string => {
    const names = [sourceName(act.source), ...(act.alsoFrom || []).map(c => sourceName(c.source))];
    return list([...new Set(names)]);
};

/* ---------------------------------------------------------- deleting by source ---------------------------------------------------------- */

/** What Settings > Data > Delete activities can remove: one source's activities, or all. */
export type DeleteScope = SportActivitySource | 'all';
const DELETE_ORDER: SportActivitySource[] = ['export', 'strava', 'apple', 'file', 'manual'];

type Owned = Pick<SportActivitySummary, 'id' | 'source' | 'ownerId' | 'alsoFrom'>;
const mine = (a: Owned, me: string | undefined) => !a.ownerId || a.ownerId === me;
/** Every source that recorded an activity: the one it shows, then the others merged into it. */
export const sourcesOf = (a: Pick<Owned, 'source' | 'alsoFrom'>): SportActivitySource[] => [...new Set([a.source || 'manual', ...(a.alsoFrom || []).map(c => c.source)])];
const recordedBy = (a: Owned, s: SportActivitySource) => sourcesOf(a).includes(s);

/** The caller's activities a scope touches (never someone else's shared ones): for a source, every one it recorded. */
export const idsToDelete = (acts: Owned[], scope: DeleteScope, me: string | undefined): string[] =>
    acts.filter(a => mine(a, me) && (scope === 'all' || recordedBy(a, scope))).map(a => a.id);

/**
 * The choices: every source the caller has, then All. `count` is how many activities that source recorded; `kept`
 * how many of them another source also recorded, so they stay (under that source) when this one is removed.
 */
export const deleteChoices = (acts: Owned[], me: string | undefined): { scope: DeleteScope; label: string; count: number; kept: number }[] => {
    const own = acts.filter(a => mine(a, me));
    const bySource = DELETE_ORDER.map(s => {
        const touched = own.filter(a => recordedBy(a, s));
        return { scope: s as DeleteScope, label: sourceName(s), count: touched.length, kept: touched.filter(a => sourcesOf(a).length > 1).length };
    }).filter(c => c.count > 0);
    return own.length ? [...bySource, { scope: 'all', label: 'All activities', count: own.length, kept: 0 }] : [];
};
