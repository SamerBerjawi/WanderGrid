/**
 * Hike, Bike, Run (D-09): imports a Strava bulk export (.zip) or single activity files (.fit, .gpx, .tcx, each
 * optionally .gz) into the activities collection. Everything is read and parsed in the browser; only the finished
 * activities go to WanderGrid's own server. Activities already imported are left alone, so a re-import adds only
 * what is new and never undoes the user's edits.
 */
import { unzip, type Unzipped } from 'fflate';
import type { SportActivity } from '../types';
import { ACTIVITY_FILE_PATTERN, parseActivityFile, toSportActivity, withinLimits } from '../utils/activityFiles';
import { activityFromRow, findArchiveFile, readActivitiesCsv } from '../utils/stravaExport';
import { withMissingCells } from '../utils/activityCells';
import { dataService } from './dataService';

export interface ImportProgress {
    phase: 'reading' | 'parsing' | 'saving';
    done: number;
    total: number;
}

export interface ImportReport {
    added: number;
    alreadyThere: number;
    withoutRoute: number;
    failed: { name: string; reason: string }[];
}

const tick = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const reason = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 200);

const unzipArchive = (bytes: Uint8Array): Promise<Unzipped> =>
    new Promise((resolve, reject) => {
        // Only the CSV and the activity files are inflated; photos and the rest of the archive are skipped.
        unzip(bytes, { filter: f => /(^|\/)activities\.csv$/i.test(f.name) || (/(^|\/)activities\//i.test(f.name) && ACTIVITY_FILE_PATTERN.test(f.name)) }, (err, data) => (err ? reject(err) : resolve(data)));
    });

/** Ids already stored, so an import only adds new activities. */
const existingIds = async (): Promise<Set<string>> => new Set(((await dataService.getActivities({ summary: true })) || []).map(a => a.id));

const save = async (list: SportActivity[], report: ImportReport, onProgress?: (p: ImportProgress) => void) => {
    onProgress?.({ phase: 'saving', done: 0, total: list.length });
    await dataService.saveActivities(list, saved => onProgress?.({ phase: 'saving', done: saved, total: list.length }));
    report.added = list.length;
    await fillMissingCells();
};

/**
 * Gives exploration cells to the caller's activities that have a route but no cells (imported before cells were
 * computed). Only their own activities are changed (local mode has no owners); returns how many were updated.
 */
export const fillMissingCells = async (): Promise<number> => {
    // Shared activities of other members come back too; the server would refuse changing those, so keep only our own.
    let me: string | undefined;
    try { me = JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.id; } catch { me = undefined; }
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
    const known = await existingIds();
    const report: ImportReport = { added: 0, alreadyThere: 0, withoutRoute: 0, failed: [] };
    const out: SportActivity[] = [];
    for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (i % 20 === 0) { onProgress?.({ phase: 'parsing', done: i, total: rows.length }); await tick(); }
        const id = `strava-${row.id}`;
        if (known.has(id)) { report.alreadyThere++; continue; }
        const path = row.filename ? findArchiveFile(names, row.filename) : undefined;
        try {
            const act = withinLimits(activityFromRow(row, path ? { name: path, bytes: entries[path] } : undefined));
            if (!act.track) report.withoutRoute++;
            out.push(act);
        } catch (e) {
            report.failed.push({ name: row.name || row.filename || row.id, reason: reason(e) });
        }
    }
    await save(out, report, onProgress);
    return report;
};

/** A stable id for a file import: the same recording imported twice is the same activity. */
export const fileActivityId = (act: Pick<SportActivity, 'startTime' | 'sport'>) => `file-${Date.parse(act.startTime)}-${act.sport.toLowerCase()}`;

/** Imports single FIT, GPX or TCX files (each optionally .gz). */
export const importActivityFiles = async (files: File[], onProgress?: (p: ImportProgress) => void): Promise<ImportReport> => {
    const known = await existingIds();
    const report: ImportReport = { added: 0, alreadyThere: 0, withoutRoute: 0, failed: [] };
    const out = new Map<string, SportActivity>();
    for (let i = 0; i < files.length; i++) {
        const f = files[i];
        onProgress?.({ phase: 'parsing', done: i, total: files.length });
        await tick();
        try {
            const parsed = parseActivityFile(f.name, new Uint8Array(await f.arrayBuffer()));
            const draft = toSportActivity(parsed, { id: 'pending', source: 'file' });
            const id = fileActivityId(draft);
            if (known.has(id) || out.has(id)) { report.alreadyThere++; continue; }
            const act = withinLimits({ ...draft, id, name: draft.name || f.name.replace(ACTIVITY_FILE_PATTERN, '') });
            if (!act.track) report.withoutRoute++;
            out.set(id, act);
        } catch (e) {
            report.failed.push({ name: f.name, reason: reason(e) });
        }
    }
    await save([...out.values()], report, onProgress);
    return report;
};
