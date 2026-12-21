import { useEffect } from 'react';
import { dataService } from '../services/dataService';

/** Sets or clears the installed app icon badge (iOS/iPadOS 16.4+ & macOS Safari/Chromium) safely. */
export const updateAppBadge = (count: number): void => {
  if (typeof navigator === 'undefined') return;
  const nav = navigator as Navigator & {
    setAppBadge?: (count?: number) => Promise<void>;
    clearAppBadge?: () => Promise<void>;
  };
  if (count > 0 && typeof nav.setAppBadge === 'function') {
    void nav.setAppBadge(count).catch(() => undefined);
  } else if (typeof nav.clearAppBadge === 'function') {
    void nav.clearAppBadge().catch(() => undefined);
  }
};

/** Keeps the app icon badge synced with unread aviation flight events while online. */
export function useAppBadge(enabled: boolean): void {
  useEffect(() => {
    if (!enabled || !dataService.isDatabaseMode()) return;
    let active = true;

    const sync = async () => {
      if (!active || navigator.onLine === false) return;
      const token = localStorage.getItem('wandergrid_session_token');
      if (!token) return;
      try {
        const res = await fetch('/api/aviation/events', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!res.ok) return;
        const data = await res.json();
        const events = Array.isArray(data?.events) ? data.events : [];
        const unread = events.filter((e: any) => !e?.read_at && !e?.dismissed_at).length;
        if (active) updateAppBadge(unread);
      } catch {
        // Offline or server unavailable: leave badge as-is.
      }
    };

    void sync();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') void sync();
    };
    document.addEventListener('visibilitychange', onVisibility);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') void sync();
    }, 5 * 60 * 1000);

    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      window.clearInterval(interval);
    };
  }, [enabled]);
}
