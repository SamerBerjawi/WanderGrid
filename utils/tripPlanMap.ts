// Map-first planning (WG-08, decision D-23): the trip's own records seen as places on a map, one day at a time. Pure:
// no new itinerary model, only views of `trip.activities`, `accommodations` and `transports`, and the two changes the
// map makes (an activity pinned on the map, a saved place put on a day), which are ordinary trip activities.
import type { Activity, Trip } from '../types';
import { haversineM } from '../backend_files/geo/geoCore.mjs';
import { buildDays } from './tripItinerary';
import { bookingStatusOf, isProposed } from './tripPlan';

export type PlanMapKind = 'activity' | 'stay' | 'transport';
/** `all`, `ideas` (activities with no day in the trip), or a day (YYYY-MM-DD). */
export type PlanMapDay = 'all' | 'ideas' | string;

export interface PlanMapItem {
    /** The record's own id (a leg or stay appears once per day it touches, with the same id). */
    id: string;
    kind: PlanMapKind;
    title: string;
    /** The day it is listed on ('' for ideas). */
    date: string;
    time: string;
    /** Where it is; null when the record has no position yet. A leg's position is its start; `to` its end. */
    lat: number | null;
    lon: number | null;
    to?: { lat: number; lon: number } | null;
    /** Booked or paid: the map never moves it (WG-10 decides how booked items change). */
    locked: boolean;
    /** A plan nobody has booked yet (candidate / unbooked). */
    proposed: boolean;
    /** 1-based position among the located items of its day, for the numbered pins. */
    order: number | null;
    /** What the row says under the title ("Check-in", "Depart 09:10", "2 h 10 min · 180 km"). */
    detail: string;
    placeId?: string;
}

export interface PlanMapDayTab { id: PlanMapDay; label: string; date?: string; number?: number; count: number }

const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const lockedOf = (item: Parameters<typeof bookingStatusOf>[0]) => { const s = bookingStatusOf(item); return s === 'booked' || s === 'paid'; };
const minutes = (m: number) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);

/** Activities that have no day inside the trip: ideas waiting for a day. */
export const isIdea = (a: Activity, days: Set<string>) => !a.date || !days.has(a.date.slice(0, 10));

/** The trip's days for the day chips: All, each trip day, and Ideas when there are any. */
export function planMapDays(trip: Trip): PlanMapDayTab[] {
    const days = buildDays(trip).filter(d => d.number > 0);
    const set = new Set(days.map(d => d.date));
    const ideas = (trip.activities || []).filter(a => isIdea(a, set)).length;
    return [
        { id: 'all', label: 'All days', count: (trip.activities || []).length + (trip.accommodations || []).length + (trip.transports || []).length },
        ...days.map(d => ({ id: d.date, label: `Day ${d.number}`, date: d.date, number: d.number, count: d.items.length })),
        ...(ideas ? [{ id: 'ideas' as const, label: 'Ideas', count: ideas }] : []),
    ];
}

/** The items of one day (or all, or the ideas), in the day's order, numbered where they have a position. */
export function planMapItems(trip: Trip, day: PlanMapDay): PlanMapItem[] {
    const tripDays = buildDays(trip).filter(d => d.number > 0);
    const set = new Set(tripDays.map(d => d.date));
    const out: PlanMapItem[] = [];
    const activity = (a: Activity, date: string): PlanMapItem => ({
        id: a.id, kind: 'activity', title: a.title, date, time: a.time || '',
        lat: a.coordinates && num(a.coordinates.lat) ? a.coordinates.lat : null, lon: a.coordinates && num(a.coordinates.lng) ? a.coordinates.lng : null,
        locked: lockedOf(a), proposed: isProposed(a), order: null, detail: a.time ? a.time : 'No time yet', placeId: a.placeId,
    });
    if (day === 'ideas') {
        for (const a of trip.activities || []) if (isIdea(a, set)) out.push(activity(a, ''));
        return number(out);
    }
    const wanted = day === 'all' ? tripDays : tripDays.filter(d => d.date === day);
    for (const d of wanted) {
        const start = out.length;
        for (const it of d.items) {
            if (it.kind === 'activity') out.push(activity(it.item, d.date));
            else if (it.kind === 'stay') {
                const s = it.item;
                if (day === 'all' && it.part === 'out') continue; // once per stay on the overview
                out.push({
                    id: s.id, kind: 'stay', title: s.name, date: d.date, time: it.time,
                    lat: s.coordinates && num(s.coordinates.lat) ? s.coordinates.lat : null, lon: s.coordinates && num(s.coordinates.lng) ? s.coordinates.lng : null,
                    locked: lockedOf(s), proposed: isProposed(s), order: null, detail: it.part === 'in' ? 'Check-in' : 'Check-out', placeId: s.placeId,
                });
            } else {
                const t = it.item;
                if (day === 'all' && it.part === 'arrive') continue;
                const from = num(t.originLat) && num(t.originLng) ? { lat: t.originLat, lon: t.originLng } : null;
                const to = num(t.destLat) && num(t.destLng) ? { lat: t.destLat, lon: t.destLng } : null;
                const at = it.part === 'depart' ? from : to;
                const est = [num(t.duration) && t.duration > 0 ? minutes(Math.round(t.duration)) : null, num(t.distance) && t.distance > 0 ? `${Math.round(t.distance)} km` : null].filter(Boolean).join(' · ');
                out.push({
                    id: t.id, kind: 'transport', title: `${t.origin} to ${t.destination}`, date: d.date, time: it.time,
                    lat: at ? at.lat : null, lon: at ? at.lon : null, to: it.part === 'depart' ? to : null,
                    locked: lockedOf(t), proposed: isProposed(t), order: null,
                    detail: `${it.part === 'depart' ? 'Depart' : 'Arrive'}${it.time ? ` ${it.time}` : ''}${est ? ` · ${est}` : ''}`,
                });
            }
        }
        number(out, start);
    }
    return out;
}

function number(list: PlanMapItem[], start = 0): PlanMapItem[] {
    let n = 0;
    for (let i = start; i < list.length; i++) if (list[i].lat !== null) list[i].order = ++n;
    return list;
}

/** The day's path in order ([lon, lat]), from located items; a leg contributes its start and its end. */
export function dayPath(items: PlanMapItem[]): Array<[number, number]> {
    const pts: Array<[number, number]> = [];
    for (const it of items) {
        if (it.lat === null || it.lon === null) continue;
        pts.push([it.lon, it.lat]);
        if (it.to) pts.push([it.to.lon, it.to.lat]);
    }
    return pts.filter((p, i) => i === 0 || p[0] !== pts[i - 1][0] || p[1] !== pts[i - 1][1]);
}

/** A place pinned on the map, as a new idea activity on a day ('' = no day yet). */
export function pinnedActivity(input: { name: string; lat: number; lon: number; date: string }, makeId = () => `act-map-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`): Activity {
    return {
        id: makeId(), date: input.date, time: '', title: input.name.trim().slice(0, 200), type: 'sightseeing',
        coordinates: { lat: input.lat, lng: input.lon }, plan: { priority: 'recommended', bookingStatus: 'candidate' },
    };
}

/** Moves an activity to a day; refused for booked ones. Returns null when nothing changes. */
export function moveActivityTo(trip: Trip, id: string, date: string): Activity[] | null {
    const list = trip.activities || [];
    const a = list.find(x => x.id === id);
    if (!a || a.date === date || lockedOf(a)) return null;
    return list.map(x => (x.id === id ? { ...x, date } : x));
}

/** Where the trip is: every located record (for "saved places near this trip"). */
export function tripPoints(trip: Trip): Array<{ lat: number; lon: number }> {
    const out: Array<{ lat: number; lon: number }> = [];
    for (const a of trip.activities || []) if (a.coordinates && num(a.coordinates.lat) && num(a.coordinates.lng)) out.push({ lat: a.coordinates.lat, lon: a.coordinates.lng });
    for (const s of trip.accommodations || []) if (s.coordinates && num(s.coordinates.lat) && num(s.coordinates.lng)) out.push({ lat: s.coordinates.lat, lon: s.coordinates.lng });
    for (const l of trip.locations || []) if (l.coordinates && num(l.coordinates.lat) && num(l.coordinates.lng)) out.push({ lat: l.coordinates.lat, lon: l.coordinates.lng });
    for (const t of trip.transports || []) {
        if (num(t.originLat) && num(t.originLng)) out.push({ lat: t.originLat, lon: t.originLng });
        if (num(t.destLat) && num(t.destLng)) out.push({ lat: t.destLat, lon: t.destLng });
    }
    return out;
}

/**
 * The member's saved places within `km` of anywhere on the trip and not on it yet, nearest first, with the distance
 * to the closest trip point.
 */
export function savedPlacesNear<P extends { id: string; name: string; lat: number; lon: number }>(places: P[], trip: Trip, km = 50): Array<{ place: P; distanceM: number }> {
    const pts = tripPoints(trip);
    if (!pts.length) return [];
    const onTrip = new Set([...(trip.activities || []), ...(trip.accommodations || []), ...(trip.locations || [])].map(x => x.placeId).filter(Boolean));
    const out: Array<{ place: P; distanceM: number }> = [];
    for (const p of places) {
        if (onTrip.has(p.id) || !num(p.lat) || !num(p.lon)) continue;
        let best = Infinity;
        for (const q of pts) best = Math.min(best, haversineM(p.lat, p.lon, q.lat, q.lon));
        if (best <= km * 1000) out.push({ place: p, distanceM: Math.round(best) });
    }
    return out.sort((a, b) => a.distanceM - b.distanceM || a.place.name.localeCompare(b.place.name));
}
