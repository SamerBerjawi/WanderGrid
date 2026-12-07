import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { getWanderSyncCachedData, useWanderSync } from '../../hooks/useWanderSync';

/** Promise.withResolvers for Node 20, which CI runs (it arrived in Node 22). */
const withResolvers = <T,>() => { let resolve!: (v: T) => void, reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

it('ignores a calendar read that returns after a holiday mutation and newer read', async () => {
    const key = 'shared-calendar-race-test';
    const old = withResolvers<string>();
    const fetch = vi.fn<() => Promise<string>>().mockReturnValueOnce(old.promise).mockResolvedValueOnce('new dates');
    const Probe = () => {
        const { data } = useWanderSync(key, fetch, [], { collections: ['configs', 'settings'] });
        return React.createElement('span', null, data);
    };
    vi.useFakeTimers();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const container = document.createElement('div');
    const root = createRoot(container);
    try {
        await act(async () => root.render(React.createElement(Probe)));
        await act(async () => {
            window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { key: 'wandergrid_configs' } }));
            await vi.advanceTimersByTimeAsync(100);
        });
        expect(container.textContent).toBe('new dates');
        await act(async () => old.resolve('old dates'));
        expect(container.textContent).toBe('new dates');
        expect(getWanderSyncCachedData(key)).toBe('new dates');
    } finally {
        act(() => root.unmount());
        vi.useRealTimers();
        vi.unstubAllGlobals();
    }
});
