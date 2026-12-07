import React from 'react';
import type { StudioDraft } from '../../../types/tripStudio';
import { countStates, groupItems, totalNights } from '../../../utils/studioDraft';
import { BookmarkSimple, Copy, Minus, Path, Plus, Prohibit, Star, X } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

/**
 * The collection tray (docs/TRIP_STUDIO.md): the draft's destinations with nights, and the places chosen in each.
 * It is a draft, not a trip: nothing here books anything. "Plan the days" opens the planner; making a trip is phase 3.
 */

const ICON = { must: Star, saved: BookmarkSimple, skip: Prohibit } as const;
const TONE = { must: 'text-rp-ochre', saved: 'text-rp-ink', skip: 'text-rp-rust' } as const;
const WORD = { must: 'Must do', saved: 'Saved', skip: 'Skipped' } as const;

export type SaveState = 'idle' | 'saving' | 'saved' | 'error';

export const DraftPanel: React.FC<{
    draft: StudioDraft | null;
    destinationNames: Map<string, string>;
    saveState: SaveState;
    onRename: (name: string) => void;
    onNights: (destinationId: string, nights: number) => void;
    onRemoveDestination: (destinationId: string) => void;
    onRemoveItem: (placeId: string) => void;
    onOpenPlace: (placeId: string) => void;
    onOpenDestination: (destinationId: string) => void;
    /** Opens the planner (phase 2); absent while it is open. */
    onPlan?: () => void;
    /** Saves a copy to try another itinerary; absent until the draft is saved. */
    onDuplicate?: () => void;
}> = ({ draft, destinationNames, saveState, onRename, onNights, onRemoveDestination, onRemoveItem, onOpenPlace, onOpenDestination, onPlan, onDuplicate }) => {
    if (!draft) {
        return (
            <div className="flex flex-col gap-2 p-1">
                <p className="text-base font-medium text-rp-ink">Your draft</p>
                <p className="text-sm text-rp-muted">Add a destination or mark a place as Must do, Save or Skip. A draft starts with your first choice and saves as you go.</p>
            </div>
        );
    }
    const counts = countStates(draft);
    const groups = groupItems(draft);
    const nameOf = (id: string) => destinationNames.get(id) || draft.destinations.find(d => d.id === id)?.name || id.split(':').pop() || id;
    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-1">
                <label className="sr-only" htmlFor="studio-draft-name">Draft name</label>
                <div className="flex items-center gap-1">
                    <input id="studio-draft-name" value={draft.name} maxLength={200} onChange={e => onRename(e.target.value)}
                        className="min-h-11 w-full min-w-0 flex-1 rounded-rp-inset bg-rp-inset/60 px-3 text-base font-medium text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted" />
                    {onDuplicate ? (
                        <button type="button" onClick={onDuplicate} aria-label={`Duplicate ${draft.name} to try another itinerary`} title="Duplicate to try another itinerary"
                            className="flex size-11 shrink-0 items-center justify-center rounded-full text-rp-muted outline-none hover:bg-rp-inset hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted"><Copy size={16} aria-hidden /></button>
                    ) : null}
                </div>
                <p className="rp-tabular flex flex-wrap gap-x-2 px-1 text-xs text-rp-muted" aria-live="polite">
                    <span>{draft.destinations.length} {draft.destinations.length === 1 ? 'destination' : 'destinations'} · {totalNights(draft)} nights</span>
                    <span>{counts.must} must · {counts.saved} saved · {counts.skip} skipped</span>
                    <span className={cn(saveState === 'error' && 'text-rp-rust')}>{saveState === 'saving' ? 'Saving…' : saveState === 'saved' ? 'Saved' : saveState === 'error' ? 'Not saved' : ''}</span>
                </p>
            </div>

            {onPlan && draft.destinations.length ? (
                <button type="button" onClick={onPlan} className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-rp-ink px-4 text-sm font-medium text-rp-on-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted">
                    <Path size={16} aria-hidden />Plan the days
                </button>
            ) : null}

            {draft.destinations.length ? (
                <section className="flex flex-col gap-1.5">
                    <h3 className="px-1 text-xs font-medium text-rp-muted">Route</h3>
                    <ol className="flex flex-col gap-1 rounded-rp-inset bg-rp-inset/60 p-2">
                        {draft.destinations.map(d => (
                            <li key={d.id} className="flex items-center gap-1">
                                <button type="button" onClick={() => onOpenDestination(d.id)} className="min-h-11 min-w-0 flex-1 truncate rounded-full px-2 text-left text-sm font-medium text-rp-ink hover:underline">{nameOf(d.id)}</button>
                                <button type="button" aria-label={`One night fewer in ${nameOf(d.id)}`} disabled={d.nights <= 0} onClick={() => onNights(d.id, d.nights - 1)} className="flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-line disabled:opacity-40"><Minus size={14} /></button>
                                <span className="rp-tabular w-14 text-center text-sm text-rp-ink">{d.nights} {d.nights === 1 ? 'night' : 'nights'}</span>
                                <button type="button" aria-label={`One more night in ${nameOf(d.id)}`} disabled={d.nights >= 60} onClick={() => onNights(d.id, d.nights + 1)} className="flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-line disabled:opacity-40"><Plus size={14} /></button>
                                <button type="button" aria-label={`Remove ${nameOf(d.id)}`} onClick={() => onRemoveDestination(d.id)} className="flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-line"><X size={14} /></button>
                            </li>
                        ))}
                    </ol>
                </section>
            ) : null}

            {groups.map(g => (
                <section key={g.destinationId} className="flex flex-col gap-1.5">
                    <h3 className="px-1 text-xs font-medium text-rp-muted">{g.destinationId ? nameOf(g.destinationId) : 'Other'}</h3>
                    <ul className="flex flex-col rounded-rp-inset bg-rp-inset/60 p-1">
                        {g.items.map(item => {
                            const IconC = ICON[item.state];
                            return (
                                <li key={item.placeId} className="flex items-center gap-1">
                                    <button type="button" onClick={() => onOpenPlace(item.placeId)} className={cn('flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-full px-2 text-left text-sm', item.state === 'skip' ? 'text-rp-muted line-through' : 'text-rp-ink')}>
                                        <IconC size={14} className={cn('shrink-0', TONE[item.state])} aria-label={WORD[item.state]} />
                                        <span className="truncate">{item.name || item.placeId}</span>
                                    </button>
                                    <button type="button" aria-label={`Remove ${item.name || item.placeId} from the draft`} onClick={() => onRemoveItem(item.placeId)} className="flex size-11 shrink-0 items-center justify-center rounded-full text-rp-muted hover:bg-rp-line"><X size={14} /></button>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            ))}
            {!draft.items.length ? <p className="px-1 text-sm text-rp-muted">No places chosen yet.</p> : null}
        </div>
    );
};

export default DraftPanel;
