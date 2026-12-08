import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { Transport, Trip } from '../../types';
import {
    buildTrackChartSeries,
    classifyRoutePresentation,
    deriveTelemetryStats,
    exportObservedTrack,
    parseManualTrackFile,
    readFlightTrack,
    validateAndSegmentTrack,
} from '../../utils/flightTrack';
import {
    buildAirlineCardInfo,
    buildDetailedTimetable,
    buildInboundRotationState,
    buildRoutePersonalHistory,
    isHistoricalWeatherInapplicable,
} from '../../utils/flightDetailModel';
import { TrackExplorer } from '../../components/new/journeys/TrackExplorer';
import { JourneySheet } from '../../components/new/journeys/JourneySheet';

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
    id: 't1',
    name: 'Test Aviation Trip',
    location: 'Europe',
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    status: 'Upcoming',
    participants: ['u1'],
    transports: [],
    accommodations: [],
    activities: [],
    locations: [],
    ...overrides,
});

const makeFlight = (overrides: Partial<Transport> = {}): Transport => ({
    id: `f-${Math.random().toString(36).slice(2, 7)}`,
    itineraryId: 'it1',
    type: 'One-Way',
    mode: 'Flight',
    provider: 'Swiss',
    providerCode: 'LX',
    identifier: 'LX 160',
    confirmationCode: 'PNR99X',
    origin: 'ZRH',
    destination: 'NRT',
    originLat: 47.4647,
    originLng: 8.5492,
    destLat: 35.7647,
    destLng: 140.3864,
    departureTimezone: 'Europe/Zurich',
    arrivalTimezone: 'Asia/Tokyo',
    departureDate: '2026-03-10',
    departureTime: '13:00',
    arrivalDate: '2026-03-11',
    arrivalTime: '09:40',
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

describe('Flights 2.1 Phase 2 — Map-First Flight Detail, Telemetry & Honesty', () => {
    it('A10 & FUI-015: classifies recorded, partial, planned, and estimated paths accurately', () => {
        const estimated = makeFlight();
        expect(classifyRoutePresentation(estimated).kind).toBe('estimated');

        const planned = makeFlight({
            plannedRoutePath: [[8.5492, 47.4647], [45, 52], [95, 50], [140.3864, 35.7647]],
        });
        expect(classifyRoutePresentation(planned).kind).toBe('planned');

        const partial = makeFlight({
            track: [[8.5492, 47.4647], [9.2, 47.6]],
            trackMetadata: { source: 'opensky', coverageRatio: 0.12, isPartial: true, segmentCount: 1 },
        });
        expect(classifyRoutePresentation(partial).kind).toBe('partial');

        const recorded = makeFlight({
            origin: 'BRU',
            destination: 'CDG',
            originLat: 50.9014,
            originLng: 4.4844,
            destLat: 49.0097,
            destLng: 2.5479,
            track: [[4.4844, 50.9014], [4.0, 50.4], [3.3, 49.7], [2.5479, 49.0097]],
            trackMetadata: { source: 'manual_import', coverageRatio: 0.99, isPartial: false, segmentCount: 1 },
        });
        expect(classifyRoutePresentation(recorded).kind).toBe('recorded');
    });

    it('A11: coordinate-only tracks report isCoordinateOnly=true and never fabricate altitude or speed', () => {
        const validated = validateAndSegmentTrack(
            [
                { lat: 50.9014, lng: 4.4844 },
                { lat: 50.0, lng: 3.5 },
                { lat: 49.0097, lng: 2.5479 },
            ],
            [4.4844, 50.9014],
            [2.5479, 49.0097]
        );
        const stats = deriveTelemetryStats(validated.segments);
        expect(stats.isCoordinateOnly).toBe(true);
        expect(stats.hasAltitude).toBe(false);
        expect(stats.hasSpeed).toBe(false);
        expect(stats.maxAltitudeM).toBeNull();
        expect(stats.maxSpeedKmh).toBeNull();
        expect(stats.speedSource).toBe('none');
    });

    it('A11 & FUI-019: gapped tracks export as discrete GPX <trkseg>, KML <Placemark>, and GeoJSON MultiLineString', () => {
        const t0 = Date.parse('2026-03-10T13:00:00Z');
        const gapped = validateAndSegmentTrack(
            [
                { lat: 50.9, lng: 4.48, timestampMs: t0, altitudeM: 3200, speedKmh: 620 },
                { lat: 51.4, lng: 6.1, timestampMs: t0 + 9 * 60_000, altitudeM: 9800, speedKmh: 840 },
                // 30-minute transponder outage (>10m gap)
                { lat: 52.8, lng: 11.2, timestampMs: t0 + 40 * 60_000, altitudeM: 10500, speedKmh: 880 },
                { lat: 52.4, lng: 13.5, timestampMs: t0 + 48 * 60_000, altitudeM: 4100, speedKmh: 590 },
            ],
            [4.48, 50.9],
            [13.5, 52.4]
        );
        expect(gapped.segments.length).toBe(2);
        const series = buildTrackChartSeries(gapped.segments);
        expect(series.length).toBe(4);
        const stats = deriveTelemetryStats(gapped.segments);
        expect(stats.hasAltitude).toBe(true);
        expect(stats.maxAltitudeM).toBe(10500);
        expect(stats.speedSource).toBe('reported');
        expect(stats.maxSpeedKmh).toBe(880);

        const gpx = exportObservedTrack(gapped.segments, 'gpx', { identifier: 'LX 160', origin: 'BRU', destination: 'BER' });
        expect((gpx.match(/<trkseg>/g) || []).length).toBe(2);

        const kml = exportObservedTrack(gapped.segments, 'kml', { identifier: 'LX 160' });
        expect((kml.match(/<Placemark>/g) || []).length).toBe(2);

        const geo = JSON.parse(exportObservedTrack(gapped.segments, 'geojson', { identifier: 'LX 160' }));
        expect(geo.features[0].geometry.type).toBe('MultiLineString');
        expect(geo.features[0].properties.hasGaps).toBe(true);
    });

    it('A10 & A28: blocks live METAR weather when arrival is >12h in the past', () => {
        const nowMs = Date.parse('2026-04-01T12:00:00Z');
        const oldFlight = makeFlight({
            departureDate: '2026-03-01',
            departureTime: '08:00',
            arrivalDate: '2026-03-01',
            arrivalTime: '10:00',
            actualArrivalDate: '2026-03-01',
            actualArrivalTime: '10:05',
        });
        expect(isHistoricalWeatherInapplicable(oldFlight, nowMs)).toBe(true);

        const upcoming = makeFlight({
            departureDate: '2026-04-02',
            departureTime: '10:00',
            arrivalDate: '2026-04-02',
            arrivalTime: '12:00',
        });
        expect(isHistoricalWeatherInapplicable(upcoming, nowMs)).toBe(false);
    });

    it('preserves explicit file segment boundaries across import, save and reload', () => {
        const segments = [
            [{ lat: 50.9, lng: 4.48 }, { lat: 50.9, lng: 4.6 }],
            [{ lat: 50.9, lng: 4.7 }, { lat: 50.9, lng: 4.8 }],
        ];
        for (const format of ['gpx', 'kml', 'geojson'] as const) {
            const imported = validateAndSegmentTrack(parseManualTrackFile(exportObservedTrack(segments, format), `track.${format}`));
            const reloaded = readFlightTrack({ track: imported.flatLonLat, trackTelemetry: imported.segments.flat() });
            expect(reloaded.map(segment => segment.length), format).toEqual([2, 2]);
            expect(imported.actualDistanceKm).toBeNull();
        }
    });

    it('shows UTC-only gate observations as airport-local clocks and derives airborne time across zones', () => {
        const flight = makeFlight({
            origin: 'JFK',
            destination: 'LHR',
            departureTimezone: 'America/New_York',
            arrivalTimezone: 'Europe/London',
            departureTime: '',
            arrivalTime: '',
            actualDepartureUtc: '2026-03-10T23:00:00Z',
            actualArrivalUtc: '2026-03-11T06:00:00Z',
            scheduledArrivalUtc: '2026-03-11T05:30:00Z',
            actualTakeoffTime: '19:20',
            actualLandingTime: '05:50',
            taxiOutMinutes: 20,
            taxiInMinutes: 10,
        });
        const timetable = buildDetailedTimetable(flight);
        expect(timetable.departure.gate.actual).toBe('19:00');
        expect(timetable.arrival.gate.actual).toBe('06:00');
        expect(timetable.arrival.gate.delayMin).toBe(30);
        expect(timetable.blockTime.airborneMinutes).toBe(390);
    });

    it('A14 & FUI-020: OOOI detailed timetable strictly separates scheduled, estimated, and actual instants', () => {
        const flight = makeFlight({
            departureTime: '10:00',
            estimatedDepartureTime: '10:20',
            actualDepartureTime: '10:25',
            actualTakeoffTime: '10:41',
            scheduledLandingTime: '11:45',
            actualLandingTime: '11:55',
            arrivalDate: '2026-03-10',
            arrivalTime: '11:55',
            estimatedArrivalTime: '12:00',
            actualArrivalTime: '12:05',
            origin: 'BRU',
            destination: 'PRG',
            departureTimezone: 'Europe/Brussels',
            arrivalTimezone: 'Europe/Prague',
        });
        const tt = buildDetailedTimetable(flight);
        expect(tt.departure.gate.scheduled).toBe('10:00');
        expect(tt.departure.gate.estimated).toBe('10:20');
        expect(tt.departure.gate.actual).toBe('10:25');
        expect(tt.departure.taxiOutMinutes).toBe(16);
        expect(tt.arrival.taxiInMinutes).toBe(10);
        expect(tt.blockTime.actualMinutes).toBe(100);
        expect(tt.blockTime.airborneMinutes).toBe(74);
    });

    it('A13 & A12: inbound aircraft rotation enforces tail continuity and route history counts corridor stats accurately', () => {
        const nowMs = Date.parse('2026-06-10T10:00:00Z');
        const inbound = makeFlight({
            id: 'f-in',
            origin: 'MUC',
            destination: 'ZRH',
            tailNumber: 'HB-JNA',
            departureDate: '2026-06-10',
            departureTime: '08:00',
            arrivalDate: '2026-06-10',
            arrivalTime: '09:05',
            actualArrivalDate: '2026-06-10',
            actualArrivalTime: '09:35', // +30m late
            departureTimezone: 'Europe/Berlin',
            arrivalTimezone: 'Europe/Zurich',
        });
        const outbound = makeFlight({
            id: 'f-out',
            origin: 'ZRH',
            destination: 'NRT',
            tailNumber: 'HB-JNA',
            departureDate: '2026-06-10',
            departureTime: '10:10', // 35m turnaround after delayed inbound
            arrivalDate: '2026-06-11',
            arrivalTime: '06:00',
        });
        const rotation = buildInboundRotationState(outbound, [inbound, outbound], nowMs);
        expect(rotation.status).toBe('live');
        expect(rotation.turnaroundMinutes).toBe(35);
        expect(rotation.inboundDelayMinutes).toBe(30);
        expect(rotation.atRisk).toBe(true);

        const noTail = makeFlight({ id: 'f-notail', departureDate: '2026-06-10', departureTime: '12:00' });
        expect(buildInboundRotationState(noTail, [inbound, noTail], nowMs).status).toBe('unavailable');

        const returnLeg = makeFlight({ id: 'f-ret', origin: 'NRT', destination: 'ZRH', distance: 9600, duration: 750 });
        const cancelledLeg = makeFlight({ id: 'f-cx', origin: 'ZRH', destination: 'NRT', operationalStatus: 'cancelled', distance: 9600 });
        const history = buildRoutePersonalHistory(outbound, [outbound, returnLeg, cancelledLeg]);
        expect(history.directionalCount).toBe(1);
        expect(history.corridorCount).toBe(2);
        expect(history.previousCorridorCount).toBe(1);

        const airline = buildAirlineCardInfo(outbound, []);
        expect(airline.carrierName).toBe('Swiss');
        expect(airline.carrierCode).toBe('LX');
    });

    it('A09, A11 & A12: TrackExplorer omits fabricated charts for coord-only data & JourneySheet renders split detail workspace', () => {
        const coordSegs = validateAndSegmentTrack([
            { lat: 50.9014, lng: 4.4844 },
            { lat: 50.0, lng: 3.5 },
            { lat: 49.0097, lng: 2.5479 },
        ]).segments;
        const coordOnlyFlight = makeFlight({ origin: 'BRU', destination: 'CDG', track: [[4.4844, 50.9014], [2.5479, 49.0097]] });
        const mountedExplorer = mount(
            React.createElement(TrackExplorer, {
                flight: coordOnlyFlight,
                segments: coordSegs,
                presentation: classifyRoutePresentation(coordOnlyFlight),
                activeIndex: null,
                onActivePointChange: () => {},
            })
        );
        expect(mountedExplorer.container.textContent).toContain('Coordinate-only track');
        expect(mountedExplorer.container.querySelectorAll('svg[role="img"]').length).toBe(0);
        expect(mountedExplorer.container.textContent).not.toContain('Altitude Profile');
        expect(mountedExplorer.container.textContent).not.toContain('Ground Speed Profile');
        mountedExplorer.unmount();

        // Now verify telemetry-bearing track DOES render Altitude + Ground Speed charts
        const t0 = Date.parse('2026-03-10T13:00:00Z');
        const fullSegs = validateAndSegmentTrack([
            { lat: 50.9014, lng: 4.4844, timestampMs: t0, altitudeM: 2500, speedKmh: 580 },
            { lat: 49.0097, lng: 2.5479, timestampMs: t0 + 25 * 60_000, altitudeM: 9400, speedKmh: 820 },
        ]).segments;
        const telemetryFlight = makeFlight({ origin: 'BRU', destination: 'CDG', trackTelemetry: fullSegs.flat() });
        const mountedFullExplorer = mount(
            React.createElement(TrackExplorer, {
                flight: telemetryFlight,
                segments: fullSegs,
                presentation: classifyRoutePresentation(telemetryFlight),
                activeIndex: 0,
                onActivePointChange: () => {},
            })
        );
        expect(mountedFullExplorer.container.querySelectorAll('svg[role="img"]').length).toBe(2);
        expect(mountedFullExplorer.container.textContent).toContain('Altitude Profile');
        expect(mountedFullExplorer.container.textContent).toContain('Ground Speed Profile');
        mountedFullExplorer.unmount();

        const historicalFlight = makeFlight({
            origin: 'BRU',
            destination: 'PRG',
            departureDate: '2020-05-01',
            departureTime: '08:00',
            arrivalDate: '2020-05-01',
            arrivalTime: '09:30',
            confirmationCode: 'SECRET1',
            tailNumber: 'OO-SNB',
        });
        const trip = makeTrip();
        const onClose = vi.fn();
        const mountedSheet = mount(
            React.createElement(JourneySheet, {
                record: { flight: historicalFlight, trip },
                trips: [trip],
                noun: 'flight',
                allFlights: [historicalFlight],
                onClose,
                onEdit: () => {},
                onDelete: () => {},
                onAssign: () => {},
            })
        );
        expect(mountedSheet.container.querySelector('[data-testid="flight-detail-desktop-split"]')).toBeTruthy();
        expect(mountedSheet.container.querySelector('[data-testid="flight-detail-map"]')).toBeTruthy();
        expect(mountedSheet.container.querySelector('[data-testid="historical-weather-notice"]')).toBeTruthy();
        expect(mountedSheet.container.textContent).not.toContain('SECRET1');
        expect(mountedSheet.container.textContent).toContain('••••••');
        const revealBtn = mountedSheet.container.querySelector('button[aria-label="Reveal booking code"]') as HTMLButtonElement | null;
        expect(revealBtn).toBeTruthy();
        act(() => { revealBtn!.click(); });
        expect(mountedSheet.container.textContent).toContain('SECRET1');
        mountedSheet.unmount();
    });
});
