// Hike, Bike, Run (D-12): reading an Apple Health export. Every workout, route and sample here is made up.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { appleSport, appleTime, HealthXmlReader, HeartRateSamples, tagAttributes, withHeartRate } from '../../utils/healthExport';
import { ActivityMatcher, matchScore, sportsAgree } from '../../utils/activityMatch';
import { findCentralDirectory, readCentralDirectory, readZip64End, localDataStart } from '../../utils/zipEntries';
import { openZip } from '../../services/zipReader';
import { importAppleHealth } from '../../services/activityImport';
import { dataService } from '../../services/dataService';
import { sportLabel } from '../../utils/activityStats';
import { line } from './activityFixtures';
// jsdom's Blob can't be read; a picked File in a browser is a Blob that can, like Node's.
import { Blob as NodeBlob } from 'node:buffer';
const asFile = (bytes: Uint8Array) => new NodeBlob([bytes]) as unknown as Blob;

// The made-up track from activityFixtures starts 2026-05-02 07:30:00Z and lasts 100 s; in Brussels that is 09:30 +0200.
const routeGpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="Apple Health Export" xmlns="http://www.topografix.com/GPX/1/1">
<metadata><time>2026-05-02T07:30:00Z</time></metadata>
<trk><name>Route 2026-05-02 9:30am</name><trkseg>
${line().map(p => `<trkpt lon="${p.lon}" lat="${p.lat}"><ele>${p.ele}</ele><time>${new Date(p.t!).toISOString()}</time><extensions><speed>3.3</speed><course>0</course><hAcc>4</hAcc><vAcc>3</vAcc></extensions></trkpt>`).join('\n')}
</trkseg></trk></gpx>`;

const hr = (time: string, value: number, source = 'Made-up Watch') =>
    `<Record type="HKQuantityTypeIdentifierHeartRate" sourceName="${source}" unit="count/min" creationDate="${time}" startDate="${time}" endDate="${time}" value="${value}">
  <MetadataEntry key="HKMetadataKeyHeartRateMotionContext" value="2"/>
 </Record>`;

const exportXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE HealthData [
<!-- HealthKit Export Version: 14 -->
<!ELEMENT HealthData (ExportDate,Me,(Record|Workout)*)>
<!ATTLIST HealthData locale CDATA #REQUIRED>
<!ATTLIST Workout workoutActivityType CDATA #REQUIRED duration CDATA #IMPLIED>
]>
<HealthData locale="en_BE">
 <ExportDate value="2026-06-01 10:00:00 +0200"/>
 <Me HKCharacteristicTypeIdentifierBiologicalSex="HKBiologicalSexNotSet"/>
 <Record type="HKQuantityTypeIdentifierStepCount" sourceName="Made-up Phone" unit="count" startDate="2026-05-02 09:00:00 +0200" endDate="2026-05-02 09:01:00 +0200" value="80"/>
 <Record type="HKQuantityTypeIdentifierHeartRateVariabilitySDNN" sourceName="Made-up Watch" unit="ms" startDate="2026-05-02 09:30:10 +0200" endDate="2026-05-02 09:30:10 +0200" value="60">
  <HeartRateVariabilityMetadataList><InstantaneousBeatsPerMinute bpm="61" time="9:30:10,1 AM"/></HeartRateVariabilityMetadataList>
 </Record>
 ${hr('2026-05-02 09:30:05 +0200', 120)}
 ${hr('2026-05-02 09:30:05 +0200', 99, 'Made-up Ring')}
 ${hr('2026-05-02 09:30:50 +0200', 130)}
 ${hr('2026-05-02 09:31:35 +0200', 140)}
 <Workout workoutActivityType="HKWorkoutActivityTypeWalking" duration="1.5" durationUnit="min" sourceName="Made-up Watch" sourceVersion="10.0" device="&lt;&lt;HKDevice: 0x1&gt;, name:Apple Watch, manufacturer:Apple Inc., model:Watch&gt;" creationDate="2026-05-02 09:32:00 +0200" startDate="2026-05-02 09:30:00 +0200" endDate="2026-05-02 09:31:40 +0200">
  <MetadataEntry key="HKIndoorWorkout" value="0"/>
  <MetadataEntry key="HKTimeZone" value="Europe/Brussels"/>
  <MetadataEntry key="HKElevationAscended" value="1100 cm"/>
  <WorkoutEvent type="HKWorkoutEventTypePause" date="2026-05-02 09:31:00 +0200"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierActiveEnergyBurned" startDate="2026-05-02 09:30:00 +0200" endDate="2026-05-02 09:31:40 +0200" sum="12.5" unit="kcal"/>
  <WorkoutStatistics type="HKQuantityTypeIdentifierDistanceWalkingRunning" startDate="2026-05-02 09:30:00 +0200" endDate="2026-05-02 09:31:40 +0200" sum="0.34" unit="km"/>
  <WorkoutRoute sourceName="Made-up Watch" creationDate="2026-05-02 09:32:00 +0200" startDate="2026-05-02 09:30:00 +0200" endDate="2026-05-02 09:31:40 +0200">
   <MetadataEntry key="HKMetadataKeySyncVersion" value="2"/>
   <FileReference path="/workout-routes/route_2026-05-02_9.30am.gpx"/>
  </WorkoutRoute>
 </Workout>
 <Workout workoutActivityType="HKWorkoutActivityTypeYoga" duration="30" durationUnit="min" totalEnergyBurned="90" totalEnergyBurnedUnit="kcal" sourceName="Made-up Watch" startDate="2026-05-03 18:00:00 +0200" endDate="2026-05-03 18:30:00 +0200">
  <WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" startDate="2026-05-03 18:00:00 +0200" endDate="2026-05-03 18:30:00 +0200" average="95.4" minimum="70" maximum="121" unit="count/min"/>
 </Workout>
 <Workout workoutActivityType="HKWorkoutActivityTypeRunning" duration="40" durationUnit="min" totalDistance="8" totalDistanceUnit="km" sourceName="Strava" startDate="2026-05-04 07:00:30 +0200" endDate="2026-05-04 07:41:00 +0200"/>
 <Workout workoutActivityType="HKWorkoutActivityTypeFencing" duration="10" durationUnit="min" sourceName="Made-up App" startDate="2026-05-05 07:00:00 +0200" endDate="2026-05-05 07:10:00 +0200"/>
 <ActivitySummary dateComponents="2026-05-02" activeEnergyBurned="400" activeEnergyBurnedUnit="kcal"/>
</HealthData>
`;

const archive = () => zipSync({
    'apple_health_export/export.xml': strToU8(exportXml),
    'apple_health_export/export_cda.xml': strToU8('<ClinicalDocument/>'),
    'apple_health_export/workout-routes/route_2026-05-02_9.30am.gpx': strToU8(routeGpx),
    'apple_health_export/electrocardiograms/ecg_2026-05-02.csv': strToU8('Name,Made up'),
});

afterEach(() => { vi.restoreAllMocks(); });

describe('healthExport', () => {
    it('maps HealthKit workout types to sports, keeping unknown ones', () => {
        expect(appleSport('HKWorkoutActivityTypeWalking')).toBe('Walk');
        expect(appleSport('HKWorkoutActivityTypeCycling')).toBe('Ride');
        expect(appleSport('HKWorkoutActivityTypeTraditionalStrengthTraining')).toBe('WeightTraining');
        expect(appleSport('HKWorkoutActivityTypeFencing')).toBe('Fencing');
        expect(appleSport(undefined)).toBe('Workout');
        expect(sportLabel('WeightTraining')).toBe('Strength training');
        expect(sportLabel('Fencing')).toBe('Fencing');
        expect(sportLabel('SomethingNew')).toBe('Something new');
    });

    it("reads the export's dates with their offset", () => {
        expect(new Date(appleTime('2026-05-02 09:30:00 +0200')).toISOString()).toBe('2026-05-02T07:30:00.000Z');
        expect(new Date(appleTime('2026-01-10 18:00:00 -0500')).toISOString()).toBe('2026-01-10T23:00:00.000Z');
        expect(appleTime('nonsense')).toBeNaN();
    });

    it('decodes attribute entities', () => {
        expect(tagAttributes('<A x="a &amp; b" y=\'&lt;1&gt;\' z="&#233;">')).toEqual({ x: 'a & b', y: '<1>', z: 'é' });
    });

    it('streams the XML in pieces of any size, keeping workouts and heart rate only', () => {
        for (const size of [1, 7, 64, 100000]) {
            const r = new HealthXmlReader();
            for (let i = 0; i < exportXml.length; i += size) r.push(exportXml.slice(i, i + size));
            r.end();
            expect(r.workouts.map(w => w.type)).toEqual(['HKWorkoutActivityTypeWalking', 'HKWorkoutActivityTypeYoga', 'HKWorkoutActivityTypeRunning', 'HKWorkoutActivityTypeFencing']);
            expect(r.heartRate.size).toBe(4);
            const walk = r.workouts[0];
            expect(walk).toMatchObject({ durationS: 90, distanceM: 340, calories: 12.5, elevationGainM: 11, indoor: false, timezone: 'Europe/Brussels', device: 'Apple Watch', routes: ['/workout-routes/route_2026-05-02_9.30am.gpx'] });
            expect(r.workouts[1]).toMatchObject({ durationS: 1800, calories: 90, avgHeartRate: 95.4, maxHeartRate: 121 });
            expect(r.workouts[2]).toMatchObject({ distanceM: 8000, sourceName: 'Strava' });
        }
    });

    it('refuses a file that is not a Health export', () => {
        const r = new HealthXmlReader();
        r.push('<?xml version="1.0"?><gpx></gpx>');
        expect(() => r.end()).toThrow(/not an Apple Health export/);
    });

    it("picks the workout's own heart-rate source and attaches samples to route points", () => {
        const s = new HeartRateSamples();
        s.add(3000, 150, 'Watch'); s.add(1000, 100, 'Watch'); s.add(1000, 90, 'Ring'); s.add(9000, 160, 'Watch');
        expect(s.between(0, 5000, 'Watch')).toEqual([{ t: 1000, bpm: 100 }, { t: 3000, bpm: 150 }]);
        expect(s.between(0, 5000, 'Other app').map(x => x.bpm)).toEqual([100, 90, 150]);
        const pts = withHeartRate([{ lat: 0.1, lon: 0.1, t: 1200 }, { lat: 0.1, lon: 0.1, t: 2900 }, { lat: 0.1, lon: 0.1, t: 60000 }], [{ t: 1000, bpm: 100 }, { t: 3000, bpm: 150 }]);
        expect(pts.map(p => p.hr)).toEqual([100, 150, undefined]);
    });
});

describe('activityMatch', () => {
    const run = { id: 'strava-1', sport: 'Run', startTime: '2026-05-04T05:00:00Z', elapsedTimeS: 2400, distanceM: 8100 };
    it('matches overlapping activities of agreeing sports', () => {
        expect(matchScore(run, { id: 'a', sport: 'Run', startTime: '2026-05-04T05:00:30Z', elapsedTimeS: 2430, distanceM: 8000 })).toBeGreaterThan(0.9);
        expect(matchScore(run, { id: 'a', sport: 'TrailRun', startTime: '2026-05-04T05:10:00Z', elapsedTimeS: 1800 })).toBe(1);
        expect(matchScore(run, { id: 'a', sport: 'Ride', startTime: '2026-05-04T05:00:00Z', elapsedTimeS: 2400 })).toBe(0);
        expect(matchScore(run, { id: 'a', sport: 'Run', startTime: '2026-05-04T05:35:00Z', elapsedTimeS: 2400 })).toBe(0);
        expect(matchScore(run, { id: 'a', sport: 'Run', startTime: '2026-05-04T05:00:00Z', elapsedTimeS: 2400, distanceM: 21000 })).toBe(0);
        expect(matchScore({ id: 'b', sport: 'Walk', startTime: '2026-05-04T05:00:00Z' }, { id: 'c', sport: 'Hike', startTime: '2026-05-04T05:01:00Z' })).toBeGreaterThan(0);
        expect(sportsAgree('Workout', 'Yoga')).toBe(true);
        expect(sportsAgree('Yoga', 'Tennis')).toBe(false);
    });

    it('finds the best candidate across midnight and only among the owner’s', () => {
        const late = { id: 'x', sport: 'Walk', startTime: '2026-05-04T23:50:00Z', elapsedTimeS: 1800, ownerId: 'me' };
        const other = { id: 'y', sport: 'Walk', startTime: '2026-05-04T23:50:00Z', elapsedTimeS: 1800, ownerId: 'someone' };
        const m = new ActivityMatcher([other, late]);
        expect(m.find({ id: 'n', sport: 'Walk', startTime: '2026-05-05T00:00:00Z', elapsedTimeS: 900 }, 'me')?.id).toBe('x');
    });
});

describe('zip reading', () => {
    it('lists entries and reads them on their own', async () => {
        const zip = await openZip(asFile(archive()));
        expect(zip.entries.map(e => e.name)).toContain('apple_health_export/export.xml');
        const route = zip.entries.find(e => e.name.endsWith('.gpx'))!;
        expect(new TextDecoder().decode(await zip.read(route))).toBe(routeGpx);
        let text = '';
        await zip.stream(zip.entries.find(e => e.name.endsWith('export.xml'))!, c => { text += new TextDecoder().decode(c); });
        expect(text).toBe(exportXml);
    });

    it('reads Zip64 records (archives over 4 GB)', () => {
        // One stored entry whose sizes and offset live in the Zip64 extra field, then the Zip64 end records.
        const name = strToU8('a.txt');
        const data = strToU8('hello');
        const b: number[] = [];
        const u16 = (v: number) => b.push(v & 0xff, (v >> 8) & 0xff);
        const u32 = (v: number) => { u16(v & 0xffff); u16((v >>> 16) & 0xffff); };
        const u64 = (v: number) => { u32(v % 2 ** 32); u32(Math.floor(v / 2 ** 32)); };
        u32(0x04034b50); u16(45); u16(0); u16(0); u32(0); u32(0); u32(0xffffffff); u32(0xffffffff); u16(name.length); u16(0); b.push(...name); b.push(...data);
        const cd = b.length;
        u32(0x02014b50); u16(45); u16(45); u16(0); u16(0); u32(0); u32(0); u32(0xffffffff); u32(0xffffffff); u16(name.length); u16(28); u16(0); u16(0); u16(0); u32(0); u32(0xffffffff);
        b.push(...name); u16(1); u16(24); u64(5); u64(5); u64(0);
        const cdSize = b.length - cd;
        const z64 = b.length;
        u32(0x06064b50); u64(44); u16(45); u16(45); u32(0); u32(0); u64(1); u64(1); u64(cdSize); u64(cd);
        u32(0x07064b50); u32(0); u64(z64); u32(1);
        u32(0x06054b50); u16(0); u16(0); u16(0xffff); u16(0xffff); u32(0xffffffff); u32(0xffffffff); u16(0);
        const bytes = new Uint8Array(b);
        const found = findCentralDirectory(bytes, bytes.length);
        expect(found).toEqual({ zip64EndAt: z64 });
        const dir = readZip64End(bytes.subarray(z64, z64 + 56));
        expect(dir).toEqual({ entries: 1, size: cdSize, offset: cd });
        const [entry] = readCentralDirectory(bytes.subarray(dir.offset, dir.offset + dir.size));
        expect(entry).toEqual({ name: 'a.txt', method: 0, compressedSize: 5, size: 5, headerOffset: 0 });
        const start = localDataStart(entry, bytes.subarray(0, 30));
        expect(new TextDecoder().decode(bytes.subarray(start, start + 5))).toBe('hello');
    });

    it('refuses what is not a zip', () => {
        expect(() => findCentralDirectory(strToU8('just text, no archive here at all'), 33)).toThrow(/not a zip/);
    });
});

describe('importAppleHealth', () => {
    it('imports every workout once, with route and heart rate, and skips ones already here from Strava', async () => {
        // The Strava run is the same as the export's "Strava" running workout (written to Health by the Strava app).
        vi.spyOn(dataService, 'getActivities').mockResolvedValue([
            { id: 'strava-77', sport: 'Run', startTime: '2026-05-04T05:00:00Z', elapsedTimeS: 2450, distanceM: 8050, hasTrack: true, cellCount: 0 },
            { id: 'apple-1777957200-fencing', sport: 'Fencing', startTime: '2026-05-05T05:00:00Z', hasTrack: false, cellCount: 0 },
        ] as never);
        const save = vi.spyOn(dataService, 'saveActivities').mockResolvedValue();
        const progress: string[] = [];
        const report = await importAppleHealth(asFile(archive()), p => progress.push(p.phase));
        expect(report).toEqual({ added: 2, alreadyThere: 1, enriched: 0, withoutRoute: 1, matched: 1, failed: [] });
        expect(progress).toContain('reading');
        const saved = save.mock.calls[0][0];
        expect(saved.map(a => a.id)).toEqual(['apple-1777707000-walk', 'apple-1777824000-yoga']);
        const walk = saved[0];
        expect(walk).toMatchObject({ sport: 'Walk', source: 'apple', startTime: '2026-05-02T07:30:00.000Z', timezone: 'Europe/Brussels', distanceM: 340, movingTimeS: 90, elapsedTimeS: 100, elevationGainM: 11, calories: 13, maxHeartRate: 140 });
        expect(walk.avgHeartRate).toBe(130);
        expect(walk.track).toBeTruthy();
        expect(walk.cells?.length).toBeGreaterThan(0);
        expect(walk.streams?.hr?.filter(v => v !== null).length).toBeGreaterThan(0);
        expect(saved[1]).toMatchObject({ sport: 'Yoga', movingTimeS: 1800, calories: 90, avgHeartRate: 95, maxHeartRate: 121 });
        expect(saved[1].track).toBeUndefined();
        // The Strava run is kept once, with the Health copy's figures beside its own.
        const merged = save.mock.calls[1][0];
        expect(merged.map(a => a.id)).toEqual(['strava-77']);
        expect(merged[0].alsoFrom).toEqual([{ id: 'apple-1777870830-run', source: 'apple', sport: 'Run', startTime: '2026-05-04T05:00:30.000Z', distanceM: 8000, movingTimeS: 2400, elapsedTimeS: 2430, hasTrack: false, hasStreams: false }]);
        expect(merged[0].filledFrom).toEqual({ movingTimeS: 'apple' });
    });

    it('merges into a workout taken earlier in the same export, and a re-import adds nothing', async () => {
        vi.spyOn(dataService, 'getActivities').mockResolvedValue([]);
        const save = vi.spyOn(dataService, 'saveActivities').mockResolvedValue();
        await importAppleHealth(asFile(archive()));
        const first = save.mock.calls[0][0];
        expect(first.map(a => a.id)).toEqual(['apple-1777707000-walk', 'apple-1777824000-yoga', 'apple-1777870830-run', 'apple-1777957200-fencing']);
        vi.restoreAllMocks();
        vi.spyOn(dataService, 'getActivities').mockResolvedValue(first.map(a => ({ ...a, hasTrack: !!a.track, cellCount: 0 })) as never);
        const again = vi.spyOn(dataService, 'saveActivities').mockResolvedValue();
        const report = await importAppleHealth(asFile(archive()));
        expect(report).toMatchObject({ added: 0, alreadyThere: 4, matched: 0 });
        expect(again.mock.calls.flatMap(c => c[0])).toEqual([]);
    });

    it('says so when the archive is not a Health export', async () => {
        vi.spyOn(dataService, 'getActivities').mockResolvedValue([]);
        await expect(importAppleHealth(asFile(zipSync({ 'activities.csv': strToU8('Activity ID\n1\n') })))).rejects.toThrow(/export\.xml is missing/);
    });
});
