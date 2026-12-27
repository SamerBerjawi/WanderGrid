import React from 'react';
import type { Transport } from '../../../types';
import { AirplaneLanding, AirplaneTilt, Broadcast, CheckCircle, Clock, Warning, XCircle, type Icon } from '../../ui/hugeicons';
import { modeLook } from '../trips/transportModes';
import { carrierLabel, formatMinutes, isIndependent, journeyStatus, placeCode, placeName, type JourneyRecord, type JourneyState, type JourneyStatus } from '../../../utils/journeysModel';
import { getFlightDepartureUtcMs } from '../../../utils/flightTime';
import { formatDate } from '../../../utils/formatters';
import { cn } from '../../../utils/cn';
import type { Carrier } from '../../../types';
import { RpCarrierLogo } from '../CarrierLogos';

/** Small pieces shared by the journey table, board and sheet (Flights now, Road trips next). */

interface StatusLook { icon: Icon; pill: string; /** The colour a filled card takes for this state. */ fill: string; fillText: string }

/**
 * One colour per state, as everywhere on the New pages: green is booked and coming, ink is under way,
 * white with a tick is done, rust is cancelled (decision 3). Class names are written out for Tailwind.
 */
export const STATUS_LOOK: Record<JourneyState, StatusLook> = {
    scheduled: { icon: Clock, pill: 'bg-rp-green text-rp-paper', fill: 'bg-rp-green', fillText: 'text-rp-paper' },
    travelling: { icon: AirplaneTilt, pill: 'bg-rp-ink text-rp-on-ink', fill: 'bg-rp-ink', fillText: 'text-rp-on-ink' },
    done: { icon: CheckCircle, pill: 'bg-rp-inset text-rp-ink', fill: 'bg-rp-surface', fillText: 'text-rp-ink' },
    cancelled: { icon: XCircle, pill: 'bg-rp-rust text-rp-paper', fill: 'bg-rp-rust', fillText: 'text-rp-paper' },
};

export const StatusPill: React.FC<{ status: JourneyStatus; className?: string; mode?: Transport['mode'] }> = ({ status, className, mode }) => {
    const look = STATUS_LOOK[status.state];
    const Glyph = status.state === 'done' && mode === 'Flight' ? AirplaneLanding : look.icon;
    return (
        <span className={cn('inline-flex min-h-6 items-center gap-1 whitespace-nowrap rounded-full pr-2.5 pl-2 text-2xs font-semibold', look.pill, className)}>
            <Glyph size={12} className={status.state === 'done' ? 'text-rp-green' : undefined} aria-hidden />
            {status.label}
        </span>
    );
};

/** "+25 min" in rust with warning icon when late, "−5 min" in green with check icon when early; nothing within five minutes. */
export const DelayChip: React.FC<{ delay: number; className?: string }> = ({ delay, className }) => {
    if (Math.abs(delay) <= 5) return null;
    const isLate = delay > 0;
    const absDelay = Math.abs(delay);
    const Glyph = isLate ? Warning : CheckCircle;
    return (
        <span
            aria-label={isLate ? `Delayed ${absDelay} minutes` : `Early ${absDelay} minutes`}
            className={cn(
                'rp-tabular inline-flex min-h-6 items-center gap-1 whitespace-nowrap rounded-full px-2 text-2xs font-semibold',
                isLate ? 'bg-rp-rust/15 text-rp-rust' : 'bg-rp-green/15 text-rp-green',
                className,
            )}
        >
            <Glyph size={11} aria-hidden />
            {isLate ? '+' : '−'}{absDelay} min
        </span>
    );
};

/** The carrier's logo (or the mode's default icon) beside its name and the journey number. */
export const CarrierCell: React.FC<{ t: Transport; brandfetchApiKey?: string; carriers?: Carrier[]; size?: 'sm' | 'md'; /** `onInk` for text on an ink fill. */ tone?: 'default' | 'onInk'; className?: string }> = ({ t, brandfetchApiKey, carriers, size = 'md', tone = 'default', className }) => {
    const look = modeLook(t.mode);
    return (
        <span className={cn('flex min-w-0 items-center gap-3', className)}>
            <RpCarrierLogo provider={t.provider} identifier={t.identifier} src={t.logoUrl} brandfetchApiKey={brandfetchApiKey} carriers={carriers} fallback={look.icon} iconClassName={look.text} size={size} />
            <span className="flex min-w-0 flex-col">
                <span className={cn('truncate text-sm font-medium', tone === 'onInk' ? 'text-rp-on-ink' : 'text-rp-ink')}>{carrierLabel(t) || look.label}</span>
                <span className={cn('rp-tabular flex min-w-0 items-center gap-1 text-xs', tone === 'onInk' ? 'text-rp-on-ink/70' : 'text-rp-muted')}>
                    <span className="truncate">{t.identifier || look.label}</span>
                    {t.liveDataSource ? <span className="inline-flex shrink-0" title={`Live flight data (${t.liveDataSource})`}><Broadcast size={12} className="text-rp-green" aria-label="Live flight data" role="img" /></span> : null}
                </span>
            </span>
        </span>
    );
};

/** Colour of a layover chip: green under 3 hours, yellow from 3 to 5, rust over 5. A stay of a day or more is neutral. */
export const layoverTone = (minutes: number): string =>
    minutes > 24 * 60 ? 'bg-rp-inset text-rp-ink'
        : minutes < 180 ? 'bg-rp-green text-rp-paper'
        : minutes <= 300 ? 'bg-rp-mustard text-rp-on-mustard'
        : 'bg-rp-rust text-rp-paper';

/** "in 3 days", "in 5h 20m", "Now"; empty without a departure time. */
export const departsIn = (depMs: number | null, now: number): string => {
    if (depMs == null) return '';
    const minutes = Math.round((depMs - now) / 60_000);
    if (minutes <= 0) return 'Now';
    return minutes < 48 * 60 ? `in ${formatMinutes(minutes)}` : `in ${Math.round(minutes / 1440)} days`;
};

/**
 * One upcoming flight as a schedule line: date and time | carrier logo, route and who/what | countdown.
 * Shared by Briefing and the Live Board so both read the same way.
 */
export const FlightScheduleRow: React.FC<{
    rec: JourneyRecord;
    now: number;
    onOpen: (rec: JourneyRecord) => void;
    brandfetchApiKey?: string;
    carriers?: Carrier[];
    /** Adds the status pill beside the countdown. */
    showStatus?: boolean;
}> = ({ rec, now, onOpen, brandfetchApiKey, carriers, showStatus }) => {
    const f = rec.flight;
    const look = modeLook(f.mode);
    const st = journeyStatus(f, now);
    const thisYear = new Date(now).getFullYear();
    const dateLabel = f.departureDate
        ? formatDate(f.departureDate, f.departureDate.startsWith(String(thisYear)) ? 'short' : 'short-with-year')
        : 'Undated';
    const meta = [carrierLabel(f), f.identifier, isIndependent(rec.trip.id) ? '' : rec.trip.name].filter(Boolean).join(' · ');
    return (
        <button
            type="button"
            onClick={() => onOpen(rec)}
            className="grid w-full grid-cols-[5.5rem_minmax(0,1fr)_auto] items-center gap-3 rounded-rp-inset px-2 py-3 text-left outline-none transition-colors hover:bg-rp-inset/60 focus-visible:ring-2 focus-visible:ring-rp-muted sm:grid-cols-[8.75rem_minmax(0,1fr)_auto] sm:gap-4"
        >
            <span className="flex min-w-0 flex-col">
                <span className="rp-tabular truncate text-sm font-semibold text-rp-ink">{dateLabel}</span>
                <span className="rp-tabular text-xs text-rp-muted">{f.departureTime || '--:--'}</span>
            </span>
            <span className="flex min-w-0 items-center gap-3">
                <RpCarrierLogo provider={f.provider} identifier={f.identifier} src={f.logoUrl} brandfetchApiKey={brandfetchApiKey} carriers={carriers} fallback={look.icon} iconClassName={look.text} size="sm" />
                <span className="flex min-w-0 flex-col">
                    <span className="rp-tabular truncate text-base font-semibold text-rp-ink">
                        {placeCode(f.origin, f.mode)} <span className="font-normal text-rp-muted">→</span> {placeCode(f.destination, f.mode)}
                        <span className="ml-2 hidden text-sm font-normal text-rp-muted md:inline">{placeName(f.origin)} to {placeName(f.destination)}</span>
                    </span>
                    <span className="truncate text-xs text-rp-muted">{meta}</span>
                </span>
            </span>
            <span className="flex shrink-0 flex-col items-end gap-1">
                <span className="rp-tabular whitespace-nowrap text-sm font-semibold text-rp-ink">{departsIn(getFlightDepartureUtcMs(f), now)}</span>
                {showStatus ? <StatusPill status={st} mode={f.mode} /> : null}
            </span>
        </button>
    );
};
