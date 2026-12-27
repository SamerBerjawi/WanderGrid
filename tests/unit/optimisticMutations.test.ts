import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { getWanderSyncCachedData, useWanderSync } from '../../hooks/useWanderSync';

const withResolvers = <T,>() => {
    let resolve!: (v: T) => void;
    let reject!: (e: unknown) => void;
    const promise = new Promise<T>((a, b) => { resolve = a; reject = b; });
    return { promise, resolve, reject };
};

describe('useWanderSync optimisticUpdate', () => {
    it('updates UI and cache immediately, keeps value on resolve, and rolls back on failure', async () => {
        const key = 'optimistic-update-test';
        let captured!: ReturnType<typeof useWanderSync<string[]>>;
        const fetch = vi.fn<() => Promise<string[]>>().mockResolvedValue(['one']);
        const Probe = () => {
            captured = useWanderSync(key, fetch, [], { collections: ['leave'] });
            return React.createElement('span', null, `${captured.loading ? 'loading' : 'ready'}:${(captured.data || []).join(',')}`);
        };

        vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
        const container = document.createElement('div');
        const root = createRoot(container);
        try {
            await act(async () => root.render(React.createElement(Probe)));
            expect(container.textContent).toBe('ready:one');

            // 1. Optimistic add that succeeds
            const ok = withResolvers<string>();
            let okPromise!: Promise<string>;
            act(() => {
                okPromise = captured.optimisticUpdate(prev => [...prev, 'two'], () => ok.promise);
            });
            expect(container.textContent).toBe('ready:one,two');
            expect(getWanderSyncCachedData<string[]>(key)).toEqual(['one', 'two']);

            await act(async () => {
                ok.resolve('saved');
                expect(await okPromise).toBe('saved');
            });
            expect(container.textContent).toBe('ready:one,two');

            // 2. Optimistic delete that fails -> rolls back UI and cache
            const fail = withResolvers<void>();
            let failPromise!: Promise<void>;
            act(() => {
                failPromise = captured.optimisticUpdate(prev => prev.filter(x => x !== 'two'), () => fail.promise);
            });
            expect(container.textContent).toBe('ready:one');
            expect(getWanderSyncCachedData<string[]>(key)).toEqual(['one']);

            await act(async () => {
                fail.reject(new Error('network error'));
                await expect(failPromise).rejects.toThrow('network error');
            });
            expect(container.textContent).toBe('ready:one,two');
            expect(getWanderSyncCachedData<string[]>(key)).toEqual(['one', 'two']);
        } finally {
            act(() => root.unmount());
            vi.unstubAllGlobals();
        }
    });
});
