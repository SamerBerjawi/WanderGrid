// Hike, Bike, Run (D-10): Strava API activities as stored activities, sync windows and rate-limit pauses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { toStoredActivity, parseTimezone, normalizeSport, syncFromError, listAfter, pauseUntil, hasRoute, OVERLAP_S } = require('../stravaActivity');
const { encodePolyline } = require('../mapTrack');

const route = encodePolyline([[50.85, 4.35], [50.86, 4.36], [50.851, 4.372]]);

test('a detailed Strava activity becomes a stored activity with the export import\'s id', () => {
    const a = toStoredActivity({
        id: 123456789, name: ' Morning Ride ', sport_type: 'EBikeRide', type: 'EBikeRide', start_date: '2026-11-30T07:02:11Z',
        timezone: '(GMT+01:00) Europe/Brussels', distance: 21345.67, moving_time: 3600, elapsed_time: 3900.4, total_elevation_gain: 123.45,
        average_heartrate: 131.6, max_heartrate: 170, calories: 512.3, map: { polyline: route, summary_polyline: 'xx' },
    });
    assert.deepEqual(a, {
        id: 'strava-123456789', sport: 'EBike', name: 'Morning Ride', startTime: '2026-11-30T07:02:11.000Z', source: 'strava', externalId: '123456789',
        timezone: 'Europe/Brussels', distanceM: 21345.7, movingTimeS: 3600, elapsedTimeS: 3900, elevationGainM: 123.5,
        avgHeartRate: 132, maxHeartRate: 170, calories: 512, track: route, bbox: [4.35, 50.85, 4.372, 50.86],
    });
    assert.equal(a.cells, undefined, 'cells are filled in by the page, like older imports');
});

test('an indoor or hand-entered activity has no track, and bad numbers are dropped', () => {
    const a = toStoredActivity({ id: '5', sport_type: 'Workout', start_date: '2026-01-02T10:00:00Z', distance: -1, moving_time: 1e12, map: { summary_polyline: '' } });
    assert.equal(a.track, undefined);
    assert.equal(a.distanceM, undefined);
    assert.equal(a.movingTimeS, undefined);
    assert.equal(hasRoute({ map: { summary_polyline: '' } }), false);
    assert.equal(hasRoute({ map: { summary_polyline: route } }), true);
    assert.throws(() => toStoredActivity({ id: 'x', start_date: '2026-01-02T10:00:00Z' }));
    assert.throws(() => toStoredActivity({ id: 7 }));
});

test('sports and time zones read like the export import', () => {
    assert.equal(normalizeSport('TrailRun'), 'TrailRun');
    assert.equal(normalizeSport('MountainBikeRide'), 'Ride');
    assert.equal(normalizeSport('Hike'), 'Hike');
    assert.equal(normalizeSport('Pickleball'), 'Pickleball');
    assert.equal(parseTimezone('(GMT-08:00) America/Los_Angeles'), 'America/Los_Angeles');
    assert.equal(parseTimezone('(GMT+00:00) UTC'), 'UTC');
    assert.equal(parseTimezone(undefined), undefined);
});

test('the sync-from day must be a real past day', () => {
    assert.equal(syncFromError('2026-11-01', '2026-12-06'), null);
    assert.match(syncFromError('2026-12-07', '2026-12-06'), /future/);
    assert.match(syncFromError('2026-02-30', '2026-12-06'), /date/);
    assert.match(syncFromError('2001-01-01', '2026-12-06'), /2008/);
    assert.match(syncFromError(undefined), /date/);
});

test('a sync lists from the chosen day, then from a week before the newest activity seen', () => {
    const day = Date.parse('2026-11-01T00:00:00Z') / 1000;
    assert.equal(listAfter('2026-11-01', null), day - 1);
    assert.equal(listAfter('2026-11-01', day + 30 * 86400), day + 30 * 86400 - OVERLAP_S);
    assert.equal(listAfter('2026-11-01', day + 86400), day - 1, 'never before the chosen day');
});

test('the sync pauses until Strava\'s window resets when its limits are nearly used', () => {
    const now = Date.parse('2026-12-06T10:07:00Z');
    const h = (usage, limit = '100,1000') => new Map([['x-readratelimit-usage', usage], ['x-readratelimit-limit', limit]]);
    assert.equal(pauseUntil(h('20,300'), 200, now), 0);
    assert.equal(pauseUntil(h('92,300'), 200, now), Date.parse('2026-12-06T10:15:00Z'));
    assert.equal(pauseUntil(h('40,985'), 200, now), Date.parse('2026-12-07T00:00:00Z'));
    assert.equal(pauseUntil(new Map(), 429, now), Date.parse('2026-12-06T10:15:00Z'));
    assert.equal(pauseUntil({ 'x-ratelimit-usage': '195,400', 'x-ratelimit-limit': '200,2000' }, 200, now), Date.parse('2026-12-06T10:15:00Z'), 'falls back to the overall limit headers');
});
