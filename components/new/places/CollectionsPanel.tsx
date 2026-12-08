import React, { useState } from 'react';
import type { CollectionRecord } from '../../../backend_files/places/collectionCore.mjs';
import type { PlaceRecord } from '../../../services/places';
import type { PlacesData } from '../../../hooks/usePlaces';
import { RpEmpty } from '../ui';
import { ArrowLeft, Funnel, List, PencilSimple, Plus } from '../../ui/hugeicons';
import { CATEGORY_ICON, CATEGORY_LABEL, whereOf } from './placeUi';
import { conditionText } from './collectionUi';
import { CollectionSheet } from './CollectionSheet';
import { cn } from '../../../utils/cn';

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted';
const TILE = 'flex min-h-16 w-full items-center gap-3 rounded-rp-tile bg-rp-surface p-3 text-left rp-shadow-rest outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted';

const summaryOf = (c: CollectionRecord) => (c.kind === 'smart'
    ? (c.rule?.conditions || []).map(conditionText).join(c.rule?.match === 'any' ? ' or ' : ', ')
    : c.description || 'A list you keep');

/**
 * The Collections view of the Places tab (WG-04 slice 4c): the member's own lists and smart collections. Opening one
 * shows its places; a place opens its sheet. Collections are personal and never become trips.
 */
export const CollectionsPanel: React.FC<{ data: PlacesData; onOpen: (place: PlaceRecord) => void }> = ({ data, onOpen }) => {
    const [openId, setOpenId] = useState<string | null>(null);
    const [editing, setEditing] = useState<CollectionRecord | 'new' | null>(null);
    const open = openId ? data.collections.find(c => c.id === openId) || null : null;
    const sorted = [...data.collections].sort((a, b) => a.name.localeCompare(b.name));
    const sheet = <CollectionSheet collection={editing} onClose={() => setEditing(null)} onSaved={c => setOpenId(c.id)} data={data} />;

    if (open) {
        const places = data.membersOf(open);
        const IconC = open.kind === 'smart' ? Funnel : List;
        return (
            <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => setOpenId(null)}><ArrowLeft size={16} aria-hidden /> All collections</button>
                    <button type="button" className={cn(PILL, 'ml-auto bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => setEditing(open)}><PencilSimple size={16} aria-hidden /> Edit</button>
                </div>
                <section aria-labelledby="collection-title" className="flex flex-col gap-3">
                    <div className="flex items-start gap-3">
                        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-rp-inset"><IconC size={18} className="text-rp-ink" aria-hidden /></span>
                        <div className="min-w-0">
                            <h3 id="collection-title" className="text-base font-semibold text-rp-ink">{open.name}</h3>
                            <p className="text-xs text-rp-muted">{open.kind === 'smart' ? `Smart: ${summaryOf(open)}` : summaryOf(open)} · {places.length} {places.length === 1 ? 'place' : 'places'}</p>
                        </div>
                    </div>
                    {places.length ? (
                        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                            {places.map(p => {
                                const PIcon = CATEGORY_ICON[p.category || 'other'];
                                const s = data.summaries.get(p.id);
                                return (
                                    <li key={p.id}>
                                        <button type="button" className={TILE} onClick={() => onOpen(p)}>
                                            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-rp-inset"><PIcon size={18} className="text-rp-ink" aria-hidden /></span>
                                            <span className="flex min-w-0 flex-1 flex-col">
                                                <span className="truncate text-sm font-medium text-rp-ink">{p.name}</span>
                                                <span className="truncate text-xs text-rp-muted">{[whereOf(p), s?.visited ? `Visited ${s.visited}×` : 'Not visited yet'].filter(Boolean).join(' · ') || (p.category ? CATEGORY_LABEL[p.category] : '')}</span>
                                            </span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : (
                        <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">
                            <RpEmpty title="Nothing in it yet">{open.kind === 'smart' ? 'None of your places meet these rules right now.' : 'Edit the list to add places, or add one from a place.'}</RpEmpty>
                        </div>
                    )}
                </section>
                {sheet}
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-3">
            <div className="flex">
                <button type="button" className={cn(PILL, 'ml-auto bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} onClick={() => setEditing('new')}><Plus size={16} aria-hidden /> New collection</button>
            </div>
            {sorted.length ? (
                <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                    {sorted.map(c => {
                        const IconC = c.kind === 'smart' ? Funnel : List;
                        const n = data.membersOf(c).length;
                        return (
                            <li key={c.id}>
                                <button type="button" className={TILE} onClick={() => setOpenId(c.id)}>
                                    <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-rp-inset"><IconC size={18} className="text-rp-ink" aria-hidden /></span>
                                    <span className="flex min-w-0 flex-1 flex-col">
                                        <span className="truncate text-sm font-medium text-rp-ink">{c.name}</span>
                                        <span className="truncate text-xs text-rp-muted">{c.kind === 'smart' ? 'Smart · ' : ''}{summaryOf(c)}</span>
                                    </span>
                                    <span className="shrink-0 text-sm text-rp-ink rp-tabular">{n}<span className="sr-only"> {n === 1 ? 'place' : 'places'}</span></span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">
                    <RpEmpty title="No collections yet">Keep a list of places, or let a smart collection gather them for you: museums not visited yet, cafés rated 4+, places within 5 km of your hotel.</RpEmpty>
                </div>
            )}
            {sheet}
        </div>
    );
};
