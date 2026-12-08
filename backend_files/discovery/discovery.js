'use strict';
// Discovery (WG-06, decision D-21): GET /api/discover. Places worth seeing around a point from the places library and
// installed Trip Studio packs (always, no network), plus OpenStreetMap and Wikipedia when the member asks (`live`).
// Live answers are kept in memory only, per source for its hours, and each source has a daily request quota; a
// source that fails, times out or is over quota is reported and the others still answer. The request sends only a
// position and a radius; nothing personal leaves the server. Sources and readers: discoveryCore.mjs.
const core = import('./discoveryCore.mjs');
const geo = import('../geo/geoCore.mjs');
const { placesNear } = require('../places/routes');

const TIMEOUT_MS = 8000;

/** Swappable in tests (the network is replaced, the rules stay). */
const state = { fetch: (...a) => globalThis.fetch(...a), now: () => Date.now() };

function createDiscovery({ pool, BoundedMap = Map }) {
    const cache = new BoundedMap(1000);
    const used = new Map(); // source -> { day, count }

    const takeQuota = (src) => {
        const day = new Date(state.now()).toISOString().slice(0, 10);
        const u = used.get(src.id);
        const count = u && u.day === day ? u.count : 0;
        if (count >= src.perDay) return false;
        used.set(src.id, { day, count: count + 1 });
        return true;
    };

    const getJson = async (url, init = {}) => {
        const res = await state.fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) { const e = new Error(`HTTP ${res.status}`); e.status = res.status; throw e; }
        return res.json();
    };

    /** One live source: cached answer, or a request within quota. Returns { status, items }. */
    async function live(src, key, load) {
        const hit = cache.get(key);
        if (hit && hit.expiresAt > state.now()) return { status: 'ok', cached: true, items: hit.items };
        if (!takeQuota(src)) return { status: 'quota', items: [] };
        try {
            const items = await load();
            cache.set(key, { items, expiresAt: state.now() + src.cacheHours * 3600000 });
            return { status: 'ok', items };
        } catch (err) {
            return { status: err.name === 'TimeoutError' || err.name === 'AbortError' ? 'timeout' : 'error', items: [] };
        }
    }

    async function packPlaces(lat, lon, r) {
        const c = await core;
        const { boxesAround, haversineM } = await geo;
        const params = [];
        const boxes = boxesAround(lat, lon, r).map((b) => {
            params.push(b.s, b.n, b.w, b.e);
            const n = params.length;
            return `(lat BETWEEN $${n - 3} AND $${n - 2} AND lon BETWEEN $${n - 1} AND $${n})`;
        });
        const { rows } = await pool.query(`SELECT data FROM catalog_entities WHERE kind = 'place' AND (${boxes.join(' OR ')})`, params);
        return rows.map(r => r.data)
            .filter(p => typeof p.lat === 'number' && typeof p.lon === 'number' && haversineM(lat, lon, p.lat, p.lon) <= r && !p.concept)
            .slice(0, c.DISCOVERY_LIMITS.perSource).map(c.packPoi);
    }

    async function discover({ lat, lon, r, categories, liveSources, lang, user }) {
        const c = await core;
        const statuses = [];
        const lists = [];
        const note = (id, status, count, extra = {}) => {
            const s = c.sourceById(id);
            statuses.push({ id, name: s.name, status, count, license: s.license, credit: s.credit, url: s.url, ...extra });
        };

        const [library, saved, packs] = await Promise.all([
            placesNear(pool, lat, lon, r, { limit: c.DISCOVERY_LIMITS.perSource }),
            pool.query("SELECT data FROM saved_places WHERE data->>'ownerId' = $1", [user.id]),
            packPlaces(lat, lon, r),
        ]);
        lists.push(library.map(({ place }) => c.libraryPoi(place)));
        note('library', 'ok', library.length);
        lists.push(packs);
        note('packs', 'ok', packs.length);

        const liveR = Math.min(r, c.DISCOVERY_LIMITS.liveRadiusM);
        const cell = `${lat.toFixed(3)},${lon.toFixed(3)},${Math.round(liveR)}`;
        const tasks = [];
        if (liveSources.includes('osm')) {
            const src = c.sourceById('osm');
            tasks.push(live(src, `osm:${cell}:${lang}`, async () => {
                const body = `data=${encodeURIComponent(c.overpassAroundQuery(lat, lon, liveR))}`;
                let last;
                for (const url of c.OVERPASS_URLS) {
                    try {
                        return c.readOverpassPois(await getJson(url, { method: 'POST', body, headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': 'WanderGrid/1.x (self-hosted travel planner)' } }), lang);
                    } catch (err) { last = err; if (err.name === 'TimeoutError') break; }
                }
                throw last;
            }).then(res => ({ id: 'osm', res })));
        } else note('osm', 'skipped', 0);
        if (liveSources.includes('wikipedia')) {
            const src = c.sourceById('wikipedia');
            const req = c.wikipediaGeoRequest(lat, lon, liveR, lang);
            tasks.push(live(src, `wp:${cell}:${req.lang}`, async () => c.readWikipediaGeo(await getJson(req.url, { headers: { 'User-Agent': 'WanderGrid/1.x (self-hosted travel planner)' } }), req.lang))
                .then(res => ({ id: 'wikipedia', res })));
        } else note('wikipedia', 'skipped', 0);
        for (const { id, res } of await Promise.all(tasks)) {
            lists.push(res.items);
            note(id, res.status, res.items.length, res.cached ? { cached: true } : {});
        }

        const order = c.DISCOVERY_SOURCES.map(s => s.id);
        statuses.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        const results = c.mergeDiscovery(lists, { lat, lon, saved: new Set(saved.rows.map(x => x.data.placeId)), categories });
        return { center: { lat, lon }, radiusM: r, liveRadiusM: liveR, results, sources: statuses };
    }

    return { discover };
}

function registerDiscoveryRoutes(app, { pool, sendError, BoundedMap }) {
    const d = createDiscovery({ pool, BoundedMap });
    app.get('/api/discover', async (req, res) => {
        const c = await core;
        const n = (v) => (v === undefined || v === '' ? NaN : Number(v));
        const q = { lat: n(req.query.lat), lon: n(req.query.lon), r: req.query.r === undefined ? 1000 : n(req.query.r) };
        const problem = c.discoveryQueryProblem(q);
        if (problem) return res.status(400).json({ error: problem });
        const split = (v) => (typeof v === 'string' && v ? v.split(',').map(s => s.trim()).filter(Boolean) : []);
        const categories = split(req.query.cats);
        if (categories.some(x => !c.DISCOVERY_CATEGORIES.includes(x))) return res.status(400).json({ error: `cats must be from ${c.DISCOVERY_CATEGORIES.join(', ')}` });
        const liveSources = split(req.query.live);
        if (liveSources.some(x => !['osm', 'wikipedia'].includes(x))) return res.status(400).json({ error: 'live must name osm and/or wikipedia' });
        const lang = /^[a-z]{2,3}$/.test(String(req.query.lang || '')) ? req.query.lang : 'en';
        try {
            res.set('Cache-Control', 'private, no-store');
            res.json(await d.discover({ ...q, categories, liveSources, lang, user: req.user }));
        } catch (err) {
            sendError(res, err, 500, 'Failed to discover places');
        }
    });
}

module.exports = { registerDiscoveryRoutes, createDiscovery, state };
