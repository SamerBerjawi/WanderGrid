import { useEffect, useState } from 'react';

/**
 * Shared reactive wall-clock timestamp (FLT-18).
 * Advances periodically and on tab visibility restore so live windows, status transitions,
 * and countdowns update automatically when departure or arrival boundaries are crossed.
 */
export function useNow(intervalMs = 30_000): number {
    const [now, setNow] = useState(() => Date.now());
    useEffect(() => {
        const tick = () => setNow(Date.now());
        const id = window.setInterval(tick, intervalMs);
        const onVis = () => {
            if (document.visibilityState === 'visible') tick();
        };
        document.addEventListener('visibilitychange', onVis);
        return () => {
            window.clearInterval(id);
            document.removeEventListener('visibilitychange', onVis);
        };
    }, [intervalMs]);
    return now;
}
