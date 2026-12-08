import React, { useEffect, useMemo, useState } from 'react';
import type { ChangeRecord, LeaveEntry, Trip, User } from '../../../types';
import { RpSection, RpSheet } from '../ui';
import { RP_FIELD } from '../fields';
import ParticleButton from '../../kokonutui/particle-button';
import { ArrowCounterClockwise, Info, Lock, Warning } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';
import { errorMessage } from '../../../services/toast';
import { shiftDate } from '../../../utils/tripItinerary';
import { dayText, daysBetween, FIXED_TEXT, planShift, type ShiftItem, type ShiftItemKind, type ShiftPreset } from '../../../utils/tripShift';
import { lastUndoable, type Proposal, type ProposalConflict } from '../../../utils/proposal';
import { todayISO } from '../../../utils/tripsModel';


interface ShiftDatesSheetProps {
    trip: Trip | null;
    preset: ShiftPreset | null;
    leave: LeaveEntry[];
    users: Pick<User, 'id' | 'name' | 'leaveApproval'>[];
    onClose: () => void;
    onApply: (proposal: Proposal) => Promise<ChangeRecord>;
    onUndo: (recordId: string) => Promise<unknown>;
}

const KIND_TITLE: Record<ShiftItemKind, string> = { leg: 'Legs', stay: 'Stays', activity: 'Activities', leave: 'Leave' };
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const DATE = cn(RP_FIELD, 'rp-date rp-tabular');

const Note: React.FC<{ c: ProposalConflict }> = ({ c }) => (
    <li className={cn('flex items-start gap-2 rounded-rp-inset px-3 py-2 text-sm', c.severity === 'info' ? 'bg-rp-inset text-rp-muted' : 'bg-rp-mustard/25 text-rp-ink')}>
        {c.severity === 'info' ? <Info size={16} className="mt-0.5 shrink-0 text-rp-muted" aria-hidden /> : <Warning size={16} className="mt-0.5 shrink-0 text-rp-ochre" aria-hidden />}
        <span>{c.message}</span>
    </li>
);

/**
 * WG-10 (UI decision 369): moving a trip's dates as a previewed proposal. Flexible items move; booked, referenced or
 * timed items (C-03) and approved leave keep their dates unless ticked; the checks list what the move would make
 * worse. Nothing is saved until "Move"; the change goes into the trip's history and can be undone.
 */
export type { ShiftPreset };

export const ShiftDatesSheet: React.FC<ShiftDatesSheetProps> = ({ trip, preset, leave, users, onClose, onApply, onUndo }) => {
    const open = Boolean(trip && preset);
    const [start, setStart] = useState('');
    const [choices, setChoices] = useState<Record<string, boolean>>({});
    const [madeAt, setMadeAt] = useState(() => Date.now());
    const [proposalId, setProposalId] = useState(() => crypto.randomUUID());
    const [error, setError] = useState('');

    useEffect(() => {
        if (!open || !trip || !preset) return;
        setStart(preset.moveTripDates ? trip.startDate : '');
        setChoices({});
        setError('');
        setMadeAt(Date.now());
        setProposalId(crypto.randomUUID());
    }, [open, trip?.id, preset]); // eslint-disable-line react-hooks/exhaustive-deps

    const days = preset?.moveTripDates ? daysBetween(trip?.startDate, start) : preset?.days || 0;
    const preview = useMemo(() => (trip && preset ? planShift({
        trip, days, moveTripDates: preset.moveTripDates, leave, users, choices, keep: preset.keep, today: todayISO(), now: madeAt, id: proposalId,
    }) : null), [trip, preset, days, leave, users, choices, madeAt, proposalId]);

    const choose = (key: string, move: boolean) => { setChoices(c => ({ ...c, [key]: move })); setMadeAt(Date.now()); };
    const groups = useMemo(() => {
        const out = new Map<ShiftItemKind, ShiftItem[]>();
        preview?.items.forEach(i => out.set(i.kind, [...(out.get(i.kind) || []), i]));
        return [...out.entries()];
    }, [preview]);
    const byItem = (key: string) => preview?.proposal.conflicts.filter(c => c.itemKey === key && (c.kind === 'fixed' || c.kind === 'leave' || c.kind === 'clock' || c.kind === 'past' || c.kind === 'outside')) || [];
    const general = preview?.proposal.conflicts.filter(c => !c.itemKey) || [];
    const moving = preview?.items.filter(i => i.move).length || 0;
    const undoable = trip ? lastUndoable(trip) : undefined;

    const apply = async () => {
        if (!preview) return;
        setError('');
        try {
            await onApply(preview.proposal);
            onClose();
        } catch (e) {
            setError(errorMessage(e, "The move wasn't saved. Nothing changed."));
            setMadeAt(Date.now());
            setProposalId(crypto.randomUUID());
            throw e;
        }
    };

    const label = !days ? 'Nothing to move' : preset?.moveTripDates ? 'Move the trip' : `Move ${plural(moving, 'item')}`;

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Move dates"
            subtitle={trip?.name}
            width={460}
            footer={
                <>
                    <button type="button" onClick={onClose} className="inline-flex min-h-11 items-center rounded-full bg-rp-inset px-5 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">{preset?.moveTripDates ? 'Cancel' : 'Keep them'}</button>
                    <ParticleButton onClick={apply} disabled={!days || (!preset?.moveTripDates && !moving)} pendingLabel="Moving" successLabel="Moved" errorLabel="Couldn't move">
                        {label}
                    </ParticleButton>
                </>
            }
        >
            {trip && preset && preview ? (
                <div className="flex flex-col gap-4" data-testid="shift-sheet">
                    {error ? <p role="alert" className="text-sm text-rp-rust">{error}</p> : null}
                    {preset.moveTripDates ? (
                        <label className="flex flex-col gap-1 text-sm text-rp-ink">
                            New start date
                            <input type="date" className={DATE} value={start} onChange={e => { setStart(e.target.value); setMadeAt(Date.now()); }} />
                            <span className="rp-tabular text-xs text-rp-muted">
                                {days ? `${plural(Math.abs(days), 'day')} ${days > 0 ? 'later' : 'earlier'}: ${dayText(shiftDate(trip.startDate, days))} to ${dayText(shiftDate(trip.endDate || trip.startDate, days))}` : 'Pick a new start date to see what moves.'}
                            </span>
                        </label>
                    ) : (
                        <p className="text-sm text-rp-ink">
                            The trip now starts {plural(Math.abs(days), 'day')} {days > 0 ? 'later' : 'earlier'}. Choose what moves with it; nothing on it has moved yet.
                        </p>
                    )}

                    {days ? (
                        <>
                            <p className="text-sm text-rp-muted">
                                {plural(moving, 'item')} of {preview.items.length} move{moving === 1 ? 's' : ''}. Booked items keep their dates unless you tick them, and moving one here doesn't change the booking itself.
                                {preview.alongside.days || preview.alongside.stops > 1 ? ` ${[preview.alongside.days && plural(preview.alongside.days, 'planned day'), preview.alongside.stops > 1 && plural(preview.alongside.stops, 'stop')].filter(Boolean).join(' and ')} move too.` : ''}
                            </p>
                            {groups.map(([kind, rows]) => (
                                <RpSection key={kind} title={KIND_TITLE[kind]}>
                                    <ul className="flex flex-col gap-1">
                                        {rows.map(i => (
                                            <li key={i.key} className="flex flex-col gap-1 rounded-rp-inset bg-rp-inset/60 px-3 py-2">
                                                <label className="flex min-h-9 items-center gap-3 text-sm text-rp-ink">
                                                    <input type="checkbox" checked={i.move} onChange={e => choose(i.key, e.target.checked)} className="size-5 shrink-0 accent-rp-ink" />
                                                    <span className="min-w-0 flex-1 truncate">{i.label}</span>
                                                    <span className="rp-tabular shrink-0 text-xs text-rp-muted">{i.move ? `${dayText(i.from)} to ${dayText(i.to)}` : dayText(i.from)}</span>
                                                </label>
                                                {i.fixed ? (
                                                    <span className="flex items-center gap-1 pl-8 text-xs text-rp-muted"><Lock size={12} aria-hidden />Fixed: {FIXED_TEXT[i.fixed]}</span>
                                                ) : null}
                                                {byItem(i.key).filter(c => c.kind !== 'fixed').map((c, n) => (
                                                    <span key={n} className={cn('pl-8 text-xs', c.severity === 'info' ? 'text-rp-muted' : 'text-rp-ink')}>{c.message}</span>
                                                ))}
                                            </li>
                                        ))}
                                    </ul>
                                </RpSection>
                            ))}
                            {general.length ? (
                                <RpSection title="Check before moving">
                                    <ul className="flex flex-col gap-1" aria-label="Check before moving">{general.map((c, n) => <Note key={n} c={c} />)}</ul>
                                </RpSection>
                            ) : null}
                        </>
                    ) : null}

                    {trip.plan?.history?.length ? (
                        <RpSection title="Recent changes">
                            <ul className="flex flex-col gap-1">
                                {[...trip.plan.history].reverse().slice(0, 5).map(r => (
                                    <li key={r.id} className="flex items-center gap-3 rounded-rp-inset bg-rp-inset/60 px-3 py-2 text-sm">
                                        <span className="min-w-0 flex-1">
                                            <span className="block text-rp-ink">{r.summary}</span>
                                            <span className="rp-tabular text-xs text-rp-muted">{new Date(r.appliedAt).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}{r.undoneAt ? ' · undone' : ''}</span>
                                        </span>
                                        {undoable?.id === r.id ? (
                                            <button type="button" onClick={() => { setError(''); void onUndo(r.id).catch(e => setError(errorMessage(e, "The undo wasn't saved."))); }} className="inline-flex min-h-9 items-center gap-1 rounded-full bg-rp-surface px-3 text-xs font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">
                                                <ArrowCounterClockwise size={12} aria-hidden />Undo
                                            </button>
                                        ) : null}
                                    </li>
                                ))}
                            </ul>
                        </RpSection>
                    ) : null}
                </div>
            ) : null}
        </RpSheet>
    );
};

export default ShiftDatesSheet;
