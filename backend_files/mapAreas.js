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

module.exports = function registerMapAreaRoutes(app, { sendError }) {
    app.get('/api/map/areas', async (req, res) => {
        try {
            res.set('Cache-Control', 'private, no-cache');
            res.json({ areas: await readIndex() });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read the city areas');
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
