// Recorded location history (WG-20, D-31): turning a member's Dawarich points for a trip into a cleaned track,
// stops and suggested visits. Pure: shared by the server (sync) and the app (display). Nothing here confirms a
// visit; a suggestion becomes a visit only when the member confirms it.

const R = 6371008.8;
const rad = (d) => (d * Math.PI) / 180;
export const metres = (a, b) => {
    const dLat = rad(b.lat - a.lat), dLon = rad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
};

export const LOCATION_DEFAULTS = Object.freeze({
    maxAccuracyM: 150, spikeKmh: 250, gapMinutes: 30, jumpKm: 50, stopRadiusM: 100, stopMinutes: 10, matchRadiusM: 150, maxPoints: 4000,
});
export const DISTANCE_METHOD = 'Sum of straight lines between recorded points; gaps over 30 minutes and jumps over 50 km (flights, missing data) are not counted.';

const num = (v) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);

/** One Dawarich point as {t (ms), lat, lon, acc?}, or null. Accepts numbers or numeric strings, a WKT `lonlat`. */
export const parsePoint = (p) => {
    if (!p || typeof p !== 'object') return null;
    let lat = num(p.latitude ?? p.lat), lon = num(p.longitude ?? p.lon);
    if ((!Number.isFinite(lat) || !Number.isFinite(lon)) && typeof p.lonlat === 'string') {
        const m = /POINT\s*\(\s*(-?[\d.]+)\s+(-?[\d.]+)\s*\)/i.exec(p.lonlat);
        if (m) { lon = Number(m[1]); lat = Number(m[2]); }
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180 || (lat === 0 && lon === 0)) return null;
    let t = num(p.timestamp);
    if (Number.isFinite(t)) t = t > 1e12 ? t : t * 1000;
    else t = Date.parse(p.recorded_at || p.created_at || '');
    if (!Number.isFinite(t)) return null;
    const acc = num(p.accuracy);
    return { t: Math.round(t), lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, ...(Number.isFinite(acc) ? { acc } : {}) };
};

/** Inside any masked zone ({lat, lon, radiusM})? */
export const masked = (p, zones = []) => zones.some((z) => metres(p, z) <= z.radiusM);

/**
 * Sorted, de-duplicated points without poor fixes, single-point spikes and masked zones; with what was dropped.
 */
export const cleanPoints = (raw, { zones = [], maxAccuracyM = LOCATION_DEFAULTS.maxAccuracyM, spikeKmh = LOCATION_DEFAULTS.spikeKmh } = {}) => {
    const dropped = { invalid: 0, duplicates: 0, accuracy: 0, spikes: 0, masked: 0 };
    const pts = [];
    for (const r of raw) { const p = parsePoint(r); if (p) pts.push(p); else dropped.invalid++; }
    pts.sort((a, b) => a.t - b.t);
    const unique = [];
    for (const p of pts) {
        if (unique.length && unique[unique.length - 1].t === p.t) { dropped.duplicates++; continue; }
        if (p.acc !== undefined && p.acc > maxAccuracyM) { dropped.accuracy++; continue; }
        if (masked(p, zones)) { dropped.masked++; continue; }
        unique.push(p);
    }
    const kmh = (a, b) => (metres(a, b) / 1000) / Math.max(1 / 3600, (b.t - a.t) / 3_600_000);
    const out = [];
    for (let i = 0; i < unique.length; i++) {
        const prev = out[out.length - 1], cur = unique[i], next = unique[i + 1];
        // A spike: far out and straight back, while before and after are close together.
        if (prev && next && kmh(prev, cur) > spikeKmh && kmh(cur, next) > spikeKmh && kmh(prev, next) < spikeKmh / 5) { dropped.spikes++; continue; }
        out.push(cur);
    }
    return { points: out, dropped };
};

/** Runs of points with no gap longer than `gapMinutes` and no jump longer than `jumpKm`. */
export const segmentsOf = (points, { gapMinutes = LOCATION_DEFAULTS.gapMinutes, jumpKm = LOCATION_DEFAULTS.jumpKm } = {}) => {
    const segs = [];
    let cur = [];
    for (const p of points) {
        const last = cur[cur.length - 1];
        if (last && (p.t - last.t > gapMinutes * 60000 || metres(last, p) > jumpKm * 1000)) { segs.push(cur); cur = []; }
        cur.push(p);
    }
    if (cur.length) segs.push(cur);
    return segs;
};

export const distanceKm = (segs) => Math.round(segs.reduce((s, seg) => s + seg.slice(1).reduce((d, p, i) => d + metres(seg[i], p), 0), 0) / 10) / 100;

/**
 * Stops: stretches where the member stayed within `radiusM` of where they arrived for at least `minMinutes`. A gap
 * in the data inside a stop is allowed (phones record less when still).
 */
export const detectStops = (points, { radiusM = LOCATION_DEFAULTS.stopRadiusM, minMinutes = LOCATION_DEFAULTS.stopMinutes } = {}) => {
    const stops = [];
    let i = 0;
    while (i < points.length) {
        const anchor = points[i];
        let j = i + 1;
        while (j < points.length && metres(anchor, points[j]) <= radiusM) j++;
        const last = points[j - 1];
        if (last.t - anchor.t >= minMinutes * 60000) {
            const run = points.slice(i, j);
            const lat = run.reduce((s, p) => s + p.lat, 0) / run.length, lon = run.reduce((s, p) => s + p.lon, 0) / run.length;
            stops.push({ key: `stop-${anchor.t}`, lat: Math.round(lat * 1e6) / 1e6, lon: Math.round(lon * 1e6) / 1e6, start: anchor.t, end: last.t, minutes: Math.round((last.t - anchor.t) / 60000), points: run.length });
            i = j;
        } else i++;
    }
    return stops;
};

/** The date at an instant in a zone (else UTC), YYYY-MM-DD. */
export const localDate = (t, zone) => {
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: zone || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(t)); }
    catch { return new Date(t).toISOString().slice(0, 10); }
};

/**
 * Suggested matches: for each stop, the nearest trip item with a position within `radiusM` on the stop's local day
 * (multi-day items such as stays cover their days). A suggestion is only that: `confirmed` stays false until the
 * member answers, and a rejected stop is not suggested again.
 */
export const matchStops = (stops, candidates, { radiusM = LOCATION_DEFAULTS.matchRadiusM, zone = null, rejected = [] } = {}) => {
    const out = [];
    const no = new Set(rejected);
    for (const s of stops) {
        if (no.has(s.key)) continue;
        const day = localDate(s.start, zone);
        let best = null;
        for (const c of candidates) {
            if (!(c.date <= day && day <= (c.endDate || c.date))) continue;
            const d = metres(s, c);
            if (d <= radiusM && (!best || d < best.distanceM)) best = { stopKey: s.key, itemId: c.itemId, kind: c.kind, placeId: c.placeId || null, name: c.name, distanceM: Math.round(d), date: day };
        }
        if (best) out.push(best);
    }
    return out;
};

/** Every n-th point so that a line has at most `max` points (first and last kept). */
export const thin = (points, max = LOCATION_DEFAULTS.maxPoints) => {
    if (points.length <= max) return points;
    const step = points.length / max;
    const out = [];
    for (let i = 0; i < max - 1; i++) out.push(points[Math.floor(i * step)]);
    out.push(points[points.length - 1]);
    return out;
};

/** The stored track for a trip: thinned segments as [lon, lat, t] lines, stops, totals and what was dropped. */
export const buildTrack = (raw, { zones = [], stopRadiusM, stopMinutes } = {}) => {
    const { points, dropped } = cleanPoints(raw, { zones });
    const segs = segmentsOf(points);
    const stops = detectStops(points, { radiusM: stopRadiusM, minMinutes: stopMinutes });
    const budget = Math.max(2, Math.floor(LOCATION_DEFAULTS.maxPoints / Math.max(1, segs.length)));
    return {
        segments: segs.filter((s) => s.length > 1).map((s) => thin(s, budget).map((p) => [p.lon, p.lat, p.t])),
        stops,
        distanceKm: distanceKm(segs),
        method: DISTANCE_METHOD,
        points: points.length,
        received: raw.length,
        gaps: Math.max(0, segs.length - 1),
        dropped,
        from: points[0]?.t ?? null,
        to: points[points.length - 1]?.t ?? null,
    };
};

/** Parses masked zones typed as "lat, lon, radius" lines; returns the zones and the lines that could not be read. */
export const parseZones = (text) => {
    const zones = [], bad = [];
    for (const line of String(text || '').split('\n').map((l) => l.trim()).filter(Boolean)) {
        const [a, b, c] = line.split(/[,;\s]+/).map(Number);
        if (Number.isFinite(a) && Number.isFinite(b) && Math.abs(a) <= 90 && Math.abs(b) <= 180) zones.push({ lat: a, lon: b, radiusM: Number.isFinite(c) && c >= 50 && c <= 5000 ? c : 300 });
        else bad.push(line);
    }
    return { zones, bad };
};
