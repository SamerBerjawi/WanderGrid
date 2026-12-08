'use strict';
// Trip Studio (docs/TRIP_STUDIO.md, decision D-13): destination packs and the catalog read API.
//
// A pack is one JSON document. Installing validates it completely with packCore.mjs and then replaces that pack's rows
// in one transaction, so readers see either the old version or the new one, never a mix; a failed install leaves the
// last good version in place. Members read the catalog; only admins install, upload or remove packs. Nothing here
// fetches from the network: bundled packs ship in ./packs, uploads arrive in the request body.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PACK_DIR = path.join(__dirname, 'packs');
const PACK_ID = /^[a-z][a-z0-9-]{1,31}$/;
const PAGE_MAX = 60;

/** `col IN ($n, ...)` for a list, numbering after the params already pushed. IN rather than = ANY($1): identical on
 *  PostgreSQL, and also works on the in-memory test database (as in routeStore.js). */
const inList = (col, values, params) => {
    const marks = values.map((v) => { params.push(v); return `$${params.length}`; });
    return `${col} IN (${marks.join(', ')})`;
};
const coreModule = import('./packCore.mjs');
const planModule = import('./planCore.mjs');

/** Bundled pack files: id → absolute path. Read from disk each time (a handful of files). */
const bundledPackFiles = () => {
    try {
        return fs.readdirSync(PACK_DIR)
            .filter(f => /^[a-z][a-z0-9-]{1,31}\.json$/.test(f))
            .map(f => ({ id: f.slice(0, -5), file: path.join(PACK_DIR, f) }));
    } catch (err) {
        if (err.code === 'ENOENT') return [];
        throw err;
    }
};

/** A bundled pack's manifest without loading its records into the response. */
const bundledManifest = async (file) => {
    const { validatePack } = await coreModule;
    const raw = await fs.promises.readFile(file, 'utf8');
    const doc = JSON.parse(raw);
    const { manifest } = validatePack({ ...doc, destinations: doc.destinations, places: [], seasons: [], climate: [] });
    return manifest ? { ...manifest, counts: { destinations: (doc.destinations || []).length, places: (doc.places || []).length, seasons: (doc.seasons || []).length, climate: (doc.climate || []).length } } : null;
};

const str = (v, max = 200) => (typeof v === 'string' ? v.slice(0, max) : '');
const list = (v, max = 30) => (typeof v === 'string' && v ? v.split(',').map(s => s.trim()).filter(Boolean).slice(0, max) : []);
const intIn = (v, min, max) => { const n = Number.parseInt(v, 10); return Number.isFinite(n) && n >= min && n <= max ? n : null; };

module.exports = function registerTripStudioRoutes(app, { pool, sendError, requireAdmin, withTransaction, runBackgroundJob, HttpError, routeService }) {
    const readPackRow = async (client, id) => {
        const { rows } = await client.query('SELECT data FROM catalog_packs WHERE id = $1', [id]);
        return rows[0]?.data || null;
    };
    const writePackRow = (client, row) => client.query(
        'INSERT INTO catalog_packs (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = $2',
        [row.id, JSON.stringify(row)],
    );

    // An install that was running when the server stopped will never finish: say so, keep the last good version.
    const recoverInterrupted = async () => {
        try {
            const { rows } = await pool.query('SELECT data FROM catalog_packs');
            for (const { data } of rows) {
                if (data.status !== 'importing') continue;
                await writePackRow(pool, { ...data, status: data.installed ? 'ready' : 'failed', error: 'The install was interrupted (the server restarted). Install again.' });
            }
        } catch (err) {
            if (!/catalog_packs/.test(String(err.message))) console.error('Trip Studio: could not check interrupted installs', err.message);
        }
    };

    /**
     * Validates and installs a parsed pack. Atomic: the pack's rows are replaced inside one transaction, and the
     * pack row says ready only when they are in. On any error the transaction rolls back (last good version kept)
     * and the pack row records the failure.
     */
    const installPack = async (doc, { byteLength, sha256, origin, userId }, progress = () => {}) => {
        const core = await coreModule;
        const check = core.validatePack(doc, { byteLength });
        const id = doc?.pack?.id;
        if (!check.ok) {
            const err = new HttpError(422, `The pack is not valid: ${check.errors.slice(0, 5).join('; ')}`);
            err.details = check.errors;
            throw err;
        }
        progress(40);
        const previous = await readPackRow(pool, id);
        if (previous?.installed?.checksum === sha256 && previous.status === 'ready') {
            return { id, version: previous.installed.version, unchanged: true, warnings: check.warnings };
        }
        await writePackRow(pool, { ...(previous || {}), id, status: 'importing', startedAt: new Date().toISOString(), error: null });
        try {
            await withTransaction(async (client) => {
                await client.query('DELETE FROM catalog_entities WHERE pack_id = $1', [id]);
                const rows = [];
                for (const d of doc.destinations) rows.push([d.id, 'destination', d.id, d.countryCode, d.lat ?? null, d.lon ?? null, core.searchTextOf(d), d]);
                for (const p of doc.places) {
                    const dest = doc.destinations.find(d => d.id === p.destinationId);
                    rows.push([p.id, 'place', p.destinationId, dest?.countryCode ?? null, p.lat ?? null, p.lon ?? null, core.searchTextOf(p), p]);
                }
                for (const s of doc.seasons || []) rows.push([s.id, 'season', s.destinationIds[0], null, null, null, core.foldText(s.label), s]);
                for (const c of doc.climate || []) rows.push([`${c.destinationId}#climate`, 'climate', c.destinationId, null, null, null, null, c]);
                for (let i = 0; i < rows.length; i += 200) {
                    const chunk = rows.slice(i, i + 200);
                    const params = [];
                    const values = chunk.map((r, k) => {
                        params.push(r[0], id, r[1], r[2], r[3], r[4], r[5], r[6], JSON.stringify(r[7]));
                        const b = k * 9;
                        return `($${b + 1}, $${b + 2}, $${b + 3}, $${b + 4}, $${b + 5}, $${b + 6}, $${b + 7}, $${b + 8}, $${b + 9})`;
                    });
                    await client.query(`INSERT INTO catalog_entities (id, pack_id, kind, destination_id, country_code, lat, lon, search, data) VALUES ${values.join(', ')}`, params);
                }
                const installed = { version: doc.pack.version, checksum: sha256, bytes: byteLength, origin, installedAt: new Date().toISOString(), installedBy: userId || null };
                await writePackRow(client, {
                    id, status: 'ready', error: null, manifest: check.manifest, warnings: check.warnings.slice(0, 20),
                    installed, previousVersion: previous?.installed?.version ?? null,
                });
            });
        } catch (err) {
            // A failure inside the transaction rolled back: the previous rows are untouched.
            await writePackRow(pool, { ...(previous || {}), id, status: previous?.installed ? 'ready' : 'failed', error: `Install failed: ${String(err.message).slice(0, 300)}`, failedAt: new Date().toISOString() });
            throw err;
        }
        progress(95);
        return { id, version: doc.pack.version, counts: check.counts, warnings: check.warnings };
    };

    const parsePackBuffer = (buf) => {
        let doc;
        try { doc = JSON.parse(buf.toString('utf8')); } catch { throw new HttpError(400, 'The pack is not valid JSON'); }
        return { doc, byteLength: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
    };

    // --- Packs ---

    app.get('/api/studio/packs', async (req, res) => {
        try {
            const { rows } = await pool.query('SELECT data FROM catalog_packs');
            const installed = new Map(rows.map(r => [r.data.id, r.data]));
            const out = [];
            for (const b of bundledPackFiles()) {
                const row = installed.get(b.id);
                let manifest = row?.manifest || null;
                let bundledVersion = null;
                try { const m = await bundledManifest(b.file); bundledVersion = m?.version ?? null; if (!manifest) manifest = m; } catch { /* unreadable bundled file: listed without a manifest */ }
                const stale = row?.status === 'ready' && bundledVersion && row.installed?.version && bundledVersion > row.installed.version;
                out.push({ id: b.id, bundled: true, bundledVersion, status: row ? (stale ? 'stale' : row.status) : 'not-installed', installed: row?.installed || null, error: row?.error || null, warnings: row?.warnings || [], manifest });
                installed.delete(b.id);
            }
            for (const row of installed.values()) out.push({ id: row.id, bundled: false, bundledVersion: null, status: row.status, installed: row.installed || null, error: row.error || null, warnings: row.warnings || [], manifest: row.manifest || null });
            out.sort((a, b) => (a.id < b.id ? -1 : 1));
            res.json({ packs: out });
        } catch (err) {
            sendError(res, err, 500, 'Failed to list destination packs');
        }
    });

    app.post('/api/studio/packs/:id/install', requireAdmin, async (req, res) => {
        const { id } = req.params;
        if (!PACK_ID.test(id)) return res.status(400).json({ error: 'Unknown pack' });
        const bundled = bundledPackFiles().find(b => b.id === id);
        if (!bundled) return res.status(404).json({ error: 'No bundled pack with that id' });
        try {
            const current = await readPackRow(pool, id);
            if (current?.status === 'importing') return res.status(409).json({ error: 'This pack is already being installed' });
            const buf = await fs.promises.readFile(bundled.file);
            const parsed = parsePackBuffer(buf);
            if (parsed.doc?.pack?.id !== id) return res.status(422).json({ error: 'The bundled file names a different pack' });
            const jobId = runBackgroundJob('STUDIO_PACK_INSTALL', (progress) => installPack(parsed.doc, { ...parsed, origin: 'bundled', userId: req.user?.id }, progress));
            res.status(202).json({ jobId, status: 'Processing' });
        } catch (err) {
            if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
            sendError(res, err, 500, 'Failed to start the install');
        }
    });

    // An admin can install a pack file built elsewhere (tools/trip-studio/build_pack.mjs). The body is the raw JSON,
    // capped by the route's own parser at the pack size limit.
    app.post('/api/studio/packs/upload', requireAdmin, require('express').raw({ type: () => true, limit: '8mb' }), async (req, res) => {
        try {
            const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(JSON.stringify(req.body || null));
            const parsed = parsePackBuffer(buf);
            const id = parsed.doc?.pack?.id;
            const core = await coreModule;
            const check = core.validatePack(parsed.doc, { byteLength: parsed.byteLength });
            if (!check.ok) return res.status(422).json({ error: 'The pack is not valid', details: check.errors });
            const current = await readPackRow(pool, id);
            if (current?.status === 'importing') return res.status(409).json({ error: 'This pack is already being installed' });
            const jobId = runBackgroundJob('STUDIO_PACK_INSTALL', (progress) => installPack(parsed.doc, { ...parsed, origin: 'upload', userId: req.user?.id }, progress));
            res.status(202).json({ jobId, status: 'Processing', id });
        } catch (err) {
            if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
            if (err.type === 'entity.too.large') return res.status(413).json({ error: 'The pack is larger than 8 MB' });
            sendError(res, err, 500, 'Failed to read the pack');
        }
    });

    // An installed pack as a pack file again (admins), to keep, check or install on another WanderGrid. Built from the
    // stored records, so it is what this server actually serves, and validated before it leaves.
    app.get('/api/studio/packs/:id/export', requireAdmin, async (req, res) => {
        const { id } = req.params;
        if (!PACK_ID.test(id)) return res.status(400).json({ error: 'Unknown pack' });
        try {
            const row = await readPackRow(pool, id);
            if (!row?.installed || !row.manifest) return res.status(404).json({ error: 'Pack not installed' });
            const { rows } = await pool.query('SELECT kind, data FROM catalog_entities WHERE pack_id = $1', [id]);
            const records = { destinations: [], places: [], seasons: [], climate: [] };
            const into = { destination: records.destinations, place: records.places, season: records.seasons, climate: records.climate };
            for (const r of rows) into[r.kind]?.push(r.data);
            const core = await coreModule;
            const doc = core.packFromCatalog(row.manifest, records);
            const check = core.validatePack(doc);
            if (!check.ok) return res.status(500).json({ error: 'The stored pack no longer validates; install it again', details: check.errors.slice(0, 10) });
            res.setHeader('Content-Disposition', `attachment; filename="${id}-${doc.pack.version}.json"`);
            res.json(doc);
        } catch (err) {
            sendError(res, err, 500, 'Failed to export the pack');
        }
    });

    // Removing a pack deletes its catalog rows only. Trips and drafts keep their own copies of names and ids.
    app.delete('/api/studio/packs/:id', requireAdmin, async (req, res) => {
        const { id } = req.params;
        if (!PACK_ID.test(id)) return res.status(400).json({ error: 'Unknown pack' });
        try {
            await withTransaction(async (client) => {
                await client.query('DELETE FROM catalog_entities WHERE pack_id = $1', [id]);
                await client.query('DELETE FROM catalog_packs WHERE id = $1', [id]);
            });
            res.json({ success: true });
        } catch (err) {
            sendError(res, err, 500, 'Failed to remove the pack');
        }
    });

    // --- Catalog reads (members) ---

    const loadSeasons = async (destinationIds) => {
        if (destinationIds && destinationIds.length === 0) return new Map();
        const params = [];
        const { rows } = destinationIds
            ? await pool.query(`SELECT data FROM catalog_entities WHERE kind = 'season' AND ${inList('destination_id', destinationIds, params)}`, params)
            : await pool.query("SELECT data FROM catalog_entities WHERE kind = 'season'");
        // A season row is stored under its first destination; others are found through the place's own ids below.
        return new Map(rows.map(r => [r.data.id, r.data]));
    };
    const seasonsByIds = async (ids) => {
        if (ids.length === 0) return new Map();
        const params = [];
        const { rows } = await pool.query(`SELECT data FROM catalog_entities WHERE kind = 'season' AND ${inList('id', ids, params)}`, params);
        return new Map(rows.map(r => [r.data.id, r.data]));
    };
    const readyPacks = async () => {
        const { rows } = await pool.query('SELECT data FROM catalog_packs');
        return rows.map(r => r.data).filter(p => p.installed);
    };

    app.get('/api/studio/destinations', async (req, res) => {
        try {
            const core = await coreModule;
            const packs = await readyPacks();
            const packId = str(req.query.pack, 40);
            const params = [];
            let sql = "SELECT data FROM catalog_entities WHERE kind = 'destination'";
            if (packId) { params.push(packId); sql += ` AND pack_id = $${params.length}`; }
            const { rows } = await pool.query(sql, params);
            const dests = core.filterDestinations(rows.map(r => r.data), { q: str(req.query.q), tags: list(req.query.tags), kind: str(req.query.kind, 10) || undefined });
            const when = core.whenOf(req.query, new Date().getUTCFullYear());
            const ids = dests.map(d => d.id);
            let climate = new Map();
            let seasons = new Map();
            let placeCounts = new Map();
            if (ids.length) {
                const cp = [];
                const c = await pool.query(`SELECT destination_id, data FROM catalog_entities WHERE kind = 'climate' AND ${inList('destination_id', ids, cp)}`, cp);
                climate = new Map(c.rows.map(r => [r.destination_id, r.data]));
                seasons = await loadSeasons(null);
                const np = [];
                const n = await pool.query(`SELECT destination_id, COUNT(*) AS n FROM catalog_entities WHERE kind = 'place' AND ${inList('destination_id', ids, np)} GROUP BY destination_id`, np);
                placeCounts = new Map(n.rows.map(r => [r.destination_id, Number(r.n)]));
            }
            res.json({
                packs: packs.map(p => ({ id: p.id, version: p.installed.version, title: p.manifest?.title, coverage: p.manifest?.coverage })),
                destinations: dests.map(d => core.destinationCard(d, { climate: climate.get(d.id), seasons: [...seasons.values()], placeCount: placeCounts.get(d.id) || 0, when })),
            });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read destinations');
        }
    });

    app.get('/api/studio/destinations/:id', async (req, res) => {
        try {
            const core = await coreModule;
            const { rows } = await pool.query("SELECT data FROM catalog_entities WHERE kind = 'destination' AND id = $1", [req.params.id]);
            if (!rows.length) return res.status(404).json({ error: 'Destination not found' });
            const d = rows[0].data;
            const c = await pool.query("SELECT data FROM catalog_entities WHERE kind = 'climate' AND destination_id = $1", [d.id]);
            const seasons = [...(await loadSeasons(null)).values()].filter(s => s.destinationIds.includes(d.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
            const packRow = await readPackRow(pool, d.id.split(':')[0]);
            const year = intIn(req.query.year, 1900, 2200) || new Date().getUTCFullYear();
            const monthly = core.seasonMonths(seasons, year);
            res.json({ destination: d, climate: c.rows[0]?.data || null, seasons, seasonMonths: monthly, year, sources: packRow?.manifest?.sources || [] });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read the destination');
        }
    });

    app.get('/api/studio/places', async (req, res) => {
        try {
            const core = await coreModule;
            const destinationId = str(req.query.destination, 200);
            const params = [];
            let sql = "SELECT data FROM catalog_entities WHERE kind = 'place'";
            if (destinationId) { params.push(destinationId); sql += ` AND destination_id = $${params.length}`; }
            const pack = str(req.query.pack, 40);
            if (pack) { params.push(pack); sql += ` AND pack_id = $${params.length}`; }
            const ids = list(req.query.ids, 200);
            if (ids.length) sql += ` AND ${inList('id', ids, params)}`;
            const { rows } = await pool.query(sql, params);
            const places = rows.map(r => r.data);
            const seasonIds = [...new Set(places.flatMap(p => [...(p.seasons || []), ...(p.events || [])]))];
            const seasons = await seasonsByIds(seasonIds);
            const filtered = core.filterPlaces(places, seasons, {
                q: str(req.query.q),
                categories: list(req.query.cats),
                setting: ['indoor', 'outdoor', 'mixed'].includes(req.query.setting) ? req.query.setting : undefined,
                maxMinutes: intIn(req.query.maxMinutes, 10, 4320) || undefined,
                priorities: list(req.query.priority),
                kinds: list(req.query.kinds),
                when: core.whenOf(req.query, new Date().getUTCFullYear()),
                inSeasonOnly: req.query.inSeason === '1',
                includeOutOfSeason: req.query.all === '1' || ids.length > 0,
            });
            const limit = intIn(req.query.limit, 1, PAGE_MAX) || 24;
            const offset = intIn(req.query.offset, 0, 100000) || 0;
            res.json({
                total: filtered.length,
                offset,
                limit,
                places: filtered.slice(offset, offset + limit).map(x => core.placeCard(x.place, x.fit)),
            });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read places');
        }
    });

    app.get('/api/studio/places/:id', async (req, res) => {
        try {
            const core = await coreModule;
            const { rows } = await pool.query("SELECT data, country_code FROM catalog_entities WHERE kind = 'place' AND id = $1", [req.params.id]);
            if (!rows.length) return res.status(404).json({ error: 'Place not found' });
            const p = rows[0].data;
            const countryCode = rows[0].country_code || null;
            const seasons = await seasonsByIds([...(p.seasons || []), ...(p.events || [])]);
            const when = core.whenOf(req.query, new Date().getUTCFullYear());
            const packRow = await readPackRow(pool, p.id.split(':')[0]);
            res.json({
                place: p,
                fit: core.placeSeasonFit(p, seasons, when),
                seasons: [...seasons.values()],
                sources: core.sourcesUsedBy(p, [...seasons.values()], packRow?.manifest?.sources),
                pack: packRow ? { id: packRow.id, version: packRow.installed?.version ?? null } : null,
                countryCode,
            });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read the place');
        }
    });

    // The planner (phase 2): the draft's choices and brief in the body, the installed pack's records as the only facts.
    // The draft itself is not read here: the app sends what it shows, so an unsaved change is planned too.
    app.post('/api/studio/plan', async (req, res) => {
        try {
            const packId = str(req.body?.packId, 40);
            if (!PACK_ID.test(packId)) return res.status(400).json({ error: 'packId is required' });
            const packRow = await readPackRow(pool, packId);
            if (!packRow?.installed) return res.status(404).json({ error: 'Pack not installed' });
            const { rows } = await pool.query('SELECT kind, data FROM catalog_entities WHERE pack_id = $1', [packId]);
            const catalog = { destinations: [], places: [], seasons: [], climate: [] };
            const into = { destination: catalog.destinations, place: catalog.places, season: catalog.seasons, climate: catalog.climate };
            for (const r of rows) into[r.kind]?.push(r.data);
            const { planResponse } = await planModule;
            const year = new Date().getUTCFullYear();
            // First pass on straight lines to learn which legs the plan uses; then ask the route store for them (stored
            // answers at once, misses queued) and plan again with what is known. The app asks again while any is pending.
            let out = planResponse(req.body, catalog, { year, travelModes: packRow.manifest?.travel });
            let routesPending = 0;
            const legs = out.plan.ok ? out.plan.legs.slice(0, 40) : [];
            if (routeService && legs.length) {
                const byId = new Map(catalog.destinations.map(d => [d.id, d]));
                const specs = legs.map(l => {
                    const a = byId.get(l.from);
                    const b = byId.get(l.to);
                    if (a?.lat == null || b?.lat == null) return null;
                    return { id: `${l.travel}|${l.key}`, mode: l.travel, ...(l.travel === 'road' ? { profile: 'car' } : {}), coords: [[a.lon, a.lat], [b.lon, b.lat]] };
                }).filter(Boolean);
                const found = await routeService.resolveMany(specs);
                const routes = {};
                for (const [id, r] of Object.entries(found)) {
                    if (r.status === 'ok') routes[id] = { mode: id.startsWith('road|') ? 'road' : 'rail', km: r.distanceKm, minutes: r.durationMin };
                    else if (r.status === 'pending') routesPending++;
                }
                if (Object.keys(routes).length) out = planResponse(req.body, catalog, { year, routes, travelModes: packRow.manifest?.travel });
            }
            res.json({ ...out, routesPending, pack: { id: packId, version: packRow.installed.version } });
        } catch (err) {
            sendError(res, err, 500, 'Failed to plan the trip');
        }
    });

    return { installPack, recoverInterrupted, bundledIds: () => bundledPackFiles().map(b => b.id) };
};
