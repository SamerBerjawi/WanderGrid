export type AnnouncementPoliteness = 'polite' | 'assertive';

export interface AnnouncementEvent {
  id: number;
  message: string;
  politeness: AnnouncementPoliteness;
}

type Listener = (event: AnnouncementEvent) => void;

let nextId = 1;
const listeners = new Set<Listener>();

/**
 * Push a screen-reader announcement to `<ScreenReaderAnnouncer />`.
 * Each call increments `id` so repeating the exact same text still announces.
 */
export function announce(message: string, politeness: AnnouncementPoliteness = 'polite'): void {
  const clean = message.trim();
  if (!clean) return;
  const event: AnnouncementEvent = {
    id: nextId++,
    message: clean,
    politeness,
  };
  listeners.forEach((listener) => {
    try {
      listener(event);
    } catch {
      // Never break user flows because of a live-region subscriber error.
    }
  });
}

export function subscribeAnnouncements(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
