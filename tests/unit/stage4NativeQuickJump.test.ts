import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getNativePlatform,
  haptic,
  isNativePlatform,
  parseNativeDeepLink,
  registerNativeAppListeners,
  syncNativeStatusBar,
} from '../../services/nativeBridge';
import { buildQuickJumpIndex, searchQuickJump } from '../../utils/quickJump';
import { matchAppShortcut } from '../../hooks/useAppShortcuts';
import { computeKeyboardInset } from '../../hooks/useVisualViewportInset';
import type { Trip } from '../../types';

describe('nativeBridge', () => {
  const originalCapacitor = (window as unknown as { Capacitor?: unknown }).Capacitor;
  const originalVibrate = navigator.vibrate;

  beforeEach(() => {
    delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    document.head.innerHTML = '<meta name="theme-color" content="#111412" id="theme-color-meta" />';
  });

  afterEach(() => {
    if (originalCapacitor === undefined) {
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    } else {
      (window as unknown as { Capacitor?: unknown }).Capacitor = originalCapacitor;
    }
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: originalVibrate,
    });
    vi.restoreAllMocks();
  });

  it('dispatches Capacitor Haptics plugin calls when running inside a native shell', () => {
    const selectionChanged = vi.fn();
    const impact = vi.fn();
    const notification = vi.fn();

    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
      Plugins: {
        Haptics: { selectionChanged, impact, notification },
      },
    };

    expect(isNativePlatform()).toBe(true);
    expect(getNativePlatform()).toBe('ios');

    haptic('selection');
    haptic('light');
    haptic('medium');
    haptic('success');
    haptic('error');

    expect(selectionChanged).toHaveBeenCalledTimes(1);
    expect(impact).toHaveBeenNthCalledWith(1, { style: 'LIGHT' });
    expect(impact).toHaveBeenNthCalledWith(2, { style: 'MEDIUM' });
    expect(notification).toHaveBeenNthCalledWith(1, { type: 'SUCCESS' });
    expect(notification).toHaveBeenNthCalledWith(2, { type: 'ERROR' });
  });

  it('falls back to navigator.vibrate on web when Capacitor is absent', () => {
    const vibrate = vi.fn(() => true);
    Object.defineProperty(navigator, 'vibrate', {
      configurable: true,
      writable: true,
      value: vibrate,
    });

    expect(isNativePlatform()).toBe(false);
    expect(getNativePlatform()).toBe('web');

    haptic('selection');
    haptic('success');

    expect(vibrate).toHaveBeenNthCalledWith(1, 6);
    expect(vibrate).toHaveBeenNthCalledWith(2, [10, 35, 12]);
  });

  it('syncs theme-color meta tag and Capacitor StatusBar plugin', () => {
    const setStyle = vi.fn();
    const setBackgroundColor = vi.fn();
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
      Plugins: {
        StatusBar: { setStyle, setBackgroundColor },
      },
    };

    syncNativeStatusBar(false);
    expect(document.getElementById('theme-color-meta')?.getAttribute('content')).toBe('#EBE8E1');
    expect(setStyle).toHaveBeenCalledWith({ style: 'LIGHT' });
    expect(setBackgroundColor).toHaveBeenCalledWith({ color: '#EBE8E1' });

    syncNativeStatusBar(true);
    expect(document.getElementById('theme-color-meta')?.getAttribute('content')).toBe('#111412');
    expect(setStyle).toHaveBeenLastCalledWith({ style: 'DARK' });
    expect(setBackgroundColor).toHaveBeenLastCalledWith({ color: '#111412' });
  });

  it('parses wandergrid:// custom scheme and https universal links', () => {
    expect(parseNativeDeepLink('wandergrid://trip/abc-123')).toBe('/trip/abc-123');
    expect(parseNativeDeepLink('wandergrid:///atlas?country=JP')).toBe('/atlas?country=JP');
    expect(parseNativeDeepLink('https://wandergrid.app/flights?tab=logbook')).toBe('/flights?tab=logbook');
    expect(parseNativeDeepLink('')).toBeNull();
    expect(parseNativeDeepLink('mailto:test@example.com')).toBeNull();
  });

  it('registers and cleans up Capacitor App listeners', async () => {
    const listeners: Record<string, (ev: Record<string, unknown>) => void> = {};
    const removeSpy = vi.fn();
    (window as unknown as { Capacitor?: unknown }).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'ios',
      Plugins: {
        App: {
          addListener: (name: string, fn: (ev: Record<string, unknown>) => void) => {
            listeners[name] = fn;
            return { remove: removeSpy };
          },
        },
      },
    };

    const onNavigate = vi.fn();
    const cleanup = registerNativeAppListeners(onNavigate);
    listeners.appUrlOpen({ url: 'wandergrid://trip/42' });
    expect(onNavigate).toHaveBeenCalledWith('/trip/42');

    cleanup();
    await Promise.resolve();
    expect(removeSpy).toHaveBeenCalledTimes(2);
  });
});

describe('quickJump index and search', () => {
  const sampleTrips = [
    {
      id: 't-jp',
      name: 'Autumn in Kyoto',
      location: 'Japan',
      startDate: '2026-10-12',
      endDate: '2026-10-24',
      archived: false,
    },
    {
      id: 't-old',
      name: 'Old Archived Trip',
      location: 'Spain',
      startDate: '2020-05-01',
      endDate: '2020-05-07',
      archived: true,
    },
    {
      id: 't-pt',
      name: 'Lisbon Weekend',
      location: 'Portugal',
      startDate: '2026-11-01',
      endDate: '2026-11-04',
      archived: false,
    },
  ] as unknown as Trip[];

  const index = buildQuickJumpIndex({
    trips: sampleTrips,
    visited: [
      { type: 'country', code: 'JP', name: 'Japan', status: 'Visited' },
      { type: 'country', code: 'JP', name: 'Japan duplicate', status: 'Visited' },
      { type: 'country', code: 'PT', name: 'Portugal', isWishlist: true },
    ],
    flights: [
      {
        id: 'f-1',
        origin: 'CDG',
        destination: 'HND',
        carrier: 'Air France',
        flightNumber: 'AF274',
        departureDate: '2026-10-12',
        aircraft: 'A350-900',
        tripId: 't-jp',
      },
      {
        id: 'f-2',
        origin: 'LIS',
        destination: 'MAD',
        carrier: 'TAP',
        flightNumber: 'TP1014',
        departureDate: '2026-11-04',
        tripId: 'unassigned',
      },
    ],
    hiddenPaths: ['/activities'],
    isDark: true,
  });

  it('builds deduplicated index respecting hiddenPaths and archived trips', () => {
    expect(index.some((i) => i.path === '/activities')).toBe(false);
    expect(index.some((i) => i.id === 'trip:t-old')).toBe(false);
    expect(index.filter((i) => i.id === 'country:JP')).toHaveLength(1);
    expect(index.find((i) => i.id === 'flight:f-1')?.path).toBe('/trip/t-jp');
    expect(index.find((i) => i.id === 'flight:f-2')?.path).toBe('/flights');
    expect(index.find((i) => i.actionId === 'toggle-theme')?.title).toBe('Switch to light mode');
  });

  it('returns curated defaults for empty query', () => {
    const defaults = searchQuickJump(index, '');
    expect(defaults.some((i) => i.id === 'trip:t-pt')).toBe(true);
    expect(defaults.some((i) => i.id === 'trip:t-jp')).toBe(true);
    expect(defaults.some((i) => i.path === '/dashboard')).toBe(true);
    expect(defaults.some((i) => i.actionId === 'toggle-theme')).toBe(true);
  });

  it('ranks prefix matches and supports multi-token IATA/flight/country search', () => {
    const kyoto = searchQuickJump(index, 'kyoto');
    expect(kyoto[0]?.id).toBe('trip:t-jp');

    const afFlight = searchQuickJump(index, 'cdg hnd a350');
    expect(afFlight).toHaveLength(1);
    expect(afFlight[0]?.id).toBe('flight:f-1');

    const jpCountry = searchQuickJump(index, 'jp');
    expect(jpCountry[0]?.id).toBe('country:JP');
  });
});

describe('matchAppShortcut', () => {
  it('matches Cmd+K / Ctrl+K even inside editable inputs', () => {
    const input = document.createElement('input');
    expect(
      matchAppShortcut({ key: 'k', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, target: input }),
    ).toEqual({ type: 'quick-jump' });
    expect(
      matchAppShortcut({ key: 'K', metaKey: false, ctrlKey: true, altKey: false, shiftKey: false, target: input }),
    ).toEqual({ type: 'quick-jump' });
  });

  it('still ignores Cmd+1 inside editable inputs', () => {
    const input = document.createElement('input');
    expect(
      matchAppShortcut({ key: '1', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, target: input }),
    ).toBeNull();
    expect(
      matchAppShortcut({ key: '1', metaKey: true, ctrlKey: false, altKey: false, shiftKey: false, target: document.body }),
    ).toEqual({ type: 'tab', index: 0 });
  });
});

describe('computeKeyboardInset', () => {
  it('ignores sub-60px toolbar jitter and returns rounded keyboard height above 60px', () => {
    expect(computeKeyboardInset(844, 820, 0)).toBe(0);
    expect(computeKeyboardInset(844, 785, 0)).toBe(0);
    expect(computeKeyboardInset(844, 540, 0)).toBe(304);
    expect(computeKeyboardInset(844, 540, 20.4)).toBe(284);
  });
});
