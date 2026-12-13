/**
 * Trip Studio Phase 5 (Tier-2 optional enrichers & grounded AI): pure request builders and response parsers for
 * Geoapify Places, Ticketmaster Discovery, and Gemini grounded summary polish. Zero I/O, zero dependencies.
 */
import { isSafePublicUrl } from './packCore.mjs';

const cleanPlain = (value, max = 350) => {
    const s = String(value || '')
        .replace(/[<>]/g, ' ')
        .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    if (!s) return null;
    if (s.length <= max) return s;
    const cut = s.slice(0, max - 1);
    const space = cut.lastIndexOf(' ');
    return `${(space > 40 ? cut.slice(0, space) : cut).replace(/[.,;:\s]+$/, '')}…`;
};

/* ------------------------------------------------------------------ Geoapify Places */

const geoapifyType = (cats = []) => {
    const joined = cats.join(' ');
    if (/\bcatering\.(bar|pub|biergarten|taproom)\b/.test(joined)) return 'drink';
    if (/\bcatering\b/.test(joined)) return 'eat';
    if (/\bcommercial\b/.test(joined)) return 'buy';
    if (/\bentertainment\b|\bactivity\b|\bsport\b/.test(joined)) return 'do';
    return 'see';
};

export const geoapifyRequest = ({ lat, lon, key, radiusM = 6000, limit = 12 }) => {
    const url = new URL('https://api.geoapify.com/v2/places');
    url.searchParams.set('categories', 'tourism.sights,tourism.attraction,heritage,entertainment.museum,entertainment.culture,catering.restaurant');
    url.searchParams.set('filter', `circle:${lon},${lat},${Math.round(radiusM)}`);
    url.searchParams.set('bias', `proximity:${lon},${lat}`);
    url.searchParams.set('limit', String(Math.min(20, Math.max(1, Number(limit) || 12))));
    url.searchParams.set('lang', 'en');
    url.searchParams.set('apiKey', key);
    return { url: url.toString(), headers: { accept: 'application/json' } };
};

export const readGeoapifyPlaces = (body) => {
    const features = Array.isArray(body?.features) ? body.features : [];
    const out = [];
    const seen = new Set();
    for (const f of features) {
        const p = f?.properties || {};
        const name = cleanPlain(p.name, 140);
        const lat = Number(p.lat ?? f?.geometry?.coordinates?.[1]);
        const lon = Number(p.lon ?? f?.geometry?.coordinates?.[0]);
        if (!name || !Number.isFinite(lat) || !Number.isFinite(lon)) continue;
        const key = name.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);

        const cats = Array.isArray(p.categories) ? p.categories.map(String) : [];
        const rawHours = cleanPlain(p.opening_hours, 200);
        const rawWeb = isSafePublicUrl(p.website) ? p.website : null;
        const wc = p.facilities?.wheelchair;
        const wheelchair = wc === true ? 'yes' : wc === false ? 'no' : (wc === 'yes' || wc === 'no' || wc === 'limited' ? wc : null);
        const rawAddr = cleanPlain(p.address_line2 || p.street, 180);
        const readableCat = cats.find(c => c.includes('.'))?.split('.').pop()?.replace(/_/g, ' ') || 'place of interest';
        const content = cleanPlain(rawAddr ? `${readableCat} (${rawAddr}).` : `${readableCat}.`, 300);

        out.push({
            qid: null,
            name,
            type: geoapifyType(cats),
            lat: Math.round(lat * 1e6) / 1e6,
            lon: Math.round(lon * 1e6) / 1e6,
            content,
            hours: rawHours,
            price: null,
            url: rawWeb,
            ...(wheelchair ? { wheelchair } : {}),
            placeSource: 'geoapify',
        });
    }
    return out;
};

/* ------------------------------------------------------------------ Ticketmaster Discovery */

export const ticketmasterRequest = ({ lat, lon, startDate, endDate, key, radiusKm = 25, size = 12 }) => {
    const url = new URL('https://app.ticketmaster.com/discovery/v2/events.json');
    url.searchParams.set('apikey', key);
    url.searchParams.set('latlong', `${lat.toFixed(4)},${lon.toFixed(4)}`);
    url.searchParams.set('radius', String(radiusKm));
    url.searchParams.set('unit', 'km');
    url.searchParams.set('startDateTime', `${startDate}T00:00:00Z`);
    url.searchParams.set('endDateTime', `${endDate}T23:59:59Z`);
    url.searchParams.set('size', String(Math.min(20, Math.max(1, Number(size) || 12))));
    url.searchParams.set('sort', 'date,asc');
    return { url: url.toString(), headers: { accept: 'application/json' } };
};

export const readTicketmasterEvents = (body) => {
    const raw = Array.isArray(body?._embedded?.events) ? body._embedded.events : [];
    const out = [];
    const seen = new Set();
    for (const ev of raw) {
        const id = cleanPlain(ev?.id, 80);
        const name = cleanPlain(ev?.name, 160);
        const date = /^\d{4}-\d{2}-\d{2}$/.test(String(ev?.dates?.start?.localDate || '')) ? ev.dates.start.localDate : null;
        if (!id || !name || !date) continue;
        const dedup = `${name.toLowerCase()}|${date}`;
        if (seen.has(dedup)) continue;
        seen.add(dedup);
        const rawTime = String(ev?.dates?.start?.localTime || '');
        const time = /^\d{2}:\d{2}/.test(rawTime) ? rawTime.slice(0, 5) : null;
        const venue = cleanPlain(ev?._embedded?.venues?.[0]?.name, 120);
        const cls = ev?.classifications?.[0];
        const category = cleanPlain(cls?.genre?.name && cls.genre.name !== 'Undefined' ? cls.genre.name : cls?.segment?.name, 80);
        const url = isSafePublicUrl(ev?.url) ? ev.url : null;
        out.push({ id, name, date, time, venue, category, url });
    }
    return out;
};

/* ------------------------------------------------------------------ Gemini Grounded Editorial Pass */

export const buildGeminiEnrichPayload = (curated, existingEdits = {}) => {
    const dEdits = existingEdits?.destinations || {};
    const pEdits = existingEdits?.places || {};
    const destinations = (curated?.destinations || [])
        .filter(d => !dEdits[d.id]?.summary)
        .slice(0, 16)
        .map(d => ({ id: d.id, name: d.name, countryCode: d.countryCode, tags: (d.tags || []).slice(0, 4), currentSummary: d.summary }));

    const places = (curated?.activities || [])
        .filter(a => !pEdits[a.id]?.summary)
        .sort((a, b) => {
            const ar = a.summaryBy === 'rule' ? 0 : 1;
            const br = b.summaryBy === 'rule' ? 0 : 1;
            if (ar !== br) return ar - br;
            return String(a.summary || '').length - String(b.summary || '').length;
        })
        .slice(0, 40)
        .map(a => ({ id: a.id, dest: a.dest, name: a.name, cats: (a.cats || []).slice(0, 3), priority: a.priority, currentSummary: a.summary }));

    const data = { destinations, places };
    const prompt = [
        'You are editing a travel destination pack.',
        'Rewrite crisp 1-2 sentence summaries (max 300 chars each, plain text only, NO HTML or angle brackets) ONLY for the items provided in the JSON below.',
        'Strictly use only facts visible in the provided item names, categories, tags, and currentSummary.',
        'Do NOT invent opening hours, ticket prices, dates, or new places.',
        'Return pure JSON with exact shape: {"destinations":{"<id>":{"summary":"..."}},"places":{"<id>":{"summary":"..."}}}.',
        '',
        JSON.stringify(data),
    ].join('\n');

    return {
        destinations,
        places,
        body: {
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: 'application/json', temperature: 0.2 },
        },
    };
};

export const parseGeminiEnrichResponse = (rawText, allowedDestIds = [], allowedPlaceIds = []) => {
    const destSet = allowedDestIds instanceof Set ? allowedDestIds : new Set(allowedDestIds);
    const placeSet = allowedPlaceIds instanceof Set ? allowedPlaceIds : new Set(allowedPlaceIds);
    const cleaned = String(rawText || '')
        .trim()
        .replace(/^```(?:json)?\s*/i, '')
        .replace(/\s*```$/i, '')
        .trim();
    if (!cleaned) return { destinations: {}, places: {} };

    let parsed;
    try { parsed = JSON.parse(cleaned); } catch { return { destinations: {}, places: {} }; }
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return { destinations: {}, places: {} };

    const readMap = (src, allowed) => {
        const out = {};
        if (!src || typeof src !== 'object' || Array.isArray(src)) return out;
        for (const [id, entry] of Object.entries(src)) {
            if (!allowed.has(id)) continue;
            const summary = cleanPlain(entry?.summary, 350);
            if (summary && summary.length >= 12) out[id] = { summary };
        }
        return out;
    };
    return {
        destinations: readMap(parsed.destinations, destSet),
        places: readMap(parsed.places, placeSet),
    };
};
