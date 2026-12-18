import { useState, useEffect, useCallback } from 'react';

export interface StorageEstimateInfo {
  usageMB: number;
  quotaMB: number;
  percentage: number;
}

export type PWAPlatform = 'ios' | 'ipados' | 'macos-safari' | 'android' | 'desktop';

/** Identifies the runtime platform so iPadOS 13+ and macOS Safari receive accurate install guidance. */
export function detectPWAPlatform(ua: string, navPlatform = '', maxTouchPoints = 0): PWAPlatform {
  if (/iPhone|iPod/.test(ua)) return 'ios';
  if (/iPad/.test(ua) || ((navPlatform === 'MacIntel' || /Macintosh/.test(ua)) && maxTouchPoints > 1)) return 'ipados';
  if (/Android/.test(ua)) return 'android';
  if (/Macintosh/.test(ua) && /Safari/.test(ua) && !/Chrome|Chromium|Edg|OPR|Firefox|FxiOS|CriOS/.test(ua)) {
    return 'macos-safari';
  }
  return 'desktop';
}

export type PWAUpdateCheckResult = 'update_found' | 'up_to_date' | 'unavailable';

export interface PWAState {
  isInstalled: boolean;
  isInstallable: boolean;
  isOnline: boolean;
  isUpdateAvailable: boolean;
  platform: PWAPlatform;
  promptInstall: () => Promise<{ outcome: 'accepted' | 'dismissed' | 'instructions_needed' }>;
  updateApp: () => void;
  checkForUpdate: () => Promise<PWAUpdateCheckResult>;
  getStorageEstimate: () => Promise<StorageEstimateInfo | null>;
  clearAppCache: () => Promise<void>;
}

// Global reference for deferred install prompt and controlled SW updates
let globalDeferredPrompt: any = null;
let reloadOnControllerChange = false;
let lastUpdateCheckAt = 0;
const UPDATE_CHECK_MIN_INTERVAL_MS = 30 * 60 * 1000;

/** True when returning to the app should trigger a throttled service worker update check. */
export function shouldCheckForUpdate(
  visibilityState: string,
  online: boolean,
  lastCheckAt: number,
  now: number,
  minIntervalMs = UPDATE_CHECK_MIN_INTERVAL_MS,
): boolean {
  return visibilityState === 'visible' && online && now - lastCheckAt >= minIntervalMs;
}

export function usePWA(): PWAState {
  const [isInstalled, setIsInstalled] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return (
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as any).standalone === true ||
      document.referrer.includes('android-app://')
    );
  });

  const [isInstallable, setIsInstallable] = useState<boolean>(() => !!globalDeferredPrompt);
  const [isOnline, setIsOnline] = useState<boolean>(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [isUpdateAvailable, setIsUpdateAvailable] = useState<boolean>(false);
  const [waitingWorker, setWaitingWorker] = useState<ServiceWorker | null>(null);

  // Platform detection
  const platform: PWAPlatform = (() => {
    if (typeof window === 'undefined' || (window as any).MSStream) return 'desktop';
    return detectPWAPlatform(
      window.navigator.userAgent,
      window.navigator.platform || '',
      window.navigator.maxTouchPoints || 0,
    );
  })();

  // Track online/offline status
  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  // Track display mode changes (e.g. user installs or launches as standalone)
  useEffect(() => {
    const mediaQuery = window.matchMedia('(display-mode: standalone)');
    const handleDisplayModeChange = (e: MediaQueryListEvent) => {
      setIsInstalled(e.matches);
      if (e.matches) {
        setIsInstallable(false);
      }
    };

    if (mediaQuery.addEventListener) {
      mediaQuery.addEventListener('change', handleDisplayModeChange);
      return () => mediaQuery.removeEventListener('change', handleDisplayModeChange);
    }
  }, []);

  // Intercept beforeinstallprompt
  useEffect(() => {
    const handleBeforeInstallPrompt = (e: Event) => {
      // Prevent the mini-infobar from appearing on mobile
      e.preventDefault();
      globalDeferredPrompt = e;
      setIsInstallable(true);
    };

    const handleAppInstalled = () => {
      globalDeferredPrompt = null;
      setIsInstallable(false);
      setIsInstalled(true);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  // Monitor Service Worker updates and check when returning to the app
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    let active = true;
    let currentReg: ServiceWorkerRegistration | null = null;
    let refreshing = false;

    const onControllerChange = () => {
      if (reloadOnControllerChange && !refreshing) {
        refreshing = true;
        window.location.reload();
      }
    };

    const watchWorker = (worker: ServiceWorker | null) => {
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (!active) return;
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          setWaitingWorker(worker);
          setIsUpdateAvailable(true);
        }
      });
    };

    const onUpdateFound = () => {
      if (currentReg) watchWorker(currentReg.installing);
    };

    const watchRegistration = (reg: ServiceWorkerRegistration) => {
      if (!active) return;
      if (currentReg && currentReg !== reg) {
        currentReg.removeEventListener('updatefound', onUpdateFound);
      }
      currentReg = reg;
      if (reg.waiting) {
        setWaitingWorker(reg.waiting);
        setIsUpdateAvailable(true);
      }
      reg.removeEventListener('updatefound', onUpdateFound);
      reg.addEventListener('updatefound', onUpdateFound);
    };

    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);

    navigator.serviceWorker.getRegistration().then((reg) => {
      if (!active) return;
      if (reg) {
        watchRegistration(reg);
        return;
      }
      navigator.serviceWorker.ready.then(watchRegistration).catch(() => undefined);
    }).catch(() => undefined);

    const onVisibilityChange = () => {
      const now = Date.now();
      if (!currentReg || !shouldCheckForUpdate(document.visibilityState, navigator.onLine !== false, lastUpdateCheckAt, now)) {
        return;
      }
      lastUpdateCheckAt = now;
      void currentReg.update().catch(() => undefined);
    };

    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      active = false;
      currentReg?.removeEventListener('updatefound', onUpdateFound);
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, []);

  // Trigger Install Prompt
  const promptInstall = useCallback(async (): Promise<{ outcome: 'accepted' | 'dismissed' | 'instructions_needed' }> => {
    if (globalDeferredPrompt) {
      try {
        globalDeferredPrompt.prompt();
        const choiceResult = await globalDeferredPrompt.userChoice;
        globalDeferredPrompt = null;
        setIsInstallable(false);
        if (choiceResult.outcome === 'accepted') {
          setIsInstalled(true);
          return { outcome: 'accepted' };
        }
        return { outcome: 'dismissed' };
      } catch (err) {
        console.error('Error invoking PWA install prompt:', err);
        return { outcome: 'dismissed' };
      }
    }

    if (platform === 'ios' || platform === 'ipados' || platform === 'macos-safari') {
      return { outcome: 'instructions_needed' };
    }

    return { outcome: 'dismissed' };
  }, [platform]);

  // Activate pending update and reload only after the user asks for it
  const updateApp = useCallback(() => {
    if (waitingWorker) {
      reloadOnControllerChange = true;
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
      window.setTimeout(() => window.location.reload(), 2000);
      return;
    }
    window.location.reload();
  }, [waitingWorker]);

  // Manually check for a new service worker version
  const checkForUpdate = useCallback(async (): Promise<PWAUpdateCheckResult> => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return 'unavailable';
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) return 'unavailable';
      lastUpdateCheckAt = Date.now();
      await reg.update();
      if (reg.waiting) {
        setWaitingWorker(reg.waiting);
        setIsUpdateAvailable(true);
        return 'update_found';
      }
      const installing = reg.installing;
      if (!installing) return 'up_to_date';
      return await new Promise<PWAUpdateCheckResult>((resolve) => {
        const timer = window.setTimeout(() => resolve('up_to_date'), 5000);
        installing.addEventListener('statechange', () => {
          if (installing.state === 'installed' && navigator.serviceWorker.controller) {
            window.clearTimeout(timer);
            setWaitingWorker(installing);
            setIsUpdateAvailable(true);
            resolve('update_found');
          } else if (installing.state === 'redundant' || installing.state === 'activated') {
            window.clearTimeout(timer);
            resolve('up_to_date');
          }
        });
      });
    } catch {
      return 'unavailable';
    }
  }, []);

  // Estimate storage usage
  const getStorageEstimate = useCallback(async (): Promise<StorageEstimateInfo | null> => {
    if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.estimate) {
      return null;
    }
    try {
      const estimate = await navigator.storage.estimate();
      const usageMB = (estimate.usage || 0) / (1024 * 1024);
      const quotaMB = (estimate.quota || 0) / (1024 * 1024);
      const percentage = quotaMB > 0 ? Math.min(100, Math.round((usageMB / quotaMB) * 100)) : 0;
      return {
        usageMB: Math.round(usageMB * 10) / 10,
        quotaMB: Math.round(quotaMB),
        percentage,
      };
    } catch (e) {
      console.warn('Could not estimate storage:', e);
      return null;
    }
  }, []);

  // Clear caches and reset service workers
  const clearAppCache = useCallback(async () => {
    try {
      if ('caches' in window) {
        const keys = await caches.keys();
        await Promise.all(keys.map((key) => caches.delete(key)));
      }
      if ('serviceWorker' in navigator) {
        const registrations = await navigator.serviceWorker.getRegistrations();
        await Promise.all(registrations.map((reg) => reg.unregister()));
      }
      window.location.reload();
    } catch (e) {
      console.error('Failed to clear app cache:', e);
      window.location.reload();
    }
  }, []);

  return {
    isInstalled,
    isInstallable,
    isOnline,
    isUpdateAvailable,
    platform,
    promptInstall,
    updateApp,
    checkForUpdate,
    getStorageEstimate,
    clearAppCache,
  };
}
