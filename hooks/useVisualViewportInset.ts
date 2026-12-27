import { useEffect, useState } from 'react';

/** Ignore sub-60px viewport height deltas caused by mobile Safari toolbar collapse/expand. */
export function computeKeyboardInset(innerHeight: number, viewportHeight: number, offsetTop = 0): number {
  const raw = innerHeight - viewportHeight - offsetTop;
  if (!Number.isFinite(raw) || raw < 60) return 0;
  return Math.round(raw);
}

/**
 * Tracks the active virtual keyboard height (in px) using `window.visualViewport`.
 * Returns `0` when inactive, unsupported, or when height delta is below the 60px jitter floor.
 */
export function useVisualViewportInset(active: boolean): number {
  const [inset, setInset] = useState(0);

  useEffect(() => {
    if (!active || typeof window === 'undefined' || !window.visualViewport) {
      setInset(0);
      return;
    }

    const vv = window.visualViewport;
    const sync = () => {
      setInset(computeKeyboardInset(window.innerHeight, vv.height, vv.offsetTop));
    };

    sync();
    vv.addEventListener('resize', sync);
    vv.addEventListener('scroll', sync);
    window.addEventListener('resize', sync);
    return () => {
      vv.removeEventListener('resize', sync);
      vv.removeEventListener('scroll', sync);
      window.removeEventListener('resize', sync);
    };
  }, [active]);

  return active ? inset : 0;
}
