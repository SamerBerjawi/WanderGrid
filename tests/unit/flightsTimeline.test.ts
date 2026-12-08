import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { Gap, JourneyTimeline } from '../../components/new/journeys/JourneyTimeline';
import { groupJourneys } from '../../utils/journeysModel';
import { flight, independent, record } from './helpers';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

if (typeof window !== 'undefined' && typeof window.matchMedia !== 'function') {
    Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: (query: string) => ({
            matches: false,
            media: query,
            onchange: null,
            addEventListener: () => {},
            removeEventListener: () => {},
            addListener: () => {},
            removeListener: () => {},
            dispatchEvent: () => false,
        }),
    });
}

const mount = (el: React.ReactElement) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    act(() => { root.render(el); });
    return {
        container,
        unmount: () => {
            act(() => { root.unmount(); });
            container.remove();
        },
    };
};

describe('JourneyTimeline and Gap ground-transfer handling', () => {
    it('renders explicit ground transfer when adjacent legs switch airports (LHR -> LGW)', () => {
        const a = record(flight('g1', 'JFK', 'London (LHR)', '2026-05-10', '20:00', '2026-05-11', '08:00'), independent);
        const b = record(flight('g2', 'London (LGW)', 'Rome (FCO)', '2026-05-11', '12:30', '2026-05-11', '16:00'), independent);

        const { container, unmount } = mount(
            React.createElement('ul', null, React.createElement(Gap, { a, b }))
        );

        expect(container.textContent).toContain('Ground transfer: LHR → LGW');
        unmount();
    });

    it('renders layover duration when connecting at the same airport', () => {
        const a = record(flight('l1', 'AMS', 'Frankfurt (FRA)', '2026-05-10', '08:00', '2026-05-10', '09:15', {
            departureTimezone: 'Europe/Amsterdam',
            arrivalTimezone: 'Europe/Berlin',
        }), independent);
        const b = record(flight('l2', 'Frankfurt (FRA)', 'Tokyo (HND)', '2026-05-10', '11:45', '2026-05-11', '07:45', {
            departureTimezone: 'Europe/Berlin',
            arrivalTimezone: 'Asia/Tokyo',
        }), independent);

        const { container, unmount } = mount(
            React.createElement('ul', null, React.createElement(Gap, { a, b }))
        );

        expect(container.textContent).toContain('Layover 2h 30m in FRA');
        unmount();
    });

    it('displays separate Airborne and Elapsed totals on multi-leg JourneyTimeline', () => {
        const a = record(flight('t1', 'Amsterdam (AMS)', 'London (LHR)', '2026-06-01', '08:00', '2026-06-01', '08:30', {
            departureTimezone: 'Europe/Amsterdam',
            arrivalTimezone: 'Europe/London',
        }), independent);
        const b = record(flight('t2', 'London (LHR)', 'New York (JFK)', '2026-06-01', '11:30', '2026-06-01', '14:30', {
            departureTimezone: 'Europe/London',
            arrivalTimezone: 'America/New_York',
        }), independent);

        const units = groupJourneys([a, b]);
        const jUnit = units.find(u => u.kind === 'journey');
        expect(jUnit).toBeDefined();
        if (!jUnit || jUnit.kind !== 'journey') return;

        const { unmount } = mount(
            React.createElement(JourneyTimeline, {
                group: jUnit.group,
                onClose: vi.fn(),
                onOpenLeg: vi.fn(),
            })
        );

        const bodyText = document.body.textContent || '';
        expect(bodyText).toContain('Airborne / Elapsed');
        // Airborne = 1h 30m + 8h 00m = 9h 30m; Elapsed = 06:00Z -> 18:30Z = 12h 30m
        expect(bodyText).toContain('9h 30m / 12h 30m');
        unmount();
    });
});
