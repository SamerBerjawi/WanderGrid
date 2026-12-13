'use strict';
// Trip Studio: open sources that need no key (docs/TRIP_STUDIO.md section 12): a destination's Wikivoyage guide, UK
// and US travel advice for a country, a 16-day forecast for a destination, and public transport times between stays.
// (Live OpenStreetMap tags and Commons photos for a place come through providers.js with the keyed sources.)
// Requests and readers are in openSourcesCore.mjs. Answers are cached in memory for as long as each source's entry
// says; nothing here is written to the database. Every route is for signed-in members.

const core = import('./openSourcesCore.mjs');
const tier2Core = import('./tier2Core.mjs');

const TIMEOUT_MS = 8000;
const TRANSIT_PER_DAY = 300; // Transitous asks apps to stay well under 720 plans a day, or to talk to them first.
class PlainMap extends Map { constructor() { super(); } }

const { createMirrors, MirrorsResting } = require('../overpassMirrors');

/** Formats an IANA timezone's UTC offset (`±HH:MM`) on `date` (`YYYY-MM-DD`), or null if invalid. */
const tzOffsetForDate = (timeZone, date) => {
    if (typeof timeZone !== 'string' || !timeZone) return null;
    try {
        const d = new Date(`${date}T09:00:00Z`);
        if (Number.isNaN(d.getTime())) return null;
        const parts = new Intl.DateTimeFormat('en-US', { timeZone, timeZoneName: 'shortOffset' }).formatToParts(d);
        const tz = parts.find(p => p.type === 'timeZoneName')?.value || '';
        if (tz === 'GMT' || tz === 'UTC') return '+00:00';
        const m = /^(?:GMT|UTC)([+-])(\d{1,2})(?::(\d{2}))?$/.exec(tz);
        if (!m) return null;
        return `${m[1]}${m[2].padStart(2, '0')}:${m[3] || '00'}`;
    } catch {
        return null;
    }
};

/** Fallback UTC offset string derived from longitude when no IANA zone is known. */
const lonOffset = (lon) => {
    const off = Math.max(-12, Math.min(14, Math.round(lon / 15)));
    return `${off < 0 ? '-' : '+'}${String(Math.abs(off)).padStart(2, '0')}:00`;
};

const createOpenSources = ({ fetchImpl = (...a) => globalThis.fetch(...a), now = () => Date.now(), BoundedMap = PlainMap, pool = null } = {}) => {
    const cache = new BoundedMap(3000);
    const inflight = new Map();
    let transitDay = { day: '', count: 0, loaded: false };
    let mirrors = null; // Overpass mirrors with their cooldown, made on first use

    const getJson = async (req, { method = 'GET', body } = {}) => {
        const res = await fetchImpl(req.url, { method, headers: req.headers, body, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) { const err = new Error(`HTTP ${res.status}`); err.status = res.status; throw err; }
        return res.json();
    };

    const readDbCache = async (key) => {
        if (!pool) return null;
        try {
            const { rows } = await pool.query('SELECT value, expires_at FROM studio_open_cache WHERE key = $1', [key]);
            const row = rows[0];
            if (!row) return null;
            const exp = typeof row.expires_at === 'number' ? row.expires_at : Date.parse(row.expires_at);
            if (!Number.isFinite(exp) || exp <= now()) return null;
            return { value: row.value, expiresAt: exp };
        } catch {
            return null;
        }
    };

    const writeDbCache = async (key, value, expiresAtMs) => {
        if (!pool) return;
        try {
            await pool.query(
                'INSERT INTO studio_open_cache (key, value, expires_at) VALUES ($1, $2, $3) ON CONFLICT (key) DO UPDATE SET value = $2, expires_at = $3',
                [key, JSON.stringify(value), new Date(expiresAtMs).toISOString()],
            );
        } catch { /* non-fatal cache persistence failure */ }
    };

    const isCached = (key) => {
        const hit = cache.get(key);
        return Boolean(hit && hit.expiresAt > now());
    };

    /** Cached by key in RAM + Postgres for the source's hours; one request at a time per key. Failures are not cached. */
    const cached = async (key, hours, load) => {
        const hit = cache.get(key);
        if (hit && hit.expiresAt > now()) return hit.value;
        if (inflight.has(key)) return inflight.get(key);
        const p = (async () => {
            try {
                const dbHit = await readDbCache(key);
                if (dbHit) {
                    cache.set(key, dbHit);
                    return dbHit.value;
                }
                const value = await load();
                const expiresAt = now() + hours * 3600000;
                cache.set(key, { value, expiresAt });
                await writeDbCache(key, value, expiresAt);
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
        const dbHit = await readDbCache(key);
        if (dbHit) {
            cache.set(key, dbHit);
            return dbHit.value;
        }
        const day = new Date(now()).toISOString().slice(0, 10);
        if (transitDay.day !== day) {
            transitDay = { day, count: 0, loaded: false };
        }
        if (pool && !transitDay.loaded) {
            const saved = await readDbCache(`transitous:day:${day}`);
            transitDay.loaded = true;
            if (saved && Number.isFinite(saved.value?.count)) transitDay.count = Math.max(transitDay.count, saved.value.count);
        }
        if (transitDay.count >= TRANSIT_PER_DAY) { const err = new Error('daily limit'); err.status = 429; throw err; }
        transitDay.count++;
        if (pool) await writeDbCache(`transitous:day:${day}`, { count: transitDay.count }, now() + 48 * 3600000);
        return cached(key, await hoursOf('transitous'), async () => c.readTransit(await getJson(c.transitRequest(from, to, time))));
    };

    const events = async (lat, lon, startDate, endDate, key) => {
        if (!key) return [];
        const t2 = await tier2Core;
        const cKey = `tm:${lat.toFixed(2)},${lon.toFixed(2)}:${startDate}:${endDate}`;
        return cached(cKey, 6, async () => {
            const req = t2.ticketmasterRequest({ lat, lon, startDate, endDate, key });
            return t2.readTicketmasterEvents(await getJson(req));
        });
    };

    return { guide, advice, forecast, osm, photos, transit, events, isCached };
};

const inList = (col, values, params) => {
    const marks = values.map((v) => { params.push(v); return `$${params.length}`; });
    return `${col} IN (${marks.join(', ')})`;
};

const registerOpenSourceRoutes = (app, { pool, sendError, BoundedMap, workspaceSecret = null, open = createOpenSources({ BoundedMap, pool }) }) => {
    const readEntity = async (kind, id) => (await pool.query('SELECT data FROM catalog_entities WHERE kind = $1 AND id = $2', [kind, String(id)])).rows[0]?.data || null;
    const ok = (res, body) => { res.set('Cache-Control', 'private, max-age=600'); res.json(body); };
    const noCache = (res, body) => { res.set('Cache-Control', 'private, no-store'); res.json(body); };
    const credit = async (id) => { const s = (await core).openSourceById(id); return { name: s.name, credit: s.credit, url: s.url }; };

    app.get('/api/studio/destinations/:id/guide', async (req, res) => {
        try {
            const d = await readEntity('destination', req.params.id);
            if (!d) return res.status(404).json({ error: 'Destination not found' });
            const own = (d.links || []).map(l => /^https:\/\/en\.wikivoyage\.org\/wiki\/([^?#]+)$/.exec(String(l.url || ''))).find(Boolean);
            const titles = [own ? decodeURIComponent(own[1]).replace(/_/g, ' ') : null, d.name, String(d.name).split(/ and |,/)[0].trim()];
            try {
                const guide = await open.guide([...new Set(titles)]);
                ok(res, { guide, status: guide ? 'ok' : 'none', source: await credit('wikivoyage') });
            } catch {
                noCache(res, { guide: null, status: 'unavailable', source: await credit('wikivoyage') });
            }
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
            if (!Number.isFinite(d.lat) || !Number.isFinite(d.lon)) return ok(res, { forecast: null, status: 'none', source: await credit('open-meteo') });
            try {
                const forecast = await open.forecast(d.lat, d.lon);
                ok(res, { forecast, status: forecast ? 'ok' : 'none', source: await credit('open-meteo') });
            } catch {
                noCache(res, { forecast: null, status: 'unavailable', source: await credit('open-meteo') });
            }
        } catch (err) {
            sendError(res, err, 500, 'Failed to read the forecast');
        }
    });

    // Public transport between stays, for the planner's legs. The app sends the legs it shows (coordinates and a
    // day), at most 12; runs up to 3 legs concurrently using each destination's IANA timezone when available.
    app.post('/api/studio/transit', async (req, res) => {
        try {
            const legs = Array.isArray(req.body?.legs) ? req.body.legs.slice(0, 12) : [];
            const pt = (p) => (p && Number.isFinite(p.lat) && Number.isFinite(p.lon) && Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180 ? { lat: p.lat, lon: p.lon } : null);
            const fromDestIds = [...new Set(legs.map(l => {
                if (typeof l?.timezone === 'string' && l.timezone) return null;
                const cand = typeof l?.fromId === 'string' ? l.fromId : (typeof l?.id === 'string' && l.id.includes('>') ? l.id.split('>')[0] : null);
                return cand && /^[a-z0-9-]+:[a-z0-9-]+$/i.test(cand) ? cand : null;
            }).filter(Boolean))];
            const tzByDest = new Map();
            if (fromDestIds.length && pool) {
                try {
                    const params = [];
                    const { rows } = await pool.query(`SELECT id, data FROM catalog_entities WHERE kind = 'destination' AND ${inList('id', fromDestIds, params)}`, params);
                    for (const r of rows) if (r.data?.timezone) tzByDest.set(r.id, r.data.timezone);
                } catch { /* fallback to longitude offset */ }
            }
            const runLeg = async (l) => {
                const from = pt(l?.from), to = pt(l?.to);
                const date = /^\d{4}-\d{2}-\d{2}$/.test(String(l?.date || '')) ? l.date : null;
                if (!from || !to || !date || typeof l.id !== 'string') return { id: String(l?.id || ''), status: 'invalid' };
                try {
                    const destKey = typeof l?.fromId === 'string' ? l.fromId : (l.id.includes('>') ? l.id.split('>')[0] : null);
                    const tz = (typeof l?.timezone === 'string' && l.timezone) || (destKey ? tzByDest.get(destKey) : null);
                    const zone = (tz && tzOffsetForDate(tz, date)) || lonOffset(from.lon);
                    const journey = await open.transit(from, to, `${date}T09:00:00${zone}`);
                    return { id: l.id.slice(0, 120), status: journey ? 'ok' : 'none', journey };
                } catch (err) {
                    return { id: l.id.slice(0, 120), status: err.status === 429 ? 'limit' : 'error' };
                }
            };
            const out = new Array(legs.length);
            let next = 0;
            const workers = Array.from({ length: Math.min(3, Math.max(1, legs.length)) }, async () => {
                while (next < legs.length) {
                    const idx = next++;
                    out[idx] = await runLeg(legs[idx]);
                }
            });
            await Promise.all(workers);
            ok(res, { legs: out, source: await credit('transitous') });
        } catch (err) {
            sendError(res, err, 500, 'Failed to read public transport');
        }
    });

    // Live events for exact trip dates & coordinates via optional Ticketmaster Discovery key (Phase 5).
    const tmSource = { name: 'Ticketmaster', credit: 'Event listings from Ticketmaster Discovery.', url: 'https://developer.ticketmaster.com/' };
    app.get('/api/studio/events', async (req, res) => {
        try {
            const key = workspaceSecret ? String(await workspaceSecret('ticketmasterApiKey') || '').trim() : '';
            if (!key) return res.json({ configured: false, events: [], source: null });
            const lat = Number(req.query.lat);
            const lon = Number(req.query.lon);
            const start = String(req.query.start || '');
            const end = String(req.query.end || '');
            if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) {
                return res.status(400).json({ error: 'Valid lat and lon are required' });
            }
            if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end) || end < start) {
                return res.status(400).json({ error: 'Valid start and end dates (YYYY-MM-DD) are required' });
            }
            const spanDays = (Date.parse(`${end}T00:00:00Z`) - Date.parse(`${start}T00:00:00Z`)) / 86400000;
            if (spanDays > 45) return res.status(400).json({ error: 'Date range cannot exceed 45 days' });
            try {
                const events = await open.events(lat, lon, start, end, key);
                ok(res, { configured: true, status: events.length ? 'ok' : 'none', events, source: tmSource });
            } catch {
                noCache(res, { configured: true, status: 'unavailable', events: [], source: tmSource });
            }
        } catch (err) {
            sendError(res, err, 500, 'Failed to read live events');
        }
    });

    return open;
};

module.exports = { createOpenSources, registerOpenSourceRoutes, tzOffsetForDate };
