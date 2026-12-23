import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
    CategoryId, DestinationCard, StudioBrief, StudioDestinationDetail, StudioDraft, StudioItemState, StudioPackRow, PlaceCard, TrailDifficulty,
} from '../../types/tripStudio';
import { TRAIL_DIFFICULTIES } from '../../backend_files/tripStudio/packCore.mjs';
import { studio, StudioApiError } from '../../services/tripStudio';
import { errorMessage, toast } from '../../services/toast';
import { RpPageToolbar } from '../../components/new/PageToolbar';
import type { DockTool } from '../../components/kokonutui/tool-dock';
import { RpChip, RpEmpty, RpSheet, useIsMobile } from '../../components/new/ui';
import { MobileNavBar } from '../../components/new/mobile/MobileNavBar';
import {
    ArrowLeft, BookmarkSimple, CalendarBlank, Check, Compass, Copy, Database, List, MagnifyingGlass, MapPin, Moon, Path, Plus, Thermometer, Trash, X,
} from '../../components/ui/hugeicons';
// Discover nearby (WG-06): loaded when first opened.
const StudioDiscover = lazy(() => import('../../components/new/places/StudioDiscover'));
import { addCandidates } from '../../utils/collectionStudio';
import {
    CommonsImage, MonthPicker, PlaceTile, SeasonChip, TRAIL_DIFFICULTY_LABEL, Tag, categoryLabel, climateLine, seasonWord, imageCreditText,
} from '../../components/new/studio/StudioParts';
import { DraftPanel, type SaveState } from '../../components/new/studio/DraftPanel';
import { DestinationGuide } from '../../components/new/studio/DestinationGuide';
import {
    MONTH_NAMES, briefLabel, duplicateDraft, itemState, nearbyDestinations, newDraft, removeItem, setItemState, setNights, toggleDestination, totalNights, visitsByDestination, type StudioVisit,
} from '../../utils/studioDraft';
import { dataService } from '../../services/dataService';
import { formatDate } from '../../utils/formatters';
import { cn } from '../../utils/cn';
import { PATHS } from '../../utils/routes';

// The maps (MapLibre) load with their own chunk.
const StudioMap = lazy(() => import('../../components/new/studio/StudioMap'));
const PlaceSheet = lazy(() => import('../../components/new/studio/PlaceSheet'));
const StudioPacksSheet = lazy(() => import('../../components/new/studio/StudioPacksSheet'));
const StudioPlanner = lazy(() => import('../../components/new/studio/StudioPlanner'));
const AddFromCollectionSheet = lazy(() => import('../../components/new/studio/AddFromCollectionSheet'));

/**
 * Trip Studio (docs/TRIP_STUDIO.md, D-13), phase 1: explore the destinations and places of an installed pack for a
 * month, and keep what you like in a draft. Everything shown is from the pack's sources; nothing is booked, priced
 * or invented, and no AI is involved.
 */

const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted';
const CARD = 'rounded-rp-card bg-rp-surface rp-shadow-rest';
// Destinations hold at most a few dozen places: one page shows them all on the list and the map.
const PAGE = 60;
const CHIP = 'shrink-0 whitespace-nowrap';
const FILTER_CATS: CategoryId[] = ['culture-history', 'religious', 'nature', 'parks-gardens', 'beaches', 'wildlife', 'museums-art', 'food-markets', 'events-festivals', 'hiking-adventure', 'wellness', 'family', 'shopping', 'nightlife'];
const HIKING_NATURE_CATS: CategoryId[] = ['hiking-adventure', 'nature', 'beaches', 'wildlife'];

const sessionIsAdmin = () => {
    try { return JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.role === 'Admin'; } catch { return false; }
};
/** The next time a month comes round: this year if it has not passed, else next year. */
const nextYearFor = (month: number, now = new Date()) => (month >= now.getMonth() + 1 ? now.getFullYear() : now.getFullYear() + 1);
const newId = () => `studio-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`}`;

/** ?d=<destination>&place=<place> keep the open destination and place in the address. */
const readParam = (k: string) => new URLSearchParams(window.location.search).get(k);
const writeUrl = (draftId: string | null, params: Record<string, string | null>) => {
    const sp = new URLSearchParams(window.location.search);
    for (const [k, v] of Object.entries(params)) { if (v) sp.set(k, v); else sp.delete(k); }
    const path = draftId ? PATHS.studioDraft(draftId) : PATHS.studio;
    const rest = sp.toString();
    window.history.replaceState(window.history.state, '', `${path}${rest ? `?${rest}` : ''}`);
};

export const StudioNew: React.FC<{ draftId?: string; onOpenTrip?: (tripId: string) => void }> = ({ draftId: routeDraftId, onOpenTrip }) => {
    const mobile = useIsMobile();
    const isAdmin = useMemo(sessionIsAdmin, []);
    const [packs, setPacks] = useState<StudioPackRow[] | null>(null);
    const [loadError, setLoadError] = useState('');
    const [drafts, setDrafts] = useState<StudioDraft[]>([]);
    const [draft, setDraft] = useState<StudioDraft | null>(null);
    const [looseBrief, setLooseBrief] = useState<StudioBrief>({});
    const [dests, setDests] = useState<DestinationCard[] | null>(null);
    const [openDest, setOpenDest] = useState<string | null>(() => readParam('d'));
    const [placeId, setPlaceId] = useState<string | null>(() => readParam('place'));
    const [planning, setPlanning] = useState(() => readParam('view') === 'plan');
    const [packsOpen, setPacksOpen] = useState(false);
    const [draftsOpen, setDraftsOpen] = useState(false);
    const [trayOpen, setTrayOpen] = useState(false);
    const [fromCollectionOpen, setFromCollectionOpen] = useState(false);
    const [searchOpen, setSearchOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [saveState, setSaveState] = useState<SaveState>('idle');
    // The country (pack) being explored when no draft decides it; a draft always stays in its own pack.
    const [packChoice, setPackChoice] = useState<string | null>(null);

    const brief = draft?.brief ?? looseBrief;
    const readyPacks = useMemo(() => (packs || []).filter(p => p.installed), [packs]);
    const isReady = (id?: string | null) => Boolean(id && readyPacks.some(p => p.id === id));
    const activePackId = isReady(draft?.packId) ? draft!.packId : isReady(packChoice) ? packChoice : readyPacks[0]?.id ?? null;
    const activePack = readyPacks.find(p => p.id === activePackId) || null;

    // --- Loading ---

    const loadPacks = useCallback(async () => {
        try { setPacks(await studio.packs()); setLoadError(''); } catch (e) { setLoadError(errorMessage(e, 'Could not reach Trip Studio.')); setPacks([]); }
    }, []);
    useEffect(() => { void loadPacks(); }, [loadPacks]);

    useEffect(() => {
        let live = true;
        studio.drafts().then(list => {
            if (!live) return;
            setDrafts(list);
            const pick = (routeDraftId && list.find(d => d.id === routeDraftId)) || (!routeDraftId ? list[0] : undefined);
            if (pick) { setDraft(pick); writeUrl(pick.id, {}); } else if (routeDraftId) { toast.info('That draft is not here any more.'); writeUrl(null, {}); }
        }).catch(() => { /* drafts are optional to explore */ });
        return () => { live = false; };
    }, [routeDraftId]);

    const briefKey = `${brief.month ?? ''}-${brief.year ?? ''}-${brief.start ?? ''}`;
    useEffect(() => {
        if (!readyPacks.length) { setDests(readyPacks.length === 0 && packs ? [] : null); return; }
        let live = true;
        studio.destinations(brief, activePackId || undefined).then(r => { if (live) setDests(r.destinations); }).catch(e => { if (live) { setDests([]); setLoadError(errorMessage(e, 'Could not read destinations.')); } });
        return () => { live = false; };
    }, [readyPacks, briefKey, activePackId]); // eslint-disable-line react-hooks/exhaustive-deps

    const destNames = useMemo(() => new Map((dests || []).map(d => [d.id, d.name])), [dests]);

    // Where the member has already been (their Atlas cities), to mark repeat visits. Optional: none on failure.
    const [visited, setVisited] = useState<any[]>([]);
    useEffect(() => { dataService.getVisited().then(v => setVisited(Array.isArray(v) ? v : [])).catch(() => setVisited([])); }, []);
    const visits = useMemo(() => visitsByDestination(dests || [], visited), [dests, visited]);

    // --- Draft saving: every change is kept locally at once and sent after a short pause. ---

    const pending = useRef<StudioDraft | null>(null);
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const inflight = useRef(false);
    const flush = useCallback(async () => {
        if (inflight.current || !pending.current) return;
        const toSave = pending.current;
        pending.current = null;
        inflight.current = true;
        setSaveState('saving');
        try {
            const saved = toSave.version ? await studio.saveDraft(toSave) : await studio.createDraft(toSave);
            setDraft(cur => (cur && cur.id === saved.id ? { ...cur, version: saved.version, updatedAt: saved.updatedAt, ownerId: saved.ownerId } : cur));
            if (pending.current) pending.current = { ...(pending.current as StudioDraft), version: saved.version };
            setDrafts(list => [saved, ...list.filter(d => d.id !== saved.id)]);
            setSaveState('saved');
        } catch (e) {
            setSaveState('error');
            if (e instanceof StudioApiError && e.status === 409) {
                toast.error('This draft changed in another window. Showing the latest copy.');
                const list = await studio.drafts().catch(() => null);
                const latest = list?.find(d => d.id === toSave.id);
                if (list) setDrafts(list);
                if (latest) setDraft(latest);
            } else {
                toast.error(errorMessage(e, 'The draft did not save. Your changes are still here; try again.'));
                pending.current = pending.current || toSave;
            }
        } finally {
            inflight.current = false;
            if (pending.current) void flush();
        }
    }, []);
    useEffect(() => () => { if (timer.current) { clearTimeout(timer.current); void flush(); } }, [flush]);

    const change = useCallback((next: StudioDraft) => {
        setDraft(next);
        pending.current = { ...next, version: pending.current?.version ?? next.version };
        if (timer.current) clearTimeout(timer.current);
        timer.current = setTimeout(() => { timer.current = null; void flush(); }, 700);
    }, [flush]);

    /** The current draft, made on the first choice when there is none. */
    const ensureDraft = (): StudioDraft => {
        if (draft) return draft;
        const pack = activePack || readyPacks[0];
        const d = newDraft(newId(), pack?.id || 'unknown', pack?.installed?.version, looseBrief, `${pack?.manifest?.title || 'Trip'} idea`);
        writeUrl(d.id, {});
        return d;
    };

    const onState = (place: { id: string; name: string; destinationId: string }, s: StudioItemState) => change(setItemState(ensureDraft(), place, s));
    const onBrief = (b: StudioBrief) => { if (draft) change({ ...draft, brief: b }); else setLooseBrief(b); };

    const openDestination = (id: string | null) => { setOpenDest(id); setPlanning(false); writeUrl(draft?.id ?? null, { d: id, place: null, view: null }); window.scrollTo?.({ top: 0 }); };
    const openPlace = (id: string | null) => { setPlaceId(id); writeUrl(draft?.id ?? null, { place: id }); };
    const openPlanner = (on: boolean) => { setPlanning(on); setTrayOpen(false); writeUrl(draft?.id ?? null, { view: on ? 'plan' : null, d: null, place: null }); window.scrollTo?.({ top: 0 }); };

    const startNewDraft = () => {
        setDraft(null); setLooseBrief(brief); setSaveState('idle'); setDraftsOpen(false); setPlanning(false); writeUrl(null, { view: null });
        toast.info('Your next choice starts a new draft.');
    };
    /** Switches the country explored. A draft belongs to one pack, so another country starts a new draft. */
    const choosePack = (id: string) => {
        if (id === activePackId) return;
        setPackChoice(id);
        setOpenDest(null);
        setPlaceId(null);
        if (draft && draft.packId !== id) {
            setDraft(null); setLooseBrief(brief); setSaveState('idle'); setPlanning(false);
            writeUrl(null, { d: null, place: null, view: null });
            const title = readyPacks.find(p => p.id === id)?.manifest?.title;
            toast.info(title ? `Your next choice starts a new ${title} draft.` : 'Your next choice starts a new draft.');
        } else writeUrl(draft?.id ?? null, { d: null, place: null });
    };
    const pickDraft = (d: StudioDraft) => {
        const otherCountry = d.packId !== activePackId;
        setDraft(d); setDraftsOpen(false); setSaveState('idle');
        if (otherCountry) { setPackChoice(d.packId); setOpenDest(null); setPlaceId(null); }
        writeUrl(d.id, otherCountry ? { d: null, place: null } : {});
    };
    /** Saves a copy of a draft and opens it, to try another itinerary while the original stays as it is. */
    const copyDraft = async (d: StudioDraft) => {
        // A copy of the open draft takes its latest changes, even those not sent yet.
        const source = draft?.id === d.id ? (pending.current ? { ...pending.current } : draft) : d;
        try {
            const saved = await studio.createDraft(duplicateDraft(source, newId(), drafts.map(x => x.name)));
            setDrafts(list => [saved, ...list.filter(x => x.id !== saved.id)]);
            pickDraft(saved);
            toast.success(`Now editing ${saved.name}. ${d.name} is unchanged.`);
        } catch (e) { toast.error(errorMessage(e, 'Could not duplicate the draft.')); }
    };
    const deleteDraft = async (d: StudioDraft) => {
        try {
            await studio.deleteDraft(d.id);
            setDrafts(list => list.filter(x => x.id !== d.id));
            if (draft?.id === d.id) { setDraft(null); writeUrl(null, {}); }
            toast.success(`${d.name} deleted`);
        } catch (e) { toast.error(errorMessage(e, 'Could not delete the draft.')); }
    };

    const tools: DockTool[] = [
        { id: 'search', label: 'Search places', icon: MagnifyingGlass as any, action: () => setSearchOpen(o => !o) },
        { id: 'drafts', label: 'Your drafts', icon: BookmarkSimple as any, action: () => setDraftsOpen(true) },
        ...(activePackId ? [{ id: 'collections', label: 'Add from a collection', icon: List as any, action: () => setFromCollectionOpen(true) }] : []),
        ...(mobile ? [{ id: 'tray', label: 'This draft', icon: Check as any, action: () => setTrayOpen(true) }] : []),
        ...(draft?.destinations.length ? [{ id: 'plan', label: 'Plan the days', icon: Path as any, action: () => openPlanner(!planning) }] : []),
        { id: 'packs', label: 'Destination packs', icon: Database as any, action: () => setPacksOpen(true), dividerBefore: true },
    ];

    const panel = (
        <DraftPanel
            draft={draft}
            destinationNames={destNames}
            saveState={saveState}
            onRename={name => draft && change({ ...draft, name })}
            onNights={(id, n) => draft && change(setNights(draft, id, n))}
            onRemoveDestination={id => draft && change({ ...draft, destinations: draft.destinations.filter(d => d.id !== id) })}
            onRemoveItem={id => draft && change(removeItem(draft, id))}
            onOpenPlace={id => { setTrayOpen(false); openPlace(id); }}
            onOpenDestination={id => { setTrayOpen(false); openDestination(id); }}
            onPlan={planning ? undefined : () => openPlanner(true)}
            onDuplicate={draft?.version ? () => draft && void copyDraft(draft) : undefined}
        />
    );

    const noPacks = packs !== null && readyPacks.length === 0;

    return (
        <div className="custom-scrollbar h-full overflow-y-auto px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16">
            <div className="mx-auto flex w-full max-w-[1280px] flex-col gap-5">
                <MobileNavBar
                    variant="root"
                    title="Trip Studio"
                    subtitle="Sourced places and seasons to plan from. Nothing is booked or invented."
                />
                <div className="flex flex-wrap items-center justify-between gap-x-3">
                    <div className="hidden min-w-0 md:block">
                        <h1 className="text-[2rem] font-semibold leading-[1.04] tracking-[-0.025em] text-rp-ink sm:text-[2.34rem]">Trip Studio</h1>
                        <p className="mt-1 text-sm text-rp-muted">Sourced places and seasons to plan from. Nothing is booked or invented.</p>
                    </div>
                    <RpPageToolbar
                        tools={tools}
                        // Every tool is an action: no plate marks one as selected.
                        value="none"
                        ariaLabel="Trip Studio tools"
                        search={{ open: searchOpen || Boolean(query), query, onQueryChange: setQuery, onClose: () => setSearchOpen(false), label: 'Search places', placeholder: 'Search places' }}
                        className="-my-2"
                    />
                </div>

                {loadError ? <div className={cn(CARD, 'p-4 text-sm text-rp-rust')}>{loadError}</div> : null}

                {noPacks ? (
                    <div className={CARD}>
                        <RpEmpty
                            title="No destination packs installed"
                            action={<button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink')} onClick={() => setPacksOpen(true)}><Database size={16} aria-hidden />{isAdmin ? 'Install a pack' : 'See packs'}</button>}
                        >
                            {isAdmin ? 'A pack holds the destinations, places, seasons and climate Trip Studio shows. Japan and Lebanon ship with this version.' : 'Ask an admin to install one in Settings > Integrations.'}
                        </RpEmpty>
                    </div>
                ) : (
                    <>
                        {readyPacks.length > 1 ? (
                            <div role="group" aria-label="Country" className={cn('rp-mob-scroll-fade -mb-2 flex gap-2 overflow-x-auto px-1 pb-1 [scrollbar-width:none] md:[mask-image:none]', planning && draft && 'hidden')}>
                                {readyPacks.map(p => (
                                    <RpChip key={p.id} selected={p.id === activePackId} onClick={() => choosePack(p.id)} className={CHIP}>{p.manifest?.title || p.id}</RpChip>
                                ))}
                            </div>
                        ) : null}
                        <div className={cn('flex flex-col gap-2', planning && draft && 'hidden')}>
                            <div className="flex items-center gap-2 px-1 text-sm text-rp-muted">
                                <CalendarBlank size={16} aria-hidden />
                                <span>When are you going?</span>
                                {brief.month ? (
                                    <label className="ml-auto flex items-center gap-2">
                                        <span className="sr-only">Year</span>
                                        <select value={brief.year ?? nextYearFor(brief.month)} onChange={e => onBrief({ ...brief, year: Number(e.target.value) })}
                                            className="min-h-11 rounded-full bg-rp-surface px-3 text-base text-rp-ink rp-shadow-soft outline-none focus-visible:ring-2 focus-visible:ring-rp-muted md:text-sm">
                                            {[0, 1, 2].map(k => { const y = new Date().getFullYear() + k; return <option key={y} value={y}>{y}</option>; })}
                                        </select>
                                    </label>
                                ) : null}
                            </div>
                            <MonthPicker month={brief.month} onChange={m => onBrief(m ? { month: m, year: nextYearFor(m) } : {})} />
                        </div>

                        <div className="grid grid-cols-1 items-start gap-5 lg:grid-cols-[minmax(0,1fr)_320px]">
                            <div className="min-w-0">
                                {planning && draft ? (
                                    <Suspense fallback={<div className={cn(CARD, 'h-40')} />}>
                                        <StudioPlanner draft={draft} onChange={change} onBack={() => openPlanner(false)} onOpenPlace={openPlace} onOpenTrip={onOpenTrip}
                                            packTitle={readyPacks.find(p => p.id === draft.packId)?.manifest?.title}
                                            travelModes={readyPacks.find(p => p.id === draft.packId)?.manifest?.travel} />
                                    </Suspense>
                                ) : openDest ? (
                                    <DestinationView
                                        visit={visits.get(openDest) ?? null}
                                        id={openDest}
                                        dests={dests || []}
                                        onOpenDestination={openDestination}
                                        brief={brief}
                                        query={query}
                                        draft={draft}
                                        onBack={() => openDestination(null)}
                                        onOpenPlace={openPlace}
                                        onState={onState}
                                        onToggleDestination={d => change(toggleDestination(ensureDraft(), d))}
                                    />
                                ) : (
                                    <DestinationGrid
                                        visits={visits}
                                        dests={dests}
                                        brief={brief}
                                        query={query}
                                        draft={draft}
                                        onOpen={openDestination}
                                        onToggle={d => change(toggleDestination(ensureDraft(), d))}
                                    />
                                )}
                            </div>
                            {!mobile ? <aside aria-label="This draft" className={cn(CARD, 'sticky top-2 p-4')}>{panel}</aside> : null}
                        </div>
                    </>
                )}
            </div>

            {mobile ? <RpSheet open={trayOpen} onClose={() => setTrayOpen(false)} title="This draft">{panel}</RpSheet> : null}

            {fromCollectionOpen ? (
                <Suspense fallback={null}>
                    <AddFromCollectionSheet
                        open
                        onClose={() => setFromCollectionOpen(false)}
                        packId={activePackId}
                        packTitle={activePack?.manifest?.title}
                        onAdd={cards => { const { draft: next, added } = addCandidates(ensureDraft(), cards); if (added) change(next); return added; }}
                    />
                </Suspense>
            ) : null}

            <RpSheet open={draftsOpen} onClose={() => setDraftsOpen(false)} title="Your drafts" subtitle="Only you can see your drafts">
                <div className="flex flex-col gap-2">
                    <button type="button" className={cn(PILL, 'self-start bg-rp-ink text-rp-on-ink')} onClick={startNewDraft}><Plus size={16} aria-hidden />New draft</button>
                    {drafts.length === 0 ? <p className="text-sm text-rp-muted">No drafts yet.</p> : null}
                    <ul className="flex flex-col gap-1">
                        {drafts.map(d => (
                            <li key={d.id} className={cn('flex items-center gap-2 rounded-rp-inset px-2', d.id === draft?.id ? 'bg-rp-inset' : 'hover:bg-rp-inset/60')}>
                                <button type="button" onClick={() => pickDraft(d)} className="flex min-h-11 min-w-0 flex-1 flex-col py-2 text-left">
                                    <span className="truncate text-sm font-medium text-rp-ink">{d.name}</span>
                                    <span className="text-xs text-rp-muted">{briefLabel(d.brief)} · {d.destinations.length} {d.destinations.length === 1 ? 'stop' : 'stops'}, {totalNights(d)} nights · {d.items.length} {d.items.length === 1 ? 'place' : 'places'} · {d.updatedAt ? `edited ${formatDate(d.updatedAt)}` : 'not saved yet'}</span>
                                </button>
                                <button type="button" aria-label={`Duplicate ${d.name}`} title="Duplicate" onClick={() => void copyDraft(d)} className="flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-line hover:text-rp-ink"><Copy size={16} /></button>
                                <button type="button" aria-label={`Delete ${d.name}`} onClick={() => void deleteDraft(d)} className="flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-line hover:text-rp-rust"><Trash size={16} /></button>
                            </li>
                        ))}
                    </ul>
                </div>
            </RpSheet>

            <Suspense fallback={null}>
                {placeId ? <PlaceSheet placeId={placeId} brief={brief} state={itemState(draft, placeId)} onState={onState} onClose={() => openPlace(null)} /> : null}
                {packsOpen ? <StudioPacksSheet open={packsOpen} onClose={() => setPacksOpen(false)} isAdmin={isAdmin} onChanged={() => void loadPacks()} /> : null}
            </Suspense>
        </div>
    );
};

/** Destinations as cards: picture, region, typical stay, the month's climate and what is in season. */
/** "Been here (May 2019)" from an Atlas city near the destination. */
const visitLabel = (v: StudioVisit) => `Been here${v.date ? ` (${formatDate(v.date, 'month-year')})` : ''}`;

const DestinationGrid: React.FC<{
    dests: DestinationCard[] | null;
    brief: StudioBrief;
    query: string;
    draft: StudioDraft | null;
    onOpen: (id: string) => void;
    onToggle: (d: DestinationCard) => void;
    visits: Map<string, StudioVisit>;
}> = ({ dests, brief, query, draft, onOpen, onToggle, visits }) => {
    const [newOnly, setNewOnly] = useState(false);
    const [natureOnly, setNatureOnly] = useState(false);
    if (dests === null) return <p className="px-1 text-sm text-rp-muted">Loading destinations…</p>;
    const q = query.trim().toLowerCase();
    const hasNature = dests.some(d => d.tags.some(t => HIKING_NATURE_CATS.includes(t) || t === 'parks-gardens'));
    const shown = (q ? dests.filter(d => `${d.name} ${d.localName || ''} ${d.region || ''} ${d.summary}`.toLowerCase().includes(q)) : dests)
        .filter(d => !newOnly || !visits.has(d.id))
        .filter(d => !natureOnly || d.tags.some(t => HIKING_NATURE_CATS.includes(t) || t === 'parks-gardens'));
    if (!shown.length) return <div className={CARD}><RpEmpty title="No destinations match">Try another word.</RpEmpty></div>;
    return (
        <section aria-label="Destinations" className="flex flex-col gap-3">
            <Suspense fallback={<div className="h-[300px] rounded-rp-tile bg-rp-inset sm:h-[420px]" />}>
                <StudioMap
                    points={shown.filter(d => d.lat != null && d.lon != null).map(d => ({
                        id: d.id, name: d.name, lat: d.lat!, lon: d.lon!, weight: d.placeCount,
                        tone: draft?.destinations.some(x => x.id === d.id) ? 'draft' : 'none',
                    }))}
                    links={shown.flatMap(d => d.dayTripFrom.map(from => ({ from, to: d.id })))}
                    onSelect={onOpen}
                    label={`Map of ${shown.length} destinations; destinations in your draft are green, dashed lines are day trips from a base`}
                    className="h-[300px] sm:h-[420px]"
                />
            </Suspense>
            <p className="px-1 text-2xs text-rp-muted">Green: in your draft. Dashed: a day trip from that base. Bigger dots have more places.</p>
            <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <h2 className="text-sm font-medium text-rp-muted">{shown.length} destinations{brief.month ? ` · ${briefLabel(brief)}` : ''}</h2>
                <div className="rp-mob-scroll-fade flex max-w-full flex-nowrap items-center gap-1.5 overflow-x-auto [scrollbar-width:none] md:flex-wrap md:overflow-visible md:[mask-image:none]">
                    {hasNature ? <RpChip selected={natureOnly} onClick={() => setNatureOnly(v => !v)} className={CHIP}>Hiking &amp; Nature</RpChip> : null}
                    {visits.size ? <RpChip selected={newOnly} onClick={() => setNewOnly(v => !v)} className={CHIP}>Only places I have not been</RpChip> : null}
                </div>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                {shown.map(d => {
                    const inDraft = !!draft?.destinations.some(x => x.id === d.id);
                    return (
                        <article key={d.id} className={cn('flex flex-col overflow-hidden rounded-rp-tile bg-rp-surface rp-shadow-rest', inDraft && 'ring-2 ring-rp-green')}>
                            <button type="button" onClick={() => onOpen(d.id)} className="group flex flex-1 flex-col text-left outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-rp-muted">
                                <CommonsImage image={d.image} width={640} alt="" className="aspect-[16/9] w-full" />
                                <div className="flex flex-1 flex-col gap-2 p-4">
                                    <div className="flex items-baseline justify-between gap-2">
                                        <h3 className="text-lg font-medium text-rp-ink group-hover:underline group-hover:decoration-rp-line group-hover:underline-offset-4">{d.name}</h3>
                                        {d.localName ? <bdi className="truncate text-sm text-rp-muted">{d.localName}</bdi> : null}
                                    </div>
                                    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-rp-muted">
                                        {d.region ? <span className="inline-flex items-center gap-1"><MapPin size={12} aria-hidden />{d.region}</span> : null}
                                        {d.stay ? <span className="inline-flex items-center gap-1"><Moon size={12} aria-hidden />{d.stay.typical === 0 ? 'Day trip' : `${d.stay.min}–${d.stay.max} nights`}</span> : d.kind === 'daytrip' ? <span>Day trip</span> : null}
                                        {d.climateMonth ? <span className="inline-flex items-center gap-1" title={`${MONTH_NAMES[(brief.month || 1) - 1]} average, ${d.climateMonth.period}`}><Thermometer size={12} aria-hidden />{climateLine(d.climateMonth)}</span> : null}
                                        <span>{d.placeCount} places</span>
                                        {visits.has(d.id) ? <span className="inline-flex items-center gap-1 font-medium text-rp-green"><Check size={12} aria-hidden />{visitLabel(visits.get(d.id)!)}</span> : null}
                                    </p>
                                    <p className="line-clamp-3 text-sm text-rp-ink">{d.summary}</p>
                                    {d.seasonHighlights.length ? (
                                        <div className="flex flex-wrap gap-1.5 pt-1">
                                            {d.seasonHighlights.slice(0, 3).map(s => <SeasonChip key={s.id} status={s.status} label={s.label} title={s.reason} />)}
                                        </div>
                                    ) : null}
                                </div>
                            </button>
                            <div className="flex items-center justify-between gap-2 border-t border-rp-line/60 px-3 py-2">
                                <span className="truncate text-2xs text-rp-muted">{imageCreditText(d.image)}</span>
                                <button type="button" aria-pressed={inDraft} onClick={() => onToggle(d)} className={cn(PILL, 'px-3', inDraft ? 'bg-rp-green text-rp-paper' : 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>
                                    {inDraft ? <Check size={16} aria-hidden /> : <Plus size={16} aria-hidden />}{inDraft ? 'In draft' : 'Add'}
                                    <span className="sr-only"> {d.name}</span>
                                </button>
                            </div>
                        </article>
                    );
                })}
            </div>
        </section>
    );
};

/** One destination: its summary, climate year and seasons, then its places with filters. */
const DestinationView: React.FC<{
    id: string;
    dests: DestinationCard[];
    onOpenDestination: (id: string) => void;
    brief: StudioBrief;
    query: string;
    draft: StudioDraft | null;
    onBack: () => void;
    onOpenPlace: (id: string) => void;
    onState: (place: { id: string; name: string; destinationId: string }, s: StudioItemState) => void;
    onToggleDestination: (d: { id: string; name: string; stay?: { typical: number } | null }) => void;
    visit: StudioVisit | null;
}> = ({ id, dests, onOpenDestination, brief, query, draft, onBack, onOpenPlace, onState, onToggleDestination, visit }) => {
    const [detail, setDetail] = useState<StudioDestinationDetail | null>(null);
    const [error, setError] = useState('');
    const [cats, setCats] = useState<string[]>([]);
    const [setting, setSetting] = useState<'indoor' | 'outdoor' | undefined>();
    const [difficulty, setDifficulty] = useState<TrailDifficulty[]>([]);
    const [gems, setGems] = useState(false);
    const [inSeason, setInSeason] = useState(false);
    const [showAll, setShowAll] = useState(false);
    const [places, setPlaces] = useState<PlaceCard[]>([]);
    const [total, setTotal] = useState<number | null>(null);
    const [offset, setOffset] = useState(0);
    const year = brief.year || new Date().getFullYear();

    useEffect(() => {
        let live = true;
        setDetail(null); setError('');
        studio.destination(id, year).then(d => { if (live) { if (d) setDetail(d); else setError('This destination is not in an installed pack.'); } }).catch(e => { if (live) setError(errorMessage(e, 'Could not read this destination.')); });
        return () => { live = false; };
    }, [id, year]);

    const filterKey = JSON.stringify([id, brief.month, brief.year, query.trim(), cats, setting, difficulty, gems, inSeason, showAll]);
    const lastKey = useRef(filterKey);
    useEffect(() => {
        // New filters start from the first page.
        if (lastKey.current !== filterKey) {
            lastKey.current = filterKey;
            if (offset !== 0) { setOffset(0); return; }
        }
        let live = true;
        studio.places({ destination: id, brief, q: query, cats, setting, difficulty, priority: gems ? ['hidden-gem'] : undefined, inSeason, all: showAll, limit: PAGE, offset })
            .then(r => { if (!live) return; setTotal(r.total); setPlaces(prev => (offset === 0 ? r.places : [...prev, ...r.places.filter(p => !prev.some(x => x.id === p.id))])); })
            .catch(e => { if (live) setError(errorMessage(e, 'Could not read places.')); });
        return () => { live = false; };
    }, [filterKey, offset]); // eslint-disable-line react-hooks/exhaustive-deps

    const d = detail?.destination;
    const [discoverOpen, setDiscoverOpen] = useState(false);
    const self = dests.find(x => x.id === id);
    const nearby = self ? nearbyDestinations(self, dests) : [];
    const inDraft = !!draft?.destinations.some(x => x.id === id);
    const month = brief.month;
    return (
        <div className="flex flex-col gap-5">
            <div className="flex items-center gap-2">
                <button type="button" onClick={onBack} className={cn(PILL, 'bg-rp-surface text-rp-ink rp-shadow-soft hover:bg-rp-inset')}><ArrowLeft size={16} aria-hidden />All destinations</button>
            </div>
            {error ? <p className="text-sm text-rp-rust">{error}</p> : null}
            {d ? (
                <section className={cn(CARD, 'overflow-hidden')}>
                    <CommonsImage image={d.image ?? null} width={1200} alt={d.name} credit className="aspect-[2/1] w-full lg:aspect-[3/1]" />
                    <div className="flex flex-col gap-4 p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                                <h2 className="text-2xl font-semibold text-rp-ink">{d.name} {d.localName ? <bdi className="text-lg font-normal text-rp-muted">{d.localName}</bdi> : null}</h2>
                                <p className="text-sm text-rp-muted">{[d.region, d.stay ? (d.stay.typical === 0 ? 'Day trip' : `Usually ${d.stay.min}–${d.stay.max} nights`) : null].filter(Boolean).join(' · ')}</p>
                                {visit ? <p className="mt-1 inline-flex items-center gap-1 text-sm font-medium text-rp-green"><Check size={14} aria-hidden />{visitLabel(visit)}{visit.name && visit.name !== d.name ? ` · ${visit.name} in your Atlas` : ''}</p> : null}
                            </div>
                            <button type="button" aria-pressed={inDraft} onClick={() => onToggleDestination(d)} className={cn(PILL, inDraft ? 'bg-rp-green text-rp-paper' : 'bg-rp-ink text-rp-on-ink')}>
                                {inDraft ? <Check size={16} aria-hidden /> : <Plus size={16} aria-hidden />}{inDraft ? 'In your draft' : 'Add to draft'}
                            </button>
                        </div>
                        <p className="text-[15px] leading-relaxed text-rp-ink">{d.summary}</p>
                        <div className="flex flex-wrap gap-1.5">{d.tags.map(t => <Tag key={t}>{categoryLabel(t)}</Tag>)}</div>
                        {nearby.length ? (
                            <div className="flex flex-col gap-1.5">
                                <h3 className="text-xs font-medium text-rp-muted">Nearby destinations (straight line, not travel time)</h3>
                                <div className="flex flex-wrap gap-1.5">
                                    {nearby.map(n => (
                                        <button key={n.dest.id} type="button" onClick={() => onOpenDestination(n.dest.id)} className={cn(PILL, 'min-h-11 bg-rp-inset px-3 text-rp-ink hover:bg-rp-line')}>
                                            {n.dest.name}<span className="rp-tabular text-xs text-rp-muted">{Math.round(n.km)} km{d.dayTripFrom?.includes(n.dest.id) || n.dest.dayTripFrom.includes(d.id) ? ' · day trip' : ''}</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        ) : null}

                        {detail!.climate ? (
                            <div className="flex flex-col gap-1.5">
                                <h3 className="text-xs font-medium text-rp-muted">Average weather, {detail!.climate.period} (weather data by Open-Meteo.com, ERA5 reanalysis)</h3>
                                <div className="grid grid-cols-6 gap-1 sm:grid-cols-12">
                                    {detail!.climate.months.map((c, i) => (
                                        <div key={MONTH_NAMES[i]} className={cn('flex flex-col items-center rounded-rp-inset px-1 py-2 text-center', month === i + 1 ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset/60 text-rp-ink')}>
                                            <span className="text-2xs opacity-70">{MONTH_NAMES[i].slice(0, 3)}</span>
                                            <span className="rp-tabular text-sm font-medium">{Math.round(c.tmax)}°</span>
                                            <span className="rp-tabular text-2xs opacity-70">{Math.round(c.tmin)}°</span>
                                            <span className="rp-tabular text-2xs opacity-70">{Math.round(c.precip)}mm</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        ) : <p className="text-xs text-rp-muted">No climate normals in this pack for {d.name}.</p>}

                        {detail!.seasons.length ? (
                            <div className="flex flex-col gap-1.5">
                                <h3 className="text-xs font-medium text-rp-muted">Seasons and events in {year}</h3>
                                <ul className="flex flex-col gap-1.5">
                                    {detail!.seasons.map(s => {
                                        const months = detail!.seasonMonths.find(m => m.id === s.id)?.months || [];
                                        return (
                                            <li key={s.id} className="grid grid-cols-[minmax(0,10rem)_1fr] items-center gap-2 sm:grid-cols-[minmax(0,14rem)_1fr]">
                                                <span className="truncate text-sm text-rp-ink" title={s.note || undefined}>{s.label}</span>
                                                <span role="img" className="grid grid-cols-12 gap-0.5" aria-label={`${s.label}: ${months.map((st, i) => `${MONTH_NAMES[i]} ${seasonWord(st)}`).filter((_, i) => months[i] === 'in' || months[i] === 'edge').join(', ') || 'no months this year'}`}>
                                                    {months.map((st, i) => <span key={i} aria-hidden className={cn('h-4 rounded-sm', st === 'in' ? 'bg-rp-green' : st === 'edge' ? 'bg-rp-mustard' : 'bg-rp-inset', month === i + 1 && 'ring-2 ring-rp-ink')} />)}
                                                </span>
                                            </li>
                                        );
                                    })}
                                </ul>
                                <p className="text-2xs text-rp-muted">Green: on its usual dates. Yellow: may be on (natural seasons move year to year, or dates vary).</p>
                            </div>
                        ) : null}

                        <DestinationGuide destination={d} brief={brief} />
                        {typeof d.lat === 'number' && typeof d.lon === 'number' ? (
                            <div>
                                <button type="button" onClick={() => setDiscoverOpen(true)} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}><Compass size={16} aria-hidden /> Discover nearby</button>
                                {discoverOpen ? (
                                    <Suspense fallback={null}>
                                        <StudioDiscover open={discoverOpen} onClose={() => setDiscoverOpen(false)} lat={d.lat} lon={d.lon} label={d.name} />
                                    </Suspense>
                                ) : null}
                            </div>
                        ) : null}
                    </div>
                </section>
            ) : !error ? <p className="text-sm text-rp-muted">Loading…</p> : null}

            <section aria-label="Places" className="flex flex-col gap-3">
                {(() => {
                    const isHikingNature = HIKING_NATURE_CATS.every(c => cats.includes(c));
                    const showDiffs = isHikingNature || cats.includes('hiking-adventure') || cats.includes('nature') || difficulty.length > 0 || places.some(p => p.trail?.difficulty);
                    const toggleHikingNature = () => setCats(list => (isHikingNature ? list.filter(x => !HIKING_NATURE_CATS.includes(x as CategoryId)) : [...new Set([...list, ...HIKING_NATURE_CATS])]));
                    return (
                        <>
                            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="group" aria-label="Filter places">
                                <RpChip className={CHIP} selected={isHikingNature} onClick={toggleHikingNature}>Hiking &amp; Nature</RpChip>
                                {month ? <RpChip className={CHIP} selected={inSeason} onClick={() => setInSeason(v => !v)}>In season</RpChip> : null}
                                <RpChip className={CHIP} selected={gems} onClick={() => setGems(v => !v)}>Hidden gems</RpChip>
                                <RpChip className={CHIP} selected={setting === 'indoor'} onClick={() => setSetting(s => (s === 'indoor' ? undefined : 'indoor'))}>Indoors</RpChip>
                                <RpChip className={CHIP} selected={setting === 'outdoor'} onClick={() => setSetting(s => (s === 'outdoor' ? undefined : 'outdoor'))}>Outdoors</RpChip>
                                {FILTER_CATS.map(c => (
                                    <RpChip key={c} className={CHIP} selected={cats.includes(c)} onClick={() => setCats(list => (list.includes(c) ? list.filter(x => x !== c) : [...list, c]))}>{categoryLabel(c)}</RpChip>
                                ))}
                                {cats.length || setting || difficulty.length || gems || inSeason ? (
                                    <button type="button" onClick={() => { setCats([]); setSetting(undefined); setDifficulty([]); setGems(false); setInSeason(false); }} className={cn(PILL, 'text-rp-muted hover:text-rp-ink')}><X size={14} aria-hidden />Clear</button>
                                ) : null}
                            </div>
                            {showDiffs ? (
                                <div className="-mx-1 flex items-center gap-1.5 overflow-x-auto px-1 pb-1 [scrollbar-width:none]" role="group" aria-label="Trail difficulty">
                                    <span className="shrink-0 text-xs text-rp-muted">Trail difficulty:</span>
                                    {TRAIL_DIFFICULTIES.map(diff => (
                                        <RpChip key={diff} className={CHIP} selected={difficulty.includes(diff)} onClick={() => setDifficulty(list => (list.includes(diff) ? list.filter(x => x !== diff) : [...list, diff]))}>{TRAIL_DIFFICULTY_LABEL[diff] || diff}</RpChip>
                                    ))}
                                </div>
                            ) : null}
                        </>
                    );
                })()}
                <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <h2 className="text-sm font-medium text-rp-muted">{total === null ? 'Loading places…' : `${total} ${total === 1 ? 'place' : 'places'}${month ? ` for ${briefLabel(brief)}` : ''}`}</h2>
                    {month ? (
                        <label className="flex min-h-11 items-center gap-2 text-sm text-rp-muted">
                            <input type="checkbox" checked={showAll} onChange={e => setShowAll(e.target.checked)} className="size-4 accent-rp-ink" />
                            Show out-of-season events too
                        </label>
                    ) : null}
                </div>
                {places.some(p => p.lat != null) ? (
                    <Suspense fallback={<div className="h-[280px] rounded-rp-tile bg-rp-inset sm:h-[360px]" />}>
                        <StudioMap
                            points={places.filter(p => p.lat != null && p.lon != null).map(p => ({ id: p.id, name: p.name, lat: p.lat!, lon: p.lon!, tone: itemState(draft, p.id) ?? 'none' }))}
                            onSelect={onOpenPlace}
                            label={`Map of ${places.length} places; must-dos are yellow, saved places dark, skipped red`}
                            className="h-[280px] sm:h-[360px]"
                        />
                    </Suspense>
                ) : null}
                {total === 0 ? <div className={CARD}><RpEmpty title="Nothing matches these filters">Clear a filter or pick another month.</RpEmpty></div> : null}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3">
                    {places.map(p => (
                        <PlaceTile key={p.id} place={p} state={itemState(draft, p.id)} onOpen={() => onOpenPlace(p.id)} onState={s => onState(p, s)} />
                    ))}
                </div>
                {total !== null && places.length < total ? (
                    <button type="button" onClick={() => setOffset(places.length)} className={cn(PILL, 'self-center bg-rp-surface text-rp-ink rp-shadow-soft hover:bg-rp-inset')}>Show more ({total - places.length})</button>
                ) : null}
            </section>
        </div>
    );
};

export default StudioNew;
