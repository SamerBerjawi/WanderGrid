import React, { useEffect, useMemo, useState } from 'react';
import type { PlaceCategory, PlaceRef } from '../../../backend_files/places/placeCore.mjs';
import { PLACE_CATEGORIES, foldName } from '../../../backend_files/places/placeCore.mjs';
import type { PlaceMatch, PlaceRecord } from '../../../services/places';
import { searchPlaces, type Place as SearchPlace } from '../../../services/placeSearch';
import type { PlacesData } from '../../../hooks/usePlaces';
import { errorMessage, toast } from '../../../services/toast';
import { RpChip, RpEmpty, RpSection, RpSheet, RpToggle } from '../ui';
import { RP_FIELD, RpField } from '../fields';
import { ArrowLeft, BookmarkSimple, Check, MagnifyingGlass, MapPin, Plus } from '../../ui/hugeicons';
import { CATEGORY_ICON, CATEGORY_LABEL, VERDICT_LABEL, categoryOfSearchKind, whereOf } from './placeUi';
import { cn } from '../../../utils/cn';

/** What the caller already knows about the place: at least a name to search for. */
export interface PlaceSeed {
    name: string;
    lat?: number;
    lon?: number;
    category?: PlaceCategory;
    countryCode?: string;
    locality?: string;
    refs?: PlaceRef[];
}

interface Draft { name: string; lat: number; lon: number; category?: PlaceCategory; countryCode?: string; locality?: string; refs?: PlaceRef[] }

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const ROW = 'flex min-h-11 w-full items-center gap-3 rounded-rp-tile px-2 py-2 text-left outline-none hover:bg-rp-line/60 focus-visible:ring-2 focus-visible:ring-rp-muted';
const hasPos = (s: { lat?: number; lon?: number }) => Number.isFinite(s.lat) && Number.isFinite(s.lon);

const PlaceRow: React.FC<{ place: PlaceRecord; badge?: string; saved?: boolean; onPick: () => void }> = ({ place, badge, saved, onPick }) => {
    const IconC = CATEGORY_ICON[place.category || 'other'];
    return (
        <li>
            <button type="button" className={ROW} onClick={onPick}>
                <IconC size={18} className="shrink-0 text-rp-muted" aria-hidden />
                <span className="flex min-w-0 flex-1 flex-col">
                    <span className="truncate text-sm font-medium text-rp-ink">{place.name}</span>
                    <span className="truncate text-xs text-rp-muted">{[whereOf(place), place.category ? CATEGORY_LABEL[place.category] : ''].filter(Boolean).join(' · ') || 'Saved place'}</span>
                </span>
                {saved ? <BookmarkSimple size={16} className="shrink-0 text-rp-ochre" aria-label="In my places" /> : null}
                {badge ? <span className="shrink-0 rounded-full bg-rp-mustard/40 px-2 py-0.5 text-2xs font-medium text-rp-ink">{badge}</span> : null}
            </button>
        </li>
    );
};

/**
 * Find or save a place (WG-03). Lists the household's places that match by name or position, and new places from
 * the place search. A new one is checked against what is already saved before it is stored: a likely duplicate is
 * offered first, and nothing is merged or overwritten. Used to save a place and to link a trip item to one.
 */
export const PlacePickerSheet: React.FC<{
    open: boolean;
    onClose: () => void;
    data: PlacesData;
    seed: PlaceSeed | null;
    mode: 'save' | 'link';
    /** Go straight to the "new place" step when the seed has a position (it still shows likely duplicates first). */
    direct?: boolean;
    onPicked: (place: PlaceRecord) => void;
}> = ({ open, onClose, data, seed, mode, direct, onPicked }) => {
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<SearchPlace[]>([]);
    const [searching, setSearching] = useState(false);
    const [nearby, setNearby] = useState<PlaceMatch[]>([]);
    const [draft, setDraft] = useState<Draft | null>(null);
    const [dupes, setDupes] = useState<PlaceMatch[] | null>(null);
    const [keepIt, setKeepIt] = useState(true);
    const [busy, setBusy] = useState(false);
    /** In link mode, a collection to pick from (WG-04: collections supply candidate places to a trip). */
    const [fromCollection, setFromCollection] = useState<string | null>(null);

    // A new seed starts over; a seed with a position is matched against saved places straight away. Keyed by value,
    // since callers build the seed inline.
    const seedKey = seed ? JSON.stringify(seed) : '';
    useEffect(() => {
        if (!open || !seed) return;
        setQuery(seed.name);
        setDraft(null);
        setDupes(null);
        setKeepIt(true);
        setNearby([]);
        if (direct && hasPos(seed)) {
            void startNew({ name: seed.name, lat: seed.lat!, lon: seed.lon!, category: seed.category, countryCode: seed.countryCode, locality: seed.locality, refs: seed.refs });
        } else if (hasPos(seed) || seed.refs?.length) {
            data.match({ ...seed }).then(setNearby).catch(() => setNearby([]));
        }
    }, [open, seedKey]); // eslint-disable-line react-hooks/exhaustive-deps

    // Place search, debounced.
    useEffect(() => {
        if (!open || draft) return;
        const q = query.trim();
        if (q.length < 2) { setResults([]); return; }
        let cancelled = false;
        setSearching(true);
        const t = window.setTimeout(() => {
            searchPlaces(q, { limit: 6, bias: hasPos(seed || {}) ? { lat: seed!.lat, lon: seed!.lon } : undefined })
                .then(r => { if (!cancelled) setResults(r); })
                .catch(() => { if (!cancelled) setResults([]); })
                .finally(() => { if (!cancelled) setSearching(false); });
        }, 300);
        return () => { cancelled = true; window.clearTimeout(t); };
    }, [query, open, draft]); // eslint-disable-line react-hooks/exhaustive-deps

    const byName = useMemo(() => {
        const q = foldName(query);
        if (!q) return [];
        const nearIds = new Set(nearby.map(m => m.place.id));
        return data.places
            .filter(p => !nearIds.has(p.id) && [p.name, ...(p.aliases || [])].some(n => foldName(n).includes(q)))
            .slice(0, 8);
    }, [data.places, query, nearby]);

    const finish = async (place: PlaceRecord) => {
        setBusy(true);
        try {
            if (keepIt && !data.savedByPlace.has(place.id)) await data.keep(place.id);
            onPicked(place);
            onClose();
        } catch (err) {
            toast.error(errorMessage(err, "Couldn't save the place."));
        } finally {
            setBusy(false);
        }
    };

    const startNew = async (next: Draft) => {
        setDraft(next);
        setDupes(null);
        try {
            setDupes(await data.match(next));
        } catch {
            setDupes([]);
        }
    };

    const saveNew = async () => {
        if (!draft) return;
        setBusy(true);
        try {
            const created = await data.create({ ...draft, name: draft.name.trim() });
            await finish(created);
        } catch (err) {
            toast.error(errorMessage(err, "Couldn't save the place."));
            setBusy(false);
        }
    };

    const fromSearch = (r: SearchPlace): Draft => ({
        name: r.name, lat: r.lat, lon: r.lng, category: seed?.category || categoryOfSearchKind(r.kind),
        countryCode: r.countryCode || undefined, locality: r.admin1 || undefined, refs: seed?.refs,
    });

    const title = mode === 'link' ? 'Link to a place' : 'Save a place';
    const keepToggle = (
        <RpToggle label="Add to my places" hint="Only you see your places list, notes and ratings." icon={BookmarkSimple} checked={keepIt} onChange={setKeepIt} />
    );

    if (draft) {
        const sameFirst = (dupes || []).filter(m => m.verdict === 'same' || m.verdict === 'maybe');
        return (
            <RpSheet
                open={open}
                onClose={onClose}
                title="New place"
                subtitle={whereOf(draft) || undefined}
                footer={
                    <>
                        <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => { setDraft(null); setDupes(null); }}>
                            <ArrowLeft size={16} aria-hidden /> Back
                        </button>
                        <button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} disabled={busy || !draft.name.trim() || dupes === null} onClick={() => void saveNew()}>
                            <Plus size={16} aria-hidden /> Save as a new place
                        </button>
                    </>
                }
            >
                <div className="flex flex-col gap-5">
                    {sameFirst.length > 0 ? (
                        <RpSection title="Already saved? Use it instead" icon={MapPin}>
                            <ul className="flex flex-col gap-1 py-1">
                                {sameFirst.map(m => (
                                    <PlaceRow key={m.place.id} place={m.place} saved={data.savedByPlace.has(m.place.id)} badge={VERDICT_LABEL[m.verdict]} onPick={() => void finish(m.place)} />
                                ))}
                            </ul>
                        </RpSection>
                    ) : null}
                    <RpSection title="Details" icon={MapPin}>
                        <RpField label="Name">
                            {id => <input id={id} value={draft.name} onChange={e => setDraft({ ...draft, name: e.target.value })} className={RP_FIELD} autoComplete="off" maxLength={200} />}
                        </RpField>
                        <div role="group" aria-label="Category" className="flex flex-wrap gap-2 py-2">
                            {PLACE_CATEGORIES.map(c => (
                                <RpChip key={c} selected={draft.category === c} onClick={() => setDraft({ ...draft, category: draft.category === c ? undefined : c })}>{CATEGORY_LABEL[c]}</RpChip>
                            ))}
                        </div>
                        <p className="pb-2 text-xs text-rp-muted rp-tabular">{draft.lat.toFixed(5)}, {draft.lon.toFixed(5)}</p>
                    </RpSection>
                    {keepToggle}
                </div>
            </RpSheet>
        );
    }

    return (
        <RpSheet open={open} onClose={onClose} title={title} subtitle={mode === 'link' ? 'Pick a saved place or find a new one.' : undefined}>
            <div className="flex flex-col gap-5">
                <RpField label="Search" icon={MagnifyingGlass}>
                    {id => <input id={id} value={query} onChange={e => setQuery(e.target.value)} className={RP_FIELD} placeholder="Museum, café, station…" autoComplete="off" />}
                </RpField>

                {mode === 'link' && data.collections.length ? (
                    <RpSection title="From a collection" icon={BookmarkSimple}>
                        <div role="group" aria-label="Collections" className="-m-1 flex gap-2 overflow-x-auto p-1 py-2 [scrollbar-width:none]">
                            {data.collections.map(c => <RpChip key={c.id} selected={fromCollection === c.id} onClick={() => setFromCollection(fromCollection === c.id ? null : c.id)}>{c.name}</RpChip>)}
                        </div>
                        {fromCollection ? (() => {
                            const c = data.collections.find(x => x.id === fromCollection);
                            const list = c ? data.membersOf(c).slice(0, 30) : [];
                            return list.length
                                ? <ul className="flex flex-col gap-1 py-1">{list.map(p => <PlaceRow key={p.id} place={p} saved={data.savedByPlace.has(p.id)} onPick={() => void finish(p)} />)}</ul>
                                : <p className="py-2 text-sm text-rp-muted">This collection is empty.</p>;
                        })() : null}
                    </RpSection>
                ) : null}

                {nearby.length > 0 || byName.length > 0 ? (
                    <RpSection title="Saved places" icon={BookmarkSimple}>
                        <ul className="flex flex-col gap-1 py-1">
                            {nearby.map(m => (
                                <PlaceRow key={m.place.id} place={m.place} saved={data.savedByPlace.has(m.place.id)} badge={VERDICT_LABEL[m.verdict]} onPick={() => void finish(m.place)} />
                            ))}
                            {byName.map(p => <PlaceRow key={p.id} place={p} saved={data.savedByPlace.has(p.id)} onPick={() => void finish(p)} />)}
                        </ul>
                    </RpSection>
                ) : null}

                <RpSection title="Find a new place" icon={MagnifyingGlass}>
                    {seed && hasPos(seed) ? (
                        <button type="button" className={ROW} onClick={() => void startNew({ name: query.trim() || seed.name, lat: seed.lat!, lon: seed.lon!, category: seed.category, countryCode: seed.countryCode, locality: seed.locality, refs: seed.refs })}>
                            <Plus size={18} className="shrink-0 text-rp-muted" aria-hidden />
                            <span className="flex min-w-0 flex-col">
                                <span className="truncate text-sm font-medium text-rp-ink">Save “{query.trim() || seed.name}” here</span>
                                <span className="text-xs text-rp-muted">At the position this item already has</span>
                            </span>
                        </button>
                    ) : null}
                    {results.length > 0 ? (
                        <ul className="flex flex-col gap-1 py-1" aria-busy={searching}>
                            {results.map(r => (
                                <li key={r.id}>
                                    <button type="button" className={ROW} onClick={() => void startNew(fromSearch(r))}>
                                        <MapPin size={18} className="shrink-0 text-rp-muted" aria-hidden />
                                        <span className="flex min-w-0 flex-col">
                                            <span className="truncate text-sm font-medium text-rp-ink">{r.name}</span>
                                            <span className="truncate text-xs text-rp-muted">{r.subtitle}</span>
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="py-2 text-sm text-rp-muted">{searching ? 'Searching…' : query.trim().length < 2 ? 'Type a name to search.' : 'No places found. Try another name.'}</p>
                    )}
                </RpSection>
                {keepToggle}
                {data.error ? <RpEmpty title="Couldn't load saved places">{data.error}</RpEmpty> : null}
                {busy ? <p className="flex items-center gap-2 text-sm text-rp-muted"><Check size={16} aria-hidden /> Saving…</p> : null}
            </div>
        </RpSheet>
    );
};
