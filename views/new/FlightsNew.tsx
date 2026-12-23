import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Transport, Trip } from '../../types';
import { dataService } from '../../services/mockDb';
import { ScopeSwitch } from '../../components/new/ScopeSwitch';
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
import { RpChip, RpEmpty, RpSheet, useIsMobile } from '../../components/new/ui';
import { MobileNavBar, MobileNavButton } from '../../components/new/mobile/MobileNavBar';
import { MobileFilterSheet, MobileFilterTrigger } from '../../components/new/mobile/MobileFilterSheet';
import { RpPageToolbar } from '../../components/new/PageToolbar';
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
    const moreFilterCount = [
        filter.originAirport !== 'all', filter.destinationAirport !== 'all', filter.aircraft !== 'all', filter.tag !== 'all',
        filter.seatFilter !== 'all', filter.favoritesOnly, filter.delayedOnly, filter.recordedTrackOnly, filter.missingDataOnly,
    ].filter(Boolean).length;
    const currentYearCount = useMemo(() => {
        const y = String(new Date(now).getFullYear());
        return log.flights.filter(r => (r.flight.departureDate || '').startsWith(y)).length;
    }, [log.flights, now]);

    return (
        <div className="custom-scrollbar h-full overflow-y-auto px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16">
            <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
                <MobileNavBar
                    variant="root"
                    title="Flights"
                    trailing={
                        <MobileNavButton label="Add flight" tone="ink" onClick={() => setEditor({ kind: 'create' })}>
                            <Plus size={20} aria-hidden />
                        </MobileNavButton>
                    }
                />
                {mobile ? (
                    <div className="flex flex-col gap-3">
                        <div className="-mx-3 flex items-center justify-between gap-1.5 overflow-x-auto px-3 [scrollbar-width:none]">
                            <div className="shrink-0"><JourneySwitch current="flights" /></div>
                            <ScopeSwitch scope={log.scope} onChange={log.setScope} className="flex shrink-0 items-center gap-1" />
                        </div>
                        <RpPageToolbar
                            tools={tools}
                            ariaLabel="Flight tools"
                            search={{
                                open: searchOpen || Boolean(filter.query),
                                query: filter.query,
                                onQueryChange: q => {
                                    patchFilter({ query: q });
                                    if (q && subview !== 'log' && subview !== 'stats') changeSubview('log');
                                },
                                onClose: () => setSearchOpen(false),
                                label: 'Search flights',
                                placeholder: 'Search airline, route, flight #, aircraft, PNR, tag…',
                            }}
                            className="-my-1"
                        />
                    </div>
                ) : (
                    <>
                        <JourneySwitch current="flights" />
                        <div className="flex flex-wrap items-center justify-between gap-x-3">
                            <h1 className="hidden text-[2rem] font-semibold leading-[1.04] tracking-[-0.025em] text-rp-ink sm:text-[2.34rem] md:block">Flights</h1>
                            <RpPageToolbar
                                tools={tools}
                                ariaLabel="Flight tools"
                                search={{
                                    open: searchOpen || Boolean(filter.query),
                                    query: filter.query,
                                    onQueryChange: q => {
                                        patchFilter({ query: q });
                                        if (q && subview !== 'log' && subview !== 'stats') changeSubview('log');
                                    },
                                    onClose: () => setSearchOpen(false),
                                    label: 'Search flights',
                                    placeholder: 'Search airline, route, flight #, aircraft, PNR, tag…',
                                }}
                                className="-my-2"
                            />
                        </div>
                        <ScopeSwitch scope={log.scope} onChange={log.setScope} className="-mt-3 flex items-center gap-1" />
                    </>
                )}

                {log.loaded ? (
                    mobile ? (
                        <div className="rp-mob-scroll-fade -m-3 overflow-x-auto p-3 [scrollbar-width:none]">
                            <SwipeTabs
                                items={FLIGHTS_SUBVIEWS.map(sv => ({
                                    id: sv.id,
                                    title: sv.shortLabel,
                                    icon: SUBVIEW_ICON[sv.id] as any,
                                    badge: sv.id === 'log'
                                        ? <span className="rp-tabular text-xs font-semibold">{shown.length}</span>
                                        : sv.id === 'live' && activeLiveCount > 0
                                            ? <span className="rp-tabular text-xs font-semibold text-rp-ochre">{activeLiveCount}</span>
                                            : undefined,
                                }))}
                                value={subview}
                                onChange={id => changeSubview(id as FlightsSubview)}
                                panels={false}
                                label="Flights workspace sections"
                                className="w-max min-w-full"
                                compact
                                listClassName="bg-rp-surface rp-shadow-soft"
                            />
                        </div>
                    ) : (
                        <nav aria-label="Flights workspace sections" className="flex flex-wrap items-center gap-1.5 rounded-full bg-rp-surface p-1.5 rp-shadow-rest">
                            {FLIGHTS_SUBVIEWS.map(sv => {
                                const IconC = SUBVIEW_ICON[sv.id];
                                const active = subview === sv.id;
                                return (
                                    <button
                                        key={sv.id}
                                        type="button"
                                        aria-current={active ? 'page' : undefined}
                                        onClick={() => changeSubview(sv.id)}
                                        className={cn(
                                            'inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted',
                                            active ? 'bg-rp-ink text-rp-on-ink' : 'text-rp-muted hover:bg-rp-inset hover:text-rp-ink'
                                        )}
                                    >
                                        <IconC size={16} aria-hidden />
                                        <span>{sv.label}</span>
                                        {sv.id === 'log' && log.flights.length > 0 ? (
                                            <span className={cn('rp-tabular rounded-full px-2 py-0.5 text-xs font-semibold', active ? 'bg-rp-on-ink/15 text-rp-on-ink' : 'bg-rp-inset text-rp-muted')}>
                                                {filtering ? `${shown.length}/${log.flights.length}` : log.flights.length}
                                            </span>
                                        ) : null}
                                        {sv.id === 'live' && activeLiveCount > 0 ? (
                                            <span className={cn('rp-tabular rounded-full px-2 py-0.5 text-xs font-semibold', active ? 'bg-rp-mustard text-rp-on-mustard' : 'bg-rp-ochre/15 text-rp-ochre')}>
                                                {activeLiveCount}
                                            </span>
                                        ) : null}
                                    </button>
                                );
                            })}
                            {currentYearCount > 0 && subview === 'stats' && filter.year !== String(new Date(now).getFullYear()) ? (
                                <button
                                    type="button"
                                    onClick={() => patchFilter({ year: String(new Date(now).getFullYear()) })}
                                    className="ml-auto inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                                >
                                    Focus {new Date(now).getFullYear()} ({currentYearCount})
                                </button>
                            ) : null}
                        </nav>
                    )
                ) : null}

                {log.loadError ? (
                    <EmptyCard>
                        <RpEmpty title="Couldn't load your flights" action={<button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink')} onClick={() => log.refreshData()}>Try again</button>}>
                            {log.loadError}
                        </RpEmpty>
                    </EmptyCard>
                ) : null}

                {subview !== 'live' ? (
                    <FlightAlerts alerts={alerts.alerts} onDismiss={alerts.dismiss} notify={alerts.notify} canNotify={alerts.canNotify} onToggleNotify={() => void alerts.toggleNotify()} watching={alerts.watching} browserOnly={alerts.browserOnly} />
                ) : null}

                {log.loaded && subview === 'log' ? <LiveNow items={log.flights} onOpen={open} brandfetchApiKey={brandfetchApiKey} /> : null}

                {/* Shared Filter Strip & Active Summary across Flight Log and Statistics (UX-04) */}
                {log.loaded && log.flights.length > 0 && showFilterToolbar ? (
                    <div className="flex flex-col gap-3">
                        {mobile ? (
                            <>
                                <div className="rp-mob-scroll-fade -mx-3 flex items-center gap-2 overflow-x-auto px-3 py-0.5 [scrollbar-width:none]" role="group" aria-label="Flight filters and actions">
                                    <MobileFilterTrigger activeCount={activeFilterCount} onClick={() => setMobileFiltersOpen(true)} />
                                    {subview === 'log' && myFlightsLayout === 'table' ? (
                                        <TripMenu
                                            label="Sort flights"
                                            pill={{ label: sortLabel, icon: ArrowDown }}
                                            items={SORTS.map(s => ({ id: `${s.key}-${s.asc}`, label: s.label, icon: CalendarBlank, selected: s.key === sortKey && s.asc === sortAsc, onSelect: () => changeSort(s.key, s.asc) }))}
                                        />
                                    ) : null}
                                    <TripMenu
                                        label="Saved filter views"
                                        pill={{ label: 'Views', icon: BookmarkSimple }}
                                        items={savedViewMenuItems}
                                    />
                                    {subview === 'log' ? (
                                        <TripMenu
                                            label="Export flights"
                                            pill={{ label: 'Export', icon: DownloadSimple }}
                                            items={[
                                                { id: 'csv', label: 'CSV', icon: DownloadSimple, onSelect: () => void exportAs('csv') },
                                                { id: 'xlsx', label: 'Excel', icon: DownloadSimple, onSelect: () => void exportAs('xlsx') },
                                                { id: 'json', label: 'JSON', icon: DownloadSimple, onSelect: () => void exportAs('json') },
                                                { id: 'ics', label: 'Calendar (.ics)', icon: CalendarBlank, onSelect: () => void exportAs('ics') },
                                                { id: 'airtrail', label: 'AirTrail JSON', icon: DownloadSimple, onSelect: () => void exportAs('airtrail') },
                                                { id: 'share_json', label: 'Shareable JSON (redacted)', icon: DownloadSimple, onSelect: () => void exportAs('share_json') },
                                                { id: 'geojson', label: 'Flight tracks (.geojson)', icon: DownloadSimple, onSelect: () => void exportAs('geojson') },
                                                { id: 'gpx', label: 'Flight tracks (.gpx)', icon: DownloadSimple, onSelect: () => void exportAs('gpx') },
                                            ]}
                                        />
                                    ) : null}
                                </div>

                                <MobileFilterSheet
                                    open={mobileFiltersOpen}
                                    onClose={() => setMobileFiltersOpen(false)}
                                    title="Filter flights"
                                    activeCount={activeFilterCount}
                                    onReset={clearFilters}
                                    resultCount={shown.length}
                                    resultNoun={NOUN}
                                >
                                    {timeOptions.length > 1 ? (
                                        <div className="flex flex-col gap-2">
                                            <span className="text-xs font-semibold uppercase tracking-[0.12em] text-rp-muted">Time</span>
                                            <div className="flex flex-wrap gap-2">
                                                {timeOptions.map(t => (
                                                    <RpChip key={t} selected={filter.time === t} onClick={() => patchFilter({ time: t })}>
                                                        {t === 'all' ? 'All' : t === 'upcoming' ? 'Upcoming' : 'Past'}
                                                    </RpChip>
                                                ))}
                                            </div>
                                        </div>
                                    ) : null}

                                    <div className="flex flex-col gap-2">
                                        <span className="text-xs font-semibold uppercase tracking-[0.12em] text-rp-muted">Scope</span>
                                        <div className="flex flex-wrap gap-2">
                                            {years.length > 1 ? (
                                                <TripMenu
                                                    label="Filter by year"
                                                    pill={{ label: filter.year === 'all' ? 'All years' : filter.year, icon: CalendarBlank }}
                                                    items={[
                                                        { id: 'all', label: 'All years', icon: X, selected: filter.year === 'all', onSelect: () => patchFilter({ year: 'all' }) },
                                                        ...years.map(y => ({ id: y, label: y, icon: CalendarBlank, selected: filter.year === y, onSelect: () => patchFilter({ year: y }) })),
                                                    ]}
                                                />
                                            ) : null}
                                            {independentCount > 0 ? (
                                                <RpChip
                                                    selected={filter.tripScope === 'independent'}
                                                    onClick={() => patchFilter({ tripScope: filter.tripScope === 'independent' ? 'all' : 'independent' })}
                                                >
                                                    <Suitcase size={16} aria-hidden /> No trip <span className="rp-tabular text-sm font-semibold">{independentCount}</span>
                                                </RpChip>
                                            ) : null}
                                            {subview === 'log' ? (
                                                <RpChip selected={selecting} onClick={() => { setSelecting(s => !s); setSelected(new Set()); setMobileFiltersOpen(false); }}>
                                                    <CheckSquare size={16} aria-hidden /> Select flights
                                                </RpChip>
                                            ) : null}
                                        </div>
                                    </div>

                                    <div className="flex flex-col gap-2">
                                        <span className="text-xs font-semibold uppercase tracking-[0.12em] text-rp-muted">Flight details</span>
                                        <div className="flex flex-wrap gap-2">
                                            <TripMenu
                                                label="Filter by class"
                                                pill={{ label: filter.travelClass === 'all' ? 'Class' : filter.travelClass, icon: Funnel }}
                                                items={[
                                                    { id: 'all', label: 'Any class', icon: X, selected: filter.travelClass === 'all', onSelect: () => patchFilter({ travelClass: 'all' }) },
                                                    ...CLASSES.map(c => ({ id: c, label: c, icon: Airplane, selected: filter.travelClass === c, onSelect: () => patchFilter({ travelClass: c }) })),
                                                ]}
                                            />
                                            <TripMenu
                                                label="Filter by status"
                                                pill={{ label: filter.status === 'all' ? 'Status' : STATES.find(s => s.id === filter.status)!.label, icon: Clock }}
                                                items={[
                                                    { id: 'all', label: 'Any status', icon: X, selected: filter.status === 'all', onSelect: () => patchFilter({ status: 'all' }) },
                                                    ...STATES.map(s => ({ id: s.id, label: s.label, icon: s.id === 'cancelled' ? XCircle : Clock, selected: filter.status === s.id, onSelect: () => patchFilter({ status: s.id }) })),
                                                ]}
                                            />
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
                                        </div>
                                    </div>

                                    <div className="flex flex-col gap-2">
                                        <span className="text-xs font-semibold uppercase tracking-[0.12em] text-rp-muted">Route & equipment</span>
                                        <div className="flex flex-wrap gap-2">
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
                                            <TripMenu
                                                label="Filter by seat"
                                                pill={{ label: filter.seatFilter === 'all' ? 'Seat' : SEAT_FILTERS.find(s => s.id === filter.seatFilter)?.label || 'Seat', icon: Seat }}
                                                items={SEAT_FILTERS.map(s => ({ id: s.id, label: s.label, icon: Seat, selected: filter.seatFilter === s.id, onSelect: () => patchFilter({ seatFilter: s.id }) }))}
                                            />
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
                                    </div>

                                    <div className="flex flex-col gap-2">
                                        <span className="text-xs font-semibold uppercase tracking-[0.12em] text-rp-muted">Only show</span>
                                        <div className="flex flex-wrap gap-2">
                                            <RpChip selected={filter.favoritesOnly} onClick={() => patchFilter({ favoritesOnly: !filter.favoritesOnly })}>
                                                <Star size={14} weight={filter.favoritesOnly ? 'fill' : 'regular'} aria-hidden /> Favorites
                                            </RpChip>
                                            <RpChip selected={filter.delayedOnly} onClick={() => patchFilter({ delayedOnly: !filter.delayedOnly })}>
                                                <Clock size={14} aria-hidden /> Delayed 15m+
                                            </RpChip>
                                            <RpChip selected={filter.recordedTrackOnly} onClick={() => patchFilter({ recordedTrackOnly: !filter.recordedTrackOnly })}>
                                                <Broadcast size={14} aria-hidden /> Tracked
                                            </RpChip>
                                            <RpChip selected={filter.missingDataOnly} onClick={() => patchFilter({ missingDataOnly: !filter.missingDataOnly })}>
                                                <Warning size={14} aria-hidden /> Missing info
                                            </RpChip>
                                            {grouping === 'journey' && subview === 'log' ? (
                                                <RpChip
                                                    selected={filter.groupProjection === 'whole_journeys'}
                                                    onClick={() => patchFilter({ groupProjection: filter.groupProjection === 'whole_journeys' ? 'matching_segments' : 'whole_journeys' })}
                                                >
                                                    <Stack size={14} aria-hidden /> {filter.groupProjection === 'whole_journeys' ? 'Whole journeys' : 'Matching legs'}
                                                </RpChip>
                                            ) : null}
                                        </div>
                                    </div>

                                    {subview === 'log' && myFlightsLayout === 'table' ? (
                                        <div className="flex flex-col gap-2 border-t border-rp-line pt-3">
                                            <span className="text-xs font-semibold uppercase tracking-[0.12em] text-rp-muted">Layout</span>
                                            <div className="flex flex-wrap gap-2">
                                                <TripMenu
                                                    label="Density"
                                                    pill={{ label: DENSITY_META[density].label, icon: DENSITY_META[density].icon }}
                                                    items={(['detailed', 'compact', 'cards'] as FlightDensity[]).map(d => ({
                                                        id: d,
                                                        label: DENSITY_META[d].label,
                                                        icon: DENSITY_META[d].icon,
                                                        selected: density === d,
                                                        onSelect: () => changeDensity(d),
                                                    }))}
                                                />
                                                <TripMenu
                                                    label="Group flights"
                                                    pill={{ label: grouping === 'none' ? 'Group' : grouping === 'year' ? 'By year' : 'Journeys', icon: Stack }}
                                                    items={[
                                                        { id: 'none', label: 'No grouping', icon: X, selected: grouping === 'none', onSelect: () => changeGrouping('none') },
                                                        { id: 'year', label: 'By year', icon: CalendarBlank, selected: grouping === 'year', onSelect: () => changeGrouping('year') },
                                                        { id: 'journey', label: 'Journeys', icon: Stack, selected: grouping === 'journey', onSelect: () => changeGrouping('journey') },
                                                    ]}
                                                />
                                            </div>
                                        </div>
                                    ) : null}
                                </MobileFilterSheet>
                            </>
                        ) : (
                            <>
                        {/* Row 1: when and which trips, plus actions. Row 2: what to filter by. Each row scrolls sideways on phones. */}
                        <div className="-m-3 overflow-x-auto p-3 [scrollbar-width:none] sm:m-0 sm:overflow-visible sm:p-0">
                            <div className="flex items-center gap-2 sm:flex-wrap" role="group" aria-label="Time and year">
                                {timeOptions.length > 1 ? (
                                    <div role="group" aria-label="Time" className="inline-flex shrink-0 rounded-full bg-rp-surface p-1 rp-shadow-soft">
                                        {timeOptions.map(t => (
                                            <button
                                                key={t}
                                                type="button"
                                                aria-pressed={filter.time === t}
                                                onClick={() => patchFilter({ time: t })}
                                                className={cn('inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-rp-muted', filter.time === t ? 'bg-rp-ink text-rp-on-ink' : 'text-rp-muted hover:text-rp-ink')}
                                            >
                                                {t === 'all' ? 'All' : t === 'upcoming' ? 'Upcoming' : 'Past'}
                                            </button>
                                        ))}
                                    </div>
                                ) : null}
                                {years.length > 1 ? (
                                    <TripMenu
                                        label="Filter by year"
                                        pill={{ label: filter.year === 'all' ? 'All years' : filter.year, icon: CalendarBlank }}
                                        items={[
                                            { id: 'all', label: 'All years', icon: X, selected: filter.year === 'all', onSelect: () => patchFilter({ year: 'all' }) },
                                            ...years.map(y => ({ id: y, label: y, icon: CalendarBlank, selected: filter.year === y, onSelect: () => patchFilter({ year: y }) })),
                                        ]}
                                    />
                                ) : null}
                                {independentCount > 0 ? (
                                    <RpChip
                                        selected={filter.tripScope === 'independent'}
                                        onClick={() => patchFilter({ tripScope: filter.tripScope === 'independent' ? 'all' : 'independent' })}
                                        className="shrink-0"
                                    >
                                        <Suitcase size={16} aria-hidden /> No trip <span className="rp-tabular text-sm font-semibold">{independentCount}</span>
                                    </RpChip>
                                ) : null}
                                <span className="ml-auto flex shrink-0 items-center gap-2">
                                    <TripMenu
                                        label="Saved filter views"
                                        pill={{ label: 'Views', icon: BookmarkSimple }}
                                        items={savedViewMenuItems}
                                    />
                                    {subview === 'log' ? (
                                        <>
                                            <TripMenu
                                                label="Export flights"
                                                pill={{ label: 'Export', icon: DownloadSimple }}
                                                items={[
                                                    { id: 'csv', label: 'CSV', icon: DownloadSimple, onSelect: () => void exportAs('csv') },
                                                    { id: 'xlsx', label: 'Excel', icon: DownloadSimple, onSelect: () => void exportAs('xlsx') },
                                                    { id: 'json', label: 'JSON', icon: DownloadSimple, onSelect: () => void exportAs('json') },
                                                    { id: 'ics', label: 'Calendar (.ics)', icon: CalendarBlank, onSelect: () => void exportAs('ics') },
                                                    { id: 'airtrail', label: 'AirTrail JSON', icon: DownloadSimple, onSelect: () => void exportAs('airtrail') },
                                                    { id: 'share_json', label: 'Shareable JSON (redacted)', icon: DownloadSimple, onSelect: () => void exportAs('share_json') },
                                                    { id: 'geojson', label: 'Flight tracks (.geojson)', icon: DownloadSimple, onSelect: () => void exportAs('geojson') },
                                                    { id: 'gpx', label: 'Flight tracks (.gpx)', icon: DownloadSimple, onSelect: () => void exportAs('gpx') },
                                                ]}
                                            />
                                            <RpChip selected={selecting} onClick={() => { setSelecting(s => !s); setSelected(new Set()); }}>
                                                <CheckSquare size={16} aria-hidden /> Select
                                            </RpChip>
                                        </>
                                    ) : null}
                                </span>
                            </div>
                        </div>
                        <div className="-m-3 overflow-x-auto p-3 [scrollbar-width:none] sm:m-0 sm:overflow-visible sm:p-0">
                            <div className="flex items-center gap-2 sm:flex-wrap" role="group" aria-label="Filters">
                                <TripMenu
                                        label="Filter by class"
                                        pill={{ label: filter.travelClass === 'all' ? 'Class' : filter.travelClass, icon: Funnel }}
                                        items={[
                                            { id: 'all', label: 'Any class', icon: X, selected: filter.travelClass === 'all', onSelect: () => patchFilter({ travelClass: 'all' }) },
                                            ...CLASSES.map(c => ({ id: c, label: c, icon: Airplane, selected: filter.travelClass === c, onSelect: () => patchFilter({ travelClass: c }) })),
                                        ]}
                                    />
                                <TripMenu
                                        label="Filter by status"
                                        pill={{ label: filter.status === 'all' ? 'Status' : STATES.find(s => s.id === filter.status)!.label, icon: Clock }}
                                        items={[
                                            { id: 'all', label: 'Any status', icon: X, selected: filter.status === 'all', onSelect: () => patchFilter({ status: 'all' }) },
                                            ...STATES.map(s => ({ id: s.id, label: s.label, icon: s.id === 'cancelled' ? XCircle : Clock, selected: filter.status === s.id, onSelect: () => patchFilter({ status: s.id }) })),
                                        ]}
                                    />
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
                                <RpChip selected={moreFiltersOpen || moreFilterCount > 0} onClick={() => setMoreFiltersOpen(o => !o)} className="shrink-0">
                                    <SlidersHorizontal size={16} aria-hidden /> More filters
                                    {moreFilterCount > 0 ? <span className="rp-tabular text-sm font-semibold">{moreFilterCount}</span> : null}
                                </RpChip>
                                {subview === 'log' && myFlightsLayout === 'table' ? (
                                    <span className="ml-auto flex shrink-0 items-center gap-2">
                                        <TripMenu
                                                        label="Density"
                                                        pill={{ label: DENSITY_META[density].label, icon: DENSITY_META[density].icon }}
                                                        items={(['detailed', 'compact', 'cards'] as FlightDensity[]).map(d => ({
                                                            id: d,
                                                            label: DENSITY_META[d].label,
                                                            icon: DENSITY_META[d].icon,
                                                            selected: density === d,
                                                            onSelect: () => changeDensity(d),
                                                        }))}
                                                    />
                                        <TripMenu
                                                        label="Group flights"
                                                        pill={{ label: grouping === 'none' ? 'Group' : grouping === 'year' ? 'By year' : 'Journeys', icon: Stack }}
                                                        items={[
                                                            { id: 'none', label: 'No grouping', icon: X, selected: grouping === 'none', onSelect: () => changeGrouping('none') },
                                                            { id: 'year', label: 'By year', icon: CalendarBlank, selected: grouping === 'year', onSelect: () => changeGrouping('year') },
                                                            { id: 'journey', label: 'Journeys', icon: Stack, selected: grouping === 'journey', onSelect: () => changeGrouping('journey') },
                                                        ]}
                                                    />
                                        <TripMenu
                                                    label="Sort flights"
                                                    pill={{ label: `Sort: ${sortLabel}`, icon: ArrowDown }}
                                                    items={SORTS.map(s => ({ id: `${s.key}-${s.asc}`, label: s.label, icon: CalendarBlank, selected: s.key === sortKey && s.asc === sortAsc, onSelect: () => changeSort(s.key, s.asc) }))}
                                                />
                                    </span>
                                ) : null}
                            </div>
                        </div>

                        {moreFiltersOpen ? (
                            <div className="flex flex-col gap-3 rounded-rp-tile bg-rp-surface p-4 rp-shadow-rest">
                                <div className="flex flex-wrap items-center gap-2">
                                <span className="w-full text-xs font-semibold uppercase tracking-[0.12em] text-rp-muted sm:w-24">Route</span>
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
                                <TripMenu
                                    label="Filter by seat"
                                    pill={{ label: filter.seatFilter === 'all' ? 'Seat' : SEAT_FILTERS.find(s => s.id === filter.seatFilter)?.label || 'Seat', icon: Seat }}
                                    items={SEAT_FILTERS.map(s => ({ id: s.id, label: s.label, icon: Seat, selected: filter.seatFilter === s.id, onSelect: () => patchFilter({ seatFilter: s.id }) }))}
                                />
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
                                <div className="flex flex-wrap items-center gap-2 border-t border-rp-line pt-3">
                                <span className="w-full text-xs font-semibold uppercase tracking-[0.12em] text-rp-muted sm:w-24">Only show</span>
                                <RpChip selected={filter.favoritesOnly} onClick={() => patchFilter({ favoritesOnly: !filter.favoritesOnly })}>
                                    <Star size={14} weight={filter.favoritesOnly ? 'fill' : 'regular'} aria-hidden /> Favorites
                                </RpChip>
                                <RpChip selected={filter.delayedOnly} onClick={() => patchFilter({ delayedOnly: !filter.delayedOnly })}>
                                    <Clock size={14} aria-hidden /> Delayed 15m+
                                </RpChip>
                                <RpChip selected={filter.recordedTrackOnly} onClick={() => patchFilter({ recordedTrackOnly: !filter.recordedTrackOnly })}>
                                    <Broadcast size={14} aria-hidden /> Tracked
                                </RpChip>
                                <RpChip selected={filter.missingDataOnly} onClick={() => patchFilter({ missingDataOnly: !filter.missingDataOnly })}>
                                    <Warning size={14} aria-hidden /> Missing info
                                </RpChip>
                                {grouping === 'journey' && subview === 'log' ? (
                                    <RpChip
                                        selected={filter.groupProjection === 'whole_journeys'}
                                        onClick={() => patchFilter({ groupProjection: filter.groupProjection === 'whole_journeys' ? 'matching_segments' : 'whole_journeys' })}
                                    >
                                        <Stack size={14} aria-hidden /> {filter.groupProjection === 'whole_journeys' ? 'Whole journeys' : 'Matching legs'}
                                    </RpChip>
                                ) : null}
                                </div>
                            </div>
                        ) : null}
                            </>
                        )}

                        {filtering ? (
                            <div className="flex flex-wrap items-center justify-between gap-2 rounded-rp-inset bg-rp-inset/60 px-3 py-2 text-xs text-rp-muted">
                                <span className="rp-tabular">
                                    Showing <strong className="text-rp-ink">{shown.length}</strong> of {log.flights.length} {log.flights.length === 1 ? 'flight' : 'flights'}
                                    {activeFilterCount > 1 ? ` · ${activeFilterCount} filters active` : ''}
                                </span>
                                <div className="flex items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => { setSaveViewName(''); setSaveViewModalOpen(true); }}
                                        className="inline-flex min-h-11 items-center px-2 font-medium text-rp-ink underline-offset-4 hover:underline md:min-h-0 md:px-0"
                                    >
                                        Save view
                                    </button>
                                    <button
                                        type="button"
                                        onClick={clearFilters}
                                        className="inline-flex min-h-11 items-center gap-1 rounded-full bg-rp-surface px-3 font-medium text-rp-ink rp-shadow-rest hover:bg-rp-line md:min-h-8"
                                    >
                                        <X size={12} aria-hidden /> Clear filters
                                    </button>
                                </div>
                            </div>
                        ) : null}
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
                            <RpEmpty title="No flight statistics yet" action={<button type="button" onClick={() => setEditor({ kind: 'create' })} className={cn(PILL, 'bg-rp-ink text-rp-on-ink')}><Plus size={16} aria-hidden /> New flight</button>}>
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
                                <div className="flex items-center justify-end">
                                    <div role="group" aria-label="View layout" className="inline-flex rounded-full bg-rp-surface p-1 rp-shadow-soft">
                                        {([
                                            ['journeys', 'Journeys', SquaresFour],
                                            ['compact', 'Compact', List],
                                            ['table', 'Table', Table],
                                        ] as const).map(([id, label, IconC]) => (
                                            <button
                                                key={id}
                                                type="button"
                                                onClick={() => changeMyFlightsLayout(id)}
                                                className={cn(
                                                    'inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
                                                    myFlightsLayout === id ? 'bg-rp-inset font-semibold text-rp-ink' : 'text-rp-muted hover:text-rp-ink',
                                                )}
                                            >
                                                <IconC size={14} aria-hidden />
                                                <span>{label}</span>
                                            </button>
                                        ))}
                                    </div>
                                </div>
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
