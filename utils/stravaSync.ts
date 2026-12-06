/**
 * Hike, Bike, Run (D-10): the words and defaults of the Strava sync sheet. Pure functions; the sync itself runs on
 * the server (backend_files/strava.js).
 */
import type { StravaStatus } from '../types';

const DAY_MS = 86400000;

/**
 * The day the sync starts from unless the member picks another: the day of their newest activity (so the few after
 * their last export are filled in), or 30 days ago when they have none.
 */
export const defaultSyncFrom = (activities: { startTime: string }[], today: string): string => {
    let newest = '';
    for (const a of activities) if (a.startTime > newest) newest = a.startTime;
    const day = newest.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(day) && day <= today) return day;
    return new Date(Date.parse(`${today}T00:00:00Z`) - 30 * DAY_MS).toISOString().slice(0, 10);
};

/** "just now", "12 min ago", "3 h ago", "2 days ago". */
export const ago = (iso: string | null | undefined, now: number): string => {
    const t = iso ? Date.parse(iso) : NaN;
    if (!Number.isFinite(t)) return 'never';
    const min = Math.max(0, Math.round((now - t) / 60000));
    if (min < 1) return 'just now';
    if (min < 60) return `${min} min ago`;
    const h = Math.round(min / 60);
    if (h < 36) return `${h} h ago`;
    return `${Math.round(h / 24)} days ago`;
};

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** One line for the Strava row and sheet: connected or not, the last sync and what it added. */
export const stravaStatusLine = (s: StravaStatus | null, now: number): string => {
    if (!s) return 'Needs the server';
    if (!s.available) return 'Not set up';
    if (s.revoked) return 'Connect again';
    if (!s.connected) return 'Not connected';
    if (s.syncing) return 'Syncing…';
    if (s.lastError && !s.pendingMore) return 'Sync failed';
    if (s.pendingMore) return 'Catching up';
    if (!s.lastSyncAt) return 'Connected';
    const added = s.lastResult?.added ? `, ${plural(s.lastResult.added, 'new activity', 'new activities')}` : '';
    return `Synced ${ago(s.lastSyncAt, now)}${added}`;
};

/** How new activities arrive, in words. */
export const stravaCadence = (s: Pick<StravaStatus, 'realtime' | 'pollMinutes'>): string =>
    s.realtime ? 'New activities arrive within a minute of saving them on Strava.' : `WanderGrid checks Strava for new activities every ${s.pollMinutes} minutes.`;

/** What the page says after Strava sends the browser back (`/activities?strava=…`). */
export const STRAVA_RETURN: Record<string, { ok: boolean; message: string }> = {
    connected: { ok: true, message: 'Strava is connected. Your activities are syncing.' },
    denied: { ok: false, message: 'Strava was not connected: access was not allowed.' },
    scope: { ok: false, message: 'Strava was not connected: allow "View data about your activities" (including private ones) and try again.' },
    expired: { ok: false, message: 'That Strava sign-in took too long or was already used. Try again.' },
    taken: { ok: false, message: 'That Strava account is already connected to another member.' },
    error: { ok: false, message: "Strava couldn't be connected. Try again in a moment." },
};
