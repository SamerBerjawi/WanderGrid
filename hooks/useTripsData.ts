import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Accommodation, Activity, ChangeRecord, EntitlementType, GeoCoordinates, LeaveEntry, Transport, Trip, TripAllocation, TripClassification, TripCompanion, User } from '../types';
import { linkedEntryFor } from '../utils/leavePlan';
import { applyProposal, undoChange, type Proposal } from '../utils/proposal';
import { errorMessage, toast } from '../services/toast';
import { dataService } from '../services/mockDb';
import { syncPitStopsToVisited } from '../services/pitStopSync';
import { affectsCollections } from './useWanderSync';
import { BUCKET_STATUS, bucketOf, withIntent, destinationsOf, todayISO, tripDays, type TripBucket } from '../utils/tripsModel';
import { isRealTrip } from '../utils/tripKind';

/** What the New trip sheet collects. */
export interface TripDraft {
    tripId?: string;
    adoptionId?: string;
    name: string;
    destination: string;
    startDate: string;
    endDate: string;
    status: Trip['status'];
    classification?: TripClassification;
    excludeCostsFromAnalytics?: boolean;
    participants: string[];
    companions?: TripCompanion[];
    notes?: string;
    /** A Hugeicons free icon name chosen for the trip. */
    icon?: string;
    /** The drawing of `icon`, kept with the trip so it shows without loading the whole icon set. */
    iconData?: Trip['hugeiconData'];
    /** Where the destination is, when it was picked from the place search. */
    coordinates?: GeoCoordinates;
    privacy?: 'Private' | 'Public';
    /**
     * Leave for the trip (leave Phase 1): the type the traveller's linked leave entry takes its days from; empty means
     * no leave. Saved as a leave entry linked to the trip, never on the trip itself.
     */
    entitlementId?: string;
    /** The days split across leave types (and years), for the linked leave entry. */
    allocations?: TripAllocation[];
    /** Legs, stays and activities. Items that already exist carry their ids and every other field. */
    transports?: Partial<Transport>[];
    stays?: Partial<Accommodation>[];
    activities?: Partial<Activity>[];
    /** Flights taken from the independent flight list onto this trip; they leave that list when the trip is saved. */
    adoptedFlightIds?: string[];
}

const uid = () => crypto.randomUUID();

const sessionUserId = (): string | undefined => {
    try { return JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.id; } catch { return undefined; }
};

/** Whose leave the trip form edits: the signed-in member when they travel, else the first traveller. */
export const leaveMemberOf = (participants: string[]): string | undefined => {
    const me = sessionUserId();
    return me && participants.includes(me) ? me : participants[0];
};

/**
 * Keeps a trip's leave in step with a save of the trip form (leave Phase 1):
 *  - the form's leave type goes on the traveller's linked leave entry (made over the trip's dates when there is none);
 *  - "No leave" removes that entry;
 *  - entries whose dates matched the trip's old dates move with the trip; entries with dates of their own stay put.
 */
export const leaveChangesFor = (trip: Trip, before: Trip | undefined, draft: Pick<TripDraft, 'entitlementId' | 'allocations' | 'participants'>, leave: LeaveEntry[], users: User[]): { upsert: LeaveEntry[]; remove: string[] } => {
    const upsert: LeaveEntry[] = [];
    const remove: string[] = [];
    const linked = leave.filter(e => e.tripId === trip.id);
    const end = trip.endDate || trip.startDate;
    const moved = before && (before.startDate !== trip.startDate || (before.endDate || before.startDate) !== end);
    const whoId = leaveMemberOf(draft.participants);
    const typeId = draft.allocations?.[0]?.entitlementId || draft.entitlementId || undefined;
    const split = draft.allocations?.length ? draft.allocations : undefined;
    linked.forEach(e => {
        let next = e;
        // Leave over the trip's old dates takes its new dates, unless it is approved: approved leave never moves by
        // itself (C-03); the Move dates preview that follows a date change offers it. Leave with dates of its own
        // stays here and is offered there too.
        if (moved && before && e.state !== 'approved' && e.startDate === before.startDate && (e.endDate || e.startDate) === (before.endDate || before.startDate)) {
            next = { ...next, startDate: trip.startDate, endDate: end };
        }
        if (e.memberId === whoId) {
            if (!typeId) { remove.push(e.id); return; }
            next = { ...next, entitlementId: typeId, allocations: split };
        }
        if (next !== e) upsert.push(next);
    });
    const user = users.find(u => u.id === whoId);
    if (typeId && user && !linked.some(e => e.memberId === whoId)) upsert.push({ ...linkedEntryFor(trip, user, typeId), allocations: split });
    return { upsert, remove };
};

/** A full leg from a form's partial one, keeping everything an existing leg already had. */
/** Road-trip stops count as visited places; this runs after a save and never blocks or fails it. */
const syncStops = (trip: Trip, before?: Trip) => {
    (trip.transports || []).forEach(t => {
        const old = before?.transports?.find(o => o.id === t.id);
        // Only legs whose stops are new or changed: a save of anything else must not look every stop up again.
        if (t.waypoints?.length && JSON.stringify(old?.waypoints) !== JSON.stringify(t.waypoints)) void syncPitStopsToVisited(t.waypoints, { date: t.departureDate, origin: t.origin, destination: t.destination }).catch(() => undefined);
    });
};

const saveDraftTrip = (trip: Trip, draft: TripDraft, creating: boolean) => {
    const onTrip = new Set((trip.transports || []).map(t => t.id));
    const adopted = [...new Set(draft.adoptedFlightIds)].filter(id => onTrip.has(id));
    if (adopted.length && draft.adoptionId) {
        return dataService.adoptFlights(trip, adopted, draft.adoptionId, creating);
    }
    if (adopted.length) throw new Error('Reopen the trip form to save these flights.');
    return creating ? dataService.addTrip(trip) : dataService.updateTrip(trip);
};

const toTransport = (t: Partial<Transport>, fallbackDate: string): Transport => ({
    type: 'One-Way',
    mode: 'Flight',
    provider: '',
    identifier: '',
    confirmationCode: '',
    origin: '',
    destination: '',
    departureDate: fallbackDate,
    departureTime: '10:00',
    arrivalDate: t.departureDate || fallbackDate,
    arrivalTime: '14:00',
    reason: 'Personal',
    ...t,
    id: t.id || uid(),
    itineraryId: t.itineraryId || uid(),
});

const toStay = (a: Partial<Accommodation>, destination: string, start: string, end: string): Accommodation => ({
    name: 'Stay',
    type: 'Hotel',
    address: destination,
    checkInDate: start,
    checkInTime: '15:00',
    checkOutDate: end,
    checkOutTime: '11:00',
    ...a,
    id: a.id || uid(),
});

const toActivity = (a: Partial<Activity>, fallbackDate: string): Activity => ({
    date: fallbackDate,
    time: '10:00',
    title: 'Activity',
    type: 'Activity',
    ...a,
    id: a.id || uid(),
});

/**
 * Data and actions for the New Trips page: trips and members, plus every write (create, edit, move
 * between columns, archive and restore, delete). Writes update the board at once and reload from the
 * server if they fail.
 */
export const useTripsData = () => {
    const [trips, setTrips] = useState<Trip[]>([]);
    const [users, setUsers] = useState<User[]>([]);
    const [entitlements, setEntitlements] = useState<EntitlementType[]>([]);
    const [savedCompanions, setSavedCompanions] = useState<TripCompanion[]>([]);
    const [brandfetchApiKey, setBrandfetchApiKey] = useState<string | undefined>(undefined);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    // Undo runs from an old render, so writes read the latest trips through a ref, never a closure.
    const tripsRef = useRef<Trip[]>([]);
    tripsRef.current = trips;
    const usersRef = useRef<User[]>([]);
    usersRef.current = users;
    const [leave, setLeave] = useState<LeaveEntry[]>([]);

    const load = useCallback(async () => {
        try {
            const [t, u, settings, ents, lv] = await Promise.all([
                dataService.getTrips(),
                dataService.getUsers(),
                // Logos, leave types and leave are optional: a failure never blocks the board.
                dataService.getWorkspaceSettings().catch(() => null),
                dataService.getEntitlementTypes().catch(() => [] as EntitlementType[]),
                dataService.getLeave().catch(() => [] as LeaveEntry[]),
            ]);
            setTrips(t || []);
            setLeave(lv || []);
            setUsers(u || []);
            setEntitlements(ents || []);
            setSavedCompanions(settings?.savedCompanions || []);
            setBrandfetchApiKey(settings?.brandfetchApiKey || undefined);
            setError(null);
        } catch (e) {
            console.error('Trips: failed to load', e);
            setError("Couldn't load your trips. Check your connection and try again.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { void load(); }, [load]);
    useEffect(() => {
        const onUpdate = (e: Event) => { if (affectsCollections(e, ['trips', 'users', 'leave', 'settings'])) void load(); };
        window.addEventListener('wandergrid_db_updated', onUpdate);
        return () => window.removeEventListener('wandergrid_db_updated', onUpdate);
    }, [load]);

    const today = todayISO();

    // Bundle-only records never appear. Cancelled trips are kept out of the board and shown on their own.
    const board = useMemo(() => trips.filter(t => t.status !== 'Cancelled' && isRealTrip(t)), [trips]);
    const cancelled = useMemo(() => trips.filter(t => t.status === 'Cancelled' && isRealTrip(t)), [trips]);
    const active = useMemo(() => board.filter(t => !t.archived), [board]);
    const archived = useMemo(() => board.filter(t => t.archived), [board]);

    const columns = useMemo(() => {
        const out: Record<TripBucket, Trip[]> = { planned: [], confirmed: [], past: [] };
        active.forEach(t => out[bucketOf(t, today)].push(t));
        const byStart = (a: Trip, b: Trip) => (a.startDate || '').localeCompare(b.startDate || '');
        out.planned.sort(byStart);
        out.confirmed.sort(byStart);
        out.past.sort((a, b) => (b.endDate || b.startDate || '').localeCompare(a.endDate || a.startDate || ''));
        return out;
    }, [active, today]);

    const years = useMemo(() => {
        const set = new Set<string>();
        board.forEach(t => [t.startDate, t.endDate].forEach(d => { const y = (d || '').slice(0, 4); if (/^\d{4}$/.test(y)) set.add(y); }));
        return Array.from(set).sort((a, b) => b.localeCompare(a));
    }, [board]);

    const stats = useMemo(() => {
        const coming = columns.confirmed.length + columns.planned.length;
        const days = [...columns.confirmed, ...columns.planned].reduce((sum, t) => sum + tripDays(t), 0);
        const places = new Set<string>();
        active.forEach(t => destinationsOf(t).forEach(d => places.add(d.toLowerCase())));
        return { coming, days, places: places.size };
    }, [columns, active]);

    const replace = (next: Trip) => setTrips(prev => prev.map(t => (t.id === next.id ? next : t)));

    /** Saves the leave changes a trip save implies (see leaveChangesFor). A failure says so but keeps the trip. */
    const syncLeave = async (saved: Trip, before: Trip | undefined, draft: TripDraft) => {
        try {
            const current = await dataService.getLeave();
            const { upsert, remove } = leaveChangesFor(saved, before, draft, current, usersRef.current);
            if (upsert.length || remove.length) {
                await dataService.applyBatch({ upsertLeave: upsert, deleteLeave: remove });
                // The Move dates preview that may follow reads this list.
                setLeave(await dataService.getLeave());
            }
        } catch (e) {
            toast.error(errorMessage(e, "The trip was saved, but its leave wasn't. Set it on the Calendar."));
        }
    };
    const guarded = async <T,>(run: () => Promise<T>): Promise<T> => {
        try {
            return await run();
        } catch (e) {
            void load();
            throw e;
        }
    };

    const create = useCallback(async (draft: TripDraft): Promise<Trip> => {
        const name = draft.name.trim();
        const destination = draft.destination.trim();
        const start = draft.startDate;
        const end = draft.endDate || draft.startDate;
        const payload: Trip = {
            id: draft.tripId ?? uid(),
            name,
            location: destination,
            startDate: start,
            endDate: end,
            status: draft.status,
            classification: draft.classification || 'Personal',
            excludeCostsFromAnalytics: draft.excludeCostsFromAnalytics || undefined,
            participants: draft.participants,
            companions: draft.companions?.length ? draft.companions : undefined,
            notes: draft.notes?.trim() || undefined,
            hugeicon: draft.icon || undefined,
            hugeiconData: draft.icon ? draft.iconData : undefined,
            privacy: draft.privacy,
            coordinates: draft.coordinates,
            locations: destination
                ? [{ id: uid(), name: destination, startDate: start, endDate: end, coordinates: draft.coordinates }]
                : [],
            transports: (draft.transports || []).map(t => toTransport(t, start)),
            accommodations: (draft.stays || []).map(a => toStay(a, destination, start, end)),
            activities: (draft.activities || []).map(a => toActivity(a, start)),
        };
        const optimisticTrip = withIntent(payload);
        setTrips(prev => [...prev.filter(t => t.id !== optimisticTrip.id), optimisticTrip]);
        let saved: Trip;
        try {
            saved = await guarded(() => saveDraftTrip(optimisticTrip, draft, true));
        } catch (e) {
            setTrips(prev => prev.filter(t => t.id !== optimisticTrip.id));
            throw e;
        }
        replace(saved);
        await syncLeave(saved, undefined, draft);
        syncStops(saved);
        return saved;
    }, []);

    const update = useCallback(async (trip: Trip, draft: TripDraft): Promise<Trip> => {
        const destination = draft.destination.trim();
        const start = draft.startDate;
        const end = draft.endDate || draft.startDate;
        const destinationChanged = trip.location.trim() !== destination || Boolean(draft.coordinates && draft.coordinates !== trip.coordinates);
        // Only the trip's own dates change here; moving what is planned on it is a separate, previewed step (WG-10,
        // utils/tripShift.ts planShift) that the trip pages offer after the save.
        const stops = trip.locations || [];
        // A changed destination replaces the first stop (and is geocoded on save); later stops stay.
        const locations = destinationChanged
            ? [...(destination ? [{ id: uid(), name: destination, startDate: start, endDate: end, coordinates: draft.coordinates }] : []), ...stops.slice(1)]
            : stops;
        const drafted: Trip = {
            ...trip,
            name: draft.name.trim(),
            location: destination,
            startDate: start,
            endDate: end,
            status: draft.status,
            classification: draft.classification || 'Personal',
            excludeCostsFromAnalytics: draft.excludeCostsFromAnalytics || undefined,
            participants: draft.participants,
            companions: draft.companions?.length ? draft.companions : undefined,
            notes: draft.notes?.trim() || undefined,
            hugeicon: draft.icon || undefined,
            hugeiconData: draft.icon ? draft.iconData : undefined,
            privacy: draft.privacy ?? trip.privacy,
            coordinates: draft.coordinates ?? trip.coordinates,
            locations,
            transports: draft.transports ? draft.transports.map(t => toTransport(t, start)) : trip.transports,
            accommodations: draft.stays ? draft.stays.map(a => toStay(a, destination, start, end)) : trip.accommodations,
            activities: draft.activities ? draft.activities.map(a => toActivity(a, start)) : trip.activities,
        };
        const next = withIntent(drafted, trip);
        replace(next);
        const saved = await guarded(() => saveDraftTrip(next, draft, false));
        replace(saved);
        await syncLeave(saved, trip, draft);
        syncStops(saved, trip);
        return saved;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]);

    /** A copy of a trip as a new Planned trip, with new ids throughout, linked to no import or Trip Studio draft. */
    const duplicate = useCallback(async (trip: Trip): Promise<Trip> => {
        const itineraries = new Map<string, string>();
        const copy: Trip = {
            ...trip,
            id: uid(),
            name: `${trip.name} (copy)`,
            originalName: undefined,
            version: undefined,
            status: 'Planning',
            intent: 'planned',
            archived: false,
            locations: (trip.locations || []).map(l => ({ ...l, id: uid() })),
            transports: (trip.transports || []).map(t => {
                const old = t.itineraryId;
                if (!itineraries.has(old)) itineraries.set(old, uid());
                return { ...t, id: uid(), itineraryId: itineraries.get(old)! };
            }),
            accommodations: (trip.accommodations || []).map(a => ({ ...a, id: uid() })),
            activities: (trip.activities || []).map(a => ({ ...a, id: uid() })),
            packingList: (trip.packingList || []).map(p => ({ ...p, id: uid() })),
            // The copy is its own trip: it drops the import's external id, so re-importing that file (or making the
            // Trip Studio draft again) still updates the original only, and the copy shows no "Open in Trip Studio".
            ...(trip.plan?.source?.externalId ? { plan: { ...trip.plan, source: { ...trip.plan.source, externalId: undefined } } } : {}),
        };
        setTrips(prev => [...prev, copy]);
        let saved: Trip;
        try {
            saved = await guarded(() => dataService.addTrip(copy));
        } catch (e) {
            setTrips(prev => prev.filter(t => t.id !== copy.id));
            throw e;
        }
        replace(saved);
        return saved;
    }, []);

    /** Saves a change to part of a trip (packing list, notes, an activity) without touching the rest. */
    const patch = useCallback(async (id: string, changes: Partial<Trip>, { optimistic = true } = {}): Promise<Trip | undefined> => {
        const current = tripsRef.current.find(t => t.id === id);
        if (!current) return undefined;
        const next = { ...current, ...changes };
        if (optimistic) replace(next);
        const saved = await guarded(() => dataService.updateTrip(next));
        replace(saved);
        return saved;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]);

    /**
     * WG-10: applies a previewed proposal (utils/proposal.ts) to the trip and its leave in one atomic, version-checked
     * save. It is refused when any field it changes was edited since the preview; the trip keeps it in its history.
     */
    const applyChange = useCallback(async (proposal: Proposal): Promise<ChangeRecord> => {
        const current = tripsRef.current.find(t => t.id === proposal.tripId);
        if (!current) throw new Error('This trip is no longer here.');
        const out = applyProposal(proposal, { trip: current, leave: await dataService.getLeave() }, Date.now(), sessionUserId());
        await guarded(() => dataService.applyBatch({ upsertTrips: [out.trip], upsertLeave: out.leave, idempotencyKey: `change:${proposal.id}` }, { skipGeocoding: true }));
        replace(out.trip);
        if (out.leave.length) setLeave(prev => prev.map(e => out.leave.find(x => x.id === e.id) || e));
        void load();
        return out.record;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]);

    /** Undoes an applied change, keeping any field edited since (utils/proposal.ts undoChange). Returns how many fields were kept. */
    const undoTripChange = useCallback(async (tripId: string, recordId: string): Promise<{ reverted: number; kept: number }> => {
        const current = tripsRef.current.find(t => t.id === tripId);
        if (!current) throw new Error('This trip is no longer here.');
        const out = undoChange(recordId, { trip: current, leave: await dataService.getLeave() }, Date.now());
        await guarded(() => dataService.applyBatch({ upsertTrips: [out.trip], upsertLeave: out.leave, idempotencyKey: `undo:${recordId}` }, { skipGeocoding: true }));
        replace(out.trip);
        if (out.leave.length) setLeave(prev => prev.map(e => out.leave.find(x => x.id === e.id) || e));
        void load();
        return { reverted: out.reverted.length, kept: out.kept.length };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]);

    /** Puts a trip in a column by changing its status. Returns the status it had, for undo. */
    const setStatus = useCallback(async (id: string, status: Trip['status']): Promise<Trip['status'] | undefined> => {
        const current = tripsRef.current.find(t => t.id === id);
        if (!current || current.status === status) return current?.status;
        const next = withIntent({ ...current, status }, current);
        replace(next);
        replace(await guarded(() => dataService.updateTrip(next)));
        return current.status;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]);

    const moveTo = useCallback((id: string, bucket: TripBucket) => setStatus(id, BUCKET_STATUS[bucket]), [setStatus]);

    const setArchived = useCallback(async (ids: string[], archivedFlag: boolean) => {
        const wanted = new Set(ids);
        setTrips(prev => prev.map(t => (wanted.has(t.id) ? { ...t, archived: archivedFlag } : t)));
        await guarded(() => dataService.setTripsArchived(ids, archivedFlag));
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]);

    const remove = useCallback(async (id: string) => {
        setTrips(prev => prev.filter(t => t.id !== id));
        await guarded(() => dataService.deleteTrip(id));
        // Its leave stays (the time off may still happen) but no longer points at a trip that is gone.
        try {
            const orphans = (await dataService.getLeave()).filter(e => e.tripId === id).map(e => ({ ...e, tripId: undefined }));
            if (orphans.length) await dataService.applyBatch({ upsertLeave: orphans });
        } catch { /* the link is only a pointer; the calendar copes with a missing trip */ }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [load]);

    /** The leave entry the trip form shows for a trip: the traveller's linked entry. */
    const linkedLeaveOf = useCallback((trip: Trip): LeaveEntry | undefined => {
        const who = leaveMemberOf(trip.participants || []);
        return leave.find(e => e.tripId === trip.id && e.memberId === who);
    }, [leave]);

    return { trips, users, savedCompanions, entitlements, leave, linkedLeaveOf, brandfetchApiKey, loading, error, reload: load, today, active, archived, cancelled, columns, years, stats, create, update, patch, duplicate, applyChange, undoTripChange, setStatus, moveTo, setArchived, remove };
};

export type TripsData = ReturnType<typeof useTripsData>;
