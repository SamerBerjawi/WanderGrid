'use strict';
// Personal API tokens (WG-01, decision D-20). A member makes a token in Settings > API, picks its scopes and how long
// it lasts, and sees the secret once. The server keeps only its SHA-256 hash. A request with `Authorization: Bearer
// wgt_...` acts as that member, with their current role and record access, and only on the routes its scopes open
// (apiCore.mjs SCOPE_RULES); everything else answers 403. Tokens never travel in URLs and are never logged.
const crypto = require('crypto');

const coreModule = import('./apiCore.mjs');
const LAST_USED_EVERY_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// Revoked or expired tokens stay listed this long, then go the next time the member makes one.
const KEEP_ENDED_MS = 30 * DAY_MS;

const hashToken = (secret) => crypto.createHash('sha256').update(secret, 'utf8').digest('hex');
const newSecret = (prefix) => `${prefix}${crypto.randomBytes(32).toString('base64url')}`;
const publicToken = (data) => {
    const { userId, ...rest } = data;
    return rest;
};

function createApiTokens({ pool, sendError, HttpError, withTransaction }) {
    // Last write of lastUsedAt per token, so a busy script does not write on every call.
    const lastUsedWrites = new Map();

    /** Called by authenticateToken for a bearer value starting with `wgt_`. */
    async function authenticate(secret, req, res, next) {
        try {
            const { TOKEN_PATTERN, tokenState } = await coreModule;
            if (!TOKEN_PATTERN.test(secret)) return res.status(401).json({ error: 'Invalid API token' });
            const { rows } = await pool.query('SELECT id, user_id, data FROM api_tokens WHERE token_hash = $1', [hashToken(secret)]);
            const row = rows[0];
            const state = row ? tokenState(row.data) : 'revoked';
            if (state === 'expired') return res.status(401).json({ error: 'This API token has expired' });
            if (state !== 'active') return res.status(401).json({ error: 'Invalid API token' });
            const users = await pool.query('SELECT data FROM users WHERE id = $1', [row.user_id]);
            const user = users.rows[0] && users.rows[0].data;
            if (!user) return res.status(401).json({ error: 'Invalid API token' });
            req.user = { id: user.id, email: user.email, role: user.role };
            req.apiToken = { id: row.id, scopes: Array.isArray(row.data.scopes) ? row.data.scopes : [] };
            noteUse(row);
            next();
        } catch (err) {
            sendError(res, err, 503, 'Unable to verify the API token');
        }
    }

    function noteUse(row) {
        const now = Date.now();
        if (now - (lastUsedWrites.get(row.id) || 0) < LAST_USED_EVERY_MS) return;
        lastUsedWrites.set(row.id, now);
        if (lastUsedWrites.size > 5000) lastUsedWrites.delete(lastUsedWrites.keys().next().value);
        const data = { ...row.data, lastUsedAt: new Date(now).toISOString() };
        pool.query('UPDATE api_tokens SET data = $2 WHERE id = $1', [row.id, JSON.stringify(data)])
            .catch(err => console.error('[API TOKENS] Could not record last use:', err.message));
    }

    /** After authentication: a token may call only the routes its scopes open. Sessions pass through. */
    async function scopeGuard(req, res, next) {
        if (!req.apiToken) return next();
        const { tokenAccess, hasScope } = await coreModule;
        const access = tokenAccess(req.method, req.baseUrl + req.path);
        if (!access.allowed) return res.status(403).json({ error: 'API tokens cannot use this endpoint' });
        if (!hasScope(req.apiToken.scopes, access.scope)) {
            return res.status(403).json({ error: `This API token lacks the ${access.scope} scope`, scope: access.scope });
        }
        next();
    }

    // Token management needs a signed-in session: a token cannot list, make or revoke tokens (scopeGuard refuses it).
    function registerRoutes(app) {
        app.get('/api/api-tokens', async (req, res) => {
            try {
                const { rows } = await pool.query('SELECT data FROM api_tokens WHERE user_id = $1', [req.user.id]);
                const list = rows.map(r => publicToken(r.data)).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
                res.set('Cache-Control', 'private, no-store');
                res.json(list);
            } catch (err) {
                sendError(res, err, 500, 'Failed to list API tokens');
            }
        });

        app.post('/api/api-tokens', async (req, res) => {
            const { tokenRequestProblem, tokenState, TOKEN_LIMITS, TOKEN_PREFIX } = await coreModule;
            const problem = tokenRequestProblem(req.body);
            if (problem) return res.status(400).json({ error: problem });
            const now = Date.now();
            const days = req.body.expiresInDays || TOKEN_LIMITS.defaultExpiryDays;
            const secret = newSecret(TOKEN_PREFIX);
            const data = {
                id: crypto.randomUUID(),
                userId: req.user.id,
                name: req.body.name.trim(),
                prefix: secret.slice(0, TOKEN_PREFIX.length + 6),
                scopes: [...new Set(req.body.scopes)],
                createdAt: new Date(now).toISOString(),
                expiresAt: new Date(now + days * DAY_MS).toISOString(),
                revokedAt: null,
                lastUsedAt: null,
            };
            try {
                await withTransaction(async (client) => {
                    const { rows } = await client.query('SELECT id, data FROM api_tokens WHERE user_id = $1', [req.user.id]);
                    const ended = rows.filter(r => tokenState(r.data, now) !== 'active');
                    const stale = ended.filter(r => now - Date.parse(r.data.revokedAt || r.data.expiresAt) > KEEP_ENDED_MS);
                    for (const r of stale) await client.query('DELETE FROM api_tokens WHERE id = $1', [r.id]);
                    if (rows.length - ended.length >= TOKEN_LIMITS.activePerUser) {
                        throw new HttpError(409, `You can have at most ${TOKEN_LIMITS.activePerUser} active tokens: revoke one first`);
                    }
                    await client.query('INSERT INTO api_tokens (id, user_id, token_hash, data) VALUES ($1, $2, $3, $4)',
                        [data.id, data.userId, hashToken(secret), JSON.stringify(data)]);
                });
                res.set('Cache-Control', 'private, no-store');
                res.status(201).json({ ...publicToken(data), token: secret });
            } catch (err) {
                if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
                sendError(res, err, 500, 'Failed to create the API token');
            }
        });

        // Revoking keeps the row (shown as revoked for 30 days) so the member sees what they turned off.
        app.delete('/api/api-tokens/:id', async (req, res) => {
            try {
                const { rows } = await pool.query('SELECT data FROM api_tokens WHERE id = $1 AND user_id = $2', [req.params.id, req.user.id]);
                if (!rows.length) return res.status(404).json({ error: 'API token not found' });
                const data = rows[0].data;
                if (!data.revokedAt) {
                    data.revokedAt = new Date().toISOString();
                    await pool.query('UPDATE api_tokens SET data = $2 WHERE id = $1', [req.params.id, JSON.stringify(data)]);
                }
                res.json(publicToken(data));
            } catch (err) {
                sendError(res, err, 500, 'Failed to revoke the API token');
            }
        });
    }

    return { authenticate, scopeGuard, registerRoutes, hashToken };
}

module.exports = { createApiTokens, hashToken };
