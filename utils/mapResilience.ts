import { dataService } from '../services/mockDb';
import { listPacks } from '../services/offlinePack';

/**
 * Per-user map cache inspection/clearing, offline status messaging, and NAS Local Map Library client lookup (INF-04).
 */

export interface MapCacheSummary {
    overlandRoutesCount: number;
    coordCacheEntries: number;
    recentSearchesCount: number;
    offlineTripPacksCount: number;
    approxBytes: number;
}

export interface LocalMapPackInfo {
    filename: string;
    id: string;
    title: string;
    kind: string;
    zoomRange: string;
    coverage: string;
    license: string;
    completeOfflineBasemap: boolean;
    sizeBytes: number;
    modifiedAt: string;
    removable: boolean;
}

export interface LocalMapLibraryReport {
    packs: LocalMapPackInfo[];
    totalBytes: number;
    quotaBytes: number;
    withinQuota: boolean;
    notes: string[];
}

const OVERLAND_ROUTES_KEY = 'wandergrid_overland_routes_v5';
const coordKeyFor = (userId: string) => `wandergrid_coord_cache_v3:${userId || 'anon'}`;
const recentsKeyFor = (userId: string) => `wandergrid_map_recent_searches_v1:${userId || 'anon'}`;

const countObjectKeys = (raw: string | null): number => {
    if (!raw) return 0;
    try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.length;
        if (parsed && typeof parsed === 'object') return Object.keys(parsed).length;
        return 0;
    } catch {
        return 0;
    }
};

export const formatBytes = (bytes: number): string => {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    if (bytes < 1024) return `${Math.round(bytes)} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
};

export const inspectUserMapCaches = (userId: string): MapCacheSummary => {
    try {
        if (typeof localStorage === 'undefined') {
            return { overlandRoutesCount: 0, coordCacheEntries: 0, recentSearchesCount: 0, offlineTripPacksCount: 0, approxBytes: 0 };
        }
        const routesRaw = localStorage.getItem(OVERLAND_ROUTES_KEY);
        const coordsRaw = localStorage.getItem(coordKeyFor(userId));
        const recentsRaw = localStorage.getItem(recentsKeyFor(userId));
        const packs = listPacks(userId);

        const approxBytes =
            (routesRaw?.length ?? 0) * 2 +
            (coordsRaw?.length ?? 0) * 2 +
            (recentsRaw?.length ?? 0) * 2;

        return {
            overlandRoutesCount: countObjectKeys(routesRaw),
            coordCacheEntries: countObjectKeys(coordsRaw),
            recentSearchesCount: countObjectKeys(recentsRaw),
            offlineTripPacksCount: packs.length,
            approxBytes,
        };
    } catch {
        return { overlandRoutesCount: 0, coordCacheEntries: 0, recentSearchesCount: 0, offlineTripPacksCount: 0, approxBytes: 0 };
    }
};

export const clearUserMapCaches = (userId: string): void => {
    try {
        if (typeof localStorage === 'undefined') return;
        localStorage.removeItem(coordKeyFor(userId));
        localStorage.removeItem(recentsKeyFor(userId));
        localStorage.removeItem(OVERLAND_ROUTES_KEY);
    } catch {
        // storage unavailable
    }
};

export const offlineCapabilitiesNotice = (): string =>
    'Offline: previously saved trip packs and cached routes stay readable; uncached online map tiles, live geocoding, and rain radar require a connection.';

export const fetchLocalMapLibrary = async (): Promise<LocalMapLibraryReport | null> => {
    if (!dataService.isDatabaseMode()) return null;
    try {
        const token = typeof localStorage !== 'undefined' ? localStorage.getItem('wandergrid_session_token') : null;
        if (!token) return null;
        const res = await fetch('/api/map/library', {
            headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return null;
        return (await res.json()) as LocalMapLibraryReport;
    } catch {
        return null;
    }
};
