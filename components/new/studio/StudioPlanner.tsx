import React, { lazy, Suspense, useEffect, useId, useMemo, useState } from 'react';
import type { StudioBrief, StudioDraft, StudioLiveEvent, StudioSourceCredit, StudioTransitLeg } from '../../../types/tripStudio';
import { fetchHolidays } from '../../../services/holidayCalendars';
import type { DateWindow, PlanDay, PlanResponse, Pace } from '../../../backend_files/tripStudio/planCore.mjs';
import { hoursText } from '../../../backend_files/tripStudio/planCore.mjs';
import { studio } from '../../../services/tripStudio';
import { errorMessage } from '../../../services/toast';
import { useLeaveRules } from '../../../hooks/useLeaveRules';
import { RpChip } from '../ui';
import { RpDatePicker } from '../DateFields';
import { ArrowLeft, ArrowUpRight, BookmarkSimple, Bus, Car, Clock, Suitcase, Minus, Plus, Star, Train, Warning, X } from '../../ui/hugeicons';
import { MONTH_NAMES, totalNights } from '../../../utils/studioDraft';
import { formatDate } from '../../../utils/formatters';
import { cn } from '../../../utils/cn';
import type { Trip, User } from '../../../types';
import { dataService } from '../../../services/dataService';
import { planPlaces, planToInterchange, studioExternalId, type KnownPlace } from '../../../utils/studioTrip';
import type { TripImportResult } from '../trips/TripImportSheet';

const StudioMap = lazy(() => import('./StudioMap'));
// The importer (zod checks) loads when a trip is first made.
const TripImportSheet = lazy(() => import('../trips/TripImportSheet'));

/**
 * Trip Studio planner (docs/TRIP_STUDIO.md, phase 2): the draft's brief (dates, pace, needs), the twelve months and
 * date windows to choose from, then a day-by-day plan with the reason for every choice. The plan comes from the shared
 * engine (backend_files/tripStudio/planCore.mjs) on the installed pack only. Travel times are straight-line estimates
 * and say so; nothing is booked.
 */

const CARD = 'rounded-rp-card bg-rp-surface rp-shadow-rest';
const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted';
const FIELD = 'min-h-11 rounded-full bg-rp-inset/60 px-3 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted';
const PACE_HINT: Record<Pace, string> = { relaxed: 'about 5 h a day', balanced: 'about 7 h a day', intensive: 'about 9 h a day' };

const sessionUser = (): User | null => {
    try { return JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null'); } catch { return null; }
};
const isoOf = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

const TRAVEL_LABEL = { rail: 'By train', road: 'By car' } as const;

export const StudioPlanner: React.FC<{
    draft: StudioDraft;
    onChange: (draft: StudioDraft) => void;
    onBack: () => void;
    onOpenPlace: (placeId: string) => void;
    /** Opens a trip's page (after making it from the plan). */
    onOpenTrip?: (tripId: string) => void;
    packTitle?: string;
    /** The pack's ways of travel between stays (a country without trains offers only the car). */
    travelModes?: ('rail' | 'road')[];
}> = ({ draft, onChange, onBack, onOpenPlace, onOpenTrip, packTitle, travelModes }) => {
    const brief = draft.brief || {};
    const rules = useLeaveRules();
    const [result, setResult] = useState<PlanResponse | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState(false);
    const nights = brief.nights ?? (totalNights(draft) || 7);
    const [windowMonth, setWindowMonth] = useState<number | null>(() => (brief.start ? Number(brief.start.slice(5, 7)) : brief.month ?? null));
    const year = brief.start ? Number(brief.start.slice(0, 4)) : brief.year ?? new Date().getFullYear() + (brief.month && brief.month < new Date().getMonth() + 1 ? 1 : 0);

    // The member's own days off: public holidays of the calendars they follow, and the working week.
    const leave = useMemo(() => {
        const me = sessionUser();
        if (!me || !rules.ready) return { freeDates: [] as string[], weekend: [0, 6] };
        const ctx = rules.contextFor(me);
        return { freeDates: [...ctx.offDays].sort(), weekend: [0, 1, 2, 3, 4, 5, 6].filter(d => !ctx.workingDays.includes(d)) };
    }, [rules]);

    const setBrief = (b: StudioBrief) => onChange({ ...draft, brief: b });
    const requestKey = JSON.stringify([draft.packId, brief, draft.destinations, draft.items.map(i => [i.placeId, i.state]), draft.pins || [], draft.transferTimes || [], windowMonth, year, nights, leave.freeDates.length]);

    // Routed legs come from the server's route store; while some are still being looked up, ask again a few times.
    const [poll, setPoll] = useState(0);
    useEffect(() => { setPoll(0); }, [requestKey]);
    useEffect(() => {
        if (!result?.routesPending || poll >= 8) return;
        const t = setTimeout(() => setPoll(p => p + 1), 2500 + poll * 1000);
        return () => clearTimeout(t);
    }, [result, poll]);

    useEffect(() => {
        let live = true;
        const t = setTimeout(() => {
            setBusy(true);
            const wm = windowMonth;
            studio.plan({
                packId: draft.packId, brief, destinations: draft.destinations.map(d => ({ id: d.id, nights: d.nights })),
                items: draft.items.map(i => ({ placeId: i.placeId, state: i.state, name: i.name })), pins: draft.pins || [], transferTimes: draft.transferTimes || [], year,
                ...(wm ? { windows: { from: isoOf(year, wm, 1), to: isoOf(year, wm, lastDay(year, wm)), nights, freeDates: leave.freeDates, limit: 4 } } : {}),
            }).then(r => { if (live) { setResult(r); setError(''); } })
                .catch(e => { if (live) setError(errorMessage(e, 'Could not plan this draft.')); })
                .finally(() => { if (live) setBusy(false); });
        }, poll ? 0 : 250);
        return () => { live = false; clearTimeout(t); };
    }, [requestKey, poll]); // eslint-disable-line react-hooks/exhaustive-deps

    const plan = result?.plan;

    // Phase 3: the plan becomes a trip through the itinerary import (preview, merge into the same trip next time, undo).
    const [making, setMaking] = useState<{ text: string; trips: Trip[]; places: KnownPlace[] } | null>(null);
    const [trips, setTrips] = useState<Trip[] | null>(null);
    useEffect(() => { dataService.getTrips().then(t => setTrips(t || [])).catch(() => setTrips([])); }, []);
    const madeTrip = useMemo(() => (trips || []).find(t => t.plan?.source?.externalId === studioExternalId(draft.id) && !t.archived) || null, [trips, draft.id]);
    const makeTrip = async () => {
        if (!plan?.ok) return;
        const list = await dataService.getTrips().catch(() => trips || []);
        const doc = planToInterchange(draft, plan, { id: draft.packId, title: packTitle, version: result?.pack?.version ?? draft.packVersion ?? null }, new Date().toISOString());
        setMaking({ text: JSON.stringify(doc), trips: list || [], places: planPlaces(plan) });
    };
    const made = (r: TripImportResult) => {
        setTrips(list => [r.trip, ...(list || []).filter(t => t.id !== r.trip.id)]);
        if (draft.tripId !== r.trip.id) onChange({ ...draft, tripId: r.trip.id });
    };
    const pin = (placeId: string, date: string | null) => {
        const rest = (draft.pins || []).filter(p => p.placeId !== placeId);
        onChange({ ...draft, pins: date ? [...rest, { placeId, date }] : rest });
    };
    const pinned = new Set((draft.pins || []).map(p => p.placeId));
    const ownTime = (from: string, to: string) => (draft.transferTimes || []).find(t => (t.from === from && t.to === to) || (t.from === to && t.to === from));
    const setOwnTime = (from: string, to: string, hours: number | null) => {
        const rest = (draft.transferTimes || []).filter(t => !((t.from === from && t.to === to) || (t.from === to && t.to === from)));
        onChange({ ...draft, transferTimes: hours == null ? rest : [...rest, { from, to, hours }] });
    };
    const chooseWindow = (w: DateWindow) => setBrief({ ...brief, start: w.start, end: undefined, nights: w.nights, month: Number(w.start.slice(5, 7)), year: Number(w.start.slice(0, 4)) });

    // Public holidays in the destination's country on each plan day (Nager.Date; sites may close or be busy).
    const [holidays, setHolidays] = useState<Map<string, string>>(new Map());
    const holidayKey = plan?.ok ? [...new Set(plan.stays.flatMap(s => (s.countryCode ? [`${s.countryCode}:${s.from.slice(0, 4)}`, `${s.countryCode}:${s.to.slice(0, 4)}`] : [])))].sort().join(',') : '';
    useEffect(() => {
        if (!holidayKey) { setHolidays(new Map()); return; }
        let live = true;
        Promise.all(holidayKey.split(',').map(async k => {
            const [cc, y] = k.split(':');
            try { return (await fetchHolidays(cc, Number(y))).holidays.filter(h => !h.regional).map(h => [`${cc}:${h.date}`, h.name] as const); } catch { return []; }
        })).then(list => { if (live) setHolidays(new Map(list.flat())); });
        return () => { live = false; };
    }, [holidayKey]);
    const holidayOn = (date: string) => {
        const stay = plan?.ok ? plan.stays.find(s => date >= s.from && date < s.to) || plan.stays[plan.stays.length - 1] : null;
        return stay?.countryCode ? holidays.get(`${stay.countryCode}:${date}`) ?? null : null;
    };

    // Public transport between stays (Transitous), for the day of the move when it is near, else a weekday soon:
    // timetables are published only a few weeks or months ahead.
    const [transit, setTransit] = useState<Map<string, StudioTransitLeg & { typical: boolean }>>(new Map());
    const transitLegs = useMemo(() => {
        if (!plan?.ok || studio.isLocal()) return [];
        const soon = new Date(Date.now() + 60 * 86400000).toISOString().slice(0, 10);
        return plan.transfers.map(t => {
            const a = plan.stays.find(s => s.destinationId === t.from);
            const b = plan.stays.find(s => s.destinationId === t.to);
            if (a?.lat == null || a.lon == null || b?.lat == null || b.lon == null) return null;
            const typical = t.date > soon;
            return { id: `${t.from}>${t.to}`, from: { lat: a.lat, lon: a.lon }, to: { lat: b.lat, lon: b.lon }, date: typical ? nextWeekday(14) : t.date, typical };
        }).filter((x): x is NonNullable<typeof x> => x !== null);
    }, [plan]);
    const transitKey = JSON.stringify(transitLegs);
    useEffect(() => {
        if (!transitLegs.length) { setTransit(new Map()); return; }
        let live = true;
        studio.transit(transitLegs.map(({ typical: _t, ...l }) => l))
            .then(r => { if (live && r) setTransit(new Map(r.legs.map(l => [l.id, { ...l, typical: !!transitLegs.find(x => x.id === l.id)?.typical }]))); })
            .catch(() => undefined);
        return () => { live = false; };
    }, [transitKey]); // eslint-disable-line react-hooks/exhaustive-deps

    // Live events during stay dates via optional Ticketmaster Discovery key (Phase 5).
    const [liveEvents, setLiveEvents] = useState<{ events: Array<StudioLiveEvent & { stayName: string }>; credit: StudioSourceCredit | null }>({ events: [], credit: null });
    const eventSpecs = useMemo(() => {
        if (!plan?.ok || studio.isLocal()) return [];
        return plan.stays
            .filter(s => s.lat != null && s.lon != null && /^\d{4}-\d{2}-\d{2}$/.test(s.from) && /^\d{4}-\d{2}-\d{2}$/.test(s.to) && s.to >= s.from)
            .slice(0, 4)
            .map(s => {
                const capEnd = new Date(Date.parse(`${s.from}T00:00:00Z`) + 45 * 86400000).toISOString().slice(0, 10);
                return { id: s.destinationId, name: s.name, lat: s.lat!, lon: s.lon!, start: s.from, end: s.to > capEnd ? capEnd : s.to };
            });
    }, [plan]);
    const eventKey = JSON.stringify(eventSpecs);
    useEffect(() => {
        if (!eventSpecs.length) { setLiveEvents({ events: [], credit: null }); return; }
        let live = true;
        (async () => {
            const collected: Array<StudioLiveEvent & { stayName: string }> = [];
            let credit: StudioSourceCredit | null = null;
            for (const s of eventSpecs) {
                const r = await studio.events({ lat: s.lat, lon: s.lon, start: s.start, end: s.end }).catch(() => null);
                if (!live || !r || !r.configured) break;
                if (r.source) credit = r.source;
                for (const ev of r.events) collected.push({ ...ev, stayName: s.name });
            }
            if (!live) return;
            collected.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : (a.name < b.name ? -1 : 1)));
            setLiveEvents({ events: collected.slice(0, 12), credit });
        })();
        return () => { live = false; };
    }, [eventKey]); // eslint-disable-line react-hooks/exhaustive-deps

    const ranked = useMemo(() => {
        const months = result?.months || [];
        const order = [...months].sort((a, b) => b.score - a.score || a.month - b.month).map(m => m.month);
        return new Map(order.map((m, i) => [m, i]));
    }, [result]);

    const mapPoints = useMemo(() => {
        if (!plan?.ok) return { points: [], links: [] };
        const points = [
            ...plan.stays.filter(s => s.lat != null && s.lon != null).map(s => ({ id: s.destinationId, name: s.name, lat: s.lat!, lon: s.lon!, tone: 'draft' as const, weight: Math.min(30, s.nights * 4) })),
            ...plan.stays.flatMap(s => s.dayTrips).filter(t => t.lat != null && t.lon != null).map(t => ({ id: t.destinationId, name: t.name, lat: t.lat!, lon: t.lon!, tone: 'saved' as const, weight: 2 })),
        ];
        const links = [
            ...plan.transfers.map(t => ({ from: t.from, to: t.to })),
            ...plan.stays.flatMap(s => s.dayTrips.map(t => ({ from: s.destinationId, to: t.destinationId }))),
        ];
        return { points, links };
    }, [plan]);

    const childAges = (brief.travellers?.childAges || []).join(', ');
    const modes: ('rail' | 'road')[] = travelModes?.length ? travelModes : ['rail', 'road'];
    const wanted = brief.travel === 'road' ? 'road' : 'rail';
    const travel = modes.includes(wanted) ? wanted : modes[0];

    return (
        <div className="flex flex-col gap-5">
            <div className="flex flex-wrap items-center gap-2">
                <button type="button" onClick={onBack} className={cn(PILL, 'bg-rp-surface text-rp-ink rp-shadow-soft')}><ArrowLeft size={16} aria-hidden />Explore</button>
                <h2 className="min-w-0 flex-1 truncate text-xl font-semibold text-rp-ink">Plan the days</h2>
                <span className="text-xs text-rp-muted" aria-live="polite">{busy ? 'Planning…' : ''}</span>
            </div>

            {/* The brief */}
            <section aria-label="Trip brief" className={cn(CARD, 'flex flex-col gap-4 p-4')}>
                <div className="flex flex-wrap items-end gap-3">
                    <div className="flex flex-col gap-1 text-xs text-rp-muted">
                        <label htmlFor="plan-start">Start</label>
                        <RpDatePicker id="plan-start" label="Start" value={brief.start} clearable placeholder="Choose a day"
                            onChange={iso => setBrief({ ...brief, start: iso || undefined, end: undefined, ...(iso ? { month: Number(iso.slice(5, 7)), year: Number(iso.slice(0, 4)) } : {}) })} />
                    </div>
                    <div className="flex flex-col gap-1 text-xs text-rp-muted">
                        <span id="plan-nights">Nights</span>
                        <div className="flex items-center gap-1 rounded-full bg-rp-inset/60" role="group" aria-labelledby="plan-nights">
                            <button type="button" aria-label="One night fewer" disabled={nights <= 1} onClick={() => setBrief({ ...brief, nights: nights - 1, end: undefined })} className="flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-line disabled:opacity-40"><Minus size={14} /></button>
                            <span className="rp-tabular w-8 text-center text-sm text-rp-ink">{nights}</span>
                            <button type="button" aria-label="One more night" disabled={nights >= 60} onClick={() => setBrief({ ...brief, nights: nights + 1, end: undefined })} className="flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-line disabled:opacity-40"><Plus size={14} /></button>
                        </div>
                    </div>
                    {brief.start ? <p className="pb-3 text-sm text-rp-muted">{formatDate(brief.start, 'weekday-short')} to {formatDate(new Date(Date.parse(`${brief.start}T00:00:00Z`) + nights * 86400000).toISOString().slice(0, 10), 'weekday-short')}</p> : null}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="w-full text-xs text-rp-muted sm:w-auto">Pace</span>
                    {(['relaxed', 'balanced', 'intensive'] as Pace[]).map(p => (
                        <RpChip key={p} selected={(brief.pace || 'balanced') === p} onClick={() => setBrief({ ...brief, pace: p })} className="shrink-0 whitespace-nowrap">
                            {p[0].toUpperCase() + p.slice(1)} <span className="text-xs font-normal">{PACE_HINT[p]}</span>
                        </RpChip>
                    ))}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="w-full text-xs text-rp-muted sm:w-auto">Order of stays</span>
                    <RpChip selected={brief.route !== 'draft'} onClick={() => setBrief({ ...brief, route: 'nearest' })} className="shrink-0 whitespace-nowrap">Shortest route</RpChip>
                    <RpChip selected={brief.route === 'draft'} onClick={() => setBrief({ ...brief, route: 'draft' })} className="shrink-0 whitespace-nowrap">Keep my order</RpChip>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="w-full text-xs text-rp-muted sm:w-auto">Between stays</span>
                    {modes.length > 1 ? modes.map(m => (
                        <RpChip key={m} selected={travel === m} onClick={() => setBrief({ ...brief, travel: m })} className="shrink-0 whitespace-nowrap">{TRAVEL_LABEL[m]}</RpChip>
                    )) : <span className="text-sm text-rp-ink">{TRAVEL_LABEL[travel]}<span className="text-rp-muted"> (the only way this pack plans)</span></span>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <span className="w-full text-xs text-rp-muted sm:w-auto">Travelling with</span>
                    <RpChip selected={!!brief.needs?.stroller} onClick={() => setBrief({ ...brief, needs: { ...brief.needs, stroller: !brief.needs?.stroller } })} className="shrink-0 whitespace-nowrap">A stroller</RpChip>
                    <RpChip selected={!!brief.needs?.wheelchair} onClick={() => setBrief({ ...brief, needs: { ...brief.needs, wheelchair: !brief.needs?.wheelchair } })} className="shrink-0 whitespace-nowrap">A wheelchair</RpChip>
                    <label className="flex items-center gap-2 text-xs text-rp-muted">
                        Children's ages
                        <input inputMode="numeric" placeholder="e.g. 4, 9" defaultValue={childAges} key={childAges}
                            onBlur={e => setBrief({ ...brief, travellers: { childAges: e.target.value.split(/[ ,;]+/).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n < 18).slice(0, 20) } })}
                            className={cn(FIELD, 'w-28')} />
                    </label>
                </div>
            </section>

            {/* Months and date windows */}
            {result ? (
                <section aria-label="When to go" className={cn(CARD, 'flex flex-col gap-3 p-4')}>
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                        <h3 className="text-base font-semibold text-rp-ink">When to go in {result.year}</h3>
                        <p className="text-xs text-rp-muted">Ranked by your seasonal picks, then weather (highs of 15 to 27 °C, under 150 mm of rain is "comfortable")</p>
                    </div>
                    <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-6 lg:grid-cols-12">
                        {result.months.map(m => {
                            const rank = ranked.get(m.month) ?? 11;
                            return (
                                <button key={m.month} type="button" aria-pressed={windowMonth === m.month} onClick={() => setWindowMonth(windowMonth === m.month ? null : m.month)}
                                    title={m.reason}
                                    className={cn('flex min-h-14 flex-col items-center justify-center rounded-rp-inset px-1 text-xs outline-none focus-visible:ring-2 focus-visible:ring-rp-muted',
                                        rank < 3 ? 'bg-rp-green/25 text-rp-ink' : rank < 6 ? 'bg-rp-green/10 text-rp-ink' : 'bg-rp-inset/60 text-rp-muted',
                                        windowMonth === m.month && 'ring-2 ring-rp-ink')}>
                                    <span className="font-medium">{MONTH_NAMES[m.month - 1].slice(0, 3)}</span>
                                    <span className="rp-tabular">{m.seasonal.in.length ? `${m.seasonal.in.length} in season` : '—'}</span>
                                </button>
                            );
                        })}
                    </div>
                    {windowMonth ? (
                        <div className="flex flex-col gap-2">
                            <p className="text-sm text-rp-muted">{MONTH_NAMES[windowMonth - 1]}: {result.months[windowMonth - 1]?.reason}.</p>
                            {result.windows?.length ? (
                                <ul className="flex flex-col gap-1.5">
                                    {result.windows.map(w => (
                                        <li key={w.start} className="flex flex-wrap items-center gap-2 rounded-rp-inset bg-rp-inset/60 p-2 pl-3">
                                            <div className="min-w-0 flex-1">
                                                <p className="text-sm font-medium text-rp-ink">{formatDate(w.start, 'weekday-short')} to {formatDate(w.end, 'weekday-short')}</p>
                                                <p className="text-xs text-rp-muted">{w.reason}{w.inSeason.length ? `: ${w.inSeason.slice(0, 3).join(', ')}${w.inSeason.length > 3 ? '…' : ''}` : ''}</p>
                                            </div>
                                            <button type="button" onClick={() => chooseWindow(w)} aria-pressed={brief.start === w.start} aria-label={`${brief.start === w.start ? 'Chosen' : 'Use'} ${formatDate(w.start, 'weekday-short')} to ${formatDate(w.end, 'weekday-short')}`} className={cn(PILL, brief.start === w.start ? 'bg-rp-green text-rp-on-ink' : 'bg-rp-ink text-rp-on-ink')}>{brief.start === w.start ? 'Chosen' : 'Use these dates'}</button>
                                        </li>
                                    ))}
                                </ul>
                            ) : null}
                            <p className="text-xs text-rp-muted">Leave days count your working days that are not public holidays in the calendars you follow.</p>
                        </div>
                    ) : null}
                </section>
            ) : null}

            {error ? <div className={cn(CARD, 'p-4 text-sm text-rp-rust')}>{error}</div> : null}
            {plan && !plan.ok ? <div className={cn(CARD, 'p-4 text-sm text-rp-muted')}>{plan.message}</div> : null}

            {plan?.ok ? (
                <>
                    <section aria-label="Plan summary" className={cn(CARD, 'flex flex-col gap-3 p-4')}>
                        <div className="flex flex-wrap items-center gap-2">
                            <button type="button" onClick={() => void makeTrip()} className={cn(PILL, 'bg-rp-ink text-rp-on-ink')}>
                                <Suitcase size={16} aria-hidden />{madeTrip ? 'Update the trip' : 'Make a trip'}
                            </button>
                            {madeTrip && onOpenTrip ? <button type="button" onClick={() => onOpenTrip(madeTrip.id)} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Open {madeTrip.name}<ArrowUpRight size={14} aria-hidden /></button> : null}
                            <p className="text-xs text-rp-muted">{madeTrip ? 'Shows what changes before anything is saved, and keeps what you added to the trip.' : 'A normal trip with the stays, days, places and legs; nothing is booked. You see it before it is saved.'}</p>
                        </div>
                        <p className="rp-tabular text-sm text-rp-ink">
                            {plan.summary.nights} nights · {plan.summary.stays} {plan.summary.stays === 1 ? 'stay' : 'stays'}{plan.summary.dayTrips ? ` · ${plan.summary.dayTrips} day ${plan.summary.dayTrips === 1 ? 'trip' : 'trips'}` : ''} · {plan.summary.placed} places · {plan.summary.mustPlaced} of {plan.summary.mustTotal} Must do · about {hoursText(plan.summary.travelHours)} between stays
                        </p>
                        {result?.alternatives ? (
                            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                                {result.alternatives.map(a => (
                                    <button key={a.pace} type="button" aria-pressed={plan.pace === a.pace} onClick={() => setBrief({ ...brief, pace: a.pace })}
                                        className={cn('flex min-h-11 flex-col items-start rounded-rp-inset p-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-rp-muted', plan.pace === a.pace ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset/60 text-rp-ink hover:bg-rp-inset')}>
                                        <span className="text-sm font-medium">{a.label}</span>
                                        <span className="rp-tabular text-xs opacity-80">{a.summary ? `${a.summary.placed} places, ${a.summary.leftOut} left out, ${hoursText(a.summary.freeHours)} free` : 'cannot plan'}</span>
                                    </button>
                                ))}
                            </div>
                        ) : null}
                        {plan.warnings.length ? (
                            <ul className="flex flex-col gap-1">
                                {plan.warnings.map(w => (
                                    <li key={w.message} className="flex items-start gap-2 text-sm text-rp-ink">
                                        <Warning size={16} className={cn('mt-0.5 shrink-0', w.kind === 'left-out' || w.kind === 'pin' ? 'text-rp-rust' : 'text-rp-ochre')} aria-hidden />
                                        <span>{w.message}</span>
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                    </section>

                    <section aria-label="Stays" className={cn(CARD, 'flex flex-col gap-3 p-4')}>
                        <h3 className="text-base font-semibold text-rp-ink">Stays</h3>
                        <ol className="flex flex-col gap-2">
                            {plan.stays.map((s, i) => (
                                <li key={s.destinationId} className="flex flex-col gap-0.5">
                                    {i > 0 && plan.transfers[i - 1] ? (
                                        <>
                                            <LegLine leg={plan.transfers[i - 1]} label={`${plan.stays[i - 1].name} to ${s.name}`} road={plan.travel === 'road'} own={ownTime(plan.transfers[i - 1].from, plan.transfers[i - 1].to)?.hours ?? null}
                                                onOwn={h => setOwnTime(plan.transfers[i - 1].from, plan.transfers[i - 1].to, h)} />
                                            <TransitLine leg={transit.get(`${plan.transfers[i - 1].from}>${plan.transfers[i - 1].to}`)} />
                                        </>
                                    ) : null}
                                    <p className="text-sm font-medium text-rp-ink">{s.name} <span className="font-normal text-rp-muted">· {formatDate(s.from, 'weekday-short')} to {formatDate(s.to, 'weekday-short')} · {s.reason}</span></p>
                                    {s.dayTrips.map(t => {
                                        const day = plan.days.find(d => d.dayTrip?.destinationId === t.destinationId)?.dayTrip;
                                        return (
                                            <div key={t.destinationId} className="flex flex-col pl-3">
                                                <p className="text-xs text-rp-muted">{t.name}: {t.reason}</p>
                                                {day ? <LegLine leg={{ km: day.km, hours: day.hours / 2, basis: day.basis, note: day.note || '' }} label={`${s.name} to ${t.name}`} each road={plan.travel === 'road'} own={ownTime(s.destinationId, t.destinationId)?.hours ?? null}
                                                    onOwn={h => setOwnTime(s.destinationId, t.destinationId, h)} /> : null}
                                            </div>
                                        );
                                    })}
                                </li>
                            ))}
                        </ol>
                        {result?.routesPending ? <p className="text-xs text-rp-muted" aria-live="polite">Looking up {result.routesPending === 1 ? 'one route' : `${result.routesPending} routes`}…</p> : null}
                        {mapPoints.points.length > 1 ? (
                            <Suspense fallback={<div className="h-[260px] rounded-rp-inset bg-rp-inset/60" />}>
                                <StudioMap points={mapPoints.points} links={mapPoints.links} onSelect={() => undefined} label="Map of the stays and day trips" className="h-[260px] sm:h-[340px]" />
                            </Suspense>
                        ) : null}
                    </section>

                    <section aria-label="Day by day" className="flex flex-col gap-3">
                        <h3 className="px-1 text-base font-semibold text-rp-ink">Day by day</h3>
                        {holidays.size ? <p className="px-1 text-2xs text-rp-muted">Public holidays from Nager.Date.</p> : null}
                        {plan.days.map((d, i) => (
                            <DayCard key={d.date} day={d} index={i} baseName={plan.stays.find(s => s.destinationId === d.base)?.name || d.base} dates={plan.days.map(x => x.date)}
                                pinned={pinned} onPin={pin} onOpenPlace={onOpenPlace} holiday={holidayOn(d.date)} />
                        ))}
                    </section>

                    {liveEvents.events.length ? (
                        <section aria-label="Live events during your dates" className={cn(CARD, 'flex flex-col gap-2 p-4')}>
                            <h3 className="text-base font-semibold text-rp-ink">Live events during your dates</h3>
                            <ul className="flex flex-col divide-y divide-rp-line/60">
                                {liveEvents.events.map(ev => (
                                    <li key={`${ev.id}-${ev.date}`} className="flex items-start justify-between gap-3 py-2 first:pt-0 last:pb-0 text-sm">
                                        <div className="min-w-0">
                                            <p className="font-medium text-rp-ink">{ev.name}</p>
                                            <p className="text-xs text-rp-muted">
                                                {formatDate(ev.date, 'weekday-short')}{ev.time ? ` · ${ev.time}` : ''} · {ev.stayName}{ev.venue ? ` · ${ev.venue}` : ''}{ev.category ? ` (${ev.category})` : ''}
                                            </p>
                                        </div>
                                        {ev.url ? (
                                            <a href={ev.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 shrink-0 items-center gap-1 text-xs text-rp-ink underline decoration-rp-line underline-offset-2 hover:decoration-rp-ink">
                                                Tickets <ArrowUpRight size={12} aria-hidden />
                                            </a>
                                        ) : null}
                                    </li>
                                ))}
                            </ul>
                            {liveEvents.credit ? <p className="text-2xs text-rp-muted">{liveEvents.credit.credit}</p> : null}
                        </section>
                    ) : null}

                    {plan.leftOut.length ? (
                        <section aria-label="Left out" className={cn(CARD, 'flex flex-col gap-2 p-4')}>
                            <h3 className="text-base font-semibold text-rp-ink">Left out</h3>
                            <ul className="flex flex-col gap-1">
                                {plan.leftOut.map(l => (
                                    <li key={l.placeId} className="flex items-start gap-2 text-sm">
                                        {l.state === 'must' ? <Star size={14} className="mt-1 shrink-0 text-rp-ochre" aria-label="Must do" /> : <BookmarkSimple size={14} className="mt-1 shrink-0 text-rp-ink" aria-label="Saved" />}
                                        <button type="button" onClick={() => onOpenPlace(l.placeId)} className="text-left text-rp-ink hover:underline">{l.name}</button>
                                        <span className="text-rp-muted">{l.reason}</span>
                                    </li>
                                ))}
                            </ul>
                        </section>
                    ) : null}

                    {making ? (
                        <Suspense fallback={null}>
                            <TripImportSheet open trips={making.trips} initialText={making.text} knownPlaces={making.places} onClose={() => setMaking(null)} onImported={made}
                                onOpenTrip={onOpenTrip ? (id) => { setMaking(null); onOpenTrip(id); } : undefined} />
                        </Suspense>
                    ) : null}

                    <p className="px-1 text-xs text-rp-muted">
                        Times between stays are your own, routed (track or road length, not a timetable) or straight-line estimates, as each line says; times between places are straight-line estimates. Opening days come from OpenStreetMap where it has them; check before you go. Durations are WanderGrid estimates. Nothing is booked.
                    </p>
                </>
            ) : null}
        </div>
    );
};

const BASIS_LABEL = { own: 'your time', routed: 'routed', estimate: 'straight-line estimate', unknown: 'assumed' } as const;

/** One leg between stays (or to a day trip): distance, time, where the time comes from, and the person's own time. */
const LegLine: React.FC<{
    leg: { km: number | null; hours: number; basis: keyof typeof BASIS_LABEL; note: string };
    /** The leg in words ("Tokyo to Kyoto"), so its buttons say which leg they change. */
    label: string; own: number | null; each?: boolean; road?: boolean; onOwn: (hours: number | null) => void;
}> = ({ leg, label, own, each, road, onOwn }) => {
    const [editing, setEditing] = useState(false);
    const inputId = useId();
    return (
        <div className="flex flex-wrap items-center gap-x-2 pb-1 text-xs text-rp-muted">
            {road ? <Car size={14} aria-hidden /> : <Train size={14} aria-hidden />}
            <span>{leg.km != null ? `${Math.round(leg.km)} km, ` : ''}about {hoursText(leg.hours)}{each ? ' each way' : ''} ({BASIS_LABEL[leg.basis] || 'estimate'})</span>
            {leg.basis !== 'own' && leg.note ? <span className="opacity-80">{leg.note}</span> : null}
            {editing ? (
                <form className="flex items-center gap-1" onSubmit={e => { e.preventDefault(); const v = Number((new FormData(e.currentTarget).get('h') as string || '').replace(',', '.')); onOwn(Number.isFinite(v) && v >= 0 && v <= 48 ? v : null); setEditing(false); }}>
                    <label className="sr-only" htmlFor={inputId}>Your time in hours, {label}</label>
                    <input id={inputId} name="h" inputMode="decimal" autoFocus defaultValue={own ?? ''} placeholder="hours" className="min-h-11 w-20 rounded-full bg-rp-inset/60 px-3 text-xs text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted" />
                    <button type="submit" className="min-h-11 rounded-full px-3 font-medium text-rp-ink hover:bg-rp-line">Save</button>
                </form>
            ) : (
                <button type="button" onClick={() => setEditing(true)} aria-label={`${own != null ? 'Change your time' : 'Set your time'}, ${label}`} className="min-h-11 rounded-full px-2 font-medium text-rp-ink hover:underline">{own != null ? 'Change your time' : 'Set your time'}</button>
            )}
            {own != null && !editing ? <button type="button" onClick={() => onOwn(null)} aria-label={`Use the estimate, ${label}`} className="min-h-11 rounded-full px-2 hover:underline">Use the estimate</button> : null}
        </div>
    );
};

const MODE_WORD: Record<string, string> = { HIGHSPEED_RAIL: 'high-speed train', LONG_DISTANCE: 'train', REGIONAL_RAIL: 'train', REGIONAL_FAST_RAIL: 'train', NIGHT_RAIL: 'night train', RAIL: 'train', SUBURBAN: 'train', SUBWAY: 'metro', TRAM: 'tram', BUS: 'bus', COACH: 'coach', FERRY: 'ferry', AIRPLANE: 'flight', FUNICULAR: 'funicular', AERIAL_LIFT: 'cable car' };

/** A weekday about `days` from today (the planner asks timetables for a typical day when the trip is far off). */
const nextWeekday = (days: number) => {
    const d = new Date(Date.now() + days * 86400000);
    while (d.getUTCDay() === 0 || d.getUTCDay() === 6) d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
};

/** What public transport timetables say about a leg between stays (Transitous), under the planner's own estimate. */
const TransitLine: React.FC<{ leg?: StudioTransitLeg & { typical: boolean } }> = ({ leg }) => {
    if (!leg || leg.status !== 'ok' || !leg.journey) return null;
    const j = leg.journey;
    const modes = [...new Set(j.modes.map(m => MODE_WORD[m] || m.toLowerCase().replace(/_/g, ' ')))].join(', ');
    return (
        <p className="flex flex-wrap items-center gap-x-1.5 pb-3 text-xs text-rp-muted">
            <Bus size={14} aria-hidden />
            <span>Public transport: {hoursText(j.minutes / 60)}{j.transfers ? `, ${j.transfers} ${j.transfers === 1 ? 'change' : 'changes'}` : ', direct'}{modes ? ` by ${modes}` : ''}{j.lines.length ? ` (${j.lines.join(', ')})` : ''}</span>
            <span className="opacity-80">{leg.typical ? 'on a weekday soon, from today\'s timetables' : 'on the day, from published timetables'} · <a href="https://transitous.org/sources/" target="_blank" rel="noopener noreferrer" className="underline decoration-rp-line underline-offset-2">Transitous</a></span>
        </p>
    );
};

const DayCard: React.FC<{
    day: PlanDay; index: number; baseName: string; dates: string[]; pinned: Set<string>;
    onPin: (placeId: string, date: string | null) => void; onOpenPlace: (id: string) => void; holiday?: string | null;
}> = ({ day, index, baseName, dates, pinned, onPin, onOpenPlace, holiday }) => {
    const load = day.capacity > 0 ? Math.min(1, (day.used + day.travel) / day.capacity) : 0;
    return (
        <article className={cn(CARD, 'flex flex-col gap-2 p-4')} aria-label={`Day ${index + 1}`}>
            <header className="flex flex-wrap items-baseline gap-x-2">
                <span className="text-xs font-medium text-rp-muted">Day {index + 1}</span>
                <h4 className="text-base font-semibold text-rp-ink">{formatDate(day.date, 'weekday-short')}</h4>
                <span className="text-sm text-rp-muted">{day.dayTrip ? `${baseName}, day trip to ${day.dayTrip.name}` : baseName}</span>
                <span className="rp-tabular ml-auto flex items-center gap-1 text-xs text-rp-muted"><Clock size={12} aria-hidden />{hoursText(day.used)} of {hoursText(day.capacity)} + {hoursText(day.travel)} getting around</span>
            </header>
            <div className="h-1.5 overflow-hidden rounded-full bg-rp-inset" aria-hidden>
                <div className={cn('h-full rounded-full', load > 0.95 ? 'bg-rp-rust' : 'bg-rp-green')} style={{ width: `${Math.round(load * 100)}%` }} />
            </div>
            {holiday ? <p className="flex items-center gap-1.5 text-xs font-medium text-rp-ink"><Warning size={14} className="text-rp-mustard" aria-hidden />Public holiday: {holiday}. Some sites may close or keep other hours; check before you go.</p> : null}
            {day.notes.length ? <p className="text-xs text-rp-muted">{day.notes.join(' · ')}</p> : null}
            {day.items.length === 0 ? <p className="text-sm text-rp-muted">Free time.</p> : (
                <ol className="flex flex-col gap-1.5">
                    {day.items.map(it => (
                        <li key={it.placeId} className="flex flex-wrap items-start gap-2 rounded-rp-inset bg-rp-inset/60 p-2 pl-3">
                            {it.state === 'must' ? <Star size={14} className="mt-1 shrink-0 text-rp-ochre" aria-label="Must do" /> : <BookmarkSimple size={14} className="mt-1 shrink-0 text-rp-ink" aria-label="Saved" />}
                            <div className="min-w-0 flex-1 basis-48">
                                <button type="button" onClick={() => onOpenPlace(it.placeId)} className="text-left text-sm font-medium text-rp-ink hover:underline">{it.name}</button>
                                <span className="rp-tabular ml-2 text-xs text-rp-muted">{hoursText(it.hours)}</span>
                                <p className="text-xs text-rp-muted">{it.why.filter(w => w !== 'Must do' && w !== 'Saved').join(' · ')}</p>
                            </div>
                            <label className="ml-auto flex items-center gap-1">
                                <span className="sr-only">Day for {it.name}</span>
                                <select value={pinned.has(it.placeId) ? day.date : ''} onChange={e => onPin(it.placeId, e.target.value || null)}
                                    className="min-h-11 max-w-[9.5rem] rounded-full bg-rp-surface px-3 text-xs text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted">
                                    <option value="">{pinned.has(it.placeId) ? 'Unpin' : 'Move to…'}</option>
                                    {dates.map((d, k) => <option key={d} value={d}>Day {k + 1}, {formatDate(d, 'weekday-short')}</option>)}
                                </select>
                                {pinned.has(it.placeId) ? <button type="button" aria-label={`Unpin ${it.name}`} onClick={() => onPin(it.placeId, null)} className="flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-line"><X size={14} /></button> : null}
                            </label>
                        </li>
                    ))}
                </ol>
            )}
        </article>
    );
};

export default StudioPlanner;
