import { describe, expect, it } from 'vitest';
import { detectPWAPlatform, shouldCheckForUpdate } from '../../hooks/usePWA';

describe('detectPWAPlatform', () => {
  it('detects iPhone and iPod as ios', () => {
    expect(
      detectPWAPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1', 'iPhone', 5),
    ).toBe('ios');
    expect(
      detectPWAPlatform('Mozilla/5.0 (iPod touch; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1', 'iPod', 5),
    ).toBe('ios');
  });

  it('detects legacy iPad UA and iPadOS 13+ desktop-class UA as ipados', () => {
    expect(
      detectPWAPlatform('Mozilla/5.0 (iPad; CPU OS 12_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1', 'iPad', 5),
    ).toBe('ipados');
    expect(
      detectPWAPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15', 'MacIntel', 5),
    ).toBe('ipados');
  });

  it('detects macOS Safari separately from macOS Chromium/Firefox browsers', () => {
    expect(
      detectPWAPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15', 'MacIntel', 0),
    ).toBe('macos-safari');
    expect(
      detectPWAPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36', 'MacIntel', 0),
    ).toBe('desktop');
    expect(
      detectPWAPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0', 'MacIntel', 0),
    ).toBe('desktop');
    expect(
      detectPWAPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:133.0) Gecko/20100101 Firefox/133.0', 'MacIntel', 0),
    ).toBe('desktop');
  });

  it('detects Android and other desktop platforms', () => {
    expect(
      detectPWAPlatform('Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 Chrome/131.0.0.0 Mobile Safari/537.36', 'Linux armv8l', 5),
    ).toBe('android');
    expect(
      detectPWAPlatform('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36', 'Win32', 0),
    ).toBe('desktop');
  });
});

describe('shouldCheckForUpdate', () => {
  const MIN = 30 * 60 * 1000;
  const T0 = 1_700_000_000_000;

  it('skips checks while hidden, offline, or within the throttle window', () => {
    expect(shouldCheckForUpdate('hidden', true, 0, T0, MIN)).toBe(false);
    expect(shouldCheckForUpdate('visible', false, 0, T0, MIN)).toBe(false);
    expect(shouldCheckForUpdate('visible', true, T0 - MIN + 1, T0, MIN)).toBe(false);
  });

  it('triggers checks when visible, online, and past the interval', () => {
    expect(shouldCheckForUpdate('visible', true, 0, T0, MIN)).toBe(true);
    expect(shouldCheckForUpdate('visible', true, T0 - MIN, T0, MIN)).toBe(true);
  });
});
