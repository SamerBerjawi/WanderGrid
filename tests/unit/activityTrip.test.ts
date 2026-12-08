// WG-21 (D-32): workouts and trips. Trips, places and routes are made up.
import { describe, expect, it } from 'vitest';
import type { SportActivity, Trip } from '../../types';
import { encodePolyline } from '../../utils/activityTrack';
import { buildStreams } from '../../utils/activityStreams';
import { placesAlong, plannedRoutesFollowed, tripLink, tripsForWorkout, workoutDay, workoutGpx, workoutLine, workoutsOfTrip } from '../../utils/activityTrip';
import type { PlannedRouteRecord } from '../../backend_files/outdoor/plannedRouteCore.mjs';
import { line } from './activityFixtures';

const trip = (over: Partial<Trip> = {}): Trip => ({
    id: 'trip-a', name: 'Made-up coast', startDate: '2026-05-01', endDate: '2026-05-03', participants: ['me'],
    activities: [
        { id: 'act-near', date: '2026-05-02', title: 'Made-up lighthouse', placeId: 'place-light', coordinates: { lat: 0.1015, lng: 0.1005 } },
        { id: 'act-far', date: '2026-05-02', title: 'Made-up museum', placeId: 'place-museum', coordinates: { lat: 0.2, lng: 0.2 } },
        { id: 'act-other-day', date: '2026-05-03', title: 'Made-up beach', placeId: 'place-beach', coordinates: { lat: 0.1, lng: 0.1 } },
        { id: 'act-no-place', date: '2026-05-02', title: 'Lunch', coordinates: { lat: 0.1, lng: 0.1 } },
    ],
    accommodations: [{ id: 'stay', name: 'Made-up inn', placeId: 'place-inn', checkInDate: '2026-05-01', checkOutDate: '2026-05-03', coordinates: { lat: 0.103, lng: 0.1 } }],
    ...over,
} as unknown as Trip);

const workout: SportActivity = { id: 'file-1', sport: 'Run', name: 'Morning <run>', startTime: '2026-05-02T07:30:00.000Z', streams: buildStreams(line()), track: encodePolyline(line().map(p => [p.lat, p.lon])) };

describe('workout day and trips', () => {
    it('uses the workout zone, then the trip zone, then UTC', () => {
        expect(workoutDay({ id: 'x', startTime: '2026-05-02T23:30:00Z', timezone: 'Asia/Tokyo' })).toBe('2026-05-03');
        expect(workoutDay({ id: 'x', startTime: '2026-05-02T23:30:00Z', timezone: 'America/New_York' })).toBe('2026-05-02');
        const zoned = trip({ accommodations: [{ id: 's', name: 'Inn', checkInDate: '2026-05-01', checkOutDate: '2026-05-04', coordinates: { lat: 0, lng: 0, tz: 'Asia/Tokyo' } }] } as any);
        expect(workoutDay({ id: 'x', startTime: '2026-05-02T23:30:00Z' }, zoned)).toBe('2026-05-03');
        expect(workoutDay({ id: 'x', startTime: '2026-05-02T23:30:00Z' })).toBe('2026-05-02');
    });
    it('offers only the member\'s trips that hold the day, nearest start first; archived ones never', () => {
        const trips = [trip(), trip({ id: 'trip-b', name: 'Overlapping', startDate: '2026-05-02', endDate: '2026-05-05' }), trip({ id: 'trip-c', participants: ['someone-else'] }), trip({ id: 'trip-d', startDate: '2026-06-01', endDate: '2026-06-02' }), trip({ id: 'trip-e', archived: true })];
        expect(tripsForWorkout(workout, trips, 'me').map(o => [o.trip.id, o.day])).toEqual([['trip-b', '2026-05-02'], ['trip-a', '2026-05-02']]);
        expect(tripsForWorkout(workout, trips, 'someone-else').map(o => o.trip.id)).toContain('trip-c');
    });
});

describe('places along the route', () => {
    it('lists that day\'s place-linked items the route passed, nearest first, without repeats', () => {
        const along = placesAlong(workoutLine(workout), trip(), '2026-05-02');
        expect(along.map(p => p.placeId)).toEqual(['place-inn', 'place-light']);
        expect(along[1].distanceM).toBeGreaterThan(40);
        expect(along[1].distanceM).toBeLessThan(150);
        expect(placesAlong([], trip(), '2026-05-02')).toEqual([]);
    });
    it('a link keeps at most 20 places, once each', () => {
        const ids = Array.from({ length: 30 }, (_, i) => `p${i % 25}`);
        const l = tripLink('trip-a', '2026-05-02', ids, new Date('2026-05-03T10:00:00Z'));
        expect(l.placeIds).toHaveLength(20);
        expect(new Set(l.placeIds).size).toBe(20);
        expect(l.linkedAt).toBe('2026-05-03T10:00:00.000Z');
    });
    it('lists a trip\'s linked workouts in time order', () => {
        const a = { startTime: '2026-05-02T10:00:00Z', trip: tripLink('trip-a', '2026-05-02') };
        const b = { startTime: '2026-05-01T10:00:00Z', trip: tripLink('trip-a', '2026-05-01') };
        expect(workoutsOfTrip([a, { startTime: '2026-05-01T09:00:00Z' }, b], 'trip-a')).toEqual([b, a]);
    });
});

describe('planned routes followed', () => {
    const route = (id: string, pts: Array<[number, number]>, activityId: string | null = null): PlannedRouteRecord => ({ id, name: id, sport: 'hike', source: 'drawn', points: pts.map(([a, b]) => [a, b, null]) as any, activityId });
    it('offers routes the workout covered, best first, not ones linked to another workout', () => {
        const same = route('route-same', [[0.1, 0.1], [0.103, 0.1]]);
        const elsewhere = route('route-far', [[0.5, 0.5], [0.51, 0.5]]);
        const taken = route('route-taken', [[0.1, 0.1], [0.103, 0.1]], 'other-workout');
        const mine = route('route-mine', [[0.1, 0.1], [0.103, 0.1]], 'file-1');
        const got = plannedRoutesFollowed(workout, workoutLine(workout), [elsewhere, same, taken, mine]);
        expect(got.map(x => x.route.id).sort()).toEqual(['route-mine', 'route-same']);
        expect(got[0].share).toBe(1);
        expect(plannedRoutesFollowed(workout, [], [same])).toEqual([]);
    });
});

describe('GPX of the route', () => {
    it('streams give times, heights and heart rate; names are escaped', () => {
        const gpx = workoutGpx(workout)!;
        expect(gpx).toContain('<name>Morning &lt;run&gt;</name>');
        expect(gpx).toContain('<time>2026-05-02T07:30:00.000Z</time>');
        expect(gpx).toContain('<gpxtpx:hr>140</gpxtpx:hr>');
        expect(gpx).toMatch(/<ele>1\d(\.\d)?<\/ele>/);
        expect(gpx).toContain('not the original file');
        expect((gpx.match(/<trkpt /g) || []).length).toBe(workoutLine(workout).length);
    });
    it('a track alone gives points without times; no route gives nothing', () => {
        const gpx = workoutGpx({ ...workout, streams: undefined })!;
        expect(gpx).not.toContain('<gpxtpx:hr>');
        expect(gpx).toContain('simplified, no times');
        expect(workoutGpx({ ...workout, streams: undefined, track: undefined })).toBeNull();
    });
});
