/**
 * Hike, Bike, Run (D-09): track maths shared by every activity importer. Pure functions, no I/O.
 * A track is a list of points in degrees; times are epoch milliseconds.
 */
import { simplifyPath } from './simplifyPath';

export interface TrackPoint {
    lat: number;
    lon: number;
    /** Epoch milliseconds. */
    t?: number;
    /** Metres above sea level. */
    ele?: number;
    /** Heart rate in beats per minute. */
    hr?: number;
    /** Cadence: revolutions (rides) or steps of one foot (runs) per minute, as devices record it. */
    cad?: number;
    /** Power in watts. */
    pw?: number;
}

export interface TrackSummary {
    distanceM: number;
    elapsedTimeS?: number;
    movingTimeS?: number;
    elevationGainM?: number;
    avgHeartRate?: number;
    maxHeartRate?: number;
    startTime?: string;
    bbox?: [number, number, number, number];
}

const EARTH_RADIUS_M = 6371008.8;
const rad = (d: number) => (d * Math.PI) / 180;

export const haversineM = (a: { lat: number; lon: number }, b: { lat: number; lon: number }): number => {
    const dLat = rad(b.lat - a.lat);
    const dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
};

export const isValidPoint = (p: { lat: number; lon: number }): boolean =>
    Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 && !(p.lat === 0 && p.lon === 0);

/** Below this speed a stretch of the track counts as stopped (as in most sport apps). */
const MOVING_SPEED_MS = 0.5;
/** A gap longer than this between two points is a pause, never moving time. */
const MAX_MOVING_GAP_S = 120;
/** Climbs smaller than this are GPS noise and not counted as elevation gain. */
const CLIMB_THRESHOLD_M = 3;

/** Distance, times, climb, heart rate and bounds of a track. */
export const summarizeTrack = (points: TrackPoint[]): TrackSummary => {
    const pts = points.filter(isValidPoint);
    let distanceM = 0;
    let movingS = 0;
    let hasTimes = false;
    for (let i = 1; i < pts.length; i++) {
        const d = haversineM(pts[i - 1], pts[i]);
        distanceM += d;
        const t0 = pts[i - 1].t, t1 = pts[i].t;
        if (t0 !== undefined && t1 !== undefined && t1 > t0) {
            hasTimes = true;
            const dt = (t1 - t0) / 1000;
            if (dt <= MAX_MOVING_GAP_S && d / dt >= MOVING_SPEED_MS) movingS += dt;
        }
    }

    const times = points.map(p => p.t).filter((t): t is number => t !== undefined && Number.isFinite(t));
    const start = times.length ? Math.min(...times) : undefined;
    const end = times.length ? Math.max(...times) : undefined;

    // Elevation gain with hysteresis: a rise counts once it is more than the threshold above the lowest point since the last counted climb.
    let gain = 0;
    let base: number | undefined;
    let hasEle = false;
    for (const p of points) {
        if (p.ele === undefined || !Number.isFinite(p.ele)) continue;
        hasEle = true;
        if (base === undefined || p.ele < base) base = p.ele;
        else if (p.ele - base >= CLIMB_THRESHOLD_M) { gain += p.ele - base; base = p.ele; }
    }

    const hrs = points.map(p => p.hr).filter((h): h is number => h !== undefined && h > 0 && h < 300);

    let bbox: TrackSummary['bbox'];
    if (pts.length) {
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const p of pts) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); }
        bbox = [round6(w), round6(s), round6(e), round6(n)];
    }

    return {
        distanceM: Math.round(distanceM * 10) / 10,
        elapsedTimeS: start !== undefined && end !== undefined ? Math.round((end - start) / 1000) : undefined,
        movingTimeS: hasTimes ? Math.round(movingS) : undefined,
        elevationGainM: hasEle ? Math.round(gain) : undefined,
        avgHeartRate: hrs.length ? Math.round(hrs.reduce((a, b) => a + b, 0) / hrs.length) : undefined,
        maxHeartRate: hrs.length ? Math.max(...hrs) : undefined,
        startTime: start !== undefined ? new Date(start).toISOString() : undefined,
        bbox,
    };
};

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Google encoded polyline (precision 5) of [lat, lon] pairs. */
export const encodePolyline = (coords: [number, number][], precision = 5): string => {
    const factor = 10 ** precision;
    let out = '';
    let prevLat = 0, prevLon = 0;
    const enc = (v: number) => {
        let n = v < 0 ? ~(v << 1) : v << 1;
        let s = '';
        while (n >= 0x20) { s += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; }
        return s + String.fromCharCode(n + 63);
    };
    for (const [lat, lon] of coords) {
        const la = Math.round(lat * factor), lo = Math.round(lon * factor);
        out += enc(la - prevLat) + enc(lo - prevLon);
        prevLat = la; prevLon = lo;
    }
    return out;
};

/** Inverse of encodePolyline: [lat, lon] pairs. */
export const decodePolyline = (str: string, precision = 5): [number, number][] => {
    const factor = 10 ** precision;
    const out: [number, number][] = [];
    let i = 0, lat = 0, lon = 0;
    const next = () => {
        let result = 0, shift = 0, b: number;
        do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
        return result & 1 ? ~(result >> 1) : result >> 1;
    };
    while (i < str.length) {
        lat += next();
        lon += next();
        out.push([lat / factor, lon / factor]);
    }
    return out;
};

/** Default size budget for a stored track: about 1 to 3 hours of dense GPS at full detail. */
export const TRACK_CHAR_BUDGET = 120000;

/**
 * Encodes a track, simplifying it only as much as needed to fit the budget. Starts at about 1 m of tolerance
 * (drops only the redundant points of straight stretches) and doubles it until the encoded line fits.
 */
export const compactTrack = (points: TrackPoint[], maxChars = TRACK_CHAR_BUDGET): string => {
    const coords = points.filter(isValidPoint).map(p => [p.lat, p.lon] as [number, number]);
    if (coords.length === 0) return '';
    let tolerance = 0.00001;
    let encoded = encodePolyline(simplifyPath(coords, tolerance));
    while (encoded.length > maxChars && tolerance < 1) {
        tolerance *= 2;
        encoded = encodePolyline(simplifyPath(coords, tolerance));
    }
    return encoded;
};

/** Size budget of the light route copy the activity map draws (`?fields=map`; backend_files/mapTrack.js). */
export const MAP_TRACK_CHARS = 3000;

/** A stored track simplified for the overview map: from about 10 m of tolerance, doubled until it fits. */
export const mapTrackOf = (track: string | undefined, maxChars = MAP_TRACK_CHARS): string | undefined => {
    if (!track) return undefined;
    const coords = decodePolyline(track);
    if (coords.length < 2) return undefined;
    let tolerance = 0.0001;
    let encoded = encodePolyline(simplifyPath(coords, tolerance));
    while (encoded.length > maxChars && tolerance < 1) {
        tolerance *= 2;
        encoded = encodePolyline(simplifyPath(coords, tolerance));
    }
    return encoded;
};
