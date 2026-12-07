// Spherical geometry for the spatial benchmark (WG-02). Pure, no dependencies.
// Everything is on a sphere of the mean Earth radius, so it matches PostGIS geography with use_spheroid = false
// and earthdistance once earth() is set to the same radius. Coordinates are degrees, distances metres.

export const R = 6371008.8;
const rad = d => d * Math.PI / 180;
const deg = r => r * 180 / Math.PI;

export const haversineM = (lat1, lon1, lat2, lon2) => {
    const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
    const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
};

/** Longitude into [-180, 180). */
export const wrapLon = lon => ((((lon + 180) % 360) + 360) % 360) - 180;

/**
 * Latitude/longitude boxes that contain every point within `r` metres of (lat, lon). One box normally, two when the
 * circle crosses 180°, and a full longitude band when it reaches a pole. Boxes are { s, n, w, e } with w <= e.
 */
export const boxesAround = (lat, lon, r) => {
    const ang = r / R;
    const dLat = deg(ang);
    const s = lat - dLat, n = lat + dLat;
    if (n >= 90 || s <= -90) return [{ s: Math.max(-90, s), n: Math.min(90, n), w: -180, e: 180 }];
    const sinRatio = Math.sin(ang) / Math.cos(rad(lat));
    if (sinRatio >= 1) return [{ s, n, w: -180, e: 180 }];
    const dLon = deg(Math.asin(sinRatio));
    return splitLon(s, n, lon - dLon, lon + dLon);
};

/** A box whose west/east may run past ±180, as one or two boxes inside [-180, 180]. */
export const splitLon = (s, n, w, e) => {
    if (e - w >= 360) return [{ s, n, w: -180, e: 180 }];
    if (w < -180) return [{ s, n, w: w + 360, e: 180 }, { s, n, w: -180, e }];
    if (e > 180) return [{ s, n, w, e: 180 }, { s, n, w: -180, e: e - 360 }];
    return [{ s, n, w, e }];
};

const vec = (lat, lon) => {
    const la = rad(lat), lo = rad(lon);
    return [Math.cos(la) * Math.cos(lo), Math.cos(la) * Math.sin(lo), Math.sin(la)];
};
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = a => { const l = Math.hypot(a[0], a[1], a[2]); return l ? [a[0] / l, a[1] / l, a[2] / l] : null; };

/** Distance in metres from a point to the shorter great-circle arc between a and b. */
export const pointArcM = (lat, lon, aLat, aLon, bLat, bLon) => {
    const p = vec(lat, lon), a = vec(aLat, aLon), b = vec(bLat, bLon);
    const n = norm(cross(a, b));
    if (!n) return haversineM(lat, lon, aLat, aLon);
    const c = norm(cross(n, cross(p, n)));
    if (c && dot(cross(a, c), n) >= 0 && dot(cross(c, b), n) >= 0) return R * Math.abs(Math.asin(Math.max(-1, Math.min(1, dot(p, n)))));
    return Math.min(haversineM(lat, lon, aLat, aLon), haversineM(lat, lon, bLat, bLon));
};

/** Distance from a point to a polyline [[lat, lon], ...] made of great-circle arcs. */
export const pointLineM = (lat, lon, line) => {
    let best = Infinity;
    for (let i = 1; i < line.length; i++) {
        const d = pointArcM(lat, lon, line[i - 1][0], line[i - 1][1], line[i][0], line[i][1]);
        if (d < best) best = d;
    }
    return best;
};

/** Point on the great circle from a to b at fraction f (0..1). */
export const interpolate = (aLat, aLon, bLat, bLon, f) => {
    const a = vec(aLat, aLon), b = vec(bLat, bLon);
    const omega = Math.acos(Math.max(-1, Math.min(1, dot(a, b))));
    if (omega < 1e-12) return [aLat, aLon];
    const sa = Math.sin((1 - f) * omega) / Math.sin(omega), sb = Math.sin(f * omega) / Math.sin(omega);
    const v = [sa * a[0] + sb * b[0], sa * a[1] + sb * b[1], sa * a[2] + sb * b[2]];
    return [deg(Math.asin(v[2])), deg(Math.atan2(v[1], v[0]))];
};

/** The polyline from a to b with arcs of at most `stepM` metres. */
export const densify = (aLat, aLon, bLat, bLon, stepM) => {
    const n = Math.max(1, Math.ceil(haversineM(aLat, aLon, bLat, bLon) / stepM));
    return Array.from({ length: n + 1 }, (_, i) => interpolate(aLat, aLon, bLat, bLon, i / n));
};

/** Ray casting on one ring of [lon, lat] (planar, like PostGIS geometry). */
const inRing = (x, y, ring) => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i], [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
};

/** GeoJSON Polygon or MultiPolygon coordinates contain (lon, lat), holes excluded. Planar. */
export const geometryContains = (geometry, lon, lat) => {
    const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    return polys.some(rings => inRing(lon, lat, rings[0]) && !rings.slice(1).some(h => inRing(lon, lat, h)));
};

export const geometryBBox = geometry => {
    const polys = geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates;
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const rings of polys) for (const [x, y] of rings[0]) { if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y; }
    return { w, s, e, n };
};

/** Seeded PRNG (mulberry32): the same seed gives the same data everywhere. */
export const prng = seed => () => {
    seed |= 0; seed = seed + 0x6D2B79F5 | 0;
    let t = Math.imul(seed ^ seed >>> 15, 1 | seed);
    t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
    return ((t ^ t >>> 14) >>> 0) / 4294967296;
};

export const percentile = (values, p) => {
    if (!values.length) return null;
    const v = [...values].sort((a, b) => a - b);
    return v[Math.min(v.length - 1, Math.max(0, Math.ceil(p / 100 * v.length) - 1))];
};
