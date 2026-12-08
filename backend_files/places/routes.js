'use strict';
// Places API (WG-03): shared place identities, their provider ids, nearby search, match preview and merge/unmerge.
//
// Storage: `places` keeps the whole record in `data` plus real lat/lon columns under a B-tree (lat, lon) index, the
// plain-Postgres approach of decision D-16; `place_refs` maps each provider id to exactly one live place, so the same
// Wikidata/OSM/Studio id can never become two places. Personal notes on a place live in `saved_places`, an owner-only
// collection served by the generic record routes. Matching rules live in placeCore.mjs (shared with the app and local
// mode); nothing here merges on its own: /match is a preview and /merge is an explicit, undoable action.
const crypto = require('crypto');

const coreModule = import('./placeCore.mjs');
const geoModule = import('../geo/geoCore.mjs');

const NEAR_MAX_M = 50000;
const NEAR_LIMIT = 200;
const LIST_LIMIT = 2000;

const isAdmin = (user) => user?.role === 'Admin';
const canWritePlace = (place, user) => !!user && (isAdmin(user) || (!!place.createdBy && place.createdBy === user.id));

/** `col IN ($n, ...)`: works on PostgreSQL and on the in-memory test database (no `= ANY($1)` there). */
const inList = (col, values, params) => `${col} IN (${values.map((v) => { params.push(v); return `$${params.length}`; }).join(', ')})`;

const rowPlace = (row) => row.data;

/** Writes one place row (whole record + its position columns). */
async function storePlace(client, place) {
    await client.query(
        `INSERT INTO places (id, lat, lon, merged_into, data) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET lat = EXCLUDED.lat, lon = EXCLUDED.lon, merged_into = EXCLUDED.merged_into, data = EXCLUDED.data`,
        [place.id, place.lat, place.lon, place.mergedInto || null, JSON.stringify(place)],
    );
}

/**
 * Points every provider id of `place` at it, and drops ids it no longer has. A merged place owns none: its survivor
 * does. Throws a 409 naming the other place when an id already belongs to a different live place.
 */
async function syncRefs(client, place, HttpError) {
    const { refKey } = await coreModule;
    await client.query('DELETE FROM place_refs WHERE place_id = $1', [place.id]);
    if (place.mergedInto) return;
    for (const ref of place.refs || []) {
        const { rows } = await client.query('SELECT place_id FROM place_refs WHERE provider = $1 AND external_id = $2', [ref.provider, ref.externalId]);
        if (rows.length && rows[0].place_id !== place.id) {
            const err = new HttpError(409, `${refKey(ref)} already belongs to another place`);
            err.placeId = rows[0].place_id;
            throw err;
        }
        if (!rows.length) await client.query('INSERT INTO place_refs (provider, external_id, place_id) VALUES ($1, $2, $3)', [ref.provider, ref.externalId, place.id]);
    }
}

/** Rebuilds the provider-id index from the stored places (after a restore). The first live place, by id, keeps an id. */
async function rebuildPlaceRefs(client) {
    await client.query('DELETE FROM place_refs');
    const { rows } = await client.query('SELECT data FROM places WHERE merged_into IS NULL ORDER BY id');
    const seen = new Set();
    let skipped = 0;
    for (const { data } of rows) {
        for (const ref of data.refs || []) {
            const key = `${ref.provider}:${ref.externalId}`;
            if (seen.has(key)) { skipped++; continue; }
            seen.add(key);
            await client.query('INSERT INTO place_refs (provider, external_id, place_id) VALUES ($1, $2, $3)', [ref.provider, ref.externalId, data.id]);
        }
    }
    return { skipped };
}

/** The first problem in a backup's places, or null. */
async function placesProblem(places) {
    const { placeProblem } = await coreModule;
    for (const p of places) {
        const problem = placeProblem(p);
        if (problem) return `place ${p && typeof p.id === 'string' ? p.id : '?'}: ${problem}`;
    }
    return null;
}

/** Restores places from a backup (checked with placesProblem first), then rebuilds the provider-id index. */
async function restorePlaces(client, places, { replace }) {
    const problem = await placesProblem(places);
    if (problem) throw new Error(problem);
    if (replace) await client.query('DELETE FROM places');
    for (const p of places) await storePlace(client, p);
    return rebuildPlaceRefs(client);
}

/** Places within `r` metres of a point, nearest first, with their distance. Live places only unless asked. */
async function placesNear(db, lat, lon, r, { limit = NEAR_LIMIT, includeMerged = false } = {}) {
    const { boxesAround, haversineM } = await geoModule;
    const params = [];
    const boxes = boxesAround(lat, lon, r).map((b) => {
        params.push(b.s, b.n, b.w, b.e);
        const n = params.length;
        return `(lat BETWEEN $${n - 3} AND $${n - 2} AND lon BETWEEN $${n - 1} AND $${n})`;
    });
    const where = `(${boxes.join(' OR ')})${includeMerged ? '' : ' AND merged_into IS NULL'}`;
    const { rows } = await db.query(`SELECT data FROM places WHERE ${where}`, params);
    return rows.map(rowPlace)
        .map((place) => ({ place, distanceM: Math.round(haversineM(lat, lon, place.lat, place.lon) * 10) / 10 }))
        .filter((m) => m.distanceM <= r)
        .sort((a, b) => a.distanceM - b.distanceM || a.place.id.localeCompare(b.place.id))
        .slice(0, limit);
}

const num = (v) => (v === undefined || v === null || v === '' ? NaN : Number(v));

module.exports = function registerPlaceRoutes(app, { pool, sendError, withTransaction, HttpError }) {
    const fail = (res, err, fallback) => {
        if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.placeId ? { placeId: err.placeId } : {}) });
        return sendError(res, err, 500, fallback);
    };
    const readPlace = async (db, id, forUpdate = false) => {
        const { rows } = await db.query(`SELECT data FROM places WHERE id = $1${forUpdate ? ' FOR UPDATE' : ''}`, [String(id)]);
        return rows[0]?.data || null;
    };
    const checkVersion = (place, version) => {
        if (version !== undefined && version !== null && Number(version) !== (Number(place.version) || 0)) {
            throw new HttpError(409, 'This place was changed by someone else. Reload to see the latest version, then try again.');
        }
    };
    const bump = (place, existing) => ({ ...place, version: (Number(existing?.version) || 0) + 1, updatedAt: new Date().toISOString() });

    // List: live places (or the ones named in ?ids=, merged included, so old links still resolve).
    app.get('/api/places', async (req, res) => {
        try {
            const params = [];
            const ids = typeof req.query.ids === 'string' && req.query.ids ? req.query.ids.split(',').map(s => s.trim()).filter(Boolean).slice(0, 500) : null;
            const sql = ids ? `SELECT data FROM places WHERE ${inList('id', ids, params)}` : 'SELECT data FROM places WHERE merged_into IS NULL ORDER BY id';
            const { rows } = await pool.query(sql, params);
            res.json(rows.map(rowPlace).slice(0, LIST_LIMIT));
        } catch (err) { fail(res, err, 'Failed to list places'); }
    });

    app.get('/api/places/near', async (req, res) => {
        const lat = num(req.query.lat), lon = num(req.query.lon), r = req.query.r === undefined ? 300 : num(req.query.r);
        const { isValidLatLon } = await geoModule;
        if (!isValidLatLon(lat, lon)) return res.status(400).json({ error: 'lat and lon must be a position in degrees' });
        if (!Number.isFinite(r) || r <= 0 || r > NEAR_MAX_M) return res.status(400).json({ error: `r must be 1 to ${NEAR_MAX_M} metres` });
        try {
            res.json(await placesNear(pool, lat, lon, r));
        } catch (err) { fail(res, err, 'Failed to search places'); }
    });

    app.get('/api/places/:id', async (req, res) => {
        try {
            const place = await readPlace(pool, req.params.id);
            if (!place) return res.status(404).json({ error: 'Place not found' });
            res.json(place);
        } catch (err) { fail(res, err, 'Failed to read place'); }
    });

    // Match preview: which stored places could this be? Changes nothing.
    app.post('/api/places/match', async (req, res) => {
        const { findMatches, resolvePlace, refKey } = await coreModule;
        const { isValidLatLon } = await geoModule;
        const c = req.body || {};
        if (typeof c !== 'object' || Array.isArray(c)) return res.status(400).json({ error: 'Body must be a JSON object' });
        const refs = Array.isArray(c.refs) ? c.refs.filter(r => refKey(r)).slice(0, 20) : [];
        const hasPos = isValidLatLon(c.lat, c.lon);
        if (!hasPos && !refs.length) return res.status(400).json({ error: 'Give lat/lon or provider refs to match' });
        if (c.name !== undefined && (typeof c.name !== 'string' || c.name.length > 200)) return res.status(400).json({ error: 'name must be text' });
        try {
            const pool_ = new Map();
            // Places that already carry one of the candidate's ids, followed to their survivor.
            for (const ref of refs) {
                const { rows } = await pool.query('SELECT p.data FROM place_refs r JOIN places p ON p.id = r.place_id WHERE r.provider = $1 AND r.external_id = $2', [ref.provider, ref.externalId]);
                for (const { data } of rows) pool_.set(data.id, data);
            }
            if (hasPos) for (const { place } of await placesNear(pool, c.lat, c.lon, 300)) pool_.set(place.id, place);
            const live = [...pool_.values()].map(p => (p.mergedInto ? resolvePlace(p.id, pool_) : p)).filter(Boolean);
            const candidate = { name: c.name, aliases: Array.isArray(c.aliases) ? c.aliases.filter(a => typeof a === 'string').slice(0, 20) : [], lat: c.lat, lon: c.lon, category: c.category, countryCode: c.countryCode, locality: c.locality, refs };
            res.json({ matches: findMatches(candidate, live, { limit: 10 }) });
        } catch (err) { fail(res, err, 'Failed to match place'); }
    });

    app.post('/api/places', async (req, res) => {
        const { placeProblem } = await coreModule;
        const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
        if (!body) return res.status(400).json({ error: 'Body must be a JSON object' });
        const { mergedInto, merged, createdBy, version, ...fields } = body;
        const incoming = { ...fields, id: body.id || `place-${crypto.randomUUID()}` };
        const problem = placeProblem(incoming);
        if (problem) return res.status(400).json({ error: `Invalid place: ${problem}` });
        try {
            const created = await withTransaction(async (client) => {
                if (await readPlace(client, incoming.id)) throw new HttpError(409, `A place with id ${incoming.id} already exists`);
                const place = bump({ ...incoming, createdBy: req.user.id, createdAt: new Date().toISOString() }, null);
                await storePlace(client, place);
                await syncRefs(client, place, HttpError);
                return place;
            });
            res.status(201).json(created);
        } catch (err) { fail(res, err, 'Failed to create place'); }
    });

    app.put('/api/places/:id', async (req, res) => {
        const { placeProblem } = await coreModule;
        const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : null;
        if (!body) return res.status(400).json({ error: 'Body must be a JSON object' });
        try {
            const saved = await withTransaction(async (client) => {
                const existing = await readPlace(client, req.params.id, true);
                if (!existing) throw new HttpError(404, 'Place not found');
                if (!canWritePlace(existing, req.user)) throw new HttpError(403, 'Only the member who added this place, or an admin, can change it');
                if (existing.mergedInto) throw new HttpError(409, 'This place was merged into another; change that one instead');
                checkVersion(existing, body.version);
                // Who made it, and what merges it holds, are not the caller's to change.
                const next = { ...body, id: existing.id, createdBy: existing.createdBy, createdAt: existing.createdAt, mergedInto: undefined, merged: existing.merged };
                delete next.mergedInto;
                if (!next.merged) delete next.merged;
                const problem = placeProblem(next);
                if (problem) throw new HttpError(400, `Invalid place: ${problem}`);
                const place = bump(next, existing);
                await storePlace(client, place);
                await syncRefs(client, place, HttpError);
                return place;
            });
            res.json(saved);
        } catch (err) { fail(res, err, 'Failed to update place'); }
    });

    // Merge `sourceId` into `targetId`. The source stays (marked mergedInto) so links resolve and /unmerge can undo it.
    const mergeRoute = (direction) => async (req, res) => {
        const core = await coreModule;
        const { targetId, sourceId, targetVersion, sourceVersion } = req.body || {};
        if (typeof targetId !== 'string' || typeof sourceId !== 'string' || targetId === sourceId) return res.status(400).json({ error: 'targetId and sourceId must name two places' });
        try {
            const result = await withTransaction(async (client) => {
                const target = await readPlace(client, targetId, true);
                const source = await readPlace(client, sourceId, true);
                if (!target || !source) throw new HttpError(404, 'Place not found');
                if (!canWritePlace(target, req.user) || !canWritePlace(source, req.user)) throw new HttpError(403, 'Only the member who added both places, or an admin, can merge them');
                checkVersion(target, targetVersion);
                checkVersion(source, sourceVersion);
                let next;
                try {
                    next = direction === 'merge' ? core.mergePlaces(target, source) : core.unmergePlaces(target, source);
                } catch (e) {
                    throw new HttpError(409, e.message);
                }
                const t = bump(next.target, target), s = bump(next.source, source);
                await storePlace(client, t);
                await storePlace(client, s);
                // Order matters: the side that gives ids up is synced first.
                if (direction === 'merge') { await syncRefs(client, s, HttpError); await syncRefs(client, t, HttpError); }
                else { await syncRefs(client, t, HttpError); await syncRefs(client, s, HttpError); }
                return { target: t, source: s };
            });
            res.json(result);
        } catch (err) { fail(res, err, `Failed to ${direction} places`); }
    };
    app.post('/api/places/merge', mergeRoute('merge'));
    app.post('/api/places/unmerge', mergeRoute('unmerge'));

    return { placesNear, rebuildPlaceRefs, restorePlaces };
};
module.exports.restorePlaces = restorePlaces;
module.exports.rebuildPlaceRefs = rebuildPlaceRefs;
module.exports.placesProblem = placesProblem;
module.exports.placesNear = placesNear;
