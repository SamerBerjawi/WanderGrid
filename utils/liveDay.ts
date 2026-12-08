// Live trip mode (WG-14, D-28): what "today" means on a trip, the state of each of the day's items, the member's
// tickets and the transfers ahead. Pure: the page passes the trip, the member's visits and the clock.
// Nothing here writes; a visit is recorded only when the member answers (WG-04 visits).
import { parseDateTime } from '@internationalized/date';
import type { Accommodation, Activity, Transport, Trip } from '../types';
import type { DayItem, TripDay } from './tripItinerary';
import { fixedReason, type FixedReason } from './tripShift';
import { isProposed } from './tripPlan';
import { tripItemKey, type VisitRecord, type VisitItemKind } from '../backend_files/places/visitCore.mjs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const TIME = /^\d{2}:\d{2}$/;

/** The date at `now` in a time zone, YYYY-MM-DD; null for an unknown zone. */
export const dateIn = (zone: string, now: Date): string | null => {
    try {
        const parts = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(now);
        const get = (t: string) => parts.find(p => p.type === t)?.value;
        return `${get('year')}-${get('month')}-${get('day')}`;
    } catch { return null; }
};

const deviceDate = (now: Date) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
};

/** The trip's time zone on a date: the stay over that night, else the stop covering it, else none known. */
export const tripZoneOn = (trip: Trip, date: string): string | null => {
    const stay = (trip.accommodations || []).find(s => !isProposed(s) && s.coordinates?.tz && s.checkInDate <= date && date < s.checkOutDate)
        ?? (trip.accommodations || []).find(s => !isProposed(s) && s.coordinates?.tz && s.checkOutDate === date);
    if (stay?.coordinates?.tz) return stay.coordinates.tz;
    const stop = (trip.locations || []).find(l => l.coordinates?.tz && l.startDate <= date && date <= (l.endDate || l.startDate));
    return stop?.coordinates?.tz ?? null;
};

/**
 * "Today" on the trip: the date where the traveller is, by the trip's zone for the device's date (checked once more
 * for the date it gives, so a late-evening flight across the date line settles), else the device's date.
 */
export const tripToday = (trip: Trip, now: Date): { date: string; zone: string | null } => {
    let date = deviceDate(now);
    let zone: string | null = null;
    for (let i = 0; i < 2; i++) {
        const z = tripZoneOn(trip, date);
        if (!z) break;
        const d = dateIn(z, now);
        if (!d) break;
        zone = z;
        if (d === date) break;
        date = d;
    }
    return { date, zone };
};

/** Does the member travel on this item? Absent lists mean everyone on the trip. */
export const takesPart = (entry: DayItem, memberId: string | null | undefined): boolean => {
    if (!memberId) return true;
    const list = entry.kind === 'transport' ? entry.item.passengers : entry.item.participants;
    return !Array.isArray(list) || !list.length || list.includes(memberId);
};

/** The member's trips under way: today (trip-local) falls within the trip's dates. */
export const tripsUnderWay = (trips: Trip[], now: Date, mine: (t: Trip) => boolean): Array<{ trip: Trip; date: string; day: number }> =>
    trips.filter(t => mine(t) && t.status !== 'Cancelled' && DATE.test(t.startDate || '') && DATE.test(t.endDate || t.startDate || ''))
        .map(trip => ({ trip, date: tripToday(trip, now).date }))
        .filter(({ trip, date }) => trip.startDate <= date && date <= (trip.endDate || trip.startDate))
        .map(x => ({ ...x, day: Math.round((Date.parse(`${x.date}T00:00:00Z`) - Date.parse(`${x.trip.startDate}T00:00:00Z`)) / 86_400_000) + 1 }))
        .sort((a, b) => a.trip.startDate.localeCompare(b.trip.startDate));

/** The instant of an item on a day, in its own zone where known (airport, stay, stop), else the device's. */
export const itemInstant = (entry: DayItem, date: string, trip: Trip, airportZone: (code: string) => string | undefined = () => undefined): number | null => {
    const time = (entry.time || '').slice(0, 5);
    if (!TIME.test(time) || entry.item.plan?.timeStatus === 'unscheduled') return null;
    let zone: string | undefined | null;
    if (entry.kind === 'transport') {
        const place = entry.part === 'depart' ? entry.item.origin : entry.item.destination;
        zone = entry.item.mode === 'Flight' ? airportZone(place) : trip.locations?.find(l => l.name === place)?.coordinates?.tz;
    } else zone = entry.item.coordinates?.tz;
    zone = zone || tripZoneOn(trip, date);
    const value = `${date}T${time}:00`;
    if (zone) { try { return parseDateTime(value).toDate(zone).getTime(); } catch { /* device clock below */ } }
    const t = new Date(value).getTime();
    return Number.isFinite(t) ? t : null;
};

export type LiveState = 'cancelled' | 'done' | 'skipped' | 'unconfirmed' | 'upcoming' | 'untimed';

export interface LiveItem {
    entry: DayItem;
    state: LiveState;
    /** Why the item is fixed (booked, locked, a set time…), or undefined when it is flexible. */
    fixed?: string;
    /** Unbooked or a candidate: a plan, not a commitment. */
    proposed: boolean;
    /** The member's answer for this item, if any. */
    visit?: VisitRecord;
    /** Answerable: linked to a place (visits belong to places) and an activity or a stay. */
    answer?: { placeId: string; itemId: string; kind: VisitItemKind; name: string };
    at: number | null;
}

/** Why an item is fixed, short, for a badge. */
export const FIXED_LABEL: Record<FixedReason, string> = {
    locked: 'Locked', booked: 'Booked', reference: 'Booking reference', number: 'Service number', time: 'Set time', approved: 'Approved',
};

const cancelledLeg = (t: Transport) => t.bookingStatus === 'cancelled' || t.bookingStatus === 'refunded' || t.operationalStatus === 'cancelled';

/**
 * The day's items for the member with their live state. Items are never confirmed by the clock: a past item without
 * an answer is "unconfirmed" until the member says they went or skipped it. A cancelled leg stays cancelled.
 */
export const liveItems = (trip: Trip, days: TripDay[], date: string, visits: VisitRecord[], memberId: string | null | undefined, now: Date,
    airportZone?: (code: string) => string | undefined): LiveItem[] => {
    const byItem = new Map<string, VisitRecord>();
    for (const v of visits) { const k = tripItemKey(v); if (k) byItem.set(k, v); }
    const items = days.find(d => d.date === date)?.items ?? [];
    return items.filter(e => takesPart(e, memberId)).map(entry => {
        const at = itemInstant(entry, date, trip, airportZone);
        const kind = entry.kind === 'transport' ? 'leg' : entry.kind;
        const reason = fixedReason(kind, entry.item as never);
        const visit = entry.kind === 'transport' ? undefined : byItem.get(`${trip.id}/${entry.item.id}`);
        const placeId = entry.kind === 'transport' ? undefined : (entry.item as Activity | Accommodation).placeId;
        const answer = placeId && entry.kind !== 'transport'
            ? { placeId, itemId: entry.item.id, kind: entry.kind as VisitItemKind, name: entry.kind === 'stay' ? entry.item.name : (entry.item.title || entry.item.location || '') }
            : undefined;
        let state: LiveState;
        if (entry.kind === 'transport' && cancelledLeg(entry.item)) state = 'cancelled';
        else if (visit) state = visit.outcome === 'visited' ? 'done' : 'skipped';
        else if (at === null) state = 'untimed';
        else state = at < now.getTime() ? 'unconfirmed' : 'upcoming';
        return { entry, state, fixed: reason ? FIXED_LABEL[reason] : undefined, proposed: isProposed(entry.item), visit, answer, at };
    });
};

/** The next thing to do: the first upcoming timed item today, else the first timed item on a later day. */
export const nextAction = (trip: Trip, days: TripDay[], today: string, visits: VisitRecord[], memberId: string | null | undefined, now: Date,
    airportZone?: (code: string) => string | undefined): { item: LiveItem; date: string } | null => {
    for (const d of days) {
        if (d.date < today) continue;
        const live = liveItems(trip, days, d.date, visits, memberId, now, airportZone)
            
            .filter(i => i.state === 'upcoming' && !i.proposed && !(i.entry.kind === 'transport' && i.entry.part === 'arrive'))
            .sort((a, b) => (a.at ?? 0) - (b.at ?? 0));
        if (live[0]) return { item: live[0], date: d.date };
    }
    return null;
};

export interface Ticket {
    id: string;
    kind: 'leg' | 'stay' | 'activity';
    title: string;
    date: string;
    time: string;
    rows: Array<[string, string]>;
    website?: string;
    cancelled?: boolean;
}

/**
 * The member's reservations as tickets, from the trip's own records (no second booking store): legs with a booking
 * reference, seat or gate, stays with a reference, booked or paid activities. Sorted by date and time.
 */
export const ticketsOf = (trip: Trip, memberId: string | null | undefined, day: (iso: string) => string = d => d): Ticket[] => {
    const out: Ticket[] = [];
    const on = (list?: string[]) => !memberId || !Array.isArray(list) || !list.length || list.includes(memberId);
    const rows = (pairs: Array<[string, string | undefined | null]>) => pairs.filter((p): p is [string, string] => !!p[1] && !!String(p[1]).trim());
    for (const t of trip.transports || []) {
        if (isProposed(t) || !on(t.passengers)) continue;
        const r = rows([
            ['Booking reference', t.confirmationCode], ['Seat', t.seatNumber], ['Terminal', t.departureTerminal], ['Gate', t.departureGate],
            ['Carrier', [t.provider, t.identifier].filter(Boolean).join(' ')], ['Class', t.travelClass],
            ['Pick-up', t.pickupLocation], ['Drop-off', t.dropoffLocation],
        ]);
        if (!t.confirmationCode && !t.seatNumber && !t.departureGate) continue;
        out.push({ id: t.id, kind: 'leg', title: `${t.origin} → ${t.destination}`, date: t.departureDate, time: t.departureTime || '', rows: r, website: t.website, cancelled: cancelledLeg(t) });
    }
    for (const s of trip.accommodations || []) {
        if (isProposed(s) || !on(s.participants) || !s.confirmationCode) continue;
        out.push({ id: s.id, kind: 'stay', title: s.name, date: s.checkInDate, time: s.checkInTime || '', website: s.website,
            rows: rows([['Booking reference', s.confirmationCode], ['Check-out', [s.checkOutDate ? day(s.checkOutDate) : '', s.checkOutTime].filter(Boolean).join(' · ')], ['Address', s.address]]) });
    }
    for (const a of trip.activities || []) {
        const booked = a.plan?.bookingStatus === 'booked' || a.plan?.bookingStatus === 'paid';
        if (!booked || isProposed(a) || !on(a.participants)) continue;
        out.push({ id: a.id, kind: 'activity', title: a.title, date: a.date, time: a.time || '', rows: rows([['Where', a.location], ['Status', a.plan?.bookingStatus === 'paid' ? 'Paid' : 'Booked']]) });
    }
    return out.sort((a, b) => `${a.date}T${a.time || '99'}`.localeCompare(`${b.date}T${b.time || '99'}`));
};

/** Departures in the next `hours` from now (default 48), for the member, cancelled ones included and marked. */
export const transfersAhead = (trip: Trip, days: TripDay[], today: string, memberId: string | null | undefined, now: Date, hours = 48,
    airportZone?: (code: string) => string | undefined): Array<{ leg: Transport; date: string; at: number; cancelled: boolean }> => {
    const until = now.getTime() + hours * 3_600_000;
    const out: Array<{ leg: Transport; date: string; at: number; cancelled: boolean }> = [];
    for (const d of days) {
        if (d.date < today) continue;
        for (const e of d.items) {
            if (e.kind !== 'transport' || e.part !== 'depart' || isProposed(e.item) || !takesPart(e, memberId)) continue;
            const at = itemInstant(e, d.date, trip, airportZone);
            if (at !== null && at >= now.getTime() && at <= until) out.push({ leg: e.item, date: d.date, at, cancelled: cancelledLeg(e.item) });
        }
    }
    return out.sort((a, b) => a.at - b.at);
};

export const LIVE_STATE_TEXT: Record<LiveState, string> = {
    cancelled: 'Cancelled', done: 'Went', skipped: 'Skipped', unconfirmed: 'Not confirmed', upcoming: 'Coming up', untimed: 'No time set',
};

export const isDate = (s: string) => DATE.test(s);
