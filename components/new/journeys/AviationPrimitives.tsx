import React, { useState } from 'react';
import { ArrowDown, ArrowUpRight, BaggageClaim, CaretRight, Export } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

/**
 * Shared visual primitives for Flights 2.1 (FUI-002):
 * Airport signage badges, operational time readouts, editorial report headers,
 * sticky annual selectors, accessible horizontal ranked bars, and route certainty chips.
 */

export const AirportSignageChip: React.FC<{
    kind: 'gate-depart' | 'gate-arrive' | 'baggage' | 'terminal';
    value: string;
    className?: string;
}> = ({ kind, value, className }) => {
    const label =
        kind === 'gate-depart'
            ? `Departure gate ${value}`
            : kind === 'gate-arrive'
                ? `Arrival gate ${value}`
                : kind === 'baggage'
                    ? `Baggage belt ${value}`
                    : `Terminal ${value}`;

    return (
        <span
            aria-label={label}
            className={cn(
                'rp-tabular inline-flex items-center gap-1 rounded-xl px-2.5 py-1 text-xs font-bold tracking-tight rp-shadow-soft',
                kind === 'terminal'
                    ? 'bg-rp-inset text-rp-ink'
                    : 'bg-av-signage text-av-signage-ink',
                className,
            )}
        >
            {kind === 'gate-depart' ? <ArrowUpRight size={12} aria-hidden /> : null}
            {kind === 'gate-arrive' ? <ArrowDown size={12} aria-hidden /> : null}
            {kind === 'baggage' ? <BaggageClaim size={13} aria-hidden /> : null}
            <span>{value}</span>
        </span>
    );
};

export type OperationalTimeTone = 'early' | 'ontime' | 'late' | 'neutral' | 'cancelled';

export const StatusTimeReadout: React.FC<{
    primaryTime?: string;
    scheduledTime?: string;
    tone?: OperationalTimeTone;
    sublabel?: string;
    superseded?: boolean;
    dayOffset?: number;
    align?: 'left' | 'right';
    size?: 'sm' | 'md' | 'hero';
}> = ({
    primaryTime,
    scheduledTime,
    tone = 'neutral',
    sublabel,
    superseded = false,
    dayOffset = 0,
    align = 'left',
    size = 'md',
}) => {
    const toneClass =
        tone === 'early' || tone === 'ontime'
            ? 'text-av-early'
            : tone === 'late' || tone === 'cancelled'
                ? 'text-av-late'
                : 'text-rp-ink';

    const sizeClass =
        size === 'hero'
            ? 'text-[1.75rem] leading-none font-bold tracking-tight'
            : size === 'sm'
                ? 'text-sm font-semibold'
                : 'text-base font-bold sm:text-lg';

    const displayPrimary = primaryTime || scheduledTime || '—';
    const showStrikethrough = Boolean(superseded && scheduledTime && scheduledTime !== displayPrimary);

    return (
        <div className={cn('flex flex-col', align === 'right' ? 'items-end text-right' : 'items-start text-left')}>
            <div className={cn('flex flex-wrap items-baseline gap-1.5', align === 'right' ? 'justify-end' : 'justify-start')}>
                {showStrikethrough && align === 'right' ? (
                    <span className="rp-tabular text-xs font-medium text-rp-muted line-through">{scheduledTime}</span>
                ) : null}
                <span className={cn('rp-tabular', sizeClass, toneClass, tone === 'cancelled' && 'line-through')}>
                    {displayPrimary}
                    {dayOffset > 0 ? <sup className="ml-0.5 text-2xs font-bold text-rp-ochre">+{dayOffset}</sup> : null}
                </span>
                {showStrikethrough && align === 'left' ? (
                    <span className="rp-tabular text-xs font-medium text-rp-muted line-through">{scheduledTime}</span>
                ) : null}
            </div>
            {sublabel ? (
                <span className={cn('mt-0.5 text-xs font-medium', tone === 'early' || tone === 'ontime' ? 'text-av-early' : tone === 'late' || tone === 'cancelled' ? 'text-av-late' : 'text-rp-muted')}>
                    {sublabel}
                </span>
            ) : null}
        </div>
    );
};

export const EditorialSectionHeader: React.FC<{
    title: string;
    headlineValue?: React.ReactNode;
    headlineUnit?: string;
    subtitle?: string;
    onShare?: () => void;
    shareLabel?: string;
    action?: React.ReactNode;
}> = ({ title, headlineValue, headlineUnit, subtitle, onShare, shareLabel = 'Share', action }) => (
    <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
            <h2 className="text-lg font-semibold tracking-tight text-rp-ink sm:text-xl">{title}</h2>
            {headlineValue !== undefined ? (
                <p className="rp-tabular mt-1 text-3xl font-bold tracking-tight text-rp-ink sm:text-4xl">
                    {headlineValue}
                    {headlineUnit ? <span className="ml-1.5 text-xl font-medium text-rp-muted sm:text-2xl">{headlineUnit}</span> : null}
                </p>
            ) : null}
            {subtitle ? <p className="mt-1 text-xs text-rp-muted">{subtitle}</p> : null}
        </div>
        <div className="flex items-center gap-2">
            {action}
            {onShare ? (
                <button
                    type="button"
                    onClick={onShare}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-3.5 text-xs font-medium text-rp-ink outline-none transition-colors hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"
                >
                    <Export size={14} aria-hidden />
                    <span>{shareLabel}</span>
                </button>
            ) : null}
        </div>
    </div>
);

export const StickyYearBar: React.FC<{
    years: string[];
    value: string;
    onChange: (year: string) => void;
    variant?: 'surface' | 'indigo' | 'crimson' | 'sky';
    className?: string;
}> = ({ years, value, onChange, variant = 'surface', className }) => {
    const items = ['all', ...years];
    const isCover = variant === 'indigo' || variant === 'crimson';
    return (
        <div
            role="tablist"
            aria-label="Filter report by year"
            className={cn(
                'sticky top-0 z-raised -mx-1 flex items-center gap-1.5 overflow-x-auto px-1 py-2 [scrollbar-width:none]',
                className,
            )}
        >
            {items.map(item => {
                const selected = value === item;
                return (
                    <button
                        key={item}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        onClick={() => onChange(item)}
                        className={cn(
                            'rp-tabular min-h-11 shrink-0 rounded-full px-4 text-xs font-semibold tracking-wide transition-colors outline-none focus-visible:ring-2 focus-visible:ring-rp-muted',
                            isCover
                                ? selected
                                    ? 'bg-white/20 text-white ring-1 ring-white/30'
                                    : 'text-white/75 hover:bg-white/10 hover:text-white'
                                : selected
                                    ? 'bg-rp-ink text-rp-on-ink'
                                    : 'bg-rp-inset text-rp-muted hover:text-rp-ink',
                        )}
                    >
                        {item === 'all' ? 'All-Time' : item}
                    </button>
                );
            })}
        </div>
    );
};

export interface RankedBarRow {
    id: string;
    label: string;
    sublabel?: string;
    value: number;
    formattedValue: string;
    leading?: React.ReactNode;
}

export const RankedBarList: React.FC<{
    rows: RankedBarRow[];
    barColorClass?: string;
    initialLimit?: number;
    emptyText?: string;
    caption?: string;
    onSelectRow?: (row: RankedBarRow) => void;
}> = ({
    rows,
    barColorClass = 'bg-av-passport-accent',
    initialLimit = 8,
    emptyText = 'No records in selected scope.',
    caption = 'Ranked breakdown',
    onSelectRow,
}) => {
    const [expanded, setExpanded] = useState(false);
    if (rows.length === 0) {
        return <p className="py-3 text-sm text-rp-muted">{emptyText}</p>;
    }
    const max = Math.max(1, ...rows.map(r => r.value));
    const visible = expanded ? rows : rows.slice(0, initialLimit);

    return (
        <div className="flex flex-col gap-2">
            {/* Screen-reader friendly equivalent data table */}
            <table className="sr-only">
                <caption>{caption}</caption>
                <thead>
                    <tr>
                        <th scope="col">Item</th>
                        <th scope="col">Value</th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map(r => (
                        <tr key={r.id}>
                            <td>{r.label}</td>
                            <td>{r.formattedValue}</td>
                        </tr>
                    ))}
                </tbody>
            </table>

            <ul className="flex flex-col gap-2">
                {visible.map(row => {
                    const pct = Math.max(6, Math.round((row.value / max) * 100));
                    const content = (
                        <div className="flex w-full items-center gap-3">
                            <div className="flex w-24 shrink-0 items-center gap-2 sm:w-28">
                                {row.leading}
                                <span className="truncate text-xs font-semibold text-rp-ink">{row.label}</span>
                            </div>
                            <div className="flex min-w-0 flex-1 items-center gap-2">
                                <div className="h-6 min-w-0 flex-1 overflow-hidden rounded-full bg-rp-inset/60">
                                    <div
                                        className={cn('h-full rounded-full transition-[width] duration-300', barColorClass)}
                                        style={{ width: `${pct}%` }}
                                    />
                                </div>
                                <span className="rp-tabular w-16 shrink-0 text-right text-xs font-semibold text-rp-ink">
                                    {row.formattedValue}
                                </span>
                                {onSelectRow ? <CaretRight size={14} className="shrink-0 text-rp-muted" aria-hidden /> : null}
                            </div>
                        </div>
                    );

                    return (
                        <li key={row.id}>
                            {onSelectRow ? (
                                <button
                                    type="button"
                                    onClick={() => onSelectRow(row)}
                                    className="flex min-h-11 w-full items-center rounded-rp-inset px-1.5 text-left outline-none transition-colors hover:bg-rp-inset/50 focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    {content}
                                </button>
                            ) : (
                                <div className="flex min-h-11 items-center px-1.5">{content}</div>
                            )}
                        </li>
                    );
                })}
            </ul>

            {rows.length > initialLimit ? (
                <button
                    type="button"
                    onClick={() => setExpanded(e => !e)}
                    className="self-start min-h-11 rounded-full px-3 text-xs font-semibold text-rp-navy outline-none hover:underline focus-visible:ring-2 focus-visible:ring-rp-muted"
                >
                    {expanded ? 'Show Less' : `Show More (${rows.length - initialLimit} more)`}
                </button>
            ) : null}
        </div>
    );
};

export const RouteLegendChip: React.FC<{
    kind: 'recorded' | 'partial' | 'planned' | 'geodesic';
    className?: string;
}> = ({ kind, className }) => {
    const meta = {
        recorded: { label: 'Recorded track', line: 'border-av-early border-solid' },
        partial: { label: 'Partial track (gapped)', line: 'border-rp-ochre border-dashed' },
        planned: { label: 'Filed / supplied route', line: 'border-rp-sea border-solid' },
        geodesic: { label: 'Great-circle estimate', line: 'border-rp-muted border-dashed' },
    }[kind];

    return (
        <span className={cn('inline-flex items-center gap-1.5 rounded-full bg-rp-inset px-2.5 py-1 text-2xs font-medium text-rp-ink', className)}>
            <span className={cn('inline-block w-4 border-t-2', meta.line)} aria-hidden />
            <span>{meta.label}</span>
        </span>
    );
};
