import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { SportActivitySummary } from '../../types';
import { useActivities, useActivityTracks } from '../../hooks/useActivities';
import { useProgressiveWindow } from '../../hooks/useProgressiveWindow';
import { byMonth, routeThumbPath, searchActivities, trainingSeries, type TrainingMetric } from '../../utils/activityPage';
import { averageSpeed, formatSpeed, speedStyle, timeOfDay } from '../../utils/activityDetail';
import { MetricCard } from '../../components/kokonutui/metric-card';
import { summarizeExploration } from '../../utils/activityCells';
import {
    dailyCounts, eddington, filterActivities, formatDistance, formatDuration, formatPace, monthlyTotals, records, sportGroup, sportLabel, streaks, totalsOf, yearsOf,
    type SportGroup,
} from '../../utils/activityStats';
import { formatDate } from '../../utils/formatters';
import { RpEmpty, RpMoreButton } from '../../components/new/ui';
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
import {
    ArrowRight, ArrowsClockwise, Bicycle, Clock, Flame, Hexagon, Hiking, MagnifyingGlass, Mountains, Path, Running, Swimming, Trophy, UploadSimple, Workout, X, type Icon,
} from '../../components/ui/hugeicons';
import { cn } from '../../utils/cn';
import { STRAVA_RETURN } from '../../utils/stravaSync';
import { toast } from '../../services/toast';
import { sportIcon } from '../../components/new/activities/sportIcon';
import { PlannedHikes } from '../../components/new/activities/PlannedHikes';
import { plannedRoutesAvailable } from '../../services/plannedRoutes';

// The importer (and its file readers) load only when it is opened.
const ActivityImportSheet = lazy(() => import('../../components/new/settings/ActivityImportSheet'));
const ActivityDeleteSheet = lazy(() => import('../../components/new/settings/ActivityDeleteSheet'));
// The map (MapLibre and deck.gl) loads with its own chunk.
const ActivityMap = lazy(() => import('../../components/new/activities/ActivityMap'));
// The Strava sync sheet (D-10).
const StravaSheet = lazy(() => import('../../components/new/activities/StravaSheet'));
// One activity's details (route map and charts), opened from the list, the records or the map.
const ActivityDetail = lazy(() => import('../../components/new/activities/ActivityDetail'));

type Origin = { x: number; y: number; width: number };
const originOf = (el: HTMLElement): Origin => { const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, width: r.width }; };

/** The open activity lives in the address (?activity=<id>), so a link or a reload opens it again. */
const readOpenId = () => new URLSearchParams(window.location.search).get('activity');
const writeOpenId = (id: string | null) => {
    const params = new URLSearchParams(window.location.search);
    if (id) params.set('activity', id); else params.delete('activity');
    const rest = params.toString();
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
};

/**
 * Hike, Bike, Run (D-09): the member's own hikes, rides, runs and walks. Totals, months, exploration on the H3 grid,
 * records and the list. Activities are private unless shared, so this page only ever shows what the server lets the
 * caller read.
 */

const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-canvas active:scale-[0.97]';
const CARD = 'rounded-rp-card bg-rp-surface p-4 rp-shadow-rest sm:p-5';
const LIST_CAP = 10;
const MONTHS = ['J', 'F', 'M', 'A', 'M', 'J', 'J', 'A', 'S', 'O', 'N', 'D'];
const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const GROUPS: { key: SportGroup; label: string; icon: Icon }[] = [
    { key: 'run', label: 'Run', icon: Running },
    { key: 'ride', label: 'Ride', icon: Bicycle },
    { key: 'hike', label: 'Hike & walk', icon: Hiking },
    { key: 'swim', label: 'Swim', icon: Swimming },
    { key: 'other', label: 'Other', icon: Workout },
];
const GROUP_TINT: Record<SportGroup, string> = {
    run: 'bg-rp-mustard/25 text-rp-ochre', ride: 'bg-rp-rust/15 text-rp-rust', hike: 'bg-rp-green/15 text-rp-green', swim: 'bg-rp-navy/15 text-rp-navy', other: 'bg-rp-inset text-rp-ink',
};

const todayUtc = () => new Date().toISOString().slice(0, 10);

export const ActivitiesNew: React.FC = () => {
    const { activities, error, reload } = useActivities();
    const { tracks, error: tracksError } = useActivityTracks();
    const [query, setQuery] = useState('');
    const [year, setYear] = useState<number | undefined>(undefined);
    const [group, setGroup] = useState<SportGroup | undefined>(undefined);
    const [importing, setImporting] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [stravaOpen, setStravaOpen] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const [planHike, setPlanHike] = useState(0);
    const [open, setOpen] = useState<{ id: string; origin: Origin | null } | null>(() => { const id = readOpenId(); return id ? { id, origin: null } : null; });
    const openActivity = useCallback((id: string, origin: Origin | null) => { setOpen({ id, origin }); writeOpenId(id); }, []);
    const closeActivity = useCallback(() => { setOpen(null); writeOpenId(null); }, []);

    // Back from Strava (/activities?strava=connected or why not): say how it went, open the sheet, tidy the address.
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const code = params.get('strava');
        if (!code) return;
        const result = STRAVA_RETURN[code] || STRAVA_RETURN.error;
        if (result.ok) toast.success(result.message); else toast.error(result.message);
        setStravaOpen(true);
        params.delete('strava');
        const rest = params.toString();
        window.history.replaceState(window.history.state, '', `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`);
    }, []);

    const all = activities || [];
    const years = useMemo(() => yearsOf(all), [all]);
    const groupsPresent = useMemo(() => new Set(all.map(a => sportGroup(a.sport))), [all]);
    const shown = useMemo(() => filterActivities(all, { year, group }).sort((a, b) => b.startTime.localeCompare(a.startTime)), [all, year, group]);
    const totals = useMemo(() => totalsOf(shown), [shown]);
    const exploration = useMemo(() => summarizeExploration(shown.map(a => ({ startTime: a.startTime, cells: a.cells }))), [shown]);
    const best = useMemo(() => records(shown), [shown]);
    const streak = useMemo(() => streaks(filterActivities(all, { group }), todayUtc()), [all, group]);
    const rideE = useMemo(() => eddington(filterActivities(all, { year, group: 'ride' })), [all, year]);
    const chartYear = year ?? years[0];
    const listed = useMemo(() => searchActivities(shown, query), [shown, query]);
    const expandAll = showAll || Boolean(query);
    const activityWindow = useProgressiveWindow(listed, {
        initial: 40,
        chunk: 40,
        resetKey: `${query}|${year ?? ''}|${group ?? ''}|${showAll}`,
        enabled: expandAll,
    });
    const latest = shown[0];
    const openSummary = open ? all.find(a => a.id === open.id) ?? null : null;

    const activitiesOverflowItems: OverflowMenuItem[] = [
        { id: 'strava', label: 'Strava sync', icon: ArrowsClockwise, onSelect: () => setStravaOpen(true) },
        ...(plannedRoutesAvailable() ? [{ id: 'plan-hike', label: 'Plan a hike', icon: Hiking, onSelect: () => setPlanHike(n => n + 1) }] : []),
    ];

    const activityChips: ActiveFilterChip[] = [];
    if (group !== undefined) activityChips.push({ id: 'group', label: GROUPS.find(g => g.key === group)?.label || group, onRemove: () => setGroup(undefined) });
    if (year !== undefined) activityChips.push({ id: 'year', label: String(year), onRemove: () => setYear(undefined) });

    const clearActivityFilters = () => {
        setGroup(undefined);
        setYear(undefined);
    };

    const header = (
        <>
            <MobileNavBar
                variant="root"
                title="Moves"
                trailing={
                    <div className="flex items-center gap-1.5">
                        <OverflowMenu label="More activity actions" items={activitiesOverflowItems} />
                        {all.length > 0 ? <PrimaryButton iconOnly icon={UploadSimple} label="Import activities" onClick={() => setImporting(true)} /> : null}
                    </div>
                }
            />
            <div className="hidden items-center justify-between gap-3 md:flex">
                <h1 className="text-[2rem] font-semibold leading-[1.04] tracking-[-0.025em] text-rp-ink sm:text-[2.34rem]">Moves</h1>
                <div className="flex items-center gap-2">
                    <OverflowMenu label="More activity actions" items={activitiesOverflowItems} />
                    {all.length > 0 ? <PrimaryButton icon={UploadSimple} onClick={() => setImporting(true)}>Import</PrimaryButton> : null}
                </div>
            </div>
        </>
    );

    const sheet = (
        <>
            {importing ? (
                <Suspense fallback={null}>
                    <ActivityImportSheet open onClose={() => { setImporting(false); void reload(); }} onDelete={() => { setImporting(false); setDeleting(true); }} />
                </Suspense>
            ) : null}
            {deleting ? (
                <Suspense fallback={null}>
                    <ActivityDeleteSheet open onClose={() => { setDeleting(false); void reload(); }} />
                </Suspense>
            ) : null}
            {stravaOpen ? (
                <Suspense fallback={null}>
                    <StravaSheet open activities={all} onClose={() => { setStravaOpen(false); void reload(); }} />
                </Suspense>
            ) : null}
            {openSummary ? (
                <Suspense fallback={null}>
                    <ActivityDetail activity={openSummary} origin={open?.origin ?? null} all={all} onClose={closeActivity} onDeleted={() => { closeActivity(); void reload(); }} />
                </Suspense>
            ) : null}
        </>
    );

    if (activities === null || all.length === 0) {
        return (
            <div className="h-full overflow-y-auto px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16">
                <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
                    {header}
                    {error ? (
                        <div className={CARD}>
                            <RpEmpty title="Couldn't load your activities" action={<button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink')} onClick={() => void reload()}>Try again</button>}>{error}</RpEmpty>
                        </div>
                    ) : activities === null ? (
                        <div role="status" aria-busy="true" aria-label="Loading activities" className="flex flex-col gap-5">
                            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                                {[0, 1, 2, 3].map((i) => (
                                    <div key={i} className={cn(CARD, 'h-24 flex flex-col justify-center gap-2')}>
                                        <div className="h-6 w-20 animate-pulse rounded-full bg-rp-line/70 motion-reduce:animate-none" />
                                        <div className="h-3 w-24 animate-pulse rounded-full bg-rp-line/70 motion-reduce:animate-none" />
                                    </div>
                                ))}
                            </div>
                            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                                <div className={cn(CARD, 'h-56 animate-pulse motion-reduce:animate-none')} />
                                <div className={cn(CARD, 'h-56 animate-pulse motion-reduce:animate-none')} />
                            </div>
                            <div className={cn(CARD, 'flex flex-col gap-3')}>
                                {[0, 1, 2, 3].map((k) => (
                                    <div key={k} className="flex items-center gap-3 py-1">
                                        <div className="size-11 shrink-0 animate-pulse rounded-rp-inset bg-rp-line/70 motion-reduce:animate-none" />
                                        <div className="flex flex-1 flex-col gap-2">
                                            <div className="h-4 w-48 max-w-full animate-pulse rounded-full bg-rp-line/70 motion-reduce:animate-none" />
                                            <div className="h-3 w-32 animate-pulse rounded-full bg-rp-line/70 motion-reduce:animate-none" />
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : (
                        <div className={CARD}>
                            <RpEmpty title="No activities yet" action={<button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink')} onClick={() => setImporting(true)}><UploadSimple size={16} aria-hidden /> Import activities</button>}>
                                Bring in your Strava or Apple Health export or FIT, GPX and TCX files, or connect Strava to sync them automatically. Only you see them unless you share one.
                            </RpEmpty>
                        </div>
                    )}
                    <PlannedHikes tracks={tracks} openPlanner={planHike} />
                </div>
                {sheet}
            </div>
        );
    }

    const list = showAll ? shown : shown.slice(0, LIST_CAP);
    return (
        <div className="h-full overflow-y-auto px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16">
            <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
                {header}

                {/* Unified filter bar: Sport and Year */}
                <div className="flex flex-col gap-2">
                    <div className="flex items-center justify-between gap-2">
                        <span className="rp-tabular px-1 text-xs font-medium text-rp-muted">
                            {shown.length} {shown.length === 1 ? 'activity' : 'activities'}
                        </span>
                        <FilterControl
                            activeCount={activityChips.length}
                            title="Filter activities"
                            onReset={clearActivityFilters}
                            resultCount={shown.length}
                            resultNoun={{ one: 'activity', many: 'activities' }}
                        >
                            <FilterSection title="Sport">
                                <FilterOptionGroup<string>
                                    label="Sport"
                                    value={group ?? 'all'}
                                    onChange={v => setGroup(v === 'all' ? undefined : (v as SportGroup))}
                                    columns={2}
                                    options={[
                                        { value: 'all', label: 'All sports' },
                                        ...GROUPS.filter(g => groupsPresent.has(g.key)).map(g => ({ value: g.key, label: g.label })),
                                    ]}
                                />
                            </FilterSection>
                            {years.length > 1 ? (
                                <FilterSection title="Year">
                                    <SelectMenu<string>
                                        size="sm"
                                        label="Year"
                                        value={year === undefined ? 'all' : String(year)}
                                        onChange={v => setYear(v === 'all' ? undefined : Number(v))}
                                        className="w-full justify-between"
                                        options={[
                                            { value: 'all', label: 'All years' },
                                            ...years.map(y => ({ value: String(y), label: String(y) })),
                                        ]}
                                    />
                                </FilterSection>
                            ) : null}
                        </FilterControl>
                    </div>
                    <ActiveFilterChips chips={activityChips} onClearAll={clearActivityFilters} />
                </div>

                {/* The latest activity and the training trend */}
                <div className="grid gap-4 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] lg:gap-6">
                    {latest ? <LatestCard act={latest} mapTrack={tracks?.get(latest.id)?.mapTrack} onOpen={openActivity} /> : null}
                    <TrainingCard acts={filterActivities(all, { group })} />
                </div>

                {/* Totals */}
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <StatTile><RpKpi accent="green" icon={Path} value={Math.round(totals.distanceM / 100) / 10} format={{ maximumFractionDigits: 1 }} label="Kilometres" /></StatTile>
                    <StatTile><RpKpi accent="ink" icon={Clock} value={Math.round(totals.movingTimeS / 360) / 10} format={{ maximumFractionDigits: 1 }} label="Hours moving" /></StatTile>
                    <StatTile><RpKpi accent="rust" icon={Mountains} value={totals.elevationGainM} label="Metres climbed" /></StatTile>
                    <StatTile><RpKpi accent="mustard" icon={Flame} value={totals.count} label={`Activities on ${totals.activeDays} ${totals.activeDays === 1 ? 'day' : 'days'}`} /></StatTile>
                </div>

                <Suspense fallback={<div className={cn(CARD, 'h-[26rem] sm:h-[32rem]')} aria-hidden />}>
                    <ActivityMap activities={shown} tracks={tracks} loadError={tracksError} onOpen={openActivity} />
                </Suspense>

                <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
                    <MonthsCard acts={shown} year={chartYear} />
                    <section aria-labelledby="hbr-explore" className={CARD}>
                        <h2 id="hbr-explore" className="text-base font-medium text-rp-ink">Explored</h2>
                        <p className="text-xs text-rp-muted">Hexes of about 150 m your routes have passed through.</p>
                        <dl className="mt-4 grid grid-cols-2 gap-3">
                            <Fact icon={Hexagon} label="Hexes" value={exploration.cells.toLocaleString('en-US')} />
                            <Fact icon={Path} label="Area" value={`${exploration.areaKm2.toLocaleString('en-US')} km²`} />
                            <Fact icon={Hexagon} label="Fully explored" value={exploration.interior.toLocaleString('en-US')} />
                            <Fact icon={Trophy} label="Biggest cluster" value={exploration.largestCluster.toLocaleString('en-US')} />
                        </dl>
                        {Object.keys(exploration.newByYear).length > 1 ? (
                            <p className="mt-3 text-xs text-rp-muted">
                                New hexes: {Object.entries(exploration.newByYear).sort(([a], [b]) => b.localeCompare(a)).slice(0, 4).map(([y, n]) => `${y} ${n.toLocaleString('en-US')}`).join(' · ')}
                            </p>
                        ) : null}
                    </section>
                </div>

                <div className="grid gap-4 lg:grid-cols-2 lg:gap-6">
                    <section aria-labelledby="hbr-records" className={CARD}>
                        <h2 id="hbr-records" className="text-base font-medium text-rp-ink">Records</h2>
                        <ul className="mt-3 flex flex-col divide-y divide-rp-line">
                            {best.longest ? <RecordRow label="Longest" value={formatDistance(best.longest.distanceM)} act={best.longest} onOpen={openActivity} /> : null}
                            {best.highestClimb ? <RecordRow label="Biggest climb" value={`${best.highestClimb.elevationGainM?.toLocaleString('en-US')} m`} act={best.highestClimb} onOpen={openActivity} /> : null}
                            {best.longestTime ? <RecordRow label="Longest time" value={formatDuration(best.longestTime.movingTimeS ?? best.longestTime.elapsedTimeS)} act={best.longestTime} onOpen={openActivity} /> : null}
                            {best.fastestRun ? <RecordRow label="Fastest run (5 km+)" value={formatPace(best.fastestRun.secondsPerKm)} act={best.fastestRun.activity} onOpen={openActivity} /> : null}
                        </ul>
                    </section>
                    <section aria-labelledby="hbr-habits" className={CARD}>
                        <h2 id="hbr-habits" className="text-base font-medium text-rp-ink">Habits</h2>
                        <dl className="mt-4 grid grid-cols-2 gap-3">
                            <Fact icon={Flame} label="Current streak" value={`${streak.current} ${streak.current === 1 ? 'day' : 'days'}`} />
                            <Fact icon={Trophy} label="Longest streak" value={`${streak.longest} ${streak.longest === 1 ? 'day' : 'days'}`} />
                            {groupsPresent.has('ride') ? <Fact icon={Bicycle} label="Eddington (rides)" value={String(rideE)} /> : null}
                        </dl>
                        {chartYear ? <YearDots counts={dailyCounts(shown, chartYear)} year={chartYear} /> : null}
                    </section>
                </div>

                <PlannedHikes tracks={tracks} openPlanner={planHike} />

                {/* The list, newest first, by month */}
                <section aria-labelledby="hbr-list" className={CARD}>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 id="hbr-list" className="text-base font-medium text-rp-ink">Activities <span className="rp-tabular text-sm font-normal text-rp-muted">{listed.length}</span></h2>
                        <label className="relative flex w-full min-w-0 items-center sm:w-64">
                            <span className="sr-only">Search activities</span>
                            <MagnifyingGlass size={16} className="pointer-events-none absolute left-4 text-rp-muted" aria-hidden />
                            <input
                                type="search"
                                value={query}
                                onChange={e => setQuery(e.target.value)}
                                onKeyDown={e => { if (e.key === 'Escape' && query) { e.preventDefault(); setQuery(''); } }}
                                placeholder="Search by name or sport"
                                className="min-h-11 w-full rounded-full bg-rp-inset pr-10 pl-10 text-base text-rp-ink outline-none placeholder:text-rp-muted focus-visible:ring-2 focus-visible:ring-rp-muted md:text-sm [&::-webkit-search-cancel-button]:hidden"
                            />
                            {query ? (
                                <button type="button" aria-label="Clear search" onClick={() => setQuery('')} className="absolute right-0 flex size-11 items-center justify-center rounded-full text-rp-muted hover:text-rp-ink">
                                    <X size={16} aria-hidden />
                                </button>
                            ) : null}
                        </label>
                    </div>
                    {listed.length === 0 ? (
                        <RpEmpty title="Nothing here">{query ? 'No activity matches that search.' : 'Try another sport or year.'}</RpEmpty>
                    ) : (
                        <div id="hbr-items" className="mt-2 flex flex-col gap-4">
                            {byMonth(expandAll ? activityWindow.visible : listed.slice(0, LIST_CAP)).map(({ month, items }) => {
                                const t = totalsOf(listed.filter(a => a.startTime.startsWith(month)));
                                return (
                                    <section key={month} aria-label={formatDate(`${month}-01`, 'month-year')}>
                                        <h3 className="flex items-baseline justify-between gap-3 border-b border-rp-line pb-1.5 text-xs font-medium text-rp-muted">
                                            <span>{formatDate(`${month}-01`, 'month-year')}</span>
                                            <span className="rp-tabular">{t.count} · {formatDistance(t.distanceM)} · {formatDuration(t.movingTimeS)}</span>
                                        </h3>
                                        <ul className="flex flex-col divide-y divide-rp-line">
                                            {items.map(a => <ActivityRow key={a.id} act={a} mapTrack={tracks?.get(a.id)?.mapTrack} onOpen={openActivity} />)}
                                        </ul>
                                    </section>
                                );
                            })}
                            {expandAll && activityWindow.hasMore ? (
                                <div ref={activityWindow.sentinelRef} aria-hidden className="h-1" />
                            ) : null}
                        </div>
                    )}
                    {listed.length > LIST_CAP && !query ? (
                        <RpMoreButton count={listed.length - LIST_CAP} noun="activities" expanded={showAll} onToggle={() => setShowAll(v => !v)} controls="hbr-items" className="ml-0 mt-1" />
                    ) : null}
                </section>
            </div>
            {sheet}
        </div>
    );
};

const StatTile: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="flex min-w-0 flex-col justify-center rounded-rp-card bg-rp-surface p-3 rp-shadow-rest sm:p-4">{children}</div>
);

const Fact: React.FC<{ icon: Icon; label: string; value: string }> = ({ icon: IconC, label, value }) => (
    <div className="flex min-w-0 items-center gap-3 rounded-rp-inset bg-rp-inset/60 p-3">
        <IconC size={18} aria-hidden className="shrink-0 text-rp-muted" />
        <div className="min-w-0">
            <dt className="text-xs text-rp-muted">{label}</dt>
            <dd className="rp-tabular truncate text-base font-semibold text-rp-ink">{value}</dd>
        </div>
    </div>
);

const ROW_BTN = '-mx-2 flex w-[calc(100%+1rem)] items-center gap-3 rounded-rp-inset text-left outline-none transition-colors duration-150 hover:bg-rp-inset/60 focus-visible:ring-2 focus-visible:ring-rp-muted px-2';

const RecordRow: React.FC<{ label: string; value: string; act: Pick<SportActivitySummary, 'id' | 'name' | 'sport' | 'startTime'>; onOpen: (id: string, origin: Origin) => void }> = ({ label, value, act, onOpen }) => (
    <li className="py-1">
        <button type="button" onClick={e => onOpen(act.id, originOf(e.currentTarget))} className={cn(ROW_BTN, 'min-h-12 justify-between py-1.5')}>
            <span className="min-w-0">
                <span className="block text-sm text-rp-ink">{label}</span>
                <span className="block truncate text-xs text-rp-muted">{act.name || sportLabel(act.sport)} · {formatDate(act.startTime, 'short-with-year')}</span>
            </span>
            <span className="rp-tabular shrink-0 text-base font-semibold text-rp-ink">{value}</span>
        </button>
    </li>
);

/** A route drawn small in the sport's colour, or the sport's icon when there is none. */
const RouteThumb: React.FC<{ sport: string; mapTrack?: string; size?: number; className?: string }> = ({ sport, mapTrack, size = 40, className }) => {
    const d = useMemo(() => routeThumbPath(mapTrack, size, Math.max(4, size / 10)), [mapTrack, size]);
    const IconC = sportIcon(sport);
    return (
        <span className={cn('flex shrink-0 items-center justify-center rounded-rp-inset', GROUP_TINT[sportGroup(sport)], className)} style={{ width: size, height: size }} aria-hidden>
            {d ? (
                <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="block">
                    <path d={d} pathLength={1} className="rp-route-draw" fill="none" stroke="currentColor" strokeWidth={Math.max(1.5, size / 26)} strokeLinejoin="round" strokeLinecap="round" />
                </svg>
            ) : <IconC size={Math.round(size * 0.45)} />}
        </span>
    );
};

const ActivityRow: React.FC<{ act: SportActivitySummary; mapTrack?: string; onOpen: (id: string, origin: Origin) => void }> = ({ act, mapTrack, onOpen }) => {
    const style = speedStyle(act.sport);
    const v = averageSpeed(act);
    const facts = [
        act.distanceM ? formatDistance(act.distanceM) : null,
        act.movingTimeS ?? act.elapsedTimeS ? formatDuration(act.movingTimeS ?? act.elapsedTimeS) : null,
        v && act.distanceM ? formatSpeed(v, style) : null,
        act.elevationGainM ? `${Math.round(act.elevationGainM).toLocaleString('en-US')} m up` : null,
    ].filter(Boolean);
    return (
        <li className="py-1">
          <button type="button" onClick={e => onOpen(act.id, originOf(e.currentTarget))} className={cn(ROW_BTN, 'min-h-14 py-2')}>
            <RouteThumb sport={act.sport} mapTrack={mapTrack} size={44} />
            <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-rp-ink">{act.name || sportLabel(act.sport)}</span>
                <span className="block truncate text-xs text-rp-muted">
                    {sportLabel(act.sport)} · {formatDate(act.startTime, 'weekday-short')} · {timeOfDay(act.startTime, act.timezone)}
                    {act.shared ? ' · Shared' : ''}
                    {act.alsoFrom?.length ? ` · ${act.alsoFrom.length + 1} sources` : ''}
                    {!act.hasTrack ? ' · No route' : ''}
                </span>
            </span>
            <span className="rp-tabular hidden shrink-0 text-sm text-rp-ink md:block">{facts.join(' · ')}</span>
            <span className="rp-tabular shrink-0 text-right text-sm text-rp-ink md:hidden">
                <span className="block font-medium">{facts[0] || ''}</span>
                <span className="block text-xs text-rp-muted">{facts[1] || ''}</span>
            </span>
          </button>
        </li>
    );
};

const LATEST_SKIN: Record<SportGroup, { card: string; muted: string; panel: string }> = {
    run: { card: 'bg-rp-mustard text-rp-on-mustard', muted: 'text-rp-on-mustard/70', panel: 'bg-rp-on-mustard/10' },
    ride: { card: 'bg-rp-rust text-rp-paper', muted: 'text-rp-paper/80', panel: 'bg-rp-paper/15' },
    hike: { card: 'bg-rp-green text-rp-paper', muted: 'text-rp-paper/80', panel: 'bg-rp-paper/15' },
    swim: { card: 'bg-rp-ink text-rp-on-ink', muted: 'text-rp-on-ink/70', panel: 'bg-rp-on-ink/10' },
    other: { card: 'bg-rp-ink text-rp-on-ink', muted: 'text-rp-on-ink/70', panel: 'bg-rp-on-ink/10' },
};

/** The newest activity shown, as a card in its sport's colour with its route; it opens the details. */
const LatestCard: React.FC<{ act: SportActivitySummary; mapTrack?: string; onOpen: (id: string, origin: Origin) => void }> = ({ act, mapTrack, onOpen }) => {
    const skin = LATEST_SKIN[sportGroup(act.sport)];
    const d = useMemo(() => routeThumbPath(mapTrack, 150, 10), [mapTrack]);
    const v = averageSpeed(act);
    const style = speedStyle(act.sport);
    const IconC = sportIcon(act.sport);
    const facts = [
        act.movingTimeS ?? act.elapsedTimeS ? { label: 'Time', value: formatDuration(act.movingTimeS ?? act.elapsedTimeS) } : null,
        v && act.distanceM ? { label: style === 'speed' ? 'Speed' : 'Pace', value: formatSpeed(v, style) } : null,
        act.elevationGainM ? { label: 'Climb', value: `${Math.round(act.elevationGainM).toLocaleString('en-US')} m` } : null,
    ].filter(Boolean) as { label: string; value: string }[];
    return (
        <button
            type="button"
            onClick={e => onOpen(act.id, originOf(e.currentTarget))}
            className={cn('group flex min-w-0 flex-col justify-between gap-4 rounded-rp-card p-5 text-left outline-none rp-shadow-rest transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-canvas active:scale-[0.99] sm:p-6', skin.card)}
            aria-label={`Latest activity: ${act.name || sportLabel(act.sport)}, open details`}
        >
            <span className="flex items-start justify-between gap-3">
                <span className="min-w-0">
                    <span className={cn('block text-xs font-medium', skin.muted)}>Latest · {formatDate(act.startTime, 'weekday-short')} · {timeOfDay(act.startTime, act.timezone)}</span>
                    <span className="mt-1 block truncate text-xl font-medium tracking-tight">{act.name || sportLabel(act.sport)}</span>
                    <span className={cn('mt-0.5 flex items-center gap-1.5 text-sm', skin.muted)}><IconC size={16} aria-hidden /> {sportLabel(act.sport)}</span>
                </span>
                <span className={cn('flex size-11 shrink-0 items-center justify-center rounded-full transition-transform duration-150 group-hover:translate-x-0.5', skin.panel)} aria-hidden><ArrowRight size={18} /></span>
            </span>
            <span className="flex items-end justify-between gap-3">
                <span className="flex items-baseline gap-2">
                    <span className="rp-tabular text-[3rem] leading-none font-semibold tracking-tight">{act.distanceM ? (act.distanceM / 1000).toFixed(act.distanceM >= 100000 ? 0 : 1) : formatDuration(act.movingTimeS ?? act.elapsedTimeS)}</span>
                    {act.distanceM ? <span className={cn('text-sm', skin.muted)}>km</span> : null}
                </span>
                {d ? (
                    <svg width={150} height={150} viewBox="0 0 150 150" className="-mb-2 -mr-2 size-28 shrink-0 sm:size-[150px]" aria-hidden>
                        <path d={d} fill="none" stroke="currentColor" strokeWidth={3} strokeLinejoin="round" strokeLinecap="round" />
                    </svg>
                ) : null}
            </span>
            {facts.length ? (
                <span className={cn('grid grid-cols-3 gap-3 rounded-rp-tile p-3', skin.panel)}>
                    {facts.map(f => (
                        <span key={f.label} className="min-w-0">
                            <span className={cn('block text-xs', skin.muted)}>{f.label}</span>
                            <span className="rp-tabular block truncate text-sm font-semibold">{f.value}</span>
                        </span>
                    ))}
                </span>
            ) : null}
        </button>
    );
};

const GROUP_SWATCH: Record<SportGroup, string> = { run: 'bg-rp-mustard', ride: 'bg-rp-rust', hike: 'bg-rp-green', swim: 'bg-rp-navy', other: 'bg-rp-plum' };
const TRAINING_PERIODS = [{ days: 30, label: '30D' }, { days: 90, label: '3M' }, { days: 365, label: '12M' }];
const TRAINING: Record<TrainingMetric, { label: string; chip: string; suffix: string; accent: 'green' | 'ink' | 'rust'; format: { maximumFractionDigits: number }; text: (v: number) => string }> = {
    distance: { label: 'Distance', chip: 'Distance', suffix: ' km', accent: 'green', format: { maximumFractionDigits: 1 }, text: v => `${v.toLocaleString('en-US', { maximumFractionDigits: 1 })} km` },
    time: { label: 'Moving time', chip: 'Time', suffix: ' h', accent: 'ink', format: { maximumFractionDigits: 1 }, text: v => formatDuration(v * 3600) },
    climb: { label: 'Climb', chip: 'Climb', suffix: ' m', accent: 'rust', format: { maximumFractionDigits: 0 }, text: v => `${Math.round(v).toLocaleString('en-US')} m` },
};

/** Distance, time or climb over the last 30 days to 12 months, by sport, against the period before: KokonutUI's Metric Card. */
const TrainingCard: React.FC<{ acts: SportActivitySummary[] }> = ({ acts }) => {
    const [metric, setMetric] = useState<TrainingMetric>('distance');
    const config = TRAINING[metric];
    const today = todayUtc();
    // Twice the longest period, so the card can compare each period with the one before.
    const series = useMemo(() => trainingSeries(acts, today, 730, metric), [acts, today, metric]);
    const chips = (
        <SegmentedControl<TrainingMetric>
            compact
            label="Metric"
            value={metric}
            onChange={setMetric}
            options={(Object.keys(TRAINING) as TrainingMetric[]).map(m => ({ value: m, label: TRAINING[m].chip }))}
        />
    );
    return (
        <section aria-label="Training" className={cn(CARD, 'min-w-0')}>
            <MetricCard
                key={metric}
                label={config.label}
                headerStart={chips}
                segments={series.segments}
                data={series.data}
                periods={TRAINING_PERIODS}
                defaultPeriod={90}
                valueFormat={config.format}
                suffix={config.suffix}
                formatValue={config.text}
                smoothing={p => Math.max(3, Math.round(p / 12))}
                accent={config.accent}
                breakdownColumns={2}
                segmentSwatches={series.groups.map(g => GROUP_SWATCH[g])}
            />
        </section>
    );
};

/** Distance per month of one year, as bars. */
const MonthsCard: React.FC<{ acts: SportActivitySummary[]; year: number | undefined }> = ({ acts, year }) => {
    const months = useMemo(() => (year ? monthlyTotals(acts, year) : []), [acts, year]);
    const max = Math.max(1, ...months.map(m => m.distanceM));
    return (
        <section aria-labelledby="hbr-months" className={CARD}>
            <h2 id="hbr-months" className="text-base font-medium text-rp-ink">Distance by month {year ? <span className="text-sm font-normal text-rp-muted">{year}</span> : null}</h2>
            <ol className="mt-4 grid h-44 grid-cols-12 items-end gap-1.5 sm:gap-2" aria-label={`Kilometres per month in ${year}`}>
                {months.map((m, i) => (
                    <li key={i} className="flex h-full flex-col items-center justify-end gap-1.5" aria-label={`${MONTH_NAMES[i]}: ${formatDistance(m.distanceM)}, ${m.count} ${m.count === 1 ? 'activity' : 'activities'}`}>
                        <span
                            className={cn('w-full rounded-t-md', m.distanceM > 0 ? 'bg-rp-green' : 'bg-rp-inset')}
                            style={{ height: `${Math.max(3, (m.distanceM / max) * 100)}%` }}
                            title={`${MONTH_NAMES[i]}: ${formatDistance(m.distanceM)}`}
                        />
                        <span aria-hidden className="text-2xs text-rp-muted">{MONTHS[i]}</span>
                    </li>
                ))}
            </ol>
        </section>
    );
};

/** One dot per day of the year, filled on active days (a compact heatmap). */
const YearDots: React.FC<{ counts: Record<string, number>; year: number }> = ({ counts, year }) => {
    const days = useMemo(() => {
        // Rows are Monday to Sunday: pad the first column up to the weekday of 1 January.
        const out: { day: string; n: number }[] = Array.from({ length: (new Date(Date.UTC(year, 0, 1)).getUTCDay() + 6) % 7 }, (_, i) => ({ day: `pad-${i}`, n: -1 }));
        for (let t = Date.UTC(year, 0, 1); t < Date.UTC(year + 1, 0, 1); t += 86400000) {
            const day = new Date(t).toISOString().slice(0, 10);
            out.push({ day, n: counts[day] || 0 });
        }
        return out;
    }, [counts, year]);
    const active = days.filter(d => d.n > 0).length;
    return (
        <div className="mt-4">
            <p className="mb-2 text-xs text-rp-muted">{year}: active on {active} {active === 1 ? 'day' : 'days'}</p>
            <div className="grid auto-cols-fr grid-flow-col grid-rows-7 gap-[3px]" aria-hidden>
                {days.map(d => <span key={d.day} className={cn('aspect-square w-full rounded-[2px]', d.n < 0 ? 'invisible' : d.n > 1 ? 'bg-rp-green' : d.n === 1 ? 'bg-rp-green/55' : 'bg-rp-inset')} />)}
            </div>
        </div>
    );
};

export default ActivitiesNew;
