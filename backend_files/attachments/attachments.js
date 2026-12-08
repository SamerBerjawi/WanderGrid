'use strict';
// Attachments (WG-30, contract C-06, decision D-35): files kept with a trip, a workout or a journal entry, stored in a
// mounted folder (ATTACHMENTS_DIR) by a key the server makes, never by a name the member gave. The database row
// (`attachments`) holds the owner, what it belongs to, the type read from the bytes, size and SHA-256.
//
// Private: only the member who added a file reads, downloads or deletes it (admins are not exempt; a boarding pass
// names its passenger). Adding one needs write access to what it belongs to. Files go when what they belong to goes
// (a sweep runs at start and every ten minutes) or when deleted. Not in backups or exports, and wiped with the rest.
// Without ATTACHMENTS_DIR the routes answer 503 and the app says files are not set up.
const crypto = require('crypto');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const express = require('express');

const core = import('./attachmentCore.mjs');
const SWEEP_MS = 10 * 60 * 1000;

/** Swapped by tests: the folder (null = not set up). */
const state = { dir: process.env.ATTACHMENTS_DIR || null };

const TABLE_FOR = { trip: 'trips', activity: 'activities', journal: 'journal_entries' };

module.exports = function registerAttachmentRoutes(app, { pool, sendError, HttpError, store }) {
    const ready = async () => {
        if (!state.dir) throw new HttpError(503, 'File storage is not set up on this server. An admin sets ATTACHMENTS_DIR to a mounted folder.');
        await fsp.mkdir(path.join(state.dir, '.tmp'), { recursive: true }).catch((err) => {
            throw new HttpError(503, `The file storage folder cannot be written (${err.code || 'error'}). An admin gives the app's user (uid 1000) write access to it.`);
        });
        return state.dir;
    };
    const fileOf = async (id) => path.join(await ready(), ...(await core).storageKeyFor(id).split('/'));
    const read = async (id) => (await pool.query('SELECT data FROM attachments WHERE id = $1', [String(id)])).rows[0]?.data || null;
    const mine = async (req) => {
        const c = await core;
        if (!c.ATTACHMENT_ID.test(String(req.params.id))) throw new HttpError(404, 'File not found');
        const rec = await read(req.params.id);
        // Someone else's file is "not found", not "forbidden": its existence is private too.
        if (!rec || rec.ownerId !== req.user?.id) throw new HttpError(404, 'File not found');
        return rec;
    };

    /** Whether the member may add files to this trip, workout or journal entry. */
    const canAttach = async (kind, entityId, user) => {
        const { rows } = await pool.query(`SELECT data FROM ${TABLE_FOR[kind]} WHERE id = $1`, [entityId]);
        const rec = rows[0]?.data;
        if (!rec) return false;
        if (kind === 'trip') return store.OWNERSHIP.trips.canWrite(rec, user);
        return !!rec.ownerId && rec.ownerId === user.id;
    };

    const fail = (res, err, msg) => {
        if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
        return sendError(res, err, 500, msg);
    };

    // Whether files can be kept here; `writable: false` means the folder is mounted but the app (user `node`, uid 1000)
    // cannot write to it, which the admin fixes on the host.
    app.get('/api/attachments/status', async (req, res) => {
        const writable = state.dir ? await fsp.access(state.dir, fs.constants.W_OK).then(() => true, () => false) : false;
        res.json({ enabled: !!state.dir && writable, configured: !!state.dir, writable, limits: { fileBytes: 25 * 1024 * 1024 } });
    });

    // The member's files for one trip, workout or journal entry (or all theirs with ?kind only).
    app.get('/api/attachments', async (req, res) => {
        try {
            const c = await core;
            const kind = String(req.query.kind || '');
            if (!c.ENTITY_KINDS.includes(kind)) return res.status(400).json({ error: `kind must be one of ${c.ENTITY_KINDS.join(', ')}` });
            const entity = req.query.entity ? String(req.query.entity) : null;
            const { rows } = await pool.query('SELECT data FROM attachments');
            const list = rows.map(r => r.data)
                .filter(r => r.ownerId === req.user.id && r.kind === kind && (!entity || r.entityId === entity))
                .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
                .map(c.publicRecord);
            res.json({ enabled: !!state.dir, attachments: list });
        } catch (err) { fail(res, err, 'Failed to list files'); }
    });

    app.post('/api/attachments', express.raw({ type: () => true, limit: '25mb' }), async (req, res) => {
        try {
            const c = await core;
            const dir = await ready();
            const q = c.readUpload(req.query);
            if (q.error) return res.status(400).json({ error: q.error });
            const buf = Buffer.isBuffer(req.body) ? req.body : null;
            if (!buf || !buf.length) return res.status(400).json({ error: 'Send the file as the request body' });
            if (buf.length > c.LIMITS.fileBytes) return res.status(413).json({ error: 'Files are limited to 25 MB' });
            const mediaType = c.sniffType(buf, q.name);
            const problem = c.typeProblem(q.kind, mediaType);
            if (problem) return res.status(415).json({ error: problem });
            if (!(await canAttach(q.kind, q.entityId, req.user))) return res.status(404).json({ error: 'Nothing to attach this to (or it is not yours to change)' });
            const { rows } = await pool.query('SELECT data FROM attachments');
            const own = rows.map(r => r.data).filter(r => r.ownerId === req.user.id);
            if (own.filter(r => r.kind === q.kind && r.entityId === q.entityId).length >= c.LIMITS.perEntity) return res.status(409).json({ error: `At most ${c.LIMITS.perEntity} files each` });
            if (own.reduce((n, r) => n + (r.bytes || 0), 0) + buf.length > c.LIMITS.ownerBytes) return res.status(409).json({ error: 'Your files use all the space allowed (2 GB). Delete some first.' });

            const id = `att-${crypto.randomUUID()}`;
            const key = c.storageKeyFor(id);
            const target = path.join(dir, ...key.split('/'));
            const tmp = path.join(dir, '.tmp', id);
            await fs.promises.writeFile(tmp, buf, { flag: 'wx', mode: 0o600 });
            await fsp.mkdir(path.dirname(target), { recursive: true });
            await fsp.rename(tmp, target);
            const rec = {
                id, ownerId: req.user.id, kind: q.kind, entityId: q.entityId, itemId: q.itemId, label: q.label,
                name: c.safeName(q.name, mediaType), mediaType, bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex'),
                storageKey: key, createdAt: new Date().toISOString(),
            };
            try {
                await pool.query('INSERT INTO attachments (id, data) VALUES ($1, $2)', [id, JSON.stringify(rec)]);
            } catch (err) {
                await fsp.unlink(target).catch(() => {});
                throw err;
            }
            res.status(201).json(c.publicRecord(rec));
        } catch (err) { fail(res, err, 'Failed to store the file'); }
    });

    app.get('/api/attachments/:id/file', async (req, res) => {
        try {
            const c = await core;
            const rec = await mine(req);
            const file = await fileOf(rec.id);
            const buf = await fsp.readFile(file).catch(() => null);
            if (!buf) return res.status(410).json({ error: 'The file is missing from the storage folder' });
            const sha = crypto.createHash('sha256').update(buf).digest('hex');
            if (sha !== rec.sha256) return res.status(409).json({ error: 'The stored file does not match its checksum' });
            const inline = req.query.download !== '1' && !!c.MEDIA_TYPES[rec.mediaType]?.inline;
            res.set({
                'Content-Type': rec.mediaType,
                'Content-Length': String(buf.length),
                'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(rec.name)}`,
                'X-Content-Type-Options': 'nosniff',
                'Content-Security-Policy': "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
                'Cache-Control': 'private, max-age=0, must-revalidate',
                ETag: `"${rec.sha256}"`,
            });
            res.end(buf);
        } catch (err) { fail(res, err, 'Failed to read the file'); }
    });

    app.patch('/api/attachments/:id', async (req, res) => {
        try {
            const c = await core;
            const rec = await mine(req);
            const label = req.body?.label === null || req.body?.label === '' ? null : String(req.body?.label ?? rec.label ?? '').trim() || null;
            if (label && (label.length > c.LIMITS.label || /[<>]/.test(label))) return res.status(400).json({ error: `label: plain text up to ${c.LIMITS.label} characters` });
            const next = { ...rec, label };
            await pool.query('UPDATE attachments SET data = $2 WHERE id = $1', [rec.id, JSON.stringify(next)]);
            res.json(c.publicRecord(next));
        } catch (err) { fail(res, err, 'Failed to change the file'); }
    });

    app.delete('/api/attachments/:id', async (req, res) => {
        try {
            const rec = await mine(req);
            await pool.query('DELETE FROM attachments WHERE id = $1', [rec.id]);
            if (state.dir) await fsp.unlink(await fileOf(rec.id)).catch(() => {});
            res.json({ success: true });
        } catch (err) { fail(res, err, 'Failed to delete the file'); }
    });

    /**
     * Removes files whose trip, workout or journal entry is gone, rows whose owner is gone, stored files with no row
     * (after a wipe), and unfinished uploads older than an hour. Returns what it removed.
     */
    const sweep = async () => {
        const c = await core;
        const out = { rows: 0, files: 0 };
        const { rows } = await pool.query('SELECT data FROM attachments');
        const users = new Set((await pool.query('SELECT id FROM users')).rows.map(r => r.id));
        const exists = {};
        for (const kind of Object.keys(TABLE_FOR)) exists[kind] = new Set((await pool.query(`SELECT id FROM ${TABLE_FOR[kind]}`)).rows.map(r => r.id));
        const keep = new Set();
        for (const { data: r } of rows) {
            if (exists[r.kind]?.has(r.entityId) && users.has(r.ownerId)) { keep.add(r.id); continue; }
            await pool.query('DELETE FROM attachments WHERE id = $1', [r.id]);
            out.rows++;
            if (state.dir) { await fsp.unlink(path.join(state.dir, ...c.storageKeyFor(r.id).split('/'))).catch(() => {}); out.files++; }
        }
        if (!state.dir || !fs.existsSync(state.dir)) return out;
        const walk = async (d, depth) => {
            for (const e of await fsp.readdir(d, { withFileTypes: true }).catch(() => [])) {
                const p = path.join(d, e.name);
                if (e.isDirectory() && depth < 2 && /^[0-9a-f]{2}$/.test(e.name)) await walk(p, depth + 1);
                else if (e.isFile() && depth === 2 && c.ATTACHMENT_ID.test(e.name) && !keep.has(e.name)) { await fsp.unlink(p).catch(() => {}); out.files++; }
            }
        };
        await walk(state.dir, 0);
        for (const e of await fsp.readdir(path.join(state.dir, '.tmp')).catch(() => [])) {
            const p = path.join(state.dir, '.tmp', e);
            const st = await fsp.stat(p).catch(() => null);
            if (st && Date.now() - st.mtimeMs > 3600_000) { await fsp.unlink(p).catch(() => {}); }
        }
        return out;
    };
    let timer = null;
    const startSweeping = () => {
        if (timer) return;
        const run = () => sweep().catch(err => { if (!/attachments/.test(String(err.message))) console.error('Attachments sweep:', err.message); });
        run();
        timer = setInterval(run, SWEEP_MS);
        timer.unref?.();
    };
    const api = { sweep, startSweeping };
    module.exports.lastRegistered = api;
    return api;
};
module.exports.state = state;
