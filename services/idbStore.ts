/**
 * Native IndexedDB collection store for WanderGrid local-mode persistence.
 *
 * Replaces the ~5-10 MB localStorage ceiling for primary data collections and geo caches
 * while keeping tiny synchronous boot keys (session user/token, theme preference) in localStorage.
 * Every operation degrades gracefully (resolving false / {}) when IndexedDB is unavailable
 * (jsdom tests, restricted private browsing modes, blocked upgrades).
 */

export const LOCAL_DB_NAME = 'wandergrid_local_db_v1';
export const LOCAL_STORE_NAME = 'collections';

export const IDB_COLLECTION_KEYS = new Set<string>([
    'wandergrid_trips',
    'wandergrid_flights',
    'wandergrid_visited',
    'wandergrid_activities',
    'wandergrid_events',
    'wandergrid_leave',
    'wandergrid_entitlements',
    'wandergrid_configs',
    'wandergrid_users',
    'wandergrid_settings',
    'wandergrid_geo_cache_v2',
]);

export const isIdbKey = (key: string): boolean => IDB_COLLECTION_KEYS.has(key);

export const isIdbAvailable = (): boolean => typeof indexedDB !== 'undefined';

let dbPromise: Promise<IDBDatabase | null> | null = null;
let openedDb: IDBDatabase | null = null;

function openDb(): Promise<IDBDatabase | null> {
    if (!isIdbAvailable()) return Promise.resolve(null);
    if (!dbPromise) {
        dbPromise = new Promise<IDBDatabase | null>(resolve => {
            try {
                const req = indexedDB.open(LOCAL_DB_NAME, 1);
                req.onupgradeneeded = () => {
                    const db = req.result;
                    if (!db.objectStoreNames.contains(LOCAL_STORE_NAME)) {
                        db.createObjectStore(LOCAL_STORE_NAME);
                    }
                };
                req.onsuccess = () => {
                    openedDb = req.result;
                    openedDb.onclose = () => {
                        openedDb = null;
                        dbPromise = null;
                    };
                    openedDb.onversionchange = () => {
                        try { openedDb?.close(); } catch { /* ignore */ }
                        openedDb = null;
                        dbPromise = null;
                    };
                    resolve(openedDb);
                };
                req.onerror = () => {
                    dbPromise = null;
                    resolve(null);
                };
                req.onblocked = () => {
                    dbPromise = null;
                    resolve(null);
                };
            } catch {
                dbPromise = null;
                resolve(null);
            }
        });
    }
    return dbPromise;
}

export async function idbGetAll(): Promise<Record<string, unknown>> {
    const db = await openDb();
    if (!db) return {};
    return new Promise<Record<string, unknown>>(resolve => {
        try {
            const tx = db.transaction(LOCAL_STORE_NAME, 'readonly');
            const store = tx.objectStore(LOCAL_STORE_NAME);
            const keysReq = store.getAllKeys();
            const valsReq = store.getAll();
            tx.oncomplete = () => {
                const out: Record<string, unknown> = {};
                const keys = keysReq.result || [];
                const vals = valsReq.result || [];
                for (let i = 0; i < keys.length; i++) {
                    if (typeof keys[i] === 'string') {
                        out[keys[i] as string] = vals[i];
                    }
                }
                resolve(out);
            };
            tx.onerror = () => resolve({});
            tx.onabort = () => resolve({});
        } catch {
            resolve({});
        }
    });
}

export async function idbGet<T = unknown>(key: string): Promise<T | undefined> {
    const db = await openDb();
    if (!db) return undefined;
    return new Promise<T | undefined>(resolve => {
        try {
            const tx = db.transaction(LOCAL_STORE_NAME, 'readonly');
            const req = tx.objectStore(LOCAL_STORE_NAME).get(key);
            req.onsuccess = () => resolve(req.result as T | undefined);
            req.onerror = () => resolve(undefined);
            tx.onabort = () => resolve(undefined);
        } catch {
            resolve(undefined);
        }
    });
}

export async function idbPut(key: string, value: unknown): Promise<boolean> {
    return idbPutBatch([[key, value]]);
}

export async function idbPutBatch(entries: Array<[string, unknown]>): Promise<boolean> {
    if (entries.length === 0) return true;
    const db = await openDb();
    if (!db) return false;
    return new Promise<boolean>(resolve => {
        try {
            const tx = db.transaction(LOCAL_STORE_NAME, 'readwrite');
            const store = tx.objectStore(LOCAL_STORE_NAME);
            for (const [key, value] of entries) {
                store.put(value, key);
            }
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
        } catch {
            resolve(false);
        }
    });
}

export async function idbDelete(key: string): Promise<boolean> {
    const db = await openDb();
    if (!db) return false;
    return new Promise<boolean>(resolve => {
        try {
            const tx = db.transaction(LOCAL_STORE_NAME, 'readwrite');
            tx.objectStore(LOCAL_STORE_NAME).delete(key);
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
        } catch {
            resolve(false);
        }
    });
}

export async function idbClear(): Promise<boolean> {
    const db = await openDb();
    if (!db) return false;
    return new Promise<boolean>(resolve => {
        try {
            const tx = db.transaction(LOCAL_STORE_NAME, 'readwrite');
            tx.objectStore(LOCAL_STORE_NAME).clear();
            tx.oncomplete = () => resolve(true);
            tx.onerror = () => resolve(false);
            tx.onabort = () => resolve(false);
        } catch {
            resolve(false);
        }
    });
}

export function resetIdbConnection(): void {
    try { openedDb?.close(); } catch { /* ignore */ }
    openedDb = null;
    dbPromise = null;
}
