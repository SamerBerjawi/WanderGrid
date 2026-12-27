import React, { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TabKeepAlive } from '../../components/new/TabKeepAlive';
import { MobileNavBar } from '../../components/new/mobile/MobileNavBar';

const makeTouch = (clientX: number, clientY: number) => ({ clientX, clientY }) as Touch;

function dispatchTouch(type: string, clientX: number, clientY: number) {
    const event = new Event(type, { bubbles: true, cancelable: true }) as TouchEvent;
    Object.defineProperty(event, 'touches', { value: type === 'touchend' || type === 'touchcancel' ? [] : [makeTouch(clientX, clientY)] });
    Object.defineProperty(event, 'changedTouches', { value: [makeTouch(clientX, clientY)] });
    window.dispatchEvent(event);
}

beforeEach(() => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('matchMedia', (query: string) => ({
        matches: query.includes('max-width: 767px'),
        media: query,
        addEventListener: () => {},
        removeEventListener: () => {},
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        dispatchEvent: () => false,
    }));
});

afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = '';
});

describe('TabKeepAlive', () => {
    it('keeps visited tabs mounted with preserved state, inert isolation, user reset, and tap-to-top', async () => {
        const Counter: React.FC<{ name: string }> = ({ name }) => {
            const [count, setCount] = useState(0);
            return React.createElement(
                'div',
                { className: 'overflow-y-auto', 'data-scroller': name },
                React.createElement('button', { type: 'button', 'data-inc': name, onClick: () => setCount(c => c + 1) }, `${name}:${count}`),
            );
        };

        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);

        const renderApp = (activeKey: string | null, userKey = 'u1') =>
            React.createElement(TabKeepAlive, {
                activeKey,
                userKey,
                renderTab: key => React.createElement(Counter, { name: key }),
            });

        try {
            await act(async () => root.render(renderApp('dashboard')));
            await act(async () => {
                container.querySelector<HTMLButtonElement>('[data-inc="dashboard"]')?.click();
            });
            expect(container.querySelector('[data-inc="dashboard"]')?.textContent).toBe('dashboard:1');

            // Switch to trips
            await act(async () => root.render(renderApp('trips')));
            const dashPanel = container.querySelector<HTMLDivElement & { inert: boolean }>('[data-tab-panel="dashboard"]')!;
            const tripsPanel = container.querySelector<HTMLDivElement & { inert: boolean }>('[data-tab-panel="trips"]')!;
            expect(dashPanel.getAttribute('aria-hidden')).toBe('true');
            expect(dashPanel.inert).toBe(true);
            expect(tripsPanel.getAttribute('aria-hidden')).toBe('false');
            expect(tripsPanel.inert).toBe(false);

            // Switch back -> dashboard state is preserved
            await act(async () => root.render(renderApp('dashboard')));
            expect(container.querySelector('[data-inc="dashboard"]')?.textContent).toBe('dashboard:1');

            // Tap-active-tab-to-scroll-to-top
            const scroller = container.querySelector<HTMLElement>('[data-scroller="dashboard"]')!;
            scroller.scrollTop = 420;
            const scrollToSpy = vi.fn(({ top }: { top: number }) => { scroller.scrollTop = top; });
            scroller.scrollTo = scrollToSpy as unknown as typeof scroller.scrollTo;
            await act(async () => {
                window.dispatchEvent(new CustomEvent('wandergrid:tab-reselect', { detail: { path: '/dashboard' } }));
            });
            expect(scrollToSpy).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
            expect(scroller.scrollTop).toBe(0);

            // User change resets preserved state
            await act(async () => root.render(renderApp('dashboard', 'u2')));
            expect(container.querySelector('[data-inc="dashboard"]')?.textContent).toBe('dashboard:0');
        } finally {
            act(() => root.unmount());
        }
    });
});

describe('MobileNavBar interactive edge-swipe back', () => {
    it('commits on distance swipe, commits on fast flick, and ignores non-edge, vertical, or dialog swipes', async () => {
        vi.useFakeTimers();
        const onBack = vi.fn();
        const container = document.createElement('div');
        document.body.appendChild(container);
        const root = createRoot(container);

        try {
            await act(async () => root.render(
                React.createElement(
                    'div',
                    { 'data-mobile-pushed-view': '' },
                    React.createElement(MobileNavBar, { variant: 'pushed', title: 'Lisbon', onBack }),
                ),
            ));

            const pushedView = container.querySelector<HTMLElement>('[data-mobile-pushed-view]')!;

            // 1. Distance swipe from left edge (10 -> 140)
            dispatchTouch('touchstart', 10, 200);
            dispatchTouch('touchmove', 80, 202);
            expect(pushedView.style.transform).toBe('translate3d(70px, 0, 0)');
            expect(pushedView.classList.contains('rp-swipe-back-active')).toBe(true);
            dispatchTouch('touchmove', 140, 204);
            dispatchTouch('touchend', 140, 204);
            act(() => { vi.advanceTimersByTime(200); });
            expect(onBack).toHaveBeenCalledTimes(1);
            expect(pushedView.style.transform).toBe('');
            expect(pushedView.classList.contains('rp-swipe-back-active')).toBe(false);

            // 2. Fast short velocity flick (10 -> 55 in ~20ms)
            dispatchTouch('touchstart', 10, 200);
            vi.advanceTimersByTime(10);
            dispatchTouch('touchmove', 35, 200);
            vi.advanceTimersByTime(10);
            dispatchTouch('touchmove', 55, 200);
            dispatchTouch('touchend', 55, 200);
            act(() => { vi.advanceTimersByTime(200); });
            expect(onBack).toHaveBeenCalledTimes(2);

            // 3. Starts past 28px edge -> ignored
            dispatchTouch('touchstart', 60, 200);
            dispatchTouch('touchmove', 200, 200);
            dispatchTouch('touchend', 200, 200);
            act(() => { vi.advanceTimersByTime(200); });
            expect(onBack).toHaveBeenCalledTimes(2);

            // 4. Vertical scroll -> ignored
            dispatchTouch('touchstart', 10, 100);
            dispatchTouch('touchmove', 12, 240);
            dispatchTouch('touchend', 12, 240);
            act(() => { vi.advanceTimersByTime(200); });
            expect(onBack).toHaveBeenCalledTimes(2);

            // 5. Open dialog blocks swipe-back
            const dialog = document.createElement('div');
            dialog.setAttribute('role', 'dialog');
            document.body.appendChild(dialog);
            dispatchTouch('touchstart', 10, 200);
            dispatchTouch('touchmove', 160, 200);
            dispatchTouch('touchend', 160, 200);
            act(() => { vi.advanceTimersByTime(200); });
            expect(onBack).toHaveBeenCalledTimes(2);
            dialog.remove();
        } finally {
            act(() => root.unmount());
        }
    });
});
