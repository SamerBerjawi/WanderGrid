'use strict';

/**
 * Aviation Provider Capability Registry, Policy Governor & Open Adapters (DATA-01, DATA-02).
 *
 * Centralizes provider licensing, capability declarations, rate/quota governance, adapter health
 * states, and real open/keyless data adapters (Aviation Weather Center METAR, US DOT BTS
 * On-Time Reporting Carrier CSV partitions) while strictly governing legacy/paid integrations.
 */

class BoundedLruMap extends Map {
    constructor(max = 200) {
        super();
        this.max = max;
    }
    set(k, v) {
        if (this.has(k)) this.delete(k);
        else if (this.size >= this.max) this.delete(this.keys().next().value);
        return super.set(k, v);
    }
}

const DEFAULT_WEATHER_CACHE_TTL_MS = 15 * 60 * 1000;
const weatherCache = new BoundedLruMap(200);

const VALID_STATES = new Set(['unconfigured', 'available', 'degraded', 'exhausted', 'blocked', 'disabled']);

/**
 * Authoritative registry of local reference, open/keyless, configured commercial,
 * optional paid, and legacy-governed aviation sources.
 */
const PROVIDER_REGISTRY = Object.freeze({
    ourairports: {
        id: 'ourairports',
        name: 'OurAirports Reference',
        tier: 'local',
        isPaid: false,
        defaultEnabled: true,
        authMethod: 'none',
        capabilities: ['airport_reference', 'runways', 'coordinates'],
        coverage: 'Global static airports, runways, timezones, ISO countries',
        license: 'Public Domain (CC0)',
        cacheTtlMs: 7 * 86400_000,
        rateLimit: { minIntervalMs: 0, maxDaily: null, maxMonthly: null },
        costUnitsPerCall: 0,
        attribution: 'OurAirports',
        restrictions: {
            allowPersistence: true,
            allowExport: true,
            allowSharing: true,
            allowClaimsUse: true,
            allowAutomatedBackground: true,
        },
        docsUrl: 'https://ourairports.com/data/',
    },
    openflights: {
        id: 'openflights',
        name: 'OpenFlights Airlines',
        tier: 'local',
        isPaid: false,
        defaultEnabled: true,
        authMethod: 'none',
        capabilities: ['carrier_reference', 'iata_icao_alias'],
        coverage: 'Global historical & commercial airline identifiers',
        license: 'ODbL 1.0',
        cacheTtlMs: 7 * 86400_000,
        rateLimit: { minIntervalMs: 0, maxDaily: null, maxMonthly: null },
        costUnitsPerCall: 0,
        attribution: 'OpenFlights',
        restrictions: {
            allowPersistence: true,
            allowExport: true,
            allowSharing: true,
            allowClaimsUse: true,
            allowAutomatedBackground: true,
        },
        docsUrl: 'https://openflights.org/data.php',
    },
    faa_registry: {
        id: 'faa_registry',
        name: 'FAA Aircraft Registry Reference',
        tier: 'open',
        isPaid: false,
        defaultEnabled: true,
        authMethod: 'none',
        capabilities: ['airframe_reference'],
        coverage: 'United States civil N-number registrations (excludes private owner addresses)',
        license: 'US Government Public Domain',
        cacheTtlMs: 30 * 86400_000,
        rateLimit: { minIntervalMs: 0, maxDaily: null, maxMonthly: null },
        costUnitsPerCall: 0,
        attribution: 'FAA Civil Aviation Registry',
        restrictions: {
            allowPersistence: true,
            allowExport: true,
            allowSharing: false,
            allowClaimsUse: true,
            allowAutomatedBackground: false,
        },
        docsUrl: 'https://www.faa.gov/data',
    },
    wikidata_commons: {
        id: 'wikidata_commons',
        name: 'Wikidata & Wikimedia Commons',
        tier: 'open',
        isPaid: false,
        defaultEnabled: true,
        authMethod: 'none',
        capabilities: ['aircraft_type_reference', 'airline_reference', 'aircraft_image_attributed'],
        coverage: 'Structured aircraft types & attributed representative images',
        license: 'CC0 / Per-image Creative Commons',
        cacheTtlMs: 14 * 86400_000,
        rateLimit: { minIntervalMs: 500, maxDaily: 500, maxMonthly: 5000 },
        costUnitsPerCall: 0,
        attribution: 'Wikidata / Wikimedia Commons (per-file license)',
        restrictions: {
            allowPersistence: true,
            allowExport: false,
            allowSharing: true,
            allowClaimsUse: true,
            allowAutomatedBackground: false,
        },
        docsUrl: 'https://www.wikidata.org/',
    },
    awc_metar: {
        id: 'awc_metar',
        name: 'Aviation Weather Center (METAR)',
        tier: 'open',
        isPaid: false,
        defaultEnabled: true,
        authMethod: 'none',
        capabilities: ['weather'],
        coverage: 'Official NOAA/NWS airport METAR surface observations (~15m refresh)',
        license: 'US Government Public Domain (NOAA/NWS)',
        cacheTtlMs: DEFAULT_WEATHER_CACHE_TTL_MS,
        rateLimit: { minIntervalMs: 250, maxDaily: 2000, maxMonthly: 30000 },
        costUnitsPerCall: 0,
        attribution: 'Aviation Weather Center (NOAA/NWS)',
        restrictions: {
            allowPersistence: true,
            allowExport: false,
            allowSharing: false,
            allowClaimsUse: true,
            allowAutomatedBackground: true,
        },
        docsUrl: 'https://aviationweather.gov/data/api/',
    },
    us_bts_ontime: {
        id: 'us_bts_ontime',
        name: 'US DOT BTS On-Time Reporting',
        tier: 'open',
        isPaid: false,
        defaultEnabled: true,
        authMethod: 'none',
        capabilities: ['historical_instance', 'actual_times', 'tail_number'],
        coverage: 'US domestic reporting carriers (monthly publication lag; not real-time)',
        license: 'US Government Public Domain (BTS TranStats)',
        cacheTtlMs: 30 * 86400_000,
        rateLimit: { minIntervalMs: 0, maxDaily: null, maxMonthly: null },
        costUnitsPerCall: 0,
        attribution: 'U.S. Bureau of Transportation Statistics (BTS)',
        restrictions: {
            allowPersistence: true,
            allowExport: true,
            allowSharing: true,
            allowClaimsUse: true,
            allowAutomatedBackground: false,
        },
        docsUrl: 'https://transtats.bts.gov/ONTIME/',
    },
    adsbdb: {
        id: 'adsbdb',
        name: 'ADSBdb (Callsign Routes)',
        tier: 'keyless',
        isPaid: false,
        defaultEnabled: true,
        authMethod: 'none',
        capabilities: ['route_lookup', 'aircraft_lookup'],
        coverage: 'Current callsign routes (no dates/times) & Mode-S hex/reg lookup',
        license: 'Community API — verify terms before bulk export/redistribution',
        cacheTtlMs: 24 * 3600_000,
        rateLimit: { minIntervalMs: 200, maxDaily: 500, maxMonthly: 5000 },
        costUnitsPerCall: 0,
        attribution: 'ADSBdb',
        restrictions: {
            allowPersistence: true,
            allowExport: false,
            allowSharing: false,
            allowClaimsUse: false,
            allowAutomatedBackground: false,
        },
        docsUrl: 'https://www.adsbdb.com/',
    },
    adsb_lol: {
        id: 'adsb_lol',
        name: 'adsb.lol ADS-B & ODbL Archive',
        tier: 'open',
        isPaid: false,
        defaultEnabled: true,
        authMethod: 'none',
        capabilities: ['live_position', 'icao24_resolve', 'historical_track'],
        coverage: 'Live ADS-B transponders + bounded ODbL 1.0 historical archive',
        license: 'ODbL 1.0 (historical archive); best-effort live feed',
        cacheTtlMs: 60_000,
        rateLimit: { minIntervalMs: 500, maxDaily: 1000, maxMonthly: 15000 },
        costUnitsPerCall: 0,
        attribution: 'adsb.lol contributors (ODbL)',
        restrictions: {
            allowPersistence: true,
            allowExport: true,
            allowSharing: true,
            allowClaimsUse: false,
            allowAutomatedBackground: true,
        },
        docsUrl: 'https://www.adsb.lol/docs/open-data/historical',
    },
    opensky: {
        id: 'opensky',
        name: 'OpenSky Network',
        tier: 'keyless',
        isPaid: false,
        defaultEnabled: true,
        authMethod: 'optional_oauth2',
        capabilities: ['live_position', 'recent_track'],
        coverage: 'Live state vectors & recent tracks (REST tracks capped <= 30 days)',
        license: 'OpenSky API non-commercial / academic / personal terms',
        cacheTtlMs: 45_000,
        rateLimit: { minIntervalMs: 1000, maxDaily: 400, maxMonthly: 8000 },
        costUnitsPerCall: 0,
        attribution: 'The OpenSky Network',
        restrictions: {
            allowPersistence: true,
            allowExport: false,
            allowSharing: false,
            allowClaimsUse: false,
            allowAutomatedBackground: true,
        },
        docsUrl: 'https://openskynetwork.github.io/opensky-api/rest.html',
    },
    aerodatabox: {
        id: 'aerodatabox',
        name: 'AeroDataBox',
        tier: 'configured',
        isPaid: true,
        defaultEnabled: false,
        authMethod: 'api_key',
        secretKey: 'aeroDataBoxApiKey',
        capabilities: ['flight_lookup', 'schedule', 'actual_times', 'gates_terminals', 'aircraft_lookup', 'airport_fids'],
        coverage: 'Multi-month schedules, live status, gates/terminals, aircraft registrations',
        license: 'Commercial tier — retention & contribution credits governed by plan',
        cacheTtlMs: 3 * 60_000,
        rateLimit: { minIntervalMs: 500, maxDaily: 100, maxMonthly: 1000 },
        costUnitsPerCall: 1,
        attribution: 'AeroDataBox',
        restrictions: {
            allowPersistence: true,
            allowExport: true,
            allowSharing: false,
            allowClaimsUse: false,
            allowAutomatedBackground: true,
        },
        docsUrl: 'https://doc.aerodatabox.com/',
    },
    aviationstack: {
        id: 'aviationstack',
        name: 'AviationStack',
        tier: 'configured',
        isPaid: true,
        defaultEnabled: false,
        authMethod: 'api_key',
        secretKey: 'aviationStackApiKey',
        capabilities: ['flight_lookup', 'schedule', 'route_search', 'live_status', 'airport_reference', 'carrier_reference'],
        coverage: 'Real-time flights (free tier); future schedules & 3-month sliding history on paid tiers',
        license: 'Commercial API (APILayer)',
        cacheTtlMs: 5 * 60_000,
        rateLimit: { minIntervalMs: 500, maxDaily: 50, maxMonthly: 500 },
        costUnitsPerCall: 1,
        attribution: 'AviationStack',
        restrictions: {
            allowPersistence: true,
            allowExport: false,
            allowSharing: false,
            allowClaimsUse: false,
            allowAutomatedBackground: true,
        },
        docsUrl: 'https://aviationstack.com/faq',
    },
    flightstats_legacy: {
        id: 'flightstats_legacy',
        name: 'FlightStats Legacy Web Tracker',
        tier: 'legacy_governed',
        isPaid: false,
        defaultEnabled: false,
        authMethod: 'none',
        capabilities: ['flight_lookup', 'live_status'],
        coverage: 'Undocumented consumer endpoint (~3d past to ~3d ahead) — disabled by default pending authorized Cirium plan',
        license: 'Restricted consumer endpoint (audit flagged under DATA-01; prohibited for passenger-rights claims or bulk export)',
        cacheTtlMs: 3 * 60_000,
        rateLimit: { minIntervalMs: 1000, maxDaily: 50, maxMonthly: 400 },
        costUnitsPerCall: 0,
        attribution: 'FlightStats',
        restrictions: {
            allowPersistence: true,
            allowExport: false,
            allowSharing: false,
            allowClaimsUse: false,
            allowAutomatedBackground: false,
        },
        docsUrl: 'https://developer.flightstats.com/',
    },
    flightaware_aeroapi: {
        id: 'flightaware_aeroapi',
        name: 'FlightAware AeroAPI',
        tier: 'paid_optional',
        isPaid: true,
        defaultEnabled: false,
        authMethod: 'api_key',
        secretKey: 'flightAwareApiKey',
        capabilities: ['flight_lookup', 'historical_instance', 'historical_track', 'live_status', 'airport_fids'],
        coverage: 'Optional paid commercial adapter (history from 2011 on eligible plans)',
        license: 'Commercial AeroAPI license — strict cost cap & query preview required',
        cacheTtlMs: 5 * 60_000,
        rateLimit: { minIntervalMs: 300, maxDaily: 25, maxMonthly: 200 },
        costUnitsPerCall: 5,
        attribution: 'FlightAware AeroAPI',
        restrictions: {
            allowPersistence: true,
            allowExport: false,
            allowSharing: false,
            allowClaimsUse: false,
            allowAutomatedBackground: false,
        },
        docsUrl: 'https://www.flightaware.com/commercial/aeroapi/',
    },
    flightradar24_api: {
        id: 'flightradar24_api',
        name: 'Flightradar24 Official API',
        tier: 'paid_optional',
        isPaid: true,
        defaultEnabled: false,
        authMethod: 'api_key',
        secretKey: 'flightradar24ApiKey',
        capabilities: ['flight_lookup', 'historical_track', 'live_position'],
        coverage: 'Optional paid commercial adapter (position history from May 2016; plan-dependent)',
        license: 'Official FR24 API terms (consumer web scraping strictly prohibited)',
        cacheTtlMs: 5 * 60_000,
        rateLimit: { minIntervalMs: 300, maxDaily: 25, maxMonthly: 200 },
        costUnitsPerCall: 5,
        attribution: 'Flightradar24 API',
        restrictions: {
            allowPersistence: true,
            allowExport: false,
            allowSharing: false,
            allowClaimsUse: false,
            allowAutomatedBackground: false,
        },
        docsUrl: 'https://fr24api.flightradar24.com/docs/faq',
    },
});

const SECRET_ENV_BY_KEY = {
    aeroDataBoxApiKey: 'INTEGRATIONS_AERO_DATA_BOX_KEY',
    aviationStackApiKey: 'INTEGRATIONS_AVIATION_STACK_KEY',
    flightAwareApiKey: 'INTEGRATIONS_FLIGHTAWARE_KEY',
    flightradar24ApiKey: 'INTEGRATIONS_FR24_KEY',
};

function hasConfiguredSecret(provider, settings = {}, env = process.env) {
    if (!provider.secretKey) return true;
    if (String(settings[provider.secretKey] || '').trim()) return true;
    const envVar = SECRET_ENV_BY_KEY[provider.secretKey];
    return Boolean(envVar && String(env[envVar] || '').trim());
}

/**
 * Evaluates a provider's live operational policy state and remaining daily/monthly budgets.
 */
function evaluateProviderState(providerId, { settings = {}, usage = {}, env = process.env, health = {} } = {}) {
    const def = PROVIDER_REGISTRY[providerId];
    if (!def) {
        return { id: providerId, state: 'disabled', enabled: false, reason: 'Unknown provider', remainingDay: 0, remainingMonth: 0 };
    }

    const policyMap = settings.aviationPolicy?.providers || {};
    const override = policyMap[providerId] || {};
    const configured = hasConfiguredSecret(def, settings, env);

    // Special governance rule (DATA-01): undocumented legacy FlightStats requires explicit opt-in
    let enabled;
    if (providerId === 'flightstats_legacy') {
        const envOptIn = String(env.FLIGHT_LOOKUP_FLIGHTSTATS || '').toLowerCase() === 'on';
        enabled = override.enabled === true || (override.enabled !== false && envOptIn);
    } else if (override.enabled !== undefined) {
        enabled = Boolean(override.enabled);
    } else if (def.tier === 'configured') {
        // Already-configured keys (AeroDataBox / AviationStack) are enabled unless explicitly toggled off
        enabled = configured;
    } else {
        enabled = Boolean(def.defaultEnabled);
    }

    const maxDaily = override.maxDaily !== undefined ? override.maxDaily : def.rateLimit.maxDaily;
    const maxMonthly = override.maxMonthly !== undefined ? override.maxMonthly : def.rateLimit.maxMonthly;
    const dayUsed = Number(usage.dayCalls || 0);
    const monthUsed = Number(usage.monthCalls || 0);
    const remainingDay = maxDaily == null ? null : Math.max(0, maxDaily - dayUsed);
    const remainingMonth = maxMonthly == null ? null : Math.max(0, maxMonthly - monthUsed);

    let state = 'available';
    let reason = '';
    if (!enabled) {
        state = 'disabled';
        reason = def.isPaid
            ? 'Paid/optional provider disabled by default until explicitly enabled'
            : providerId === 'flightstats_legacy'
                ? 'Legacy consumer tracker disabled by default under DATA-01 governance'
                : 'Disabled by workspace policy';
    } else if (!configured) {
        state = 'unconfigured';
        reason = 'Missing API credential';
    } else if (health.blocked) {
        state = 'blocked';
        reason = health.reason || 'Blocked by upstream/policy';
    } else if ((remainingDay !== null && remainingDay <= 0) || (remainingMonth !== null && remainingMonth <= 0)) {
        state = 'exhausted';
        reason = remainingDay === 0 ? 'Daily quota reached' : 'Monthly quota reached';
    } else if (health.degraded) {
        state = 'degraded';
        reason = health.reason || 'Circuit breaker / recent errors';
    }

    if (!VALID_STATES.has(state)) state = 'disabled';

    return {
        id: def.id,
        name: def.name,
        tier: def.tier,
        isPaid: def.isPaid,
        authMethod: def.authMethod,
        configured,
        enabled,
        state,
        reason,
        capabilities: def.capabilities,
        license: def.license,
        attribution: def.attribution,
        restrictions: def.restrictions,
        docsUrl: def.docsUrl,
        priority: override.priority ?? null,
        maxDaily,
        maxMonthly,
        dayUsed,
        monthUsed,
        remainingDay,
        remainingMonth,
        costUnitsPerCall: def.costUnitsPerCall,
        estimatedMonthCostUnits: Number(usage.monthCostUnits || 0),
        lastCalledAt: usage.lastCalledAt || null,
    };
}

function periodKeys(now = Date.now()) {
    const d = new Date(now);
    const iso = d.toISOString();
    return { dayKey: iso.slice(0, 10), monthKey: iso.slice(0, 7) };
}

/**
 * Policy & quota tracker backed optionally by PostgreSQL `aviation_provider_usage`
 * with an automatic in-memory fallback for tests and single-node sessions.
 */
function createPolicyEngine({ pool = null, nowFn = () => Date.now() } = {}) {
    const memoryUsage = new Map();
    const healthMap = new Map();

    const memKey = (providerId, periodType, periodKey) => `${providerId}|${periodType}|${periodKey}`;

    async function getUsage(providerId, now = nowFn()) {
        const { dayKey, monthKey } = periodKeys(now);
        if (pool && typeof pool.query === 'function') {
            try {
                const { rows } = await pool.query(
                    `SELECT period_type, calls, cost_units, errors, last_called_at
                     FROM aviation_provider_usage
                     WHERE provider_id = $1 AND ((period_type = 'day' AND period_key = $2) OR (period_type = 'month' AND period_key = $3))`,
                    [providerId, dayKey, monthKey]
                );
                let dayCalls = 0, monthCalls = 0, monthCostUnits = 0, lastCalledAt = null;
                for (const r of rows) {
                    if (r.period_type === 'day') dayCalls = Number(r.calls || 0);
                    if (r.period_type === 'month') {
                        monthCalls = Number(r.calls || 0);
                        monthCostUnits = Number(r.cost_units || 0);
                    }
                    if (r.last_called_at && (!lastCalledAt || r.last_called_at > lastCalledAt)) {
                        lastCalledAt = r.last_called_at;
                    }
                }
                return { dayCalls, monthCalls, monthCostUnits, lastCalledAt };
            } catch {
                // Fall back cleanly if table is not yet created or unavailable in isolated unit tests
            }
        }
        const d = memoryUsage.get(memKey(providerId, 'day', dayKey)) || { calls: 0, costUnits: 0, lastCalledAt: null };
        const m = memoryUsage.get(memKey(providerId, 'month', monthKey)) || { calls: 0, costUnits: 0, lastCalledAt: null };
        return {
            dayCalls: d.calls,
            monthCalls: m.calls,
            monthCostUnits: m.costUnits,
            lastCalledAt: m.lastCalledAt || d.lastCalledAt,
        };
    }

    async function recordUsage(providerId, { calls = 1, ok = true, statusCode = 200, costUnits, now = nowFn() } = {}) {
        const def = PROVIDER_REGISTRY[providerId];
        const units = costUnits !== undefined ? costUnits : (def ? def.costUnitsPerCall * calls : 0);
        const { dayKey, monthKey } = periodKeys(now);
        const isoNow = new Date(now).toISOString();
        const errInc = ok ? 0 : 1;

        if (!ok) {
            if (statusCode === 401 || statusCode === 403) {
                healthMap.set(providerId, { blocked: true, reason: `HTTP ${statusCode} authorization/access error`, updatedAt: isoNow });
            } else {
                healthMap.set(providerId, { degraded: true, reason: `HTTP ${statusCode} failure`, updatedAt: isoNow });
            }
        } else {
            healthMap.delete(providerId);
        }

        const bumpMem = (type, key) => {
            const k = memKey(providerId, type, key);
            const cur = memoryUsage.get(k) || { calls: 0, costUnits: 0, errors: 0, lastCalledAt: null };
            cur.calls += calls;
            cur.costUnits += units;
            cur.errors += errInc;
            cur.lastCalledAt = isoNow;
            memoryUsage.set(k, cur);
        };
        bumpMem('day', dayKey);
        bumpMem('month', monthKey);

        if (pool && typeof pool.query === 'function') {
            try {
                for (const [type, key] of [['day', dayKey], ['month', monthKey]]) {
                    await pool.query(
                        `INSERT INTO aviation_provider_usage (provider_id, period_type, period_key, calls, cost_units, errors, last_called_at)
                         VALUES ($1, $2, $3, $4, $5, $6, $7)
                         ON CONFLICT (provider_id, period_type, period_key) DO UPDATE SET
                           calls = aviation_provider_usage.calls + EXCLUDED.calls,
                           cost_units = aviation_provider_usage.cost_units + EXCLUDED.cost_units,
                           errors = aviation_provider_usage.errors + EXCLUDED.errors,
                           last_called_at = EXCLUDED.last_called_at`,
                        [providerId, type, key, calls, units, errInc, isoNow]
                    );
                }
            } catch {
                // Non-fatal fallback in memory
            }
        }
    }

    async function snapshotAll({ settings = {}, env = process.env, now = nowFn() } = {}) {
        const list = [];
        for (const id of Object.keys(PROVIDER_REGISTRY)) {
            const usage = await getUsage(id, now);
            const health = healthMap.get(id) || {};
            list.push(evaluateProviderState(id, { settings, usage, env, health }));
        }
        return list;
    }

    async function canUseProvider(providerId, ctx = {}) {
        const usage = await getUsage(providerId, ctx.now ?? nowFn());
        const health = healthMap.get(providerId) || {};
        const status = evaluateProviderState(providerId, { ...ctx, usage, health });
        return { allowed: status.state === 'available' || status.state === 'degraded', status };
    }

    return { getUsage, recordUsage, snapshotAll, canUseProvider, healthMap };
}

/* ------------------------------------------------------------------ */
/* Open/Keyless Adapter 1: Aviation Weather Center (NOAA/NWS METAR)   */
/* ------------------------------------------------------------------ */

async function fetchAirportWeather(code, { fetchImpl = globalThis.fetch, airportLookup, now = Date.now(), timeoutMs = 5000 } = {}) {
    const clean = String(code || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{3,4}$/.test(clean)) {
        return { ok: false, error: 'invalid_airport', message: 'Provide a 3-letter IATA or 4-letter ICAO code.' };
    }

    let icao = clean.length === 4 ? clean : '';
    let airportName = '';
    if (!icao && typeof airportLookup === 'function') {
        const info = airportLookup(clean);
        if (info?.icao && /^[A-Z0-9]{4}$/i.test(info.icao)) icao = info.icao.toUpperCase();
        if (info?.airportName || info?.cityName) airportName = info.airportName || info.cityName;
    }
    if (!icao) {
        return { ok: false, error: 'icao_unknown', message: `No ICAO identifier found for ${clean} to query METAR.` };
    }

    const cacheKey = `metar:${icao}`;
    const cached = weatherCache.get(cacheKey);
    if (cached && cached.expiresAt > now) {
        return { ...cached.payload, cached: true };
    }

    if (typeof fetchImpl !== 'function') {
        return { ok: false, error: 'unavailable', message: 'Fetch implementation unavailable.' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    if (timer.unref) timer.unref();

    try {
        const url = `https://aviationweather.gov/api/data/metar?ids=${encodeURIComponent(icao)}&format=json`;
        const resp = await fetchImpl(url, {
            signal: controller.signal,
            headers: { Accept: 'application/json', 'User-Agent': 'WanderGrid-Aviation/2.0' },
        });
        if (!resp.ok) {
            return { ok: false, error: `http_${resp.status}`, message: `Aviation Weather Center returned HTTP ${resp.status}.` };
        }
        const rows = await resp.json();
        const metar = Array.isArray(rows) ? rows[0] : null;
        if (!metar) {
            return { ok: false, error: 'no_observation', message: `No current METAR observation reported for ${icao}.` };
        }
        const obsSec = Number(metar.obsTime);
        const observedAtUtc = Number.isFinite(obsSec) && obsSec > 0
            ? new Date(obsSec * 1000).toISOString()
            : (metar.reportTime ? new Date(metar.reportTime).toISOString() : new Date(now).toISOString());

        const payload = {
            ok: true,
            code: clean,
            icao,
            airportName: airportName || metar.name || icao,
            observedAtUtc,
            fetchedAtUtc: new Date(now).toISOString(),
            tempC: typeof metar.temp === 'number' ? metar.temp : null,
            dewpointC: typeof metar.dewp === 'number' ? metar.dewp : null,
            windDirDeg: typeof metar.wdir === 'number' ? metar.wdir : null,
            windSpeedKt: typeof metar.wspd === 'number' ? metar.wspd : null,
            windGustKt: typeof metar.wgst === 'number' ? metar.wgst : null,
            visibility: metar.visib ?? null,
            altimeterHpa: typeof metar.altim === 'number' ? metar.altim : null,
            flightCategory: metar.fltCat || null,
            wxString: metar.wxString || '',
            clouds: Array.isArray(metar.clouds) ? metar.clouds : [],
            rawMetar: metar.rawOb || '',
            source: 'awc_metar',
            attribution: PROVIDER_REGISTRY.awc_metar.attribution,
            disclaimer: 'Surface METAR weather observation for informational reference only; verify operational briefings with airline or aviation authorities.',
            cached: false,
        };
        weatherCache.set(cacheKey, { payload, expiresAt: now + DEFAULT_WEATHER_CACHE_TTL_MS });
        return payload;
    } catch (err) {
        return {
            ok: false,
            error: err && err.name === 'AbortError' ? 'timeout' : 'fetch_failed',
            message: err && err.message ? err.message : 'Failed to fetch airport METAR.',
        };
    } finally {
        clearTimeout(timer);
    }
}

/* ------------------------------------------------------------------ */
/* Open Adapter 2: US DOT BTS On-Time Reporting Carrier CSV Parser    */
/* ------------------------------------------------------------------ */

function splitCsvLine(line) {
    const out = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
            if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
            else inQuotes = !inQuotes;
        } else if (ch === ',' && !inQuotes) {
            out.push(cur.trim());
            cur = '';
        } else {
            cur += ch;
        }
    }
    out.push(cur.trim());
    return out;
}

function btsClock(raw) {
    const digits = String(raw || '').replace(/\D/g, '').padStart(4, '0');
    if (digits.length !== 4 || !/^\d{4}$/.test(digits)) return null;
    if (digits === '2400') return '23:59';
    const hh = Number(digits.slice(0, 2));
    const mm = Number(digits.slice(2, 4));
    if (hh > 23 || mm > 59) return null;
    return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function addDaysIso(isoDate, deltaDays) {
    const ms = Date.parse(`${isoDate}T12:00:00Z`);
    if (Number.isNaN(ms)) return isoDate;
    const d = new Date(ms + deltaDays * 86400_000);
    return d.toISOString().slice(0, 10);
}

/**
 * Parses a US DOT BTS Reporting Carrier On-Time CSV partition into normalized flight records
 * distinguishing gate-out (DEP_TIME), wheels-off (WHEELS_OFF), wheels-on (WHEELS_ON), and gate-in (ARR_TIME).
 */
function parseBtsOnTimeCsv(csvText, filter = {}) {
    const lines = String(csvText || '').split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return [];
    const headers = splitCsvLine(lines[0]).map(h => h.replace(/^"|"$/g, '').toUpperCase());
    const idx = Object.fromEntries(headers.map((h, i) => [h, i]));

    const val = (cols, key) => (idx[key] !== undefined ? (cols[idx[key]] || '').replace(/^"|"$/g, '').trim() : '');
    const numOrNull = (s) => (s !== '' && !Number.isNaN(Number(s)) ? Number(s) : null);

    const filterCarrier = filter.carrier ? String(filter.carrier).toUpperCase().trim() : '';
    const filterNum = filter.flightNumber ? String(filter.flightNumber).replace(/^0+/, '').trim() : '';
    const filterDate = filter.date ? String(filter.date).slice(0, 10) : '';
    const filterOrigin = filter.origin ? String(filter.origin).toUpperCase().trim() : '';
    const filterDest = filter.destination ? String(filter.destination).toUpperCase().trim() : '';

    const results = [];
    for (let i = 1; i < lines.length; i++) {
        const cols = splitCsvLine(lines[i]);
        const flDateRaw = val(cols, 'FL_DATE');
        const flDate = flDateRaw ? flDateRaw.slice(0, 10) : '';
        const carrier = (val(cols, 'OP_UNIQUE_CARRIER') || val(cols, 'MKT_UNIQUE_CARRIER') || '').toUpperCase();
        const rawNum = val(cols, 'OP_CARRIER_FL_NUM') || val(cols, 'MKT_CARRIER_FL_NUM');
        const flNum = rawNum.replace(/^0+/, '');
        const origin = val(cols, 'ORIGIN').toUpperCase();
        const dest = val(cols, 'DEST').toUpperCase();

        if (!flDate || !carrier || !flNum || !origin || !dest) continue;
        if (filterCarrier && carrier !== filterCarrier) continue;
        if (filterNum && flNum !== filterNum) continue;
        if (filterDate && flDate !== filterDate) continue;
        if (filterOrigin && origin !== filterOrigin) continue;
        if (filterDest && dest !== filterDest) continue;

        const cancelled = Number(val(cols, 'CANCELLED') || 0) === 1;
        const diverted = Number(val(cols, 'DIVERTED') || 0) === 1;
        const schedDep = btsClock(val(cols, 'CRS_DEP_TIME'));
        const schedArr = btsClock(val(cols, 'CRS_ARR_TIME'));
        const actGateOut = cancelled ? null : btsClock(val(cols, 'DEP_TIME'));
        const wheelsOff = cancelled ? null : btsClock(val(cols, 'WHEELS_OFF'));
        const wheelsOn = cancelled ? null : btsClock(val(cols, 'WHEELS_ON'));
        const actGateIn = cancelled ? null : btsClock(val(cols, 'ARR_TIME'));
        const tailNumber = val(cols, 'TAIL_NUM').toUpperCase();
        const depDelayMin = numOrNull(val(cols, 'DEP_DELAY'));
        const arrDelayMin = numOrNull(val(cols, 'ARR_DELAY'));
        const crsElapsedMin = numOrNull(val(cols, 'CRS_ELAPSED_TIME'));
        const actualElapsedMin = numOrNull(val(cols, 'ACTUAL_ELAPSED_TIME'));
        const airTimeMin = numOrNull(val(cols, 'AIR_TIME'));
        const distanceMi = numOrNull(val(cols, 'DISTANCE'));

        const schedArrDate = schedDep && schedArr && schedArr < schedDep ? addDaysIso(flDate, 1) : flDate;
        const actArrDate = actGateOut && actGateIn && actGateIn < actGateOut ? addDaysIso(flDate, 1) : flDate;

        const status = cancelled ? 'cancelled' : diverted ? 'diverted' : actGateIn ? 'landed' : 'scheduled';
        const flightIata = `${carrier}${flNum}`;
        const instanceKey = [flightIata, origin, dest, flDate, schedDep ? schedDep.replace(':', '') : ''].filter(Boolean).join('|');

        results.push({
            source: 'us_bts_ontime',
            sourceLabel: PROVIDER_REGISTRY.us_bts_ontime.name,
            confidence: 'verified_observed',
            flightInstanceId: instanceKey,
            flightIata,
            carrier,
            number: flNum,
            status,
            cancelled,
            diverted,
            tailNumber,
            departure: {
                iata: origin,
                scheduledDate: flDate,
                scheduledLocal: schedDep ? `${flDate}T${schedDep}` : null,
                actualDate: actGateOut ? flDate : null,
                actualLocal: actGateOut ? `${flDate}T${actGateOut}` : null,
                wheelsOffLocal: wheelsOff ? `${flDate}T${wheelsOff}` : null,
                eventKind: actGateOut ? 'out' : 'scheduled',
                delayMinutes: depDelayMin,
            },
            arrival: {
                iata: dest,
                scheduledDate: schedArrDate,
                scheduledLocal: schedArr ? `${schedArrDate}T${schedArr}` : null,
                actualDate: actGateIn ? actArrDate : null,
                actualLocal: actGateIn ? `${actArrDate}T${actGateIn}` : null,
                wheelsOnLocal: wheelsOn ? `${actArrDate}T${wheelsOn}` : null,
                eventKind: actGateIn ? 'in' : 'scheduled',
                delayMinutes: arrDelayMin,
            },
            scheduledDurationMinutes: crsElapsedMin,
            actualBlockMinutes: actualElapsedMin,
            airborneMinutes: airTimeMin,
            distanceKm: distanceMi != null ? Math.round(distanceMi * 1.60934) : null,
            attribution: PROVIDER_REGISTRY.us_bts_ontime.attribution,
        });
    }
    return results;
}

module.exports = {
    PROVIDER_REGISTRY,
    VALID_STATES,
    evaluateProviderState,
    createPolicyEngine,
    fetchAirportWeather,
    parseBtsOnTimeCsv,
    clearWeatherCache: () => weatherCache.clear(),
};
