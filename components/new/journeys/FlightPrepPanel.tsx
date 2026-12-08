import React, { useEffect, useMemo, useState } from 'react';
import type { Transport } from '../../../types';
import {
    buildFlightChecklist,
    buildTravelDayTimeline,
    isInternationalFlight,
    type PrepOptions,
} from '../../../utils/flightPrep';
import { ArrowSquareOut, CheckSquare, Clock, Square } from '../../ui/hugeicons';
import { RpChip, RpSection } from '../ui';
import { cn } from '../../../utils/cn';

/**
 * Flight Preparation & Travel-Day Timeline Panel (`PREP-01`, `PREP-02`):
 * Provides estimated travel-day countdown steps, domestic/international/family/pet/accessibility
 * profile toggles, and persistent local checklist completion state with official guidance links.
 */

const CHECK_KEY = (flightId: string) => `wandergrid_flight_prep_checked_${flightId}`;

export const FlightPrepPanel: React.FC<{ flight: Transport }> = ({ flight }) => {
    const autoIntl = useMemo(() => isInternationalFlight(flight), [flight]);
    const [international, setInternational] = useState(autoIntl);
    const [checkedBag, setCheckedBag] = useState(false);
    const [hasInfantOrChild, setHasInfantOrChild] = useState(false);
    const [travelingWithPet, setTravelingWithPet] = useState(false);
    const [needsMobilityAssist, setNeedsMobilityAssist] = useState(false);
    const [transitMin, setTransitMin] = useState(45);
    const [checkedIds, setCheckedIds] = useState<Set<string>>(() => {
        try {
            const raw = localStorage.getItem(CHECK_KEY(flight.id));
            return raw ? new Set(JSON.parse(raw)) : new Set();
        } catch {
            return new Set();
        }
    });

    useEffect(() => {
        setInternational(autoIntl);
        try {
            const raw = localStorage.getItem(CHECK_KEY(flight.id));
            setCheckedIds(raw ? new Set(JSON.parse(raw)) : new Set());
        } catch {
            setCheckedIds(new Set());
        }
    }, [flight.id, autoIntl]);

    const toggleItem = (id: string) => {
        setCheckedIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) next.delete(id);
            else next.add(id);
            try { localStorage.setItem(CHECK_KEY(flight.id), JSON.stringify(Array.from(next))); } catch { /* ignore */ }
            return next;
        });
    };

    const opts: PrepOptions = {
        international,
        checkedBag,
        hasInfantOrChild,
        travelingWithPet,
        needsMobilityAssist,
        groundTransitMinutes: transitMin,
    };

    const timeline = useMemo(() => buildTravelDayTimeline(flight, opts), [flight, international, checkedBag, hasInfantOrChild, needsMobilityAssist, transitMin]);
    const checklist = useMemo(() => buildFlightChecklist(flight, opts), [flight, international, checkedBag, hasInfantOrChild, travelingWithPet, needsMobilityAssist]);

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Travel profile assumptions">
                <RpChip selected={international} onClick={() => setInternational(v => !v)}>International</RpChip>
                <RpChip selected={checkedBag} onClick={() => setCheckedBag(v => !v)}>Checked bag</RpChip>
                <RpChip selected={hasInfantOrChild} onClick={() => setHasInfantOrChild(v => !v)}>Family / infant</RpChip>
                <RpChip selected={travelingWithPet} onClick={() => setTravelingWithPet(v => !v)}>Pet</RpChip>
                <RpChip selected={needsMobilityAssist} onClick={() => setNeedsMobilityAssist(v => !v)}>Mobility assist</RpChip>
            </div>

            {timeline.length > 0 ? (
                <RpSection
                    title="Travel-day timeline"
                    icon={Clock}
                    action={
                        <label className="inline-flex items-center gap-1.5 text-2xs text-rp-muted">
                            <span>Airport commute:</span>
                            <select
                                value={transitMin}
                                onChange={e => setTransitMin(Number(e.target.value))}
                                aria-label="Airport commute minutes"
                                className="rounded bg-rp-inset px-1.5 py-0.5 text-2xs font-semibold text-rp-ink"
                            >
                                {[20, 30, 45, 60, 90, 120].map(m => <option key={m} value={m}>{m}m</option>)}
                            </select>
                        </label>
                    }
                >
                    <ul className="flex flex-col divide-y divide-rp-line">
                        {timeline.map(step => (
                            <li key={step.id} className="flex items-start justify-between gap-3 py-2 text-xs">
                                <div className="min-w-0">
                                    <div className="flex items-center gap-1.5">
                                        <span className="font-semibold text-rp-ink">{step.label}</span>
                                        <span className={cn(
                                            'rounded-full px-1.5 py-0.5 text-2xs font-medium',
                                            step.basis === 'estimate' ? 'bg-rp-inset text-rp-muted' : 'bg-rp-green/15 text-rp-green'
                                        )}>
                                            {step.basis === 'estimate' ? 'Est.' : 'Sched'}
                                        </span>
                                    </div>
                                    <p className="mt-0.5 text-rp-muted">{step.note}</p>
                                </div>
                                <span className="rp-tabular shrink-0 font-semibold text-rp-ink">{step.localTime}</span>
                            </li>
                        ))}
                    </ul>
                </RpSection>
            ) : (
                <p className="rounded-rp-inset bg-rp-inset/60 p-3 text-xs text-rp-muted">Add a departure date and time to generate a travel-day schedule.</p>
            )}

            <RpSection title={`Readiness checklist (${checklist.filter(c => checkedIds.has(c.id) || c.doneDefault).length}/${checklist.length})`} icon={CheckSquare}>
                <ul className="flex flex-col divide-y divide-rp-line">
                    {checklist.map(item => {
                        const checked = checkedIds.has(item.id);
                        return (
                            <li key={item.id} className="flex items-start gap-2.5 py-2 text-xs">
                                <button
                                    type="button"
                                    aria-pressed={checked}
                                    onClick={() => toggleItem(item.id)}
                                    className="inline-flex min-h-9 min-w-9 shrink-0 items-center justify-center rounded-full text-rp-ink hover:bg-rp-inset"
                                    aria-label={checked ? `Uncheck ${item.title}` : `Check ${item.title}`}
                                >
                                    {checked ? <CheckSquare size={16} className="text-rp-green" /> : <Square size={16} className="text-rp-muted" />}
                                </button>
                                <div className="min-w-0 flex-1">
                                    <p className={cn('font-medium text-rp-ink', checked && 'line-through opacity-70')}>{item.title}</p>
                                    <p className="mt-0.5 text-rp-muted">{item.detail}</p>
                                    {item.externalUrl ? (
                                        <a href={item.externalUrl} target="_blank" rel="noopener noreferrer" className="mt-1 inline-flex items-center gap-1 font-medium text-rp-ink underline-offset-4 hover:underline">
                                            {item.externalLabel || 'Official guidance'} <ArrowSquareOut size={11} aria-hidden />
                                        </a>
                                    ) : null}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            </RpSection>
        </div>
    );
};
