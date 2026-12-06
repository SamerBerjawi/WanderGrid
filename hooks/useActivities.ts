import { useCallback, useEffect, useState } from 'react';
import type { SportActivityMapItem, SportActivitySummary } from '../types';
import { dataService } from '../services/dataService';

/**
 * Hike, Bike, Run (D-09): the caller's activities (and any shared with them) without tracks but with exploration
 * cells. Reloads when the data changes. Activities imported before cells existed get them filled in once, in the
 * background.
 */
export const useActivities = () => {
    const [activities, setActivities] = useState<SportActivitySummary[] | null>(null);
    const [error, setError] = useState<string | null>(null);

    const reload = useCallback(async () => {
        try {
            const list = (await dataService.getActivities({ cells: true })) as SportActivitySummary[];
            setActivities(list);
            setError(null);
            return list;
        } catch (e) {
            setError(e instanceof Error ? e.message : 'Could not load your activities');
            return null;
        }
    }, []);

    useEffect(() => {
        let live = true;
        void reload().then(async list => {
            if (!live || !list || !list.some(a => a.hasTrack && a.cellCount === 0 && !(a.cells && a.cells.length))) return;
            const { fillMissingCells } = await import('../services/activityImport');
            try { if ((await fillMissingCells()) > 0 && live) await reload(); } catch { /* the page still works without cells */ }
        });
        const onChange = (e: Event) => {
            const cols = (e as CustomEvent<{ collections?: string[] }>).detail?.collections;
            if (!cols || cols.includes('activities')) void reload();
        };
        window.addEventListener('wandergrid_db_updated', onChange);
        return () => { live = false; window.removeEventListener('wandergrid_db_updated', onChange); };
    }, [reload]);

    return { activities, error, reload };
};

/**
 * The light route copies (`?fields=map`) by id, for the activity map and the list's thumbnails. Loaded once and
 * again when activities change; null while loading.
 */
export const useActivityTracks = () => {
    const [tracks, setTracks] = useState<Map<string, SportActivityMapItem> | null>(null);
    const [error, setError] = useState(false);
    useEffect(() => {
        let live = true;
        const load = () => {
            (dataService.getActivities({ map: true }) as Promise<SportActivityMapItem[]>)
                .then(list => { if (live) { setTracks(new Map(list.map(a => [a.id, a]))); setError(false); } })
                .catch(() => { if (live) setError(true); });
        };
        load();
        const onChange = (e: Event) => {
            const cols = (e as CustomEvent<{ collections?: string[] }>).detail?.collections;
            if (!cols || cols.includes('activities')) load();
        };
        window.addEventListener('wandergrid_db_updated', onChange);
        return () => { live = false; window.removeEventListener('wandergrid_db_updated', onChange); };
    }, []);
    return { tracks, error };
};
