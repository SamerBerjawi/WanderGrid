import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    idbClear,
    idbDelete,
    idbGet,
    idbGetAll,
    idbPut,
    idbPutBatch,
    isIdbAvailable,
    isIdbKey,
    resetIdbConnection,
} from '../../services/idbStore';
import { clearMemoryCache, dataService, hydrateLocalStore } from '../../services/mockDb';

function createMockIndexedDB() {
    const stores = new Map<string, Map<string, unknown>>();

    const makeReq = <T,>(run: () => T) => {
        const req: any = { result: undefined, error: null, onsuccess: null, onerror: null };
        queueMicrotask(() => {
            try {
                req.result = run();
                req.onsuccess?.({ target: req });
            } catch (err) {
                req.error = err;
                req.onerror?.({ target: req });
            }
        });
        return req;
    };

    const mockDb = {
        objectStoreNames: {
            contains: (name: string) => stores.has(name),
        },
        createObjectStore: (name: string) => {
            if (!stores.has(name)) stores.set(name, new Map());
            return {};
        },
        transaction: (storeName: string) => {
            const data = stores.get(storeName)!;
            const tx: any = { oncomplete: null, onerror: null, onabort: null };
            let pending = 0;
            let scheduled = false;
            const maybeComplete = () => {
                if (pending === 0 && !scheduled) {
                    scheduled = true;
                    queueMicrotask(() => tx.oncomplete?.({ target: tx }));
                }
            };
            const track = <T,>(run: () => T) => {
                pending++;
                const req: any = { result: undefined, error: null, onsuccess: null, onerror: null };
                queueMicrotask(() => {
                    try {
                        req.result = run();
                        req.onsuccess?.({ target: req });
                    } catch (err) {
                        req.error = err;
                        req.onerror?.({ target: req });
                    } finally {
                        pending--;
                        maybeComplete();
                    }
                });
                return req;
            };
            tx.objectStore = () => ({
                get: (k: string) => track(() => data.get(k)),
                getAllKeys: () => track(() => Array.from(data.keys())),
                getAll: () => track(() => Array.from(data.values())),
                put: (v: unknown, k: string) => track(() => { data.set(k, v); return k; }),
                delete: (k: string) => track(() => { data.delete(k); }),
                clear: () => track(() => { data.clear(); }),
            });
            queueMicrotask(maybeComplete);
            return tx;
        },
        close: () => {},
        onclose: null as any,
        onversionchange: null as any,
    };

    const factory = {
        open: () => {
            const req: any = {
                result: mockDb,
                onupgradeneeded: null,
                onsuccess: null,
                onerror: null,
                onblocked: null,
            };
            queueMicrotask(() => {
                if (!stores.has('collections')) {
                    req.onupgradeneeded?.({ target: req });
                }
                req.onsuccess?.({ target: req });
            });
            return req;
        },
    };

    return { factory, stores };
}

afterEach(() => {
    clearMemoryCache();
    resetIdbConnection();
    localStorage.clear();
    vi.unstubAllGlobals();
});

describe('idbStore', () => {
    it('degrades gracefully when indexedDB is unavailable', async () => {
        vi.stubGlobal('indexedDB', undefined);
        expect(isIdbAvailable()).toBe(false);
        expect(await idbPut('wandergrid_trips', [])).toBe(false);
        expect(await idbGet('wandergrid_trips')).toBeUndefined();
        expect(await idbGetAll()).toEqual({});
        expect(await idbDelete('wandergrid_trips')).toBe(false);
        expect(await idbClear()).toBe(false);
    });

    it('identifies primary collection keys and leaves session keys in localStorage', () => {
        expect(isIdbKey('wandergrid_trips')).toBe(true);
        expect(isIdbKey('wandergrid_activities')).toBe(true);
        expect(isIdbKey('wandergrid_geo_cache_v2')).toBe(true);
        expect(isIdbKey('wandergrid_session_user')).toBe(false);
        expect(isIdbKey('wandergrid_session_token')).toBe(false);
        expect(isIdbKey('wandergrid_theme_preference')).toBe(false);
    });

    it('supports put, get, putBatch, getAll, delete, and clear', async () => {
        const { factory } = createMockIndexedDB();
        vi.stubGlobal('indexedDB', factory);
        expect(isIdbAvailable()).toBe(true);

        expect(await idbPut('wandergrid_trips', [{ id: 't1' }])).toBe(true);
        expect(await idbGet('wandergrid_trips')).toEqual([{ id: 't1' }]);

        expect(await idbPutBatch([
            ['wandergrid_flights', [{ id: 'f1' }]],
            ['wandergrid_activities', [{ id: 'a1' }]],
        ])).toBe(true);

        expect(await idbGetAll()).toEqual({
            wandergrid_trips: [{ id: 't1' }],
            wandergrid_flights: [{ id: 'f1' }],
            wandergrid_activities: [{ id: 'a1' }],
        });

        expect(await idbDelete('wandergrid_flights')).toBe(true);
        expect(await idbGet('wandergrid_flights')).toBeUndefined();

        expect(await idbClear()).toBe(true);
        expect(await idbGetAll()).toEqual({});
    });
});

describe('dataService IndexedDB integration', () => {
    it('migrates legacy localStorage collections into IndexedDB and reclaims localStorage', async () => {
        const { factory, stores } = createMockIndexedDB();
        vi.stubGlobal('indexedDB', factory);

        localStorage.setItem('wandergrid_trips', JSON.stringify([{ id: 'legacy-trip', name: 'Lisbon' }]));
        localStorage.setItem('wandergrid_activities', JSON.stringify([{ id: 'act-1', name: 'Morning Run' }]));
        localStorage.setItem('wandergrid_session_user', JSON.stringify({ id: 'u1', email: 'me@example.com' }));

        await hydrateLocalStore();

        const persisted = stores.get('collections')!;
        expect(persisted.get('wandergrid_trips')).toEqual([{ id: 'legacy-trip', name: 'Lisbon' }]);
        expect(persisted.get('wandergrid_activities')).toEqual([{ id: 'act-1', name: 'Morning Run' }]);

        // Legacy heavy keys removed from localStorage; session user kept
        expect(localStorage.getItem('wandergrid_trips')).toBeNull();
        expect(localStorage.getItem('wandergrid_activities')).toBeNull();
        expect(localStorage.getItem('wandergrid_session_user')).not.toBeNull();
    });

    it('restores large backups including activities into IndexedDB and clears them on wipe', async () => {
        const { factory, stores } = createMockIndexedDB();
        vi.stubGlobal('indexedDB', factory);
        const client = dataService as unknown as { _useApi: boolean };
        const prevMode = client._useApi;
        client._useApi = false;

        try {
            const backup = JSON.stringify({
                version: '3.7',
                users: [{ id: 'u1', email: 'berjawi@gmail.com', role: 'Admin' }],
                trips: [{ id: 't1', name: 'Japan', startDate: '2026-11-08', endDate: '2026-11-20', status: 'Planning' }],
                flights: [{ id: 'f1', origin: 'BRU', destination: 'HND', mode: 'Flight' }],
                activities: Array.from({ length: 200 }, (_, i) => ({ id: `a-${i}`, name: `Run ${i}` })),
            });

            await dataService.importFullState(backup);

            const persisted = stores.get('collections')!;
            expect((persisted.get('wandergrid_trips') as any[])).toHaveLength(1);
            expect((persisted.get('wandergrid_activities') as any[])).toHaveLength(200);
            expect(localStorage.getItem('wandergrid_activities')).toBeNull();

            await dataService.wipeDatabase();
            expect(stores.get('collections')!.size).toBe(0);
        } finally {
            client._useApi = prevMode;
        }
    });
});
