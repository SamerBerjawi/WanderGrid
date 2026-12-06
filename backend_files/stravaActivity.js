'use strict';
/**
 * Hike, Bike, Run (D-09, D-10): pure helpers for the Strava API sync (strava.js). Turns Strava's activity JSON into a
 * stored activity, reads Strava's rate-limit headers and works out what a sync asks for. No I/O.
 */
const { decodePolyline } = require('./mapTrack');

/** Stored tracks are capped by records.js (ACTIVITY_LIMITS.trackChars). */
const MAX_TRACK_CHARS = 600000;
/** Polling asks again for this much before the newest activity it saw, for activities uploaded late (a watch synced days after). */
const OVERLAP_S = 7 * 86400;
/** Strava started in 2009: an older "sync from" date is a typo. */
const EARLIEST_SYNC_FROM = '2008-01-01';
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** One sport name for the many ways Strava spells them. Mirrors normalizeSport in utils/activityFiles.ts. */
const normalizeSport = (raw) => {
    if (raw === null || raw === undefined || raw === '') return 'Other';
    const s = String(raw).trim().toLowerCase().replace(/[\s_-]+/g, '');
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

/** The id an activity from Strava is stored under; the export import uses the same (utils/stravaExport.ts), so neither duplicates the other. */
const stravaActivityId = (stravaId) => `strava-${stravaId}`;

/** Strava's "(GMT+01:00) Europe/Brussels" as "Europe/Brussels". */
const parseTimezone = (tz) => {
    const m = /\)\s*([A-Za-z_]+(?:\/[A-Za-z0-9_+-]+)*)\s*$/.exec(String(tz || ''));
    return m ? m[1].slice(0, 100) : undefined;
};

const num = (v, digits = 0, max = Infinity) => {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > max) return undefined;
    const f = 10 ** digits;
    return Math.round(v * f) / f;
};

/** [west, south, east, north] of an encoded polyline, or undefined when it has no points. */
const bboxOf = (track) => {
    const pts = decodePolyline(track).filter(([lat, lon]) => Math.abs(lat) <= 90 && Math.abs(lon) <= 180 && !(lat === 0 && lon === 0));
    if (pts.length === 0) return undefined;
    let w = 180, s = 90, e = -180, n = -90;
    for (const [lat, lon] of pts) { if (lon < w) w = lon; if (lon > e) e = lon; if (lat < s) s = lat; if (lat > n) n = lat; }
    return [w, s, e, n];
};

/**
 * A Strava activity (summary or detailed JSON) as a stored activity. The detailed route (`map.polyline`) wins over the
 * summary's simplified one. Exploration cells are left out: the page fills them in (fillMissingCells), as for
 * activities imported before cells existed. Throws when Strava gives no id or start time.
 */
const toStoredActivity = (a) => {
    if (!a || !/^\d+$/.test(String(a.id ?? ''))) throw new Error('Strava activity without an id');
    const start = typeof a.start_date === 'string' ? Date.parse(a.start_date) : NaN;
    if (!Number.isFinite(start)) throw new Error('Strava activity without a start time');
    const out = {
        id: stravaActivityId(a.id),
        sport: normalizeSport(a.sport_type || a.type),
        startTime: new Date(start).toISOString(),
        source: 'strava',
        externalId: String(a.id),
    };
    const name = typeof a.name === 'string' ? a.name.trim().slice(0, 500) : '';
    if (name) out.name = name;
    const tz = parseTimezone(a.timezone);
    if (tz) out.timezone = tz;
    const totals = {
        distanceM: num(a.distance, 1, 2e6),
        movingTimeS: num(a.moving_time, 0, 30 * 86400),
        elapsedTimeS: num(a.elapsed_time, 0, 30 * 86400),
        elevationGainM: num(a.total_elevation_gain, 1, 30000),
        avgHeartRate: num(a.average_heartrate, 0, 300),
        maxHeartRate: num(a.max_heartrate, 0, 300),
        calories: num(a.calories, 0, 100000),
    };
    for (const [k, v] of Object.entries(totals)) if (v !== undefined) out[k] = v;
    const map = a.map || {};
    const track = [map.polyline, map.summary_polyline].find(t => typeof t === 'string' && t.length > 0 && t.length <= MAX_TRACK_CHARS);
    if (track) {
        const bbox = bboxOf(track);
        if (bbox) { out.track = track; out.bbox = bbox; }
    }
    return out;
};

/** Whether a summary has a route worth asking the detailed activity for (indoor and hand-entered ones don't). */
const hasRoute = (a) => typeof a?.map?.summary_polyline === 'string' && a.map.summary_polyline.length > 0;

/** "YYYY-MM-DD" a member may sync from: a real day, not before Strava existed and not in the future. */
const syncFromError = (v, today = new Date().toISOString().slice(0, 10)) => {
    if (typeof v !== 'string' || !DAY.test(v) || Number.isNaN(Date.parse(`${v}T00:00:00Z`)) || new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v) return 'Pick a date to sync from (YYYY-MM-DD).';
    if (v < EARLIEST_SYNC_FROM) return 'Pick a date after 2008.';
    if (v > today) return 'The sync date cannot be in the future.';
    return null;
};

/** Epoch seconds a sync lists activities after: the sync-from day, or a week before the newest activity seen. */
const listAfter = (syncFrom, cursor) => {
    const from = Math.floor(Date.parse(`${syncFrom}T00:00:00Z`) / 1000) - 1;
    return Number.isFinite(cursor) ? Math.max(from, cursor - OVERLAP_S) : from;
};

/** Two comma-separated numbers ("100,1000"): the 15-minute and daily values of a rate-limit header. */
const pair = (v) => {
    const [a, b] = String(v || '').split(',').map(x => Number(x.trim()));
    return Number.isFinite(a) && Number.isFinite(b) ? [a, b] : null;
};

/** Next quarter hour (Strava's short window resets at :00, :15, :30, :45) and next UTC midnight (the daily one). */
const nextQuarterHour = (now) => { const q = 15 * 60000; return Math.floor(now / q) * q + q; };
const nextUtcMidnight = (now) => { const d = new Date(now); return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1); };

/**
 * Until when the sync should stop asking Strava, from a response's headers (or a 429): when the read limits
 * (X-ReadRateLimit-*, else the overall X-RateLimit-*) are nearly used, wait for the window to reset. A margin is
 * kept so the member's other Strava apps and the next webhook still get through. 0 means go on.
 */
const pauseUntil = (headers, status, now = Date.now()) => {
    const get = (k) => (typeof headers?.get === 'function' ? headers.get(k) : headers?.[k]);
    const limit = pair(get('x-readratelimit-limit')) || pair(get('x-ratelimit-limit'));
    const usage = pair(get('x-readratelimit-usage')) || pair(get('x-ratelimit-usage'));
    if (limit && usage) {
        if (usage[1] >= limit[1] - 20) return nextUtcMidnight(now);
        if (usage[0] >= limit[0] - 10) return nextQuarterHour(now);
    }
    if (status === 429) return usage && limit && usage[1] >= limit[1] ? nextUtcMidnight(now) : nextQuarterHour(now);
    return 0;
};

module.exports = {
    MAX_TRACK_CHARS, OVERLAP_S, normalizeSport, stravaActivityId, parseTimezone, bboxOf, toStoredActivity, hasRoute,
    syncFromError, listAfter, pauseUntil, nextQuarterHour, nextUtcMidnight,
};
