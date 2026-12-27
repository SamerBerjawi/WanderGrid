import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { announce, subscribeAnnouncements, type AnnouncementEvent } from '../../services/announcer';
import { clampWindowLimit } from '../../hooks/useProgressiveWindow';
import { resetPrewarmCache, scheduleIdlePrewarm, shouldSkipPrewarm } from '../../utils/routePrewarm';
import { DelayChip } from '../../components/new/journeys/JourneyParts';

describe('announcer', () => {
  it('publishes polite and assertive announcements with incrementing ids and unsubscribes cleanly', () => {
    const received: AnnouncementEvent[] = [];
    const unsubscribe = subscribeAnnouncements((ev) => received.push(ev));

    announce('Navigated to Trips');
    announce('Navigated to Trips');
    announce('Could not save', 'assertive');
    announce('   ');

    unsubscribe();
    announce('After unsubscribe');

    expect(received).toHaveLength(3);
    expect(received[0]).toMatchObject({ message: 'Navigated to Trips', politeness: 'polite' });
    expect(received[1]).toMatchObject({ message: 'Navigated to Trips', politeness: 'polite' });
    expect(received[1].id).toBeGreaterThan(received[0].id);
    expect(received[2]).toMatchObject({ message: 'Could not save', politeness: 'assertive' });
  });
});

describe('clampWindowLimit', () => {
  it('handles zero, partial chunk, exact fit, and growth safely', () => {
    expect(clampWindowLimit(40, 0, 40)).toBe(0);
    expect(clampWindowLimit(40, 55, 40)).toBe(55);
    expect(clampWindowLimit(40, 80, 40)).toBe(80);
    expect(clampWindowLimit(40, 200, 40)).toBe(80);
    expect(clampWindowLimit(0, 10, 0)).toBe(1);
  });
});

describe('routePrewarm', () => {
  beforeEach(() => {
    resetPrewarmCache();
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('skips pre-warming when saveData is true or network is 2g/slow-2g', () => {
    expect(shouldSkipPrewarm({ saveData: true, effectiveType: '4g' })).toBe(true);
    expect(shouldSkipPrewarm({ saveData: false, effectiveType: '2g' })).toBe(true);
    expect(shouldSkipPrewarm({ saveData: false, effectiveType: 'slow-2g' })).toBe(true);
    expect(shouldSkipPrewarm({ saveData: false, effectiveType: '4g' })).toBe(false);
    expect(shouldSkipPrewarm(undefined)).toBe(false);
  });

  it('deduplicates keys and supports cancellation before execution', async () => {
    const loadA = vi.fn(() => Promise.resolve());
    const loadB = vi.fn(() => Promise.resolve());

    const cancelPending = scheduleIdlePrewarm([{ key: 'b', load: loadB }], { delayMs: 500 });
    cancelPending();
    vi.advanceTimersByTime(1000);
    await Promise.resolve();
    expect(loadB).not.toHaveBeenCalled();

    scheduleIdlePrewarm([{ key: 'a', load: loadA }], { delayMs: 100 });
    vi.advanceTimersByTime(350);
    await Promise.resolve();
    await Promise.resolve();
    expect(loadA).toHaveBeenCalledTimes(1);

    scheduleIdlePrewarm([{ key: 'a', load: loadA }], { delayMs: 100 });
    vi.advanceTimersByTime(350);
    await Promise.resolve();
    expect(loadA).toHaveBeenCalledTimes(1);
  });
});

describe('DelayChip color-blind-safe encoding', () => {
  it('hides within 5 minutes and renders distinct icons + aria-labels for late/early', () => {
    expect(renderToStaticMarkup(React.createElement(DelayChip, { delay: 0 }))).toBe('');
    expect(renderToStaticMarkup(React.createElement(DelayChip, { delay: 5 }))).toBe('');
    expect(renderToStaticMarkup(React.createElement(DelayChip, { delay: -5 }))).toBe('');

    const lateHtml = renderToStaticMarkup(React.createElement(DelayChip, { delay: 25 }));
    expect(lateHtml).toContain('aria-label="Delayed 25 minutes"');
    expect(lateHtml).toContain('<svg');
    expect(lateHtml).toContain('+25 min');

    const earlyHtml = renderToStaticMarkup(React.createElement(DelayChip, { delay: -12 }));
    expect(earlyHtml).toContain('aria-label="Early 12 minutes"');
    expect(earlyHtml).toContain('<svg');
    expect(earlyHtml).toContain('−12 min');
  });
});
