'use strict';

/**
 * Aviation Intelligence Routes (`DATA-01`, `DATA-02`, `DATA-06`, `DATA-08`):
 * - Provider capability registry, policy & quota controls (`/api/aviation/providers`)
 * - Airport METAR weather observations (`/api/aviation/weather/:code`)
 * - Durable flight monitor state & controls (`/api/aviation/monitors`)
 * - Persistent flight event center feed (`/api/aviation/events`)
 */

const {
    PROVIDER_REGISTRY,
    createPolicyEngine,
    evaluateProviderState,
    fetchAirportWeather,
} = require('./aviationProviders.js');
const {
    reconcileMonitorsFromStore,
    runMonitorCycle,
} = require('./flightMonitor.js');
const {
    compareItineraryPatterns,
    findDestinationGateways,
} = require('./aviationPlanning.js');

const AERODATABOX_ENDPOINTS = {
    rapidapi: { baseUrl: 'https://aerodatabox.p.rapidapi.com', authHeader: 'x-rapidapi-key', host: 'aerodatabox.p.rapidapi.com' },
    direct: { baseUrl: 'https://api.aerodatabox.com', authHeader: 'X-Api-Key', host: '' },
};

module.exports = function registerAviationRoutes(app, {
    pool,
    requireAdmin,
    sendError,
    readWorkspaceSettings,
    withTransaction,
    withNextVersion,
    invalidateSecretsCache,
    workspaceSecret,
    memoryAirports,
    policyEngine = createPolicyEngine({ pool }),
    checkCooldownMs = 30_000,
    onEventCreated,
}) {
    let monitorInterval = null;
    const manualCheckTimestamps = new Map();
    const recordManualCheck = (id, nowMs) => {
        if (manualCheckTimestamps.size >= 500) {
            const firstKey = manualCheckTimestamps.keys().next().value;
            if (firstKey !== undefined) manualCheckTimestamps.delete(firstKey);
        }
        manualCheckTimestamps.set(id, nowMs);
    };

    const airportLookup = (code) => {
        const entry = memoryAirports?.get(String(code || '').toUpperCase());
        if (!entry) return null;
        return {
            icao: entry.icao || '',
            airportName: entry.airport_name || '',
            cityName: entry.city_name || '',
        };
    };

    async function getAdbConfig() {
        const key = await workspaceSecret('aeroDataBoxApiKey');
        if (!key) return null;
        const mode = String(await workspaceSecret('aeroDataBoxEndpoint') || process.env.INTEGRATIONS_AERO_DATA_BOX_ENDPOINT || 'rapidapi').toLowerCase();
        const cfg = AERODATABOX_ENDPOINTS[mode] || AERODATABOX_ENDPOINTS.rapidapi;
        return { key, baseUrl: cfg.baseUrl, authHeader: cfg.authHeader, host: cfg.host };
    }

    // 1. Provider Registry & Quotas
    app.get('/api/aviation/providers', async (req, res) => {
        try {
            const settings = await readWorkspaceSettings();
            const providers = await policyEngine.snapshotAll({ settings });
            res.set('Cache-Control', 'private, no-store');
            res.json({ providers });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read aviation providers');
        }
    });

    app.patch('/api/aviation/providers/:id', requireAdmin, async (req, res) => {
        const id = String(req.params.id || '').trim();
        if (!PROVIDER_REGISTRY[id]) {
            return res.status(404).json({ error: `Unknown aviation provider: ${id}` });
        }
        try {
            const body = req.body || {};
            const saved = await withTransaction(async (client) => {
                const current = await readWorkspaceSettings(client);
                const prevPolicy = current.aviationPolicy || {};
                const prevProviders = prevPolicy.providers || {};
                const prevEntry = prevProviders[id] || {};
                const nextEntry = { ...prevEntry };

                if (typeof body.enabled === 'boolean') nextEntry.enabled = body.enabled;
                if (typeof body.priority === 'number' && Number.isFinite(body.priority)) nextEntry.priority = Math.round(body.priority);
                if (body.maxDaily === null || (typeof body.maxDaily === 'number' && body.maxDaily >= 0)) {
                    nextEntry.maxDaily = body.maxDaily === null ? null : Math.round(body.maxDaily);
                }
                if (body.maxMonthly === null || (typeof body.maxMonthly === 'number' && body.maxMonthly >= 0)) {
                    nextEntry.maxMonthly = body.maxMonthly === null ? null : Math.round(body.maxMonthly);
                }

                const nextSettings = {
                    ...current,
                    aviationPolicy: {
                        ...prevPolicy,
                        providers: {
                            ...prevProviders,
                            [id]: nextEntry,
                        },
                    },
                };
                await client.query(
                    `INSERT INTO settings (key, data) VALUES ('workspace', $1) ON CONFLICT (key) DO UPDATE SET data = $1`,
                    [JSON.stringify(nextSettings)]
                );
                return nextSettings;
            });
            invalidateSecretsCache();
            const usage = await policyEngine.getUsage(id);
            const health = policyEngine.healthMap.get(id) || {};
            res.json({ provider: evaluateProviderState(id, { settings: saved, usage, health }) });
        } catch (err) {
            sendError(res, err, 500, 'Failed to update aviation provider policy');
        }
    });

    // 2. Airport Weather (NOAA/NWS Aviation Weather Center METAR)
    app.get('/api/aviation/weather/:code', async (req, res) => {
        const rawCode = String(req.params.code || '').trim().toUpperCase();
        if (!/^[A-Z0-9]{3,4}$/.test(rawCode)) {
            return res.status(400).json({ ok: false, error: 'invalid_airport_code' });
        }
        try {
            const result = await fetchAirportWeather(rawCode, { airportLookup });
            if (!result.ok) {
                const status = result.error === 'invalid_airport' || result.error === 'icao_unknown' ? 404 : 502;
                return res.status(status).json(result);
            }
            res.set('Cache-Control', 'private, max-age=300');
            return res.json(result);
        } catch (err) {
            return sendError(res, err, 500, 'Failed to load airport weather');
        }
    });

    // 3. Durable Flight Monitors
    const userCanAccessMonitor = (row, user) => {
        if (user?.role === 'Admin') return true;
        const refs = Array.isArray(row.subscriber_refs) ? row.subscriber_refs : [];
        return refs.some(r => Array.isArray(r.userIds) && (r.userIds.includes(user?.id) || r.userIds.includes('workspace')));
    };

    app.get('/api/aviation/monitors', async (req, res) => {
        try {
            const { rows } = await pool.query(
                `SELECT instance_id, flight_number, departure_date, origin, destination, status, priority,
                        next_check_at, last_checked_at, last_success_at, attempt_count, last_error, last_provider,
                        paused, subscriber_refs, created_at, updated_at
                 FROM flight_monitors
                 ORDER BY departure_date ASC, priority DESC
                 LIMIT 250`
            );
            const visible = rows.filter(r => userCanAccessMonitor(r, req.user));
            res.json({ monitors: visible });
        } catch (err) {
            sendError(res, err, 500, 'Failed to list flight monitors');
        }
    });

    app.patch('/api/aviation/monitors/:instanceId', async (req, res) => {
        const instanceId = String(req.params.instanceId || '');
        if (!instanceId || instanceId.length > 160) {
            return res.status(400).json({ error: 'Invalid monitor instanceId' });
        }
        try {
            const { rows } = await pool.query('SELECT * FROM flight_monitors WHERE instance_id = $1', [instanceId]);
            if (rows.length === 0) return res.status(404).json({ error: 'Monitor not found' });
            if (!userCanAccessMonitor(rows[0], req.user)) return res.status(403).json({ error: 'Forbidden' });

            const paused = req.body?.paused;
            if (typeof paused !== 'boolean') return res.status(400).json({ error: 'paused must be a boolean' });
            const isoNow = new Date().toISOString();
            const updated = await pool.query(
                `UPDATE flight_monitors SET paused = $1, updated_at = $2 WHERE instance_id = $3 RETURNING *`,
                [paused, isoNow, instanceId]
            );
            res.json({ monitor: updated.rows[0] });
        } catch (err) {
            sendError(res, err, 500, 'Failed to update monitor');
        }
    });

    app.post('/api/aviation/monitors/:instanceId/check', async (req, res) => {
        const instanceId = String(req.params.instanceId || '');
        if (!instanceId || instanceId.length > 160) {
            return res.status(400).json({ error: 'Invalid monitor instanceId' });
        }
        try {
            const { rows } = await pool.query('SELECT * FROM flight_monitors WHERE instance_id = $1', [instanceId]);
            if (rows.length === 0) return res.status(404).json({ error: 'Monitor not found' });
            if (!userCanAccessMonitor(rows[0], req.user)) return res.status(403).json({ error: 'Forbidden' });

            const now = Date.now();
            const prevCheck = manualCheckTimestamps.get(instanceId);
            if (checkCooldownMs > 0 && prevCheck && now - prevCheck < checkCooldownMs) {
                const retryAfterSeconds = Math.max(1, Math.ceil((checkCooldownMs - (now - prevCheck)) / 1000));
                res.set('Retry-After', String(retryAfterSeconds));
                return res.status(429).json({ error: 'Check requested too recently', retryAfterSeconds });
            }
            recordManualCheck(instanceId, now);
            const settings = await readWorkspaceSettings();
            const aerodatabox = await getAdbConfig();
            const aviationstackKey = await workspaceSecret('aviationStackApiKey') || '';
            const stats = await runMonitorCycle({
                pool,
                withTransaction,
                withNextVersion,
                workerId: `manual-${req.user?.id || 'user'}`,
                now,
                policyEngine,
                settings,
                aerodatabox,
                aviationstackKey,
                limit: 1,
                instanceId,
            });
            res.json({ ok: true, stats });
        } catch (err) {
            sendError(res, err, 500, 'Failed to run flight monitor check');
        }
    });

    // 4. Durable Flight Events Feed
    app.get('/api/aviation/events', async (req, res) => {
        try {
            const uid = req.user?.id || '';
            const { rows } = await pool.query(
                `SELECT * FROM flight_events
                 WHERE user_id = $1 OR user_id = 'workspace'
                 ORDER BY created_at DESC
                 LIMIT 200`,
                [uid]
            );
            res.json({ events: rows });
        } catch (err) {
            sendError(res, err, 500, 'Failed to fetch flight events');
        }
    });

    app.post('/api/aviation/events/:id/dismiss', async (req, res) => {
        try {
            const uid = req.user?.id || '';
            const isoNow = new Date().toISOString();
            const { rows } = await pool.query(
                `UPDATE flight_events SET dismissed_at = $1
                 WHERE id = $2 AND (user_id = $3 OR user_id = 'workspace')
                 RETURNING *`,
                [isoNow, req.params.id, uid]
            );
            if (rows.length === 0) return res.status(404).json({ error: 'Event not found' });
            res.json({ event: rows[0] });
        } catch (err) {
            sendError(res, err, 500, 'Failed to dismiss event');
        }
    });

    app.post('/api/aviation/events/read-all', async (req, res) => {
        try {
            const uid = req.user?.id || '';
            const isoNow = new Date().toISOString();
            await pool.query(
                `UPDATE flight_events SET read_at = $1
                 WHERE (user_id = $2 OR user_id = 'workspace') AND read_at IS NULL`,
                [isoNow, uid]
            );
            res.json({ ok: true });
        } catch (err) {
            sendError(res, err, 500, 'Failed to mark events as read');
        }
    });

    // 5. Read-Only Trip Studio Aviation Planning Contracts (`INTEG-03`)
    app.get('/api/aviation/planning/gateways', (req, res) => {
        const lat = Number(req.query.lat);
        const lng = Number(req.query.lng);
        const radiusKm = req.query.radiusKm !== undefined ? Number(req.query.radiusKm) : 180;
        const limit = req.query.limit !== undefined ? Number(req.query.limit) : 5;
        if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
            return res.status(400).json({ error: 'Valid lat and lng query parameters are required' });
        }
        try {
            const gateways = findDestinationGateways({ lat, lng, memoryAirports, radiusKm, limit });
            res.set('Cache-Control', 'private, max-age=300');
            return res.json({ gateways });
        } catch (err) {
            return sendError(res, err, 400, 'Invalid gateway query');
        }
    });

    app.post('/api/aviation/planning/compare', (req, res) => {
        const body = req.body || {};
        try {
            const result = compareItineraryPatterns({
                home: body.home,
                destinations: body.destinations,
                preferences: body.preferences || {},
                memoryAirports,
            });
            res.set('Cache-Control', 'private, no-store');
            return res.json(result);
        } catch (err) {
            return res.status(400).json({ error: err && err.message ? err.message : 'Invalid planning request' });
        }
    });

    const startMonitorLoop = () => {
        if (process.env.NODE_ENV === 'test' || monitorInterval) return;
        const intervalMs = Number(process.env.FLIGHT_MONITOR_INTERVAL_MS || 120_000);
        if (!Number.isFinite(intervalMs) || intervalMs <= 0) return;

        const tick = async () => {
            try {
                const now = Date.now();
                await reconcileMonitorsFromStore(pool, now);
                const settings = await readWorkspaceSettings();
                const aerodatabox = await getAdbConfig();
                const aviationstackKey = await workspaceSecret('aviationStackApiKey') || '';
                await runMonitorCycle({
                    pool,
                    withTransaction,
                    withNextVersion,
                    workerId: `bg-${process.pid}`,
                    now,
                    policyEngine,
                    settings,
                    aerodatabox,
                    aviationstackKey,
                    limit: 5,
                    onEventCreated,
                });
            } catch (err) {
                console.warn('[AVIATION_MONITOR] Sweep skipped:', err && err.message ? err.message : err);
            }
        };

        monitorInterval = setInterval(() => { void tick(); }, intervalMs);
        if (monitorInterval.unref) monitorInterval.unref();
    };

    const stopMonitorLoop = () => {
        if (monitorInterval) {
            clearInterval(monitorInterval);
            monitorInterval = null;
        }
    };

    return { policyEngine, startMonitorLoop, stopMonitorLoop };
};
