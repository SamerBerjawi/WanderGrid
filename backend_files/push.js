'use strict';
/**
 * Optional Web Push notifications (iOS 16.4+, iPadOS 16.4+, macOS Safari 16+, Chrome, Edge, Firefox).
 *
 * Uses only Node's built-in `crypto` module (zero extra dependencies):
 *  - Auto-generates and persists a P-256 VAPID keypair in `settings` (`web_push_vapid`) unless
 *    `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` are supplied via environment variables.
 *  - Stores per-user push subscriptions in `settings` (`push_subs:<userId>`).
 *  - Encrypts payloads per RFC 8291 (`aes128gcm`) and signs VAPID JWTs (`ES256`, RFC 8292).
 */
const crypto = require('crypto');

const VAPID_KEY = 'web_push_vapid';
const SUBS_PREFIX = 'push_subs:';
const MAX_SUBS_PER_USER = 10;

const toBase64Url = (buf) =>
    Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

const fromBase64Url = (str) => {
    const padded = String(str).replace(/-/g, '+').replace(/_/g, '/');
    return Buffer.from(padded + '='.repeat((4 - (padded.length % 4)) % 4), 'base64');
};

const generateVapidKeys = () => {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.generateKeys();
    return {
        publicKey: toBase64Url(ecdh.getPublicKey(null, 'uncompressed')),
        privateKey: toBase64Url(ecdh.getPrivateKey()),
    };
};

const makePrivateKeyObject = (publicKeyB64, privateKeyB64) => {
    const pub = fromBase64Url(publicKeyB64);
    const priv = fromBase64Url(privateKeyB64);
    if (pub.length !== 65 || pub[0] !== 0x04) throw new Error('Invalid VAPID public key');
    const jwk = {
        kty: 'EC',
        crv: 'P-256',
        x: toBase64Url(pub.subarray(1, 33)),
        y: toBase64Url(pub.subarray(33, 65)),
        d: toBase64Url(priv),
    };
    return crypto.createPrivateKey({ key: jwk, format: 'jwk' });
};

const signVapidJwt = (endpoint, publicKeyB64, privateKeyB64, subject) => {
    const aud = new URL(endpoint).origin;
    const exp = Math.floor(Date.now() / 1000) + 12 * 3600;
    const header = toBase64Url(JSON.stringify({ typ: 'JWT', alg: 'ES256' }));
    const claims = toBase64Url(JSON.stringify({ aud, exp, sub: subject }));
    const unsigned = `${header}.${claims}`;
    const keyObj = makePrivateKeyObject(publicKeyB64, privateKeyB64);
    const sig = crypto.sign('sha256', Buffer.from(unsigned), { key: keyObj, dsaEncoding: 'ieee-p1363' });
    return `${unsigned}.${toBase64Url(sig)}`;
};

/** Encrypts a UTF-8 JSON payload per RFC 8291 (`aes128gcm`) for a single browser push subscription. */
const encryptPushPayload = (payloadText, subscription) => {
    const uaPublic = fromBase64Url(subscription.keys.p256dh);
    const authSecret = fromBase64Url(subscription.keys.auth);
    const salt = crypto.randomBytes(16);

    const serverEcdh = crypto.createECDH('prime256v1');
    serverEcdh.generateKeys();
    const asPublic = serverEcdh.getPublicKey(null, 'uncompressed');
    const sharedSecret = serverEcdh.computeSecret(uaPublic);

    const keyInfo = Buffer.concat([
        Buffer.from('WebPush: info\0'),
        uaPublic,
        asPublic,
    ]);
    const ikm = Buffer.from(crypto.hkdfSync('sha256', sharedSecret, authSecret, keyInfo, 32));
    const cek = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16));
    const nonce = Buffer.from(crypto.hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12));

    const cipher = crypto.createCipheriv('aes-128-gcm', cek, nonce);
    const plaintext = Buffer.concat([Buffer.from(payloadText, 'utf8'), Buffer.from([0x02])]);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);

    const rs = Buffer.alloc(4);
    rs.writeUInt32BE(4096, 0);
    const header = Buffer.concat([salt, rs, Buffer.from([asPublic.length]), asPublic]);
    return Buffer.concat([header, ciphertext]);
};

const isValidSubscription = (sub) => {
    if (!sub || typeof sub !== 'object') return false;
    if (typeof sub.endpoint !== 'string') return false;
    try {
        const u = new URL(sub.endpoint);
        if (u.protocol !== 'https:') return false;
    } catch {
        return false;
    }
    const p256dh = sub.keys?.p256dh;
    const auth = sub.keys?.auth;
    if (typeof p256dh !== 'string' || typeof auth !== 'string') return false;
    return fromBase64Url(p256dh).length === 65 && fromBase64Url(auth).length === 16;
};

module.exports = function registerPushRoutes(app, { pool, sendError, EXTERNAL_FETCH_TIMEOUT_MS = 10000 }) {
    let cachedKeys = null;

    const readRow = async (key) => {
        const { rows } = await pool.query('SELECT data FROM settings WHERE key = $1', [key]);
        return rows[0]?.data || null;
    };
    const writeRow = (key, data) =>
        pool.query('INSERT INTO settings (key, data) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET data = $2', [key, JSON.stringify(data)]);

    const getVapidKeys = async () => {
        if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
            return {
                publicKey: process.env.VAPID_PUBLIC_KEY.trim(),
                privateKey: process.env.VAPID_PRIVATE_KEY.trim(),
                subject: process.env.VAPID_SUBJECT || 'mailto:notifications@wandergrid.app',
            };
        }
        if (cachedKeys) return cachedKeys;
        const stored = await readRow(VAPID_KEY);
        if (stored?.publicKey && stored?.privateKey) {
            cachedKeys = { ...stored, subject: process.env.VAPID_SUBJECT || 'mailto:notifications@wandergrid.app' };
            return cachedKeys;
        }
        const generated = generateVapidKeys();
        await writeRow(VAPID_KEY, generated);
        cachedKeys = { ...generated, subject: process.env.VAPID_SUBJECT || 'mailto:notifications@wandergrid.app' };
        return cachedKeys;
    };

    const readSubs = async (userId) => {
        const row = await readRow(SUBS_PREFIX + userId);
        return Array.isArray(row?.subscriptions) ? row.subscriptions : [];
    };

    const writeSubs = (userId, subscriptions) =>
        writeRow(SUBS_PREFIX + userId, { subscriptions: subscriptions.slice(-MAX_SUBS_PER_USER), updatedAt: new Date().toISOString() });

    const sendToSubscription = async (sub, payload, keys) => {
        const body = encryptPushPayload(JSON.stringify(payload), sub);
        const jwt = signVapidJwt(sub.endpoint, keys.publicKey, keys.privateKey, keys.subject);
        const res = await fetch(sub.endpoint, {
            method: 'POST',
            headers: {
                'Content-Encoding': 'aes128gcm',
                'Content-Type': 'application/octet-stream',
                TTL: '86400',
                Authorization: `vapid t=${jwt}, k=${keys.publicKey}`,
            },
            body,
            signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS),
        });
        return { ok: res.ok, status: res.status };
    };

    const notifyUser = async (userId, payload) => {
        const subs = await readSubs(userId);
        if (!subs.length) return { sent: 0, failed: 0, pruned: 0 };
        const keys = await getVapidKeys();
        const keep = [];
        let sent = 0;
        let failed = 0;
        let pruned = 0;
        for (const sub of subs) {
            try {
                const res = await sendToSubscription(sub, payload, keys);
                if (res.ok) {
                    sent += 1;
                    keep.push(sub);
                } else if (res.status === 404 || res.status === 410) {
                    pruned += 1;
                } else {
                    failed += 1;
                    keep.push(sub);
                }
            } catch {
                failed += 1;
                keep.push(sub);
            }
        }
        if (pruned > 0) await writeSubs(userId, keep);
        return { sent, failed, pruned };
    };

    app.get('/api/push/status', async (req, res) => {
        try {
            const [keys, subs] = await Promise.all([getVapidKeys(), readSubs(req.user.id)]);
            res.set('Cache-Control', 'private, no-store');
            res.json({
                supported: true,
                configured: true,
                publicKey: keys.publicKey,
                subscribed: subs.length > 0,
                count: subs.length,
            });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read push notification status');
        }
    });

    app.post('/api/push/subscribe', async (req, res) => {
        try {
            const sub = req.body?.subscription;
            if (!isValidSubscription(sub)) {
                return res.status(400).json({ error: 'Invalid push subscription' });
            }
            const clean = {
                endpoint: sub.endpoint,
                keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth },
                createdAt: new Date().toISOString(),
            };
            const existing = await readSubs(req.user.id);
            const next = existing.filter(s => s.endpoint !== clean.endpoint).concat(clean);
            await writeSubs(req.user.id, next);
            res.json({ subscribed: true, count: Math.min(next.length, MAX_SUBS_PER_USER) });
        } catch (err) {
            sendError(res, err, 500, 'Failed to save push subscription');
        }
    });

    app.delete('/api/push/subscribe', async (req, res) => {
        try {
            const endpoint = typeof req.body?.endpoint === 'string' ? req.body.endpoint : '';
            const existing = await readSubs(req.user.id);
            const next = endpoint ? existing.filter(s => s.endpoint !== endpoint) : [];
            await writeSubs(req.user.id, next);
            res.json({ subscribed: next.length > 0, count: next.length });
        } catch (err) {
            sendError(res, err, 500, 'Failed to remove push subscription');
        }
    });

    app.post('/api/push/test', async (req, res) => {
        try {
            const result = await notifyUser(req.user.id, {
                title: 'WanderGrid notifications are active',
                body: 'Flight updates and travel reminders will appear here.',
                url: '/dashboard',
                tag: 'wandergrid-test',
            });
            if (result.sent === 0 && result.failed === 0 && result.pruned === 0) {
                return res.status(404).json({ error: 'No active push subscription for this account' });
            }
            res.json(result);
        } catch (err) {
            sendError(res, err, 500, 'Failed to send test notification');
        }
    });

    return {
        notifyUser,
        __test: { generateVapidKeys, encryptPushPayload, signVapidJwt, isValidSubscription, toBase64Url },
    };
};
