// Hike, Bike, Run 3D city map: the city areas (open-data buildings, trees and street detail drawn over Mapbox).
// They are built offline by tools/city-areas (see its README) into a folder, MAP_AREAS_DIR, which holds one
// <id>.json per area and an index.json listing them. Members read them; nothing here writes.
const fs = require('fs');
const path = require('path');

const AREA_ID = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

const areasDir = () => path.resolve(process.env.MAP_AREAS_DIR || path.join(__dirname, 'areas'));

/** The usable rows of an index.json: an id, a centre [lat, lon] and bounds [xmin, xmax, zmin, zmax] in metres. */
const cleanIndex = (raw) => {
    const rows = Array.isArray(raw?.areas) ? raw.areas : [];
    return rows
        .filter((a) => a && AREA_ID.test(String(a.id))
            && Array.isArray(a.origin) && a.origin.length === 2 && a.origin.every(isNum)
            && Math.abs(a.origin[0]) <= 90 && Math.abs(a.origin[1]) <= 180
            && Array.isArray(a.bounds) && a.bounds.length === 4 && a.bounds.every(isNum))
        .map((a) => ({
            id: a.id,
            label: typeof a.label === 'string' ? a.label.slice(0, 120) : a.id,
            origin: a.origin,
            bounds: a.bounds,
            bytes: isNum(a.bytes) ? a.bytes : null,
            built: typeof a.built === 'string' ? a.built.slice(0, 40) : null,
            format: Number.isInteger(a.format) ? a.format : 1,
        }));
};

const readIndex = async () => {
    try {
        return cleanIndex(JSON.parse(await fs.promises.readFile(path.join(areasDir(), 'index.json'), 'utf8')));
    } catch (err) {
        if (err.code === 'ENOENT' || err instanceof SyntaxError) return [];
        throw err;
    }
};

/**
 * The area format tools/city-areas/world.py writes now (AREA_FORMAT there). Grid areas of an older format are built
 * again when asked for: format 2 added street surfaces, markings and furniture, format 3 roofs (UrbIS in Brussels,
 * guessed for small houses elsewhere), format 4 green gardens and denser trees, format 5
 * rebuilds areas made while the builder image could not load rasterio (no canopy trees), format 6 OpenStreetMap
 * street detail in every country, format 7 street lamps (mapped, and along lit and residential streets).
 */
const AREA_FORMAT = 7;
const isCurrent = (a) => !/^c(m?\d+)_(m?\d+)$/.test(a.id) || a.format >= AREA_FORMAT;

/** Grid cell size of built areas: 1.2 km squares, each built with a little overlap so neighbours join up. */
const CELL_M = 1200;
const M_PER_DEG = 111320;
/** Most places one request may ask for (explored places and visited cities are capped by the page too). */
const MAX_PLACES = 400;
const idPart = (n) => (n < 0 ? `m${-n}` : String(n));

/**
 * The grid cell an area is built for at (lat, lon): its id, centre and half size in metres. Snapping keeps one area
 * per place however the camera lands, and neighbouring cells tile the map.
 */
const areaCellFor = (lat, lon) => {
    const iLat = Math.floor((lat * M_PER_DEG) / CELL_M);
    const cLat = ((iLat + 0.5) * CELL_M) / M_PER_DEG;
    const dLon = CELL_M / (M_PER_DEG * Math.cos((cLat * Math.PI) / 180));
    const iLon = Math.floor(lon / dLon);
    const cLon = (iLon + 0.5) * dLon;
    return { id: `c${idPart(iLat)}_${idPart(iLon)}`, lat: Number(cLat.toFixed(6)), lon: Number(cLon.toFixed(6)), half: CELL_M / 2 + 50 };
};

/** The area builder service (tools/city-areas/builder.py), when one is configured. */
const builderConfig = () => {
    const url = String(process.env.CITY_AREAS_BUILDER_URL || '').trim().replace(/\/+$/, '');
    return url ? { url, token: process.env.CITY_AREAS_BUILDER_TOKEN || '' } : null;
};

const callBuilder = async (cfg, pathname, init = {}) => {
    const res = await fetch(`${cfg.url}${pathname}`, {
        ...init,
        headers: { 'Content-Type': 'application/json', ...(cfg.token ? { 'X-Builder-Token': cfg.token } : {}) },
        signal: AbortSignal.timeout(5000),
    });
    const body = await res.json().catch(() => ({}));
    return { status: res.status, body };
};

module.exports = function registerMapAreaRoutes(app, { sendError, requireAdmin }) {
    app.get('/api/map/areas', async (req, res) => {
        try {
            res.set('Cache-Control', 'private, no-cache');
            res.json({ areas: await readIndex(), builder: Boolean(builderConfig()) });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read the city areas');
        }
    });

    // Build the areas around places (admins): one place (where the map is looking, first in the builder's queue) or a
    // list (explored places and visited cities, in order). Places already built or already asked for are skipped.
    app.post('/api/map/areas/build', requireAdmin, async (req, res) => {
        try {
            const raw = Array.isArray(req.body?.places) ? req.body.places : [req.body];
            if (raw.length === 0 || raw.length > MAX_PLACES) return res.status(400).json({ error: `Send 1 to ${MAX_PLACES} places` });
            const places = raw.map((p) => ({ lat: Number(p?.lat), lon: Number(p?.lon), label: p?.label }));
            if (places.some((p) => !Number.isFinite(p.lat) || !Number.isFinite(p.lon) || Math.abs(p.lat) > 85 || Math.abs(p.lon) > 180)) {
                return res.status(400).json({ error: 'lat and lon are required' });
            }
            const cfg = builderConfig();
            if (!cfg) return res.status(503).json({ error: 'No area builder is set up (CITY_AREAS_BUILDER_URL)' });
            const built = new Set((await readIndex()).filter(isCurrent).map((a) => a.id));
            const seen = new Set();
            const results = [];
            for (const p of places) {
                const cell = areaCellFor(p.lat, p.lon);
                if (seen.has(cell.id)) continue;
                seen.add(cell.id);
                if (built.has(cell.id)) { results.push({ id: cell.id, state: 'done' }); continue; }
                const label = typeof p.label === 'string' && p.label.trim() ? p.label.trim().slice(0, 120) : `Area near ${cell.lat.toFixed(3)}, ${cell.lon.toFixed(3)}`;
                const { status, body } = await callBuilder(cfg, '/build', { method: 'POST', body: JSON.stringify({ ...cell, label, priority: places.length === 1 }) });
                if (status !== 202) return res.status(502).json({ error: `The area builder answered ${status}`, results });
                results.push({ id: cell.id, state: body.state || 'queued' });
            }
            res.status(202).json(Array.isArray(req.body?.places) ? { results } : results[0]);
        } catch (err) {
            sendError(res, err, 502, 'The area builder could not be reached');
        }
    });

    // What the builder is doing (admins): queued, done and failed counts and the label of the area being built.
    app.get('/api/map/areas/queue', requireAdmin, async (req, res) => {
        try {
            const cfg = builderConfig();
            if (!cfg) return res.json({ builder: false });
            const { status, body } = await callBuilder(cfg, '/queue');
            if (status !== 200) return res.status(502).json({ error: `The area builder answered ${status}` });
            res.set('Cache-Control', 'private, no-store');
            res.json({ builder: true, queued: body.queued | 0, running: typeof body.running === 'string' ? body.running.slice(0, 120) : null, done: body.done | 0, failed: body.failed | 0 });
        } catch (err) {
            sendError(res, err, 502, 'The area builder could not be reached');
        }
    });

    app.get('/api/map/areas/build/:id', requireAdmin, async (req, res) => {
        try {
            const { id } = req.params;
            if (!AREA_ID.test(id)) return res.status(404).json({ error: 'No such build' });
            if ((await readIndex()).some((a) => a.id === id && isCurrent(a))) return res.json({ id, state: 'done' });
            const cfg = builderConfig();
            if (!cfg) return res.status(503).json({ error: 'No area builder is set up (CITY_AREAS_BUILDER_URL)' });
            const { status, body } = await callBuilder(cfg, `/jobs/${id}`);
            if (status === 404) return res.status(404).json({ error: 'No such build' });
            res.json({ id, state: body.state || 'failed', ...(body.error ? { error: String(body.error).slice(0, 300) } : {}) });
        } catch (err) {
            sendError(res, err, 502, 'The area builder could not be reached');
        }
    });

    app.get('/api/map/areas/:id', async (req, res) => {
        try {
            const { id } = req.params;
            if (!AREA_ID.test(id) || !(await readIndex()).some((a) => a.id === id)) {
                return res.status(404).json({ error: 'No such city area' });
            }
            // Large and rebuilt rarely: let the browser keep it and revalidate with the ETag.
            res.sendFile(path.join(areasDir(), `${id}.json`), {
                headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, no-cache' },
            }, (err) => {
                if (err && !res.headersSent) res.status(err.status === 404 ? 404 : 500).json({ error: err.status === 404 ? 'No such city area' : 'Failed to read the city area' });
            });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read the city area');
        }
    });
};

module.exports.cleanIndex = cleanIndex;
module.exports.areaCellFor = areaCellFor;
