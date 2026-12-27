import { useEffect } from 'react';

export type AppShortcutAction =
  | { type: 'quick-jump' }
  | { type: 'tab'; index: number }
  | { type: 'settings' }
  | { type: 'back' }
  | { type: 'forward' };

const isEditableTarget = (target: EventTarget | null): boolean => {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
};

/** Pure matcher for macOS/iPadOS hardware keyboard shortcuts (Cmd on Apple, Ctrl elsewhere). */
export function matchAppShortcut(e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey' | 'target'>): AppShortcutAction | null {
  if (e.altKey || !(e.metaKey || e.ctrlKey)) return null;
  if (!e.shiftKey && e.key.toLowerCase() === 'k') {
    return { type: 'quick-jump' };
  }
  if (isEditableTarget(e.target)) return null;

  if (!e.shiftKey && e.key >= '1' && e.key <= '9') {
    return { type: 'tab', index: Number(e.key) - 1 };
  }
  if (!e.shiftKey && e.key === ',') {
    return { type: 'settings' };
  }
  if (!e.shiftKey && e.key === '[') {
    return { type: 'back' };
  }
  if (!e.shiftKey && e.key === ']') {
    return { type: 'forward' };
  }
  return null;
}

/** Binds macOS/iPadOS Cmd shortcuts for main tabs, Settings, and browser history navigation. */
export function useAppShortcuts(navPaths: string[], onNavigate: (path: string) => void, onQuickJump?: () => void): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = matchAppShortcut(e);
      if (!action) return;
      if (action.type === 'quick-jump') {
        if (!onQuickJump) return;
        e.preventDefault();
        onQuickJump();
      } else if (action.type === 'tab') {
        const path = navPaths[action.index];
        if (!path) return;
        e.preventDefault();
        onNavigate(path);
      } else if (action.type === 'settings') {
        e.preventDefault();
        onNavigate('/settings');
      } else if (action.type === 'back') {
        e.preventDefault();
        window.history.back();
      } else if (action.type === 'forward') {
        e.preventDefault();
        window.history.forward();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [navPaths, onNavigate, onQuickJump]);
}
