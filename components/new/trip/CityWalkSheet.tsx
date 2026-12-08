import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Activity } from '../../../types';
import type { DiscoveryResult, DiscoveryResponse } from '../../../backend_files/discovery/discoveryCore.mjs';
import { RpChip, RpEmpty, RpSection, RpSheet, RpToggle } from '../ui';
import { RP_FIELD } from '../fields';
import ParticleButton from '../../kokonutui/particle-button';
import { DownloadSimple, Info, Lock, Walking, X } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';
import { errorMessage, toast } from '../../../services/toast';
import { discover, discoveryAvailable, resolveRoutes } from '../../../services/discovery';
import { saveResult } from '../../../utils/discovery';
import { decodePolyline } from '../../../utils/activityTrack';
import { formatDate } from '../../../utils/formatters';
import {
    alternatives, buildWalk, legRequests, minutesText, searchRadius, walkActivities, walkLine, walkToGpx, withRoutes, WALK_THEMES,
    type RouteAnswer, type Walk, type WalkInput, type WalkPoint, type WalkThemeId,
} from '../../../utils/cityWalk';
import type { usePlaces } from '../../../hooks/usePlaces';

interface Props {
    open: boolean;
    onClose: () => void;
    tripName: string;
    /** Where the walk starts, and places it may end at (the day's places with coordinates). */
    start: WalkPoint;
    ends: WalkPoint[];
    /** The day it goes on (ISO), or empty for "no day yet". */
    date: string;
    places: ReturnType<typeof usePlaces>;
    /** Draws the walk on the trip map (null clears it). */
    onPreview: (walk: { line: Array<[number, number]>; stops: Array<{ lat: number; lon: number }> } | null) => void;
    onAdd: (activities: Activity[], message: string) => Promise<void>;
}

const TIMES = [60, 120, 180, 240, 360];
const DISTANCES = [2, 4, 6, 8, 10];
const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const SELECT = cn(RP_FIELD, 'min-h-11');
const POLL_MS = 3000;
const MAX_POLLS = 5;

const km = (n: number) => `${n < 10 ? n.toFixed(1) : Math.round(n)} km`;
const signature = (w: Walk) => w.stops.map(s => s.key).join('|') + `@${w.end.lat},${w.end.lon}`;

/**
 * City Walk Builder (WG-11, D-26; UI decision 370). A themed walk from places discovery finds near the start, in the
 * time and distance given; each stop says why it is there, walking legs say whether they are routed or estimated,
 * and visit times say when they are assumed. Adding it puts the stops on the day as ordinary, unbooked activities.
 */
export const CityWalkSheet: React.FC<Props> = ({ open, onClose, tripName, start, ends, date, places, onPreview, onAdd }) => {
    const [theme, setTheme] = useState<WalkThemeId>('historic');
    const [minutes, setMinutes] = useState(180);
    const [maxKm, setMaxKm] = useState(6);
    const [startTime, setStartTime] = useState('10:00');
    const [endAt, setEndAt] = useState(-1);
    const [stepFree, setStepFree] = useState(false);
    const [breaks, setBreaks] = useState(true);
    const [live, setLive] = useState(false);
    const [locked, setLocked] = useState<string[]>([]);
    const [exclude, setExclude] = useState<string[]>([]);
    const [variant, setVariant] = useState(0);
    const [answer, setAnswer] = useState<DiscoveryResponse | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [routes, setRoutes] = useState<Record<string, RouteAnswer>>({});
    const [poll, setPoll] = useState(0);
    const seq = useRef(0);
    const available = discoveryAvailable();
    const end = endAt >= 0 ? ends[endAt] : null;
    const themeDef = WALK_THEMES.find(t => t.id === theme)!;

    useEffect(() => {
        if (!open || !available) return;
        const n = ++seq.current;
        setLoading(true); setError('');
        discover({ lat: start.lat, lon: start.lon, r: searchRadius(maxKm), cats: themeDef.cats.length ? themeDef.cats : undefined, live: live ? ['osm', 'wikipedia'] : undefined })
            .then(a => { if (n === seq.current) setAnswer(a); })
            .catch(e => { if (n === seq.current) { setAnswer(null); setError(errorMessage(e, 'Places could not be looked up.')); } })
            .finally(() => { if (n === seq.current) setLoading(false); });
    }, [open, available, start.lat, start.lon, maxKm, theme, live]); // eslint-disable-line react-hooks/exhaustive-deps

    const input: WalkInput = useMemo(() => ({
        start, end, theme, minutes, maxKm, paceKmh: 4.5, date, breakEveryMin: breaks ? 120 : 0, breakMin: 15, stepFree,
        candidates: answer?.results || [], locked, exclude,
    }), [start, end, theme, minutes, maxKm, date, breaks, stepFree, answer, locked, exclude]);
    const base = useMemo(() => buildWalk(input), [input]);
    const options = useMemo(() => [{ label: 'Suggested', walk: base }, ...alternatives(input, base)], [input, base]);
    const chosen = options[Math.min(variant, options.length - 1)].walk;
    const sig = signature(chosen);

    // Routed legs: ask the route store, and again while some are still pending.
    useEffect(() => { setRoutes({}); setPoll(0); }, [sig]);
    useEffect(() => {
        if (!open || !available || !chosen.stops.length) return;
        let stop = false;
        const want = legRequests(chosen).filter(r => routes[r.id]?.status !== 'ok' && routes[r.id]?.status !== 'none');
        if (!want.length || poll > MAX_POLLS) return;
        const t = window.setTimeout(() => {
            resolveRoutes(want).then(res => { if (!stop) { setRoutes(r => ({ ...r, ...res })); setPoll(p => p + 1); } }).catch(() => { if (!stop) setPoll(MAX_POLLS + 1); });
        }, poll ? POLL_MS : 0);
        return () => { stop = true; window.clearTimeout(t); };
    }, [open, available, sig, poll]); // eslint-disable-line react-hooks/exhaustive-deps
    const walk = useMemo(() => withRoutes(chosen, routes, input, s => decodePolyline(s, 6)), [chosen, routes, input]);
    const pending = Object.values(routes).some(r => r?.status === 'pending') && poll <= MAX_POLLS;

    useEffect(() => {
        if (!open) { onPreview(null); return; }
        onPreview(walk.stops.length ? { line: walkLine(walk), stops: walk.stops } : null);
    }, [open, walk]); // eslint-disable-line react-hooks/exhaustive-deps

    const toggle = (list: string[], key: string) => (list.includes(key) ? list.filter(k => k !== key) : [...list, key]);
    const reset = () => setVariant(0);

    const download = () => {
        const blob = new Blob([walkToGpx(walk, `${themeDef.label} walk, ${tripName}`)], { type: 'application/gpx+xml' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `${themeDef.label.toLowerCase().replace(/\s+/g, '-')}-walk.gpx`;
        document.body.appendChild(a); a.click(); a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const add = async () => {
        const ids: Record<string, string> = {};
        for (const s of walk.stops) {
            try {
                ids[s.key] = await saveResult(s.result as DiscoveryResult, { match: c => places.match(c), create: p => places.create(p), keep: id => places.keep(id), isKept: id => places.savedByPlace.has(id) });
            } catch { /* the stop is added without a library link */ }
        }
        const acts = walkActivities(walk, date, startTime, ids, input, () => `act-walk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`);
        try {
            await onAdd(acts, `Added a ${themeDef.label.toLowerCase()} walk: ${acts.length} stop${acts.length === 1 ? '' : 's'}${date ? ` on ${formatDate(date, 'short')}` : ''}`);
            onClose();
        } catch (e) { toast.error(errorMessage(e, "The walk wasn't added.")); throw e; }
    };

    const t = walk.totals;
    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Plan a walk"
            subtitle={`From ${start.label}${date ? ` · ${formatDate(date, 'short')}` : ''}`}
            width={460}
            footer={
                <>
                    <button type="button" onClick={download} disabled={!walk.stops.length} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>
                        <DownloadSimple size={16} aria-hidden /> GPX
                    </button>
                    <ParticleButton onClick={add} disabled={!walk.stops.length} pendingLabel="Adding" successLabel="Added" errorLabel="Couldn't add">
                        {`Add ${walk.stops.length} stop${walk.stops.length === 1 ? '' : 's'}${date ? ` to ${formatDate(date, 'short')}` : ''}`}
                    </ParticleButton>
                </>
            }
        >
            <div className="flex flex-col gap-4" data-testid="walk-sheet">
                <div role="group" aria-label="Theme" className="-m-1 flex flex-wrap gap-2 p-1">
                    {WALK_THEMES.map(th => <RpChip key={th.id} selected={theme === th.id} onClick={() => { setTheme(th.id); reset(); }}>{th.label}</RpChip>)}
                </div>
                <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1 text-sm text-rp-ink">Time
                        <select className={SELECT} value={minutes} onChange={e => { setMinutes(Number(e.target.value)); reset(); }}>
                            {TIMES.map(m => <option key={m} value={m}>{minutesText(m)}</option>)}
                        </select>
                    </label>
                    <label className="flex flex-col gap-1 text-sm text-rp-ink">Most walking
                        <select className={SELECT} value={maxKm} onChange={e => { setMaxKm(Number(e.target.value)); reset(); }}>
                            {DISTANCES.map(d => <option key={d} value={d}>{d} km</option>)}
                        </select>
                    </label>
                    <label className="flex flex-col gap-1 text-sm text-rp-ink">Start at
                        <input type="time" className={cn(SELECT, 'rp-tabular')} value={startTime} onChange={e => setStartTime(e.target.value || '10:00')} />
                    </label>
                    <label className="flex flex-col gap-1 text-sm text-rp-ink">End
                        <select className={SELECT} value={endAt} onChange={e => { setEndAt(Number(e.target.value)); reset(); }}>
                            <option value={-1}>Back at the start</option>
                            {ends.map((p, i) => <option key={i} value={i}>{p.label}</option>)}
                        </select>
                    </label>
                </div>
                <RpToggle label="Step-free only" hint="Leaves out places marked not wheelchair accessible; unknown ones stay, marked." checked={stepFree} onChange={v => { setStepFree(v); reset(); }} />
                <RpToggle label="Breaks" hint="15 minutes after every 2 hours." checked={breaks} onChange={setBreaks} />

                {!available ? (
                    <RpEmpty title="Needs the server">Walks are built from the places library and Trip Studio packs on the server.</RpEmpty>
                ) : error ? (
                    <p role="alert" className="text-sm text-rp-rust">{error}</p>
                ) : loading && !answer ? (
                    <p className="text-sm text-rp-muted" aria-busy="true">Looking for places…</p>
                ) : null}

                {available && !live ? (
                    <button type="button" onClick={() => setLive(true)} className={cn(PILL, 'self-start bg-rp-inset text-rp-ink hover:bg-rp-line')}>Also search OpenStreetMap and Wikipedia</button>
                ) : null}

                {walk.stops.length ? (
                    <>
                        {options.length > 1 ? (
                            <div role="group" aria-label="Walks" className="-m-1 flex flex-wrap gap-2 p-1">
                                {options.map((o, i) => <RpChip key={o.label} selected={variant === i} onClick={() => setVariant(i)}>{o.label}</RpChip>)}
                            </div>
                        ) : null}
                        <p className="rp-tabular text-sm text-rp-ink" data-testid="walk-totals">
                            Walking {km(t.walkKm)} · {minutesText(t.walkMin)} ({t.routedLegs === walk.legs.length ? 'routed' : t.routedLegs ? `${t.routedLegs} of ${walk.legs.length} legs routed, rest estimated` : 'estimate'}) · visits {minutesText(t.visitMin)}{t.breakMin ? ` · breaks ${minutesText(t.breakMin)}` : ''} · {minutesText(t.totalMin)} of {minutesText(minutes)}
                        </p>
                        {pending ? <p className="text-xs text-rp-muted">Working out walking routes…</p> : null}
                        <ol className="flex flex-col gap-1" aria-label="Stops">
                            {walk.stops.map((s, i) => {
                                const leg = walk.legs[i];
                                return (
                                    <li key={s.key} className="flex flex-col gap-1">
                                        <span className="rp-tabular pl-11 text-xs text-rp-muted"><Walking size={12} aria-hidden className="mr-1 inline" />{minutesText(leg.min)} · {km(leg.km)} {leg.source === 'routed' ? '' : '(estimate)'}</span>
                                        <div className="flex items-start gap-3 rounded-rp-inset bg-rp-inset/60 px-3 py-2">
                                            <span className="rp-tabular mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-rp-green text-xs font-semibold text-rp-on-ink">{i + 1}</span>
                                            <span className="min-w-0 flex-1">
                                                <span className="block text-sm font-medium text-rp-ink">{s.name}</span>
                                                <span className="block text-xs text-rp-muted">Visit {minutesText(s.visitMin)}{s.visitAssumed ? ' (assumed)' : ''} · {s.hours === 'open' ? 'open that day' : s.hours === 'closed' ? 'closed that day' : 'opening days unknown'}{stepFree && s.access === 'unknown' ? ' · step-free unknown' : ''}</span>
                                                <span className="block text-xs text-rp-muted">{s.why.join(' · ')}</span>
                                            </span>
                                            <button type="button" aria-pressed={s.locked} aria-label={`Keep ${s.name}`} onClick={() => { setLocked(l => toggle(l, s.key)); }} className={cn('inline-flex size-9 shrink-0 items-center justify-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-rp-muted', s.locked ? 'bg-rp-ink text-rp-on-ink' : 'text-rp-muted hover:bg-rp-line')}><Lock size={16} aria-hidden /></button>
                                            <button type="button" aria-label={`Take out ${s.name}`} onClick={() => { setExclude(x => [...x, s.key]); setLocked(l => l.filter(k => k !== s.key)); }} className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-rp-muted outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"><X size={16} aria-hidden /></button>
                                        </div>
                                    </li>
                                );
                            })}
                            <li className="rp-tabular pl-11 text-xs text-rp-muted"><Walking size={12} aria-hidden className="mr-1 inline" />{minutesText(walk.legs[walk.legs.length - 1].min)} · {km(walk.legs[walk.legs.length - 1].km)} {walk.legs[walk.legs.length - 1].source === 'routed' ? '' : '(estimate)'} to {walk.end.label}</li>
                        </ol>
                    </>
                ) : answer && !loading ? (
                    <RpEmpty title="No walk yet">{walk.notes[0] || 'No places that fit this theme were found here.'}</RpEmpty>
                ) : null}

                {walk.stops.length && walk.notes.length ? (
                    <RpSection title="Assumptions">
                        <ul className="flex flex-col gap-1">
                            {[`Pace 4.5 km/h. Estimated legs are the straight line × 1.3; routed legs use the router's distance at that pace.`, ...walk.notes].map(n => (
                                <li key={n} className="flex items-start gap-2 rounded-rp-inset bg-rp-inset px-3 py-2 text-sm text-rp-muted"><Info size={16} className="mt-0.5 shrink-0" aria-hidden />{n}</li>
                            ))}
                        </ul>
                    </RpSection>
                ) : null}
                {walk.left.length || exclude.length ? (
                    <details className="text-sm text-rp-muted">
                        <summary className="cursor-pointer">Left out ({walk.left.length + exclude.length})</summary>
                        <ul className="mt-1 flex flex-col gap-1">
                            {walk.left.map(l => <li key={l.name}>{l.name}: {l.reason}</li>)}
                            {exclude.map(k => {
                                const r = answer?.results.find(x => x.key === k);
                                return <li key={k} className="flex items-center gap-2">{r?.name || k}: you took it out <button type="button" className="underline" onClick={() => setExclude(x => x.filter(y => y !== k))}>Put back</button></li>;
                            })}
                        </ul>
                    </details>
                ) : null}
                {answer?.sources?.some(s => s.credit) ? (
                    <p className="text-xs text-rp-muted">{answer.sources.filter(s => s.credit && s.count).map(s => s.credit).join(' · ')}</p>
                ) : null}
            </div>
        </RpSheet>
    );
};

export default CityWalkSheet;
