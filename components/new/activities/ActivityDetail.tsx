import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Drawer } from 'vaul';
import type { SportActivity, SportActivitySource, SportActivitySummary } from '../../../types';
import { dataService } from '../../../services/dataService';
import { formatDate } from '../../../utils/formatters';
import { formatDuration, sportGroup, sportLabel, type SportGroup } from '../../../utils/activityStats';
import {
    bestEfforts, channelAverage, elevationStats, heartRateZones, splitsOf, streamPositions, type Split,
} from '../../../utils/activityStreams';
import {
    averageSpeed, formatClock, formatSpeed, heroFigure, keyFacts, partOfDay, speedChartValues, speedStyle, streamsNote, timeOfDay, zoneMaxHeartRate,
} from '../../../utils/activityDetail';
import { AreaChart } from '../../bklit/area-chart';
import {
    ArrowsClockwise, ArrowsMerge, Clock, Flag, Flame, Hourglass, Trash, Heart, Hexagon, Info, Lightning, MapPin, Mountains, Pulse, Speedometer, Trophy, X, type Icon,
} from '../../ui/hugeicons';
import { useIsMobile } from '../ui';
import { cn } from '../../../utils/cn';
import { sportIcon } from './sportIcon';
import { confirmDialog } from '../../../services/confirm';
import { errorMessage, toast } from '../../../services/toast';
import { compareSources, list, sourceName, sourcesLine, sourcesOf, type SourceComparison } from '../../../utils/activitySources';

// The route map (MapLibre) loads with its own chunk, only when a card with a route opens.
const ActivityRouteMap = lazy(() => import('./ActivityRouteMap'));
const ActivityTrip = lazy(() => import('./ActivityTrip'));

/**
 * Hike, Bike, Run: one activity's details, in the trip card's shape (TripDetailsModal): a card in the sport's colour
 * with the date, a large title, the distance, the key figures and chips, then the route on a map and, for activities
 * imported from a file, charts of elevation, pace or speed, heart rate, cadence and power along the way that share one
 * cursor with the map, the splits, heart rate zones and best efforts. A centred modal from tablets up; a bottom sheet
 * on phones. The summary shows at once; the route and streams load with the whole activity.
 */

export interface ActivityOrigin { x: number; y: number; width: number }

interface Skin { card: string; muted: string; panel: string; line: string; ring: string; bar: string; /** The sport's colour, for its badge and the stripe on top. */ accent: string; stripe: string }
/**
 * The card is a neutral sheet (the page's surface, light or dark); the sport's colour is an accent: a stripe on top
 * and the sport badge. The figures and charts carry their own colours (UI decision 348).
 */
const NEUTRAL = { card: 'bg-rp-surface text-rp-ink', muted: 'text-rp-muted', panel: 'bg-rp-inset', line: 'border-rp-line', ring: 'border-rp-line hover:bg-rp-inset', bar: 'bg-rp-ink' };
const SKINS: Record<SportGroup, Skin> = {
    run: { ...NEUTRAL, stripe: 'border-rp-mustard', accent: 'bg-rp-mustard text-rp-on-mustard' },
    ride: { ...NEUTRAL, stripe: 'border-rp-rust', accent: 'bg-rp-rust text-rp-paper' },
    hike: { ...NEUTRAL, stripe: 'border-rp-green', accent: 'bg-rp-green text-rp-paper' },
    swim: { ...NEUTRAL, stripe: 'border-rp-sea', accent: 'bg-rp-sea text-rp-paper' },
    other: { ...NEUTRAL, stripe: 'border-rp-ink', accent: 'bg-rp-ink text-rp-on-ink' },
};
const SOURCE_LABEL: Record<string, string> = { export: 'From the Strava export', strava: 'Synced from Strava', file: 'Imported file', apple: 'From Apple Health', manual: 'Added by hand' };
const ZONE_NAMES = ['Recovery', 'Endurance', 'Tempo', 'Threshold', 'Maximum'];
/** Zone colours, cool to hot. */
const ZONE_FILL = ['bg-rp-navy', 'bg-rp-sea', 'bg-rp-green', 'bg-rp-mustard', 'bg-rp-rust'];

/**
 * One colour per kind of figure, the same in the key figures, the chart titles and the charts (UI decision 348):
 * time navy, pace and speed sea, climb and elevation green, heart rate rust, calories and cadence plum, power
 * ochre, on the neutral card's inset panels.
 */
type Hue = 'navy' | 'sea' | 'green' | 'rust' | 'mustard' | 'plum' | 'ochre';
const HUE_DOT: Record<Hue, string> = {
    navy: 'bg-rp-navy', sea: 'bg-rp-sea', green: 'bg-rp-green', rust: 'bg-rp-rust', mustard: 'bg-rp-mustard', plum: 'bg-rp-plum', ochre: 'bg-rp-ochre',
};
const FACT_STYLE: Record<string, { icon: Icon; hue: Hue }> = {
    'Moving time': { icon: Clock, hue: 'navy' },
    'Avg pace': { icon: Speedometer, hue: 'sea' },
    'Avg speed': { icon: Speedometer, hue: 'sea' },
    Climb: { icon: Mountains, hue: 'green' },
    Elapsed: { icon: Hourglass, hue: 'navy' },
    'Avg heart rate': { icon: Heart, hue: 'rust' },
    'Max heart rate': { icon: Pulse, hue: 'rust' },
    Calories: { icon: Flame, hue: 'plum' },
};
/** A small filled circle with an icon, in a figure's colour. */
const HueDot: React.FC<{ icon: Icon; hue: Hue; size?: 'sm' | 'md' }> = ({ icon: IconC, hue, size = 'md' }) => (
    <span className={cn('rp-hue-dot inline-flex shrink-0 items-center justify-center rounded-full', HUE_DOT[hue], size === 'sm' ? 'size-6' : 'size-9')} aria-hidden>
        <IconC size={size === 'sm' ? 13 : 17} />
    </span>
);
const SPLITS_SHOWN = 10;

/** The caller's own activity (local mode has no owners), so it may be deleted. */
const deleteBtn = 'inline-flex min-h-11 items-center gap-2 rounded-full border px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-current disabled:opacity-50';

const isMine = (a: { ownerId?: string }) => {
    if (!a.ownerId) return true;
    try { return JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.id === a.ownerId; } catch { return false; }
};

const km = (m: number) => (m >= 10000 ? `${Math.round(m / 1000)} km` : `${(m / 1000).toFixed(1)} km`);

const SectionTitle: React.FC<{ icon: Icon; skin: Skin; children: React.ReactNode; aside?: React.ReactNode; hue?: Hue }> = ({ icon: IconC, skin, children, aside, hue }) => (
    <h3 className={cn('flex items-center justify-between gap-3 px-0.5 text-xs font-medium', skin.muted)}>
        <span className="flex items-center gap-2">{hue ? <HueDot icon={IconC} hue={hue} size="sm" /> : <IconC size={14} aria-hidden />} {children}</span>
        {aside ? <span className="rp-tabular">{aside}</span> : null}
    </h3>
);

interface ChartDef { key: string; title: string; icon: Icon; hue: Hue; values: (number | null)[]; format: (v: number) => string; tick?: (v: number) => string; invert?: boolean; zero?: boolean; clip?: boolean; aside?: string }

const Body: React.FC<{
    summary: SportActivitySummary;
    full: SportActivity | null;
    loading: boolean;
    loadError: string | null;
    all: SportActivitySummary[];
    onClose: () => void;
    onDeleted?: () => void;
    /** The whole activity after the card changed it (its trip link, WG-21). */
    onChanged?: (a: SportActivity) => void;
    titleId: string;
}> = ({ summary, full, loading, loadError, all, onClose, onDeleted, onChanged, titleId }) => {
    const act = full ?? summary;
    const group = sportGroup(act.sport);
    const skin = SKINS[group];
    const SportIcon = sportIcon(act.sport);
    const [active, setActive] = useState<number | null>(null);
    const [allSplits, setAllSplits] = useState(false);
    const streams = full?.streams;
    const style = speedStyle(act.sport);

    const derived = useMemo(() => {
        if (!streams) return null;
        const zoneMax = zoneMaxHeartRate(all, act.maxHeartRate);
        return {
            positions: streamPositions(streams),
            splits: splitsOf(streams, style === 'swim' ? 100 : 1000),
            zones: zoneMax ? heartRateZones(streams, zoneMax) : null,
            zoneMax,
            efforts: group === 'run' ? bestEfforts(streams) : [],
            elevation: elevationStats(streams),
            speed: speedChartValues(act),
            cadence: channelAverage(streams.cad),
            power: channelAverage(streams.pw),
        };
    }, [streams, all, act, group, style]);

    const charts: ChartDef[] = [];
    if (streams && derived) {
        if (streams.e) charts.push({ key: 'e', title: 'Elevation', icon: Mountains, hue: 'green', values: streams.e, format: v => `${Math.round(v)} m`, aside: derived.elevation ? `${derived.elevation.minM}–${derived.elevation.maxM} m` : undefined });
        if (derived.speed.some(v => v !== null)) {
            charts.push(style === 'speed'
                ? { key: 's', title: 'Speed', icon: Speedometer, hue: 'sea', values: derived.speed, format: v => `${v.toFixed(1)} km/h`, tick: v => `${Math.round(v)}`, zero: true, clip: true, aside: averageSpeed(act) ? `avg ${formatSpeed(averageSpeed(act), style)}` : undefined }
                : { key: 's', title: 'Pace', icon: Speedometer, hue: 'sea', values: derived.speed, format: v => `${formatClock(v * 60)}${style === 'swim' ? ' /100 m' : ' /km'}`, tick: v => formatClock(v * 60), invert: true, clip: true, aside: averageSpeed(act) ? `avg ${formatSpeed(averageSpeed(act), style)}` : undefined });
        }
        if (streams.hr) charts.push({ key: 'hr', title: 'Heart rate', icon: Heart, hue: 'rust', values: streams.hr, format: v => `${Math.round(v)} bpm`, tick: v => `${Math.round(v)}`, aside: act.avgHeartRate ? `avg ${Math.round(act.avgHeartRate)} bpm` : undefined });
        if (streams.cad) charts.push({ key: 'cad', title: 'Cadence', icon: ArrowsClockwise, hue: 'plum', values: streams.cad, format: v => `${Math.round(v)}`, aside: derived.cadence ? `avg ${derived.cadence} /min` : undefined });
        if (streams.pw) charts.push({ key: 'pw', title: 'Power', icon: Lightning, hue: 'ochre', values: streams.pw, format: v => `${Math.round(v)} W`, zero: true, aside: derived.power ? `avg ${derived.power} W` : undefined });
    }

    const hero = heroFigure(act);
    const facts = keyFacts(act);
    const title = act.name || `${partOfDay(act.startTime, act.timezone)} ${sportLabel(act.sport).toLowerCase()}`;
    const sources = compareSources(act);
    const [deleting, setDeleting] = useState(false);
    const [choosing, setChoosing] = useState(false);
    const recordedBy = sourcesOf(act);
    /** With a source, only what it recorded goes; the activity stays with the others (D-12). */
    const remove = async (source?: SportActivitySource) => {
        if (!source) {
            const ok = await confirmDialog({
                title: 'Delete this activity?',
                message: `${title} goes, with its route, charts and explored hexes${recordedBy.length > 1 ? `, for every source (${sourcesLine(act)})` : ''}. Nothing changes on Strava or in Apple Health, so you can import it again.`,
                confirmLabel: 'Delete',
                danger: true,
            });
            if (!ok) return;
        }
        setDeleting(true);
        try {
            if (source) {
                await dataService.deleteActivities([act.id], undefined, source);
                toast.success(`Removed ${sourceName(source)}; the activity stays with ${list(recordedBy.filter(s => s !== source).map(sourceName))}`);
            } else {
                await dataService.deleteActivity(act.id);
                toast.success('Activity deleted');
            }
            onDeleted?.();
        } catch (e) {
            toast.error(errorMessage(e, "Couldn't delete the activity."));
            setDeleting(false);
        }
    };
    const track = full?.track;
    const note = full ? streamsNote(full) : null;
    const chips = [
        summary.cellCount > 0 ? { icon: Hexagon, text: `${summary.cellCount.toLocaleString('en-US')} ${summary.cellCount === 1 ? 'hex' : 'hexes'}` } : null,
        derived?.elevation ? { icon: Mountains, text: `${derived.elevation.lossM.toLocaleString('en-US')} m down` } : null,
        derived?.cadence ? { icon: ArrowsClockwise, text: `${derived.cadence} /min cadence` } : null,
        derived?.power ? { icon: Lightning, text: `${derived.power} W avg` } : null,
        act.shared ? { icon: Info, text: 'Shared' } : null,
    ].filter(Boolean) as { icon: Icon; text: string }[];

    const circleBtn = cn('inline-flex size-11 items-center justify-center rounded-full border outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-current', skin.ring);

    return (
        <div className="flex flex-col gap-5">
            <div className="flex items-start justify-between gap-3">
                <p className={cn('rp-tabular pt-3 text-sm', skin.muted)}>
                    {formatDate(act.startTime, 'weekday-long')} · {timeOfDay(act.startTime, act.timezone)}
                </p>
                <button type="button" aria-label="Close" onClick={onClose} className={circleBtn}><X size={18} aria-hidden /></button>
            </div>

            <div>
                <h2 id={titleId} className="text-[2rem] leading-[1.1] font-medium tracking-tight break-words">{title}</h2>
                <p className={cn('mt-2 flex flex-wrap items-center gap-2 text-base', skin.muted)}>
                    <span className={cn('inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-sm font-medium', skin.accent)}><SportIcon size={16} aria-hidden /> {sportLabel(act.sport)}</span>{sources ? sourcesLine(act) : act.source && SOURCE_LABEL[act.source] ? SOURCE_LABEL[act.source] : ''}
                </p>
            </div>

            {hero ? (
                <p className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="rp-tabular text-[3.5rem] leading-none font-semibold tracking-tight">{hero.value}</span>
                    <span className={cn('text-sm', skin.muted)}>{hero.unit}</span>
                </p>
            ) : null}

            {facts.length ? (
                <dl className={cn('grid grid-cols-2 gap-x-3 gap-y-4 rounded-rp-tile p-4 sm:grid-cols-3', skin.panel)}>
                    {facts.map(f => {
                        const look = FACT_STYLE[f.label];
                        return (
                            <div key={f.label} className="flex min-w-0 items-center gap-2.5">
                                {look ? <HueDot icon={look.icon} hue={look.hue} /> : null}
                                <div className="flex min-w-0 flex-col-reverse">
                                    <dd className="rp-tabular truncate text-sm font-semibold">{f.value}</dd>
                                    <dt className={cn('text-xs', skin.muted)}>{f.label}</dt>
                                </div>
                            </div>
                        );
                    })}
                </dl>
            ) : null}

            {chips.length ? (
                <ul className="flex flex-wrap gap-2">
                    {chips.map(c => (
                        <li key={c.text} className={cn('inline-flex min-h-8 items-center gap-1.5 rounded-full px-3 text-xs font-medium', skin.panel)}>
                            <c.icon size={14} aria-hidden /> {c.text}
                        </li>
                    ))}
                </ul>
            ) : null}

            {sources ? <Sources sources={sources} skin={skin} /> : null}

            {summary.hasTrack ? (
                <section className="flex flex-col gap-2">
                    <SectionTitle icon={MapPin} skin={skin}>Route</SectionTitle>
                    {track ? (
                        <Suspense fallback={<div className={cn('h-64 rounded-rp-tile sm:h-80', skin.panel)} aria-hidden />}>
                            <ActivityRouteMap track={track} sport={act.sport} samples={derived?.positions} activeIndex={active} className="h-64 sm:h-80" />
                        </Suspense>
                    ) : (
                        <div className={cn('flex h-64 items-center justify-center rounded-rp-tile text-sm sm:h-80', skin.panel, skin.muted)} role="status">
                            {loadError ? 'Couldn’t load the route.' : 'Loading the route'}
                        </div>
                    )}
                </section>
            ) : null}

            {charts.map(c => (
                <section key={c.key} className="flex flex-col gap-2">
                    <SectionTitle icon={c.icon} skin={skin} aside={c.aside} hue={c.hue}>{c.title}</SectionTitle>
                    <div className={cn('rounded-rp-tile px-3 pt-1 pb-2', skin.panel)}>
                        <AreaChart
                            x={streams!.d}
                            y={c.values}
                            color={c.hue}
                            formatY={c.format}
                            formatTick={c.tick}
                            clip={c.clip}
                            formatX={km}
                            invert={c.invert}
                            zero={c.zero}
                            activeIndex={active}
                            onActiveChange={setActive}
                            label={c.title}
                            className="h-36 sm:h-40"
                        />
                    </div>
                </section>
            ))}

            {derived && derived.splits.length > 1 ? (
                <section className="flex flex-col gap-2">
                    <SectionTitle icon={Flag} skin={skin} hue="sea" aside={`${derived.splits.length} ${style === 'swim' ? '× 100 m' : '× 1 km'}`}>Splits</SectionTitle>
                    <SplitList splits={allSplits ? derived.splits : derived.splits.slice(0, SPLITS_SHOWN)} best={derived.splits} skin={skin} style={style} />
                    {derived.splits.length > SPLITS_SHOWN ? (
                        <button type="button" onClick={() => setAllSplits(v => !v)} aria-expanded={allSplits} className={cn('min-h-11 self-start rounded-full px-1 text-xs font-medium underline-offset-4 hover:underline', skin.muted)}>
                            {allSplits ? 'Show fewer' : `+${derived.splits.length - SPLITS_SHOWN} more`}
                        </button>
                    ) : null}
                </section>
            ) : null}

            {derived?.zones && derived.zones.some(z => z > 0) ? (
                <section className="flex flex-col gap-2">
                    <SectionTitle icon={Heart} skin={skin} hue="rust" aside={`of ${derived.zoneMax} bpm`}>Heart rate zones</SectionTitle>
                    <Zones zones={derived.zones} skin={skin} />
                </section>
            ) : null}

            {derived && derived.efforts.length ? (
                <section className="flex flex-col gap-2">
                    <SectionTitle icon={Trophy} skin={skin} hue="ochre">Best efforts</SectionTitle>
                    <dl className={cn('grid grid-cols-2 gap-3 rounded-rp-tile p-4 sm:grid-cols-4', skin.panel)}>
                        {derived.efforts.map(e => (
                            <div key={e.label} className="min-w-0 border-l-2 border-rp-ochre pl-3">
                                <dt className={cn('text-xs', skin.muted)}>{e.label}</dt>
                                <dd className="rp-tabular text-sm font-semibold">{formatClock(e.timeS)}</dd>
                            </div>
                        ))}
                    </dl>
                </section>
            ) : null}

            {loading && !full ? <p role="status" className={cn('text-sm', skin.muted)}>Loading charts</p> : null}
            {loadError ? <p role="alert" className="text-sm">{loadError}</p> : null}
            {note ? (
                <p className={cn('flex items-start gap-2.5 text-sm', skin.muted)}>
                    <Info size={18} className="mt-0.5 shrink-0" aria-hidden /> {note}
                </p>
            ) : null}
            {full && onChanged ? (
                <Suspense fallback={null}>
                    <ActivityTrip activity={full} mine={isMine(full)} skin={skin} onChanged={onChanged} />
                </Suspense>
            ) : null}
            {onDeleted && isMine(act) ? (
                choosing ? (
                    <div role="group" aria-label="What to delete" className={cn('flex flex-col gap-3 rounded-2xl p-4', skin.panel)}>
                        <p className="text-sm">{`${sourcesLine(act)} ${recordedBy.length === 2 ? 'both' : 'all'} recorded this workout. Remove one source and the activity stays with the other${recordedBy.length > 2 ? 's' : ''}, or delete it completely.`}</p>
                        <div className="flex flex-wrap gap-2">
                            {recordedBy.map(s => (
                                <button key={s} type="button" onClick={() => void remove(s)} disabled={deleting} className={cn(deleteBtn, skin.ring)}>
                                    {`Remove ${sourceName(s)}`}
                                </button>
                            ))}
                            <button type="button" onClick={() => void remove()} disabled={deleting} className={cn(deleteBtn, skin.ring)}>
                                <Trash size={16} aria-hidden /> Delete completely
                            </button>
                            <button type="button" onClick={() => setChoosing(false)} disabled={deleting} className={cn(deleteBtn, 'border-transparent underline-offset-4 hover:underline')}>
                                Cancel
                            </button>
                        </div>
                    </div>
                ) : (
                    <button type="button" onClick={() => (recordedBy.length > 1 ? setChoosing(true) : void remove())} disabled={deleting} className={cn(deleteBtn, 'self-start', skin.ring)}>
                        <Trash size={16} aria-hidden /> {deleting ? 'Deleting' : 'Delete activity'}
                    </button>
                )
            ) : null}
        </div>
    );
};

/**
 * D-12: the same workout as each source recorded it, side by side. A figure that differs from the one shown gets its
 * difference; one the activity took from another source (it had none) is marked as used; what came from where is
 * said in words underneath.
 */
const Sources: React.FC<{ sources: SourceComparison; skin: Skin }> = ({ sources, skin }) => {
    const { columns, rows, notes } = sources;
    const extras = (c: SourceComparison['columns'][number]) => [c.hasTrack ? 'route' : null, c.hasStreams ? 'charts' : null].filter(Boolean).join(' and ');
    return (
        <section className="flex flex-col gap-2" aria-labelledby="activity-sources-title">
            <SectionTitle icon={ArrowsMerge} skin={skin} aside={`${columns.length} sources`}><span id="activity-sources-title">Recorded by</span></SectionTitle>
            <div className={cn('overflow-x-auto rounded-rp-tile p-4', skin.panel)}>
                <table className="w-full min-w-[18rem] border-collapse text-sm">
                    <caption className="sr-only">The same workout as each source recorded it</caption>
                    <thead>
                        <tr>
                            <th scope="col" className="w-[34%] pb-2 text-left align-bottom text-xs font-normal"><span className="sr-only">Figure</span></th>
                            {columns.map(c => (
                                <th key={c.id} scope="col" className="pb-2 pl-3 text-left align-bottom">
                                    <span className="block font-semibold">{c.name}</span>
                                    <span className={cn('block text-xs font-normal', skin.muted)}>{[c.device, c.primary ? 'shown' : null].filter(Boolean).join(' · ') || '\u00a0'}</span>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map(r => (
                            <tr key={r.key} className={cn('border-t', skin.line)}>
                                <th scope="row" className={cn('py-2 text-left align-top text-xs font-normal', skin.muted)}>{r.label}</th>
                                {r.cells.map((cell, i) => (
                                    <td key={columns[i].id} className="rp-tabular py-2 pl-3 align-top">
                                        {cell.text ? (
                                            <>
                                                <span className={cn('block', (cell.delta || cell.used) && 'font-semibold')}>{cell.text}</span>
                                                {cell.delta ? <span className={cn('block text-xs', skin.muted)}>{cell.delta}</span> : null}
                                                {cell.used ? <span className={cn('block text-xs', skin.muted)}>used here</span> : null}
                                            </>
                                        ) : <span className={skin.muted} aria-label="Not recorded">–</span>}
                                    </td>
                                ))}
                            </tr>
                        ))}
                        <tr className={cn('border-t', skin.line)}>
                            <th scope="row" className={cn('py-2 text-left align-top text-xs font-normal', skin.muted)}>Also has</th>
                            {columns.map(c => <td key={c.id} className="py-2 pl-3 text-xs">{extras(c) || <span className={skin.muted}>–</span>}</td>)}
                        </tr>
                    </tbody>
                </table>
            </div>
            {notes.length ? <p className={cn('flex items-start gap-2.5 text-sm', skin.muted)}><Info size={18} className="mt-0.5 shrink-0" aria-hidden /> {notes.join(' ')} Stored once, so it counts once in your totals.</p> : null}
        </section>
    );
};

/**
 * Splits as rows: the number, the pace or time, a bar as long as the split is fast (sea; the fastest split mustard), the
 * climb (ochre up, sea down) and the heart rate (rust).
 */
const SplitList: React.FC<{ splits: Split[]; best: Split[]; skin: Skin; style: ReturnType<typeof speedStyle> }> = ({ splits, best, skin, style }) => {
    const speeds = best.filter(s => s.timeS > 0).map(s => s.distanceM / s.timeS);
    const fastest = Math.max(...speeds, 0.0001);
    const slowest = Math.min(...speeds, fastest);
    return (
        <ol className={cn('flex flex-col rounded-rp-tile px-3', skin.panel)}>
            {splits.map(s => {
                const v = s.timeS > 0 ? s.distanceM / s.timeS : 0;
                const top = speeds.length > 1 && v === fastest;
                // Bars run from a third (the slowest split) to full (the fastest), so small differences still show.
                const share = fastest > slowest ? 0.33 + (0.67 * (v - slowest)) / (fastest - slowest) : 1;
                const climb = s.elevationDeltaM;
                return (
                    <li key={s.index} className={cn('grid grid-cols-[2rem_5.5rem_minmax(0,1fr)_3.5rem_3.5rem] items-center gap-2 border-t py-2 text-sm first:border-t-0 sm:grid-cols-[2rem_6.5rem_minmax(0,1fr)_4rem_4.5rem]', skin.line)}>
                        <span className={cn('rp-tabular text-xs', skin.muted)}>{s.distanceM < (style === 'swim' ? 95 : 950) ? `${(s.distanceM / (style === 'swim' ? 100 : 1000)).toFixed(1)}` : s.index}</span>
                        <span className={cn('rp-tabular font-semibold', top && 'text-rp-ochre')}>{formatSpeed(v, style).replace(/ \/(km|100 m)$/, '')}{top ? <span className="sr-only"> (fastest)</span> : null}</span>
                        <span className="h-2 overflow-hidden rounded-full bg-rp-line" aria-hidden><span className={cn('block h-full rounded-full', top ? 'bg-rp-mustard' : 'bg-rp-sea')} style={{ width: `${Math.round(share * 100)}%` }} /></span>
                        <span className={cn('rp-tabular text-right text-xs', climb === undefined || climb === 0 ? skin.muted : climb > 0 ? 'text-rp-ochre' : 'text-rp-sea')}>{climb !== undefined ? `${climb > 0 ? '+' : ''}${climb} m` : ''}</span>
                        <span className="rp-tabular text-right text-xs text-rp-rust">{s.avgHeartRate ? `${s.avgHeartRate} bpm` : ''}</span>
                    </li>
                );
            })}
        </ol>
    );
};

/** Time in each heart rate zone: one stacked bar, then a row per zone with its own bar, cool to hot. */
const Zones: React.FC<{ zones: number[]; skin: Skin }> = ({ zones, skin }) => {
    const total = zones.reduce((a, b) => a + b, 0) || 1;
    const most = Math.max(...zones, 1);
    return (
        <div className={cn('flex flex-col gap-3 rounded-rp-tile p-4', skin.panel)}>
            <div className="flex h-3 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                {zones.map((z, i) => (z > 0 ? <span key={i} className={cn('h-full', ZONE_FILL[i])} style={{ width: `${(z / total) * 100}%` }} /> : null))}
            </div>
            <ul className="flex flex-col gap-1.5">
                {zones.map((z, i) => (
                    <li key={i} className="grid grid-cols-[0.75rem_minmax(0,7rem)_minmax(0,1fr)_auto_3rem] items-center gap-2 text-sm">
                        <span className={cn('size-2.5 rounded-full', ZONE_FILL[i])} aria-hidden />
                        <span className="truncate">Z{i + 1} {ZONE_NAMES[i]}</span>
                        <span className="h-1.5 overflow-hidden rounded-full bg-rp-line" aria-hidden><span className={cn('block h-full rounded-full', ZONE_FILL[i])} style={{ width: `${(z / most) * 100}%` }} /></span>
                        <span className="rp-tabular font-semibold">{formatDuration(z)}</span>
                        <span className={cn('rp-tabular text-right text-xs', skin.muted)}>{Math.round((z / total) * 100)}%</span>
                    </li>
                ))}
            </ul>
        </div>
    );
};

/* ------------------------------------------------------------------ */
/* Frame */
/* ------------------------------------------------------------------ */

export const ActivityDetail: React.FC<{
    /** The activity to show, as the list has it; null when closed. */
    activity: SportActivitySummary | null;
    origin: ActivityOrigin | null;
    /** Every activity the page has (the heart rate zones use the highest recorded heart rate). */
    all: SportActivitySummary[];
    onClose: () => void;
    /** Called after the member deleted the activity from the card; without it the card offers no delete. */
    onDeleted?: () => void;
}> = ({ activity, origin, all, onClose, onDeleted }) => {
    const mobile = useIsMobile();
    const reduce = useReducedMotion();
    const panelRef = useRef<HTMLDivElement>(null);
    const returnFocus = useRef<HTMLElement | null>(null);
    const titleId = 'activity-details-title';
    const open = Boolean(activity);
    const [full, setFull] = useState<SportActivity | null>(null);
    const [loading, setLoading] = useState(false);
    const [loadError, setLoadError] = useState<string | null>(null);

    // The whole activity (route and streams) loads when the card opens.
    const id = activity?.id;
    useEffect(() => {
        setFull(null);
        setLoadError(null);
        if (!id) return;
        let live = true;
        setLoading(true);
        dataService.getActivity(id)
            .then(a => { if (live) { setFull(a); if (!a) setLoadError('This activity is no longer here.'); } })
            .catch(e => { if (live) setLoadError(e instanceof Error ? e.message : 'Couldn’t load this activity.'); })
            .finally(() => { if (live) setLoading(false); });
        return () => { live = false; };
    }, [id]);

    useEffect(() => {
        if (!open || mobile) return;
        returnFocus.current = document.activeElement as HTMLElement | null;
        const raf = requestAnimationFrame(() => panelRef.current?.focus());
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented) onClose(); };
        window.addEventListener('keydown', onKey);
        return () => {
            cancelAnimationFrame(raf);
            window.removeEventListener('keydown', onKey);
            if (returnFocus.current?.isConnected) returnFocus.current.focus();
        };
    }, [open, mobile, onClose]);

    const skin = SKINS[activity ? sportGroup(activity.sport) : 'other'];
    const body = activity ? <Body summary={activity} full={full && full.id === activity.id ? full : null} loading={loading} loadError={loadError} all={all} onClose={onClose} onDeleted={onDeleted} onChanged={setFull} titleId={titleId} /> : null;

    if (mobile) {
        return (
            <Drawer.Root open={open} onOpenChange={o => { if (!o) onClose(); }}>
                <Drawer.Portal>
                    <Drawer.Overlay className="fixed inset-0 z-modal-backdrop bg-rp-canvas/50 backdrop-blur-md" />
                    <Drawer.Content
                        className={cn('rp-root fixed inset-x-0 bottom-0 z-modal flex max-h-[94dvh] flex-col rounded-t-rp-card border-t-8 font-rp rp-shadow-float outline-none', skin.card, skin.stripe)}
                        aria-describedby={undefined}
                    >
                        <Drawer.Title className="sr-only">{activity?.name || 'Activity'}</Drawer.Title>
                        <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-current opacity-25" aria-hidden />
                        <div className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-5 pt-3 pb-[calc(1.5rem+env(safe-area-inset-bottom,0px))]" data-vaul-no-drag>
                            {body}
                        </div>
                    </Drawer.Content>
                </Drawer.Portal>
            </Drawer.Root>
        );
    }

    // Grow from the row that was clicked, then settle in the centre.
    const from = (() => {
        if (reduce || !origin || typeof window === 'undefined') return { opacity: 0, scale: 0.96, x: 0, y: 12 };
        return {
            opacity: 0,
            scale: Math.min(0.9, Math.max(0.45, origin.width / 760)),
            x: origin.x - window.innerWidth / 2,
            y: origin.y - window.innerHeight / 2,
        };
    })();

    return createPortal(
        <AnimatePresence>
            {open && activity ? (
                <div key="activity-details" className="rp-root fixed inset-0 z-modal flex items-center justify-center p-4 font-rp">
                    <motion.div
                        className="absolute inset-0 bg-rp-canvas/50 backdrop-blur-md"
                        initial={{ opacity: 0 }}
                        animate={{ opacity: 1 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.25 }}
                        onClick={onClose}
                        aria-hidden
                    />
                    <motion.div
                        ref={panelRef}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby={titleId}
                        tabIndex={-1}
                        initial={from}
                        animate={{ opacity: 1, scale: 1, x: 0, y: 0 }}
                        exit={from}
                        transition={{ type: 'spring', duration: 0.5, bounce: 0.05 }}
                        className={cn('custom-scrollbar relative max-h-[90dvh] w-full max-w-[760px] overflow-y-auto rounded-rp-card border-t-8 p-6 outline-none rp-shadow-float sm:p-8', skin.card, skin.stripe)}
                    >
                        {body}
                    </motion.div>
                </div>
            ) : null}
        </AnimatePresence>,
        document.body
    );
};

export default ActivityDetail;
