import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { performance } from 'node:perf_hooks';
import { describe, expect, it } from 'vitest';
import type { Transport, Trip } from '../../types';
import {
    buildFlightsUrlSearch,
    DEFAULT_FLIGHT_FILTER,
    FLIGHTS_SUBVIEWS,
    readFlightsUrlState,
    safeFlightSummaryText,
} from '../../utils/flightFilters';
import { mapLink } from '../../utils/mapLinks';
import { partitionMyFlights } from '../../utils/myFlightsModel';
import { buildAviationPassport } from '../../utils/aviationPassportModel';
import { buildDelayReport } from '../../utils/delayReportModel';
import { buildAircraftReport } from '../../utils/aircraftReportModel';
import { buildReportShareSvg } from '../../utils/reportShareCanvas';
import { resolveAircraftVisual, resolveCarrierTailVisual } from '../../utils/aircraftVisuals';
import { validateAndSegmentTrack } from '../../utils/flightTrack';
import { JourneySheet } from '../../components/new/journeys/JourneySheet';
import { TrackExplorer } from '../../components/new/journeys/TrackExplorer';
import type { JourneyRecord } from '../../utils/journeysModel';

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
    id: 't-p6',
    name: 'Phase 6 Regression Trip',
    location: 'Europe',
    startDate: '2025-01-01',
    endDate: '2026-12-31',
    status: 'Past',
    participants: ['u1'],
    transports: [],
    accommodations: [],
    activities: [],
    locations: [],
    ...overrides,
});

const makeTransport = (overrides: Partial<Transport> = {}): Transport => ({
    id: `tr-${Math.random().toString(36).slice(2, 7)}`,
    itineraryId: 'it-6',
    type: 'One-Way',
    mode: 'Flight',
    provider: 'Brussels Airlines',
    providerCode: 'SN',
    identifier: 'SN 2811',
    confirmationCode: 'PNR-9988',
    origin: 'BRU',
    destination: 'FRA',
    departureTimezone: 'Europe/Brussels',
    arrivalTimezone: 'Europe/Berlin',
    departureDate: '2025-04-12',
    departureTime: '08:00',
    arrivalDate: '2025-04-12',
    arrivalTime: '09:15',
    actualDepartureTime: '08:05',
    actualArrivalTime: '09:20',
    vehicleModel: 'Airbus A320neo',
    tailNumber: 'OO-SBA',
    distance: 315,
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

describe('Flights 2.1 Phase 6 — Integration, Reduced Motion, Scale & Privacy', () => {
    it('A29: preserves legacy URLs (?view=..., ?flight=, ?airport=, ?year=) without leaking PNR', () => {
        expect(FLIGHTS_SUBVIEWS.map(s => s.id)).toEqual(['log', 'overview', 'live', 'stats', 'logbook']);

        const parsed = readFlightsUrlState('?view=stats&year=2025&airport=BRU&flight=f-12&pnr=SECRET');
        expect(parsed.subview).toBe('stats');
        expect(parsed.filter.year).toBe('2025');
        expect(parsed.filter.airport).toBe('BRU');
        expect(parsed.flightId).toBe('f-12');
        expect((parsed.filter as Record<string, unknown>).pnr).toBeUndefined();

        const rebuilt = buildFlightsUrlSearch('log', { ...DEFAULT_FLIGHT_FILTER, airport: 'NRT' }, 'f-99', null);
        expect(rebuilt).toContain('view=log');
        expect(rebuilt).toContain('airport=NRT');
        expect(rebuilt).toContain('flight=f-99');
        expect(rebuilt).not.toContain('pnr');
    });

    it('A30: preserves RoadTripsNew non-flight JourneySheet path and shared Map 2.0 deep links', () => {
        const trip = makeTrip({ id: 't-road', name: 'Rail Journey' });
        const railLeg = makeTransport({
            id: 'rail-1',
            mode: 'Train',
            provider: 'Eurostar',
            identifier: 'EST 9114',
            origin: 'Brussels-Midi',
            destination: 'London St Pancras',
        });

        const mounted = mount(
            React.createElement(JourneySheet, {
                record: { flight: railLeg, trip },
                trips: [trip],
                noun: 'train',
                onClose: () => {},
                onEdit: () => {},
                onDelete: () => {},
                onAssign: () => {},
            })
        );
        // Must NOT mount flight-only split dialog on rail/road legs
        expect(mounted.container.querySelector('[data-testid="flight-detail-desktop-split"]')).toBeNull();
        expect(mounted.container.textContent).toContain('Eurostar');
        mounted.unmount();

        expect(mapLink({ route: ['BRU', 'NRT'], mode: 'flight', flightId: 'flt-1' })).toBe(
            '/map?from=BRU&to=NRT&mode=flight&flightId=flt-1'
        );
    });

    it('A31 & A32: works offline without remote assets and respects prefers-reduced-motion', () => {
        const originalMatchMedia = window.matchMedia;
        Object.defineProperty(window, 'matchMedia', {
            writable: true,
            configurable: true,
            value: (query: string) => ({
                matches: query.includes('prefers-reduced-motion'),
                media: query,
                onchange: null,
                addEventListener: () => {},
                removeEventListener: () => {},
                addListener: () => {},
                removeListener: () => {},
                dispatchEvent: () => false,
            }),
        });

        try {
            const t0 = Date.parse('2025-04-12T08:00:00Z');
            const segs = validateAndSegmentTrack([
                { lat: 50.9, lng: 4.48, timestampMs: t0, altitudeM: 3000, speedKmh: 580 },
                { lat: 50.0, lng: 8.56, timestampMs: t0 + 30 * 60_000, altitudeM: 9200, speedKmh: 780 },
            ]).segments;
            const flt = makeTransport({ trackTelemetry: segs.flat() });

            const mounted = mount(
                React.createElement(TrackExplorer, {
                    flight: flt,
                    segments: segs,
                    presentation: { kind: 'recorded', label: 'Recorded Path', badgeTone: 'emerald', coverageRatio: 1, gapCount: 0, pointCount: 2 },
                    activeIndex: 0,
                    onActivePointChange: () => {},
                })
            );
            const playBtn = Array.from(mounted.container.querySelectorAll('button')).find(b => b.textContent?.includes('reduced motion'));
            expect(playBtn).toBeTruthy();
            expect(playBtn?.disabled).toBe(true);
            mounted.unmount();

            // Verify offline vectors contain zero external URLs
            const vis = resolveAircraftVisual('A350-900');
            expect(vis.offlineSafe).toBe(true);
            const tail = resolveCarrierTailVisual('SN', 'Brussels Airlines');
            expect(tail.primaryHex.startsWith('#')).toBe(true);
        } finally {
            Object.defineProperty(window, 'matchMedia', { writable: true, configurable: true, value: originalMatchMedia });
        }
    });

    it('A33 & A34: processes 1,000 flights smoothly within time budget and redacts private details by default', () => {
        const trip = makeTrip();
        const dataset: JourneyRecord[] = Array.from({ length: 1000 }, (_, i) => ({
            flight: makeTransport({
                id: `perf-${i}`,
                departureDate: `2025-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
                arrivalDate: `2025-${String((i % 12) + 1).padStart(2, '0')}-${String((i % 27) + 1).padStart(2, '0')}`,
                origin: i % 2 === 0 ? 'BRU' : 'FRA',
                destination: i % 2 === 0 ? 'FRA' : 'NRT',
                actualArrivalTime: i % 5 === 0 ? '09:45' : '09:15',
                aircraftReferenceDate: i % 3 === 0 ? '2018-03-01' : undefined,
            }),
            trip,
        }));

        const tStart = performance.now();
        const part = partitionMyFlights(dataset, dataset, Date.parse('2026-07-01T12:00:00Z'));
        const pp = buildAviationPassport(dataset, { year: 'all' });
        const dl = buildDelayReport(dataset, { year: 'all' });
        const ac = buildAircraftReport(dataset, { year: 'all' });
        const elapsedMs = performance.now() - tStart;

        expect(part.finished.length + part.active.length).toBeGreaterThan(0);
        expect(pp.headline.flightsCount).toBe(1000);
        expect(dl.summary.completedTotal).toBe(1000);
        expect(ac.completedTotal).toBe(1000);
        expect(elapsedMs).toBeLessThan(3000);

        const safeText = safeFlightSummaryText(dataset[0].flight);
        expect(safeText).not.toContain('PNR-9988');
        const svg = buildReportShareSvg({
            kind: 'delay',
            layout: 'desktop',
            periodLabel: '2025',
            delay: dl,
        });
        expect(svg).not.toContain('PNR-9988');
    });
});
