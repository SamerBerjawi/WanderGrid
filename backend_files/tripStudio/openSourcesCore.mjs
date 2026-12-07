// Trip Studio: open sources that need no key (docs/TRIP_STUDIO.md section 12). Pure and dependency-free like
// packCore.mjs: the registry with each source's licence and credit, the requests we send, and the reading of each
// answer into a plain shape. The server (openSources.js) fetches and caches; tests feed recorded made-up answers.
//
// Every source here is free to use without a key, under the terms in its registry entry. Each answer is shown with
// its credit and a link to the source; nothing personal is sent (a place name, coordinates, a country, a date).

export const OPEN_SOURCES = [
    { id: 'wikivoyage', name: 'Wikivoyage', license: 'CC BY-SA 4.0', credit: 'Travel guide text from Wikivoyage, CC BY-SA 4.0.', url: 'https://www.wikivoyage.org/', cacheHours: 7 * 24 },
    { id: 'open-meteo', name: 'Open-Meteo', license: 'CC BY 4.0', credit: 'Weather forecast by Open-Meteo.com, CC BY 4.0.', url: 'https://open-meteo.com/', cacheHours: 3 },
    { id: 'fcdo', name: 'UK Foreign, Commonwealth & Development Office', license: 'OGL-UK-3.0', credit: 'UK travel advice from GOV.UK, Open Government Licence v3.0.', url: 'https://www.gov.uk/foreign-travel-advice', cacheHours: 6 },
    { id: 'us-state', name: 'US Department of State', license: 'public-domain', credit: 'US travel advisory from travel.state.gov.', url: 'https://travel.state.gov/', cacheHours: 6 },
    { id: 'nager', name: 'Nager.Date', license: 'MIT', credit: 'Public holidays from Nager.Date.', url: 'https://date.nager.at/', cacheHours: 24 },
    { id: 'osm', name: 'OpenStreetMap', license: 'ODbL-1.0', credit: '© OpenStreetMap contributors, ODbL.', url: 'https://www.openstreetmap.org/copyright', cacheHours: 24 },
    { id: 'commons', name: 'Wikimedia Commons', license: 'per file', credit: 'Photos from Wikimedia Commons, each under its own licence.', url: 'https://commons.wikimedia.org/', cacheHours: 7 * 24 },
    { id: 'transitous', name: 'Transitous', license: 'ODbL-1.0 and per feed', credit: 'Public transport routing by Transitous, from open timetable data and © OpenStreetMap contributors.', url: 'https://transitous.org/sources/', cacheHours: 24 },
];
export const openSourceById = (id) => OPEN_SOURCES.find(s => s.id === id) || null;

/** Identifies WanderGrid to services that ask for it (Wikimedia, Transitous, Overpass). */
export const USER_AGENT = 'WanderGrid/1.x (self-hosted travel planner; +https://github.com/SamerBerjawi/WanderGrid)';

const text = (v, max = 400) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null);
const num = (v) => { const n = Number(v); return Number.isFinite(n) ? n : null; };
const httpsUrl = (v) => { try { const u = new URL(String(v)); return u.protocol === 'https:' ? u.toString() : null; } catch { return null; } };
/** Plain text from a little HTML (attribution fields, advisory summaries). */
export const stripHtml = (s) => String(s || '').replace(/<br\s*\/?>/gi, ' ').replace(/<[^>]*>/g, '').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();
const clip = (s, max) => (s.length > max ? `${s.slice(0, max).replace(/\s+\S*$/, '')}…` : s);

// --- Countries ---

const REGION_NAMES = typeof Intl !== 'undefined' && Intl.DisplayNames ? new Intl.DisplayNames(['en'], { type: 'region' }) : null;
export const countryName = (iso) => { try { return REGION_NAMES?.of(String(iso).toUpperCase()) || String(iso).toUpperCase(); } catch { return String(iso).toUpperCase(); } };

// GOV.UK's slugs where they differ from the English short name.
const FCDO_SLUG = { US: 'usa', CZ: 'czech-republic', KR: 'south-korea', KP: 'north-korea', CI: 'cote-d-ivoire', MM: 'myanmar', CD: 'democratic-republic-of-the-congo', CG: 'congo', PS: 'the-occupied-palestinian-territories', TR: 'turkey', VA: 'italy', GB: null };
export const fcdoSlug = (iso) => {
    const code = String(iso || '').toUpperCase();
    if (code in FCDO_SLUG) return FCDO_SLUG[code];
    return countryName(code).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
};

// The State Department titles a few countries by another name than the English short name.
const US_NAME = { US: null, KR: 'South Korea', KP: 'North Korea', CZ: 'Czech Republic', CI: "Cote d'Ivoire", MM: 'Burma', CD: 'Democratic Republic of the Congo', CG: 'Republic of the Congo', MK: 'North Macedonia', TR: 'Turkey', HK: 'Hong Kong', MO: 'Macau', VA: 'Holy See' };

// --- Wikivoyage ---

/** The plain-text article (TextExtracts), which keeps "== See ==" headings. */
export const wikivoyageRequest = (title, lang = 'en') => ({
    url: `https://${lang}.wikivoyage.org/w/api.php?action=query&prop=extracts&explaintext=1&exsectionformat=wiki&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(title)}`,
    headers: { accept: 'application/json', 'Api-User-Agent': USER_AGENT },
});

const GUIDE_SECTIONS = ['Understand', 'Get in', 'Get around', 'See', 'Do', 'Eat', 'Drink', 'Sleep', 'Stay safe', 'Go next'];

/** The guide's lead and its main sections as short plain text (each clipped), or null for a missing page. */
export const readWikivoyage = (body, { lang = 'en', maxSection = 1400 } = {}) => {
    const page = body?.query?.pages?.[0];
    if (!page || page.missing || typeof page.extract !== 'string' || !page.extract.trim()) return null;
    const lines = page.extract.split('\n');
    const sections = [];
    let lead = [];
    let current = null;
    for (const line of lines) {
        const h = /^(={2,})\s*(.+?)\s*\1\s*$/.exec(line);
        if (h) {
            if (h[1].length === 2) { current = { title: h[2], lines: [] }; sections.push(current); }
            else if (current) current.lines.push(h[2]);
            continue;
        }
        (current ? current.lines : lead).push(line);
    }
    const tidy = (ls, max) => clip(ls.map(l => l.trim()).filter(Boolean).join('\n'), max);
    return {
        title: text(page.title, 200),
        url: `https://${lang}.wikivoyage.org/wiki/${encodeURIComponent(String(page.title).replace(/ /g, '_'))}`,
        lead: tidy(lead, 700) || null,
        sections: sections.filter(s => GUIDE_SECTIONS.includes(s.title)).map(s => ({ title: s.title, text: tidy(s.lines, maxSection) })).filter(s => s.text),
    };
};

// --- Travel advice ---

export const fcdoRequest = (slug) => ({ url: `https://www.gov.uk/api/content/foreign-travel-advice/${encodeURIComponent(slug)}`, headers: { accept: 'application/json' } });

const FCDO_ALERT = {
    avoid_all_travel_to_whole_country: 'Advises against all travel to the whole country',
    avoid_all_travel_to_parts: 'Advises against all travel to parts of the country',
    avoid_all_but_essential_travel_to_whole_country: 'Advises against all but essential travel to the whole country',
    avoid_all_but_essential_travel_to_parts: 'Advises against all but essential travel to parts of the country',
};

/** UK advice: alerts in words (none = no travel warning), the last change and when, and the page. */
export const readFcdo = (body) => {
    if (!body || typeof body !== 'object' || !body.base_path) return null;
    const alerts = (Array.isArray(body.details?.alert_status) ? body.details.alert_status : []).map(a => FCDO_ALERT[a]).filter(Boolean);
    return {
        source: 'fcdo',
        title: text(body.title, 200),
        url: `https://www.gov.uk${body.base_path}`,
        level: alerts.length ? (alerts.some(a => /all travel/.test(a) && !/but essential/.test(a)) ? 4 : 3) : null,
        alerts,
        change: text(body.details?.change_description, 300),
        updated: text(body.public_updated_at, 40),
    };
};

export const usStateRequest = () => ({ url: 'https://cadataapi.state.gov/api/TravelAdvisories', headers: { accept: 'application/json' } });

/** The US advisory for a country from the full list, matched by the name before " - Level". */
export const readUsState = (list, iso) => {
    const code = String(iso || '').toUpperCase();
    const name = code in US_NAME ? US_NAME[code] : countryName(code);
    if (!name || !Array.isArray(list)) return null;
    const fold = (s) => String(s).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
    const entry = list.find(e => fold(String(e?.Title || '').split(/\s+-\s+Level/i)[0]) === fold(name));
    if (!entry) return null;
    const m = /Level\s+(\d)\s*:\s*([^<]+)$/i.exec(String(entry.Title));
    return {
        source: 'us-state',
        title: text(entry.Title, 200),
        url: httpsUrl(entry.Link),
        level: m ? Number(m[1]) : null,
        label: m ? m[2].trim() : null,
        summary: entry.Summary ? clip(stripHtml(entry.Summary), 500) : null,
        updated: text(entry.Updated, 40),
    };
};

// --- Weather forecast ---

export const forecastRequest = (lat, lon) => ({
    url: `https://api.open-meteo.com/v1/forecast?latitude=${Number(lat).toFixed(4)}&longitude=${Number(lon).toFixed(4)}&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_sum,precipitation_probability_max&timezone=auto&forecast_days=16`,
    headers: { accept: 'application/json' },
});

// WMO weather interpretation codes, as Open-Meteo documents them.
const WMO = [[0, 'Clear'], [1, 'Mostly clear'], [2, 'Partly cloudy'], [3, 'Overcast'], [45, 'Fog'], [48, 'Fog'], [51, 'Drizzle'], [53, 'Drizzle'], [55, 'Drizzle'], [56, 'Freezing drizzle'], [57, 'Freezing drizzle'], [61, 'Light rain'], [63, 'Rain'], [65, 'Heavy rain'], [66, 'Freezing rain'], [67, 'Freezing rain'], [71, 'Light snow'], [73, 'Snow'], [75, 'Heavy snow'], [77, 'Snow grains'], [80, 'Showers'], [81, 'Showers'], [82, 'Heavy showers'], [85, 'Snow showers'], [86, 'Snow showers'], [95, 'Thunderstorm'], [96, 'Thunderstorm, hail'], [99, 'Thunderstorm, hail']];
export const weatherLabel = (code) => (WMO.find(([c]) => c === Number(code)) || [null, null])[1];

export const readForecast = (body) => {
    const d = body?.daily;
    if (!d || !Array.isArray(d.time)) return null;
    return {
        timezone: text(body.timezone, 60),
        days: d.time.map((date, i) => ({
            date,
            tmax: num(d.temperature_2m_max?.[i]), tmin: num(d.temperature_2m_min?.[i]),
            precipMm: num(d.precipitation_sum?.[i]), precipChance: num(d.precipitation_probability_max?.[i]),
            code: num(d.weather_code?.[i]), label: weatherLabel(d.weather_code?.[i]),
        })).filter(x => /^\d{4}-\d{2}-\d{2}$/.test(x.date)),
    };
};

// --- OpenStreetMap (live) ---

export const OVERPASS_MIRRORS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
export const overpassQuery = (wikidata) => (/^Q\d+$/.test(String(wikidata || '')) ? `[out:json][timeout:15];nwr["wikidata"="${wikidata}"];out tags 5;` : null);

const OSM_YESNO = { yes: 'Yes', no: 'No', limited: 'Limited', designated: 'Yes' };
/** Today's OpenStreetMap tags that matter for a visit, from the element that has the most of them. */
export const readOverpass = (body) => {
    const els = Array.isArray(body?.elements) ? body.elements : [];
    const score = (t) => ['opening_hours', 'wheelchair', 'fee', 'charge', 'website'].filter(k => t?.[k]).length;
    const best = els.filter(e => e?.tags).sort((a, b) => score(b.tags) - score(a.tags) || String(a.type + a.id).localeCompare(String(b.type + b.id)))[0];
    if (!best) return null;
    const t = best.tags;
    const facts = [];
    if (t.opening_hours) facts.push({ label: 'Opening hours', value: text(t.opening_hours, 200) });
    if (t.fee) facts.push({ label: 'Entry fee', value: t.fee === 'no' ? 'Free' : t.fee === 'yes' ? 'Yes' : text(t.fee, 80) });
    if (t.charge) facts.push({ label: 'Charge', value: text(t.charge, 120) });
    if (t.wheelchair) facts.push({ label: 'Wheelchair', value: OSM_YESNO[t.wheelchair] || text(t.wheelchair, 40) });
    if (t['toilets:wheelchair']) facts.push({ label: 'Accessible toilets', value: OSM_YESNO[t['toilets:wheelchair']] || text(t['toilets:wheelchair'], 40) });
    const checked = text(t['check_date:opening_hours'] || t.check_date, 20);
    return {
        url: `https://www.openstreetmap.org/${best.type}/${best.id}`,
        facts,
        checked: checked && /^\d{4}-\d{2}(-\d{2})?$/.test(checked) ? checked : null,
        website: httpsUrl(t.website || t['contact:website']),
    };
};

// --- Wikimedia Commons photos ---

/** Photos taken near a place (geotagged files), with their licence and author. */
export const commonsRequest = (lat, lon, { radius = 150, limit = 12, width = 640 } = {}) => ({
    url: `https://commons.wikimedia.org/w/api.php?action=query&format=json&formatversion=2&generator=geosearch&ggscoord=${Number(lat).toFixed(5)}%7C${Number(lon).toFixed(5)}&ggsradius=${radius}&ggslimit=${limit}&ggsnamespace=6&prop=imageinfo&iiprop=url%7Cextmetadata%7Cmime&iiurlwidth=${width}&iiextmetadatafilter=Artist%7CLicenseShortName%7CUsageTerms`,
    headers: { accept: 'application/json', 'Api-User-Agent': USER_AGENT },
});

const FREE_LICENSE = /^(CC0|CC BY(-SA)? \d|CC-BY(-SA)?-\d|Public domain|PD)/i;
export const readCommons = (body, { max = 8 } = {}) => {
    const pages = Array.isArray(body?.query?.pages) ? body.query.pages : [];
    const out = [];
    for (const p of [...pages].sort((a, b) => (a.index ?? 0) - (b.index ?? 0))) {
        const ii = p.imageinfo?.[0];
        if (!ii || !/^image\/(jpeg|png|webp)$/.test(String(ii.mime || ''))) continue;
        const license = stripHtml(ii.extmetadata?.LicenseShortName?.value);
        if (!FREE_LICENSE.test(license)) continue;
        const thumb = httpsUrl(ii.thumburl);
        const page = httpsUrl(ii.descriptionurl);
        if (!thumb || !page || !/^https:\/\/upload\.wikimedia\.org\//.test(thumb)) continue;
        out.push({ file: String(p.title || '').replace(/^File:/, ''), thumb, url: page, author: clip(stripHtml(ii.extmetadata?.Artist?.value) || 'Unknown author', 120), license, ratio: ii.thumbwidth && ii.thumbheight ? Math.round((ii.thumbwidth / ii.thumbheight) * 100) / 100 : null });
        if (out.length >= max) break;
    }
    return out;
};

// --- Public transport between stays ---

/** One journey search (MOTIS 2 API on Transitous) leaving at a given local time. */
export const transitRequest = (from, to, time) => ({
    url: `https://api.transitous.org/api/v5/plan?fromPlace=${Number(from.lat).toFixed(5)},${Number(from.lon).toFixed(5)}&toPlace=${Number(to.lat).toFixed(5)},${Number(to.lon).toFixed(5)}&time=${encodeURIComponent(time)}&numItineraries=3`,
    headers: { accept: 'application/json', 'User-Agent': USER_AGENT },
});

/** The quickest public transport journey found, or null (no timetable data or no connection). */
export const readTransit = (body) => {
    const its = (Array.isArray(body?.itineraries) ? body.itineraries : []).filter(i => num(i?.duration) && Array.isArray(i.legs) && i.legs.some(l => l.mode && l.mode !== 'WALK'));
    if (!its.length) return null;
    const best = [...its].sort((a, b) => a.duration - b.duration || (a.transfers ?? 0) - (b.transfers ?? 0))[0];
    const ride = best.legs.filter(l => l.mode && l.mode !== 'WALK');
    return {
        minutes: Math.round(best.duration / 60),
        transfers: num(best.transfers) ?? Math.max(0, ride.length - 1),
        modes: [...new Set(ride.map(l => String(l.mode)))].slice(0, 4),
        lines: ride.map(l => text(l.routeShortName || l.tripShortName || l.displayName, 30)).filter(Boolean).slice(0, 4),
        departure: text(best.startTime, 40),
        arrival: text(best.endTime, 40),
    };
};

// --- Read more (links that search a site; nothing is fetched or copied) ---

export const READ_MORE = [
    { id: 'lonelyplanet', group: 'General', name: 'Lonely Planet', site: 'lonelyplanet.com' },
    { id: 'ricksteves', group: 'General', name: 'Rick Steves', site: 'ricksteves.com', europeOnly: true },
    { id: 'atlasobscura', group: 'General', name: 'Atlas Obscura', site: 'atlasobscura.com' },
    { id: 'timeout', group: 'General', name: 'Time Out', site: 'timeout.com' },
    { id: 'culturetrip', group: 'General', name: 'Culture Trip', site: 'theculturetrip.com' },
    { id: 'nomadicmatt', group: 'Blogs', name: 'Nomadic Matt', site: 'nomadicmatt.com' },
    { id: 'earthtrekkers', group: 'Blogs', name: 'Earth Trekkers', site: 'earthtrekkers.com' },
    { id: 'wanderlust', group: 'Blogs', name: 'Wanderlust', site: 'wanderlust.co.uk' },
];
const EUROPE = new Set('AD AL AT BA BE BG BY CH CY CZ DE DK EE ES FI FO FR GB GI GR HR HU IE IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS SE SI SK SM UA VA XK'.split(' '));

/** "Read more" links for a destination or place: a site search for its name and country, per site. */
export const readMoreLinks = (name, countryCode) => {
    const country = countryName(countryCode);
    const q = `${name} ${country}`.trim();
    return READ_MORE.filter(s => !s.europeOnly || EUROPE.has(String(countryCode).toUpperCase())).map(s => ({
        id: s.id, group: s.group, name: s.name,
        url: `https://duckduckgo.com/?q=${encodeURIComponent(`site:${s.site} ${q}`)}`,
    }));
};
