// Ticket files kept on the device with an offline trip (WG-30, C-06, WG-15): the trip's files the member added,
// copied into a Cache Storage cache of their own (one per account), so boarding passes and booking PDFs open with no
// connection. Removed with the trip's offline copy and on sign-out, like the bundles.
import { attachments, type Attachment } from './attachments';

/** Files larger than this together are left on the server (a phone's storage is shared with the map tiles). */
export const OFFLINE_FILES_CAP = 60 * 1024 * 1024;
const OFFLINE_TYPES = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/vnd.apple.pkpass']);

const cacheName = (memberId: string) => `wandergrid-files:server:${encodeURIComponent(memberId)}`;
const fileKey = (id: string) => `/offline-files/${encodeURIComponent(id)}`;
const indexKey = (tripId: string) => `/offline-files/trip/${encodeURIComponent(tripId)}`;
const usable = () => typeof caches !== 'undefined';

export interface OfflineFilesResult { kept: number; skipped: number; failed: boolean }

/** Copies the trip's ticket files (PDFs, images, Wallet passes) to the device, replacing the earlier copy. */
export async function keepTripFiles(memberId: string, tripId: string): Promise<OfflineFilesResult> {
    if (!usable() || !memberId) return { kept: 0, skipped: 0, failed: false };
    const st = await attachments.status();
    if (!st.configured) return { kept: 0, skipped: 0, failed: false };
    const all = await attachments.list('trip', tripId);
    const cache = await caches.open(cacheName(memberId));
    const previous = await readIndex(cache, tripId);
    const chosen: Attachment[] = [];
    let total = 0; let skipped = 0;
    for (const a of all) {
        if (!OFFLINE_TYPES.has(a.mediaType) || total + a.bytes > OFFLINE_FILES_CAP) { skipped++; continue; }
        total += a.bytes;
        chosen.push(a);
    }
    const kept: Attachment[] = [];
    let failed = false;
    for (const a of chosen) {
        try {
            if (!(await cache.match(fileKey(a.id)))) {
                const blob = await attachments.blob(a.id);
                await cache.put(fileKey(a.id), new Response(blob, { headers: { 'Content-Type': a.mediaType } }));
            }
            kept.push(a);
        } catch { failed = true; }
    }
    await cache.put(indexKey(tripId), new Response(JSON.stringify(kept), { headers: { 'Content-Type': 'application/json' } }));
    const keep = new Set(kept.map(a => a.id));
    for (const a of previous) if (!keep.has(a.id)) await cache.delete(fileKey(a.id));
    // Warm the PDF.js worker into the service worker's app-assets cache so offline PDF viewing works even on first open.
    if (kept.some(a => a.mediaType === 'application/pdf')) {
        void import('pdfjs-dist/build/pdf.worker.min.mjs?url')
            .then(m => fetch(m.default))
            .then(r => r.arrayBuffer())
            .catch(() => undefined);
    }
    return { kept: kept.length, skipped, failed };
}

async function readIndex(cache: Cache, tripId: string): Promise<Attachment[]> {
    const res = await cache.match(indexKey(tripId));
    if (!res) return [];
    try { const list = await res.json(); return Array.isArray(list) ? list : []; } catch { return []; }
}

/** The ticket files kept on this device for a trip. */
export async function offlineTripFiles(memberId: string, tripId: string): Promise<Attachment[]> {
    if (!usable() || !memberId) return [];
    return readIndex(await caches.open(cacheName(memberId)), tripId);
}

/** A kept file's bytes, or null when it is not on this device. */
export async function offlineFileBlob(memberId: string, id: string): Promise<Blob | null> {
    if (!usable() || !memberId) return null;
    const res = await (await caches.open(cacheName(memberId))).match(fileKey(id));
    return res ? res.blob() : null;
}

/** Removes a trip's files from the device (its offline copy was removed). */
export async function dropTripFiles(memberId: string, tripId: string): Promise<void> {
    if (!usable() || !memberId) return;
    const cache = await caches.open(cacheName(memberId));
    for (const a of await readIndex(cache, tripId)) await cache.delete(fileKey(a.id));
    await cache.delete(indexKey(tripId));
}

/** Removes every file this account kept on the device (sign-out). */
export async function purgeOfflineFiles(memberId: string): Promise<void> {
    if (!usable() || !memberId) return;
    await caches.delete(cacheName(memberId));
}
