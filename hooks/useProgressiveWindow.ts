import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';

/** Pure helper that advances a progressive list limit without exceeding `total`. */
export function clampWindowLimit(current: number, total: number, chunk: number): number {
  const safeTotal = Math.max(0, Math.floor(total));
  const safeCurrent = Math.max(0, Math.floor(current));
  const safeChunk = Math.max(1, Math.floor(chunk));
  if (safeTotal === 0) return 0;
  return Math.min(safeTotal, safeCurrent + safeChunk);
}

export interface ProgressiveWindowOptions {
  initial?: number;
  chunk?: number;
  resetKey?: unknown;
  enabled?: boolean;
}

export interface ProgressiveWindowResult<T> {
  visible: T[];
  hasMore: boolean;
  remaining: number;
  sentinelRef: RefObject<HTMLDivElement | null>;
  showMore: () => void;
}

/**
 * Incrementally reveals large lists as the user scrolls near the bottom sentinel,
 * avoiding single-frame mount jank on 100+ flights, airports, or activities.
 * Safe in jsdom environments where `IntersectionObserver` is unavailable.
 */
export function useProgressiveWindow<T>(
  items: readonly T[],
  options: ProgressiveWindowOptions = {},
): ProgressiveWindowResult<T> {
  const { initial = 40, chunk = 40, resetKey, enabled = true } = options;
  const [limit, setLimit] = useState(initial);
  const sentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setLimit(initial);
  }, [resetKey, initial]);

  const total = items.length;
  const hasMore = enabled && limit < total;
  const remaining = Math.max(0, total - limit);

  const showMore = useCallback(() => {
    setLimit((prev) => clampWindowLimit(prev, total, chunk));
  }, [total, chunk]);

  useEffect(() => {
    if (!enabled || !hasMore) return;
    const el = sentinelRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setLimit((prev) => clampWindowLimit(prev, total, chunk));
        }
      },
      { rootMargin: '500px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [enabled, hasMore, total, chunk]);

  const visible = useMemo(
    () => (enabled ? items.slice(0, limit) : items.slice()),
    [enabled, items, limit],
  );

  return { visible, hasMore, remaining, sentinelRef, showMore };
}
