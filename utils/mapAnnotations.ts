import { isFiniteCoordinate, type LngLat } from './mapPoints';

/**
 * Personal map bookmarks/annotations and spherical WGS84 polygon area measurement (INF-05).
 * Distinct from Trip Studio or canonical catalog POIs; validated, capped, and scoped per user.
 */

export type MapAnnotationKind = 'point' | 'line' | 'polygon';

export interface MapAnnotation {
    id: string;
    name: string;
    note?: string;
    kind: MapAnnotationKind;
    coordinates: LngLat[];
    tripId?: string;
    createdAt: string;
}

const STORAGE_PREFIX = 'wandergrid_map_annotations_v1';
const MAX_VERTICES = 200;
const MAX_ANNOTATIONS = 100;
const EARTH_RADIUS_KM = 6371.0088;

const toRad = (deg: number) => (deg * Math.PI) / 180;

const validVertex = (pt: unknown): pt is LngLat => {
    if (!Array.isArray(pt) || pt.length !== 2) return false;
    const lng = Number(pt[0]);
    const lat = Number(pt[1]);
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 85 && Math.abs(lng) <= 180;
};

/**
 * Spherical polygon surface area in km² on a WGS84 mean-radius sphere (same method as @turf/area).
 */
export const computePolygonAreaKm2 = (ring: LngLat[]): number => {
    const clean = (ring || []).filter(validVertex);
    if (clean.length < 3) return 0;

    // Close ring cleanly if caller passed open array.
    const first = clean[0];
    const last = clean[clean.length - 1];
    const closed = first[0] === last[0] && first[1] === last[1] ? clean : [...clean, first];

    let total = 0;
    for (let i = 0; i < closed.length - 1; i += 1) {
        const [p1Lng, p1Lat] = closed[i];
        const [p2Lng, p2Lat] = closed[i + 1];
        total += toRad(p2Lng - p1Lng) * (2 + Math.sin(toRad(p1Lat)) + Math.sin(toRad(p2Lat)));
    }
    return Math.abs((total * EARTH_RADIUS_KM * EARTH_RADIUS_KM) / 2);
};

const storageKey = (userId: string) => `${STORAGE_PREFIX}:${userId || 'anon'}`;

const validateAnnotation = (raw: unknown): MapAnnotation | null => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 80) : '';
    const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 80) : '';
    const kind = r.kind === 'point' || r.kind === 'line' || r.kind === 'polygon' ? r.kind : null;
    const coordsRaw = Array.isArray(r.coordinates) ? r.coordinates : [];
    const coordinates = coordsRaw.filter(validVertex).slice(0, MAX_VERTICES);

    if (!id || !name || !kind) return null;
    if (kind === 'point' && coordinates.length < 1) return null;
    if (kind === 'line' && coordinates.length < 2) return null;
    if (kind === 'polygon' && coordinates.length < 3) return null;

    return {
        id,
        name,
        note: typeof r.note === 'string' ? r.note.trim().slice(0, 240) : undefined,
        kind,
        coordinates,
        tripId: typeof r.tripId === 'string' && r.tripId.trim() ? r.tripId.trim().slice(0, 80) : undefined,
        createdAt: typeof r.createdAt === 'string' ? r.createdAt : '',
    };
};

export const loadMapAnnotations = (userId: string): MapAnnotation[] => {
    try {
        if (typeof localStorage === 'undefined') return [];
        const raw = localStorage.getItem(storageKey(userId));
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.map(validateAnnotation).filter((a): a is MapAnnotation => a !== null).slice(0, MAX_ANNOTATIONS);
    } catch {
        return [];
    }
};

const writeMapAnnotations = (userId: string, list: MapAnnotation[]): void => {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(storageKey(userId), JSON.stringify(list.slice(0, MAX_ANNOTATIONS)));
        }
    } catch {
        // storage unavailable
    }
};

export const createMapAnnotation = (
    userId: string,
    input: { name: string; note?: string; kind: MapAnnotationKind; coordinates: LngLat[]; tripId?: string },
): MapAnnotation | null => {
    const candidate = validateAnnotation({
        ...input,
        id: `ann-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
    });
    if (!candidate) return null;
    const next = [candidate, ...loadMapAnnotations(userId)].slice(0, MAX_ANNOTATIONS);
    writeMapAnnotations(userId, next);
    return candidate;
};

export const deleteMapAnnotation = (userId: string, id: string): MapAnnotation[] => {
    const next = loadMapAnnotations(userId).filter(a => a.id !== id);
    writeMapAnnotations(userId, next);
    return next;
};

export const annotationsToGeoJSON = (
    items: MapAnnotation[],
): { points: GeoJSON.FeatureCollection; lines: GeoJSON.FeatureCollection; polygons: GeoJSON.FeatureCollection } => {
    const points: GeoJSON.Feature[] = [];
    const lines: GeoJSON.Feature[] = [];
    const polygons: GeoJSON.Feature[] = [];

    for (const item of items || []) {
        if (item.kind === 'point' && item.coordinates.length >= 1) {
            points.push({
                type: 'Feature',
                id: item.id,
                properties: { id: item.id, name: item.name, note: item.note ?? '' },
                geometry: { type: 'Point', coordinates: item.coordinates[0] },
            });
        } else if (item.kind === 'line' && item.coordinates.length >= 2) {
            lines.push({
                type: 'Feature',
                id: item.id,
                properties: { id: item.id, name: item.name, note: item.note ?? '' },
                geometry: { type: 'LineString', coordinates: item.coordinates },
            });
        } else if (item.kind === 'polygon' && item.coordinates.length >= 3) {
            const first = item.coordinates[0];
            const last = item.coordinates[item.coordinates.length - 1];
            const ring = first[0] === last[0] && first[1] === last[1]
                ? item.coordinates
                : [...item.coordinates, first];
            polygons.push({
                type: 'Feature',
                id: item.id,
                properties: { id: item.id, name: item.name, note: item.note ?? '' },
                geometry: { type: 'Polygon', coordinates: [ring] },
            });
        }
    }

    return {
        points: { type: 'FeatureCollection', features: points },
        lines: { type: 'FeatureCollection', features: lines },
        polygons: { type: 'FeatureCollection', features: polygons },
    };
};
