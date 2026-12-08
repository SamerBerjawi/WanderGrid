'use strict';
// Trip Studio: open sources that need no key (docs/TRIP_STUDIO.md section 12): a destination's Wikivoyage guide, UK
// and US travel advice for a country, a 16-day forecast for a destination, and public transport times between stays.
// (Live OpenStreetMap tags and Commons photos for a place come through providers.js with the keyed sources.)
// Requests and readers are in openSourcesCore.mjs. Answers are cached in memory for as long as each source's entry
// says; nothing here is written to the database. Every route is for signed-in members.

const core = import('./openSourcesCore.mjs');

const TIMEOUT_MS = 8000;
const TRANSIT_PER_DAY = 300; // Transitous asks apps to stay well under 720 plans a day, or to talk to them first.
class PlainMap extends Map { constructor() { super(); } }

const { createMirrors, MirrorsResting } = require('../overpassMirrors');

const createOpenSources = ({ fetchImpl = (...a) => globalThis.fetch(...a), now = () => Date.now(), BoundedMap = PlainMap } = {}) => {
    const cache = new BoundedMap(3000);
    const inflight = new Map();
    let transitDay = { day: '', count: 0 };
    let mirrors = null; // Overpass mirrors with their cooldown, made on first use

    const getJson = async (req, { method = 'GET', body } = {}) => {
        const res = await fetchImpl(req.url, { method, headers: req.headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) { const err = new Error(`HTTP ${res.status}`); err.status = res.status; throw err; }
        return res.json();
    };

    /** Cached by key for the source's hours; one request at a time per key. Failures are not cached. */
    const cached = async (key, hours, load) => {
        const hit = cache.get(key);
        if (hit && hit.expiresAt > now()) return hit.value;
        if (inflight.has(key)) return inflight.get(key);
        const p = (async () => {
            try {
                const value = await load();
                cache.set(key, { value, expiresAt: now() + hours * 3600000 });
                return value;
            } finally { inflight.delete(key); }
        })();
        inflight.set(key, p);
        return p;
    };
    const hoursOf = async (id) => (await core).openSourceById(id).cacheHours;

    /** The Wikivoyage guide: the titles to try in order (the pack's own link first). */
    const guide = async (titles) => {
        const c = await core;
        for (const title of titles.filter(Boolean)) {
            const g = await cached(`wv:${title}`, await hoursOf('wikivoyage'), async () => c.readWikivoyage(await getJson(c.wikivoyageRequest(title))));
            if (g && (g.sections.length || g.lead)) return g;
        }
        return null;
    };

    /** UK and US advice for one country; either can be missing (the UK has no advice page for itself). */
    const advice = async (iso) => {
        const c = await core;
        const out = [];
        const slug = c.fcdoSlug(iso);
        if (slug) {
            try { const a = await cached(`fcdo:${slug}`, await hoursOf('fcdo'), async () => c.readFcdo(await getJson(c.fcdoRequest(slug)))); if (a) out.push(a); } catch { /* no page or unreachable: left out */ }
        }
        try {
            const list = await cached('us-state:list', await hoursOf('us-state'), async () => getJson(c.usStateRequest()));
            const a = c.readUsState(list, iso);
            if (a) out.push(a);
        } catch { /* unreachable: left out */ }
        return out;
    };

    const forecast = async (lat, lon) => {
        const c = await core;
        return cached(`om:${lat.toFixed(2)},${lon.toFixed(2)}`, await hoursOf('open-meteo'), async () => c.readForecast(await getJson(c.forecastRequest(lat, lon))));
    };

    /** Live OpenStreetMap tags for a place with a Wikidata id (tried on each mirror in turn). */
    const osm = async (wikidata) => {
        const c = await core;
        const q = c.overpassQuery(wikidata);
        if (!q) return null;
        return cached(`osm:${wikidata}`, await hoursOf('osm'), async () => {
            mirrors = mirrors || createMirrors(c.OVERPASS_MIRRORS, { now });
            const ready = mirrors.available();
            if (!ready.length) throw new MirrorsResting();
            let last;
            for (const url of ready) {
                try {
                    const out = c.readOverpass(await getJson({ url, headers: { accept: 'application/json', 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': c.USER_AGENT } }, { method: 'POST', body: `data=${encodeURIComponent(q)}` }));
                    mirrors.ok(url);
                    return out;
                } catch (err) { last = err; mirrors.fail(url); }
            }
            throw last;
        });
    };

    const photos = async (lat, lon) => {
        const c = await core;
        return cached(`commons:${lat.toFixed(4)},${lon.toFixed(4)}`, await hoursOf('commons'), async () => c.readCommons(await getJson(c.commonsRequest(lat, lon))));
    };

    /** Quickest public transport journey between two points leaving at `time` (local ISO), or null. */
    const transit = async (from, to, time) => {
        const c = await core;
        const key = `tr:${from.lat.toFixed(3)},${from.lon.toFixed(3)}>${to.lat.toFixed(3)},${to.lon.toFixed(3)}@${time.slice(0, 10)}`;
        const hit = cache.get(key);
        if (hit && hit.expiresAt > now()) return hit.value;
        const day = new Date(now()).toISOString().slice(0, 10);
        if (transitDay.day !== day) transitDay = { day, count: 0 };
        if (transitDay.count >= TRANSIT_PER_DAY) { const err = new Error('daily limit'); err.status = 429; throw err; }
        transitDay.count++;
        return cached(key, await hoursOf('transitous'), async () => c.readTransit(await getJson(c.transitRequest(from, to, time))));
    };

    return { guide, advice, forecast, osm, photos, transit };
};

const registerOpenSourceRoutes = (app, { pool, sendError, BoundedMap, open = createOpenSources({ BoundedMap }) }) => {
    const readEntity = async (kind, id) => (await pool.query('SELECT data FROM catalog_entities WHERE kind = $1 AND id = $2', [kind, String(id)])).rows[0]?.data || null;
    const ok = (res, body) => { res.set('Cache-Control', 'private, max-age=600'); res.json(body); };
    const credit = async (id) => { const s = (await core).openSourceById(id); return { name: s.name, credit: s.credit, url: s.url }; };

    app.get('/api/studio/destinations/:id/guide', async (req, res) => {
        try {
            const d = await readEntity('destination', req.params.id);
            if (!d) return res.status(404).json({ error: 'Destination not found' });
            const own = (d.links || []).map(l => /^https:\/\/en\.wikivoyage\.org\/wiki\/([^?#]+)$/.exec(String(l.url || ''))).find(Boolean);
            const titles = [own ? decodeURIComponent(own[1]).replace(/_/g, ' ') : null, d.name, String(d.name).split(/ and |,/)[0].trim()];
            let guide = null;
            try { guide = await open.guide([...new Set(titles)]); } catch { /* unreachable */ }
            ok(res, { guide, source: await credit('wikivoyage') });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read the guide');
        }
    });

    app.get('/api/studio/advice/:country', async (req, res) => {
        const iso = String(req.params.country || '').toUpperCase();
        if (!/^[A-Z]{2}$/.test(iso)) return res.status(400).json({ error: 'Country code required' });
        try {
            ok(res, { country: iso, advice: await open.advice(iso), sources: [await credit('fcdo'), await credit('us-state')] });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read travel advice');
        }
    });

    app.get('/api/studio/destinations/:id/forecast', async (req, res) => {
        try {
            const d = await readEntity('destination', req.params.id);
            if (!d) return res.status(404).json({ error: 'Destination not found' });
            if (!Number.isFinite(d.lat) || !Number.isFinite(d.lon)) return ok(res, { forecast: null, source: await credit('open-meteo') });
            let forecast = null;
            try { forecast = await open.forecast(d.lat, d.lon); } catch { /* unreachable */ }
            ok(res, { forecast, source: await credit('open-meteo') });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read the forecast');
        }
    });

    // Public transport between stays, for the planner's legs. The app sends the legs it shows (coordinates and a
    // day), at most 12; each is answered from memory for a day.
    app.post('/api/studio/transit', async (req, res) => {
        try {
            const legs = Array.isArray(req.body?.legs) ? req.body.legs.slice(0, 12) : [];
            const pt = (p) => (p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 ? { lat: p.lat, lon: p.lon } : null);
            const out = [];
            for (const l of legs) {
                const from = pt(l?.from), to = pt(l?.to);
                const date = /^\d{4}-\d{2}-\d{2}$/.test(String(l?.date || '')) ? l.date : null;
                if (!from || !to || !date || typeof l.id !== 'string') { out.push({ id: String(l?.id || ''), status: 'invalid' }); continue; }
                try {
                    // 09:00 local, from the longitude's rough time zone (a journey's length barely depends on the exact hour).
                    const off = Math.max(-12, Math.min(14, Math.round(from.lon / 15)));
                    const zone = `${off < 0 ? '-' : '+'}${String(Math.abs(off)).padStart(2, '0')}:00`;
                    const journey = await open.transit(from, to, `${date}T09:00:00${zone}`);
                    out.push({ id: l.id.slice(0, 120), status: journey ? 'ok' : 'none', journey });
                } catch (err) {
                    out.push({ id: l.id.slice(0, 120), status: err.status === 429 ? 'limit' : 'error' });
                }
            }
            ok(res, { legs: out, source: await credit('transitous') });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read public transport');
        }
    });

    return open;
};

module.exports = { createOpenSources, registerOpenSourceRoutes };
