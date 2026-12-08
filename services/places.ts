// Places client (WG-03). With a server it reads /api/places and /api/saved-places; in dev local mode it answers from
// localStorage (services/placesLocal.ts) with the same shapes and the same matching core (backend_files/places).
import type { Comparison, PlaceLike, PlaceRecord, SavedPlaceRecord } from '../backend_files/places/placeCore.mjs';
import type { VisitRecord } from '../backend_files/places/visitCore.mjs';
import type { CollectionRecord } from '../backend_files/places/collectionCore.mjs';
import type { LinkRead, CaptureError } from '../backend_files/places/captureCore.mjs';
import { dataService } from './dataService';

export type { Comparison, PlaceLike, PlaceRecord, SavedPlaceRecord, VisitRecord, CollectionRecord };
export type PlaceMatch = Comparison & { place: PlaceRecord };
export interface NearbyPlace { place: PlaceRecord; distanceM: number }

const useServer = () => import.meta.env.PROD || dataService.isDatabaseMode();
// Local mode is dev-only: production builds drop this branch entirely.
const local = () => (import.meta.env.PROD ? Promise.reject(new Error('Local mode is not available in production')) : import('./placesLocal'));

export class PlacesApiError extends Error {
    status: number;
    placeId?: string;
    /** On a 409 for a trip item that already has a visit: that visit. */
    visitId?: string;
    constructor(message: string, status: number, placeId?: string, visitId?: string) { super(message); this.status = status; this.placeId = placeId; this.visitId = visitId; }
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = localStorage.getItem('wandergrid_session_token');
    const headers: Record<string, string> = init.body ? { 'Content-Type': 'application/json' } : {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const res = await window.fetch(`/api${path}`, { ...init, headers, signal: controller.signal });
        if (res.status === 401) {
            window.dispatchEvent(new CustomEvent('wandergrid-unauthorized'));
            window.dispatchEvent(new CustomEvent('wandergrid:unauthorized'));
        }
        const text = await res.text();
        let body: any = null;
        try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
        if (!res.ok) throw new PlacesApiError(body?.error || `Request failed (${res.status})`, res.status, body?.placeId, body?.visitId);
        return body as T;
    } finally {
        clearTimeout(timer);
    }
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) });

export const places = {
    isLocal: () => !useServer(),

    /** Live places, or the ones named (merged ones included, so an old link still resolves). */
    async list(ids?: string[]): Promise<PlaceRecord[]> {
        if (!useServer()) return (await local()).localPlaces(ids);
        return api(ids?.length ? `/places?ids=${encodeURIComponent(ids.join(','))}` : '/places');
    },
    async get(id: string): Promise<PlaceRecord> {
        if (!useServer()) return (await local()).localPlace(id);
        return api(`/places/${encodeURIComponent(id)}`);
    },
    async near(lat: number, lon: number, r = 300): Promise<NearbyPlace[]> {
        if (!useServer()) return (await local()).localNear(lat, lon, r);
        return api(`/places/near?lat=${lat}&lon=${lon}&r=${r}`);
    },
    /** Which stored places could this be? A preview: nothing is written. */
    async match(candidate: PlaceLike): Promise<PlaceMatch[]> {
        if (!useServer()) return (await local()).localMatch(candidate);
        return (await api<{ matches: PlaceMatch[] }>('/places/match', json('POST', candidate))).matches;
    },
    /** A 409 with `placeId` means one of its provider ids already belongs to that place. */
    async create(place: Omit<PlaceRecord, 'id'> & { id?: string }): Promise<PlaceRecord> {
        if (!useServer()) return (await local()).localCreatePlace(place);
        return api('/places', json('POST', place));
    },
    /** Saves with the version the place was read at: a 409 means someone else changed it. */
    async save(place: PlaceRecord): Promise<PlaceRecord> {
        if (!useServer()) return (await local()).localSavePlace(place);
        return api(`/places/${encodeURIComponent(place.id)}`, json('PUT', place));
    },
    /** Reads heritage designations from Wikidata for these places (WG-30, server only). Returns the places as stored now. */
    async heritage(ids: string[], force = false): Promise<{ read: number; skipped: number; places: PlaceRecord[] }> {
        if (!useServer()) throw new PlacesApiError('Checking heritage needs the server.', 400);
        return api('/places/heritage', json('POST', { ids, ...(force ? { force } : {}) }));
    },
    /** Merges `source` into `target`; undo with `unmerge`. */
    async merge(target: PlaceRecord, source: PlaceRecord): Promise<{ target: PlaceRecord; source: PlaceRecord }> {
        if (!useServer()) return (await local()).localMerge(target.id, source.id, 'merge');
        return api('/places/merge', json('POST', { targetId: target.id, sourceId: source.id, targetVersion: target.version, sourceVersion: source.version }));
    },
    async unmerge(target: PlaceRecord, source: PlaceRecord): Promise<{ target: PlaceRecord; source: PlaceRecord }> {
        if (!useServer()) return (await local()).localMerge(target.id, source.id, 'unmerge');
        return api('/places/unmerge', json('POST', { targetId: target.id, sourceId: source.id, targetVersion: target.version, sourceVersion: source.version }));
    },

    async saved(): Promise<SavedPlaceRecord[]> {
        if (!useServer()) return (await local()).localSaved();
        return api('/saved-places');
    },
    async createSaved(saved: SavedPlaceRecord): Promise<SavedPlaceRecord> {
        if (!useServer()) return (await local()).localSaveSaved(saved, true);
        return api('/saved-places', json('POST', saved));
    },
    async saveSaved(saved: SavedPlaceRecord): Promise<SavedPlaceRecord> {
        if (!useServer()) return (await local()).localSaveSaved(saved, false);
        return api(`/saved-places/${encodeURIComponent(saved.id)}`, json('PUT', saved));
    },
    async deleteSaved(id: string): Promise<void> {
        if (!useServer()) { await (await local()).localDeleteSaved(id); return; }
        await api(`/saved-places/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },

    /* Visits and collections (WG-04): the member's own. */
    async visits(): Promise<VisitRecord[]> {
        if (!useServer()) return (await local()).localVisits();
        return api('/visits');
    },
    /** A 409 with `visitId` means the trip item already has that visit: update it instead. */
    async createVisit(visit: VisitRecord): Promise<VisitRecord> {
        if (!useServer()) return (await local()).localSaveVisit(visit, true);
        return api('/visits', json('POST', visit));
    },
    async saveVisit(visit: VisitRecord): Promise<VisitRecord> {
        if (!useServer()) return (await local()).localSaveVisit(visit, false);
        return api(`/visits/${encodeURIComponent(visit.id)}`, json('PUT', visit));
    },
    async deleteVisit(id: string): Promise<void> {
        if (!useServer()) { await (await local()).localDeleteVisit(id); return; }
        await api(`/visits/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    async collections(): Promise<CollectionRecord[]> {
        if (!useServer()) return (await local()).localCollections();
        return api('/collections');
    },
    async createCollection(collection: CollectionRecord): Promise<CollectionRecord> {
        if (!useServer()) return (await local()).localSaveCollection(collection, true);
        return api('/collections', json('POST', collection));
    },
    async saveCollection(collection: CollectionRecord): Promise<CollectionRecord> {
        if (!useServer()) return (await local()).localSaveCollection(collection, false);
        return api(`/collections/${encodeURIComponent(collection.id)}`, json('PUT', collection));
    },
    async deleteCollection(id: string): Promise<void> {
        if (!useServer()) { await (await local()).localDeleteCollection(id); return; }
        await api(`/collections/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
    /** The collection's places as the server works them out (the app also works them out itself with the same core). */
    async collectionPlaces(id: string): Promise<PlaceRecord[]> {
        if (!useServer()) return (await local()).localCollectionPlaces(id);
        return api(`/collections/${encodeURIComponent(id)}/places`);
    },

    /* Place capture (WG-05). */
    /**
     * Expands a short map link (maps.app.goo.gl, goo.gl/maps, maps.apple) on the server and reads the URL it leads to.
     * Only the server can open other sites; in dev local mode this fails with a message saying so.
     */
    async resolveLink(url: string): Promise<{ url: string; link: LinkRead | CaptureError }> {
        if (!useServer()) throw new PlacesApiError('Short links can only be opened with the server running. Open the link and copy the full address instead.', 501);
        return api('/places/resolve-link', json('POST', { url }));
    },
};

const uuid = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`);
export const newPlaceId = () => `place-${uuid()}`;
export const newSavedPlaceId = () => `saved-${uuid()}`;
export const newVisitId = () => `visit-${uuid()}`;
export const newCollectionId = () => `collection-${uuid()}`;
