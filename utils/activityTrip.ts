/**
 * Recorded workouts and trips (WG-21, D-32): which of the member's trips a workout fell in, which of that day's
 * place-linked trip items the route passed, which planned route it followed, and a GPX of WanderGrid's own copy of the
 * route. Everything here only suggests: the member links a workout to a trip, and nothing becomes a visit by itself.
 */
import type { ActivityTripLink, SportActivity, SportActivitySummary, Trip } from '../types';
import { decodePolyline } from './activityTrack';
import { dateIn, tripZoneOn } from './liveDay';
import { trackMatch, type PlannedRouteRecord } from '../backend_files/outdoor/plannedRouteCore.mjs';

/** How near the route has to pass a trip item for it to be offered (metres). */
export const NEAR_ITEM_M = 150;
/** The share of a planned route the workout has to cover to be offered as "followed". */
export const PLANNED_SHARE = 0.6;
export const MAX_LINKED_PLACES = 20;

type Workout = Pick<SportActivity, 'id' | 'startTime' | 'timezone'> & Partial<Pick<SportActivity, 'trip' | 'ownerId'>>;

/** The workout's day: in its own zone, else the trip's zone that day, else UTC. */
export const workoutDay = (a: Workout, trip?: Trip): string => {
    const at = new Date(a.startTime);
    const utc = a.startTime.slice(0, 10);
    const own = a.timezone ? dateIn(a.timezone, at) : null;
    if (own) return own;
    const zone = trip ? tripZoneOn(trip, utc) : null;
    return (zone && dateIn(zone, at)) || utc;
};

const memberOf = (trip: Trip, memberId: string | null | undefined) =>
    !memberId || !Array.isArray(trip.participants) || !trip.participants.length || trip.participants.includes(memberId);

/** The member's trips whose dates hold the workout's day, nearest start first. */
export const tripsForWorkout = (a: Workout, trips: Trip[], memberId: string | null | undefined): Array<{ trip: Trip; day: string }> =>
    trips
        .filter(t => !t.archived && t.startDate && t.endDate && memberOf(t, memberId))
        .map(trip => ({ trip, day: workoutDay(a, trip) }))
        .filter(({ trip, day }) => trip.startDate <= day && day <= trip.endDate)
        .sort((x, y) => (x.trip.startDate < y.trip.startDate ? 1 : -1));

const toRad = (d: number) => (d * Math.PI) / 180;
const metres = (a: [number, number], b: [number, number]) => {
    const dLat = toRad(b[0] - a[0]), dLon = toRad(b[1] - a[1]);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[0])) * Math.cos(toRad(b[0])) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
};
/** Distance from p to the segment a-b, all [lat, lon], on a local flat projection (fine at these distances). */
const toSegment = (p: [number, number], a: [number, number], b: [number, number]) => {
    const k = Math.cos(toRad(p[0]));
    const ax = (a[1] - p[1]) * k, ay = a[0] - p[0], bx = (b[1] - p[1]) * k, by = b[0] - p[0];
    const dx = bx - ax, dy = by - ay, len = dx * dx + dy * dy;
    const t = len ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len)) : 0;
    return Math.hypot(ax + t * dx, ay + t * dy) * 111195;
};
const nearest = (p: [number, number], line: Array<[number, number]>) => {
    if (line.length === 1) return metres(p, line[0]);
    let best = Infinity;
    for (let i = 1; i < line.length; i++) best = Math.min(best, toSegment(p, line[i - 1], line[i]));
    return best;
};

export interface PlaceAlong { placeId: string; name: string; itemId: string; distanceM: number }

/** That day's place-linked trip items (activities, stays, stops) the route passed within `radiusM`, nearest first. */
export const placesAlong = (line: Array<[number, number]>, trip: Trip, day: string, radiusM = NEAR_ITEM_M): PlaceAlong[] => {
    if (!line.length) return [];
    const items: Array<{ id: string; placeId?: string; name: string; lat: number; lon: number }> = [
        ...(trip.activities || []).filter(x => x.date === day).map(x => ({ id: x.id, placeId: x.placeId, name: x.title || x.location || 'Activity', lat: x.coordinates?.lat as number, lon: x.coordinates?.lng as number })),
        ...(trip.accommodations || []).filter(s => s.checkInDate <= day && day <= s.checkOutDate).map(s => ({ id: s.id, placeId: s.placeId, name: s.name, lat: s.coordinates?.lat as number, lon: s.coordinates?.lng as number })),
        ...(trip.locations || []).filter(l => l.startDate <= day && day <= (l.endDate || l.startDate)).map(l => ({ id: l.id, placeId: l.placeId, name: l.name, lat: l.coordinates?.lat as number, lon: l.coordinates?.lng as number })),
    ];
    const seen = new Set<string>();
    return items
        .filter(i => i.placeId && Number.isFinite(i.lat) && Number.isFinite(i.lon))
        .map(i => ({ placeId: i.placeId!, name: i.name, itemId: i.id, distanceM: Math.round(nearest([i.lat, i.lon], line)) }))
        .filter(i => i.distanceM <= radiusM)
        .sort((x, y) => x.distanceM - y.distanceM)
        .filter(i => !seen.has(i.placeId) && !!seen.add(i.placeId));
};

/** The route as [lat, lon] points: the samples when there are streams, else the stored track. */
export const workoutLine = (a: Pick<SportActivity, 'track' | 'streams'>): Array<[number, number]> =>
    (a.streams?.p ? decodePolyline(a.streams.p) : a.track ? decodePolyline(a.track) : []) as Array<[number, number]>;

/** Planned routes the workout covered at least `share` of, best first; a route already linked to another workout is left out. */
export const plannedRoutesFollowed = (a: Pick<SportActivity, 'id'>, line: Array<[number, number]>, routes: PlannedRouteRecord[], share = PLANNED_SHARE) =>
    line.length < 2 ? [] : routes
        .filter(r => !r.activityId || r.activityId === a.id)
        .map(route => ({ route, share: trackMatch(route.points, line) }))
        .filter(x => x.share >= share)
        .sort((x, y) => y.share - x.share);

/** A link as it is stored: the trip, the day, and the places the member chose (at most 20, no repeats). */
export const tripLink = (tripId: string, day: string, placeIds: string[] = [], now = new Date()): ActivityTripLink => ({
    tripId, day, placeIds: [...new Set(placeIds)].slice(0, MAX_LINKED_PLACES), linkedAt: now.toISOString(),
});

/** The member's workouts linked to a trip, by day. */
export const workoutsOfTrip = <T extends Pick<SportActivitySummary, 'trip' | 'startTime'>>(list: T[], tripId: string): T[] =>
    list.filter(a => a.trip?.tripId === tripId).sort((x, y) => (x.startTime < y.startTime ? -1 : 1));

const xml = (s: string) => s.replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));

/**
 * GPX 1.1 of WanderGrid's copy of the route: the resampled samples with time, elevation and heart rate when there are
 * streams, else the stored track without times. This is not the original file (originals are not kept, R-D06).
 * Null when there is no route.
 */
export const workoutGpx = (a: Pick<SportActivity, 'name' | 'sport' | 'startTime' | 'track' | 'streams'>): string | null => {
    const s = a.streams;
    const line = workoutLine(a);
    if (line.length < 2) return null;
    const start = Date.parse(a.startTime);
    const fromStreams = !!s?.p && line.length === s.d.length;
    const pts = line.map(([lat, lon], i) => {
        const parts: string[] = [];
        const ele = fromStreams ? s!.e?.[i] : null;
        if (typeof ele === 'number') parts.push(`<ele>${Math.round(ele * 10) / 10}</ele>`);
        const t = fromStreams ? s!.t?.[i] : undefined;
        if (typeof t === 'number' && Number.isFinite(start)) parts.push(`<time>${new Date(start + t * 1000).toISOString()}</time>`);
        const hr = fromStreams ? s!.hr?.[i] : null;
        if (typeof hr === 'number') parts.push(`<extensions><gpxtpx:TrackPointExtension><gpxtpx:hr>${Math.round(hr)}</gpxtpx:hr></gpxtpx:TrackPointExtension></extensions>`);
        return `<trkpt lat="${lat.toFixed(6)}" lon="${lon.toFixed(6)}">${parts.join('')}</trkpt>`;
    });
    const name = xml(a.name || a.sport);
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<gpx version="1.1" creator="WanderGrid" xmlns="http://www.topografix.com/GPX/1/1" xmlns:gpxtpx="http://www.garmin.com/xmlschemas/TrackPointExtension/v1">',
        `<metadata><name>${name}</name>${Number.isFinite(start) ? `<time>${new Date(start).toISOString()}</time>` : ''}<desc>WanderGrid's copy of the route${fromStreams ? ' (resampled)' : ' (simplified, no times)'}; not the original file.</desc></metadata>`,
        `<trk><name>${name}</name><type>${xml(a.sport)}</type><trkseg>`,
        ...pts,
        '</trkseg></trk>',
        '</gpx>',
    ].join('\n');
};
