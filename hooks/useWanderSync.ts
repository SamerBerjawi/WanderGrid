import { useState, useEffect, useCallback, useRef } from 'react';

// In-memory global SWR cache to eliminate redundant duplicate fetches and prevent re-render thrashing
const globalQueryCache = new Map<string, { data: any; expiry: number }>();
const inFlightPromises = new Map<string, Promise<any>>();
const CACHE_TTL_MS = 5000; // 5 seconds default TTL per AGENTS.md Section 5

export interface WanderSyncResult<T> {
    data: T | null;
    loading: boolean;
    error: Error | null;
    refetch: (force?: boolean) => Promise<T>;
    optimisticUpdate: <R = void>(updater: (prev: T) => T, commit: () => Promise<R>) => Promise<R>;
}

export interface WanderSyncOptions {
    ttlMs?: number;
    enabled?: boolean;
    /** API collections this query reads (e.g. ['trips']); it then refetches only when one of them changes. */
    collections?: string[];
}

/**
 * True when a `wandergrid_db_updated` event concerns any of `collections`. Events without a collection list
 * (older dispatchers, manual invalidations) affect everything (PERF-008).
 */
export function affectsCollections(event: Event | undefined, collections: string[]): boolean {
    const changed: string[] | undefined = (event as CustomEvent)?.detail?.collections;
    if (!Array.isArray(changed) || changed.length === 0) return true;
    return changed.some(c => collections.includes(c));
}

/**
 * useWanderSync - A reactive, SWR-inspired cache-first hook for unified state synchronization.
 * It automatically deduplicates parallel requests, enforces in-memory caching with a 5s TTL,
 * stabilizes callback references against closures, and reactively synchronizes on 'wandergrid_db_updated' events.
 */
export function useWanderSync<T>(
    queryKey: string, 
    fetchFn: () => Promise<T>, 
    dependencies: any[] = [],
    options?: WanderSyncOptions
): WanderSyncResult<T> {
    const ttl = options?.ttlMs ?? CACHE_TTL_MS;
    const isEnabled = options?.enabled ?? true;

    // Use ref for fetchFn so inline arrow functions never destabilize executeFetch or trigger infinite re-renders
    const fetchFnRef = useRef(fetchFn);
    fetchFnRef.current = fetchFn;

    const [data, setData] = useState<T | null>(() => {
        const cached = globalQueryCache.get(queryKey);
        if (cached && cached.expiry > Date.now()) {
            return cached.data;
        }
        return null;
    });
    const dataRef = useRef<T | null>(data);
    dataRef.current = data;

    const [loading, setLoading] = useState<boolean>(() => !data && isEnabled);
    const [error, setError] = useState<Error | null>(null);

    // Request sequence tracking to guard against race conditions
    const activeRequestIdRef = useRef<number>(0);

    const executeFetch = useCallback(async (force = false): Promise<T> => {
        if (!isEnabled) {
            return (dataRef.current as T) ?? null as unknown as T;
        }

        // Return valid cached entry immediately if not forced
        if (!force) {
            const cached = globalQueryCache.get(queryKey);
            if (cached && cached.expiry > Date.now()) {
                dataRef.current = cached.data;
                setData(cached.data);
                setLoading(false);
                return cached.data;
            }
        }
        
        const requestId = ++activeRequestIdRef.current;
        let pending = force ? undefined : inFlightPromises.get(queryKey) as Promise<T> | undefined;
        if (!pending) {
            const started = Promise.resolve().then(() => fetchFnRef.current()).then(result => {
                if (inFlightPromises.get(queryKey) === started) {
                    globalQueryCache.set(queryKey, { data: result, expiry: Date.now() + ttl });
                }
                return result;
            }).finally(() => {
                if (inFlightPromises.get(queryKey) === started) inFlightPromises.delete(queryKey);
            });
            inFlightPromises.set(queryKey, started);
            pending = started;
        }

        if (dataRef.current === null) setLoading(true);
        try {
            const result = await pending;
            if (requestId === activeRequestIdRef.current) {
                dataRef.current = result;
                setData(result);
                setError(null);
            }
            return result;
        } catch (err) {
            if (requestId === activeRequestIdRef.current) {
                console.error(`[WanderSync] Query key "${queryKey}" fetch failed:`, err);
                setError(err instanceof Error ? err : new Error(String(err)));
            }
            throw err;
        } finally {
            if (requestId === activeRequestIdRef.current) setLoading(false);
        }
    }, [queryKey, ttl, isEnabled]);

    // Track standard component lifecycle dependencies
    useEffect(() => {
        if (isEnabled) {
            executeFetch(false).catch(() => {});
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [executeFetch, isEnabled, ...dependencies]);

    // Automatically synchronize when database mutations occur anywhere in the application
    useEffect(() => {
        if (!isEnabled) return;

        // Mutations arrive in bursts (bulk actions, batches); coalesce them into one refetch.
        let debounceTimer: ReturnType<typeof setTimeout> | null = null;
        const handleDbUpdate = (event?: Event) => {
            const customEv = event as CustomEvent;
            const key = customEv?.detail?.key;
            if (key && key !== queryKey && !options?.collections?.includes(String(key).replace(/^wandergrid_/, ''))) return;
            if (options?.collections && !affectsCollections(event, options.collections)) return;
            globalQueryCache.delete(queryKey);
            inFlightPromises.delete(queryKey);
            activeRequestIdRef.current++;
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => { executeFetch(false).catch(() => {}); }, 100);
        };

        const handleSettingsUpdate = () => {
            if (queryKey === 'settings' || options?.collections?.includes('settings')) handleDbUpdate();
        };

        window.addEventListener('wandergrid_db_updated', handleDbUpdate);
        window.addEventListener('wandergrid_settings_updated', handleSettingsUpdate);
        return () => {
            if (debounceTimer) clearTimeout(debounceTimer);
            window.removeEventListener('wandergrid_db_updated', handleDbUpdate);
            window.removeEventListener('wandergrid_settings_updated', handleSettingsUpdate);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [executeFetch, queryKey, isEnabled, (options?.collections || []).join(',')]);

    const refetch = useCallback((force = true) => executeFetch(force), [executeFetch]);

    const optimisticUpdate = useCallback(async <R = void>(updater: (prev: T) => T, commit: () => Promise<R>): Promise<R> => {
        const prev = dataRef.current;
        if (prev !== null) {
            const next = updater(prev);
            globalQueryCache.set(queryKey, { data: next, expiry: Date.now() + ttl });
            dataRef.current = next;
            setData(next);
        }
        try {
            return await commit();
        } catch (err) {
            if (prev !== null) {
                globalQueryCache.set(queryKey, { data: prev, expiry: Date.now() + ttl });
                dataRef.current = prev;
                setData(prev);
            }
            throw err;
        }
    }, [queryKey, ttl]);

    return { data, loading, error, refetch, optimisticUpdate };
}

/**
 * Triggers a global reactive update event to invalidate active useWanderSync cached query states.
 * Optionally pass a specific query key to perform selective cache invalidation.
 */
export function invalidateGlobalWanderCache(queryKey?: string) {
    if (queryKey) {
        globalQueryCache.delete(queryKey);
    } else {
        globalQueryCache.clear();
    }
    window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { key: queryKey } }));
}

/**
 * Synchronously retrieves cached data if valid.
 */
export function getWanderSyncCachedData<T>(queryKey: string): T | null {
    const cached = globalQueryCache.get(queryKey);
    if (cached && cached.expiry > Date.now()) {
        return cached.data as T;
    }
    return null;
}
