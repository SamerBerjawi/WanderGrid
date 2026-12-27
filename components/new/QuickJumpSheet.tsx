import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import {
  Airplane,
  ArrowRight,
  CalendarBlank,
  Compass,
  Gear,
  Globe,
  House,
  MagnifyingGlass,
  MapTrifold,
  Moon,
  RunningShoes,
  Suitcase,
  Sun,
  Train,
  X,
  type Icon,
} from '../ui/hugeicons';
import { dataService } from '../../services/dataService';
import { announce } from '../../services/announcer';
import { haptic } from '../../services/nativeBridge';
import { useOverlayA11y } from '../../hooks/useOverlayA11y';
import type { Trip } from '../../types';
import {
  buildQuickJumpIndex,
  searchQuickJump,
  type QuickJumpCategory,
  type QuickJumpFlightRecord,
  type QuickJumpItem,
  type QuickJumpVisitedRecord,
} from '../../utils/quickJump';
import { cn } from '../../utils/cn';
import { RpSheet, useIsMobile } from './ui';

export interface QuickJumpSheetProps {
  open: boolean;
  onClose: () => void;
  onNavigate: (path: string) => void;
  hiddenPaths?: string[];
  isDark: boolean;
  onThemeChange: (theme: 'light' | 'dark') => void;
}

const CATEGORY_LABEL: Record<QuickJumpCategory, string> = {
  trip: 'Trips',
  country: 'Countries',
  flight: 'Flights',
  page: 'Pages',
  action: 'Actions',
};

const itemIcon = (item: QuickJumpItem, isDark: boolean): Icon => {
  if (item.category === 'trip') return Suitcase;
  if (item.category === 'country') return Globe;
  if (item.category === 'flight') return Airplane;
  if (item.category === 'action') return isDark ? Sun : Moon;
  switch (item.path) {
    case '/dashboard': return House;
    case '/trips': return Suitcase;
    case '/flights': return Airplane;
    case '/calendar': return CalendarBlank;
    case '/atlas': return Globe;
    case '/activities': return RunningShoes;
    case '/map': return MapTrifold;
    case '/roadtrips': return Train;
    case '/studio': return Compass;
    case '/settings': return Gear;
    default: return ArrowRight;
  }
};

export const QuickJumpSheet: React.FC<QuickJumpSheetProps> = ({
  open,
  onClose,
  onNavigate,
  hiddenPaths = [],
  isDark,
  onThemeChange,
}) => {
  const mobile = useIsMobile();
  const reduce = useReducedMotion();
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  const [trips, setTrips] = useState<Trip[]>([]);
  const [visited, setVisited] = useState<QuickJumpVisitedRecord[]>([]);
  const [flights, setFlights] = useState<QuickJumpFlightRecord[]>([]);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    let cancelled = false;
    setLoading(true);
    Promise.allSettled([
      dataService.getTrips(),
      dataService.getVisited(),
      dataService.getFlights(),
    ]).then(([tRes, vRes, fRes]) => {
      if (cancelled) return;
      if (tRes.status === 'fulfilled' && Array.isArray(tRes.value)) setTrips(tRes.value);
      if (vRes.status === 'fulfilled' && Array.isArray(vRes.value)) setVisited(vRes.value as QuickJumpVisitedRecord[]);
      if (fRes.status === 'fulfilled' && Array.isArray(fRes.value)) setFlights(fRes.value as QuickJumpFlightRecord[]);
      setLoading(false);
    });
    const focusTimer = requestAnimationFrame(() => inputRef.current?.focus());
    return () => {
      cancelled = true;
      cancelAnimationFrame(focusTimer);
    };
  }, [open]);

  const index = useMemo(
    () => buildQuickJumpIndex({ trips, visited, flights, hiddenPaths, isDark }),
    [trips, visited, flights, hiddenPaths, isDark],
  );

  const results = useMemo(() => searchQuickJump(index, query, 24), [index, query]);

  useOverlayA11y(open && !mobile, dialogRef, onClose, { trap: true, lockScroll: true });

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open || !query.trim()) return;
    if (results.length === 0) announce('No matching results');
    else announce(`${results.length} ${results.length === 1 ? 'result' : 'results'}`);
  }, [open, query, results.length]);

  useEffect(() => {
    if (!open || results.length === 0) return;
    const activeEl = listRef.current?.querySelector<HTMLElement>(`[data-qj-idx="${activeIndex}"]`);
    activeEl?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open, results.length]);

  const selectItem = (item: QuickJumpItem) => {
    haptic('selection');
    onClose();
    if (item.actionId === 'toggle-theme') {
      onThemeChange(isDark ? 'light' : 'dark');
      return;
    }
    if (item.path) onNavigate(item.path);
  };

  const onInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (results.length > 0) setActiveIndex((i) => (i + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (results.length > 0) setActiveIndex((i) => (i - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      const target = results[activeIndex];
      if (target) {
        e.preventDefault();
        selectItem(target);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  const grouped = useMemo(() => {
    const out: Array<{ category: QuickJumpCategory; entries: Array<{ item: QuickJumpItem; flatIndex: number }> }> = [];
    const seen = new Map<QuickJumpCategory, Array<{ item: QuickJumpItem; flatIndex: number }>>();
    results.forEach((item, flatIndex) => {
      let bucket = seen.get(item.category);
      if (!bucket) {
        bucket = [];
        seen.set(item.category, bucket);
        out.push({ category: item.category, entries: bucket });
      }
      bucket.push({ item, flatIndex });
    });
    return out;
  }, [results]);

  const renderSearchBody = (compact: boolean) => (
    <div className="flex min-h-0 flex-1 flex-col">
      <div
        className={cn(
          'flex items-center gap-2.5 border-b border-rp-line/70 px-4',
          compact ? 'pb-3' : 'py-3',
        )}
      >
        <MagnifyingGlass size={18} className="shrink-0 text-rp-muted" aria-hidden />
        <input
          ref={inputRef}
          data-autofocus
          type="search"
          inputMode="search"
          enterKeyHint="go"
          autoComplete="off"
          autoCorrect="off"
          spellCheck={false}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onInputKeyDown}
          placeholder="Search trips, flights, countries, pages…"
          aria-label="Quick jump search"
          className="h-10 min-w-0 flex-1 bg-transparent text-[16px] text-rp-ink placeholder:text-rp-muted outline-none md:text-sm"
        />
        {query ? (
          <button
            type="button"
            aria-label="Clear search"
            onClick={() => { setQuery(''); inputRef.current?.focus(); }}
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
          >
            <X size={15} />
          </button>
        ) : null}
        {!compact ? (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close quick jump"
            className="inline-flex size-8 shrink-0 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
          >
            <X size={16} />
          </button>
        ) : null}
      </div>

      <div
        ref={listRef}
        role="listbox"
        aria-label="Quick jump results"
        className={cn('custom-scrollbar flex-1 overflow-y-auto px-2 py-2', !compact && 'max-h-[55vh]')}
      >
        {grouped.length === 0 ? (
          <div className="px-4 py-8 text-center">
            <p className="text-sm font-medium text-rp-ink">
              {loading ? 'Searching your travels…' : 'No matching results'}
            </p>
            <p className="mt-1 text-xs text-rp-muted">
              {loading ? 'Loading trips, countries, and flights.' : 'Try a trip name, airport code, country, or page.'}
            </p>
          </div>
        ) : (
          grouped.map((group) => (
            <div key={group.category} className="mb-2 last:mb-0">
              <p className="px-3 pt-2 pb-1 text-2xs font-semibold uppercase tracking-wider text-rp-muted">
                {CATEGORY_LABEL[group.category]}
              </p>
              <div className="flex flex-col gap-0.5">
                {group.entries.map(({ item, flatIndex }) => {
                  const IconC = itemIcon(item, isDark);
                  const active = flatIndex === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={active}
                      data-qj-idx={flatIndex}
                      onMouseEnter={() => setActiveIndex(flatIndex)}
                      onClick={() => selectItem(item)}
                      className={cn(
                        'flex w-full items-center gap-3 rounded-rp-inset px-3 py-2 text-left outline-none transition-colors duration-100',
                        compact ? 'min-h-[52px]' : 'min-h-[44px]',
                        active ? 'bg-rp-inset text-rp-ink' : 'text-rp-ink hover:bg-rp-inset/60',
                      )}
                    >
                      <span
                        className={cn(
                          'flex size-8 shrink-0 items-center justify-center rounded-[10px]',
                          active ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset text-rp-muted',
                        )}
                      >
                        <IconC size={16} aria-hidden />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-medium text-rp-ink">{item.title}</span>
                        {item.subtitle ? (
                          <span className="block truncate text-xs text-rp-muted">{item.subtitle}</span>
                        ) : null}
                      </span>
                      {item.badge ? (
                        <span className="rp-tabular shrink-0 rounded-full bg-rp-inset px-2 py-0.5 text-2xs font-semibold text-rp-muted">
                          {item.badge}
                        </span>
                      ) : (
                        <ArrowRight size={14} className={cn('shrink-0 text-rp-muted transition-opacity', active ? 'opacity-100' : 'opacity-40')} aria-hidden />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          ))
        )}
      </div>

      {!compact ? (
        <div className="flex items-center justify-between border-t border-rp-line/70 px-4 py-2 text-2xs text-rp-muted">
          <div className="flex items-center gap-3">
            <span>↑↓ Navigate</span>
            <span>↵ Open</span>
            <span>Esc Close</span>
          </div>
          {loading ? <span>Syncing…</span> : <span className="rp-tabular">{results.length} shown</span>}
        </div>
      ) : null}
    </div>
  );

  if (mobile) {
    return (
      <RpSheet modal open={open} onClose={onClose} title="Quick jump">
        <div className="-mx-2 flex flex-col">{renderSearchBody(true)}</div>
      </RpSheet>
    );
  }

  if (typeof document === 'undefined') return null;

  return createPortal(
    <AnimatePresence>
      {open ? (
        <div
          ref={dialogRef}
          tabIndex={-1}
          className="rp-root fixed inset-0 z-modal flex items-start justify-center px-4 pt-[12vh] outline-none"
          role="dialog"
          aria-modal="true"
          aria-label="Quick jump"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0.01 : 0.14 }}
            onClick={onClose}
            className="fixed inset-0 z-modal-backdrop bg-rp-canvas/55 backdrop-blur-md"
          />
          <motion.div
            initial={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: -8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, scale: 0.97, y: -8 }}
            transition={{ duration: reduce ? 0.01 : 0.16, ease: [0.23, 1, 0.32, 1] }}
            className="relative z-modal flex w-full max-w-lg flex-col overflow-hidden rounded-rp-card border border-rp-line bg-rp-surface rp-shadow-float"
          >
            {renderSearchBody(false)}
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
};
