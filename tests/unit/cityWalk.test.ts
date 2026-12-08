import { describe, expect, it } from 'vitest';
import type { DiscoveryResult } from '../../backend_files/discovery/discoveryCore.mjs';
import { alternatives, buildWalk, legRequests, searchRadius, stopTimes, themeFit, themeById, walkActivities, walkLine, walkToGpx, withRoutes, type WalkInput } from '../../utils/cityWalk';
import { encodePolyline } from '../../utils/activityTrack';
import { decodePolyline } from '../../utils/activityTrack';

// Made-up places around a made-up square at 50.0 N, 4.0 E (0.001° lat ≈ 111 m).
const R = (key: string, dLat: number, dLon: number, over: Partial<DiscoveryResult> = {}): DiscoveryResult => ({
    key, name: key, lat: 50 + dLat, lon: 4 + dLon, category: 'sight', tier: null, distanceM: 0, wikidata: null, placeId: null, saved: false,
    sources: [{ source: 'osm', sourceId: `node/${key.length}`, url: null }], facts: { osmTag: 'historic=monument' }, why: [], score: 1, refs: [], ...over,
});
const places = [
    R('Old Gate', 0.002, 0, { facts: { osmTag: 'historic=city_gate' }, tier: 'iconic' }),
    R('Clock Tower', 0.004, 0.001, { facts: { osmTag: 'historic=tower' } }),
    R('Town Museum', 0.003, -0.002, { category: 'museum', facts: { osmTag: 'tourism=museum', minutes: 45 } }),
    R('Sunday-closed Chapel', 0.001, 0.003, { facts: { osmTag: 'amenity=place_of_worship', openingHours: 'Mo-Sa 09:00-17:00' } }),
    R('No-step Fort', -0.002, 0.001, { facts: { osmTag: 'historic=fort', wheelchair: 'no' } }),
    R('Far Castle', 0.08, 0.08, { facts: { osmTag: 'historic=castle' }, tier: 'iconic' }),
    R('Rose Garden', -0.001, -0.001, { category: 'nature', facts: { osmTag: 'leisure=garden' } }),
    R('Quiet Courtyard', 0.002, 0.002, { tier: 'hidden-gem', facts: { hiddenGemReason: 'A courtyard few visitors find' } }),
];
const input = (over: Partial<WalkInput> = {}): WalkInput => ({
    start: { lat: 50, lon: 4, label: 'Hotel' }, theme: 'historic', minutes: 180, maxKm: 6, paceKmh: 4.5, date: '2027-05-02', // a Sunday
    breakEveryMin: 120, breakMin: 15, stepFree: false, candidates: places, locked: [], exclude: [], ...over,
});

describe('city walk', () => {
    it('keeps places that fit the theme, inside the budget, and says why', () => {
        const w = buildWalk(input());
        const names = w.stops.map(s => s.name);
        expect(names).toEqual(expect.arrayContaining(['Old Gate', 'Clock Tower', 'Town Museum', 'No-step Fort']));
        expect(names).not.toContain('Rose Garden');
        expect(names).not.toContain('Far Castle'); // 13 km away
        expect(w.left).toEqual([expect.objectContaining({ name: 'Sunday-closed Chapel', reason: expect.stringContaining('Closed that day') })]);
        expect(w.stops.find(s => s.name === 'Old Gate')!.why).toEqual(expect.arrayContaining(['An iconic sight']));
        expect(w.stops.find(s => s.name === 'Town Museum')).toMatchObject({ visitMin: 45, visitAssumed: false });
        expect(w.stops.find(s => s.name === 'Old Gate')).toMatchObject({ visitMin: 20, visitAssumed: true });
        expect(w.feasible).toBe(true);
        expect(w.totals.totalMin).toBeLessThanOrEqual(180);
        expect(w.legs.every(l => l.source === 'estimate')).toBe(true);
        expect(w.legs).toHaveLength(w.stops.length + 1);
        expect(w.end).toEqual(w.start);
    });

    it('step-free leaves out places marked inaccessible; other themes pick other places', () => {
        expect(buildWalk(input({ stepFree: true })).stops.map(s => s.name)).not.toContain('No-step Fort');
        expect(buildWalk(input({ theme: 'gardens' })).stops.map(s => s.name)).toEqual(['Rose Garden']);
        expect(buildWalk(input({ theme: 'hidden-gems' })).stops.map(s => s.name)).toEqual(['Quiet Courtyard']);
        expect(themeFit(themeById('street-food'), places[0])).toBeNull();
    });

    it('a too-short time budget gives no walk and says so; a locked stop that cannot fit is reported', () => {
        const short = buildWalk(input({ minutes: 10 }));
        expect(short.stops).toEqual([]);
        expect(short.feasible).toBe(false);
        expect(short.notes[0]).toContain('can be reached');
        const locked = buildWalk(input({ locked: ['Far Castle'] }));
        expect(locked.stops.map(s => s.name)).toEqual(['Far Castle']);
        expect(locked.feasible).toBe(false);
        expect(locked.notes[0]).toContain('more than the time or distance');
    });

    it('a locked stop is kept even when closed, and excluded places stay out', () => {
        const w = buildWalk(input({ locked: ['Sunday-closed Chapel'], exclude: ['Old Gate'] }));
        expect(w.stops.find(s => s.name === 'Sunday-closed Chapel')).toMatchObject({ locked: true, hours: 'closed' });
        expect(w.stops.map(s => s.name)).not.toContain('Old Gate');
    });

    it('orders stops to walk less (no crossing back and forth)', () => {
        const line = [R('A', 0.001, 0), R('B', 0.002, 0), R('C', 0.003, 0)];
        const w = buildWalk(input({ candidates: [line[2], line[0], line[1]], end: { lat: 50.004, lon: 4, label: 'Station' } }));
        expect(w.stops.map(s => s.name)).toEqual(['A', 'B', 'C']);
    });

    it('routed legs replace estimates and keep the walker pace; missing answers stay estimates', () => {
        const w = buildWalk(input());
        const reqs = legRequests(w);
        expect(reqs[0]).toMatchObject({ id: 'walk-0', mode: 'road', profile: 'foot' });
        const geometry = encodePolyline([[50, 4], [50.001, 4]], 6);
        const routed = withRoutes(w, { 'walk-0': { status: 'ok', distanceKm: 0.9, durationMin: 99, geometry, attribution: 'OSRM' }, 'walk-1': { status: 'pending' } }, input(), s => decodePolyline(s, 6));
        expect(routed.legs[0]).toMatchObject({ source: 'routed', km: 0.9, min: 12 });
        expect(routed.legs[0].line![0]).toEqual([4, 50]);
        expect(routed.legs[1].source).toBe('estimate');
        expect(routed.totals.routedLegs).toBe(1);
        const long = withRoutes(w, Object.fromEntries(reqs.map(r => [r.id, { status: 'ok', distanceKm: 3, durationMin: 1 }])), input(), () => []);
        expect(long.feasible).toBe(false);
        expect(long.notes[0]).toContain('With routed walking');
    });

    it('offers different and shorter alternatives', () => {
        const alts = alternatives(input(), buildWalk(input()));
        expect(alts.map(a => a.label)).toEqual(expect.arrayContaining(['Shorter']));
        alts.forEach(a => expect(a.walk.stops.length).toBeGreaterThan(0));
    });

    it('becomes tentative unbooked activities in order with clock times, and GPX', () => {
        const w = buildWalk(input({ candidates: [places[0], places[2]], end: null }));
        const times = stopTimes(w, '10:00', input());
        expect(times[0] > '10:00').toBe(true);
        let n = 0;
        const acts = walkActivities(w, '2027-05-02', '10:00', { [w.stops[0].key]: 'place-1' }, input(), () => `act-${n++}`);
        expect(acts).toHaveLength(2);
        expect(acts[0]).toMatchObject({ id: 'act-0', placeId: 'place-1', date: '2027-05-02', time: times[0], plan: { bookingStatus: 'unbooked', timeStatus: 'tentative', order: 0 } });
        expect(acts[0].description).toContain('(estimate)');
        expect(acts[1].placeId).toBeUndefined();
        const gpx = walkToGpx(w, 'Walk & <test>');
        expect(gpx).toContain('<gpx version="1.1"');
        expect(gpx).toContain('Walk &amp; &lt;test&gt;');
        expect(gpx.match(/<wpt /g)).toHaveLength(2);
        expect(walkLine(w).length).toBe(2 * w.legs.length);
    });

    it('searches a radius between 500 m and 2 km', () => {
        expect(searchRadius(0.5)).toBe(500);
        expect(searchRadius(3)).toBe(1500);
        expect(searchRadius(20)).toBe(2000);
    });
});
