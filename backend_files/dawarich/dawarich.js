'use strict';
// Dawarich location history (WG-20, D-31). Each member connects their own Dawarich account (instance address and
// API key) on an instance the admin allowed (workspace setting `dawarichHosts`). History is read only when the
// member asks, for one trip's dates, cleaned and masked here, and kept as a per-member, per-trip track in
// `location_tracks` (not in backups or shares; deleted on request and on disconnect). The API key is never sent
// back to a client. Nothing here writes a visit: the app does that only when the member confirms a suggestion.
const crypto = require('crypto');

const LINK_PREFIX = 'dawarich_link:';
const PER_PAGE = 1000;
const MAX_PAGES = 60;
const MAX_WINDOW_DAYS = 62;
const TIMEOUT_MS = 15000;

const state = { fetch: (...a) => fetch(...a) };

module.exports = function registerDawarichRoutes(app, { pool, store, sendError, readWorkspaceSettings }) {
    const core = import('./locationCore.mjs');

    const readRow = async (key) => (await pool.query('SELECT data FROM settings WHERE key = $1', [key])).rows[0]?.data || null;
    const writeRow = (key, data) => pool.query('INSERT INTO settings (key, data) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET data = $2', [key, JSON.stringify(data)]);
    const allowedHosts = async () => {
        const s = await readWorkspaceSettings();
        const list = Array.isArray(s.dawarichHosts) ? s.dawarichHosts : String(s.dawarichHosts || process.env.DAWARICH_ALLOWED_HOSTS || '').split(',');
        return list.map(h => String(h).trim().toLowerCase()).filter(Boolean);
    };
    const trackId = (tripId, userId) => `loc-${crypto.createHash('sha256').update(`${tripId}\u0000${userId}`).digest('hex').slice(0, 32)}`;
    const publicLink = (l, hosts) => l
        ? { connected: true, url: l.url, zones: l.zones || [], stopRadiusM: l.stopRadiusM, stopMinutes: l.stopMinutes, connectedAt: l.connectedAt, allowedHosts: hosts }
        : { connected: false, allowedHosts: hosts };

    const normalUrl = (raw) => {
        let u;
        try { u = new URL(String(raw || '').trim()); } catch { return null; }
        if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
        if (u.username || u.password) return null;
        return `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
    };

    /** One page of points from the member's instance (Bearer first, then the api_key parameter older versions use). */
    const fetchPage = async (link, params) => {
        const qs = new URLSearchParams(params).toString();
        for (const mode of ['bearer', 'query']) {
            const url = `${link.url}/api/v1/points?${qs}${mode === 'query' ? `&api_key=${encodeURIComponent(link.apiKey)}` : ''}`;
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
            let res;
            try {
                res = await state.fetch(url, { headers: { Accept: 'application/json', ...(mode === 'bearer' ? { Authorization: `Bearer ${link.apiKey}` } : {}) }, signal: controller.signal, redirect: 'error' });
            } catch (err) {
                throw Object.assign(new Error('Dawarich did not answer. Check the address and that the server can reach it.'), { status: 502 });
            } finally { clearTimeout(timer); }
            if (res.status === 401 && mode === 'bearer') continue;
            if (res.status === 401 || res.status === 403) throw Object.assign(new Error('Dawarich refused the API key.'), { status: 400 });
            if (!res.ok) throw Object.assign(new Error(`Dawarich answered ${res.status}.`), { status: 502 });
            const body = await res.json().catch(() => null);
            const points = Array.isArray(body) ? body : Array.isArray(body?.points) ? body.points : Array.isArray(body?.data) ? body.data : null;
            if (!points) throw Object.assign(new Error('Dawarich sent something that is not a list of points.'), { status: 502 });
            const totalPages = Number(res.headers.get('x-total-pages')) || null;
            return { points, totalPages };
        }
        throw Object.assign(new Error('Dawarich refused the API key.'), { status: 400 });
    };

    const fail = (res, err, fallback) => (err && err.status ? res.status(err.status).json({ error: err.message }) : sendError(res, err, 500, fallback));

    app.get('/api/dawarich/link', async (req, res) => {
        try { res.json(publicLink(await readRow(LINK_PREFIX + req.user.id), await allowedHosts())); }
        catch (err) { sendError(res, err, 500, 'Failed to read the Dawarich connection'); }
    });

    app.put('/api/dawarich/link', async (req, res) => {
        try {
            const { parseZones } = await core;
            const body = req.body || {};
            const current = await readRow(LINK_PREFIX + req.user.id);
            const url = normalUrl(body.url ?? current?.url);
            if (!url) return res.status(400).json({ error: 'Give the address of your Dawarich, such as https://dawarich.example.org' });
            const hosts = await allowedHosts();
            if (!hosts.includes(new URL(url).host.toLowerCase())) return res.status(400).json({ error: hosts.length ? `This workspace only connects to ${hosts.join(', ')}. Ask an admin to add your instance.` : 'An admin has not allowed any Dawarich instance yet (Settings, Integrations).' });
            const apiKey = typeof body.apiKey === 'string' && body.apiKey.trim() ? body.apiKey.trim() : current?.apiKey;
            if (!apiKey || apiKey.length > 200) return res.status(400).json({ error: 'Give your Dawarich API key (Account settings in Dawarich).' });
            const zones = Array.isArray(body.zones) ? body.zones : typeof body.zonesText === 'string' ? parseZones(body.zonesText).zones : current?.zones || [];
            if (zones.length > 20 || !zones.every(z => z && Number.isFinite(z.lat) && Number.isFinite(z.lon) && Number.isFinite(z.radiusM) && z.radiusM >= 50 && z.radiusM <= 5000)) return res.status(400).json({ error: 'Hidden areas: up to 20, each a latitude, longitude and a radius of 50 to 5000 m.' });
            const stopRadiusM = Math.min(500, Math.max(30, Number(body.stopRadiusM) || current?.stopRadiusM || 100));
            const stopMinutes = Math.min(240, Math.max(3, Number(body.stopMinutes) || current?.stopMinutes || 10));
            const link = { userId: req.user.id, url, apiKey, zones, stopRadiusM, stopMinutes, connectedAt: current?.connectedAt || new Date().toISOString() };
            // Check the key with the smallest read before keeping it.
            await fetchPage(link, { per_page: '1', page: '1' });
            await writeRow(LINK_PREFIX + req.user.id, link);
            res.json(publicLink(link, hosts));
        } catch (err) { fail(res, err, 'Failed to connect Dawarich'); }
    });

    /** Disconnect: forgets the key and deletes every recorded track of this member. */
    app.delete('/api/dawarich/link', async (req, res) => {
        try {
            await pool.query('DELETE FROM settings WHERE key = $1', [LINK_PREFIX + req.user.id]);
            const { rowCount } = await pool.query("DELETE FROM location_tracks WHERE (data->>'ownerId') = $1", [req.user.id]);
            res.json({ connected: false, deletedTracks: rowCount || 0 });
        } catch (err) { sendError(res, err, 500, 'Failed to disconnect Dawarich'); }
    });

    const tripFor = async (req, res) => {
        const { rows } = await pool.query('SELECT data FROM trips WHERE id = $1', [req.params.tripId]);
        const trip = rows[0]?.data;
        if (!trip || !store.isTripParticipant(trip, req.user)) { res.status(404).json({ error: 'Trip not found' }); return null; }
        return trip;
    };
    const readTrack = async (tripId, userId) => (await pool.query('SELECT data FROM location_tracks WHERE id = $1', [trackId(tripId, userId)])).rows[0]?.data || null;

    app.get('/api/dawarich/trips/:tripId', async (req, res) => {
        try {
            if (!(await tripFor(req, res))) return;
            res.json({ track: await readTrack(req.params.tripId, req.user.id) });
        } catch (err) { sendError(res, err, 500, 'Failed to read the recorded route'); }
    });

    /** Reads the trip's dates (a day either side, for time zones) from Dawarich and keeps the cleaned track. */
    app.post('/api/dawarich/trips/:tripId/sync', async (req, res) => {
        try {
            const trip = await tripFor(req, res);
            if (!trip) return;
            const link = await readRow(LINK_PREFIX + req.user.id);
            if (!link) return res.status(400).json({ error: 'Connect your Dawarich first.' });
            if (!(await allowedHosts()).includes(new URL(link.url).host.toLowerCase())) return res.status(400).json({ error: 'An admin no longer allows this Dawarich instance.' });
            const start = Date.parse(`${trip.startDate}T00:00:00Z`) - 86_400_000;
            const end = Date.parse(`${trip.endDate || trip.startDate}T23:59:59Z`) + 86_400_000;
            if (!Number.isFinite(start) || !Number.isFinite(end)) return res.status(400).json({ error: 'The trip needs dates.' });
            if ((end - start) / 86_400_000 > MAX_WINDOW_DAYS) return res.status(400).json({ error: `Trips longer than ${MAX_WINDOW_DAYS - 2} days are not read from Dawarich.` });
            const raw = [];
            let page = 1, truncated = false;
            for (;;) {
                const { points, totalPages } = await fetchPage(link, { start_at: new Date(start).toISOString(), end_at: new Date(end).toISOString(), per_page: String(PER_PAGE), page: String(page), order: 'asc' });
                raw.push(...points);
                if (points.length < PER_PAGE || (totalPages && page >= totalPages)) break;
                if (page >= MAX_PAGES) { truncated = true; break; }
                page++;
            }
            const { buildTrack } = await core;
            const built = buildTrack(raw, { zones: link.zones || [], stopRadiusM: link.stopRadiusM, stopMinutes: link.stopMinutes });
            const previous = await readTrack(trip.id, req.user.id);
            const record = {
                id: trackId(trip.id, req.user.id), ownerId: req.user.id, tripId: trip.id, source: 'dawarich', instance: new URL(link.url).host,
                window: { from: new Date(start).toISOString(), to: new Date(end).toISOString() }, syncedAt: new Date().toISOString(), truncated,
                settings: { stopRadiusM: link.stopRadiusM, stopMinutes: link.stopMinutes, zones: (link.zones || []).length },
                rejected: (previous?.rejected || []).filter(k => built.stops.some(s => s.key === k)),
                ...built,
            };
            await pool.query('INSERT INTO location_tracks (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = $2', [record.id, JSON.stringify(record)]);
            res.json({ track: record });
        } catch (err) { fail(res, err, 'Failed to read from Dawarich'); }
    });

    /** "Not there": a suggested stop is not suggested again. */
    app.post('/api/dawarich/trips/:tripId/reject', async (req, res) => {
        try {
            if (!(await tripFor(req, res))) return;
            const key = String(req.body?.stopKey || '');
            const track = await readTrack(req.params.tripId, req.user.id);
            if (!track || !track.stops.some(s => s.key === key)) return res.status(404).json({ error: 'Stop not found' });
            const next = { ...track, rejected: [...new Set([...(track.rejected || []), key])] };
            await pool.query('UPDATE location_tracks SET data = $2 WHERE id = $1', [track.id, JSON.stringify(next)]);
            res.json({ track: next });
        } catch (err) { sendError(res, err, 500, 'Failed to save the answer'); }
    });

    app.delete('/api/dawarich/trips/:tripId', async (req, res) => {
        try {
            if (!(await tripFor(req, res))) return;
            await pool.query('DELETE FROM location_tracks WHERE id = $1', [trackId(req.params.tripId, req.user.id)]);
            res.json({ deleted: true });
        } catch (err) { sendError(res, err, 500, 'Failed to delete the recorded route'); }
    });
};

module.exports.state = state;
