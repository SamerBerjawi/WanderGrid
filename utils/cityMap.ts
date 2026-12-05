/**
 * Hike, Bike, Run: where the 3D city map opens. The style, route and frame-message helpers are in cityMapStyle.ts
 * (re-exported here), which the map's frame imports without H3.
 */
import { cellToBoundary, cellToParent } from 'h3-js';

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

