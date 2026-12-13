'use strict';
// Trip Studio phase 4 (docs/TRIP_STUDIO.md section 11): live place details from outside sources, behind
// GET /api/studio/providers and GET /api/studio/places/:id/live. The registry, requests, matching and reading are in
// providersCore.mjs; this file fetches, keeps the matched ids (catalog_links) and nothing else from paid sources.
// Keys come from the workspace settings (server-held, never sent to the browser) or the host's environment.

const core = import('./providersCore.mjs');

const TIMEOUT_MS = 6000;
/** Without the server's size-capped map (tests), a plain Map that ignores the cap. */
class PlainMap extends Map { constructor() { super(); } }
const LIVE_PER_HOUR = 60;

const createProviderService = ({ pool, workspaceSecret, readWorkspaceSettings, open = null, fetchImpl = (...a) => globalThis.fetch(...a), now = () => Date.now(), BoundedMap = PlainMap }) => {
    const wikiCache = new BoundedMap(2000);

    const keyFor = async (p) => (p.key ? String(await workspaceSecret(p.key.setting) || '').trim() : '');

    const status = async () => {
        const { PROVIDERS } = await core;
        const out = [];
        for (const p of PROVIDERS) {
            const configured = p.key ? Boolean(await keyFor(p)) : true;
            out.push({ id: p.id, name: p.name, kind: p.kind, configured, needsKey: Boolean(p.key), offers: p.offers, storage: p.storage, credit: p.credit, terms: p.terms, signup: p.signup, notes: p.notes });
        }
        return out;
    };

    const call = async (req) => {
        const res = await fetchImpl(req.url, { method: req.method, headers: req.headers, body: req.body, signal: AbortSignal.timeout(TIMEOUT_MS) });
        const body = res.ok ? await res.json().catch(() => null) : null;
        return { status: res.status, ok: res.ok, body };
    };

    const readLink = async (placeId, provider) => {
        const { rows } = await pool.query('SELECT external_id, checked_at FROM catalog_links WHERE place_id = $1 AND provider = $2', [placeId, provider]);
        return rows[0] || null;
    };
    const writeLink = async (placeId, provider, externalId) => {
        await pool.query(
            'INSERT INTO catalog_links (place_id, provider, external_id, checked_at) VALUES ($1, $2, $3, $4) ON CONFLICT (place_id, provider) DO UPDATE SET external_id = $3, checked_at = $4',
            [placeId, provider, externalId, new Date(now()).toISOString()],
        );
    };

    /** The source's id for this place: the stored one while fresh, else a search (and the answer stored). */
    const matchId = async (c, p, place, opts) => {
        const link = await readLink(place.id, p.id);
        if (link) {
            const ageDays = (now() - Date.parse(link.checked_at)) / 86400000;
            if (link.external_id && ageDays < c.MATCH_TTL_DAYS) return { id: link.external_id };
            if (!link.external_id && ageDays < c.NO_MATCH_TTL_DAYS) return { id: null };
        }
        const r = await call(c.searchRequest(p.id, place, opts));
        if (!r.ok) return { failure: c.failureOf(p.id, r.status) };
        const m = c.bestMatch(place, c.readCandidates(p.id, r.body));
        await writeLink(place.id, p.id, m ? m.id : null);
        return { id: m ? m.id : null };
    };

    const one = async (c, p, place, opts) => {
        const head = { provider: p.id, name: p.name, credit: p.credit };
        let uncached = false;
        const finish = (res) => ({ ...res, _uncached: uncached });
        try {
            if (p.id === 'wikipedia') {
                const article = c.wikipediaArticle(place);
                if (!article) return finish({ ...head, status: 'no-match', message: 'This place has no linked Wikipedia article' });
                const key = `${article.lang}:${article.title}`;
                const hit = wikiCache.get(key);
                if (hit && hit.expiresAt > now()) return finish({ ...head, status: 'ok', details: hit.details });
                uncached = true;
                const r = await call(c.wikipediaRequest(article));
                if (!r.ok) return finish({ ...head, ...c.failureOf(p.id, r.status) });
                const details = c.readDetails('wikipedia', r.body, { asOf: new Date(now()).toISOString() });
                if (!details.summary) return finish({ ...head, status: 'no-match', message: 'Wikipedia has no summary for this place' });
                wikiCache.set(key, { details, expiresAt: now() + c.WIKIPEDIA_TTL_MS });
                return finish({ ...head, status: 'ok', details });
            }
            if (p.id === 'osm' || p.id === 'commons') {
                if (!open) return finish({ ...head, status: 'not-configured', message: `${p.name} is not available here` });
                const asOf = new Date(now()).toISOString();
                const base = c.readDetails(p.id, {}, { asOf });
                if (p.id === 'osm') {
                    if (!/^Q\d+$/.test(String(place.wikidata || ''))) return finish({ ...head, status: 'no-match', message: 'This place has no Wikidata id to find it on OpenStreetMap' });
                    if (!open.isCached || !open.isCached(`osm:${place.wikidata}`)) uncached = true;
                    const o = await open.osm(place.wikidata);
                    if (!o || !o.facts.length) return finish({ ...head, status: 'no-match', message: 'OpenStreetMap has no opening hours, fee or access details for this place' });
                    return finish({ ...head, status: 'ok', details: { ...base, url: o.url, website: o.website, facts: o.facts, checked: o.checked } });
                }
                if (!Number.isFinite(place.lat) || !Number.isFinite(place.lon)) return finish({ ...head, status: 'no-match', message: 'This place has no coordinates' });
                if (!open.isCached || !open.isCached(`commons:${place.lat.toFixed(4)},${place.lon.toFixed(4)}`)) uncached = true;
                const photos = await open.photos(place.lat, place.lon);
                if (!photos.length) return finish({ ...head, status: 'no-match', message: 'No freely licensed photos taken here on Commons' });
                return finish({ ...head, status: 'ok', details: { ...base, url: `https://commons.wikimedia.org/wiki/Special:Nearby#/coord/${place.lat},${place.lon}`, photos } });
            }
            const key = await keyFor(p);
            if (!key) return finish({ ...head, status: 'not-configured', message: `No ${p.name} key yet (Settings > Integrations)` });
            const withKey = { ...opts, key };
            const link = await readLink(place.id, p.id);
            const ageDays = link ? (now() - Date.parse(link.checked_at)) / 86400000 : Infinity;
            if (!link || (link.external_id ? ageDays >= c.MATCH_TTL_DAYS : ageDays >= c.NO_MATCH_TTL_DAYS)) uncached = true;
            const m = await matchId(c, p, place, withKey);
            if (m.failure) return finish({ ...head, ...m.failure });
            if (!m.id) return finish({ ...head, status: 'no-match', message: `${p.name} has no record close enough to this place` });
            uncached = true;
            const r = await call(c.detailsRequest(p.id, m.id, withKey));
            if (!r.ok) return finish({ ...head, ...c.failureOf(p.id, r.status) });
            return finish({ ...head, status: 'ok', details: c.readDetails(p.id, r.body, { asOf: new Date(now()).toISOString() }) });
        } catch (err) {
            const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
            return finish({ ...head, status: 'error', message: timedOut ? `${p.name} timed out` : `${p.name} could not be reached` });
        }
    };

    /** Every asked source's details for one pack place, plus whether any uncached upstream call ran. */
    const liveWithMeta = async (place, { providers, referer } = {}) => {
        const c = await core;
        const settings = readWorkspaceSettings ? await readWorkspaceSettings().catch(() => ({})) : {};
        const opts = { language: 'en', currency: /^[A-Z]{3}$/.test(String(settings?.currency || '')) ? settings.currency : 'EUR', referer };
        const asked = c.PROVIDERS.filter(p => !providers?.length || providers.includes(p.id));
        const raw = await Promise.all(asked.map(p => one(c, p, place, opts)));
        let uncachedCalls = 0;
        const results = raw.map(({ _uncached, ...item }) => {
            if (_uncached) uncachedCalls++;
            return item;
        });
        return { results, uncachedCalls };
    };

    /** Every asked source's details for one pack place, side by side and never merged. */
    const live = async (place, opts = {}) => (await liveWithMeta(place, opts)).results;

    return { status, live, liveWithMeta };
};

const registerProviderRoutes = (app, { pool, sendError, workspaceSecret, readWorkspaceSettings, BoundedMap, readPlace, open }) => {
    const service = createProviderService({ pool, workspaceSecret, readWorkspaceSettings, BoundedMap, open });
    const perUser = new (BoundedMap || PlainMap)(5000);

    app.get('/api/studio/providers', async (req, res) => {
        try {
            res.json({ providers: await service.status() });
        } catch (err) {
            sendError(res, err, 500, 'Failed to list the sources');
        }
    });

    // Paid sources bill per call, so live details are asked for (a button on the place sheet), never prefetched,
    // and each member is held to a modest number per hour (charged only for uncached upstream lookups after 404 checks).
    app.get('/api/studio/places/:id/live', async (req, res) => {
        try {
            const place = await readPlace(req.params.id);
            if (!place) return res.status(404).json({ error: 'Place not found' });
            const userId = req.user?.id || 'anon';
            const hour = Math.floor(Date.now() / 3600000);
            const used = perUser.get(userId);
            const count = used && used.hour === hour ? used.count : 0;
            if (count >= LIVE_PER_HOUR) return res.status(429).json({ error: 'Too many live lookups this hour. Try again later.' });
            const providers = typeof req.query.providers === 'string' ? req.query.providers.split(',').map(s => s.trim()).filter(Boolean).slice(0, 5) : undefined;
            const referer = process.env.PUBLIC_URL ? process.env.PUBLIC_URL.replace(/\/+$/, '') + '/' : undefined;
            const { results, uncachedCalls } = await service.liveWithMeta(place, { providers, referer });
            if (uncachedCalls > 0) perUser.set(userId, { hour, count: count + 1 });
            res.set('Cache-Control', 'private, no-store');
            res.set('X-Robots-Tag', 'noindex');
            res.json({ placeId: place.id, results });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read live details');
        }
    });

    return service;
};

module.exports = { createProviderService, registerProviderRoutes };
