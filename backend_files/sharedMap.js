'use strict';
const crypto = require('node:crypto');

/**
 * Privacy-aware public read-only map snapshot links (STORY-04).
 * Public tokens resolve strictly from an explicit sanitized snapshot row in `map_shares`,
 * never querying live trips/flights/users tables on unauthenticated GET.
 * Private IDs, workspace IDs, GPS tracks, notes, participants, dates, and credentials are stripped.
 */

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;
const MAX_ROUTES = 2000;
const MAX_PLACES = 500;
const MAX_COUNTRIES = 250;
const MAX_SHARES_PER_USER = 50;
const MAX_SNAPSHOT_BYTES = 512 * 1024;
const ALLOWED_MODES = new Set(['all', 'flights', 'land_sea', 'scratch', 'analytics', 'none']);
const ALLOWED_LEG_MODES = new Set(['flight', 'rail', 'road', 'sea', 'other']);

const newToken = () => crypto.randomBytes(24).toString('base64url'); // 32 chars, 192 bits

const roundCoord = (pt, redactPrecise) => {
    if (!Array.isArray(pt) || pt.length !== 2) return null;
    const [lng, lat] = pt;
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lng) > 180 || Math.abs(lat) > 90) return null;
    return redactPrecise
        ? [Math.round(lng * 10) / 10, Math.round(lat * 10) / 10]
        : [Number(lng.toFixed(4)), Number(lat.toFixed(4))];
};

const shortText = (val, maxLen = 80) => {
    if (typeof val !== 'string') return '';
    return val.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, maxLen);
};

const sanitizeMapSnapshot = (raw) => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { error: 'Invalid snapshot payload' };
    }
    const redactPrecise = raw.redactPrecise !== false;
    const mode = ALLOWED_MODES.has(raw.mode) ? raw.mode : 'all';
    const title = shortText(raw.title || 'Shared travel map', 100);
    const periodLabel = shortText(raw.periodLabel || '', 60);

    const totalsIn = raw.totals && typeof raw.totals === 'object' ? raw.totals : {};
    const totals = {
        journeys: Math.max(0, Math.round(Number(totalsIn.journeys) || 0)),
        corridors: Math.max(0, Math.round(Number(totalsIn.corridors) || 0)),
        distanceKm: Math.max(0, Math.round(Number(totalsIn.distanceKm) || 0)),
        countriesCount: Math.max(0, Math.round(Number(totalsIn.countriesCount) || 0)),
    };

    const routes = [];
    if (Array.isArray(raw.routes)) {
        for (const r of raw.routes.slice(0, MAX_ROUTES)) {
            if (!r || typeof r !== 'object') continue;
            const from = roundCoord(r.from, redactPrecise);
            const to = roundCoord(r.to, redactPrecise);
            if (!from || !to) continue;
            routes.push({
                from,
                to,
                mode: ALLOWED_LEG_MODES.has(r.mode) ? r.mode : 'flight',
                count: Math.max(1, Math.round(Number(r.count) || 1)),
                distanceKm: Math.max(0, Math.round(Number(r.distanceKm) || 0)),
                ...(!redactPrecise && shortText(r.origin, 48) ? { origin: shortText(r.origin, 48) } : {}),
                ...(!redactPrecise && shortText(r.destination, 48) ? { destination: shortText(r.destination, 48) } : {}),
            });
        }
    }

    const places = [];
    if (Array.isArray(raw.places)) {
        for (const p of raw.places.slice(0, MAX_PLACES)) {
            if (!p || typeof p !== 'object') continue;
            const coords = roundCoord(p.coords, redactPrecise);
            if (!coords) continue;
            places.push({
                coords,
                label: redactPrecise ? 'Visited stop' : shortText(p.label, 60) || 'Visited stop',
                count: Math.max(1, Math.round(Number(p.count) || 1)),
            });
        }
    }

    const countries = [];
    if (Array.isArray(raw.countries)) {
        const seen = new Set();
        for (const c of raw.countries.slice(0, MAX_COUNTRIES)) {
            const code = typeof c === 'string' ? c.trim().toUpperCase() : '';
            if (/^[A-Z]{2}$/.test(code) && !seen.has(code)) {
                seen.add(code);
                countries.push(code);
            }
        }
    }

    const snapshot = { title, mode, periodLabel, redactPrecise, totals, routes, places, countries };
    const size = Buffer.byteLength(JSON.stringify(snapshot), 'utf8');
    if (size > MAX_SNAPSHOT_BYTES) {
        return { error: 'Shared snapshot exceeds maximum size (512 KB)' };
    }
    return { snapshot };
};

const createHandlers = ({ pool, sendError, withTransaction }) => ({
    listMine: async (req, res) => {
        try {
            const { rows } = await pool.query(
                'SELECT token, title, expires_at, created_at FROM map_shares WHERE owner_id = $1 ORDER BY created_at DESC',
                [req.user.id],
            );
            res.json(rows.map(r => ({
                token: r.token,
                title: r.title || 'Shared travel map',
                expiresAt: r.expires_at,
                createdAt: r.created_at,
            })));
        } catch (err) {
            sendError(res, err, 500, 'Could not list shared map links');
        }
    },

    create: async (req, res) => {
        try {
            const { snapshot, error } = sanitizeMapSnapshot(req.body?.snapshot ?? req.body);
            if (error || !snapshot) return res.status(400).json({ error: error || 'Invalid snapshot' });

            const now = new Date();
            const daysRaw = Number(req.body?.expiresInDays);
            const days = Number.isFinite(daysRaw) ? Math.min(365, Math.max(1, Math.round(daysRaw))) : 30;
            const expiresAt = new Date(now.getTime() + days * 86_400_000).toISOString();
            const token = newToken();

            const created = await withTransaction(async client => {
                // Serialize one owner's count and insert without blocking other owners.
                await client.query('SELECT id FROM users WHERE id = $1 FOR UPDATE', [req.user.id]);
                const countRes = await client.query(
                    'SELECT COUNT(*)::int AS n FROM map_shares WHERE owner_id = $1 AND (expires_at IS NULL OR expires_at > $2::timestamp)',
                    [req.user.id, now.toISOString()],
                );
                if (Number(countRes.rows[0]?.n || 0) >= MAX_SHARES_PER_USER) return false;
                await client.query(
                    'INSERT INTO map_shares (token, owner_id, title, snapshot, expires_at) VALUES ($1, $2, $3, $4::jsonb, $5)',
                    [token, req.user.id, snapshot.title, JSON.stringify(snapshot), expiresAt],
                );
                return true;
            });
            if (!created) {
                return res.status(429).json({
                    error: `Maximum active public map shares reached (${MAX_SHARES_PER_USER}). Revoke an existing link first.`,
                });
            }
            res.status(201).json({
                token,
                title: snapshot.title,
                expiresAt,
                createdAt: new Date().toISOString(),
            });
        } catch (err) {
            sendError(res, err, 500, 'Could not create shared map snapshot');
        }
    },

    revoke: async (req, res) => {
        try {
            const token = String(req.params.token || '');
            if (!TOKEN_PATTERN.test(token)) return res.status(404).json({ error: 'Not found' });
            const { rows } = await pool.query('SELECT owner_id FROM map_shares WHERE token = $1', [token]);
            if (!rows[0]) return res.status(404).json({ error: 'Not found' });
            if (rows[0].owner_id !== req.user.id && req.user.role !== 'Admin') {
                return res.status(403).json({ error: 'Forbidden' });
            }
            await pool.query('DELETE FROM map_shares WHERE token = $1', [token]);
            res.json({ ok: true });
        } catch (err) {
            sendError(res, err, 500, 'Could not revoke shared map link');
        }
    },

    publicView: async (req, res) => {
        res.setHeader('X-Robots-Tag', 'noindex, nofollow');
        res.setHeader('Cache-Control', 'no-store');
        try {
            const token = String(req.params.token || '');
            if (!TOKEN_PATTERN.test(token)) return res.status(404).json({ error: 'Share link not found' });
            const { rows } = await pool.query(
                'SELECT title, snapshot, expires_at, created_at FROM map_shares WHERE token = $1 AND (expires_at IS NULL OR expires_at > $2::timestamp)',
                [token, new Date().toISOString()],
            );
            if (!rows[0]) return res.status(404).json({ error: 'Share link expired or revoked' });
            const { snapshot } = sanitizeMapSnapshot(rows[0].snapshot);
            if (!snapshot) return res.status(404).json({ error: 'Share link unavailable' });
            res.json({
                title: snapshot.title,
                snapshot,
                expiresAt: rows[0].expires_at,
                createdAt: rows[0].created_at,
            });
        } catch (err) {
            sendError(res, err, 500, 'Could not load shared map');
        }
    },
});

const registerSharedMapRoutes = (app, { pool, sendError, withTransaction }) => {
    const h = createHandlers({ pool, sendError, withTransaction });
    app.get('/api/map/shares', h.listMine);
    app.post('/api/map/shares', h.create);
    app.delete('/api/map/shares/:token', h.revoke);
    app.get('/api/public/map/:token', h.publicView);
};

module.exports = {
    TOKEN_PATTERN,
    sanitizeMapSnapshot,
    createHandlers,
    registerSharedMapRoutes,
};
