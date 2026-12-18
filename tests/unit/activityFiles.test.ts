// Hike, Bike, Run (D-09): activity file parsing and track maths. Every track here is made up (a short line near 0.1, 0.1).
import { describe, expect, it } from 'vitest';
import { gzipSync, strToU8 } from 'fflate';
import { compactTrack, decodePolyline, encodePolyline, haversineM, summarizeTrack, type TrackPoint } from '../../utils/activityTrack';
import { T0, buildFit, gpx, line, tcx } from './activityFixtures';
import { declareMissingPrefixes, normalizeSport, parseActivityFile, parseFit, parseGpx, parseGpxBytes, parseTcx, stripActivityExtension, toSportActivity, withinLimits } from '../../utils/activityFiles';

describe('activityTrack', () => {
    it('encodes and decodes polylines (the reference example)', () => {
        const coords: [number, number][] = [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]];
        expect(encodePolyline(coords)).toBe('_p~iF~ps|U_ulLnnqC_mqNvxq`@');
        expect(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@')).toEqual(coords);
    });

    it('summarizes distance, times, climb, heart rate and bounds', () => {
        const s = summarizeTrack(line());
        expect(s.distanceM).toBeCloseTo(10 * haversineM({ lat: 0.1, lon: 0.1 }, { lat: 0.1003, lon: 0.1 }), 0);
        expect(s.elapsedTimeS).toBe(100);
        expect(s.movingTimeS).toBe(100);
        expect(s.elevationGainM).toBe(9); // counted in 3 m steps: 13, 16, 19 from 10
        expect(s.avgHeartRate).toBe(145);
        expect(s.maxHeartRate).toBe(150);
        expect(s.startTime).toBe('2026-05-02T07:30:00.000Z');
        expect(s.bbox).toEqual([0.1, 0.1, 0.1, 0.103]);
    });

    it('does not count a long stop as moving time', () => {
        const pts = line();
        pts.push({ lat: 0.1033, lon: 0.1, t: T0 + 100000 + 600000 }); // ten minutes standing still
        const s = summarizeTrack(pts);
        expect(s.elapsedTimeS).toBe(700);
        expect(s.movingTimeS).toBe(100);
    });

    it('keeps a track inside its size budget', () => {
        const zigzag: TrackPoint[] = Array.from({ length: 5000 }, (_, i) => ({ lat: 0.1 + i * 0.0001, lon: 0.1 + (i % 2) * 0.0002 }));
        const full = compactTrack(zigzag, 1e9);
        const small = compactTrack(zigzag, 2000);
        expect(full.length).toBeGreaterThan(2000);
        expect(small.length).toBeLessThanOrEqual(2000);
        const ends = decodePolyline(small);
        expect(ends[0]).toEqual([0.1, 0.1]);
    });
});

describe('activityFiles', () => {
    it('normalizes sport names from files and Strava', () => {
        expect(normalizeSport('running')).toBe('Run');
        expect(normalizeSport('Biking')).toBe('Ride');
        expect(normalizeSport('Trail Run')).toBe('TrailRun');
        expect(normalizeSport('E-Bike Ride')).toBe('EBike');
        expect(normalizeSport(17)).toBe('Hike');
        expect(normalizeSport('9')).toBe('Other');
        expect(normalizeSport(undefined)).toBe('Other');
    });

    it('reads GPX with heart rate', () => {
        const a = parseGpx(gpx);
        expect(a.sport).toBe('Run');
        expect(a.name).toBe('Made-up loop');
        expect(a.points).toHaveLength(11);
        expect(a.points[3]).toMatchObject({ ele: 13, hr: 143 });
        expect(a.startTime).toBe('2026-05-02T07:30:00.000Z');
    });

    it('reads TCX with lap totals', () => {
        const a = parseTcx(tcx);
        expect(a.sport).toBe('Ride');
        expect(a.points).toHaveLength(11);
        expect(a.totals).toEqual({ distanceM: 340, movingTimeS: 95, calories: 20 });
        expect(a.startTime).toBe('2026-05-02T07:30:00.000Z');
    });

    it('reads TCX files that use a prefix they never declare (as Cowboy e-bikes write them)', () => {
        const cowboy = '          <?xml version="1.0"?>\n<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2" xmlns:ns3="http://www.garmin.com/xmlschemas/ActivityExtension/v2">'
            + '<Activities><Activity sport="Biking"><Id>123456</Id><Creator xsi:type="Device_t"><Name>Bike</Name></Creator>'
            + tcx.slice(tcx.indexOf('<Lap '), tcx.indexOf('</Activity>')) + '</Activity></Activities></TrainingCenterDatabase>';
        const a = parseTcx(cowboy);
        expect(a.sport).toBe('Ride');
        expect(a.points).toHaveLength(11);
        expect(a.startTime).toBe('2026-05-02T07:30:00.000Z');
        expect(declareMissingPrefixes('<a x:y="1"><b/></a>')).toBe('<a xmlns:x="urn:wandergrid:undeclared:x" x:y="1"><b/></a>');
        expect(declareMissingPrefixes('<a xmlns:x="u" x:y="1"/>')).toBe('<a xmlns:x="u" x:y="1"/>');
    });

    it('reads FIT records (including a compressed timestamp) and session totals', () => {
        const a = parseFit(buildFit());
        expect(a.sport).toBe('Ride');
        expect(a.name).toBe('Gravel');
        expect(a.points).toHaveLength(11);
        expect(a.points[0].lat).toBeCloseTo(0.1, 6);
        expect(a.points[10].t).toBe(T0 + 100000);
        expect(a.points[10].hr).toBe(127);
        expect(a.points[2].ele).toBeCloseTo(12, 6);
        expect(a.totals).toEqual({ elapsedTimeS: 110, movingTimeS: 100, distanceM: 335, elevationGainM: 12, avgHeartRate: 146, maxHeartRate: 150, calories: 25 });
        expect(a.startTime).toBe('2026-05-02T07:30:00.000Z');
    });

    it('opens gzipped files by name and refuses other files', () => {
        expect(parseActivityFile('ride.fit.gz', gzipSync(buildFit())).points).toHaveLength(11);
        expect(parseActivityFile('run.gpx.gz', gzipSync(strToU8(gpx))).sport).toBe('Run');
        expect(() => parseActivityFile('notes.txt', strToU8('hello'))).toThrow();
        expect(() => parseActivityFile('broken.gpx', strToU8('<gpx'))).toThrow();
    });

    it('sniffs GPX, TCX and FIT content when iOS/macOS Files alters or omits the extension', () => {
        expect(parseActivityFile('trail.gpx.xml', strToU8(gpx)).points).toHaveLength(11);
        expect(parseActivityFile('trail.xml', strToU8(gpx)).points).toHaveLength(11);
        expect(parseActivityFile('trail.gpx.txt', strToU8(gpx)).sport).toBe('Run');
        expect(parseActivityFile('trail', strToU8(gpx)).points).toHaveLength(11);
        expect(parseActivityFile('trail-export', gzipSync(strToU8(gpx))).sport).toBe('Run');
        expect(parseActivityFile('ride.bin', strToU8(tcx)).sport).toBe('Ride');
        expect(parseActivityFile('workout', buildFit()).points).toHaveLength(11);
        expect(parseGpxBytes(strToU8(gpx)).points).toHaveLength(11);
        expect(parseGpxBytes(gzipSync(strToU8(gpx))).points).toHaveLength(11);
        expect(stripActivityExtension('trail.gpx.xml')).toBe('trail');
        expect(stripActivityExtension('run.gpx.gz')).toBe('run');
        expect(stripActivityExtension('ride.fit')).toBe('ride');
    });

    it('recovers unescaped ampersands and reads fallback time outside empty metadata', () => {
        const messy = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1">
  <metadata><name>Rocks & Ridge</name></metadata>
  <trk><name>Trail & Creek</name><time>2026-06-01T08:00:00Z</time>
    <trkseg>
      <trkpt lat="46.0" lon="7.0"><ele>1500</ele></trkpt>
      <trkpt lat="46.001" lon="7.001"><ele>1510</ele></trkpt>
    </trkseg>
  </trk>
</gpx>`;
        const parsed = parseGpx(messy);
        expect(parsed.name).toBe('Trail & Creek');
        expect(parsed.points).toHaveLength(2);
        expect(parsed.startTime).toBe('2026-06-01T08:00:00.000Z');
    });

    it('explains that route-only GPX files without timestamps belong in Plan a hike', () => {
        const routeOnly = parseGpx('<gpx version="1.1"><rte><rtept lat="1" lon="2"/><rtept lat="1.01" lon="2.01"/></rte></gpx>');
        expect(() => toSportActivity(routeOnly, { id: 'r1', source: 'file' })).toThrow(/Plan a hike/);
    });

    it('makes a stored activity, preferring the device totals', () => {
        const act = toSportActivity(parseFit(buildFit()), { id: 'f1', source: 'file' });
        expect(act).toMatchObject({ id: 'f1', sport: 'Ride', name: 'Gravel', source: 'file', distanceM: 335, movingTimeS: 100, elapsedTimeS: 110, elevationGainM: 12, calories: 25 });
        expect(act.track && decodePolyline(act.track)).toHaveLength(2); // a straight line keeps only its ends
        expect(act.bbox).toEqual([0.1, 0.1, 0.1, 0.103]);
        const fromGpx = toSportActivity(parseGpx(gpx), { id: 'g1', source: 'file', name: 'Renamed', sport: 'Hike' });
        expect(fromGpx).toMatchObject({ name: 'Renamed', sport: 'Hike', movingTimeS: 100, avgHeartRate: 145 });
        expect(fromGpx.calories).toBeUndefined();
    });

    it('drops numbers the server would refuse', () => {
        const act = withinLimits({ id: 'x', sport: 'Run', startTime: '2026-05-02T07:30:00Z', maxHeartRate: 400, distanceM: 1000 });
        expect(act.maxHeartRate).toBeUndefined();
        expect(act.distanceM).toBe(1000);
    });
});

