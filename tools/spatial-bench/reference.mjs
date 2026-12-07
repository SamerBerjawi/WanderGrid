// Brute-force answers that every approach is checked against (WG-02). Deliberately simple: radius, k-nearest and
// viewport scan every place; corridors scan a coarse 1° grid around each arc, whose cells are chosen generously.
import { boxesAround, haversineM, pointLineM } from './geo.mjs';

const inViewport = (lat, lon, v) => lat >= v.s && lat <= v.n && (v.w <= v.e ? lon >= v.w && lon <= v.e : lon >= v.w || lon <= v.e);

export const referenceRadius = (places, points, radii, k) => points.map(([qLat, qLon]) => {
    const d = new Float64Array(places.count);
    for (let i = 0; i < places.count; i++) d[i] = haversineM(qLat, qLon, places.lat[i], places.lon[i]);
    const byRadius = radii.map(r => { const ids = []; for (let i = 0; i < places.count; i++) if (d[i] <= r) ids.push(places.id[i]); return { r, ids, d }; });
    const best = [];
    for (let i = 0; i < places.count; i++) {
        if (best.length < k + 5 || d[i] < d[best[best.length - 1]]) {
            let j = best.length;
            while (j > 0 && d[best[j - 1]] > d[i]) j--;
            best.splice(j, 0, i);
            if (best.length > k + 5) best.pop();
        }
    }
    return { byRadius: byRadius.map(({ r, ids }) => ({ r, ids })), knn: best.map(i => ({ id: places.id[i], d: d[i] })) };
});

export const referenceViewport = (places, viewports) => viewports.map(v => {
    const ids = [];
    for (let i = 0; i < places.count; i++) if (inViewport(places.lat[i], places.lon[i], v)) ids.push(places.id[i]);
    return ids;
});

/** 1° grid of place indexes, for the corridor reference. */
export const gridOf = places => {
    const grid = new Map();
    for (let i = 0; i < places.count; i++) {
        const key = `${Math.floor(places.lat[i])}:${Math.floor(places.lon[i])}`;
        let cell = grid.get(key);
        if (!cell) grid.set(key, cell = []);
        cell.push(i);
    }
    return grid;
};

export const referenceCorridor = (places, grid, line, buffer) => {
    const keys = new Set();
    // Every vertex's circle of buffer + half an arc + 1 km covers the corridor; its boxes name the 1° cells to scan.
    for (const [lat, lon] of line) {
        for (const b of boxesAround(lat, lon, buffer + 2000)) {
            for (let y = Math.floor(b.s); y <= Math.floor(Math.min(b.n, 89.999999)); y++) {
                for (let x = Math.floor(b.w); x <= Math.floor(Math.min(b.e, 179.999999)); x++) keys.add(`${y}:${x}`);
            }
        }
    }
    const ids = [];
    for (const key of keys) for (const i of grid.get(key) || []) {
        if (pointLineM(places.lat[i], places.lon[i], line) <= buffer) ids.push(places.id[i]);
    }
    return ids;
};

/** Compares two id lists; ties within 1 mm of the limit are counted as float ties, not errors. */
export const compare = (expected, actual, distanceOf, limit) => {
    const e = new Set(expected), a = new Set(actual);
    const missing = [...e].filter(id => !a.has(id)), extra = [...a].filter(id => !e.has(id));
    const real = id => !(distanceOf && limit !== undefined && Math.abs(distanceOf(id) - limit) < 1e-3);
    return { missing: missing.filter(real).length, extra: extra.filter(real).length, ties: missing.length + extra.length - missing.filter(real).length - extra.filter(real).length };
};
