// Hike, Bike, Run (D-09): exploration cells and activity stats. All routes are made up (near 0.1, 0.1 in the Gulf of Guinea).
import { describe, expect, it } from 'vitest';
import { gridDisk, latLngToCell, areNeighborCells } from 'h3-js';
import { CELL_AREA_KM2, EXPLORE_RES, activityCells, cellsAlongPath, newCellsPerActivity, summarizeExploration, withMissingCells } from '../../utils/activityCells';
import { encodePolyline } from '../../utils/activityTrack';
import { eddington, filterActivities, formatDistance, formatDuration, formatPace, sportLabel, monthlyTotals, records, sportGroup, streaks, totalsOf, yearsOf } from '../../utils/activityStats';

const north = (lat0: number, km: number): [number, number][] => [[lat0, 0.1], [lat0 + km / 111.2, 0.1]];

describe('activityCells', () => {
    it('visits every cell along a line, with no gaps', () => {
        const cells = cellsAlongPath(north(0.1, 2));
        // about 2 km at ~130 m per cell crossed: well over 10 cells, each next to the one before
        expect(cells.length).toBeGreaterThan(12);
        expect(new Set(cells).size).toBe(cells.length);
        for (let i = 1; i < cells.length; i++) expect(areNeighborCells(cells[i - 1], cells[i])).toBe(true);
        expect(cells[0]).toBe(latLngToCell(0.1, 0.1, EXPLORE_RES));
    });

    it('does not fill in a long GPS gap', () => {
        const cells = cellsAlongPath([[0.1, 0.1], [0.3, 0.1]]); // 22 km jump
        expect(cells).toHaveLength(2);
    });

    it('reads cells from an encoded track and fills them in for old activities', () => {
        const track = encodePolyline(north(0.1, 1));
        expect(activityCells(track)).toEqual(cellsAlongPath(north(0.1, 1)));
        expect(activityCells(undefined)).toEqual([]);
        const filled = withMissingCells([
            { id: 'a', sport: 'Run', startTime: '2026-05-01T07:00:00Z', track },
            { id: 'b', sport: 'Run', startTime: '2026-05-01T07:00:00Z', track, cells: [] },
            { id: 'c', sport: 'Run', startTime: '2026-05-01T07:00:00Z' },
        ]);
        expect(filled.map(a => a.id)).toEqual(['a']);
        expect(filled[0].cells!.length).toBeGreaterThan(5);
    });

    it('summarizes exploration: unique cells, area, new per year, interior and clusters', () => {
        const centre = latLngToCell(0.1, 0.1, EXPLORE_RES);
        const blob = gridDisk(centre, 2); // 19 cells: the 7 inner ones are fully surrounded
        const far = latLngToCell(0.5, 0.5, EXPLORE_RES);
        const acts = [
            { id: '2', startTime: '2026-03-01T08:00:00Z', cells: [...blob.slice(10), far] },
            { id: '1', startTime: '2025-06-01T08:00:00Z', cells: blob.slice(0, 12) },
        ];
        const s = summarizeExploration(acts);
        expect(s.cells).toBe(20);
        expect(s.areaKm2).toBeCloseTo(20 * CELL_AREA_KM2, 2);
        expect(s.newByYear).toEqual({ 2025: 12, 2026: 8 });
        expect(s.firstVisit.get(blob[11])).toBe('2025-06-01T08:00:00Z');
        expect(s.interior).toBe(7);
        expect(s.largestCluster).toBe(7);
        expect(newCellsPerActivity(acts)).toEqual(new Map([['1', 12], ['2', 8]]));
    });
});

const act = (id: string, day: string, sport: string, km: number, extra: Record<string, number> = {}) =>
    ({ id, sport, startTime: `${day}T07:00:00Z`, distanceM: km * 1000, movingTimeS: km * 300, ...extra });

describe('activityStats', () => {
    const acts = [
        act('r1', '2026-01-01', 'Run', 5, { movingTimeS: 1500 }),
        act('r2', '2026-01-02', 'TrailRun', 10, { movingTimeS: 3300, elevationGainM: 400 }),
        act('b1', '2026-01-03', 'Ride', 40),
        act('b2', '2026-01-03', 'EBike', 3),
        act('h1', '2025-12-30', 'Hike', 12, { elevationGainM: 900 }),
        act('s1', '2025-07-01', 'Swim', 1),
        act('y1', '2025-07-02', 'Yoga', 0),
    ];

    it('groups sports and filters by year and group', () => {
        expect(sportGroup('TrailRun')).toBe('run');
        expect(sportGroup('EBike')).toBe('ride');
        expect(sportGroup('Walk')).toBe('hike');
        expect(sportGroup('Yoga')).toBe('other');
        expect(filterActivities(acts, { year: 2026, group: 'run' }).map(a => a.id)).toEqual(['r1', 'r2']);
        expect(yearsOf(acts)).toEqual([2026, 2025]);
    });

    it('adds up totals and months', () => {
        const t = totalsOf(filterActivities(acts, { year: 2026 }));
        expect(t).toEqual({ count: 4, distanceM: 58000, movingTimeS: 1500 + 3300 + 12000 + 900, elevationGainM: 400, activeDays: 3 });
        expect(monthlyTotals(acts, 2025)[6].count).toBe(2);
        expect(monthlyTotals(acts, 2025)[11].distanceM).toBe(12000);
    });

    it('finds streaks across a new year', () => {
        expect(streaks(acts, '2026-01-04')).toEqual({ longest: 3, current: 3 });
        expect(streaks(acts, '2026-01-10')).toEqual({ longest: 3, current: 0 });
    });

    it('computes the Eddington number per day', () => {
        expect(eddington([act('a', '2026-01-01', 'Ride', 3), act('b', '2026-01-02', 'Ride', 2), act('c', '2026-01-03', 'Ride', 1.5), act('d', '2026-01-03', 'Ride', 1)])).toBe(2); // days of 3, 2 and 2.5 km: two days of at least 2 km, not three of 3
        expect(eddington([])).toBe(0);
    });

    it('keeps records', () => {
        const r = records(acts);
        expect(r.longest?.id).toBe('b1');
        expect(r.highestClimb?.id).toBe('h1');
        expect(r.fastestRun).toEqual({ activity: acts[0], secondsPerKm: 300 });
    });

    it('formats distances, durations, paces and sport names', () => {
        expect(formatDistance(812)).toBe('0.8 km');
        expect(formatDistance(42195)).toBe('42.2 km');
        expect(formatDistance(1204300)).toBe('1,204 km');
        expect(formatDuration(2700)).toBe('45m');
        expect(formatDuration(3900)).toBe('1h 05m');
        expect(formatPace(302)).toBe('5:02 /km');
        expect(sportLabel('EBike')).toBe('E-bike');
        expect(sportLabel('StandUpPaddling')).toBe('Stand-up paddling');
        expect(sportLabel('AlpineSnowSport')).toBe('Alpine snow sport');
    });
});
