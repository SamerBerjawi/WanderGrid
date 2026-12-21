import React, { useEffect, useRef, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { MorphicNavbar } from '../kokonutui/split-nav';
import SwitchButton from '../kokonutui/switch-button';
import {
    Airplane, CalendarBlank, DotsThreeOutline, Gear, Globe, House, MapTrifold, SignOut, Suitcase, UserCircle, type Icon,
    RunningShoes,
} from '../ui/hugeicons';
import type { User } from '../../types';
import { RpSheet } from './ui';
import { cn } from '../../utils/cn';
import { PATHS, resolveRoute } from '../../utils/routes';
import { mobileTabs } from '../../utils/modules';
import { useAppShortcuts } from '../../hooks/useAppShortcuts';
import { useAppBadge } from '../../hooks/useAppBadge';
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
    const [sheet, setSheet] = useState<'more' | null>(null);
    const nav = SHELL_NAV.filter(i => !hiddenPaths.includes(i.path));
    const MOBILE_TABS = mobileTabs(nav.map(i => i.path));
    const navItems = Object.fromEntries(nav.map(i => [i.path, { name: i.label, shortName: i.shortLabel, icon: i.icon }]));
    const go = (path: string) => { setSheet(null); onNavigate(path); };
    useAppShortcuts(nav.map(i => i.path), go);
    useAppBadge(!localMode);

    return (
        <div className="rp-root rp-canvas-glow fixed inset-0 flex h-full w-full flex-col overflow-hidden bg-rp-canvas font-rp text-rp-ink antialiased">
            {/* Header: floats over full-bleed pages */}
            <header
                className={cn(
                    'pointer-events-none z-sticky flex items-center justify-between gap-3 pt-[calc(12px+env(safe-area-inset-top,0px))] pl-[calc(12px+env(safe-area-inset-left,0px))] pr-[calc(12px+env(safe-area-inset-right,0px))] sm:pl-[calc(16px+env(safe-area-inset-left,0px))] sm:pr-[calc(16px+env(safe-area-inset-right,0px))]',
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
                    <SwitchButton
                        showLabel={false}
                        className="rp-shadow-soft"
                        theme={isDark ? 'dark' : 'light'}
                        onThemeChange={onThemeChange}
                    />
                    <AccountButton user={user} onNavigate={go} onLogout={onLogout} />
                </div>
            </header>

            <main className="relative min-h-0 flex-1"><CarrierLogoProvider>{children}</CarrierLogoProvider></main>

            {/* Mobile bottom tab bar (decision 7) */}
            <nav aria-label="Main" className="pointer-events-none absolute inset-x-0 bottom-0 z-sticky pl-[calc(12px+env(safe-area-inset-left,0px))] pr-[calc(12px+env(safe-area-inset-right,0px))] pb-[calc(10px+env(safe-area-inset-bottom,0px))] md:hidden">
                <div className="pointer-events-auto mx-auto flex max-w-md items-center justify-between rounded-full bg-rp-surface p-1.5 rp-shadow-soft">
                    {MOBILE_TABS.map(path => <TabButton key={path} path={path} active={currentPath === path} onClick={() => go(path)} />)}
                    <button
                        type="button"
                        aria-label="More"
                        onClick={() => setSheet('more')}
                        className="flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-full px-2 text-rp-muted outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <DotsThreeOutline size={20} />
                        <span className="text-xs">More</span>
                    </button>
                </div>
            </nav>

            <RpSheet modal open={sheet === 'more'} onClose={() => setSheet(null)} title="More">
                <div className="flex flex-col gap-1">
                    {nav.filter(i => !MOBILE_TABS.includes(i.path)).map(i => (
                        <button key={i.path} type="button" onClick={() => go(i.path)} className="flex min-h-12 items-center gap-3 rounded-rp-inset px-3 text-base text-rp-ink hover:bg-rp-inset">
                            <i.icon size={20} /> {i.label}
                        </button>
                    ))}
                    {user?.id ? (
                        <button type="button" onClick={() => go(PATHS.member(user.id))} className="flex min-h-12 items-center gap-3 rounded-rp-inset px-3 text-base text-rp-ink hover:bg-rp-inset">
                            <UserCircle size={20} /> My profile
                        </button>
                    ) : null}
                    <button type="button" onClick={() => go('/settings')} className="flex min-h-12 items-center gap-3 rounded-rp-inset px-3 text-base text-rp-ink hover:bg-rp-inset">
                        <Gear size={20} /> Settings
                    </button>
                    <button type="button" onClick={() => { setSheet(null); onLogout(); }} className="flex min-h-12 items-center gap-3 rounded-rp-inset px-3 text-base text-rp-ink hover:bg-rp-inset">
                        <SignOut size={20} /> Sign out
                    </button>
                </div>
            </RpSheet>
        </div>
    );
};

const TabButton: React.FC<{ path: string; active: boolean; onClick: () => void }> = ({ path, active, onClick }) => {
    const item = SHELL_NAV.find(i => i.path === path)!;
    return (
        <button
            type="button"
            onClick={onClick}
            aria-current={active ? 'page' : undefined}
            className={cn(
                'flex min-h-11 min-w-11 flex-col items-center justify-center gap-0.5 rounded-full px-2 outline-none focus-visible:ring-2 focus-visible:ring-rp-muted',
                active ? 'text-rp-ink' : 'text-rp-muted'
            )}
        >
            <item.icon size={20} />
            <span className="text-xs">{item.label}</span>
        </button>
    );
};
