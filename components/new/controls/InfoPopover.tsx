import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Info } from '../../ui/hugeicons';
import { RpSheet, useIsMobile } from '../ui';
import { cn } from '../../../utils/cn';

/**
 * Tucks methodology notes, versions, and technical details behind a quiet `ⓘ` button.
 * Desktop: portaled popover card. Mobile: clean modal bottom sheet.
 */
export const InfoPopover: React.FC<{
    label: string;
    title: string;
    tone?: 'default' | 'dark';
    className?: string;
    children: React.ReactNode;
}> = ({ label, title, tone = 'default', className, children }) => {
    const mobile = useIsMobile();
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const popRef = useRef<HTMLDivElement>(null);

    const close = useCallback((returnFocus = true) => {
        setOpen(false);
        if (returnFocus) triggerRef.current?.focus();
    }, []);

    useLayoutEffect(() => {
        if (!open || mobile || !triggerRef.current) return;
        const r = triggerRef.current.getBoundingClientRect();
        const width = 280;
        const left = Math.min(Math.max(12, r.right - width), window.innerWidth - width - 12);
        const top = Math.min(r.bottom + 8, window.innerHeight - 180);
        setPos({ left, top });
    }, [open, mobile]);

    useEffect(() => {
        if (!open || mobile) return;
        const onDown = (e: PointerEvent) => {
            const t = e.target as Node;
            if (!popRef.current?.contains(t) && !triggerRef.current?.contains(t)) close(false);
        };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.preventDefault(); close(); }
        };
        document.addEventListener('pointerdown', onDown);
        window.addEventListener('keydown', onKey);
        return () => {
            document.removeEventListener('pointerdown', onDown);
            window.removeEventListener('keydown', onKey);
        };
    }, [open, mobile, close]);

    return (
        <>
            <button
                ref={triggerRef}
                type="button"
                aria-label={label}
                title={label}
                aria-expanded={open}
                onClick={() => { setPos(null); setOpen(o => !o); }}
                className={cn(
                    'inline-flex size-11 shrink-0 items-center justify-center rounded-full outline-none transition-colors md:size-7',
                    'focus-visible:ring-2 focus-visible:ring-rp-muted',
                    tone === 'dark'
                        ? 'text-at-passport-ink/75 hover:bg-white/15 hover:text-at-passport-ink'
                        : 'text-rp-muted hover:bg-rp-inset hover:text-rp-ink',
                    className
                )}
            >
                <Info size={16} aria-hidden />
            </button>

            {mobile ? (
                <RpSheet open={open} onClose={() => close(false)} title={title} modal>
                    <div className="space-y-2 pb-2 text-sm leading-relaxed text-rp-muted">{children}</div>
                </RpSheet>
            ) : createPortal(
                <AnimatePresence>
                    {open && pos ? (
                        <motion.div
                            ref={popRef}
                            role="dialog"
                            aria-label={title}
                            initial={{ opacity: 0, y: -4, scale: 0.98 }}
                            animate={{ opacity: 1, y: 0, scale: 1 }}
                            exit={{ opacity: 0, y: -4, scale: 0.98 }}
                            transition={{ duration: 0.14 }}
                            style={{ left: pos.left, top: pos.top }}
                            className="rp-root fixed z-popover w-[280px] rounded-rp-tile border border-rp-line/70 bg-rp-surface p-3.5 rp-shadow-float outline-none"
                        >
                            <p className="mb-1 text-xs font-semibold text-rp-ink">{title}</p>
                            <div className="space-y-1.5 text-xs leading-relaxed text-rp-muted">{children}</div>
                        </motion.div>
                    ) : null}
                </AnimatePresence>,
                document.body
            )}
        </>
    );
};
