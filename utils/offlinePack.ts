import type { Trip } from '../types';
import type { VisitRecord } from '../backend_files/places/visitCore.mjs';

/**
 * Offline trip pack, the pure parts: where the trip is on the map, which map tiles to keep for it, what of the
 * trip is worth saving, and whether a saved copy is out of date. The browser parts (saving, the tile requests)
 * are in services/offlinePack.ts.
 */

export interface Box { west: number; south: number; east: number; north: number }
export interface Tile { z: number; x: number; y: number }

/** The bundle format (WG-15). 2 was the trip alone; 3 adds places, answers, map coverage and a checksum. */
export const PACK_VERSION = 3;

/** A saved place as kept offline: enough to find it and read about it. */
export interface OfflinePlace { id: string; name: string; lat: number; lon: number; category?: string; locality?: string; saved?: boolean; note?: string }

/** Which map tiles were asked for and how many came back: what the map can show offline. */
export interface PackCoverage {
    box: Box;
    minZoom: number;
    /** The deepest zoom kept; beyond it the map is blank offline. */
    maxZoom: number;
    /** Tiles asked for, and tiles that answered. Fewer kept than wanted means the download was cut short. */
    wanted: number;
    kept: number;
    /** The tile address template, so a readiness check can look the tiles up offline. */
    template: string;
}

export interface PackMeta {
    tripId: string;
    name: string;
    startDate: string;
    endDate: string;
    /** When the copy was made or last refreshed (ms since the epoch). */
    savedAt: number;
    /** Map tiles kept for it. */
    tiles: number;
    version?: number;
    /** Parts that could not be fetched when it was saved ("places", "answers", "map"). */
    failures?: string[];
    coverage?: PackCoverage | null;
    places?: number;
    /** About how many bytes the copy itself takes on this device (tiles not counted). */
    bytes?: number;
    /** The checksum does not match: the copy is damaged and is not used. */
    damaged?: boolean;
}
export interface PackSnapshot extends PackMeta {
    trip: Trip;
    placesKept?: OfflinePlace[];
    visits?: VisitRecord[];
    checksum?: string;
}

/** FNV-1a (32 bit) of a string, hex: enough to notice a truncated or edited copy, not a security check. */
export const fnv1a = (text: string): string => {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++) { h ^= text.charCodeAt(i); h = Math.imul(h, 0x01000193); }
    return (h >>> 0).toString(16).padStart(8, '0');
};

/** The checksum over what a bundle holds. */
export const packChecksum = (p: Pick<PackSnapshot, 'trip' | 'placesKept' | 'visits'>): string =>
    fnv1a(JSON.stringify([p.trip, p.placesKept || [], p.visits || []]));

/** Whether a stored bundle is whole: a v3 bundle must match its checksum; a v2 copy has none to check. */
export const packIntact = (p: PackSnapshot): boolean => (p.version ?? 2) < 3 || p.checksum === packChecksum(p);

/** A v2 copy (the trip alone) as a v3 bundle: nothing is lost, the new parts are simply empty. */
export const migratePack = (old: PackSnapshot): PackSnapshot => {
    const next: PackSnapshot = { ...old, version: PACK_VERSION, placesKept: old.placesKept || [], visits: old.visits || [], coverage: old.coverage ?? null, failures: old.failures || [] };
    return { ...next, checksum: packChecksum(next), places: next.placesKept!.length };
};

/**
 * How the copy stands: whether the map download finished, and whether it may be out of date (saved more than a
 * week ago for a trip that is not over).
 */
export const packHealth = (m: PackMeta, now = Date.now(), today = new Date(now).toISOString().slice(0, 10)) => {
    const cov = m.coverage;
    const mapComplete = !cov || cov.wanted === 0 || cov.kept >= cov.wanted;
    const stale = now - m.savedAt > 7 * 86_400_000 && (m.endDate || m.startDate) >= today;
    return { mapComplete, stale, damaged: !!m.damaged, failures: m.failures || [] };
};

/** Roughly how much room the map tiles take (vector tiles average a few tens of KB). */
export const TILE_BYTES_ESTIMATE = 25_000;

/** "120 KB", "6.8 MB". */
export const describeBytes = (n: number): string =>
    n < 1_000_000 ? `${Math.max(1, Math.round(n / 1000))} KB` : `${(n / 1_000_000).toFixed(1)} MB`;

/** Places linked from the trip's items (ids). */
export const linkedPlaceIds = (trip: Trip): string[] => [...new Set([
    ...(trip.locations || []).map(l => l.placeId), ...(trip.accommodations || []).map(a => a.placeId), ...(trip.activities || []).map(a => a.placeId),
].filter((x): x is string => !!x))];

/** Whether a position lies in a box (which may cross the date line). */
export const inBox = (b: Box, lat: number, lon: number): boolean =>
    lat >= b.south && lat <= b.north && (b.west <= b.east ? lon >= b.west && lon <= b.east : lon >= b.west || lon <= b.east);

const finite = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Every place on the trip that has a position: the stops, legs, stays, activities and waypoints. */
export const pointsOf = (trip: Trip): { lat: number; lng: number }[] => {
    const out: { lat: number; lng: number }[] = [];
    const add = (lat: unknown, lng: unknown) => { if (finite(lat) && finite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) out.push({ lat, lng }); };
    add(trip.coordinates?.lat, trip.coordinates?.lng);
    (trip.locations || []).forEach(l => add(l.coordinates?.lat, l.coordinates?.lng));
    (trip.transports || []).forEach(t => {
        add(t.originLat, t.originLng);
        add(t.destLat, t.destLng);
        (t.waypoints || []).forEach(w => add(w.coordinates?.lat, w.coordinates?.lng));
    });
    (trip.accommodations || []).forEach(a => add(a.coordinates?.lat, a.coordinates?.lng));
    (trip.activities || []).forEach(a => add(a.coordinates?.lat, a.coordinates?.lng));
    return out;
};

/** The box around the trip's places, with room around it; null when nothing has a position. */
export const boxOf = (trip: Trip, padDegrees = 0.5): Box | null => {
    const pts = pointsOf(trip);
    if (!pts.length) return null;
    const lats = pts.map(p => p.lat);
    const lngs = pts.map(p => p.lng).sort((a, b) => a - b);
    // Exclude the largest empty arc. A west bound greater than east crosses the date line.
    let gap = lngs[0] + 360 - lngs[lngs.length - 1];
    let west = lngs[0], east = lngs[lngs.length - 1];
    for (let i = 1; i < lngs.length; i++) {
        const distance = lngs[i] - lngs[i - 1];
        if (distance > gap) {
            gap = distance;
            west = lngs[i];
            east = lngs[i - 1];
        }
    }
    const pad = Math.max(0, padDegrees);
    const latitude = (value: number) => Math.max(-85, Math.min(85, value));
    return {
        west: pad * 2 >= gap ? -180 : west - pad < -180 ? west - pad + 360 : west - pad,
        east: pad * 2 >= gap ? 180 : east + pad > 180 ? east + pad - 360 : east + pad,
        south: latitude(Math.min(...lats) - pad), north: latitude(Math.max(...lats) + pad),
    };
};

/** The slippy-map tile that holds a position at a zoom. */
export const tileOf = (lat: number, lng: number, z: number): { x: number; y: number } => {
    const n = 2 ** z;
    const x = Math.floor(((lng + 180) / 360) * n);
    const rad = (Math.max(-85.0511, Math.min(85.0511, lat)) * Math.PI) / 180;
    const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n);
    return { x: Math.max(0, Math.min(n - 1, x)), y: Math.max(0, Math.min(n - 1, y)) };
};

function tileRanges(box: Box, z: number) {
    const a = tileOf(box.north, box.west, z), b = tileOf(box.south, box.east, z);
    const last = 2 ** z - 1;
    const columns = box.west <= box.east ? [[a.x, b.x]]
        : a.x <= b.x + 1 ? [[0, last]]
        : [[a.x, last], [0, b.x]];
    return { columns, top: a.y, bottom: b.y };
}

/** How many tiles a box covers at a zoom. */
export const tileCountAt = (box: Box, z: number): number => {
    const { columns, top, bottom } = tileRanges(box, z);
    return columns.reduce((total, [start, end]) => total + end - start + 1, 0) * (bottom - top + 1);
};

/**
 * The tiles to keep for a box: every zoom from `minZoom` up while the running total stays within `cap`, so a
 * trip across a country gets wide views plus as much street detail as fits, and a trip within a town gets deep
 * ones. The first zoom is always kept, even when it is over the cap on its own.
 */
export const tilesFor = (box: Box, minZoom = 3, maxZoom = 12, cap = 300): Tile[] => {
    const out: Tile[] = [];
    for (let z = minZoom; z <= maxZoom; z++) {
        const count = tileCountAt(box, z);
        if (z > minZoom && out.length + count > cap) break;
        const { columns, top, bottom } = tileRanges(box, z);
        for (const [start, end] of columns) {
            for (let x = start; x <= end; x++) {
                for (let y = top; y <= bottom; y++) out.push({ z, x, y });
            }
        }
    }
    return out;
};

/** A tile's address from a TileJSON template ("…/{z}/{x}/{y}.pbf"). */
export const tileUrl = (template: string, t: Tile): string => template.replace('{z}', String(t.z)).replace('{x}', String(t.x)).replace('{y}', String(t.y));

/** The trip as it is kept offline: everything you read on the road, without the long saved flight tracks. */
export const packTrip = (trip: Trip): Trip => ({
    ...trip,
    transports: (trip.transports || []).map(t => { const { track: _track, ...rest } = t; return rest; }),
});

/** Whether the live trip differs from the saved copy in anything that is kept (so the copy needs refreshing). */
export const packChanged = (saved: Trip, live: Trip): boolean => JSON.stringify(packTrip(saved)) !== JSON.stringify(packTrip(live));

/** "just now", "5 minutes ago", "2 hours ago", "3 days ago". */
export const describeAge = (savedAt: number, now = Date.now()): string => {
    const minutes = Math.floor(Math.max(0, now - savedAt) / 60_000);
    if (minutes < 1) return 'just now';
    if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
    const days = Math.floor(hours / 24);
    return `${days} ${days === 1 ? 'day' : 'days'} ago`;
};

/** What is in a pack, for one line of text ("3 flights, 2 stays, 4 activities"). */
export const describePack = (trip: Trip): string => {
    const part = (n: number, one: string, many: string) => (n ? `${n} ${n === 1 ? one : many}` : '');
    return [
        part((trip.transports || []).length, 'leg', 'legs'),
        part((trip.accommodations || []).length, 'stay', 'stays'),
        part((trip.activities || []).length, 'activity', 'activities'),
    ].filter(Boolean).join(', ') || 'Dates and notes';
};
