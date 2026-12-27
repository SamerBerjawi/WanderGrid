import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface TabKeepAliveProps {
    /** Currently active keep-alive tab key, or null when a non-cached route is shown. */
    activeKey: string | null;
    /** Signed-in member id; changing it clears mounted tabs and saved scroll positions. */
    userKey: string;
    /** Disabled module keys that must be unmounted if previously visited. */
    disabledKeys?: Set<string>;
    /** Renders the content for a mounted tab key. */
    renderTab: (key: string) => React.ReactNode;
}

const getScrollContainer = (panel: HTMLElement | null): HTMLElement | null => {
    if (!panel) return null;
    return panel.querySelector<HTMLElement>('.overflow-y-auto') ?? panel;
};

/**
 * Keeps visited root tabs mounted so scroll position, filters, and in-progress UI state
 * survive tab switches on mobile and desktop. Inactive tabs are marked both `aria-hidden`
 * and `inert` so focus and screen readers never leak into hidden panels.
 *
 * Also handles iOS-style "tap active tab to scroll to top" via `wandergrid:tab-reselect`.
 */
export const TabKeepAlive: React.FC<TabKeepAliveProps> = ({
    activeKey,
    userKey,
    disabledKeys,
    renderTab,
}) => {
    const [state, setState] = useState<{ userKey: string; visited: string[] }>(() => ({
        userKey,
        visited: activeKey ? [activeKey] : [],
    }));

    const panelRefs = useRef<Map<string, HTMLDivElement>>(new Map());
    const scrollPositions = useRef<Map<string, number>>(new Map());

    // Reset cache when signed-in user changes
    useEffect(() => {
        setState(prev => {
            if (prev.userKey === userKey) return prev;
            scrollPositions.current.clear();
            panelRefs.current.clear();
            return { userKey, visited: activeKey ? [activeKey] : [] };
        });
    }, [userKey, activeKey]);

    // Track newly visited tabs and prune disabled modules
    useEffect(() => {
        setState(prev => {
            if (prev.userKey !== userKey) {
                return { userKey, visited: activeKey ? [activeKey] : [] };
            }
            const pruned = disabledKeys?.size
                ? prev.visited.filter(k => !disabledKeys.has(k))
                : prev.visited;
            const hasActive = activeKey ? pruned.includes(activeKey) : true;
            if (hasActive && pruned.length === prev.visited.length) return prev;
            return {
                userKey,
                visited: activeKey && !hasActive ? [...pruned, activeKey] : pruned,
            };
        });
    }, [activeKey, userKey, disabledKeys]);

    // Keep inert attribute synchronized on every panel for strict focus/a11y isolation
    const setPanelRef = useCallback((key: string, node: HTMLDivElement | null) => {
        if (node) {
            panelRefs.current.set(key, node);
            (node as HTMLDivElement & { inert: boolean }).inert = key !== activeKey;
        } else {
            panelRefs.current.delete(key);
        }
    }, [activeKey]);

    useLayoutEffect(() => {
        panelRefs.current.forEach((node, key) => {
            (node as HTMLDivElement & { inert: boolean }).inert = key !== activeKey;
        });
    }, [activeKey, state.visited]);

    // Restore saved scroll position when a tab becomes active again
    useLayoutEffect(() => {
        if (!activeKey) return;
        const saved = scrollPositions.current.get(activeKey);
        if (saved == null) return;
        const apply = () => {
            const scroller = getScrollContainer(panelRefs.current.get(activeKey) ?? null);
            if (scroller && scroller.scrollTop !== saved) {
                scroller.scrollTop = saved;
            }
        };
        apply();
        const raf = typeof requestAnimationFrame === 'function' ? requestAnimationFrame(apply) : 0;
        return () => {
            if (raf && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(raf);
        };
    }, [activeKey]);

    // Native iOS tap-active-tab-to-scroll-to-top
    useEffect(() => {
        if (!activeKey) return;
        const onReselect = () => {
            const scroller = getScrollContainer(panelRefs.current.get(activeKey) ?? null);
            if (!scroller) return;
            const reduce = typeof window !== 'undefined'
                && typeof window.matchMedia === 'function'
                && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            scrollPositions.current.set(activeKey, 0);
            if (typeof scroller.scrollTo === 'function') {
                scroller.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
            } else {
                scroller.scrollTop = 0;
            }
        };
        window.addEventListener('wandergrid:tab-reselect', onReselect);
        return () => window.removeEventListener('wandergrid:tab-reselect', onReselect);
    }, [activeKey]);

    // Continuously track scroll position via capture so display:none switches never lose scrollTop
    const handleScrollCapture = useCallback((key: string, e: React.UIEvent<HTMLDivElement>) => {
        if (key !== activeKey) return;
        const target = e.target as HTMLElement | null;
        if (!target) return;
        const panel = panelRefs.current.get(key) ?? null;
        const primary = getScrollContainer(panel);
        if (target === primary || target === panel) {
            scrollPositions.current.set(key, target.scrollTop);
        }
    }, [activeKey]);

    const visibleVisited = state.userKey === userKey
        ? (disabledKeys?.size ? state.visited.filter(k => !disabledKeys.has(k)) : state.visited)
        : (activeKey ? [activeKey] : []);

    const renderedKeys = activeKey && !visibleVisited.includes(activeKey)
        ? [...visibleVisited, activeKey]
        : visibleVisited;

    if (renderedKeys.length === 0) return null;

    return (
        <>
            {renderedKeys.map(tabKey => {
                const isActive = tabKey === activeKey;
                return (
                    <div
                        key={`${userKey}:${tabKey}`}
                        ref={node => setPanelRef(tabKey, node)}
                        data-tab-panel={tabKey}
                        aria-hidden={!isActive}
                        onScrollCapture={e => handleScrollCapture(tabKey, e)}
                        className={isActive ? 'h-full w-full' : 'hidden h-full w-full'}
                    >
                        {renderTab(tabKey)}
                    </div>
                );
            })}
        </>
    );
};
