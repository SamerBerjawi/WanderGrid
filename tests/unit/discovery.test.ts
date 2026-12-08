// Discover nearby (WG-06): saving a result reuses what the library holds, asks the matcher first, and only then
// makes a new place with its ids and provenance. Places are made up.
import { describe, expect, it, vi } from 'vitest';
import type { DiscoveryResult } from '../../backend_files/discovery/discoveryCore.mjs';
import { addResultToTrip, detourText, radiusLabel, routedText, saveResult, sourcesText, tripDays, viewToBox } from '../../utils/discovery';
import type { Trip } from '../../types';

const result = (over: Partial<DiscoveryResult> = {}): DiscoveryResult => ({
    key: 'osm:node/1', name: 'Made-up Falls', lat: 10, lon: 20, category: 'nature', tier: null, distanceM: 300, wikidata: null, placeId: null, saved: false,
    sources: [{ source: 'osm', sourceId: 'node/1', url: 'https://www.openstreetmap.org/node/1' }], facts: {}, why: ['300 m away'], score: 0,
    refs: [{ provider: 'osm', externalId: 'node/1' }], ...over,
});
const deps = (over = {}) => ({
    match: vi.fn(async () => []), create: vi.fn(async (p: any) => ({ id: 'place-new', ...p })), keep: vi.fn(async () => ({})), isKept: () => false,
    now: () => '2026-12-08T12:00:00.000Z', ...over,
});

describe('saveResult', () => {
    it('keeps a library place without making a new one', async () => {
        const d = deps();
        expect(await saveResult(result({ placeId: 'place-lib' }), d)).toBe('place-lib');
        expect(d.match).not.toHaveBeenCalled();
        expect(d.create).not.toHaveBeenCalled();
        expect(d.keep).toHaveBeenCalledWith('place-lib');
    });
    it('reuses a place the matcher calls the same', async () => {
        const d = deps({ match: vi.fn(async () => [{ verdict: 'maybe', place: { id: 'place-maybe' } }, { verdict: 'same', place: { id: 'place-same' } }]) });
        expect(await saveResult(result(), d as any)).toBe('place-same');
        expect(d.create).not.toHaveBeenCalled();
    });
    it('makes a new place with ids and provenance, and does not keep twice', async () => {
        const d = deps({ isKept: () => true });
        expect(await saveResult(result(), d)).toBe('place-new');
        expect(d.create).toHaveBeenCalledWith({ name: 'Made-up Falls', lat: 10, lon: 20, category: 'nature', refs: [{ provider: 'osm', externalId: 'node/1' }], capture: { kind: 'discovery', at: '2026-12-08T12:00:00.000Z' } });
        expect(d.keep).not.toHaveBeenCalled();
    });
});

describe('labels', () => {
    it('names sources and radii', () => {
        expect(sourcesText(result({ sources: [{ source: 'packs', sourceId: 'x', url: null }, { source: 'osm', sourceId: 'node/1', url: null }] }))).toBe('Trip Studio, OpenStreetMap');
        expect(radiusLabel(500)).toBe('500 m');
        expect(radiusLabel(2000)).toBe('2 km');
    });
});

describe('WG-07: map views, detours and adding to a trip', () => {
    it('turns a map view into a server box, wrapping over 180° and refusing the whole world', () => {
        expect(viewToBox([[4.3, 50.8], [4.4, 50.9]])).toEqual({ s: 50.8, n: 50.9, w: 4.3, e: 4.4 });
        expect(viewToBox([[179.5, -17], [180.5, -16]])).toEqual({ s: -17, n: -16, w: 179.5, e: -179.5 });
        expect(viewToBox([[-200, -10], [200, 10]])).toBeNull();
    });
    it('says routed detours and routed distances in words, and never invents one', () => {
        expect(detourText(result({ detour: { status: 'ok', extraKm: 11.4, extraMin: 74, attribution: null } }), 'car')).toBe('Detour +1 h 14 min, +11 km by car (routed)');
        expect(detourText(result({ detour: { status: 'ok', extraKm: 0.2, extraMin: 0, attribution: null } }), 'car')).toBe('No real detour by car (routed)');
        expect(detourText(result({ detour: { status: 'pending' } }), 'car')).toBe('Working out the detour…');
        expect(detourText(result({ detour: { status: 'none', reason: 'no_route' } }), 'car')).toMatch(/straight-line distance only/);
        expect(detourText(result({ detour: { status: 'skipped', reason: 'not_in_first' } }), 'car')).toBeNull();
        expect(detourText(result(), null)).toBeNull();
        expect(routedText(result({ routed: { status: 'ok', km: 1.24, min: 16, attribution: null } }), 'foot')).toBe('16 min on foot, 1.2 km (routed)');
        expect(routedText(result({ routed: { status: 'error', reason: 'upstream_unavailable' } }), 'foot')).toMatch(/not available/);
    });
    it('lists trip days and adds a result as a linked candidate once', () => {
        expect(tripDays({ startDate: '2026-05-30', endDate: '2026-06-02' })).toEqual(['2026-05-30', '2026-05-31', '2026-06-01', '2026-06-02']);
        expect(tripDays({ startDate: '', endDate: '' })).toEqual([]);
        const trip = { id: 't1', name: 'Made-up trip', startDate: '2026-05-30', endDate: '2026-06-02', activities: [] } as unknown as Trip;
        const r = result({ facts: { summary: 'A waterfall.' } });
        const { trip: next, duplicate } = addResultToTrip(trip, r, 'place-1', '2026-05-31', () => 'act-1');
        expect(duplicate).toBe(false);
        expect(next.activities).toEqual([{
            id: 'act-1', placeId: 'place-1', date: '2026-05-31', time: '', title: 'Made-up Falls', type: 'sightseeing', coordinates: { lat: 10, lng: 20 },
            description: 'A waterfall.', plan: { priority: 'recommended', bookingStatus: 'candidate' },
        }]);
        expect(addResultToTrip(next, r, 'place-1', '2026-06-01').duplicate).toBe(true);
        const byName = { ...trip, activities: [{ id: 'a', date: '', time: '', title: 'made-up falls', coordinates: { lat: 10.001, lng: 20 } }] } as unknown as Trip;
        expect(addResultToTrip(byName, r, 'place-2', '').duplicate).toBe(true);
    });
});
