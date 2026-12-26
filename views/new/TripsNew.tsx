import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Trip } from '../../types';
import { useTripsData, type TripDraft } from '../../hooks/useTripsData';
import { canMoveTo, sortTrips, tripMatches, tripYears, type TripBucket, type TripSort } from '../../utils/tripsModel';
import { TRIP_CLASSIFICATIONS, tripClassification } from '../../utils/tripPeople';
import { errorMessage, toast } from '../../services/toast';
import { RpEmpty, useIsMobile } from '../../components/new/ui';
import {
    ActiveFilterChips,
    FilterControl,
    FilterOptionGroup,
    FilterSection,
    OverflowMenu,
    PrimaryButton,
    SegmentedControl,
    SelectMenu,
    type ActiveFilterChip,
    type OverflowMenuItem,
} from '../../components/new/controls';
import { MobileNavBar } from '../../components/new/mobile/MobileNavBar';
import { RpKpi } from '../../components/new/atlas/AtlasParts';
import { useUndoToast } from '../../components/new/UndoToast';
import { TripBoard } from '../../components/new/trips/TripBoard';
import { CAP } from '../../components/new/trips/CappedTrips';
import { TripList } from '../../components/new/trips/TripList';
import { BUCKET_LABEL, type TripActions } from '../../components/new/trips/TripCard';
import { TripDetailsModal, type TripOrigin } from '../../components/new/trips/TripDetailsModal';
import { DeleteTripSheet, TripSheet, type TripSheetTarget } from '../../components/new/trips/TripSheets';
import { OfflinePacksSheet } from '../../components/new/trips/OfflinePacksSheet';
import { useOfflinePacks, useOnline } from '../../hooks/useOfflinePacks';
import { getPack, removePack, savePack, syncPacks } from '../../services/offlinePack';
import { LeavePlanSheet } from '../../components/new/trips/LeavePlanSheet';
import { LeavePlannerContext, addStarterLeaveType, takeLeave, useLeavePlanner } from '../../hooks/useLeavePlanner';
import { openPage } from '../../utils/appNavigation';
import { BookingImportSheet, type BookingImportResult } from '../../components/new/trips/BookingImportSheet';
import type { TripImportResult } from '../../components/new/trips/TripImportSheet';
import { ItineraryAiGuide } from '../../components/new/trips/ItineraryAiGuide';
// The importer carries the file checks (zod); it loads when first opened.
const TripImportSheet = lazy(() => import('../../components/new/trips/TripImportSheet'));
const ShiftDatesSheet = lazy(() => import('../../components/new/trip/ShiftDatesSheet'));
import { afterDateChange, type ShiftPreset } from '../../utils/tripShift';
import { dataService } from '../../services/mockDb';
import { ArrowDown, ArrowUpRight, CalendarBlank, Compass, DownloadSimple, Envelope, Kanban, List, MagnifyingGlass, MapPin, MapTrifold, Plus, Receipt, Stack, Suitcase, Tag, UploadSimple, X } from '../../components/ui/hugeicons';
import { cn } from '../../utils/cn';

/**
 * TripsNew (UI_UX_DESIGN_REFERENCE.md §5.0): the redesigned trip planner at /trips-new. The features
 * come from the data layer (useTripsData: trips and members, status, archive, create, edit, delete);
 * the layout is new: a board of trips by status (or a list), drag to change status with undo,
 * Archive and Delete drop zones, and one sheet to create or edit a trip.
 */

interface TripsNewProps {
    memberId: string;
    /** Kept for migration: same props as the original Planner. Opens a trip's page. */
    onTripClick?: (tripId: string) => void;
    /** Opens Trip Studio (docs/TRIP_STUDIO.md) from the toolbar. */
    onOpenStudio?: () => void;
}

type View = 'board' | 'rows' | 'list';
const VIEW_KEY = 'wandergrid_trips_new_view';
const STAGE_KEY = 'wandergrid_trips_new_stage';
const SORT_KEY = 'wandergrid_trips_new_sort';

type Scope = 'active' | 'archived' | 'cancelled';
const SORTS: { id: TripSort; label: string; icon: typeof Tag }[] = [
    { id: 'date', label: 'Date', icon: CalendarBlank },
    { id: 'name', label: 'Name', icon: Tag },
    { id: 'destination', label: 'Destination', icon: MapTrifold },
    { id: 'length', label: 'Longest first', icon: ArrowDown },
    { id: 'cost', label: 'Most expensive', icon: Receipt },
];
const readSort = (): TripSort => {
    try {
        const v = localStorage.getItem(SORT_KEY);
        return SORTS.some(o => o.id === v) ? (v as TripSort) : 'date';
    } catch { return 'date'; }
};
const NEW_TRIP_EVENT = 'rp:new-trip';

const readView = (): View => {
    try {
        const v = localStorage.getItem(VIEW_KEY);
        return v === 'list' || v === 'rows' ? v : 'board';
    } catch { return 'board'; }
};
const readStage = (): TripBucket => {
    try {
        const v = localStorage.getItem(STAGE_KEY);
        return v === 'planned' || v === 'past' ? v : 'confirmed';
    } catch { return 'confirmed'; }
};


const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-canvas active:scale-[0.97]';

export const TripsNew: React.FC<TripsNewProps> = ({ memberId, onTripClick, onOpenStudio }) => {
    const data = useTripsData();
    const undo = useUndoToast();
    // WG-10: after the trip form moves a trip's start, the preview of moving what is planned on it.
    const [shifting, setShifting] = useState<{ tripId: string; preset: ShiftPreset } | null>(null);
    const mobile = useIsMobile();
    const [view, setView] = useState<View>(readView);
    const [stage, setStage] = useState<TripBucket>(readStage);
    const [query, setQuery] = useState('');
    const [year, setYear] = useState('all');
    const [classification, setClassification] = useState<string>('all');
    const [scope, setScope] = useState<Scope>('active');
    const [sort, setSort] = useState<TripSort>(readSort);
    const changeSort = (next: TripSort) => {
        setSort(next);
        try { localStorage.setItem(SORT_KEY, next); } catch { /* storage unavailable */ }
    };
    const [searchOpen, setSearchOpen] = useState(false);
    // A long status shows its first few trips until you ask for all of them.
    const [expanded, setExpanded] = useState<Record<TripBucket, boolean>>({ planned: false, confirmed: false, past: false });
    const setBucketExpanded = (bucket: TripBucket, value: boolean) => setExpanded(e => ({ ...e, [bucket]: value }));
    const [detailsId, setDetailsId] = useState<string | null>(null);
    const [detailsOrigin, setDetailsOrigin] = useState<TripOrigin | null>(null);
    const [sheet, setSheet] = useState<TripSheetTarget | null>(null);
    const stagePickedRef = useRef(false);
    /** A leave entry the next new trip takes over (from "Plan a trip for these days" on the Calendar). */
    const linkLeave = useRef<string | null>(null);
    const [deleting, setDeleting] = useState<Trip | null>(null);
    const offline = useOfflinePacks(memberId);
    const online = useOnline();
    const [packsOpen, setPacksOpen] = useState(false);
    const [packTripId, setPackTripId] = useState<string | null>(null);
    const savedTrip = packTripId ? getPack(memberId, packTripId)?.trip : undefined;
    // A saved copy of a trip that is now different follows it, while there is a connection to read the change from.
    useEffect(() => { if (online && data.trips.length) syncPacks(memberId, data.trips); }, [memberId, online, data.trips]);
    const planner = useLeavePlanner(data.trips, data.users, data.entitlements);
    const [leaveTripId, setLeaveTripId] = useState<string | null>(null);
    const leaveTrip = leaveTripId ? data.trips.find(t => t.id === leaveTripId) ?? null : null;
    const [bookingOpen, setBookingOpen] = useState(false);
    const [planImport, setPlanImport] = useState<'closed' | 'open' | 'mounted'>('closed');
    const [aiGuide, setAiGuide] = useState(false);

    const changeView = (next: View) => {
        setView(next);
        try { localStorage.setItem(VIEW_KEY, next); } catch { /* storage unavailable */ }
    };
    const changeStage = (next: TripBucket) => {
        setStage(next);
        try { localStorage.setItem(STAGE_KEY, next); } catch { /* storage unavailable */ }
    };

    // "New trip" from the shell's quick actions: on arrival (?new=1) or while already on this page.
    useEffect(() => {
        try {
            const url = new URL(window.location.href);
            if (url.searchParams.get('new') === '1') {
                // A suggested break and place (Where next ideas) arrive as ?start=&end=&to=.
                const start = url.searchParams.get('start') || '', end = url.searchParams.get('end') || '', to = url.searchParams.get('to') || '';
                // Leave planned on the Calendar with no trip yet: the new trip takes it over (?leave=<entry id>).
                linkLeave.current = url.searchParams.get('leave') || null;
                ['new', 'start', 'end', 'to', 'leave'].forEach(k => url.searchParams.delete(k));
                window.history.replaceState({}, '', url.pathname + url.search);
                const iso = /^\d{4}-\d{2}-\d{2}$/;
                const prefill = {
                    ...(iso.test(start) ? { startDate: start } : {}), ...(iso.test(end) ? { endDate: end } : {}),
                    ...(to ? { destination: to.slice(0, 80), name: to.slice(0, 80) } : {}),
                };
                setSheet({ kind: 'create', bucket: 'planned', prefill: Object.keys(prefill).length ? prefill : undefined });
            }
        } catch { /* ignore */ }
        const onNew = () => setSheet({ kind: 'create', bucket: 'planned' });
        window.addEventListener(NEW_TRIP_EVENT, onNew);
        return () => window.removeEventListener(NEW_TRIP_EVENT, onNew);
    }, []);

    const filterTrips = useCallback(
        (list: Trip[]) => list.filter(t => tripMatches(t, query)
            && (year === 'all' || tripYears(t).includes(year))
            && (classification === 'all' || tripClassification(t) === classification)),
        [query, year, classification]
    );
    const columns = useMemo(() => ({
        planned: sortTrips(filterTrips(data.columns.planned), sort),
        confirmed: sortTrips(filterTrips(data.columns.confirmed), sort),
        past: sortTrips(filterTrips(data.columns.past), sort),
    }), [data.columns, filterTrips, sort]);
    const archived = useMemo(() => sortTrips(filterTrips(data.archived), sort), [data.archived, filterTrips, sort]);
    const cancelled = useMemo(() => sortTrips(filterTrips(data.cancelled), sort), [data.cancelled, filterTrips, sort]);
    const showArchived = scope !== 'active';
    // Leaving a view empty (the last trip restored) goes back to the board.
    useEffect(() => {
        if ((scope === 'archived' && data.archived.length === 0) || (scope === 'cancelled' && data.cancelled.length === 0)) setScope('active');
    }, [scope, data.archived.length, data.cancelled.length]);
    // One-shot smart default: if the saved/default stage bucket is empty once trips load, pick the first non-empty bucket.
    useEffect(() => {
        if (stagePickedRef.current || data.loading || scope !== 'active') return;
        stagePickedRef.current = true;
        if (columns[stage].length > 0) return;
        const firstNonEmpty = (['confirmed', 'planned', 'past'] as TripBucket[]).find(b => columns[b].length > 0);
        if (firstNonEmpty) setStage(firstNonEmpty);
    }, [data.loading, scope, stage, columns]);
    const shown = columns.planned.length + columns.confirmed.length + columns.past.length;
    const filtering = Boolean(query.trim()) || year !== 'all' || classification !== 'all';
    const classificationsUsed = useMemo(() => {
        const set = new Set(data.active.map(t => tripClassification(t)));
        return TRIP_CLASSIFICATIONS.filter(c => set.has(c));
    }, [data.active]);

    const attempt = async (run: () => Promise<void>) => {
        try { await run(); } catch (e) { toast.error(errorMessage(e, "That didn't save. Try again.")); }
    };

    const move = (trip: Trip, bucket: TripBucket) => attempt(async () => {
        const can = canMoveTo(trip, bucket, data.today);
        if (!can.ok) { toast.info(can.reason); return; }
        // A trip moved into a long status must not land out of sight.
        if (columns[bucket].length >= CAP[bucket]) setBucketExpanded(bucket, true);
        const previous = await data.moveTo(trip.id, bucket);
        if (previous) undo.show(`Moved ${trip.name} to ${BUCKET_LABEL[bucket]}`, () => attempt(async () => { await data.setStatus(trip.id, previous); }));
    });
    const archive = (trip: Trip) => attempt(async () => {
        await data.setArchived([trip.id], true);
        undo.show(`Archived ${trip.name}`, () => attempt(() => data.setArchived([trip.id], false)));
    });
    const restore = (trip: Trip) => attempt(async () => {
        if (trip.status === 'Cancelled') {
            await data.setStatus(trip.id, 'Planning');
            undo.show(`Restored ${trip.name} as Planned`, () => attempt(async () => { await data.setStatus(trip.id, 'Cancelled'); }));
            return;
        }
        await data.setArchived([trip.id], false);
        undo.show(`Restored ${trip.name}`, () => attempt(() => data.setArchived([trip.id], true)));
    });
    const cancelTrip = (trip: Trip) => attempt(async () => {
        const previous = await data.setStatus(trip.id, 'Cancelled');
        undo.show(`Cancelled ${trip.name}`, () => attempt(async () => { if (previous) await data.setStatus(trip.id, previous); }));
    });
    const duplicateTrip = (trip: Trip) => attempt(async () => {
        const copy = await data.duplicate(trip);
        undo.show(`Duplicated ${trip.name}`, () => attempt(() => data.remove(copy.id)));
    });
    const openTrip = (trip: Trip) => { if (onTripClick) onTripClick(trip.id); };

    const planImported = ({ trip, previous }: TripImportResult) => {
        void data.reload();
        undo.show(previous ? `Imported the itinerary into ${trip.name}` : `Created ${trip.name}`, () => attempt(async () => {
            if (previous) await dataService.applyBatch({ upsertTrips: [previous] }, { skipGeocoding: true });
            else await dataService.applyBatch({ deleteTrips: [trip.id] });
            await data.reload();
        }), { duration: 10000, action: onTripClick ? { label: 'Open', icon: ArrowUpRight, onClick: () => onTripClick(trip.id) } : undefined });
    };
    const bookingImported = ({ trip, previous, adopted, added }: BookingImportResult) => {
        void data.reload();
        const what = `${added} ${added === 1 ? 'booking' : 'bookings'}`;
        undo.show(previous ? `Added ${what} to ${trip.name}` : `Created ${trip.name} with ${what}`, () => attempt(async () => {
            if (previous) await dataService.applyBatch({ upsertTrips: [previous], upsertFlights: adopted }, { skipGeocoding: true });
            else await dataService.applyBatch({ deleteTrips: [trip.id], upsertFlights: adopted });
            await data.reload();
        }), { duration: 8000, action: onTripClick ? { label: 'Open', icon: ArrowUpRight, onClick: () => onTripClick(trip.id) } : undefined });
    };
    const confirmDelete = (trip: Trip) => attempt(async () => {
        await data.remove(trip.id);
        setDeleting(null);
        setSheet(null);
        setDetailsId(null);
    });

    const toggleOffline = async (trip: Trip) => {
        if (offline.has(trip.id)) { removePack(memberId, trip.id); toast.info('Trip removed from this device'); return; }
        toast.info('Saving trip for offline...', { key: 'offline-save', duration: 0 });
        try {
            const meta = await savePack(memberId, trip);
            toast.success(meta.tiles ? `Trip saved for offline, with ${meta.tiles} map tiles` : 'Trip saved for offline', { key: 'offline-save' });
        } catch (e) {
            toast.dismiss('offline-save');
            toast.error(errorMessage(e, "Couldn't save it for offline."));
        }
    };
    const actions: TripActions = {
        onDetails: (trip, from) => {
            setDetailsOrigin(from ? { x: from.left + from.width / 2, y: from.top + from.height / 2, width: from.width } : null);
            setDetailsId(trip.id);
        },
        onEdit: trip => setSheet({ kind: 'edit', trip }),
        onOpenTrip: openTrip,
        onMove: move,
        onArchive: archive,
        onRestore: restore,
        onDuplicate: duplicateTrip,
        onCancel: cancelTrip,
        onDelete: setDeleting,
        onToggleOffline: (trip: Trip) => { void toggleOffline(trip); },
        isOffline: (trip: Trip) => offline.has(trip.id),
        onPlanLeave: (trip: Trip) => setLeaveTripId(trip.id),
    };

    const detailsTrip = detailsId ? data.trips.find(t => t.id === detailsId) ?? null : null;

    const dragEnabled = !mobile && view !== 'list' && scope === 'active';
    const years = data.years;
    const flat = scope === 'archived' ? archived : cancelled;
    const sortLabel = SORTS.find(o => o.id === sort)!.label;
    const visibleCount = showArchived ? flat.length : shown;

    const clearFilters = () => {
        setQuery('');
        setYear('all');
        setClassification('all');
        setScope('active');
        changeSort('date');
        setSearchOpen(false);
    };

    const tripActiveChips: ActiveFilterChip[] = [];
    if (scope !== 'active') tripActiveChips.push({ id: 'scope', label: scope === 'archived' ? 'Archived' : 'Cancelled', onRemove: () => setScope('active') });
    if (year !== 'all') tripActiveChips.push({ id: 'year', label: year, onRemove: () => setYear('all') });
    if (classification !== 'all') tripActiveChips.push({ id: 'classification', label: classification, onRemove: () => setClassification('all') });
    if (sort !== 'date') tripActiveChips.push({ id: 'sort', label: `Sort: ${sortLabel}`, onRemove: () => changeSort('date') });
    if (query.trim()) tripActiveChips.push({ id: 'query', label: `"${query.trim()}"`, onRemove: () => { setQuery(''); setSearchOpen(false); } });

    const tripsOverflowItems: OverflowMenuItem[] = [
        ...(offline.packs.length > 0 ? [{ id: 'offline', label: 'Saved for offline', icon: DownloadSimple, onSelect: () => setPacksOpen(true) }] : []),
        { id: 'booking', label: 'Import a booking', icon: Envelope, onSelect: () => setBookingOpen(true) },
        { id: 'itinerary', label: 'Import itinerary', icon: UploadSimple, onSelect: () => setPlanImport('open') },
        ...(onOpenStudio ? [{ id: 'studio', label: 'Explore in Trip Studio', icon: Compass, separated: true, onSelect: onOpenStudio }] : []),
    ];

    const filterControl = (
        <FilterControl
            activeCount={tripActiveChips.length}
            title="Filter trips"
            onReset={clearFilters}
            resultCount={visibleCount}
            resultNoun={{ one: 'trip', many: 'trips' }}
        >
            {data.archived.length > 0 || data.cancelled.length > 0 ? (
                <FilterSection title="Scope">
                    <FilterOptionGroup<Scope>
                        label="Trip scope"
                        value={scope}
                        onChange={setScope}
                        columns={2}
                        options={[
                            { value: 'active', label: 'Active', count: data.active.length },
                            ...(data.archived.length > 0 ? [{ value: 'archived' as const, label: 'Archived', count: data.archived.length }] : []),
                            ...(data.cancelled.length > 0 ? [{ value: 'cancelled' as const, label: 'Cancelled', count: data.cancelled.length }] : []),
                        ]}
                    />
                </FilterSection>
            ) : null}

            {years.length > 1 ? (
                <FilterSection title="Year">
                    <SelectMenu<string>
                        size="sm"
                        label="Filter by year"
                        value={year}
                        onChange={setYear}
                        className="w-full justify-between"
                        options={[
                            { value: 'all', label: 'All years' },
                            ...years.map(y => ({ value: y, label: y })),
                        ]}
                    />
                </FilterSection>
            ) : null}

            {classificationsUsed.length > 1 ? (
                <FilterSection title="Type">
                    <FilterOptionGroup<string>
                        label="Trip type"
                        value={classification}
                        onChange={setClassification}
                        columns={2}
                        options={[
                            { value: 'all', label: 'All types' },
                            ...classificationsUsed.map(c => ({ value: c, label: c })),
                        ]}
                    />
                </FilterSection>
            ) : null}

            <FilterSection title="Sort">
                <SelectMenu<TripSort>
                    size="sm"
                    label="Sort trips"
                    value={sort}
                    onChange={changeSort}
                    className="w-full justify-between"
                    options={SORTS.map(o => ({ value: o.id, label: o.label, icon: o.icon }))}
                />
            </FilterSection>

            {mobile ? (
                <FilterSection title="Layout">
                    <FilterOptionGroup<View>
                        label="Trips layout"
                        value={view}
                        onChange={changeView}
                        columns={2}
                        options={[
                            { value: 'board', label: 'Columns' },
                            { value: 'rows', label: 'Rows' },
                            { value: 'list', label: 'List' },
                        ]}
                    />
                </FilterSection>
            ) : null}
        </FilterControl>
    );

    return (
        <LeavePlannerContext.Provider value={planner}>
        <div className="custom-scrollbar h-full overflow-y-auto overflow-x-clip px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16">
            <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-5">
                <MobileNavBar
                    variant="root"
                    title="Trips"
                    trailing={
                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                aria-label="Search trips"
                                aria-pressed={searchOpen}
                                onClick={() => setSearchOpen(o => !o)}
                                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                <MagnifyingGlass size={18} aria-hidden />
                            </button>
                            <OverflowMenu label="More trip actions" items={tripsOverflowItems} />
                            <PrimaryButton iconOnly icon={Plus} label="New trip" onClick={() => setSheet({ kind: 'create', bucket: 'planned' })} />
                        </div>
                    }
                />
                <div className="hidden items-center justify-between gap-3 md:flex">
                    <h1 className="text-[2rem] font-semibold leading-[1.04] tracking-[-0.025em] text-rp-ink sm:text-[2.34rem]">Trips</h1>
                    <div className="flex items-center gap-2">
                        <SegmentedControl<View>
                            label="Trips layout"
                            value={view}
                            onChange={changeView}
                            options={[
                                { value: 'board', label: 'Columns', icon: Kanban },
                                { value: 'rows', label: 'Rows', icon: Stack },
                                { value: 'list', label: 'List', icon: List },
                            ]}
                        />
                        <button
                            type="button"
                            aria-label="Search trips"
                            aria-pressed={searchOpen}
                            onClick={() => setSearchOpen(o => !o)}
                            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                        >
                            <MagnifyingGlass size={18} aria-hidden />
                        </button>
                        <OverflowMenu label="More trip actions" items={tripsOverflowItems} />
                        <PrimaryButton icon={Plus} onClick={() => setSheet({ kind: 'create', bucket: 'planned' })}>New trip</PrimaryButton>
                    </div>
                </div>

                {data.error ? (
                    <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">
                        <RpEmpty title="Couldn't load your trips" action={
                            <div className="flex flex-wrap items-center justify-center gap-2">
                                <button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink')} onClick={() => void data.reload()}>Try again</button>
                                {offline.packs.length > 0 ? <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => setPacksOpen(true)}><DownloadSimple size={16} aria-hidden /> Open saved trips</button> : null}
                            </div>
                        }>
                            {data.error}
                        </RpEmpty>
                    </div>
                ) : null}

                <div className="grid grid-cols-3 items-start gap-3 lg:gap-6">
                    <StatTile><RpKpi accent="green" icon={Suitcase} value={data.stats.coming} label="Trips coming" /></StatTile>
                    <StatTile><RpKpi accent="ink" icon={CalendarBlank} value={data.stats.days} label="Days away" /></StatTile>
                    <StatTile><RpKpi accent="mustard" icon={MapPin} value={data.stats.places} label="Places" /></StatTile>
                </div>

                <section aria-label="Your trips" className="flex flex-col gap-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        {mobile && view === 'board' && scope === 'active' ? (
                            <SegmentedControl<TripBucket>
                                compact
                                label="Trip status"
                                value={stage}
                                onChange={changeStage}
                                options={(['planned', 'confirmed', 'past'] as TripBucket[]).map(b => ({
                                    value: b,
                                    label: BUCKET_LABEL[b],
                                    count: columns[b].length,
                                }))}
                            />
                        ) : (
                            <span className="rp-tabular px-1 text-xs font-medium text-rp-muted">
                                {scope === 'archived'
                                    ? `Archived (${archived.length})`
                                    : scope === 'cancelled'
                                        ? `Cancelled (${cancelled.length})`
                                        : `${shown} ${shown === 1 ? 'trip' : 'trips'}`}
                            </span>
                        )}
                        {filterControl}
                    </div>

                    {searchOpen || query ? (
                        <div className="flex min-h-11 items-center gap-2 rounded-full border border-rp-line bg-rp-surface px-4 rp-shadow-soft">
                            <MagnifyingGlass size={16} className="shrink-0 text-rp-muted" aria-hidden />
                            <input
                                type="search"
                                value={query}
                                onChange={e => setQuery(e.target.value)}
                                placeholder="Search trips"
                                aria-label="Search trips"
                                autoFocus={searchOpen && !query}
                                className="min-w-0 flex-1 bg-transparent text-base text-rp-ink outline-none placeholder:text-rp-muted md:text-sm"
                            />
                            <button
                                type="button"
                                aria-label="Close search"
                                onClick={() => { setQuery(''); setSearchOpen(false); }}
                                className="inline-flex size-8 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                            >
                                <X size={15} aria-hidden />
                            </button>
                        </div>
                    ) : null}

                    <ActiveFilterChips chips={tripActiveChips} onClearAll={clearFilters} />

                    {data.loading ? (
                        <div className="grid gap-3 md:grid-cols-3" aria-busy="true">
                            {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-36 animate-pulse rounded-rp-tile bg-rp-surface/70" />)}
                        </div>
                    ) : showArchived ? (
                        flat.length === 0 ? (
                            <EmptyCard>
                                <RpEmpty title={filtering ? `No ${scope} trips match` : `Nothing ${scope}`}>
                                    {filtering ? 'Try another search.' : scope === 'archived' ? 'Archived trips are kept here until you restore them.' : 'Cancelled trips are kept here until you restore or delete them.'}
                                </RpEmpty>
                            </EmptyCard>
                        ) : (
                            <TripList flat={flat} users={data.users} today={data.today} actions={actions} onAdd={() => undefined} />
                        )
                    ) : data.active.length === 0 ? (
                        <EmptyCard>
                            <RpEmpty title="No trips yet" action={<button type="button" onClick={() => setSheet({ kind: 'create', bucket: 'planned' })} className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}><Plus size={16} aria-hidden /> New trip</button>}>
                                Plan your first trip and it appears here.
                            </RpEmpty>
                        </EmptyCard>
                    ) : shown === 0 ? (
                        <EmptyCard>
                            <RpEmpty title="No trips match" action={<button type="button" onClick={() => { setQuery(''); setYear('all'); setClassification('all'); }} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Clear filters</button>}>
                                Try another search, year or classification.
                            </RpEmpty>
                        </EmptyCard>
                    ) : view === 'list' ? (
                        <TripList columns={columns} users={data.users} today={data.today} actions={actions} onAdd={() => undefined} expanded={expanded} onExpandedChange={setBucketExpanded} filtering={filtering} />
                    ) : (
                        <TripBoard
                            columns={columns}
                            users={data.users}
                            today={data.today}
                            actions={actions}
                            show={mobile && view === 'board' ? stage : 'all'}
                            layout={view === 'rows' ? 'rows' : 'columns'}
                            expanded={expanded}
                            onExpandedChange={setBucketExpanded}
                            filtering={filtering}
                            dragEnabled={dragEnabled}
                            onAdd={bucket => setSheet({ kind: 'create', bucket })}
                            onDropMove={move}
                            onDropArchive={archive}
                            onDropDelete={setDeleting}
                        />
                    )}
                </section>
            </div>

            <TripSheet
                target={sheet}
                trips={data.trips}
                users={data.users}
                savedCompanions={data.savedCompanions}
                entitlements={data.entitlements}
                currentUserId={memberId}
                brandfetchApiKey={data.brandfetchApiKey}
                linkedLeaveOf={data.linkedLeaveOf}
                onClose={() => setSheet(null)}
                onSave={async (draft: TripDraft, trip?: Trip) => {
                    if (trip) {
                        const saved = await data.update(trip, draft);
                        const preset = afterDateChange(trip, saved);
                        if (preset) setShifting({ tripId: saved.id, preset });
                        return;
                    }
                    const saved = await data.create(draft);
                    const entryId = linkLeave.current;
                    linkLeave.current = null;
                    const entry = entryId ? planner.leave.find(e => e.id === entryId) : undefined;
                    if (entry && !entry.tripId) {
                        try { await dataService.updateLeave({ ...entry, tripId: saved.id }); await planner.reloadLeave(); }
                        catch (e) { toast.error(errorMessage(e, "The trip was saved, but its leave wasn't linked. Link it from the Calendar.")); }
                    }
                }}
                onDelete={setDeleting}
                onOpenTrip={openTrip}
            />
            {shifting ? (
                <Suspense fallback={null}>
                    <ShiftDatesSheet
                        trip={data.trips.find(t => t.id === shifting.tripId) || null}
                        preset={shifting.preset}
                        leave={data.leave}
                        users={data.users}
                        onClose={() => setShifting(null)}
                        onApply={async proposal => {
                            const record = await data.applyChange(proposal);
                            undo.show(record.summary, () => attempt(async () => { await data.undoTripChange(proposal.tripId, record.id); }), { duration: 10000 });
                            return record;
                        }}
                        onUndo={id => data.undoTripChange(shifting.tripId, id)}
                    />
                </Suspense>
            ) : null}
            <TripDetailsModal
                trip={detailsTrip}
                origin={detailsOrigin}
                users={data.users}
                brandfetchApiKey={data.brandfetchApiKey}
                onClose={() => setDetailsId(null)}
                onEdit={trip => { setDetailsId(null); setSheet({ kind: 'edit', trip }); }}
                onOpenTrip={trip => { setDetailsId(null); openTrip(trip); }}
                onMove={move}
            />
            <>
                <OfflinePacksSheet
                    memberId={memberId}
                    open={packsOpen}
                    onClose={() => setPacksOpen(false)}
                    packs={offline.packs}
                    online={online}
                    canUpdate={id => data.trips.some(t => t.id === id)}
                    onOpen={id => { setPacksOpen(false); setPackTripId(id); }}
                    onUpdate={id => attempt(async () => {
                        const live = data.trips.find(t => t.id === id);
                        if (!live) return;
                        await savePack(memberId, live);
                        toast.success('Trip updated on this device');
                    })}
                    onRemove={id => { removePack(memberId, id); toast.info('Removed from this device'); }}
                />
                {savedTrip && <TripDetailsModal
                    trip={savedTrip}
                    origin={null}
                    users={data.users}
                    readOnly
                    onClose={() => setPackTripId(null)}
                    onEdit={() => undefined}
                    onOpenTrip={() => undefined}
                    onMove={() => undefined}
                />}
            </>
            <LeavePlanSheet
                trip={leaveTrip}
                planner={planner}
                entitlements={data.entitlements}
                onClose={() => setLeaveTripId(null)}
                onApply={(trip, id) => takeLeave(trip, id, data.entitlements, planner, undo)}
                onOpenCalendar={() => { setLeaveTripId(null); openPage('/calendar'); }}
                onCreateType={() => addStarterLeaveType(leaveTrip ? planner.memberFor(leaveTrip) : undefined, data.reload)}
            />
            {planImport !== 'closed' ? (
                <Suspense fallback={null}>
                    <TripImportSheet open={planImport === 'open'} trips={data.trips} onClose={() => setPlanImport('mounted')} onImported={planImported} onOpenTrip={onTripClick} onShowGuide={() => { setPlanImport('mounted'); setAiGuide(true); }} />
                </Suspense>
            ) : null}
            <ItineraryAiGuide open={aiGuide} onClose={() => setAiGuide(false)} onImport={() => { setAiGuide(false); setPlanImport('open'); }} />
            <BookingImportSheet open={bookingOpen} trips={data.trips} brandfetchApiKey={data.brandfetchApiKey} onClose={() => setBookingOpen(false)} onImported={bookingImported} />
            <DeleteTripSheet trip={deleting} onClose={() => setDeleting(null)} onConfirm={confirmDelete} />
            {undo.host}
        </div>
        </LeavePlannerContext.Provider>
    );
};

const StatTile: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="flex min-w-0 flex-col justify-center px-1">{children}</div>
);

const EmptyCard: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">{children}</div>
);

export default TripsNew;
