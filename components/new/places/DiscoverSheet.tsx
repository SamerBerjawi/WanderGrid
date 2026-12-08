import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { DetourProfile, DiscoveryAreaInput, DiscoveryResponse, DiscoveryResult } from '../../../backend_files/discovery/discoveryCore.mjs';
import type { PlacesData } from '../../../hooks/usePlaces';
import type { Trip } from '../../../types';
import { dataService } from '../../../services/dataService';
import { discoverArea, discoveryAvailable } from '../../../services/discovery';
import { searchHits } from '../../../services/placeCapture';
import { errorMessage, toast } from '../../../services/toast';
import { BUFFERS, PROFILE_WORD, RADII, STATUS_WORD, addResultToTrip, detourText, radiusLabel, routedText, saveResult, sourcesText, tripDays } from '../../../utils/discovery';
import { formatDate } from '../../../utils/formatters';
import { todayISO } from '../../../utils/tripsModel';
import type { SearchHit } from '../../../utils/placeCapture';
import { RpChip, RpEmpty, RpSheet } from '../ui';
import { BookmarkSimple, CalendarCheck, Check, Globe, MagnifyingGlass, MapPin, NavigationArrow } from '../../ui/hugeicons';
import { CATEGORY_ICON, CATEGORY_LABEL } from './placeUi';
import { cn } from '../../../utils/cn';

/**
 * Discover nearby (WG-06, D-21; UI decision 365): places worth seeing around a point. Your places library and
 * installed Trip Studio packs answer at once; OpenStreetMap and Wikipedia only when asked. Each result lists the
 * sources that know it and why it ranks where it does; a tier is shown only when a pack's editors gave one.
 */

/** Where to look. From a saved place, `placeId` keeps that place itself out of the results. */
export interface DiscoverCenter { lat: number; lon: number; label: string; placeId?: string }
/**
 * WG-07 (D-22; UI decision 366): a map view, or a route ([lon, lat] points) with the profile its detours are routed
 * for (null: straight-line distance only, as for rail, sea and flights).
 */
export type DiscoverArea =
    | { kind: 'box'; s: number; n: number; w: number; e: number; label: string }
    | { kind: 'route'; line: Array<[number, number]>; label: string; profile: DetourProfile | null };

const CATS = ['sight', 'museum', 'nature', 'venue'] as const;
const TIER_LABEL: Record<string, string> = { iconic: 'Iconic', highlight: 'Highlight', 'hidden-gem': 'Hidden gem', standard: 'Listed' };
const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const metres = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);

const WherePicker: React.FC<{ onPick: (c: DiscoverCenter) => void }> = ({ onPick }) => {
    const [q, setQ] = useState('');
    const [hits, setHits] = useState<SearchHit[] | null>(null);
    const [busy, setBusy] = useState(false);
    const search = async () => {
        if (!q.trim()) return;
        setBusy(true);
        try { setHits(await searchHits(q.trim())); } catch { setHits([]); } finally { setBusy(false); }
    };
    const nearMe = () => {
        if (!navigator.geolocation) { toast.error('This browser cannot tell where you are.'); return; }
        navigator.geolocation.getCurrentPosition(
            pos => onPick({ lat: pos.coords.latitude, lon: pos.coords.longitude, label: 'where you are' }),
            () => toast.error('Your position is not available. Search for a place instead.'),
            { timeout: 10000, maximumAge: 300000 },
        );
    };
    return (
        <div className="flex flex-col gap-3">
            <form className="flex gap-2" onSubmit={e => { e.preventDefault(); void search(); }}>
                <label className="sr-only" htmlFor="discover-where">Around which place or town?</label>
                <input id="discover-where" value={q} onChange={e => setQ(e.target.value)} placeholder="A town, a hotel, a station…" autoComplete="off"
                    className="min-h-11 min-w-0 flex-1 rounded-full bg-rp-inset px-4 text-sm text-rp-ink outline-none placeholder:text-rp-muted focus-visible:ring-2 focus-visible:ring-rp-muted" />
                <button type="submit" disabled={busy || !q.trim()} className={cn(PILL, 'bg-rp-ink text-rp-on-ink')}><MagnifyingGlass size={16} aria-hidden /> Search</button>
            </form>
            <button type="button" onClick={nearMe} className={cn(PILL, 'self-start bg-rp-inset text-rp-ink hover:bg-rp-line')}><NavigationArrow size={16} aria-hidden /> Near me</button>
            {hits && !hits.length ? <p className="text-sm text-rp-muted">Nothing found. Try another name.</p> : null}
            {hits && hits.length ? (
                <ul className="flex flex-col gap-1" aria-label="Places found">
                    {hits.map((h, i) => (
                        <li key={`${h.name}-${i}`}>
                            <button type="button" onClick={() => onPick({ lat: h.lat, lon: h.lon, label: h.name })} className="flex min-h-11 w-full items-center gap-3 rounded-rp-inset px-3 text-left text-sm text-rp-ink hover:bg-rp-inset">
                                <MapPin size={16} className="shrink-0 text-rp-muted" aria-hidden />
                                <span className="min-w-0 flex-1 truncate">{h.name}{h.subtitle ? <span className="text-rp-muted"> · {h.subtitle}</span> : null}</span>
                            </button>
                        </li>
                    ))}
                </ul>
            ) : null}
        </div>
    );
};

const along = (m: number) => (m < 1000 ? 'at the start' : `${metres(m)} along`);

/** Pick a trip and a day, then add (saving the place first, so the trip item links to it). */
const AddToTrip: React.FC<{ r: DiscoveryResult; trips: Trip[]; busy: boolean; onAdd: (trip: Trip, date: string) => void; onCancel: () => void; defaults?: AddDefaults }> = ({ r, trips, busy, onAdd, onCancel, defaults }) => {
    const [tripId, setTripId] = useState((defaults?.tripId && trips.some(t => t.id === defaults.tripId) ? defaults.tripId : trips[0]?.id) || '');
    const trip = trips.find(t => t.id === tripId) || null;
    const days = trip ? tripDays(trip) : [];
    const [day, setDay] = useState('');
    useEffect(() => { setDay(defaults?.date !== undefined && tripId === defaults.tripId && (defaults.date === '' || days.includes(defaults.date)) ? defaults.date : days[0] || ''); }, [tripId]); // eslint-disable-line react-hooks/exhaustive-deps
    const field = 'min-h-11 w-full rounded-full bg-rp-surface px-4 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted';
    return (
        <form className="mt-2 flex flex-col gap-2" onSubmit={e => { e.preventDefault(); if (trip) onAdd(trip, day); }} aria-label={`Add ${r.name} to a trip`}>
            <label className="sr-only" htmlFor={`trip-${r.key}`}>Trip</label>
            <select id={`trip-${r.key}`} value={tripId} onChange={e => setTripId(e.target.value)} className={field}>
                {trips.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            {days.length ? (
                <>
                    <label className="sr-only" htmlFor={`day-${r.key}`}>Day</label>
                    <select id={`day-${r.key}`} value={day} onChange={e => setDay(e.target.value)} className={field}>
                        {days.map((d, i) => <option key={d} value={d}>{`Day ${i + 1} · ${formatDate(d, 'short')}`}</option>)}
                        <option value="">No day yet</option>
                    </select>
                </>
            ) : null}
            <div className="flex gap-2">
                <button type="submit" disabled={busy || !trip} className={cn(PILL, 'bg-rp-ink text-rp-on-ink')}>{busy ? 'Adding…' : 'Add as an idea'}</button>
                <button type="button" onClick={onCancel} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>Cancel</button>
            </div>
        </form>
    );
};

/** Where "add to a trip" starts: the trip and day the sheet was opened from (WG-08). */
export interface AddDefaults { tripId: string; date?: string }

const ResultRow: React.FC<{
    defaults?: AddDefaults;
    r: DiscoveryResult; kind: 'point' | 'box' | 'route'; profile: DetourProfile | null; kept: boolean; visited: boolean; saving: boolean; onSave: () => void;
    trips: Trip[]; adding: boolean; onAddOpen: () => void; onAddClose: () => void; addBusy: boolean; onAdd: (trip: Trip, date: string) => void;
}> = ({ r, kind, profile, kept, visited, saving, onSave, trips, adding, onAddOpen, onAddClose, addBusy, onAdd, defaults }) => {
    const Icon = r.category ? CATEGORY_ICON[r.category] : Globe;
    const reasons = r.why.filter(w => !/ (away|from the route|from the middle of the map)$/.test(w));
    const where = kind === 'route'
        ? `${metres(r.distanceM)} from the route${typeof r.alongM === 'number' ? `, ${along(r.alongM)}` : ''} (straight line)`
        : kind === 'box' ? `${metres(r.distanceM)} from the middle of the map` : metres(r.distanceM);
    const routedLine = kind === 'route' ? detourText(r, profile) : routedText(r, profile);
    return (
        <li className="flex flex-col rounded-rp-inset bg-rp-inset/60 px-3 py-3">
            <div className="flex items-start gap-3">
                <span className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-rp-surface text-rp-muted"><Icon size={18} aria-hidden /></span>
                <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-rp-ink">
                        {r.name}
                        {r.tier ? <span className="inline-flex h-6 items-center rounded-full bg-rp-mustard px-2.5 text-xs font-medium text-rp-on-mustard">{TIER_LABEL[r.tier]}</span> : null}
                        {visited ? <span className="inline-flex h-6 items-center rounded-full bg-rp-surface px-2.5 text-xs font-medium text-rp-muted">Visited</span> : null}
                    </p>
                    <p className="mt-0.5 text-xs text-rp-muted">{where} · {r.category ? CATEGORY_LABEL[r.category] : 'Article'} · {sourcesText(r)}</p>
                    {routedLine ? <p className="mt-0.5 text-xs font-medium text-rp-ink">{routedLine}</p> : null}
                    {r.facts.summary ? <p className="mt-1 text-sm text-rp-ink">{r.facts.summary}</p> : null}
                    {r.facts.hiddenGemReason ? <p className="mt-1 text-sm text-rp-ink">{r.facts.hiddenGemReason}</p> : null}
                    {typeof r.facts.minutes === 'number' ? <p className="mt-1 text-xs text-rp-muted">Typical visit about {r.facts.minutes < 60 ? `${r.facts.minutes} min` : `${Math.round(r.facts.minutes / 30) / 2} h`} (pack editors)</p> : null}
                    {reasons.length ? <p className="mt-1 text-xs text-rp-muted">{reasons.join(' · ')}</p> : null}
                    {r.facts.openingHours ? <p className="mt-1 text-xs text-rp-muted">Opening hours on OpenStreetMap: <span className="font-mono">{r.facts.openingHours}</span></p> : null}
                    <p className="mt-1 flex flex-wrap gap-x-3 text-xs">
                        {r.sources.filter(x => x.url).map(x => (
                            <a key={`${x.source}:${x.sourceId}`} href={x.url!} target="_blank" rel="noreferrer noopener" className="text-rp-muted underline decoration-rp-line underline-offset-2 hover:text-rp-ink">
                                {x.source === 'osm' ? 'OpenStreetMap' : 'Wikipedia'}
                            </a>
                        ))}
                    </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                    {kept ? (
                        <span className="inline-flex min-h-11 items-center gap-1.5 px-2 text-sm text-rp-muted"><Check size={16} aria-hidden /> Saved</span>
                    ) : (
                        <button type="button" onClick={onSave} disabled={saving} aria-label={`Save ${r.name}`} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>
                            <BookmarkSimple size={16} aria-hidden /> {saving ? 'Saving…' : 'Save'}
                        </button>
                    )}
                    {trips.length && !adding ? (
                        <button type="button" onClick={onAddOpen} aria-label={`Add ${r.name} to a trip`} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>
                            <CalendarCheck size={16} aria-hidden /> Trip
                        </button>
                    ) : null}
                </div>
            </div>
            {adding ? <AddToTrip r={r} trips={trips} busy={addBusy} onAdd={onAdd} onCancel={onAddClose} defaults={defaults} /> : null}
        </li>
    );
};

const POLL_MS = 3000;
const MAX_POLLS = 10;

export const DiscoverSheet: React.FC<{
    open: boolean; onClose: () => void; data: PlacesData; center: DiscoverCenter | null; area?: DiscoverArea | null;
    /** WG-08: the trip and day to offer first, and how to save the trip (the trip page saves through its own data layer). */
    addDefaults?: AddDefaults; onSaveTrip?: (next: Trip) => Promise<void>;
}> = ({ open, onClose, data, center: initial, area = null, addDefaults, onSaveTrip }) => {
    const [center, setCenter] = useState<DiscoverCenter | null>(initial);
    const [radius, setRadius] = useState<number>(1000);
    const [buffer, setBuffer] = useState<number>(2000);
    const [walk, setWalk] = useState(false);
    const [order, setOrder] = useState<'best' | 'route'>('best');
    const [notVisited, setNotVisited] = useState(false);
    const [cat, setCat] = useState<string | null>(null);
    const [live, setLive] = useState(false);
    const [answer, setAnswer] = useState<DiscoveryResponse | null>(null);
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [saving, setSaving] = useState<string | null>(null);
    const [savedKeys, setSavedKeys] = useState<Set<string>>(new Set());
    const [adding, setAdding] = useState<string | null>(null);
    const [addBusy, setAddBusy] = useState(false);
    const [poll, setPoll] = useState(0);
    const seq = useRef(0);
    const kind = area ? area.kind : 'point';

    useEffect(() => {
        if (open) { setCenter(initial); setAnswer(null); setLive(false); setError(''); setSavedKeys(new Set()); setAdding(null); setOrder('best'); }
    }, [open, initial, area]);

    const query = useMemo<DiscoveryAreaInput | null>(() => {
        if (area?.kind === 'box') return { kind: 'box', s: area.s, n: area.n, w: area.w, e: area.e };
        if (area?.kind === 'route') return { kind: 'route', line: area.line, bufferM: buffer, profile: area.profile };
        return center ? { kind: 'point', lat: center.lat, lon: center.lon, r: radius, profile: walk ? 'foot' : null } : null;
    }, [area, center, radius, buffer, walk]);

    useEffect(() => { setPoll(0); }, [query, cat, live]);

    useEffect(() => {
        if (!open || !query || !discoveryAvailable()) return;
        const n = ++seq.current;
        if (poll === 0) { setLoading(true); setError(''); }
        discoverArea({ area: query, cats: cat ? [cat] : [], live: live ? ['osm', 'wikipedia'] : [], lang: (navigator.language || 'en').slice(0, 2).toLowerCase() })
            .then(a => { if (n === seq.current) setAnswer(a); })
            .catch(e => { if (n === seq.current && poll === 0) setError(errorMessage(e, "Places couldn't be loaded.")); })
            .finally(() => { if (n === seq.current) setLoading(false); });
    }, [open, query, cat, live, poll]);

    // Routed answers come from a queue: ask again shortly while some are still being worked out.
    useEffect(() => {
        if (!open || !answer?.pending || poll >= MAX_POLLS) return;
        const t = window.setTimeout(() => setPoll(p => p + 1), POLL_MS);
        return () => window.clearTimeout(t);
    }, [open, answer, poll]);

    const keepResult = (r: DiscoveryResult) => saveResult(r, {
        match: c => data.match(c),
        create: p => data.create(p),
        keep: id => data.keep(id),
        isKept: id => data.savedByPlace.has(id),
    });

    const save = async (r: DiscoveryResult) => {
        setSaving(r.key);
        try {
            await keepResult(r);
            setSavedKeys(s => new Set(s).add(r.key));
            toast.success(`${r.name} saved to your places`);
        } catch (e) {
            toast.error(errorMessage(e, "That place couldn't be saved."));
        } finally { setSaving(null); }
    };

    const today = todayISO();
    const trips = useMemo(() => data.trips.filter(t => !t.endDate || t.endDate >= today || t.id === addDefaults?.tripId).sort((a, b) => (a.startDate || '').localeCompare(b.startDate || '')), [data.trips, today, addDefaults?.tripId]);

    const addToTrip = async (r: DiscoveryResult, trip: Trip, date: string) => {
        setAddBusy(true);
        try {
            const placeId = await keepResult(r);
            setSavedKeys(s => new Set(s).add(r.key));
            const { trip: next, duplicate } = addResultToTrip(trip, r, placeId, date);
            if (duplicate) { toast.info(`${r.name} is already on ${trip.name}`); setAdding(null); return; }
            if (onSaveTrip) await onSaveTrip(next);
            else { await dataService.updateTrip(next); void data.reload(); }
            setAdding(null);
            toast.success(`${r.name} added to ${trip.name}${date ? ` on ${formatDate(date, 'short')}` : ''} as an idea`);
        } catch (e) {
            toast.error(errorMessage(e, "It couldn't be added to the trip."));
        } finally { setAddBusy(false); }
    };

    const visitedIds = useMemo(() => new Set([...data.visitsByPlace].filter(([, v]) => v.some(x => x.outcome === 'visited')).map(([id]) => id)), [data.visitsByPlace]);
    const isVisited = (r: DiscoveryResult) => r.placeId !== null && visitedIds.has(r.placeId);
    let shown = answer ? answer.results.filter(r => !center?.placeId || r.placeId !== center.placeId) : [];
    if (notVisited) shown = shown.filter(r => !isVisited(r));
    if (kind === 'route' && order === 'route') shown = [...shown].sort((a, b) => (a.alongM ?? 0) - (b.alongM ?? 0));
    const failed = answer?.sources.filter(x => x.status !== 'ok' && x.status !== 'skipped') ?? [];
    const notAsked = live ? answer?.sources.filter(x => x.status === 'skipped' && x.reason) ?? [] : [];
    const credits = answer?.sources.filter(x => x.status === 'ok' && x.count > 0 && x.credit) ?? [];
    const profile: DetourProfile | null = kind === 'route' ? (area?.kind === 'route' ? area.profile : null) : kind === 'point' && walk ? 'foot' : null;
    const scope = kind === 'route' ? `within ${radiusLabel(buffer)} of the route` : kind === 'box' ? 'in this map view' : `within ${radiusLabel(radius)}`;
    const title = kind === 'route' ? 'Discover along the route' : kind === 'box' ? 'Discover in this map view' : 'Discover nearby';
    const subtitle = area ? area.label : center ? `Around ${center.label}` : 'Places worth seeing around a point.';

    return (
        <RpSheet open={open} onClose={onClose} title={title} subtitle={subtitle} width={520}>
            {!discoveryAvailable() ? (
                <RpEmpty title="Discover needs the server">Local mode has no packs or outside sources to ask.</RpEmpty>
            ) : !query ? (
                <WherePicker onPick={setCenter} />
            ) : (
                <div className="flex flex-col gap-3">
                    {kind === 'point' ? (
                        <div className="flex flex-wrap items-center gap-2">
                            <div role="group" aria-label="Distance" className="flex flex-wrap gap-2">
                                {RADII.map(m => <RpChip key={m} selected={radius === m} onClick={() => setRadius(m)}>{radiusLabel(m)}</RpChip>)}
                            </div>
                            <RpChip selected={walk} onClick={() => setWalk(w => !w)}>Walking times</RpChip>
                            {!initial ? <button type="button" onClick={() => { setCenter(null); setAnswer(null); }} className="ml-auto text-sm text-rp-muted underline underline-offset-2 hover:text-rp-ink">Change place</button> : null}
                        </div>
                    ) : null}
                    {kind === 'route' ? (
                        <div className="flex flex-col gap-2">
                            <div role="group" aria-label="Distance from the route" className="flex flex-wrap gap-2">
                                {BUFFERS.map(m => <RpChip key={m} selected={buffer === m} onClick={() => setBuffer(m)}>{radiusLabel(m)}</RpChip>)}
                            </div>
                            <div role="group" aria-label="Order" className="flex flex-wrap gap-2">
                                <RpChip selected={order === 'best'} onClick={() => setOrder('best')}>Best first</RpChip>
                                <RpChip selected={order === 'route'} onClick={() => setOrder('route')}>In route order</RpChip>
                            </div>
                            <p className="text-xs text-rp-muted">
                                {profile ? `Detours ${PROFILE_WORD[profile]} are routed for the first 8 places, from a point on the route before each place to one after it.` : 'Distances are straight lines: detours are routed only for road legs.'}
                            </p>
                        </div>
                    ) : null}
                    <div role="group" aria-label="Kind of place" className="-m-1 flex gap-2 overflow-x-auto p-1 [scrollbar-width:none] [&>*]:shrink-0 [&>*]:whitespace-nowrap">
                        <RpChip selected={cat === null} onClick={() => setCat(null)}>All</RpChip>
                        {CATS.map(c => <RpChip key={c} selected={cat === c} onClick={() => setCat(cat === c ? null : c)}>{CATEGORY_LABEL[c]}</RpChip>)}
                        <RpChip selected={notVisited} onClick={() => setNotVisited(v => !v)}>Not visited yet</RpChip>
                    </div>
                    {!live ? (
                        <div className="flex flex-col items-start gap-2 rounded-rp-inset bg-rp-inset/60 px-3 py-3">
                            <p className="text-sm text-rp-muted">Showing your places and Trip Studio packs. OpenStreetMap and Wikipedia are asked only when you press.</p>
                            <button type="button" onClick={() => setLive(true)} className={cn(PILL, 'bg-rp-ink text-rp-on-ink')}><Globe size={16} aria-hidden /> Also search OpenStreetMap and Wikipedia</button>
                        </div>
                    ) : null}
                    <div role="status" aria-live="polite" className="text-sm text-rp-muted">
                        {loading ? 'Looking…' : answer ? `${shown.length} ${shown.length === 1 ? 'place' : 'places'} ${scope}${live && kind === 'point' && answer.liveRadiusM < radius ? ` (outside sources within ${radiusLabel(answer.liveRadiusM)})` : ''}.` : ''}
                        {failed.length ? ` ${failed.map(x => `${x.name} ${STATUS_WORD[x.status]}`).join('; ')}: showing the rest.` : ''}
                    </div>
                    {notAsked.length ? <p className="text-xs text-rp-muted">{[...new Set(notAsked.map(x => x.reason))].join(' ')}</p> : null}
                    {error ? <p role="alert" className="text-sm text-rp-rust">{error}</p> : null}
                    {answer && !shown.length && !loading ? (
                        <p className="text-sm text-rp-muted">Nothing here yet. {kind === 'box' ? 'Move the map or zoom out' : 'Try a larger distance'}{live ? '' : ', or search OpenStreetMap and Wikipedia'}.</p>
                    ) : null}
                    {shown.length ? (
                        <ul className="flex flex-col gap-2" aria-label={kind === 'route' ? 'Places along the route' : kind === 'box' ? 'Places in this map view' : 'Places nearby'}>
                            {shown.map(r => (
                                <ResultRow key={r.key} r={r} kind={kind} profile={profile} saving={saving === r.key} onSave={() => void save(r)} visited={isVisited(r)}
                                    kept={savedKeys.has(r.key) || r.saved || (r.placeId !== null && data.savedByPlace.has(r.placeId))}
                                    trips={trips} adding={adding === r.key} onAddOpen={() => setAdding(r.key)} onAddClose={() => setAdding(null)}
                                    addBusy={addBusy} onAdd={(t, d) => void addToTrip(r, t, d)} defaults={addDefaults} />
                            ))}
                        </ul>
                    ) : null}
                    {credits.length ? (
                        <p className="text-xs text-rp-muted">
                            {credits.map((x, i) => (
                                <React.Fragment key={x.id}>{i ? ' ' : ''}{x.url ? <a href={x.url} target="_blank" rel="noreferrer noopener" className="underline underline-offset-2 hover:text-rp-ink">{x.credit}</a> : x.credit}</React.Fragment>
                            ))}
                        </p>
                    ) : null}
                </div>
            )}
        </RpSheet>
    );
};
