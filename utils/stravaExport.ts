/**
 * Hike, Bike, Run (D-09): reads a Strava bulk export ("Download or delete your account" → archive). The archive
 * has `activities.csv` (one row per activity: id, date, name, type, totals, and the file under `activities/`)
 * and the activity files themselves (.fit.gz, .gpx, .gpx.gz, .tcx.gz). Pure functions, no I/O.
 */
import type { SportActivity } from '../types';
import { normalizeSport, parseActivityFile, toSportActivity } from './activityFiles';

/** RFC 4180 CSV: quoted fields, doubled quotes, commas and newlines inside quotes, CRLF or LF, a leading BOM. */
export const parseCsv = (text: string): string[][] => {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let quoted = false;
    const s = text.replace(/^﻿/, '');
    for (let i = 0; i < s.length; i++) {
        const c = s[i];
        if (quoted) {
            if (c === '"') {
                if (s[i + 1] === '"') { field += '"'; i++; } else quoted = false;
            } else field += c;
        } else if (c === '"') quoted = true;
        else if (c === ',') { row.push(field); field = ''; }
        else if (c === '\n' || c === '\r') {
            if (c === '\r' && s[i + 1] === '\n') i++;
            row.push(field); field = '';
            if (row.length > 1 || row[0] !== '') rows.push(row);
            row = [];
        } else field += c;
    }
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
    return rows;
};

export interface StravaRow {
    id: string;
    name?: string;
    sport?: string;
    /** ISO date-time (the CSV's date is in UTC). */
    startTime?: string;
    /** Path inside the archive, e.g. activities/123.fit.gz. */
    filename?: string;
    distanceM?: number;
    movingTimeS?: number;
    elapsedTimeS?: number;
    elevationGainM?: number;
    avgHeartRate?: number;
    maxHeartRate?: number;
    calories?: number;
}

const MONTHS: Record<string, number> = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };

/** Strava's "Activity Date" ("Mar 14, 2021, 9:02:11 AM", UTC) or an ISO date-time, as ISO. */
export const parseStravaDate = (v: string | undefined): string | undefined => {
    if (!v) return undefined;
    const m = /^([A-Za-z]{3})[a-z]*\.? (\d{1,2}), (\d{4}),? (\d{1,2}):(\d{2})(?::(\d{2}))? ?([AP]M)?$/i.exec(v.trim());
    if (m) {
        const month = MONTHS[m[1].toLowerCase()];
        if (month === undefined) return undefined;
        let hour = Number(m[4]);
        const pm = m[7]?.toUpperCase();
        if (pm === 'PM' && hour < 12) hour += 12;
        if (pm === 'AM' && hour === 12) hour = 0;
        return new Date(Date.UTC(Number(m[3]), month, Number(m[2]), hour, Number(m[5]), Number(m[6] || 0))).toISOString();
    }
    const t = Date.parse(v);
    return /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(v.trim()) && Number.isFinite(t) ? new Date(t).toISOString() : undefined;
};

const number = (v: string | undefined): number | undefined => {
    if (v === undefined) return undefined;
    const s = v.trim().replace(/,/g, '');
    if (!s) return undefined;
    const n = Number(s);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
};

/**
 * The rows of activities.csv. Strava repeats some headers: the first "Distance" is in kilometres and a later one in
 * metres, and "Elapsed Time" appears twice (both seconds). A repeated header is read from its last copy.
 */
export const readActivitiesCsv = (text: string): StravaRow[] => {
    const [header, ...rows] = parseCsv(text);
    if (!header) return [];
    const cols = new Map<string, number[]>();
    header.forEach((h, i) => { const k = h.trim().toLowerCase(); cols.set(k, [...(cols.get(k) || []), i]); });
    const last = (name: string) => { const c = cols.get(name); return c ? c[c.length - 1] : undefined; };
    const idCol = last('activity id');
    if (idCol === undefined) throw new Error('activities.csv has no "Activity ID" column');
    const distanceCols = cols.get('distance') || [];
    const get = (row: string[], name: string) => { const i = last(name); return i === undefined ? undefined : row[i]; };
    return rows.map(row => {
        const id = (row[idCol] || '').trim();
        // One "Distance" column is kilometres; with two, the last is metres.
        const dist = distanceCols.length > 1 ? number(row[distanceCols[distanceCols.length - 1]]) : distanceCols.length === 1 ? scale(number(row[distanceCols[0]]), 1000) : undefined;
        return {
            id,
            name: get(row, 'activity name')?.trim() || undefined,
            sport: get(row, 'activity type')?.trim() || undefined,
            startTime: parseStravaDate(get(row, 'activity date')),
            filename: get(row, 'filename')?.trim() || undefined,
            distanceM: dist,
            movingTimeS: number(get(row, 'moving time')),
            elapsedTimeS: number(get(row, 'elapsed time')),
            elevationGainM: number(get(row, 'elevation gain')),
            avgHeartRate: number(get(row, 'average heart rate')),
            maxHeartRate: number(get(row, 'max heart rate')),
            calories: number(get(row, 'calories')),
        };
    }).filter(r => /^\d+$/.test(r.id));
};

const scale = (v: number | undefined, f: number) => (v === undefined ? undefined : v * f);

export const stravaActivityId = (stravaId: string) => `strava-${stravaId}`;

/**
 * One export row as a stored activity: from its file when the archive has one (track, device totals), else from
 * the CSV alone (manual entries and activities without GPS). Throws when neither gives a start time.
 */
export const activityFromRow = (row: StravaRow, file?: { name: string; bytes: Uint8Array }): SportActivity => {
    const meta = { id: stravaActivityId(row.id), source: 'export' as const, externalId: row.id, name: row.name, sport: row.sport };
    if (file) {
        const parsed = parseActivityFile(file.name, file.bytes);
        if (!parsed.startTime && row.startTime) parsed.startTime = row.startTime;
        const act = toSportActivity(parsed, meta);
        // Strava's own totals are what the member sees on Strava (it corrects GPS elevation and pauses), so they win;
        // the file fills only what the CSV leaves empty (e.g. heart rate in older exports).
        for (const k of ['distanceM', 'movingTimeS', 'elapsedTimeS', 'elevationGainM', 'avgHeartRate', 'maxHeartRate', 'calories'] as const) {
            if (row[k] !== undefined) act[k] = Math.round(row[k]! * 10) / 10;
        }
        return act;
    }
    if (!row.startTime) throw new Error('No file and no date');
    const act: SportActivity = { id: meta.id, sport: normalizeSport(row.sport), startTime: row.startTime, source: 'export', externalId: row.id };
    if (row.name) act.name = row.name.slice(0, 500);
    for (const k of ['distanceM', 'movingTimeS', 'elapsedTimeS', 'elevationGainM', 'avgHeartRate', 'maxHeartRate', 'calories'] as const) {
        if (row[k] !== undefined) act[k] = Math.round(row[k]! * 10) / 10;
    }
    return act;
};

/** Finds a file named in the CSV inside the archive (paths can differ in a leading folder). */
export const findArchiveFile = (names: string[], filename: string): string | undefined => {
    const want = filename.replace(/^\.?\//, '').toLowerCase();
    return names.find(n => n.toLowerCase() === want) || names.find(n => n.toLowerCase().endsWith(`/${want}`));
};
