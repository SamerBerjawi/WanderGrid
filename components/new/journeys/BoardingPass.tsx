import React, { useState } from 'react';
import type { Carrier, Transport } from '../../../types';
import { maskLoyaltyNumber, programLabel, type WalletCard } from '../../../utils/loyalty';
import CardFlip from '../../kokonutui/card-flip';
import { CarrierCell, DelayChip, STATUS_LOOK, StatusPill } from './JourneyParts';
import { modeLook } from '../trips/transportModes';
import { formatDate, formatCurrency } from '../../../utils/formatters';
import { formatMinutes, journeyMinutes, journeyStatus, placeCode, placeName } from '../../../utils/journeysModel';
import { getFlightArrivalUtcMs, getFlightDepartureUtcMs } from '../../../utils/flightTime';
import { Airport, BookingTicket, DoorOpen, Eye, EyeSlash, Seat, type Icon } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

/**
 * The boarding pass of a journey: a Flick Card. The front is the pass (carrier, route, date, times,
 * length) in the colour of the journey's state; flip it (drag, tap or Enter) for the booking: reference,
 * seat, class, terminals and gates, aircraft or vehicle, and cost.
 */

const Field: React.FC<{ label: string; value?: React.ReactNode; icon?: Icon; onFill?: boolean; className?: string }> = ({ label, value, icon: IconC, onFill, className }) => (
    <div className={cn('flex min-w-0 flex-col', className)}>
        <dt className={cn('flex items-center gap-1 text-2xs', onFill ? 'opacity-70' : 'text-rp-muted')}>{IconC ? <IconC size={12} className={onFill ? undefined : 'text-rp-ochre'} aria-hidden /> : null}{label}</dt>
        <dd className="rp-tabular truncate text-sm font-medium">{value || '—'}</dd>
    </div>
);

/** Terminal and gate, each with its icon. */
const gate = (terminal?: string, g?: string): React.ReactNode => (terminal || g ? (
    <span className="inline-flex items-center gap-2">
        {terminal ? <span className="inline-flex items-center gap-1"><Airport size={13} className="text-rp-ochre" aria-hidden /><span className="sr-only">Terminal </span>{terminal}</span> : null}
        {g ? <span className="inline-flex items-center gap-1"><DoorOpen size={13} className="text-rp-ochre" aria-hidden /><span className="sr-only">Gate </span>{g}</span> : null}
    </span>
) : undefined);

const utcHm = (ms: number | null) => (ms != null && Number.isFinite(ms) ? `${new Date(ms).toISOString().slice(11, 16)}Z` : undefined);

export const BoardingPass: React.FC<{ t: Transport; brandfetchApiKey?: string; carriers?: Carrier[]; wallet?: WalletCard[]; showUtc?: boolean; className?: string }> = ({ t, brandfetchApiKey, carriers, wallet, showUtc = false, className }) => {
    const [revealNumbers, setRevealNumbers] = useState(false);
    const look = modeLook(t.mode);
    const status = journeyStatus(t);
    const fill = STATUS_LOOK[status.state];
    const minutes = journeyMinutes(t);
    // Airport codes are big; the names of land and sea places are set smaller so they fit.
    const big = t.mode === 'Flight';
    const crossesDay = Boolean(t.arrivalDate && t.departureDate && t.arrivalDate > t.departureDate);
    const depDisplay = showUtc ? (utcHm(getFlightDepartureUtcMs(t)) || t.departureTime) : t.departureTime;
    const arrDisplay = showUtc
        ? (utcHm(getFlightArrivalUtcMs(t)) || t.arrivalTime)
        : (t.arrivalTime ? `${t.arrivalTime}${crossesDay ? ' +1' : ''}` : undefined);

    const front = (
        <div className={cn('flex h-full flex-col gap-2 p-4', fill.fillText)}>
            <div className="flex items-center justify-between gap-2">
                <CarrierCell t={t} brandfetchApiKey={brandfetchApiKey} carriers={carriers} size="sm" tone={status.state === 'done' ? 'default' : 'onInk'} className="min-w-0" />
                <span className="flex shrink-0 items-center gap-1.5">
                    <DelayChip delay={status.delay} className="bg-rp-surface text-rp-ink" />
                    <StatusPill status={status} mode={t.mode} className={status.state === 'done' ? undefined : 'bg-rp-surface text-rp-ink'} />
                </span>
            </div>
            <div className="mt-auto flex items-center gap-3">
                <span className="flex flex-col">
                    <span className={cn('rp-tabular max-w-[7.5rem] truncate font-medium leading-none', big ? 'text-[2rem]' : 'text-xl')}>{placeCode(t.origin, t.mode)}</span>
                    <span className="mt-1 max-w-[6.5rem] truncate text-2xs opacity-70">{placeName(t.origin)}</span>
                </span>
                <span className="flex min-w-6 flex-1 items-center gap-1 opacity-80" aria-hidden>
                    <span className="h-px flex-1 border-t-2 border-dotted border-current" />
                    <look.icon size={18} />
                    <span className="h-px flex-1 border-t-2 border-dotted border-current" />
                </span>
                <span className="flex flex-col items-end text-right">
                    <span className={cn('rp-tabular max-w-[7.5rem] truncate font-medium leading-none', big ? 'text-[2rem]' : 'text-xl')}>{placeCode(t.destination, t.mode)}</span>
                    <span className="mt-1 max-w-[6.5rem] truncate text-2xs opacity-70">{placeName(t.destination)}</span>
                </span>
            </div>
            <div className="-mx-4 border-t border-dashed border-current opacity-30" aria-hidden />
            <dl className="grid grid-cols-4 gap-2">
                <Field label="Date" value={t.departureDate ? formatDate(t.departureDate, 'short') : 'Undated'} onFill />
                <Field label={showUtc ? 'Dep UTC' : 'Departs'} value={depDisplay} onFill />
                <Field label={showUtc ? 'Arr UTC' : 'Arrives'} value={arrDisplay} onFill />
                <Field label="Length" value={minutes ? formatMinutes(minutes) : undefined} onFill />
            </dl>
        </div>
    );

    const details: [string, React.ReactNode, Icon?][] = [
        ['Confirmation', t.confirmationCode ? (revealNumbers ? t.confirmationCode : '••••••') : undefined, BookingTicket],
        ['Seat', [t.seatNumber, t.seatType && t.seatType.toLowerCase()].filter(Boolean).join(' · '), Seat],
        ['Class', t.travelClass],
        ['Departure', gate(t.departureTerminal, t.departureGate)],
        ['Arrival', gate(t.arrivalTerminal, t.arrivalGate)],
        [t.mode === 'Flight' ? 'Aircraft' : 'Vehicle', [t.vehicleModel, t.tailNumber].filter(Boolean).join(' · ')],
        ['Cost', t.cost != null ? formatCurrency(t.cost) : undefined],
    ];
    const shown = details.filter(([, v]) => v);
    // Frequent-flyer numbers of the people on this flight, for the airline it is on.
    const miles = (wallet || []).map(c => ({ key: `${c.member.id}-${c.program.id}`, who: c.member.name.split(' ')[0], label: programLabel(c.program), number: c.program.number.trim(), tier: c.program.tier?.trim() }));

    const back = (
        <div className="flex h-full flex-col gap-3 p-4">
            <div className="flex items-center justify-between gap-2">
                <span className="text-2xs font-semibold uppercase tracking-[0.14em] text-rp-muted">Booking</span>
                <div className="flex items-center gap-2">
                    {(t.confirmationCode || miles.length > 0) ? (
                        <button
                            type="button"
                            onClick={e => { e.stopPropagation(); setRevealNumbers(r => !r); }}
                            aria-label={revealNumbers ? 'Mask sensitive booking details' : 'Reveal sensitive booking details'}
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                        >
                            {revealNumbers ? <EyeSlash size={11} aria-hidden /> : <Eye size={11} aria-hidden />}
                            {revealNumbers ? 'Hide' : 'Show'}
                        </button>
                    ) : null}
                    <span className="rp-tabular text-xs text-rp-muted">{placeCode(t.origin, t.mode)} → {placeCode(t.destination, t.mode)}</span>
                </div>
            </div>
            {shown.length ? (
                <dl className="grid grid-cols-3 gap-x-3 gap-y-3">
                    {shown.map(([label, value, icon]) => <Field key={label} label={label} value={value} icon={icon} className={label === 'Confirmation' ? 'col-span-2' : undefined} />)}
                </dl>
            ) : miles.length === 0 ? (
                <p className="my-auto text-center text-sm text-rp-muted">No booking details yet. Edit the flight to add them.</p>
            ) : null}
            {miles.length ? (
                <dl className="mt-auto grid gap-1.5 border-t border-dashed border-rp-line pt-2.5" aria-label="Frequent flyer numbers">
                    <div className="flex items-center justify-between gap-2">
                        <span className="text-2xs font-medium text-rp-muted">Frequent flyer</span>
                        <button
                            type="button"
                            onClick={e => { e.stopPropagation(); setRevealNumbers(r => !r); }}
                            aria-label={revealNumbers ? 'Mask loyalty numbers' : 'Reveal loyalty numbers'}
                            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-2xs font-medium text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                        >
                            {revealNumbers ? <EyeSlash size={11} aria-hidden /> : <Eye size={11} aria-hidden />}
                            {revealNumbers ? 'Hide' : 'Show'}
                        </button>
                    </div>
                    {miles.slice(0, 3).map(m => (
                        <div key={m.key} className="flex items-baseline justify-between gap-3 text-xs">
                            <dt className="min-w-0 truncate text-rp-muted">{miles.length > 1 ? `${m.who} · ` : ''}{m.label}{m.tier ? ` · ${m.tier}` : ''}</dt>
                            <dd className="rp-tabular shrink-0 font-mono font-medium tracking-wide text-rp-ink">{revealNumbers ? m.number : maskLoyaltyNumber(m.number)}</dd>
                        </div>
                    ))}
                    {miles.length > 3 ? <p className="text-2xs text-rp-muted">and {miles.length - 3} more</p> : null}
                </dl>
            ) : null}
            <p className="mt-auto pt-1 text-center text-2xs text-rp-muted">Itinerary card · not an airline boarding pass</p>
        </div>
    );

    return (
        <div className={cn('flex justify-center', className)}>
            <CardFlip
                front={front}
                back={back}
                label={`Itinerary card, ${t.origin} to ${t.destination}`}
                className="aspect-[16/10] w-full max-w-[23rem] rounded-rp-tile"
                faceClassName={cn('rounded-rp-tile border-0 rp-shadow-raised', fill.fill, status.state === 'done' && 'border border-rp-line')}
                backFaceClassName="border border-rp-line bg-rp-surface text-rp-ink"
            />
        </div>
    );
};
