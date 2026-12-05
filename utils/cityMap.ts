/**
 * Hike, Bike, Run: where the 3D city map opens. The style, route and frame-message helpers are in cityMapStyle.ts
 * (re-exported here), which the map's frame imports without H3.
 */
import { cellToBoundary, cellToLatLng, cellToParent } from 'h3-js';
import { areaCellFor } from './cityMapStyle';

export * from './cityMapStyle';

/** H3 resolution of the "neighbourhood" the 3D city map opens on: about 36 km², a few kilometres across. */
const FOCUS_RES = 6;

/**
 * Where the 3D city map opens: the bounds of the explored hexes in the neighbourhood with the most of them (usually
 * where the member lives). Framing every route instead would zoom out to a whole country or continent, where a
 * tilted 3D map shows only haze. Null without cells.
 */
export const cityFocus = (cells: string[]): [[number, number], [number, number]] | null => {
    if (cells.length === 0) return null;
    const groups = new Map<string, string[]>();
    for (const c of cells) {
        let parent: string;
        try { parent = cellToParent(c, FOCUS_RES); } catch { continue; }
        const g = groups.get(parent);
        if (g) g.push(c); else groups.set(parent, [c]);
    }
    let best: string[] | undefined;
    for (const g of groups.values()) if (!best || g.length > best.length) best = g;
    if (!best) return null;
    let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
    for (const c of best) for (const [lat, lng] of cellToBoundary(c)) {
        if (lng < w) w = lng;
        if (lng > e) e = lng;
        if (lat < s) s = lat;
        if (lat > n) n = lat;
    }
    return [[w, s], [e, n]];
};


/** Most areas the page asks the builder for at once: explored places first, then visited cities. */
export const PREBUILD_MAX = 300;
/** A grid square needs this many explored hexes (res 10, about 150 m across) to be worth building ahead. */
const PREBUILD_MIN_HEXES = 4;

export interface BuildPlace { lat: number; lon: number; label?: string }

/**
 * The places to build city areas for ahead of time: the grid squares with the most explored hexes first (where the
 * member is most often), then visited cities (by their saved position). One place per grid square; squares a route
 * only clips are left for "build where I look". At most `max`.
 */
export const prebuildPlaces = (
    cells: string[],
    cities: { name?: string; lat?: number; lng?: number }[],
    max = PREBUILD_MAX,
): BuildPlace[] => {
    const squares = new Map<string, { n: number; lat: number; lon: number }>();
    for (const c of cells) {
        let ll: [number, number];
        try { ll = cellToLatLng(c); } catch { continue; }
        const sq = areaCellFor(ll[0], ll[1]);
        const e = squares.get(sq.id);
        if (e) e.n++; else squares.set(sq.id, { n: 1, lat: sq.lat, lon: sq.lon });
    }
    const out: BuildPlace[] = [];
    const seen = new Set<string>();
    for (const [id, s] of [...squares].filter(([, s]) => s.n >= PREBUILD_MIN_HEXES).sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]))) {
        if (out.length >= max) return out;
        seen.add(id);
        out.push({ lat: s.lat, lon: s.lon });
    }
    for (const c of cities) {
        if (out.length >= max) break;
        if (typeof c.lat !== 'number' || typeof c.lng !== 'number' || !Number.isFinite(c.lat) || !Number.isFinite(c.lng) || Math.abs(c.lat) > 85) continue;
        const sq = areaCellFor(c.lat, c.lng);
        if (seen.has(sq.id)) continue;
        seen.add(sq.id);
        out.push({ lat: sq.lat, lon: sq.lon, ...(c.name ? { label: c.name.slice(0, 120) } : {}) });
    }
    return out;
};
