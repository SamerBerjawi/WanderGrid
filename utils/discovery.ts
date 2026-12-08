// Discover nearby (WG-06): saving a result into the places library and the member's places. A result the library
// already holds is kept as it is; otherwise the matcher (WG-03) is asked first, so a place under another name close
// by is reused rather than doubled; only then is a new place made, with its ids and provenance (resultToPlace).
import { resultToPlace, type DiscoveryResult } from '../backend_files/discovery/discoveryCore.mjs';
import type { PlaceMatch, PlaceRecord } from '../services/places';

export interface SaveDeps {
    match: (candidate: { name: string; lat: number; lon: number; refs: DiscoveryResult['refs'] }) => Promise<PlaceMatch[]>;
    create: (place: ReturnType<typeof resultToPlace>) => Promise<PlaceRecord>;
    keep: (placeId: string) => Promise<unknown>;
    isKept: (placeId: string) => boolean;
    now?: () => string;
}

/** Saves one result; returns the library place id it ended up as. */
export async function saveResult(result: DiscoveryResult, deps: SaveDeps): Promise<string> {
    let placeId = result.placeId;
    if (!placeId) {
        const same = (await deps.match({ name: result.name, lat: result.lat, lon: result.lon, refs: result.refs })).find(m => m.verdict === 'same');
        placeId = same ? same.place.id : (await deps.create(resultToPlace(result, (deps.now || (() => new Date().toISOString()))()))).id;
    }
    if (!deps.isKept(placeId)) await deps.keep(placeId);
    return placeId;
}

const SOURCE_WORD: Record<string, string> = { library: 'Places library', packs: 'Trip Studio', osm: 'OpenStreetMap', wikipedia: 'Wikipedia' };
/** "Trip Studio, OpenStreetMap" for a result's sources. */
export const sourcesText = (r: Pick<DiscoveryResult, 'sources'>) => [...new Set(r.sources.map(s => SOURCE_WORD[s.source] || s.source))].join(', ');

export const STATUS_WORD: Record<string, string> = { ok: 'answered', skipped: 'not asked', quota: 'reached its daily limit', timeout: 'took too long', error: 'did not answer' };

export const RADII = [500, 1000, 2000, 5000] as const;
export const radiusLabel = (m: number) => (m < 1000 ? `${m} m` : `${m / 1000} km`);
