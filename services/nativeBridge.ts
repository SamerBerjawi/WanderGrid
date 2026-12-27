/**
 * Runtime Capacitor / Native iOS bridge for WanderGrid.
 *
 * Detects `window.Capacitor` at runtime with zero `@capacitor/*` package imports,
 * so the web build and TypeScript check stay completely dependency-free until the
 * project is wrapped with Capacitor.
 */

export type HapticKind = 'selection' | 'light' | 'medium' | 'heavy' | 'success' | 'warning' | 'error';

interface CapacitorListenerHandle {
  remove: () => void | Promise<void>;
}

interface CapacitorPlugins {
  Haptics?: {
    selectionChanged?: () => void | Promise<void>;
    impact?: (options: { style: 'LIGHT' | 'MEDIUM' | 'HEAVY' }) => void | Promise<void>;
    notification?: (options: { type: 'SUCCESS' | 'WARNING' | 'ERROR' }) => void | Promise<void>;
  };
  StatusBar?: {
    setStyle?: (options: { style: 'DARK' | 'LIGHT' }) => void | Promise<void>;
    setBackgroundColor?: (options: { color: string }) => void | Promise<void>;
  };
  App?: {
    addListener?: (
      eventName: string,
      listenerFunc: (event: Record<string, unknown>) => void,
    ) => CapacitorListenerHandle | Promise<CapacitorListenerHandle>;
  };
}

interface CapacitorRuntime {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: CapacitorPlugins;
}

const getCapacitor = (): CapacitorRuntime | undefined => {
  if (typeof window === 'undefined') return undefined;
  return (window as unknown as { Capacitor?: CapacitorRuntime }).Capacitor;
};

export const isNativePlatform = (): boolean => {
  const cap = getCapacitor();
  if (!cap) return false;
  try {
    if (typeof cap.isNativePlatform === 'function') return Boolean(cap.isNativePlatform());
    const p = cap.getPlatform?.();
    return p === 'ios' || p === 'android';
  } catch {
    return false;
  }
};

export const getNativePlatform = (): 'ios' | 'android' | 'web' => {
  const cap = getCapacitor();
  if (!cap) return 'web';
  try {
    const p = cap.getPlatform?.();
    if (p === 'ios' || p === 'android') return p;
    return isNativePlatform() ? 'ios' : 'web';
  } catch {
    return 'web';
  }
};

const WEB_VIBRATE_PATTERNS: Record<HapticKind, number | number[]> = {
  selection: 6,
  light: 10,
  medium: 16,
  heavy: 24,
  success: [10, 35, 12],
  warning: [18, 35, 18],
  error: [18, 35, 18],
};

const prefersReducedMotion = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
  try {
    return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch {
    return false;
  }
};

/** Fire a native Capacitor haptic when available, otherwise fall back to subtle Web Vibration API feedback. */
export function haptic(kind: HapticKind): void {
  try {
    const hapticsPlugin = getCapacitor()?.Plugins?.Haptics;
    if (hapticsPlugin) {
      if (kind === 'selection') {
        void hapticsPlugin.selectionChanged?.();
      } else if (kind === 'light' || kind === 'medium' || kind === 'heavy') {
        void hapticsPlugin.impact?.({ style: kind.toUpperCase() as 'LIGHT' | 'MEDIUM' | 'HEAVY' });
      } else {
        void hapticsPlugin.notification?.({ type: kind.toUpperCase() as 'SUCCESS' | 'WARNING' | 'ERROR' });
      }
      return;
    }
    if (prefersReducedMotion()) return;
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(WEB_VIBRATE_PATTERNS[kind]);
    }
  } catch {
    // Haptics are best-effort; never interrupt user interaction.
  }
}

/** Sync the browser theme-color meta tag and native Capacitor StatusBar style/background. */
export function syncNativeStatusBar(isDark: boolean): void {
  const color = isDark ? '#111412' : '#EBE8E1';
  try {
    if (typeof document !== 'undefined') {
      let meta = document.getElementById('theme-color-meta') as HTMLMetaElement | null;
      if (!meta) {
        meta = document.querySelector('meta[name="theme-color"]:not([media])') as HTMLMetaElement | null;
      }
      if (meta) meta.setAttribute('content', color);
    }
    const statusBar = getCapacitor()?.Plugins?.StatusBar;
    if (statusBar) {
      void statusBar.setStyle?.({ style: isDark ? 'DARK' : 'LIGHT' });
      void statusBar.setBackgroundColor?.({ color });
    }
  } catch {
    // Ignore status-bar sync errors outside native shells.
  }
}

/**
 * Parse a Capacitor deep link (`wandergrid://trip/123`, `wandergrid:///atlas?country=JP`,
 * or `https://example.com/trip/123?tab=plan`) into a normalized internal `pathname + search`
 * string starting with `/`, or `null` if invalid.
 */
export function parseNativeDeepLink(rawUrl: string): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    const scheme = parsed.protocol.toLowerCase();
    if (scheme === 'wandergrid:') {
      const hostPart = parsed.hostname ? `/${parsed.hostname}` : '';
      const pathPart = parsed.pathname || '';
      const combined = `${hostPart}${pathPart}`.replace(/\/{2,}/g, '/');
      const normalized = combined.startsWith('/') ? combined : `/${combined}`;
      return `${normalized || '/'}${parsed.search}`;
    }
    if (scheme === 'https:' || scheme === 'http:') {
      const pathPart = parsed.pathname || '/';
      const normalized = pathPart.startsWith('/') ? pathPart : `/${pathPart}`;
      return `${normalized}${parsed.search}`;
    }
    return null;
  } catch {
    if (trimmed.startsWith('/')) return trimmed;
    return null;
  }
}

/**
 * Register Capacitor `App` deep-link and hardware back-button listeners.
 * Returns a cleanup function that safely removes all registered handles.
 */
export function registerNativeAppListeners(onNavigate: (path: string) => void): () => void {
  const appPlugin = getCapacitor()?.Plugins?.App;
  if (!appPlugin || typeof appPlugin.addListener !== 'function') {
    return () => {};
  }

  let disposed = false;
  const handles: CapacitorListenerHandle[] = [];

  const track = (maybePromise: CapacitorListenerHandle | Promise<CapacitorListenerHandle>) => {
    Promise.resolve(maybePromise)
      .then((handle) => {
        if (!handle || typeof handle.remove !== 'function') return;
        if (disposed) {
          void handle.remove();
        } else {
          handles.push(handle);
        }
      })
      .catch(() => {
        // Ignore listener registration errors.
      });
  };

  try {
    track(
      appPlugin.addListener('appUrlOpen', (event) => {
        const url = typeof event?.url === 'string' ? event.url : '';
        const target = parseNativeDeepLink(url);
        if (target) onNavigate(target);
      }),
    );
    track(
      appPlugin.addListener('backButton', (event) => {
        if (event?.canGoBack && typeof window !== 'undefined') {
          window.history.back();
        }
      }),
    );
  } catch {
    // Ignore unsupported plugin events.
  }

  return () => {
    disposed = true;
    while (handles.length > 0) {
      const handle = handles.pop();
      try {
        void handle?.remove?.();
      } catch {
        // Ignore cleanup failures.
      }
    }
  };
}
