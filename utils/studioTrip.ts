// Trip Studio phase 3 (docs/TRIP_STUDIO.md section 10): a plan becomes an ordinary trip through the itinerary
// interchange (docs/TRIP_INTERCHANGE.md), so the import sheet's preview, merge, conflicts and undo do the work and a
// second "Make a trip" updates the same trip (matched by trip.external_id) instead of making another.
import type { Plan, PlanDay, PlanItem } from '../backend_files/tripStudio/planCore.mjs';
import { hoursText } from '../backend_files/tripStudio/planCore.mjs';
import { INTERCHANGE_FORMAT, INTERCHANGE_VERSION, type InterchangeInput } from './tripInterchangeSchema';
import type { Trip } from '../types';

type OkPlan = Extract<Plan, { ok: true }>;

/** The trip's external id for a draft: stable, so re-making the trip updates it. */
export const studioExternalId = (draftId: string) => `trip-studio-${draftId}`.replace(/[\s/\\?#]+/g, '-').slice(0, 200);
/** The draft id a trip was made from, or null. */
export const studioDraftIdOf = (externalId: string | undefined | null) => (externalId && externalId.startsWith('trip-studio-') ? externalId.slice('trip-studio-'.length) : null);

const safeId = (s: string) => s.replace(/[\s/\\?#]+/g, '-').slice(0, 200) || 'x';
const hoursLabel = hoursText;
const BASIS = { own: 'your time', routed: 'routed estimate', estimate: 'straight-line estimate', unknown: 'assumed' } as const;

const activityOf = (item: PlanItem, order: number) => ({
    id: safeId(item.placeId),
    title: item.name,
    order,
    // Must do is part of the plan; a saved place is a recommendation.
    priority: item.state === 'must' ? 'planned' : 'recommended',
    booking_status: 'unbooked',
    time_status: 'unscheduled',
    notes: [
        `About ${hoursLabel(item.hours)} (WanderGrid estimate).`,
        item.booking && item.booking.startsWith('required') ? 'Needs booking.' : null,
        ...item.why.filter(w => w !== 'Must do' && w !== 'Saved'),
    ].filter(Boolean).join(' '),
});

const dayTitle = (day: PlanDay, baseName: string) => (day.dayTrip ? `Day trip to ${day.dayTrip.name}` : baseName);

/**
 * The interchange file for a plan. Nothing is booked: stays are unbooked with no hotel, legs are proposed with no time,
 * places are unscheduled activities in visit order. Sources and estimates are written into the notes.
 */
export const planToInterchange = (
    draft: { id: string; name: string },
    plan: OkPlan,
    pack: { title?: string; id: string; version?: string | null },
    now: string,
): InterchangeInput => {
    const nameOf = new Map(plan.stays.map(s => [s.destinationId, s.name]));
    const travelMode = plan.travel === 'road' ? 'Personal Car' : 'Train';
    return {
        $comment: 'Made by WanderGrid Trip Studio from a plan. Durations and travel times are estimates; nothing is booked.',
        schema_version: INTERCHANGE_VERSION,
        format: INTERCHANGE_FORMAT,
        exported_at: now,
        trip: {
            external_id: studioExternalId(draft.id),
            name: draft.name.trim() || 'Trip Studio plan',
            start_date: plan.dates.start,
            end_date: plan.dates.end,
            status: 'planning',
            notes: [`Planned in Trip Studio from the ${pack.title || pack.id} pack${pack.version ? ` (version ${pack.version})` : ''}, at a ${plan.pace} pace. Visit times and travel times are estimates; check opening hours before you go.`],
        },
        destinations: plan.stays.map(s => ({
            id: safeId(s.destinationId),
            name: s.name,
            country_code: s.countryCode || undefined,
            arrival_date: s.from,
            departure_date: s.to,
        })),
        days: plan.days.map((d, i) => ({
            id: `${safeId(draft.id)}-day-${i + 1}`,
            date: d.date,
            day_number: i + 1,
            destination_id: safeId(d.base),
            title: dayTitle(d, nameOf.get(d.base) || d.base),
            schedule_status: 'tentative',
            activities: d.items.map((it, k) => activityOf(it, k + 1)),
            notes: d.notes,
        })),
        accommodation_stays: plan.stays.filter(s => s.nights > 0).map(s => ({
            id: `${safeId(draft.id)}-stay-${safeId(s.destinationId)}`,
            destination_id: safeId(s.destinationId),
            check_in: s.from,
            check_out: s.to,
            nights: s.nights,
            status: 'unbooked',
            notes: s.reason,
        })),
        transport: [
            ...plan.transfers.map(t => ({
                id: `${safeId(draft.id)}-leg-${safeId(t.from)}-${safeId(t.to)}`,
                date: t.date,
                mode: travelMode,
                origin: nameOf.get(t.from) || t.from,
                destination: nameOf.get(t.to) || t.to,
                status: 'proposed',
                notes: `About ${hoursLabel(t.hours)} (${BASIS[t.basis] || 'estimate'}). ${t.basis === 'own' ? '' : t.note}`.trim(),
            })),
            ...plan.days.filter(d => d.dayTrip).map(d => ({
                id: `${safeId(draft.id)}-daytrip-${safeId(d.dayTrip!.destinationId)}`,
                date: d.date,
                mode: travelMode,
                origin: nameOf.get(d.base) || d.base,
                destination: `${d.dayTrip!.name} / ${nameOf.get(d.base) || d.base}`,
                status: 'proposed',
                notes: `About ${hoursLabel(d.dayTrip!.hours / 2)} each way (${BASIS[d.dayTrip!.basis] || 'estimate'}).`,
            })),
        ],
        day_trips: plan.days.filter(d => d.dayTrip).map(d => ({
            id: `${safeId(draft.id)}-trip-${safeId(d.dayTrip!.destinationId)}`,
            date: d.date,
            origin: nameOf.get(d.base) || d.base,
            destination: d.dayTrip!.name,
            estimated_total_hours: `${Math.round((d.dayTrip!.hours + d.used) * 4) / 4}`,
            priority: 'planned',
        })),
        hidden_gems: plan.days.flatMap(d => d.items.filter(it => it.priority === 'hidden-gem').map(it => ({
            id: `${safeId(draft.id)}-gem-${safeId(it.placeId)}`,
            name: it.name,
            destination_id: safeId(d.base),
            date: d.date,
        }))),
    };
};

/** A named point from the pack (Wikidata coordinates), handed to the import so the trip needs no geocoding for it. */
export interface KnownPlace { name: string; lat: number; lng: number }

/** The plan's sourced points: its stays, day-trip towns and placed places, first one per name. */
export const planPlaces = (plan: OkPlan): KnownPlace[] => {
    const out = new Map<string, KnownPlace>();
    const add = (name: string, lat: number | null, lon: number | null) => {
        if (lat === null || lon === null || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
        const k = name.trim().toLowerCase();
        if (k && !out.has(k)) out.set(k, { name: name.trim(), lat, lng: lon });
    };
    for (const s of plan.stays) { add(s.name, s.lat, s.lon); for (const t of s.dayTrips) add(t.name, t.lat, t.lon); }
    for (const d of plan.days) for (const it of d.items) add(it.name, it.lat, it.lon);
    return [...out.values()];
};

/**
 * Fills coordinates the trip does not have yet from known places, matched by exact name (case-insensitive): the trip's
 * own point (its first stop), stops, the ends of ground legs and activities. Coordinates already on the trip are kept,
 * and the interchange file itself still never carries any (docs/TRIP_INTERCHANGE.md).
 */
export const withKnownPlaces = <T extends Trip>(trip: T, places: KnownPlace[]): T => {
    if (!places.length) return trip;
    const at = new Map(places.map(p => [p.name.trim().toLowerCase(), p]));
    const find = (name?: string | null) => (name ? at.get(name.trim().toLowerCase()) : undefined);
    const has = (c?: { lat?: number; lng?: number } | null) => Boolean(c && Number.isFinite(c.lat) && Number.isFinite(c.lng));
    const locations = (trip.locations || []).map(l => {
        const p = has(l.coordinates) ? undefined : find(l.name);
        return p ? { ...l, coordinates: { lat: p.lat, lng: p.lng } } : l;
    });
    const transports = (trip.transports || []).map(t => {
        if (t.mode === 'Flight') return t;
        let u = t;
        const o = t.originLat == null || t.originLng == null ? find(t.origin) : undefined;
        if (o) u = { ...u, originLat: o.lat, originLng: o.lng, originGeoKey: t.origin };
        const d = t.destLat == null || t.destLng == null ? find(t.destination) : undefined;
        if (d) u = { ...u, destLat: d.lat, destLng: d.lng, destGeoKey: t.destination };
        return u;
    });
    const activities = (trip.activities || []).map(a => {
        const p = has(a.coordinates) ? undefined : find(a.title);
        return p ? { ...a, coordinates: { lat: p.lat, lng: p.lng } } : a;
    });
    const first = locations.find(l => has(l.coordinates))?.coordinates;
    return {
        ...trip,
        ...(trip.locations ? { locations } : {}),
        ...(trip.transports ? { transports } : {}),
        ...(trip.activities ? { activities } : {}),
        ...(!has(trip.coordinates) && first ? { coordinates: { lat: first.lat, lng: first.lng } } : {}),
    };
};
