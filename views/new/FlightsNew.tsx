import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Transport, Trip } from '../../types';
import { dataService } from '../../services/mockDb';
import { useFlightLog } from '../../hooks/useFlightLog';
import { useNow } from '../../hooks/useNow';
import { stripEphemeralFlightFields } from '../../utils/flightTime';
import { errorMessage, toast } from '../../services/toast';
import { mapLink } from '../../utils/mapLinks';
import {
    SORT_LABEL, byAirport, byCarrier, carrierLabel, groupJourneys, placeCode, isIndependent, journeyStatus, isLiveWindow, partitionFlightUpdates, sortJourneys,
    type JourneyGroup, type JourneyRecord, type JourneySortKey, type JourneyState,
} from '../../utils/journeysModel';
import {
    applyFlightFilters, buildFlightsUrlSearch, countActiveFilters, DEFAULT_FLIGHT_FILTER, FLIGHTS_SUBVIEWS,
    loadSavedFlightViews, readFlightsUrlState, readPreferredDensity, readPreferredMyFlightsLayout, readPreferredSubview, saveFlightViews,
    writePreferredDensity, writePreferredMyFlightsLayout, writePreferredSubview,
    type FlightDensity, type FlightFilterState, type FlightsSubview, type MyFlightsLayout, type MyFlightsTab, type SavedFlightView,
} from '../../utils/flightFilters';
import type { DockTool } from '../../components/kokonutui/tool-dock';
import HoldButton from '../../components/kokonutui/hold-button';
import SwipeTabs from '../../components/kokonutui/swipe-tabs';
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
import { RpChip, RpEmpty, RpSheet, useIsMobile } from '../../components/new/ui';
import { MobileNavBar } from '../../components/new/mobile/MobileNavBar';
import { openPage } from '../../utils/appNavigation';
import { useUndoToast } from '../../components/new/UndoToast';
import { TripMenu, type TripMenuItem } from '../../components/new/trips/TripMenu';
import { JourneyTable, type JourneyGrouping } from '../../components/new/journeys/JourneyTable';
import { JourneySwitch } from '../../components/new/journeys/JourneySwitch';
import { JourneyTimeline } from '../../components/new/journeys/JourneyTimeline';
import { LiveNow } from '../../components/new/journeys/LiveNow';
import { FlightAlerts } from '../../components/new/journeys/FlightAlerts';
import { FlightsOverview } from '../../components/new/journeys/FlightsOverview';
import { FlightsLiveBoard } from '../../components/new/journeys/FlightsLiveBoard';
import { FlightsLogbook } from '../../components/new/journeys/FlightsLogbook';
import { FlightsAnalyticsPanel } from '../../components/new/journeys/FlightsAnalyticsPanel';
import { AviationPassportReport } from '../../components/new/journeys/AviationPassportReport';
import { MyFlightsJourneys } from '../../components/new/journeys/MyFlightsJourneys';
import { partitionMyFlights } from '../../utils/myFlightsModel';
import { useFlightAlerts } from '../../hooks/useFlightAlerts';
import { JourneySheet } from '../../components/new/journeys/JourneySheet';
import { DisruptionSheet } from '../../components/new/journeys/DisruptionSheet';
import { DataQualitySheet } from '../../components/new/journeys/DataQualitySheet';
import { JourneyEditor, type JourneyEditorTarget } from '../../components/new/journeys/JourneyEditor';
import { ImportSheet, exportJourneys, type ExportFormat } from '../../components/new/journeys/JourneyTransfer';
import { SearchablePicker } from '../../components/new/journeys/SearchablePicker';
import {
    Airplane, ArrowDown, ArrowsClockwise, BookmarkSimple, BookOpen, Broadcast, CalendarBlank, ChartBar, CheckSquare,
    Clock, Copy, DownloadSimple, Funnel, Globe, LinkSquare, List, MagnifyingGlass, PencilSimple, Plus, Seat,
    SlidersHorizontal, Sparkle, SquaresFour, Stack, Star, Suitcase, Table, Tag, Trash, UploadSimple, Warning, X, XCircle,
    type Icon,
} from '../../components/ui/hugeicons';
import { cn } from '../../utils/cn';
import { isRealTrip } from '../../utils/tripKind';

/**
 * FlightsNew (Flights 2.0 — UX-01 through UX-06):
 * Five URL-addressable aviation workspace subviews (Overview, Flight Log, Live & Upcoming,
 * Statistics, Logbook) backed by unified tokenized search, faceted filtering, saved views,
 * density presets, canonical journey grouping, bulk actions, and travel-aware contextual layouts.
 */

interface FlightsNewProps {
    /** Opens a trip's page (the sheet's "open trip" arrow). */
    onTripClick?: (tripId: string) => void;
}

const GROUP_KEY = 'wandergrid_flights_new_group';
const SORT_KEY = 'wandergrid_flights_new_sort';
const NEW_FLIGHT_EVENT = 'rp:new-flight';
const NOUN = { one: 'Flight', many: 'flights' };

const readGroup = (): JourneyGrouping => { try { const v = localStorage.getItem(GROUP_KEY); return v === 'year' || v === 'none' ? v : 'journey'; } catch { return 'journey'; } };
const readSort = (): { key: JourneySortKey; asc: boolean } => {
    try {
        const [key, dir] = (localStorage.getItem(SORT_KEY) || '').split(':');
        if (key in SORT_LABEL) return { key: key as JourneySortKey, asc: dir === 'asc' };
    } catch { /* storage unavailable */ }
    return { key: 'date', asc: false };
};

const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-canvas active:scale-[0.97]';

const CLASSES = ['Economy', 'Premium Economy', 'Business', 'First'] as const;
const STATES: { id: JourneyState; label: string }[] = [
    { id: 'scheduled', label: 'Scheduled' },
    { id: 'travelling', label: 'In the air' },
    { id: 'done', label: 'Landed' },
    { id: 'cancelled', label: 'Cancelled' },
];
const SEAT_FILTERS: { id: FlightFilterState['seatFilter']; label: string }[] = [
    { id: 'all', label: 'Any seat' },
    { id: 'assigned', label: 'Seat assigned' },
    { id: 'unassigned', label: 'No seat logged' },
    { id: 'Window', label: 'Window seat' },
    { id: 'Aisle', label: 'Aisle seat' },
    { id: 'Middle', label: 'Middle seat' },
];
const SORTS: { key: JourneySortKey; asc: boolean; label: string; short: string }[] = [
    { key: 'date', asc: false, label: 'Date, newest first', short: 'Newest' },
    { key: 'date', asc: true, label: 'Date, oldest first', short: 'Oldest' },
    { key: 'journey', asc: true, label: 'Airline', short: 'Airline' },
    { key: 'route', asc: true, label: 'Route', short: 'Route' },
    { key: 'duration', asc: false, label: 'Longest first', short: 'Longest' },
    { key: 'distance', asc: false, label: 'Furthest first', short: 'Furthest' },
    { key: 'cost', asc: false, label: 'Most expensive', short: 'Priciest' },
];

const SUBVIEW_ICON: Record<FlightsSubview, Icon> = {
    overview: Sparkle,
    log: Airplane,
    live: Broadcast,
    stats: ChartBar,
    logbook: BookOpen,
};

const DENSITY_META: Record<FlightDensity, { label: string; icon: Icon }> = {
    detailed: { label: 'Detailed', icon: Table },
    compact: { label: 'Compact', icon: List },
    cards: { label: 'Cards', icon: SquaresFour },
};

/** The way back for a flight: places swapped a week later, stripping ephemeral flight-instance/seat fields (FLT-05). */
const returnSeed = (f: Transport): Partial<Transport> => {
    const week = (d: string) => { const x = new Date(`${d || new Date().toISOString().slice(0, 10)}T12:00:00Z`); x.setUTCDate(x.getUTCDate() + 7); return x.toISOString().slice(0, 10); };
    const clean = stripEphemeralFlightFields(f);
    return {
        ...clean,
        origin: f.destination,
        destination: f.origin,
        departureDate: week(f.arrivalDate || f.departureDate),
        arrivalDate: week(f.arrivalDate || f.departureDate),
        departureTime: '',
        arrivalTime: '',
    };
};

const EmptyCard: React.FC<{ children: React.ReactNode }> = ({ children }) => <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">{children}</div>;

const tripIdForRecord = (r: JourneyRecord) => (isIndependent(r.trip.id) ? 'unassigned' : r.trip.id);

export const FlightsNew: React.FC<FlightsNewProps> = ({ onTripClick }) => {
    const log = useFlightLog();
    const now = useNow(30_000);
    const undo = useUndoToast();
    const mobile = useIsMobile();
    const alerts = useFlightAlerts(log.flights);

    const initialUrl = useMemo(() => {
        if (typeof window === 'undefined') return readFlightsUrlState('', readPreferredSubview());
        return readFlightsUrlState(window.location.search, readPreferredSubview());
    }, []);

    const [subview, setSubview] = useState<FlightsSubview>(initialUrl.subview);
    const [filter, setFilter] = useState<FlightFilterState>(() => ({ ...DEFAULT_FLIGHT_FILTER, ...initialUrl.filter }));
    const [density, setDensity] = useState<FlightDensity>(readPreferredDensity);
    const [myFlightsTab, setMyFlightsTab] = useState<MyFlightsTab>(initialUrl.stage);
    const [myFlightsLayout, setMyFlightsLayout] = useState<MyFlightsLayout>(readPreferredMyFlightsLayout);
    const [{ key: sortKey, asc: sortAsc }, setSort] = useState(readSort);
    const [grouping, setGrouping] = useState<JourneyGrouping>(readGroup);
    const [moreFiltersOpen, setMoreFiltersOpen] = useState(() =>
        Boolean(
            initialUrl.filter.originAirport ||
            initialUrl.filter.destinationAirport ||
            initialUrl.filter.aircraft ||
            initialUrl.filter.tag ||
            initialUrl.filter.favoritesOnly ||
            initialUrl.filter.delayedOnly ||
            initialUrl.filter.missingDataOnly
        )
    );
    const [savedViews, setSavedViews] = useState<SavedFlightView[]>(loadSavedFlightViews);
    const [saveViewModalOpen, setSaveViewModalOpen] = useState(false);
    const [saveViewName, setSaveViewName] = useState('');

    const [timelineId, setTimelineId] = useState<string | null>(initialUrl.journeyId);
    const [searchOpen, setSearchOpen] = useState(false);
    const [expanded, setExpanded] = useState(false);
    const [detailId, setDetailId] = useState<string | null>(initialUrl.flightId);
    const [editor, setEditor] = useState<JourneyEditorTarget | null>(null);
    const [importOpen, setImportOpen] = useState(false);
    const [selecting, setSelecting] = useState(false);
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const [deleting, setDeleting] = useState<JourneyRecord[] | null>(null);
    const [bulkTagOpen, setBulkTagOpen] = useState(false);
    const [bulkTagDraft, setBulkTagDraft] = useState('');
    const [disruptionRecord, setDisruptionRecord] = useState<JourneyRecord | null>(null);
    const [dataQualityOpen, setDataQualityOpen] = useState(false);
    const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
    const stagePickedRef = useRef(false);

    // One-shot smart default: if the user has no active/upcoming flights and no explicit ?stage= param,
    // land on Finished so the Flight Log isn't blank on mobile or desktop.
    useEffect(() => {
        if (stagePickedRef.current || !log.loaded) return;
        stagePickedRef.current = true;
        const hasExplicitStage = typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('stage');
        if (hasExplicitStage) return;
        const part = partitionMyFlights(log.flights, log.flights, now, false);
        if (part.active.length === 0 && part.finished.length > 0) {
            setMyFlightsTab('finished');
        }
    }, [log.loaded, log.flights, now]);

    const changeSubview = useCallback((v: FlightsSubview) => {
        setSubview(v);
        writePreferredSubview(v);
    }, []);

    const changeDensity = (d: FlightDensity) => {
        setDensity(d);
        writePreferredDensity(d);
    };

    const changeMyFlightsLayout = (next: MyFlightsLayout) => {
        setMyFlightsLayout(next);
        if (next !== 'table' && filter.time === 'past') setMyFlightsTab('finished');
        writePreferredMyFlightsLayout(next);
    };

    const patchFilter = useCallback((patch: Partial<FlightFilterState>) => {
        setFilter(prev => ({ ...prev, ...patch }));
    }, []);

    const navigateSubview = useCallback((view: FlightsSubview, patch?: Partial<FlightFilterState>) => {
        changeSubview(view);
        if (patch) {
            setFilter(prev => ({ ...prev, ...patch }));
            if (patch.originAirport || patch.destinationAirport || patch.aircraft || patch.tag || patch.favoritesOnly || patch.delayedOnly || patch.missingDataOnly) {
                setMoreFiltersOpen(true);
            }
        }
    }, [changeSubview]);

    const openHistoricalLog = (patch: Partial<FlightFilterState>) => {
        setMyFlightsTab('finished');
        navigateSubview('log', { ...patch, status: 'done' });
    };

    const changeGrouping = (g: JourneyGrouping) => {
        setGrouping(g);
        setExpanded(false);
        try { localStorage.setItem(GROUP_KEY, g); } catch { /* storage unavailable */ }
    };
    const changeSort = (key: JourneySortKey, asc: boolean) => {
        setSort({ key, asc });
        try { localStorage.setItem(SORT_KEY, `${key}:${asc ? 'asc' : 'desc'}`); } catch { /* storage unavailable */ }
    };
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

    // Keyboard shortcut: press `/` outside text fields to open and focus flight search (`POLISH-03`).
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
            const target = e.target as HTMLElement | null;
            if (
                target &&
                (target.tagName === 'INPUT' ||
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.isContentEditable)
            ) {
                return;
            }
            e.preventDefault();
            setSearchOpen(true);
            if (subview !== 'log' && subview !== 'stats') changeSubview('log');
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [subview, changeSubview]);

    useEffect(() => {
        const onPopState = () => {
            const state = readFlightsUrlState(window.location.search, readPreferredSubview());
            setSubview(state.subview);
            setFilter({ ...DEFAULT_FLIGHT_FILTER, ...state.filter });
            setMyFlightsTab(state.stage);
            setDetailId(state.flightId);
            setTimelineId(state.journeyId);
        };
        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
    }, []);

    // Keep navigable views and details in history. Filter changes update the current entry.
    useEffect(() => {
        try {
            const nextSearch = buildFlightsUrlSearch(subview, filter, detailId, timelineId, myFlightsTab);
            const cur = new URL(window.location.href);
            if (cur.searchParams.get('new') === '1') return;
            if (cur.search !== nextSearch) {
                const prev = readFlightsUrlState(cur.search, subview);
                const isNavigation = prev.subview !== subview || (detailId !== null && prev.flightId !== detailId)
                    || (timelineId !== null && prev.journeyId !== timelineId);
                window.history[isNavigation ? 'pushState' : 'replaceState']({}, '', `${cur.pathname}${nextSearch}`);
            }
        } catch { /* ignore */ }
    }, [subview, filter, detailId, timelineId, myFlightsTab]);

    const attempt = async (run: () => Promise<void>, fallback = "That didn't save. Try again.") => {
        try { await run(); } catch (e) { toast.error(errorMessage(e, fallback)); }
    };

    const shown = useMemo(() => {
        const filtered = applyFlightFilters(log.flights, filter, log.users, now);
        return sortJourneys(filtered, sortKey, sortAsc);
    }, [log.flights, filter, log.users, now, sortKey, sortAsc]);

    const reportRecords = useMemo(() => subview === 'stats'
        ? applyFlightFilters(log.flights, { ...filter, year: 'all' }, log.users, now)
        : [], [subview, log.flights, filter, log.users, now]);

    const airlineOptions = useMemo(() => {
        const rows = byCarrier(log.flights);
        const map = new Map(rows.map(r => [r.key, r]));
        for (const r of log.flights) {
            const label = carrierLabel(r.flight).trim();
            const key = label.toLowerCase();
            if (key && !map.has(key)) map.set(key, { key, label, count: 0, km: 0, cost: 0 });
        }
        return Array.from(map.values());
    }, [log.flights]);

    const airportOptions = useMemo(() => {
        const rows = byAirport(log.flights);
        const map = new Map(rows.map(r => [r.key, r]));
        for (const r of log.flights) {
            for (const end of [r.flight.origin, r.flight.destination]) {
                const code = placeCode(end, r.flight.mode);
                if (code && code !== '—' && !map.has(code)) map.set(code, { key: code, label: code, count: 0, km: 0, cost: 0 });
            }
        }
        return Array.from(map.values());
    }, [log.flights]);

    const aircraftOptions = useMemo(() => {
        const counts = new Map<string, { id: string; label: string; count: number }>();
        for (const r of log.flights) {
            const raw = (r.flight.vehicleModel || r.flight.tailNumber || '').trim();
            if (!raw) continue;
            const id = raw.toLowerCase();
            const row = counts.get(id) ?? { id, label: raw, count: 0 };
            row.count += 1;
            counts.set(id, row);
        }
        return Array.from(counts.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    }, [log.flights]);

    const tagOptions = useMemo(() => {
        const counts = new Map<string, { id: string; label: string; count: number }>();
        for (const r of log.flights) {
            for (const raw of r.flight.tags || []) {
                const clean = raw.trim();
                if (!clean) continue;
                const id = clean.toLowerCase();
                const row = counts.get(id) ?? { id, label: clean, count: 0 };
                row.count += 1;
                counts.set(id, row);
            }
        }
        return Array.from(counts.values()).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
    }, [log.flights]);

    const years = log.uniqueYears;
    const activeFilterCount = useMemo(() => countActiveFilters(filter), [filter]);
    const filtering = activeFilterCount > 0;
    const independentCount = useMemo(() => log.flights.filter(r => isIndependent(r.trip.id)).length, [log.flights]);
    const activeLiveCount = useMemo(() => {
        let count = 0;
        for (const r of log.flights) {
            const st = journeyStatus(r.flight, now);
            if (st.state === 'travelling' || (st.state === 'scheduled' && isLiveWindow(r.flight, 24, now))) count++;
        }
        return count;
    }, [log.flights, now]);

    const tripChoices = useMemo<Trip[]>(() =>
        log.trips
            .filter(t => isRealTrip(t) && !t.archived && t.status !== 'Cancelled')
            .sort((a, b) => (b.startDate || '').localeCompare(a.startDate || '')),
    [log.trips]);

    const detail = detailId ? log.flights.find(r => r.flight.id === detailId) ?? null : null;
    useEffect(() => { if (detailId && log.loaded && !detail) setDetailId(null); }, [detailId, detail, log.loaded]);

    // Compute stable groups from full authorized list before filtering so Table and Timeline never diverge (FLT-07).
    const canonicalUnits = useMemo(() => groupJourneys(log.flights), [log.flights]);
    const timelineGroup = useMemo<JourneyGroup | null>(() => {
        if (!timelineId) return null;
        const u = canonicalUnits.find(x => x.kind === 'journey' && x.group.id === timelineId);
        return u && u.kind === 'journey' ? u.group : null;
    }, [timelineId, canonicalUnits]);

    // Reconcile selection set against active log IDs (FLT-17).
    useEffect(() => {
        if (!log.loaded) return;
        const validIds = new Set(log.flights.map(r => r.flight.id));
        setSelected(prev => {
            let changed = false;
            const next = new Set<string>();
            for (const id of prev) {
                if (validIds.has(id)) next.add(id); else changed = true;
            }
            return changed ? next : prev;
        });
    }, [log.loaded, log.flights]);

    const open = (rec: JourneyRecord) => {
        if (selecting) {
            setSelected(s => { const next = new Set(s); if (next.has(rec.flight.id)) next.delete(rec.flight.id); else next.add(rec.flight.id); return next; });
            return;
        }
        setDetailId(rec.flight.id);
    };

    const saveDetails = (rec: JourneyRecord, patch: Partial<Transport>) => log.saveJourney(
        { ...rec.flight, ...patch }, tripIdForRecord(rec),
        { flight: rec.flight, tripId: tripIdForRecord(rec) }
    );

    // Grouping by hand: join flights as one journey, or say they are not one; both can be undone.
    const regroup = (records: JourneyRecord[], key: string | undefined, message: string) => attempt(async () => {
        const before = records.map(r => ({ rec: r, key: r.flight.journeyKey }));
        await log.setJourneyKey(records, key);
        undo.show(message, () => attempt(async () => {
            for (const k of new Set(before.map(b => b.key))) await log.setJourneyKey(before.filter(b => b.key === k).map(b => b.rec), k);
        }));
    });
    const joinJourney = (records: JourneyRecord[]) => regroup(records, `j:${Math.random().toString(36).slice(2, 9)}`, `Joined ${records.length} flights as one journey`);
    const separate = (records: JourneyRecord[]) => regroup(records, 'alone', `${records.length} flights are separate now`);

    const assign = (records: JourneyRecord[], tripId: string) => attempt(async () => {
        const moves = records
            .map(r => ({
                flightId: r.flight.id,
                fromTripId: tripIdForRecord(r),
                toTripId: tripId,
                flightSnapshot: r.flight,
            }))
            .filter(m => m.fromTripId !== m.toTripId);
        await log.assignJourneys(records, tripId);
        const name = tripId === 'unassigned' ? 'no trip' : tripChoices.find(t => t.id === tripId)?.name || 'the trip';
        const what = records.length === 1 ? `${records[0].flight.origin} to ${records[0].flight.destination}` : `${records.length} flights`;
        undo.show(`Moved ${what} to ${name}`, () => attempt(() => log.revertAssignDelta(moves)));
    });

    const remove = (records: JourneyRecord[]) => attempt(async () => {
        await log.deleteJourneys(records);
        setDeleting(null);
        setDetailId(null);
        const removed = new Set(records.map(r => r.flight.id));
        setSelected(prev => {
            const next = new Set(prev);
            removed.forEach(id => next.delete(id));
            return next;
        });
        setSelecting(false);
    }, "That didn't delete. Nothing was changed.");

    const makeTrip = (records: JourneyRecord[]) => attempt(async () => {
        const made = await log.createTripFromFlights(records);
        undo.show(`Created ${made.name}`, () => attempt(async () => {
            const res = await made.undo();
            if (res.partial) toast.info('Kept the trip because it already has other items or notes; moved flights back.');
        }), {
            action: onTripClick ? { label: 'Open', icon: LinkSquare, onClick: () => onTripClick(made.tripId) } : undefined,
        });
    }, "The trip wasn't created. Nothing was changed.");

    const bulkUpdateFlights = (records: JourneyRecord[], mutate: (f: Transport) => Transport, successMessage: string) => attempt(async () => {
        if (records.length === 0) return;
        const { upsertTrips, upsertFlights } = partitionFlightUpdates(
            records.map(r => ({ rec: r, nextFlight: mutate(r.flight) })),
        );
        await dataService.applyBatch({
            ...(upsertTrips.length ? { upsertTrips } : {}),
            ...(upsertFlights.length ? { upsertFlights } : {}),
            idempotencyKey: `flights-bulk-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        });
        await log.refreshData();
        toast.success(successMessage);
    });

    const bulkToggleFavorite = (records: JourneyRecord[]) => {
        const allFav = records.every(r => Boolean(r.flight.favorite));
        const nextFav = !allFav;
        void bulkUpdateFlights(
            records,
            f => ({ ...f, favorite: nextFav }),
            nextFav ? `Starred ${records.length} ${records.length === 1 ? 'flight' : 'flights'}` : `Removed star from ${records.length} ${records.length === 1 ? 'flight' : 'flights'}`
        ).then(clearSelectedVisible);
    };

    const bulkApplyTag = (records: JourneyRecord[], rawTag: string) => {
        const clean = rawTag.trim();
        if (!clean) return;
        setBulkTagOpen(false);
        setBulkTagDraft('');
        void bulkUpdateFlights(
            records,
            f => ({ ...f, tags: Array.from(new Set([...(f.tags || []), clean])) }),
            `Tagged ${records.length} ${records.length === 1 ? 'flight' : 'flights'} with "${clean}"`
        ).then(clearSelectedVisible);
    };

    const exportAs = (format: ExportFormat) => attempt(async () => {
        await exportJourneys(shown, format);
        toast.success(`Exported ${shown.length} ${shown.length === 1 ? 'flight' : 'flights'}`);
    }, "The export didn't work. Try again.");

    const rowMenu = useCallback((rec: JourneyRecord): TripMenuItem[] => [
        { id: 'open', label: 'Details', icon: Airplane, onSelect: () => setDetailId(rec.flight.id) },
        { id: 'fav', label: rec.flight.favorite ? 'Remove star' : 'Star flight', icon: Star, onSelect: () => void saveDetails(rec, { favorite: !rec.flight.favorite }) },
        { id: 'edit', label: 'Edit', icon: PencilSimple, onSelect: () => setEditor({ kind: 'edit', record: rec }) },
        ...(isIndependent(rec.trip.id) ? [{ id: 'trip', label: 'Create trip', icon: Suitcase, onSelect: () => void makeTrip([rec]) }] : []),
        { id: 'copy', label: 'Duplicate', icon: Copy, onSelect: () => setEditor({ kind: 'create', seed: stripEphemeralFlightFields(rec.flight), tripId: isIndependent(rec.trip.id) ? undefined : rec.trip.id }) },
        { id: 'return', label: 'Add return flight', icon: ArrowsClockwise, onSelect: () => setEditor({ kind: 'create', seed: returnSeed(rec.flight), tripId: isIndependent(rec.trip.id) ? undefined : rec.trip.id }) },
        { id: 'map', label: 'Show on map', icon: Globe, onSelect: () => openPage(mapLink({ route: [rec.flight.origin, rec.flight.destination] })) },
        { id: 'delete', label: 'Delete', icon: Trash, tone: 'danger', separated: true, onSelect: () => setDeleting([rec]) },
    ], [log.createTripFromFlights, log.saveJourney]);

    const tools: DockTool[] = [
        { id: 'search', label: 'Search flights', icon: MagnifyingGlass as any, action: () => { setSearchOpen(o => !o); if (subview !== 'log' && subview !== 'stats') changeSubview('log'); } },
        { id: 'quality', label: 'Data quality & recovery', icon: Warning as any, action: () => setDataQualityOpen(true) },
        { id: 'import', label: 'Import flights', icon: UploadSimple as any, action: () => setImportOpen(true) },
        { id: 'new', label: 'New flight', icon: Plus as any, action: () => setEditor({ kind: 'create' }) },
    ];

    const brandfetchApiKey = log.workspaceSettings?.brandfetchApiKey || undefined;
    const sortLabel = (SORTS.find(s => s.key === sortKey && s.asc === sortAsc) ?? SORTS[0]).short;
    const tickets = shown.filter(r => selected.has(r.flight.id));
    const selectedHiddenCount = Math.max(0, selected.size - tickets.length);
    const allShownSelected = shown.length > 0 && shown.every(r => selected.has(r.flight.id));
    const toggleSelectAllShown = () => {
        setSelected(prev => {
            const next = new Set(prev);
            if (allShownSelected) shown.forEach(r => next.delete(r.flight.id));
            else shown.forEach(r => next.add(r.flight.id));
            return next;
        });
    };
    const clearSelectedVisible = () => {
        setSelected(prev => {
            const next = new Set(prev);
            tickets.forEach(r => next.delete(r.flight.id));
            return next;
        });
    };

    const clearFilters = () => {
        setFilter(DEFAULT_FLIGHT_FILTER);
        log.resetFilters();
    };

    const applySavedView = (v: SavedFlightView) => {
        if (v.subview) changeSubview(v.subview);
        if (v.filter.time === 'past' || v.filter.status === 'done') setMyFlightsTab('finished');
        else if (v.filter.time === 'active' || v.filter.time === 'upcoming') setMyFlightsTab('active');
        setFilter({ ...DEFAULT_FLIGHT_FILTER, ...v.filter });
    };

    const handleSaveCurrentView = () => {
        const clean = saveViewName.trim();
        if (!clean) return;
        const { query: _omitQuery, ...safeFilter } = filter;
        const entry: SavedFlightView = {
            id: `view_${Date.now().toString(36)}`,
            name: clean,
            subview,
            filter: safeFilter,
            createdAt: new Date().toISOString(),
        };
        const next = [entry, ...savedViews].slice(0, 15);
        setSavedViews(next);
        saveFlightViews(next);
        setSaveViewName('');
        setSaveViewModalOpen(false);
        toast.success(`Saved view "${clean}"`);
    };

    const handleDeleteSavedView = (id: string) => {
        const next = savedViews.filter(v => v.id !== id);
        setSavedViews(next);
        saveFlightViews(next);
    };

    const presetViews: { id: string; label: string; icon: Icon; apply: () => void }[] = [
        { id: 'preset-upcoming', label: 'Upcoming flights', icon: Clock, apply: () => navigateSubview('log', { ...DEFAULT_FLIGHT_FILTER, time: 'upcoming' }) },
        { id: 'preset-favorites', label: 'Starred flights', icon: Star, apply: () => navigateSubview('log', { ...DEFAULT_FLIGHT_FILTER, favoritesOnly: true }) },
        { id: 'preset-missing', label: 'Needs cleanup', icon: Warning, apply: () => navigateSubview('log', { ...DEFAULT_FLIGHT_FILTER, missingDataOnly: true }) },
        ...(years.length > 0 ? [{ id: 'preset-year', label: `${years[0]} flights`, icon: CalendarBlank, apply: () => navigateSubview('log', { ...DEFAULT_FLIGHT_FILTER, year: years[0] }) }] : []),
    ];

    const savedViewMenuItems: TripMenuItem[] = [
        ...presetViews.map(p => ({ id: p.id, label: p.label, icon: p.icon, onSelect: p.apply })),
        ...(savedViews.length > 0 ? savedViews.map(v => ({
            id: v.id,
            label: v.name,
            icon: BookmarkSimple,
            separated: v.id === savedViews[0].id,
            onSelect: () => applySavedView(v),
        })) : []),
        {
            id: 'save-current',
            label: 'Save current filters…',
            icon: Plus,
            separated: true,
            onSelect: () => { setSaveViewName(''); setSaveViewModalOpen(true); },
        },
        ...(savedViews.length > 0 ? [{
            id: 'delete-latest',
            label: `Remove "${savedViews[0].name}"`,
            icon: Trash,
            tone: 'danger' as const,
            onSelect: () => handleDeleteSavedView(savedViews[0].id),
        }] : []),
    ];

    const showFilterToolbar = subview === 'log' || subview === 'stats';
    const timeOptions = (['all', 'upcoming', 'past'] as const).filter(t => !(subview === 'log' && myFlightsLayout !== 'table' && t !== 'all'));

    const flightActiveChips: ActiveFilterChip[] = [];
    if (log.scope === 'mine') flightActiveChips.push({ id: 'scope', label: 'Mine', onRemove: () => log.setScope('everyone') });
    if (filter.time !== 'all') flightActiveChips.push({ id: 'time', label: filter.time === 'upcoming' ? 'Upcoming' : 'Past', onRemove: () => patchFilter({ time: 'all' }) });
    if (filter.year !== 'all') flightActiveChips.push({ id: 'year', label: filter.year, onRemove: () => patchFilter({ year: 'all' }) });
    if (filter.tripScope === 'independent') flightActiveChips.push({ id: 'tripScope', label: 'No trip', onRemove: () => patchFilter({ tripScope: 'all' }) });
    if (filter.travelClass !== 'all') flightActiveChips.push({ id: 'class', label: filter.travelClass, onRemove: () => patchFilter({ travelClass: 'all' }) });
    if (filter.status !== 'all') flightActiveChips.push({ id: 'status', label: STATES.find(s => s.id === filter.status)?.label || filter.status, onRemove: () => patchFilter({ status: 'all' }) });
    if (filter.airline !== 'all') flightActiveChips.push({ id: 'airline', label: airlineOptions.find(o => o.key === filter.airline)?.label || filter.airline, onRemove: () => patchFilter({ airline: 'all' }) });
    if (filter.airport !== 'all') flightActiveChips.push({ id: 'airport', label: filter.airport, onRemove: () => patchFilter({ airport: 'all' }) });
    if (filter.originAirport !== 'all') flightActiveChips.push({ id: 'origin', label: `From ${filter.originAirport}`, onRemove: () => patchFilter({ originAirport: 'all' }) });
    if (filter.destinationAirport !== 'all') flightActiveChips.push({ id: 'dest', label: `To ${filter.destinationAirport}`, onRemove: () => patchFilter({ destinationAirport: 'all' }) });
    if (filter.aircraft !== 'all') flightActiveChips.push({ id: 'aircraft', label: aircraftOptions.find(a => a.id === filter.aircraft)?.label || filter.aircraft, onRemove: () => patchFilter({ aircraft: 'all' }) });
    if (filter.seatFilter !== 'all') flightActiveChips.push({ id: 'seat', label: SEAT_FILTERS.find(s => s.id === filter.seatFilter)?.label || filter.seatFilter, onRemove: () => patchFilter({ seatFilter: 'all' }) });
    if (filter.tag !== 'all') flightActiveChips.push({ id: 'tag', label: `#${tagOptions.find(t => t.id === filter.tag)?.label || filter.tag}`, onRemove: () => patchFilter({ tag: 'all' }) });
    if (filter.favoritesOnly) flightActiveChips.push({ id: 'fav', label: 'Favorites', onRemove: () => patchFilter({ favoritesOnly: false }) });
    if (filter.delayedOnly) flightActiveChips.push({ id: 'delayed', label: 'Delayed 15m+', onRemove: () => patchFilter({ delayedOnly: false }) });
    if (filter.recordedTrackOnly) flightActiveChips.push({ id: 'tracked', label: 'Tracked', onRemove: () => patchFilter({ recordedTrackOnly: false }) });
    if (filter.missingDataOnly) flightActiveChips.push({ id: 'missing', label: 'Missing info', onRemove: () => patchFilter({ missingDataOnly: false }) });
    if (filter.query.trim()) flightActiveChips.push({ id: 'query', label: `"${filter.query.trim()}"`, onRemove: () => { patchFilter({ query: '' }); setSearchOpen(false); } });

    const flightsOverflowItems: OverflowMenuItem[] = [
        ...(mobile ? [{ id: 'switch-roadtrips', label: 'Switch to Road trips', icon: ArrowsClockwise, onSelect: () => openPage('/roadtrips') }] : []),
        { id: 'import', label: 'Import flights', icon: UploadSimple, onSelect: () => setImportOpen(true) },
        { id: 'quality', label: 'Data quality & recovery', icon: Warning, onSelect: () => setDataQualityOpen(true) },
        ...(subview === 'log' && log.flights.length > 0 ? [
            { id: 'select', label: selecting ? 'Exit selection' : 'Select flights', icon: CheckSquare, onSelect: () => { setSelecting(s => !s); setSelected(new Set()); } },
            { id: 'exp-csv', label: 'Export CSV', icon: DownloadSimple, separated: true, onSelect: () => void exportAs('csv') },
            { id: 'exp-xlsx', label: 'Export Excel', icon: DownloadSimple, onSelect: () => void exportAs('xlsx') },
            { id: 'exp-json', label: 'Export JSON', icon: DownloadSimple, onSelect: () => void exportAs('json') },
            { id: 'exp-ics', label: 'Export Calendar (.ics)', icon: CalendarBlank, onSelect: () => void exportAs('ics') },
            { id: 'exp-airtrail', label: 'Export AirTrail JSON', icon: DownloadSimple, onSelect: () => void exportAs('airtrail') },
            { id: 'exp-share', label: 'Export Shareable JSON', icon: DownloadSimple, onSelect: () => void exportAs('share_json') },
            { id: 'exp-geojson', label: 'Export tracks (.geojson)', icon: DownloadSimple, onSelect: () => void exportAs('geojson') },
            { id: 'exp-gpx', label: 'Export tracks (.gpx)', icon: DownloadSimple, onSelect: () => void exportAs('gpx') },
        ] : []),
        { id: 'save-view', label: 'Save current filters…', icon: BookmarkSimple, separated: true, onSelect: () => { setSaveViewName(''); setSaveViewModalOpen(true); } },
    ];

    const subviewOptions = FLIGHTS_SUBVIEWS.map(sv => ({
        value: sv.id,
        label: mobile ? sv.shortLabel : sv.label,
        icon: SUBVIEW_ICON[sv.id],
        iconClassName: sv.id === 'live' && activeLiveCount > 0 ? 'text-rp-ochre' : undefined,
        count: sv.id === 'log' && log.flights.length > 0
            ? shown.length
            : sv.id === 'live' && activeLiveCount > 0
                ? activeLiveCount
                : undefined,
    }));

    return (
        <div className="custom-scrollbar h-full overflow-y-auto px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16">
            <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4">
                {/* Row 1: Title (+ JourneySwitch on desktop) | Search, Overflow, Sole Primary CTA */}
                <MobileNavBar
                    variant="root"
                    title="Flights"
                    trailing={
                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                aria-label="Search flights"
                                aria-pressed={searchOpen}
                                onClick={() => { setSearchOpen(o => !o); if (subview !== 'log' && subview !== 'stats') changeSubview('log'); }}
                                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                <MagnifyingGlass size={18} aria-hidden />
                            </button>
                            <OverflowMenu label="More flight actions" items={flightsOverflowItems} />
                            <PrimaryButton iconOnly icon={Plus} label="Add flight" onClick={() => setEditor({ kind: 'create' })} />
                        </div>
                    }
                />
                <div className="hidden md:flex items-center justify-between gap-3">
                    <div className="flex items-center gap-4">
                        <h1 className="text-[2rem] font-semibold leading-[1.04] tracking-[-0.025em] text-rp-ink sm:text-[2.34rem]">Flights</h1>
                        <JourneySwitch current="flights" />
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            aria-label="Search flights"
                            aria-pressed={searchOpen}
                            onClick={() => { setSearchOpen(o => !o); if (subview !== 'log' && subview !== 'stats') changeSubview('log'); }}
                            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                        >
                            <MagnifyingGlass size={18} aria-hidden />
                        </button>
                        <OverflowMenu label="More flight actions" items={flightsOverflowItems} />
                        <PrimaryButton icon={Plus} onClick={() => setEditor({ kind: 'create' })}>Add flight</PrimaryButton>
                    </div>
                </div>

                {/* Row 2: One View SelectMenu (+ Layout SegmentedControl on log desktop) + One Filter Button */}
                {log.loaded ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <SelectMenu<FlightsSubview>
                            label="Flights view"
                            value={subview}
                            options={subviewOptions}
                            onChange={changeSubview}
                        />
                        <div className="flex items-center gap-2">
                            {!mobile && subview === 'log' && log.flights.length > 0 ? (
                                <SegmentedControl<MyFlightsLayout>
                                    label="Flight layout"
                                    value={myFlightsLayout}
                                    onChange={changeMyFlightsLayout}
                                    options={[
                                        { value: 'journeys', label: 'Journeys', icon: SquaresFour },
                                        { value: 'compact', label: 'Compact', icon: List },
                                        { value: 'table', label: 'Table', icon: Table },
                                    ]}
                                />
                            ) : null}
                            {log.flights.length > 0 && showFilterToolbar ? (
                                <FilterControl
                                    activeCount={flightActiveChips.length}
                                    title="Filter flights"
                                    onReset={clearFilters}
                                    resultCount={shown.length}
                                    resultNoun={NOUN}
                                >
                                    <FilterSection title="Traveler">
                                        <FilterOptionGroup
                                            label="Traveler scope"
                                            value={log.scope}
                                            onChange={log.setScope}
                                            options={[
                                                { value: 'everyone', label: 'Everyone' },
                                                { value: 'mine', label: 'Mine' },
                                            ]}
                                        />
                                    </FilterSection>

                                    {timeOptions.length > 1 ? (
                                        <FilterSection title="Time">
                                            <FilterOptionGroup<typeof filter.time>
                                                label="Time"
                                                value={filter.time}
                                                onChange={t => patchFilter({ time: t })}
                                                columns={2}
                                                options={timeOptions.map(t => ({
                                                    value: t,
                                                    label: t === 'all' ? 'All' : t === 'upcoming' ? 'Upcoming' : 'Past',
                                                }))}
                                            />
                                        </FilterSection>
                                    ) : null}

                                    <FilterSection title="Year & scope">
                                        <div className="flex flex-col gap-2">
                                            {years.length > 1 ? (
                                                <SelectMenu<string>
                                                    size="sm"
                                                    label="Filter by year"
                                                    value={filter.year}
                                                    onChange={y => patchFilter({ year: y })}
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
                                                    aria-pressed={filter.tripScope === 'independent'}
                                                    onClick={() => patchFilter({ tripScope: filter.tripScope === 'independent' ? 'all' : 'independent' })}
                                                    className={cn(
                                                        'flex min-h-10 w-full items-center justify-between rounded-rp-inset border px-3 text-xs font-medium transition-colors',
                                                        filter.tripScope === 'independent'
                                                            ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink'
                                                            : 'border-rp-line/70 bg-rp-inset/45 text-rp-muted hover:text-rp-ink'
                                                    )}
                                                >
                                                    <span>Flights with no trip</span>
                                                    <span className="rp-tabular">{independentCount}</span>
                                                </button>
                                            ) : null}
                                        </div>
                                    </FilterSection>

                                    <FilterSection title="Flight details">
                                        <div className="grid grid-cols-2 gap-2">
                                            <SelectMenu<string>
                                                size="sm"
                                                label="Cabin class"
                                                value={filter.travelClass}
                                                onChange={v => patchFilter({ travelClass: v })}
                                                className="w-full justify-between"
                                                options={[
                                                    { value: 'all', label: 'Any class' },
                                                    ...CLASSES.map(c => ({ value: c, label: c })),
                                                ]}
                                            />
                                            <SelectMenu<string>
                                                size="sm"
                                                label="Status"
                                                value={filter.status}
                                                onChange={v => patchFilter({ status: v as JourneyState | 'all' })}
                                                className="w-full justify-between"
                                                options={[
                                                    { value: 'all', label: 'Any status' },
                                                    ...STATES.map(s => ({ value: s.id, label: s.label })),
                                                ]}
                                            />
                                        </div>
                                        <div className="flex flex-wrap gap-2 pt-1">
                                            <SearchablePicker
                                                label="Filter by airline"
                                                pillLabel={filter.airline === 'all' ? 'Airline' : airlineOptions.find(o => o.key === filter.airline)?.label || filter.airline}
                                                icon={Airplane}
                                                value={filter.airline}
                                                options={airlineOptions.map(o => ({ id: o.key, label: o.label, count: o.count, icon: Airplane }))}
                                                allOptionLabel="Any airline"
                                                searchPlaceholder="Search airlines…"
                                                onSelect={v => patchFilter({ airline: v })}
                                            />
                                            <SearchablePicker
                                                label="Filter by airport"
                                                pillLabel={filter.airport === 'all' ? 'Airport' : filter.airport}
                                                icon={Globe}
                                                value={filter.airport}
                                                options={airportOptions.map(o => ({ id: o.key, label: o.label, count: o.count, icon: Globe }))}
                                                allOptionLabel="Any airport"
                                                searchPlaceholder="Search IATA or city…"
                                                onSelect={v => patchFilter({ airport: v })}
                                            />
                                            <SearchablePicker
                                                label="Filter by origin airport"
                                                pillLabel={filter.originAirport === 'all' ? 'From' : `From ${filter.originAirport}`}
                                                icon={Airplane}
                                                value={filter.originAirport}
                                                options={airportOptions.map(o => ({ id: o.key, label: o.label, count: o.count, icon: Airplane }))}
                                                allOptionLabel="Any origin"
                                                searchPlaceholder="Search origin IATA…"
                                                onSelect={v => patchFilter({ originAirport: v })}
                                            />
                                            <SearchablePicker
                                                label="Filter by destination airport"
                                                pillLabel={filter.destinationAirport === 'all' ? 'To' : `To ${filter.destinationAirport}`}
                                                icon={Globe}
                                                value={filter.destinationAirport}
                                                options={airportOptions.map(o => ({ id: o.key, label: o.label, count: o.count, icon: Globe }))}
                                                allOptionLabel="Any destination"
                                                searchPlaceholder="Search destination IATA…"
                                                onSelect={v => patchFilter({ destinationAirport: v })}
                                            />
                                            {aircraftOptions.length > 0 ? (
                                                <SearchablePicker
                                                    label="Filter by aircraft"
                                                    pillLabel={filter.aircraft === 'all' ? 'Aircraft' : aircraftOptions.find(a => a.id === filter.aircraft)?.label || filter.aircraft}
                                                    icon={Airplane}
                                                    value={filter.aircraft}
                                                    options={aircraftOptions.map(a => ({ id: a.id, label: a.label, count: a.count, icon: Airplane }))}
                                                    allOptionLabel="Any aircraft"
                                                    searchPlaceholder="Search aircraft or tail…"
                                                    onSelect={v => patchFilter({ aircraft: v })}
                                                />
                                            ) : null}
                                            {tagOptions.length > 0 ? (
                                                <SearchablePicker
                                                    label="Filter by tag"
                                                    pillLabel={filter.tag === 'all' ? 'Tag' : `#${tagOptions.find(t => t.id === filter.tag)?.label || filter.tag}`}
                                                    icon={Tag}
                                                    value={filter.tag}
                                                    options={tagOptions.map(t => ({ id: t.id, label: t.label, count: t.count, icon: Tag }))}
                                                    allOptionLabel="Any tag"
                                                    searchPlaceholder="Search tags…"
                                                    onSelect={v => patchFilter({ tag: v })}
                                                />
                                            ) : null}
                                        </div>
                                        <SelectMenu<string>
                                            size="sm"
                                            label="Seat position"
                                            value={filter.seatFilter}
                                            onChange={v => patchFilter({ seatFilter: v as FlightFilterState['seatFilter'] })}
                                            className="w-full justify-between"
                                            options={SEAT_FILTERS.map(s => ({ value: s.id, label: s.label }))}
                                        />
                                    </FilterSection>

                                    <FilterSection title="Only show">
                                        <div className="flex flex-wrap gap-1.5">
                                            {([
                                                [filter.favoritesOnly, 'Favorites', () => patchFilter({ favoritesOnly: !filter.favoritesOnly })],
                                                [filter.delayedOnly, 'Delayed 15m+', () => patchFilter({ delayedOnly: !filter.delayedOnly })],
                                                [filter.recordedTrackOnly, 'Tracked', () => patchFilter({ recordedTrackOnly: !filter.recordedTrackOnly })],
                                                [filter.missingDataOnly, 'Missing info', () => patchFilter({ missingDataOnly: !filter.missingDataOnly })],
                                            ] as const).map(([active, label, toggle]) => (
                                                <button
                                                    key={label}
                                                    type="button"
                                                    aria-pressed={active}
                                                    onClick={toggle}
                                                    className={cn(
                                                        'inline-flex min-h-10 items-center rounded-full border px-3 text-xs font-medium transition-colors',
                                                        active ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink' : 'border-rp-line/70 bg-rp-inset/45 text-rp-muted hover:text-rp-ink'
                                                    )}
                                                >
                                                    {label}
                                                </button>
                                            ))}
                                            {grouping === 'journey' && subview === 'log' ? (
                                                <button
                                                    type="button"
                                                    aria-pressed={filter.groupProjection === 'whole_journeys'}
                                                    onClick={() => patchFilter({ groupProjection: filter.groupProjection === 'whole_journeys' ? 'matching_segments' : 'whole_journeys' })}
                                                    className={cn(
                                                        'inline-flex min-h-10 items-center rounded-full border px-3 text-xs font-medium transition-colors',
                                                        filter.groupProjection === 'whole_journeys' ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink' : 'border-rp-line/70 bg-rp-inset/45 text-rp-muted hover:text-rp-ink'
                                                    )}
                                                >
                                                    {filter.groupProjection === 'whole_journeys' ? 'Whole journeys' : 'Matching legs'}
                                                </button>
                                            ) : null}
                                        </div>
                                    </FilterSection>

                                    {subview === 'log' && myFlightsLayout === 'table' ? (
                                        <FilterSection title="Table options">
                                            <div className="flex flex-col gap-2">
                                                <FilterOptionGroup<JourneyGrouping>
                                                    label="Group flights"
                                                    value={grouping}
                                                    onChange={changeGrouping}
                                                    columns={2}
                                                    options={[
                                                        { value: 'journey', label: 'Journeys' },
                                                        { value: 'year', label: 'By year' },
                                                        { value: 'none', label: 'No grouping' },
                                                    ]}
                                                />
                                                <div className="grid grid-cols-2 gap-2">
                                                    <SelectMenu<FlightDensity>
                                                        size="sm"
                                                        label="Row density"
                                                        value={density}
                                                        onChange={changeDensity}
                                                        className="w-full justify-between"
                                                        options={(['detailed', 'compact', 'cards'] as FlightDensity[]).map(d => ({ value: d, label: DENSITY_META[d].label }))}
                                                    />
                                                    <SelectMenu<string>
                                                        size="sm"
                                                        label="Sort flights"
                                                        value={`${sortKey}:${sortAsc ? 'asc' : 'desc'}`}
                                                        onChange={val => {
                                                            const [k, dir] = val.split(':');
                                                            changeSort(k as JourneySortKey, dir === 'asc');
                                                        }}
                                                        className="w-full justify-between"
                                                        options={SORTS.map(s => ({ value: `${s.key}:${s.asc ? 'asc' : 'desc'}`, label: s.label }))}
                                                    />
                                                </div>
                                            </div>
                                        </FilterSection>
                                    ) : null}

                                    <FilterSection title="Saved views">
                                        <div className="flex flex-col gap-1.5">
                                            {savedViewMenuItems.slice(0, 8).map(item => (
                                                <button
                                                    key={item.id}
                                                    type="button"
                                                    onClick={item.onSelect}
                                                    className={cn(
                                                        'flex min-h-10 w-full items-center gap-2 rounded-rp-inset border border-rp-line/70 bg-rp-surface px-3 text-left text-xs font-medium hover:bg-rp-inset',
                                                        item.tone === 'danger' ? 'text-rp-rust' : 'text-rp-ink'
                                                    )}
                                                >
                                                    <item.icon size={14} className="shrink-0 opacity-70" aria-hidden />
                                                    <span className="truncate">{item.label}</span>
                                                </button>
                                            ))}
                                        </div>
                                    </FilterSection>
                                </FilterControl>
                            ) : null}
                        </div>
                    </div>
                ) : null}

                {searchOpen || filter.query ? (
                    <div className="flex min-h-11 items-center gap-2 rounded-full border border-rp-line bg-rp-surface px-4 rp-shadow-soft">
                        <MagnifyingGlass size={16} className="shrink-0 text-rp-muted" aria-hidden />
                        <input
                            type="search"
                            value={filter.query}
                            onChange={e => {
                                const q = e.target.value;
                                patchFilter({ query: q });
                                if (q && subview !== 'log' && subview !== 'stats') changeSubview('log');
                            }}
                            placeholder="Search airline, route, flight #, aircraft, PNR, tag…"
                            aria-label="Search flights"
                            autoFocus={searchOpen && !filter.query}
                            className="min-w-0 flex-1 bg-transparent text-base text-rp-ink outline-none placeholder:text-rp-muted md:text-sm"
                        />
                        <button
                            type="button"
                            aria-label="Close search"
                            onClick={() => { patchFilter({ query: '' }); setSearchOpen(false); }}
                            className="inline-flex size-8 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                        >
                            <X size={15} aria-hidden />
                        </button>
                    </div>
                ) : null}

                {log.loaded && log.flights.length > 0 && showFilterToolbar ? (
                    <ActiveFilterChips chips={flightActiveChips} onClearAll={clearFilters} />
                ) : null}

                {log.loadError ? (
                    <EmptyCard>
                        <RpEmpty title="Couldn't load your flights" action={<PrimaryButton onClick={() => log.refreshData()}>Try again</PrimaryButton>}>
                            {log.loadError}
                        </RpEmpty>
                    </EmptyCard>
                ) : null}

                {subview !== 'live' ? (
                    <FlightAlerts alerts={alerts.alerts} onDismiss={alerts.dismiss} notify={alerts.notify} canNotify={alerts.canNotify} onToggleNotify={() => void alerts.toggleNotify()} watching={alerts.watching} browserOnly={alerts.browserOnly} />
                ) : null}

                {log.loaded && subview === 'log' ? <LiveNow items={log.flights} onOpen={open} brandfetchApiKey={brandfetchApiKey} /> : null}

                {log.loaded && log.flights.length > 0 && showFilterToolbar && filtering ? (
                    <div className="flex items-center justify-between gap-2 px-1 text-xs text-rp-muted">
                        <span className="rp-tabular">
                            Showing <strong className="text-rp-ink">{shown.length}</strong> of {log.flights.length} {log.flights.length === 1 ? 'flight' : 'flights'}
                        </span>
                        <button
                            type="button"
                            onClick={() => { setSaveViewName(''); setSaveViewModalOpen(true); }}
                            className="font-medium text-rp-ink underline underline-offset-2 hover:opacity-75"
                        >
                            Save view
                        </button>
                    </div>
                ) : null}

                {/* Subview 1: Overview (UX-02) */}
                {log.loaded && subview === 'overview' ? (
                    <FlightsOverview
                        records={log.flights}
                        users={log.users}
                        now={now}
                        brandfetchApiKey={brandfetchApiKey}
                        onOpenFlight={open}
                        onNewFlight={() => setEditor({ kind: 'create' })}
                        onImportFlights={() => setImportOpen(true)}
                        onNavigateSubview={navigateSubview}
                    />
                ) : null}

                {/* Subview 3: Live & Upcoming (UX-01, UX-02) */}
                {log.loaded && subview === 'live' ? (
                    <FlightsLiveBoard
                        records={log.flights}
                        now={now}
                        alerts={alerts.alerts}
                        onDismissAlert={alerts.dismiss}
                        notify={alerts.notify}
                        canNotify={alerts.canNotify}
                        onToggleNotify={() => void alerts.toggleNotify()}
                        watching={alerts.watching}
                        browserOnly={alerts.browserOnly}
                        brandfetchApiKey={brandfetchApiKey}
                        onOpenFlight={open}
                        onNewFlight={() => setEditor({ kind: 'create' })}
                    />
                ) : null}

                {/* Subview 4: Statistics (UX-01, UX-04, FUI-023..FUI-036) */}
                {log.loaded && subview === 'stats' ? (
                    log.flights.length === 0 ? (
                        <EmptyCard>
                            <RpEmpty title="No flight statistics yet" action={<PrimaryButton icon={Plus} onClick={() => setEditor({ kind: 'create' })}>New flight</PrimaryButton>}>
                                Log flights to unlock distance, airline, airport, and emissions analytics.
                            </RpEmpty>
                        </EmptyCard>
                    ) : (
                        <div className="flex flex-col gap-5">
                            <AviationPassportReport
                                records={reportRecords}
                                users={log.users}
                                selectedYear={filter.year}
                                onYearChange={y => patchFilter({ year: y })}
                                onFilterLog={openHistoricalLog}
                                onOpenFlight={open}
                                onOpenMap={() => openPage(mapLink({ mode: 'flight' }))}
                                brandfetchApiKey={brandfetchApiKey}
                                now={now}
                            />
                            {shown.length === 0 ? (
                                <EmptyCard>
                                    <RpEmpty title="No flights match these filters" action={<button type="button" onClick={clearFilters} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Clear filters</button>}>
                                        Adjust your active filters or pick another year to inspect detailed breakdowns.
                                    </RpEmpty>
                                </EmptyCard>
                            ) : (
                                <FlightsAnalyticsPanel
                                    records={shown}
                                    users={log.users}
                                    now={now}
                                    onFilterLog={openHistoricalLog}
                                    onOpenFlight={open}
                                    brandfetchApiKey={brandfetchApiKey}
                                />
                            )}
                        </div>
                    )
                ) : null}

                {/* Subview 5: Logbook (UX-01) */}
                {log.loaded && subview === 'logbook' ? (
                    <FlightsLogbook
                        records={log.flights}
                        onFilterLog={patch => navigateSubview('log', patch)}
                        onOpenFlight={open}
                        initialAirport={filter.airport !== 'all' ? filter.airport : undefined}
                        brandfetchApiKey={brandfetchApiKey}
                    />
                ) : null}

                {/* Subview 2: Flight Log */}
                {subview === 'log' || !log.loaded ? (
                    <section aria-label="Your flights" className="flex flex-col gap-4">
                        {!log.loaded ? (
                            <div className="flex flex-col gap-3" aria-busy="true">
                                {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-16 animate-pulse rounded-rp-tile bg-rp-surface/70" />)}
                            </div>
                        ) : log.flights.length === 0 ? (
                            <EmptyCard>
                                <RpEmpty title="No flights yet" action={
                                    <span className="flex flex-wrap justify-center gap-2">
                                        <button type="button" onClick={() => setEditor({ kind: 'create' })} className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}><Plus size={16} aria-hidden /> New flight</button>
                                        <button type="button" onClick={() => setImportOpen(true)} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}><UploadSimple size={16} aria-hidden /> Import</button>
                                    </span>
                                }>
                                    Log a flight or import your history and it appears here.
                                </RpEmpty>
                            </EmptyCard>
                        ) : shown.length === 0 ? (
                            <EmptyCard>
                                <RpEmpty title="No flights match" action={<button type="button" onClick={clearFilters} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Clear filters</button>}>
                                    Try another search or filter.
                                </RpEmpty>
                            </EmptyCard>
                        ) : myFlightsLayout !== 'table' ? (
                            <MyFlightsJourneys
                                allRecords={log.flights}
                                filteredRecords={shown}
                                selectedYear={filter.year}
                                onYearChange={y => patchFilter({ year: y })}
                                tab={myFlightsTab}
                                onTabChange={tab => {
                                    setMyFlightsTab(tab);
                                    if (filter.time !== 'all') patchFilter({ time: 'all' });
                                }}
                                layout={myFlightsLayout}
                                onLayoutChange={changeMyFlightsLayout}
                                now={now}
                                brandfetchApiKey={brandfetchApiKey}
                                selectedIds={selecting ? selected : undefined}
                                onOpen={open}
                                onOpenTrip={onTripClick}
                                onOpenAirport={code => navigateSubview('logbook', { airport: code })}
                                onAddFlight={() => setEditor({ kind: 'create' })}
                                onClearFilters={clearFilters}
                                onUngroup={legIds => void separate(log.flights.filter(r => legIds.includes(r.flight.id)))}
                                onToggleSelect={legIds => {
                                    setSelecting(true);
                                    setSelected(prev => {
                                        const next = new Set(prev);
                                        const allIn = legIds.every(id => next.has(id));
                                        legIds.forEach(id => { if (allIn) next.delete(id); else next.add(id); });
                                        return next;
                                    });
                                }}
                                hasActiveFilter={filtering}
                                showWholeJourneys={filter.groupProjection === 'whole_journeys'}
                            />
                        ) : (
                            <div className="flex flex-col gap-3">
                                {mobile ? (
                                    <div className="flex items-center justify-end">
                                        <SegmentedControl<MyFlightsLayout>
                                            compact
                                            label="View layout"
                                            value={myFlightsLayout}
                                            onChange={changeMyFlightsLayout}
                                            options={[
                                                { value: 'journeys', label: 'Journeys', icon: SquaresFour },
                                                { value: 'compact', label: 'Compact', icon: List },
                                                { value: 'table', label: 'Table', icon: Table },
                                            ]}
                                        />
                                    </div>
                                ) : null}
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
                                    grouping={grouping}
                                    density={density}
                                    groupProjection={filter.groupProjection}
                                    canonicalUnits={canonicalUnits}
                                    now={now}
                                    onTimeline={g => setTimelineId(g.id)}
                                />
                            </div>
                        )}
                    </section>
                ) : null}
            </div>

            {selecting && subview === 'log' ? (
                <div className="pointer-events-none fixed inset-x-0 bottom-[calc(96px+env(safe-area-inset-bottom,0px))] z-sticky flex justify-center px-3 md:bottom-6">
                    <div className="rp-root pointer-events-auto flex max-w-full flex-wrap items-center gap-2 rounded-[1.75rem] bg-rp-ink py-1.5 pr-1.5 pl-5 text-rp-on-ink rp-shadow-float">
                        <span className="rp-tabular text-sm">
                            {tickets.length} selected{selectedHiddenCount > 0 ? ` (${selectedHiddenCount} hidden)` : ''}
                        </span>
                        {selectedHiddenCount > 0 ? (
                            <button type="button" onClick={() => setSelected(new Set(tickets.map(r => r.flight.id)))} className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-rp-on-ink/80 outline-none hover:bg-rp-on-ink/10 focus-visible:ring-2 focus-visible:ring-rp-paper">
                                Clear hidden
                            </button>
                        ) : null}
                        <button type="button" onClick={toggleSelectAllShown} className="inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium outline-none hover:bg-rp-on-ink/10 focus-visible:ring-2 focus-visible:ring-rp-paper">
                            {allShownSelected ? 'Clear' : 'Select all'}
                        </button>
                        <SearchablePicker
                            label="Move selected flights to a trip"
                            pillLabel="Add to trip"
                            icon={Suitcase}
                            value=""
                            options={[
                                { id: '__new__', label: 'New trip from selected', icon: Plus },
                                ...tripChoices.map(t => ({ id: t.id, label: t.name, icon: Suitcase })),
                            ]}
                            allOptionLabel="No trip"
                            allOptionId="unassigned"
                            searchPlaceholder="Choose trip…"
                            triggerClassName="!bg-rp-mustard !text-rp-on-mustard hover:!bg-rp-mustard/90"
                            onSelect={id => {
                                if (tickets.length === 0) return;
                                if (id === '__new__') void makeTrip(tickets).then(clearSelectedVisible);
                                else void assign(tickets, id).then(clearSelectedVisible);
                            }}
                        />
                        <TripMenu
                            label="Group the selected flights"
                            pill={{ label: 'Group', icon: Stack }}
                            items={[
                                { id: 'join', label: 'Join as one journey', icon: Stack, onSelect: () => { if (tickets.length >= 2) void joinJourney(tickets).then(clearSelectedVisible); } },
                                { id: 'alone', label: 'Show separately', icon: X, onSelect: () => { if (tickets.length) void separate(tickets).then(clearSelectedVisible); } },
                                { id: 'auto', label: 'Group automatically', icon: ArrowsClockwise, onSelect: () => { if (tickets.length) void regroup(tickets, undefined, 'Back to automatic grouping').then(clearSelectedVisible); } },
                            ]}
                        />
                        <button
                            type="button"
                            disabled={tickets.length === 0}
                            onClick={() => bulkToggleFavorite(tickets)}
                            aria-label="Star or unstar selected flights"
                            title="Toggle star"
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium outline-none hover:bg-rp-on-ink/10 focus-visible:ring-2 focus-visible:ring-rp-paper disabled:opacity-40"
                        >
                            <Star size={16} /> Star
                        </button>
                        <button
                            type="button"
                            disabled={tickets.length === 0}
                            onClick={() => { setBulkTagDraft(''); setBulkTagOpen(true); }}
                            aria-label="Tag selected flights"
                            title="Add tag"
                            className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium outline-none hover:bg-rp-on-ink/10 focus-visible:ring-2 focus-visible:ring-rp-paper disabled:opacity-40"
                        >
                            <Tag size={16} /> Tag
                        </button>
                        <button type="button" disabled={tickets.length === 0} onClick={() => setDeleting(tickets)} aria-label="Delete selected flights" className="inline-flex size-11 items-center justify-center rounded-full outline-none hover:bg-rp-on-ink/10 focus-visible:ring-2 focus-visible:ring-rp-paper disabled:opacity-40">
                            <Trash size={18} />
                        </button>
                    </div>
                </div>
            ) : null}

            <JourneySheet
                record={detail}
                trips={tripChoices}
                noun="flight"
                allFlights={log.flights.map(r => r.flight)}
                onClose={() => setDetailId(null)}
                onEdit={rec => { setDetailId(null); setEditor({ kind: 'edit', record: rec }); }}
                onDelete={rec => remove([rec])}
                onAssign={(rec, tripId) => void assign([rec], tripId)}
                onCreateTrip={rec => { setDetailId(null); void makeTrip([rec]); }}
                onOpenTrip={onTripClick ? id => { setDetailId(null); onTripClick(id); } : undefined}
                onShowOnMap={rec => openPage(mapLink({ route: [rec.flight.origin, rec.flight.destination], mode: 'flight', flightId: rec.flight.id }))}
                onSaveDetails={saveDetails}
                onFilterAirline={key => { setDetailId(null); navigateSubview('log', { airline: key }); }}
                onFilterRoute={(org, dst) => { setDetailId(null); navigateSubview('log', { originAirport: org, destinationAirport: dst, airport: 'all' }); }}
                onOpenDisruption={rec => { setDetailId(null); setDisruptionRecord(rec); }}
                brandfetchApiKey={brandfetchApiKey}
                members={log.users}
            />
            <DisruptionSheet
                record={disruptionRecord}
                onClose={() => setDisruptionRecord(null)}
                onAddReplacement={(seed, tid) => setEditor({ kind: 'create', seed, tripId: tid })}
                brandfetchApiKey={brandfetchApiKey}
            />
            <DataQualitySheet
                open={dataQualityOpen}
                records={log.flights}
                onClose={() => setDataQualityOpen(false)}
                onFilterLog={patch => navigateSubview('log', patch)}
                onApplied={() => log.refreshData()}
            />
            <JourneyTimeline
                group={timelineGroup}
                onClose={() => setTimelineId(null)}
                onOpenLeg={rec => { setTimelineId(null); setDetailId(rec.flight.id); }}
                onOpenTrip={onTripClick ? id => { setTimelineId(null); onTripClick(id); } : undefined}
                onRenameTrip={(tripId, name) => attempt(async () => { const t = log.trips.find(x => x.id === tripId); if (t) await dataService.updateTrip({ ...t, name }); })}
                onTakeOff={rec => void assign([rec], 'unassigned')}
                onCreateTrip={group => { setTimelineId(null); void makeTrip(group.legs); }}
                onSeparate={group => { setTimelineId(null); void separate(group.legs); }}
                onAuto={group => { setTimelineId(null); void regroup(group.legs, undefined, 'Back to automatic grouping'); }}
                brandfetchApiKey={brandfetchApiKey}
            />
            <JourneyEditor
                target={editor}
                trips={tripChoices}
                users={log.users}
                modes={['Flight']}
                noun="flight"
                settings={log.workspaceSettings}
                brandfetchApiKey={brandfetchApiKey}
                onClose={() => setEditor(null)}
                onSave={log.saveJourney}
                history={log.flights}
                onNextLeg={(saved, tid) => setEditor({ kind: 'create', tripId: tid === 'unassigned' ? undefined : tid, seed: { mode: saved.mode, origin: saved.destination, departureDate: saved.arrivalDate || saved.departureDate, arrivalDate: saved.arrivalDate || saved.departureDate, confirmationCode: saved.confirmationCode, departureTime: '', arrivalTime: '' } })}
            />
            <ImportSheet
                open={importOpen}
                existing={log.allFlights}
                trips={tripChoices}
                onClose={() => setImportOpen(false)}
                onImported={n => { toast.success(`Imported ${n} ${n === 1 ? 'flight' : 'flights'}`); log.refreshData(); }}
                brandfetchApiKey={brandfetchApiKey}
            />
            <RpSheet
                open={saveViewModalOpen}
                onClose={() => setSaveViewModalOpen(false)}
                title="Save filtered view"
                footer={
                    <>
                        <button type="button" onClick={() => setSaveViewModalOpen(false)} className="inline-flex min-h-11 items-center rounded-full bg-rp-inset px-5 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">Cancel</button>
                        <button type="button" onClick={handleSaveCurrentView} disabled={!saveViewName.trim()} className="inline-flex min-h-11 items-center rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none hover:bg-rp-ink/90 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-rp-muted">Save view</button>
                    </>
                }
            >
                <div className="flex flex-col gap-2">
                    <label htmlFor="save-view-name" className="text-xs font-medium text-rp-muted">View name</label>
                    <input
                        id="save-view-name"
                        type="text"
                        value={saveViewName}
                        onChange={e => setSaveViewName(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); handleSaveCurrentView(); } }}
                        placeholder="e.g. Long-haul Starred"
                        className="min-h-11 w-full rounded-rp-inset bg-rp-inset px-3 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                        autoFocus
                    />
                    <p className="text-xs text-rp-muted">Saves active filters and subview locally. Search text is omitted so booking codes stay private.</p>
                </div>
            </RpSheet>
            <RpSheet
                open={bulkTagOpen}
                onClose={() => setBulkTagOpen(false)}
                title={`Tag ${tickets.length} ${tickets.length === 1 ? 'flight' : 'flights'}`}
                footer={
                    <>
                        <button type="button" onClick={() => setBulkTagOpen(false)} className="inline-flex min-h-11 items-center rounded-full bg-rp-inset px-5 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">Cancel</button>
                        <button type="button" onClick={() => bulkApplyTag(tickets, bulkTagDraft)} disabled={!bulkTagDraft.trim()} className="inline-flex min-h-11 items-center rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none hover:bg-rp-ink/90 disabled:opacity-40 focus-visible:ring-2 focus-visible:ring-rp-muted">Apply tag</button>
                    </>
                }
            >
                <div className="flex flex-col gap-2">
                    <label htmlFor="bulk-tag-input" className="text-xs font-medium text-rp-muted">Tag name</label>
                    <input
                        id="bulk-tag-input"
                        type="text"
                        value={bulkTagDraft}
                        onChange={e => setBulkTagDraft(e.target.value)}
                        onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); bulkApplyTag(tickets, bulkTagDraft); } }}
                        placeholder="e.g. Business, Family, Mileage Run"
                        className="min-h-11 w-full rounded-rp-inset bg-rp-inset px-3 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                        autoFocus
                    />
                </div>
            </RpSheet>
            <RpSheet
                open={Boolean(deleting) && !detail}
                onClose={() => setDeleting(null)}
                title={deleting ? `Delete ${deleting.length === 1 ? 'this flight' : `${deleting.length} flights`}?` : ''}
                footer={deleting ? (
                    <>
                        <button type="button" onClick={() => setDeleting(null)} className="inline-flex min-h-11 items-center rounded-full bg-rp-inset px-5 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">Keep {deleting.length === 1 ? 'flight' : 'flights'}</button>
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

export default FlightsNew;
