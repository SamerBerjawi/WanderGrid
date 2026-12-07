// Seeded synthetic places and queries for the spatial benchmark (WG-02).
// Made-up names around real city centres (public coordinates), plus uniform points over the whole sphere and a few
// deliberate edge cases (180°, the poles, 0°/0°). No personal data and nothing downloaded.
import { R, densify, haversineM, prng, wrapLon } from './geo.mjs';

// [name, lat, lon, spread km]: the spread is the standard deviation of the cluster.
export const CENTRES = [
    ['Brussels', 50.8467, 4.3525, 6], ['Paris', 48.8566, 2.3522, 8], ['London', 51.5072, -0.1276, 9],
    ['Amsterdam', 52.3676, 4.9041, 5], ['Berlin', 52.52, 13.405, 8], ['Rome', 41.9028, 12.4964, 6],
    ['Madrid', 40.4168, -3.7038, 7], ['Lisbon', 38.7223, -9.1393, 5], ['Barcelona', 41.3874, 2.1686, 5],
    ['San Sebastián', 43.3183, -1.9812, 3], ['Bilbao', 43.263, -2.935, 4], ['Vienna', 48.2082, 16.3738, 6],
    ['Istanbul', 41.0082, 28.9784, 10], ['Beirut', 33.8938, 35.5018, 4], ['Byblos', 34.1236, 35.6511, 2],
    ['Cairo', 30.0444, 31.2357, 10], ['Nairobi', -1.2921, 36.8219, 7], ['Cape Town', -33.9249, 18.4241, 7],
    ['Dubai', 25.2048, 55.2708, 9], ['Mumbai', 19.076, 72.8777, 9], ['Bangkok', 13.7563, 100.5018, 9],
    ['Singapore', 1.3521, 103.8198, 6], ['Tokyo', 35.6762, 139.6503, 12], ['Kyoto', 35.0116, 135.7681, 5],
    ['Osaka', 34.6937, 135.5023, 7], ['Sapporo', 43.0618, 141.3545, 5], ['Seoul', 37.5665, 126.978, 10],
    ['Sydney', -33.8688, 151.2093, 10], ['Auckland', -36.8509, 174.7645, 6], ['Suva', -18.1248, 178.4501, 3],
    ['Taveuni (180°)', -16.8, 179.99, 6], ['Apia', -13.8333, -171.7667, 3], ['Honolulu', 21.3069, -157.8583, 5],
    ['Anchorage', 61.2181, -149.9003, 6], ['Adak (Aleutians)', 51.88, -176.65, 3], ['Vancouver', 49.2827, -123.1207, 7],
    ['San Francisco', 37.7749, -122.4194, 7], ['New York', 40.7128, -74.006, 10], ['Chicago', 41.8781, -87.6298, 9],
    ['Mexico City', 19.4326, -99.1332, 10], ['Lima', -12.0464, -77.0428, 8], ['Rio de Janeiro', -22.9068, -43.1729, 9],
    ['Buenos Aires', -34.6037, -58.3816, 9], ['Ushuaia', -54.8019, -68.303, 2], ['Reykjavík', 64.1466, -21.9426, 3],
    ['Tromsø', 69.6492, 18.9553, 3], ['Longyearbyen', 78.2232, 15.6267, 2], ['McMurdo', -77.8463, 166.6682, 1],
    ['Quito (0° lat)', -0.1807, -78.4678, 5], ['Gulf of Guinea (0°, 0°)', 0, 0, 20],
];

/** Gaussian pair from the PRNG (Box–Muller). */
const gauss = rnd => {
    const u = Math.max(rnd(), 1e-12), v = rnd();
    return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};

/** A point offset by (north, east) metres from (lat, lon), wrapped at 180° and clamped at the poles. */
const offset = (lat, lon, northM, eastM) => {
    const la = Math.max(-89.999999, Math.min(89.999999, lat + northM / R * 180 / Math.PI));
    const lo = wrapLon(lon + eastM / (R * Math.cos(la * Math.PI / 180)) * 180 / Math.PI);
    return [la, lo];
};

/**
 * `count` places: 83% in city clusters, 15% uniform on the sphere, 2% near-duplicates (the same name as an earlier
 * place, 0–600 m away), and a handful of fixed edge points.
 */
export const generatePlaces = (count, seed = 20261207) => {
    const rnd = prng(seed);
    const id = new Int32Array(count), lat = new Float64Array(count), lon = new Float64Array(count);
    const name = new Array(count), cat = new Int16Array(count);
    const edges = [[89.9999, 0], [-89.9999, 45], [0, 0], [0, 179.9999], [0, -179.9999], [-16.8, 180 - 1e-7], [-16.8, -180]];
    for (let i = 0; i < count; i++) {
        id[i] = i + 1;
        cat[i] = Math.floor(rnd() * 8);
        name[i] = `Place ${(i + 1).toString(36)}`;
        let p;
        const roll = rnd();
        if (i < edges.length) p = edges[i];
        else if (roll < 0.02 && i > 100) {
            const j = Math.floor(rnd() * i);
            name[i] = name[j];
            const d = rnd() * 600, a = rnd() * 2 * Math.PI;
            p = offset(lat[j], lon[j], d * Math.cos(a), d * Math.sin(a));
        } else if (roll < 0.17) {
            p = [Math.asin(2 * rnd() - 1) * 180 / Math.PI, rnd() * 360 - 180];
        } else {
            const c = CENTRES[Math.floor(rnd() * CENTRES.length)];
            p = offset(c[1], c[2], gauss(rnd) * c[3] * 1000, gauss(rnd) * c[3] * 1000);
        }
        lat[i] = p[0]; lon[i] = wrapLon(p[1]);
    }
    return { count, id, lat, lon, name, cat };
};

/** The query set for one dataset: points, viewports, routes, duplicate probes. Seeded and independent of the size. */
export const generateQueries = (places, seed = 7) => {
    const rnd = prng(seed);
    const points = [
        [-16.8, 179.995], [-16.8, -179.995], [89.99, 10], [-89.99, -120], [0, 0], [78.2232, 15.6267],
        [-77.8463, 166.6682], [51.88, -176.65], [50.8467, 4.3525], [35.6762, 139.6503],
    ];
    while (points.length < 160) {
        const c = CENTRES[Math.floor(rnd() * CENTRES.length)];
        points.push(offset(c[1], c[2], gauss(rnd) * c[3] * 1000, gauss(rnd) * c[3] * 1000));
    }
    while (points.length < 200) points.push([Math.asin(2 * rnd() - 1) * 180 / Math.PI, rnd() * 360 - 180]);

    // Viewports { s, n, w, e }; w > e means the box crosses 180°.
    const viewports = [{ s: -19, n: -15, w: 177, e: -178 }, { s: -20, n: -12, w: 170, e: -170 }, { s: 50, n: 54, w: 175, e: -172 }];
    while (viewports.length < 50) {
        const c = CENTRES[Math.floor(rnd() * CENTRES.length)];
        const big = rnd() < 0.3, h = big ? 2 + rnd() * 8 : 0.05 + rnd() * 0.45, w = h * (1.2 + rnd());
        const s = Math.max(-90, c[1] - h / 2), n = Math.min(90, c[1] + h / 2);
        let west = wrapLon(c[2] - w / 2), east = wrapLon(c[2] + w / 2);
        viewports.push({ s, n, w: west, e: east });
    }

    // Routes between pairs of centres 5–1,500 km apart, as great-circle polylines with 2 km arcs (a road would wind
    // more; the corridor maths is the same).
    const routes = [];
    const pairs = [['Suva', 'Taveuni (180°)'], ['Tromsø', 'Longyearbyen'], ['Brussels', 'Paris'], ['San Sebastián', 'Bilbao'],
        ['Beirut', 'Byblos'], ['Tokyo', 'Kyoto'], ['Kyoto', 'Osaka'], ['Amsterdam', 'Berlin'], ['Barcelona', 'Madrid'],
        ['Rome', 'Vienna'], ['Vancouver', 'San Francisco'], ['New York', 'Chicago'], ['Sydney', 'Auckland'],
        ['Lisbon', 'Madrid'], ['Seoul', 'Sapporo'], ['Anchorage', 'Adak (Aleutians)'], ['Brussels', 'Amsterdam'],
        ['Cairo', 'Beirut'], ['Bangkok', 'Singapore'], ['Apia', 'Suva']];
    for (const [a, b] of pairs) {
        const A = CENTRES.find(c => c[0] === a), B = CENTRES.find(c => c[0] === b);
        const km = haversineM(A[1], A[2], B[1], B[2]) / 1000;
        if (km > 3000) continue;
        routes.push({ name: `${a} – ${b}`, km: Math.round(km), line: densify(A[1], A[2], B[1], B[2], 2000) });
    }

    // Duplicate probes: existing places, half of them in the densest centre.
    const probes = [];
    for (let k = 0; k < 200; k++) {
        const i = Math.floor(rnd() * places.count);
        probes.push([places.lat[i], places.lon[i], places.id[i]]);
    }
    return { points, radii: [500, 2000, 10000, 25000], viewports, routes, buffers: [1000, 5000], probes, k: 10 };
};
