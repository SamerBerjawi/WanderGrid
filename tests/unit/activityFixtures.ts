// Made-up activity files for the Hike, Bike, Run tests: a short line near 0.1, 0.1. No real tracks.
import type { TrackPoint } from '../../utils/activityTrack';

export const T0 = Date.UTC(2026, 4, 2, 7, 30, 0);
/** 11 points heading north, 10 s and about 33 m apart (~3.3 m/s), climbing 1 m per point. */
export const line = (): TrackPoint[] => Array.from({ length: 11 }, (_, i) => ({ lat: 0.1 + i * 0.0003, lon: 0.1, t: T0 + i * 10000, ele: 10 + i, hr: 140 + i }));

export const gpx = `<?xml version="1.0" encoding="UTF-8"?>
<gpx creator="Test" version="1.1" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">
 <metadata><time>2026-05-02T07:30:00Z</time></metadata>
 <trk><name>Made-up loop</name><type>running</type><trkseg>
 ${line().map(p => `<trkpt lat="${p.lat}" lon="${p.lon}"><ele>${p.ele}</ele><time>${new Date(p.t!).toISOString()}</time><extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${p.hr}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions></trkpt>`).join('\n ')}
 </trkseg></trk></gpx>`;

export const tcx = `<?xml version="1.0" encoding="UTF-8"?>
<TrainingCenterDatabase xmlns="http://www.garmin.com/xmlschemas/TrainingCenterDatabase/v2">
 <Activities><Activity Sport="Biking"><Id>2026-05-02T07:30:00Z</Id>
  <Lap StartTime="2026-05-02T07:30:00Z"><TotalTimeSeconds>95</TotalTimeSeconds><DistanceMeters>340</DistanceMeters><Calories>20</Calories>
   <Track>${line().map(p => `<Trackpoint><Time>${new Date(p.t!).toISOString()}</Time><Position><LatitudeDegrees>${p.lat}</LatitudeDegrees><LongitudeDegrees>${p.lon}</LongitudeDegrees></Position><AltitudeMeters>${p.ele}</AltitudeMeters><HeartRateBpm><Value>${p.hr}</Value></HeartRateBpm></Trackpoint>`).join('')}</Track>
  </Lap></Activity></Activities></TrainingCenterDatabase>`;

/** Writes a minimal FIT activity: a sport, records with a compressed-timestamp one, and a session with totals. */
export const buildFit = (): Uint8Array => {
    const body: number[] = [];
    const u8 = (v: number) => body.push(v & 0xff);
    const u16 = (v: number) => { u8(v); u8(v >> 8); };
    const u32 = (v: number) => { u16(v & 0xffff); u16((v >>> 16) & 0xffff); };
    const define = (local: number, global: number, fields: [number, number, number][]) => {
        u8(0x40 | local); u8(0); u8(0); u16(global); u8(fields.length);
        for (const f of fields) f.forEach(u8);
    };
    const fitTime = (ms: number) => ms / 1000 - 631065600;
    const semi = (deg: number) => Math.round(deg / (180 / 2 ** 31));
    define(0, 12, [[0, 1, 0x00], [3, 8, 0x07]]); // sport: sport enum, name string
    u8(0); u8(2); [...'Gravel'].forEach(c => u8(c.charCodeAt(0))); u8(0); u8(0);
    define(1, 20, [[253, 4, 0x86], [0, 4, 0x85], [1, 4, 0x85], [78, 4, 0x86], [3, 1, 0x02]]); // record
    const pts = line();
    pts.slice(0, 10).forEach(p => { u8(1); u32(fitTime(p.t!)); u32(semi(p.lat)); u32(semi(p.lon)); u32((p.ele! + 500) * 5); u8(p.hr!); });
    define(2, 20, [[0, 4, 0x85], [1, 4, 0x85], [78, 4, 0x86], [3, 1, 0x02]]); // record without a timestamp field
    const last = pts[10];
    u8(0x80 | (2 << 5) | ((fitTime(last.t!)) & 0x1f)); u32(semi(last.lat)); u32(semi(last.lon)); u32((last.ele! + 500) * 5); u8(127);
    define(3, 18, [[2, 4, 0x86], [5, 1, 0x00], [7, 4, 0x86], [8, 4, 0x86], [9, 4, 0x86], [22, 2, 0x84], [16, 1, 0x02], [17, 1, 0x02], [11, 2, 0x84]]); // session
    u8(3); u32(fitTime(T0)); u8(2); u32(110000); u32(100000); u32(33500); u16(12); u16(146 | (150 << 8)); u16(25);
    const header = [14, 0x10, 0x34, 0x08, ...[0, 8, 16, 24].map(s => (body.length >> s) & 0xff), 0x2e, 0x46, 0x49, 0x54, 0, 0];
    return new Uint8Array([...header, ...body, 0, 0]);
};

