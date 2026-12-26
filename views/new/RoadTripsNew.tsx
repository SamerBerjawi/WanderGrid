import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Transport, Trip } from '../../types';
import { dataService } from '../../services/mockDb';
import { LAND_MODES, useRoadTripLog } from '../../hooks/useRoadTripLog';
import { errorMessage, toast } from '../../services/toast';
import { mapLink } from '../../utils/mapLinks';
import {
    SORT_LABEL, byCarrier, journeyMinutes, carrierLabel, groupJourneys, isIndependent, journeyStatus, sortJourneys,
    type JourneyGroup, type JourneyRecord, type JourneySortKey, type JourneyState,
} from '../../utils/journeysModel';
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
import { RpEmpty, RpSheet, useIsMobile } from '../../components/new/ui';
import { MobileNavBar } from '../../components/new/mobile/MobileNavBar';
import { openPage } from '../../utils/appNavigation';
import { useUndoToast } from '../../components/new/UndoToast';
import { TripMenu, type TripMenuItem } from '../../components/new/trips/TripMenu';
import { JourneyTable, type JourneyGrouping } from '../../components/new/journeys/JourneyTable';
import { JourneyHero } from '../../components/new/journeys/JourneyHero';
import { JourneyTimeline } from '../../components/new/journeys/JourneyTimeline';
import { RouteImportSheet } from '../../components/new/journeys/RouteImportSheet';
import { JourneySwitch } from '../../components/new/journeys/JourneySwitch';
import HoldButton from '../../components/kokonutui/hold-button';
import { MODE_LOOKS, modeLook } from '../../components/new/trips/transportModes';
import { JourneySheet } from '../../components/new/journeys/JourneySheet';
import { JourneyEditor, type JourneyEditorTarget } from '../../components/new/journeys/JourneyEditor';
import { ImportSheet, exportJourneys, type ExportFormat } from '../../components/new/journeys/JourneyTransfer';
import {
    ArrowDown, ArrowsClockwise, Path as Route, ChartBar, Copy, LinkSquare, Stack, Buildings, CalendarBlank, CheckSquare, Train, Clock, DownloadSimple, Funnel, Globe, MagnifyingGlass, PencilSimple, Plus, Suitcase, Trash, UploadSimple, X, XCircle,
} from '../../components/ui/hugeicons';
import { cn } from '../../utils/cn';
import { isRealTrip } from '../../utils/tripKind';

/**
 * RoadTripsNew (UI_UX_DESIGN_REFERENCE.md §5.4): the redesigned Road trips page at /roadtrips-new: trains,
 * buses, car rentals, your own car, cruises and ferries, in the same layout as FlightsNew. The features come
 * from the data layer (useRoadTripLog); the journey components are the ones the Flights page uses, in their
 * place-name (not IATA code) form.
 */

interface RoadTripsNewProps {
    /** Opens a trip's page (the sheet's "open trip" arrow). */
    onTripClick?: (tripId: string) => void;
}

const GROUP_KEY = 'wandergrid_roadtrips_new_group';
const TAB_KEY = 'wandergrid_roadtrips_new_tab';
type Tab = 'stats' | 'trips';
const readTab = (): Tab => { try { return localStorage.getItem(TAB_KEY) === 'stats' ? 'stats' : 'trips'; } catch { return 'trips'; } };
const SORT_KEY = 'wandergrid_roadtrips_new_sort';
const NEW_FLIGHT_EVENT = 'rp:new-roadtrip';
const NOUN = { one: 'Journey', many: 'journeys' };

const readGroup = (): JourneyGrouping => { try { const v = localStorage.getItem(GROUP_KEY); return v === 'year' || v === 'none' ? v : 'journey'; } catch { return 'journey'; } };
const readSort = (): { key: JourneySortKey; asc: boolean } => {
    try {
        const [key, dir] = (localStorage.getItem(SORT_KEY) || '').split(':');
        if (key in SORT_LABEL) return { key: key as JourneySortKey, asc: dir === 'asc' };
    } catch { /* storage unavailable */ }
    return { key: 'date', asc: false };
};

const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-canvas active:scale-[0.97]';

const STATES: { id: JourneyState; label: string }[] = [
    { id: 'scheduled', label: 'Scheduled' }, { id: 'travelling', label: 'On the way' }, { id: 'done', label: 'Arrived' }, { id: 'cancelled', label: 'Cancelled' },
];
const LENGTHS = [
    { id: 'short', label: 'Under 1 hour', test: (m: number) => m > 0 && m < 60 },
    { id: 'half', label: '1 to 4 hours', test: (m: number) => m >= 60 && m < 240 },
    { id: 'day', label: '4 to 12 hours', test: (m: number) => m >= 240 && m < 720 },
    { id: 'long', label: 'Over 12 hours', test: (m: number) => m >= 720 },
] as const;
const COSTS = [
    { id: 'none', label: 'No cost logged', test: (c: number) => !c },
    { id: 'low', label: 'Under 50', test: (c: number) => c > 0 && c < 50 },
    { id: 'mid', label: '50 to 200', test: (c: number) => c >= 50 && c < 200 },
    { id: 'high', label: '200 and over', test: (c: number) => c >= 200 },
] as const;
const SORTS: { key: JourneySortKey; asc: boolean; label: string; short: string }[] = [
    { key: 'date', asc: false, label: 'Date, newest first', short: 'Newest' },
    { key: 'date', asc: true, label: 'Date, oldest first', short: 'Oldest' },
    { key: 'journey', asc: true, label: 'Operator', short: 'Operator' },
    { key: 'route', asc: true, label: 'Route', short: 'Route' },
    { key: 'duration', asc: false, label: 'Longest first', short: 'Longest' },
    { key: 'distance', asc: false, label: 'Furthest first', short: 'Furthest' },
    { key: 'cost', asc: false, label: 'Most expensive', short: 'Priciest' },
];

/** The way back for a journey: the places swapped, a week later, the operator kept and everything personal to that flight cleared. */
const returnSeed = (f: Transport): Partial<Transport> => {
    const week = (d: string) => { const x = new Date(`${d || new Date().toISOString().slice(0, 10)}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 7); return x.toISOString().slice(0, 10); };
    return {
        mode: f.mode, provider: f.provider, providerCode: f.providerCode, origin: f.destination, destination: f.origin,
        departureDate: week(f.arrivalDate || f.departureDate), arrivalDate: week(f.arrivalDate || f.departureDate), travelClass: f.travelClass,
        confirmationCode: f.confirmationCode, departureTime: '10:00', arrivalTime: '14:00',
    };
};

const EmptyCard: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">{children}</div>;

export const RoadTripsNew: React.FC<RoadTripsNewProps> = ({ onTripClick }) => {
    const log = useRoadTripLog();
    const undo = useUndoToast();
    const mobile = useIsMobile();
    const [tab, setTab] = useState<Tab>(readTab);
    const changeTab = (t: Tab) => { setTab(t); try { localStorage.setItem(TAB_KEY, t); } catch { /* storage unavailable */ } };
    const [{ key: sortKey, asc: sortAsc }, setSort] = useState(readSort);
    const [grouping, setGrouping] = useState<JourneyGrouping>(readGroup);
    const changeGrouping = (g: JourneyGrouping) => { setGrouping(g); setExpanded(false); try { localStorage.setItem(GROUP_KEY, g); } catch { /* storage unavailable */ } };
    const [timelineId, setTimelineId] = useState<string | null>(null);
    const [searchOpen, setSearchOpen] = useState(false);
    const [statusFilter, setStatusFilter] = useState<JourneyState | 'all'>('all');
    const [noTrip, setNoTrip] = useState(false);
    const [operator, setOperator] = useState('all');
    const [length, setLength] = useState<'all' | typeof LENGTHS[number]['id']>('all');
    const [costBand, setCostBand] = useState<'all' | typeof COSTS[number]['id']>('all');
    const [modeFilter, setModeFilter] = useState<'all' | typeof LAND_MODES[number]>('all');
    const [expanded, setExpanded] = useState(false);
    const [detailId, setDetailId] = useState<string | null>(null);
    const [editor, setEditor] = useState<JourneyEditorTarget | null>(null);
    const [importOpen, setImportOpen] = useState(false);
    const [routeOpen, setRouteOpen] = useState(false);
    const [selecting, setSelecting] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [deleting, setDeleting] = useState<JourneyRecord[] | null>(null);
    const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

    const changeSort = (key: JourneySortKey, asc: boolean) => { setSort({ key, asc }); try { localStorage.setItem(SORT_KEY, `${key}:${asc ? 'asc' : 'desc'}`); } catch { /* storage unavailable */ } };
    const headerSort = (key: JourneySortKey) => changeSort(key, key === sortKey ? !sortAsc : key === 'date' || key === 'duration' || key === 'distance' || key === 'cost' ? false : true);

    // "New flight" from the shell's quick actions: on arrival (?new=1) or while already on this page.
    useEffect(() => {
        try {
            const url = new URL(window.location.href);
            if (url.searchParams.get('new') === '1') {
                url.searchParams.delete('new');
                window.history.replaceState({}, '', url.pathname + url.search);
                setEditor({ kind: 'create' });
            }
        } catch { /* ignore */ }
        const onNew = () => setEditor({ kind: 'create' });
        window.addEventListener(NEW_FLIGHT_EVENT, onNew);
        return () => window.removeEventListener(NEW_FLIGHT_EVENT, onNew);
    }, []);

    const attempt = async (run: () => Promise<void>, fallback = "That didn't save. Try again.") => {
        try { await run(); } catch (e) { toast.error(errorMessage(e, fallback)); }
    };

    // The list the page shows: the log's search, time, year and class filters, then status and trip.
    const now = Date.now();
    const shown = useMemo(() => {
        const list = log.filtered.filter(r =>
            (statusFilter === 'all' || journeyStatus(r.flight, now).state === statusFilter) && (!noTrip || isIndependent(r.trip.id))
            && (operator === 'all' || carrierLabel(r.flight).trim().toLowerCase() === operator)
            && (modeFilter === 'all' || r.flight.mode === modeFilter)
            && (length === 'all' || LENGTHS.find(l => l.id === length)!.test(journeyMinutes(r.flight)))
            && (costBand === 'all' || COSTS.find(c => c.id === costBand)!.test(r.flight.cost || 0)));
        return sortJourneys(list, sortKey, sortAsc);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [log.filtered, statusFilter, noTrip, operator, modeFilter, length, costBand, sortKey, sortAsc]);
    const operatorOptions = useMemo(() => byCarrier(log.records), [log.records]);
    const modeCounts = useMemo(() => { const m = new Map<string, number>(); log.records.forEach(r => m.set(r.flight.mode, (m.get(r.flight.mode) || 0) + 1)); return m; }, [log.records]);
    const filtering = Boolean(log.searchQuery.trim()) || log.timeFilter !== 'all' || log.yearFilter !== 'all' || statusFilter !== 'all' || noTrip || operator !== 'all' || modeFilter !== 'all' || length !== 'all' || costBand !== 'all';
    const activeFilterCount = [
        Boolean(log.searchQuery.trim()),
        log.timeFilter !== 'all',
        log.yearFilter !== 'all',
        statusFilter !== 'all',
        noTrip,
        operator !== 'all',
        modeFilter !== 'all',
        length !== 'all',
        costBand !== 'all',
    ].filter(Boolean).length;
    const independentCount = useMemo(() => log.records.filter(r => isIndependent(r.trip.id)).length, [log.records]);

    const tripChoices = useMemo<Trip[]>(() =>
        log.trips
            .filter(t => isRealTrip(t) && !t.archived && t.status !== 'Cancelled')
            .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')),
    [log.trips]);

    const detail = detailId ? log.records.find(r => r.flight.id === detailId) ?? null : null;
    useEffect(() => { if (detailId && log.loaded && !detail) setDetailId(null); }, [detailId, detail, log.loaded]);

    // The journey whose timeline is open, read from the log so it stays current after an edit.
    const timelineGroup = useMemo<JourneyGroup | null>(() => {
        if (!timelineId) return null;
        const u = groupJourneys(log.records).find(x => x.kind === 'journey' && x.group.id === timelineId);
        return u && u.kind === 'journey' ? u.group : null;
    }, [timelineId, log.records]);

    const open = (rec: JourneyRecord) => {
        if (selecting) {
            setSelected(s => { const next = new Set(s); if (next.has(rec.flight.id)) next.delete(rec.flight.id); else next.add(rec.flight.id); return next; });
            return;
        }
        setDetailId(rec.flight.id);
    };

    const saveDetails = (rec: JourneyRecord, patch: Partial<Transport>) => log.saveJourney(
        { ...rec.flight, ...patch }, isIndependent(rec.trip.id) ? 'unassigned' : rec.trip.id,
        { flight: rec.flight, tripId: isIndependent(rec.trip.id) ? 'unassigned' : rec.trip.id }
    );

    const assign = (records: JourneyRecord[], tripId: string) => attempt(async () => {
        const before = records.map(r => ({ rec: r, tripId: isIndependent(r.trip.id) ? 'unassigned' : r.trip.id }));
        await log.assignJourneys(records, tripId);
        const name = tripId === 'unassigned' ? 'no trip' : tripChoices.find(t => t.id === tripId)?.name || 'the trip';
        const what = records.length === 1 ? `${records[0].flight.origin} to ${records[0].flight.destination}` : `${records.length} journeys`;
        undo.show(`Moved ${what} to ${name}`, () => attempt(async () => {
            const byTrip = new Map<string, JourneyRecord[]>();
            before.forEach(b => byTrip.set(b.tripId, [...(byTrip.get(b.tripId) || []), { flight: b.rec.flight, trip: tripId === 'unassigned' ? { ...b.rec.trip, id: 'unassigned' } : { ...b.rec.trip, id: tripId } }]));
            for (const [origin, list] of byTrip) await log.assignJourneys(list, origin);
        }));
    });

    const remove = (records: JourneyRecord[]) => attempt(async () => {
        await log.deleteJourneys(records);
        setDeleting(null);
        setDetailId(null);
        setSelected(new Set());
        setSelecting(false);
    }, "That didn't delete. Nothing was changed.");

    const makeTrip = (records: JourneyRecord[]) => attempt(async () => {
        const made = await log.createTripFromJourneys(records);
        undo.show(`Created ${made.name}`, () => attempt(() => made.undo()), {
            action: onTripClick ? { label: 'Open', icon: LinkSquare, onClick: () => onTripClick(made.tripId) } : undefined,
        });
    }, "The trip wasn't created. Nothing was changed.");

    const exportAs = (format: ExportFormat) => attempt(async () => {
        await exportJourneys(shown, format);
        toast.success(`Exported ${shown.length} ${shown.length === 1 ? 'journey' : 'journeys'}`);
    }, "The export didn't work. Try again.");

    const rowMenu = useCallback((rec: JourneyRecord): TripMenuItem[] => [
        { id: 'open', label: 'Details', icon: modeLook(rec.flight.mode).icon, onSelect: () => setDetailId(rec.flight.id) },
        { id: 'edit', label: 'Edit', icon: PencilSimple, onSelect: () => setEditor({ kind: 'edit', record: rec }) },
        ...(isIndependent(rec.trip.id) ? [{ id: 'trip', label: 'Create trip', icon: Suitcase, onSelect: () => void makeTrip([rec]) }] : []),
        { id: 'copy', label: 'Duplicate', icon: Copy, onSelect: () => setEditor({ kind: 'create', seed: { ...rec.flight, actualDepartureTime: undefined, actualArrivalTime: undefined }, tripId: isIndependent(rec.trip.id) ? undefined : rec.trip.id }) },
        { id: 'return', label: 'Add return journey', icon: ArrowsClockwise, onSelect: () => setEditor({ kind: 'create', seed: returnSeed(rec.flight), tripId: isIndependent(rec.trip.id) ? undefined : rec.trip.id }) },
        { id: 'map', label: 'Show on map', icon: Globe, onSelect: () => openPage(mapLink({ route: [rec.flight.origin, rec.flight.destination] })) },
        { id: 'delete', label: 'Delete', icon: Trash, tone: 'danger', separated: true, onSelect: () => setDeleting([rec]) },
    ], [log.createTripFromJourneys]);

    const brandfetchApiKey = log.workspaceSettings?.brandfetchApiKey || undefined;
    const years = log.uniqueYears;
    const tickets = shown.filter(r => selected.has(r.flight.id));

    const clearFilters = () => { log.resetFilters(); setStatusFilter('all'); setNoTrip(false); setOperator('all'); setModeFilter('all'); setLength('all'); setCostBand('all'); };

    const roadTripChips: ActiveFilterChip[] = [];
    if (log.timeFilter !== 'all') roadTripChips.push({ id: 'time', label: log.timeFilter === 'upcoming' ? 'Upcoming' : 'Past', onRemove: () => log.setTimeFilter('all') });
    if (log.yearFilter !== 'all') roadTripChips.push({ id: 'year', label: log.yearFilter, onRemove: () => log.setYearFilter('all') });
    if (noTrip) roadTripChips.push({ id: 'noTrip', label: 'No trip', onRemove: () => setNoTrip(false) });
    if (modeFilter !== 'all') roadTripChips.push({ id: 'mode', label: modeLook(modeFilter).label, onRemove: () => setModeFilter('all') });
    if (statusFilter !== 'all') roadTripChips.push({ id: 'status', label: STATES.find(s => s.id === statusFilter)?.label || statusFilter, onRemove: () => setStatusFilter('all') });
    if (length !== 'all') roadTripChips.push({ id: 'length', label: LENGTHS.find(l => l.id === length)?.label || length, onRemove: () => setLength('all') });
    if (costBand !== 'all') roadTripChips.push({ id: 'cost', label: COSTS.find(c => c.id === costBand)?.label || costBand, onRemove: () => setCostBand('all') });
    if (operator !== 'all') roadTripChips.push({ id: 'operator', label: operatorOptions.find(o => o.key === operator)?.label || operator, onRemove: () => setOperator('all') });
    if (log.searchQuery.trim()) roadTripChips.push({ id: 'query', label: `"${log.searchQuery.trim()}"`, onRemove: () => { log.setSearchQuery(''); setSearchOpen(false); } });

    const roadTripOverflow: OverflowMenuItem[] = [
        ...(mobile ? [{ id: 'switch-flights', label: 'Switch to Flights', icon: ArrowsClockwise, onSelect: () => openPage('/flights') }] : []),
        { id: 'route', label: "From a trip's route", icon: Route, onSelect: () => setRouteOpen(true) },
        { id: 'import', label: 'Import journeys', icon: UploadSimple, onSelect: () => setImportOpen(true) },
        ...(log.records.length > 0 ? [
            { id: 'select', label: selecting ? 'Exit selection' : 'Select journeys', icon: CheckSquare, onSelect: () => { setSelecting(s => !s); setSelected(new Set()); } },
            { id: 'exp-csv', label: 'Export CSV', icon: DownloadSimple, separated: true, onSelect: () => void exportAs('csv') },
            { id: 'exp-xlsx', label: 'Export Excel', icon: DownloadSimple, onSelect: () => void exportAs('xlsx') },
            { id: 'exp-json', label: 'Export JSON', icon: DownloadSimple, onSelect: () => void exportAs('json') },
        ] : []),
    ];

    const filterControl = log.loaded && log.records.length > 0 ? (
        <FilterControl
            activeCount={roadTripChips.length}
            title="Filter journeys"
            onReset={clearFilters}
            resultCount={shown.length}
            resultNoun={NOUN}
        >
            <FilterSection title="Time">
                <FilterOptionGroup<typeof log.timeFilter>
                    label="Time"
                    value={log.timeFilter}
                    onChange={log.setTimeFilter}
                    columns={2}
                    options={[
                        { value: 'all', label: 'All journeys' },
                        { value: 'upcoming', label: 'Upcoming' },
                        { value: 'past', label: 'Past' },
                    ]}
                />
            </FilterSection>

            {years.length > 1 || independentCount > 0 ? (
                <FilterSection title="Year & scope">
                    <div className="flex flex-col gap-2">
                        {years.length > 1 ? (
                            <SelectMenu<string>
                                size="sm"
                                label="Year"
                                value={log.yearFilter}
                                onChange={log.setYearFilter}
                                className="w-full justify-between"
                                options={[
                                    { value: 'all', label: 'All years' },
                                    ...years.map(y => ({ value: y, label: y })),
                                ]}
                            />
                        ) : null}
                        {independentCount > 0 ? (
                            <button
                                type="button"
                                aria-pressed={noTrip}
                                onClick={() => setNoTrip(n => !n)}
                                className={cn(
                                    'flex min-h-10 w-full items-center justify-between rounded-rp-inset border px-3 text-xs font-medium transition-colors',
                                    noTrip ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink' : 'border-rp-line/70 bg-rp-inset/45 text-rp-muted hover:text-rp-ink'
                                )}
                            >
                                <span>Journeys with no trip</span>
                                <span className="rp-tabular">{independentCount}</span>
                            </button>
                        ) : null}
                    </div>
                </FilterSection>
            ) : null}

            <FilterSection title="Details">
                <div className="grid grid-cols-2 gap-2">
                    <SelectMenu<string>
                        size="sm"
                        label="Transport mode"
                        value={modeFilter}
                        onChange={v => setModeFilter(v as 'all' | typeof LAND_MODES[number])}
                        className="w-full justify-between"
                        options={[
                            { value: 'all', label: 'Any mode' },
                            ...MODE_LOOKS.filter(m => modeCounts.has(m.mode)).map(m => ({ value: m.mode, label: m.label, count: modeCounts.get(m.mode) })),
                        ]}
                    />
                    <SelectMenu<string>
                        size="sm"
                        label="Status"
                        value={statusFilter}
                        onChange={v => setStatusFilter(v as JourneyState | 'all')}
                        className="w-full justify-between"
                        options={[
                            { value: 'all', label: 'Any status' },
                            ...STATES.map(s => ({ value: s.id, label: s.label })),
                        ]}
                    />
                    <SelectMenu<string>
                        size="sm"
                        label="Length"
                        value={length}
                        onChange={v => setLength(v as 'all' | typeof LENGTHS[number]['id'])}
                        className="w-full justify-between"
                        options={[
                            { value: 'all', label: 'Any length' },
                            ...LENGTHS.map(l => ({ value: l.id, label: l.label })),
                        ]}
                    />
                    <SelectMenu<string>
                        size="sm"
                        label="Cost"
                        value={costBand}
                        onChange={v => setCostBand(v as 'all' | typeof COSTS[number]['id'])}
                        className="w-full justify-between"
                        options={[
                            { value: 'all', label: 'Any cost' },
                            ...COSTS.map(c => ({ value: c.id, label: c.label })),
                        ]}
                    />
                </div>
                <SelectMenu<string>
                    size="sm"
                    label="Operator"
                    value={operator}
                    onChange={setOperator}
                    className="w-full justify-between"
                    options={[
                        { value: 'all', label: 'Any operator' },
                        ...operatorOptions.slice(0, 40).map(o => ({ value: o.key, label: o.label, count: o.count })),
                    ]}
                />
            </FilterSection>

            <FilterSection title="Display">
                <div className="flex flex-col gap-2">
                    <FilterOptionGroup<JourneyGrouping>
                        label="Group journeys"
                        value={grouping}
                        onChange={changeGrouping}
                        columns={2}
                        options={[
                            { value: 'journey', label: 'Journeys' },
                            { value: 'year', label: 'By year' },
                            { value: 'none', label: 'No grouping' },
                        ]}
                    />
                    <SelectMenu<string>
                        size="sm"
                        label="Sort journeys"
                        value={`${sortKey}:${sortAsc ? 'asc' : 'desc'}`}
                        onChange={val => {
                            const [k, dir] = val.split(':');
                            changeSort(k as JourneySortKey, dir === 'asc');
                        }}
                        className="w-full justify-between"
                        options={SORTS.map(s => ({ value: `${s.key}:${s.asc ? 'asc' : 'desc'}`, label: s.label }))}
                    />
                </div>
            </FilterSection>
        </FilterControl>
    ) : null;

    return (
        <div className="custom-scrollbar h-full overflow-y-auto px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16">
            <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4">
                <MobileNavBar
                    variant="root"
                    title="Road trips"
                    trailing={
                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                aria-label="Search journeys"
                                aria-pressed={searchOpen}
                                onClick={() => setSearchOpen(o => !o)}
                                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                <MagnifyingGlass size={18} aria-hidden />
                            </button>
                            <OverflowMenu label="More road trip actions" items={roadTripOverflow} />
                            <PrimaryButton iconOnly icon={Plus} label="Add road trip" onClick={() => setEditor({ kind: 'create' })} />
                        </div>
                    }
                />
                <div className="hidden md:flex items-center justify-between gap-3">
                    <div className="flex items-center gap-4">
                        <h1 className="text-[2rem] font-semibold leading-[1.04] tracking-[-0.025em] text-rp-ink sm:text-[2.34rem]">Road trips</h1>
                        <JourneySwitch current="roadtrips" />
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            aria-label="Search journeys"
                            aria-pressed={searchOpen}
                            onClick={() => setSearchOpen(o => !o)}
                            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                        >
                            <MagnifyingGlass size={18} aria-hidden />
                        </button>
                        <OverflowMenu label="More road trip actions" items={roadTripOverflow} />
                        <PrimaryButton icon={Plus} onClick={() => setEditor({ kind: 'create' })}>New journey</PrimaryButton>
                    </div>
                </div>

                {log.loaded && log.records.length > 0 ? (
                    <div className="flex items-center justify-between gap-2">
                        {mobile ? (
                            <SegmentedControl<Tab>
                                compact
                                label="Road trips view"
                                value={tab}
                                onChange={changeTab}
                                options={[
                                    { value: 'trips', label: 'Journeys', count: shown.length },
                                    { value: 'stats', label: 'Stats' },
                                ]}
                            />
                        ) : (
                            <span className="rp-tabular text-xs font-medium text-rp-muted px-1">
                                {shown.length} {shown.length === 1 ? 'journey' : 'journeys'}
                            </span>
                        )}
                        {filterControl}
                    </div>
                ) : null}

                {searchOpen || log.searchQuery ? (
                    <div className="flex min-h-11 items-center gap-2 rounded-full border border-rp-line bg-rp-surface px-4 rp-shadow-soft">
                        <MagnifyingGlass size={16} className="shrink-0 text-rp-muted" aria-hidden />
                        <input
                            type="search"
                            value={log.searchQuery}
                            onChange={e => log.setSearchQuery(e.target.value)}
                            placeholder="Search place, operator, trip"
                            aria-label="Search journeys"
                            autoFocus={searchOpen && !log.searchQuery}
                            className="min-w-0 flex-1 bg-transparent text-base text-rp-ink outline-none placeholder:text-rp-muted md:text-sm"
                        />
                        <button
                            type="button"
                            aria-label="Close search"
                            onClick={() => { log.setSearchQuery(''); setSearchOpen(false); }}
                            className="inline-flex size-8 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                        >
                            <X size={15} aria-hidden />
                        </button>
                    </div>
                ) : null}

                {log.loaded && log.records.length > 0 ? (
                    <ActiveFilterChips chips={roadTripChips} onClearAll={clearFilters} />
                ) : null}

                {log.loadError ? (
                    <EmptyCard>
                        <RpEmpty title="Couldn't load your journeys" action={<PrimaryButton onClick={() => log.refreshData()}>Try again</PrimaryButton>}>
                            {log.loadError}
                        </RpEmpty>
                    </EmptyCard>
                ) : null}

                {log.loaded && log.records.length > 0 && (!mobile || tab === 'stats') ? <JourneyHero items={shown} kind="land" users={log.users} /> : null}

                {!(mobile && tab === 'stats' && log.records.length > 0) ? (
                <section aria-label="Your journeys" className="flex flex-col gap-4">

                    {!log.loaded ? (
                        <div className="flex flex-col gap-3" aria-busy="true">
                            {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-16 animate-pulse rounded-rp-tile bg-rp-surface/70" />)}
                        </div>
                    ) : log.records.length === 0 ? (
                        <EmptyCard>
                            <RpEmpty title="No road trips yet" action={
                                <span className="flex flex-wrap justify-center gap-2">
                                    <button type="button" onClick={() => setEditor({ kind: 'create' })} className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}><Plus size={16} aria-hidden /> New journey</button>
                                    <button type="button" onClick={() => setImportOpen(true)} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}><UploadSimple size={16} aria-hidden /> Import</button>
                                </span>
                            }>
                                Log a train, bus, drive, cruise or ferry, or import your history, and it appears here.
                            </RpEmpty>
                        </EmptyCard>
                    ) : shown.length === 0 ? (
                        <EmptyCard>
                            <RpEmpty title="No journeys match" action={<button type="button" onClick={clearFilters} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Clear filters</button>}>
                                Try another search or filter.
                            </RpEmpty>
                        </EmptyCard>
                    ) : (
                        <JourneyTable
                            items={shown}
                            sort={sortKey}
                            asc={sortAsc}
                            onSort={headerSort}
                            selectedId={detailId}
                            onOpen={open}
                            menu={rowMenu}
                            selecting={selecting}
                            selectedIds={selected}
                            brandfetchApiKey={brandfetchApiKey}
                            expanded={expanded}
                            onExpandedChange={setExpanded}
                            filtering={filtering}
                            noun={NOUN}
                            carrierHead="Operator"
                            grouping={grouping}
                            onTimeline={g => setTimelineId(g.id)}
                        />
                    )}
                </section>
                ) : null}
            </div>

            {selecting ? (
                <div className="pointer-events-none fixed inset-x-0 bottom-[calc(96px+env(safe-area-inset-bottom,0px))] z-sticky flex justify-center px-3 md:bottom-6">
                    <div className="rp-root pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-[1.75rem] bg-rp-ink py-1.5 pr-1.5 pl-5 text-rp-on-ink rp-shadow-float">
                        <span className="rp-tabular text-sm">{selected.size} selected</span>
                        <button type="button" onClick={() => setSelected(selected.size === shown.length ? new Set() : new Set(shown.map(r => r.flight.id)))} className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium outline-none hover:bg-rp-on-ink/10 focus-visible:ring-2 focus-visible:ring-rp-paper">
                            {selected.size === shown.length ? 'Clear' : 'Select all'}
                        </button>
                        <TripMenu
                            label="Move selected journeys to a trip"
                            pill={{ label: 'Add to trip', icon: Suitcase }}
                            triggerClassName="!bg-rp-mustard !text-rp-on-mustard hover:!bg-rp-mustard/90"
                            items={[
                                { id: 'new', label: 'New trip from these', icon: Plus, onSelect: () => void makeTrip(tickets).then(() => setSelected(new Set())) },
                                { id: 'unassigned', label: 'No trip', icon: X, separated: true, onSelect: () => void assign(tickets, 'unassigned').then(() => setSelected(new Set())) },
                                ...tripChoices.slice(0, 30).map(t => ({ id: t.id, label: t.name, icon: Suitcase, onSelect: () => void assign(tickets, t.id).then(() => setSelected(new Set())) })),
                            ]}
                        />
                        <button type="button" disabled={tickets.length === 0} onClick={() => setDeleting(tickets)} aria-label="Delete selected journeys" className="inline-flex size-11 items-center justify-center rounded-full outline-none hover:bg-rp-on-ink/10 focus-visible:ring-2 focus-visible:ring-rp-paper disabled:opacity-40">
                            <Trash size={18} />
                        </button>
                    </div>
                </div>
            ) : null}

            <JourneySheet
                record={detail}
                trips={tripChoices}
                noun="journey"
                onClose={() => setDetailId(null)}
                onEdit={rec => { setDetailId(null); setEditor({ kind: 'edit', record: rec }); }}
                onDelete={rec => remove([rec])}
                onAssign={(rec, tripId) => void assign([rec], tripId)}
                onCreateTrip={rec => { setDetailId(null); void makeTrip([rec]); }}
                onOpenTrip={onTripClick ? id => { setDetailId(null); onTripClick(id); } : undefined}
                onShowOnMap={rec => openPage(mapLink({ route: [rec.flight.origin, rec.flight.destination] }))}
                onSaveDetails={saveDetails}
                brandfetchApiKey={brandfetchApiKey}
            />
            <JourneyTimeline
                group={timelineGroup}
                onClose={() => setTimelineId(null)}
                onOpenLeg={rec => { setTimelineId(null); setDetailId(rec.flight.id); }}
                onOpenTrip={onTripClick ? id => { setTimelineId(null); onTripClick(id); } : undefined}
                onRenameTrip={(tripId, name) => attempt(async () => { const t = log.trips.find(x => x.id === tripId); if (t) await dataService.updateTrip({ ...t, name }); })}
                onTakeOff={rec => void assign([rec], 'unassigned')}
                onCreateTrip={group => { setTimelineId(null); void makeTrip(group.legs); }}
                brandfetchApiKey={brandfetchApiKey}
            />
            <JourneyEditor
                target={editor}
                trips={tripChoices}
                users={log.users}
                modes={LAND_MODES}
                noun="journey"
                settings={log.workspaceSettings}
                brandfetchApiKey={brandfetchApiKey}
                onClose={() => setEditor(null)}
                onSave={log.saveJourney}
                history={log.records}
                onNextLeg={(saved, tid) => setEditor({ kind: 'create', tripId: tid === 'unassigned' ? undefined : tid, seed: { mode: saved.mode, origin: saved.destination, departureDate: saved.arrivalDate || saved.departureDate, arrivalDate: saved.arrivalDate || saved.departureDate, confirmationCode: saved.confirmationCode, departureTime: '', arrivalTime: '' } })}
            />
            <ImportSheet
                open={importOpen}
                existing={log.records}
                trips={tripChoices}
                onClose={() => setImportOpen(false)}
                onImported={n => { toast.success(`Imported ${n} ${n === 1 ? 'journey' : 'journeys'}`); log.refreshData(); }}
                brandfetchApiKey={brandfetchApiKey}
                modes={LAND_MODES}
                noun={{ one: 'journey', many: 'journeys' }}
            />
            <RouteImportSheet
                open={routeOpen}
                trips={tripChoices}
                modes={LAND_MODES}
                newId={log.newId}
                onClose={() => setRouteOpen(false)}
                onSave={async (items, tid) => {
                    await log.addJourneys(items, tid);
                    toast.success(`Added ${items.length} ${items.length === 1 ? 'journey' : 'journeys'}`);
                }}
            />
            <RpSheet
                open={Boolean(deleting) && !detail}
                onClose={() => setDeleting(null)}
                title={deleting ? `Delete ${deleting.length === 1 ? 'this journey' : `${deleting.length} journeys`}?` : ''}
                footer={deleting ? (
                    <>
                        <button type="button" onClick={() => setDeleting(null)} className="inline-flex min-h-11 items-center rounded-full bg-rp-inset px-5 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">Keep {deleting.length === 1 ? 'journey' : 'journeys'}</button>
                        <HoldButton onHoldComplete={() => { void remove(deleting); }} resetAfter={0}>Hold to delete</HoldButton>
                    </>
                ) : null}
            >
                <p className="text-sm text-rp-muted">This can't be undone.</p>
            </RpSheet>
            {undo.host}
        </div>
    );
};

export default RoadTripsNew;
