import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from 'motion/react';
import { MorphicNavbar } from '../kokonutui/split-nav';
import SwitchButton from '../kokonutui/switch-button';
import {
    Airplane, CalendarBlank, CaretRight, Compass, DotsThreeOutline, Gear, Globe, House, MagnifyingGlass, MapTrifold, Moon, SignOut, Suitcase, Sun, Train, UserCircle, type Icon,
    RunningShoes,
} from '../ui/hugeicons';
import type { User } from '../../types';
import { RpSheet, RpToggle } from './ui';
import { QuickJumpSheet } from './QuickJumpSheet';
import { ScreenReaderAnnouncer } from './ScreenReaderAnnouncer';
import { cn } from '../../utils/cn';
import { PATHS, resolveRoute } from '../../utils/routes';
import { mobileTabs } from '../../utils/modules';
import { useAppShortcuts } from '../../hooks/useAppShortcuts';
import { useAppBadge } from '../../hooks/useAppBadge';
import { announce } from '../../services/announcer';
import { haptic, registerNativeAppListeners, syncNativeStatusBar } from '../../services/nativeBridge';
import './new.css';
import { CarrierLogoProvider } from './CarrierLogos';

/**
 * App shell for the New pages (UI_UX_DESIGN_REFERENCE.md §2.1, §2.4, §5.0): grouped top tabs on
 * tablet and desktop, a bottom tab bar with a centre "+" on mobile. It is the shell at every normal route;
 * (the original shell was removed; see the git tag classic-final).
 */

export interface ShellNavItem {
    path: string;
    label: string;
    /** Label in the desktop bar below 1280px, where the full one does not fit. */
    shortLabel?: string;
    icon: Icon;
}

/** Grouped top tabs (decision 6). Pages without a New version open their current page. */
export const SHELL_NAV: ShellNavItem[] = [
    { path: '/dashboard', label: 'Dashboard', icon: House },
    { path: '/trips', label: 'Trips', icon: Suitcase },
    { path: '/flights', label: 'Flights', icon: Airplane },
    { path: '/calendar', label: 'Calendar', icon: CalendarBlank },
    { path: '/atlas', label: 'Atlas', icon: Globe },
    { path: '/activities', label: 'Moves', icon: RunningShoes },
    { path: '/map', label: 'Map', icon: MapTrifold },
];

export interface ShellNewProps {
    currentPath: string;
    onNavigate: (path: string) => void;
    user: User | null;
    isDark: boolean;
    onThemeChange: (theme: 'light' | 'dark') => void;
    onLogout: () => void;
    localMode?: boolean;
    /** Page content fills the shell and the header floats above it (the map). */
    fullBleed?: boolean;
    /** Hide the brand pill on phones (the page puts its own toolbar in that spot). */
    hideBrandOnMobile?: boolean;
    /** Menu entries to leave out: optional modules turned off or hidden (WG-01, utils/modules.ts). */
    hiddenPaths?: string[];
    children: ReactNode;
}

const initials = (name?: string) =>
    (name || '?').split(/\s+/).filter(Boolean).slice(0, 2).map(p => p[0]!.toUpperCase()).join('');

const AccountButton: React.FC<{ user: User | null; onNavigate: (p: string) => void; onLogout: () => void }> = ({ user, onNavigate, onLogout }) => {
    const [open, setOpen] = useState(false);
    const rootRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const close = (returnFocus = true) => {
        setOpen(false);
        if (returnFocus) triggerRef.current?.focus();
    };
    // A menu button's contract: focus moves to the first item, arrows move between items, Escape closes and
    // returns focus to the button, Tab or a click outside closes it.
    useEffect(() => {
        if (!open) return;
        const items = () => Array.from(rootRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
        requestAnimationFrame(() => items()[0]?.focus());
        const onDown = (e: PointerEvent) => { if (!rootRef.current?.contains(e.target as Node)) close(false); };
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') { e.preventDefault(); close(); return; }
            if (e.key === 'Tab') { close(false); return; }
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
            e.preventDefault();
            const els = items();
            const at = els.indexOf(document.activeElement as HTMLElement);
            els[(at + (e.key === 'ArrowDown' ? 1 : -1) + els.length) % els.length]?.focus();
        };
        document.addEventListener('pointerdown', onDown);
        window.addEventListener('keydown', onKey);
        return () => { document.removeEventListener('pointerdown', onDown); window.removeEventListener('keydown', onKey); };
    }, [open]);
    return (
        <div ref={rootRef} className="relative">
            <button
                ref={triggerRef}
                type="button"
                aria-label="Account"
                aria-haspopup="menu"
                aria-expanded={open}
                onClick={() => setOpen(o => !o)}
                className="flex size-11 items-center justify-center rounded-full bg-rp-mustard text-sm font-semibold text-rp-on-mustard rp-shadow-soft outline-none focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-canvas"
            >
                {initials(user?.name)}
            </button>
            <AnimatePresence>
                {open ? (
                    <motion.div
                        role="menu"
                        initial={{ opacity: 0, scale: 0.96, y: -4 }}
                        animate={{ opacity: 1, scale: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.96, y: -4 }}
                        transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                        className="absolute right-0 top-full z-popover mt-2 w-60 origin-top-right rounded-rp-tile bg-rp-surface p-2 rp-shadow-float"
                    >
                        <div className="px-3 pt-2 pb-3">
                            <p className="truncate text-sm font-medium text-rp-ink">{user?.name}</p>
                            <p className="truncate text-xs text-rp-muted">{user?.email}</p>
                        </div>
                        {user?.id ? (
                            <button role="menuitem" type="button" onClick={() => { setOpen(false); onNavigate(PATHS.member(user.id)); }} className="flex min-h-11 w-full items-center gap-3 rounded-[14px] px-3 text-sm text-rp-ink hover:bg-rp-inset">
                                <UserCircle size={18} /> My profile
                            </button>
                        ) : null}
                        <button role="menuitem" type="button" onClick={() => { setOpen(false); onNavigate('/settings'); }} className="flex min-h-11 w-full items-center gap-3 rounded-[14px] px-3 text-sm text-rp-ink hover:bg-rp-inset">
                            <Gear size={18} /> Settings
                        </button>
                        <button role="menuitem" type="button" onClick={() => { setOpen(false); onLogout(); }} className="flex min-h-11 w-full items-center gap-3 rounded-[14px] px-3 text-sm text-rp-ink hover:bg-rp-inset">
                            <SignOut size={18} /> Sign out
                        </button>
                    </motion.div>
                ) : null}
            </AnimatePresence>
        </div>
    );
};

export const ShellNew: React.FC<ShellNewProps> = ({ currentPath, onNavigate, user, isDark, onThemeChange, onLogout, localMode, fullBleed, hideBrandOnMobile, hiddenPaths = [], children }) => {
    const reduce = useReducedMotion();
    const [sheet, setSheet] = useState<'more' | null>(null);
    const [quickJumpOpen, setQuickJumpOpen] = useState(false);
    const nav = SHELL_NAV.filter(i => !hiddenPaths.includes(i.path));
    const MOBILE_TABS = mobileTabs(nav.map(i => i.path));
    const moreActive = !MOBILE_TABS.includes(currentPath);
    const navItems = Object.fromEntries(nav.map(i => [i.path, { name: i.label, shortName: i.shortLabel, icon: i.icon }]));
    const go = (path: string) => {
        setSheet(null);
        setQuickJumpOpen(false);
        if (path === currentPath) {
            window.dispatchEvent(new CustomEvent('wandergrid:tab-reselect', { detail: { path } }));
        } else {
            const label = nav.find(i => i.path === path)?.label;
            if (label) announce(`Navigated to ${label}`);
        }
        onNavigate(path);
    };
    const handleThemeChange = (next: 'light' | 'dark') => {
        announce(`Switched to ${next} mode`);
        onThemeChange(next);
    };
    const goRef = useRef(go);
    goRef.current = go;
    useAppShortcuts(nav.map(i => i.path), go, () => { setSheet(null); setQuickJumpOpen(o => !o); });
    useAppBadge(!localMode);
    useEffect(() => { syncNativeStatusBar(isDark); }, [isDark]);
    useEffect(() => registerNativeAppListeners((path) => goRef.current(path)), []);

    return (
        <MotionConfig reducedMotion="user">
        <div
            {...({ 'vaul-drawer-wrapper': '' } as Record<string, string>)}
            className="rp-root rp-canvas-glow fixed inset-0 flex h-full w-full flex-col overflow-hidden bg-rp-canvas font-rp text-rp-ink antialiased"
        >
            {/* Header: hidden on phones (<768px) where native navigation takes over; floats over full-bleed pages on tablet/desktop */}
            <header
                className={cn(
                    'pointer-events-none z-sticky hidden items-center justify-between gap-3 pt-[calc(12px+env(safe-area-inset-top,0px))] pl-[calc(12px+env(safe-area-inset-left,0px))] pr-[calc(12px+env(safe-area-inset-right,0px))] sm:pl-[calc(16px+env(safe-area-inset-left,0px))] sm:pr-[calc(16px+env(safe-area-inset-right,0px))] md:flex',
                    fullBleed ? 'absolute inset-x-0 top-0' : 'relative pb-3'
                )}
            >
                <button
                    type="button"
                    onClick={() => go('/dashboard')}
                    aria-label="WanderGrid home"
                    className={cn(
                        'pointer-events-auto min-h-11 items-center gap-2.5 rounded-full bg-rp-surface py-1.5 pr-4 pl-1.5 rp-shadow-soft outline-none focus-visible:ring-2 focus-visible:ring-rp-muted',
                        hideBrandOnMobile ? 'hidden md:flex' : 'flex'
                    )}
                >
                    <img src="/icon.svg" alt="" aria-hidden="true" className="size-8 rounded-[10px]" />
                    {/* Seven tabs leave no room for the name on tablets and small laptops; the logo stays. */}
                    <span className="hidden text-base font-medium text-rp-ink sm:inline md:hidden xl:inline">WanderGrid</span>
                </button>

                <div className="pointer-events-auto hidden min-w-0 md:block">
                    <MorphicNavbar items={navItems} currentPath={currentPath} onNavigate={go} className="px-0 py-0" />
                </div>

                <div className="pointer-events-auto ml-auto flex items-center gap-2 md:ml-0">
                    {localMode ? (
                        <span className="hidden min-h-8 items-center rounded-full bg-rp-mustard px-3 text-xs font-medium text-rp-on-mustard lg:inline-flex" role="status">
                            Local mode
                        </span>
                    ) : null}
                    <button
                        type="button"
                        onClick={() => { haptic('selection'); setQuickJumpOpen(true); }}
                        aria-label="Quick jump (⌘K)"
                        className="inline-flex h-11 items-center gap-2 rounded-full bg-rp-surface px-3.5 text-sm text-rp-muted rp-shadow-soft outline-none transition-colors hover:bg-rp-inset hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <MagnifyingGlass size={16} aria-hidden />
                        <span className="hidden rounded-full bg-rp-inset px-1.5 py-0.5 text-2xs font-semibold text-rp-muted xl:inline">⌘K</span>
                    </button>
                    <SwitchButton
                        showLabel={false}
                        className="rp-shadow-soft"
                        theme={isDark ? 'dark' : 'light'}
                        onThemeChange={next => { haptic('light'); handleThemeChange(next); }}
                    />
                    <AccountButton user={user} onNavigate={go} onLogout={onLogout} />
                </div>
            </header>

            <main className={cn('relative min-h-0 flex-1', !fullBleed && 'pt-[env(safe-area-inset-top,0px)] md:pt-0')}><CarrierLogoProvider>{children}</CarrierLogoProvider></main>

            {/* Mobile bottom tab bar: edge-to-edge frosted native iOS tab bar */}
            <nav
                aria-label="Main"
                style={{ WebkitBackdropFilter: 'blur(24px) saturate(180%)' }}
                className="absolute inset-x-0 bottom-0 z-sticky border-t border-rp-line/70 bg-rp-surface/85 backdrop-blur-2xl pl-[env(safe-area-inset-left,0px)] pr-[env(safe-area-inset-right,0px)] pb-[env(safe-area-inset-bottom,0px)] md:hidden"
            >
                <div className="mx-auto flex h-[54px] max-w-lg items-stretch justify-around px-1">
                    {MOBILE_TABS.map(path => <TabButton key={path} path={path} active={currentPath === path} reduce={Boolean(reduce)} onClick={() => { haptic('selection'); go(path); }} />)}
                    <button
                        type="button"
                        aria-label="More"
                        aria-expanded={sheet === 'more'}
                        onClick={() => { haptic('selection'); setSheet('more'); }}
                        className="flex min-h-[49px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 outline-none transition-transform duration-100 active:scale-[0.94] focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <span className={cn('relative flex h-7 w-12 items-center justify-center rounded-full transition-colors duration-150', moreActive ? 'text-rp-ink' : 'text-rp-muted')}>
                            {moreActive ? (
                                <motion.span
                                    layoutId="rp-mob-tab-pill"
                                    aria-hidden
                                    transition={reduce ? { duration: 0.01 } : { type: 'spring', stiffness: 500, damping: 38 }}
                                    className="absolute inset-0 rounded-full bg-rp-ink/10 dark:bg-rp-ink/15"
                                />
                            ) : null}
                            <span className="relative z-raised"><DotsThreeOutline size={20} /></span>
                        </span>
                        <span className={cn('text-[0.6875rem] leading-none tracking-[-0.01em]', moreActive ? 'font-semibold text-rp-ink' : 'font-medium text-rp-muted')}>More</span>
                    </button>
                </div>
            </nav>

            <RpSheet modal open={sheet === 'more'} onClose={() => setSheet(null)} title="More">
                <div className="flex flex-col gap-4 pb-2">
                    <button
                        type="button"
                        onClick={() => { haptic('selection'); setSheet(null); setQuickJumpOpen(true); }}
                        aria-label="Quick jump"
                        className="flex min-h-[52px] w-full items-center gap-3 rounded-rp-tile bg-rp-inset/80 px-4 text-left text-[15px] text-rp-muted outline-none transition-colors hover:bg-rp-inset hover:text-rp-ink active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <MagnifyingGlass size={18} className="shrink-0 text-rp-muted" aria-hidden />
                        <span className="flex-1 truncate">Search trips, flights, countries…</span>
                        <CaretRight size={16} className="shrink-0 text-rp-muted" aria-hidden />
                    </button>
                    {user ? (
                        <button
                            type="button"
                            onClick={() => { if (user.id) go(PATHS.member(user.id)); }}
                            aria-label="My profile"
                            className="flex min-h-[64px] w-full items-center gap-3.5 rounded-rp-tile bg-rp-inset/80 px-4 py-3 text-left outline-none transition-transform duration-100 hover:bg-rp-inset active:scale-[0.99] focus-visible:ring-2 focus-visible:ring-rp-muted"
                        >
                            <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-rp-mustard text-sm font-semibold text-rp-on-mustard">
                                {initials(user.name)}
                            </span>
                            <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-2">
                                    <span className="truncate text-base font-semibold text-rp-ink">{user.name}</span>
                                    {localMode ? (
                                        <span className="inline-flex shrink-0 items-center rounded-full bg-rp-mustard px-2 py-0.5 text-2xs font-medium text-rp-on-mustard" role="status">
                                            Local mode
                                        </span>
                                    ) : null}
                                </span>
                                <span className="block truncate text-xs text-rp-muted">{user.email}</span>
                            </span>
                            <CaretRight size={16} className="shrink-0 text-rp-muted" aria-hidden />
                        </button>
                    ) : null}

                    {(() => {
                        const pathname = typeof window !== 'undefined' ? window.location.pathname : '';
                        const extraExplore: Array<{ path: string; label: string; icon: Icon; active: boolean }> = [
                            ...nav.filter(i => !MOBILE_TABS.includes(i.path)).map(i => ({
                                path: i.path,
                                label: i.label,
                                icon: i.icon,
                                active: currentPath === i.path,
                            })),
                            ...(!MOBILE_TABS.includes(PATHS.roadtrips) ? [{
                                path: PATHS.roadtrips,
                                label: 'Road trips',
                                icon: Train,
                                active: pathname === PATHS.roadtrips,
                            }] : []),
                            ...(!hiddenPaths.includes(PATHS.studio) ? [{
                                path: PATHS.studio,
                                label: 'Trip Studio',
                                icon: Compass,
                                active: pathname.startsWith(PATHS.studio),
                            }] : []),
                        ];
                        return extraExplore.length > 0 ? (
                            <div className="divide-y divide-rp-line/60 overflow-hidden rounded-rp-tile bg-rp-inset/70">
                                {extraExplore.map(i => (
                                    <button
                                        key={i.path}
                                        type="button"
                                        onClick={() => go(i.path)}
                                        className="flex min-h-[52px] w-full items-center gap-3.5 px-4 text-left text-[15px] font-medium text-rp-ink outline-none transition-colors hover:bg-rp-inset active:bg-rp-line/40 focus-visible:bg-rp-inset"
                                    >
                                        <i.icon size={20} className="shrink-0 text-rp-muted" aria-hidden />
                                        <span className="flex-1 truncate">{i.label}</span>
                                        {i.active ? <span className="size-2 shrink-0 rounded-full bg-rp-green" aria-hidden /> : null}
                                        <CaretRight size={16} className="shrink-0 text-rp-muted" aria-hidden />
                                    </button>
                                ))}
                            </div>
                        ) : null;
                    })()}

                    <div className="divide-y divide-rp-line/60 overflow-hidden rounded-rp-tile bg-rp-inset/70">
                        <div className="px-4 py-1">
                            <RpToggle
                                label="Dark mode"
                                icon={isDark ? Moon : Sun}
                                checked={isDark}
                                onChange={next => handleThemeChange(next ? 'dark' : 'light')}
                            />
                        </div>
                        <button
                            type="button"
                            onClick={() => go('/settings')}
                            className="flex min-h-[52px] w-full items-center gap-3.5 px-4 text-left text-[15px] font-medium text-rp-ink outline-none transition-colors hover:bg-rp-inset active:bg-rp-line/40 focus-visible:bg-rp-inset"
                        >
                            <Gear size={20} className="shrink-0 text-rp-muted" aria-hidden />
                            <span className="flex-1 truncate">Settings</span>
                            <CaretRight size={16} className="shrink-0 text-rp-muted" aria-hidden />
                        </button>
                    </div>

                    <div className="overflow-hidden rounded-rp-tile bg-rp-inset/70">
                        <button
                            type="button"
                            onClick={() => { setSheet(null); onLogout(); }}
                            className="flex min-h-[52px] w-full items-center gap-3.5 px-4 text-left text-[15px] font-medium text-rp-rust outline-none transition-colors hover:bg-rp-inset active:bg-rp-line/40 focus-visible:bg-rp-inset"
                        >
                            <SignOut size={20} className="shrink-0" aria-hidden />
                            <span className="flex-1 truncate">Sign out</span>
                        </button>
                    </div>
                </div>
            </RpSheet>

            <QuickJumpSheet
                open={quickJumpOpen}
                onClose={() => setQuickJumpOpen(false)}
                onNavigate={go}
                hiddenPaths={hiddenPaths}
                isDark={isDark}
                onThemeChange={handleThemeChange}
            />
            <ScreenReaderAnnouncer />
        </div>
        </MotionConfig>
    );
};

const TabButton: React.FC<{ path: string; active: boolean; reduce: boolean; onClick: () => void }> = ({ path, active, reduce, onClick }) => {
    const item = SHELL_NAV.find(i => i.path === path)!;
    return (
        <button
            type="button"
            onClick={onClick}
            aria-current={active ? 'page' : undefined}
            className="flex min-h-[49px] min-w-[44px] flex-1 flex-col items-center justify-center gap-0.5 rounded-xl px-1 outline-none transition-transform duration-100 active:scale-[0.94] focus-visible:ring-2 focus-visible:ring-rp-muted"
        >
            <span className={cn('relative flex h-7 w-12 items-center justify-center rounded-full transition-colors duration-150', active ? 'text-rp-ink' : 'text-rp-muted')}>
                {active ? (
                    <motion.span
                        layoutId="rp-mob-tab-pill"
                        aria-hidden
                        transition={reduce ? { duration: 0.01 } : { type: 'spring', stiffness: 500, damping: 38 }}
                        className="absolute inset-0 rounded-full bg-rp-ink/10 dark:bg-rp-ink/15"
                    />
                ) : null}
                <span className="relative z-raised"><item.icon size={20} /></span>
            </span>
            <span className={cn('text-[0.6875rem] leading-none tracking-[-0.01em]', active ? 'font-semibold text-rp-ink' : 'font-medium text-rp-muted')}>{item.label}</span>
        </button>
    );
};
