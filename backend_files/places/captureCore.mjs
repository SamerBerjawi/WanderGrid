// Place capture (WG-05): turns what a member pastes or imports into place candidates. Pure, no dependencies beyond
// the shared geo core, used by the server (short-link checks), the app (paste and file import) and tests.
//
// Rules (docs/WANDERGRID_MASTER_ROADMAP.md, WG-05):
//  - Only what the text itself holds is read: a map link's own URL, the coordinates or Plus Code typed, a file's rows.
//    Nothing is scraped, and nothing is guessed: a link with no position stays without one until the member picks a
//    search result.
//  - Coordinates are latitude first unless N/S/E/W letters say otherwise. Out-of-range or contradictory input is
//    refused, never swapped.
//  - Short links (maps.app.goo.gl, maps.apple) can only be expanded by the server (places/linkResolver.js); the hosts
//    a resolver may visit are listed here so both sides agree.
import { isValidLatLon, wrapLon } from '../geo/geoCore.mjs';

export const CAPTURE_KINDS = Object.freeze(['link', 'coordinates', 'pluscode', 'name', 'csv', 'kml', 'discovery']);
export const CAPTURE_LIMITS = Object.freeze({
    lines: 200,           // pasted lines (and names searched in one batch)
    text: 200_000,        // pasted characters
    csvRows: 2000,
    csvBytes: 2_000_000,
    kmlBytes: 5_000_000,
    placemarks: 2000,
    kmzBytes: 20_000_000, // whole archive
    kmzEntry: 10_000_000, // the .kml inside, unpacked
    kmzEntries: 1000,
    name: 200,
    note: 2000,
    url: 2048,
});

const round6 = (n) => Math.round(n * 1e6) / 1e6;
const clean = (s, max) => {
    const t = String(s ?? '').replace(/\s+/g, ' ').trim();
    return t ? t.slice(0, max) : undefined;
};

// ---------------------------------------------------------------------------------------------------------------------
// Coordinates

const COORD_CHARS = /^[\s\d.+\-−°º˚'′’‘"″”“NSEWnsew,;/]+$/;
// One component: optional leading letter, degrees, optional minutes (needs ') and seconds (needs "), optional letter.
// A letter between two numbers ("4.35E 50.84N" or "N50.84 E4.35") can end the first or start the second: the greedy
// reading is tried first, then the other.
const COMPONENT_GREEDY = /\s*([NSEWnsew])?\s*([+\-−]?\d{1,3}(?:\.\d+)?)\s*[°º˚]?\s*(?:(\d{1,2}(?:\.\d+)?)\s*['′’‘]\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”“]|''|′′)\s*)?([NSEWnsew])?\s*/y;
const COMPONENT_LAZY = /\s*([NSEWnsew])?\s*([+\-−]?\d{1,3}(?:\.\d+)?)\s*[°º˚]?\s*(?:(\d{1,2}(?:\.\d+)?)\s*['′’‘]\s*)?(?:(\d{1,2}(?:\.\d+)?)\s*(?:["″”“]|''|′′)\s*)?(?:([NSEWnsew])(?!\s*[+\-−]?\d))?\s*/y;
const SEPARATOR = /\s*[,;/]?\s*/y;

const readComponent = (text, at, COMPONENT) => {
    COMPONENT.lastIndex = at;
    const m = COMPONENT.exec(text);
    if (!m || !m[2]) return null;
    const [, pre, degText, minText, secText, post] = m;
    if (pre && post) return { error: 'a coordinate has two direction letters' };
    const letter = (pre || post || '').toUpperCase() || null;
    const signed = degText.replace('−', '-');
    const negative = signed.startsWith('-');
    if (letter && /^[+-]/.test(signed)) return { error: 'use either a minus sign or a direction letter, not both' };
    const deg = Math.abs(Number(signed));
    const min = minText === undefined ? 0 : Number(minText);
    const sec = secText === undefined ? 0 : Number(secText);
    if ((minText !== undefined || secText !== undefined) && !Number.isInteger(deg)) return { error: 'degrees must be whole when minutes or seconds follow' };
    if (secText !== undefined && minText === undefined) return { error: 'seconds need minutes' };
    if (secText !== undefined && !Number.isInteger(min)) return { error: 'minutes must be whole when seconds follow' };
    if (min >= 60 || sec >= 60) return { error: 'minutes and seconds must be below 60' };
    let value = deg + min / 60 + sec / 3600;
    if (negative || letter === 'S' || letter === 'W') value = -value;
    return { value, letter, end: COMPONENT.lastIndex };
};

/**
 * Reads a coordinate pair: decimal ("50.8467, 4.3525"), with letters ("50.8467° N 4.3525° E", "N 50.8467 E 4.3525"),
 * or degrees-minutes(-seconds) ("50°50'48.1\"N 4°21'09.0\"E"). Returns null when the text does not look like
 * coordinates at all, `{ error }` when it does but cannot be read safely, else `{ lat, lon }`.
 */
export const parseCoordinates = (input) => {
    const text = String(input ?? '').trim();
    if (!text || text.length > 120 || !COORD_CHARS.test(text) || !/\d/.test(text)) return null;
    const first = readPair(text, COMPONENT_GREEDY);
    if (!first || !first.error) return first;
    const second = readPair(text, COMPONENT_LAZY);
    return second && !second.error ? second : first;
};

const readPair = (text, COMPONENT) => {
    const a = readComponent(text, 0, COMPONENT);
    if (!a) return null;
    if (a.error) return { error: a.error };
    SEPARATOR.lastIndex = a.end;
    SEPARATOR.exec(text);
    const b = readComponent(text, SEPARATOR.lastIndex, COMPONENT);
    if (!b) return { error: 'give two numbers: latitude and longitude' };
    if (b.error) return { error: b.error };
    if (b.end !== text.length) return { error: 'give only latitude and longitude' };
    const isLat = (l) => l === 'N' || l === 'S';
    const isLon = (l) => l === 'E' || l === 'W';
    let lat, lon;
    if (a.letter && b.letter) {
        if (isLat(a.letter) && isLon(b.letter)) { lat = a.value; lon = b.value; }
        else if (isLon(a.letter) && isLat(b.letter)) { lat = b.value; lon = a.value; }
        else return { error: 'one coordinate must be N/S and the other E/W' };
    } else if (a.letter || b.letter) {
        const [lettered, other] = a.letter ? [a, b] : [b, a];
        if (isLat(lettered.letter)) { lat = lettered.value; lon = other.value; }
        else { lon = lettered.value; lat = other.value; }
    } else {
        lat = a.value; lon = b.value;
    }
    if (Math.abs(lat) > 90) return { error: 'latitude must be between -90 and 90' };
    if (Math.abs(lon) > 180) return { error: 'longitude must be between -180 and 180' };
    return { lat: round6(lat), lon: round6(lon) };
};

// ---------------------------------------------------------------------------------------------------------------------
// Plus Codes (Open Location Code), written from the published specification.

const OLC_ALPHABET = '23456789CFGHJMPQRVWX';
const PAIR_RESOLUTIONS = [20, 1, 0.05, 0.0025, 0.000125];
const SEPARATOR_POS = 8;
const PLUS_CODE = /^([23456789CFGHJMPQRVWX0]{2,8}\+[23456789CFGHJMPQRVWX]{0,7})(?:[\s,]+(.*))?$/i;

/** Whether `code` is a valid Plus Code, full or short. */
export const isValidPlusCode = (input) => {
    const code = String(input ?? '').toUpperCase();
    const sep = code.indexOf('+');
    if (sep < 0 || code.length < 3 || sep !== code.lastIndexOf('+') || sep > SEPARATOR_POS || sep % 2 === 1) return false;
    if (!/^[23456789CFGHJMPQRVWX0+]+$/.test(code)) return false;
    const pad = code.indexOf('0');
    if (pad >= 0) {
        if (pad === 0 || sep < SEPARATOR_POS) return false;
        const padding = code.slice(pad, sep);
        if (!/^0+$/.test(padding) || padding.length % 2 === 1 || code.length > sep + 1) return false;
    }
    const after = code.length - sep - 1;
    if (after === 1) return false;
    if (sep === SEPARATOR_POS) {
        if (OLC_ALPHABET.indexOf(code[0]) * 20 >= 180 || OLC_ALPHABET.indexOf(code[1]) * 20 >= 360) return false;
    } else if (pad >= 0) return false;
    return true;
};
export const isFullPlusCode = (code) => isValidPlusCode(code) && String(code).indexOf('+') === SEPARATOR_POS;

/** The centre of a full Plus Code's area, or null. */
export const decodePlusCode = (input) => {
    if (!isFullPlusCode(input)) return null;
    const digits = String(input).toUpperCase().replace('+', '').replace(/0+$/, '').slice(0, 15);
    let lat = -90, lon = -180, latSize = 20, lonSize = 20;
    for (let i = 0; i < Math.min(digits.length, 10); i += 2) {
        const r = PAIR_RESOLUTIONS[i / 2];
        lat += OLC_ALPHABET.indexOf(digits[i]) * r;
        lon += OLC_ALPHABET.indexOf(digits[i + 1]) * r;
        latSize = lonSize = r;
    }
    for (let i = 10; i < digits.length; i++) {
        latSize /= 5; lonSize /= 4;
        const v = OLC_ALPHABET.indexOf(digits[i]);
        lat += Math.floor(v / 4) * latSize;
        lon += (v % 4) * lonSize;
    }
    return { lat: round6(Math.min(90, lat + latSize / 2)), lon: round6(wrapLon(lon + lonSize / 2)) };
};

const FINAL_LAT = 8000 * 3125; // 1/0.000125 per degree, times 5^5 grid rows
const FINAL_LON = 8000 * 1024; // times 4^5 grid columns

/** The Plus Code of a position with `length` digits (2-10 even, or 11-15), the specification's integer encoding. */
export const encodePlusCode = (lat, lon, length = 10) => {
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || length < 2 || (length < 10 && length % 2 === 1)) return null;
    length = Math.min(length, 15);
    let latVal = Math.floor(Math.round((Math.min(Math.max(lat, -90), 90) + 90) * FINAL_LAT * 1e6) / 1e6);
    let lonVal = Math.floor(Math.round((wrapLon(lon) + 180) * FINAL_LON * 1e6) / 1e6);
    latVal = Math.min(latVal, 180 * FINAL_LAT - 1);
    if (lonVal >= 360 * FINAL_LON) lonVal -= 360 * FINAL_LON;
    let grid = '';
    for (let i = 0; i < 5; i++) {
        grid = OLC_ALPHABET[(latVal % 5) * 4 + (lonVal % 4)] + grid;
        latVal = Math.floor(latVal / 5); lonVal = Math.floor(lonVal / 4);
    }
    let pairs = '';
    for (let i = 0; i < 5; i++) {
        pairs = OLC_ALPHABET[latVal % 20] + OLC_ALPHABET[lonVal % 20] + pairs;
        latVal = Math.floor(latVal / 20); lonVal = Math.floor(lonVal / 20);
    }
    const digits = (pairs + grid).slice(0, length);
    if (digits.length < 8) return `${digits}${'0'.repeat(8 - digits.length)}+`;
    return `${digits.slice(0, 8)}+${digits.slice(8)}`;
};

/**
 * Recovers a short Plus Code (e.g. "9G8F+6X") to the full code nearest a reference point (the geocoded locality
 * written after it), following the specification's recoverNearest. Returns the decoded centre and the full code.
 */
export const recoverPlusCode = (input, refLat, refLon) => {
    const code = String(input ?? '').toUpperCase();
    if (isFullPlusCode(code)) return { code, ...decodePlusCode(code) };
    if (!isValidPlusCode(code) || !isValidLatLon(refLat, refLon)) return null;
    const padding = SEPARATOR_POS - code.indexOf('+');
    const resolution = Math.pow(20, 2 - padding / 2);
    const half = resolution / 2;
    const full = encodePlusCode(refLat, refLon, 10).replace('+', '').slice(0, padding) + code;
    const centre = decodePlusCode(full);
    if (!centre) return null;
    let { lat, lon } = centre;
    if (refLat + half < lat && lat - resolution >= -90) lat -= resolution;
    else if (refLat - half > lat && lat + resolution <= 90) lat += resolution;
    if (refLon + half < lon) lon -= resolution;
    else if (refLon - half > lon) lon += resolution;
    return { code: encodePlusCode(lat, lon, full.replace('+', '').length), lat: round6(lat), lon: round6(wrapLon(lon)) };
};

/**
 * Reads "8FVC9G8F+6X" or "9G8F+6X Zurich, Switzerland". Returns null when the text is not a Plus Code, `{ error }`
 * for a short code without a locality, else `{ code, full, locality?, lat?, lon? }` (a position only for full codes).
 */
export const parsePlusCode = (input) => {
    const m = PLUS_CODE.exec(String(input ?? '').trim());
    if (!m || !isValidPlusCode(m[1])) return null;
    const code = m[1].toUpperCase();
    const locality = clean(m[2], 120);
    if (isFullPlusCode(code)) return { code, full: true, ...(locality ? { locality } : {}), ...decodePlusCode(code) };
    if (!locality) return { error: 'a short Plus Code needs the town after it, like "9G8F+6X Zurich"' };
    return { code, full: false, locality };
};

// ---------------------------------------------------------------------------------------------------------------------
// Map links

const GOOGLE_HOST = /^(?:www\.|maps\.)?google\.(?:com|[a-z]{2,3}|co\.[a-z]{2}|com\.[a-z]{2})$/;
/** Hosts whose short links the server may expand. */
export const SHORT_LINK_HOSTS = Object.freeze(['maps.app.goo.gl', 'goo.gl', 'maps.apple', 'maps.apple.com']);

const hostOf = (url) => url.hostname.toLowerCase().replace(/\.$/, '');
const isGoogleMapsUrl = (url) => {
    const host = hostOf(url);
    if (host === 'maps.app.goo.gl') return true;
    if (host === 'goo.gl') return url.pathname.startsWith('/maps');
    if (!GOOGLE_HOST.test(host)) return false;
    return host.startsWith('maps.') || url.pathname === '/maps' || url.pathname.startsWith('/maps/');
};
const isAppleMapsUrl = (url) => ['maps.apple.com', 'maps.apple'].includes(hostOf(url));
const isOsmUrl = (url) => /^(?:www\.)?openstreetmap\.org$/.test(hostOf(url));

/** Whether the resolver may fetch this URL: HTTPS, default port, no credentials, an allowed host. */
export const isResolvableStart = (raw) => {
    let url;
    try { url = new URL(raw); } catch { return false; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    const host = hostOf(url);
    if (host === 'goo.gl') return url.pathname.startsWith('/maps');
    return SHORT_LINK_HOSTS.includes(host);
};
/** Whether a redirect may be followed: the short-link hosts plus Google's and Apple's own map pages. */
export const isAllowedRedirect = (raw) => {
    let url;
    try { url = new URL(raw); } catch { return false; }
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    if (isResolvableStart(raw)) return true;
    const host = hostOf(url);
    if (host === 'consent.google.com') return true;
    return isGoogleMapsUrl(url) || isAppleMapsUrl(url);
};
/** Whether a link must be expanded by the server before it can be read. */
export const needsResolving = (raw) => {
    let url;
    try { url = new URL(raw); } catch { return false; }
    const host = hostOf(url);
    return host === 'maps.app.goo.gl' || (host === 'goo.gl' && url.pathname.startsWith('/maps')) || host === 'maps.apple' && !url.search;
};

const PAIR = /^([+-]?\d{1,3}(?:\.\d+)?),([+-]?\d{1,3}(?:\.\d+)?)$/;
const pairOf = (text) => {
    const m = PAIR.exec(String(text ?? '').replace(/\s+/g, ''));
    if (!m) return null;
    const lat = Number(m[1]), lon = Number(m[2]);
    return isValidLatLon(lat, lon) ? { lat: round6(lat), lon: round6(lon) } : { error: 'the link holds a position that is not on Earth' };
};
const decodePart = (s) => {
    try { return decodeURIComponent(String(s).replace(/\+/g, ' ')); } catch { return String(s); }
};
const nameFrom = (s) => {
    const t = clean(decodePart(s ?? ''), CAPTURE_LIMITS.name);
    if (!t || pairOf(t)) return undefined;
    return t;
};

const googleLink = (url) => {
    const out = { source: 'google' };
    const path = decodePart(url.pathname);
    const full = decodePart(url.pathname + url.hash) + ' ' + decodePart(url.search);
    const pin = /!3d(-?\d{1,2}(?:\.\d+)?)!4d(-?\d{1,3}(?:\.\d+)?)/.exec(full);
    if (pin) {
        const p = pairOf(`${pin[1]},${pin[2]}`);
        if (p?.error) return p;
        Object.assign(out, p, { precision: 'pin' });
    }
    const params = url.searchParams;
    const query = params.get('query') ?? params.get('q') ?? params.get('destination') ?? params.get('daddr') ?? params.get('ll');
    if (query && out.lat === undefined) {
        const p = pairOf(query.replace(/^loc:/, ''));
        if (p?.error) return p;
        if (p) Object.assign(out, p, { precision: 'pin' });
    }
    const placeId = params.get('query_place_id') ?? params.get('destination_place_id');
    if (placeId && /^[A-Za-z0-9_-]{10,300}$/.test(placeId)) out.refs = [{ provider: 'google', externalId: placeId }];
    const named = /\/maps\/(?:place|search)\/([^/]+)/.exec(path);
    const name = named ? nameFrom(named[1]) : (query ? nameFrom(query) : undefined);
    if (name) out.name = name;
    if (out.lat === undefined) {
        const view = /@(-?\d{1,2}(?:\.\d+)?),(-?\d{1,3}(?:\.\d+)?)/.exec(path);
        if (view) {
            const p = pairOf(`${view[1]},${view[2]}`);
            if (p?.error) return p;
            Object.assign(out, p, { precision: 'view' });
        }
    }
    if (out.lat === undefined && !out.name && !out.refs) return { error: 'this Google Maps link has no place or position in it' };
    return out;
};

const appleLink = (url) => {
    const out = { source: 'apple' };
    const params = url.searchParams;
    for (const key of ['coordinate', 'll', 'daddr', 'q']) {
        const v = params.get(key);
        if (!v) continue;
        const p = pairOf(v);
        if (p?.error) return p;
        if (p) { Object.assign(out, p, { precision: 'pin' }); break; }
    }
    const name = nameFrom(params.get('name') ?? params.get('q') ?? '');
    if (name) out.name = name;
    const address = clean(decodePart(params.get('address') ?? ''), 300);
    if (address) out.address = address;
    if (out.lat === undefined) {
        const view = pairOf(params.get('sll') ?? params.get('center') ?? '');
        if (view && !view.error) Object.assign(out, view, { precision: 'view' });
    }
    if (out.lat === undefined && !out.name && !out.address) return { error: 'this Apple Maps link has no place or position in it' };
    return out;
};

const osmLink = (url) => {
    const out = { source: 'osm' };
    const params = url.searchParams;
    const mlat = params.get('mlat'), mlon = params.get('mlon');
    if (mlat && mlon) {
        const p = pairOf(`${mlat},${mlon}`);
        if (p?.error) return p;
        if (p) Object.assign(out, p, { precision: 'pin' });
    }
    const element = /^\/(node|way|relation)\/([1-9]\d{0,15})\/?$/.exec(url.pathname);
    if (element) out.refs = [{ provider: 'osm', externalId: `${element[1]}/${element[2]}` }];
    if (out.lat === undefined) {
        const view = /map=\d{1,2}\/(-?\d{1,2}(?:\.\d+)?)\/(-?\d{1,3}(?:\.\d+)?)/.exec(url.hash);
        if (view) {
            const p = pairOf(`${view[1]},${view[2]}`);
            if (p?.error) return p;
            Object.assign(out, p, { precision: 'view' });
        }
    }
    if (out.lat === undefined && !out.refs) return { error: 'this OpenStreetMap link has no marker or position in it' };
    return out;
};

const geoUri = (raw) => {
    // geo:lat,lon[,alt][;u=..][?q=lat,lon(Label)]
    const m = /^geo:([^?;]*)(?:;[^?]*)?(?:\?(.*))?$/i.exec(raw.trim());
    if (!m) return { error: 'this geo: link cannot be read' };
    const params = new URLSearchParams(m[2] || '');
    const q = params.get('q') || '';
    const label = /^([^()]*)\(([^)]*)\)\s*$/.exec(q);
    const qPos = pairOf(label ? label[1] : q);
    const [lat, lon] = m[1].split(',');
    const base = pairOf(`${lat},${lon}`);
    const pos = qPos && !qPos.error ? qPos : base;
    if (pos?.error) return pos;
    const out = { source: 'geo' };
    // geo:0,0?q=Name is a search for Name, not a place at 0,0.
    const searchOnly = pos === base && base && base.lat === 0 && base.lon === 0 && q.trim();
    if (pos && !searchOnly) Object.assign(out, pos, { precision: 'pin' });
    const name = nameFrom(label ? label[2] : (qPos ? '' : q));
    if (name) out.name = name;
    if (out.lat === undefined && !out.name) return { error: 'this geo: link has no position in it' };
    return out;
};

/**
 * Reads a shared map link. Returns `{ source, name?, address?, lat?, lon?, precision?, refs?, needsResolve? }`, or
 * `{ error }` for a link it cannot read. `precision: 'view'` means the position is where the map was looking, not a
 * pinned place: the member confirms it. Short links come back as `{ needsResolve: true }`.
 */
export const parseMapLink = (input) => {
    const raw = String(input ?? '').trim();
    if (!raw) return { error: 'paste a link' };
    if (raw.length > CAPTURE_LIMITS.url) return { error: 'this link is too long' };
    if (/^geo:/i.test(raw)) return geoUri(raw);
    let url;
    try { url = new URL(raw); } catch { return { error: 'this is not a link' }; }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return { error: 'only web map links are supported' };
    if (needsResolving(raw)) return { source: isAppleMapsUrl(url) ? 'apple' : 'google', needsResolve: true };
    if (hostOf(url) === 'consent.google.com') {
        const next = url.searchParams.get('continue');
        return next && next !== raw ? parseMapLink(next) : { error: 'this Google link has no map in it' };
    }
    if (isGoogleMapsUrl(url)) return googleLink(url);
    if (isAppleMapsUrl(url)) return appleLink(url);
    if (isOsmUrl(url)) return osmLink(url);
    return { error: 'not a supported map link (Google Maps, Apple Maps, OpenStreetMap or geo:)' };
};

// ---------------------------------------------------------------------------------------------------------------------
// Pasted text

const URL_IN_TEXT = /(https?:\/\/[^\s<>"']+|geo:[^\s<>"']+)/gi;

/**
 * Splits pasted text into capture items, each `{ line, kind, input, ... }`:
 *  - `link`: a map link (with what parseMapLink read; a name from the share text when the link has none);
 *  - `coordinates` / `pluscode`: a position, or a short code with the locality to look up;
 *  - `name`: a place name to search for;
 *  - any of these may carry `error`.
 * A share sheet often sends "Name\nAddress\nhttps://…": one link with up to three lines of text is one place.
 */
export const parseCaptureText = (input) => {
    const text = String(input ?? '').slice(0, CAPTURE_LIMITS.text);
    const lines = text.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const links = text.match(URL_IN_TEXT) || [];
    if (links.length === 1) {
        const rest = lines.map(l => l.replace(URL_IN_TEXT, '').trim()).filter(Boolean);
        if (rest.length <= 3 && !rest.some(l => parseCoordinates(l) || parsePlusCode(l))) {
            const link = parseMapLink(links[0].replace(/[).,;]+$/, ''));
            const item = { line: 1, kind: 'link', input: links[0], ...link };
            if (!item.error && !item.name && rest[0]) item.name = clean(rest[0], CAPTURE_LIMITS.name);
            if (!item.error && !item.address && rest[1]) item.address = clean(rest[1], 300);
            return [item];
        }
    }
    const items = [];
    for (const [i, line] of lines.entries()) {
        if (items.length >= CAPTURE_LIMITS.lines) { items.push({ line: i + 1, kind: 'name', input: line, error: `only ${CAPTURE_LIMITS.lines} lines at a time` }); break; }
        const link = line.match(URL_IN_TEXT);
        if (link) { items.push({ line: i + 1, kind: 'link', input: link[0], ...parseMapLink(link[0].replace(/[).,;]+$/, '')) }); continue; }
        const plus = parsePlusCode(line);
        if (plus) { items.push({ line: i + 1, kind: 'pluscode', input: line, ...plus }); continue; }
        const coords = parseCoordinates(line);
        if (coords) { items.push({ line: i + 1, kind: 'coordinates', input: line, ...coords }); continue; }
        const name = clean(line, CAPTURE_LIMITS.name);
        items.push({ line: i + 1, kind: 'name', input: line, name, ...(line.length > CAPTURE_LIMITS.name ? { error: `names are at most ${CAPTURE_LIMITS.name} characters` } : {}) });
    }
    return items;
};

// ---------------------------------------------------------------------------------------------------------------------
// CSV

/** RFC 4180 rows (quoted fields, doubled quotes, newlines inside quotes) with the given delimiter. */
export const csvRows = (text, delimiter = ',') => {
    const rows = [];
    let row = [], field = '', quoted = false, i = 0;
    const s = String(text ?? '').replace(/^﻿/, '');
    while (i < s.length) {
        const c = s[i];
        if (quoted) {
            if (c === '"') { if (s[i + 1] === '"') { field += '"'; i += 2; continue; } quoted = false; i++; continue; }
            field += c; i++; continue;
        }
        if (c === '"' && field === '') { quoted = true; i++; continue; }
        if (c === delimiter) { row.push(field); field = ''; i++; continue; }
        if (c === '\r' || c === '\n') {
            row.push(field); rows.push(row); row = []; field = '';
            i += c === '\r' && s[i + 1] === '\n' ? 2 : 1;
            continue;
        }
        field += c; i++;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows;
};

const HEADERS = {
    name: ['name', 'title', 'place', 'place name', 'nom', 'naam', 'location'],
    lat: ['lat', 'latitude', 'y'],
    lon: ['lon', 'lng', 'long', 'longitude', 'x'],
    coordinates: ['coordinates', 'coords', 'position', 'latlng', 'lat lng', 'lat,lon', 'lat, lon'],
    address: ['address', 'adresse', 'adres', 'street address'],
    category: ['category', 'type', 'kind'],
    note: ['note', 'notes', 'comment', 'comments', 'description'],
    tags: ['tags', 'tag', 'labels', 'list'],
    url: ['url', 'link', 'google maps url', 'maps url'],
    pluscode: ['plus code', 'pluscode', 'plus_code'],
};
const headerKey = (cell) => {
    const f = String(cell ?? '').trim().toLowerCase().replace(/[_-]+/g, ' ');
    return Object.keys(HEADERS).find(k => HEADERS[k].includes(f)) || null;
};

/**
 * Reads a CSV of places. The first row must name the columns (name/title, lat + lon or coordinates, address, url,
 * plus code, category, note, tags; English and a few local spellings). Returns `{ items, skipped, error? }`: one item
 * per non-empty row, `{ row, kind: 'csv', name?, lat?, lon?, address?, note?, tags?, category?, refs?, error? }`.
 * A row with a map link but no lat/lon takes what the link holds; a row with only a name is searched later.
 */
export const parsePlaceCsv = (input) => {
    const text = String(input ?? '');
    if (text.length > CAPTURE_LIMITS.csvBytes) return { items: [], skipped: 0, error: `the file is larger than ${CAPTURE_LIMITS.csvBytes / 1e6} MB` };
    const firstLine = text.replace(/^﻿/, '').split(/\r?\n/, 1)[0] || '';
    const delimiter = ['\t', ';', ','].map(d => [d, firstLine.split(d).length]).sort((a, b) => b[1] - a[1])[0][0];
    const rows = csvRows(text, delimiter);
    if (!rows.length) return { items: [], skipped: 0, error: 'the file is empty' };
    const columns = rows[0].map(headerKey);
    const has = (k) => columns.includes(k);
    if (!has('name') && !has('lat') && !has('coordinates') && !has('url') && !has('pluscode') && !has('address')) {
        return { items: [], skipped: 0, error: 'the first row must name the columns, for example: name, lat, lon' };
    }
    if (has('lat') !== has('lon')) return { items: [], skipped: 0, error: 'give both a lat and a lon column' };
    const items = [];
    let skipped = 0;
    for (let r = 1; r < rows.length; r++) {
        const cells = rows[r];
        if (!cells.some(c => String(c).trim())) { skipped++; continue; }
        if (items.length >= CAPTURE_LIMITS.csvRows) return { items, skipped, error: `only the first ${CAPTURE_LIMITS.csvRows} rows were read` };
        const get = (k) => { const i = columns.indexOf(k); return i >= 0 ? String(cells[i] ?? '').trim() : ''; };
        const item = { row: r + 1, kind: 'csv' };
        const name = clean(get('name'), CAPTURE_LIMITS.name);
        if (name) item.name = name;
        const address = clean(get('address'), 300);
        if (address) item.address = address;
        const note = clean(get('note'), CAPTURE_LIMITS.note);
        if (note) item.note = note;
        const tags = get('tags').split(/[,;|]/).map(t => t.trim()).filter(Boolean).slice(0, 20).map(t => t.slice(0, 40));
        if (tags.length) item.tags = tags;
        const category = get('category').toLowerCase();
        if (category) item.category = category;
        if (has('lat') && (get('lat') || get('lon'))) {
            const p = parseCoordinates(`${get('lat')}, ${get('lon')}`);
            if (!p || p.error) item.error = p?.error || 'lat/lon are not numbers';
            else Object.assign(item, p);
        } else if (get('coordinates')) {
            const p = parseCoordinates(get('coordinates'));
            if (!p || p.error) item.error = p?.error || 'coordinates cannot be read';
            else Object.assign(item, p);
        } else if (get('pluscode')) {
            const p = parsePlusCode(get('pluscode'));
            if (!p || p.error) item.error = p?.error || 'the Plus Code cannot be read';
            else if (p.full) Object.assign(item, { lat: p.lat, lon: p.lon });
            else Object.assign(item, { pluscode: p.code, locality: p.locality });
        }
        if (get('url') && item.lat === undefined && !item.error) {
            const link = parseMapLink(get('url'));
            if (!link.error && !link.needsResolve) {
                if (link.lat !== undefined) Object.assign(item, { lat: link.lat, lon: link.lon, precision: link.precision });
                if (link.refs) item.refs = link.refs;
                if (!item.name && link.name) item.name = link.name;
            }
        }
        if (!item.error && item.lat === undefined && !item.name && !item.address && !item.pluscode) item.error = 'this row has no name or position';
        items.push(item);
    }
    return { items, skipped };
};

// ---------------------------------------------------------------------------------------------------------------------
// KML

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const xmlText = (s) => String(s ?? '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, (_, c) => c.replace(/&/g, '\u0000amp;'))
    .replace(/<[^>]*>/g, ' ')
    .replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|amp|lt|gt|quot|apos);/gi, (m, e) => {
        if (e[0] === '#') {
            const code = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
            return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
        }
        return ENTITIES[e.toLowerCase()];
    })
    .replace(/\u0000amp;/g, '&');
const tag = (body, name) => {
    const m = new RegExp(`<(?:[A-Za-z][\\w.-]*:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z][\\w.-]*:)?${name}>`, 'i').exec(body);
    return m ? m[1] : null;
};

/**
 * Reads the point placemarks of a KML document (Google My Maps, Google Earth and others). Lines and areas are
 * skipped and counted. A document that declares a DOCTYPE or entities is refused (no entity expansion).
 * Returns `{ items, skipped, error? }`, each item `{ row, kind: 'kml', name?, note?, lat, lon, tags? }`.
 */
export const parseKml = (input) => {
    const text = String(input ?? '');
    if (text.length > CAPTURE_LIMITS.kmlBytes) return { items: [], skipped: 0, error: `the file is larger than ${CAPTURE_LIMITS.kmlBytes / 1e6} MB` };
    if (/<!DOCTYPE|<!ENTITY/i.test(text)) return { items: [], skipped: 0, error: 'this KML declares a DOCTYPE or entities, which are not accepted' };
    if (!/<(?:[A-Za-z][\w.-]*:)?kml[\s>]/i.test(text)) return { items: [], skipped: 0, error: 'this is not a KML file' };
    const items = [];
    let skipped = 0, row = 0;
    const placemark = /<((?:[A-Za-z][\w.-]*:)?Placemark)(?:\s[^>]*)?>([\s\S]*?)<\/\1>/gi;
    // Folder names are kept as tags: the innermost open <Folder>'s <name> when a placemark starts. One pass over the
    // folder tags, walked alongside the placemarks (both in document order).
    const folderEvents = [...text.matchAll(/<(?:[A-Za-z][\w.-]*:)?Folder(?:\s[^>]*)?>|<\/(?:[A-Za-z][\w.-]*:)?Folder>/gi)];
    const stack = [];
    let nextEvent = 0;
    const folderAt = (index) => {
        while (nextEvent < folderEvents.length && folderEvents[nextEvent].index < index) {
            const e = folderEvents[nextEvent++];
            if (e[0].startsWith('</')) stack.pop();
            else {
                const n = /^\s*<(?:[A-Za-z][\w.-]*:)?name>([\s\S]*?)<\/(?:[A-Za-z][\w.-]*:)?name>/i.exec(text.slice(e.index + e[0].length, e.index + e[0].length + 2000));
                stack.push(n ? clean(xmlText(n[1]), 40) : undefined);
            }
        }
        return stack.filter(Boolean).pop();
    };
    let m;
    while ((m = placemark.exec(text))) {
        row++;
        if (items.length >= CAPTURE_LIMITS.placemarks) return { items, skipped, error: `only the first ${CAPTURE_LIMITS.placemarks} places were read` };
        const body = m[2];
        const point = tag(body, 'Point');
        if (!point) { skipped++; continue; }
        const coords = (tag(point, 'coordinates') || '').trim().split(/\s+/)[0] || '';
        const [lonText, latText] = coords.split(',');
        const lat = Number(latText), lon = Number(lonText);
        const item = { row, kind: 'kml' };
        const name = clean(xmlText(tag(body, 'name')), CAPTURE_LIMITS.name);
        if (name) item.name = name;
        const note = clean(xmlText(tag(body, 'description')), CAPTURE_LIMITS.note);
        if (note) item.note = note;
        const folder = folderAt(m.index);
        if (folder) item.tags = [folder];
        if (latText === undefined || !Number.isFinite(lat) || !Number.isFinite(lon) || !isValidLatLon(lat, lon)) item.error = 'this placemark has no valid position';
        else { item.lat = round6(lat); item.lon = round6(lon); }
        items.push(item);
    }
    if (!row) return { items, skipped, error: 'this KML has no placemarks' };
    return { items, skipped };
};

// ---------------------------------------------------------------------------------------------------------------------
// Batches

/** Drops repeats inside one capture (same folded name and within 25 m, or the same provider id). Keeps the first. */
export const dedupeCaptureItems = (items, { fold = (s) => String(s ?? '').toLowerCase().trim(), distanceM } = {}) => {
    const out = [];
    const seenRefs = new Set();
    for (const item of items) {
        const refs = (item.refs || []).map(r => `${r.provider}:${r.externalId}`);
        if (refs.some(k => seenRefs.has(k))) continue;
        // Same name and within 25 m (also two unnamed positions), or, without positions, the same name and address.
        // Two different short links are never twins: what they hold is not known yet.
        const twin = !item.error && !item.needsResolve && out.find(o => !o.error && !o.needsResolve && fold(o.name) === fold(item.name) && (
            o.lat === undefined && item.lat === undefined
                ? !!fold(item.name) && fold(o.address) === fold(item.address)
                : o.lat !== undefined && item.lat !== undefined && distanceM && distanceM(o.lat, o.lon, item.lat, item.lon) <= 25
        ));
        if (twin) continue;
        refs.forEach(k => seenRefs.add(k));
        out.push(item);
    }
    return out;
};

/** A place's `capture` provenance problem, or null. */
export const captureProblem = (c) => {
    if (!c || typeof c !== 'object' || Array.isArray(c)) return 'capture must be an object';
    if (!CAPTURE_KINDS.includes(c.kind)) return `capture.kind must be one of ${CAPTURE_KINDS.join(', ')}`;
    if (typeof c.at !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(c.at) || Number.isNaN(Date.parse(c.at))) return 'capture.at must be a date-time';
    if (c.file !== undefined && c.file !== null && (typeof c.file !== 'string' || !c.file.trim() || c.file.length > 120)) return 'capture.file must be a short file name';
    if (Object.keys(c).some(k => !['kind', 'at', 'file'].includes(k))) return 'capture holds only kind, at and file';
    return null;
};
