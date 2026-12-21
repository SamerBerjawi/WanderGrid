import { describe, expect, it } from 'vitest';
import { matchAppShortcut } from '../../hooks/useAppShortcuts';
import { urlBase64ToUint8Array } from '../../services/push';

const ev = (over: Partial<{ key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; target: EventTarget | null }>) => ({
  key: '',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  target: null,
  ...over,
});

describe('matchAppShortcut', () => {
  it('matches Cmd/Ctrl + 1..9 for tab switching', () => {
    expect(matchAppShortcut(ev({ metaKey: true, key: '1' }))).toEqual({ type: 'tab', index: 0 });
    expect(matchAppShortcut(ev({ ctrlKey: true, key: '7' }))).toEqual({ type: 'tab', index: 6 });
  });

  it('matches Cmd+, for settings and Cmd+[ / ] for history', () => {
    expect(matchAppShortcut(ev({ metaKey: true, key: ',' }))).toEqual({ type: 'settings' });
    expect(matchAppShortcut(ev({ metaKey: true, key: '[' }))).toEqual({ type: 'back' });
    expect(matchAppShortcut(ev({ metaKey: true, key: ']' }))).toEqual({ type: 'forward' });
  });

  it('ignores shortcuts without Cmd/Ctrl, with Alt/Shift, or inside editable fields', () => {
    expect(matchAppShortcut(ev({ key: '1' }))).toBeNull();
    expect(matchAppShortcut(ev({ metaKey: true, altKey: true, key: '1' }))).toBeNull();
    expect(matchAppShortcut(ev({ metaKey: true, shiftKey: true, key: '1' }))).toBeNull();
    const input = document.createElement('input');
    expect(matchAppShortcut(ev({ metaKey: true, key: '1', target: input }))).toBeNull();
  });
});

describe('urlBase64ToUint8Array', () => {
  it('decodes unpadded base64url strings accurately', () => {
    const bytes = urlBase64ToUint8Array('AQIDBA');
    expect(Array.from(bytes)).toEqual([1, 2, 3, 4]);
  });
});
