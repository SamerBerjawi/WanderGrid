export interface NetworkConnectionLike {
  saveData?: boolean;
  effectiveType?: string;
}

export interface PrewarmTask {
  key: string;
  load: () => Promise<unknown>;
}

const warmedKeys = new Set<string>();

/** Skip background route chunk pre-warming on Data Saver or very slow cellular links. */
export function shouldSkipPrewarm(conn?: NetworkConnectionLike): boolean {
  const info = conn ?? (
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { connection?: NetworkConnectionLike }).connection
      : undefined
  );
  if (!info) return false;
  if (info.saveData === true) return true;
  const eff = (info.effectiveType || '').toLowerCase();
  return eff === '2g' || eff === 'slow-2g';
}

/** Clear pre-warmed key cache (intended for unit tests). */
export function resetPrewarmCache(): void {
  warmedKeys.clear();
}

/**
 * Sequentially pre-warms lazy route modules across idle slices so switching
 * primary tabs feels instantaneous with zero Suspense flash.
 * Returns a cancellation function that stops pending slices cleanly.
 */
export function scheduleIdlePrewarm(
  tasks: PrewarmTask[],
  options: { delayMs?: number } = {},
): () => void {
  const { delayMs = 600 } = options;
  if (typeof window === 'undefined' || tasks.length === 0 || shouldSkipPrewarm()) {
    return () => {};
  }

  const queue = tasks.filter((t) => t && t.key && !warmedKeys.has(t.key));
  if (queue.length === 0) return () => {};

  let cancelled = false;
  let timerId: ReturnType<typeof setTimeout> | null = null;
  let idleId: number | null = null;

  const w = window as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    cancelIdleCallback?: (id: number) => void;
  };

  const runNext = () => {
    if (cancelled || queue.length === 0) return;
    const task = queue.shift()!;
    if (warmedKeys.has(task.key)) {
      scheduleNext();
      return;
    }
    warmedKeys.add(task.key);
    Promise.resolve()
      .then(() => task.load())
      .catch(() => {
        warmedKeys.delete(task.key);
      })
      .finally(() => {
        scheduleNext();
      });
  };

  const scheduleNext = () => {
    if (cancelled || queue.length === 0) return;
    if (typeof w.requestIdleCallback === 'function') {
      idleId = w.requestIdleCallback(runNext, { timeout: 2000 });
    } else {
      timerId = setTimeout(runNext, 200);
    }
  };

  timerId = setTimeout(scheduleNext, delayMs);

  return () => {
    cancelled = true;
    if (timerId !== null) {
      clearTimeout(timerId);
      timerId = null;
    }
    if (idleId !== null && typeof w.cancelIdleCallback === 'function') {
      w.cancelIdleCallback(idleId);
      idleId = null;
    }
  };
}
