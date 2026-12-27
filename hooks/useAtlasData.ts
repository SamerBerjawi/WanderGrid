import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AtlasCountingStandardId, Trip, User, VisitedItem, getResidenceStatuses } from '../types';
import { dataService } from '../services/mockDb';
import { affectsCollections } from './useWanderSync';
import { refineUKCountry } from '../services/geocoding';
import { countryId, findCountryRecord, mergeCountryRecords, normalizeCountryCode, ukNationsFromCities } from '../services/countryRegistry';
import { buildMergePlan, buildUndoChunks, chunkMergePlan, detectUndoConflicts, type MergeChunk } from '../utils/atlasMergePlan';
import { useBatchRun } from './useBatchRun';
import { toast } from '../services/toast';
import { isUnknownPlaceName } from '../services/cityRegistry';
import {
    chunkNamePlan, findCitySources, namePlanSize, planNameWriteBack, undoNameChunks,
    type CitySource, type NameChoice, type NameChunk, type NamePlan,
} from '../utils/atlasSources';
import { runBatch } from '../utils/batchRunner';
import { scopeRecords, scopeTrips } from '../utils/scope';
import { useScope } from './useScope';
import { computeStandardCoverage } from '../utils/atlasStandards';
import { collectAtlasEvidence } from '../utils/atlasVisitEngine';

import {
    CityDraft, CountryDraft, ScanResult, buildTrackedCities, cityRecordFor, countryRecordFor, duplicateIdsOf, isLayoverCountry,
    activityForCountry, isVisitedCountry, isWishlistCountry, promoteToVisited, resolveAirportCity, scanHistory, scanImportRecords,
} from '../utils/atlasModel';

const STANDARD_STORAGE_KEY = 'wandergrid_atlas_standard';
const readStandard = (): AtlasCountingStandardId => {
    try {
        const v = localStorage.getItem(STANDARD_STORAGE_KEY);
        if (v === 'un_members' || v === 'un_plus_observers' || v === 'countries_territories' || v === 'constituent_nations' || v === 'custom_collection') return v;
    } catch { /* ignore */ }
    return 'un_members';
};

/**
 * Data and actions for the New Atlas page: visited records, the trips/flights/road trips they derive
 * from, the merged country and city lists, and every write (add, edit, promote, delete, merge, scan).
 */
export const useAtlasData = () => {
    const { scope, setScope, user: me } = useScope();
    const [standardId, setStandardState] = useState<AtlasCountingStandardId>(readStandard);
    const setStandardId = useCallback((next: AtlasCountingStandardId) => {
        setStandardState(next);
        try { localStorage.setItem(STANDARD_STORAGE_KEY, next); } catch { /* ignore */ }
    }, []);
    const [allVisited, setVisited] = useState<VisitedItem[]>([]);
    const allVisitedRef = useRef<VisitedItem[]>(allVisited);
    allVisitedRef.current = allVisited;
    const [allTrips, setTrips] = useState<Trip[]>([]);
    const [allFlights, setFlights] = useState<any[]>([]);
    const [allRoadTrips, setRoadTrips] = useState<any[]>([]);
    const [members, setMembers] = useState<User[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        try {
            const [v, t, f, r, u] = await Promise.all([
                dataService.getVisited(),
                dataService.getTrips(),
                dataService.getFlights(),
                dataService.getRoadTrips(),
                dataService.getUsers ? dataService.getUsers().catch(() => []) : Promise.resolve([]),
            ]);
            setVisited(v || []);
            setTrips(t || []);
            setFlights(f || []);
            setRoadTrips(r || []);
            setMembers(u || []);
            setError(null);
        } catch (e) {
            console.error('Atlas: failed to load', e);
            setError("Couldn't load your atlas. Check your connection and try again.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { void load(); }, [load]);
    // A batch (merge, find names) writes many records; it reloads once when it is done, not after each write.
    const busy = useRef(false);
    useEffect(() => {
        const onUpdate = (e: Event) => {
            if (!busy.current && affectsCollections(e, ['visited', 'trips', 'flights', 'roadtrips', 'places', 'visits', 'collections'])) {
                void load();
            }
        };
        window.addEventListener('wandergrid_db_updated', onUpdate);
        return () => window.removeEventListener('wandergrid_db_updated', onUpdate);
    }, [load]);

    // D-02: what "mine" means is decided once, in utils/scope.ts.
    const visited = useMemo(() => scopeRecords(allVisited, scope, me), [allVisited, scope, me?.id]);
    const trips = useMemo(() => scopeTrips(allTrips, scope, me), [allTrips, scope, me?.id]);
    const flights = useMemo(() => scopeRecords(allFlights, scope, me), [allFlights, scope, me?.id]);
    const roadTrips = useMemo(() => scopeRecords(allRoadTrips, scope, me), [allRoadTrips, scope, me?.id]);

    const ukNations = useCallback(
        () => ukNationsFromCities(visited, name => refineUKCountry(name, 'United Kingdom', 'GB').countryCode),
        [visited]
    );
    const keepUKParent = standardId !== 'constituent_nations';
    const countries = useMemo(
        () => mergeCountryRecords(visited, { ukConstituentsFor: ukNations, keepUKParent }),
        [visited, ukNations, keepUKParent]
    );
    const cities = useMemo(() => buildTrackedCities(visited, trips, flights, roadTrips), [visited, trips, flights, roadTrips]);
    const visitedCountries = useMemo(() => countries.filter(isVisitedCountry), [countries]);
    const layovers = useMemo(() => countries.filter(isLayoverCountry), [countries]);
    const wishlist = useMemo(() => countries.filter(isWishlistCountry), [countries]);
    // Expanded Bucket List 2.0 (`A20-040`): wishlist countries PLUS non-country regions, cities, POIs & groups
    const bucketItems = useMemo(() => {
        const extra = visited.filter(v => v.type !== 'country' && !v.excluded && getResidenceStatuses(v).includes('wishlist'));
        return [...wishlist, ...extra];
    }, [wishlist, visited]);

    // One plan from the stored records. It is rebuilt only when they change, never between merge steps.
    const cleanup = useMemo(() => {
        const plan = buildMergePlan(visited, { ukConstituentsFor: ukNations, keepUKParent, resolveAirport: resolveAirportCity });
        return { plan, count: plan.count, duplicates: plan.deleteIds.length, review: plan.groups };
    }, [visited, ukNations, keepUKParent]);

    const coverage = useMemo(
        () => computeStandardCoverage(visitedCountries.map(c => c.code), standardId),
        [visitedCountries, standardId]
    );
    const worldShare = coverage.percentage;
    const cityCountryCount = useMemo(
        () => new Set(cities.map(c => (c.countryCode || '').toUpperCase()).filter(c => c && c !== 'XX')).size,
        [cities]
    );
    const derivedEvidence = useMemo(
        () => collectAtlasEvidence({ trips, flights, roadTrips }),
        [trips, flights, roadTrips]
    );

    const changed = useCallback(() => {
        window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: ['visited'] } }));
    }, []);

    const removeDuplicates = useCallback(async (item: VisitedItem) => {
        for (const id of duplicateIdsOf(item, visited)) await dataService.deleteVisited(id);
    }, [visited]);

    const saveCountry = useCallback(async (draft: CountryDraft, editing?: VisitedItem) => {
        // Isolate member country ID if another member already owns the default workspace country ID (`ATL-11`, `AT-17`).
        const baseTakenByOther = !editing && me?.id && allVisited.some(
            v => v.id === countryId(draft.code) && v.ownerId && v.ownerId !== me.id
        );
        const ownerScope = baseTakenByOther ? me?.id : undefined;
        const { record, existing } = countryRecordFor(draft, visited, editing, ownerScope);
        const snapshot = allVisitedRef.current;
        const dupIds = existing ? new Set(duplicateIdsOf(existing, visited)) : new Set<string>();
        setVisited(prev => {
            const withoutDups = prev.filter(v => !dupIds.has(v.id) && v.id !== record.id);
            return [...withoutDups, record];
        });
        try {
            if (existing) {
                await dataService.updateVisited(record);
                await removeDuplicates(existing);
            } else {
                await dataService.addVisited(record);
            }
            changed();
            return record;
        } catch (e) {
            setVisited(snapshot);
            throw e;
        }
    }, [visited, allVisited, me?.id, removeDuplicates, changed]);

    const saveCity = useCallback(async (draft: CityDraft, editing?: VisitedItem) => {
        const record = await cityRecordFor(draft, editing);
        const snapshot = allVisitedRef.current;
        const dupIds = editing ? new Set(duplicateIdsOf(editing, visited)) : new Set<string>();
        setVisited(prev => {
            const withoutDups = prev.filter(v => !dupIds.has(v.id) && v.id !== record.id);
            return [...withoutDups, record];
        });
        try {
            if (editing) {
                await dataService.updateVisited(record);
                await removeDuplicates(editing);
            } else {
                await dataService.addVisited(record);
            }
            changed();
            return record;
        } catch (e) {
            setVisited(snapshot);
            throw e;
        }
    }, [visited, removeDuplicates, changed]);

    const promote = useCallback(async (item: VisitedItem) => {
        const nextRecord = promoteToVisited(item, isLayoverCountry(item) && !isWishlistCountry(item));
        const snapshot = allVisitedRef.current;
        const dupIds = new Set(duplicateIdsOf(item, visited));
        setVisited(prev => [...prev.filter(v => !dupIds.has(v.id) && v.id !== nextRecord.id), nextRecord]);
        try {
            await dataService.updateVisited(nextRecord);
            await removeDuplicates(item);
            changed();
        } catch (e) {
            setVisited(snapshot);
            throw e;
        }
    }, [visited, removeDuplicates, changed]);

    const remove = useCallback(async (item: VisitedItem) => {
        const snapshot = allVisitedRef.current;
        const dupIds = new Set(duplicateIdsOf(item, visited));
        setVisited(prev => prev.filter(v => v.id !== item.id && !dupIds.has(v.id)));
        try {
            await dataService.deleteVisited(item.id);
            await removeDuplicates(item);
            changed();
        } catch (e) {
            setVisited(snapshot);
            throw e;
        }
    }, [visited, removeDuplicates, changed]);

    // Merge: the plan is cut into steps of whole groups once, each step is one atomic request, and the page reloads
    // once at the end. `frozen` keeps the plan the run started with, whatever the stored records do meanwhile.
    const mergeRun = useBatchRun<MergeChunk>();
    const frozen = useRef<{ chunks: MergeChunk[]; plan: typeof cleanup.plan; before: number } | null>(null);
    const [mergeUndoable, setMergeUndoable] = useState(false);
    const [mergeSummary, setMergeSummary] = useState<{ before: number; after: number; removed: number } | null>(null);
    const applyChunk = useCallback((chunk: MergeChunk) => dataService.mergeVisited(chunk.upserts, chunk.deleteIds), []);

    const finishBatch = useCallback(async () => {
        await load();
        busy.current = false;
        window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: ['visited'] } }));
    }, [load]);

    const startMerge = useCallback(async () => {
        if (busy.current) return;
        busy.current = true;
        const plan = cleanup.plan;
        const chunks = chunkMergePlan(plan, 100);
        frozen.current = { chunks, plan, before: plan.storedCount };
        setMergeUndoable(false);
        setMergeSummary({ before: plan.storedCount, after: plan.afterCount, removed: plan.deleteIds.length });
        try {
            await dataService.runQuiet(() => mergeRun.start(chunks, applyChunk, { pauseMs: 150 }));
        } finally { await finishBatch(); }
        setMergeUndoable(true);
    }, [cleanup.plan, mergeRun, applyChunk, finishBatch]);

    const retryMerge = useCallback(async () => {
        if (busy.current || !frozen.current) return;
        busy.current = true;
        try {
            await dataService.runQuiet(() => mergeRun.retry(frozen.current!.chunks, applyChunk, { pauseMs: 150 }));
        } finally { await finishBatch(); }
    }, [mergeRun, applyChunk, finishBatch]);

    const undoMerge = useCallback(async () => {
        const f = frozen.current;
        if (busy.current || !f) return;
        busy.current = true;
        const freshVisited = await dataService.getVisited().catch(() => visited);
        const conflicts = detectUndoConflicts(f.plan, mergeRun.state.doneChunks, freshVisited || []);
        if (conflicts.length > 0) {
            busy.current = false;
            toast.error(`Cannot undo cleanly: "${conflicts[0].name}" changed after the merge (${conflicts[0].reason}).`);
            return;
        }
        const undo = buildUndoChunks(f.plan, mergeRun.state.doneChunks, freshVisited || []);
        try {
            const r = await dataService.runQuiet(() => mergeRun.start(undo, applyChunk, { pauseMs: 150 }));
            if (r.failed.length > 0) toast.error(`Undo could not restore ${r.failed.length} ${r.failed.length === 1 ? 'step' : 'steps'}: ${r.failed[0].error}`);
            else toast.success('Merge undone. Your records are back as they were.');
        } finally { await finishBatch(); }
        setMergeUndoable(false);
        setMergeSummary(null);
        frozen.current = null;
        mergeRun.reset();
    }, [visited, mergeRun, applyChunk, finishBatch]);

    // Unknown places: cities with no usable name. Naming one writes the name into every record it comes from.
    const unknownCities = useMemo(() => cities.filter(c => isUnknownPlaceName(c.name)), [cities]);
    const sourcesFor = useCallback(
        (city: VisitedItem) => findCitySources(city, { visited, trips, flights, roadTrips }),
        [visited, trips, flights, roadTrips]
    );

    /** The records a naming plan may change, read fresh so it never builds on a stale copy. */
    const freshRecords = useCallback(async () => {
        const [t, f, v] = await Promise.all([dataService.getTrips(), dataService.getIndependentTransports(), dataService.getVisited()]);
        return { trips: t || [], flights: f || [], visited: v || [] };
    }, []);

    const applyNameChunk = useCallback((chunk: NameChunk) => dataService.applyNameStep(chunk), []);

    /** Applies a naming plan step by step; if a step fails, the steps already applied are put back and the error is thrown. */
    const applyNamePlan = useCallback(async (plan: NamePlan) => {
        const chunks = chunkNamePlan(plan, 50);
        busy.current = true;
        try {
            const result = await dataService.runQuiet(() => runBatch(chunks, applyNameChunk, { pauseMs: 100 }));
            if (result.failed.length > 0) {
                // Put every step back, the failed one included (its trips may have been written before its cities failed).
                await dataService.runQuiet(() => runBatch(undoNameChunks(plan, chunks), applyNameChunk));
                throw new Error(result.failed[0].error);
            }
        } finally { await finishBatch(); }
        return chunks;
    }, [applyNameChunk, finishBatch]);

    const undoNamePlan = useCallback(async (plan: NamePlan, chunks: NameChunk[]) => {
        busy.current = true;
        try {
            const r = await dataService.runQuiet(() => runBatch(undoNameChunks(plan, chunks), applyNameChunk, { pauseMs: 100 }));
            if (r.failed.length > 0) toast.error(`Undo could not restore everything: ${r.failed[0].error}`);
            else toast.success('Names restored.');
        } finally { await finishBatch(); }
    }, [applyNameChunk, finishBatch]);

    /** Names one unknown city: the stored record and the chosen source fields, in one step, with Undo. */
    const nameCity = useCallback(async (
        city: VisitedItem, name: string, country: { code: string; name: string } | undefined, sources: CitySource[],
        picked?: { lat: number; lng: number }
    ) => {
        const text = name.trim();
        const choice: NameChoice = {
            sources, city: text, display: country?.name ? `${text}, ${country.name}` : text, country,
            // A picked place re-points the stored city to it; a typed name keeps the city where it was.
            replace: !!picked, lat: picked?.lat ?? city.lat, lng: picked?.lng ?? city.lng,
        };
        const plan = planNameWriteBack([choice], await freshRecords());
        if (namePlanSize(plan) === 0) throw new Error('Nothing to rename: these records have changed since. Close this and open the place again.');
        const chunks = await applyNamePlan(plan);
        toast.undo(`Named "${text}" in ${plan.written} ${plan.written === 1 ? 'place' : 'places'}.`, () => undoNamePlan(plan, chunks));
        return plan;
    }, [freshRecords, applyNamePlan, undoNamePlan]);

    const scan = useCallback(
        () => scanHistory(visited, countries, trips, flights, roadTrips),
        [visited, countries, trips, flights, roadTrips]
    );

    const importScan = useCallback(async (result: ScanResult, chosenCountries: Set<string>, chosenCities: Set<string>) => {
        const records = await scanImportRecords(result, chosenCountries, chosenCities, countries, me?.id, visited.filter(v => v.type === 'city'));
        if (records.length > 0) {
            await dataService.addVisitedBulk(records);
            await changed();
        }
        return records.length;
    }, [countries, visited, me?.id, changed]);

    const activityFor = useCallback((code: string) => activityForCountry(code, trips, flights, roadTrips), [trips, flights, roadTrips]);

    /** Stored record ids, to tell user-added cities from places derived from trips. */
    const storedIds = useMemo(() => new Set(visited.map(v => v.id)), [visited]);
    const hasHistory = trips.length > 0 || flights.length > 0 || roadTrips.length > 0;

    const saveRawItem = useCallback(async (record: VisitedItem, isEdit?: boolean) => {
        if (isEdit) await dataService.updateVisited(record);
        else await dataService.addVisited(record);
        await changed();
        return record;
    }, [changed]);

    return {
        loading, error, reload: load, scope, setScope,
        standardId, setStandardId, coverage, derivedEvidence,
        visited, allVisited, trips, allTrips, flights, roadTrips, members, me,
        countries, visitedCountries, layovers, wishlist, bucketItems, cities, storedIds,
        worldShare, cityCountryCount, cleanup, hasHistory,
        unknownCities, sourcesFor, nameCity, freshRecords, applyNamePlan, undoNamePlan,
        saveCountry, saveCity, saveRawItem, promote, remove, scan,
        merge: { run: mergeRun.state, start: startMerge, retry: retryMerge, cancel: mergeRun.cancel, undo: undoMerge, undoable: mergeUndoable, reset: mergeRun.reset, summary: mergeSummary }, importScan, activityFor,
    };
};

export type AtlasData = ReturnType<typeof useAtlasData>;
