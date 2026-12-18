/**
 * Hike, Bike, Run (D-09): imports a Strava bulk export (.zip), an Apple Health export (.zip, D-12) or single
 * activity files (.fit, .gpx, .tcx, each optionally .gz) into the activities collection. Everything is read and parsed in the browser; only the finished
 * activities go to WanderGrid's own server. Activities already imported are left alone, so a re-import adds only
 * what is new and never undoes the user's edits; the one exception is an activity imported before streams were kept,
 * which gets its streams (charts and splits) from the file and nothing else.
 */
import { unzip, type Unzipped } from 'fflate';
import type { ActivityStreams, SportActivity, SportActivitySummary } from '../types';
import { ACTIVITY_FILE_PATTERN, parseActivityFile, parseGpx, stripActivityExtension, toSportActivity, withinLimits } from '../utils/activityFiles';
import { activityFromRow, findArchiveFile, readActivitiesCsv } from '../utils/stravaExport';
import { withMissingCells } from '../utils/activityCells';
import { buildStreams } from '../utils/activityStreams';
import { dataService } from './dataService';
import { openZip } from './zipReader';
import { appleActivityId, findRouteFile, HealthXmlReader, withWorkoutExtras, workoutToParsed } from '../utils/healthExport';
import { ActivityMatcher } from '../utils/activityMatch';
import { knownIds, mergeDuplicate } from '../utils/activityMerge';
import type { TrackPoint } from '../utils/activityTrack';

export interface ImportProgress {
    phase: 'reading' | 'parsing' | 'saving';
    done: number;
    total: number;
    /** What done and total count when not activities (an Apple Health export is read by the megabyte). */
    unit?: 'MB';
}

export interface ImportReport {
    added: number;
    alreadyThere: number;
    /** Activities already here that got their streams from this import. */
    enriched: number;
    withoutRoute: number;
    /** Activities not added because one from another source is the same workout; merged into it instead (D-12). */
    matched?: number;
    failed: { name: string; reason: string }[];
}

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

const unzipArchive = (bytes: Uint8Array): Promise<Unzipped> =>
    new Promise((resolve, reject) => {
        // Only the CSV and the activity files are inflated; photos and the rest of the archive are skipped.
        unzip(bytes, { filter: f => /(^|\/)activities\.csv$/i.test(f.name) || (/(^|\/)activities\//i.test(f.name) && ACTIVITY_FILE_PATTERN.test(f.name)) }, (err, data) => (err ? reject(err) : resolve(data)));
    });

/**
 * Activities already stored, by id, so an import only adds new ones (and fills in missing streams). An activity is
 * also found under the ids of the other sources merged into it (D-12).
 */
const existing = async (): Promise<Map<string, SportActivitySummary>> => {
    const map = new Map<string, SportActivitySummary>();
    for (const a of ((await dataService.getActivities({ summary: true })) as SportActivitySummary[]) || []) for (const id of knownIds(a)) if (!map.has(id) || id === a.id) map.set(id, a);
    return map;
};

/**
 * Keeps one activity per workout across sources while importing (D-12): `take` says whether an incoming activity is
 * the same workout as a stored one or one taken earlier in this import, and remembers it for merging.
 */
class Duplicates {
    private matcher: ActivityMatcher<SportActivitySummary | SportActivity>;
    /** Stored activity id → the incoming copies to merge into it. */
    private toStored = new Map<string, { act: SportActivity; device?: string }[]>();
    count = 0;

    constructor(known: Map<string, SportActivitySummary>, private me: string | undefined, private fresh: Map<string, SportActivity>) {
        const own = new Set([...known.values()].filter(a => !a.ownerId || a.ownerId === me));
        this.matcher = new ActivityMatcher<SportActivitySummary | SportActivity>([...own]);
    }

    /** True when `act` duplicates something: it is then merged, not added. Otherwise it is indexed as new. */
    take(act: SportActivity, device?: string): boolean {
        const match = this.matcher.find(act, this.me);
        if (!match) { this.matcher.add(act); return false; }
        this.count++;
        const pending = this.fresh.get(match.id);
        if (pending) this.fresh.set(match.id, mergeDuplicate(pending, act, device) || pending);
        else this.toStored.set(match.id, [...(this.toStored.get(match.id) || []), { act, device }]);
        return true;
    }

    /** Merges the duplicates into the stored activities they match. Returns how many stored activities changed. */
    async apply(): Promise<number> {
        if (!this.toStored.size) return 0;
        const all = (await dataService.getActivities()) as SportActivity[];
        const updated: SportActivity[] = [];
        for (const a of all) {
            const incoming = this.toStored.get(a.id);
            if (!incoming || (a.ownerId && a.ownerId !== this.me)) continue;
            const merged = incoming.reduce<SportActivity>((acc, x) => mergeDuplicate(acc, x.act, x.device) || acc, a);
            if (merged !== a) updated.push(merged);
        }
        if (updated.length) await dataService.saveActivities(updated);
        return updated.length;
    }
}

/** Whether a stored activity is the caller's own and still lacks streams, so a re-import may add them. */
const wantsStreams = (a: SportActivitySummary | undefined, me: string | undefined) => !!a && !a.hasStreams && (!a.ownerId || a.ownerId === me);
const myId = (): string | undefined => {
    try { return JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.id; } catch { return undefined; }
};

const save = async (list: SportActivity[], streams: Map<string, ActivityStreams>, report: ImportReport, onProgress?: (p: ImportProgress) => void, dupes?: Duplicates) => {
    onProgress?.({ phase: 'saving', done: 0, total: list.length });
    await dataService.saveActivities(list, saved => onProgress?.({ phase: 'saving', done: saved, total: list.length }));
    report.added = list.length;
    report.enriched = await addStreams(streams);
    if (dupes) { report.matched = dupes.count; await dupes.apply(); }
    await fillMissingCells();
};

/** Adds streams to activities already stored, changing nothing else on them. Returns how many were updated. */
const addStreams = async (streams: Map<string, ActivityStreams>): Promise<number> => {
    if (!streams.size) return 0;
    const all = (await dataService.getActivities()) as SportActivity[];
    const updated = all.filter(a => streams.has(a.id) && !a.streams).map(a => ({ ...a, streams: streams.get(a.id)! }));
    if (updated.length) await dataService.saveActivities(updated);
    return updated.length;
};

/**
 * Gives exploration cells to the caller's activities that have a route but no cells (imported before cells were
 * computed). Only their own activities are changed (local mode has no owners); returns how many were updated.
 */
export const fillMissingCells = async (): Promise<number> => {
    // Shared activities of other members come back too; the server would refuse changing those, so keep only our own.
    const me = myId();
    const all = (await dataService.getActivities()) as SportActivity[];
    const updated = withMissingCells(all.filter(a => !a.ownerId || a.ownerId === me));
    if (updated.length) await dataService.saveActivities(updated);
    return updated.length;
};

/** Imports a Strava bulk export archive. */
export const importStravaExport = async (file: Blob, onProgress?: (p: ImportProgress) => void): Promise<ImportReport> => {
    onProgress?.({ phase: 'reading', done: 0, total: 1 });
    const entries = await unzipArchive(new Uint8Array(await file.arrayBuffer()));
    const names = Object.keys(entries);
    const csvName = names.find(n => /(^|\/)activities\.csv$/i.test(n));
    if (!csvName) throw new Error('This is not a Strava export: activities.csv is missing.');
    const rows = readActivitiesCsv(new TextDecoder().decode(entries[csvName]));
    const known = await existing();
    const me = myId();
    const report: ImportReport = { added: 0, alreadyThere: 0, enriched: 0, withoutRoute: 0, matched: 0, failed: [] };
    const out = new Map<string, SportActivity>();
    const dupes = new Duplicates(known, me, out);
    const streams = new Map<string, ActivityStreams>();
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (i % 20 === 0) { onProgress?.({ phase: 'parsing', done: i, total: rows.length }); await tick(); }
        const id = `strava-${row.id}`;
        const path = row.filename ? findArchiveFile(names, row.filename) : undefined;
        if (known.has(id)) {
            report.alreadyThere++;
            if (path && wantsStreams(known.get(id), me)) {
                try {
                    const s = buildStreams(parseActivityFile(path, entries[path]).points);
                    if (s) streams.set(id, s);
                } catch { /* the activity stays as it is */ }
            }
            continue;
        }
        try {
            const act = withinLimits(activityFromRow(row, path ? { name: path, bytes: entries[path] } : undefined));
            if (dupes.take(act)) continue;
            if (!act.track) report.withoutRoute++;
            out.set(act.id, act);
        } catch (e) {
            report.failed.push({ name: row.name || row.filename || row.id, reason: reason(e) });
        }
    }
    await save([...out.values()], streams, report, onProgress, dupes);
    return report;
};

/** A stable id for a file import: the same recording imported twice is the same activity. */
export const fileActivityId = (act: Pick<SportActivity, 'startTime' | 'sport'>) => `file-${Date.parse(act.startTime)}-${act.sport.toLowerCase()}`;

/** Imports single FIT, GPX or TCX files (each optionally .gz). */
export const importActivityFiles = async (files: File[], onProgress?: (p: ImportProgress) => void): Promise<ImportReport> => {
    const known = await existing();
    const me = myId();
    const report: ImportReport = { added: 0, alreadyThere: 0, enriched: 0, withoutRoute: 0, matched: 0, failed: [] };
    const out = new Map<string, SportActivity>();
    const dupes = new Duplicates(known, me, out);
    const streams = new Map<string, ActivityStreams>();
    for (let i = 0; i < files.length; i++) {
        const f = files[i];
        onProgress?.({ phase: 'parsing', done: i, total: files.length });
        await tick();
        try {
            const parsed = parseActivityFile(f.name, new Uint8Array(await f.arrayBuffer()));
            const draft = toSportActivity(parsed, { id: 'pending', source: 'file' });
            const id = fileActivityId(draft);
            if (known.has(id) || out.has(id)) {
                report.alreadyThere++;
                if (draft.streams && wantsStreams(known.get(id), me)) streams.set(id, draft.streams);
                continue;
            }
            const act = withinLimits({ ...draft, id, name: draft.name || stripActivityExtension(f.name) });
            if (dupes.take(act)) continue;
            if (!act.track) report.withoutRoute++;
            out.set(id, act);
        } catch (e) {
            report.failed.push({ name: f.name, reason: reason(e) });
        }
    }
    await save([...out.values()], streams, report, onProgress, dupes);
    return report;
};

const MB = 1024 * 1024;

/**
 * Imports an Apple Health export (D-12): every workout, whatever the sport, with its route and the heart rate the
 * watch measured during it. The archive is read a piece at a time (exports run to gigabytes) and only export.xml and
 * the route files are opened. A workout already here (same id) is skipped; one that duplicates an activity from another
 * source (same time and sport, `utils/activityMatch.ts`) is merged into it (`utils/activityMerge.ts`), not added.
 */
export const importAppleHealth = async (file: Blob, onProgress?: (p: ImportProgress) => void): Promise<ImportReport> => {
    onProgress?.({ phase: 'reading', done: 0, total: 1 });
    const zip = await openZip(file);
    const names = zip.entries.map(e => e.name);
    const xml = zip.entries.find(e => /(^|\/)export\.xml$/i.test(e.name));
    if (!xml) throw new Error('This is not an Apple Health export: export.xml is missing.');

    const reader = new HealthXmlReader();
    const text = new TextDecoder();
    const totalMb = Math.max(1, Math.round(xml.compressedSize / MB));
    let lastTick = 0;
    await zip.stream(xml, chunk => reader.push(text.decode(chunk, { stream: true })), async read => {
        onProgress?.({ phase: 'reading', done: Math.round(read / MB), total: totalMb, unit: 'MB' });
        // Let the page repaint now and then; reading itself is already asynchronous.
        if (read - lastTick >= 32 * MB) { lastTick = read; await tick(); }
    });
    reader.push(text.decode());
    reader.end();

    const known = await existing();
    const me = myId();
    const report: ImportReport = { added: 0, alreadyThere: 0, enriched: 0, withoutRoute: 0, matched: 0, failed: [] };
    const out = new Map<string, SportActivity>();
    const dupes = new Duplicates(known, me, out);
    const workouts = reader.workouts.sort((a, b) => a.start - b.start);
    for (let i = 0; i < workouts.length; i++) {
        const w = workouts[i];
        if (i % 10 === 0) { onProgress?.({ phase: 'parsing', done: i, total: workouts.length }); await tick(); }
        const id = appleActivityId(w);
        if (known.has(id) || out.has(id)) { report.alreadyThere++; continue; }
        try {
            let points: TrackPoint[] = [];
            for (const path of w.routes) {
                const name = findRouteFile(names, path);
                const entry = name ? zip.entries.find(e => e.name === name) : undefined;
                if (entry) points = points.concat(parseGpx(new TextDecoder().decode(await zip.read(entry))).points);
            }
            const heartRate = reader.heartRate.between(w.start, w.end, w.sourceName);
            const act = withinLimits(withWorkoutExtras(toSportActivity(workoutToParsed(w, points, heartRate), { id, source: 'apple' }), w));
            if (dupes.take(act, w.device)) continue;
            if (!act.track) report.withoutRoute++;
            out.set(id, act);
        } catch (e) {
            report.failed.push({ name: `${w.type.replace(/^HKWorkoutActivityType/, '')} ${new Date(w.start).toISOString().slice(0, 16).replace('T', ' ')}`, reason: reason(e) });
        }
    }
    await save([...out.values()], new Map(), report, onProgress, dupes);
    return report;
};
