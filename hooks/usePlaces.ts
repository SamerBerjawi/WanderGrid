import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Trip } from '../types';
import { places as api, newCollectionId, newSavedPlaceId, newVisitId, type CollectionRecord, type PlaceLike, type PlaceMatch, type PlaceRecord, type SavedPlaceRecord, type VisitRecord } from '../services/places';
import { dataService } from '../services/dataService';
import { errorMessage, toast } from '../services/toast';
import { resolvePlace } from '../backend_files/places/placeCore.mjs';
import { linkedTripItems, sortVisits, visitFromPrompt, visitStatus, visitSummary, type LinkedTripItem, type VisitOutcome } from '../backend_files/places/visitCore.mjs';
import { collectionPlaces, ruleContext, withPlace, withoutPlace } from '../backend_files/places/collectionCore.mjs';
import { useScope } from './useScope';
import { isMyTrip } from '../utils/scope';
import { todayISO } from '../utils/tripsModel';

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
    const [visits, setVisits] = useState<VisitRecord[]>([]);
    const [collections, setCollections] = useState<CollectionRecord[]>([]);
    /** Merged places that visits or collections still point at, so they can be followed to the place they became. */
    const [mergedPlaces, setMergedPlaces] = useState<PlaceRecord[]>([]);
    const [loading, setLoading] = useState(enabled);
    /** True once a load has finished (a sheet that matches against the places waits for it). */
    const [loaded, setLoaded] = useState(false);
    const { user } = useScope();
    const [error, setError] = useState<string | null>(null);
    const alive = useRef(true);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const [p, s, t, v, c] = await Promise.all([
                api.list(), api.saved(), withTrips ? dataService.getTrips().catch(() => [] as Trip[]) : Promise.resolve([] as Trip[]),
                // Visits and collections (WG-04) are extras: the Places tab still works if they can't load.
                api.visits().catch(() => [] as VisitRecord[]), api.collections().catch(() => [] as CollectionRecord[]),
            ]);
            const live = new Set(p.map(x => x.id));
            const missing = [...new Set([...v.map(x => x.placeId), ...c.flatMap(x => x.placeIds || [])])].filter(id => !live.has(id));
            const merged = missing.length ? await api.list(missing.slice(0, 500)).catch(() => [] as PlaceRecord[]) : [];
            if (!alive.current) return;
            setList(p);
            setSaved(s);
            setTrips(t || []);
            setVisits(v);
            setCollections(c);
            setMergedPlaces(merged);
        } catch (err) {
            if (alive.current) setError(errorMessage(err, "Couldn't load places."));
        } finally {
            if (alive.current) { setLoading(false); setLoaded(true); }
        }
    }, [withTrips]);

    useEffect(() => {
        alive.current = true;
        if (enabled) void load();
        return () => { alive.current = false; };
    }, [enabled, load]);

    const byId = useMemo(() => new Map(list.map(p => [p.id, p])), [list]);
    /** Any id (also a merged one) to the live place id it now is, or the id itself when unknown. */
    const resolveId = useMemo(() => {
        const all = new Map<string, PlaceRecord>([...mergedPlaces.map(p => [p.id, p] as const), ...list.map(p => [p.id, p] as const)]);
        return (id: string) => resolvePlace(id, all)?.id || id;
    }, [list, mergedPlaces]);
    const visitsByPlace = useMemo(() => {
        const out = new Map<string, VisitRecord[]>();
        for (const v of sortVisits(visits)) { const id = resolveId(v.placeId); out.set(id, [...(out.get(id) || []), v]); }
        return out;
    }, [visits, resolveId]);
    const summaries = useMemo(() => visitSummary(visits, resolveId), [visits, resolveId]);
    /** Trip items linked to a place on the member's own trips: "planned" before they end, "Did you go?" after. */
    const visitItems = useMemo(() => linkedTripItems(trips.filter(t => isMyTrip(t, user)), user?.id, resolveId), [trips, user, resolveId]);
    const status = useMemo(() => visitStatus(visitItems, visits, todayISO()), [visitItems, visits]);
    const ruleCtx = useMemo(() => ruleContext({ places: [...list, ...mergedPlaces], saved, visits }), [list, mergedPlaces, saved, visits]);
    const membersOf = useCallback((c: CollectionRecord) => collectionPlaces(c, ruleCtx), [ruleCtx]);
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

    /* ------------------------------------------------------------------ visits (WG-04) */

    const putVisit = (v: VisitRecord) => setVisits(prev => (prev.some(x => x.id === v.id) ? prev.map(x => (x.id === v.id ? v : x)) : [...prev, v]));

    /** Adds a visit; when its trip item already has one (another tab answered), that one is updated instead. */
    const addVisit = useCallback(async (visit: Omit<VisitRecord, 'id'> & { id?: string }): Promise<VisitRecord> => {
        const draft = { ...visit, id: visit.id || newVisitId() } as VisitRecord;
        try {
            const created = await api.createVisit(draft);
            putVisit(created);
            return created;
        } catch (err) {
            const visitId = (err as { visitId?: string }).visitId;
            if ((err as { status?: number }).status !== 409 || !visitId) throw err;
            const current = (await api.visits()).find(x => x.id === visitId);
            if (!current) throw err;
            const next = await api.saveVisit({ ...current, ...draft, id: current.id, version: current.version });
            putVisit(next);
            return next;
        }
    }, []);

    const updateVisit = useCallback(async (visit: VisitRecord) => {
        const next = await api.saveVisit(visit);
        putVisit(next);
        return next;
    }, []);

    /** Removes a visit, with an Undo on the toast that puts it back. */
    const removeVisit = useCallback(async (visit: VisitRecord) => {
        await api.deleteVisit(visit.id);
        setVisits(prev => prev.filter(x => x.id !== visit.id));
        toast.undo('Visit removed.', async () => {
            try {
                const { version: _v, updatedAt: _u, ownerId: _o, ...rest } = visit;
                putVisit(await api.createVisit(rest as VisitRecord));
            } catch (err) { toast.error(errorMessage(err, "Couldn't put the visit back.")); }
        });
    }, []);

    /** Answers "Did you go?" for a trip item. Only this writes a visit for a trip; a date passing never does. */
    const answer = useCallback((item: LinkedTripItem, outcome: VisitOutcome, extra: { rating?: number | null; note?: string | null } = {}) =>
        addVisit(visitFromPrompt(item, outcome, { id: newVisitId(), ...extra })), [addVisit]);

    /* ------------------------------------------------------------- collections (WG-04) */

    const putCollection = (c: CollectionRecord) => setCollections(prev => (prev.some(x => x.id === c.id) ? prev.map(x => (x.id === c.id ? c : x)) : [...prev, c]));

    const saveCollection = useCallback(async (c: Omit<CollectionRecord, 'id'> & { id?: string }): Promise<CollectionRecord> => {
        const exists = !!c.id && collections.some(x => x.id === c.id);
        const next = exists ? await api.saveCollection(c as CollectionRecord) : await api.createCollection({ ...c, id: c.id || newCollectionId() } as CollectionRecord);
        putCollection(next);
        return next;
    }, [collections]);

    const removeCollection = useCallback(async (c: CollectionRecord) => {
        await api.deleteCollection(c.id);
        setCollections(prev => prev.filter(x => x.id !== c.id));
        toast.undo(`Deleted "${c.name}".`, async () => {
            try {
                const { version: _v, updatedAt: _u, ownerId: _o, ...rest } = c;
                putCollection(await api.createCollection(rest as CollectionRecord));
            } catch (err) { toast.error(errorMessage(err, "Couldn't bring the collection back.")); }
        });
    }, []);

    /** Puts a place in a manual collection (once, also across merges) or takes it out. */
    const togglePlaceIn = useCallback(async (c: CollectionRecord, placeId: string, inside: boolean) => {
        const next = inside ? withPlace(c, placeId, resolveId) : withoutPlace(c, placeId, resolveId);
        return saveCollection(next);
    }, [resolveId, saveCollection]);

    return {
        loading, loaded, error, reload: load, places: list, byId, saved, savedByPlace, uses, trips, create, match, update, keep, forget, merge, unmerge,
        visits, visitsByPlace, summaries, visitItems, status, addVisit, updateVisit, removeVisit, answer, resolveId,
        collections, membersOf, saveCollection, removeCollection, togglePlaceIn,
    };
};

export type PlacesData = ReturnType<typeof usePlaces>;
