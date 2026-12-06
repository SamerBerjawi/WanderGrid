import { describe, expect, it } from 'vitest';
import { ago, defaultSyncFrom, stravaCadence, stravaStatusLine, STRAVA_RETURN } from '../../utils/stravaSync';
import type { StravaStatus } from '../../types';

const base: StravaStatus = {
    available: true, connected: true, revoked: false, athleteName: 'A', syncFrom: '2026-11-01', lastSyncAt: null, lastResult: null,
    lastError: null, syncing: false, pendingMore: false, realtime: false, pollMinutes: 15,
};
const now = Date.parse('2026-12-06T12:00:00Z');

describe('Strava sync sheet', () => {
    it('syncs from the day of the newest activity, else 30 days back', () => {
        expect(defaultSyncFrom([{ startTime: '2026-10-01T08:00:00Z' }, { startTime: '2026-11-28T17:30:00Z' }], '2026-12-06')).toBe('2026-11-28');
        expect(defaultSyncFrom([], '2026-12-06')).toBe('2026-11-06');
        expect(defaultSyncFrom([{ startTime: '2027-01-01T00:00:00Z' }], '2026-12-06')).toBe('2026-11-06');
    });

    it('describes the connection in one line', () => {
        expect(stravaStatusLine(null, now)).toBe('Needs the server');
        expect(stravaStatusLine({ ...base, available: false }, now)).toBe('Not set up');
        expect(stravaStatusLine({ ...base, connected: false }, now)).toBe('Not connected');
        expect(stravaStatusLine({ ...base, connected: false, revoked: true }, now)).toBe('Connect again');
        expect(stravaStatusLine({ ...base, syncing: true }, now)).toBe('Syncing…');
        expect(stravaStatusLine({ ...base, lastError: 'Strava answered 500' }, now)).toBe('Sync failed');
        expect(stravaStatusLine({ ...base, lastError: 'Paused', pendingMore: true }, now)).toBe('Catching up');
        expect(stravaStatusLine({ ...base, lastSyncAt: '2026-12-06T11:48:00Z', lastResult: { added: 2, alreadyThere: 0, at: '' } }, now)).toBe('Synced 12 min ago, 2 new activities');
        expect(stravaStatusLine({ ...base, lastSyncAt: '2026-12-06T11:59:50Z', lastResult: { added: 0, alreadyThere: 3, at: '' } }, now)).toBe('Synced just now');
    });

    it('says how often new activities arrive', () => {
        expect(stravaCadence({ realtime: true, pollMinutes: 360 })).toMatch(/within a minute/);
        expect(stravaCadence({ realtime: false, pollMinutes: 15 })).toMatch(/every 15 minutes/);
    });

    it('reads times and return codes', () => {
        expect(ago('2026-12-04T12:00:00Z', now)).toBe('2 days ago');
        expect(ago(null, now)).toBe('never');
        expect(STRAVA_RETURN.connected.ok).toBe(true);
        expect(STRAVA_RETURN.taken.ok).toBe(false);
    });
});
