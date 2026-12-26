export interface AircraftTailPhoto {
    thumbnailUrl: string;
    largeUrl: string;
    photographer: string;
    link: string;
}

const memoryCache = new Map<string, AircraftTailPhoto | null>();
const inflight = new Map<string, Promise<AircraftTailPhoto | null>>();

const CLEAN_REG_RE = /^[A-Z0-9-]{2,12}$/;

/**
 * Lazily fetches a real aircraft photo for a tail registration via the backend's
 * cached Planespotters.net proxy (`/api/proxy/aircraft-photo`).
 * Always resolves to `null` on offline, timeout, or missing photo so UI degrades cleanly.
 */
export async function fetchAircraftTailPhoto(registration?: string | null): Promise<AircraftTailPhoto | null> {
    const reg = (registration || '').trim().toUpperCase();
    if (!CLEAN_REG_RE.test(reg)) return null;
    if (memoryCache.has(reg)) return memoryCache.get(reg) ?? null;

    const pending = inflight.get(reg);
    if (pending) return pending;

    const promise = (async () => {
        try {
            const res = await fetch(`/api/proxy/aircraft-photo?reg=${encodeURIComponent(reg)}`, {
                headers: { Accept: 'application/json' },
            });
            if (!res.ok) {
                memoryCache.set(reg, null);
                return null;
            }
            const data = await res.json();
            const photo: AircraftTailPhoto | null =
                data?.ok && data?.photo?.thumbnailUrl
                    ? {
                        thumbnailUrl: String(data.photo.thumbnailUrl),
                        largeUrl: String(data.photo.largeUrl || data.photo.thumbnailUrl),
                        photographer: String(data.photo.photographer || 'Planespotters.net'),
                        link: String(data.photo.link || `https://www.planespotters.net/search?q=${encodeURIComponent(reg)}`),
                    }
                    : null;
            memoryCache.set(reg, photo);
            return photo;
        } catch {
            memoryCache.set(reg, null);
            return null;
        } finally {
            inflight.delete(reg);
        }
    })();

    inflight.set(reg, promise);
    return promise;
}
