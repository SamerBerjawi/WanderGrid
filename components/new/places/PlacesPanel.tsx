import React, { useMemo, useState } from 'react';
import type { PlaceCategory } from '../../../backend_files/places/placeCore.mjs';
import { foldName } from '../../../backend_files/places/placeCore.mjs';
import type { PlaceRecord } from '../../../services/places';
import type { PlacesData } from '../../../hooks/usePlaces';
import { RpChip, RpEmpty } from '../ui';
import { BookmarkSimple, Compass, LinkSimple, Plus, Sparkle, Star } from '../../ui/hugeicons';
import { CATEGORY_ICON, CATEGORY_LABEL, whereOf } from './placeUi';
import { cn } from '../../../utils/cn';
import { VisitsPanel } from './VisitsPanel';
import { CollectionsPanel } from './CollectionsPanel';

/** The Places tab's views (WG-04): the places themselves, the member's visits, the member's collections. */
export type PlacesView = 'places' | 'visits' | 'collections';
const VIEW_KEY = 'wandergrid_places_view';
const readView = (): PlacesView => {
    try { const v = sessionStorage.getItem(VIEW_KEY); return v === 'visits' || v === 'collections' ? v : 'places'; } catch { return 'places'; }
};

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted';

/** The Places tab of the Atlas (WG-03): the household's places, the member's own marked, filtered and searchable. */
export const PlacesPanel: React.FC<{ data: PlacesData; query: string; onOpen: (place: PlaceRecord) => void; onAdd: () => void; onFind: () => void; onCapture: () => void; onDiscover?: () => void }> = ({ data, query, onOpen, onAdd, onFind, onCapture, onDiscover }) => {
    const [view, setViewState] = useState<PlacesView>(readView);
    const setView = (v: PlacesView) => { setViewState(v); try { sessionStorage.setItem(VIEW_KEY, v); } catch { /* private mode */ } };
    const [mineOnly, setMineOnly] = useState(false);
    const [category, setCategory] = useState<PlaceCategory | null>(null);

    const categories = useMemo(() => [...new Set(data.places.map(p => p.category).filter((c): c is PlaceCategory => !!c))].sort(), [data.places]);
    const visible = useMemo(() => {
        const q = foldName(query);
        return data.places
            .filter(p => !mineOnly || data.savedByPlace.has(p.id))
            .filter(p => !category || p.category === category)
            .filter(p => !q || [p.name, ...(p.aliases || []), p.locality || ''].some(n => foldName(n).includes(q)))
            .sort((a, b) => a.name.localeCompare(b.name));
    }, [data.places, data.savedByPlace, mineOnly, category, query]);

    if (data.loading) {
        return (
            <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
                {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-16 animate-pulse rounded-rp-tile bg-rp-surface/70" />)}
            </div>
        );
    }
    if (data.error) {
        return (
            <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">
                <RpEmpty title="Couldn't load places" action={<button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink')} onClick={() => void data.reload()}>Try again</button>}>{data.error}</RpEmpty>
            </div>
        );
    }
    if (data.places.length === 0) {
        return (
            <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">
                <RpEmpty
                    title="No places yet"
                    action={
                        <div className="flex flex-wrap justify-center gap-2">
                            <button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink')} onClick={onFind}><Sparkle size={16} aria-hidden /> Find in my trips</button>
                            <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={onAdd}><Plus size={16} aria-hidden /> Save a place</button>
                            <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={onCapture}><LinkSimple size={16} aria-hidden /> Add from a link or file</button>
                        </div>
                    }
                >
                    Save museums, cafés and stays once, then link them from any trip. Paste a map link or import a list to add many at once.
                </RpEmpty>
            </div>
        );
    }

    const prompts = data.status.prompts.length;
    const switcher = (
        <div role="group" aria-label="Show" className="flex gap-2">
            <RpChip selected={view === 'places'} onClick={() => setView('places')}>Places</RpChip>
            <RpChip selected={view === 'visits'} onClick={() => setView('visits')}>
                Visits{prompts ? <span className="rounded-full bg-rp-ochre px-1.5 text-xs text-rp-ink rp-tabular" aria-label={`${prompts} to answer`}>{prompts}</span> : null}
            </RpChip>
            <RpChip selected={view === 'collections'} onClick={() => setView('collections')}>Collections</RpChip>
        </div>
    );
    if (view === 'collections') {
        return <div className="flex flex-col gap-3">{switcher}<CollectionsPanel data={data} onOpen={onOpen} /></div>;
    }
    if (view === 'visits') {
        return <div className="flex flex-col gap-3">{switcher}<VisitsPanel data={data} query={query} onOpen={onOpen} /></div>;
    }

    return (
        <div className="flex flex-col gap-3">
            {switcher}
            <div role="group" aria-label="Filter places" className="-m-1 flex gap-2 overflow-x-auto p-1 [scrollbar-width:none]">
                <RpChip selected={mineOnly} onClick={() => setMineOnly(v => !v)}><BookmarkSimple size={16} aria-hidden /> My places</RpChip>
                {categories.map(c => <RpChip key={c} selected={category === c} onClick={() => setCategory(category === c ? null : c)}>{CATEGORY_LABEL[c]}</RpChip>)}
                {onDiscover ? <button type="button" className={cn(PILL, 'ml-auto shrink-0 bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={onDiscover}><Compass size={16} aria-hidden /> Discover nearby</button> : null}
                <button type="button" className={cn(PILL, 'shrink-0 bg-rp-inset text-rp-ink hover:bg-rp-line', !onDiscover && 'ml-auto')} onClick={onCapture}><LinkSimple size={16} aria-hidden /> Add places</button>
                <button type="button" className={cn(PILL, 'shrink-0 bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={onFind}><Sparkle size={16} aria-hidden /> Find in my trips</button>
            </div>
            {visible.length === 0 ? (
                <div className="rounded-rp-card bg-rp-surface rp-shadow-rest"><RpEmpty title="No places match">Try another name or filter.</RpEmpty></div>
            ) : (
                <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {visible.map(p => {
                        const IconC = CATEGORY_ICON[p.category || 'other'];
                        const mine = data.savedByPlace.get(p.id);
                        const used = data.uses.get(p.id)?.length || 0;
                        return (
                            <li key={p.id}>
                                <button
                                    type="button"
                                    onClick={() => onOpen(p)}
                                    className="flex min-h-16 w-full items-center gap-3 rounded-rp-tile bg-rp-surface p-3 text-left rp-shadow-rest outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-rp-inset"><IconC size={18} className="text-rp-ink" aria-hidden /></span>
                                    <span className="flex min-w-0 flex-1 flex-col">
                                        <span className="truncate text-sm font-medium text-rp-ink">{p.name}</span>
                                        <span className="truncate text-xs text-rp-muted">
                                            {[whereOf(p), used ? `${used} ${used === 1 ? 'trip item' : 'trip items'}` : ''].filter(Boolean).join(' · ') || (p.category ? CATEGORY_LABEL[p.category] : 'Place')}
                                        </span>
                                    </span>
                                    {mine?.rating ? <span className="flex shrink-0 items-center gap-0.5 text-xs text-rp-ink rp-tabular"><Star size={14} weight="fill" className="text-rp-ochre" aria-hidden />{mine.rating}<span className="sr-only"> of 5</span></span> : null}
                                    {mine ? <BookmarkSimple size={16} className="shrink-0 text-rp-ochre" aria-label="In my places" /> : null}
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
};
