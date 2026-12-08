// Planned routes (WG-12, D-27): a hike someone means to do, kept apart from recorded activities (what they did).
// A planned route holds its line, optional elevations with their source, and where it came from; its figures are
// worked out from those and labelled (measured from the line, from elevation data, or estimated by a formula).
// Pure: the server, the app and the tests share this module. Nothing here is a safety statement about a trail.

export const PLANNED_ROUTE_ID = /^route-[0-9a-z][0-9a-z-]{5,80}$/;
/** Sports a planned route can be for. Hiking first (the roadmap's scope); others need their own approval. */
export const PLANNED_SPORTS = Object.freeze(['hike']);
export const ROUTE_SOURCES = Object.freeze(['drawn', 'gpx']);
export const ELEVATION_SOURCES = Object.freeze(['gpx', 'open-meteo', 'none']);
export const ROUTE_LIMITS = Object.freeze({ points: 5000, name: 200, notes: 4000, waypoints: 100 });

const DANGEROUS = new Set(['__proto__', 'constructor', 'prototype']);
const hasDangerousKey = (v, depth = 0) => !!v && typeof v === 'object' && depth <= 8 && Object.keys(v).some(k => DANGEROUS.has(k) || hasDangerousKey(v[k], depth + 1));
const isText = (v, max) => v === undefined || v === null || (typeof v === 'string' && v.length <= max);
const isId = (v) => v === undefined || v === null || (typeof v === 'string' && v.length > 0 && v.length <= 200);
const DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const finite = (n) => typeof n === 'number' && Number.isFinite(n);

/** A planned route record's problem, or null. */
export const plannedRouteProblem = (r) => {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return 'route must be an object';
    if (typeof r.id !== 'string' || !PLANNED_ROUTE_ID.test(r.id)) return 'id must look like route-<uuid>';
    if (typeof r.name !== 'string' || !r.name.trim() || r.name.length > ROUTE_LIMITS.name) return `name is required (max ${ROUTE_LIMITS.name} characters)`;
    if (!PLANNED_SPORTS.includes(r.sport)) return `sport must be one of ${PLANNED_SPORTS.join(', ')}`;
    if (!ROUTE_SOURCES.includes(r.source)) return `source must be one of ${ROUTE_SOURCES.join(', ')}`;
    if (!Array.isArray(r.points) || r.points.length < 2 || r.points.length > ROUTE_LIMITS.points) return `points must hold 2-${ROUTE_LIMITS.points} positions`;
    for (const p of r.points) {
        if (!Array.isArray(p) || p.length < 2 || p.length > 3) return 'each point is [lat, lon] or [lat, lon, elevation]';
        if (!finite(p[0]) || !finite(p[1]) || Math.abs(p[0]) > 90 || Math.abs(p[1]) > 180) return 'point coordinates are out of range';
        if (p.length === 3 && p[2] !== null && (!finite(p[2]) || p[2] < -500 || p[2] > 9000)) return 'elevation must be metres between -500 and 9000, or null';
    }
    if (!ELEVATION_SOURCES.includes(r.elevationSource ?? 'none')) return `elevationSource must be one of ${ELEVATION_SOURCES.join(', ')}`;
    if (r.waypoints !== undefined && r.waypoints !== null) {
        if (!Array.isArray(r.waypoints) || r.waypoints.length > ROUTE_LIMITS.waypoints) return `waypoints must be a list (max ${ROUTE_LIMITS.waypoints})`;
        for (const w of r.waypoints) if (!w || !finite(w.lat) || !finite(w.lon) || !isText(w.name, 200)) return 'each waypoint needs lat, lon and an optional name';
    }
    if (r.followsPaths !== undefined && typeof r.followsPaths !== 'boolean') return 'followsPaths must be true or false';
    if (!isId(r.tripId) || !isId(r.activityId) || !isId(r.placeId)) return 'tripId, activityId and placeId must be ids';
    if (r.date !== undefined && r.date !== null && (typeof r.date !== 'string' || !DATE.test(r.date))) return 'date must look like YYYY-MM-DD';
    if (r.date && !r.tripId) return 'a day needs a trip';
    if (!isText(r.notes, ROUTE_LIMITS.notes)) return `notes must be text (max ${ROUTE_LIMITS.notes} characters)`;
    if (hasDangerousKey(r)) return 'keys named __proto__, constructor or prototype are not allowed';
    return null;
};

const toRad = (d) => (d * Math.PI) / 180;
export const metresBetween = (a, b) => {
    const dLat = toRad(b[0] - a[0]), dLon = toRad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
};

/** Ascent counts only climbs past this many metres since the last turn, so GPS and DEM noise do not add up. */
export const ELEVATION_THRESHOLD_M = 5;

/** Distance along the line (km) and elevation (m or null) at each point, for a profile chart. */
export const routeProfile = (points) => {
    const d = [0], ele = [points[0]?.[2] ?? null];
    for (let i = 1; i < points.length; i++) {
        d.push(d[i - 1] + metresBetween(points[i - 1], points[i]) / 1000);
        ele.push(points[i][2] ?? null);
    }
    return { d, ele };
};

/**
 * Hiking time by DIN 33466 (the German hiking-sign standard): 4 km/h on the flat, 300 m/h up, 500 m/h down; the
 * smaller of horizontal and vertical time counts half. Minutes. Without elevation it is flat time only.
 */
export const hikingMinutes = (km, ascentM, descentM) => {
    const flat = km / 4;
    if (ascentM == null || descentM == null) return Math.round(flat * 60);
    const vertical = ascentM / 300 + descentM / 500;
    return Math.round((Math.max(flat, vertical) + Math.min(flat, vertical) / 2) * 60);
};

/**
 * The route's figures. Distance is measured from the line; ascent, descent, lowest/highest point and the steepest
 * 200 m come from the elevations when at least 90 % of points have one, else they are null (unknown). Duration is
 * a DIN 33466 estimate; difficulty is an estimate from distance, ascent and steepness, with its reasons.
 */
export const routeMetrics = (points) => {
    const { d, ele } = routeProfile(points);
    const distanceKm = d[d.length - 1] || 0;
    const known = ele.filter((e) => e != null).length;
    const coverage = points.length ? known / points.length : 0;
    let ascentM = null, descentM = null, minEleM = null, maxEleM = null, maxGradePct = null;
    if (coverage >= 0.9) {
        // Fill gaps by carrying the last known value, then count climbs past the threshold.
        const filled = [];
        let last = ele.find((e) => e != null);
        for (const e of ele) { if (e != null) last = e; filled.push(last); }
        ascentM = 0; descentM = 0;
        let anchor = filled[0];
        for (const e of filled) {
            if (e - anchor >= ELEVATION_THRESHOLD_M) { ascentM += e - anchor; anchor = e; }
            else if (anchor - e >= ELEVATION_THRESHOLD_M) { descentM += anchor - e; anchor = e; }
        }
        ascentM = Math.round(ascentM); descentM = Math.round(descentM);
        minEleM = Math.round(Math.min(...filled)); maxEleM = Math.round(Math.max(...filled));
        // Steepest grade over any 200 m stretch (shorter routes: the whole line).
        maxGradePct = 0;
        let j = 0;
        for (let i = 0; i < filled.length; i++) {
            while (j < filled.length - 1 && (d[j] - d[i]) * 1000 < 200) j++;
            const run = (d[j] - d[i]) * 1000;
            if (run >= Math.min(200, distanceKm * 1000 * 0.99) && run > 0) maxGradePct = Math.max(maxGradePct, Math.abs(filled[j] - filled[i]) / run * 100);
        }
        maxGradePct = Math.round(maxGradePct);
    }
    const loop = points.length > 2 && metresBetween(points[0], points[points.length - 1]) < 200;
    const durationMin = hikingMinutes(distanceKm, ascentM, descentM);
    return { distanceKm: Math.round(distanceKm * 100) / 100, ascentM, descentM, minEleM, maxEleM, maxGradePct, elevationCoverage: Math.round(coverage * 100) / 100, durationMin, loop, difficulty: difficultyOf(distanceKm, ascentM, maxGradePct) };
};

/**
 * A rough difficulty from the numbers only: easy, moderate or hard, with the reasons. Terrain, exposure, surface,
 * weather and closures are not known here, which the app says next to it.
 */
export const difficultyOf = (km, ascentM, maxGradePct) => {
    const reasons = [];
    let level = 0;
    if (km > 20) { level = 2; reasons.push('over 20 km'); } else if (km > 10) { level = Math.max(level, 1); reasons.push('over 10 km'); }
    if (ascentM != null) {
        if (ascentM > 1000) { level = 2; reasons.push('over 1000 m of climbing'); } else if (ascentM > 400) { level = Math.max(level, 1); reasons.push('over 400 m of climbing'); }
    }
    if (maxGradePct != null) {
        if (maxGradePct > 25) { level = 2; reasons.push('stretches steeper than 25 %'); } else if (maxGradePct > 12) { level = Math.max(level, 1); reasons.push('stretches steeper than 12 %'); }
    }
    if (ascentM == null) reasons.push('climbing unknown');
    return { level: ['easy', 'moderate', 'hard'][level], reasons };
};

/** Points thinned to at most `max` by keeping every n-th (and the last), for storage limits. */
export const thinPoints = (points, max = ROUTE_LIMITS.points) => {
    if (points.length <= max) return points;
    const step = Math.ceil(points.length / max);
    const out = points.filter((_, i) => i % step === 0);
    if (out[out.length - 1] !== points[points.length - 1]) out.push(points[points.length - 1]);
    return out.slice(0, max);
};

/**
 * How well a recorded activity's track follows a planned route: the share of route points within 100 m of the
 * track (sampled). Used to suggest which workout to link; linking never creates or changes an activity.
 */
/** Metres from point p to the segment a-b (flat projection around p: fine at the 100 m scale this is used for). */
const metresToSegment = (p, a, b) => {
    const k = Math.cos((p[0] * Math.PI) / 180);
    const ax = (a[1] - p[1]) * k, ay = a[0] - p[0], bx = (b[1] - p[1]) * k, by = b[0] - p[0];
    const dx = bx - ax, dy = by - ay;
    const len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    return Math.hypot(ax + t * dx, ay + t * dy) * 111_195;
};

/** Share of the route's points within 100 m of the track's line. Map tracks are simplified (straight stretches keep
 *  only their ends), so the distance is to the track's segments, not to its points. */
export const trackMatch = (routePoints, track) => {
    if (!routePoints.length || !track.length) return 0;
    const step = Math.max(1, Math.floor(routePoints.length / 200));
    const tStep = Math.max(1, Math.floor(track.length / 2000));
    const t = track.filter((_, i) => i % tStep === 0 || i === track.length - 1);
    const near1 = (p) => (t.length === 1 ? metresBetween(p, t[0]) <= 100 : t.some((q, j) => j > 0 && metresToSegment(p, t[j - 1], q) <= 100));
    let near = 0, total = 0;
    for (let i = 0; i < routePoints.length; i += step) {
        total++;
        if (near1(routePoints[i])) near++;
    }
    return total ? near / total : 0;
};

const xml = (s) => String(s).replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]));

/** GPX 1.1 of a planned route: a route (<rte>) so apps read it as a plan, not as a recorded track. */
export const plannedRouteGpx = (route) => [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<gpx version="1.1" creator="WanderGrid" xmlns="http://www.topografix.com/GPX/1/1">',
    `<metadata><name>${xml(route.name)}</name></metadata>`,
    ...(route.waypoints || []).map((w) => `<wpt lat="${w.lat.toFixed(6)}" lon="${w.lon.toFixed(6)}"><name>${xml(w.name || '')}</name></wpt>`),
    `<rte><name>${xml(route.name)}</name>`,
    ...route.points.map((p) => `<rtept lat="${p[0].toFixed(6)}" lon="${p[1].toFixed(6)}">${p[2] != null ? `<ele>${Math.round(p[2] * 10) / 10}</ele>` : ''}</rtept>`),
    '</rte>',
    '</gpx>',
].join('\n');
