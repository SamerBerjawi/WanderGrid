import { kmBetween, type LngLat } from './mapPoints';

/**
 * Per-user/mode camera persistence, named camera bookmarks, and geodesic distance measurement (UX-06).
 */

export interface SavedCameraState {
    center: [number, number];
    zoom: number;
    bearing: number;
    pitch: number;
    projection?: 'globe' | 'flat';
}

export interface CameraBookmark extends SavedCameraState {
    id: string;
    name: string;
    createdAt: string;
}

const CAMERA_KEY_PREFIX = 'wandergrid_map_camera_v1';
const BOOKMARKS_KEY_PREFIX = 'wandergrid_map_bookmarks_v1';
const MAX_BOOKMARKS = 20;

export const validateCameraState = (raw: unknown): SavedCameraState | null => {
    if (!raw || typeof raw !== 'object') return null;
    const obj = raw as Record<string, unknown>;
    const center = obj.center;
    if (!Array.isArray(center) || center.length !== 2) return null;
    const lng = Number(center[0]);
    const lat = Number(center[1]);
    const zoom = Number(obj.zoom);
    const bearing = Number(obj.bearing ?? 0);
    const pitch = Number(obj.pitch ?? 0);

    if (
        !Number.isFinite(lng) || lng < -180 || lng > 180 ||
        !Number.isFinite(lat) || lat < -85 || lat > 85 ||
        !Number.isFinite(zoom) || zoom < 0 || zoom > 22 ||
        !Number.isFinite(bearing) || bearing < -360 || bearing > 360 ||
        !Number.isFinite(pitch) || pitch < 0 || pitch > 85
    ) {
        return null;
    }

    const projection = obj.projection === 'globe' || obj.projection === 'flat' ? obj.projection : undefined;
    return {
        center: [lng, lat],
        zoom,
        bearing,
        pitch,
        ...(projection ? { projection } : {}),
    };
};

const cameraStorageKey = (userId: string, mode: string) =>
    `${CAMERA_KEY_PREFIX}:${userId || 'anon'}:${mode || 'all'}`;

export const loadSavedCamera = (userId: string, mode: string): SavedCameraState | null => {
    try {
        if (typeof localStorage === 'undefined') return null;
        const raw = localStorage.getItem(cameraStorageKey(userId, mode));
        if (!raw) return null;
        return validateCameraState(JSON.parse(raw));
    } catch {
        return null;
    }
};

export const saveCameraState = (userId: string, mode: string, camera: SavedCameraState): void => {
    const clean = validateCameraState(camera);
    if (!clean) return;
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(cameraStorageKey(userId, mode), JSON.stringify(clean));
        }
    } catch {
        // storage unavailable
    }
};

const bookmarksStorageKey = (userId: string) =>
    `${BOOKMARKS_KEY_PREFIX}:${userId || 'anon'}`;

export const loadCameraBookmarks = (userId: string): CameraBookmark[] => {
    try {
        if (typeof localStorage === 'undefined') return [];
        const raw = localStorage.getItem(bookmarksStorageKey(userId));
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        const out: CameraBookmark[] = [];
        for (const item of parsed) {
            if (!item || typeof item !== 'object') continue;
            const rec = item as Record<string, unknown>;
            const cam = validateCameraState(rec);
            const id = typeof rec.id === 'string' ? rec.id.trim() : '';
            const name = typeof rec.name === 'string' ? rec.name.trim() : '';
            if (!cam || !id || !name) continue;
            out.push({
                ...cam,
                id,
                name,
                createdAt: typeof rec.createdAt === 'string' ? rec.createdAt : '',
            });
        }
        return out.slice(0, MAX_BOOKMARKS);
    } catch {
        return [];
    }
};

const writeCameraBookmarks = (userId: string, bookmarks: CameraBookmark[]): void => {
    try {
        if (typeof localStorage !== 'undefined') {
            localStorage.setItem(bookmarksStorageKey(userId), JSON.stringify(bookmarks.slice(0, MAX_BOOKMARKS)));
        }
    } catch {
        // storage unavailable
    }
};

export const createCameraBookmark = (
    userId: string,
    name: string,
    camera: SavedCameraState,
): CameraBookmark | null => {
    const trimmed = name.trim();
    const cleanCam = validateCameraState(camera);
    if (!trimmed || !cleanCam) return null;
    const bookmark: CameraBookmark = {
        ...cleanCam,
        id: `cam-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: trimmed.slice(0, 60),
        createdAt: new Date().toISOString(),
    };
    const next = [bookmark, ...loadCameraBookmarks(userId)].slice(0, MAX_BOOKMARKS);
    writeCameraBookmarks(userId, next);
    return bookmark;
};

export const deleteCameraBookmark = (userId: string, id: string): CameraBookmark[] => {
    const next = loadCameraBookmarks(userId).filter(b => b.id !== id);
    writeCameraBookmarks(userId, next);
    return next;
};

/**
 * Geodesic (great-circle) point-to-point distance across ordered waypoints.
 */
export const measurePolylineKm = (points: LngLat[]): { totalKm: number; segmentsKm: number[] } => {
    if (!Array.isArray(points) || points.length < 2) return { totalKm: 0, segmentsKm: [] };
    const segmentsKm: number[] = [];
    let totalKm = 0;
    for (let i = 1; i < points.length; i += 1) {
        const d = kmBetween(points[i - 1], points[i]);
        const valid = Number.isFinite(d) && d >= 0 ? d : 0;
        segmentsKm.push(valid);
        totalKm += valid;
    }
    return { totalKm, segmentsKm };
};
