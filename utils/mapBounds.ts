import { toLngLat, type LngLat } from './mapPoints';

/**
 * Antimeridian-safe camera bounds helpers (MAP-04).
 *
 * Computes the shortest circular longitudinal interval containing all points,
 * unwrapping `east` past 180° when crossing the antimeridian so MapLibre `fitBounds`
 * frames Pacific/date-line routes the short way around.
 */

export const normalizeLng = (lng: number): number => {
    if (!Number.isFinite(lng)) return 0;
    if (lng >= -180 && lng <= 180) return lng;
    let x = ((lng + 180) % 360 + 360) % 360 - 180;
    if (x === -180 && lng > 0) x = 180;
    return x;
};

/** Cuts a line at the date line, keeping both sides of each crossing (RFC 7946). */
export function splitAntimeridianLine(points: LngLat[]): LngLat[][] {
    if (points.length < 2) return [];
    const segments: LngLat[][] = [];
    let line: LngLat[] = [[normalizeLng(points[0][0]), points[0][1]]];
    for (const [rawLng, lat] of points.slice(1)) {
        const lng = normalizeLng(rawLng);
        const [prevLng, prevLat] = line[line.length - 1];
        const delta = lng - prevLng;
        if (Math.abs(delta) <= 180) {
            line.push([lng, lat]);
            continue;
        }
        const edge = delta > 0 ? -180 : 180;
        const unwrapped = lng + (delta > 0 ? -360 : 360);
        if (unwrapped === prevLng) {
            line.push([prevLng, lat]);
            continue;
        }
        const seamLat = prevLat + (lat - prevLat) * (edge - prevLng) / (unwrapped - prevLng);
        if (prevLng !== edge || prevLat !== seamLat) line.push([edge, seamLat]);
        if (line.length > 1) segments.push(line);
        line = [[-edge, seamLat]];
        if (lng !== -edge || lat !== seamLat) line.push([lng, lat]);
    }
    if (line.length > 1) segments.push(line);
    return segments;
}

export const clampLat = (lat: number, limit = 85): number => {
    if (!Number.isFinite(lat)) return 0;
    return Math.max(-limit, Math.min(limit, lat));
};

export interface BoundsOptions {
    /**
     * When the shortest longitudinal span exceeds this threshold (degrees),
     * treat the dataset as near-global and frame the world cleanly.
     */
    globalSpanThresholdDeg?: number;
}

export const computeShortestBounds = (
    points: readonly LngLat[],
    options?: BoundsOptions
): [LngLat, LngLat] | null => {
    const valid: LngLat[] = [];
    for (const pt of points) {
        if (!Array.isArray(pt) || pt.length < 2) continue;
        const lng = pt[0];
        const lat = pt[1];
        if (!Number.isFinite(lng) || !Number.isFinite(lat) || Math.abs(lat) > 90) continue;
        valid.push([normalizeLng(lng), clampLat(lat)]);
    }

    if (valid.length === 0) return null;
    if (valid.length === 1) return [valid[0], valid[0]];

    let minLat = Infinity;
    let maxLat = -Infinity;
    const uList: number[] = new Array(valid.length);

    for (let i = 0; i < valid.length; i++) {
        const [lng, lat] = valid[i];
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
        const u = ((lng % 360) + 360) % 360;
        uList[i] = u;
    }

    uList.sort((a, b) => a - b);

    let maxGap = -1;
    let maxGapIdx = 0;
    for (let i = 0; i < uList.length; i++) {
        const next = i + 1 < uList.length ? uList[i + 1] : uList[0] + 360;
        const gap = next - uList[i];
        if (gap > maxGap) {
            maxGap = gap;
            maxGapIdx = i;
        }
    }

    const span = Math.max(0, 360 - maxGap);
    const threshold = options?.globalSpanThresholdDeg ?? 260;

    if (span > threshold) {
        return [[-179, minLat], [179, maxLat]];
    }

    const startU = uList[(maxGapIdx + 1) % uList.length];
    let west = startU > 180 ? startU - 360 : startU;
    let east = west + span;

    // Normalize small floating-point drift on non-crossing intervals
    if (Math.abs(west - east) < 1e-9) {
        east = west;
    }

    return [[west, minLat], [east, maxLat]];
};

/** Extract valid [lng, lat] coordinates from route waypoints (supporting stored shapes). */
export const collectWaypointPoints = (waypoints?: unknown[]): LngLat[] => {
    if (!Array.isArray(waypoints) || waypoints.length === 0) return [];
    const pts: LngLat[] = [];
    for (const wp of waypoints) {
        if (!wp || typeof wp !== 'object') continue;
        const rec = wp as Record<string, unknown>;
        const pt = toLngLat(rec.coordinates ?? rec);
        if (pt) pts.push(pt);
    }
    return pts;
};

/** Sample up to ~24 evenly spaced points from a recorded track plus its endpoints for bounds fitting. */
export const sampleTrackPoints = (track?: readonly LngLat[]): LngLat[] => {
    if (!Array.isArray(track) || track.length === 0) return [];
    if (track.length <= 24) return [...track];
    const step = (track.length - 1) / 23;
    const out: LngLat[] = [];
    for (let i = 0; i < 24; i++) {
        out.push(track[Math.round(i * step)]);
    }
    return out;
};

/** Gather endpoints, waypoints, and sampled track geometry for a route or leg. */
export const collectRoutePoints = (item: {
    from: LngLat;
    to: LngLat;
    waypoints?: unknown[];
    track?: readonly LngLat[];
    pathVariants?: Array<{ from: LngLat; to: LngLat; waypoints?: unknown[]; track?: readonly LngLat[] }>;
}): LngLat[] => {
    const pts: LngLat[] = [item.from, item.to];
    pts.push(...collectWaypointPoints(item.waypoints));
    pts.push(...sampleTrackPoints(item.track));
    if (Array.isArray(item.pathVariants)) {
        for (const v of item.pathVariants) {
            pts.push(v.from, v.to);
            pts.push(...collectWaypointPoints(v.waypoints));
            pts.push(...sampleTrackPoints(v.track));
        }
    }
    return pts;
};
