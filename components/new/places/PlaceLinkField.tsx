import React, { useState } from 'react';
import { usePlaces } from '../../../hooks/usePlaces';
import { PlacePickerSheet, type PlaceSeed } from './PlacePickerSheet';
import { LinkSimple, MapPin, X } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

const PILL = 'inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted';

/**
 * Links a trip item (stay, activity, stop) to a shared place (WG-03). The item keeps its own name and position; the
 * link only says which saved place it is, so the same place can be found across trips.
 */
export const PlaceLinkField: React.FC<{
    placeId?: string;
    seed: PlaceSeed;
    onChange: (placeId: string | undefined) => void;
}> = ({ placeId, seed, onChange }) => {
    const [open, setOpen] = useState(false);
    const data = usePlaces(open || Boolean(placeId), { withTrips: false });
    const linked = placeId ? data.byId.get(placeId) : undefined;

    return (
        <div className="flex flex-wrap items-center gap-2 py-2">
            {placeId ? (
                <>
                    <span className="inline-flex min-h-11 min-w-0 items-center gap-2 rounded-full bg-rp-green/15 px-4 text-sm font-medium text-rp-ink">
                        <MapPin size={16} className="shrink-0 text-rp-green" aria-hidden />
                        <span className="truncate">{linked ? linked.name : data.loading ? 'Linked place' : 'Linked place (merged or not found)'}</span>
                    </span>
                    <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => setOpen(true)}>Change</button>
                    <button type="button" aria-label="Remove the place link" className={cn(PILL, 'bg-rp-inset px-3 text-rp-ink hover:bg-rp-line')} onClick={() => onChange(undefined)}>
                        <X size={16} aria-hidden />
                    </button>
                </>
            ) : (
                <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => setOpen(true)} disabled={!seed.name.trim()}>
                    <LinkSimple size={16} aria-hidden /> Link to a saved place
                </button>
            )}
            <PlacePickerSheet open={open} onClose={() => setOpen(false)} data={data} seed={open ? seed : null} mode="link" onPicked={p => onChange(p.id)} />
        </div>
    );
};
