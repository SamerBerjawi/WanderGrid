'use strict';
// OpenAPI 3.1 description of the external API (WG-01, D-20), built from the same route list that decides what a token
// may call (apiCore.mjs SCOPE_RULES), so the document cannot list a route tokens cannot use or miss one they can.
// Served to signed-in members and to any valid token at GET /api/v1/openapi.json. The API tests check real
// responses against these schemas (test/api/apiPlatform.test.js).
const coreModule = import('./apiCore.mjs');

const ref = (name) => ({ $ref: `#/components/schemas/${name}` });
const list = (name) => ({ type: 'array', items: ref(name) });
const json = (schema) => ({ content: { 'application/json': { schema } } });
const idParam = { name: 'id', in: 'path', required: true, schema: { type: 'string' } };
const query = (name, schema, description) => ({ name, in: 'query', required: false, schema, description });
const PAGING = [
    query('limit', { type: 'integer', minimum: 1 }, 'Return at most this many records (after access checks).'),
    query('offset', { type: 'integer', minimum: 0 }, 'Skip this many records (after access checks).'),
    query('sort', { type: 'string', enum: ['asc', 'desc'] }, 'Order by date (trips: startDate, flights: departureDate, activities: startTime).'),
];
const DATES = [
    query('after', { type: 'string' }, 'Only records on or after this date (YYYY-MM-DD).'),
    query('before', { type: 'string' }, 'Only records on or before this date (YYYY-MM-DD).'),
];

// A record of the generic collections: an id, a version for optimistic concurrency, and fields of its kind.
const record = (description, required = ['id'], properties = {}) => ({
    type: 'object', description, required,
    properties: { id: { type: 'string' }, version: { type: 'integer' }, updatedAt: { type: 'string' }, ...properties },
    additionalProperties: true,
});

const SCHEMAS = {
    Error: { type: 'object', required: ['error'], properties: { error: { type: 'string' }, scope: { type: 'string' }, module: { type: 'string' } } },
    Deleted: { type: 'object', required: ['success'], properties: { success: { type: 'boolean' } } },
    User: {
        type: 'object', required: ['id', 'email', 'role'],
        properties: { id: { type: 'string' }, email: { type: 'string' }, name: { type: 'string' }, role: { type: 'string', enum: ['Admin', 'Partner', 'Child'] } },
        additionalProperties: true,
    },
    Trip: record('A trip and its plan. See docs/API.md for the main fields.', ['id', 'name'], {
        name: { type: 'string' }, startDate: { type: 'string' }, endDate: { type: 'string' }, status: { type: 'string' },
        privacy: { type: 'string' }, participants: { type: 'array', items: { type: 'string' } },
    }),
    Flight: record('A flight.', ['id'], { departureDate: { type: 'string' }, tripId: { type: ['string', 'null'] } }),
    Activity: record('A run, ride, hike or other activity.', ['id'], {
        sport: { type: 'string' }, startTime: { type: 'string' }, ownerId: { type: 'string' }, shared: { type: 'boolean' },
    }),
    Place: record('A place in the shared library (D-17).', ['id', 'name', 'lat', 'lon'], {
        name: { type: 'string' }, lat: { type: 'number' }, lon: { type: 'number' }, category: { type: 'string' },
        countryCode: { type: 'string' }, locality: { type: 'string' }, mergedInto: { type: ['string', 'null'] },
        designations: { type: 'array', description: 'Heritage designations read from Wikidata (P1435)', items: { type: 'object', required: ['qid', 'label', 'worldHeritage', 'source', 'read'], properties: { qid: { type: 'string' }, label: { type: 'string' }, worldHeritage: { type: 'boolean' }, source: { type: 'string' }, read: { type: 'string', format: 'date' } } } },
        designationsRead: { type: ['string', 'null'], format: 'date' },
    }),
    HeritageRead: { type: 'object', required: ['read', 'skipped', 'places'], properties: { read: { type: 'integer' }, skipped: { type: 'integer' }, places: { type: 'array', items: ref('Place') } } },
    PlaceNear: { type: 'object', required: ['place', 'distanceM'], properties: { place: ref('Place'), distanceM: { type: 'number' } } },
    PlaceMatches: {
        type: 'object', required: ['matches'],
        properties: {
            matches: {
                type: 'array',
                items: {
                    type: 'object', required: ['verdict', 'place'],
                    properties: { verdict: { type: 'string', enum: ['same', 'maybe', 'different'] }, distanceM: { type: ['number', 'null'] }, place: ref('Place') },
                },
            },
        },
    },
    Discovery: {
        type: 'object', required: ['center', 'radiusM', 'results', 'sources'],
        properties: {
            center: { type: 'object', required: ['lat', 'lon'], properties: { lat: { type: 'number' }, lon: { type: 'number' } } },
            radiusM: { type: 'number' }, liveRadiusM: { type: 'number' },
            results: {
                type: 'array',
                items: {
                    type: 'object', required: ['key', 'name', 'lat', 'lon', 'distanceM', 'sources', 'why', 'refs'],
                    properties: {
                        key: { type: 'string' }, name: { type: 'string' }, lat: { type: 'number' }, lon: { type: 'number' },
                        category: { type: ['string', 'null'] }, tier: { type: ['string', 'null'], enum: ['iconic', 'highlight', 'hidden-gem', 'standard', null] },
                        distanceM: { type: 'number' }, placeId: { type: ['string', 'null'] }, saved: { type: 'boolean' },
                        sources: { type: 'array', items: { type: 'object', required: ['source', 'sourceId'], properties: { source: { type: 'string' }, sourceId: { type: 'string' }, url: { type: ['string', 'null'] } } } },
                        why: { type: 'array', items: { type: 'string' } }, facts: { type: 'object' },
                        alongM: { type: 'number', description: 'Route areas: metres along the route to the nearest spot' },
                        detour: { type: 'object', description: 'Route areas with a profile: status ok (extraKm, extraMin), pending, none, error or skipped (reason)' },
                        routed: { type: 'object', description: 'Point areas with a profile: status ok (km, min), pending, none, error or skipped (reason)' },
                    },
                },
            },
            sources: {
                type: 'array',
                items: { type: 'object', required: ['id', 'status'], properties: { id: { type: 'string' }, status: { type: 'string', enum: ['ok', 'skipped', 'quota', 'timeout', 'error'] }, count: { type: 'integer' }, credit: { type: ['string', 'null'] }, reason: { type: 'string' } } },
            },
            area: { type: 'object' }, pending: { type: 'boolean', description: 'Routed answers still being worked out: ask again in a few seconds' },
        },
    },
    DiscoveryAreaQuery: {
        type: 'object', required: ['area'],
        properties: {
            area: {
                type: 'object', required: ['kind'],
                description: "kind 'point' (lat, lon, r), 'box' (s, n, w, e; w > e crosses 180°; at most 300 km across) or 'route' (line of [lon, lat] points, bufferM 100-25000, default 2000; at most 3000 km). profile car, bike or foot asks for routed detours (route) or routed distances (point) for the first 8 results.",
                properties: {
                    kind: { type: 'string', enum: ['point', 'box', 'route'] }, lat: { type: 'number' }, lon: { type: 'number' }, r: { type: 'number' },
                    s: { type: 'number' }, n: { type: 'number' }, w: { type: 'number' }, e: { type: 'number' },
                    line: { type: 'array', items: { type: 'array', items: { type: 'number' }, minItems: 2, maxItems: 2 } }, bufferM: { type: 'number' },
                    profile: { type: ['string', 'null'], enum: ['car', 'bike', 'foot', null] },
                },
            },
            cats: { type: 'array', items: { type: 'string', enum: ['sight', 'museum', 'nature', 'venue'] } },
            live: { type: 'array', items: { type: 'string', enum: ['osm', 'wikipedia'] } },
            lang: { type: 'string' },
        },
    },
    SavedPlace: record("The member's own note on a place (owner-only).", ['id', 'placeId'], {
        placeId: { type: 'string' }, note: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, rating: { type: 'number' },
    }),
    Collection: record("One of the member's collections (owner-only).", ['id', 'name', 'kind'], {
        name: { type: 'string' }, kind: { type: 'string', enum: ['manual', 'smart'] }, placeIds: { type: 'array', items: { type: 'string' } },
    }),
    Visit: record('Something the member did, or chose not to do, at a place (owner-only).', ['id', 'placeId', 'outcome', 'date'], {
        placeId: { type: 'string' }, outcome: { type: 'string', enum: ['visited', 'skipped', 'canceled'] }, date: { type: 'string' },
    }),
};

// Per route: summary, schemas and parameters. Keyed "METHOD path" exactly as in SCOPE_RULES.
const ROUTES = {
    'GET /api/auth/me': { summary: 'The member the token acts for', tag: 'Account', response: ref('User') },
    'GET /api/openapi.json': { summary: 'This document', tag: 'Account', response: { type: 'object' } },
    'GET /api/trips': { summary: 'Trips you can see', tag: 'Trips', response: list('Trip'), params: [...PAGING, ...DATES, query('status', { type: 'string' })] },
    'POST /api/trips': { summary: 'Create a trip', tag: 'Trips', body: ref('Trip'), status: 201, response: ref('Trip') },
    'PUT /api/trips/:id': { summary: 'Replace a trip (send the version you read)', tag: 'Trips', body: ref('Trip'), response: ref('Trip'), conflict: true },
    'DELETE /api/trips/:id': { summary: 'Delete a trip', tag: 'Trips', response: ref('Deleted') },
    'GET /api/flights': { summary: 'Flights you can see', tag: 'Flights', response: list('Flight'), params: [...PAGING, ...DATES, query('tripId', { type: 'string' })] },
    'GET /api/places': { summary: 'Live places in the library (at most 5,000)', tag: 'Places', response: list('Place'), params: [query('ids', { type: 'string' }, 'Comma-separated ids; merged places included')] },
    'GET /api/places/near': {
        summary: 'Places within r metres of a point, nearest first', tag: 'Places', response: list('PlaceNear'),
        params: [{ ...query('lat', { type: 'number' }), required: true }, { ...query('lon', { type: 'number' }), required: true }, query('r', { type: 'number', maximum: 50000 }, 'Metres, default 300')],
    },
    'GET /api/places/:id': { summary: 'One place', tag: 'Places', response: ref('Place') },
    'POST /api/places/match': { summary: 'Which stored places could this be? Changes nothing', tag: 'Places', body: { type: 'object' }, response: ref('PlaceMatches') },
    'GET /api/discover': {
        summary: 'Places worth seeing around a point, from your library and installed packs; OpenStreetMap and Wikipedia with live=', tag: 'Places', response: ref('Discovery'),
        params: [
            { ...query('lat', { type: 'number' }), required: true }, { ...query('lon', { type: 'number' }), required: true },
            query('r', { type: 'number', minimum: 50, maximum: 50000 }, 'Metres, default 1000 (live sources use at most 5000)'),
            query('cats', { type: 'string' }, 'Comma-separated: sight, museum, nature, venue'),
            query('live', { type: 'string' }, 'Comma-separated live sources: osm, wikipedia (each has a daily quota)'),
            query('lang', { type: 'string' }, 'Wikipedia language and preferred OSM name language, default en'),
        ],
    },
    'POST /api/discover/area': {
        summary: 'Places worth seeing in a map view (box) or along a route (line and buffer), with routed detours when a profile is given. Changes nothing; repeat while pending is true', tag: 'Places',
        body: ref('DiscoveryAreaQuery'), response: ref('Discovery'),
    },
    'POST /api/places': { summary: 'Add a place to the library', tag: 'Places', body: ref('Place'), status: 201, response: ref('Place') },
    'POST /api/places/heritage': { summary: 'Read heritage designations from Wikidata for these places (only their Wikidata ids are sent; read within 30 days is skipped unless force)', tag: 'Places', body: { type: 'object', required: ['ids'], properties: { ids: { type: 'array', items: { type: 'string' }, maxItems: 100 }, force: { type: 'boolean' } } }, response: ref('HeritageRead') },
    'PUT /api/places/:id': { summary: 'Edit a place (send the version you read)', tag: 'Places', body: ref('Place'), response: ref('Place'), conflict: true },
    'GET /api/saved-places': { summary: 'Your saved places', tag: 'Places', response: list('SavedPlace') },
    'POST /api/saved-places': { summary: 'Save a place', tag: 'Places', body: ref('SavedPlace'), status: 201, response: ref('SavedPlace') },
    'PUT /api/saved-places/:id': { summary: 'Edit a saved place', tag: 'Places', body: ref('SavedPlace'), response: ref('SavedPlace'), conflict: true },
    'DELETE /api/saved-places/:id': { summary: 'Remove a saved place', tag: 'Places', response: ref('Deleted') },
    'GET /api/collections': { summary: 'Your collections', tag: 'Places', response: list('Collection') },
    'GET /api/collections/:id/places': { summary: "The places a collection holds now (smart rules evaluated)", tag: 'Places', response: list('Place') },
    'POST /api/collections': { summary: 'Create a collection', tag: 'Places', body: ref('Collection'), status: 201, response: ref('Collection') },
    'PUT /api/collections/:id': { summary: 'Edit a collection', tag: 'Places', body: ref('Collection'), response: ref('Collection'), conflict: true },
    'DELETE /api/collections/:id': { summary: 'Delete a collection (its places stay)', tag: 'Places', response: ref('Deleted') },
    'GET /api/visits': { summary: 'Your visits', tag: 'Visits', response: list('Visit') },
    'POST /api/visits': { summary: 'Record a visit', tag: 'Visits', body: ref('Visit'), status: 201, response: ref('Visit') },
    'PUT /api/visits/:id': { summary: 'Edit a visit', tag: 'Visits', body: ref('Visit'), response: ref('Visit'), conflict: true },
    'DELETE /api/visits/:id': { summary: 'Delete a visit', tag: 'Visits', response: ref('Deleted') },
    'GET /api/activities': { summary: 'Your activities and the shared ones', tag: 'Activities', response: list('Activity'), params: [...PAGING, ...DATES, query('fields', { type: 'string', enum: ['map'] }, 'map: include route lines')] },
    'GET /api/activities/:id': { summary: 'One whole activity with its track and streams', tag: 'Activities', response: ref('Activity') },
};

const errors = (route, { scope }) => {
    const out = {
        401: { description: 'Missing, unknown, revoked or expired token', ...json(ref('Error')) },
        403: { description: scope ? `The token lacks ${scope}, the member may not do this, or the module is turned off` : 'The member may not do this', ...json(ref('Error')) },
    };
    if (route.path.includes(':id')) out[404] = { description: 'Not found, or not yours to see', ...json(ref('Error')) };
    if (route.body || (ROUTES[`${route.method} ${route.path}`].params || []).some(p => p.required)) out[400] = { description: 'The body is not valid', ...json(ref('Error')) };
    if (ROUTES[`${route.method} ${route.path}`].conflict) out[409] = { description: 'Someone changed the record since you read it (version)', ...json(ref('Error')) };
    out[429] = { description: 'Too many requests', ...json(ref('Error')) };
    return out;
};

async function buildSpec() {
    const { SCOPE_RULES, API_SCOPES, API_PREFIX, API_VERSION } = await coreModule;
    const paths = {};
    for (const r of SCOPE_RULES) {
        const key = `${r.method} ${r.path}`;
        const doc = ROUTES[key];
        if (!doc) throw new Error(`openapi.js has no entry for ${key}`);
        const route = { ...r, body: doc.body };
        const p = r.path.replace(/^\/api/, '').replace(/:id\b/g, '{id}');
        const op = {
            summary: doc.summary,
            tags: [doc.tag],
            operationId: `${r.method.toLowerCase()}${p.replace(/[{}]/g, '').split(/[/.-]/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join('')}`,
            security: [{ apiToken: r.scope ? [r.scope] : [] }],
            'x-scope': r.scope,
            parameters: [...(r.path.includes(':id') ? [idParam] : []), ...(doc.params || [])],
            responses: { [doc.status || 200]: { description: 'OK', ...json(doc.response) }, ...errors(route, r) },
        };
        if (doc.body) op.requestBody = { required: true, ...json(doc.body) };
        if (!op.parameters.length) delete op.parameters;
        (paths[p] ||= {})[r.method.toLowerCase()] = op;
    }
    return {
        openapi: '3.1.0',
        info: {
            title: 'WanderGrid API',
            version: `${API_VERSION}.0.0`,
            description: [
                'Personal API for scripts and integrations. Make a token in Settings > API; it acts as you, with your access, limited to the scopes you chose.',
                'Send it as `Authorization: Bearer wgt_...`. Never put it in a URL.',
                `Versioning: every path below lives under \`${API_PREFIX}\`. Changes that could break a client get a new version prefix; fields may be added to records at any time.`,
                'Paging: list endpoints that take `limit`/`offset` apply them after access checks. Writes are optimistic: send back the `version` you read; a stale one answers 409.',
                'Errors are JSON `{ "error": "..." }`. Rate limit: shared with the app (429 when exceeded).',
            ].join('\n\n'),
        },
        servers: [{ url: API_PREFIX }],
        security: [{ apiToken: [] }],
        tags: ['Account', 'Trips', 'Flights', 'Places', 'Visits', 'Activities'].map(name => ({ name })),
        paths,
        components: {
            securitySchemes: {
                apiToken: {
                    type: 'http', scheme: 'bearer', bearerFormat: 'wgt_ token',
                    description: `Scopes: ${API_SCOPES.map(s => `${s.id} (${s.description})`).join('; ')}.`,
                },
            },
            schemas: SCHEMAS,
        },
    };
}

function registerOpenApiRoute(app, { sendError }) {
    let cached = null;
    app.get('/api/openapi.json', async (req, res) => {
        try {
            cached ||= await buildSpec();
            res.set('Cache-Control', 'private, max-age=300');
            res.json(cached);
        } catch (err) {
            sendError(res, err, 500, 'Failed to build the API description');
        }
    });
}

module.exports = { buildSpec, registerOpenApiRoute, ROUTES };
