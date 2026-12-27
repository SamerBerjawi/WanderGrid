import { ShareLinkSheet } from '../../components/new/trip/ShareLinkSheet';
import { ShareStudioSheet } from '../../components/new/ShareStudioSheet';
import React, { lazy, Suspense, useMemo, useRef, useState } from 'react';
import type { PackingItem, Trip, User } from '../../types';
import { useTripsData, type TripDraft } from '../../hooks/useTripsData';
import { afterDateChange, type ShiftPreset } from '../../utils/tripShift';
import { bucketOf, canMoveTo, destinationsOf, isTravelling, timingOf, todayISO, tripDays, type TripBucket } from '../../utils/tripsModel';
import { costSplit, shiftDate, tripStats } from '../../utils/tripItinerary';
import { ledgerMembersFor, tripClassification, tripTravellers } from '../../utils/tripPeople';
import { formatCurrency, formatDate, formatDateRange } from '../../utils/formatters';
import { formatProperLocationName } from '../../services/geocoding';
import { errorMessage, toast } from '../../services/toast';
import { RpEmpty } from '../../components/new/ui';
import { SelectMenu } from '../../components/new/controls';
import { MobileNavBar, MobileNavButton } from '../../components/new/mobile/MobileNavBar';
import NumberFlow from '@number-flow/react';
import { PATHS } from '../../utils/routes';
import { openPage } from '../../utils/appNavigation';
import { LeavePlanSheet } from '../../components/new/trips/LeavePlanSheet';
import { addStarterLeaveType, takeLeave, useLeavePlanner } from '../../hooks/useLeavePlanner';
import { issueNote } from '../../utils/tripLeave';
import { NextFlight } from '../../components/new/journeys/NextFlight';
import { RpHugeicon } from '../../components/new/RpHugeicon';
import { useUndoToast } from '../../components/new/UndoToast';
import { BookingImportSheet, type BookingImportResult } from '../../components/new/trips/BookingImportSheet';
import type { TripImportResult } from '../../components/new/trips/TripImportSheet';
import { ItineraryAiGuide } from '../../components/new/trips/ItineraryAiGuide';
import { BudgetEstimate } from '../../components/new/trip/StayShortlist';
import { isProposed } from '../../utils/tripPlan';
import { dataService } from '../../services/mockDb';
import { TripMenu } from '../../components/new/trips/TripMenu';
import { BUCKET_LABEL, tripMenuItems, type TripActions } from '../../components/new/trips/TripCard';
import { MODE_ICON, SKINS, STEPS, initials, nextMove } from '../../components/new/trips/TripDetailsModal';
import { DeleteTripSheet, TripSheet, type TripSheetTarget } from '../../components/new/trips/TripSheets';
import { useOfflinePacks } from '../../hooks/useOfflinePacks';
import { removePack, savePack } from '../../services/offlinePack';
import { DocumentsSheet } from '../../components/new/trip/DocumentsSheet';
import { checkTrip, summarise, tripCountries } from '../../utils/entryCheck';
import { TripCanvas } from '../../components/new/trip/TripCanvas';
const TripHeroMap = lazy(() => import('../../components/new/trip/TripMapPanel'));
// The planning map (WG-08) brings MapLibre: it loads when the tab is first opened.
const TripPlanMap = lazy(() => import('../../components/new/trip/TripPlanMap'));
// The importer and exporter carry the file checks (zod); they load when first opened.
const TripImportSheet = lazy(() => import('../../components/new/trips/TripImportSheet'));
const TripExportSheet = lazy(() => import('../../components/new/trips/TripExportSheet'));
const ShiftDatesSheet = lazy(() => import('../../components/new/trip/ShiftDatesSheet'));
import { RoutePlanner } from '../../components/new/trip/RoutePlanner';
import { WeatherChip } from '../../components/new/WeatherChip';
import { ExpensesPanel } from '../../components/new/trip/ExpensesPanel';
import { BookingsPanel, CostsPanel, GearPanel, ItineraryPanel, NotesPanel, type EditStep } from '../../components/new/trip/TripPanels';
import { TripVisitPrompts } from '../../components/new/places/TripVisitPrompts';
import { Airplane, ArrowLeft, ArrowRight, Backpack, BookOpen, Compass, Bed, Calendar, CalendarBlank, CalendarCheck, DownloadSimple, Envelope, Export, FileText, IdentificationCard, Kanban, LinkSquare, MapTrifold, Moon, Path, MapPin, PencilSimple, Receipt, Suitcase, Ticket, UploadSimple, Warning, type Icon } from '../../components/ui/hugeicons';
import { TripJournal } from '../../components/new/trip/TripJournal';
import { journalAvailable } from '../../services/journal';
import { AttachmentList } from '../../components/new/AttachmentList';
import { studioDraftIdOf } from '../../utils/studioTrip';
import { cn } from '../../utils/cn';

/**
 * TripNew (UI_UX_DESIGN_REFERENCE.md §5.0): the redesigned page for one trip, at /trip/:id. The
 * features come from the data layer (useTripsData: the trip, status, archive, duplicate, delete, edit
 * of legs, stays and activities, packing list, notes); the layout is new: a header in the trip's
 * status colour, four counts, and tabs for Itinerary, Canvas (the whole plan on one grid), Bookings, Costs, Gear and Notes.
 * Not carried over: AI guide, flight import on the trip (they existed only on the original trip page, now
 * removed; see UI_UX_DESIGN_REFERENCE.md §5.5 and the git tag classic-final).
 */

interface TripNewProps {
    memberId: string;
    tripId: string;
    /** Back to the trips list. */
    onBack: () => void;
    /** Opens the original trip page (kept while TripNew is being built out). */
    /** Opens a member's New page. */
    onOpenMember?: (userId: string) => void;
    /** Opens the Trip Studio draft this trip was made from (phase 3). */
    onOpenStudio?: (draftId: string) => void;
}

type TabId = 'itinerary' | 'canvas' | 'plan' | 'map' | 'bookings' | 'costs' | 'gear' | 'notes' | 'journal';
const TAB_KEY = 'wandergrid_trip_new_tab';
const readTab = (): TabId => {
    try {
        const v = localStorage.getItem(TAB_KEY);
        return v === 'canvas' || v === 'plan' || v === 'map' || v === 'bookings' || v === 'costs' || v === 'gear' || v === 'notes' || (v === 'journal' && journalAvailable()) ? v : 'itinerary';
    } catch { return 'itinerary'; }
};

const SHOW_CITIES = 3;

export const TripNew: React.FC<TripNewProps> = ({ memberId, tripId, onBack, onOpenMember, onOpenStudio }) => {
    const data = useTripsData();
    const undo = useUndoToast();
    const [tab, setTab] = useState<TabId>(readTab);
    const [sheet, setSheet] = useState<TripSheetTarget | null>(null);
    const [deleting, setDeleting] = useState<Trip | null>(null);
    const [sharing, setSharing] = useState(false);
    const [importing, setImporting] = useState(false);
    const [planImport, setPlanImport] = useState<'closed' | 'open' | 'mounted'>('closed');
    const [aiGuide, setAiGuide] = useState(false);
    const [exporting, setExporting] = useState(false);
    const [sharePosterOpen, setSharePosterOpen] = useState(false);
    const [shifting, setShifting] = useState<ShiftPreset | null>(null);
    const offline = useOfflinePacks(memberId);
    const planner = useLeavePlanner(data.trips, data.users, data.entitlements);
    const [leaveOpen, setLeaveOpen] = useState(false);
    const [docsOpen, setDocsOpen] = useState(false);
    const trip = useMemo(() => data.trips.find(t => t.id === tripId), [data.trips, tripId]);
    const scrollRef = useRef<HTMLDivElement>(null);
    // Keep all hook calls above the loading/missing early returns so React's hook count never changes.
    const ledgerMembers = useMemo(() => (trip ? ledgerMembersFor(trip, data.users) : []), [trip, data.users]);

    const changeTab = (next: TabId) => {
        setTab(next);
        try { localStorage.setItem(TAB_KEY, next); } catch { /* storage unavailable */ }
    };
    const attempt = async (run: () => Promise<void>) => {
        try { await run(); } catch (e) { toast.error(errorMessage(e, "That didn't save. Try again.")); }
    };

    if (data.loading) {
        return (
            <div className="px-3 pt-2 sm:px-6" aria-busy="true">
                <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4">
                    <div className="h-64 animate-pulse rounded-rp-card bg-rp-surface/70" />
                    <div className="h-24 animate-pulse rounded-rp-card bg-rp-surface/70" />
                </div>
            </div>
        );
    }
    if (!trip) {
        return (
            <div className="px-3 pt-2 sm:px-6">
                <div className="mx-auto w-full max-w-[1180px] rounded-rp-card bg-rp-surface rp-shadow-rest">
                    <RpEmpty
                        title={data.error ? "Couldn't load this trip" : 'Trip not found'}
                        action={<button type="button" onClick={onBack} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink"><ArrowLeft size={16} aria-hidden /> Back to trips</button>}
                    >
                        {data.error ?? 'It may have been deleted, or the link is wrong.'}
                    </RpEmpty>
                </div>
            </div>
        );
    }

    const today = todayISO();
    const bucket = bucketOf(trip, today);
    const travelling = isTravelling(trip, today);
    const skin = SKINS[travelling ? 'ink' : bucket];
    const step = bucket === 'planned' ? 0 : bucket === 'confirmed' ? (travelling ? 2 : 1) : 3;
    const move = nextMove(bucket);
    const cities = destinationsOf(trip);
    // Up to three stops on the route that are on the map, each with its weather.
    const stopsWithWeather = (trip.locations || []).filter(l => l.coordinates).slice(0, 3);
    const split = costSplit(trip);
    const timing = timingOf(trip, today);
    const days = tripDays(trip);
    const stats = tripStats(trip);
    const members = (trip.participants || []).map(id => data.users.find(u => u.id === id)).filter((u): u is User => Boolean(u));
    const travellers = tripTravellers(trip, data.users);
    const classification = tripClassification(trip);
    const docsChecks = checkTrip(trip, data.users);
    const docsSummary = summarise(docsChecks, trip);
    const hero = split.total > 0
        ? { text: formatCurrency(split.total), unit: 'Total cost' }
        : timing.value !== null && timing.state !== 'past' ? { text: String(timing.value), unit: timing.unit } : null;

    const moveTo = (to: TripBucket) => attempt(async () => {
        const can = canMoveTo(trip, to, today);
        if (!can.ok) { toast.info(can.reason); return; }
        const previous = await data.moveTo(trip.id, to);
        if (previous) undo.show(`Moved ${trip.name} to ${BUCKET_LABEL[to]}`, () => attempt(async () => { await data.setStatus(trip.id, previous); }));
    });
    const undoChange = async (id: string) => {
        const { kept } = await data.undoTripChange(trip.id, id);
        toast.info(kept ? `Undone. ${kept} field${kept === 1 ? '' : 's'} changed since kept the newer value.` : 'Undone');
    };
    const actions: TripActions = {
        onDetails: () => undefined,
        onEdit: t => setSheet({ kind: 'edit', trip: t }),
        onOpenTrip: () => undefined,
        onMove: (_t, b) => void moveTo(b),
        onArchive: t => attempt(async () => {
            await data.setArchived([t.id], true);
            undo.show(`Archived ${t.name}`, () => attempt(() => data.setArchived([t.id], false)));
        }),
        onRestore: t => attempt(async () => {
            if (t.status === 'Cancelled') await data.setStatus(t.id, 'Planning');
            else await data.setArchived([t.id], false);
            undo.show(`Restored ${t.name}`, () => undefined);
        }),
        onDuplicate: t => attempt(async () => {
            const copy = await data.duplicate(t);
            undo.show(`Duplicated ${t.name}`, () => attempt(() => data.remove(copy.id)));
        }),
        onCancel: t => attempt(async () => {
            const previous = await data.setStatus(t.id, 'Cancelled');
            undo.show(`Cancelled ${t.name}`, () => attempt(async () => { if (previous) await data.setStatus(t.id, previous); }));
        }),
        onDelete: setDeleting,
        onToggleOffline: (t: Trip) => attempt(async () => {
            if (offline.has(t.id)) { removePack(memberId, t.id); toast.info('Trip removed from this device'); return; }
            toast.info('Saving trip for offline...', { key: 'offline-save', duration: 0 });
            try {
                const meta = await savePack(memberId, t);
                toast.success(meta.tiles ? `Trip saved for offline, with ${meta.tiles} map tiles` : 'Trip saved for offline', { key: 'offline-save' });
            } catch (e) { toast.dismiss('offline-save'); throw e; }
        }),
        isOffline: (t: Trip) => offline.has(t.id),
        onPlanLeave: () => setLeaveOpen(true),
    };
    // "Open trip" would reopen this page, so it is not in this menu.
    const menu = tripMenuItems(trip, bucket, actions).filter(i => i.id !== 'open');
    const shareAt = menu.findIndex(i => i.id === 'calendar');
    menu.splice(shareAt + 1, 0, { id: 'share', label: 'Share link', icon: LinkSquare, onSelect: () => setSharing(true) });
    menu.splice(shareAt + 1, 0, { id: 'share-poster', label: 'Share poster', icon: Export, onSelect: () => setSharePosterOpen(true) });
    menu.splice(shareAt + 1, 0, { id: 'export-json', label: 'Export as JSON', icon: DownloadSimple, onSelect: () => setExporting(true) });
    menu.splice(shareAt + 1, 0, { id: 'import-plan', label: 'Import itinerary', icon: UploadSimple, onSelect: () => setPlanImport('open') });
    menu.splice(shareAt + 1, 0, { id: 'import', label: 'Import a booking', icon: Envelope, onSelect: () => setImporting(true) });
    const editAt = menu.findIndex(i => i.id === 'edit');
    menu.splice(editAt + 1, 0, { id: 'move-dates', label: 'Move dates', icon: Calendar, onSelect: () => setShifting({ moveTripDates: true }) });
    const studioDraft = studioDraftIdOf(trip.plan?.source?.externalId);
    if (studioDraft && onOpenStudio) menu.splice(shareAt + 1, 0, { id: 'studio', label: 'Open in Trip Studio', icon: Compass, onSelect: () => onOpenStudio(studioDraft) });
    const planImported = ({ trip: updated, previous }: TripImportResult) => {
        void data.reload();
        undo.show(previous ? `Imported the itinerary into ${updated.name}` : `Created ${updated.name}`, () => attempt(async () => {
            if (previous) await dataService.applyBatch({ upsertTrips: [previous] }, { skipGeocoding: true });
            else await dataService.applyBatch({ deleteTrips: [updated.id] });
            await data.reload();
        }), { duration: 10000 });
    };
    // Booking a shortlisted hotel adds it as a stay for the planned nights; the rest of the shortlist stays as it was.
    const bookCandidate = (stayIndex: number, candidateIndex: number) => attempt(async () => {
        const stays = trip.plan?.stays || [];
        const stay = stays[stayIndex];
        const cand = stay?.candidates[candidateIndex];
        if (!stay || !cand) return;
        const acc = { id: crypto.randomUUID(), name: cand.name, address: '', type: 'Hotel' as const, checkInDate: stay.checkIn, checkInTime: '', checkOutDate: stay.checkOut, checkOutTime: '', plan: { bookingStatus: 'booked' as const } };
        const nextStays = stays.map((st, i) => (i !== stayIndex ? st : { ...st, status: 'booked' as const, candidates: st.candidates.map((c, j) => (j === candidateIndex ? { ...c, status: 'booked' as const, accommodationId: acc.id } : c)) }));
        const before = { accommodations: trip.accommodations, plan: trip.plan };
        await data.patch(trip.id, { accommodations: [...(trip.accommodations || []), acc], plan: { ...trip.plan, stays: nextStays } });
        undo.show(`Booked ${cand.name}: add the reference and times in Stays`, () => attempt(async () => { await data.patch(trip.id, before); }), { duration: 8000 });
    });
    const bookingImported = ({ trip: updated, previous, adopted, added }: BookingImportResult) => {
        void data.reload();
        undo.show(`Added ${added} ${added === 1 ? 'booking' : 'bookings'} to ${updated.name}`, () => attempt(async () => {
            if (previous) await dataService.applyBatch({ upsertTrips: [previous], upsertFlights: adopted }, { skipGeocoding: true });
            await data.reload();
        }), { duration: 8000 });
    };
    const edit = (s: EditStep) => setSheet({ kind: 'edit', trip, step: s });

    // Canvas drags: each change is saved at once and can be undone.
    const moved = (message: string, undoChanges: Partial<Trip>, changes: Partial<Trip>) => attempt(async () => {
        await data.patch(trip.id, changes);
        undo.show(message, () => attempt(async () => { await data.patch(trip.id, undoChanges); }));
    });
    const moveActivity = (id: string, date: string) => {
        const list = trip.activities || [];
        const item = list.find(a => a.id === id);
        if (!item || item.date === date) return;
        void moved(`Moved ${item.title} to ${formatDate(date, 'short')}`, { activities: list }, { activities: list.map(a => (a.id === id ? { ...a, date } : a)) });
    };
    const moveTransport = (id: string, delta: number) => {
        const list = trip.transports || [];
        const item = list.find(t => t.id === id);
        if (!item || delta === 0) return;
        void moved(
            `Moved ${item.origin} to ${item.destination} by ${Math.abs(delta)} ${Math.abs(delta) === 1 ? 'day' : 'days'}`,
            { transports: list },
            { transports: list.map(t => (t.id === id ? { ...t, departureDate: shiftDate(t.departureDate, delta), arrivalDate: shiftDate(t.arrivalDate, delta) } : t)) }
        );
    };
    const moveStay = (id: string, delta: number) => {
        const list = trip.accommodations || [];
        const item = list.find(a => a.id === id);
        if (!item || delta === 0) return;
        void moved(
            `Moved ${item.name} by ${Math.abs(delta)} ${Math.abs(delta) === 1 ? 'day' : 'days'}`,
            { accommodations: list },
            { accommodations: list.map(a => (a.id === id ? { ...a, checkInDate: shiftDate(a.checkInDate, delta), checkOutDate: shiftDate(a.checkOutDate, delta) } : a)) }
        );
    };
    const savePacking = (items: PackingItem[]) => attempt(async () => { await data.patch(trip.id, { packingList: items }); });

    const hasMapPoints =
        (trip.transports || []).some(t => (t.waypoints || []).some(w => w.coordinates) || (Boolean(t.origin) && Boolean(t.destination))) ||
        (trip.accommodations || []).some(a => Boolean(a.coordinates)) ||
        (trip.locations || []).some(l => Boolean(l.coordinates));

    const tabItems = ([
        { id: 'itinerary' as const, title: 'Itinerary', icon: CalendarBlank },
        { id: 'canvas' as const, title: 'Canvas', icon: Kanban },
        { id: 'plan' as const, title: 'Map', icon: MapTrifold },
        { id: 'map' as const, title: 'Route', icon: Path },
        { id: 'bookings' as const, title: 'Bookings', icon: Ticket },
        { id: 'costs' as const, title: 'Costs', icon: Receipt },
        { id: 'gear' as const, title: 'Gear', icon: Backpack },
        { id: 'notes' as const, title: 'Notes', icon: FileText },
        ...(journalAvailable() ? [{ id: 'journal' as const, title: 'Journal', icon: BookOpen }] as const : []),
    ]);

    const circleBtn = cn('inline-flex size-11 items-center justify-center rounded-full border outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-current', skin.ring);
    const pill = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-5 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-current focus-visible:ring-offset-2 active:scale-[0.98]';

    return (
        <div ref={scrollRef} className="custom-scrollbar h-full overflow-y-auto px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16">
            <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4 lg:gap-6">
                <MobileNavBar
                    variant="pushed"
                    title={trip.name}
                    backLabel="Trips"
                    onBack={onBack}
                    revealTitleOnScroll
                    scrollRef={scrollRef}
                    trailing={
                        <>
                            <MobileNavButton label={`Edit ${trip.name}`} onClick={() => setSheet({ kind: 'edit', trip })}>
                                <PencilSimple size={20} aria-hidden />
                            </MobileNavButton>
                            <TripMenu label={`${trip.name} actions`} items={menu} />
                        </>
                    }
                />
                <div className="hidden md:block">
                    <button type="button" onClick={onBack} className="inline-flex min-h-11 items-center gap-2 rounded-full pr-3 text-sm font-medium text-rp-muted outline-none hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted">
                        <ArrowLeft size={16} aria-hidden /> Trips
                    </button>
                </div>

                <header className={cn('overflow-hidden rounded-rp-card rp-shadow-rest lg:grid lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]', skin.card)}>
                    <div className="min-w-0 p-3.5 sm:p-5">
                        <div className="flex items-center justify-between gap-3">
                            <p className={cn('rp-tabular flex min-w-0 items-center gap-2 text-sm', skin.muted)}>
                                <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-full', skin.panel)}>
                                    <RpHugeicon name={trip.hugeicon} data={trip.hugeiconData} size={18} fallback={<Suitcase size={18} aria-hidden />} />
                                </span>
                                <span className="truncate">{trip.startDate ? formatDateRange(trip.startDate, trip.endDate || trip.startDate) : 'No dates yet'}</span>
                            </p>
                            <div className="hidden shrink-0 items-center gap-2 md:flex">
                                <button type="button" aria-label={`Edit ${trip.name}`} onClick={() => setSheet({ kind: 'edit', trip })} className={circleBtn}><PencilSimple size={18} aria-hidden /></button>
                                <TripMenu label={`${trip.name} actions`} items={menu} triggerClassName={cn('!size-11 !rounded-full border !text-current', skin.ring)} />
                            </div>
                        </div>

                        <div className="mt-2 flex items-end justify-between gap-4">
                            <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h1 className="min-w-0 text-[1.75rem] leading-[1.1] font-medium tracking-tight sm:text-[2.25rem]">{trip.name}</h1>
                                    {classification !== 'Personal' ? <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-semibold', skin.panel)}>{classification}</span> : null}
                                </div>
                            </div>
                            {hero ? (
                                <p className="shrink-0 text-right">
                                    <span className="rp-tabular block text-[1.75rem] leading-none font-semibold tracking-tight sm:text-[2.25rem]">{hero.text}</span>
                                    <span className={cn('block text-xs', skin.muted)}>{hero.unit}</span>
                                </p>
                            ) : null}
                        </div>

                        {trip.startDate && trip.status !== 'Cancelled' && (
                            <button type="button" onClick={() => openPage(PATHS.travel(trip.id))}
                                className={cn(pill, 'mt-3 border', travelling ? skin.primary : skin.outline)}>
                                <Path size={18} aria-hidden /> Travel mode
                            </button>
                        )}

                        {stopsWithWeather.length > 0 ? (
                            <ul className="mt-3 flex flex-wrap items-center gap-1.5" aria-label="Weather at the stops">
                                {stopsWithWeather.map(l => (
                                    <li key={l.id} className={cn('flex min-h-8 items-center gap-1.5 rounded-full py-0.5 pr-0.5 pl-2.5 text-xs', skin.panel)}>
                                        {formatProperLocationName(l.name)}
                                        <WeatherChip lat={l.coordinates!.lat} lng={l.coordinates!.lng} date={l.startDate} className="bg-rp-surface" />
                                    </li>
                                ))}
                                {cities.length > stopsWithWeather.length ? <li className={cn('px-1 text-xs', skin.muted)}>+{cities.length - stopsWithWeather.length} more</li> : null}
                            </ul>
                        ) : cities.length > 0 ? (
                            <p className={cn('mt-3 flex items-center gap-1.5 text-sm', skin.muted)}>
                                <MapPin size={14} className="shrink-0" aria-hidden />
                                <span className="truncate">{cities.slice(0, SHOW_CITIES).join(' · ')}{cities.length > SHOW_CITIES ? ` · +${cities.length - SHOW_CITIES}` : ''}</span>
                            </p>
                        ) : null}

                        <ol className="mt-4 grid grid-cols-4 gap-1.5" aria-label="Status">
                            {STEPS.map((label, i) => (
                                <li key={label} aria-current={i === step ? 'step' : undefined} className="flex flex-col gap-1.5">
                                    <span className={cn('h-1 rounded-full', i <= step ? skin.bar : skin.track)} />
                                    <span className={cn('truncate text-2xs', i === step ? 'font-semibold' : skin.muted)}>{label}</span>
                                </li>
                            ))}
                        </ol>

                        {offline.has(trip.id) ? (
                            <p className={cn('mt-3 inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium', skin.panel)}><DownloadSimple size={14} aria-hidden /> Saved for offline</p>
                        ) : null}
                        {bucket !== 'past' && planner.noteFor(trip) ? (() => {
                            const note = planner.noteFor(trip)!;
                            return (
                                <button
                                    type="button"
                                    onClick={() => setLeaveOpen(true)}
                                    aria-label={`${note.text}. Plan leave for ${trip.name}`}
                                    className={cn('mt-3 inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-current', note.tone === 'short' ? 'bg-rp-rust text-rp-paper' : skin.panel, note.tone === 'needed' && 'underline decoration-dotted underline-offset-4')}
                                >
                                    <CalendarCheck size={16} aria-hidden /> {note.text}
                                </button>
                            );
                        })() : null}
                        {(() => {
                            // The most pressing way the trip and its leave disagree (the chip above already covers leave not booked yet).
                            const linked = planner.leave.some(e => e.tripId === trip.id);
                            const top = planner.issuesFor(trip).find(i => i.kind !== 'outside' && (i.kind !== 'uncovered' || linked));
                            if (!top) return null;
                            const note = issueNote(top);
                            return (
                                <button
                                    type="button"
                                    onClick={() => setLeaveOpen(true)}
                                    aria-label={`${note.text}. Plan leave for ${trip.name}`}
                                    className={cn('mt-3 ml-2 inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-current', note.tone === 'rust' ? 'bg-rp-rust text-rp-paper' : 'bg-rp-mustard text-rp-on-mustard')}
                                >
                                    <Warning size={16} aria-hidden /> {note.text}
                                </button>
                            );
                        })()}
                        {bucket !== 'past' && docsSummary ? (
                            <button
                                type="button"
                                onClick={() => setDocsOpen(true)}
                                aria-label={`${docsSummary.text}. Open documents for ${trip.name}`}
                                className={cn('mt-3 inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-current', docsSummary.state === 'problem' ? 'bg-rp-rust text-rp-paper' : docsSummary.state === 'check' ? 'bg-rp-mustard text-rp-on-mustard' : skin.panel, docsSummary.state === 'missing' && 'underline decoration-dotted underline-offset-4')}
                            >
                                <IdentificationCard size={16} aria-hidden /> {docsSummary.text}
                            </button>
                        ) : null}

                        <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                {travellers.slice(0, 4).map(p => (
                                    p.kind === 'account' ? (
                                        <button key={p.id} type="button" onClick={() => onOpenMember?.(p.id)} disabled={!onOpenMember} aria-label={`Open ${p.name}`} className="flex min-h-11 items-center gap-1.5 rounded-full pr-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-current enabled:hover:underline disabled:cursor-default">
                                            <span className={cn('flex size-7 items-center justify-center rounded-full text-2xs font-semibold', skin.panel)}>{initials(p.name)}</span>
                                            {p.name.split(' ')[0]}
                                        </button>
                                    ) : (
                                        <span key={p.id} className="flex min-h-11 items-center gap-1.5 pr-2 text-sm">
                                            <span className={cn('flex size-7 items-center justify-center rounded-full text-2xs font-semibold', skin.panel)}>{initials(p.name)}</span>
                                            {p.name.split(' ')[0]}
                                        </span>
                                    )
                                ))}
                                {travellers.length > 4 ? <span className={cn('text-sm', skin.muted)}>+{travellers.length - 4}</span> : null}
                            </div>
                            {move ? (
                                <button type="button" onClick={() => void moveTo(move.to)} className={cn(pill, skin.primary, '!px-4')}>
                                    {move.label} <ArrowRight size={16} aria-hidden />
                                </button>
                            ) : null}
                        </div>
                    </div>
                    <div className={cn('p-3 pt-0 lg:p-3 lg:pl-0', !hasMapPoints && 'hidden md:block')}>
                        <Suspense fallback={<div className="h-44 animate-pulse rounded-rp-tile bg-rp-on-ink/10 sm:h-72 lg:h-full lg:min-h-[15rem]" aria-busy="true" />}>
                            <TripHeroMap trip={trip} compactEmptyOnMobile className="h-44 rounded-rp-tile sm:h-72 lg:h-full lg:min-h-[15rem]" />
                        </Suspense>
                    </div>
                </header>

                <NextFlight records={(trip.transports || []).filter(t => t.mode === 'Flight' && !isProposed(t)).map(f => ({ flight: f, trip }))} brandfetchApiKey={data.brandfetchApiKey} showTrip={false} onOpen={() => openPage('/flights')} />

                {/* Mobile: unified 3-column summary strip instead of 3 neon KPI blocks */}
                <div className="grid grid-cols-3 divide-x divide-rp-line/60 rounded-rp-tile bg-rp-surface py-3 text-center rp-shadow-rest md:hidden">
                    <div className="flex min-w-0 flex-col items-center gap-0.5 px-2">
                        <span className="rp-tabular text-lg font-semibold leading-tight text-rp-ink">
                            <NumberFlow value={days} format={{ maximumFractionDigits: 0 }} />
                        </span>
                        <span className="text-2xs font-medium text-rp-muted">{days === 1 ? 'Day' : 'Days'}</span>
                    </div>
                    <div className="flex min-w-0 flex-col items-center gap-0.5 px-2">
                        <span className="rp-tabular text-lg font-semibold leading-tight text-rp-ink">
                            <NumberFlow value={stats.distanceKm} format={{ maximumFractionDigits: 0 }} />
                        </span>
                        <span className="text-2xs font-medium text-rp-muted">km</span>
                    </div>
                    <div className="flex min-w-0 flex-col items-center gap-0.5 px-2">
                        <span className="rp-tabular text-lg font-semibold leading-tight text-rp-ink">
                            <NumberFlow value={(trip.accommodations || []).length} format={{ maximumFractionDigits: 0 }} />
                        </span>
                        <span className="text-2xs font-medium text-rp-muted">{(trip.accommodations || []).length === 1 ? 'Stay' : 'Stays'}</span>
                    </div>
                </div>

                <div className="hidden grid-cols-3 gap-2 sm:gap-3 md:grid lg:gap-4">
                    <StatTile
                        tone="ink"
                        icon={CalendarBlank}
                        value={days}
                        unit={days === 1 ? 'day' : 'days'}
                        sub={stats.nightsTotal > 0 ? `${stats.nightsBooked} of ${stats.nightsTotal} nights booked` : 'Single day'}
                        full={stats.nightsTotal > 0 && stats.nightsBooked >= stats.nightsTotal}
                    />
                    <StatTile
                        tone="green"
                        icon={Path}
                        value={stats.distanceKm}
                        unit="km"
                        sub={`${(trip.transports || []).length} ${(trip.transports || []).length === 1 ? 'leg' : 'legs'}${stats.excursions > 0 ? ` · ${stats.excursions} ${stats.excursions === 1 ? 'excursion' : 'excursions'}` : ''}`}
                    />
                    <StatTile
                        tone="mustard"
                        icon={Bed}
                        value={(trip.accommodations || []).length}
                        unit={(trip.accommodations || []).length === 1 ? 'stay' : 'stays'}
                        sub={`${(trip.activities || []).length} ${(trip.activities || []).length === 1 ? 'activity' : 'activities'}`}
                    />
                </div>

                <div className="md:hidden">
                    <SelectMenu<TabId>
                        label="Trip section"
                        value={tab}
                        onChange={changeTab}
                        className="w-full justify-between"
                        options={tabItems.map(t => ({ value: t.id, label: t.title, icon: t.icon }))}
                    />
                </div>
                <div role="tablist" aria-label="Trip sections" className="hidden w-fit flex-wrap items-center gap-0.5 rounded-full border border-rp-line/60 bg-rp-inset p-1 md:flex">
                    {tabItems.map(t => {
                        const IconC = t.icon;
                        const selected = tab === t.id;
                        return (
                            <button
                                key={t.id}
                                type="button"
                                role="tab"
                                aria-selected={selected}
                                onClick={() => changeTab(t.id)}
                                className={cn(
                                    'inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium whitespace-nowrap outline-none transition-all duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted',
                                    selected
                                        ? 'bg-rp-surface dark:bg-rp-line text-rp-ink rp-shadow-rest'
                                        : 'text-rp-muted hover:text-rp-ink'
                                )}
                            >
                                <IconC size={15} aria-hidden />
                                <span>{t.title}</span>
                            </button>
                        );
                    })}
                </div>

                <section aria-label={tabItems.find(t => t.id === tab)?.title}>
                    {tab === 'itinerary' ? <><TripVisitPrompts trip={trip} /><ItineraryPanel trip={trip} brandfetchApiKey={data.brandfetchApiKey} onEdit={edit} /></> : null}
                    {tab === 'canvas' ? <TripCanvas trip={trip} brandfetchApiKey={data.brandfetchApiKey} onEdit={edit} onMoveActivity={moveActivity} onMoveTransport={moveTransport} onMoveStay={moveStay} /> : null}
                    {tab === 'plan' ? (
                        <Suspense fallback={<div className="h-[50vh] rounded-rp-card bg-rp-surface rp-shadow-rest" aria-busy="true" />}>
                            <TripPlanMap trip={trip} onEdit={edit} onOpenRoute={() => changeTab('map')}
                                onSaveActivities={async (next, message, before) => {
                                    await data.patch(trip.id, { activities: next });
                                    undo.show(message, () => attempt(async () => { await data.patch(trip.id, { activities: before }); }));
                                }} />
                        </Suspense>
                    ) : null}
                    {tab === 'map' ? (
                        <RoutePlanner
                            trip={trip}
                            onSave={async (transports, locations) => {
                                const saved = await data.patch(trip.id, { transports, locations }, { optimistic: false });
                                if (!saved) throw new Error('This trip is no longer available.');
                            }}
                            onFocus={seg => {
                                void seg;
                                scrollRef.current?.scrollTo({ top: 0, behavior: 'smooth' });
                            }}
                        />
                    ) : null}
                    {tab === 'bookings' ? (
                        <>
                            <BookingsPanel trip={trip} brandfetchApiKey={data.brandfetchApiKey} members={members} onEdit={edit} onBookCandidate={bookCandidate} />
                            <AttachmentList kind="trip" entityId={trip.id} title="Tickets and booking files" className="mt-4"
                                emptyText="Keep confirmations, tickets and Wallet passes here. Imported bookings keep their files too." />
                        </>
                    ) : null}
                    {tab === 'costs' ? (
                        <>
                            <CostsPanel trip={trip} members={travellers.length} users={data.users} onSaveBudget={target => attempt(async () => { await data.patch(trip.id, { targetBudget: target }); })} />
                            {trip.plan?.budget ? <div className="mt-3 lg:mt-6"><BudgetEstimate trip={trip} /></div> : null}
                            <ExpensesPanel trip={trip} members={ledgerMembers} onSave={async patch => { await data.patch(trip.id, patch); }} />
                        </>
                    ) : null}
                    {tab === 'gear' ? <GearPanel items={trip.packingList || []} onChange={savePacking} /> : null}
                    {tab === 'journal' && journalAvailable() ? <TripJournal trip={trip} /> : null}
                    {tab === 'notes' ? (
                        <NotesPanel
                            notes={trip.notes || ''}
                            members={members}
                            onSave={async notes => { await data.patch(trip.id, { notes: notes || undefined }); }}
                        />
                    ) : null}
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
                onSave={async (draft: TripDraft, t?: Trip) => {
                    if (!t) return;
                    const saved = await data.update(t, draft);
                    setShifting(afterDateChange(t, saved));
                }}
                onDelete={setDeleting}
                onOpenTrip={() => setSheet(null)}
            />
            <LeavePlanSheet
                trip={leaveOpen ? trip : null}
                planner={planner}
                entitlements={data.entitlements}
                onClose={() => setLeaveOpen(false)}
                onApply={(t, id) => takeLeave(t, id, data.entitlements, planner, undo)}
                onOpenCalendar={() => { setLeaveOpen(false); openPage('/calendar'); }}
                onCreateType={() => addStarterLeaveType(planner.memberFor(trip), data.reload)}
            />
            <DocumentsSheet open={docsOpen} onClose={() => setDocsOpen(false)} trip={trip} checks={docsChecks} countries={tripCountries(trip)} onOpenMember={onOpenMember ? id => { setDocsOpen(false); onOpenMember(id); } : undefined} />
            <DeleteTripSheet
                trip={deleting}
                onClose={() => setDeleting(null)}
                onConfirm={t => attempt(async () => { await data.remove(t.id); setDeleting(null); setSheet(null); onBack(); })}
            />
            <BookingImportSheet open={importing} trips={data.trips} tripId={trip.id} brandfetchApiKey={data.brandfetchApiKey} onClose={() => setImporting(false)} onImported={bookingImported} />
            {planImport !== 'closed' ? (
                <Suspense fallback={null}>
                    <TripImportSheet open={planImport === 'open'} trips={data.trips} tripId={trip.id} onClose={() => setPlanImport('mounted')} onImported={planImported} onOpenTrip={id => openPage(`/trip/${id}`)} onShowGuide={() => { setPlanImport('mounted'); setAiGuide(true); }} />
                </Suspense>
            ) : null}
            <ItineraryAiGuide open={aiGuide} onClose={() => setAiGuide(false)} onImport={() => { setAiGuide(false); setPlanImport('open'); }} />
            {shifting ? (
                <Suspense fallback={null}>
                    <ShiftDatesSheet
                        trip={trip}
                        preset={shifting}
                        leave={data.leave}
                        users={data.users}
                        onClose={() => setShifting(null)}
                        onApply={async proposal => {
                            const record = await data.applyChange(proposal);
                            undo.show(record.summary, () => attempt(async () => { await undoChange(record.id); }), { duration: 10000 });
                            return record;
                        }}
                        onUndo={id => undoChange(id)}
                    />
                </Suspense>
            ) : null}
            {exporting ? <Suspense fallback={null}><TripExportSheet trip={trip} onClose={() => setExporting(false)} /></Suspense> : null}
            <ShareLinkSheet open={sharing} tripId={trip.id} tripName={trip.name} onClose={() => setSharing(false)} />
            <ShareStudioSheet
                open={sharePosterOpen}
                onClose={() => setSharePosterOpen(false)}
                kind="trip"
                title={`Share ${trip.name}`}
                periodLabel={trip.startDate ? trip.startDate.slice(0, 4) : 'Trip'}
                travelerName={data.users.find(u => u.id === memberId)?.name}
                trip={{
                    name: trip.name,
                    location: trip.location || cities[0],
                    startDate: trip.startDate,
                    endDate: trip.endDate,
                    stopsCount: cities.length || (trip.location ? 1 : 0),
                    flightsCount: (trip.transports || []).filter(tr => tr.mode === 'Flight').length,
                    daysCount: tripDays(trip),
                    statusLabel: BUCKET_LABEL[bucket],
                }}
            />
            {undo.host}
        </div>
    );
};

/** The tiles are filled with their accent: ink, green and mustard, each with its own readable text. */
const TILE_TONE = {
    ink: { card: 'bg-rp-ink text-rp-on-ink', muted: 'text-rp-on-ink/70', circle: 'bg-rp-on-ink/15' },
    green: { card: 'bg-rp-green text-rp-paper', muted: 'text-rp-paper/80', circle: 'bg-rp-paper/20' },
    mustard: { card: 'bg-rp-mustard text-rp-on-mustard', muted: 'text-rp-on-mustard/70', circle: 'bg-rp-on-mustard/10' },
} as const;

/** One tile of the trip's numbers: a rolling figure with its unit, and one line of detail. */
const StatTile: React.FC<{ icon: Icon; tone: keyof typeof TILE_TONE; value: number; unit: string; sub: string; full?: boolean }> = ({ icon: IconC, tone, value, unit, sub, full }) => {
    const t = TILE_TONE[tone];
    return (
        <div className={cn('flex min-w-0 items-center gap-3 rounded-rp-tile p-3 rp-shadow-rest sm:p-4', t.card)}>
            <span className={cn('hidden size-10 shrink-0 items-center justify-center rounded-full sm:flex', t.circle)}><IconC size={18} aria-hidden /></span>
            <span className="min-w-0">
                <span className="flex flex-wrap items-baseline gap-x-1.5">
                    <NumberFlow value={value} format={{ maximumFractionDigits: 0 }} className="rp-tabular text-xl leading-tight font-semibold" />
                    <span className={cn('text-sm', t.muted)}>{unit}</span>
                </span>
                <span className={cn('block text-xs leading-snug sm:truncate', full ? 'font-semibold' : t.muted)}>{full ? `${sub} ✓` : sub}</span>
            </span>
        </div>
    );
};

export default TripNew;
