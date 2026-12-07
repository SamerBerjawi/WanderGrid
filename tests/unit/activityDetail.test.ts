// Hike, Bike, Run: the figures on an activity's detail card. Made-up numbers only.
import { describe, expect, it } from 'vitest';
import { averageSpeed, formatClock, formatSpeed, heroFigure, keyFacts, partOfDay, speedChartValues, speedStyle, streamsNote, timeOfDay, zoneMaxHeartRate } from '../../utils/activityDetail';
import { buildStreams } from '../../utils/activityStreams';
import { line } from './activityFixtures';

describe('activityDetail', () => {
    it('reads speed the way each sport does', () => {
        expect(speedStyle('Run')).toBe('pace');
        expect(speedStyle('Hike')).toBe('pace');
        expect(speedStyle('Ride')).toBe('speed');
        expect(speedStyle('EBike')).toBe('speed');
        expect(speedStyle('Swim')).toBe('swim');
        expect(speedStyle('NordicSki')).toBe('speed');
        expect(formatSpeed(1000 / 302, 'pace')).toBe('5:02 /km');
        expect(formatSpeed(25 / 3.6, 'speed')).toBe('25.0 km/h');
        expect(formatSpeed(100 / 115, 'swim')).toBe('1:55 /100 m');
        expect(formatSpeed(0, 'pace')).toBe('–');
    });

    it('formats clock times without a 60th second', () => {
        expect(formatClock(299.6)).toBe('5:00');
        expect(formatClock(3723)).toBe('1:02:03');
        expect(formatClock(59.5)).toBe('1:00');
    });

    it('gives the time of day where the activity happened', () => {
        expect(timeOfDay('2026-05-02T05:30:00Z', 'Europe/Brussels')).toBe('07:30');
        expect(timeOfDay('2026-05-02T05:30:00Z', 'Not/AZone')).toMatch(/^\d\d:\d\d$/);
        expect(partOfDay('2026-05-02T05:30:00Z', 'Europe/Brussels')).toBe('Morning');
        expect(partOfDay('2026-05-02T18:30:00Z', 'UTC')).toBe('Evening');
    });

    it('lists the key figures it has, pace for a run and speed for a ride', () => {
        const run = { sport: 'Run', startTime: '2026-05-02T07:30:00Z', distanceM: 10000, movingTimeS: 3000, elapsedTimeS: 3300, elevationGainM: 80, avgHeartRate: 150.4 };
        expect(keyFacts(run)).toEqual([
            { label: 'Moving time', value: '50m' },
            { label: 'Avg pace', value: '5:00 /km' },
            { label: 'Climb', value: '80 m' },
            { label: 'Elapsed', value: '55m' },
            { label: 'Avg heart rate', value: '150 bpm' },
        ]);
        expect(keyFacts({ sport: 'Ride', startTime: '2026-05-02T07:30:00Z', distanceM: 30000, movingTimeS: 3600 })[1]).toEqual({ label: 'Avg speed', value: '30.0 km/h' });
        expect(averageSpeed({ sport: 'Run', startTime: '', distanceM: 1000 })).toBeUndefined();
    });

    it('shows distance as the hero, or time when there is none', () => {
        expect(heroFigure({ sport: 'Run', startTime: '', distanceM: 12345 })).toEqual({ value: '12.3', unit: 'kilometres' });
        expect(heroFigure({ sport: 'Workout', startTime: '', movingTimeS: 1800 })).toEqual({ value: '30:00', unit: 'moving' });
        expect(heroFigure({ sport: 'Workout', startTime: '' })).toBeNull();
    });

    it('measures zones against the highest heart rate recorded', () => {
        expect(zoneMaxHeartRate([{ maxHeartRate: 181 }, { maxHeartRate: 190 }, {}], 175)).toBe(190);
        expect(zoneMaxHeartRate([], undefined)).toBeUndefined();
        expect(zoneMaxHeartRate([{ maxHeartRate: 400 }], 170)).toBe(170);
    });

    it('says why there are no charts', () => {
        expect(streamsNote({ source: 'strava', track: 'x' })).toMatch(/Strava sync/);
        expect(streamsNote({ source: 'export', track: 'x' })).toMatch(/again/);
        expect(streamsNote({ source: 'export' })).toBeNull();
        expect(streamsNote({ source: 'file', track: 'x', streams: buildStreams(line()) })).toBeNull();
    });

    it('charts pace in minutes per km and speed in km/h', () => {
        const streams = buildStreams(line());
        const pace = speedChartValues({ sport: 'Run', streams }).filter((v): v is number => v !== null);
        // About 3.3 m/s: a little over 5 minutes per km.
        expect(pace[5]).toBeGreaterThan(4.8);
        expect(pace[5]).toBeLessThan(5.3);
        const speed = speedChartValues({ sport: 'Ride', streams }).filter((v): v is number => v !== null);
        expect(speed[5]).toBeCloseTo(12, 0);
    });
});
