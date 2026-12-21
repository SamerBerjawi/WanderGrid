import { dataService } from './mockDb';
import type { Trip } from '../types';
import {
    PACK_VERSION, boxOf, inBox, linkedPlaceIds, migratePack, packChanged, packChecksum, packIntact, packTrip, tilesFor, tileUrl,
    type OfflinePlace, type PackCoverage, type PackMeta, type PackSnapshot,
} from '../utils/offlinePack';
import { dropTripFiles, keepTripFiles, purgeOfflineFiles } from './offlineFiles';
import type { VisitRecord } from '../backend_files/places/visitCore.mjs';

/**
 * Offline trip packs (WG-15: versioned bundles): a trip kept on this device so it can be read with no connection,
 * with its saved places, the member's visit answers and the map tiles of the area fetched ahead.
 *
 * - Storage: one localStorage record per trip and account, written in a single `setItem`, so a refresh either
 *   replaces the whole good copy or leaves it as it was (a failed or interrupted save never destroys it). Bundles
 *   are small JSON (tens of KB); IndexedDB is kept for when ticket files are stored (attachment contract C-06).
 * - Format 3 (`PACK_VERSION`) adds places, answers, map coverage and a checksum; format 2 copies are migrated on
 *   first read. A copy whose checksum does not match is listed as damaged and never used.
 * - The trip is refreshed whenever it changes while you are online (`syncPacks`).
 * - The map tiles are simply requested. In the installed app the service worker keeps what comes from
 *   tiles.openfreemap.org (vite.config.ts, the `openfreemap-tiles` cache); `checkReadiness` looks them up there.
 * - Copies belong to one account in one workspace and are removed when that account signs out (`purgeOffline`).
 */

const IDB_NAME = 'wandergrid_offline_packs_v1';
const IDB_STORE = 'packs';

const hasIdb = () => typeof indexedDB !== 'undefined';

// In-memory write-through cache hydrated from IndexedDB (when available) so synchronous callers keep working
// while real browsers store offline trip bundles in IndexedDB instead of the ~5 MB localStorage cap.
const memoryPacks = new Map<string, PackSnapshot>();
const memoryBytes = new Map<string, number>();
let idbPromise: Promise<IDBDatabase | null> | null = null;
let hydrateStarted = false;

const openIdb = (): Promise<IDBDatabase | null> => {
    if (!hasIdb()) return Promise.resolve(null);
    if (!idbPromise) {
        idbPromise = new Promise<IDBDatabase | null>(resolve => {
            try {
                const req = indexedDB.open(IDB_NAME, 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains(IDB_STORE)) {
                        db.createObjectStore(IDB_STORE);
                    }
                };
                req.onsuccess = () => resolve(req.result);
                req.onerror = () => resolve(null);
                req.onblocked = () => resolve(null);
            } catch {
                resolve(null);
            }
        });
    }
    return idbPromise;
};

const idbPut = (key: string, snap: PackSnapshot): Promise<boolean> =>
    openIdb().then(db => {
        if (!db) return false;
        return new Promise<boolean>(resolve => {
            try {
                const tx = db.transaction(IDB_STORE, 'readwrite');
                tx.objectStore(IDB_STORE).put(snap, key);
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
                tx.onabort = () => resolve(false);
            } catch {
                resolve(false);
            }
        });
    });

const idbDelete = (key: string): Promise<boolean> =>
    openIdb().then(db => {
        if (!db) return false;
        return new Promise<boolean>(resolve => {
            try {
                const tx = db.transaction(IDB_STORE, 'readwrite');
                tx.objectStore(IDB_STORE).delete(key);
                tx.oncomplete = () => resolve(true);
                tx.onerror = () => resolve(false);
            } catch {
                resolve(false);
            }
        });
    });

const idbLoadAll = (): Promise<Array<[string, PackSnapshot]>> =>
    openIdb().then(db => {
        if (!db) return [];
        return new Promise<Array<[string, PackSnapshot]>>(resolve => {
            try {
                const tx = db.transaction(IDB_STORE, 'readonly');
                const storeObj = tx.objectStore(IDB_STORE);
                const keysReq = storeObj.getAllKeys();
                const valsReq = storeObj.getAll();
                tx.oncomplete = () => {
                    const out: Array<[string, PackSnapshot]> = [];
                    const keys = keysReq.result || [];
                    const vals = valsReq.result || [];
                    for (let i = 0; i < keys.length; i++) {
                        if (typeof keys[i] === 'string' && vals[i]) {
                            out.push([keys[i] as string, vals[i] as PackSnapshot]);
                        }
                    }
                    resolve(out);
                };
                tx.onerror = () => resolve([]);
            } catch {
                resolve([]);
            }
        });
    });

/** Hydrates memory from IndexedDB and migrates any legacy localStorage v2/v3 offline packs into IndexedDB. */
export const hydrateOfflinePacks = async (): Promise<void> => {
    if (!hasIdb()) return;
    let changed = false;
    const rows = await idbLoadAll();
    for (const [key, snap] of rows) {
        if (!memoryPacks.has(key)) {
            memoryPacks.set(key, snap);
            try { memoryBytes.set(key, JSON.stringify(snap).length * 2); } catch { /* ignore */ }
            changed = true;
        }
    }
    if (typeof localStorage !== 'undefined') {
        const legacyEntries: Array<{ lsKey: string; idbKey: string; snap: PackSnapshot }> = [];
        for (let i = 0; i < localStorage.length; i++) {
            const lsKey = localStorage.key(i);
            if (!lsKey || !/^wandergrid_offline_v[23]:(server|local):/.test(lsKey)) continue;
            const parsed = parse(localStorage.getItem(lsKey));
            if (!parsed || !parsed.trip?.id) continue;
            const snap = lsKey.startsWith('wandergrid_offline_v2:') ? migratePack(parsed) : parsed;
            const idbKey = lsKey.replace(/^wandergrid_offline_v[23]:/, 'wandergrid_offline_v3:');
            legacyEntries.push({ lsKey, idbKey, snap });
        }
        for (const entry of legacyEntries) {
            if (!memoryPacks.has(entry.idbKey)) {
                memoryPacks.set(entry.idbKey, entry.snap);
                try { memoryBytes.set(entry.idbKey, JSON.stringify(entry.snap).length * 2); } catch { /* ignore */ }
                changed = true;
            }
            const ok = await idbPut(entry.idbKey, entry.snap);
            if (ok) {
                try { localStorage.removeItem(entry.lsKey); } catch { /* ignore */ }
            }
        }
    }
    if (changed && typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent(PACKS_CHANGED));
    }
};

const ensureHydrated = () => {
    if (hydrateStarted || !hasIdb()) return;
    hydrateStarted = true;
    void hydrateOfflinePacks().catch(() => undefined);
};

const workspace = () => (dataService.isDatabaseMode() ? 'server' : 'local');
// localStorage already isolates origins. Local demo data and the server are separate workspaces.
const packPrefix = (memberId: string) => `wandergrid_offline_v3:${workspace()}:${encodeURIComponent(memberId)}:`;
const legacyPrefix = (memberId: string) => `wandergrid_offline_v2:${workspace()}:${encodeURIComponent(memberId)}:`;

function isPackMember(memberId: string): boolean {
    try {
        return Boolean(memberId) && JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.id === memberId;
    } catch { return false; }
}

export const PACKS_CHANGED = 'wandergrid_offline_packs_changed';

const TILEJSON = 'https://tiles.openfreemap.org/planet';
const STYLES = ['liberty', 'dark', 'positron'].map(n => `https://tiles.openfreemap.org/styles/${n}`);
const TILE_CACHE = 'openfreemap-tiles';
const TILE_CAP = 300;
const MIN_ZOOM = 3;
const MAX_ZOOM = 12;
const CONCURRENCY = 6;

const parse = (raw: string | null): PackSnapshot | null => {
    try { return raw ? JSON.parse(raw) : null; } catch { return null; }
};

/** The stored record, read from memory/IndexedDB or migrated from localStorage; `null` when absent. */
const readRecord = (memberId: string, tripId: string): PackSnapshot | null => {
    ensureHydrated();
    const key = packPrefix(memberId) + tripId;
    const fromMem = memoryPacks.get(key);
    if (fromMem) return fromMem?.tripId === tripId && fromMem.trip?.id === tripId ? fromMem : null;
    const value = parse(localStorage.getItem(key));
    if (value) return value?.tripId === tripId && value.trip?.id === tripId ? value : null;
    const old = parse(localStorage.getItem(legacyPrefix(memberId) + tripId));
    if (!old || old.tripId !== tripId || old.trip?.id !== tripId) return null;
    const next = migratePack(old);
    if (hasIdb()) {
        memoryPacks.set(key, next);
        try { memoryBytes.set(key, JSON.stringify(next).length * 2); } catch { /* ignore */ }
        void idbPut(key, next).then(ok => {
            if (ok) {
                try { localStorage.removeItem(legacyPrefix(memberId) + tripId); } catch { /* ignore */ }
            }
        });
    } else {
        try {
            localStorage.setItem(key, JSON.stringify(next));
            localStorage.removeItem(legacyPrefix(memberId) + tripId);
        } catch { /* no room: read the migrated copy from memory, the old one stays */ }
    }
    return next;
};

export const getPack = (memberId: string, tripId: string): PackSnapshot | null => {
    if (!isPackMember(memberId)) return null;
    const pack = readRecord(memberId, tripId);
    return pack && packIntact(pack) ? pack : null;
};

const metaOf = (p: PackSnapshot, rawBytes?: number): PackMeta => {
    const { trip: _trip, placesKept: _places, visits: _visits, checksum: _checksum, ...meta } = p;
    return { ...meta, bytes: rawBytes ?? meta.bytes, ...(packIntact(p) ? {} : { damaged: true }) };
};

/** Each saved trip is one atomic record. Damaged copies are listed (to update or remove) but never opened. */
export const listPacks = (memberId: string): PackMeta[] => {
    if (!isPackMember(memberId)) return [];
    ensureHydrated();
    const prefix3 = packPrefix(memberId);
    const ids = new Set<string>();
    for (const key of memoryPacks.keys()) {
        if (key.startsWith(prefix3)) ids.add(key.slice(prefix3.length));
    }
    for (const prefix of [prefix3, legacyPrefix(memberId)]) {
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key?.startsWith(prefix)) ids.add(key.slice(prefix.length));
        }
    }
    const packs: PackMeta[] = [];
    for (const id of ids) {
        const pack = readRecord(memberId, id);
        if (!pack) continue;
        const key = prefix3 + id;
        const rawBytes = memoryBytes.get(key) ?? (localStorage.getItem(key)?.length ?? 0) * 2;
        packs.push(metaOf(pack, rawBytes || undefined));
    }
    return packs.sort((a, b) => b.savedAt - a.savedAt);
};

type Extras = Pick<PackSnapshot, 'placesKept' | 'visits' | 'coverage' | 'failures'>;

/** Writes the whole bundle in one step (IndexedDB when available, else localStorage). */
const store = (memberId: string, trip: Trip, tiles: number, extras: Extras, savedAt = Date.now()): PackMeta => {
    if (!isPackMember(memberId)) throw new Error('Sign in again to save this trip.');
    const body = { trip: packTrip(trip), placesKept: extras.placesKept || [], visits: extras.visits || [] };
    const snap: PackSnapshot = {
        tripId: trip.id, name: trip.name, startDate: trip.startDate, endDate: trip.endDate || trip.startDate, savedAt, tiles,
        version: PACK_VERSION, failures: extras.failures || [], coverage: extras.coverage ?? null, places: body.placesKept.length,
        ...body, checksum: packChecksum(body),
    };
    const key = packPrefix(memberId) + trip.id;
    const raw = JSON.stringify(snap);
    const bytes = raw.length * 2;
    if (hasIdb()) {
        memoryPacks.set(key, snap);
        memoryBytes.set(key, bytes);
        void idbPut(key, snap).then(ok => {
            if (ok) {
                try {
                    localStorage.removeItem(key);
                    localStorage.removeItem(legacyPrefix(memberId) + trip.id);
                } catch { /* ignore */ }
            }
        });
    } else {
        try {
            localStorage.setItem(key, raw);
        } catch {
            throw new Error("There isn't room on this device to keep a copy. Remove another saved trip and try again.");
        }
        localStorage.removeItem(legacyPrefix(memberId) + trip.id);
    }
    window.dispatchEvent(new CustomEvent(PACKS_CHANGED));
    return metaOf(snap, bytes);
};

const extrasOf = (p: PackSnapshot | null): Extras => ({ placesKept: p?.placesKept, visits: p?.visits, coverage: p?.coverage, failures: p?.failures });

/** The trip's places (linked from its items) and the member's saved places in its area, and the member's answers. */
const gatherExtras = async (trip: Trip): Promise<{ placesKept?: OfflinePlace[]; visits?: VisitRecord[]; failures: string[] }> => {
    const failures: string[] = [];
    const { places } = await import('./places');
    let placesKept: OfflinePlace[] | undefined;
    let visits: VisitRecord[] | undefined;
    try {
        const box = boxOf(trip, 0.2);
        const linked = linkedPlaceIds(trip);
        const saved = await places.saved();
        const savedIds = new Map(saved.map(s => [s.placeId, s]));
        const ids = [...new Set([...linked, ...savedIds.keys()])];
        const found = ids.length ? await places.list(ids) : [];
        placesKept = found
            .filter(p => !p.mergedInto && (linked.includes(p.id) || (box && inBox(box, p.lat, p.lon))))
            .map(p => ({ id: p.id, name: p.name, lat: p.lat, lon: p.lon, category: p.category, locality: p.locality,
                saved: savedIds.has(p.id) || undefined, note: savedIds.get(p.id)?.note || undefined }));
    } catch { failures.push('places'); }
    try { visits = (await places.visits()).filter(v => v.tripId === trip.id); } catch { failures.push('answers'); }
    return { placesKept, visits, failures };
};

/** Requests the tiles (and the basemap styles) for the trip's area, and says what it covered. */
export const warmCoverage = async (trip: Trip, onProgress?: (done: number, total: number) => void): Promise<PackCoverage | null> => {
    const box = boxOf(trip);
    if (!box || typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    let template = '';
    try {
        const controller = new AbortController();
        const timer = window.setTimeout(() => controller.abort(), 8000);
        const res = await fetch(TILEJSON, { signal: controller.signal });
        window.clearTimeout(timer);
        template = (await res.json())?.tiles?.[0] || '';
    } catch { /* no tile address: only the trip is saved */ }
    if (!template) return null;
    await Promise.allSettled(STYLES.map(u => fetch(u)));
    const tiles = tilesFor(box, MIN_ZOOM, MAX_ZOOM, TILE_CAP);
    let done = 0, ok = 0, next = 0;
    const worker = async () => {
        while (next < tiles.length) {
            const tile = tiles[next++];
            try { const res = await fetch(tileUrl(template, tile)); if (res.ok) ok += 1; await res.arrayBuffer(); } catch { /* a missing tile is just a blank square offline */ }
            done += 1;
            onProgress?.(done, tiles.length);
        }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tiles.length) }, worker));
    return { box, minZoom: MIN_ZOOM, maxZoom: tiles.reduce((m, t) => Math.max(m, t.z), MIN_ZOOM), wanted: tiles.length, kept: ok, template };
};

/** Requests the tiles for the trip's area; returns how many came back. */
export const warmTiles = async (trip: Trip, onProgress?: (done: number, total: number) => void): Promise<number> =>
    (await warmCoverage(trip, onProgress))?.kept ?? 0;

let persistAsked = false;
/** Asks the browser to keep this site's storage under pressure (once a session); the answer is shown in the sheet. */
export const askPersistence = () => {
    if (persistAsked || typeof navigator === 'undefined' || !navigator.storage?.persist) return;
    persistAsked = true;
    void navigator.storage.persist().catch(() => false);
};

/**
 * Keeps the trip offline: the trip first (so a copy exists even if the rest fails), then its places and answers, then
 * the map tiles. Each step replaces the whole bundle at once, and only if it is still this save's copy and the
 * same account is signed in.
 */
export const savePack = async (memberId: string, trip: Trip, options: { warm?: boolean; onProgress?: (done: number, total: number) => void } = {}): Promise<PackMeta> => {
    const { warm = true, onProgress } = options;
    const previous = isPackMember(memberId) ? readRecord(memberId, trip.id) : null;
    let meta = store(memberId, trip, previous?.tiles ?? 0, extrasOf(previous));
    askPersistence();
    const same = () => { const current = getPack(memberId, trip.id); return current?.savedAt === meta.savedAt ? current : null; };
    const extra = await gatherExtras(trip).catch(() => ({ placesKept: undefined, visits: undefined, failures: ['places', 'answers'] }));
    // Ticket files go to a cache of this account's own (WG-30); a failure is reported like the others.
    const files = await keepTripFiles(memberId, trip.id).catch(() => ({ failed: true }));
    if (files.failed) extra.failures = [...(extra.failures || []), 'files'];
    let current = same();
    if (current) {
        meta = store(memberId, current.trip, current.tiles, {
            placesKept: extra.placesKept ?? current.placesKept, visits: extra.visits ?? current.visits, coverage: current.coverage, failures: extra.failures,
        }, meta.savedAt);
    }
    if (warm) {
        const coverage = await warmCoverage(trip, onProgress);
        current = same();
        if (current) {
            const failures = (current.failures || []).filter(f => f !== 'map').concat(!coverage || coverage.kept < coverage.wanted ? ['map'] : []);
            meta = store(memberId, current.trip, coverage?.kept ?? current.tiles, { ...extrasOf(current), coverage: coverage ?? current.coverage, failures }, meta.savedAt);
        }
    }
    return meta;
};

/** Fetches the map tiles of a saved copy again (after an interrupted download); the trip itself is unchanged. */
export const resumeTiles = async (memberId: string, tripId: string, onProgress?: (done: number, total: number) => void): Promise<PackMeta | null> => {
    const pack = getPack(memberId, tripId);
    if (!pack) return null;
    const coverage = await warmCoverage(pack.trip, onProgress);
    const current = getPack(memberId, tripId);
    if (!coverage || !current || current.savedAt !== pack.savedAt) return null;
    const failures = (current.failures || []).filter(f => f !== 'map').concat(coverage.kept < coverage.wanted ? ['map'] : []);
    return store(memberId, current.trip, coverage.kept, { ...extrasOf(current), coverage, failures }, current.savedAt);
};

/** Updates a saved copy to the trip as it is now, keeping its places, answers and tiles. */
export const refreshPack = (memberId: string, trip: Trip): void => {
    const current = getPack(memberId, trip.id);
    if (current) store(memberId, trip, current.tiles, extrasOf(current));
};

/** Refreshes every saved copy whose live trip has changed. Returns how many it updated. */
export const syncPacks = (memberId: string, trips: Trip[]): number => {
    let updated = 0;
    for (const trip of trips) {
        const saved = getPack(memberId, trip.id);
        if (!saved || !packChanged(saved.trip, trip)) continue;
        try { refreshPack(memberId, trip); updated += 1; } catch { /* no room: the older copy stays */ }
    }
    return updated;
};

export const removePack = (memberId: string, tripId: string): void => {
    if (!isPackMember(memberId)) return;
    const key = packPrefix(memberId) + tripId;
    memoryPacks.delete(key);
    memoryBytes.delete(key);
    if (hasIdb()) void idbDelete(key);
    localStorage.removeItem(key);
    localStorage.removeItem(legacyPrefix(memberId) + tripId);
    void dropTripFiles(memberId, tripId).catch(() => { /* nothing kept */ });
    window.dispatchEvent(new CustomEvent(PACKS_CHANGED));
};

/**
 * Removes everything this account keeps on the device for offline use (trip bundles of both formats, both
 * workspaces, the Travel mode answers and the ticket files). Called when the member signs out. Map tiles are shared, public data
 * and stay in the service worker's cache.
 */
export const purgeOffline = (memberId: string): number => {
    if (!memberId) return 0;
    const who = `:${encodeURIComponent(memberId)}:`;
    let removed = 0;
    for (const key of Array.from(memoryPacks.keys())) {
        if (key.includes(who)) {
            memoryPacks.delete(key);
            memoryBytes.delete(key);
            if (hasIdb()) void idbDelete(key);
            removed += 1;
        }
    }
    const doomed: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && /^wandergrid_(offline_v[23]|live_visits_v1):(server|local):/.test(key) && key.includes(who)) doomed.push(key);
    }
    doomed.forEach(k => localStorage.removeItem(k));
    void purgeOfflineFiles(memberId).catch(() => { /* no file cache */ });
    if (doomed.length || removed) window.dispatchEvent(new CustomEvent(PACKS_CHANGED));
    return Math.max(doomed.length, removed);
};

export interface Readiness {
    /** The copy reads back whole (checksum matches). */
    intact: boolean;
    /** Map tiles found in the service worker's cache, of those asked for; null when the browser has no Cache API. */
    tilesOnDevice: number | null;
    tilesWanted: number;
    places: number;
    answers: number;
}

/** Offline readiness check: reads the copy back and looks its map tiles up where the installed app keeps them. */
export const checkReadiness = async (memberId: string, tripId: string): Promise<Readiness | null> => {
    if (!isPackMember(memberId)) return null;
    const pack = readRecord(memberId, tripId);
    if (!pack) return null;
    const intact = packIntact(pack);
    const cov = pack.coverage;
    let tilesOnDevice: number | null = null;
    if (cov?.template && typeof caches !== 'undefined') {
        try {
            const cache = await caches.open(TILE_CACHE);
            const tiles = tilesFor(cov.box, cov.minZoom, cov.maxZoom, TILE_CAP);
            const hits = await Promise.all(tiles.map(t => cache.match(tileUrl(cov.template, t)).then(Boolean, () => false)));
            tilesOnDevice = hits.filter(Boolean).length;
        } catch { tilesOnDevice = null; }
    }
    return { intact, tilesOnDevice, tilesWanted: cov?.wanted ?? 0, places: pack.placesKept?.length ?? 0, answers: pack.visits?.length ?? 0 };
};

/** How much the browser lets this site keep, and whether it promised not to clear it under pressure. */
export const storageSummary = async (): Promise<{ usage: number | null; quota: number | null; persisted: boolean | null }> => {
    const s = typeof navigator !== 'undefined' ? navigator.storage : undefined;
    const [estimate, persisted] = await Promise.all([
        s?.estimate ? s.estimate().catch(() => null) : Promise.resolve(null),
        s?.persisted ? s.persisted().catch(() => null) : Promise.resolve(null),
    ]);
    return { usage: estimate?.usage ?? null, quota: estimate?.quota ?? null, persisted };
};
