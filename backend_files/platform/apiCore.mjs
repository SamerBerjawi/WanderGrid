// API platform (WG-01, decision D-20): the scopes a personal API token can carry, which routes each scope opens, the
// optional modules of the app and which routes each module owns. Pure and dependency-free: the server, the app and
// the tests read the same lists (like icsFeed.mjs).

/** Current version of the external API contract. `/api/v1/...` is the documented prefix; `/api/...` stays for the app. */
export const API_VERSION = 1;
export const API_PREFIX = '/api/v1';

/** Personal API tokens: `wgt_` and 43 base64url characters (32 random bytes). */
export const TOKEN_PREFIX = 'wgt_';
export const TOKEN_PATTERN = /^wgt_[A-Za-z0-9_-]{43}$/;
export const TOKEN_LIMITS = Object.freeze({ nameLength: 60, activePerUser: 20, expiryDays: [7, 30, 90, 365], defaultExpiryDays: 90 });

/** Scopes exist only for resources that exist (roadmap WG-01). Write scopes do not include read. */
export const API_SCOPES = Object.freeze([
    { id: 'trips:read', label: 'Read trips', description: 'Trips you can see, with their plans' },
    { id: 'trips:write', label: 'Change trips', description: 'Create, edit and delete trips you may edit' },
    { id: 'flights:read', label: 'Read flights', description: 'Flights you can see' },
    { id: 'places:read', label: 'Read places', description: 'The places library, your saved places and collections' },
    { id: 'places:write', label: 'Change places', description: 'Add and edit places, saved places and collections' },
    { id: 'visits:read', label: 'Read visits', description: 'Your visits' },
    { id: 'visits:write', label: 'Change visits', description: 'Record, edit and delete your visits' },
    { id: 'activities:read', label: 'Read activities', description: 'Your activities and the shared ones' },
]);
export const SCOPE_IDS = Object.freeze(API_SCOPES.map(s => s.id));

const ID = '[^/]+';
const rule = (method, path, scope) => ({ method, path, scope, re: new RegExp(`^${path.replace(/:id\b/g, ID)}/?$`) });

/**
 * The only routes a token may call, each with the scope it needs (null: any valid token). Everything else, including
 * every admin route, token management and settings, answers 403 to a token whatever the user's role.
 */
export const SCOPE_RULES = Object.freeze([
    rule('GET', '/api/auth/me', null),
    rule('GET', '/api/openapi.json', null),
    rule('GET', '/api/trips', 'trips:read'),
    rule('POST', '/api/trips', 'trips:write'),
    rule('PUT', '/api/trips/:id', 'trips:write'),
    rule('DELETE', '/api/trips/:id', 'trips:write'),
    rule('GET', '/api/flights', 'flights:read'),
    rule('GET', '/api/places', 'places:read'),
    rule('GET', '/api/places/near', 'places:read'),
    rule('GET', '/api/places/:id', 'places:read'),
    rule('POST', '/api/places/match', 'places:read'),
    rule('GET', '/api/discover', 'places:read'),
    rule('POST', '/api/discover/area', 'places:read'),
    rule('POST', '/api/places', 'places:write'),
    rule('PUT', '/api/places/:id', 'places:write'),
    rule('POST', '/api/places/heritage', 'places:write'),
    rule('GET', '/api/saved-places', 'places:read'),
    rule('POST', '/api/saved-places', 'places:write'),
    rule('PUT', '/api/saved-places/:id', 'places:write'),
    rule('DELETE', '/api/saved-places/:id', 'places:write'),
    rule('GET', '/api/collections', 'places:read'),
    rule('GET', '/api/collections/:id/places', 'places:read'),
    rule('POST', '/api/collections', 'places:write'),
    rule('PUT', '/api/collections/:id', 'places:write'),
    rule('DELETE', '/api/collections/:id', 'places:write'),
    rule('GET', '/api/visits', 'visits:read'),
    rule('POST', '/api/visits', 'visits:write'),
    rule('PUT', '/api/visits/:id', 'visits:write'),
    rule('DELETE', '/api/visits/:id', 'visits:write'),
    rule('GET', '/api/activities', 'activities:read'),
    rule('GET', '/api/activities/:id', 'activities:read'),
]);

/** Maps `/api/v1/x` to `/api/x`; other paths are returned unchanged. */
export function canonicalApiPath(path) {
    const p = String(path || '');
    if (p === API_PREFIX) return '/api';
    return p.startsWith(`${API_PREFIX}/`) ? `/api${p.slice(API_PREFIX.length)}` : p;
}

/**
 * What a token needs for this request: `{ allowed: false }` when tokens may not call the route at all, otherwise
 * `{ allowed: true, scope }` (scope null = any token). HEAD counts as GET.
 */
export function tokenAccess(method, path) {
    const m = String(method || '').toUpperCase() === 'HEAD' ? 'GET' : String(method || '').toUpperCase();
    const p = canonicalApiPath(path);
    // A literal route wins over a pattern (`/api/places/near` is not a place id).
    const hits = SCOPE_RULES.filter(r => r.method === m && r.re.test(p));
    if (!hits.length) return { allowed: false, scope: null };
    const exact = hits.find(r => r.path === p) || hits[0];
    return { allowed: true, scope: exact.scope };
}

export const hasScope = (scopes, scope) => scope === null || (Array.isArray(scopes) && scopes.includes(scope));

/** Problem with a token request body ({ name, scopes, expiresInDays }), or null. */
export function tokenRequestProblem(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Body must be a JSON object';
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name) return 'Give the token a name';
    if (name.length > TOKEN_LIMITS.nameLength) return `The name is at most ${TOKEN_LIMITS.nameLength} characters`;
    if (!Array.isArray(body.scopes) || !body.scopes.length) return 'Choose at least one scope';
    const unknown = body.scopes.find(s => !SCOPE_IDS.includes(s));
    if (unknown !== undefined) return `Unknown scope: ${String(unknown).slice(0, 40)}`;
    if (body.expiresInDays !== undefined && !TOKEN_LIMITS.expiryDays.includes(body.expiresInDays)) {
        return `expiresInDays must be one of ${TOKEN_LIMITS.expiryDays.join(', ')}`;
    }
    return null;
}

/** active, expired or revoked, at `now` (ms). */
export function tokenState(token, now = Date.now()) {
    if (!token) return 'revoked';
    if (token.revokedAt) return 'revoked';
    if (token.expiresAt && Date.parse(token.expiresAt) <= now) return 'expired';
    return 'active';
}

/* ------------------------------------------------------------ modules ------------------------------------------------------------ */

/**
 * Optional parts of the app. Core parts (Dashboard, Trips, Flights, Calendar and leave, Atlas and places, Settings)
 * are not listed: they cannot be turned off. `requires` names other optional modules a module needs; `routes` are
 * the API paths it owns (prefixes), whose changes are refused while it is off. Reading stays allowed, so data is
 * never hidden from export or deleted by turning a module off.
 */
export const MODULES = Object.freeze([
    {
        id: 'activities', label: 'Moves', path: '/activities',
        description: 'Runs, rides and hikes: imports, Strava sync and the activity map',
        requires: [], routes: ['/api/activities', '/api/strava', '/api/planned-routes', '/api/outdoor'],
        // Disconnecting Strava stays possible while Moves is off; so does taking a map link down below.
        // Strava's webhook is acknowledged (and its event dropped, strava.js) so Strava does not drop the subscription.
        writeAllowed: [{ method: 'DELETE', path: '/api/strava/connection' }, { method: 'POST', path: '/api/strava/webhook' }],
    },
    {
        id: 'studio', label: 'Trip Studio', path: '/studio',
        description: 'Destination packs, the planner and its outside sources',
        requires: [], routes: ['/api/studio'], writeAllowed: [],
    },
    {
        id: 'map', label: 'Map', path: '/map',
        description: 'The full-screen map and its share links',
        // 3D city areas are not listed: the Moves map builds them too.
        requires: [], routes: ['/api/map/shares'], writeAllowed: [{ method: 'DELETE', path: '/api/map/shares/:id' }],
    },
]);
export const MODULE_IDS = Object.freeze(MODULES.map(m => m.id));

const WRITE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);
const pathMatches = (pattern, path) => new RegExp(`^${pattern.replace(/:id\b/g, ID)}/?$`).test(path);
const under = (path, prefix) => path === prefix || path.startsWith(`${prefix}/`);

/** The workspace's turned-off modules, from its settings (unknown ids are ignored). */
export function disabledModules(settings) {
    const list = settings && settings.modules && Array.isArray(settings.modules.disabled) ? settings.modules.disabled : [];
    return MODULE_IDS.filter(id => list.includes(id));
}

export const isModuleEnabled = (settings, id) => !disabledModules(settings).includes(id);

/** The module whose change this request is, or null (reads are never blocked). */
export function moduleForWrite(method, path, registry = MODULES) {
    const m = String(method || '').toUpperCase();
    if (!WRITE_METHODS.has(m)) return null;
    const p = canonicalApiPath(path);
    for (const mod of registry) {
        if (!mod.routes.some(prefix => under(p, prefix))) continue;
        if (mod.writeAllowed.some(w => w.method === m && pathMatches(w.path, p))) return null;
        return mod.id;
    }
    return null;
}

/**
 * Problem with a `modules` settings value, or null. A module cannot be off while an enabled module requires it.
 * `registry` is for tests.
 */
export function modulesProblem(value, registry = MODULES) {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'object' || Array.isArray(value)) return 'modules must be an object';
    const disabled = value.disabled;
    if (disabled === undefined) return null;
    if (!Array.isArray(disabled) || !disabled.every(id => typeof id === 'string')) return 'modules.disabled must be a list of module ids';
    const ids = registry.map(m => m.id);
    const unknown = disabled.find(id => !ids.includes(id));
    if (unknown !== undefined) return `Unknown module: ${unknown.slice(0, 40)}`;
    for (const mod of registry) {
        if (disabled.includes(mod.id)) continue;
        const missing = mod.requires.find(dep => disabled.includes(dep));
        if (missing) return `${mod.label} needs ${registry.find(m => m.id === missing).label}: turn ${mod.label} off first`;
    }
    return null;
}
