import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Funnel, X } from '../../ui/hugeicons';
import { useIsMobile } from '../ui';
import { MobileFilterSheet } from '../mobile/MobileFilterSheet';
import { cn } from '../../../utils/cn';

export interface ActiveFilterChip {
    id: string;
    label: string;
    onRemove: () => void;
}

export interface FilterControlProps {
    activeCount: number;
    label?: string;
    title?: string;
    onReset?: () => void;
    resultCount?: number;
    resultNoun?: { one: string; many: string };
    align?: 'left' | 'right';
    className?: string;
    children: React.ReactNode;
}

/**
 * Unified Filter button: neutral pill trigger with an active-count badge.
 * Desktop: portaled popover anchored under the trigger.
 * Mobile: Vaul modal bottom sheet (`MobileFilterSheet`).
 */
export const FilterControl: React.FC<FilterControlProps> = ({
    activeCount,
    label = 'Filter',
    title = 'Filter',
    onReset,
    resultCount,
    resultNoun,
    align = 'right',
    className,
    children,
}) => {
    const mobile = useIsMobile();
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);

    const close = useCallback((returnFocus = true) => {
        setOpen(false);
        if (returnFocus) triggerRef.current?.focus();
    }, []);

    useLayoutEffect(() => {
        if (!open || mobile || !triggerRef.current) return;
        const r = triggerRef.current.getBoundingClientRect();
        const width = Math.min(340, window.innerWidth - 24);
        const rawLeft = align === 'right' ? r.right - width : r.left;
        const left = Math.min(Math.max(12, rawLeft), window.innerWidth - width - 12);
        const top = Math.min(r.bottom + 8, window.innerHeight - 240);
        setPos({ left, top });
    }, [open, mobile, align]);

    useEffect(() => {
        if (!open || mobile) return;
        const onDown = (e: PointerEvent) => {
            const t = e.target as Node;
            // Ignore clicks inside nested portaled SelectMenu/listbox overlays.
            if ((t as Element)?.closest?.('[role="listbox"], [role="dialog"]')) return;
            if (!panelRef.current?.contains(t) && !triggerRef.current?.contains(t)) close(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && !e.defaultPrevented) { e.preventDefault(); close(); }
        };
        document.addEventListener('pointerdown', onDown);
        window.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('pointerdown', onDown);
            window.removeEventListener('keydown', onKey);
        };
    }, [open, mobile, close]);

    const noun = resultCount === 1 ? (resultNoun?.one ?? 'result') : (resultNoun?.many ?? 'results');
    const ctaLabel = resultCount !== undefined ? `Show ${resultCount.toLocaleString('en-US')} ${noun}` : 'Done';

    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                aria-expanded={open}
                aria-haspopup="dialog"
                aria-label={activeCount > 0 ? `${label} (${activeCount} active)` : label}
                onClick={() => { setPos(null); setOpen(o => !o); }}
                className={cn(
                    'inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full border border-rp-line bg-rp-surface px-4 text-sm font-medium text-rp-ink rp-shadow-soft',
                    'outline-none transition-colors duration-150 hover:bg-rp-inset active:scale-[0.97]',
                    'focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-canvas',
                    className
                )}
            >
                <Funnel size={16} className={activeCount > 0 ? 'text-rp-ink' : 'text-rp-muted'} aria-hidden />
                <span>{label}</span>
                {activeCount > 0 ? (
                    <span className="rp-tabular inline-flex size-5 items-center justify-center rounded-full bg-rp-ink text-2xs font-semibold text-rp-on-ink">
                        {activeCount}
                    </span>
                ) : null}
            </button>

            {mobile ? (
                <MobileFilterSheet
                    open={open}
                    onClose={() => close(false)}
                    title={title}
                    activeCount={activeCount}
                    onReset={onReset}
                    resultCount={resultCount}
                    resultNoun={resultNoun}
                >
                    {children}
                </MobileFilterSheet>
            ) : createPortal(
                <AnimatePresence>
                    {open && pos ? (
                        <motion.div
                            ref={panelRef}
                            role="dialog"
                            aria-label={title}
                            initial={{ opacity: 0, y: -6, scale: 0.98 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: -6, scale: 0.98 }}
                            transition={{ duration: 0.16, ease: [0.23, 1, 0.32, 1] }}
                            style={{ left: pos.left, top: pos.top }}
                            className="rp-root fixed z-popover flex w-[340px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-rp-card border border-rp-line/70 bg-rp-surface rp-shadow-float outline-none"
                        >
                            <div className="flex shrink-0 items-center justify-between gap-2 border-b border-rp-line/60 px-4 py-3">
                                <h2 className="text-sm font-semibold text-rp-ink">{title}</h2>
                                <div className="flex items-center gap-1">
                                    {onReset && activeCount > 0 ? (
                                        <button
                                            type="button"
                                            onClick={onReset}
                                            className="rounded-full px-2.5 py-1 text-xs font-medium text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                                        >
                                            Reset
                                        </button>
                                    ) : null}
                                    <button
                                        type="button"
                                        aria-label="Close filters"
                                        onClick={() => close()}
                                        className="inline-flex size-8 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                                    >
                                        <X size={16} aria-hidden />
                                    </button>
                                </div>
                            </div>
                            <div className="custom-scrollbar max-h-[60vh] space-y-4 overflow-y-auto p-4">
                                {children}
                            </div>
                            <div className="flex shrink-0 items-center justify-end border-t border-rp-line/60 px-4 py-2.5">
                                <button
                                    type="button"
                                    onClick={() => close()}
                                    className="rp-tabular inline-flex min-h-9 items-center rounded-full border border-rp-line bg-rp-inset px-4 text-xs font-semibold text-rp-ink hover:bg-rp-line"
                                >
                                    {ctaLabel}
                                </button>
                            </div>
                        </motion.div>
                    ) : null}
                </AnimatePresence>,
                document.body
            )}
        </>
    );
};

/** Renders removable chips only for currently active, non-default filters. */
export const ActiveFilterChips: React.FC<{
    chips: ActiveFilterChip[];
    onClearAll?: () => void;
    className?: string;
}> = ({ chips, onClearAll, className }) => {
    if (chips.length === 0) return null;
    return (
        <div className={cn('flex flex-wrap items-center gap-1.5', className)} role="group" aria-label="Active filters">
            {chips.map(chip => (
                <button
                    key={chip.id}
                    type="button"
                    onClick={chip.onRemove}
                    aria-label={`Remove filter ${chip.label}`}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-rp-line/80 bg-rp-inset px-3 text-xs font-medium text-rp-ink outline-none transition-colors hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted md:min-h-8 md:px-2.5"
                >
                    <span className="max-w-[200px] truncate">{chip.label}</span>
                    <X size={13} className="shrink-0 text-rp-muted" aria-hidden />
                </button>
            ))}
            {chips.length >= 2 && onClearAll ? (
                <button
                    type="button"
                    onClick={onClearAll}
                    className="inline-flex min-h-11 items-center px-2 text-xs font-medium text-rp-muted underline underline-offset-2 hover:text-rp-ink md:min-h-8"
                >
                    Clear all
                </button>
            ) : null}
        </div>
    );
};

/** Heading + group container for sections inside FilterControl. */
export const FilterSection: React.FC<{ title: string; hint?: string; children: React.ReactNode }> = ({ title, hint, children }) => (
    <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">{title}</p>
            {hint ? <span className="text-xs text-rp-muted">{hint}</span> : null}
        </div>
        {children}
    </div>
);

/** Clean neutral single-select option group used inside FilterControl (avoids walls of black pills). */
export function FilterOptionGroup<T extends string>({
    label,
    value,
    options,
    onChange,
    columns = 2,
}: {
    label: string;
    value: T;
    options: Array<{ value: T; label: string; count?: number }>;
    onChange: (value: T) => void;
    columns?: 1 | 2;
}) {
    return (
        <div
            role="radiogroup"
            aria-label={label}
            className={cn('grid gap-1.5', columns === 2 ? 'grid-cols-2' : 'grid-cols-1')}
        >
            {options.map(opt => {
                const selected = opt.value === value;
                return (
                    <button
                        key={opt.value}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => onChange(opt.value)}
                        className={cn(
                            'flex min-h-11 items-center justify-between gap-1.5 rounded-rp-inset border px-3 text-left text-xs font-medium outline-none transition-colors md:min-h-9',
                            'focus-visible:ring-2 focus-visible:ring-rp-muted',
                            selected
                                ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink'
                                : 'border-rp-line/70 bg-rp-inset/45 text-rp-muted hover:bg-rp-inset hover:text-rp-ink'
                        )}
                    >
                        <span className="truncate">{opt.label}</span>
                        <span className="flex shrink-0 items-center gap-1">
                            {opt.count !== undefined ? <span className="rp-tabular opacity-75">{opt.count}</span> : null}
                            {selected ? <Check size={13} className="text-rp-ink" aria-hidden /> : null}
                        </span>
                    </button>
                );
            })}
        </div>
    );
}
