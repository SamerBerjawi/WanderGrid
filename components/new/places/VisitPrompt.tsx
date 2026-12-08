import React, { useState } from 'react';
import type { LinkedTripItem, VisitOutcome } from '../../../backend_files/places/visitCore.mjs';
import { errorMessage, toast } from '../../../services/toast';
import { formatDate } from '../../../utils/formatters';
import { cn } from '../../../utils/cn';

const SMALL = 'inline-flex min-h-11 items-center justify-center rounded-full px-3 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const KIND = { activity: 'Activity', stop: 'Stop', stay: 'Stay' } as const;

/**
 * "Did you go?" for one trip item linked to a place, after the item's date (WG-04). The member answers; nothing is
 * recorded until they do, so an old trip never counts as visited on its own.
 */
export const VisitPrompt: React.FC<{
    item: LinkedTripItem;
    /** The place's name when the row is shown outside its place (Visits view, trip page). */
    placeName?: string;
    showTrip?: boolean;
    onAnswer: (item: LinkedTripItem, outcome: VisitOutcome) => Promise<unknown>;
}> = ({ item, placeName, showTrip = true, onAnswer }) => {
    const [busy, setBusy] = useState(false);
    const answer = async (outcome: VisitOutcome) => {
        setBusy(true);
        try {
            await onAnswer(item, outcome);
            toast.success(outcome === 'visited' ? 'Added to your visits.' : 'Noted.');
        } catch (err) {
            toast.error(errorMessage(err, "Couldn't save your answer."));
            setBusy(false);
        }
    };
    const title = placeName || item.name;
    return (
        <li className="flex flex-col gap-2 border-t border-rp-line py-3 first:border-t-0 sm:flex-row sm:items-center sm:justify-between">
            <span className="flex min-w-0 flex-col">
                <span className="truncate text-sm font-medium text-rp-ink">{title}</span>
                <span className="truncate text-xs text-rp-muted">
                    {[KIND[item.kind], placeName && item.name && item.name !== placeName ? item.name : '', formatDate(item.date, 'short-with-year'), showTrip ? item.tripName : ''].filter(Boolean).join(' · ')}
                </span>
            </span>
            <span role="group" aria-label={`Did you go to ${title}?`} className="flex shrink-0 flex-wrap gap-2">
                <button type="button" disabled={busy} className={cn(SMALL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} onClick={() => void answer('visited')}>Yes, I went</button>
                <button type="button" disabled={busy} className={cn(SMALL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => void answer('skipped')}>Skipped</button>
                <button type="button" disabled={busy} className={cn(SMALL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => void answer('canceled')}>Didn't happen</button>
            </span>
        </li>
    );
};
