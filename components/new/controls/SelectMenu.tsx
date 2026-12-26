import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Drawer } from 'vaul';
import { CaretDown, Check, type Icon } from '../../ui/hugeicons';
import { useIsMobile } from '../ui';
import { useSheetFlag } from '../../../hooks/useOverlayA11y';
import { cn } from '../../../utils/cn';

export interface SelectMenuOption<T extends string> {
    value: T;
    label: string;
    hint?: string;
    count?: number;
    icon?: Icon;
    iconClassName?: string;
}

export interface SelectMenuProps<T extends string> {
    label: string;
    value: T;
    options: SelectMenuOption<T>[];
    onChange: (value: T) => void;
    prefix?: string;
    size?: 'md' | 'sm';
    align?: 'left' | 'right';
    className?: string;
}

/**
 * Single dropdown/menu button for choosing 1 of 4+ options.
 * Desktop: portaled listbox popover with keyboard nav.
 * Mobile: Vaul modal bottom sheet with 48px rows and Cancel button.
 */
export function SelectMenu<T extends string>({
    label,
    value,
    options,
    onChange,
    prefix,
    size = 'md',
    align = 'left',
    className,
}: SelectMenuProps<T>) {
    const mobile = useIsMobile();
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState<{ left: number; top: number; minWidth: number } | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    useSheetFlag(open && mobile);

    const active = options.find(o => o.value === value) ?? options[0];
    const ActiveIcon = active?.icon;

    const close = useCallback((returnFocus = true) => {
        setOpen(false);
        if (returnFocus) triggerRef.current?.focus();
    }, []);

    useLayoutEffect(() => {
        if (!open || mobile || !triggerRef.current) return;
        const r = triggerRef.current.getBoundingClientRect();
        const width = Math.min(Math.max(220, r.width), 300);
        const estHeight = Math.min(options.length * 44 + 16, 360);
        const rawLeft = align === 'right' ? r.right - width : r.left;
        const left = Math.min(Math.max(8, rawLeft), window.innerWidth - width - 8);
        let top = r.bottom + 6;
        if (top + estHeight > window.innerHeight - 8 && r.top - estHeight - 6 > 8) {
            top = r.top - estHeight - 6;
        }
        setPos({ left, top, minWidth: width });
    }, [open, mobile, options.length, align]);

    useEffect(() => {
        if (!open || mobile) return;
        const currentEl = menuRef.current?.querySelector<HTMLElement>('[aria-selected="true"]')
            ?? menuRef.current?.querySelector<HTMLElement>('[role="option"]');
        currentEl?.focus();
        const onDown = (e: PointerEvent) => {
            const t = e.target as Node;
            if (!menuRef.current?.contains(t) && !triggerRef.current?.contains(t)) close(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.preventDefault(); close(); return; }
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            const els = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="option"]') ?? []);
            if (els.length === 0) return;
            const at = els.indexOf(document.activeElement as HTMLElement);
            els[(at + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length]?.focus();
        };
        const onMove = (e?: Event) => {
            if (e && e.target instanceof Node && menuRef.current?.contains(e.target)) return;
            close(false);
        };
        document.addEventListener('pointerdown', onDown);
        window.addEventListener('keydown', onKey);
        window.addEventListener('resize', onMove);
        window.addEventListener('scroll', onMove, true);
        return () => {
            document.removeEventListener('pointerdown', onDown);
            window.removeEventListener('keydown', onKey);
            window.removeEventListener('resize', onMove);
            window.removeEventListener('scroll', onMove, true);
        };
    }, [open, mobile, close]);

    const handleSelect = (next: T) => {
        onChange(next);
        close(!mobile);
    };

    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                aria-label={label}
                aria-haspopup="listbox"
                aria-expanded={open}
                onClick={() => { setPos(null); setOpen(o => !o); }}
                className={cn(
                    'inline-flex shrink-0 items-center gap-2 rounded-full border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft',
                    'outline-none transition-colors duration-150 hover:bg-rp-inset active:scale-[0.98]',
                    'focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-canvas',
                    size === 'sm' ? 'min-h-11 px-3.5 text-xs font-medium md:min-h-9 md:px-3' : 'min-h-11 px-4 text-sm font-medium',
                    className
                )}
            >
                {ActiveIcon ? (
                    <ActiveIcon size={size === 'sm' ? 14 : 16} className={cn('shrink-0 text-rp-muted', active?.iconClassName)} aria-hidden />
                ) : null}
                {prefix ? <span className="text-rp-muted font-normal">{prefix}:</span> : null}
                <span className="truncate max-w-[180px]">{active?.label}</span>
                {active?.count !== undefined ? (
                    <span className="rp-tabular text-xs text-rp-muted font-normal">{active.count}</span>
                ) : null}
                <CaretDown size={14} className={cn('shrink-0 text-rp-muted transition-transform duration-150', open && 'rotate-180')} aria-hidden />
            </button>

            {mobile ? (
                <Drawer.Root open={open} onOpenChange={o => { if (!o) close(false); }} modal>
                    <Drawer.Portal>
                        <Drawer.Overlay className="rp-root fixed inset-0 z-modal-backdrop bg-rp-canvas/50 backdrop-blur-xl" />
                        <Drawer.Content
                            className="rp-root fixed inset-x-0 bottom-0 z-modal flex max-h-[82dvh] flex-col rounded-t-rp-card bg-rp-surface rp-shadow-float outline-none"
                            aria-describedby={undefined}
                        >
                            <div className="mx-auto mt-2 h-1.5 w-10 shrink-0 rounded-full bg-rp-line" aria-hidden />
                            <div className="shrink-0 px-5 pt-3 pb-2">
                                <Drawer.Title className="text-base font-semibold text-rp-ink">{label}</Drawer.Title>
                            </div>
                            <div
                                role="listbox"
                                aria-label={label}
                                className="custom-scrollbar min-h-0 flex-1 overflow-y-auto px-4 pb-3"
                                data-vaul-no-drag
                            >
                                <div className="overflow-hidden rounded-rp-inset border border-rp-line/70 bg-rp-inset/40 divide-y divide-rp-line/60">
                                    {options.map(opt => {
                                        const OptIcon = opt.icon;
                                        const selected = opt.value === value;
                                        return (
                                            <button
                                                key={opt.value}
                                                type="button"
                                                role="option"
                                                aria-selected={selected}
                                                onClick={() => handleSelect(opt.value)}
                                                className={cn(
                                                    'flex min-h-12 w-full items-center gap-3 px-4 py-2.5 text-left outline-none transition-colors active:bg-rp-line/70',
                                                    selected ? 'bg-rp-surface text-rp-ink font-medium' : 'text-rp-ink hover:bg-rp-surface/60'
                                                )}
                                            >
                                                {OptIcon ? <OptIcon size={18} className={cn('shrink-0 text-rp-muted', opt.iconClassName)} aria-hidden /> : null}
                                                <span className="flex min-w-0 flex-1 flex-col">
                                                    <span className="truncate text-sm">{opt.label}</span>
                                                    {opt.hint ? <span className="truncate text-xs text-rp-muted font-normal">{opt.hint}</span> : null}
                                                </span>
                                                {opt.count !== undefined ? (
                                                    <span className="rp-tabular shrink-0 text-xs text-rp-muted">{opt.count}</span>
                                                ) : null}
                                                {selected ? <Check size={16} className="shrink-0 text-rp-ink" aria-hidden /> : null}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                            <div className="shrink-0 border-t border-rp-line/60 px-4 pt-2.5 pb-[calc(12px+env(safe-area-inset-bottom,0px))]" data-vaul-no-drag>
                                <Drawer.Close asChild>
                                    <button
                                        type="button"
                                        className="flex min-h-11 w-full items-center justify-center rounded-full bg-rp-inset text-sm font-medium text-rp-ink active:bg-rp-line"
                                    >
                                        Cancel
                                    </button>
                                </Drawer.Close>
                            </div>
                        </Drawer.Content>
                    </Drawer.Portal>
                </Drawer.Root>
            ) : createPortal(
                <AnimatePresence>
                    {open && pos ? (
                        <motion.div
                            ref={menuRef}
                            role="listbox"
                            aria-label={label}
                            initial={{ opacity: 0, y: -4, scale: 0.98 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: -4, scale: 0.98 }}
                            transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
                            style={{ left: pos.left, top: pos.top, minWidth: pos.minWidth, maxWidth: 300 }}
                            className="rp-root custom-scrollbar fixed z-popover max-h-[360px] overflow-y-auto rounded-rp-tile border border-rp-line/70 bg-rp-surface p-1.5 rp-shadow-float outline-none"
                        >
                            {options.map(opt => {
                                const OptIcon = opt.icon;
                                const selected = opt.value === value;
                                return (
                                    <button
                                        key={opt.value}
                                        type="button"
                                        role="option"
                                        aria-selected={selected}
                                        onClick={() => handleSelect(opt.value)}
                                        className={cn(
                                            'flex min-h-10 w-full items-center gap-2.5 rounded-rp-inset px-3 py-1.5 text-left text-sm outline-none transition-colors',
                                            'focus-visible:bg-rp-inset hover:bg-rp-inset',
                                            selected ? 'bg-rp-inset/80 font-medium text-rp-ink' : 'text-rp-ink'
                                        )}
                                    >
                                        {OptIcon ? <OptIcon size={16} className={cn('shrink-0 text-rp-muted', opt.iconClassName)} aria-hidden /> : null}
                                        <span className="flex min-w-0 flex-1 flex-col">
                                            <span className="truncate">{opt.label}</span>
                                            {opt.hint ? <span className="truncate text-xs text-rp-muted font-normal">{opt.hint}</span> : null}
                                        </span>
                                        {opt.count !== undefined ? (
                                            <span className="rp-tabular shrink-0 text-xs text-rp-muted">{opt.count}</span>
                                        ) : null}
                                        {selected ? <Check size={15} className="shrink-0 text-rp-ink" aria-hidden /> : <span className="size-[15px] shrink-0" aria-hidden />}
                                    </button>
                                );
                            })}
                        </motion.div>
                    ) : null}
                </AnimatePresence>,
                document.body
            )}
        </>
    );
}
