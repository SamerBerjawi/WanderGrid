import type { SportActivitySummary, Transport, Trip, VisitedItem } from '../types';
import type { PlaceRecord } from '../backend_files/places/placeCore.mjs';
import type { VisitRecord } from '../backend_files/places/visitCore.mjs';
import { sportGroup } from './activityStats';
import { canonicalCountryName, normalizeCountryCode } from '../services/countryRegistry';
import type { ClassifiedEvidence } from './atlasVisitEngine';
import { getCoordinatesSync } from '../services/geocoding';
import { addDays, realTrips, type Leg } from './dashboardModel';
import { carrierLabel, journeyKm, journeyStatus, placeCode } from './journeysModel';
import { isFlightLeg } from './legMode';

/**
 * Achievements: stamps earned by how you travel, each with levels. They are counted from what is already in the
 * app (countries, trips, legs and flights) by plain rules, never entered by hand, so they stay true when the
 * log changes. A stamp has a value, the targets for its levels, and how far the next level is. Pure.
 */

export type StampIcon = 'continents' | 'countries' | 'aircraft' | 'airlines' | 'hubs' | 'streak' | 'distance' | 'longest' | 'rail' | 'sea' | 'equator' | 'polar' | 'trips' | 'nights'
    | 'places' | 'nature' | 'repeat' | 'together' | 'hiking' | 'climb' | 'heritage' | 'world-heritage';
export type StampAccent = 'green' | 'navy' | 'plum' | 'rust' | 'sea' | 'ochre';

export interface Stamp {
    id: string;
    title: string;
    /** What it counts, as a sentence fragment ("countries you have been to"). */
    counts: string;
    icon: StampIcon;
    accent: StampAccent;
    /** The word after the figures ("countries", "km"). */
    unit: string;
    value: number;
    /** What each level asks for, ascending. */
    tiers: number[];
    /** Levels reached (0 when none yet). */
    level: number;
    /** The target of the next level; null at the top. */
    next: number | null;
    /** How far along the way to the next level, 0 to 1 (1 at the top). */
    progress: number;
    /** What it is counted from, when that is not the trips and flights (WG-24): "visits you confirmed". */
    basis?: string;
}

export interface AchievementInput {
    today: string;
    /** Codes of the countries you have been to. */
    countries: string[];
    /** A country's continent ("PT" to "Europe"), from the world map. */
    continentOf: (code: string) => string | undefined;
    trips: Trip[];
    legs: Leg[];
    flights: Transport[];
}

export const ORBIT_KM = 40_075;
const CONTINENTS = new Set(['Africa', 'Asia', 'Europe', 'North America', 'South America', 'Oceania']);

/** The 25 busiest airports by passenger traffic, busiest first: the "big hubs" achievement. */
export const BIG_HUBS = ['ATL', 'DXB', 'DFW', 'LHR', 'HND', 'DEN', 'IST', 'ORD', 'LAX', 'DEL', 'CDG', 'CAN', 'JFK', 'AMS', 'MAD', 'FRA', 'SIN', 'ICN', 'BKK', 'SFO', 'BCN', 'SEA', 'LAS', 'MCO', 'YYZ'];

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

/** Months in a row with a trip, longest run, counting every month a trip touches up to today. */
export const monthStreak = (trips: Trip[], today: string): number => {
    const months = new Set<number>();
    for (const t of realTrips(trips)) {
        if (t.startDate > today) continue;
        const end = (t.endDate || t.startDate) < today ? t.endDate || t.startDate : today;
        for (let day = t.startDate; day <= end; day = addDays(day, 28)) months.add(Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1);
        months.add(Number(end.slice(0, 4)) * 12 + Number(end.slice(5, 7)) - 1);
    }
    let best = 0, run = 0, prev = -2;
    for (const m of [...months].sort((a, b) => a - b)) {
        run = m === prev + 1 ? run + 1 : 1;
        prev = m;
        best = Math.max(best, run);
    }
    return best;
};

const latOf = (place: string, lat?: number): number | undefined => (lat != null ? lat : getCoordinatesSync(place)?.lat);

/** Flights and legs that crossed the equator: one end north, the other south. */
export const equatorCrossings = (legs: Leg[]): number =>
    legs.filter(l => {
        const a = latOf(l.origin), b = latOf(l.destination);
        return a != null && b != null && ((a > 0 && b < 0) || (a < 0 && b > 0));
    }).length;

/** Distinct places you went to within a polar circle (66.5 degrees from the equator). */
export const polarPlaces = (legs: Leg[]): number => {
    const places = new Set<string>();
    for (const l of legs) {
        const lat = latOf(l.destination);
        if (lat != null && Math.abs(lat) >= 66.5) places.add(norm(l.destination));
    }
    return places.size;
};

const ONE: Record<string, string> = {
    continents: 'continent', countries: 'country', trips: 'trip', nights: 'night', months: 'month', 'aircraft types': 'aircraft type',
    airlines: 'airline', hubs: 'hub', crossings: 'crossing', places: 'place', 'nature places': 'nature place', 'trips together': 'trip together',
};
/** The unit for a count of one ("1 crossing", "1 country"); units like "km" stay as they are. */
export const singular = (unit: string): string => ONE[unit] ?? unit;

const stamp = (s: Omit<Stamp, 'level' | 'next' | 'progress'>): Stamp => {
    const level = s.tiers.filter(t => s.value >= t).length;
    const next = level < s.tiers.length ? s.tiers[level] : null;
    const floor = level === 0 ? 0 : s.tiers[level - 1];
    const progress = next === null ? 1 : Math.max(0, Math.min(1, (s.value - floor) / (next - floor)));
    return { ...s, level, next, progress };
};

const flown = (flights: Transport[], today: string) =>
    flights.filter(f => isFlightLeg(f) && (f.departureDate || '') <= today && journeyStatus(f).state !== 'cancelled');

export const buildStamps = ({ today, countries, continentOf, trips, legs, flights }: AchievementInput): Stamp[] => {
    const fl = flown(flights, today);
    const real = realTrips(trips).filter(t => t.startDate <= today);
    const continents = new Set(countries.map(continentOf).filter((c): c is string => Boolean(c) && CONTINENTS.has(c as string)));
    const aircraft = new Set(fl.map(f => norm(f.vehicleModel || '')).filter(Boolean));
    const airlines = new Set(fl.map(f => norm(carrierLabel(f))).filter(Boolean));
    const visitedAirports = new Set(fl.flatMap(f => [placeCode(f.origin), placeCode(f.destination)]).filter(c => /^[A-Z]{3}$/.test(c)));
    const hubs = BIG_HUBS.filter(code => visitedAirports.has(code)).length;
    const km = legs.reduce((n, l) => n + l.km, 0);
    const longest = fl.reduce((m, f) => Math.max(m, journeyKm(f)), 0);
    const railKm = legs.filter(l => l.kind === 'rail').reduce((n, l) => n + l.km, 0);
    const seaLegs = legs.filter(l => l.kind === 'sea').length;
    const nights = real.reduce((n, t) => {
        const end = (t.endDate || t.startDate) < today ? t.endDate || t.startDate : today;
        let count = 0;
        for (let day = t.startDate; day < end; day = addDays(day, 1)) count += 1;
        return n + count;
    }, 0);

    return [
        stamp({ id: 'continents', title: 'Continent hopper', counts: 'continents you have been to', icon: 'continents', accent: 'sea', unit: 'continents', value: continents.size, tiers: [2, 3, 4, 5, 6] }),
        stamp({ id: 'countries', title: 'Passport pages', counts: 'countries you have been to', icon: 'countries', accent: 'green', unit: 'countries', value: new Set(countries).size, tiers: [5, 10, 25, 50, 100] }),
        stamp({ id: 'trips', title: 'Frequent traveller', counts: 'trips taken', icon: 'trips', accent: 'navy', unit: 'trips', value: real.length, tiers: [5, 10, 25, 50, 100] }),
        stamp({ id: 'nights', title: 'Away from home', counts: 'nights away', icon: 'nights', accent: 'plum', unit: 'nights', value: nights, tiers: [30, 100, 365, 1000] }),
        stamp({ id: 'streak', title: 'On a roll', counts: 'months in a row with a trip', icon: 'streak', accent: 'ochre', unit: 'months', value: monthStreak(trips, today), tiers: [3, 6, 12, 24] }),
        stamp({ id: 'distance', title: 'Round the world', counts: 'kilometres travelled (40,075 is once round the Earth)', icon: 'distance', accent: 'navy', unit: 'km', value: Math.round(km), tiers: [ORBIT_KM, ORBIT_KM * 2, ORBIT_KM * 5, ORBIT_KM * 10] }),
        stamp({ id: 'longest', title: 'Long haul', counts: 'kilometres in your longest flight', icon: 'longest', accent: 'rust', unit: 'km', value: Math.round(longest), tiers: [5000, 10000, 15000] }),
        stamp({ id: 'aircraft', title: 'Plane spotter', counts: 'kinds of aircraft you have flown', icon: 'aircraft', accent: 'rust', unit: 'aircraft types', value: aircraft.size, tiers: [3, 6, 12, 25] }),
        stamp({ id: 'airlines', title: 'Frequent flyer', counts: 'airlines you have flown', icon: 'airlines', accent: 'sea', unit: 'airlines', value: airlines.size, tiers: [3, 6, 12, 25] }),
        stamp({ id: 'hubs', title: 'Hub collector', counts: 'of the 25 busiest airports you have been through', icon: 'hubs', accent: 'ochre', unit: 'hubs', value: hubs, tiers: [3, 5, 10, 15] }),
        stamp({ id: 'rail', title: 'Rail rover', counts: 'kilometres by train', icon: 'rail', accent: 'green', unit: 'km by rail', value: Math.round(railKm), tiers: [500, 2000, 5000, 10000] }),
        stamp({ id: 'sea', title: 'Sea legs', counts: 'crossings by ferry or cruise', icon: 'sea', accent: 'sea', unit: 'crossings', value: seaLegs, tiers: [1, 3, 10, 25] }),
        stamp({ id: 'equator', title: 'Line crosser', counts: 'times you crossed the equator', icon: 'equator', accent: 'rust', unit: 'crossings', value: equatorCrossings(legs), tiers: [1, 5, 15] }),
        stamp({ id: 'polar', title: 'Polar explorer', counts: 'places within a polar circle', icon: 'polar', accent: 'navy', unit: 'places', value: polarPlaces(legs), tiers: [1, 3, 6] }),
    ];
};

/**
 * WG-24 (D-33): stamps counted from what actually happened rather than from plans: the member's own confirmed visits
 * (WG-04), their trips with other travellers named on them, and their own recorded workouts (only when Moves is on).
 */
export interface EvidenceInput {
    today: string;
    memberId: string | null | undefined;
    /** The member's own visits (owner-only records). */
    visits: VisitRecord[];
    /** The shared places, to resolve merged ones and read categories. */
    places: PlaceRecord[];
    trips: Trip[];
    /** The member's activities; others' shared ones are left out here. Null when Moves is off. */
    activities: SportActivitySummary[] | null;
}

export const VISITS_BASIS = 'visits you confirmed';

/** Place ids each visit counts for, after merges; visits marked as skipped or cancelled, and future ones, are left out. */
const wentTo = (visits: VisitRecord[], places: PlaceRecord[], today: string): Array<{ place: PlaceRecord | null; placeId: string; date: string }> => {
    const byId = new Map(places.map(p => [p.id, p]));
    const resolve = (id: string) => {
        let p = byId.get(id) || null;
        for (let hops = 0; p?.mergedInto && hops < 10; hops++) p = byId.get(p.mergedInto) || p;
        return p;
    };
    return visits
        .filter(v => v.outcome === 'visited' && v.date && v.date.slice(0, 10) <= today)
        .map(v => { const place = resolve(v.placeId); return { place, placeId: place?.id || v.placeId, date: v.date }; });
};

/** Places the member went to whose heritage designations have not been read from Wikidata lately (WG-30). */
export const heritageToCheck = (visits: VisitRecord[], places: PlaceRecord[], today: string, days = 30): string[] => {
    const ids = new Set<string>();
    for (const w of wentTo(visits, places, today)) {
        const p = w.place;
        if (!p || !p.refs?.some(r => r.provider === 'wikidata')) continue;
        if (!p.designationsRead || (Date.parse(today) - Date.parse(p.designationsRead)) / 86400000 >= days) ids.add(p.id);
    }
    return [...ids];
};

export const buildEvidenceStamps = ({ today, memberId, visits, places, trips, activities }: EvidenceInput): Stamp[] => {
    const went = wentTo(visits, places, today);
    const distinct = new Set(went.map(w => w.placeId));
    const nature = new Set(went.filter(w => w.place?.category === 'nature').map(w => w.placeId));
    const days = new Map<string, Set<string>>();
    for (const w of went) days.set(w.placeId, (days.get(w.placeId) || new Set()).add(w.date));
    const repeat = [...days.values()].filter(d => d.size >= 2).length;
    // WG-30: designations Wikidata gives for the place (P1435), read on request; nothing is inferred from names.
    const heritage = new Set(went.filter(w => w.place?.designations?.length).map(w => w.placeId));
    const world = new Set(went.filter(w => w.place?.designations?.some(d => d.worldHeritage)).map(w => w.placeId));
    const together = realTrips(trips).filter(t => t.startDate <= today && memberId && Array.isArray(t.participants) && t.participants.includes(memberId)
        && (t.participants.length >= 2 || (t.companions || []).some(c => !c.isPayerOnly))).length;
    const out = [
        stamp({ id: 'places', title: 'Been there', counts: 'places you went to', icon: 'places', accent: 'green', unit: 'places', value: distinct.size, tiers: [10, 25, 50, 100, 250], basis: VISITS_BASIS }),
        stamp({ id: 'nature', title: 'Into the wild', counts: 'nature places you went to', icon: 'nature', accent: 'green', unit: 'nature places', value: nature.size, tiers: [1, 5, 15, 40], basis: `${VISITS_BASIS} at places marked Nature` }),
        stamp({ id: 'repeat', title: 'Old favourites', counts: 'places you went back to on another day', icon: 'repeat', accent: 'plum', unit: 'places', value: repeat, tiers: [1, 3, 10, 25], basis: VISITS_BASIS }),
        stamp({ id: 'heritage', title: 'Heritage hunter', counts: 'listed heritage places you went to', icon: 'heritage', accent: 'ochre', unit: 'heritage places', value: heritage.size, tiers: [1, 5, 15, 40], basis: `${VISITS_BASIS} at places with a heritage designation on Wikidata` }),
        stamp({ id: 'world-heritage', title: 'World Heritage', counts: 'UNESCO World Heritage places you went to', icon: 'world-heritage', accent: 'sea', unit: 'World Heritage places', value: world.size, tiers: [1, 3, 10, 25], basis: `${VISITS_BASIS} at places Wikidata lists as World Heritage` }),
        stamp({ id: 'together', title: 'Better together', counts: 'trips you took with someone else on the trip', icon: 'together', accent: 'ochre', unit: 'trips together', value: together, tiers: [1, 5, 10, 25], basis: 'trips that name you and another traveller' }),
    ];
    if (activities) {
        const mine = activities.filter(a => !a.ownerId || a.ownerId === memberId);
        const hikeKm = mine.filter(a => sportGroup(a.sport) === 'hike').reduce((n, a) => n + (a.distanceM || 0), 0) / 1000;
        const climb = mine.reduce((n, a) => n + (a.elevationGainM || 0), 0);
        out.push(
            stamp({ id: 'hiking', title: 'Trail miles', counts: 'kilometres hiked or walked', icon: 'hiking', accent: 'green', unit: 'km', value: Math.round(hikeKm), tiers: [50, 200, 500, 1000], basis: 'your recorded workouts' }),
            stamp({ id: 'climb', title: 'Summit seeker', counts: 'metres climbed (8,849 is Everest from sea level)', icon: 'climb', accent: 'rust', unit: 'm climbed', value: Math.round(climb), tiers: [1000, 8849, 25000, 100000], basis: 'your recorded workouts' }),
        );
    }
    return out;
};

export interface StampTotals { earned: number; possible: number; stampsWithLevel: number }

/** Levels earned out of all the levels there are. */
export const totalsOf = (stamps: Stamp[]): StampTotals => ({
    earned: stamps.reduce((n, s) => n + s.level, 0),
    possible: stamps.reduce((n, s) => n + s.tiers.length, 0),
    stampsWithLevel: stamps.filter(s => s.level > 0).length,
});

/** The stamps closest to their next level, for "Next up" (nearest first, those with nothing yet last). */
export const nextUp = (stamps: Stamp[], limit = 3): Stamp[] =>
    stamps.filter(s => s.next !== null && s.value > 0).sort((a, b) => b.progress - a.progress).slice(0, limit);

/** Roman numerals for levels: I to X. */
export const levelName = (level: number): string => ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'][level] || String(level);

export interface PassportStamp {
    code: string;
    name: string;
    firstKnownDate?: string;
    undated: boolean;
    visitCount: number;
    evidenceLabel?: string;
}

/**
 * Generates deterministic digital passport stamps from confirmed country visits and evidence (`A20-051`, `AT-35`).
 * Stamps link to the earliest confirmed known visit date; undated records stay explicitly `undated: true`.
 */
export const buildPassportStamps = (
    visitedCountries: VisitedItem[],
    evidence: ClassifiedEvidence[] = [],
): PassportStamp[] => {
    const out: PassportStamp[] = [];
    for (const c of visitedCountries) {
        if (c.excluded) continue;
        const code = normalizeCountryCode(c.code);
        const candidates: Array<{ date: string; label?: string }> = [];
        if (c.visitDate && /^\d{4}/.test(c.visitDate)) {
            candidates.push({ date: c.visitDate.slice(0, 10), label: 'Recorded visit' });
        }
        for (const ev of c.visitEvents || []) {
            if (ev.confirmation !== 'confirmed' || ev.kind === 'transit' || ev.kind === 'passed_through') continue;
            if (ev.precision !== 'unknown' && ev.startDate && /^\d{4}/.test(ev.startDate)) {
                candidates.push({ date: ev.startDate.slice(0, 10), label: ev.note || 'Visit episode' });
            }
        }
        for (const link of evidence) {
            if (link.classification !== 'confirmed_visit') continue;
            if (link.countryCode && normalizeCountryCode(link.countryCode) === code && link.evidence.date) {
                candidates.push({ date: link.evidence.date.slice(0, 10), label: link.evidence.label });
            }
        }
        candidates.sort((a, b) => a.date.localeCompare(b.date));
        const earliest = candidates[0];
        const visitEventsCount = (c.visitEvents || []).filter(e => !e.id.startsWith('reg_') && e.confirmation === 'confirmed' && e.kind !== 'transit').length;
        out.push({
            code,
            name: canonicalCountryName(code, c.name),
            firstKnownDate: earliest?.date,
            undated: !earliest,
            visitCount: Math.max(visitEventsCount, 1),
            evidenceLabel: earliest?.label,
        });
    }
    return out.sort((a, b) => {
        if (a.undated && !b.undated) return 1;
        if (!a.undated && b.undated) return -1;
        return (b.firstKnownDate || '').localeCompare(a.firstKnownDate || '') || a.name.localeCompare(b.name);
    });
};
