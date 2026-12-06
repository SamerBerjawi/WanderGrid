import React, { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { SportActivitySummary } from '../../types';
import { useActivities } from '../../hooks/useActivities';
import { summarizeExploration } from '../../utils/activityCells';
import {
    dailyCounts, eddington, filterActivities, formatDistance, formatDuration, formatPace, monthlyTotals, records, sportGroup, sportLabel, streaks, totalsOf, yearsOf,
    type SportGroup,
} from '../../utils/activityStats';
import { formatDate } from '../../utils/formatters';
import { RpChip, RpEmpty, RpMoreButton } from '../../components/new/ui';
import { RpKpi } from '../../components/new/atlas/AtlasParts';
import {
    ArrowsClockwise, Bicycle, Clock, Flame, Hexagon, Hiking, Mountains, Path, Running, Swimming, Trophy, UploadSimple, Walking, Workout, type Icon,
} from '../../components/ui/hugeicons';
import { cn } from '../../utils/cn';
import { STRAVA_RETURN } from '../../utils/stravaSync';
import { toast } from '../../services/toast';

// The importer (and its file readers) load only when it is opened.
const ActivityImportSheet = lazy(() => import('../../components/new/settings/ActivityImportSheet'));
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

const GROUPS: { key: SportGroup; label: string; icon: Icon; selected: string }[] = [
    { key: 'run', label: 'Run', icon: Running, selected: 'bg-rp-rust text-rp-paper hover:bg-rp-rust/90' },
    { key: 'ride', label: 'Ride', icon: Bicycle, selected: 'bg-rp-green text-rp-paper hover:bg-rp-green/90' },
    { key: 'hike', label: 'Hike & walk', icon: Hiking, selected: 'bg-rp-ochre text-rp-paper hover:bg-rp-ochre/90' },
    { key: 'swim', label: 'Swim', icon: Swimming, selected: 'bg-rp-navy text-rp-paper hover:bg-rp-navy/90' },
    { key: 'other', label: 'Other', icon: Workout, selected: 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90' },
];
const GROUP_ICON: Record<SportGroup, Icon> = { run: Running, ride: Bicycle, hike: Hiking, swim: Swimming, other: Workout };
const GROUP_TINT: Record<SportGroup, string> = {
    run: 'bg-rp-rust/15 text-rp-rust', ride: 'bg-rp-green/15 text-rp-green', hike: 'bg-rp-ochre/15 text-rp-ochre', swim: 'bg-rp-navy/15 text-rp-navy', other: 'bg-rp-inset text-rp-ink',
};
const sportIcon = (sport: string): Icon => (sport === 'Walk' ? Walking : GROUP_ICON[sportGroup(sport)]);

const todayUtc = () => new Date().toISOString().slice(0, 10);

export const ActivitiesNew: React.FC = () => {
    const { activities, error, reload } = useActivities();
    const [year, setYear] = useState<number | undefined>(undefined);
    const [group, setGroup] = useState<SportGroup | undefined>(undefined);
    const [importing, setImporting] = useState(false);
    const [stravaOpen, setStravaOpen] = useState(false);
    const [showAll, setShowAll] = useState(false);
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
    const openSummary = open ? all.find(a => a.id === open.id) ?? null : null;

    const header = (
        <div className="flex flex-wrap items-center justify-between gap-3">
            <h1 className="text-[2rem] font-semibold leading-[1.04] tracking-[-0.025em] text-rp-ink sm:text-[2.34rem]">Hike, Bike, Run</h1>
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={() => setStravaOpen(true)} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>
                    <ArrowsClockwise size={16} aria-hidden /> Strava
                </button>
                <button type="button" onClick={() => setImporting(true)} className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}>
                    <UploadSimple size={16} aria-hidden /> Import
                </button>
            </div>
        </div>
    );

    const sheet = (
        <>
            {importing ? (
                <Suspense fallback={null}>
                    <ActivityImportSheet open onClose={() => { setImporting(false); void reload(); }} />
                </Suspense>
            ) : null}
            {stravaOpen ? (
                <Suspense fallback={null}>
                    <StravaSheet open activities={all} onClose={() => { setStravaOpen(false); void reload(); }} />
                </Suspense>
            ) : null}
            {openSummary ? (
                <Suspense fallback={null}>
                    <ActivityDetail activity={openSummary} origin={open?.origin ?? null} all={all} onClose={closeActivity} />
                </Suspense>
            ) : null}
        </>
    );

    if (activities === null || all.length === 0) {
        return (
            <div className="h-full overflow-y-auto px-3 pt-2 pb-32 sm:px-6 md:pb-16">
                <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
                    {header}
                    <div className={CARD}>
                        {error ? (
                            <RpEmpty title="Couldn't load your activities" action={<button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink')} onClick={() => void reload()}>Try again</button>}>{error}</RpEmpty>
                        ) : activities === null ? (
                            <p role="status" className="px-2 py-8 text-center text-sm text-rp-muted">Loading activities</p>
                        ) : (
                            <RpEmpty title="No activities yet" action={<button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink')} onClick={() => setImporting(true)}><UploadSimple size={16} aria-hidden /> Import activities</button>}>
                                Bring in your Strava export or FIT, GPX and TCX files, or connect Strava to sync them automatically. Only you see them unless you share one.
                            </RpEmpty>
                        )}
                    </div>
                </div>
                {sheet}
            </div>
        );
    }

    const list = showAll ? shown : shown.slice(0, LIST_CAP);
    return (
        <div className="h-full overflow-y-auto px-3 pt-2 pb-32 sm:px-6 md:pb-16">
            <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-6">
                {header}

                {/* Filters: sport groups present in the data, then years */}
                <div className="-mt-2 flex flex-col gap-2">
                    <div className="flex flex-wrap gap-2" role="group" aria-label="Sport">
                        <RpChip selected={group === undefined} onClick={() => setGroup(undefined)}>All sports</RpChip>
                        {GROUPS.filter(g => groupsPresent.has(g.key)).map(g => (
                            <RpChip key={g.key} selected={group === g.key} onClick={() => setGroup(group === g.key ? undefined : g.key)} className={group === g.key ? g.selected : undefined}>
                                <g.icon size={16} aria-hidden /> {g.label}
                            </RpChip>
                        ))}
                    </div>
                    <div className="flex flex-wrap gap-2" role="group" aria-label="Year">
                        <RpChip selected={year === undefined} onClick={() => setYear(undefined)}>All years</RpChip>
                        {years.map(y => <RpChip key={y} selected={year === y} onClick={() => setYear(year === y ? undefined : y)}>{y}</RpChip>)}
                    </div>
                </div>

                {/* Totals */}
                <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
                    <StatTile><RpKpi accent="green" icon={Path} value={Math.round(totals.distanceM / 100) / 10} format={{ maximumFractionDigits: 1 }} label="Kilometres" /></StatTile>
                    <StatTile><RpKpi accent="ink" icon={Clock} value={Math.round(totals.movingTimeS / 360) / 10} format={{ maximumFractionDigits: 1 }} label="Hours moving" /></StatTile>
                    <StatTile><RpKpi accent="rust" icon={Mountains} value={totals.elevationGainM} label="Metres climbed" /></StatTile>
                    <StatTile><RpKpi accent="mustard" icon={Flame} value={totals.count} label={`Activities on ${totals.activeDays} ${totals.activeDays === 1 ? 'day' : 'days'}`} /></StatTile>
                </div>

                <Suspense fallback={<div className={cn(CARD, 'h-[26rem] sm:h-[32rem]')} aria-hidden />}>
                    <ActivityMap activities={shown} onOpen={openActivity} />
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

                {/* The list, newest first */}
                <section aria-labelledby="hbr-list" className={CARD}>
                    <h2 id="hbr-list" className="text-base font-medium text-rp-ink">Activities <span className="rp-tabular text-sm font-normal text-rp-muted">{shown.length}</span></h2>
                    {shown.length === 0 ? (
                        <RpEmpty title="Nothing here">Try another sport or year.</RpEmpty>
                    ) : (
                        <ul id="hbr-items" className="mt-2 flex flex-col divide-y divide-rp-line">
                            {list.map(a => <ActivityRow key={a.id} act={a} onOpen={openActivity} />)}
                        </ul>
                    )}
                    {shown.length > LIST_CAP ? (
                        <RpMoreButton count={shown.length - LIST_CAP} noun="activities" expanded={showAll} onToggle={() => setShowAll(v => !v)} controls="hbr-items" className="ml-0 mt-1" />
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

const ROW_BTN = 'flex w-full items-center gap-3 rounded-rp-inset text-left outline-none transition-colors duration-150 hover:bg-rp-inset/60 focus-visible:ring-2 focus-visible:ring-rp-muted px-2';

const RecordRow: React.FC<{ label: string; value: string; act: Pick<SportActivitySummary, 'id' | 'name' | 'sport' | 'startTime'>; onOpen: (id: string, origin: Origin) => void }> = ({ label, value, act, onOpen }) => (
    <li className="-mx-2 py-1">
        <button type="button" onClick={e => onOpen(act.id, originOf(e.currentTarget))} className={cn(ROW_BTN, 'min-h-12 justify-between py-1.5')}>
            <span className="min-w-0">
                <span className="block text-sm text-rp-ink">{label}</span>
                <span className="block truncate text-xs text-rp-muted">{act.name || sportLabel(act.sport)} · {formatDate(act.startTime, 'short-with-year')}</span>
            </span>
            <span className="rp-tabular shrink-0 text-base font-semibold text-rp-ink">{value}</span>
        </button>
    </li>
);

const ActivityRow: React.FC<{ act: SportActivitySummary; onOpen: (id: string, origin: Origin) => void }> = ({ act, onOpen }) => {
    const IconC = sportIcon(act.sport);
    const facts = [
        act.distanceM ? formatDistance(act.distanceM) : null,
        act.movingTimeS ?? act.elapsedTimeS ? formatDuration(act.movingTimeS ?? act.elapsedTimeS) : null,
        act.elevationGainM ? `${Math.round(act.elevationGainM).toLocaleString('en-US')} m up` : null,
    ].filter(Boolean);
    return (
        <li className="-mx-2 py-1">
          <button type="button" onClick={e => onOpen(act.id, originOf(e.currentTarget))} className={cn(ROW_BTN, 'min-h-14 py-2')}>
            <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-full', GROUP_TINT[sportGroup(act.sport)])}>
                <IconC size={18} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium text-rp-ink">{act.name || sportLabel(act.sport)}</span>
                <span className="block truncate text-xs text-rp-muted">
                    {sportLabel(act.sport)} · {formatDate(act.startTime, 'short-with-year')}
                    {act.shared ? ' · Shared' : ''}
                    {!act.hasTrack ? ' · No route' : ''}
                </span>
            </span>
            <span className="rp-tabular hidden shrink-0 text-sm text-rp-ink sm:block">{facts.join(' · ')}</span>
            <span className="rp-tabular shrink-0 text-sm text-rp-ink sm:hidden">{facts[0] || ''}</span>
          </button>
        </li>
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
