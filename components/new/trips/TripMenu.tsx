import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Drawer } from 'vaul';
import { CaretDown, Check, DotsThreeOutline, type Icon } from '../../ui/hugeicons';
import { RpIconButton, useIsMobile } from '../ui';
import { cn } from '../../../utils/cn';
import { useSheetFlag } from '../../../hooks/useOverlayA11y';

export interface TripMenuItem {
    id: string;
    label: string;
    icon: Icon;
    onSelect: () => void;
    tone?: 'danger';
    /** Draws a divider above this item. */
    separated?: boolean;
    /** A choice that is currently picked (shows a tick). */
    selected?: boolean;
}

const WIDTH = 232;

/**
 * The "···" menu on a trip. It is also the keyboard and plain-tap way to do everything a drag does
 * (Move to…, Archive). Rendered in a portal so scrolling columns never clip it.
 */
export const TripMenu: React.FC<{
    label: string;
    items: TripMenuItem[];
    triggerClassName?: string;
    /** A labelled pill instead of the "···" button (e.g. the sort menu). */
    pill?: { label: string; icon: Icon };
}> = ({ label, items, triggerClassName, pill }) => {
    const mobile = useIsMobile();
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    useSheetFlag(open && mobile);

    const groups = useMemo(() => {
        const out: TripMenuItem[][] = [];
        for (const item of items) {
            const prev = out[out.length - 1];
            const splitDanger = item.tone === 'danger' && prev && prev[prev.length - 1]?.tone !== 'danger';
            if (!prev || item.separated || splitDanger) out.push([item]);
            else prev.push(item);
        }
        return out;
    }, [items]);

    const close = useCallback((returnFocus = true) => {
        setOpen(false);
        if (returnFocus) triggerRef.current?.focus();
    }, []);

    useLayoutEffect(() => {
        if (!open || mobile || !triggerRef.current) return;
        const r = triggerRef.current.getBoundingClientRect();
        const height = menuRef.current?.offsetHeight ?? items.length * 44 + 16;
        const left = Math.min(Math.max(8, r.right - WIDTH), window.innerWidth - WIDTH - 8);
        let top = r.bottom + 6;
        if (top + height > window.innerHeight - 8) top = Math.max(8, r.top - height - 6);
        setPos({ left, top });
    }, [open, mobile, items.length]);

    useEffect(() => {
        if (!open || mobile) return;
        menuRef.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus();
        const onDown = (e: PointerEvent) => {
            const t = e.target as Node;
            if (!menuRef.current?.contains(t) && !triggerRef.current?.contains(t)) close(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.preventDefault(); close(); return; }
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            const els = Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]') ?? []);
            const at = els.indexOf(document.activeElement as HTMLElement);
            els[(at + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length]?.focus();
        };
        const onMove = (e?: Event) => {
            if (e && e.target instanceof Node && menuRef.current?.contains(e.target)) return;
            close(false);
        };
        const el = menuRef.current;
        const onWheel = (e: WheelEvent) => {
            if (!el) return;
            const { scrollTop, scrollHeight, clientHeight } = el;
            const canScroll = scrollHeight > clientHeight;
            const atTop = scrollTop <= 0 && e.deltaY < 0;
            const atBottom = scrollTop + clientHeight >= scrollHeight - 1 && e.deltaY > 0;
            if (!canScroll || atTop || atBottom) e.preventDefault();
        };
        let touchY = 0;
        const onTouchStart = (e: TouchEvent) => {
            touchY = e.touches[0]?.clientY ?? 0;
        };
        const onTouchMove = (e: TouchEvent) => {
            if (!el) return;
            const curY = e.touches[0]?.clientY ?? touchY;
            const dy = touchY - curY;
            touchY = curY;
            const { scrollTop, scrollHeight, clientHeight } = el;
            const canScroll = scrollHeight > clientHeight;
            const atTop = scrollTop <= 0 && dy < 0;
            const atBottom = scrollTop + clientHeight >= scrollHeight - 1 && dy > 0;
            if (!canScroll || atTop || atBottom) e.preventDefault();
        };
        document.addEventListener('pointerdown', onDown);
        window.addEventListener('keydown', onKey);
        window.addEventListener('resize', onMove);
        window.addEventListener('scroll', onMove, true);
        el?.addEventListener('wheel', onWheel, { passive: false });
        el?.addEventListener('touchstart', onTouchStart, { passive: true });
        el?.addEventListener('touchmove', onTouchMove, { passive: false });
        return () => {
            document.removeEventListener('pointerdown', onDown);
            window.removeEventListener('keydown', onKey);
            window.removeEventListener('resize', onMove);
            window.removeEventListener('scroll', onMove, true);
            el?.removeEventListener('wheel', onWheel);
            el?.removeEventListener('touchstart', onTouchStart);
            el?.removeEventListener('touchmove', onTouchMove);
        };
    }, [open, mobile, close]);

    return (
        <>
            {pill ? (
                <button
                    ref={triggerRef}
                    type="button"
                    aria-label={label}
                    aria-haspopup="menu"
                    aria-expanded={open}
                    onClick={() => { setPos(null); setOpen(o => !o); }}
                    className={cn('inline-flex min-h-11 shrink-0 items-center gap-2 rounded-full bg-rp-inset px-4 text-sm font-medium text-rp-ink outline-none transition-colors duration-150 hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted', triggerClassName)}
                >
                    <pill.icon size={16} aria-hidden /> {pill.label} <CaretDown size={14} className="text-rp-muted" aria-hidden />
                </button>
            ) : (
                <RpIconButton
                    ref={triggerRef}
                    label={label}
                    tone="ghost"
                    aria-haspopup="menu"
                    aria-expanded={open}
                    onClick={() => { setPos(null); setOpen(o => !o); }}
                    className={triggerClassName}
                >
                    <DotsThreeOutline size={20} />
                </RpIconButton>
            )}
            {mobile ? (
                <Drawer.Root open={open} onOpenChange={o => { if (!o) close(false); }} modal>
                    <Drawer.Portal>
                        <Drawer.Overlay className="rp-root fixed inset-0 z-modal-backdrop bg-rp-canvas/50 backdrop-blur-xl" />
                        <Drawer.Content
                            className="rp-root fixed inset-x-0 bottom-0 z-modal flex max-h-[85dvh] flex-col rounded-t-rp-card bg-rp-surface font-rp text-rp-ink rp-shadow-float outline-none"
                            aria-describedby={undefined}
                        >
                            <div className="mx-auto mt-2.5 mb-1 h-1.5 w-10 shrink-0 rounded-full bg-rp-line" aria-hidden />
                            <Drawer.Title className="shrink-0 px-5 pt-1 pb-2 text-center text-xs font-medium text-rp-muted">{label}</Drawer.Title>
                            <div className="custom-scrollbar flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-4 pb-3" data-vaul-no-drag>
                                {groups.map((group, gi) => (
                                    <div key={gi} className="shrink-0 divide-y divide-rp-line/60 overflow-hidden rounded-rp-tile bg-rp-inset/70">
                                        {group.map(item => (
                                            <button
                                                key={item.id}
                                                type="button"
                                                role={item.selected !== undefined ? 'menuitemradio' : 'menuitem'}
                                                aria-checked={item.selected}
                                                onClick={() => { close(false); item.onSelect(); }}
                                                className={cn(
                                                    'flex min-h-[52px] w-full items-center gap-3.5 px-4 text-left text-[15px] font-medium outline-none transition-colors active:bg-rp-line/40 focus-visible:bg-rp-inset',
                                                    item.tone === 'danger' ? 'text-rp-rust' : 'text-rp-ink'
                                                )}
                                            >
                                                <item.icon size={20} className={cn('shrink-0', item.tone === 'danger' ? 'text-rp-rust' : 'text-rp-muted')} aria-hidden />
                                                <span className="min-w-0 flex-1 truncate">{item.label}</span>
                                                {item.selected ? <Check size={18} className="shrink-0 text-rp-green" aria-hidden /> : null}
                                            </button>
                                        ))}
                                    </div>
                                ))}
                            </div>
                            <div className="shrink-0 px-4 pt-1 pb-[calc(12px+env(safe-area-inset-bottom,0px))]" data-vaul-no-drag>
                                <button
                                    type="button"
                                    onClick={() => close(false)}
                                    className="flex min-h-[50px] w-full items-center justify-center rounded-rp-tile bg-rp-inset text-[16px] font-semibold text-rp-ink outline-none transition-transform duration-100 active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    Cancel
                                </button>
                            </div>
                        </Drawer.Content>
                    </Drawer.Portal>
                </Drawer.Root>
            ) : createPortal(
                <AnimatePresence>
                    {open ? (
                        <motion.div
                            ref={menuRef}
                            role="menu"
                            aria-label={label}
                            initial={{ opacity: 0, scale: 0.96 }}
                            animate={{ opacity: pos ? 1 : 0, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.96 }}
                            transition={{ duration: 0.14, ease: [0.23, 1, 0.32, 1] }}
                            style={{ position: 'fixed', left: pos?.left ?? 0, top: pos?.top ?? 0, width: WIDTH }}
                            className="rp-root custom-scrollbar z-popover max-h-[min(26rem,calc(100dvh-1rem))] origin-top-right touch-pan-y overscroll-contain overflow-y-auto rounded-rp-tile bg-rp-surface p-2 font-rp text-rp-ink rp-shadow-float"
                        >
                            {items.map(item => (
                                <React.Fragment key={item.id}>
                                    {item.separated ? <div className="my-1 h-px bg-rp-line" role="separator" /> : null}
                                    <button
                                        role={item.selected !== undefined ? 'menuitemradio' : 'menuitem'}
                                        aria-checked={item.selected}
                                        type="button"
                                        onClick={() => { close(false); item.onSelect(); }}
                                        className={cn(
                                            'flex min-h-11 w-full items-center gap-3 rounded-[14px] px-3 text-sm outline-none hover:bg-rp-inset focus-visible:bg-rp-inset',
                                            item.tone === 'danger' ? 'text-rp-rust' : 'text-rp-ink'
                                        )}
                                    >
                                        <item.icon size={18} aria-hidden /> <span className="flex-1">{item.label}</span>
                                        {item.selected ? <Check size={16} aria-hidden /> : null}
                                    </button>
                                </React.Fragment>
                            ))}
                        </motion.div>
                    ) : null}
                </AnimatePresence>,
                document.body
            )}
        </>
    );
};
