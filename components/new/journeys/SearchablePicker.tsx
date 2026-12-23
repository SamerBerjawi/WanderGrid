import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Drawer } from 'vaul';
import { Check, MagnifyingGlass, X, type Icon } from '../../ui/hugeicons';
import { RpIconButton, useIsMobile } from '../ui';
import { cn } from '../../../utils/cn';
import { useSheetFlag } from '../../../hooks/useOverlayA11y';

/**
 * Accessible, searchable option picker (FLT-16) using rp-* design tokens and 44px touch targets.
 * Replaces arbitrary .slice(0, 30) / .slice(0, 40) list caps so every authorized airline,
 * airport, and trip remains reachable regardless of log size, while keeping currently selected values visible.
 */

export interface PickerOption {
    id: string;
    label: string;
    detail?: string;
    count?: number;
    icon?: Icon;
}

export const SearchablePicker: React.FC<{
    label: string;
    pillLabel: string;
    icon: Icon;
    value: string;
    options: PickerOption[];
    allOptionLabel?: string;
    allOptionId?: string;
    searchPlaceholder?: string;
    onSelect: (id: string) => void;
    triggerClassName?: string;
}> = ({
    label,
    pillLabel,
    icon: IconC,
    value,
    options,
    allOptionLabel,
    allOptionId = 'all',
    searchPlaceholder = 'Search…',
    onSelect,
    triggerClassName,
}) => {
    const mobile = useIsMobile();
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const triggerRef = useRef<HTMLButtonElement>(null);
    const inputRef = useRef<HTMLInputElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);
    const [pos, setPos] = useState<{ top: number; left: number; width: number }>({ top: 0, left: 0, width: 280 });
    const listId = useId();
    useSheetFlag(open && mobile);

    useEffect(() => {
        if (!open) { setQuery(''); return; }
        if (mobile) return;
        const rect = triggerRef.current?.getBoundingClientRect();
        if (rect) {
            const width = Math.min(320, Math.max(240, window.innerWidth - 24));
            const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12));
            const top = Math.min(rect.bottom + 6, window.innerHeight - 360);
            setPos({ top: Math.max(12, top), left, width });
        }
        const raf = window.requestAnimationFrame(() => inputRef.current?.focus());
        return () => window.cancelAnimationFrame(raf);
    }, [open, mobile]);

    useEffect(() => {
        if (!open || mobile) return;
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') {
                e.stopPropagation();
                setOpen(false);
                triggerRef.current?.focus();
            }
        };
        const onDown = (e: MouseEvent) => {
            const target = e.target as Node;
            if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) {
                setOpen(false);
            }
        };
        window.addEventListener('keydown', onKey);
        document.addEventListener('mousedown', onDown);
        return () => {
            window.removeEventListener('keydown', onKey);
            document.removeEventListener('mousedown', onDown);
        };
    }, [open, mobile]);

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        const base = q
            ? options.filter(o => o.label.toLowerCase().includes(q) || o.id.toLowerCase().includes(q) || (o.detail && o.detail.toLowerCase().includes(q)))
            : options;
        // Retain currently selected option in view even when filtered out or 0 count
        if (value && value !== allOptionId && !base.some(o => o.id === value)) {
            const current = options.find(o => o.id === value);
            if (current) return [current, ...base];
        }
        return base;
    }, [options, query, value, allOptionId]);

    const choose = (id: string) => {
        onSelect(id);
        setOpen(false);
        triggerRef.current?.focus();
    };

    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                aria-label={label}
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-controls={open ? listId : undefined}
                onClick={() => setOpen(o => !o)}
                className={cn(
                    'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-rp-surface px-3.5 text-sm font-medium text-rp-ink outline-none rp-shadow-rest transition-colors duration-150 hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted',
                    triggerClassName
                )}
            >
                <IconC size={16} className="text-rp-muted" aria-hidden />
                <span className="max-w-[11rem] truncate">{pillLabel}</span>
            </button>
            {mobile ? (
                <Drawer.Root open={open} onOpenChange={setOpen} modal>
                    <Drawer.Portal>
                        <Drawer.Overlay className="rp-root fixed inset-0 z-modal-backdrop bg-rp-canvas/50 backdrop-blur-xl" />
                        <Drawer.Content
                            className="rp-root fixed inset-x-0 bottom-0 z-modal flex max-h-[85dvh] flex-col rounded-t-rp-card bg-rp-surface font-rp text-rp-ink rp-shadow-float outline-none"
                            aria-describedby={undefined}
                        >
                            <div className="mx-auto mt-2.5 mb-1 h-1.5 w-10 shrink-0 rounded-full bg-rp-line" aria-hidden />
                            <div className="flex shrink-0 items-center justify-between gap-3 px-5 pt-1 pb-2">
                                <Drawer.Title className="text-lg font-medium text-rp-ink">{label}</Drawer.Title>
                                <div data-vaul-no-drag>
                                    <RpIconButton label="Close" tone="ghost" data-vaul-no-drag onClick={() => setOpen(false)}><X size={20} /></RpIconButton>
                                </div>
                            </div>
                            <div className="shrink-0 px-4 pb-2" data-vaul-no-drag>
                                <div className="relative flex items-center">
                                    <MagnifyingGlass size={16} className="pointer-events-none absolute left-3.5 text-rp-muted" aria-hidden />
                                    <input
                                        type="search"
                                        value={query}
                                        onChange={e => setQuery(e.target.value)}
                                        placeholder={searchPlaceholder}
                                        aria-label={`Search ${label.toLowerCase()}`}
                                        className="min-h-11 w-full rounded-rp-inset bg-rp-inset py-2 pr-10 pl-10 text-base text-rp-ink outline-none placeholder:text-rp-muted focus-visible:ring-2 focus-visible:ring-rp-muted [&::-webkit-search-cancel-button]:hidden"
                                    />
                                    {query ? (
                                        <button
                                            type="button"
                                            aria-label="Clear search"
                                            onClick={() => setQuery('')}
                                            className="absolute right-0 inline-flex size-11 items-center justify-center rounded-full text-rp-muted hover:text-rp-ink"
                                        >
                                            <X size={16} />
                                        </button>
                                    ) : null}
                                </div>
                            </div>
                            <ul id={listId} role="listbox" aria-label={label} data-vaul-no-drag className="custom-scrollbar flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-4 pb-[calc(1.25rem+env(safe-area-inset-bottom,0px))]">
                                {allOptionLabel ? (
                                    <li role="option" aria-selected={value === allOptionId}>
                                        <button
                                            type="button"
                                            onClick={() => choose(allOptionId)}
                                            className={cn(
                                                'flex min-h-[50px] w-full items-center justify-between gap-2 rounded-rp-inset px-3 text-left text-[15px] outline-none active:bg-rp-line/40',
                                                value === allOptionId && 'bg-rp-inset font-semibold'
                                            )}
                                        >
                                            <span className="truncate">{allOptionLabel}</span>
                                            {value === allOptionId ? <Check size={17} className="shrink-0 text-rp-green" aria-hidden /> : null}
                                        </button>
                                    </li>
                                ) : null}
                                {filtered.length === 0 ? (
                                    <li className="px-3 py-6 text-center text-sm text-rp-muted">No matching options</li>
                                ) : filtered.map(opt => {
                                    const selected = opt.id === value;
                                    const OptIcon = opt.icon;
                                    return (
                                        <li key={opt.id} role="option" aria-selected={selected}>
                                            <button
                                                type="button"
                                                onClick={() => choose(opt.id)}
                                                className={cn(
                                                    'flex min-h-[50px] w-full items-center justify-between gap-2 rounded-rp-inset px-3 py-1.5 text-left text-[15px] outline-none active:bg-rp-line/40',
                                                    selected && 'bg-rp-inset font-semibold'
                                                )}
                                            >
                                                <span className="flex min-w-0 items-center gap-2.5">
                                                    {OptIcon ? <OptIcon size={16} className="shrink-0 text-rp-muted" aria-hidden /> : null}
                                                    <span className="min-w-0 truncate">{opt.label}</span>
                                                </span>
                                                <span className="flex shrink-0 items-center gap-2">
                                                    {opt.count !== undefined ? <span className="rp-tabular text-xs text-rp-muted">{opt.count}</span> : null}
                                                    {selected ? <Check size={17} className="text-rp-green" aria-hidden /> : null}
                                                </span>
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        </Drawer.Content>
                    </Drawer.Portal>
                </Drawer.Root>
            ) : open && typeof document !== 'undefined' ? createPortal(
                <div
                    ref={panelRef}
                    style={{ top: pos.top, left: pos.left, width: pos.width }}
                    className="fixed z-modal flex max-h-[340px] flex-col overflow-hidden rounded-rp-card bg-rp-surface p-2 text-rp-ink rp-shadow-float ring-1 ring-rp-line"
                >
                    <div className="relative mb-1.5 flex items-center">
                        <MagnifyingGlass size={15} className="pointer-events-none absolute left-3 text-rp-muted" aria-hidden />
                        <input
                            ref={inputRef}
                            type="search"
                            value={query}
                            onChange={e => setQuery(e.target.value)}
                            placeholder={searchPlaceholder}
                            aria-label={`Search ${label.toLowerCase()}`}
                            className="min-h-11 w-full rounded-rp-inset bg-rp-inset py-2 pr-8 pl-9 text-sm text-rp-ink outline-none placeholder:text-rp-muted focus-visible:ring-2 focus-visible:ring-rp-muted"
                        />
                        {query ? (
                            <button
                                type="button"
                                aria-label="Clear search"
                                onClick={() => setQuery('')}
                                className="absolute right-1 inline-flex size-9 items-center justify-center rounded-full text-rp-muted hover:text-rp-ink"
                            >
                                <X size={14} />
                            </button>
                        ) : null}
                    </div>
                    <ul id={listId} role="listbox" aria-label={label} className="custom-scrollbar flex flex-1 flex-col gap-0.5 overflow-y-auto">
                        {allOptionLabel ? (
                            <li role="option" aria-selected={value === allOptionId}>
                                <button
                                    type="button"
                                    onClick={() => choose(allOptionId)}
                                    className={cn(
                                        'flex min-h-11 w-full items-center justify-between gap-2 rounded-rp-inset px-3 text-left text-sm outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted',
                                        value === allOptionId && 'bg-rp-inset font-semibold'
                                    )}
                                >
                                    <span className="truncate">{allOptionLabel}</span>
                                    {value === allOptionId ? <Check size={15} className="shrink-0 text-rp-green" aria-hidden /> : null}
                                </button>
                            </li>
                        ) : null}
                        {filtered.length === 0 ? (
                            <li className="px-3 py-4 text-center text-xs text-rp-muted">No matching options</li>
                        ) : filtered.map(opt => {
                            const selected = opt.id === value;
                            const OptIcon = opt.icon;
                            return (
                                <li key={opt.id} role="option" aria-selected={selected}>
                                    <button
                                        type="button"
                                        onClick={() => choose(opt.id)}
                                        className={cn(
                                            'flex min-h-11 w-full items-center justify-between gap-2 rounded-rp-inset px-3 py-1.5 text-left text-sm outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted',
                                            selected && 'bg-rp-inset font-semibold'
                                        )}
                                    >
                                        <span className="flex min-w-0 items-center gap-2">
                                            {OptIcon ? <OptIcon size={15} className="shrink-0 text-rp-muted" aria-hidden /> : null}
                                            <span className="min-w-0 truncate">{opt.label}</span>
                                        </span>
                                        <span className="flex shrink-0 items-center gap-1.5">
                                            {opt.count !== undefined ? <span className="rp-tabular text-xs text-rp-muted">{opt.count}</span> : null}
                                            {selected ? <Check size={15} className="text-rp-green" aria-hidden /> : null}
                                        </span>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                </div>,
                document.body
            ) : null}
        </>
    );
};
