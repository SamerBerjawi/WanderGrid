
const express = require('express');
const { Pool } = require('pg');
const { AviationStackError, normalizeFutureFlight, requestAviationStack } = require('./aviationStack');
const { resolveFlight } = require('./flightLookup.js');
const cors = require('cors');
const path = require('path');
const crypto = require('crypto');
const util = require('util');
const jwt = require('jsonwebtoken');
const helmet = require('helmet');
const compression = require('compression');
const rateLimit = require('express-rate-limit');
const { fetchUpstream } = require('./upstream');
const sharedTrip = require('./sharedTrip');
const { registerSharedMapRoutes } = require('./sharedMap');
const { resolveIcaoCallsign } = require('./carrierMapping');
const { handleRouteProxy, handleRailRouteProxy } = require('./routeProxy');
const { createRouteService } = require('./routeStore');
const { searchGeocodingChain, searchOpenMeteo, searchPhoton, searchNominatim, reverseGeocode } = require('./geocodingChain');
const { testProvider } = require('./integrationsTester');
const { SERVICE_KEYS, testKey } = require('./keyTester');
const holidays = require('./holidays');
const { tripKind } = require('./tripKind');
const createRecordStore = require('./records');
const registerRecordRoutes = require('./recordRoutes');
const registerAuthRoutes = require('./auth');
const registerSettingsRoutes = require('./settings');
const registerMapAreaRoutes = require('./mapAreas');
const { registerMapLibraryRoutes } = require('./mapLibrary');
const registerStravaRoutes = require('./strava');
const registerJobRoutes = require('./jobs');
const registerTripStudioRoutes = require('./tripStudio/routes');
const registerPlaceRoutes = require('./places/routes');
const registerHeritageRoutes = require('./places/heritage');
const { registerElevationRoute } = require('./outdoor/elevation');
const registerDawarichRoutes = require('./dawarich/dawarich');
const registerCollectionRoutes = require('./places/collections');
const { registerLinkRoute } = require('./places/linkResolver');
const { createApiTokens } = require('./platform/apiTokens');
const { createModules } = require('./platform/modules');
const { registerOpenApiRoute } = require('./platform/openapi');
const { registerDiscoveryRoutes } = require('./discovery/discovery');
const { registerProviderRoutes: registerStudioProviderRoutes } = require('./tripStudio/providers');
const { registerOpenSourceRoutes: registerStudioOpenRoutes } = require('./tripStudio/openSources');
const registerProxyRoutes = require('./proxy');
const registerAviationRoutes = require('./aviationRoutes');
const registerPushRoutes = require('./push');
const { registerAtlasRegionRoutes } = require('./atlasRegions');
const createInitDb = require('./dbSchema');
const fxRates = require('./fxRates');
const { getAirportCoordsMap } = require('./airportCoords');
const airportData = require('./airportData');
const carrierData = require('./carrierData');
const { repairStoredAirportCoords, retryFailedRoutes } = require('./airportRepair');

const pbkdf2Async = util.promisify(crypto.pbkdf2);




// --- Centralized Structured JSON Logger ---
const logger = {
    info: (message, details = null) => {
        if (process.env.NODE_ENV === 'production' || process.env.STRUCTURED_LOGGING === 'true') {
            console.log(JSON.stringify({ timestamp: new Date().toISOString(), level: 'INFO', message, ...(details ? { details } : {}) }));
        } else {
            console.log(`[INFO] [${new Date().toLocaleTimeString()}] ${message}`, details ? details : '');
        }
    },
    warn: (message, details = null) => {
        if (process.env.NODE_ENV === 'production' || process.env.STRUCTURED_LOGGING === 'true') {
            console.warn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'WARN', message, ...(details ? { details } : {}) }));
        } else {
            console.warn(`[WARN] [${new Date().toLocaleTimeString()}] ${message}`, details ? details : '');
        }
    },
    error: (message, error = null, details = null) => {
        const errorDetails = error ? {
            name: error.name,
            message: error.message,
            stack: error.stack
        } : null;
        
        if (process.env.NODE_ENV === 'production' || process.env.STRUCTURED_LOGGING === 'true') {
            console.error(JSON.stringify({ 
                timestamp: new Date().toISOString(), 
                level: 'ERROR', 
                message, 
                ...(errorDetails ? { error: errorDetails } : {}),
                ...(details ? { details } : {}) 
            }));
        } else {
            console.error(`[ERROR] [${new Date().toLocaleTimeString()}] ${message}`, error ? error : '', details ? details : '');
        }
    }
};

// Override standard global console log operations to use Structured Logger when appropriate
const originalConsoleLog = console.log;
const originalConsoleWarn = console.warn;
const originalConsoleError = console.error;

console.log = (message, ...args) => {
    if (process.env.NODE_ENV === 'production' || process.env.STRUCTURED_LOGGING === 'true') {
        const details = args.length > 0 ? args : null;
        originalConsoleLog(JSON.stringify({ timestamp: new Date().toISOString(), level: 'INFO', message, ...(details ? { details } : {}) }));
    } else {
        originalConsoleLog(message, ...args);
    }
};

console.warn = (message, ...args) => {
    if (process.env.NODE_ENV === 'production' || process.env.STRUCTURED_LOGGING === 'true') {
        const details = args.length > 0 ? args : null;
        originalConsoleWarn(JSON.stringify({ timestamp: new Date().toISOString(), level: 'WARN', message, ...(details ? { details } : {}) }));
    } else {
        originalConsoleWarn(message, ...args);
    }
};

console.error = (message, ...args) => {
    if (process.env.NODE_ENV === 'production' || process.env.STRUCTURED_LOGGING === 'true') {
        const errObj = args.find(arg => arg instanceof Error);
        const details = args.filter(arg => !(arg instanceof Error));
        originalConsoleError(JSON.stringify({ 
            timestamp: new Date().toISOString(), 
            level: 'ERROR', 
            message, 
            ...(errObj ? { error: { name: errObj.name, message: errObj.message, stack: errObj.stack } } : {}),
            ...(details.length > 0 ? { details } : {})
        }));
    } else {
        originalConsoleError(message, ...args);
    }
};

// --- Centralized Security and Authorization Configuration ---
const JWT_SECRET = process.env.JWT_SECRET || 'wandergrid_super_secret_development_key_change_me_in_production';

// Fail-fast validation for production deployments
if (process.env.NODE_ENV === 'production') {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET === 'wandergrid_super_secret_development_key_change_me_in_production') {
        console.error('FATAL: In production mode (NODE_ENV=production), JWT_SECRET environment variable must be explicitly defined and not use development defaults.');
        process.exit(1);
    }
}

// The compose file's default database password is fine while the database is not published, but say so once.
if (process.env.NODE_ENV === 'production' && /:wandergrid_password@/.test(process.env.DATABASE_URL || '')) {
    console.warn('WARNING: DATABASE_URL still uses the default database password. Set DB_PASSWORD in .env (see docs/OPERATIONS.md) unless the database is reachable only from this compose project.');
}

// Password hashes are stored as `pbkdf2$sha512$<iterations>$<saltHex>$<hashHex>`.
// Older rows may hold the previous `saltHex:hashHex` PBKDF2 format or legacy plaintext; both are
// still accepted at login and transparently upgraded to the current format.
const PASSWORD_MIN_LENGTH = 8;
const PASSWORD_MAX_LENGTH = 200;
const PBKDF2_ITERATIONS = 100000;
const HASH_PREFIX = 'pbkdf2$sha512$';
const LEGACY_PBKDF2_PATTERN = /^[0-9a-f]{32}:[0-9a-f]{128}$/;
// Hashes produced by an old client build (SHA-256 in the browser); they can never be verified.
const BROWSER_HASH_PATTERN = /^[0-9a-f]{32}:[0-9a-f]{64}$/;

const isStoredPasswordHash = (value) =>
    typeof value === 'string' && (value.startsWith(HASH_PREFIX) || LEGACY_PBKDF2_PATTERN.test(value));

// True when the account has no password that can ever be used to sign in.
const passwordNeedsReset = (stored) => !stored || BROWSER_HASH_PATTERN.test(stored);

function validatePasswordPolicy(password) {
    if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
        return `Password must be at least ${PASSWORD_MIN_LENGTH} characters`;
    }
    if (password.length > PASSWORD_MAX_LENGTH) {
        return `Password must be at most ${PASSWORD_MAX_LENGTH} characters`;
    }
    return null;
}

async function hashPassword(password) {
    if (!password) return '';
    const salt = crypto.randomBytes(16).toString('hex');
    const derivedKey = await pbkdf2Async(password, salt, PBKDF2_ITERATIONS, 64, 'sha512');
    return `${HASH_PREFIX}${PBKDF2_ITERATIONS}$${salt}$${derivedKey.toString('hex')}`;
}

const safeEqualHex = (a, b) => {
    const left = Buffer.from(a, 'hex');
    const right = Buffer.from(b, 'hex');
    return left.length === right.length && left.length > 0 && crypto.timingSafeEqual(left, right);
};

async function verifyPassword(password, storedHash) {
    if (!storedHash || typeof password !== 'string') return false;
    if (storedHash.startsWith(HASH_PREFIX)) {
        const [, , iterations, salt, hash] = storedHash.split('$');
        const verifyHash = await pbkdf2Async(password, salt, parseInt(iterations, 10), 64, 'sha512');
        return safeEqualHex(hash, verifyHash.toString('hex'));
    }
    if (LEGACY_PBKDF2_PATTERN.test(storedHash)) {
        const [salt, hash] = storedHash.split(':');
        const verifyHash = await pbkdf2Async(password, salt, PBKDF2_ITERATIONS, 64, 'sha512');
        return safeEqualHex(hash, verifyHash.toString('hex'));
    }
    if (BROWSER_HASH_PATTERN.test(storedHash)) return false;
    // Legacy plaintext row: compare in constant time; it is rehashed after a successful login.
    const a = Buffer.from(password);
    const b = Buffer.from(storedHash);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Strip secrets from a user record before it leaves the server.
function toPublicUser(user) {
    if (!user) return user;
    const { password, tokenVersion, calendarToken, passwordReset, ...rest } = user;
    return { ...rest, passwordResetRequired: passwordNeedsReset(password) };
}

// Paid third-party API keys never leave the server in backups (decision C-5).
const SECRET_SETTING_KEYS_LOWER = new Set(['aviationstackapikey', 'aerodataboxapikey', 'openaipapikey', 'stravaclientsecret', 'tripadvisorapikey', 'googleplacesapikey', 'geoapifyapikey', 'ticketmasterapikey', 'geminiapikey']);

function removeSensitiveData(obj) {
    if (obj === null || obj === undefined) {
        return obj;
    }
    if (typeof obj !== 'object') {
        return obj;
    }
    
    if (Array.isArray(obj)) {
        return obj.map(removeSensitiveData);
    }
    
    const cleaned = {};
    for (const [key, val] of Object.entries(obj)) {
        const lowerKey = key.toLowerCase();
        // Redact user passwords and personal calendar-feed secrets; API keys and settings are kept
        if (lowerKey === 'password' || lowerKey === 'calendartoken' || lowerKey === 'passwordreset' || SECRET_SETTING_KEYS_LOWER.has(lowerKey)) {
            continue;
        }
        
        cleaned[key] = removeSensitiveData(val);
    }
    return cleaned;
}

function authenticateToken(req, res, next) {
    // Define the public paths that require NO token verification
    const publicPaths = [
        '/api/health',
        '/api/auth/login',
        '/api/auth/register',
        '/api/auth/setup-status',
        '/api/auth/demo',
        '/api/auth/reset-password',
        // Strava sends the browser back with a one-time state, and its webhook carries no session (strava.js).
        '/api/strava/callback',
        '/api/strava/webhook'
    ];
    
    const fullPath = req.baseUrl + req.path;
    
    // Bypass authentication for public paths, calendar feeds and public trip/map snapshot links
    const isPublic = publicPaths.some(p => fullPath === p) || (fullPath.startsWith('/api/calendar/') && fullPath.endsWith('/feed.ics')) || fullPath.startsWith('/api/public/trips/') || fullPath.startsWith('/api/public/map/');
    
    if (isPublic) {
        return next();
    }
    
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1]; // Extract Bearer <token>
    
    if (!token) {
        return res.status(401).json({ error: 'Access token required' });
    }
    // Personal API tokens (WG-01): hashed, scoped, revocable; see platform/apiTokens.js.
    if (token.startsWith('wgt_')) return apiTokens.authenticate(token, req, res, next);
    
    let decoded;
    try {
        decoded = jwt.verify(token, JWT_SECRET);
    } catch (err) {
        return res.status(401).json({ error: 'Invalid or expired access token' });
    }
    // The session is only as valid as the account behind it: deleted users, and tokens issued
    // before a logout / password change / role change (tokenVersion bump), are rejected.
    pool.query(`SELECT data FROM users WHERE id = $1`, [decoded.id])
        .then(({ rows }) => {
            const user = rows[0]?.data;
            if (!user || (user.tokenVersion || 0) !== (decoded.tv || 0)) {
                return res.status(401).json({ error: 'Session is no longer valid' });
            }
            req.user = { id: user.id, email: user.email, role: user.role };
            next();
        })
        .catch(err => sendError(res, err, 503, 'Unable to verify session'));
}

const SESSION_TTL = process.env.SESSION_TTL || '30d';
const signSession = (user) =>
    jwt.sign({ id: user.id, email: user.email, role: user.role, tv: user.tokenVersion || 0 }, JWT_SECRET, { expiresIn: SESSION_TTL });

// Role gate for routes that only workspace administrators may use.
const requireRole = (...roles) => (req, res, next) => {
    if (!req.user || !roles.includes(req.user.role)) {
        return res.status(403).json({ error: 'You do not have permission to perform this action' });
    }
    next();
};
const requireAdmin = requireRole('Admin');

function sendError(res, err, status = 500, defaultMessage = 'An unexpected error occurred') {
    console.error(err);
    
    // In production, sanitize the response message to avoid leaking stack traces, database schemas, or system paths
    if (process.env.NODE_ENV === 'production') {
        return res.status(status).json({ error: defaultMessage });
    } else {
        return res.status(status).json({ error: err.message, stack: err.stack });
    }
}

// Error carrying an HTTP status and a client-safe message (thrown inside handlers/transactions).
class HttpError extends Error {
    constructor(status, message) {
        super(message);
        this.status = status;
    }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const app = express();
const PORT = process.env.PORT || 3000;

// Behind a reverse proxy or tunnel every request arrives from the proxy's address, so rate limits would be
// shared by all users. TRUST_PROXY is a hop count (1 for Cloudflare Tunnel, Caddy or Traefik in front), 'true',
// or a subnet list as Express accepts. Left unset, the socket address is used (no proxy).
if (process.env.TRUST_PROXY) {
    const raw = process.env.TRUST_PROXY.trim();
    app.set('trust proxy', /^\d+$/.test(raw) ? Number(raw) : raw === 'true' ? true : raw === 'false' ? false : raw);
}

// Express 4 does not catch rejected promises from async handlers, and Node exits on an unhandled
// rejection — one failed `await` (e.g. the DB being unreachable) used to crash the whole API.
// Route every handler's rejection to the error middleware registered after the routes.
const forwardAsyncErrors = (handler) => {
    if (typeof handler !== 'function' || handler.length > 3) return handler; // error middleware untouched
    return function (req, res, next) {
        try {
            const result = handler.call(this, req, res, next);
            if (result && typeof result.catch === 'function') result.catch(next);
        } catch (err) {
            next(err);
        }
    };
};
for (const method of ['get', 'post', 'put', 'patch', 'delete']) {
    const original = app[method].bind(app);
    app[method] = (path, ...handlers) => (handlers.length === 0 ? original(path) : original(path, ...handlers.map(forwardAsyncErrors)));
}

process.on('unhandledRejection', (reason) => {
    console.error('Unhandled promise rejection (process kept alive):', reason instanceof Error ? reason : new Error(String(reason)));
});
const FLIGHT_CACHE_TTL_MS = process.env.API_CACHE_TTL_MS 
    ? parseInt(process.env.API_CACHE_TTL_MS, 10) 
    : 5 * 60 * 1000;
// Map with a size cap: inserting beyond `max` evicts the oldest entry, so caches keyed by user input
// (callsigns, queries) can't grow until the process runs out of memory (REL-010).
class BoundedMap extends Map {
    constructor(max) {
        super();
        this.max = max;
    }
    set(key, value) {
        if (this.has(key)) this.delete(key);
        super.set(key, value);
        while (this.size > this.max) this.delete(this.keys().next().value);
        return this;
    }
}
const CACHE_MAX_ENTRIES = process.env.CACHE_MAX_ENTRIES ? parseInt(process.env.CACHE_MAX_ENTRIES, 10) : 2000;

const flightCache = new BoundedMap(CACHE_MAX_ENTRIES);
const FLIGHT_FETCH_TIMEOUT_MS = process.env.FLIGHT_FETCH_TIMEOUT_MS
    ? parseInt(process.env.FLIGHT_FETCH_TIMEOUT_MS, 10)
    : 10000;

const GEOCODE_CACHE_TTL_MS = process.env.GEOCODE_CACHE_TTL_MS
    ? parseInt(process.env.GEOCODE_CACHE_TTL_MS, 10)
    : 30 * 24 * 60 * 60 * 1000; // 30 days default

const EXTERNAL_FETCH_TIMEOUT_MS = process.env.EXTERNAL_FETCH_TIMEOUT_MS
    ? parseInt(process.env.EXTERNAL_FETCH_TIMEOUT_MS, 10)
    : 3000; // 3 seconds default

// Global memory caches as robust fail-safe fallbacks
const memoryAirports = new Map();
const memoryCarriers = new Map();
const memoryGeocoding = new BoundedMap(Math.max(CACHE_MAX_ENTRIES, 5000));
const openSkyCache = new BoundedMap(CACHE_MAX_ENTRIES);

let dbReady = false;

// Database Connection with environment-configurable limits
const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: process.env.DB_POOL_SIZE ? parseInt(process.env.DB_POOL_SIZE, 10) : 20,
  idleTimeoutMillis: 30000, // Reclaim idle clients back to pool after 30s
  connectionTimeoutMillis: process.env.DB_CONNECTION_TIMEOUT_MS ? parseInt(process.env.DB_CONNECTION_TIMEOUT_MS, 10) : 5000,
  statement_timeout: process.env.DB_STATEMENT_TIMEOUT_MS ? parseInt(process.env.DB_STATEMENT_TIMEOUT_MS, 10) : 10000,
  query_timeout: process.env.DB_STATEMENT_TIMEOUT_MS ? parseInt(process.env.DB_STATEMENT_TIMEOUT_MS, 10) : 10000
});

pool.on('error', (err) => {
  console.error('Unexpected error on idle PostgreSQL pool client:', err);
});

// Middleware & Security Headers
// Content-Security-Policy (SEC-011): scripts only from this origin (no inline or third-party script),
// which contains any future HTML-injection bug. Maps, tiles, geocoding and routing fall-backs still
// talk to third-party HTTPS hosts from the browser, and map libraries use blob: workers.
const CSP_DIRECTIVES = {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "'wasm-unsafe-eval'", 'blob:'],
    workerSrc: ["'self'", 'blob:'],
    childSrc: ["'self'", 'blob:'],
    styleSrc: ["'self'", "'unsafe-inline'"],
    imgSrc: ["'self'", 'data:', 'blob:', 'https:'],
    fontSrc: ["'self'", 'data:'],
    connectSrc: ["'self'", 'https:', 'data:', 'blob:'],
    mediaSrc: ["'self'", 'data:', 'blob:', 'https:'],
    objectSrc: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    frameAncestors: ["'self'"],
    upgradeInsecureRequests: null,
};
app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: CSP_DIRECTIVES },
    crossOriginEmbedderPolicy: false
}));
app.use(compression({ threshold: 1024 }));
// The SPA is served from this same origin, so cross-origin access is off unless explicitly allowed
// (comma-separated CORS_ORIGINS, e.g. for a separately hosted frontend) (SEC-016).
const CORS_ORIGINS = (process.env.CORS_ORIGINS || '').split(',').map(o => o.trim()).filter(Boolean);
if (CORS_ORIGINS.length > 0) {
    app.use(cors({ origin: CORS_ORIGINS }));
}
// Restores carry whole workspaces; everything else is a single record.
const RESTORE_BODY_LIMIT = process.env.RESTORE_BODY_LIMIT || '50mb';
const DEFAULT_BODY_LIMIT = process.env.BODY_LIMIT || '5mb';
const parseRestoreBody = express.json({ limit: RESTORE_BODY_LIMIT });
const parseDefaultBody = express.json({ limit: DEFAULT_BODY_LIMIT });
app.use((req, res, next) => (req.path === '/api/restore' ? parseRestoreBody : parseDefaultBody)(req, res, next));
app.use(express.static(path.join(__dirname, 'client_build'), {
    maxAge: '1y',
    immutable: true,
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.pmtiles')) {
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Content-Type', 'application/vnd.pmtiles');
        }
        if (filePath.endsWith('.html') || filePath.endsWith('.geojson') || filePath.endsWith('sw.js') || filePath.endsWith('sw-push.js') || filePath.endsWith('registerSW.js') || filePath.endsWith('theme-init.js') || filePath.endsWith('manifest.json') || /(?:^|[\\/])(?:icon\.svg|favicon[^\\/]*|apple-touch-icon\.png|app-icon[^\\/]*\.png)$/.test(filePath)) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, proxy-revalidate, max-age=0');
            res.setHeader('Pragma', 'no-cache');
        }
    }
}));

// Serve static assets from public directory (PMTiles vector tiles & airport-style icons)
app.use(express.static(path.join(__dirname, '../public'), {
    maxAge: '7d',
    setHeaders: (res, filePath) => {
        if (filePath.endsWith('.pmtiles')) {
            res.setHeader('Accept-Ranges', 'bytes');
            res.setHeader('Content-Type', 'application/vnd.pmtiles');
            res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
        }
    }
}));

// Rate Limiting Configuration
const apiRateLimiter = rateLimit({
    windowMs: 60 * 1000, // 1 minute
    max: 300, // max 300 requests per minute per IP
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests, please try again later.' }
});

const authRateLimiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: 20, // max 20 login/register attempts per 15 minutes per IP
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many authentication attempts, please try again later.' }
});

// Versioned API (WG-01, D-20): /api/v1/... is the documented contract and answers exactly like /api/..., which the
// app keeps using. Rewritten before anything else sees the path.
app.use((req, res, next) => {
    if (req.url === '/api/v1' || req.url.startsWith('/api/v1/') || req.url.startsWith('/api/v1?')) {
        req.url = `/api${req.url.slice('/api/v1'.length)}`;
        res.set('WanderGrid-API-Version', '1');
    }
    next();
});

app.use('/api', apiRateLimiter);
// The strict limiter only guards the endpoints that take credentials. Session checks (/auth/me) and the
// public setup-status run on every page load and must not count towards it (F-02).
app.use(['/api/auth/login', '/api/auth/register', '/api/auth/demo', '/api/auth/reset-password'], authRateLimiter);

// Global API Route Protection
app.use('/api', authenticateToken);
// API tokens reach only the routes their scopes open; turned-off modules refuse changes (WG-01, D-20).
// The store and settings reader are defined further down, so they are reached through closures.
const apiTokens = createApiTokens({ pool, sendError, HttpError, withTransaction: (fn) => store.withTransaction(fn) });
const modules = createModules({ readWorkspaceSettings: (...a) => readWorkspaceSettings(...a), sendError });
app.use('/api', apiTokens.scopeGuard);
app.use('/api', modules.moduleGuard);
apiTokens.registerRoutes(app);
registerOpenApiRoute(app, { sendError });

// Table and index creation, then migrations: see dbSchema.js
const initDb = createInitDb({ pool, onReady: () => { dbReady = true; } });

const { isGenericAirportName } = airportData;

const optionalNumber = (v) => (v === null || v === undefined || v === '' ? null : (Number.isFinite(Number(v)) ? Number(v) : null));

/** Keeps one record per IATA code in RAM: the real airport name wins over "Metropolitan Area" / "All Airports" rows. */
const upsertMemoryAirport = (row) => {
  const iata = String(row?.iata || '').trim().toUpperCase();
  if (!iata) return false;
  const nextName = row.airport_name || '';
  const existing = memoryAirports.get(iata);
  if (existing && existing.airport_name && !isGenericAirportName(existing.airport_name) && isGenericAirportName(nextName)) {
    return false;
  }
  const lat = optionalNumber(row.latitude);
  const lng = optionalNumber(row.longitude);
  memoryAirports.set(iata, {
    iata,
    city_name: row.city_name || '',
    airport_name: nextName,
    icao: row.icao || existing?.icao || '',
    latitude: lat ?? existing?.latitude ?? null,
    longitude: lng ?? existing?.longitude ?? null,
    country_code: row.country_code || existing?.country_code || '',
    country: row.country || existing?.country || '',
    timezone: row.timezone || existing?.timezone || '',
    kind: row.kind || existing?.kind || '',
  });
  return true;
};

/** One record per IATA code in RAM (the joined table already has one row per code; older tables repeat codes). */
const upsertMemoryCarrier = (row) => {
  const iata = String(row?.iata || '').trim().toUpperCase();
  if (!iata) return false;
  memoryCarriers.set(iata, {
    iata,
    company_name: row.company_name || '',
    country_or_territory: row.country_or_territory || '',
    icao: String(row.icao || '').trim().toUpperCase(),
    active: row.active === true || row.active === false ? row.active : null,
  });
  return true;
};

const loadGlobalData = async () => {
  const coordsMap = getAirportCoordsMap();
  console.log(`Preloaded ${coordsMap.size} airport runway coordinates from local dataset.`);

  try {
    console.log('Loading global memory caches from PostgreSQL database... (eliminating raw GitHub web requests on startup)');
    
    // Clear any potentially contaminated geocoding cache records for BER, MAN, TUN, and Malmö to restore correct city mappings.
    try {
        await pool.query("DELETE FROM geocoding_cache WHERE query IN ('ber', 'ber airport', 'man', 'man airport', 'manchester', 'tun', 'tun airport', 'tunis', 'tunis, tunisia', 'tunis carthage', 'tunis carthage airport', 'naples', 'napoli', 'capri', 'vatican', 'vatican city', 'rome', 'rome, italy', 'malmö', 'malmo', 'malmö, sweden', 'malmo, sweden', 'malmön', 'mmx')");
        console.log('[SYSTEM-CLEANUP] Cleaned up any potentially contaminated geocoding_cache values for BER, MAN, TUN, Naples, Napoli, Capri, Vatican, Rome, and Malmö.');
    } catch (cleanErr) {
        console.warn('System cleanup query failed:', cleanErr.message);
    }
    
    const airportsRes = await pool.query('SELECT iata, city_name, airport_name, icao, latitude, longitude, country_code, country, timezone, kind FROM global_airports');
    if (airportsRes.rows.length > 0) memoryAirports.clear();
    let apCount = 0;
    airportsRes.rows.forEach(row => {
        if (upsertMemoryAirport(row)) {
            apCount++;
        }
    });
    memoryAirports.__stamp = Date.now(); // invalidates the /api/airports/index ETag
    console.log(`Successfully preloaded ${apCount} airports from PostgreSQL database into fast RAM cache.`);

    const carriersRes = await pool.query('SELECT iata, company_name, country_or_territory, icao, active FROM global_carriers');
    if (carriersRes.rows.length > 0) memoryCarriers.clear();
    let crCount = 0;
    carriersRes.rows.forEach(row => {
        if (upsertMemoryCarrier(row)) crCount++;
    });
    memoryCarriers.__stamp = Date.now(); // invalidates the /api/carriers/index ETag
    console.log(`Successfully preloaded ${crCount} carriers from PostgreSQL database into fast RAM cache.`);

    // Preload top hot geocoding queries into RAM cache for instantaneous 0ms responses
    try {
        const geoRes = await pool.query('SELECT query, results, created_at FROM geocoding_cache ORDER BY created_at DESC LIMIT 500');
        let geoCount = 0;
        geoRes.rows.forEach(row => {
            const expiresAt = new Date(row.created_at).getTime() + GEOCODE_CACHE_TTL_MS;
            if (row.query && row.results && expiresAt > Date.now()) {
                memoryGeocoding.set(row.query, { results: row.results, expiresAt });
                geoCount++;
            }
        });
        console.log(`Successfully preloaded ${geoCount} hot geocoding queries into fast RAM cache.`);
    } catch (geoErr) {
        console.warn('Could not preload geocoding cache into RAM:', geoErr.message);
    }

  } catch (err) {
    console.warn('Failed to load global datasets from PG database to memory cache; making lazy network fallback fetch...', err.message);
    // If table is empty or query fails, run the Raw GitHub fetch in the background as a fail-safe fallback
    try {
        console.log('Fetching & parsing global carriers (fail-safe recovery)...');
        const { rows: carrierRows } = await carrierData.downloadCarrierRows({ timeoutMs: DATASET_FETCH_TIMEOUT_MS });
        for (const r of carrierRows) upsertMemoryCarrier(carrierData.recordFromRow(r));
        memoryCarriers.__stamp = Date.now();
        
        console.log('Fetching & parsing global airports (fail-safe recovery)...');
        const { rows: airportRows } = await airportData.downloadAirportRows({ timeoutMs: DATASET_FETCH_TIMEOUT_MS });
        for (const r of airportRows) {
          upsertMemoryAirport(Object.fromEntries(airportData.COLUMNS.map((c, i) => [c, r[i]])));
        }
    } catch (fallbackErr) {
        console.error('Unified preloading failed entirely:', fallbackErr);
    }
  }
};

// --- Global airport / carrier datasets ---
// One download -> validate -> replace path, shared by first-run prepopulation, the weekly scheduler
// and POST /api/jobs/refresh. A refresh never commits an empty or truncated table (REL-009): the
// parsed row count must reach a floor before the transactional TRUNCATE + INSERT runs.
const DATASET_FETCH_TIMEOUT_MS = process.env.DATASET_FETCH_TIMEOUT_MS ? parseInt(process.env.DATASET_FETCH_TIMEOUT_MS, 10) : 60000;
const GLOBAL_DATASETS = {
    airports: {
        // Names (dlubom), coordinates/country (OurAirports) and timezones (mwgg), joined in airportData.js
        table: 'global_airports',
        columns: airportData.COLUMNS,
        download: () => airportData.downloadAirportRows({ timeoutMs: DATASET_FETCH_TIMEOUT_MS }),
        // An install upgraded from the names-only table (or missing timezones) refreshes once
        needsRefresh: async () => {
            const { rows: latRows } = await pool.query('SELECT COUNT(latitude) AS count FROM global_airports');
            if (Number(latRows[0].count) === 0) return true;
            const { rows: tzRows } = await pool.query("SELECT COUNT(*) AS count FROM global_airports WHERE timezone IS NOT NULL AND timezone <> ''");
            return Number(tzRows[0].count) === 0;
        },
        minRows: () => parseInt(process.env.DATASET_MIN_AIRPORTS || '5000', 10),
    },
    carriers: {
        // IATA's register (dlubom) joined with OpenFlights ICAO codes and active flags in carrierData.js
        table: 'global_carriers',
        columns: carrierData.COLUMNS,
        download: () => carrierData.downloadCarrierRows({ timeoutMs: DATASET_FETCH_TIMEOUT_MS }),
        // The joined table has one row per code; the old one repeated codes, so the shrink guard counts codes
        countSql: 'SELECT COUNT(DISTINCT iata) AS count FROM global_carriers',
        // An install upgraded from the table without ICAO codes refreshes once so carriers get them
        needsRefresh: async () => Number((await pool.query('SELECT COUNT(icao) AS count FROM global_carriers')).rows[0].count) === 0,
        minRows: () => parseInt(process.env.DATASET_MIN_CARRIERS || '500', 10),
    },
};

function parseDatasetLines(dataset, text) {
    const rows = [];
    let skipped = 0;
    for (const line of String(text).split('\n')) {
        if (!line.trim()) continue;
        try {
            const row = dataset.toRow(JSON.parse(line));
            if (row[0]) rows.push(row); else skipped++;
        } catch (err) {
            skipped++;
        }
    }
    return { rows, skipped };
}

async function downloadDataset(dataset) {
    if (dataset.download) return dataset.download();
    const response = await fetch(dataset.url, { signal: AbortSignal.timeout(DATASET_FETCH_TIMEOUT_MS) });
    if (!response.ok) throw new Error(`${dataset.table} download failed with HTTP ${response.status}`);
    return parseDatasetLines(dataset, await response.text());
}

async function replaceDataset(dataset, rows) {
    const { rows: countRows } = await pool.query(dataset.countSql || `SELECT COUNT(*) AS count FROM ${dataset.table}`);
    const current = Number(countRows[0].count);
    const floor = Math.max(dataset.minRows(), Math.floor(current * 0.9));
    if (rows.length < floor) {
        throw new Error(`Refusing to replace ${dataset.table}: parsed ${rows.length} rows, need at least ${floor} (currently ${current})`);
    }
    await withTransaction(async (client) => {
        await client.query(`TRUNCATE TABLE ${dataset.table} RESTART IDENTITY`);
        const width = dataset.columns.length;
        for (let i = 0; i < rows.length; i += 500) {
            const chunk = rows.slice(i, i + 500);
            // Placeholders follow the rows actually inserted (skipped lines never shift them).
            const values = chunk.map((_, r) => `(${dataset.columns.map((__, c) => `$${r * width + c + 1}`).join(', ')})`);
            await client.query(`INSERT INTO ${dataset.table} (${dataset.columns.join(', ')}) VALUES ${values.join(', ')}`, chunk.flat());
        }
    });
}

async function refreshGlobalDataset(name, { onlyIfEmpty = false } = {}) {
    const dataset = GLOBAL_DATASETS[name];
    if (onlyIfEmpty) {
        const { rows } = await pool.query(`SELECT COUNT(*) AS count FROM ${dataset.table}`);
        const stale = Number(rows[0].count) > 0 && dataset.needsRefresh ? await dataset.needsRefresh() : false;
        if (Number(rows[0].count) > 0 && !stale) return { name, skippedRefresh: true };
    }
    const { rows, skipped, enriched } = await downloadDataset(dataset);
    if (skipped > 0) console.warn(`[DATASETS] ${dataset.table}: skipped ${skipped} malformed or empty lines`);
    await replaceDataset(dataset, rows);
    console.log(`[DATASETS] ${dataset.table} replaced with ${rows.length} rows.`);
    return enriched ? { name, rows: rows.length, skipped, enriched } : { name, rows: rows.length, skipped };
}

async function refreshAllGlobalDatasets(options) {
    const results = [];
    for (const name of Object.keys(GLOBAL_DATASETS)) {
        results.push(await refreshGlobalDataset(name, options));
    }
    return results;
}

/**
 * After airport data changes: fix saved flight positions that are missing or clearly wrong and forget failed
 * road/rail traces so they are tried again (airportRepair.js). Never throws; the refresh itself already succeeded.
 */
async function repairAfterRefresh() {
    const out = { repaired: { flights: 0, trips: 0, legs: 0 }, routes: 0 };
    try { out.repaired = await repairStoredAirportCoords(pool, memoryAirports); } catch (err) { console.error('[AIRPORTS] Repair after refresh failed:', err.message); }
    try { out.routes = (await retryFailedRoutes(pool, routeService)).routes; } catch (err) { console.error('[ROUTES] Clearing failed routes failed:', err.message); }
    return out;
}

// Scheduled weekly background dataset synchronization task
let schedulerInterval;

let backgroundTasksStopped = false;
const startBackgroundScheduler = () => {
  if (backgroundTasksStopped) return;
  const defaultInterval = 7 * 24 * 60 * 60 * 1000;
  const refreshIntervalMs = process.env.GLOBAL_DATA_REFRESH_MS
    ? parseInt(process.env.GLOBAL_DATA_REFRESH_MS, 10)
    : defaultInterval;
  
  console.log(`[SCHEDULER] Setting up background datasets synchronization task to run every ${refreshIntervalMs}ms.`);
  
  schedulerInterval = setInterval(async () => {
    console.log('[SCHEDULER] Running background datasets synchronization task...');
    try {
      await refreshAllGlobalDatasets();
      // Reload updated records back into RAM memory caches safely
      await loadGlobalData();
      await repairAfterRefresh();
      console.log('[SCHEDULER] Background dataset synchronization complete and RAM caches reloaded.');
    } catch (err) {
      console.error('[SCHEDULER] Failed scheduled synchronization run (existing data kept):', err.message);
    }
  }, refreshIntervalMs);
  if (schedulerInterval.unref) schedulerInterval.unref();
  strava.startPolling();
};

let refreshedAtBoot = false;
const prepopulateDatabases = async () => {
  // First run: fill empty dataset tables (existing data is left alone, except an airport table without coordinates).
  for (const name of Object.keys(GLOBAL_DATASETS)) {
    try {
      const result = await refreshGlobalDataset(name, { onlyIfEmpty: true });
      if (name === 'airports' && !result.skippedRefresh) refreshedAtBoot = true;
    } catch (err) {
      console.error(`Error pre-populating ${GLOBAL_DATASETS[name].table}:`, err);
    }
  }
};

const ready = initDb().then(() => {
  prepopulateDatabases()
    .then(() => {
      loadGlobalData()
        .then(async () => {
            if (refreshedAtBoot) await repairAfterRefresh();
            // Start background weekly datasets synchronization task once server caches are loaded
            startBackgroundScheduler();
        })
        .catch(err => console.error('Error in background data load:', err));
    })
    .catch(err => console.error('Error in prepopulating database:', err));
}).catch(err => {
  console.error('Failed to initialize database after multiple retries. Server can still start, but database operations will fail:', err.message);
});

// --- Record store (validation, ownership, concurrency, CRUD): see records.js ---
const store = createRecordStore({ pool, sendError, HttpError, EMAIL_PATTERN });
const { withTransaction, validateRecord, isTripParticipant, withNextVersion, bulkUpsert } = store;

// --- Workspace settings reader (shared by auth, proxies and settings) ---
const readWorkspaceSettings = async (client = pool) => {
    const { rows } = await client.query(`SELECT data FROM settings WHERE key = 'workspace'`);
    return rows.length > 0 ? rows[0].data : {};
};

// Workspace settings and third-party secrets: see settings.js
const { SECRET_MASK, dropObsoleteSettings, invalidateSecretsCache, workspaceSecret } = registerSettingsRoutes(app, {
    requireAdmin, sendError, withTransaction, readWorkspaceSettings, modulesProblem: modules.settingsProblem,
});

// City areas for the 3D city map (built offline by tools/city-areas): see mapAreas.js
registerMapAreaRoutes(app, { sendError, requireAdmin });

// Optional local PMTiles map library inventory and admin management: see mapLibrary.js
registerMapLibraryRoutes(app, { sendError, requireAdmin });

// Privacy-aware public map snapshot links: see sharedMap.js
registerSharedMapRoutes(app, { pool, sendError, withTransaction });

const aviationPolicyEngine = require('./aviationProviders.js').createPolicyEngine({ pool });
// External-service proxies and the airport/carrier lookups: see proxy.js
const { routeService } = registerProxyRoutes(app, {
    pool, logger, sendError, requireAdmin, readWorkspaceSettings, workspaceSecret, SECRET_MASK,
  FLIGHT_CACHE_TTL_MS, CACHE_MAX_ENTRIES, FLIGHT_FETCH_TIMEOUT_MS, GEOCODE_CACHE_TTL_MS,
  flightCache, memoryAirports, memoryCarriers, memoryGeocoding, openSkyCache, BoundedMap, HttpError, EXTERNAL_FETCH_TIMEOUT_MS,
  aviationPolicyEngine,
});

// Aviation intelligence providers, METAR weather, durable monitor & event routes (Phase 3)
const aviation = registerAviationRoutes(app, {
    pool, requireAdmin, sendError, readWorkspaceSettings, withTransaction, withNextVersion, invalidateSecretsCache, workspaceSecret, memoryAirports,
    policyEngine: aviationPolicyEngine,
    onEventCreated: (ev) => {
        if (!ev?.userId || ev.userId === 'workspace') return;
        return push.notifyUser(ev.userId, {
            title: ev.title || 'Flight update',
            body: ev.detail || '',
            url: ev.tripId ? `/trip/${encodeURIComponent(ev.tripId)}` : '/flights',
            tag: `flight-${ev.eventType || 'update'}`,
        });
    },
});

// --- Calendar subscription feed ---
// The feed URL carries a random, rotatable per-user token instead of the (guessable) user id, so
// knowing someone's email no longer reveals their travel plans. Text is escaped per RFC 5545.
const CALENDAR_TOKEN_PATTERN = /^[0-9a-f]{48}$/;
const newCalendarToken = () => crypto.randomBytes(24).toString('hex');

// The feed is built by icsFeed.mjs, the same module the app uses for its own .ics files. It is an ES module,
// so a CommonJS server loads it with import(); the promise is awaited on first use.
const icsFeedModule = import('./icsFeed.mjs');

// Returns (creating on first use) the signed-in user's feed token.
app.get('/api/calendar/token', async (req, res) => {
    try {
        const token = await withTransaction(async (client) => {
            const { rows } = await client.query(`SELECT data FROM users WHERE id = $1`, [req.user.id]);
            if (rows.length === 0) throw new HttpError(404, 'User not found');
            const user = rows[0].data;
            if (CALENDAR_TOKEN_PATTERN.test(user.calendarToken || '')) return user.calendarToken;
            const updated = { ...user, calendarToken: newCalendarToken() };
            await client.query(`UPDATE users SET data = $2 WHERE id = $1`, [user.id, JSON.stringify(updated)]);
            return updated.calendarToken;
        });
        res.json({ token });
    } catch (err) {
        if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
        sendError(res, err, 500, 'Failed to read calendar link');
    }
});

// Invalidates the previous feed URL (e.g. after sharing it by mistake).
app.post('/api/calendar/token/rotate', async (req, res) => {
    try {
        const token = await withTransaction(async (client) => {
            const { rows } = await client.query(`SELECT data FROM users WHERE id = $1`, [req.user.id]);
            if (rows.length === 0) throw new HttpError(404, 'User not found');
            const updated = { ...rows[0].data, calendarToken: newCalendarToken() };
            await client.query(`UPDATE users SET data = $2 WHERE id = $1`, [updated.id, JSON.stringify(updated)]);
            return updated.calendarToken;
        });
        res.json({ token });
    } catch (err) {
        if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
        sendError(res, err, 500, 'Failed to reset calendar link');
    }
});

// What the person's "What to sync" panel remembers. The feed URL itself carries the choice as query
// parameters (one URL = one configuration, see icsFeed.mjs), so this only restores the panel.
app.get('/api/calendar/prefs', async (req, res) => {
    try {
        const { parseFeedOptions } = await icsFeedModule;
        const { rows } = await pool.query(`SELECT data FROM users WHERE id = $1`, [req.user.id]);
        if (rows.length === 0) return res.status(404).json({ error: 'User not found' });
        res.json({ options: parseFeedOptions(rows[0].data.calendarFeed || {}) });
    } catch (err) {
        sendError(res, err, 500, 'Failed to read calendar options');
    }
});

app.put('/api/calendar/prefs', async (req, res) => {
    try {
        const { parseFeedOptions } = await icsFeedModule;
        const options = parseFeedOptions(req.body && typeof req.body === 'object' ? req.body : {});
        await withTransaction(async (client) => {
            const { rows } = await client.query(`SELECT data FROM users WHERE id = $1`, [req.user.id]);
            if (rows.length === 0) throw new HttpError(404, 'User not found');
            await client.query(`UPDATE users SET data = $2 WHERE id = $1`, [req.user.id, JSON.stringify({ ...rows[0].data, calendarFeed: options })]);
        });
        res.json({ options });
    } catch (err) {
        if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
        sendError(res, err, 500, 'Failed to save calendar options');
    }
});

// Public (token-authenticated) feed for calendar apps. Calendar apps poll it often, so a finished feed is kept
// for a short time per link and options, and answers If-None-Match with 304.
const FEED_CACHE_MS = 30_000;
const FEED_CACHE_MAX = 200;
const feedCache = new Map();
const FEED_PLACEHOLDER_TIME = Date.UTC(2026, 0, 1);
let cachedServerPlaceResolver = { stamp: null, size: -1, fn: null };

const tzFromGeoResults = (results) => {
    const arr = Array.isArray(results) ? results : (Array.isArray(results?.results) ? results.results : []);
    for (const item of arr) {
        const tz = item?.timezone || item?.tz;
        if (typeof tz === 'string' && tz.includes('/')) return tz;
    }
    return undefined;
};

const collectPlaceKeys = (trips) => {
    const keys = new Set();
    const add = (raw) => {
        if (typeof raw !== 'string') return;
        const s = raw.trim().toLowerCase();
        if (!s) return;
        keys.add(s);
        const parts = s.split(',').map(p => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
            keys.add(parts.slice(-2).join(', '));
            keys.add(parts[parts.length - 1]);
            keys.add(parts[parts.length - 2]);
        }
    };
    for (const trip of Array.isArray(trips) ? trips : []) {
        if (!trip || typeof trip !== 'object') continue;
        add(trip.location);
        for (const loc of Array.isArray(trip.locations) ? trip.locations : []) add(loc?.name);
        for (const t of Array.isArray(trip.transports) ? trip.transports : []) {
            if (!t) continue;
            if ((t.mode || 'Flight') !== 'Flight') { add(t.origin); add(t.destination); }
        }
        for (const a of Array.isArray(trip.accommodations) ? trip.accommodations : []) add(a?.address);
        for (const a of Array.isArray(trip.activities) ? trip.activities : []) add(a?.location);
    }
    return [...keys];
};

app.get('/api/calendar/:token/feed.ics', async (req, res) => {
    const { token } = req.params;
    if (!CALENDAR_TOKEN_PATTERN.test(token)) return res.status(404).send('Not found');
    try {
        const { buildFeed, parseFeedOptions, feedOptionsToQuery, createPlaceTzResolver, singleCountryZone } = await icsFeedModule;
        const options = parseFeedOptions(req.query);
        const proto = String(req.get('x-forwarded-proto') || req.protocol).split(',')[0].trim();
        const baseUrl = (process.env.PUBLIC_URL || `${proto}://${req.get('host') || 'localhost'}`).replace(/\/+$/, '');
        const key = `${token}|${feedOptionsToQuery(options)}|${baseUrl}`;
        // The token is checked on every request, cached or not, so a rotated token or a removed account stops
        // working at once instead of when the cache entry expires.
        const { rows: userRows } = await pool.query(`SELECT data FROM users WHERE data->>'calendarToken' = $1 LIMIT 1`, [token]);
        if (userRows.length === 0) return res.status(404).send('Not found');
        const user = userRows[0].data;
        let entry = feedCache.get(key);
        if (!entry || entry.expires < Date.now()) {
            const { rows } = await pool.query(`SELECT data FROM trips`);
            const trips = rows.map(r => r.data).filter(t => t && Array.isArray(t.participants) && t.participants.includes(user.id));

            const entitlements = new Map();
            let leave = [];
            if (options.leave) {
                const { rows: ent } = await pool.query(`SELECT data FROM entitlements`);
                ent.forEach(r => entitlements.set(r.data.id, r.data.name));
                const { rows: lv } = await pool.query(`SELECT data FROM leave WHERE data->>'memberId' = $1`, [user.id]);
                leave = lv.map(r => r.data);
            }
            let holidayCalendars = [];
            let holidayWorkingDays = [1, 2, 3, 4, 5];
            const keyOfId = (id) => String(id || '').replace(/-\d{4}$/, '').toUpperCase();
            const followed = Array.isArray(user.holidayCalendars)
                ? user.holidayCalendars.map(k => String(k).toUpperCase())
                : (Array.isArray(user.holidayConfigIds) ? user.holidayConfigIds.map(keyOfId) : []);
            if (options.holidays && followed.length > 0) {
                const [{ rows: cfg }, workspace] = await Promise.all([
                    pool.query('SELECT data FROM configs'), readWorkspaceSettings(),
                ]);
                holidayCalendars = cfg.map(r => r.data).filter(c => c &&
                    followed.includes(String(c.region || c.countryCode || '').toUpperCase()));
                if (Array.isArray(user.workingDays) && user.workingDays.length) holidayWorkingDays = user.workingDays;
                else if (Array.isArray(workspace?.workingDays) && workspace.workingDays.length) holidayWorkingDays = workspace.workingDays;
            }

            // DTSTAMP/LAST-MODIFIED come from the records (updatedAt), never from the clock, so an unchanged feed is byte-identical.
            const newest = [...trips, ...leave, ...holidayCalendars].reduce((m, t) => Math.max(m, Date.parse(t.updatedAt) || 0), 0);
            const generatedAt = newest || FEED_PLACEHOLDER_TIME;

            // Batch-read cached geocoding results from PG for any trip places not already in RAM (no external HTTP calls).
            const nowMs = Date.now();
            const pgGeoTz = new Map();
            const missingKeys = collectPlaceKeys(trips)
                .filter(k => {
                    const hit = memoryGeocoding.get(k);
                    return !(hit && hit.expiresAt > nowMs);
                })
                .slice(0, 200);
            if (missingKeys.length > 0) {
                try {
                    const placeholders = missingKeys.map((_, i) => `$${i + 1}`).join(', ');
                    const { rows: geoRows } = await pool.query(
                        `SELECT query, results FROM geocoding_cache WHERE query IN (${placeholders})`,
                        missingKeys
                    );
                    for (const row of geoRows) {
                        const tz = tzFromGeoResults(row.results);
                        if (tz && row.query) pgGeoTz.set(String(row.query).toLowerCase(), tz);
                    }
                } catch { /* geocoding_cache is best-effort enrichment */ }
            }

            const airportStamp = memoryAirports.__stamp || 0;
            if (!cachedServerPlaceResolver.fn || cachedServerPlaceResolver.stamp !== airportStamp || cachedServerPlaceResolver.size !== memoryAirports.size) {
                cachedServerPlaceResolver = {
                    stamp: airportStamp,
                    size: memoryAirports.size,
                    fn: createPlaceTzResolver({ airports: memoryAirports.values() }),
                };
            }
            const lookupGeoTz = (q) => {
                const k = String(q || '').trim().toLowerCase();
                if (!k) return undefined;
                const ram = memoryGeocoding.get(k);
                if (ram && ram.expiresAt > nowMs) {
                    const tz = tzFromGeoResults(ram.results);
                    if (tz) return tz;
                }
                return pgGeoTz.get(k);
            };

            const body = buildFeed(trips, options, {
                now: generatedAt, baseUrl,
                airportTz: (iata) => {
                    const ap = memoryAirports.get(String(iata || '').toUpperCase());
                    return ap?.timezone || singleCountryZone(ap?.country_code);
                },
                airportName: (iata) => memoryAirports.get(String(iata || '').toUpperCase())?.airport_name || '',
                placeTz: (place, coords) => cachedServerPlaceResolver.fn(place, coords, lookupGeoTz),
                entitlementName: (id) => entitlements.get(id) || '',
                holidayCalendars,
                holidayWorkingDays,
                holidayWeekendRule: user.holidayWeekendRule,
                leave,
            });
            entry = { body, etag: `"${crypto.createHash('sha1').update(body).digest('hex')}"`, modified: new Date(generatedAt).toUTCString(), expires: Date.now() + FEED_CACHE_MS };
            if (feedCache.size >= FEED_CACHE_MAX) feedCache.clear();
            feedCache.set(key, entry);
        }
        res.set('ETag', entry.etag);
        res.set('Last-Modified', entry.modified);
        res.set('Cache-Control', 'private, max-age=0, must-revalidate');
        if (req.headers['if-none-match'] === entry.etag) return res.status(304).end();
        res.set('Content-Type', 'text/calendar;charset=utf-8');
        res.set('Content-Disposition', 'inline; filename="wandergrid.ics"');
        res.send(entry.body);
    } catch (err) {
        console.error("Calendar Feed Error", err);
        res.status(500).send("Error generating calendar");
    }
});

// Health Check
// Public liveness/readiness probe: status only. Connection errors and pool statistics are logged,
// never returned to anonymous callers (SEC-015).
app.get('/api/health', async (req, res) => {
    try {
        await pool.query('SELECT 1');
        res.json({ status: dbReady ? 'ok' : 'initializing' });
    } catch (err) {
        console.error('Health check: database unreachable', err);
        res.status(503).json({ status: 'error' });
    }
});

// Authentication, demo, password reset, sessions and the member roster: see auth.js
registerAuthRoutes(app, {
    pool, sendError, requireAdmin, signSession, toPublicUser, hashPassword, verifyPassword, validatePasswordPolicy,
    safeEqualHex, HASH_PREFIX, EMAIL_PATTERN, BoundedMap, HttpError, readWorkspaceSettings,
    withTransaction, validateRecord, isTripParticipant, withNextVersion, bulkUpsert,
});

// Record collections and /api/batch: see recordRoutes.js
registerRecordRoutes(app, { store, requireAdmin, sharedTrip, sendError, pool, HttpError });

// Strava API sync for Hike, Bike, Run (connect, sync from a day, webhook or polling): see strava.js
const strava = registerStravaRoutes(app, {
    pool, store, requireAdmin, sendError, HttpError, BoundedMap, readWorkspaceSettings, workspaceSecret, EXTERNAL_FETCH_TIMEOUT_MS,
    movesEnabled: () => modules.moduleEnabled('activities'),
});

// Optional Web Push notifications (VAPID keys & per-user subscriptions): see push.js
const push = registerPushRoutes(app, { pool, sendError, EXTERNAL_FETCH_TIMEOUT_MS });

// Background jobs, backup, restore and wipe: see jobs.js
const { activeJobs, runBackgroundJob } = registerJobRoutes(app, {
    pool, sendError, requireAdmin, withTransaction, bulkUpsert, loadGlobalData, refreshAllGlobalDatasets, repairAfterRefresh, tripKind,
  isStoredPasswordHash, hashPassword, removeSensitiveData, SECRET_MASK, dropObsoleteSettings, invalidateSecretsCache, HttpError, BoundedMap,
});


// Trip Studio (D-13): destination packs, the catalog read API and personal drafts. See tripStudio/routes.js.
const studio = registerTripStudioRoutes(app, { pool, sendError, requireAdmin, withTransaction: store.withTransaction, runBackgroundJob, HttpError, routeService });
// No-key open sources (+ optional Ticketmaster live events): Wikivoyage, travel advice, forecasts, public transport (tripStudio/openSources.js).
const studioOpen = registerStudioOpenRoutes(app, { pool, sendError, BoundedMap, workspaceSecret });
// Phase 4: live place details from Tripadvisor, Google Maps and Wikipedia (tripStudio/providers.js).
registerStudioProviderRoutes(app, {
    pool, sendError, workspaceSecret, readWorkspaceSettings, BoundedMap, open: studioOpen,
    readPlace: async (id) => (await pool.query("SELECT data FROM catalog_entities WHERE kind = 'place' AND id = $1", [String(id)])).rows[0]?.data || null,
});
// Packs built in the app from open sources by written rules (WG-29, D-34): admin drafts (tripStudio/packDrafts.js).
const packDrafts = require('./tripStudio/packDrafts')(app, { pool, sendError, requireAdmin, HttpError, installPack: studio.installPack, bundledIds: studio.bundledIds, workspaceSecret, logger });
app.get('/api/studio/drafts', store.getResources('studio_drafts'));
app.post('/api/studio/drafts', store.createResource('studio_drafts'));
app.put('/api/studio/drafts/:id', store.updateResource('studio_drafts'));
app.delete('/api/studio/drafts/:id', store.deleteResource('studio_drafts'));
ready.then(() => {
    studio.recoverInterrupted();
    packDrafts.recoverInterrupted();
    attachments.startSweeping();
    aviation.startMonitorLoop();
});

// Places (WG-03): shared place identities, nearby search, match preview and merge (places/routes.js), and each
// member's own saved places (owner-only, generic record routes).
registerPlaceRoutes(app, { pool, sendError, withTransaction: store.withTransaction, HttpError });
registerHeritageRoutes(app, { pool, sendError, withTransaction: store.withTransaction, HttpError });
// Attached files (WG-30, C-06): owner-only originals in a mounted folder (ATTACHMENTS_DIR), outside the DB and backups.
const attachments = require('./attachments/attachments')(app, { pool, sendError, HttpError, store });
// Place capture (WG-05): expands short map links (allowlisted hosts, public addresses only; places/linkResolver.js).
registerLinkRoute(app, { sendError });
app.get('/api/saved-places', store.getResources('saved_places'));
app.post('/api/saved-places', store.createResource('saved_places'));
app.put('/api/saved-places/:id', store.updateResource('saved_places'));
app.delete('/api/saved-places/:id', store.deleteResource('saved_places'));
// Visits and collections (WG-04): owner-only records, plus a collection's resolved places.
for (const [path, table] of [['visits', 'visits'], ['collections', 'collections'], ['planned-routes', 'planned_routes'], ['journal', 'journal_entries']]) {
    app.get(`/api/${path}`, store.getResources(table));
    app.post(`/api/${path}`, store.createResource(table));
    app.put(`/api/${path}/:id`, store.updateResource(table));
    app.delete(`/api/${path}/:id`, store.deleteResource(table));
}
registerCollectionRoutes(app, { pool, sendError });
registerAtlasRegionRoutes(app, { sendError, requireAdmin, fetchUpstream, EXTERNAL_FETCH_TIMEOUT_MS });
// Discover nearby (WG-06): library, packs, and OpenStreetMap/Wikipedia on request; see discovery/discovery.js.
registerDiscoveryRoutes(app, { pool, sendError, BoundedMap, routeService });
// Planned routes (WG-12): owner-only records above; heights from Open-Meteo on request (outdoor/elevation.js).
registerElevationRoute(app, { sendError, BoundedMap });
// Dawarich location history (WG-20): a member's own, per trip, on request (dawarich/dawarich.js).
registerDawarichRoutes(app, { pool, store, sendError, readWorkspaceSettings });

// Last-resort error handler: async failures and body-parser errors become JSON responses
// instead of hung requests or a crashed process.
app.use('/api', (err, req, res, next) => {
    if (res.headersSent) return next(err);
    const status = Number(err.status || err.statusCode) || 500;
    if (status === 413) return res.status(413).json({ error: 'Request is too large' });
    if (status === 400 && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'Request body is not valid JSON' });
    sendError(res, err, status >= 400 && status < 600 ? status : 500, 'An unexpected error occurred');
});

// Serve React App
app.get('*', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate, proxy-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.sendFile(path.join(__dirname, 'client_build', 'index.html'));
});

// Listen only when run directly (`node server.js`); tests import `app` and listen themselves.
let server = null;
const start = (port = PORT) => {
    server = app.listen(port, () => {
        console.log(`Server running on port ${server.address().port}`);
    });
    return server;
};
if (require.main === module) start();

const stopBackgroundTasks = () => { backgroundTasksStopped = true; if (schedulerInterval) clearInterval(schedulerInterval); strava.stopPolling(); aviation.stopMonitorLoop(); };

module.exports = { app, pool, ready, start, stopBackgroundTasks };

// --- Graceful Shutdown Handler ---
const gracefulShutdown = async (signal) => {
    console.warn(`[SYSTEM] Received ${signal}. Initiating graceful shutdown...`);
    
    // Clear any active background scheduler timer to release the Node.js event line
    if (schedulerInterval) {
        clearInterval(schedulerInterval);
        console.log('[SYSTEM] Background scheduler dataset refresh timer cleared.');
    }
    aviation.stopMonitorLoop();

    // Stop accepting new connections and wait (bounded) for in-flight requests to finish before the
    // pool is closed, so a deploy doesn't cut off a restore or multi-step save mid-way (REL-016).
    if (server) {
        const drainMs = process.env.SHUTDOWN_DRAIN_MS ? parseInt(process.env.SHUTDOWN_DRAIN_MS, 10) : 10000;
        await new Promise((resolve) => {
            const timer = setTimeout(() => {
                console.warn(`[SYSTEM] Requests still open after ${drainMs}ms; closing them.`);
                server.closeAllConnections?.();
                resolve();
            }, drainMs);
            server.close(() => {
                clearTimeout(timer);
                console.log('[SYSTEM] Active HTTP server sessions closed.');
                resolve();
            });
            server.closeIdleConnections?.();
        });
    }

    // Terminate connection pools cleanly
    try {
        await pool.end();
        console.log('[SYSTEM] PostgreSQL connection pool terminated cleanly.');
    } catch (err) {
        console.error('[SYSTEM] Error closing database connection pool:', err.message);
    }

    console.warn('[SYSTEM] Graceful shutdown completed. Exiting.');
    process.exit(0);
};

// Listen for lifecycle signals emitted by modern orchestration engines (e.g., Kubernetes, Cloud Run, Docker)
process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

module.exports.gracefulShutdown = gracefulShutdown;
// Internals exercised directly by the API test-suite.
module.exports.__test = { routeService, strava, push, BoundedMap, GLOBAL_DATASETS, parseDatasetLines, refreshGlobalDataset, activeJobs, loadGlobalData, repairAfterRefresh, memoryAirports };
