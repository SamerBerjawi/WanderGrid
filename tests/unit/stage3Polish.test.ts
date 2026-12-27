import { describe, expect, it } from 'vitest';
import { resolveHomeHeroState, travelStoryLine } from '../../utils/homeHero';
import { buildReportShareSvg, getShareDimensions } from '../../utils/reportShareCanvas';
import { tripOf } from './helpers';

describe('homeHero context selector', () => {
    const base = {
        isEmpty: false,
        underWay: [],
        flightNow: null,
        next: null,
        totals: { km: 92172, flights: 42, nights: 38, trips: 9 },
        countriesCount: 18,
        citiesCount: 47,
        worldShare: 9.2,
    };

    it('returns empty when user has no data', () => {
        expect(resolveHomeHeroState({ ...base, isEmpty: true })).toEqual({ kind: 'empty' });
    });

    it('prioritizes travel-day when a trip is under way', () => {
        const trip = { ...tripOf('t1'), name: 'Lisbon' };
        const state = resolveHomeHeroState({
            ...base,
            underWay: [{ trip, day: 2 }],
            next: { trip: tripOf('t2'), days: 5 },
        });
        expect(state.kind).toBe('travel-day');
        if (state.kind === 'travel-day') {
            expect(state.trips).toHaveLength(1);
            expect(state.trips[0].day).toBe(2);
        }
    });

    it('prioritizes travel-day when there is a flight today', () => {
        const state = resolveHomeHeroState({
            ...base,
            flightNow: { origin: 'WAW', destination: 'LIS', time: '10:25', code: 'TP 1207' },
        });
        expect(state.kind).toBe('travel-day');
    });

    it('returns pre-trip when the next trip is within 30 days', () => {
        const trip = { ...tripOf('t1'), name: 'Portugal', location: 'Lisbon', startDate: '2027-01-10', endDate: '2027-01-19' };
        const state = resolveHomeHeroState({ ...base, next: { trip, days: 14 } });
        expect(state.kind).toBe('pre-trip');
        if (state.kind === 'pre-trip') {
            expect(state.daysUntil).toBe(14);
            expect(state.destination).toBe('Lisbon');
        }
    });

    it('returns between-trips with narrative story when next trip is >30 days away', () => {
        const trip = { ...tripOf('t3'), name: 'Japan', startDate: '2027-11-08', endDate: '2027-11-20' };
        const state = resolveHomeHeroState({ ...base, next: { trip, days: 120 } });
        expect(state.kind).toBe('between-trips');
        if (state.kind === 'between-trips') {
            expect(state.storyLine).toBe('2.3× around the Earth across 18 countries.');
            expect(state.nextTrip?.daysUntil).toBe(120);
        }
    });

    it('formats sub-orbit and empty-distance story lines cleanly', () => {
        expect(travelStoryLine(14200, 12)).toBe('14,200 km explored across 12 countries.');
        expect(travelStoryLine(0, 1)).toBe('1 country logged so far — add a flight to chart your distance.');
    });
});

describe('reportShareCanvas extensions', () => {
    it('supports story (9:16), feed (4:5), and desktop (3:2) dimensions', () => {
        expect(getShareDimensions('story')).toEqual({ width: 1080, height: 1920 });
        expect(getShareDimensions('feed')).toEqual({ width: 1080, height: 1350 });
        expect(getShareDimensions('desktop')).toEqual({ width: 1200, height: 800 });
    });

    it('renders overview and trip share SVGs safely with XML escaping', () => {
        const overviewSvg = buildReportShareSvg({
            kind: 'overview',
            layout: 'feed',
            periodLabel: 'All Time',
            overview: { countries: 38, cities: 142, worldShare: 19.5, km: 93931, flights: 212, nights: 88, trips: 24 },
        });
        expect(overviewSvg).toContain('width="1080" height="1350"');
        expect(overviewSvg).toContain('TRAVEL PASSPORT');
        expect(overviewSvg).toContain('38 Countries');
        expect(overviewSvg).toContain('2.3× around the Earth');

        const tripSvg = buildReportShareSvg({
            kind: 'trip',
            layout: 'story',
            periodLabel: '2026',
            trip: {
                name: 'Sun & Sea <Lisbon>',
                location: 'Portugal',
                startDate: '2026-05-12',
                endDate: '2026-05-20',
                stopsCount: 4,
                flightsCount: 2,
                daysCount: 9,
                statusLabel: 'Confirmed',
            },
        });
        expect(tripSvg).toContain('JOURNEY POSTER');
        expect(tripSvg).toContain('Sun &amp; Sea &lt;Lisbon&gt;');
        expect(tripSvg).not.toContain('<Lisbon>');
        expect(tripSvg).toContain('Private booking codes redacted');
    });
});
