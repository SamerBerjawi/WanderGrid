import type { EntitlementType, LeaveEntry, Trip, User } from '../types';
import { calculateDistance, getCoordinatesSync } from '../services/geocoding';
import { destinationsOf, isPastTrip, isTravelling } from './tripsModel';
import { isRealTrip } from './tripKind';
import { isFlightLeg } from './legMode';
import { memberLeaveDays, yearOfISO, type LeaveContext } from './calendarModel';
import { includedItemCost, type CostItem } from './tripPeople';

/**
 * Pure logic for the New Dashboard (UI_UX_DESIGN_REFERENCE.md §5.2 rows 2 and 14): what was travelled
 * (legs, distance, nights), daily series for the Metric Card, yearly totals, what is next, and leave by
 * type. Nothing here touches the network or storage.
 */

export type LegKind = 'flight' | 'rail' | 'road' | 'sea';

export const LEG_KIND_LABEL: Record<LegKind, string> = { flight: 'Flights', rail: 'Rail', road: 'Road', sea: 'Sea' };
const LEG_KINDS: LegKind[] = ['flight', 'rail', 'road', 'sea'];

const kindOfMode = (mode?: string): LegKind => {
    if (mode === 'Train') return 'rail';
    if (mode === 'Bus' || mode === 'Car Rental' || mode === 'Personal Car') return 'road';
    if (mode === 'Cruise' || mode === 'Ferry') return 'sea';
    return 'flight';
};

export interface Leg {
    key: string;
    tripId?: string;
    kind: LegKind;
    origin: string;
    destination: string;
    /** YYYY-MM-DD of departure. */
    date: string;
    km: number;
    provider?: string;
    identifier?: string;
}

const DAY_MS = 86_400_000;
const toUTC = (iso: string) => {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
    return Date.UTC(y, (m || 1) - 1, d || 1);
};
const toISO = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const addDays = (iso: string, n: number) => toISO(toUTC(iso) + n * DAY_MS);
const daysBetween = (a: string, b: string) => Math.round((toUTC(b) - toUTC(a)) / DAY_MS);

/** The trips that count as trips: not cancelled, not a hidden flight bundle. */
export const realTrips = (trips: Trip[]): Trip[] =>
    trips.filter(t => t.status !== 'Cancelled' && isRealTrip(t) && !!t.startDate);

const legKm = (t: Trip['transports'] extends (infer T)[] | undefined ? T : never): number => {
    if (t.distance) return t.distance;
    let { originLat, originLng, destLat, destLng } = t;
    if (originLat == null || originLng == null) {
        const c = t.origin ? getCoordinatesSync(t.origin) : undefined;
        if (c) { originLat = c.lat; originLng = c.lng; }
    }
    if (destLat == null || destLng == null) {
        const c = t.destination ? getCoordinatesSync(t.destination) : undefined;
        if (c) { destLat = c.lat; destLng = c.lng; }
    }
    if (originLat == null || originLng == null || destLat == null || destLng == null) return 0;
    return calculateDistance(originLat, originLng, destLat, destLng);
};

const isInactiveTransport = (t: any): boolean =>
    t?.bookingStatus === 'cancelled' ||
    t?.bookingStatus === 'refunded' ||
    t?.bookingStatus === 'missed' ||
    t?.bookingStatus === 'planned' ||
    t?.operationalStatus === 'cancelled';

/**
 * Every leg that has happened by `today`: those on trips (not cancelled, hidden bundles included) and
 * flights that belong to no trip, with a flight that appears twice counted once.
 */
export const legsOf = (trips: Trip[], flights: any[], today: string): Leg[] => {
    const legs: Leg[] = [];
    const seen = new Set<string>();
    const push = (t: any, trip: Trip | undefined, i: number) => {
        if (isInactiveTransport(t)) return;
        const date = (t.departureDate || trip?.startDate || '').slice(0, 10);
        if (!date || date > today || !t.origin || !t.destination) return;
        const dedupe = `${t.id || ''}|${t.origin}|${t.destination}|${date}|${t.identifier || ''}`;
        const alt = `${t.identifier || ''}|${date}|${t.origin}`;
        if (seen.has(dedupe) || (t.identifier && seen.has(alt))) return;
        seen.add(dedupe);
        if (t.identifier) seen.add(alt);
        legs.push({
            key: `${trip?.id || 'flight'}:${t.id || i}`,
            tripId: trip?.id,
            kind: kindOfMode(t.mode),
            origin: t.origin,
            destination: t.destination,
            date,
            km: legKm(t),
            provider: t.provider,
            identifier: t.identifier,
        });
    };
    trips.forEach(trip => {
        if (trip.status === 'Cancelled') return;
        (trip.transports || []).forEach((t, i) => push(t, trip, i));
    });
    const tripIds = new Set(trips.map(t => t.id));
    (flights || []).forEach((f, i) => {
        const owned = f.tripId && f.tripId !== 'unassigned' && tripIds.has(f.tripId);
        push({ ...f, mode: f.mode || 'Flight' }, owned ? trips.find(t => t.id === f.tripId) : undefined, i);
    });
    return legs;
};

/** Nights between start and end, counted up to `today` for a trip still under way. */
export const nightsAway = (trip: Trip, today: string): number => {
    if (!trip.startDate || trip.startDate > today) return 0;
    const end = trip.endDate && trip.endDate < today ? trip.endDate : today;
    return Math.max(0, daysBetween(trip.startDate, end));
};

export const ORBIT_KM = 40_075;

export interface TravelTotals {
    trips: number;
    nights: number;
    flights: number;
    km: number;
}

export const travelTotals = (trips: Trip[], legs: Leg[], today: string): TravelTotals => {
    const done = realTrips(trips).filter(t => t.startDate <= today);
    return {
        trips: done.length,
        nights: done.reduce((n, t) => n + nightsAway(t, today), 0),
        flights: legs.filter(l => l.kind === 'flight').length,
        km: Math.round(legs.reduce((n, l) => n + l.km, 0)),
    };
};

/* -------------------------------- series ---------------------------------- */

/** One entry per day, oldest first, ending today. */
export const dayAxis = (today: string, days: number): string[] =>
    Array.from({ length: days }, (_, i) => addDays(today, i - (days - 1)));

export interface DailySeries {
    segments: string[];
    data: { date: string; parts: number[] }[];
}

const finishSeries = (axis: string[], names: string[], grid: number[][]): DailySeries => {
    // Segments that never carry a value would only be rows of zeros.
    const keep = names.map((_, s) => grid.some(day => day[s] > 0));
    const segments = names.filter((_, s) => keep[s]);
    return {
        segments: segments.length ? segments : [names[0]],
        data: axis.map((date, d) => ({
            date,
            parts: segments.length ? grid[d].filter((_, s) => keep[s]) : [0],
        })),
    };
};

const emptyGrid = (days: number, width: number) => Array.from({ length: days }, () => new Array<number>(width).fill(0));

export const distanceSeries = (legs: Leg[], axis: string[]): DailySeries => {
    const grid = emptyGrid(axis.length, LEG_KINDS.length);
    const first = axis[0];
    legs.forEach(l => {
        const d = daysBetween(first, l.date);
        if (d >= 0 && d < axis.length) grid[d][LEG_KINDS.indexOf(l.kind)] += l.km;
    });
    return finishSeries(axis, LEG_KINDS.map(k => LEG_KIND_LABEL[k]), grid);
};

const LENGTH_NAMES = ['Short (to 3 nights)', 'A week (4–9)', 'Long (10+)'];
const lengthBucket = (nights: number) => (nights <= 3 ? 0 : nights <= 9 ? 1 : 2);

export const nightsSeries = (trips: Trip[], axis: string[]): DailySeries => {
    const grid = emptyGrid(axis.length, LENGTH_NAMES.length);
    const first = axis[0];
    const today = axis[axis.length - 1];
    realTrips(trips).forEach(t => {
        const total = Math.max(0, daysBetween(t.startDate, t.endDate || t.startDate));
        const bucket = lengthBucket(total);
        const last = (t.endDate && t.endDate < today ? t.endDate : today);
        for (let day = t.startDate; day < last; day = addDays(day, 1)) {
            const d = daysBetween(first, day);
            if (d >= 0 && d < axis.length) grid[d][bucket] += 1;
        }
    });
    return finishSeries(axis, LENGTH_NAMES, grid);
};

const SPEND_NAMES = ['Transport', 'Stays', 'Activities'];

export const spendSeries = (trips: Trip[], axis: string[]): DailySeries => {
    const grid = emptyGrid(axis.length, SPEND_NAMES.length);
    const first = axis[0];
    const add = (date: string | undefined, s: number, cost?: number) => {
        if (!date || !cost) return;
        const d = daysBetween(first, date.slice(0, 10));
        if (d >= 0 && d < axis.length) grid[d][s] += cost;
    };
    trips.forEach(t => {
        if (t.status === 'Cancelled') return;
        const addItem = (date: string | undefined, s: number, item: CostItem) => add(date, s, includedItemCost(item, t));
        (t.transports || []).forEach(x => addItem(x.departureDate || t.startDate, 0, x));
        (t.accommodations || []).forEach(x => addItem(x.checkInDate || t.startDate, 1, x));
        (t.activities || []).forEach(x => addItem(x.date || t.startDate, 2, x));
    });
    return finishSeries(axis, SPEND_NAMES, grid);
};

/** Trips pinned on the chart, by the day they start. */
export const tripEvents = (trips: Trip[], axis: string[]): { date: string; label: string }[] => {
    const set = new Set(axis);
    return realTrips(trips)
        .filter(t => set.has(t.startDate.slice(0, 10)))
        .map(t => ({ date: t.startDate.slice(0, 10), label: t.name }));
};

/* --------------------------------- years ---------------------------------- */

export interface YearRow {
    year: string;
    trips: number;
    km: number;
    nights: number;
}

/** Trips, distance and nights for each year with any travel, oldest first, up to this year. */
export const yearlyRows = (trips: Trip[], legs: Leg[], today: string): YearRow[] => {
    const rows = new Map<string, YearRow>();
    const row = (y: string) => {
        let r = rows.get(y);
        if (!r) { r = { year: y, trips: 0, km: 0, nights: 0 }; rows.set(y, r); }
        return r;
    };
    realTrips(trips).filter(t => t.startDate <= today).forEach(t => {
        row(t.startDate.slice(0, 4)).trips += 1;
        const end = t.endDate && t.endDate < today ? t.endDate : today;
        for (let day = t.startDate; day < end; day = addDays(day, 1)) row(day.slice(0, 4)).nights += 1;
    });
    legs.forEach(l => { row(l.date.slice(0, 4)).km += l.km; });
    const years = [...rows.keys()].sort();
    if (!years.length) return [];
    // Fill the gaps, so a quiet year shows as a quiet year.
    const out: YearRow[] = [];
    for (let y = Number(years[0]); y <= Number(today.slice(0, 4)); y++) out.push(rows.get(String(y)) ?? { year: String(y), trips: 0, km: 0, nights: 0 });
    return out.map(r => ({ ...r, km: Math.round(r.km) }));
};

/* ------------------------------- what's next ------------------------------ */

export interface UpNext {
    trip: Trip;
    /** Under way today. */
    travelling: boolean;
    /** Days until it starts (0 today), or days left while travelling. */
    days: number;
}

/** Upcoming trips (not cancelled, not ended), soonest first. */
export const upcomingTrips = (trips: Trip[], today: string): Trip[] =>
    realTrips(trips)
        .filter(t => Boolean(t.startDate || t.endDate) && !isPastTrip(t, today))
        .sort((a, b) => a.startDate.localeCompare(b.startDate));

export const upNext = (trips: Trip[], today: string): UpNext | null => {
    const list = upcomingTrips(trips, today);
    const now = list.find(t => isTravelling(t, today));
    if (now) return { trip: now, travelling: true, days: Math.max(0, daysBetween(today, now.endDate || today)) };
    const next = list.find(t => t.startDate >= today);
    return next ? { trip: next, travelling: false, days: daysBetween(today, next.startDate) } : null;
};

export const recentTrips = (trips: Trip[], today: string): Trip[] =>
    realTrips(trips)
        .filter(t => t.startDate <= today && (t.endDate || t.startDate) < today)
        .sort((a, b) => (b.endDate || b.startDate).localeCompare(a.endDate || a.startDate));

/** The first active flight flying today (from an ongoing trip or independent log). */
export const flightToday = (trips: Trip[], today: string, flights: any[] = []) => {
    const candidates: Array<{ t: any; tripId: string }> = [];
    realTrips(trips)
        .filter(t => t.startDate <= today && (t.endDate || t.startDate) >= today)
        .forEach(trip => {
            (trip.transports || []).forEach(tr => candidates.push({ t: tr, tripId: trip.id }));
        });
    (flights || []).forEach(f => {
        const ownerTrip = f.tripId && f.tripId !== 'unassigned' ? trips.find(tr => tr.id === f.tripId) : undefined;
        if (ownerTrip && ownerTrip.status === 'Cancelled') return;
        candidates.push({ t: { ...f, mode: f.mode || 'Flight' }, tripId: ownerTrip?.id || f.tripId || 'unassigned' });
    });

    const picked = candidates
        .filter(({ t }) => isFlightLeg(t) && !isInactiveTransport(t) && t.departureDate === today)
        .sort((a, b) => (a.t.departureTime || '00:00').localeCompare(b.t.departureTime || '00:00'))[0];
    if (!picked) return null;
    const { t: flight, tripId } = picked;
    const code = flight.providerCode && flight.identifier ? `${flight.providerCode}${flight.identifier}` : flight.identifier;
    return {
        code: code || 'Flight',
        provider: flight.provider as string | undefined,
        logoUrl: flight.logoUrl as string | undefined,
        origin: flight.origin,
        destination: flight.destination,
        time: flight.departureTime,
        tripId,
        flightId: flight.id as string | undefined,
        liveStatus: flight.operationalStatus as string | undefined,
        delayMinutes: typeof flight.delayMinutes === 'number' ? flight.delayMinutes : undefined,
        departureGate: flight.departureGate as string | undefined,
        departureTerminal: flight.departureTerminal as string | undefined,
    };
};

/** Count today or upcoming flights currently disrupted (delayed, diverted, cancelled, missed). */
export const activeDisruptedFlightsCount = (trips: Trip[], flights: any[], today: string): number => {
    const seen = new Set<string>();
    let count = 0;
    const inspect = (f: any) => {
        if (!isFlightLeg(f)) return;
        const date = (f.departureDate || '').slice(0, 10);
        if (date && date < today) return;
        const key = f.id || `${f.origin}|${f.destination}|${date}|${f.identifier || ''}`;
        if (seen.has(key)) return;
        seen.add(key);
        const disrupted =
            f.operationalStatus === 'delayed' ||
            f.operationalStatus === 'cancelled' ||
            f.operationalStatus === 'diverted' ||
            (typeof f.delayMinutes === 'number' && f.delayMinutes >= 15) ||
            f.bookingStatus === 'cancelled' ||
            f.bookingStatus === 'missed';
        if (disrupted) count += 1;
    };
    realTrips(trips).forEach(t => (t.transports || []).forEach(inspect));
    (flights || []).forEach(inspect);
    return count;
};

export const tripsPlace = (trip: Trip, max = 2): string => {
    const all = destinationsOf(trip);
    return all.length <= max ? all.join(' · ') : `${all.slice(0, max).join(' · ')} · +${all.length - max}`;
};


/* ---------------------------------- rank ---------------------------------- */

const RANKS = [
    { name: 'Backyard Explorer', countries: 0 },
    { name: 'Wanderer', countries: 2 },
    { name: 'Voyager', countries: 5 },
    { name: 'Globetrotter', countries: 10 },
    { name: 'Nomad', countries: 20 },
    { name: 'Citizen of the World', countries: 30 },
];

export const rankOf = (countries: number) => {
    const index = RANKS.reduce((best, r, i) => (countries >= r.countries ? i : best), 0);
    const next = RANKS[index + 1];
    return { name: RANKS[index].name, next: next ? { name: next.name, needs: next.countries - countries } : null };
};

/* ---------------------------------- leave --------------------------------- */

export type LeaveAccent = 'navy' | 'green' | 'mustard' | 'muted' | 'plum' | 'rust' | 'sea';

export const ENTITLEMENT_ACCENT: Record<EntitlementType['color'], LeaveAccent> = {
    blue: 'navy', green: 'green', amber: 'mustard', gray: 'muted', purple: 'plum', red: 'rust', indigo: 'navy', pink: 'plum', teal: 'sea', cyan: 'sea',
};

export interface LeaveUse {
    entitlementId: string;
    name: string;
    accent: LeaveAccent;
    days: number;
}

/**
 * Days of leave a member has booked in a year, by leave type, counted by the calendar's rules (`memberLeaveDays`:
 * weekends, holidays, half days and days worked cost nothing; overlapping entries count a day once).
 */
export const leaveByType = (leave: LeaveEntry[], types: EntitlementType[], user: Pick<User, 'id'>, year: number, ctx: LeaveContext, today: string): LeaveUse[] => {
    const days = new Map<string, number>();
    memberLeaveDays(user, leave, ctx, today).forEach(d => {
        if (yearOfISO(d.iso) === year) days.set(d.entitlementId, (days.get(d.entitlementId) || 0) + d.days);
    });
    return [...days.entries()].filter(([, n]) => n > 0).map(([id, n]) => {
        const type = types.find(e => e.id === id);
        return { entitlementId: id, name: type?.name || 'Leave', accent: type ? ENTITLEMENT_ACCENT[type.color] : 'muted', days: n };
    }).sort((a, b) => b.days - a.days);
};

export interface LeaveTrip {
    /** The leave entry. */
    entry: LeaveEntry;
    /** Its trip, when it is linked to one. */
    trip?: Trip;
    days: number;
}

/** The member's leave in a year, soonest first, with the days each entry takes (same rules as above). */
export const leaveTrips = (leave: LeaveEntry[], trips: Trip[], user: Pick<User, 'id'>, year: number, ctx: LeaveContext, today: string): LeaveTrip[] => {
    const days = new Map<string, number>();
    memberLeaveDays(user, leave, ctx, today).forEach(d => {
        if (yearOfISO(d.iso) === year) days.set(d.entryId, (days.get(d.entryId) || 0) + d.days);
    });
    const byId = new Map(trips.map(t => [t.id, t]));
    return leave
        .filter(e => (days.get(e.id) || 0) > 0)
        .map(e => ({ entry: e, trip: e.tripId ? byId.get(e.tripId) : undefined, days: days.get(e.id) as number }))
        .sort((a, b) => a.entry.startDate.localeCompare(b.entry.startDate));
};
