'use strict';
/**
 * Hike, Bike, Run (D-09, D-10): activities from the Strava API. Each member connects their own Strava account (OAuth)
 * and picks a day to sync from; WanderGrid then adds every activity from that day on that it does not have yet, and
 * after that only new ones. Activities from the Strava export use the same id (strava-<id>), so nothing is added
 * twice; one that is the same workout as an activity from another source (Apple Health, a file) is merged into it
 * instead of added (D-12, activityMatch.js). New activities arrive by Strava's webhook when the instance is reachable from the internet and an admin
 * turned real-time updates on, else by polling every STRAVA_POLL_MINUTES (default 15).
 *
 * The workspace's Strava app (client id and secret, Settings > Integrations) is the admin's own app from
 * strava.com/settings/api. A member's tokens are kept in the settings table under `strava_link:<userId>` and never
 * leave the server: not to the browser and not into backups (only the `workspace` settings row is backed up).
 *
 * Request budget (Strava's default read limits are 100 per 15 minutes and 1,000 a day for the whole app): a poll is
 * one list request per member, plus one request per new activity with a route (its full-detail route) and a token
 * refresh every six hours. The sync reads Strava's rate-limit headers and pauses until the window resets when they
 * are nearly used, so a long backfill finishes over several runs instead of failing.
 */
const crypto = require('crypto');
const {
    stravaActivityId, toStoredActivity, hasRoute, syncFromError, listAfter, pauseUntil,
} = require('./stravaActivity');
const { findMatch, mergeDuplicate, knownIds } = require('./activityMatch');

const STRAVA = 'https://www.strava.com';
const SCOPE = 'read,activity:read_all';
const LINK_PREFIX = 'strava_link:';
const APP_KEY = 'strava_app';
const STANDALONE_RESULTS = {
    connected: { title: 'Strava connected', body: 'Your Strava account is linked and syncing has started. Close this window (or tap Done) to return to WanderGrid.' },
    denied: { title: 'Connection cancelled', body: 'Strava access was not granted. Close this window to return to WanderGrid.' },
    scope: { title: 'Permission missing', body: 'Strava needs activity read permission to sync workouts. Close this window and try again in WanderGrid.' },
    taken: { title: 'Account already linked', body: 'This Strava account is already connected to another member. Close this window to return to WanderGrid.' },
    expired: { title: 'Link expired', body: 'This Strava sign-in link expired. Close this window and start again from WanderGrid.' },
    error: { title: 'Could not connect Strava', body: 'Something went wrong while connecting Strava. Close this window and try again from WanderGrid.' },
};

const renderStandaloneResult = (result) => {
    const key = Object.prototype.hasOwnProperty.call(STANDALONE_RESULTS, result) ? result : 'error';
    const { title, body } = STANDALONE_RESULTS[key];
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
  <title>${title} · WanderGrid</title>
  <style>
    :root { color-scheme: light dark; --bg: #EBE8E1; --card: #F6F4EF; --ink: #181A1A; --muted: #676A66; --btn: #181A1A; --btn-ink: #FFFFFF; }
    @media (prefers-color-scheme: dark) {
      :root { --bg: #111412; --card: #1C201E; --ink: #F1EEE8; --muted: #A3A6A0; --btn: #F1EEE8; --btn-ink: #17191A; }
    }
    body { margin: 0; min-height: 100dvh; display: flex; align-items: center; justify-content: center; padding: 24px; box-sizing: border-box; background: var(--bg); color: var(--ink); font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", system-ui, sans-serif; }
    main { width: 100%; max-width: 400px; background: var(--card); border-radius: 24px; padding: 28px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.12); text-align: center; }
    h1 { margin: 0 0 10px; font-size: 22px; font-weight: 600; letter-spacing: -0.02em; }
    p { margin: 0 0 22px; font-size: 15px; line-height: 1.5; color: var(--muted); }
    a { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 20px; border-radius: 999px; background: var(--btn); color: var(--btn-ink); font-size: 14px; font-weight: 500; text-decoration: none; }
  </style>
</head>
<body>
  <main>
    <h1>${title}</h1>
    <p>${body}</p>
    <a href="/activities?strava=${key}">Open WanderGrid</a>
  </main>
</body>
</html>`;
};

const STATE_TTL_MS = 10 * 60000;
const PER_PAGE = 100;
const MAX_PAGES = 30;
/** Detailed activities fetched in one run at most; the rest come in the next run. */
const MAX_DETAILS_PER_RUN = 60;
const TICK_MS = 5 * 60000;
const WEBHOOK_POLL_MINUTES = 6 * 60;

class StravaError extends Error {
    constructor(message, status = 0) { super(message); this.name = 'StravaError'; this.status = status; }
}
class PausedError extends StravaError {
    constructor(until) { super('Paused for Strava\'s request limit'); this.until = until; }
}

module.exports = function registerStravaRoutes(app, {
    pool, store, requireAdmin, sendError, HttpError, BoundedMap, readWorkspaceSettings, workspaceSecret, EXTERNAL_FETCH_TIMEOUT_MS = 10000,
    // Moves turned off for the workspace (WG-01): no polling, webhook events acknowledged and dropped.
    movesEnabled = async () => true,
}) {
    const pollMinutes = () => Math.max(5, Number.parseInt(process.env.STRAVA_POLL_MINUTES || '15', 10) || 15);
    let pausedUntil = 0;
    const running = new Map(); // userId -> { again: boolean }
    const states = new BoundedMap(200);

    /* ------------------------------------------------------------ storage ------------------------------------------------------------ */

    const readRow = async (key, client = pool) => {
        const { rows } = await client.query('SELECT data FROM settings WHERE key = $1', [key]);
        return rows[0]?.data || null;
    };
    const writeRow = (key, data, client = pool) =>
        client.query('INSERT INTO settings (key, data) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET data = $2', [key, JSON.stringify(data)]);
    const deleteRow = (key) => pool.query('DELETE FROM settings WHERE key = $1', [key]);

    const readLink = (userId) => readRow(LINK_PREFIX + userId);
    /** Merges changes into the stored link (re-read first, so a sync and a member's edit don't undo each other). */
    const updateLink = async (userId, changes) => {
        const current = await readLink(userId);
        if (!current) return null;
        const next = { ...current, ...changes };
        await writeRow(LINK_PREFIX + userId, next);
        return next;
    };
    const allLinks = async () => {
        const { rows } = await pool.query('SELECT key, data FROM settings WHERE key LIKE $1', [`${LINK_PREFIX}%`]);
        return rows.map(r => r.data).filter(l => l && l.userId);
    };
    const readApp = async () => (await readRow(APP_KEY)) || {};

    /** The workspace's Strava app: client id (settings or INTEGRATIONS_STRAVA_CLIENT_ID) and secret. */
    const appCredentials = async () => {
        const settings = await readWorkspaceSettings();
        const clientId = String(settings.stravaClientId || process.env.INTEGRATIONS_STRAVA_CLIENT_ID || '').trim();
        const clientSecret = await workspaceSecret('stravaClientSecret');
        return /^\d{1,12}$/.test(clientId) && clientSecret ? { clientId, clientSecret } : null;
    };

    /** This instance's address as the browser (and Strava) reach it: PUBLIC_URL, else the request's own. */
    const baseUrl = (req) => {
        const proto = String(req.get('x-forwarded-proto') || req.protocol).split(',')[0].trim();
        return (process.env.PUBLIC_URL || `${proto}://${req.get('host') || 'localhost'}`).replace(/\/+$/, '');
    };

    /* ------------------------------------------------------------ Strava API ------------------------------------------------------------ */

    const stravaFetch = async (method, path, { token, form, query } = {}) => {
        if (pausedUntil > Date.now()) throw new PausedError(pausedUntil);
        const url = new URL(path, STRAVA);
        for (const [k, v] of Object.entries(query || {})) if (v !== undefined) url.searchParams.set(k, String(v));
        const headers = { Accept: 'application/json' };
        if (token) headers.Authorization = `Bearer ${token}`;
        let body;
        if (form) { body = new URLSearchParams(form).toString(); headers['Content-Type'] = 'application/x-www-form-urlencoded'; }
        let res;
        try {
            res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(EXTERNAL_FETCH_TIMEOUT_MS) });
        } catch (err) {
            throw new StravaError(`Strava could not be reached (${err.name === 'TimeoutError' ? 'timed out' : 'network error'})`);
        }
        const until = pauseUntil(res.headers, res.status);
        if (until) pausedUntil = Math.max(pausedUntil, until);
        if (res.status === 429) throw new PausedError(pausedUntil);
        const text = await res.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch { json = null; }
        if (!res.ok) {
            const errors = json && Array.isArray(json.errors) ? json.errors.map(e => [e.resource, e.field, e.code].filter(Boolean).join(' ')).filter(Boolean) : [];
            // An app Strava has made inactive (since July 2025 Standard API access needs a Strava subscription on the
            // app owner's account) answers every data request with 403 "Application Status Inactive".
            if (res.status === 403 && errors.some(e => /^Application Status Inactive$/i.test(e))) {
                throw new StravaError('Strava says this API app is inactive. Strava now requires a Strava subscription on the account that owns the app; check its status on strava.com/settings/api.', res.status);
            }
            const detail = [json?.message, errors.join('; ')].filter(Boolean).join(': ');
            throw new StravaError(`Strava answered ${res.status}${detail ? `: ${String(detail).slice(0, 200)}` : ''}`, res.status);
        }
        return json;
    };

    /** A link with a valid access token, refreshed (and saved) when it expires within two minutes. */
    const withFreshToken = async (link, creds) => {
        if (link.accessToken && Number(link.expiresAt) * 1000 > Date.now() + 120000) return link;
        let t;
        try {
            t = await stravaFetch('POST', '/oauth/token', { form: { client_id: creds.clientId, client_secret: creds.clientSecret, grant_type: 'refresh_token', refresh_token: link.refreshToken } });
        } catch (err) {
            if (err.status === 400 || err.status === 401) {
                await updateLink(link.userId, { revoked: true, lastError: 'Strava no longer gives WanderGrid access. Connect again.' });
                throw new StravaError('Strava access was removed', err.status);
            }
            throw err;
        }
        return (await updateLink(link.userId, { accessToken: t.access_token, refreshToken: t.refresh_token || link.refreshToken, expiresAt: t.expires_at })) || link;
    };

    /* ------------------------------------------------------------ sync ------------------------------------------------------------ */

    const existingIds = async (ids) => {
        if (ids.length === 0) return new Set();
        const params = ids.map((_, i) => `$${i + 1}`).join(', ');
        const { rows } = await pool.query(`SELECT id FROM activities WHERE id IN (${params})`, ids);
        return new Set(rows.map(r => r.id));
    };

    /** Saves new activities as the member's own. One that can't be saved (taken meanwhile) doesn't stop the rest. */
    const saveActivities = async (userId, list) => {
        if (list.length === 0) return 0;
        const user = { id: userId, role: 'Member' };
        try {
            await store.withTransaction(client => store.guardedBulkUpsert(client, 'activities', list, user));
            return list.length;
        } catch {
            let saved = 0;
            for (const a of list) {
                try { await store.withTransaction(client => store.guardedBulkUpsert(client, 'activities', [a], user)); saved++; } catch { /* skipped */ }
            }
            return saved;
        }
    };

    const DAY_MS = 864e5;
    /**
     * The member's stored activities that start between two times, without tracks or streams: what a new Strava
     * activity is matched against (D-12). Start times are stored as UTC ISO strings, so they compare as text.
     */
    const ownActivitiesBetween = async (userId, fromMs, toMs) => {
        if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return [];
        const { rows } = await pool.query(
            `SELECT id, data->>'sport' AS sport, data->>'startTime' AS "startTime", data->'elapsedTimeS' AS "elapsedTimeS",
                    data->'movingTimeS' AS "movingTimeS", data->'distanceM' AS "distanceM", data->'alsoFrom' AS "alsoFrom"
             FROM activities WHERE data->>'ownerId' = $1 AND data->>'startTime' >= $2 AND data->>'startTime' <= $3`,
            [userId, new Date(fromMs - DAY_MS).toISOString(), new Date(toMs + DAY_MS).toISOString()]);
        return rows.map(r => ({ ...r, elapsedTimeS: Number(r.elapsedTimeS) || undefined, movingTimeS: Number(r.movingTimeS) || undefined, distanceM: Number(r.distanceM) || undefined, alsoFrom: Array.isArray(r.alsoFrom) ? r.alsoFrom : undefined }));
    };

    /** Merges Strava activities into the stored activities they duplicate. Returns how many stored activities changed. */
    const applyMerges = async (userId, merges) => {
        let changed = 0;
        for (const { storedId, incoming } of merges) {
            try {
                const { rows } = await pool.query('SELECT data FROM activities WHERE id = $1', [storedId]);
                const current = rows[0]?.data;
                if (!current || current.ownerId !== userId) continue;
                const next = mergeDuplicate(current, incoming);
                if (!next) continue;
                delete next.version;
                await store.withTransaction(client => store.guardedBulkUpsert(client, 'activities', [next], { id: userId, role: 'Member' }));
                changed++;
            } catch (err) {
                console.error('[STRAVA] Merge failed:', err.message);
            }
        }
        return changed;
    };

    /** Lists the member's activities since their cursor and adds the ones WanderGrid doesn't have. */
    const runSync = async (userId) => {
        const creds = await appCredentials();
        let link = await readLink(userId);
        if (!link || link.revoked) return;
        if (!creds) { await updateLink(userId, { lastError: 'The Strava app is not set up (Settings > Integrations).' }); return; }
        const report = { added: 0, alreadyThere: 0, at: new Date().toISOString() };
        const changes = { lastPollAt: report.at };
        try {
            link = await withFreshToken(link, creds);
            const after = listAfter(link.syncFrom, link.cursor);
            const listed = [];
            for (let page = 1; page <= MAX_PAGES; page++) {
                const batch = await stravaFetch('GET', '/api/v3/athlete/activities', { token: link.accessToken, query: { after, page, per_page: PER_PAGE } });
                if (!Array.isArray(batch)) break;
                listed.push(...batch);
                if (batch.length < PER_PAGE) break;
            }
            listed.sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)));
            const known = await existingIds(listed.map(a => stravaActivityId(a.id)));
            const starts = listed.map(a => Date.parse(a.start_date)).filter(Number.isFinite);
            const candidates = starts.length ? await ownActivitiesBetween(userId, Math.min(...starts), Math.max(...starts)) : [];
            const fresh = [];
            const merges = [];
            let processedUntil = null;
            let details = 0;
            let stopped = null;
            for (const summary of listed) {
                const startS = Math.floor(Date.parse(summary.start_date) / 1000);
                if (known.has(stravaActivityId(summary.id))) { report.alreadyThere++; processedUntil = startS; continue; }
                try {
                    // The same workout from another source (D-12): merged into it, never added a second time.
                    let match;
                    try { match = findMatch(toStoredActivity(summary), candidates); } catch { match = undefined; }
                    if (match && knownIds(match).includes(stravaActivityId(summary.id))) { report.alreadyThere++; processedUntil = startS; continue; }
                    let full = summary;
                    if (hasRoute(summary)) {
                        if (details >= MAX_DETAILS_PER_RUN) { stopped = 'more next time'; break; }
                        full = await stravaFetch('GET', `/api/v3/activities/${encodeURIComponent(summary.id)}`, { token: link.accessToken });
                        details++;
                    }
                    const act = toStoredActivity(full);
                    if (match) {
                        merges.push({ storedId: match.id, incoming: act });
                        match.alsoFrom = [...(match.alsoFrom || []), { id: act.id }];
                        report.matched = (report.matched || 0) + 1;
                    } else fresh.push(act);
                    processedUntil = startS;
                } catch (err) {
                    if (err instanceof PausedError) { stopped = err; break; }
                    if (err instanceof StravaError && err.status !== 404) { stopped = err; break; }
                    processedUntil = startS; // A deleted or unreadable activity is skipped, not retried forever.
                }
            }
            report.added = await saveActivities(userId, fresh);
            await applyMerges(userId, merges);
            if (Number.isFinite(processedUntil)) changes.cursor = Math.max(Number(link.cursor) || 0, processedUntil);
            changes.lastResult = report;
            if (stopped instanceof Error) throw stopped;
            changes.lastSyncAt = report.at;
            changes.lastError = null;
            changes.pendingMore = stopped === 'more next time';
        } catch (err) {
            changes.lastError = err instanceof PausedError
                ? `Paused for Strava's request limit until ${new Date(err.until).toISOString().slice(11, 16)} UTC; it continues then.`
                : (err.message || 'The sync failed').slice(0, 300);
            changes.pendingMore = err instanceof PausedError;
        }
        await updateLink(userId, changes);
    };

    /** Runs a member's sync unless one is running; a request meanwhile runs once more after it. */
    const syncUser = (userId) => {
        const state = running.get(userId);
        if (state) { state.again = true; return state.promise; }
        const entry = { again: false, promise: null };
        entry.promise = (async () => {
            try {
                do { entry.again = false; await runSync(userId); } while (entry.again);
            } catch (err) {
                console.error('[STRAVA] Sync failed:', err.message);
            } finally {
                running.delete(userId);
            }
        })();
        running.set(userId, entry);
        return entry.promise;
    };

    /* ------------------------------------------------------------ webhook events ------------------------------------------------------------ */

    /** A new activity announced by the webhook: one request for it, unless it's already here or before the sync-from day. */
    const addOne = async (link, activityId) => {
        const id = stravaActivityId(activityId);
        if ((await existingIds([id])).has(id)) return;
        const creds = await appCredentials();
        if (!creds) return;
        const fresh = await withFreshToken(link, creds);
        const full = await stravaFetch('GET', `/api/v3/activities/${encodeURIComponent(activityId)}`, { token: fresh.accessToken });
        const act = toStoredActivity(full);
        if (act.startTime.slice(0, 10) < link.syncFrom) return;
        const start = Date.parse(act.startTime);
        const match = findMatch(act, await ownActivitiesBetween(link.userId, start, start));
        if (match) {
            if (knownIds(match).includes(act.id)) return;
            await applyMerges(link.userId, [{ storedId: match.id, incoming: act }]);
            await updateLink(link.userId, { lastSyncAt: new Date().toISOString(), lastError: null, lastResult: { added: 0, alreadyThere: 0, matched: 1, at: new Date().toISOString() } });
            return;
        }
        const added = await saveActivities(link.userId, [act]);
        await updateLink(link.userId, { lastSyncAt: new Date().toISOString(), lastError: null, lastResult: { added, alreadyThere: 0, at: new Date().toISOString() } });
    };

    /** A title or sport changed on Strava: the stored copy follows, with no request to Strava. */
    const applyUpdate = async (link, activityId, updates) => {
        const id = stravaActivityId(activityId);
        const { rows } = await pool.query('SELECT data FROM activities WHERE id = $1', [id]);
        const current = rows[0]?.data;
        if (!current || current.ownerId !== link.userId) return;
        const next = { ...current };
        if (typeof updates?.title === 'string' && updates.title.trim()) next.name = updates.title.trim().slice(0, 500);
        if (typeof updates?.type === 'string' && updates.type.trim()) next.sport = toStoredActivity({ id: activityId, start_date: current.startTime, sport_type: updates.type }).sport;
        if (next.name === current.name && next.sport === current.sport) return;
        delete next.version;
        await store.withTransaction(client => store.guardedBulkUpsert(client, 'activities', [next], { id: link.userId, role: 'Member' }));
    };

    /** Deleted on Strava: removed here too if the sync added it, after Strava confirms it is gone (events are unsigned). */
    const applyDelete = async (link, activityId) => {
        const id = stravaActivityId(activityId);
        const { rows } = await pool.query('SELECT data FROM activities WHERE id = $1', [id]);
        const current = rows[0]?.data;
        if (!current || current.ownerId !== link.userId || current.source !== 'strava') return;
        const creds = await appCredentials();
        if (!creds) return;
        const fresh = await withFreshToken(link, creds);
        try {
            await stravaFetch('GET', `/api/v3/activities/${encodeURIComponent(activityId)}`, { token: fresh.accessToken });
            return; // Still there: not deleted.
        } catch (err) {
            if (err.status !== 404) return;
        }
        await store.withTransaction(client => store.guardedDelete(client, 'activities', id, { id: link.userId, role: 'Member' }));
    };

    const handleEvent = async (event) => {
        const links = await allLinks();
        const link = links.find(l => String(l.athleteId) === String(event.owner_id) && !l.revoked);
        if (!link) return;
        if (event.object_type === 'athlete') {
            // "Revoke access" on strava.com. The event is unsigned, so a refresh that Strava refuses confirms it.
            if (String(event.updates?.authorized) === 'false') {
                const creds = await appCredentials();
                if (creds) await withFreshToken({ ...link, expiresAt: 0 }, creds).catch(() => undefined);
            }
            return;
        }
        if (event.object_type !== 'activity' || !/^\d+$/.test(String(event.object_id))) return;
        if (event.aspect_type === 'create') await addOne(link, String(event.object_id));
        else if (event.aspect_type === 'update') await applyUpdate(link, String(event.object_id), event.updates);
        else if (event.aspect_type === 'delete') await applyDelete(link, String(event.object_id));
    };

    /* ------------------------------------------------------------ polling ------------------------------------------------------------ */

    let timer = null;
    let stopped = false;
    const tick = async () => {
        if (stopped || pausedUntil > Date.now()) return;
        try {
            if (!(await appCredentials()) || !(await movesEnabled())) return;
            const realtime = Boolean((await readApp()).subscriptionId);
            const every = (realtime ? WEBHOOK_POLL_MINUTES : pollMinutes()) * 60000;
            for (const link of await allLinks()) {
                if (link.revoked) continue;
                const last = Date.parse(link.lastPollAt || '') || 0;
                // A backfill paused by the rate limit carries on as soon as the window resets.
                if (link.pendingMore || Date.now() - last >= every - 30000) await syncUser(link.userId);
            }
        } catch (err) {
            console.error('[STRAVA] Poll failed:', err.message);
        }
    };
    const startPolling = () => {
        if (timer || stopped) return;
        timer = setInterval(() => void tick(), Math.min(TICK_MS, pollMinutes() * 60000));
        if (timer.unref) timer.unref();
    };
    const stopPolling = () => { stopped = true; if (timer) clearInterval(timer); timer = null; };

    /* ------------------------------------------------------------ routes ------------------------------------------------------------ */

    const publicStatus = (link, creds, appRow) => ({
        available: Boolean(creds),
        connected: Boolean(link && !link.revoked),
        revoked: Boolean(link?.revoked),
        athleteName: link?.athleteName || null,
        syncFrom: link?.syncFrom || null,
        lastSyncAt: link?.lastSyncAt || null,
        lastResult: link?.lastResult || null,
        lastError: link?.lastError || null,
        syncing: Boolean(link && running.has(link.userId)),
        pendingMore: Boolean(link?.pendingMore),
        realtime: Boolean(appRow?.subscriptionId),
        pollMinutes: appRow?.subscriptionId ? WEBHOOK_POLL_MINUTES : pollMinutes(),
    });

    app.get('/api/strava/status', async (req, res) => {
        try {
            const [link, creds, appRow] = await Promise.all([readLink(req.user.id), appCredentials(), readApp()]);
            res.set('Cache-Control', 'private, no-store');
            res.json(publicStatus(link, creds, appRow));
        } catch (err) {
            sendError(res, err, 500, 'Failed to read the Strava connection');
        }
    });

    // Starts connecting: returns Strava's authorization page, bound to this member by a one-time state.
    app.post('/api/strava/connect', async (req, res) => {
        try {
            const syncFrom = req.body?.syncFrom;
            const problem = syncFromError(syncFrom);
            if (problem) return res.status(400).json({ error: problem });
            const creds = await appCredentials();
            if (!creds) return res.status(409).json({ error: 'An admin needs to add the Strava app in Settings > Integrations first.' });
            const standalone = req.body?.standalone === true;
            const state = crypto.randomBytes(24).toString('hex');
            const redirectUri = `${baseUrl(req)}/api/strava/callback`;
            states.set(state, { userId: req.user.id, syncFrom, redirectUri, standalone, expires: Date.now() + STATE_TTL_MS });
            const url = new URL('/oauth/authorize', STRAVA);
            url.search = new URLSearchParams({ client_id: creds.clientId, response_type: 'code', redirect_uri: redirectUri, approval_prompt: 'auto', scope: SCOPE, state }).toString();
            res.json({ url: url.toString() });
        } catch (err) {
            sendError(res, err, 500, 'Failed to start connecting Strava');
        }
    });

    // Strava sends the browser back here (no session token: the one-time state names the member).
    app.get('/api/strava/callback', async (req, res) => {
        const state = typeof req.query.state === 'string' ? req.query.state : '';
        const pending = state ? states.get(state) : null;
        if (state) states.delete(state);
        const isStandalone = Boolean(pending?.standalone);
        const back = (result) => isStandalone
            ? res.status(200).set('Cache-Control', 'no-store').type('html').send(renderStandaloneResult(result))
            : res.redirect(303, `/activities?strava=${result}`);
        if (!pending || pending.expires < Date.now()) return back('expired');
        if (req.query.error) return back('denied');
        const scope = String(req.query.scope || '');
        if (!/activity:read(_all)?/.test(scope)) return back('scope');
        const code = typeof req.query.code === 'string' ? req.query.code : '';
        if (!code) return back('error');
        try {
            const creds = await appCredentials();
            if (!creds) return back('error');
            const t = await stravaFetch('POST', '/oauth/token', { form: { client_id: creds.clientId, client_secret: creds.clientSecret, code, grant_type: 'authorization_code' } });
            const athleteId = t?.athlete?.id;
            if (!t?.access_token || !t?.refresh_token || !athleteId) return back('error');
            // One Strava account feeds one member: two would race to own the same activities.
            const taken = (await allLinks()).some(l => String(l.athleteId) === String(athleteId) && l.userId !== pending.userId && !l.revoked);
            if (taken) return back('taken');
            const previous = await readLink(pending.userId);
            const sameAthlete = previous && String(previous.athleteId) === String(athleteId);
            await writeRow(LINK_PREFIX + pending.userId, {
                userId: pending.userId,
                athleteId: String(athleteId),
                athleteName: [t.athlete.firstname, t.athlete.lastname].filter(Boolean).join(' ').slice(0, 120) || null,
                scope: scope.slice(0, 200),
                accessToken: t.access_token,
                refreshToken: t.refresh_token,
                expiresAt: t.expires_at,
                syncFrom: pending.syncFrom,
                // Reconnecting the same account with the same day keeps its place; anything else starts from the day.
                cursor: sameAthlete && previous.syncFrom === pending.syncFrom ? previous.cursor ?? null : null,
                connectedAt: new Date().toISOString(),
                lastSyncAt: null, lastPollAt: null, lastResult: null, lastError: null, pendingMore: false, revoked: false,
            });
            void syncUser(pending.userId);
            back('connected');
        } catch (err) {
            console.error('[STRAVA] Connecting failed:', err.message);
            back('error');
        }
    });

    // Changes the day to sync from: the next sync goes through everything since then again (adding only what's missing).
    app.patch('/api/strava/connection', async (req, res) => {
        try {
            const problem = syncFromError(req.body?.syncFrom);
            if (problem) return res.status(400).json({ error: problem });
            const link = await updateLink(req.user.id, { syncFrom: req.body.syncFrom, cursor: null, pendingMore: false });
            if (!link) return res.status(404).json({ error: 'Strava is not connected' });
            void syncUser(req.user.id);
            res.json(publicStatus(link, await appCredentials(), await readApp()));
        } catch (err) {
            sendError(res, err, 500, 'Failed to change the Strava sync');
        }
    });

    app.post('/api/strava/sync', async (req, res) => {
        try {
            const link = await readLink(req.user.id);
            if (!link || link.revoked) return res.status(404).json({ error: 'Strava is not connected' });
            void syncUser(req.user.id);
            res.status(202).json({ started: true });
        } catch (err) {
            sendError(res, err, 500, 'Failed to start the Strava sync');
        }
    });

    // Disconnects: Strava is told to drop the access, the tokens are deleted, and activities already here stay.
    app.delete('/api/strava/connection', async (req, res) => {
        try {
            const link = await readLink(req.user.id);
            if (link?.accessToken && !link.revoked) {
                await stravaFetch('POST', '/oauth/deauthorize', { form: { access_token: link.accessToken } }).catch(() => undefined);
            }
            await deleteRow(LINK_PREFIX + req.user.id);
            res.json({ success: true });
        } catch (err) {
            sendError(res, err, 500, 'Failed to disconnect Strava');
        }
    });

    // --- Real-time updates (admins): Strava's webhook subscription for the workspace's app ---

    app.get('/api/strava/app', requireAdmin, async (req, res) => {
        try {
            const [creds, appRow] = await Promise.all([appCredentials(), readApp()]);
            const base = baseUrl(req);
            res.set('Cache-Control', 'private, no-store');
            res.json({
                configured: Boolean(creds),
                callbackDomain: new URL(base).hostname,
                webhookUrl: `${base}/api/strava/webhook`,
                realtime: Boolean(appRow.subscriptionId),
                subscribedUrl: appRow.callbackUrl || null,
                pollMinutes: pollMinutes(),
            });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read the Strava app');
        }
    });

    app.post('/api/strava/app/webhook', requireAdmin, async (req, res) => {
        try {
            const creds = await appCredentials();
            if (!creds) return res.status(409).json({ error: 'Add the Strava app first.' });
            const callbackUrl = `${baseUrl(req)}/api/strava/webhook`;
            if (!/^https:\/\//.test(callbackUrl)) return res.status(400).json({ error: 'Strava only calls https addresses reachable from the internet. Open WanderGrid through its public https address (or set PUBLIC_URL) and try again.' });
            const verifyToken = crypto.randomBytes(16).toString('hex');
            // Saved first: Strava checks the address (GET with the verify token) before it answers.
            await writeRow(APP_KEY, { ...(await readApp()), verifyToken, pendingUrl: callbackUrl });
            let sub;
            try {
                sub = await stravaFetch('POST', '/api/v3/push_subscriptions', { form: { client_id: creds.clientId, client_secret: creds.clientSecret, callback_url: callbackUrl, verify_token: verifyToken } });
            } catch (err) {
                const exists = /already exists/i.test(err.message);
                return res.status(502).json({ error: exists
                    ? 'Strava already has a real-time subscription for this app (perhaps from another address). Remove it on Strava, or turn it off here first.'
                    : `Strava could not reach ${callbackUrl}. It must be public over https. (${err.message})` });
            }
            await writeRow(APP_KEY, { ...(await readApp()), subscriptionId: String(sub?.id || ''), callbackUrl, pendingUrl: null });
            res.json({ realtime: true, subscribedUrl: callbackUrl });
        } catch (err) {
            sendError(res, err, 500, 'Failed to turn on real-time updates');
        }
    });

    app.delete('/api/strava/app/webhook', requireAdmin, async (req, res) => {
        try {
            const appRow = await readApp();
            const creds = await appCredentials();
            if (appRow.subscriptionId && creds) {
                await stravaFetch('DELETE', `/api/v3/push_subscriptions/${encodeURIComponent(appRow.subscriptionId)}`, { query: { client_id: creds.clientId, client_secret: creds.clientSecret } })
                    .catch(err => { if (err.status !== 404) throw err; });
            }
            await writeRow(APP_KEY, { verifyToken: null, subscriptionId: null, callbackUrl: null, pendingUrl: null });
            res.json({ realtime: false });
        } catch (err) {
            sendError(res, err, 502, 'Strava did not remove the subscription. Try again.');
        }
    });

    // Strava's checks and events (public: Strava sends no session). The check echoes the challenge only for our
    // verify token; events must name our subscription and are acted on after the reply (Strava wants it within 2 s).
    app.get('/api/strava/webhook', async (req, res) => {
        try {
            const appRow = await readApp();
            const token = String(req.query['hub.verify_token'] || '');
            const ok = req.query['hub.mode'] === 'subscribe' && appRow.verifyToken && token.length === appRow.verifyToken.length
                && crypto.timingSafeEqual(Buffer.from(token), Buffer.from(appRow.verifyToken));
            if (!ok) return res.status(403).json({ error: 'Forbidden' });
            res.json({ 'hub.challenge': String(req.query['hub.challenge'] || '') });
        } catch (err) {
            sendError(res, err, 500, 'Webhook check failed');
        }
    });

    app.post('/api/strava/webhook', async (req, res) => {
        try {
            const appRow = await readApp();
            const event = req.body || {};
            if (!appRow.subscriptionId || String(event.subscription_id) !== String(appRow.subscriptionId)) return res.status(403).json({ error: 'Unknown subscription' });
            res.status(200).json({ ok: true });
            if (!(await movesEnabled())) return;
            handleEvent(event).catch(err => console.error('[STRAVA] Webhook event failed:', err.message));
        } catch (err) {
            if (!res.headersSent) sendError(res, err, 500, 'Webhook event failed');
        }
    });

    return { startPolling, stopPolling, syncUser, handleEvent, __test: { tick, resetPause: () => { pausedUntil = 0; }, running } };
};

module.exports.StravaError = StravaError;
