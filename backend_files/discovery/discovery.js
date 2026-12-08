'use strict';
// Discovery (WG-06, decision D-21): GET /api/discover. Places worth seeing around a point from the places library and
// installed Trip Studio packs (always, no network), plus OpenStreetMap and Wikipedia when the member asks (`live`).
// Live answers are kept in memory only, per source for its hours, and each source has a daily request quota; a
// source that fails, times out or is over quota is reported and the others still answer. The request sends only a
// position and a radius; nothing personal leaves the server. Sources and readers: discoveryCore.mjs.
// WG-07 (D-22): POST /api/discover/area, the same for a map view (box) or along a route (line + buffer), with routed
// detours for the first results from the route store (routeStore.js: cached, queued; `pending` means ask again).
const core = import('./discoveryCore.mjs');
const geo = import('../geo/geoCore.mjs');
const { placesNear } = require('../places/routes');
const { createMirrors, MirrorsResting } = require('../overpassMirrors');

const TIMEOUT_MS = 8000;

/** Swappable in tests (the network is replaced, the rules stay). */
const state = { fetch: (...a) => globalThis.fetch(...a), now: () => Date.now(), mirrors: null };

function createDiscovery({ pool, BoundedMap = class extends Map { constructor() { super(); } }, routeService = null }) {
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
            return { status: err.name === 'TimeoutError' || err.name === 'AbortError' ? 'timeout' : err.name === 'MirrorsResting' ? 'resting' : 'error', items: [] };
        }
    }

    /** Rows of `table` inside any of the boxes (the B-tree on lat/lon narrows; callers decide exactly). */
    async function inBoxes(table, boxes, extra) {
        const params = [];
        const where = boxes.map((b) => {
            params.push(b.s, b.n, b.w, b.e);
            const n = params.length;
            return `(lat BETWEEN $${n - 3} AND $${n - 2} AND lon BETWEEN $${n - 1} AND $${n})`;
        });
        const { rows } = await pool.query(`SELECT data FROM ${table} WHERE (${where.join(' OR ')}) AND ${extra}`, params);
        return rows.map(r => r.data).filter(p => typeof p.lat === 'number' && typeof p.lon === 'number');
    }

    /** The area's boxes, the exact "is it inside" test, and where its distances are measured from. */
    async function shape(area) {
        const c = await core;
        const g = await geo;
        if (area.kind === 'point') {
            return {
                boxes: g.boxesAround(area.lat, area.lon, area.r), inside: (lat, lon) => g.haversineM(area.lat, area.lon, lat, lon) <= area.r,
                center: { lat: area.lat, lon: area.lon }, radiusM: area.r, measure: null, words: 'away',
            };
        }
        if (area.kind === 'box') {
            const b = c.boxCenter(area);
            return {
                boxes: g.splitLon(area.s, area.n, area.w, area.w + b.spanLon), inside: (lat, lon) => c.boxContains(area, lat, lon),
                center: { lat: b.lat, lon: b.lon }, radiusM: Math.round(b.halfDiagonalM), measure: null, words: 'from the middle of the map',
            };
        }
        const mid = c.pointAlong(area.line, area.lengthM / 2);
        const offset = (lat, lon) => c.lineLocate(lat, lon, area.line).offsetM;
        return {
            boxes: c.lineBoxes(area.line, area.bufferM), inside: (lat, lon) => offset(lat, lon) <= area.bufferM,
            center: { lat: mid[0], lon: mid[1] }, radiusM: area.bufferM, measure: offset, words: 'from the route',
        };
    }

    /** What the live sources are asked for this area, or why they are not. */
    function livePlan(c, area, sh, lang) {
        if (area.kind === 'point') {
            const r = Math.min(area.r, c.DISCOVERY_LIMITS.liveRadiusM);
            const cell = `${area.lat.toFixed(3)},${area.lon.toFixed(3)},${Math.round(r)}`;
            return { radiusM: r, osm: { key: `osm:${cell}`, query: c.overpassAroundQuery(area.lat, area.lon, r) }, wikipedia: { key: `wp:${cell}`, lat: area.lat, lon: area.lon, r } };
        }
        if (area.kind === 'box') {
            if (sh.radiusM * 2 > c.AREA_LIMITS.liveBoxDiagonalM) {
                const why = `Zoom in to ask the outside sources: the map view must be at most ${c.AREA_LIMITS.liveBoxDiagonalM / 1000} km across.`;
                return { radiusM: 0, osm: { skip: why }, wikipedia: { skip: why } };
            }
            const { lat, lon } = sh.center;
            const cell = `box:${area.s.toFixed(3)},${area.n.toFixed(3)},${area.w.toFixed(3)},${area.e.toFixed(3)}`;
            return { radiusM: sh.radiusM, osm: { key: `osm:${cell}`, query: c.overpassAroundQuery(lat, lon, sh.radiusM) }, wikipedia: { key: `wp:${cell}`, lat, lon, r: sh.radiusM } };
        }
        const wikipedia = { skip: 'Wikipedia is asked around a point or a small map view, not along a route.' };
        if (area.lengthM > c.AREA_LIMITS.liveRouteLengthM) {
            return { radiusM: 0, osm: { skip: `Routes over ${c.AREA_LIMITS.liveRouteLengthM / 1000} km are searched in your places and packs only.` }, wikipedia };
        }
        const r = Math.min(area.bufferM, c.AREA_LIMITS.liveBufferM);
        const line = c.thinLine(area.line, c.AREA_LIMITS.livePoints);
        const key = `osm:line:${r}:${line.map(([la, lo]) => `${la.toFixed(4)},${lo.toFixed(4)}`).join(';')}`;
        return { radiusM: r, osm: { key, query: c.overpassLineQuery(area.line, r) }, wikipedia };
    }

    /** Routed detours (routes) or routed distances (points) for the first few results, from the route store. */
    async function routeResults(c, area, results) {
        if (!area.profile || area.kind === 'box') return false;
        const top = results.slice(0, c.AREA_LIMITS.detours);
        if (!routeService) {
            for (const r of top) r[area.kind === 'route' ? 'detour' : 'routed'] = { status: 'error', reason: 'routing_unavailable' };
            return false;
        }
        const ll = ([lat, lon]) => [lon, lat];
        const list = [];
        top.forEach((r, i) => {
            if (area.kind === 'route') {
                const { a, b } = c.detourAnchors(area.line, area.lengthM, r.alongM, r.distanceM);
                list.push({ id: `${i}:d`, mode: 'road', profile: area.profile, coords: [ll(a), ll(b)] });
                list.push({ id: `${i}:v`, mode: 'road', profile: area.profile, coords: [ll(a), [r.lon, r.lat], ll(b)] });
            } else {
                list.push({ id: `${i}:v`, mode: 'road', profile: area.profile, coords: [[area.lon, area.lat], [r.lon, r.lat]] });
            }
        });
        const got = await routeService.resolveMany(list);
        let pending = false;
        top.forEach((r, i) => {
            if (area.kind === 'route') r.detour = c.readDetour(got[`${i}:d`], got[`${i}:v`]);
            else r.routed = c.readRouted(got[`${i}:v`]);
            if ((r.detour || r.routed).status === 'pending') pending = true;
        });
        for (const r of results.slice(c.AREA_LIMITS.detours)) r[area.kind === 'route' ? 'detour' : 'routed'] = { status: 'skipped', reason: 'not_in_first' };
        return pending;
    }

    async function discoverArea({ area, categories, liveSources, lang, user }) {
        const c = await core;
        const sh = await shape(area);
        const statuses = [];
        const lists = [];
        const note = (id, status, count, extra = {}) => {
            const s = c.sourceById(id);
            statuses.push({ id, name: s.name, status, count, license: s.license, credit: s.credit, url: s.url, ...extra });
        };
        const cap = (list) => list.filter(p => sh.inside(p.lat, p.lon)).slice(0, c.DISCOVERY_LIMITS.perSource);

        const [library, saved, packs] = await Promise.all([
            area.kind === 'point'
                ? placesNear(pool, area.lat, area.lon, area.r, { limit: c.DISCOVERY_LIMITS.perSource }).then(l => l.map(x => x.place))
                : inBoxes('places', sh.boxes, 'merged_into IS NULL').then(cap),
            pool.query("SELECT data FROM saved_places WHERE data->>'ownerId' = $1", [user.id]),
            inBoxes('catalog_entities', sh.boxes, "kind = 'place'").then(l => cap(l.filter(p => !p.concept))),
        ]);
        lists.push(library.map(c.libraryPoi));
        note('library', 'ok', library.length);
        lists.push(packs.map(c.packPoi));
        note('packs', 'ok', packs.length);

        const plan = livePlan(c, area, sh, lang);
        const tasks = [];
        const headers = { 'User-Agent': 'WanderGrid/1.x (self-hosted travel planner)' };
        if (!liveSources.includes('osm')) note('osm', 'skipped', 0);
        else if (plan.osm.skip) note('osm', 'skipped', 0, { reason: plan.osm.skip });
        // Every mirror failed in the last two minutes and nothing is cached: say so without spending the quota.
        else if (state.mirrors && !state.mirrors.available().length && !(cache.get(`${plan.osm.key}:${lang}`)?.expiresAt > state.now())) note('osm', 'resting', 0);
        else {
            tasks.push(live(c.sourceById('osm'), `${plan.osm.key}:${lang}`, async () => {
                const body = `data=${encodeURIComponent(plan.osm.query)}`;
                // Overpass mirrors and their cooldown, made on first use (tests clear state.mirrors).
                const mirrors = state.mirrors = state.mirrors || createMirrors(c.OVERPASS_URLS, { now: () => state.now() });
                const ready = mirrors.available();
                if (!ready.length) throw new MirrorsResting();
                let last;
                for (const url of ready) {
                    try {
                        const items = c.readOverpassPois(await getJson(url, { method: 'POST', body, headers: { ...headers, 'Content-Type': 'application/x-www-form-urlencoded' } }), lang);
                        mirrors.ok(url);
                        return items;
                    } catch (err) {
                        // A failing mirror rests for two minutes; a timeout ends the request (the member is waiting).
                        last = err; mirrors.fail(url);
                        if (err.name === 'TimeoutError') break;
                    }
                }
                throw last;
            }).then(res => ({ id: 'osm', res })));
        }
        if (!liveSources.includes('wikipedia')) note('wikipedia', 'skipped', 0);
        else if (plan.wikipedia.skip) note('wikipedia', 'skipped', 0, { reason: plan.wikipedia.skip });
        else {
            const w = plan.wikipedia;
            const req = c.wikipediaGeoRequest(w.lat, w.lon, w.r, lang);
            tasks.push(live(c.sourceById('wikipedia'), `${w.key}:${req.lang}`, async () => c.readWikipediaGeo(await getJson(req.url, { headers }), req.lang))
                .then(res => ({ id: 'wikipedia', res })));
        }
        for (const { id, res } of await Promise.all(tasks)) {
            const items = cap(res.items);
            lists.push(items);
            note(id, res.status, items.length, res.cached ? { cached: true } : {});
        }

        const order = c.DISCOVERY_SOURCES.map(s => s.id);
        statuses.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
        const results = c.mergeDiscovery(lists, {
            lat: sh.center.lat, lon: sh.center.lon, saved: new Set(saved.rows.map(x => x.data.placeId)), categories,
            measure: sh.measure, distanceWords: sh.words,
        });
        if (area.kind === 'route') for (const r of results) r.alongM = c.lineLocate(r.lat, r.lon, area.line).alongM;
        const pending = await routeResults(c, area, results);
        const summary = area.kind === 'point' ? { kind: 'point', lat: area.lat, lon: area.lon, r: area.r, profile: area.profile }
            : area.kind === 'box' ? { kind: 'box', s: area.s, n: area.n, w: area.w, e: area.e }
                : { kind: 'route', bufferM: area.bufferM, lengthM: area.lengthM, points: area.line.length, profile: area.profile };
        return { center: sh.center, radiusM: sh.radiusM, liveRadiusM: plan.radiusM, results, sources: statuses, area: summary, ...(pending ? { pending: true } : {}) };
    }

    /** WG-06's point query (GET /api/discover). */
    const discover = ({ lat, lon, r, ...rest }) => discoverArea({ area: { kind: 'point', lat, lon, r, profile: null }, ...rest })
        .then(({ area: _a, pending: _p, ...out }) => out);

    return { discover, discoverArea };
}

function registerDiscoveryRoutes(app, { pool, sendError, BoundedMap, routeService }) {
    const d = createDiscovery({ pool, BoundedMap, routeService });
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
    // WG-07: a map view or a route (POST: a route line is too long for a query string). Changes nothing.
    app.post('/api/discover/area', async (req, res) => {
        const c = await core;
        const body = req.body && typeof req.body === 'object' ? req.body : {};
        const { area, problem } = c.readArea(body.area);
        if (problem) return res.status(400).json({ error: problem });
        const list = (v) => (Array.isArray(v) ? v.map(String) : []);
        const categories = list(body.cats);
        if (categories.some(x => !c.DISCOVERY_CATEGORIES.includes(x))) return res.status(400).json({ error: `cats must be from ${c.DISCOVERY_CATEGORIES.join(', ')}` });
        const liveSources = list(body.live);
        if (liveSources.some(x => !['osm', 'wikipedia'].includes(x))) return res.status(400).json({ error: 'live must name osm and/or wikipedia' });
        const lang = /^[a-z]{2,3}$/.test(String(body.lang || '')) ? body.lang : 'en';
        try {
            res.set('Cache-Control', 'private, no-store');
            res.json(await d.discoverArea({ area, categories, liveSources, lang, user: req.user }));
        } catch (err) {
            sendError(res, err, 500, 'Failed to discover places');
        }
    });
}

module.exports = { registerDiscoveryRoutes, createDiscovery, state };
