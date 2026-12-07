// Places in dev local mode (VITE_LOCAL_MODE=true): kept in localStorage and answered with the same shapes and the same
// core functions as the server (backend_files/places/routes.js). Production builds never load this file.
import {
    findMatches, mergePlaces, placeProblem, refKey, resolvePlace, savedPlaceProblem, unmergePlaces,
} from '../backend_files/places/placeCore.mjs';
import type { PlaceLike, PlaceRecord, SavedPlaceRecord } from '../backend_files/places/placeCore.mjs';
import { haversineM } from '../backend_files/geo/geoCore.mjs';

const PLACES_KEY = 'wandergrid_places';
const SAVED_KEY = 'wandergrid_saved_places';
const LOCAL_USER = 'local-user';

const fail = (message: string, status: number, placeId?: string) => Object.assign(new Error(message), { status, placeId });
const read = <T,>(key: string): T[] => {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T[] : []; } catch { return []; }
};
const write = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const stamp = <T extends { version?: number }>(rec: T, prev?: { version?: number } | null): T => ({ ...rec, version: (prev?.version || 0) + 1, updatedAt: new Date().toISOString() });
const newId = (prefix: string) => `${prefix}-${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2, 14)}`;

/** The provider ids held by live places other than `except`, as provider:id → place id. */
const refOwners = (list: PlaceRecord[], except: string) => {
    const owners = new Map<string, string>();
    for (const p of list) if (!p.mergedInto && p.id !== except) for (const r of p.refs || []) { const k = refKey(r); if (k) owners.set(k, p.id); }
    return owners;
};
const checkRefs = (list: PlaceRecord[], place: PlaceRecord) => {
    const owners = refOwners(list, place.id);
    for (const r of place.refs || []) {
        const owner = owners.get(refKey(r) || '');
        if (owner) throw fail(`${refKey(r)} already belongs to another place`, 409, owner);
    }
};

export async function localPlaces(ids?: string[]): Promise<PlaceRecord[]> {
    const all = read<PlaceRecord>(PLACES_KEY);
    return ids?.length ? all.filter(p => ids.includes(p.id)) : all.filter(p => !p.mergedInto).sort((a, b) => a.id.localeCompare(b.id));
}

export async function localPlace(id: string): Promise<PlaceRecord> {
    const p = read<PlaceRecord>(PLACES_KEY).find(x => x.id === id);
    if (!p) throw fail('Place not found', 404);
    return p;
}

export async function localNear(lat: number, lon: number, r: number) {
    return read<PlaceRecord>(PLACES_KEY)
        .filter(p => !p.mergedInto)
        .map(place => ({ place, distanceM: Math.round(haversineM(lat, lon, place.lat, place.lon) * 10) / 10 }))
        .filter(m => m.distanceM <= r)
        .sort((a, b) => a.distanceM - b.distanceM || a.place.id.localeCompare(b.place.id))
        .slice(0, 200);
}

export async function localMatch(candidate: PlaceLike) {
    const all = read<PlaceRecord>(PLACES_KEY);
    const byId = new Map(all.map(p => [p.id, p]));
    const live = all.map(p => (p.mergedInto ? resolvePlace(p.id, byId) : p)).filter((p): p is PlaceRecord => !!p);
    return findMatches(candidate, [...new Map(live.map(p => [p.id, p])).values()], { limit: 10 });
}

export async function localCreatePlace(input: Omit<PlaceRecord, 'id'> & { id?: string }): Promise<PlaceRecord> {
    const { mergedInto: _m, merged: _g, createdBy: _c, version: _v, ...fields } = input;
    const incoming = { ...fields, id: input.id || newId('place') } as PlaceRecord;
    const problem = placeProblem(incoming);
    if (problem) throw fail(`Invalid place: ${problem}`, 400);
    const list = read<PlaceRecord>(PLACES_KEY);
    if (list.some(p => p.id === incoming.id)) throw fail(`A place with id ${incoming.id} already exists`, 409);
    checkRefs(list, incoming);
    const saved = stamp({ ...incoming, createdBy: LOCAL_USER, createdAt: new Date().toISOString() }, null);
    write(PLACES_KEY, [...list, saved]);
    return saved;
}

export async function localSavePlace(place: PlaceRecord): Promise<PlaceRecord> {
    const list = read<PlaceRecord>(PLACES_KEY);
    const existing = list.find(p => p.id === place.id);
    if (!existing) throw fail('Place not found', 404);
    if (existing.mergedInto) throw fail('This place was merged into another; change that one instead', 409);
    if (place.version !== undefined && place.version !== existing.version) throw fail('This place changed in another tab', 409);
    const next: PlaceRecord = { ...place, createdBy: existing.createdBy, merged: existing.merged };
    delete next.mergedInto;
    if (!next.merged) delete next.merged;
    const problem = placeProblem(next);
    if (problem) throw fail(`Invalid place: ${problem}`, 400);
    checkRefs(list, next);
    const saved = stamp(next, existing);
    write(PLACES_KEY, list.map(p => (p.id === saved.id ? saved : p)));
    return saved;
}

export async function localMerge(targetId: string, sourceId: string, direction: 'merge' | 'unmerge') {
    const list = read<PlaceRecord>(PLACES_KEY);
    const target = list.find(p => p.id === targetId), source = list.find(p => p.id === sourceId);
    if (!target || !source) throw fail('Place not found', 404);
    let next: { target: PlaceRecord; source: PlaceRecord };
    try {
        next = direction === 'merge' ? mergePlaces(target, source) : unmergePlaces(target, source);
    } catch (e) {
        throw fail((e as Error).message, 409);
    }
    const t = stamp(next.target, target), s = stamp(next.source, source);
    if (direction === 'unmerge') checkRefs(list.map(p => (p.id === t.id ? t : p.id === s.id ? { ...s, refs: [] } : p)), s);
    write(PLACES_KEY, list.map(p => (p.id === t.id ? t : p.id === s.id ? s : p)));
    return { target: t, source: s };
}

export async function localSaved(): Promise<SavedPlaceRecord[]> {
    return read<SavedPlaceRecord>(SAVED_KEY);
}

export async function localSaveSaved(saved: SavedPlaceRecord, create: boolean): Promise<SavedPlaceRecord> {
    const problem = savedPlaceProblem(saved);
    if (problem) throw fail(`Invalid saved place: ${problem}`, 400);
    const list = read<SavedPlaceRecord>(SAVED_KEY);
    const existing = list.find(s => s.id === saved.id);
    if (create && existing) throw fail('A saved place with this id exists', 409);
    if (!create && !existing) throw fail('Saved place not found', 404);
    if (!create && existing && saved.version !== undefined && existing.version !== saved.version) throw fail('This saved place changed in another tab', 409);
    const next = stamp({ ...saved, ownerId: LOCAL_USER }, existing);
    write(SAVED_KEY, existing ? list.map(s => (s.id === next.id ? next : s)) : [...list, next]);
    return next;
}

export async function localDeleteSaved(id: string) {
    write(SAVED_KEY, read<SavedPlaceRecord>(SAVED_KEY).filter(s => s.id !== id));
}
