import React, { useCallback, useMemo, useState } from 'react';
import NumberFlow from '@number-flow/react';
import { ScopeSwitch } from '../../components/new/ScopeSwitch';
import { useDashboardData } from '../../hooks/useDashboardData';
import { WidgetGrid, type WidgetGridItem, type WidgetLayoutItem } from '../../components/kokonutui/bento-grid';
import { PrimaryButton } from '../../components/new/controls';
import { SharedTravelSheet } from '../../components/new/dashboard/SharedTravelSheet';
import { HiddenWidgets } from '../../components/new/dashboard/HiddenWidgets';
import { YearReview } from '../../components/new/dashboard/YearReview';
import { ContextHero } from '../../components/new/dashboard/ContextHero';
import { ShareStudioSheet } from '../../components/new/ShareStudioSheet';
import { resolveHomeHeroState } from '../../utils/homeHero';
import { reviewYears } from '../../utils/yearReview';
import { RpEmpty, useIsMobile } from '../../components/new/ui';
import { MobileNavBar, MobileNavButton } from '../../components/new/mobile/MobileNavBar';
import { openPage } from '../../utils/appNavigation';
import {
    LeaveWidget, MapWidget, MetricWidget, NextWidget, PassportWidget, RecentWidget, UpcomingWidget, WhereNextWidget, YearsWidget, nextTone,
} from '../../components/new/dashboard/DashboardWidgets';
import {
    Airplane, ChartBar, Check, ListRestart, PencilSimple, ClockCounterClockwise, Sparkle, Compass, Globe, IdentificationCard, Moon, Path, Plus, SunHorizon, Suitcase, type Icon,
} from '../../components/ui/hugeicons';
import { mapLink } from '../../utils/mapLinks';
import { leaveReminders, timeOffBought, timeOffSentence } from '../../utils/leaveInsights';
import { ORBIT_KM, leaveByType, leaveTrips, type LeaveTrip, type LeaveUse } from '../../utils/dashboardModel';
import { balancesFor, leaveTitle, summarise } from '../../utils/calendarModel';
import { useLeaveRules } from '../../hooks/useLeaveRules';
import { useLeaveEntries } from '../../hooks/useLeaveEntries';
import { cn } from '../../utils/cn';
import { tripsUnderWay } from '../../utils/liveDay';
import { PATHS } from '../../utils/routes';

/**
 * DashboardNew (UI_UX_DESIGN_REFERENCE.md §5.0, §5.2 rows 2 and 14): the redesigned dashboard at
 * /dashboard-new. Features come from the data layer (useDashboardData: trips, flights, visited places,
 * members and leave types); the layout is new: three tiles, then a Widget Grid the person arranges
 * (lift, drag and resize on desktop; one column on phones) and that is remembered per user.
 */

interface DashboardNewProps {
    onTripClick?: (tripId: string) => void;
    /** Opens a member's page (UserDetail today, MemberNew once it exists). */
    onMemberClick?: (userId: string) => void;
}

const LAYOUT_KEY = 'wandergrid_dashboard_new_layout_v1';
const HIDDEN_KEY = 'wandergrid_dashboard_new_hidden_v1';

/**
 * Default order (also the phone order) and spans. On a wide screen the grid packs gaps with later widgets:
 * Passport fills the space beside Up next, and Where next sits beside By year. Tablets get wider spans.
 */
const DESKTOP_LAYOUT: WidgetLayoutItem[] = [
    { id: 'next', span: 3 },
    { id: 'upcoming', span: 6 },
    { id: 'passport', span: 3 },
    { id: 'map', span: 6 },
    { id: 'metric', span: 4 },
    { id: 'leave', span: 2 },
    { id: 'years', span: 3 },
    { id: 'wherenext', span: 3 },
    { id: 'recent', span: 6 },
];
const TABLET_LAYOUT: WidgetLayoutItem[] = [
    { id: 'next', span: 3 },
    { id: 'upcoming', span: 6 },
    { id: 'passport', span: 3 },
    { id: 'map', span: 6 },
    { id: 'metric', span: 6 },
    { id: 'leave', span: 3 },
    { id: 'years', span: 3 },
    { id: 'wherenext', span: 3 },
    { id: 'recent', span: 3 },
];
const defaultLayout = () => (typeof window !== 'undefined' && window.innerWidth < 1024 ? TABLET_LAYOUT : DESKTOP_LAYOUT);

const sessionUserId = (): string | null => {
    try { return JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.id ?? null; } catch { return null; }
};

const readLayout = (userId: string | null): WidgetLayoutItem[] => {
    try {
        const raw = localStorage.getItem(`${LAYOUT_KEY}:${userId || 'guest'}`);
        const parsed = raw ? JSON.parse(raw) : null;
        if (Array.isArray(parsed)) {
            const ok = parsed.filter(p => p && typeof p.id === 'string' && Number.isFinite(p.span));
            if (ok.length) return ok;
        }
    } catch { /* unreadable or blocked storage: use the default */ }
    return defaultLayout();
};

const writeLayout = (userId: string | null, layout: WidgetLayoutItem[] | null) => {
    try {
        const key = `${LAYOUT_KEY}:${userId || 'guest'}`;
        if (layout) localStorage.setItem(key, JSON.stringify(layout));
        else localStorage.removeItem(key);
    } catch { /* blocked storage: the layout just won't be remembered */ }
};

const readHidden = (userId: string | null): string[] => {
    try {
        const parsed = JSON.parse(localStorage.getItem(`${HIDDEN_KEY}:${userId || 'guest'}`) || 'null');
        return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
    } catch { return []; }
};

const writeHidden = (userId: string | null, hidden: string[]) => {
    try {
        const key = `${HIDDEN_KEY}:${userId || 'guest'}`;
        if (hidden.length) localStorage.setItem(key, JSON.stringify(hidden));
        else localStorage.removeItem(key);
    } catch { /* blocked storage */ }
};

/** Icon colour per tile: the accent survives, the fill does not (Rapport's KPI triplet is unboxed). */
const TILE_TONE = {
    ink: 'text-rp-ink',
    green: 'text-rp-green',
    mustard: 'text-rp-ochre',
} as const;

/** A figure of the totals, Rapport style: an icon in a glass circle, a rolling value with its unit, one muted line. */
const Tile: React.FC<{ icon: Icon; tone: keyof typeof TILE_TONE; value: number; unit: string; sub: string }> = ({ icon: IconC, tone, value, unit, sub }) => (
    <div className="flex min-w-0 items-center gap-3">
        <span className={cn('hidden size-10 shrink-0 items-center justify-center rounded-full bg-white/65 ring-1 ring-inset ring-white/80 dark:bg-white/10 dark:ring-white/10 sm:flex', TILE_TONE[tone])}><IconC size={18} aria-hidden /></span>
        <span className="min-w-0">
            <span className="flex flex-col sm:flex-row sm:flex-wrap sm:items-baseline sm:gap-x-1.5">
                <NumberFlow value={value} format={{ maximumFractionDigits: 0 }} className="rp-tabular text-xl leading-tight font-semibold" />
                <span className="text-sm text-rp-muted">{unit}</span>
            </span>
            <span className="block text-xs leading-snug text-rp-muted sm:truncate">{sub}</span>
        </span>
    </div>
);

const WidgetIcon: React.FC<{ icon: Icon }> = ({ icon: IconC }) => <IconC size={16} aria-hidden />;

export const DashboardNew: React.FC<DashboardNewProps> = ({ onTripClick, onMemberClick }) => {
    const data = useDashboardData();
    // Trips the member is on today (trip-local date): one tap to Travel mode (WG-14).
    const underWay = useMemo(() => data.memberId ? tripsUnderWay(data.trips, new Date(), t => (t.participants || []).includes(data.memberId!)) : [], [data.trips, data.memberId]);
    const mobile = useIsMobile();
    const userId = sessionUserId();
    const [layout, setLayout] = useState<WidgetLayoutItem[]>(() => readLayout(userId));
    const [memberId, setMemberId] = useState<string | null>(userId);
    const [hidden, setHidden] = useState<string[]>(() => readHidden(userId));
    const [editing, setEditing] = useState(false);
    const [reviewOpen, setReviewOpen] = useState(false);
    const [sharedDatesOpen, setSharedDatesOpen] = useState(false);
    const [shareTarget, setShareTarget] = useState<{ kind: 'overview' } | { kind: 'trip'; tripId: string } | null>(null);
    const openSharedDates = useCallback(() => setSharedDatesOpen(true), []);

    // The grid only knows the visible widgets; hidden ones keep their place and size at the end.
    const changeLayout = useCallback((next: WidgetLayoutItem[]) => {
        const kept = layout.filter(l => hidden.includes(l.id) && !next.some(n => n.id === l.id));
        const all = [...next, ...kept];
        setLayout(all);
        writeLayout(userId, all);
    }, [userId, layout, hidden]);
    const resetLayout = useCallback(() => { setLayout(defaultLayout()); writeLayout(userId, null); setHidden([]); writeHidden(userId, []); }, [userId]);
    const hideItem = useCallback((id: string) => { setHidden(h => { const next = [...new Set([...h, id])]; writeHidden(userId, next); return next; }); }, [userId]);
    const showItem = useCallback((id: string) => { setHidden(h => { const next = h.filter(x => x !== id); writeHidden(userId, next); return next; }); }, [userId]);
    // Move a widget one place among the visible ones (the keyboard- and touch-friendly twin of dragging).
    const moveItem = useCallback((id: string, delta: -1 | 1) => {
        const shown = layout.filter(l => !hidden.includes(l.id));
        const at = shown.findIndex(l => l.id === id);
        const other = shown[at + delta];
        if (at < 0 || !other) return;
        const next = layout.slice();
        const i = next.findIndex(l => l.id === id);
        const j = next.findIndex(l => l.id === other.id);
        [next[i], next[j]] = [next[j], next[i]];
        changeLayout(next);
    }, [layout, hidden, changeLayout]);

    const openTrip = useCallback((id: string) => onTripClick?.(id), [onTripClick]);

    // Leave: the chosen member, defaulting to the signed-in one, or the first.
    const rules = useLeaveRules();
    const { leave: leaveEntries } = useLeaveEntries();
    const member = data.users.find(u => u.id === memberId) ?? data.users.find(u => u.id === userId) ?? data.users[0];
    const year = Number(data.today.slice(0, 4));
    const leave = useMemo(() => {
        if (!member) return { use: [] as LeaveUse[], trips: [] as LeaveTrip[], allowance: 0, note: null as string | null };
        const ctx = rules.contextFor(member);
        const use = leaveByType(leaveEntries, data.types, member, year, ctx, data.today);
        // Days logged on the member without a trip behind them still count as taken.
        // The same figure the Calendar and the Member page show: the leave types' totals, else the yearly allowance.
        const allowance = summarise(balancesFor({ user: member, leave: leaveEntries, entitlements: data.types, today: data.today, ctx }, year), member, year).total;
        // The line under the ring: your own most pressing reminder, else what the year's leave bought.
        const reminder = member.id === userId ? leaveReminders(member, leaveEntries, data.types, ctx, data.today, { name: e => leaveTitle(e, id => data.types.find(t => t.id === id)?.name) })[0]?.text : undefined;
        const bought = timeOffSentence(timeOffBought(member, leaveEntries, ctx, data.today, year), true);
        return { use, trips: leaveTrips(leaveEntries, data.trips, member, year, ctx, data.today), allowance, note: reminder ?? bought };
    }, [member, data.trips, data.types, year, data.today, rules, leaveEntries, userId]);

    const nextTrip = data.next?.trip;
    const items = useMemo<WidgetGridItem[]>(() => [
        {
            id: 'next', title: 'Up next', icon: <WidgetIcon icon={Airplane} />, defaultSpan: 3, rows: 2, narrowRows: 2,
            tone: nextTone(data), onOpen: nextTrip ? () => openTrip(nextTrip.id) : undefined, openLabel: nextTrip ? `Open ${nextTrip.name}` : undefined,
            render: size => <NextWidget data={data} size={size} onTripClick={openTrip} />,
        },
        {
            id: 'passport', title: 'Passport', icon: <WidgetIcon icon={IdentificationCard} />, defaultSpan: 3, rows: 2, narrowRows: 3,
            onOpen: () => openPage('/atlas'), openLabel: 'Open Atlas',
            render: size => <PassportWidget data={data} size={size} />,
        },
        {
            id: 'map', title: 'World', icon: <WidgetIcon icon={Globe} />, defaultSpan: 6, rows: span => (span >= 5 ? 4 : 3), narrowRows: 2,
            onOpen: () => openPage(mapLink()), openLabel: 'Open Map',
            render: () => <MapWidget data={data} />,
        },
        {
            id: 'metric', title: 'Travel over time', icon: <WidgetIcon icon={ChartBar} />, defaultSpan: 4, rows: span => (span >= 5 ? 3 : 4), narrowRows: 4, interactive: true,
            render: size => <MetricWidget data={data} size={size} />,
        },
        {
            id: 'leave', title: `Leave ${year}`, icon: <WidgetIcon icon={SunHorizon} />, defaultSpan: 2, rows: 4, narrowRows: 4, interactive: true,
            onOpen: member ? () => (onMemberClick ? onMemberClick(member.id) : openPage('/calendar')) : undefined, openLabel: member ? `Open ${member.name}` : undefined,
            render: () => (
                <LeaveWidget users={data.users} memberId={member?.id ?? ''} onMember={setMemberId} use={leave.use} trips={leave.trips} allowance={leave.allowance} year={year} onTripClick={openTrip} note={leave.note} />
            ),
        },
        {
            id: 'upcoming', title: 'Upcoming trips', icon: <WidgetIcon icon={Suitcase} />, defaultSpan: 6, rows: 2, narrowRows: 3, interactive: true, flush: mobile && data.upcoming.length >= 3,
            onOpen: () => openPage('/trips'), openLabel: 'Open Trips',
            render: size => <UpcomingWidget data={data} size={size} onTripClick={openTrip} />,
        },
        {
            id: 'years', title: 'By year', icon: <WidgetIcon icon={ChartBar} />, defaultSpan: 3, rows: 4, narrowRows: 3, interactive: true,
            render: () => <YearsWidget data={data} />,
        },
        {
            id: 'wherenext', title: 'Where next?', icon: <WidgetIcon icon={Compass} />, defaultSpan: 3, rows: 4, narrowRows: 4, interactive: true,
            onOpen: () => openPage('/atlas'), openLabel: 'Open Atlas',
            render: () => <WhereNextWidget data={data} onSharedDates={openSharedDates} />,
        },
        {
            id: 'recent', title: 'Recent trips', icon: <WidgetIcon icon={ClockCounterClockwise} />, defaultSpan: 6, rows: span => (span >= 5 ? 2 : 4), narrowRows: 3,
            onOpen: () => openPage('/trips'), openLabel: 'Open Trips',
            render: size => <RecentWidget data={data} size={size} onTripClick={openTrip} />,
        },
    ], [data, nextTrip, member, leave, year, openTrip, onMemberClick, mobile, openSharedDates]);

    const hiddenWidgets = hidden.flatMap(id => { const item = items.find(i => i.id === id); return item ? [{ id, title: item.title }] : []; });
    // Where focus goes when the tray goes away: the Edit/Done button in the header.
    const editButton = useCallback(() => document.querySelector<HTMLElement>('[data-dashboard-edit-btn]'), []);

    // Year in review needs a year with travel in it.
    const reviewEnabled = reviewYears(data.trips, data.legs, data.today).length > 0;

    const t = data.totals;
    const orbits = t.km / ORBIT_KM;
    const heroState = useMemo(() => resolveHomeHeroState({
        isEmpty: data.isEmpty,
        underWay,
        flightNow: data.flightNow,
        next: data.next,
        totals: t,
        countriesCount: data.countries.length,
        citiesCount: data.cities.length,
        worldShare: data.worldShare,
    }), [data.isEmpty, underWay, data.flightNow, data.next, t, data.countries.length, data.cities.length, data.worldShare]);

    const sharedTrip = shareTarget?.kind === 'trip' ? data.trips.find(tr => tr.id === shareTarget.tripId) : undefined;
    const travelerName = data.users.find(u => u.id === userId)?.name;

    return (
        <div className="custom-scrollbar h-full overflow-y-auto px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16">
            <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
                <MobileNavBar
                    variant="root"
                    title="Dashboard"
                    leading={editing ? (
                        <MobileNavButton variant="text" label="Reset widgets" onClick={resetLayout}>
                            Reset
                        </MobileNavButton>
                    ) : undefined}
                    trailing={
                        <>
                            {reviewEnabled && !editing ? (
                                <MobileNavButton label="Year in review" onClick={() => setReviewOpen(true)}>
                                    <Sparkle size={20} aria-hidden />
                                </MobileNavButton>
                            ) : null}
                            <MobileNavButton variant="text" label={editing ? 'Done' : 'Edit widgets'} onClick={() => setEditing(e => !e)}>
                                {editing ? 'Done' : 'Edit'}
                            </MobileNavButton>
                        </>
                    }
                />
                <div className="hidden flex-wrap items-center justify-between gap-x-3 md:flex">
                    <h1 className="text-[2rem] font-semibold leading-[1.04] tracking-[-0.025em] text-rp-ink sm:text-[2.34rem]">Dashboard</h1>
                    <div className="flex items-center gap-2">
                        {editing ? (
                            <>
                                <button
                                    type="button"
                                    onClick={resetLayout}
                                    className="inline-flex min-h-11 items-center gap-2 rounded-full border border-rp-line bg-rp-surface px-4 text-sm font-medium text-rp-ink rp-shadow-soft outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    <ListRestart size={16} aria-hidden />
                                    Reset
                                </button>
                                <PrimaryButton data-dashboard-edit-btn icon={Check} onClick={() => setEditing(false)}>Done</PrimaryButton>
                            </>
                        ) : (
                            <>
                                {reviewEnabled ? (
                                    <button
                                        type="button"
                                        onClick={() => setReviewOpen(true)}
                                        className="inline-flex min-h-11 items-center gap-2 rounded-full border border-rp-line bg-rp-surface px-4 text-sm font-medium text-rp-ink rp-shadow-soft outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                    >
                                        <Sparkle size={16} aria-hidden />
                                        Year in review
                                    </button>
                                ) : null}
                                <button
                                    type="button"
                                    data-dashboard-edit-btn
                                    onClick={() => setEditing(true)}
                                    className="inline-flex min-h-11 items-center gap-2 rounded-full border border-rp-line bg-rp-surface px-4 text-sm font-medium text-rp-ink rp-shadow-soft outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    <PencilSimple size={16} aria-hidden />
                                    Edit
                                </button>
                                <PrimaryButton icon={Plus} onClick={() => openPage('/trips?new=1')}>New trip</PrimaryButton>
                            </>
                        )}
                    </div>
                </div>
                <ScopeSwitch scope={data.scope} onChange={data.setScope} className="-mt-2 flex items-center gap-1 md:-mt-3" />

                {data.error ? (
                    <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">
                        <RpEmpty title="Couldn't load your dashboard" action={<button type="button" className="inline-flex min-h-11 items-center rounded-full bg-rp-ink px-4 text-sm font-medium text-rp-on-ink" onClick={() => void data.reload()}>Try again</button>}>
                            {data.error}
                        </RpEmpty>
                    </div>
                ) : null}

                <ContextHero
                    state={heroState}
                    reviewEnabled={reviewEnabled}
                    onOpenTrip={openTrip}
                    onShareOverview={() => setShareTarget({ kind: 'overview' })}
                    onShareTrip={tripId => setShareTarget({ kind: 'trip', tripId })}
                    onOpenReview={() => setReviewOpen(true)}
                />

                <div className="grid grid-cols-3 items-start gap-3 px-1 lg:gap-6">
                    <Tile icon={Path} tone="green" value={t.km} unit="km" sub={`${t.flights} ${t.flights === 1 ? 'flight' : 'flights'}${orbits >= 0.1 ? ` · ${orbits.toFixed(1)}× round the Earth` : ''}`} />
                    <Tile icon={Moon} tone="ink" value={t.nights} unit={t.nights === 1 ? 'night' : 'nights'} sub={`${t.trips} ${t.trips === 1 ? 'trip' : 'trips'}`} />
                    <Tile icon={Globe} tone="mustard" value={data.countries.length} unit={data.countries.length === 1 ? 'country' : 'countries'} sub={`${data.cities.length} ${data.cities.length === 1 ? 'city' : 'cities'} · ${data.worldShare}% of the world`} />
                </div>

                {!data.loading && data.isEmpty ? (
                    <section className="flex flex-col gap-4 rounded-rp-card bg-rp-mustard p-6 text-rp-on-mustard rp-shadow-rest sm:flex-row sm:items-center sm:justify-between sm:p-8" aria-label="Get started">
                        <div className="min-w-0">
                            <h2 className="text-2xl font-medium tracking-tight sm:text-3xl">Start your first trip</h2>
                            <p className="mt-1 text-sm opacity-80">Add a trip, a flight or the places you have been, and this page fills in.</p>
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <button type="button" onClick={() => openPage('/trips?new=1')} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-on-mustard px-5 text-sm font-medium text-rp-mustard outline-none focus-visible:ring-2 focus-visible:ring-rp-on-mustard focus-visible:ring-offset-2 focus-visible:ring-offset-rp-mustard"><Plus size={16} aria-hidden />Plan a trip</button>
                            <button type="button" onClick={openSharedDates} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-on-mustard/10 px-5 text-sm font-medium outline-none hover:bg-rp-on-mustard/15 focus-visible:ring-2 focus-visible:ring-rp-on-mustard focus-visible:ring-offset-2 focus-visible:ring-offset-rp-mustard"><SunHorizon size={16} aria-hidden />Shared dates</button>
                            <button type="button" onClick={() => openPage('/atlas')} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-on-mustard/10 px-5 text-sm font-medium outline-none hover:bg-rp-on-mustard/15 focus-visible:ring-2 focus-visible:ring-rp-on-mustard"><Globe size={16} aria-hidden />Add places</button>
                            <button type="button" onClick={() => openPage('/flights')} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-on-mustard/10 px-5 text-sm font-medium outline-none hover:bg-rp-on-mustard/15 focus-visible:ring-2 focus-visible:ring-rp-on-mustard"><Airplane size={16} aria-hidden />Log a flight</button>
                        </div>
                    </section>
                ) : null}

                {data.loading ? (
                    <div className="grid gap-4 sm:grid-cols-2" aria-busy="true" aria-label="Loading">
                        {[0, 1, 2, 3].map(i => <div key={i} className="h-56 animate-pulse rounded-rp-card bg-rp-surface rp-shadow-rest" />)}
                    </div>
                ) : data.isEmpty ? null : (
                    <div>
                        <HiddenWidgets editing={editing} widgets={hiddenWidgets} onShow={showItem} returnFocusTo={editButton} />
                        <WidgetGrid items={items.filter(i => !hidden.includes(i.id))} layout={layout} onLayoutChange={changeLayout} editing={editing} onMoveItem={moveItem} onHideItem={hideItem} rowHeight={160} />
                    </div>
                )}
            </div>
            {sharedDatesOpen && <SharedTravelSheet data={data} onClose={() => setSharedDatesOpen(false)} />}
            <YearReview open={reviewOpen} onClose={() => setReviewOpen(false)} trips={data.trips} legs={data.legs} today={data.today} users={data.users} types={data.types} />
            <ShareStudioSheet
                open={shareTarget !== null}
                onClose={() => setShareTarget(null)}
                kind={shareTarget?.kind === 'trip' ? 'trip' : 'overview'}
                title={shareTarget?.kind === 'trip' && sharedTrip ? `Share ${sharedTrip.name}` : 'Share travel card'}
                periodLabel={data.scope === 'everyone' ? 'Everyone' : 'All Time'}
                travelerName={travelerName}
                overview={{
                    countries: data.countries.length,
                    cities: data.cities.length,
                    worldShare: data.worldShare,
                    km: t.km,
                    flights: t.flights,
                    nights: t.nights,
                    trips: t.trips,
                }}
                trip={sharedTrip ? {
                    name: sharedTrip.name,
                    location: sharedTrip.location || sharedTrip.locations?.[0]?.name,
                    startDate: sharedTrip.startDate,
                    endDate: sharedTrip.endDate,
                    stopsCount: (sharedTrip.locations || []).length || (sharedTrip.location ? 1 : 0),
                    flightsCount: (sharedTrip.transports || []).filter(tr => tr.mode === 'Flight').length,
                    daysCount: Math.max(1, sharedTrip.startDate && sharedTrip.endDate ? Math.round((Date.parse(sharedTrip.endDate) - Date.parse(sharedTrip.startDate)) / 86400000) + 1 : 1),
                    statusLabel: sharedTrip.status || 'Planned',
                } : undefined}
            />
        </div>
    );
};

export default DashboardNew;
