/**
 * Hike, Bike, Run (D-09): reads GPX, TCX and FIT activity files (optionally gzipped, as in a Strava export) into
 * one shape, and turns that into a stored activity. Runs in the browser, so tracks never pass through a server
 * other than the user's own WanderGrid.
 */
import { gunzipSync, strFromU8 } from 'fflate';
import type { SportActivity, SportActivitySource } from '../types';
import { compactTrack, isValidPoint, summarizeTrack, type TrackPoint } from './activityTrack';
import { activityCells } from './activityCells';
import { buildStreams } from './activityStreams';

export interface ParsedActivity {
    sport: string;
    name?: string;
    /** ISO date-time, from the file's own totals or its first timestamp. */
    startTime?: string;
    points: TrackPoint[];
    /** Totals the recording device wrote itself (FIT session, TCX laps); preferred over what the track gives. */
    totals: {
        distanceM?: number;
        movingTimeS?: number;
        elapsedTimeS?: number;
        elevationGainM?: number;
        avgHeartRate?: number;
        maxHeartRate?: number;
        calories?: number;
    };
}

/* ------------------------------------------------------------------ sports ------------------------------------------------------------------ */

/** FIT `sport` enum values (FIT SDK profile) mapped to the names used across WanderGrid. */
const FIT_SPORTS: Record<number, string> = {
    0: 'Other', 1: 'Run', 2: 'Ride', 5: 'Swim', 10: 'Workout', 11: 'Walk', 12: 'NordicSki', 13: 'AlpineSki', 14: 'Snowboard',
    15: 'Rowing', 16: 'Mountaineering', 17: 'Hike', 18: 'Multisport', 19: 'Paddling', 21: 'EBike', 25: 'Golf',
    37: 'StandUpPaddling', 41: 'Kayaking', 48: 'Snowshoe', 53: 'RockClimbing',
};

/** One sport name for the many ways files and Strava spell them ("running", "Biking", "Trail Run", 1). */
export const normalizeSport = (raw: unknown): string => {
    if (raw === null || raw === undefined || raw === '') return 'Other';
    if (typeof raw === 'number') return FIT_SPORTS[raw] || 'Other';
    const s = String(raw).trim().toLowerCase().replace(/[\s_-]+/g, '');
    if (/^\d+$/.test(s)) return FIT_SPORTS[Number(s)] || 'Other';
    if (s.includes('ebike') || s.includes('ebikeride')) return 'EBike';
    if (s.includes('trailrun')) return 'TrailRun';
    if (s.includes('run')) return 'Run';
    if (s.includes('ride') || s.includes('bik') || s.includes('cycl')) return 'Ride';
    if (s.includes('hik')) return 'Hike';
    if (s.includes('walk')) return 'Walk';
    if (s.includes('swim')) return 'Swim';
    if (s.includes('mountaineer')) return 'Mountaineering';
    if (s.includes('snowshoe')) return 'Snowshoe';
    if (s.includes('alpineski') || s.includes('downhill')) return 'AlpineSki';
    if (s.includes('ski')) return 'NordicSki';
    if (s.includes('snowboard')) return 'Snowboard';
    if (s.includes('row')) return 'Rowing';
    if (s.includes('kayak') || s.includes('canoe')) return 'Kayaking';
    if (s.includes('paddle') || s.includes('sup')) return 'StandUpPaddling';
    if (s.includes('climb')) return 'RockClimbing';
    if (s.includes('workout') || s.includes('training')) return 'Workout';
    return String(raw).trim().slice(0, 50) || 'Other';
};

/* -------------------------------------------------------------------- XML -------------------------------------------------------------------- */

const escapeBareAmpersands = (xml: string): string =>
    xml.replace(/&(?!#(?:\d+|x[\da-fA-F]+);|[A-Za-z][\w.-]*;)/g, '&amp;');

const parseXml = (text: string): Document => {
    const cleaned = text.replace(/^\uFEFF/, '').trim();
    const doc = new DOMParser().parseFromString(cleaned, 'application/xml');
    if (!doc.getElementsByTagName('parsererror').length) return doc;
    const withPrefixes = declareMissingPrefixes(cleaned);
    const repaired = new DOMParser().parseFromString(withPrefixes, 'application/xml');
    if (!repaired.getElementsByTagName('parsererror').length) return repaired;
    const escaped = new DOMParser().parseFromString(escapeBareAmpersands(withPrefixes), 'application/xml');
    if (!escaped.getElementsByTagName('parsererror').length) return escaped;
    throw new Error('The file is not valid XML');
};

/**
 * Some devices write prefixes they never declare (Cowboy e-bike TCX files use `xsi:type` without `xmlns:xsi`), which
 * strict XML refuses. Declares each missing prefix on the root element so the file can be read.
 */
export const declareMissingPrefixes = (xml: string): string => {
    const root = /<(?![?!])([A-Za-z_][\w.:-]*)/.exec(xml);
    if (!root) return xml;
    const declared = new Set(['xml', 'xmlns', ...Array.from(xml.matchAll(/xmlns:([A-Za-z_][\w.-]*)\s*=/g), m => m[1])]);
    const used = new Set(Array.from(xml.matchAll(/[<\s/]([A-Za-z_][\w.-]*):[A-Za-z_][\w.-]*/g), m => m[1]));
    const missing = [...used].filter(p => !declared.has(p));
    if (!missing.length) return xml;
    const at = root.index + root[0].length;
    return xml.slice(0, at) + missing.map(p => ` xmlns:${p}="urn:wandergrid:undeclared:${p}"`).join('') + xml.slice(at);
};
// Namespaces vary (GPX 1.0/1.1, Garmin extensions), so elements are matched by local name.
const all = (root: Document | Element, name: string): Element[] => Array.from(root.getElementsByTagNameNS('*', name));
const first = (root: Document | Element, name: string): Element | undefined => all(root, name)[0];
const textOf = (root: Document | Element, name: string): string | undefined => first(root, name)?.textContent?.trim() || undefined;
const num = (v: string | null | undefined): number | undefined => {
    if (v === null || v === undefined || v.trim() === '') return undefined;
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
};
const time = (v: string | undefined): number | undefined => {
    if (!v) return undefined;
    const t = Date.parse(v);
    return Number.isFinite(t) ? t : undefined;
};
const startOf = (points: TrackPoint[]): string | undefined => {
    const t = points.find(p => p.t !== undefined)?.t;
    return t !== undefined ? new Date(t).toISOString() : undefined;
};

/** GPX 1.0/1.1 with Garmin heart-rate extensions (what Strava, Garmin and most apps write). */
export const parseGpx = (text: string): ParsedActivity => {
    const doc = parseXml(text);
    if (!first(doc, 'gpx')) throw new Error('Not a GPX file');
    const trk = first(doc, 'trk');
    let pts = all(doc, 'trkpt');
    if (pts.length === 0) pts = all(doc, 'rtept');
    const points: TrackPoint[] = pts.map(el => ({
        lat: Number(el.getAttribute('lat')),
        lon: Number(el.getAttribute('lon')),
        t: time(textOf(el, 'time')),
        ele: num(textOf(el, 'ele')),
        hr: num(textOf(el, 'hr')),
        cad: num(textOf(el, 'cad')),
        pw: num(textOf(el, 'power')),
    })).filter(isValidPoint);
    const meta = first(doc, 'metadata');
    const fallbackMs = (meta ? time(textOf(meta, 'time')) : undefined) ?? time(textOf(doc, 'time'));
    return {
        sport: normalizeSport(trk ? textOf(trk, 'type') : undefined),
        name: (trk && textOf(trk, 'name')) || textOf(doc, 'name'),
        startTime: startOf(points) || (fallbackMs !== undefined ? new Date(fallbackMs).toISOString() : undefined),
        points,
        totals: {},
    };
};

/** Garmin Training Center XML (TCX): one activity, laps with totals, track points. */
export const parseTcx = (text: string): ParsedActivity => {
    const doc = parseXml(text);
    const activity = first(doc, 'Activity');
    if (!activity) throw new Error('Not a TCX activity file');
    const points: TrackPoint[] = [];
    for (const tp of all(activity, 'Trackpoint')) {
        const pos = first(tp, 'Position');
        if (!pos) continue;
        const hrEl = first(tp, 'HeartRateBpm');
        points.push({
            lat: Number(textOf(pos, 'LatitudeDegrees')),
            lon: Number(textOf(pos, 'LongitudeDegrees')),
            t: time(textOf(tp, 'Time')),
            ele: num(textOf(tp, 'AltitudeMeters')),
            hr: hrEl ? num(textOf(hrEl, 'Value')) : undefined,
            cad: num(textOf(tp, 'Cadence')) ?? num(textOf(tp, 'RunCadence')),
            pw: num(textOf(tp, 'Watts')),
        });
    }
    const laps = all(activity, 'Lap');
    const sum = (name: string) => {
        const vals = laps.map(l => num(Array.from(l.children).find(c => c.localName === name)?.textContent)).filter((v): v is number => v !== undefined);
        return vals.length ? vals.reduce((a, b) => a + b, 0) : undefined;
    };
    const lapStart = laps[0]?.getAttribute('StartTime') || textOf(activity, 'Id');
    const valid = points.filter(isValidPoint);
    return {
        sport: normalizeSport(activity.getAttribute('Sport') || activity.getAttribute('sport')),
        name: textOf(activity, 'Notes'),
        startTime: time(lapStart || undefined) !== undefined ? new Date(time(lapStart || undefined)!).toISOString() : startOf(valid),
        points: valid,
        totals: {
            distanceM: sum('DistanceMeters'),
            movingTimeS: sum('TotalTimeSeconds'),
            calories: sum('Calories'),
        },
    };
};

/* -------------------------------------------------------------------- FIT -------------------------------------------------------------------- */

// Seconds between the Unix epoch and the FIT epoch (1989-12-31T00:00:00Z).
const FIT_EPOCH_S = 631065600;
const SEMICIRCLE_TO_DEG = 180 / 2 ** 31;
// FIT base types by their low 5 bits: [byte size, reader].
type Reader = (v: DataView, o: number, le: boolean) => number;
const BASE: Record<number, [number, Reader]> = {
    0x00: [1, (v, o) => v.getUint8(o)], // enum
    0x01: [1, (v, o) => v.getInt8(o)],
    0x02: [1, (v, o) => v.getUint8(o)],
    0x03: [2, (v, o, le) => v.getInt16(o, le)],
    0x04: [2, (v, o, le) => v.getUint16(o, le)],
    0x05: [4, (v, o, le) => v.getInt32(o, le)],
    0x06: [4, (v, o, le) => v.getUint32(o, le)],
    0x08: [4, (v, o, le) => v.getFloat32(o, le)],
    0x09: [8, (v, o, le) => v.getFloat64(o, le)],
    0x0a: [1, (v, o) => v.getUint8(o)], // uint8z
    0x0b: [2, (v, o, le) => v.getUint16(o, le)], // uint16z
    0x0c: [4, (v, o, le) => v.getUint32(o, le)], // uint32z
    0x0d: [1, (v, o) => v.getUint8(o)], // byte
};
// The "no value" marker of each base type.
const INVALID: Record<number, number> = { 0x00: 0xff, 0x01: 0x7f, 0x02: 0xff, 0x03: 0x7fff, 0x04: 0xffff, 0x05: 0x7fffffff, 0x06: 0xffffffff, 0x0a: 0, 0x0b: 0, 0x0c: 0, 0x0d: 0xff };
const RECORD = 20, SESSION = 18, SPORT = 12;
// The fields read per message: record (position, altitude, heart rate, cadence, power, time), session (totals), sport (sport, name).
const WANTED: Record<number, Set<number>> = {
    [RECORD]: new Set([0, 1, 2, 3, 4, 7, 78, 253]),
    [SESSION]: new Set([2, 5, 7, 8, 9, 11, 16, 17, 22]),
    [SPORT]: new Set([0, 3]),
};

interface FitDef { global: number; le: boolean; fields: [number, number, number][]; devSize: number }

/** Reads the parts of a FIT activity file that matter here: records, the session totals and the sport. */
export const parseFit = (bytes: Uint8Array): ParsedActivity => {
    if (bytes.length < 14) throw new Error('The FIT file is too short');
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const headerSize = bytes[0];
    if (String.fromCharCode(bytes[8], bytes[9], bytes[10], bytes[11]) !== '.FIT') throw new Error('Not a FIT file');
    const end = Math.min(bytes.length, headerSize + view.getUint32(4, true));
    const defs = new Map<number, FitDef>();
    const points: TrackPoint[] = [];
    let lastTimestamp: number | undefined;
    let sportRaw: number | undefined;
    let sportName: string | undefined;
    let sessionStart: number | undefined;
    const totals: ParsedActivity['totals'] = {};

    const readData = (def: FitDef, pos: number): [number, Map<number, number | string>] => {
        const wanted = WANTED[def.global];
        const rec = new Map<number, number | string>();
        for (const [num, size, type] of def.fields) {
            if (wanted && wanted.has(num) && pos + size <= end) {
                const base = type & 0x1f;
                if (base === 0x07) {
                    let s = '';
                    for (let i = 0; i < size && bytes[pos + i] !== 0; i++) s += String.fromCharCode(bytes[pos + i]);
                    rec.set(num, s);
                } else {
                    const info = BASE[base];
                    if (info && info[0] === size) {
                        const v = info[1](view, pos, def.le);
                        if (v !== INVALID[base] && !Number.isNaN(v)) rec.set(num, v);
                    }
                }
            }
            pos += size;
        }
        return [pos + def.devSize, rec];
    };

    let pos = headerSize;
    while (pos < end) {
        const header = bytes[pos++];
        let def: FitDef | undefined;
        let rec: Map<number, number | string>;
        let compressedTime: number | undefined;
        if (header & 0x80) {
            // Compressed timestamp header: local type in bits 5-6, a 5-bit time offset from the last full timestamp.
            def = defs.get((header >> 5) & 0x03);
            if (!def) break;
            if (lastTimestamp !== undefined) {
                const offset = header & 0x1f;
                let t = (lastTimestamp & ~0x1f) + offset;
                if (offset < (lastTimestamp & 0x1f)) t += 0x20;
                compressedTime = t;
            }
            [pos, rec] = readData(def, pos);
        } else if (header & 0x40) {
            const hasDev = !!(header & 0x20);
            if (pos + 5 > end) break;
            const le = bytes[pos + 1] === 0;
            const global = view.getUint16(pos + 2, le);
            const count = bytes[pos + 4];
            pos += 5;
            const fields: [number, number, number][] = [];
            for (let i = 0; i < count; i++, pos += 3) fields.push([bytes[pos], bytes[pos + 1], bytes[pos + 2]]);
            let devSize = 0;
            if (hasDev) {
                const n = bytes[pos++];
                for (let i = 0; i < n; i++, pos += 3) devSize += bytes[pos + 1];
            }
            defs.set(header & 0x0f, { global, le, fields, devSize });
            continue;
        } else {
            def = defs.get(header & 0x0f);
            if (!def) break;
            [pos, rec] = readData(def, pos);
        }

        const n = (k: number) => { const v = rec.get(k); return typeof v === 'number' ? v : undefined; };
        if (def.global === RECORD) {
            const ts = n(253) ?? compressedTime;
            if (n(253) !== undefined) lastTimestamp = n(253);
            const lat = n(0), lon = n(1);
            if (lat !== undefined && lon !== undefined) {
                const alt = n(78) ?? n(2);
                points.push({
                    lat: lat * SEMICIRCLE_TO_DEG,
                    lon: lon * SEMICIRCLE_TO_DEG,
                    t: ts !== undefined ? (ts + FIT_EPOCH_S) * 1000 : undefined,
                    ele: alt !== undefined ? alt / 5 - 500 : undefined,
                    hr: n(3),
                    cad: n(4),
                    pw: n(7),
                });
            }
        } else if (def.global === SESSION) {
            if (n(5) !== undefined) sportRaw = n(5);
            if (n(2) !== undefined) sessionStart = (n(2)! + FIT_EPOCH_S) * 1000;
            if (n(7) !== undefined) totals.elapsedTimeS = Math.round(n(7)! / 1000);
            if (n(8) !== undefined) totals.movingTimeS = Math.round(n(8)! / 1000);
            if (n(9) !== undefined) totals.distanceM = n(9)! / 100;
            if (n(22) !== undefined) totals.elevationGainM = n(22);
            if (n(16) !== undefined) totals.avgHeartRate = n(16);
            if (n(17) !== undefined) totals.maxHeartRate = n(17);
            if (n(11) !== undefined) totals.calories = n(11);
        } else if (def.global === SPORT) {
            if (sportRaw === undefined && n(0) !== undefined) sportRaw = n(0);
            const name = rec.get(3);
            if (!sportName && typeof name === 'string' && name.trim()) sportName = name.trim();
        }
    }

    const valid = points.filter(isValidPoint);
    return {
        sport: normalizeSport(sportRaw),
        name: sportName,
        startTime: sessionStart !== undefined ? new Date(sessionStart).toISOString() : startOf(valid),
        points: valid,
        totals,
    };
};

/* ------------------------------------------------------------------- files ------------------------------------------------------------------- */

export const ACTIVITY_FILE_PATTERN = /\.(fit|gpx|tcx)(\.gz)?$/i;

/** Removes trailing activity and wrapper extensions (.fit, .gpx, .tcx, .xml, .txt, .gz) from a filename. */
export const stripActivityExtension = (name: string): string =>
    name.replace(/(?:\.(?:fit|gpx|tcx))?(?:\.(?:xml|txt|gz))+$/i, '').replace(ACTIVITY_FILE_PATTERN, '');

const maybeGunzip = (bytes: Uint8Array): Uint8Array => {
    const gzipped = bytes.length >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
    if (!gzipped) return bytes;
    try {
        return gunzipSync(bytes);
    } catch {
        throw new Error('The compressed file could not be unpacked');
    }
};

const sniffActivityKind = (raw: Uint8Array): 'fit' | 'gpx' | 'tcx' | undefined => {
    if (raw.length >= 12 && String.fromCharCode(raw[8], raw[9], raw[10], raw[11]) === '.FIT') return 'fit';
    const head = strFromU8(raw.subarray(0, 8192));
    if (/<(?:\w+:)?gpx[\s>]/i.test(head)) return 'gpx';
    if (/<(?:\w+:)?TrainingCenterDatabase[\s>]/i.test(head)) return 'tcx';
    return undefined;
};

/** Reads GPX bytes (plain or gzipped), useful when iOS/macOS Files adds .xml or omits the extension. */
export const parseGpxBytes = (bytes: Uint8Array): ParsedActivity =>
    parseGpx(strFromU8(maybeGunzip(bytes)));

/** Parses one activity file by its name or magic bytes/content: .fit, .gpx or .tcx, each optionally .gz. */
export const parseActivityFile = (name: string, bytes: Uint8Array): ParsedActivity => {
    const raw = maybeGunzip(bytes);
    const extKind = ACTIVITY_FILE_PATTERN.exec(name)?.[1]?.toLowerCase() as 'fit' | 'gpx' | 'tcx' | undefined;
    const kind = extKind ?? sniffActivityKind(raw);
    if (!kind) throw new Error('Not a FIT, GPX or TCX file');
    if (kind === 'fit') return parseFit(raw);
    // TCX files from some devices start with spaces before the XML declaration; parseXml trims them.
    const text = strFromU8(raw);
    return kind === 'gpx' ? parseGpx(text) : parseTcx(text);
};

const roundOr = (v: number | undefined, digits = 0) => (v === undefined || !Number.isFinite(v) ? undefined : Math.round(v * 10 ** digits) / 10 ** digits);
const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

/**
 * The stored activity for a parsed file. The device's own totals win over what the track gives (a watch measures
 * distance and pauses better than a thinned line), except where the totals are missing.
 */
export const toSportActivity = (
    parsed: ParsedActivity,
    meta: { id: string; source: SportActivitySource; externalId?: string; name?: string; sport?: string },
): SportActivity => {
    const s = summarizeTrack(parsed.points);
    const t = parsed.totals;
    const startTime = parsed.startTime || s.startTime;
    if (!startTime) throw new Error('The file has no recording timestamps. Route-only GPX files can be imported under Plan a hike.');
    const track = compactTrack(parsed.points);
    return clean({
        id: meta.id,
        sport: (meta.sport ? normalizeSport(meta.sport) : parsed.sport) || 'Other',
        name: (meta.name || parsed.name || '').slice(0, 500) || undefined,
        startTime,
        source: meta.source,
        externalId: meta.externalId,
        distanceM: roundOr(t.distanceM ?? (parsed.points.length > 1 ? s.distanceM : undefined), 1),
        movingTimeS: roundOr(t.movingTimeS ?? s.movingTimeS),
        elapsedTimeS: roundOr(t.elapsedTimeS ?? s.elapsedTimeS ?? t.movingTimeS),
        elevationGainM: roundOr(t.elevationGainM ?? s.elevationGainM),
        avgHeartRate: roundOr(t.avgHeartRate ?? s.avgHeartRate),
        maxHeartRate: roundOr(t.maxHeartRate ?? s.maxHeartRate),
        calories: roundOr(t.calories),
        track: track || undefined,
        bbox: s.bbox,
        cells: track ? activityCells(track) : undefined,
        streams: buildStreams(parsed.points),
    }) as SportActivity;
};

/** The server's limits for a stored activity (backend_files/records.js ACTIVITY_LIMITS). */
const LIMITS: Partial<Record<keyof SportActivity, number>> = {
    distanceM: 2e6, movingTimeS: 30 * 86400, elapsedTimeS: 30 * 86400, elevationGainM: 30000, avgHeartRate: 300, maxHeartRate: 300, calories: 100000,
};

/** Drops any number the server would refuse (a broken file must not fail a whole import). */
export const withinLimits = (act: SportActivity): SportActivity => {
    const out = { ...act };
    for (const [k, max] of Object.entries(LIMITS) as [keyof SportActivity, number][]) {
        const v = out[k];
        if (v !== undefined && !(typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max)) delete out[k];
    }
    return out;
};
