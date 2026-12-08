import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it } from 'vitest';
import type { Transport, Trip, User } from '../../types';
import {
    AIRCRAFT_ASSET_MANIFEST,
    resolveAircraftVisual,
    resolveCarrierTailVisual,
    resolveRegistrationCountry,
} from '../../utils/aircraftVisuals';
import { buildAircraftReport, computeHistoricalAircraftAge } from '../../utils/aircraftReportModel';
import { buildDelayReport, classifyArrivalBucket } from '../../utils/delayReportModel';
import { buildReportShareSvg, getShareDimensions } from '../../utils/reportShareCanvas';
import { buildAviationPassport } from '../../utils/aviationPassportModel';
import type { JourneyRecord } from '../../utils/journeysModel';
import { AviationPassportReport } from '../../components/new/journeys/AviationPassportReport';
import { ReportShareModal } from '../../components/new/journeys/ReportShareModal';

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
    id: 't-p45',
    name: 'Fleet & Punctuality Trip',
    location: 'Europe',
    startDate: '2024-01-01',
    endDate: '2026-12-31',
    status: 'Past',
    participants: ['u1'],
    transports: [],
    accommodations: [],
    activities: [],
    locations: [],
    ...overrides,
});

const makeFlight = (overrides: Partial<Transport> = {}): Transport => ({
    id: `f45-${Math.random().toString(36).slice(2, 7)}`,
    itineraryId: 'it-45',
    type: 'One-Way',
    mode: 'Flight',
    provider: 'Brussels Airlines',
    providerCode: 'SN',
    identifier: 'SN 2811',
    confirmationCode: 'PNR-HIDDEN-77',
    origin: 'BRU',
    destination: 'FRA',
    departureTimezone: 'Europe/Brussels',
    arrivalTimezone: 'Europe/Berlin',
    departureDate: '2025-05-10',
    departureTime: '08:00',
    arrivalDate: '2025-05-10',
    arrivalTime: '09:15',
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

describe('Flights 2.1 Phase 4 & 5 — Aircraft Report, Delay Report & Visual Sharing', () => {
    const now = Date.parse('2026-07-01T12:00:00Z');
    const trip = makeTrip();
    const users: User[] = [
        { id: 'u1', name: 'Alice <Test>', email: 'a@test.com', role: 'Admin', leaveBalance: 20, takenLeave: 0, allowance: 20, loyalty: [] },
    ];

    it('A22 & A24: computes historical aircraft age at flight date with precision, rejects negative age, and never guesses seat position', () => {
        expect(computeHistoricalAircraftAge('2012-02-29', '2024-02-29')?.ageYears).toBe(12);
        expect(computeHistoricalAircraftAge('2020-06', '2025-12')?.precision).toBe('month');
        expect(computeHistoricalAircraftAge('2015', '2025')?.ageYears).toBe(10);
        // Reject impossible flight before aircraft manufacture
        expect(computeHistoricalAircraftAge('2026-01-01', '2025-05-10')).toBeNull();

        const records: JourneyRecord[] = [
            {
                flight: makeFlight({
                    id: 'a1',
                    vehicleModel: 'Airbus A350-900',
                    tailNumber: 'OO-SFA',
                    aircraftReferenceDate: '2021-05-10',
                    departureDate: '2025-05-10',
                    seatNumber: '12A', // seatNumber ONLY, NO seatType -> must NOT guess Window!
                    travelClass: 'Business',
                }),
                trip,
            },
            {
                flight: makeFlight({
                    id: 'a2',
                    vehicleModel: 'Airbus A320neo',
                    tailNumber: 'HB-JDA',
                    aircraftReferenceDate: '2015', // coarse year precision
                    departureDate: '2025-06-10',
                    seatNumber: '4F',
                    seatType: 'Window',
                    travelClass: 'Economy',
                }),
                trip,
            },
            {
                flight: makeFlight({
                    id: 'a3',
                    vehicleModel: 'Boeing 737-800',
                    // No aircraftReferenceDate -> omitted from age calc
                    departureDate: '2025-07-10',
                }),
                trip,
            },
        ];

        const rep = buildAircraftReport(records, { year: '2025', now });
        expect(rep.distinctModelsCount).toBe(3);
        expect(rep.ages.knownCount).toBe(2);
        expect(rep.ages.unknownCount).toBe(1);
        expect(rep.ages.mixedPrecision).toBe(true);
        expect(rep.ages.newest?.ageYears).toBe(4);
        expect(rep.ages.oldest?.ageYears).toBe(10);
        expect(rep.seatPositions.window).toBe(1);
        expect(rep.seatPositions.unknown).toBe(2); // 12A without seatType stays unknown!
    });

    it('A23: resolves original aircraft vector art offline, tail motifs, and strict registration country codes', () => {
        expect(AIRCRAFT_ASSET_MANIFEST.every(m => m.offlineSafe && m.exportable)).toBe(true);
        expect(resolveAircraftVisual('Airbus A380-800').family).toBe('a380');
        expect(resolveAircraftVisual('Boeing 747-8I').family).toBe('b747');
        expect(resolveAircraftVisual('Boeing 787-9').family).toBe('widebody');
        expect(resolveAircraftVisual('A320neo').family).toBe('narrowbody');
        expect(resolveAircraftVisual('Embraer E195').family).toBe('regional');
        expect(resolveAircraftVisual('ATR 72-600').family).toBe('turboprop');
        const fallback = resolveAircraftVisual('Experimental Glider');
        expect(fallback.family).toBe('generic');
        expect(fallback.isFallbackSilhouette).toBe(true);

        expect(resolveCarrierTailVisual('SN', 'Brussels Airlines').monogram).toBe('SN');
        expect(resolveRegistrationCountry('OO-SNB')?.countryCode).toBe('BE');
        expect(resolveRegistrationCountry('HB-JNA')?.countryCode).toBe('CH');
        expect(resolveRegistrationCountry('N123AA')?.countryCode).toBe('US');
        // Shared B- prefix must stay null (not misattributed)
        expect(resolveRegistrationCountry('B-18801')).toBeNull();
    });

    it('A25 & A26: enforces delay bucket boundaries, gross vs net, recovery, and small-sample airline/airport rankings', () => {
        expect(classifyArrivalBucket(-1)).toBe('early');
        expect(classifyArrivalBucket(0)).toBe('onTime');
        expect(classifyArrivalBucket(14)).toBe('onTime');
        expect(classifyArrivalBucket(15)).toBe('delay15to29');
        expect(classifyArrivalBucket(29)).toBe('delay15to29');
        expect(classifyArrivalBucket(30)).toBe('delay30to44');
        expect(classifyArrivalBucket(44)).toBe('delay30to44');
        expect(classifyArrivalBucket(45)).toBe('delay45plus');

        const delayRecords: JourneyRecord[] = [
            // +30m arrival late (dep +45m -> recovered 15m in flight!)
            {
                flight: makeFlight({
                    id: 'd1',
                    provider: 'Lufthansa',
                    providerCode: 'LH',
                    identifier: 'LH 100',
                    origin: 'BRU',
                    destination: 'FRA',
                    departureTime: '08:00',
                    actualDepartureTime: '08:45',
                    arrivalTime: '09:15',
                    actualArrivalTime: '09:45',
                }),
                trip,
            },
            // -10m early arrival
            {
                flight: makeFlight({
                    id: 'd2',
                    provider: 'Lufthansa',
                    providerCode: 'LH',
                    identifier: 'LH 102',
                    origin: 'BRU',
                    destination: 'FRA',
                    departureTime: '12:00',
                    actualDepartureTime: '12:00',
                    arrivalTime: '13:15',
                    actualArrivalTime: '13:05',
                }),
                trip,
            },
            // +15m arrival delay on single sample carrier -> smallSample=true
            {
                flight: makeFlight({
                    id: 'd3',
                    provider: 'Swiss',
                    providerCode: 'LX',
                    identifier: 'LX 780',
                    origin: 'BRU',
                    destination: 'GVA',
                    departureTime: '16:00',
                    actualDepartureTime: '16:15',
                    arrivalTime: '17:15',
                    actualArrivalTime: '17:30',
                }),
                trip,
            },
            // Cancelled flight excluded from delay totals/buckets
            {
                flight: makeFlight({
                    id: 'd-cx',
                    operationalStatus: 'cancelled',
                    bookingStatus: 'cancelled',
                }),
                trip,
            },
        ];

        const dRep = buildDelayReport(delayRecords, { year: '2025', minSample: 1, airportBasis: 'arrival', now });
        expect(dRep.summary.verifiedArrivalCount).toBe(3);
        expect(dRep.summary.cancelledCount).toBe(1);
        expect(dRep.summary.grossArrivalDelayMin).toBe(45); // 30 + 15
        expect(dRep.summary.netArrivalDeltaMin).toBe(35); // 30 - 10 + 15
        expect(dRep.summary.meanPositiveDelayMin).toBe(23); // round((30 + 15) / 2)
        expect(dRep.buckets.early).toBe(1);
        expect(dRep.buckets.delay15to29).toBe(1);
        expect(dRep.buckets.delay30to44).toBe(1);
        expect(dRep.records.mostTimeRecovered[0].recoveredMin).toBe(15);

        const lxRank = dRep.airlineRankings.find(a => a.code === 'LX');
        expect(lxRank?.smallSample).toBe(true);

        const dFiltered = buildDelayReport(delayRecords, { year: '2025', minSample: 2, now });
        expect(dFiltered.airlineRankings.find(a => a.code === 'LX')).toBeUndefined();
        expect(dFiltered.airlineRankings.find(a => a.code === 'LH')?.sampleCount).toBe(2);
    });

    it('A27: visual share SVG generator redacts sensitive fields, honors opt-in traveler label, and mounts UI modals cleanly', () => {
        const passportRecords: JourneyRecord[] = [
            {
                flight: makeFlight({
                    id: 's1',
                    confirmationCode: 'ULTRASECRET_PNR',
                    vehicleModel: 'Airbus A320neo',
                    tailNumber: 'OO-SNB',
                    aircraftReferenceDate: '2019-04-01',
                    departureDate: '2025-05-10',
                    actualDepartureTime: '08:00',
                    actualArrivalTime: '09:35', // +20m late
                    diaryNote: 'Private seat note 123',
                    seatNumber: '1A',
                    distance: 420,
                }),
                trip,
            },
        ];

        const pp = buildAviationPassport(passportRecords, { year: '2025', now });
        const svgDefault = buildReportShareSvg({
            kind: 'passport',
            layout: 'story',
            periodLabel: '2025',
            passport: pp,
            travelerLabel: 'Alice <Test>',
            includeTravelerLabel: false,
        });
        expect(getShareDimensions('story')).toEqual({ width: 1080, height: 1920 });
        expect(getShareDimensions('desktop')).toEqual({ width: 1200, height: 800 });
        expect(svgDefault).not.toContain('ULTRASECRET_PNR');
        expect(svgDefault).not.toContain('Private seat note 123');
        expect(svgDefault).not.toContain('Alice');

        const svgOptIn = buildReportShareSvg({
            kind: 'passport',
            layout: 'desktop',
            periodLabel: '2025',
            passport: pp,
            travelerLabel: 'Alice <Test>',
            includeTravelerLabel: true,
        });
        expect(svgOptIn).toContain('Alice &lt;Test&gt;');

        // UI checks: opening DelayReport & AircraftReport from AviationPassportReport teasers
        const mountedHub = mount(
            React.createElement(AviationPassportReport, {
                records: passportRecords,
                users,
                selectedYear: '2025',
                onYearChange: () => {},
                onFilterLog: () => {},
                onOpenFlight: () => {},
                now,
            })
        );
        const delayBtn = Array.from(mountedHub.container.querySelectorAll('button')).find(b => b.textContent?.includes('Delay Report'));
        expect(delayBtn).toBeTruthy();
        act(() => { delayBtn!.click(); });
        expect(mountedHub.container.querySelector('[data-testid="delay-report-fullscreen"]')).toBeTruthy();

        const aircraftBtn = Array.from(mountedHub.container.querySelectorAll('button')).find(b => b.textContent?.includes('Aircraft Report'));
        expect(aircraftBtn).toBeTruthy();
        act(() => { aircraftBtn!.click(); });
        expect(mountedHub.container.querySelector('[data-testid="aircraft-report-fullscreen"]')).toBeTruthy();
        mountedHub.unmount();

        const mountedShare = mount(
            React.createElement(ReportShareModal, {
                open: true,
                onClose: () => {},
                request: {
                    kind: 'passport',
                    periodLabel: '2025',
                    travelerLabel: 'Alice',
                    passport: pp,
                },
            })
        );
        expect(mountedShare.container.querySelector('[data-testid="report-share-modal"]')).toBeTruthy();
        expect(mountedShare.container.querySelector('img')).toBeTruthy();
        mountedShare.unmount();
    });
});
