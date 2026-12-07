import React, { useMemo, useState } from 'react';
import type { VisitOutcome } from '../../../backend_files/places/visitCore.mjs';
import { visitYear } from '../../../backend_files/places/visitCore.mjs';
import type { PlaceRecord } from '../../../services/places';
import type { PlacesData } from '../../../hooks/usePlaces';
import { foldName } from '../../../backend_files/places/placeCore.mjs';
import { RpChip, RpEmpty } from '../ui';
import { Star } from '../../ui/hugeicons';
import { VisitPrompt } from './VisitPrompt';
import { OUTCOME_ICON, OUTCOME_LABEL, visitDateLabel } from './visitUi';
import { whereOf } from './placeUi';

/**
 * The Visits view of the Places tab (WG-04): "Did you go?" for past trip items linked to a place, then the member's
 * own visits by year, newest first. Planned trip items are not visits and are not listed here.
 */
export const VisitsPanel: React.FC<{ data: PlacesData; query: string; onOpen: (place: PlaceRecord) => void }> = ({ data, query, onOpen }) => {
    const [outcome, setOutcome] = useState<VisitOutcome | null>(null);
    const placeOf = (id: string) => data.byId.get(data.resolveId(id));
    const q = foldName(query);
    const matches = (p?: PlaceRecord) => !q || (!!p && [p.name, ...(p.aliases || []), p.locality || ''].some(n => foldName(n).includes(q)));

    const years = useMemo(() => {
        const out = new Map<string, typeof data.visits>();
        for (const v of [...data.visitsByPlace.values()].flat().sort((a, b) => b.date.localeCompare(a.date) || (b.time || '').localeCompare(a.time || ''))) {
            if (outcome && v.outcome !== outcome) continue;
            if (!matches(placeOf(v.placeId))) continue;
            const y = String(visitYear(v) ?? '');
            out.set(y, [...(out.get(y) || []), v]);
        }
        return [...out.entries()];
    }, [data.visitsByPlace, outcome, q]); // eslint-disable-line react-hooks/exhaustive-deps
    const prompts = data.status.prompts.filter(i => matches(placeOf(i.placeId)));
    const tripName = (id?: string | null) => (id ? data.trips.find(t => t.id === id)?.name : undefined);

    return (
        <div className="flex flex-col gap-4">
            {prompts.length ? (
                <section aria-labelledby="visits-prompts" className="rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                    <h3 id="visits-prompts" className="text-sm font-semibold text-rp-ink">Did you go?</h3>
                    <p className="text-xs text-rp-muted">Places on your past trips. Nothing counts as visited until you say so.</p>
                    <ul className="mt-1">
                        {prompts.slice(0, 20).map(i => <VisitPrompt key={`${i.tripId}/${i.itemId}`} item={i} placeName={placeOf(i.placeId)?.name || i.name} onAnswer={data.answer} />)}
                    </ul>
                    {prompts.length > 20 ? <p className="pt-2 text-xs text-rp-muted">{prompts.length - 20} more: answer these first.</p> : null}
                </section>
            ) : null}

            <div role="group" aria-label="Filter visits" className="-m-1 flex gap-2 overflow-x-auto p-1 [scrollbar-width:none]">
                <RpChip selected={!outcome} onClick={() => setOutcome(null)}>All</RpChip>
                {(['visited', 'skipped', 'canceled'] as const).map(o => <RpChip key={o} selected={outcome === o} onClick={() => setOutcome(outcome === o ? null : o)}>{OUTCOME_LABEL[o]}</RpChip>)}
            </div>

            {years.length === 0 ? (
                <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">
                    <RpEmpty title={data.visits.length ? 'No visits match' : 'No visits yet'}>
                        {data.visits.length ? 'Try another filter or name.' : 'Open a place and add a visit, or answer "Did you go?" for places on your past trips.'}
                    </RpEmpty>
                </div>
            ) : years.map(([year, list]) => (
                <section key={year} aria-label={year || 'Undated'} className="flex flex-col gap-2">
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-rp-muted rp-tabular">{year || 'Undated'} · {list.length}</h3>
                    <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                        {list.map(v => {
                            const p = placeOf(v.placeId);
                            const IconC = OUTCOME_ICON[v.outcome];
                            return (
                                <li key={v.id}>
                                    <button
                                        type="button"
                                        disabled={!p}
                                        onClick={() => p && onOpen(p)}
                                        className="flex min-h-16 w-full items-center gap-3 rounded-rp-tile bg-rp-surface p-3 text-left rp-shadow-rest outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                    >
                                        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-rp-inset"><IconC size={18} className={v.outcome === 'visited' ? 'text-rp-green' : 'text-rp-muted'} aria-hidden /></span>
                                        <span className="flex min-w-0 flex-1 flex-col">
                                            <span className="truncate text-sm font-medium text-rp-ink">{p?.name || 'Place not found'}</span>
                                            <span className="truncate text-xs text-rp-muted">{[visitDateLabel(v), v.outcome !== 'visited' ? OUTCOME_LABEL[v.outcome] : '', tripName(v.tripId) || (p ? whereOf(p) : '')].filter(Boolean).join(' · ')}</span>
                                        </span>
                                        {v.rating ? <span className="flex shrink-0 items-center gap-0.5 text-xs text-rp-ink rp-tabular"><Star size={14} weight="fill" className="text-rp-ochre" aria-hidden />{v.rating}<span className="sr-only"> of 5</span></span> : null}
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </section>
            ))}
        </div>
    );
};
