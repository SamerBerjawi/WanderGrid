import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Trip } from '../types';
import { places as api, newSavedPlaceId, type PlaceLike, type PlaceMatch, type PlaceRecord, type SavedPlaceRecord } from '../services/places';
import { dataService } from '../services/dataService';
import { errorMessage, toast } from '../services/toast';

/** Where a trip links to a place (WG-03): stays, activities and route stops may carry a `placeId`. */
export interface PlaceUse { trip: Trip; kind: 'stay' | 'activity' | 'stop'; label: string }

export const placeUses = (trips: Trip[], placeIds: Set<string>): Map<string, PlaceUse[]> => {
    const out = new Map<string, PlaceUse[]>();
    const add = (id: string | undefined, use: PlaceUse) => {
        if (!id || !placeIds.has(id)) return;
        const list = out.get(id) || [];
        list.push(use);
        out.set(id, list);
    };
    for (const trip of trips) {
        for (const a of trip.accommodations || []) add(a.placeId, { trip, kind: 'stay', label: a.name });
        for (const a of trip.activities || []) add(a.placeId, { trip, kind: 'activity', label: a.title });
        for (const l of trip.locations || []) add(l.placeId, { trip, kind: 'stop', label: l.name });
    }
    return out;
};

/**
 * Places and the member's own saved places for the Places tab and the save/link flows. Shared place facts come
 * from /api/places; notes, tags and ratings are the member's own (/api/saved-places).
 */
export const usePlaces = (enabled = true, { withTrips = true }: { withTrips?: boolean } = {}) => {
    const [list, setList] = useState<PlaceRecord[]>([]);
    const [saved, setSaved] = useState<SavedPlaceRecord[]>([]);
    const [trips, setTrips] = useState<Trip[]>([]);
    const [loading, setLoading] = useState(enabled);
    const [error, setError] = useState<string | null>(null);
    const alive = useRef(true);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const [p, s, t] = await Promise.all([api.list(), api.saved(), withTrips ? dataService.getTrips().catch(() => [] as Trip[]) : Promise.resolve([] as Trip[])]);
            if (!alive.current) return;
            setList(p);
            setSaved(s);
            setTrips(t || []);
        } catch (err) {
            if (alive.current) setError(errorMessage(err, "Couldn't load places."));
        } finally {
            if (alive.current) setLoading(false);
        }
    }, [withTrips]);

    useEffect(() => {
        alive.current = true;
        if (enabled) void load();
        return () => { alive.current = false; };
    }, [enabled, load]);

    const byId = useMemo(() => new Map(list.map(p => [p.id, p])), [list]);
    const savedByPlace = useMemo(() => new Map(saved.map(s => [s.placeId, s])), [saved]);
    const uses = useMemo(() => placeUses(trips, new Set(list.map(p => p.id))), [trips, list]);

    const upsertLocal = (p: PlaceRecord) => setList(prev => (p.mergedInto ? prev.filter(x => x.id !== p.id) : prev.some(x => x.id === p.id) ? prev.map(x => (x.id === p.id ? p : x)) : [...prev, p]));

    /** Saves a new shared place, or reuses the one that already holds its provider id. */
    const create = useCallback(async (candidate: PlaceLike & { name: string; lat: number; lon: number }): Promise<PlaceRecord> => {
        try {
            const created = await api.create(candidate as PlaceRecord);
            upsertLocal(created);
            return created;
        } catch (err) {
            const placeId = (err as { placeId?: string }).placeId;
            if ((err as { status?: number }).status === 409 && placeId) {
                const existing = await api.get(placeId);
                upsertLocal(existing);
                return existing;
            }
            throw err;
        }
    }, []);

    const match = useCallback((candidate: PlaceLike): Promise<PlaceMatch[]> => api.match(candidate), []);

    const update = useCallback(async (p: PlaceRecord) => {
        const next = await api.save(p);
        upsertLocal(next);
        return next;
    }, []);

    /** Keeps a place in the member's own list (with an optional note), or updates what they wrote. */
    const keep = useCallback(async (placeId: string, patch: Partial<SavedPlaceRecord> = {}) => {
        const current = saved.find(s => s.placeId === placeId);
        const next = current
            ? await api.saveSaved({ ...current, ...patch })
            : await api.createSaved({ id: newSavedPlaceId(), placeId, ...patch });
        setSaved(prev => (current ? prev.map(s => (s.id === next.id ? next : s)) : [...prev, next]));
        return next;
    }, [saved]);

    const forget = useCallback(async (placeId: string) => {
        const current = saved.find(s => s.placeId === placeId);
        if (!current) return;
        await api.deleteSaved(current.id);
        setSaved(prev => prev.filter(s => s.id !== current.id));
    }, [saved]);

    /** Merges `source` into `target`, with an Undo on the toast. */
    const merge = useCallback(async (target: PlaceRecord, source: PlaceRecord) => {
        const result = await api.merge(target, source);
        upsertLocal(result.target);
        upsertLocal(result.source);
        toast.undo(`Merged "${source.name}" into "${target.name}".`, async () => {
            try {
                const back = await api.unmerge(result.target, result.source);
                upsertLocal(back.target);
                setList(prev => (prev.some(x => x.id === back.source.id) ? prev : [...prev, back.source]));
            } catch (err) {
                toast.error(errorMessage(err, "Couldn't undo the merge."));
            }
        });
        return result;
    }, []);

    const unmerge = useCallback(async (target: PlaceRecord, sourceId: string) => {
        const [source] = await api.list([sourceId]);
        if (!source) throw new Error('That place is gone.');
        const back = await api.unmerge(target, source);
        upsertLocal(back.target);
        setList(prev => (prev.some(x => x.id === back.source.id) ? prev.map(x => (x.id === back.source.id ? back.source : x)) : [...prev, back.source]));
        return back;
    }, []);

    return { loading, error, reload: load, places: list, byId, saved, savedByPlace, uses, trips, create, match, update, keep, forget, merge, unmerge };
};

export type PlacesData = ReturnType<typeof usePlaces>;
