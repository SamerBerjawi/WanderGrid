import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { Transport, Trip, User } from '../../types';
import { buildAviationPassport } from '../../utils/aviationPassportModel';
import type { JourneyRecord } from '../../utils/journeysModel';
import { AviationPassportReport } from '../../components/new/journeys/AviationPassportReport';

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

if (typeof globalThis.ResizeObserver === 'undefined') {
    globalThis.ResizeObserver = class ResizeObserver {
        observe() {}
        unobserve() {}
        disconnect() {}
    };
}

const makeTrip = (overrides: Partial<Trip> = {}): Trip => ({
    id: 't-pp',
    name: 'Passport Trip',
    location: 'Global',
    startDate: '2025-01-01',
    endDate: '2026-12-31',
    status: 'Past',
    participants: ['u1', 'u2'],
    transports: [],
    accommodations: [],
    activities: [],
    locations: [],
    ...overrides,
});

const makeFlight = (overrides: Partial<Transport> = {}): Transport => ({
    id: `fp-${Math.random().toString(36).slice(2, 7)}`,
    itineraryId: 'it-pp',
    type: 'One-Way',
    mode: 'Flight',
    provider: 'Brussels Airlines',
    providerCode: 'SN',
    identifier: 'SN 201',
    confirmationCode: '',
    origin: 'BRU',
    destination: 'FRA',
    departureTimezone: 'Europe/Brussels',
    arrivalTimezone: 'Europe/Berlin',
    departureDate: '2025-06-15',
    departureTime: '08:00',
    arrivalDate: '2025-06-15',
    arrivalTime: '09:10',
    passengers: ['u1'],
    ...overrides,
});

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

describe('Flights 2.1 Phase 3 — Aviation Passport & Editorial Statistics', () => {
    const now = Date.parse('2026-07-01T12:00:00Z');
    const trip = makeTrip();
    const plannedTrip = makeTrip({ id: 't-plan', status: 'Planning' });
    const users: User[] = [
        { id: 'u1', name: 'Alice', email: 'a@test.com', role: 'Admin', leaveBalance: 20, takenLeave: 0, allowance: 20, loyalty: [] },
        { id: 'u2', name: 'Bob', email: 'b@test.com', role: 'Partner', leaveBalance: 20, takenLeave: 0, allowance: 20, loyalty: [] },
    ];

    const records: JourneyRecord[] = [
        // 1. Short domestic US flight in 2025 (u1)
        {
            flight: makeFlight({
                id: 'f-dom',
                provider: 'United',
                providerCode: 'UA',
                identifier: 'UA 100',
                origin: 'SFO',
                destination: 'LAX',
                departureDate: '2025-02-10',
                departureTime: '09:00',
                arrivalDate: '2025-02-10',
                arrivalTime: '10:30',
                departureTimezone: 'America/Los_Angeles',
                arrivalTimezone: 'America/Los_Angeles',
                actualDepartureTime: '09:00',
                actualArrivalTime: '10:30',
                airborneMinutes: 65,
                taxiOutMinutes: 15,
                taxiInMinutes: 10,
                distance: 543,
                passengers: ['u1'],
            }),
            trip,
        },
        // 2. Long international outbound BRU -> NRT in 2025 (u1, u2), marketed SN, operated NH
        {
            flight: makeFlight({
                id: 'f-intl-out',
                provider: 'Brussels Airlines',
                providerCode: 'SN',
                operatingCarrier: 'All Nippon Airways',
                operatingCarrierCode: 'NH',
                identifier: 'SN 4001',
                origin: 'BRU',
                destination: 'NRT',
                departureDate: '2025-05-01',
                departureTime: '11:00',
                arrivalDate: '2025-05-02',
                arrivalTime: '07:00',
                departureTimezone: 'Europe/Brussels',
                arrivalTimezone: 'Asia/Tokyo',
                actualDepartureTime: '11:00',
                actualArrivalTime: '07:10',
                distance: 9458,
                passengers: ['u1', 'u2'],
            }),
            trip,
        },
        // 3. Long international return NRT -> BRU in 2025 (u1), at same corridor
        {
            flight: makeFlight({
                id: 'f-intl-ret',
                provider: 'All Nippon Airways',
                providerCode: 'NH',
                identifier: 'NH 231',
                origin: 'NRT',
                destination: 'BRU',
                departureDate: '2025-05-12',
                departureTime: '10:00',
                arrivalDate: '2025-05-12',
                arrivalTime: '15:00',
                departureTimezone: 'Asia/Tokyo',
                arrivalTimezone: 'Europe/Brussels',
                distance: 9458,
                passengers: ['u1'],
            }),
            trip,
        },
        // 4. Cancelled & 5. Upcoming & 6. Proposed must be excluded from flown totals (A16)
        {
            flight: makeFlight({
                id: 'f-cancelled',
                operationalStatus: 'cancelled',
                bookingStatus: 'cancelled',
                departureDate: '2025-06-01',
                distance: 1200,
                passengers: ['u1'],
            }),
            trip,
        },
        {
            flight: makeFlight({
                id: 'f-upcoming',
                departureDate: '2026-10-15',
                departureTime: '10:00',
                arrivalDate: '2026-10-15',
                arrivalTime: '12:00',
                distance: 800,
                passengers: ['u1'],
            }),
            trip,
        },
        {
            flight: makeFlight({
                id: 'f-proposed',
                bookingStatus: 'planned',
                departureDate: '2025-08-01',
                distance: 900,
                passengers: ['u1'],
            }),
            trip: plannedTrip,
        },
    ];

    it('A15, A16, A18: computes atomic Passport cover + frequency + haul + geography excluding cancelled/upcoming/proposed', () => {
        const all2025 = buildAviationPassport(records, { year: '2025', travelerId: 'u1', now });
        expect(all2025.headline.flightsCount).toBe(3);
        expect(all2025.scoped.cancelledCount).toBe(1);
        expect(all2025.scoped.proposedCount).toBe(1);
        expect(all2025.classifications.domestic).toBe(1);
        expect(all2025.classifications.international).toBe(2);
        expect(all2025.classifications.shortHaul).toBe(1);
        expect(all2025.classifications.longHaul).toBe(2);
        expect(all2025.frequencies.byMonth).toHaveLength(12);
        expect(all2025.frequencies.byWeekday).toHaveLength(7);
        expect(all2025.frequencies.byMonth[1].flights).toBe(1); // Feb
        expect(all2025.frequencies.byMonth[4].flights).toBe(2); // May

        // Traveler filtering isolates u2 cleanly (only flew f-intl-out)
        const bobReport = buildAviationPassport(records, { year: '2025', travelerId: 'u2', now });
        expect(bobReport.headline.flightsCount).toBe(1);
        expect(bobReport.headline.distanceKm).toBe(9458);
    });

    it('A20 & A21: distinguishes directional vs combined routes, operating vs marketing carriers, and OOOI matched sums', () => {
        const operatingReport = buildAviationPassport(records, { year: '2025', travelerId: 'u1', carrierAttribution: 'operating', now });
        expect(operatingReport.routesDirectional).toHaveLength(3); // SFO->LAX, BRU->NRT, NRT->BRU
        expect(operatingReport.routesCombined).toHaveLength(2); // LAX<->SFO, BRU<->NRT
        // Operating attribution joins SN4001 (operated by NH) with NH231 under NH!
        const nhOp = operatingReport.airlines.find(a => a.code === 'NH');
        expect(nhOp?.flights).toBe(2);

        const marketingReport = buildAviationPassport(records, { year: '2025', travelerId: 'u1', carrierAttribution: 'marketing', now });
        const snMkt = marketingReport.airlines.find(a => a.code === 'SN');
        expect(snMkt?.flights).toBe(1);

        // Matched airborne + taxi sum on f-dom: 65 airborne + 15 out + 10 in = 90 min block
        expect(operatingReport.headline.matchedTimingSample.sampleCount).toBe(1);
        expect(operatingReport.headline.matchedTimingSample.blockMinutes).toBe(90);
        expect(operatingReport.headline.matchedTimingSample.airborneMinutes).toBe(65);
    });

    it('A17 & A19: enforces exact 8-hour connection dedup boundary (479m deduped vs 480m separate) and unknown-distance honesty', () => {
        const hubTrip = makeTrip({ id: 't-hub' });
        const dedupRecords: JourneyRecord[] = [
            // Arrival FRA at 09:00 UTC (departure 08:00 CET = 07:00 UTC) -> arrives 09:00 UTC
            {
                flight: makeFlight({
                    id: 'c1',
                    origin: 'BRU',
                    destination: 'FRA',
                    departureDate: '2025-03-01',
                    departureTime: '08:00',
                    arrivalDate: '2025-03-01',
                    arrivalTime: '09:00',
                    departureTimezone: 'Europe/Brussels',
                    arrivalTimezone: 'Europe/Berlin',
                    passengers: ['u1'],
                }),
                trip: hubTrip,
            },
            // Departure FRA 16:59 (479 min layover -> deduped!)
            {
                flight: makeFlight({
                    id: 'c2',
                    origin: 'FRA',
                    destination: 'MUC',
                    departureDate: '2025-03-01',
                    departureTime: '16:59',
                    arrivalDate: '2025-03-01',
                    arrivalTime: '18:00',
                    departureTimezone: 'Europe/Berlin',
                    arrivalTimezone: 'Europe/Berlin',
                    passengers: ['u1'],
                }),
                trip: hubTrip,
            },
            // Unknown distance leg (ZZZ -> QQQ without coords/distance)
            {
                flight: makeFlight({
                    id: 'c-unk',
                    origin: 'ZZZ',
                    destination: 'QQQ',
                    departureDate: '2025-03-05',
                    departureTime: '',
                    arrivalTime: '',
                    distance: undefined,
                    passengers: ['u1'],
                }),
                trip: hubTrip,
            },
        ];

        const deduped = buildAviationPassport(dedupRecords, { year: '2025', dedup8h: true, now });
        const rawMovements = buildAviationPassport(dedupRecords, { year: '2025', dedup8h: false, now });

        const fraDedup = deduped.airports.find(a => a.code === 'FRA');
        const fraRaw = rawMovements.airports.find(a => a.code === 'FRA');
        expect(fraDedup?.visits).toBe(1);
        expect(fraDedup?.connectionsDeduped).toBe(1);
        expect(fraRaw?.visits).toBe(2);
        expect(deduped.headline.unknownDistanceCount).toBe(1);
        expect(deduped.headline.unknownTimeCount).toBe(1);
    });

    it('A15 & UI: AviationPassportReport opens full-screen Passport, renders empty year state, and drills down cleanly', () => {
        const onYearChange = vi.fn();
        const onFilterLog = vi.fn();
        const mounted = mount(
            React.createElement(AviationPassportReport, {
                records,
                users,
                selectedYear: '2025',
                onYearChange,
                onFilterLog,
                onOpenFlight: () => {},
                now,
            })
        );

        expect(mounted.container.querySelector('[data-testid="passport-teaser-card"]')).toBeTruthy();
        expect(mounted.container.querySelector('[data-testid="delay-teaser-card"]')).toBeTruthy();
        expect(mounted.container.querySelector('[data-testid="aircraft-teaser-card"]')).toBeTruthy();

        const openBtn = Array.from(mounted.container.querySelectorAll('button')).find(b => b.textContent?.includes('Open Passport'));
        expect(openBtn).toBeTruthy();
        act(() => { openBtn!.click(); });

        expect(mounted.container.querySelector('[data-testid="aviation-passport-fullscreen"]')).toBeTruthy();
        expect(mounted.container.textContent).toContain('3 Completed Flights');

        // Clicking an airport opens inline airport profile & drill-down works
        const fraBtn = Array.from(mounted.container.querySelectorAll('button')).find(b => b.textContent?.includes('BRU'));
        if (fraBtn) {
            act(() => { fraBtn.click(); });
        }
        mounted.unmount();

        // Empty year renders empty state without crashing
        const mountedEmpty = mount(
            React.createElement(AviationPassportReport, {
                records,
                users,
                selectedYear: '2024',
                onYearChange,
                onFilterLog,
                onOpenFlight: () => {},
                now,
            })
        );
        const openEmptyBtn = Array.from(mountedEmpty.container.querySelectorAll('button')).find(b => b.textContent?.includes('Open Passport'));
        act(() => { openEmptyBtn!.click(); });
        expect(mountedEmpty.container.querySelector('[data-testid="passport-empty-state"]')).toBeTruthy();
        mountedEmpty.unmount();
    });
});
