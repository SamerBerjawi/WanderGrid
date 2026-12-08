import React, { useEffect, useMemo, useState } from 'react';
import { usePlaces } from '../../../hooks/usePlaces';
import { studio } from '../../../services/tripStudio';
import { errorMessage, toast } from '../../../services/toast';
import { splitByPack } from '../../../utils/collectionStudio';
import type { PlaceCard } from '../../../backend_files/tripStudio/packCore.mjs';
import { RpChip, RpEmpty, RpSection, RpSheet } from '../ui';
import { BookmarkSimple, Funnel, List, Plus } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';

/**
 * Adds the places of one of the member's collections to the open draft as Saved (WG-04 slice 4c). A draft belongs to
 * one pack, so only places this pack knows can join; the others are named, not dropped silently. Places already in
 * the draft keep their choice. Nothing becomes a trip here.
 */
export const AddFromCollectionSheet: React.FC<{
    open: boolean;
    onClose: () => void;
    packId: string | null;
    packTitle?: string;
    onAdd: (cards: { id: string; name: string; destinationId: string }[]) => number;
}> = ({ open, onClose, packId, packTitle, onAdd }) => {
    const data = usePlaces(open, { withTrips: false });
    const [chosen, setChosen] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    useEffect(() => { if (open) setChosen(null); }, [open]);

    const collection = data.collections.find(c => c.id === chosen) || null;
    const split = useMemo(() => (collection && packId ? splitByPack(data.membersOf(collection), packId) : null), [collection, packId, data.membersOf]);

    const add = async () => {
        if (!split || !packId || !split.inPack.length) return;
        setBusy(true);
        try {
            const ids = split.inPack.map(x => x.catalogId);
            const cards: PlaceCard[] = [];
            for (let i = 0; i < ids.length; i += 100) {
                const page = await studio.places({ pack: packId, ids: ids.slice(i, i + 100), all: true, limit: 100 });
                cards.push(...page.places);
            }
            const added = onAdd(cards.map(c => ({ id: c.id, name: c.name, destinationId: c.destinationId })));
            toast.success(added ? `Added ${added} ${added === 1 ? 'place' : 'places'} to the draft as Saved.` : 'They are already in the draft.');
            onClose();
        } catch (err) {
            toast.error(errorMessage(err, "Couldn't add the places."));
        } finally {
            setBusy(false);
        }
    };

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Add from a collection"
            subtitle={packTitle ? `Places ${packTitle} knows join this draft as Saved.` : undefined}
            footer={
                <button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} disabled={busy || !split?.inPack.length} onClick={() => void add()}>
                    <Plus size={16} aria-hidden /> {split?.inPack.length ? `Add ${split.inPack.length} ${split.inPack.length === 1 ? 'place' : 'places'}` : 'Add'}
                </button>
            }
        >
            <div className="flex flex-col gap-5">
                {data.loading ? <p className="text-sm text-rp-muted">Loading your collections…</p> : data.collections.length ? (
                    <div role="group" aria-label="Your collections" className="flex flex-wrap gap-2">
                        {data.collections.map(c => (
                            <RpChip key={c.id} selected={chosen === c.id} onClick={() => setChosen(chosen === c.id ? null : c.id)}>
                                {c.kind === 'smart' ? <Funnel size={14} aria-hidden /> : <List size={14} aria-hidden />} {c.name}
                            </RpChip>
                        ))}
                    </div>
                ) : <RpEmpty title="No collections yet">Make one from the Places tab of the Atlas.</RpEmpty>}

                {split ? (
                    <>
                        <RpSection title={`In this pack (${split.inPack.length})`} icon={BookmarkSimple}>
                            {split.inPack.length
                                ? <ul className="flex flex-col py-1">{split.inPack.map(x => <li key={x.place.id} className="py-1 text-sm text-rp-ink">{x.place.name}</li>)}</ul>
                                : <p className="py-2 text-sm text-rp-muted">None of these places came from this pack.</p>}
                        </RpSection>
                        {split.notInPack.length ? (
                            <RpSection title={`Not in this pack (${split.notInPack.length})`} icon={List}>
                                <p className="pt-2 text-xs text-rp-muted">A draft only plans places its pack knows. Add these to a trip instead.</p>
                                <ul className="flex flex-col py-1">{split.notInPack.map(p => <li key={p.id} className="py-1 text-sm text-rp-muted">{p.name}</li>)}</ul>
                            </RpSection>
                        ) : null}
                    </>
                ) : null}
            </div>
        </RpSheet>
    );
};

export default AddFromCollectionSheet;
