import React, { useEffect, useRef, useState } from 'react';
import { CaretLeft } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';
import { haptic } from '../../../services/nativeBridge';

/**
 * Native iOS-style navigation bar rendered strictly on phones (`md:hidden`).
 *
 * - `variant="root"`: Sticky 44px inline bar that starts transparent and transitions to a frosted
 *   translucent bar with a centered title once scrolled past the Large Title heading below it.
 * - `variant="pushed"`: Single 44px sticky navigation bar with `< Back`, inline title (always visible,
 *   or revealed on scroll when `revealTitleOnScroll` is true), and trailing actions.
 *
 * IMPORTANT: Returns a React Fragment so the sticky inline bar is a direct child of the view's scroll
 * flex column and stays pinned for the entire scroll height.
 */

export interface MobileNavButtonProps {
    label: string;
    onClick: () => void;
    children: React.ReactNode;
    tone?: 'ghost' | 'surface' | 'ink';
    variant?: 'icon' | 'text';
    disabled?: boolean;
    className?: string;
    'aria-pressed'?: boolean;
}

export const MobileNavButton: React.FC<MobileNavButtonProps> = ({
    label,
    onClick,
    children,
    tone = 'ghost',
    variant = 'icon',
    disabled,
    className,
    'aria-pressed': ariaPressed,
}) => (
    <button
        type="button"
        aria-label={label}
        title={label}
        aria-pressed={ariaPressed}
        disabled={disabled}
        onClick={onClick}
        className={cn(
            'shrink-0 outline-none focus-visible:ring-2 focus-visible:ring-rp-muted disabled:pointer-events-none disabled:opacity-40',
            variant === 'icon'
                ? 'inline-flex size-11 items-center justify-center rounded-full transition-transform duration-100 active:scale-[0.94] active:opacity-70'
                : 'inline-flex min-h-11 items-center justify-center rounded-full px-3 text-[17px] font-medium text-rp-ink transition-opacity duration-100 active:opacity-60',
            tone === 'ghost' && 'text-rp-ink',
            tone === 'surface' && 'bg-rp-surface text-rp-ink rp-shadow-soft',
            tone === 'ink' && 'bg-rp-ink text-rp-on-ink',
            className
        )}
    >
        {children}
    </button>
);

export interface MobileNavBarProps {
    variant: 'root' | 'pushed';
    title: string;
    subtitle?: string;
    /** Pushed variant: back label (e.g. "Trips", "Back", "Trip"). */
    backLabel?: string;
    onBack?: () => void;
    /** Pushed variant: wait until scrolled past hero before fading inline title in. */
    revealTitleOnScroll?: boolean;
    /** Optional leading control (root variant). */
    leading?: React.ReactNode;
    /** Trailing controls (up to 2 crisp iOS nav-bar actions). */
    trailing?: React.ReactNode;
    /** Explicit scroll container ref; falls back to closest scrollable ancestor automatically. */
    scrollRef?: React.RefObject<HTMLElement | null>;
    /** Horizontal bleed classes to match the view's padding. */
    bleedClassName?: string;
    className?: string;
}

export const MobileNavBar: React.FC<MobileNavBarProps> = ({
    variant,
    title,
    subtitle,
    backLabel = 'Back',
    onBack,
    revealTitleOnScroll = false,
    leading,
    trailing,
    scrollRef,
    bleedClassName,
    className,
}) => {
    const barRef = useRef<HTMLDivElement>(null);
    const onBackRef = useRef(onBack);
    onBackRef.current = onBack;
    const [scrolled, setScrolled] = useState(false);

    // Native iOS interactive left-edge swipe-back gesture on pushed views (<768px)
    useEffect(() => {
        if (variant !== 'pushed' || !onBack) return;
        if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;

        let gesture: {
            startX: number;
            startY: number;
            lastX: number;
            lastY: number;
            lastTime: number;
            vx: number;
            lockedHorizontal: boolean;
            cancelled: boolean;
            target: HTMLElement | null;
        } | null = null;
        let finishTimer: ReturnType<typeof setTimeout> | null = null;

        const clearStyles = (el: HTMLElement | null) => {
            if (!el) return;
            el.style.transform = '';
            el.style.transition = '';
            el.style.willChange = '';
            el.classList.remove('rp-swipe-back-active');
        };

        const prefersReducedMotion = () =>
            typeof window.matchMedia === 'function' &&
            window.matchMedia('(prefers-reduced-motion: reduce)').matches;

        const onStart = (e: TouchEvent) => {
            if (!window.matchMedia('(max-width: 767px)').matches) return;
            if (e.touches.length !== 1) return;
            const touch = e.touches[0];
            if (touch.clientX > 28) return;
            if (document.querySelector('[role="dialog"]')) return;
            if (finishTimer) {
                clearTimeout(finishTimer);
                finishTimer = null;
            }
            const target =
                barRef.current?.closest<HTMLElement>('[data-mobile-pushed-view]') ??
                barRef.current?.closest<HTMLElement>('.overflow-y-auto') ??
                barRef.current?.parentElement ??
                null;
            gesture = {
                startX: touch.clientX,
                startY: touch.clientY,
                lastX: touch.clientX,
                lastY: touch.clientY,
                lastTime: Date.now(),
                vx: 0,
                lockedHorizontal: false,
                cancelled: false,
                target,
            };
        };

        const onMove = (e: TouchEvent) => {
            if (!gesture || gesture.cancelled || e.touches.length !== 1) return;
            const touch = e.touches[0];
            const now = Date.now();
            const dt = Math.max(1, now - gesture.lastTime);
            const rawVx = (touch.clientX - gesture.lastX) / dt;
            gesture.vx = gesture.vx * 0.4 + rawVx * 0.6;
            gesture.lastX = touch.clientX;
            gesture.lastY = touch.clientY;
            gesture.lastTime = now;

            const dx = Math.max(0, gesture.lastX - gesture.startX);
            const dy = gesture.lastY - gesture.startY;
            if (!gesture.lockedHorizontal) {
                if (Math.abs(dy) > 24 && Math.abs(dy) > Math.abs(dx)) {
                    gesture.cancelled = true;
                    return;
                }
                if (dx > 8 && dx > Math.abs(dy) * 1.25) {
                    gesture.lockedHorizontal = true;
                }
            }
            if (gesture.lockedHorizontal && gesture.target && !prefersReducedMotion()) {
                gesture.target.style.transition = 'none';
                gesture.target.style.willChange = 'transform';
                gesture.target.style.transform = `translate3d(${dx}px, 0, 0)`;
                gesture.target.classList.add('rp-swipe-back-active');
            }
        };

        const onEnd = () => {
            if (!gesture) return;
            const { startX, lastX, vx, lockedHorizontal, cancelled, target } = gesture;
            gesture = null;
            if (cancelled) {
                clearStyles(target);
                return;
            }
            const dx = lastX - startX;
            const distThreshold = Math.min(100, (window.innerWidth || 390) * 0.28);
            const shouldCommit = dx >= distThreshold || (vx > 0.45 && dx >= 36);

            if (shouldCommit) {
                haptic('light');
                if (lockedHorizontal && target && !prefersReducedMotion()) {
                    target.style.transition = 'transform 180ms cubic-bezier(0.22, 1, 0.36, 1)';
                    target.style.transform = 'translate3d(100%, 0, 0)';
                    finishTimer = setTimeout(() => {
                        finishTimer = null;
                        clearStyles(target);
                        onBackRef.current?.();
                    }, 180);
                } else {
                    clearStyles(target);
                    onBackRef.current?.();
                }
                return;
            }

            if (lockedHorizontal && target && !prefersReducedMotion()) {
                target.style.transition = 'transform 240ms cubic-bezier(0.22, 1, 0.36, 1)';
                target.style.transform = 'translate3d(0, 0, 0)';
                finishTimer = setTimeout(() => {
                    finishTimer = null;
                    clearStyles(target);
                }, 240);
            } else {
                clearStyles(target);
            }
        };

        const onCancel = () => {
            if (!gesture) return;
            clearStyles(gesture.target);
            gesture = null;
        };

        window.addEventListener('touchstart', onStart, { passive: true });
        window.addEventListener('touchmove', onMove, { passive: true });
        window.addEventListener('touchend', onEnd, { passive: true });
        window.addEventListener('touchcancel', onCancel, { passive: true });
        return () => {
            if (finishTimer) clearTimeout(finishTimer);
            if (gesture) clearStyles(gesture.target);
            window.removeEventListener('touchstart', onStart);
            window.removeEventListener('touchmove', onMove);
            window.removeEventListener('touchend', onEnd);
            window.removeEventListener('touchcancel', onCancel);
        };
    }, [variant, Boolean(onBack)]);

    useEffect(() => {
        const threshold = variant === 'pushed' ? 16 : 28;
        const explicit = scrollRef?.current ?? null;
        const ancestor = explicit ?? barRef.current?.closest<HTMLElement>('.overflow-y-auto') ?? null;
        const target: HTMLElement | Window = ancestor ?? window;

        const read = () => {
            const top = target instanceof Window ? target.scrollY : target.scrollTop;
            setScrolled(prev => {
                const next = top > threshold;
                return prev === next ? prev : next;
            });
        };

        read();
        target.addEventListener('scroll', read, { passive: true });
        return () => target.removeEventListener('scroll', read);
    }, [scrollRef, variant]);

    const showInlineTitle = variant === 'root' ? scrolled : (revealTitleOnScroll ? scrolled : true);
    const bleed = bleedClassName ?? (variant === 'pushed' ? '-mx-3 px-1.5 sm:-mx-6 sm:px-4' : '-mx-3 px-3 sm:-mx-6 sm:px-6');

    return (
        <>
            <div
                ref={barRef}
                style={scrolled ? { WebkitBackdropFilter: 'blur(20px) saturate(180%)' } : undefined}
                className={cn(
                    'sticky top-0 z-sticky grid h-11 min-h-[44px] grid-cols-[1fr_auto_1fr] items-center gap-2 border-b transition-colors duration-200 md:hidden',
                    scrolled
                        ? 'border-rp-line/60 bg-rp-canvas/85 backdrop-blur-xl'
                        : 'border-transparent bg-transparent',
                    bleed,
                    className
                )}
            >
                <div className="flex min-w-0 items-center justify-start">
                    {variant === 'pushed' && onBack ? (
                        <button
                            type="button"
                            onClick={onBack}
                            className="inline-flex min-h-11 max-w-full items-center gap-0.5 rounded-full pr-2 pl-1 text-[17px] font-medium text-rp-ink outline-none transition-opacity duration-100 active:opacity-60 focus-visible:ring-2 focus-visible:ring-rp-muted"
                        >
                            <CaretLeft size={22} className="-ml-1 shrink-0" aria-hidden />
                            <span className="truncate">{backLabel}</span>
                        </button>
                    ) : (
                        leading ?? null
                    )}
                </div>

                <div className="min-w-0 max-w-[55vw] text-center">
                    <span
                        className={cn(
                            'block truncate text-[17px] font-semibold tracking-[-0.015em] text-rp-ink transition-all duration-150',
                            showInlineTitle ? 'translate-y-0 opacity-100' : 'pointer-events-none translate-y-1 opacity-0'
                        )}
                    >
                        {title}
                    </span>
                </div>

                <div className="flex min-w-0 items-center justify-end gap-1">
                    {trailing ?? null}
                </div>
            </div>

            {variant === 'root' ? (
                <div className="pt-1 pb-1 md:hidden">
                    <h1 className="text-[2rem] font-semibold leading-[1.08] tracking-[-0.025em] text-rp-ink">{title}</h1>
                    {subtitle ? <p className="mt-1 text-sm text-rp-muted">{subtitle}</p> : null}
                </div>
            ) : null}
        </>
    );
};
