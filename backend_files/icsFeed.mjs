/**
 * The iCalendar emitter shared by the subscription feed (`GET /api/calendar/<token>/feed.ics`, backend) and
 * the app's own .ics files (trip export, flight export, calendar download, frontend). One plain ES module with
 * no dependencies, so Node (CommonJS server, `import()`) and Vite load the same code and the two cannot drift.
 *
 * What it writes: an all-day event per trip, a timed event per transport leg, a check-in and a check-out (or one
 * span) per stay, a timed event per activity, and optionally leave and public holidays. Times with a known time
 * zone are written in UTC; everything else is a floating local time, so a viewer's zone never shifts it.
 * Text is escaped and lines are folded at 75 octets per RFC 5545; UIDs come from record ids, so an edited item
 * updates the same calendar event.
 */

import { resolveHolidayDays } from './holidaySchedule.mjs';

/* ------------------------------------------------------------------ options (feed query parameters) */

export const DEFAULT_FEED_OPTIONS = Object.freeze({
    trips: true,          // an all-day event per trip
    flights: true,        // each flight leg as a timed event
    transport: false,     // trains, buses, ferries, cruises and car legs
    stays: true,          // check-in and check-out (or one span)
    activities: false,    // timed activities
    leave: false,         // your time off as all-day events
    holidays: false,      // public holidays of the calendars you follow
    planning: false,      // trips still in Planning (tentative)
    stay: 'split',        // 'split' = check-in + check-out events, 'span' = one all-day event
    cost: false,          // put prices in descriptions
    reminders: false,     // VALARMs
    private: 'full',      // Private trips: 'full' details, 'busy' (a bare block) or 'hide'
    redactPrivate: false, // Strip PNR confirmation codes, seat numbers, tail numbers & cost from descriptions
    remindFlight: 180,    // minutes before a flight or other transport leg
    remindStay: 1440,     // minutes before a check-in
    remindActivity: 60,   // minutes before an activity
});

const BOOLEAN_KEYS = ['trips', 'flights', 'transport', 'stays', 'activities', 'leave', 'holidays', 'planning', 'cost', 'reminders', 'redactPrivate'];
const MINUTE_KEYS = ['remindFlight', 'remindStay', 'remindActivity'];
const MAX_MINUTES = 60 * 24 * 14;

const truthy = (v) => /^(1|true|on|yes)$/i.test(String(v).trim());
const falsy = (v) => /^(0|false|off|no)$/i.test(String(v).trim());

/** Reads the feed's query parameters (a URLSearchParams, a plain object, or a query string) into full options. */
export function parseFeedOptions(query) {
    const get = (key) => {
        if (!query) return undefined;
        if (typeof query === 'string') return new URLSearchParams(query).get(key) ?? undefined;
        if (typeof query.get === 'function') return query.get(key) ?? undefined;
        const v = query[key];
        return Array.isArray(v) ? v[0] : v;
    };
    const out = { ...DEFAULT_FEED_OPTIONS };
    for (const key of BOOLEAN_KEYS) {
        const raw = get(key);
        if (raw === undefined) continue;
        if (truthy(raw)) out[key] = true;
        else if (falsy(raw)) out[key] = false;
    }
    const stay = get('stay');
    if (stay === 'split' || stay === 'span') out.stay = stay;
    const priv = get('private');
    if (priv === 'full' || priv === 'busy' || priv === 'hide') out.private = priv;
    for (const key of MINUTE_KEYS) {
        const raw = get(key);
        if (raw === undefined || raw === '') continue;
        const n = Math.round(Number(raw));
        if (Number.isFinite(n) && n >= 0) out[key] = Math.min(n, MAX_MINUTES);
    }
    return out;
}

/** The shortest query string that reads back as these options ('' when they are all defaults). */
export function feedOptionsToQuery(options) {
    const merged = { ...DEFAULT_FEED_OPTIONS, ...options };
    const params = [];
    for (const key of BOOLEAN_KEYS) if (merged[key] !== DEFAULT_FEED_OPTIONS[key]) params.push(`${key}=${merged[key] ? 1 : 0}`);
    if (merged.stay !== DEFAULT_FEED_OPTIONS.stay) params.push(`stay=${merged.stay}`);
    if (merged.private !== DEFAULT_FEED_OPTIONS.private) params.push(`private=${merged.private}`);
    for (const key of MINUTE_KEYS) if (merged[key] !== DEFAULT_FEED_OPTIONS[key]) params.push(`${key}=${merged[key]}`);
    return params.join('&');
}

/** The options for one trip's own file: everything about that trip, no reminders. */
export const TRIP_FILE_OPTIONS = Object.freeze({ ...DEFAULT_FEED_OPTIONS, transport: true, activities: true, planning: true, cost: false });

/* ------------------------------------------------------------------ text: escaping and folding */

/** RFC 5545 §3.3.11 TEXT: backslash, semicolon, comma and newlines. */
export const icsEscape = (value) => String(value ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/;/g, '\\;')
    .replace(/,/g, '\\,')
    .replace(/\r\n|\r|\n/g, '\\n');

const encoder = new TextEncoder();
/** Folds a content line at 75 octets without splitting a UTF-8 character (RFC 5545 §3.1). */
export function icsFold(line) {
    if (encoder.encode(line).length <= 75) return line;
    const parts = [];
    let current = '';
    let bytes = 0;
    for (const ch of line) {
        const len = encoder.encode(ch).length;
        if (bytes + len > (parts.length === 0 ? 75 : 74)) { parts.push(current); current = ''; bytes = 0; }
        current += ch;
        bytes += len;
    }
    parts.push(current);
    return parts.join('\r\n ');
}

/* ------------------------------------------------------------------ dates and time zones */

const pad = (n, w = 2) => String(n).padStart(w, '0');
const DAY = /^(\d{4})-(\d{2})-(\d{2})/;
const TIME = /^(\d{1,2}):(\d{2})/;
const ZONED_ISO = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i;
const LOCAL_ISO = /^(\d{4}-\d{2}-\d{2})[T ](\d{1,2}):(\d{2})/;

export const validDay = (iso) => {
    if (typeof iso !== 'string') return false;
    const m = DAY.exec(iso);
    if (!m) return false;
    const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
    return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
};
const ymd = (iso) => iso.slice(0, 10).replace(/-/g, '');
const parseDay = (iso) => { const m = DAY.exec(iso); return { y: +m[1], mo: +m[2], d: +m[3] }; };
const parseTime = (t) => { const m = TIME.exec(typeof t === 'string' ? t.trim() : ''); return m && +m[1] < 24 && +m[2] < 60 ? { h: +m[1], mi: +m[2] } : null; };
const parseClockOrIso = (raw) => {
    if (typeof raw !== 'string') return null;
    const s = raw.trim();
    if (!s) return null;
    const zm = ZONED_ISO.exec(s);
    if (zm && +zm[2] < 24 && +zm[3] < 60) {
        const ms = Date.parse(s.replace(' ', 'T'));
        if (Number.isFinite(ms)) return { date: zm[1], time: `${pad(+zm[2])}:${pad(+zm[3])}`, utcMs: ms };
    }
    const lm = LOCAL_ISO.exec(s);
    if (lm && +lm[2] < 24 && +lm[3] < 60) {
        return { date: lm[1], time: `${pad(+lm[2])}:${pad(+lm[3])}`, utcMs: null };
    }
    const tm = TIME.exec(s);
    if (tm && +tm[1] < 24 && +tm[2] < 60) {
        return { date: '', time: `${pad(+tm[1])}:${pad(+tm[2])}`, utcMs: null };
    }
    return null;
};
const parseUtcIso = (raw) => {
    if (typeof raw !== 'string') return null;
    const s = raw.trim();
    if (!s || !/(?:Z|[+-]\d{2}:?\d{2})$/i.test(s)) return null;
    const ms = Date.parse(s.replace(' ', 'T'));
    return Number.isFinite(ms) ? ms : null;
};
const addDays = (iso, n) => {
    const { y, mo, d } = parseDay(iso);
    return new Date(Date.UTC(y, mo - 1, d + n)).toISOString().slice(0, 10);
};
const utcStamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
const localStamp = (ms) => utcStamp(ms).slice(0, -1); // wall-clock time carried in a "UTC" millisecond value

const formatters = new Map();
const shortTzFormatters = new Map();
const zoneFormatter = (tz) => {
    let f = formatters.get(tz);
    if (f === undefined) {
        try {
            f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
        } catch { f = null; }
        formatters.set(tz, f);
    }
    return f;
};
const validTz = (tz) => typeof tz === 'string' && tz.trim().length > 0 && zoneFormatter(tz.trim()) !== null;
const cleanTz = (tz) => (validTz(tz) ? tz.trim() : undefined);
const shortTzLabel = (utcMs, tz) => {
    const z = cleanTz(tz);
    if (!z || !Number.isFinite(utcMs)) return '';
    let f = shortTzFormatters.get(z);
    if (f === undefined) {
        try {
            f = new Intl.DateTimeFormat('en-US', { timeZone: z, timeZoneName: 'short' });
        } catch { f = null; }
        shortTzFormatters.set(z, f);
    }
    if (!f) return '';
    try {
        return f.formatToParts(new Date(utcMs)).find((p) => p.type === 'timeZoneName')?.value || '';
    } catch { return ''; }
};
const offsetMs = (ms, tz) => {
    const f = zoneFormatter(tz);
    if (!f) return null;
    const p = {};
    for (const part of f.formatToParts(new Date(ms))) p[part.type] = Number(part.value);
    const h = p.hour === 24 ? 0 : p.hour;
    return Date.UTC(p.year, p.month - 1, p.day, h, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
};

/** A wall-clock date and time in a zone as a UTC instant in ms; null for an unknown zone. */
export function zonedToUtcMs(dateIso, time, tz) {
    const z = cleanTz(tz);
    if (!z || !validDay(dateIso)) return null;
    const t = parseTime(time) || { h: 0, mi: 0 };
    const { y, mo, d } = parseDay(dateIso);
    const wall = Date.UTC(y, mo - 1, d, t.h, t.mi);
    const first = offsetMs(wall, z);
    if (first === null) return null;
    let utc = wall - first;
    const second = offsetMs(utc, z);
    if (second !== null && second !== first) utc = wall - second;
    return utc;
}

const wallMs = (dateIso, time) => {
    const t = parseTime(time) || { h: 0, mi: 0 };
    const { y, mo, d } = parseDay(dateIso);
    return Date.UTC(y, mo - 1, d, t.h, t.mi);
};

/* ------------------------------------------------------------------ place timezone resolution */

const countryZoneCache = new Map();
/** The sole IANA timezone of a single-zone country (e.g. `BE` -> `Europe/Brussels`, `GB-ENG` -> `Europe/London`); undefined for multi-zone or unknown countries. */
export function singleCountryZone(countryCode) {
    const cc = String(countryCode || '').trim().toUpperCase().split('-')[0];
    if (!/^[A-Z]{2}$/.test(cc)) return undefined;
    if (countryZoneCache.has(cc)) return countryZoneCache.get(cc);
    let result;
    try {
        const loc = new Intl.Locale(`und-${cc}`);
        const zones = loc.getTimeZones?.() || loc.timeZones || [];
        if (zones.length === 1) result = cleanTz(zones[0]);
    } catch { result = undefined; }
    countryZoneCache.set(cc, result);
    return result;
}

const normPlace = (s) => String(s || '').trim().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ');
const PRIMARY_AIRPORT_KINDS = new Set(['large_airport', 'medium_airport']);

let cachedCountryNameToCode = null;
const countryNameToCode = () => {
    if (cachedCountryNameToCode) return cachedCountryNameToCode;
    const map = new Map([
        ['us', 'US'], ['usa', 'US'], ['united states', 'US'], ['united states of america', 'US'],
        ['uk', 'GB'], ['united kingdom', 'GB'], ['great britain', 'GB'],
        ['england', 'GB'], ['scotland', 'GB'], ['wales', 'GB'], ['northern ireland', 'GB'],
    ]);
    try {
        const display = new Intl.DisplayNames(['en'], { type: 'region' });
        for (let i = 0; i < 26; i++) {
            for (let j = 0; j < 26; j++) {
                const code = String.fromCharCode(65 + i, 65 + j);
                const name = display.of(code);
                if (name && name !== code) {
                    const n = normPlace(name);
                    if (!map.has(n)) map.set(n, code);
                }
            }
        }
    } catch { /* Intl.DisplayNames unavailable */ }
    cachedCountryNameToCode = map;
    return map;
};

const countryCodeFromText = (text) => {
    const raw = String(text || '').trim();
    if (!raw) return '';
    if (/^[A-Za-z]{2}$/.test(raw)) return raw.toUpperCase();
    return countryNameToCode().get(normPlace(raw)) || '';
};

const uniqueZone = (set) => (set && set.size === 1 ? [...set][0] : undefined);

/**
 * Builds a synchronous place -> IANA timezone resolver from an airport iterable and an optional geocoding lookup.
 * Rejects bare non-IANA placeholders like `'UTC'` from geocoding caches and only matches exact city names
 * (never substring/word splitting) so street addresses like `"511 Lexington Ave"` do not false-match.
 */
export function createPlaceTzResolver({ airports = [], lookupGeocoded } = {}) {
    const byIata = new Map();
    const byCity = new Map();
    const cMap = countryNameToCode();

    const addToSetMap = (map, key, tz) => {
        if (!key) return;
        let s = map.get(key);
        if (!s) { s = new Set(); map.set(key, s); }
        s.add(tz);
    };

    for (const ap of airports || []) {
        if (!ap) continue;
        const iata = String(ap.iata || '').trim().toUpperCase();
        const cc = String(ap.country_code || ap.countryCode || '').trim().toUpperCase();
        const country = String(ap.country || '').trim();
        const tz = cleanTz(ap.timezone || ap.tz) || singleCountryZone(cc);
        if (iata && /^[A-Z]{3}$/.test(iata) && (tz || cc)) {
            byIata.set(iata, { tz, countryCode: cc });
        }
        const city = normPlace(ap.city_name || ap.city || '');
        if (!city || !tz) continue;
        let entry = byCity.get(city);
        if (!entry) {
            entry = {
                primaryTzs: new Set(),
                allTzs: new Set(),
                primaryByCountry: new Map(),
                allByCountry: new Map(),
            };
            byCity.set(city, entry);
        }
        const isPrimary = PRIMARY_AIRPORT_KINDS.has(ap.kind);
        entry.allTzs.add(tz);
        if (isPrimary) entry.primaryTzs.add(tz);
        const countryKeys = new Set();
        if (cc) {
            countryKeys.add(normPlace(cc));
            const baseCc = cc.split('-')[0];
            if (baseCc) countryKeys.add(normPlace(baseCc));
        }
        if (country) countryKeys.add(normPlace(country));
        for (const ck of countryKeys) {
            addToSetMap(entry.allByCountry, ck, tz);
            if (isPrimary) addToSetMap(entry.primaryByCountry, ck, tz);
        }
    }

    const resolveCity = (cityText, countryText) => {
        const entry = byCity.get(normPlace(cityText));
        if (!entry) return undefined;
        if (countryText) {
            const nc = normPlace(countryText);
            const code = countryCodeFromText(countryText);
            const keys = [nc, ...(code ? [normPlace(code)] : [])];
            for (const k of keys) {
                const pz = uniqueZone(entry.primaryByCountry.get(k));
                if (pz) return pz;
                const az = uniqueZone(entry.allByCountry.get(k));
                if (az) return az;
            }
        }
        return uniqueZone(entry.primaryTzs) || uniqueZone(entry.allTzs);
    };

    const resolveGeo = (q, fn) => {
        if (!fn || !q) return undefined;
        const z = fn(q);
        return typeof z === 'string' && z.includes('/') ? cleanTz(z) : undefined;
    };

    return (place, coords, overrideLookup) => {
        if (coords && typeof coords.tz === 'string' && coords.tz.includes('/')) {
            const z = cleanTz(coords.tz);
            if (z) return z;
        }
        const raw = String(place || '').trim();
        if (!raw) return singleCountryZone(coords?.countryCode);
        const geoFn = overrideLookup || lookupGeocoded;

        const directGeo = resolveGeo(raw, geoFn);
        if (directGeo) return directGeo;

        const exactIata = /^[A-Za-z]{3}$/.test(raw) ? raw.toUpperCase() : null;
        const parenIata = /\(([A-Za-z]{3})\)/.exec(raw)?.[1]?.toUpperCase() || null;
        const code = exactIata || parenIata;
        if (code) {
            const ap = byIata.get(code);
            if (ap?.tz) return ap.tz;
            if (ap?.countryCode) {
                const cz = singleCountryZone(ap.countryCode);
                if (cz) return cz;
            }
        }

        const parts = raw.split(',').map((p) => p.trim()).filter(Boolean);
        if (parts.length >= 2) {
            const lastTwoGeo = resolveGeo(parts.slice(-2).join(', '), geoFn);
            if (lastTwoGeo) return lastTwoGeo;
        }
        const lastPart = parts[parts.length - 1];
        const lastGeo = resolveGeo(lastPart, geoFn);
        if (lastGeo) return lastGeo;
        if (parts.length >= 2) {
            const prevPart = parts[parts.length - 2];
            const prevGeo = resolveGeo(prevPart, geoFn);
            if (prevGeo) return prevGeo;
            const cityCountryTz = resolveCity(prevPart, lastPart);
            if (cityCountryTz) return cityCountryTz;
            const lastCityTz = resolveCity(lastPart);
            if (lastCityTz) return lastCityTz;
        } else if (parts.length === 1) {
            const cityTz = resolveCity(parts[0]);
            if (cityTz) return cityTz;
        }
        const lastCc = /^[A-Za-z]{2}$/.test(lastPart) ? lastPart.toUpperCase() : (cMap.get(normPlace(lastPart)) || '');
        if (lastCc) {
            const cz = singleCountryZone(lastCc);
            if (cz) return cz;
        }
        return singleCountryZone(coords?.countryCode);
    };
}

/* ------------------------------------------------------------------ event assembly */

const UID_DOMAIN = '@wandergrid.app';
const HOUR = 3_600_000;
const MAX_TZ_DRIFT = 15 * HOUR;

const trigger = (minutes) => {
    if (minutes % 1440 === 0 && minutes >= 1440) return `-P${minutes / 1440}D`;
    if (minutes % 60 === 0) return `-PT${minutes / 60}H`;
    return `-PT${minutes}M`;
};

/**
 * One VEVENT. `start`/`end` are `{ date }` (all day; `end` is the last day, inclusive), `{ utc }` (ms) or `{ wall }`
 * (ms of a floating local time). `meta` carries stamp, last-modified and sequence.
 */
function vevent(uid, meta, { summary, start, end, location, description, url, status, alarm, alarmText }) {
    const prop = (name, spec) => spec.date
        ? `${name};VALUE=DATE:${ymd(spec.date)}`
        : `${name}:${spec.utc !== undefined ? utcStamp(spec.utc) : localStamp(spec.wall)}`;
    const lines = [
        'BEGIN:VEVENT',
        `UID:${uid}${UID_DOMAIN}`,
        `DTSTAMP:${utcStamp(meta.stamp)}`,
        ...(meta.lastModified ? [`LAST-MODIFIED:${utcStamp(meta.lastModified)}`] : []),
        `SEQUENCE:${meta.sequence}`,
        prop('DTSTART', start),
        start.date ? `DTEND;VALUE=DATE:${ymd(addDays(end?.date && end.date >= start.date ? end.date : start.date, 1))}` : prop('DTEND', end),
        `SUMMARY:${icsEscape(summary)}`,
        ...(location ? [`LOCATION:${icsEscape(location)}`] : []),
        ...(description ? [`DESCRIPTION:${icsEscape(description)}`] : []),
        ...(url ? [`URL:${url}`] : []),
        `STATUS:${status || 'CONFIRMED'}`,
        `TRANSP:${start.date ? 'TRANSPARENT' : 'OPAQUE'}`,
        ...(alarm ? ['BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${icsEscape(alarmText || summary)}`, `TRIGGER:${trigger(alarm)}`, 'END:VALARM'] : []),
        'END:VEVENT',
    ];
    return lines.map(icsFold).join('\r\n');
}

/** A timed span from a start and an end that may sit in different zones: UTC when known, else floating. */
function timedSpan(startDate, startTime, startTz, endDate, endTime, endTz, defaultLength = HOUR, opts = {}) {
    const {
        sameZone = true,
        durationMs = null,
        explicitEndDate = false,
        startUtcFallback = null,
        endUtcFallback = null,
        startClockUtc = null,
        endClockUtc = null,
    } = opts;
    const hasEnd = validDay(endDate) && parseTime(endTime);
    const sTz = cleanTz(startTz);
    const eTz = cleanTz(endTz) || (sameZone ? sTz : undefined);
    const fallbackLen = durationMs && durationMs > 0 ? durationMs : defaultLength;

    let su = startClockUtc ?? (sTz ? zonedToUtcMs(startDate, startTime, sTz) : null);
    if (su === null && startUtcFallback !== null && (!startTime || Math.abs(startUtcFallback - wallMs(startDate, startTime)) <= MAX_TZ_DRIFT)) {
        su = startUtcFallback;
    }
    let eu = hasEnd ? (endClockUtc ?? (eTz ? zonedToUtcMs(endDate, endTime, eTz) : null)) : null;
    if (eu === null && endUtcFallback !== null && (!hasEnd || Math.abs(endUtcFallback - wallMs(endDate, endTime)) <= MAX_TZ_DRIFT)) {
        eu = endUtcFallback;
    }

    const floating = () => {
        const sw = wallMs(startDate, startTime);
        if (hasEnd) {
            let ew = wallMs(endDate, endTime);
            if (ew <= sw && !explicitEndDate) ew = wallMs(addDays(startDate, 1), endTime);
            return { start: { wall: sw }, end: { wall: ew > sw ? ew : sw + fallbackLen } };
        }
        return { start: { wall: sw }, end: { wall: sw + fallbackLen } };
    };

    if (su !== null && eu !== null) {
        if (eu > su) return { start: { utc: su }, end: { utc: eu } };
        if (!explicitEndDate && hasEnd && eTz) {
            const euNext = zonedToUtcMs(addDays(startDate, 1), endTime, eTz);
            if (euNext !== null && euNext > su) return { start: { utc: su }, end: { utc: euNext } };
        }
        if (durationMs && durationMs > 0) return { start: { utc: su }, end: { utc: su + durationMs } };
        if (endDate === startDate && hasEnd && eTz) {
            const euNext = zonedToUtcMs(addDays(startDate, 1), endTime, eTz);
            if (euNext !== null && euNext > su && euNext - su <= 24 * HOUR) return { start: { utc: su }, end: { utc: euNext } };
        }
        return { start: { utc: su }, end: { utc: su + defaultLength } };
    }
    if (su !== null && eu === null) {
        if (!hasEnd) return { start: { utc: su }, end: { utc: su + fallbackLen } };
        if (durationMs && durationMs > 0) return { start: { utc: su }, end: { utc: su + durationMs } };
        return floating();
    }
    if (su === null && eu !== null) {
        if (durationMs && durationMs > 0) return { start: { utc: eu - durationMs }, end: { utc: eu } };
        return floating();
    }
    return floating();
}

const plural = (n, unit) => `${n} ${unit}${n === 1 ? '' : 's'}`;
const lead = (m) => (m % 1440 === 0 && m >= 1440 ? plural(m / 1440, 'day') : m % 60 === 0 && m >= 60 ? plural(m / 60, 'hour') : plural(m, 'minute'));

const timeOf = (time) => { const t = parseTime(time); return t ? `${pad(t.h)}:${pad(t.mi)}` : ''; };
const money = (n, ctx) => (typeof n === 'number' && n > 0 ? `${ctx.currency ? `${ctx.currency} ` : ''}${Number.isInteger(n) ? n : n.toFixed(2)}` : '');

const SYMBOL = { Flight: '✈', Train: '🚆', Bus: '🚌', 'Car Rental': '🚗', 'Personal Car': '🚗', Cruise: '🛳', Ferry: '⛴' };

const iataOf = (v) => {
    const s = String(v || '').trim().toUpperCase();
    if (/^[A-Z]{3}$/.test(s)) return s;
    const paren = /\(([A-Z]{3})\)/.exec(s);
    if (paren) return paren[1];
    const leadCode = /^([A-Z]{3})\s*[-–,:|/]/.exec(s);
    if (leadCode) return leadCode[1];
    const trailCode = /[-–,:|/]\s*([A-Z]{3})$/.exec(s);
    if (trailCode) return trailCode[1];
    const m = /\b([A-Z]{3})\b/.exec(s);
    return m ? m[1] : '';
};
const placeLabel = (v, mode) => {
    const s = String(v || '').trim();
    if (!s) return '—';
    if (mode !== 'Flight') { const n = s.split(/[,(]/)[0].trim() || s; return n.length <= 24 ? n : `${n.slice(0, 23)}…`; }
    if (/^[A-Za-z]{3,4}$/.test(s)) return s.toUpperCase();
    return iataOf(s) || s.split(/[,(\-–]/)[0].trim() || s;
};

const tripUrl = (trip, ctx) => (ctx.baseUrl ? `${String(ctx.baseUrl).replace(/\/+$/, '')}/trip/${encodeURIComponent(trip.id)}` : '');

const metaOf = (trip, ctx) => {
    const t = Date.parse(trip.updatedAt);
    const lastModified = Number.isFinite(t) ? t : null;
    return { stamp: lastModified ?? ctx.now, lastModified, sequence: Number(trip.version) || 0 };
};
const statusOf = (trip) => (trip.status === 'Cancelled' ? 'CANCELLED' : trip.status === 'Planning' ? 'TENTATIVE' : 'CONFIRMED');

const resolveTransportTz = (t, side, ctx) => {
    const flight = (t.mode || 'Flight') === 'Flight';
    const isDep = side === 'dep';
    const place = isDep ? t.origin : t.destination;
    const code = flight ? iataOf(place) : '';
    const explicit = isDep ? (cleanTz(t.departureTimezone) || cleanTz(t.originTz)) : (cleanTz(t.arrivalTimezone) || cleanTz(t.destinationTz));
    if (explicit) return explicit;
    if (flight && code && ctx.airportTz) {
        const az = cleanTz(ctx.airportTz(code));
        if (az) return az;
    }
    if (ctx.placeTz) {
        const lat = isDep ? t.originLat : t.destLat;
        const lng = isDep ? t.originLng : t.destLng;
        const coords = lat != null && lng != null ? { lat, lng } : undefined;
        const pz = cleanTz(ctx.placeTz(place, coords));
        if (pz) return pz;
    }
    return undefined;
};

/** One transport leg (flight, train, ...) as a timed event. */
export function transportEvent(t, leg, options, ctx) {
    const depClock = parseClockOrIso(t.departureTime);
    const arrClock = parseClockOrIso(t.arrivalTime);
    const depDate = validDay(t.departureDate) ? t.departureDate : (depClock?.date && validDay(depClock.date) ? depClock.date : '');
    if (!depDate) return null;
    const trip = leg && leg.id !== 'unassigned' ? leg : null; // flights logged on their own have no trip to link to
    const flight = (t.mode || 'Flight') === 'Flight';
    const fromCode = flight ? iataOf(t.origin) : '';
    const toCode = flight ? iataOf(t.destination) : '';
    const depTz = resolveTransportTz(t, 'dep', ctx);
    const arrTz = resolveTransportTz(t, 'arr', ctx);
    const sameEndpoint = Boolean(t.origin && t.destination && String(t.origin).trim().toLowerCase() === String(t.destination).trim().toLowerCase());
    const route = `${placeLabel(t.origin, t.mode)} → ${placeLabel(t.destination, t.mode)}`;
    const summary = flight
        ? `${SYMBOL.Flight} ${[route, t.identifier].filter(Boolean).join(' · ')}`
        : `${SYMBOL[t.mode] || ''} ${[`${t.mode} ${route}`, t.identifier].filter(Boolean).join(' · ')}`.trim();

    const dep = depClock?.time || '';
    const explicitArrDate = validDay(t.arrivalDate) || Boolean(arrClock?.date && validDay(arrClock.date));
    const arrDate = validDay(t.arrivalDate) ? t.arrivalDate : (arrClock?.date && validDay(arrClock.date) ? arrClock.date : depDate);
    const arr = arrClock?.time || '';
    const schedDepUtc = parseUtcIso(t.scheduledDepartureUtc);
    const schedArrUtc = parseUtcIso(t.scheduledArrivalUtc);
    const durationMs = typeof t.duration === 'number' && Number.isFinite(t.duration) && t.duration > 0 ? Math.round(t.duration) * 60_000 : null;
    let start, end;
    if (!dep && schedDepUtc === null && depClock?.utcMs == null) {
        start = { date: depDate };
        end = { date: arrDate >= depDate ? arrDate : depDate };
    } else {
        ({ start, end } = timedSpan(depDate, dep, depTz, arrDate, arr, arrTz, HOUR, {
            sameZone: sameEndpoint,
            durationMs,
            explicitEndDate: explicitArrDate,
            startUtcFallback: schedDepUtc,
            endUtcFallback: schedArrUtc,
            startClockUtc: depClock?.utcMs ?? null,
            endClockUtc: arrClock?.utcMs ?? null,
        }));
    }
    const depTzLabel = start.utc !== undefined && depTz ? shortTzLabel(start.utc, depTz) : '';
    const arrTzForLabel = arrTz || (sameEndpoint ? depTz : undefined);
    const arrTzLabel = end.utc !== undefined && arrTzForLabel ? shortTzLabel(end.utc, arrTzForLabel) : '';

    const airportName = (code, fallback) => (flight && code && ctx.airportName ? ctx.airportName(code) : '') || fallback || '';
    const where = (code, text) => { const n = airportName(code, ''); return n ? `${n}${code ? ` (${code})` : ''}` : String(text || '').trim(); };
    const dTerm = [t.departureTerminal && `Terminal ${t.departureTerminal}`, t.departureGate && `Gate ${t.departureGate}`].filter(Boolean).join(', ');
    const aTerm = [t.arrivalTerminal && `Terminal ${t.arrivalTerminal}`, t.arrivalGate && `Gate ${t.arrivalGate}`].filter(Boolean).join(', ');
    const redactPrivate = Boolean(options && options.redactPrivate);
    const transportStatus =
        t.bookingStatus === 'cancelled' || t.bookingStatus === 'refunded' || t.bookingStatus === 'missed' || t.operationalStatus === 'cancelled'
            ? 'CANCELLED'
            : t.bookingStatus === 'planned'
                ? 'TENTATIVE'
                : (trip ? statusOf(trip) : 'CONFIRMED');
    const liveNote =
        t.operationalStatus === 'diverted'
            ? 'Status: Diverted'
            : t.operationalStatus === 'delayed' && typeof t.delayMinutes === 'number' && t.delayMinutes > 0
                ? `Status: Delayed (+${t.delayMinutes}m)`
                : transportStatus === 'CANCELLED'
                    ? 'Status: Cancelled'
                    : '';

    const description = [
        [t.provider, t.identifier].filter(Boolean).join(' '),
        dep ? `Departs ${dep}${depTzLabel ? ` (${depTzLabel})` : ''}${depDate ? ` on ${depDate}` : ''} from ${where(fromCode, t.origin) || '—'}` : '',
        arr ? `Arrives ${arr}${arrTzLabel ? ` (${arrTzLabel})` : ''}${arrDate !== depDate ? ` on ${arrDate}` : ''} at ${where(toCode, t.destination) || '—'}` : '',
        liveNote,
        dTerm ? `Departure: ${dTerm}` : '',
        aTerm ? `Arrival: ${aTerm}` : '',
        !redactPrivate && t.seatNumber ? `Seat: ${t.seatNumber}${t.seatType ? ` (${String(t.seatType).toLowerCase()})` : ''}` : '',
        t.travelClass ? `Class: ${t.travelClass}` : '',
        t.vehicleModel ? `${flight ? 'Aircraft' : 'Vehicle'}: ${t.vehicleModel}${!redactPrivate && t.tailNumber ? ` (${t.tailNumber})` : ''}` : '',
        !redactPrivate && t.confirmationCode ? `Confirmation: ${t.confirmationCode}` : '',
        t.pickupLocation ? `Pick-up: ${t.pickupLocation}` : '',
        t.dropoffLocation ? `Drop-off: ${t.dropoffLocation}` : '',
        t.notes || '',
        !redactPrivate && options.cost ? (money(t.cost, ctx) ? `Cost: ${money(t.cost, ctx)}` : '') : '',
        trip && trip.name ? `Trip: ${trip.name}` : '',
        trip ? tripUrl(trip, ctx) : '',
    ].filter(Boolean).join('\n');

    return vevent(t.id, metaOf(trip || {}, ctx), {
        summary, start, end,
        location: where(fromCode, t.origin) || t.pickupLocation || '',
        description, url: trip ? tripUrl(trip, ctx) : '',
        status: transportStatus,
        alarm: options.reminders && dep ? options.remindFlight : 0,
        alarmText: `${t.identifier || (flight ? 'Flight' : t.mode)} leaves in ${lead(options.remindFlight)}`,
    });
}

const locationTzOnDate = (trip, date, ctx) => {
    if (!trip || !validDay(date) || !Array.isArray(trip.locations)) return undefined;
    for (const loc of trip.locations) {
        if (!loc || !validDay(loc.startDate) || !validDay(loc.endDate)) continue;
        if (loc.startDate <= date && date <= loc.endDate) {
            const tz = cleanTz(loc.coordinates?.tz) || cleanTz(ctx.placeTz?.(loc.name, loc.coordinates));
            if (tz) return tz;
        }
    }
    return undefined;
};

const flightTzOnDate = (trip, date, side, ctx) => {
    if (!trip || !validDay(date) || !Array.isArray(trip.transports)) return undefined;
    const isArr = side === 'arrival';
    const matching = [];
    for (const t of trip.transports) {
        if (!t || (t.mode || 'Flight') !== 'Flight') continue;
        const d = isArr
            ? (validDay(t.arrivalDate) ? t.arrivalDate : t.departureDate)
            : t.departureDate;
        if (!validDay(d) || d !== date) continue;
        const sortKey = isArr
            ? (parseClockOrIso(t.arrivalTime)?.time || parseClockOrIso(t.departureTime)?.time || '')
            : (parseClockOrIso(t.departureTime)?.time || '');
        matching.push({ t, sortKey });
    }
    matching.sort((a, b) => a.sortKey.localeCompare(b.sortKey));
    const ordered = isArr ? [...matching].reverse() : matching;
    for (const { t } of ordered) {
        const tz = isArr
            ? (cleanTz(t.arrivalTimezone) || cleanTz(t.destinationTz) || (ctx.airportTz ? cleanTz(ctx.airportTz(iataOf(t.destination))) : undefined))
            : (cleanTz(t.departureTimezone) || cleanTz(t.originTz) || (ctx.airportTz ? cleanTz(ctx.airportTz(iataOf(t.origin))) : undefined));
        if (tz) return tz;
    }
    return undefined;
};

const resolveStayTz = (a, trip, outDate, ctx) =>
    cleanTz(a.coordinates?.tz)
    || cleanTz(ctx.placeTz?.(a.address, a.coordinates))
    || locationTzOnDate(trip, a.checkInDate, ctx)
    || locationTzOnDate(trip, outDate, ctx)
    || flightTzOnDate(trip, a.checkInDate, 'arrival', ctx)
    || flightTzOnDate(trip, outDate, 'departure', ctx)
    || cleanTz(trip?.coordinates?.tz)
    || cleanTz(ctx.placeTz?.(trip?.location, trip?.coordinates));

const resolveActivityTz = (a, trip, ctx) => {
    const direct = cleanTz(a.coordinates?.tz)
        || cleanTz(ctx.placeTz?.(a.location, a.coordinates))
        || locationTzOnDate(trip, a.date, ctx);
    if (direct) return direct;
    if (Array.isArray(trip?.accommodations)) {
        for (const stay of trip.accommodations) {
            if (!stay || !validDay(stay.checkInDate)) continue;
            const out = validDay(stay.checkOutDate) && stay.checkOutDate >= stay.checkInDate ? stay.checkOutDate : stay.checkInDate;
            if (stay.checkInDate <= a.date && a.date <= out) {
                const stz = resolveStayTz(stay, trip, out, ctx);
                if (stz) return stz;
            }
        }
    }
    return cleanTz(trip?.coordinates?.tz) || cleanTz(ctx.placeTz?.(trip?.location, trip?.coordinates));
};

function stayEvents(a, trip, options, ctx) {
    if (!validDay(a.checkInDate)) return [];
    const out = validDay(a.checkOutDate) && a.checkOutDate >= a.checkInDate ? a.checkOutDate : a.checkInDate;
    const tz = resolveStayTz(a, trip, out, ctx);
    const meta = metaOf(trip, ctx);
    const status = statusOf(trip);
    const url = tripUrl(trip, ctx);
    const body = (side) => [
        a.address ? `Address: ${a.address}` : '',
        a.checkInTime || a.checkOutTime ? `Check-in${a.checkInTime ? ` ${timeOf(a.checkInTime)}` : ''}${a.checkInDate ? ` on ${a.checkInDate}` : ''}` : '',
        a.checkOutTime || a.checkOutDate ? `Check-out${a.checkOutTime ? ` ${timeOf(a.checkOutTime)}` : ''}${out ? ` on ${out}` : ''}` : '',
        a.confirmationCode ? `Confirmation: ${a.confirmationCode}` : '',
        a.type ? `Type: ${a.type}` : '',
        a.website || '',
        a.notes || '',
        options.cost && money(a.cost, ctx) ? `Cost: ${money(a.cost, ctx)}` : '',
        trip.name ? `Trip: ${trip.name}` : '',
        url,
        side,
    ].filter(Boolean).join('\n');

    if (options.stay === 'span') {
        return [vevent(a.id, meta, {
            summary: `🛏 ${a.name || 'Stay'}`, start: { date: a.checkInDate }, end: { date: out },
            location: a.address, description: body(''), url, status,
            alarm: options.reminders ? options.remindStay : 0, alarmText: `Check-in at ${a.name || 'your stay'}`,
        })];
    }
    const point = (date, time, sumPrefix, alarm) => {
        const t = timeOf(time);
        const span = t ? timedSpan(date, t, tz, '', '', tz, HOUR) : { start: { date }, end: { date } };
        return vevent(`${a.id}-${sumPrefix === 'Check-in' ? 'in' : 'out'}`, meta, {
            summary: `🛏 ${sumPrefix} · ${a.name || 'Stay'}`, ...span, location: a.address, description: body(''), url, status,
            alarm, alarmText: `${sumPrefix} at ${a.name || 'your stay'}`,
        });
    };
    return [point(a.checkInDate, a.checkInTime, 'Check-in', options.reminders ? options.remindStay : 0), point(out, a.checkOutTime, 'Check-out', 0)];
}

function activityEvent(a, trip, options, ctx) {
    if (!validDay(a.date)) return null;
    const time = timeOf(a.time);
    const endTime = timeOf(a.endTime);
    const durationMs = typeof a.duration === 'number' && Number.isFinite(a.duration) && a.duration > 0 ? Math.round(a.duration) * 60_000 : null;
    const tz = resolveActivityTz(a, trip, ctx);
    const span = time
        ? timedSpan(a.date, time, tz, endTime ? a.date : '', endTime, tz, HOUR, { durationMs, explicitEndDate: false })
        : { start: { date: a.date }, end: { date: a.date } };
    const description = [
        a.type && a.type !== 'Activity' ? `Type: ${a.type}` : '',
        a.description || '',
        options.cost && money(a.cost, ctx) ? `Cost: ${money(a.cost, ctx)}` : '',
        trip.name ? `Trip: ${trip.name}` : '',
        tripUrl(trip, ctx),
    ].filter(Boolean).join('\n');
    return vevent(a.id, metaOf(trip, ctx), {
        summary: a.title || 'Activity', ...span, location: a.location, description, url: tripUrl(trip, ctx), status: statusOf(trip),
        alarm: options.reminders && time ? options.remindActivity : 0, alarmText: `${a.title || 'Activity'} starts soon`,
    });
}

const hasLeave = (trip) => Boolean(trip.entitlementId) || (Array.isArray(trip.allocations) && trip.allocations.length > 0);
/** Time off saved as a hidden trip (before leave had its own records); the 0004 migration converts these. */
export const isStandaloneLeave = (trip) => String(trip.id || '').startsWith('leave-');

function tripEvent(trip, options, ctx) {
    // Leave linked to this trip (leave entries with its tripId), else leave still stored on the trip itself.
    const linked = options.leave ? (ctx.leaveForTrip?.(trip.id) || []) : [];
    const typeId = linked[0]?.entitlementId || linked[0]?.allocations?.[0]?.entitlementId || trip.entitlementId || trip.allocations?.[0]?.entitlementId;
    const onLeave = options.leave && (linked.length > 0 || hasLeave(trip));
    const leaveType = onLeave ? ctx.entitlementName?.(typeId) : '';
    const place = trip.location && String(trip.location).trim().toLowerCase() !== String(trip.name || '').trim().toLowerCase() ? trip.location : '';
    const description = [
        `Status: ${trip.status}`,
        trip.subtitle || '',
        trip.description || '',
        onLeave ? `Leave${leaveType ? `: ${leaveType}` : ''}` : '',
        trip.notes || '',
        tripUrl(trip, ctx),
    ].filter(Boolean).join('\n');
    return vevent(trip.id, metaOf(trip, ctx), {
        summary: `${trip.icon || '✈️'} ${[trip.name, place].filter(Boolean).join(' · ')}`,
        start: { date: trip.startDate }, end: { date: trip.endDate }, location: trip.location, description,
        url: tripUrl(trip, ctx), status: statusOf(trip),
    });
}

function leaveEvent(trip, ctx) {
    const kind = ctx.entitlementName?.(trip.entitlementId || trip.allocations?.[0]?.entitlementId);
    return vevent(`leave-${trip.id}`, metaOf(trip, ctx), {
        summary: `🌴 ${kind ? `${kind}` : 'Time off'}${trip.name && !isStandaloneLeave(trip) ? ` · ${trip.name}` : ''}`,
        start: { date: trip.startDate }, end: { date: trip.endDate },
        description: [trip.notes || '', tripUrl(trip, ctx)].filter(Boolean).join('\n'), status: statusOf(trip),
    });
}

/** The leave states that are on the calendar (a draft, a refusal or a cancellation is not time off). */
const FEED_LEAVE_STATES = new Set(['planned', 'requested', 'approved']);

/**
 * A leave entry (its own record since leave Phase 1) as an all-day event. Same uid as the hidden trip it may have
 * been converted from, so a subscribed calendar updates the event instead of adding a second one.
 */
export function leaveEntryEvent(entry, ctx) {
    const kind = ctx.entitlementName?.(entry.entitlementId || entry.allocations?.[0]?.entitlementId);
    const label = entry.name && !/^time off$/i.test(entry.name) ? entry.name : '';
    const requested = entry.state === 'requested' ? ' (requested)' : '';
    return vevent(`leave-${entry.id}`, metaOf(entry, ctx), {
        summary: `🌴 ${kind || 'Time off'}${label ? ` · ${label}` : ''}${requested}`,
        start: { date: entry.startDate }, end: { date: entry.endDate || entry.startDate },
        description: [entry.note || '', entry.tripId && ctx.baseUrl ? tripUrl({ id: entry.tripId }, ctx) : ''].filter(Boolean).join('\n'),
        status: entry.state === 'approved' ? 'CONFIRMED' : 'TENTATIVE',
    });
}

/** A Private trip shown as a bare block, no details. */
function busyEvent(trip, ctx) {
    return vevent(trip.id, metaOf(trip, ctx), { summary: 'Private trip', start: { date: trip.startDate }, end: { date: trip.endDate }, status: statusOf(trip) });
}

/** Every event of one trip according to the options (exported for the app's single-trip file). */
export function tripEvents(trip, options, ctx) {
    const o = { ...DEFAULT_FEED_OPTIONS, ...options };
    const datesOk = validDay(trip.startDate) && validDay(trip.endDate);
    const isPrivate = trip.privacy === 'Private';
    if (isPrivate && ctx.viewer !== 'owner') return []; // never reached by the feed: it only holds the owner's trips
    if (isPrivate && o.private === 'hide') return [];
    if (isPrivate && o.private === 'busy') return o.trips && datesOk ? [busyEvent(trip, ctx)] : [];
    if (isStandaloneLeave(trip)) return o.leave && datesOk ? [leaveEvent(trip, ctx)] : [];

    const events = [];
    if (o.trips && datesOk) events.push(tripEvent(trip, o, ctx));
    for (const t of Array.isArray(trip.transports) ? trip.transports : []) {
        const isFlight = (t.mode || 'Flight') === 'Flight';
        if (isFlight ? !o.flights : !o.transport) continue;
        const e = transportEvent(t, trip, o, ctx);
        if (e) events.push(e);
    }
    if (o.stays) for (const a of Array.isArray(trip.accommodations) ? trip.accommodations : []) events.push(...stayEvents(a, trip, o, ctx));
    if (o.activities) for (const a of Array.isArray(trip.activities) ? trip.activities : []) { const e = activityEvent(a, trip, o, ctx); if (e) events.push(e); }
    return events;
}

function holidayEvents(holidayCalendars, ctx) {
    const days = resolveHolidayDays(holidayCalendars, ctx.holidayWeekendRule, ctx.holidayWorkingDays || [1, 2, 3, 4, 5]);
    return days.map(day => vevent(`holiday-${day.configId}-${day.id || ymd(day.date)}`, { stamp: ctx.now, lastModified: null, sequence: 0 }, {
        summary: `🏳 ${day.name}`,
        start: { date: day.observed },
        end: { date: day.observed },
        description: [
            day.countryName ? `${day.countryName} ${day.calendarYear || ''}`.trim() : '',
            !day.counted ? 'Informational holiday' : day.inLieu ? 'Day in lieu' : '',
            day.observed !== day.date ? `Original date: ${day.date}` : '',
        ].filter(Boolean).join('\n'),
    }));
}

/* ------------------------------------------------------------------ the calendar */

export const FEED_REFRESH = 'PT1H';

/** Wraps events in a VCALENDAR with CRLF line ends. `name` is shown by calendar apps. */
export function wrapCalendar(events, name = 'WanderGrid Trips', { refresh = true } = {}) {
    return [
        'BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//WanderGrid//${name.replace(/[^\w ./-]/g, '')}//EN`, 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
        icsFold(`X-WR-CALNAME:${icsEscape(name)}`),
        ...(refresh ? [`REFRESH-INTERVAL;VALUE=DURATION:${FEED_REFRESH}`, `X-PUBLISHED-TTL:${FEED_REFRESH}`] : []),
        ...events, 'END:VCALENDAR',
    ].join('\r\n') + '\r\n';
}

/**
 * The whole feed for one person.
 * `trips` are that person's trips (the caller has already limited them to the owner); `ctx` may carry
 * `now` (ms), `baseUrl`, `airportTz(iata)`, `airportName(iata)`, `entitlementName(id)`, `holidayCalendars`, `currency`, `name`,
 * `leave` (that person's leave entries) and `leaveForTrip(tripId)` (their entries linked to a trip).
 * Cancelled trips disappear from the feed, and so does anything deleted: subscribed calendars drop events that are no longer listed.
 */
export function buildFeed(trips, options = {}, ctx = {}) {
    const o = { ...DEFAULT_FEED_OPTIONS, ...options };
    const leaveList = Array.isArray(ctx.leave) ? ctx.leave : [];
    const context = {
        viewer: 'owner', now: Date.now(),
        leaveForTrip: (id) => leaveList.filter(e => e && e.tripId === id && FEED_LEAVE_STATES.has(e.state || 'planned')),
        ...ctx,
    };
    const events = [];
    for (const trip of Array.isArray(trips) ? trips : []) {
        if (!trip || typeof trip !== 'object' || !trip.id) continue;
        if (trip.status === 'Cancelled') continue;
        if (trip.status === 'Planning' && !o.planning && !isStandaloneLeave(trip)) continue;
        if (trip.kind === 'bundle' || trip.isBundleOnly) continue;
        try { events.push(...tripEvents(trip, o, context)); } catch { /* one bad record must not break the feed */ }
    }
    if (o.leave) {
        for (const entry of Array.isArray(context.leave) ? context.leave : []) {
            if (!entry || !entry.id || !FEED_LEAVE_STATES.has(entry.state || 'planned') || !validDay(entry.startDate)) continue;
            try { events.push(leaveEntryEvent(entry, context)); } catch { /* one bad record must not break the feed */ }
        }
    }
    if (o.holidays) events.push(...holidayEvents(context.holidayCalendars, context));
    return wrapCalendar(events, context.name || 'WanderGrid Trips');
}
