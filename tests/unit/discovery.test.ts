// Discover nearby (WG-06): saving a result reuses what the library holds, asks the matcher first, and only then
// makes a new place with its ids and provenance. Places are made up.
import { describe, expect, it, vi } from 'vitest';
import type { DiscoveryResult } from '../../backend_files/discovery/discoveryCore.mjs';
import { radiusLabel, saveResult, sourcesText } from '../../utils/discovery';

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
