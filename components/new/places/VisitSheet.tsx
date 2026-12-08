import React, { useEffect, useState } from 'react';
import type { VisitOutcome, VisitPrecision, VisitRecord } from '../../../backend_files/places/visitCore.mjs';
import { VISIT_OUTCOMES } from '../../../backend_files/places/visitCore.mjs';
import type { PlaceRecord } from '../../../services/places';
import type { PlacesData } from '../../../hooks/usePlaces';
import { errorMessage, toast } from '../../../services/toast';
import { todayISO } from '../../../utils/tripsModel';
import { RpChip, RpSheet } from '../ui';
import { RP_FIELD, RpField } from '../fields';
import { Star, Trash } from '../../ui/hugeicons';
import { OUTCOME_LABEL } from './visitUi';
import { cn } from '../../../utils/cn';

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const PRECISION_LABEL: Record<VisitPrecision, string> = { day: 'Day', month: 'Month', year: 'Year only' };

/** Converts a date between precisions, keeping what is known. */
const toPrecision = (date: string, p: VisitPrecision) => {
    const [y = String(new Date().getFullYear()), m = '01', d = '01'] = (date || todayISO()).split('-');
    return p === 'year' ? y : p === 'month' ? `${y}-${m}` : `${y}-${m}-${d}`;
};

/**
 * Adds or edits one visit (WG-04): what happened (visited, skipped, canceled), when (a day, a month or only a year),
 * and for a visit that happened, a rating and a note. A visit belongs to the member alone.
 */
export const VisitSheet: React.FC<{
    place: PlaceRecord | null;
    /** The visit to edit; absent to add one. */
    visit?: VisitRecord | null;
    onClose: () => void;
    data: PlacesData;
}> = ({ place, visit, onClose, data }) => {
    const [outcome, setOutcome] = useState<VisitOutcome>('visited');
    const [precision, setPrecision] = useState<VisitPrecision>('day');
    const [date, setDate] = useState(todayISO());
    const [time, setTime] = useState('');
    const [rating, setRating] = useState<number | undefined>();
    const [note, setNote] = useState('');
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!place) return;
        setOutcome(visit?.outcome || 'visited');
        setPrecision(visit?.precision || 'day');
        setDate(visit?.date || todayISO());
        setTime(visit?.time || '');
        setRating(visit?.rating ?? undefined);
        setNote(visit?.note || '');
    }, [place?.id, visit?.id, visit?.version]); // eslint-disable-line react-hooks/exhaustive-deps

    if (!place) return <RpSheet open={false} onClose={onClose} title="">{null}</RpSheet>;

    const valid = precision === 'year' ? /^\d{4}$/.test(date) : precision === 'month' ? /^\d{4}-\d{2}$/.test(date) : /^\d{4}-\d{2}-\d{2}$/.test(date);
    const save = async () => {
        setBusy(true);
        try {
            const fields = {
                placeId: visit?.placeId || place.id,
                outcome,
                precision,
                date,
                time: precision === 'day' && time ? time : null,
                rating: outcome === 'visited' ? rating ?? null : null,
                note: note.trim() || null,
            };
            if (visit) await data.updateVisit({ ...visit, ...fields });
            else await data.addVisit({ ...fields, source: 'manual' });
            onClose();
        } catch (err) {
            toast.error(errorMessage(err, "Couldn't save the visit."));
        } finally {
            setBusy(false);
        }
    };
    const remove = async () => {
        if (!visit) return;
        setBusy(true);
        try { await data.removeVisit(visit); onClose(); } catch (err) { toast.error(errorMessage(err, "Couldn't remove the visit.")); } finally { setBusy(false); }
    };

    return (
        <RpSheet
            open
            onClose={onClose}
            title={visit ? 'Edit visit' : 'Add a visit'}
            subtitle={place.name}
            footer={
                <>
                    {visit ? (
                        <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')} disabled={busy} onClick={() => void remove()}>
                            <Trash size={16} aria-hidden /> Remove
                        </button>
                    ) : null}
                    <button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')} disabled={busy || !valid} onClick={() => void save()}>Save visit</button>
                </>
            }
        >
            <div className="flex flex-col gap-4">
                <div role="group" aria-label="What happened" className="flex flex-wrap gap-2">
                    {VISIT_OUTCOMES.map(o => <RpChip key={o} selected={outcome === o} onClick={() => setOutcome(o)}>{OUTCOME_LABEL[o]}</RpChip>)}
                </div>
                <div role="group" aria-label="How exact is the date" className="flex flex-wrap gap-2">
                    {(['day', 'month', 'year'] as const).map(p => (
                        <RpChip key={p} selected={precision === p} onClick={() => { setPrecision(p); setDate(toPrecision(date, p)); }}>{PRECISION_LABEL[p]}</RpChip>
                    ))}
                </div>
                <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-3">
                    <RpField label={precision === 'year' ? 'Year' : precision === 'month' ? 'Month' : 'Date'}>
                        {id => precision === 'year'
                            ? <input id={id} value={date} onChange={e => setDate(e.target.value.replace(/\D/g, '').slice(0, 4))} inputMode="numeric" className={RP_FIELD} autoComplete="off" />
                            : <input id={id} type={precision === 'month' ? 'month' : 'date'} value={date} onChange={e => setDate(e.target.value)} className={RP_FIELD} />}
                    </RpField>
                    {precision === 'day' ? (
                        <RpField label="Time (optional)">{id => <input id={id} type="time" value={time} onChange={e => setTime(e.target.value)} className={RP_FIELD} />}</RpField>
                    ) : null}
                </div>
                {outcome === 'visited' ? (
                    <div role="group" aria-label="Rating for this visit" className="flex flex-wrap gap-1">
                        {[1, 2, 3, 4, 5].map(n => (
                            <button
                                key={n}
                                type="button"
                                aria-label={`${n} of 5`}
                                aria-pressed={rating === n}
                                onClick={() => setRating(rating === n ? undefined : n)}
                                className="flex size-11 items-center justify-center rounded-full outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                <Star size={20} weight={rating !== undefined && n <= rating ? 'fill' : 'regular'} className={rating !== undefined && n <= rating ? 'text-rp-ochre' : 'text-rp-muted'} aria-hidden />
                            </button>
                        ))}
                    </div>
                ) : null}
                <RpField label="Note">{id => <textarea id={id} value={note} onChange={e => setNote(e.target.value)} rows={3} maxLength={2000} className={cn(RP_FIELD, 'resize-none py-2.5')} />}</RpField>
                <p className="text-xs text-rp-muted">Only you see your visits.</p>
            </div>
        </RpSheet>
    );
};
