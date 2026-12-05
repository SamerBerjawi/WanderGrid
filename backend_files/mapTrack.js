'use strict';
/**
 * Hike, Bike, Run (D-09): a light copy of an activity's route for the overview map (`GET /api/activities?fields=map`).
 * Stored tracks are encoded polylines kept at about 1 m of detail, up to 600k characters; the map draws hundreds of
 * them at once, so each is simplified (Douglas-Peucker, starting at about 10 m) until it fits a small budget.
 * Mirrors utils/activityTrack.ts and utils/simplifyPath.ts on the client.
 */

const MAP_TRACK_CHARS = 3000;
const START_TOLERANCE = 0.0001;

const decodePolyline = (str) => {
  const out = [];
  let i = 0, lat = 0, lon = 0;
  const next = () => {
    let result = 0, shift = 0, b;
    do {
      if (i >= str.length) return null;
      b = str.charCodeAt(i++) - 63;
      result |= (b & 0x1f) << shift;
      shift += 5;
    } while (b >= 0x20);
    return result & 1 ? ~(result >> 1) : result >> 1;
  };
  while (i < str.length) {
    const dLat = next();
    const dLon = next();
    if (dLat === null || dLon === null) break;
    lat += dLat; lon += dLon;
    out.push([lat / 1e5, lon / 1e5]);
  }
  return out;
};

const encodePolyline = (coords) => {
  let out = '';
  let prevLat = 0, prevLon = 0;
  const enc = (v) => {
    let n = v < 0 ? ~(v << 1) : v << 1;
    let s = '';
    while (n >= 0x20) { s += String.fromCharCode((0x20 | (n & 0x1f)) + 63); n >>= 5; }
    return s + String.fromCharCode(n + 63);
  };
  for (const [lat, lon] of coords) {
    const la = Math.round(lat * 1e5), lo = Math.round(lon * 1e5);
    out += enc(la - prevLat) + enc(lo - prevLon);
    prevLat = la; prevLon = lo;
  }
  return out;
};

/** Iterative Douglas-Peucker; keeps the first and last points. */
const simplifyPath = (pts, tolerance) => {
  const n = pts.length;
  if (n <= 2 || tolerance <= 0) return pts;
  const keep = new Uint8Array(n);
  keep[0] = 1; keep[n - 1] = 1;
  const stack = [[0, n - 1]];
  const t2 = tolerance * tolerance;
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b];
    const dx = bx - ax, dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let far = -1, farD = 0;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let d2;
      if (len2 === 0) d2 = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        d2 = (px - (ax + t * dx)) ** 2 + (py - (ay + t * dy)) ** 2;
      }
      if (d2 > farD) { farD = d2; far = i; }
    }
    if (far >= 0 && farD > t2) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  return pts.filter((_, i) => keep[i] === 1);
};

/** The track simplified to fit `maxChars`, or undefined when there is none. */
const mapTrack = (track, maxChars = MAP_TRACK_CHARS) => {
  if (typeof track !== 'string' || !track) return undefined;
  const coords = decodePolyline(track);
  if (coords.length < 2) return undefined;
  let tolerance = START_TOLERANCE;
  let encoded = encodePolyline(simplifyPath(coords, tolerance));
  while (encoded.length > maxChars && tolerance < 1) {
    tolerance *= 2;
    encoded = encodePolyline(simplifyPath(coords, tolerance));
  }
  return encoded;
};

// Simplifying every track on every page load is wasted work: remember the last few thousand by id and version.
const CACHE_MAX = 5000;
const cache = new Map();
const cachedMapTrack = (rec) => {
  const key = `${rec.id}@${rec.version || 0}@${typeof rec.track === 'string' ? rec.track.length : 0}`;
  if (cache.has(key)) return cache.get(key);
  const value = mapTrack(rec.track);
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, value);
  return value;
};

module.exports = { MAP_TRACK_CHARS, decodePolyline, encodePolyline, simplifyPath, mapTrack, cachedMapTrack };
