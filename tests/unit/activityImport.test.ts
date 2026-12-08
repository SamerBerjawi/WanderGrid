// Hike, Bike, Run (D-09): reading a Strava bulk export. The archive, CSV and tracks here are all made up.
import { describe, expect, it, vi } from 'vitest';
import { gzipSync, strToU8, zipSync } from 'fflate';
import { activityFromRow, findArchiveFile, parseCsv, parseStravaDate, readActivitiesCsv } from '../../utils/stravaExport';
import { importActivityFiles, importStravaExport } from '../../services/activityImport';
import { dataService } from '../../services/dataService';
import { buildFit, gpx } from './activityFixtures';

// The real export repeats "Elapsed Time" and "Distance" (first in km, later in metres).
const CSV = [
    'Activity ID,Activity Date,Activity Name,Activity Type,Activity Description,Elapsed Time,Distance,Max Heart Rate,Relative Effort,Commute,Filename,Elapsed Time,Moving Time,Distance,Elevation Gain,Average Heart Rate,Calories',
    '1001,"May 2, 2026, 7:30:00 AM","Gravel, then coffee",Ride,"",110,"0.34",150,,false,activities/1001.fit.gz,110.0,100.0,335.0,12.0,146.0,25',
    '1002,"May 3, 2026, 6:05:10 PM",Made-up loop,Run,,100,"0.33",,,false,activities/1002.gpx,100.0,100.0,333.0,9.0,,',
    '1003,"Dec 31, 2025, 12:15:00 AM",Treadmill,Run,,1800,"5.00",,,false,,1800.0,1790.0,5000.0,0,,300',
    '1004,"Jan 9, 2026, 9:00:00 AM",Lost file,Walk,,600,"1.00",,,false,activities/1004.tcx.gz,600,600,1000,,,',
].join('\r\n');

const archive = () => zipSync({
    'export_123/activities.csv': strToU8(CSV),
    'export_123/activities/1001.fit.gz': gzipSync(buildFit()),
    'export_123/activities/1002.gpx': strToU8(gpx),
    'export_123/media/photo.jpg': new Uint8Array([1, 2, 3]),
});
const asBlob = (bytes: Uint8Array) => ({ arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }) as unknown as Blob;

describe('stravaExport', () => {
    it('parses quoted CSV with commas, doubled quotes and CRLF', () => {
        expect(parseCsv('a,b\r\n"x, y","say ""hi"""\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']]);
    });

    it('reads Strava dates as UTC', () => {
        expect(parseStravaDate('May 3, 2026, 6:05:10 PM')).toBe('2026-05-03T18:05:10.000Z');
        expect(parseStravaDate('Dec 31, 2025, 12:15:00 AM')).toBe('2025-12-31T00:15:00.000Z');
        expect(parseStravaDate('2026-05-02 07:30:00')).toBeDefined();
        expect(parseStravaDate('yesterday')).toBeUndefined();
    });

    it('reads the repeated columns from their last copy (metres, seconds)', () => {
        const rows = readActivitiesCsv(CSV);
        expect(rows).toHaveLength(4);
        expect(rows[0]).toMatchObject({ id: '1001', name: 'Gravel, then coffee', sport: 'Ride', distanceM: 335, elapsedTimeS: 110, movingTimeS: 100, avgHeartRate: 146, maxHeartRate: 150, calories: 25, filename: 'activities/1001.fit.gz' });
        expect(rows[2].filename).toBeUndefined();
        expect(readActivitiesCsv('Activity ID,Distance\n7,"2.5"\n')[0].distanceM).toBe(2500);
    });

    it('builds an activity from the CSV alone when there is no file', () => {
        const act = activityFromRow(readActivitiesCsv(CSV)[2]);
        expect(act).toEqual({ id: 'strava-1003', sport: 'Run', name: 'Treadmill', startTime: '2025-12-31T00:15:00.000Z', source: 'export', externalId: '1003', distanceM: 5000, movingTimeS: 1790, elapsedTimeS: 1800, elevationGainM: 0, calories: 300 });
    });

    it("prefers Strava's totals over what the track gives", () => {
        const act = activityFromRow({ id: '5', sport: 'Run', startTime: '2026-05-02T07:30:00.000Z', elevationGainM: 50, distanceM: 400 }, { name: 'activities/5.gpx', bytes: strToU8(gpx) });
        expect(act).toMatchObject({ elevationGainM: 50, distanceM: 400, movingTimeS: 100, avgHeartRate: 145 });
        expect(act.track).toBeTruthy();
    });

    it('finds files under a leading folder', () => {
        expect(findArchiveFile(['export_1/activities/9.gpx'], 'activities/9.gpx')).toBe('export_1/activities/9.gpx');
        expect(findArchiveFile(['activities/9.gpx'], 'activities/9.gpx')).toBe('activities/9.gpx');
        expect(findArchiveFile(['x/activities/19.gpx'], 'activities/9.gpx')).toBeUndefined();
    });
});

describe('activityImport', () => {
    it('imports a Strava export, skipping what is already there and reporting what failed', async () => {
        vi.spyOn(dataService, 'getActivities').mockResolvedValue([{ id: 'strava-1002', sport: 'Run', startTime: '2026-05-03T18:05:10Z', hasTrack: true, cellCount: 0 }]);
        const save = vi.spyOn(dataService, 'saveActivities').mockResolvedValue();
        const report = await importStravaExport(asBlob(archive()));
        // 1004 names a file the archive lacks, so it comes in from the CSV alone, like 1003.
        // 1002 was imported before streams were kept: it gets them from its file, and nothing else changes.
        expect(report).toEqual({ added: 3, alreadyThere: 1, enriched: 1, withoutRoute: 2, matched: 0, failed: [] });
        const enriched = save.mock.calls[1][0];
        expect(enriched.map(a => a.id)).toEqual(['strava-1002']);
        expect(enriched[0]).toMatchObject({ sport: 'Run', startTime: '2026-05-03T18:05:10Z' });
        expect(enriched[0].streams?.d.length).toBe(11);
        expect(enriched[0].streams?.hr?.[0]).toBe(140);
        const saved = save.mock.calls[0][0];
        expect(saved.map(a => a.id)).toEqual(['strava-1001', 'strava-1003', 'strava-1004']);
        const ride = saved.find(a => a.id === 'strava-1001')!;
        expect(ride).toMatchObject({ name: 'Gravel, then coffee', sport: 'Ride', source: 'export', externalId: '1001', distanceM: 335 });
        expect(ride.track).toBeTruthy();
    });

    it('leaves activities that already have streams, or belong to someone else, alone', async () => {
        localStorage.setItem('wandergrid_session_user', JSON.stringify({ id: 'me' }));
        vi.spyOn(dataService, 'getActivities').mockResolvedValue([
            { id: 'strava-1001', ownerId: 'someone-else', sport: 'Ride', startTime: '2026-05-02T07:30:00Z', hasTrack: true, cellCount: 1, shared: true },
            { id: 'strava-1002', ownerId: 'me', sport: 'Run', startTime: '2026-05-03T18:05:10Z', hasTrack: true, cellCount: 1, hasStreams: true },
        ]);
        const save = vi.spyOn(dataService, 'saveActivities').mockResolvedValue();
        const report = await importStravaExport(asBlob(archive()));
        expect(report.enriched).toBe(0);
        expect(save.mock.calls.every(([list]) => list.every(a => a.id !== 'strava-1001' && a.id !== 'strava-1002'))).toBe(true);
        localStorage.removeItem('wandergrid_session_user');
    });

    it('refuses an archive without activities.csv', async () => {
        vi.spyOn(dataService, 'getActivities').mockResolvedValue([]);
        await expect(importStravaExport(asBlob(zipSync({ 'notes.txt': strToU8('hi') })))).rejects.toThrow(/activities\.csv/);
    });

    it('imports single files once, by recording start and sport', async () => {
        vi.spyOn(dataService, 'getActivities').mockResolvedValue([]);
        const save = vi.spyOn(dataService, 'saveActivities').mockResolvedValue();
        const file = (name: string, bytes: Uint8Array) => ({ name, arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) }) as unknown as File;
        const report = await importActivityFiles([file('a.fit', buildFit()), file('copy.fit.gz', gzipSync(buildFit())), file('run.gpx', strToU8(gpx)), file('bad.gpx', strToU8('nope'))]);
        expect(report.added).toBe(2);
        expect(report.alreadyThere).toBe(1);
        expect(report.failed.map(f => f.name)).toEqual(['bad.gpx']);
        const saved = save.mock.calls[0][0];
        expect(saved.map(a => a.id)).toEqual([`file-${Date.UTC(2026, 4, 2, 7, 30)}-ride`, `file-${Date.UTC(2026, 4, 2, 7, 30)}-run`]);
        expect(saved[1].name).toBe('Made-up loop');
    });

    it('a re-import leaves a linked workout as it is and only adds missing streams, keeping the trip link (WG-21)', async () => {
        const id = `file-${Date.UTC(2026, 4, 2, 7, 30)}-run`;
        const link = { tripId: 'trip-1', day: '2026-05-02', placeIds: ['place-1'], linkedAt: '2026-05-04T10:00:00.000Z' };
        const stored = { id, sport: 'Run', startTime: '2026-05-02T07:30:00.000Z', source: 'file' as const, trip: link };
        vi.spyOn(dataService, 'getActivities').mockImplementation(async (opts?: any) => (opts?.summary ? [{ ...stored, hasTrack: false, cellCount: 0, hasStreams: false }] : [stored]) as any);
        const save = vi.spyOn(dataService, 'saveActivities').mockResolvedValue();
        const file = { name: 'run.gpx', arrayBuffer: async () => strToU8(gpx).buffer } as unknown as File;
        const report = await importActivityFiles([file]);
        expect(report.added).toBe(0);
        const updates = save.mock.calls.flatMap(c => c[0]).filter(a => a.id === id);
        expect(updates.length).toBeGreaterThan(0);
        for (const u of updates) expect(u.trip).toEqual(link);
    });
});
