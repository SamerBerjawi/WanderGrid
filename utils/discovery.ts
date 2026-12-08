// Discover nearby (WG-06): saving a result into the places library and the member's places. A result the library
// already holds is kept as it is; otherwise the matcher (WG-03) is asked first, so a place under another name close
// by is reused rather than doubled; only then is a new place made, with its ids and provenance (resultToPlace).
import { resultToPlace, type DetourProfile, type DiscoveryResult } from '../backend_files/discovery/discoveryCore.mjs';
import { haversineM } from '../backend_files/geo/geoCore.mjs';
import type { Activity, Trip } from '../types';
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

export const STATUS_WORD: Record<string, string> = { ok: 'answered', skipped: 'not asked', quota: 'reached its daily limit', timeout: 'took too long', error: 'did not answer', resting: 'failed a moment ago; it is asked again in two minutes' };

export const RADII = [500, 1000, 2000, 5000] as const;
export const radiusLabel = (m: number) => (m < 1000 ? `${m} m` : `${m / 1000} km`);

/* ------------------------------------------------------------ WG-07: map views, routes, detours, adding to a trip ------------------------------------------------------------ */

/** Route buffers offered in the sheet (metres). */
export const BUFFERS = [500, 2000, 5000, 10000] as const;
export const PROFILE_WORD: Record<DetourProfile, string> = { car: 'by car', bike: 'by bike', foot: 'on foot' };

/** A map view ([[west, south], [east, north]], longitudes may run past ±180) as a box for the server, or null when it covers the world. */
export function viewToBox(bounds: [[number, number], [number, number]]): { s: number; n: number; w: number; e: number } | null {
    const [[w0, s0], [e0, n0]] = bounds;
    if (e0 - w0 >= 360) return null;
    const wrap = (x: number) => (x >= -180 && x <= 180 ? x : ((((x + 180) % 360) + 360) % 360) - 180);
    const w = wrap(w0), e = wrap(e0);
    return { s: Math.max(-90, s0), n: Math.min(90, n0), w: w === 180 ? -180 : w, e: e === -180 ? 180 : e };
}

const minutes = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);
const km = (k: number) => (k < 10 ? `${k.toFixed(1)} km` : `${Math.round(k)} km`);

/** "+14 min, +11 km by car (routed)" or the honest reason there is none. Null when no detour was asked. */
export function detourText(r: Pick<DiscoveryResult, 'detour'>, profile: DetourProfile | null): string | null {
    const d = r.detour;
    if (!d || !profile) return null;
    if (d.status === 'ok') {
        if (d.extraMin === 0 && d.extraKm < 0.5) return `No real detour ${PROFILE_WORD[profile]} (routed)`;
        return `Detour +${minutes(d.extraMin)}, +${km(d.extraKm)} ${PROFILE_WORD[profile]} (routed${d.approximate ? ', approximate' : ''})`;
    }
    if (d.status === 'pending') return 'Working out the detour…';
    if (d.status === 'skipped') return null;
    if (d.status === 'none') return 'No road detour found: straight-line distance only';
    return 'Detour not available right now: straight-line distance only';
}

/** "15 min on foot, 1.2 km (routed)" for point areas, or null. */
export function routedText(r: Pick<DiscoveryResult, 'routed'>, profile: DetourProfile | null): string | null {
    const d = r.routed;
    if (!d || !profile) return null;
    if (d.status === 'ok') return `${minutes(d.min)} ${PROFILE_WORD[profile]}, ${km(d.km)} (routed)`;
    if (d.status === 'pending') return 'Working out the way there…';
    if (d.status === 'none') return 'No way there found: straight-line distance only';
    if (d.status === 'error') return 'Route not available right now: straight-line distance only';
    return null;
}

/** The trip's days (YYYY-MM-DD), start to end; at most 60. */
export function tripDays(trip: Pick<Trip, 'startDate' | 'endDate'>): string[] {
    if (!trip.startDate) return [];
    const out: string[] = [];
    const end = trip.endDate && trip.endDate >= trip.startDate ? trip.endDate : trip.startDate;
    for (let d = new Date(`${trip.startDate}T12:00:00Z`); out.length < 60; d = new Date(d.getTime() + 86400000)) {
        const iso = d.toISOString().slice(0, 10);
        if (iso > end) break;
        out.push(iso);
    }
    return out;
}

/**
 * Adds a discovered place to a trip day as a candidate activity linked to the library place (WG-03 placeId), so the
 * trip, its Canvas and the place's "planned" state all see the same record. A place already on the trip (same
 * placeId, or same name within 500 m) is not added twice.
 */
export function addResultToTrip(trip: Trip, r: Pick<DiscoveryResult, 'name' | 'lat' | 'lon' | 'facts'>, placeId: string, date: string, makeId = () => `act-disc-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`): { trip: Trip; duplicate: boolean } {
    const acts = trip.activities || [];
    const name = r.name.trim().toLowerCase();
    const duplicate = acts.some(a => a.placeId === placeId
        || (a.title.trim().toLowerCase() === name && (!a.coordinates || haversineM(a.coordinates.lat, a.coordinates.lng, r.lat, r.lon) < 500)));
    if (duplicate) return { trip, duplicate: true };
    const activity: Activity = {
        id: makeId(), placeId, date, time: '', title: r.name, type: 'sightseeing',
        coordinates: { lat: r.lat, lng: r.lon },
        ...(r.facts.summary ? { description: r.facts.summary } : {}),
        plan: { priority: 'recommended', bookingStatus: 'candidate' },
    };
    return { trip: { ...trip, activities: [...acts, activity] }, duplicate: false };
}
