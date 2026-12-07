// RainViewer API Service for Live Global Rain/Precipitation Radar Layer (MAP-08)

export interface RainRadarMetadata {
    tileUrl: string;
    timestamp: number;
    formattedTime: string;
    relativeTime: string;
    colorScheme: number;
}

export interface RainRadarFetchResult {
    metadata: RainRadarMetadata | null;
    stale: boolean;
    unavailable: boolean;
}

interface RainViewerRadarFrame {
    time: number;
    path: string;
}

interface RainViewerResponse {
    version: string;
    generated: number;
    host: string;
    radar: {
        past?: RainViewerRadarFrame[];
        nowcast?: RainViewerRadarFrame[];
    };
}

interface RainViewerFrameCache {
    host: string;
    basePath: string;
    time: number;
}

let cachedFrame: RainViewerFrameCache | null = null;
let lastFetchTime = 0;
const CACHE_TTL_MS = 3 * 60 * 1000; // 3 minutes cache
export const RAIN_RADAR_REFRESH_MS = 10 * 60 * 1000; // 10 minutes permitted refresh cadence

export function __resetRainViewerCacheForTest() {
    cachedFrame = null;
    lastFetchTime = 0;
}

function buildTilePattern(host: string, basePath: string, colorScheme: number, smooth: number, snow: number): string {
    if (basePath.includes('{z}')) {
        return `${host}${basePath}`;
    }
    // RainViewer URL pattern: {host}{path}/256/{z}/{x}/{y}/{colorScheme}/{smooth}_{snow}.png
    return `${host}${basePath}/256/{z}/{x}/{y}/${colorScheme}/${smooth}_${snow}.png`;
}

function formatMetadata(frame: RainViewerFrameCache, colorScheme: number, smooth: number, snow: number): RainRadarMetadata {
    const now = Date.now();
    const frameDate = new Date(frame.time * 1000);
    const minutesAgo = Math.max(0, Math.round((now - frameDate.getTime()) / 60000));
    const hh = String(frameDate.getHours()).padStart(2, '0');
    const mm = String(frameDate.getMinutes()).padStart(2, '0');

    return {
        tileUrl: buildTilePattern(frame.host, frame.basePath, colorScheme, smooth, snow),
        timestamp: frame.time,
        formattedTime: `${hh}:${mm}`,
        relativeTime: minutesAgo === 0 ? 'Just now' : `${minutesAgo}m ago`,
        colorScheme,
    };
}

export async function fetchRainRadarStatus(
    colorScheme: number = 2,
    options?: { signal?: AbortSignal; force?: boolean; smooth?: number; snow?: number }
): Promise<RainRadarFetchResult> {
    const smooth = options?.smooth ?? 1;
    const snow = options?.snow ?? 1;
    const now = Date.now();

    if (!options?.force && cachedFrame && (now - lastFetchTime) < CACHE_TTL_MS) {
        return { metadata: formatMetadata(cachedFrame, colorScheme, smooth, snow), stale: false, unavailable: false };
    }

    if (options?.signal?.aborted) {
        return {
            metadata: cachedFrame ? formatMetadata(cachedFrame, colorScheme, smooth, snow) : null,
            stale: Boolean(cachedFrame),
            unavailable: !cachedFrame,
        };
    }

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);
    const onExternalAbort = () => controller.abort();
    options?.signal?.addEventListener('abort', onExternalAbort, { once: true });

    try {
        const res = await fetch('https://api.rainviewer.com/public/weather-maps.json', {
            signal: controller.signal,
        });
        clearTimeout(timeoutId);

        if (!res.ok) throw new Error(`RainViewer API returned ${res.status}`);

        const data: RainViewerResponse = await res.json();
        const host = data.host || 'https://tilecache.rainviewer.com';
        const pastFrames = data.radar?.past || [];

        if (pastFrames.length > 0) {
            const latest = pastFrames[pastFrames.length - 1];
            cachedFrame = {
                host,
                basePath: latest.path,
                time: latest.time,
            };
            lastFetchTime = now;
            return { metadata: formatMetadata(cachedFrame, colorScheme, smooth, snow), stale: false, unavailable: false };
        }
    } catch (err) {
        if (!options?.signal?.aborted) {
            console.warn('RainViewer fetch error or timeout:', err);
        }
    } finally {
        clearTimeout(timeoutId);
        options?.signal?.removeEventListener('abort', onExternalAbort);
    }

    if (cachedFrame) {
        return { metadata: formatMetadata(cachedFrame, colorScheme, smooth, snow), stale: true, unavailable: false };
    }

    return { metadata: null, stale: false, unavailable: true };
}

export async function getLatestRainRadarMetadata(
    colorScheme: number = 2,
    smooth: number = 1,
    snow: number = 1,
    options?: { signal?: AbortSignal; force?: boolean }
): Promise<RainRadarMetadata | null> {
    const res = await fetchRainRadarStatus(colorScheme, { ...options, smooth, snow });
    return res.metadata;
}

export async function getLatestRainRadarTileUrl(colorScheme: number = 2): Promise<string | null> {
    const meta = await getLatestRainRadarMetadata(colorScheme);
    return meta ? meta.tileUrl : null;
}
