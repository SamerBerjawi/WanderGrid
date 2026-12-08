'use strict';
// Elevation for planned routes (WG-12, D-27): POST /api/outdoor/elevation looks up heights for up to 1000 points
// from Open-Meteo's elevation API (Copernicus DEM GLO-90, about 90 m cells; free, no key), only when the member asks.
// Answers are kept in memory (rounded positions) and requests are capped per day for the whole server; only
// coordinates leave the server. A failed or capped lookup says so and the route stays without elevation.
const URL_BASE = 'https://api.open-meteo.com/v1/elevation';
const PER_REQUEST = 100;
const MAX_POINTS = 1000;
const PER_DAY = 500;
const TIMEOUT_MS = 8000;
const ATTRIBUTION = 'Elevation: Copernicus DEM GLO-90 via Open-Meteo (CC BY 4.0)';

/** Swappable in tests (the network is replaced, the rules stay). */
const state = { fetch: (...a) => globalThis.fetch(...a), now: () => Date.now() };

const keyOf = (lat, lon) => `${lat.toFixed(4)},${lon.toFixed(4)}`;

function createElevation({ BoundedMap = class extends Map { constructor() { super(); } } } = {}) {
    const cache = new BoundedMap(20000);
    let used = { day: '', count: 0 };
    const take = () => {
        const day = new Date(state.now()).toISOString().slice(0, 10);
        if (used.day !== day) used = { day, count: 0 };
        if (used.count >= PER_DAY) return false;
        used.count++;
        return true;
    };

    /** Heights (metres, or null where unknown) for [lat, lon] points, and how the lookup went. */
    async function lookup(points) {
        const out = points.map(([lat, lon]) => { const v = cache.get(keyOf(lat, lon)); return v === undefined ? undefined : v; });
        const missing = [];
        out.forEach((v, i) => { if (v === undefined) missing.push(i); });
        let status = 'ok';
        for (let i = 0; i < missing.length; i += PER_REQUEST) {
            const chunk = missing.slice(i, i + PER_REQUEST);
            if (!take()) { status = 'quota'; break; }
            const lats = chunk.map(j => points[j][0].toFixed(5)).join(','), lons = chunk.map(j => points[j][1].toFixed(5)).join(',');
            try {
                const res = await state.fetch(`${URL_BASE}?latitude=${lats}&longitude=${lons}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                const body = await res.json();
                const heights = Array.isArray(body?.elevation) ? body.elevation : [];
                chunk.forEach((j, k) => {
                    const h = heights[k];
                    const v = typeof h === 'number' && Number.isFinite(h) && h > -500 && h < 9000 ? Math.round(h * 10) / 10 : null;
                    out[j] = v;
                    cache.set(keyOf(points[j][0], points[j][1]), v);
                });
            } catch {
                status = 'error';
                break;
            }
        }
        return { elevations: out.map(v => (v === undefined ? null : v)), status, source: 'open-meteo', attribution: ATTRIBUTION };
    }
    return { lookup };
}

function registerElevationRoute(app, { sendError, BoundedMap }) {
    const e = createElevation({ BoundedMap });
    app.post('/api/outdoor/elevation', async (req, res) => {
        const pts = req.body && Array.isArray(req.body.points) ? req.body.points : null;
        if (!pts || pts.length < 1 || pts.length > MAX_POINTS) return res.status(400).json({ error: `points must hold 1-${MAX_POINTS} [lat, lon] pairs` });
        const ok = pts.every(p => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[0]) <= 90 && Math.abs(p[1]) <= 180);
        if (!ok) return res.status(400).json({ error: 'each point must be [lat, lon] in range' });
        try {
            res.set('Cache-Control', 'private, no-store');
            res.json(await e.lookup(pts.map(p => [p[0], p[1]])));
        } catch (err) {
            sendError(res, err, 500, 'Elevation lookup failed');
        }
    });
}

module.exports = { registerElevationRoute, createElevation, state, MAX_POINTS, PER_DAY };
