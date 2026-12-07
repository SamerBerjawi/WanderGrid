import type { Trip, User, VisitedItem } from '../types';
import type { MapLeg, MapModel } from '../components/new/map/mapModel';
import { isoDay, yearOfIso } from './mapFilters';
import { mergeDateIntervals } from './mapAnalytics';
import { isRealTrip } from './tripKind';
import { airportRow } from '../services/geocoding';
import { canonicalCountryName, normalizeCountryCode } from '../services/countryRegistry';

/**
 * Deterministic Travel Story & Annual Recap builder (STORY-02).
 * Uses only existing authorized trips, legs, places, VisitedItem records, and cover images.
 * Missing data is labeled honestly; zero external stock imagery or synthetic AI prose.
 */

export type RecapTemplate = 'annual' | 'trip' | 'family' | 'aviation' | 'scratch';

export interface RecapOptions {
    template: RecapTemplate;
    year?: number | null;
    tripId?: string | null;
    excludedTripIds?: string[];
    includePeople?: boolean;
    includeDates?: boolean;
    includeLocations?: boolean;
}

export interface RecapCandidateTrip {
    id: string;
    name: string;
    startDate?: string;
    endDate?: string;
    legsCount: number;
    distanceKm: number;
    included: boolean;
}

export interface RecapPlaceStat {
    id: string;
    label: string;
    count: number;
}

export interface RecapModeStat {
    mode: MapLeg['mode'];
    count: number;
    distanceKm: number;
    sharePct: number;
}

export interface RecapExtreme {
    label: string;
    lat: number;
    lng: number;
}

export interface TravelRecap {
    template: RecapTemplate;
    templateLabel: string;
    headline: string;
    periodLabel: string;
    totals: {
        trips: number;
        journeys: number;
        corridors: number;
        distanceKm: number;
        countriesCount: number;
        placesCount: number;
        travelDays: number | null;
        earthOrbits: number;
    };
    firstVisitCountries: Array<{ code: string; name: string }>;
    mostVisitedPlaces: RecapPlaceStat[];
    modeBreakdown: RecapModeStat[];
    longestJourney: {
        origin: string;
        destination: string;
        distanceKm: number;
        mode: MapLeg['mode'];
        date?: string;
    } | null;
    geographicSpread: {
        northMost?: RecapExtreme;
        southMost?: RecapExtreme;
        eastMost?: RecapExtreme;
        westMost?: RecapExtreme;
        latSpanDeg: number;
        lngSpanDeg: number;
    };
    candidateTrips: RecapCandidateTrip[];
    peopleNames: string[];
    photos: Array<{ tripId: string; title: string; url: string }>;
    notes: string[];
}

const TEMPLATE_LABELS: Record<RecapTemplate, string> = {
    annual: 'Annual travel story',
    trip: 'Trip spotlight',
    family: 'Shared family history',
    aviation: 'Aviation log',
    scratch: 'Scratch atlas story',
};

const ORBIT_KM = 40_075;

const firstNameOf = (name?: string): string => String(name || '').trim().split(/\s+/)[0] || '';
const yearNumOf = (value?: string): number | null => {
    const y = yearOfIso(value);
    if (!y) return null;
    const n = Number(y);
    return Number.isFinite(n) ? n : null;
};

const resolveCountryAt = (
    placeId: string,
    coords: [number, number],
    countryCodeOf?: (lng: number, lat: number) => { code: string; name: string } | null,
): { code: string; name: string } | null => {
    const byPolygon = countryCodeOf?.(coords[0], coords[1]);
    if (byPolygon?.code) return { code: byPolygon.code.toUpperCase(), name: byPolygon.name || canonicalCountryName(byPolygon.code) };
    const ap = airportRow(placeId);
    if (ap?.country) {
        const code = normalizeCountryCode(ap.country);
        if (code) return { code, name: ap.country };
    }
    return null;
};

const availableYearsFromData = (trips: Trip[], legs: MapLeg[]): number[] => {
    const ys = new Set<number>();
    for (const t of trips) {
        const y = yearNumOf(t.startDate) ?? yearNumOf(t.endDate);
        if (y !== null) ys.add(y);
    }
    for (const l of legs) {
        const y = yearNumOf(l.date);
        if (y !== null) ys.add(y);
    }
    return [...ys].sort((a, b) => b - a);
};

export const availableRecapYears = availableYearsFromData;

export const buildTravelRecap = (input: {
    trips: Trip[];
    visitedItems: VisitedItem[];
    model: MapModel;
    users?: User[];
    countryCodeOf?: (lng: number, lat: number) => { code: string; name: string } | null;
    options: RecapOptions;
}): TravelRecap => {
    const { trips, visitedItems, model, users = [], countryCodeOf, options } = input;
    const includePeople = options.includePeople !== false;
    const includeDates = options.includeDates !== false;
    const includeLocations = options.includeLocations !== false;
    const excludedSet = new Set(options.excludedTripIds ?? []);

    const pastLegs = model.legs.filter(l => l.status === 'past');
    const pastRealTrips = trips.filter(t => isRealTrip(t) && t.status !== 'Cancelled');

    const years = availableYearsFromData(pastRealTrips, pastLegs);
    const activeYear = options.template === 'annual' ? (options.year ?? years[0] ?? null) : null;

    // Group legs by tripId for per-trip metrics
    const legsByTrip = new Map<string, MapLeg[]>();
    for (const leg of pastLegs) {
        const arr = legsByTrip.get(leg.tripId) ?? [];
        arr.push(leg);
        legsByTrip.set(leg.tripId, arr);
    }

    // Determine candidate trips for the selected template
    let candidates = pastRealTrips.filter(t => {
        if (options.template === 'annual' && activeYear !== null) {
            const sy = yearNumOf(t.startDate);
            const ey = yearNumOf(t.endDate);
            const tLegs = legsByTrip.get(t.id) ?? [];
            const legMatch = tLegs.some(l => yearNumOf(l.date) === activeYear);
            const tripMatch = (sy !== null && ey !== null) ? (sy <= activeYear && ey >= activeYear) : (sy === activeYear || ey === activeYear);
            return legMatch || tripMatch;
        }
        if (options.template === 'trip') {
            const targetId = options.tripId || pastRealTrips[0]?.id;
            return t.id === targetId;
        }
        if (options.template === 'aviation') {
            return (legsByTrip.get(t.id) ?? []).some(l => l.mode === 'flight');
        }
        if (options.template === 'family') {
            const multiMemberTrips = pastRealTrips.filter(tr => (tr.participants?.length ?? 0) >= 2);
            return multiMemberTrips.length > 0 ? (t.participants?.length ?? 0) >= 2 : true;
        }
        return true;
    });

    // If annual picked a year with legs from independent entries not in realTrips, still build accurately
    const candidateTrips: RecapCandidateTrip[] = candidates.map(t => {
        const tLegs = (legsByTrip.get(t.id) ?? []).filter(l =>
            options.template === 'aviation' ? l.mode === 'flight' :
            (options.template === 'annual' && activeYear !== null ? (!l.date || yearNumOf(l.date) === activeYear) : true)
        );
        return {
            id: t.id,
            name: t.name,
            startDate: includeDates ? isoDay(t.startDate) : undefined,
            endDate: includeDates ? isoDay(t.endDate) : undefined,
            legsCount: tLegs.length,
            distanceKm: Math.round(tLegs.reduce((s, l) => s + (l.distanceKm || 0), 0)),
            included: !excludedSet.has(t.id),
        };
    });

    const includedTripIds = new Set(candidateTrips.filter(c => c.included).map(c => c.id));
    const includedTrips = candidates.filter(c => includedTripIds.has(c.id));

    const scopeLegs = pastLegs.filter(l => {
        if (excludedSet.has(l.tripId)) return false;
        if (options.template === 'trip' || options.template === 'family') {
            if (!includedTripIds.has(l.tripId)) return false;
        } else if (options.template === 'annual' && activeYear !== null) {
            const ly = yearNumOf(l.date);
            if (ly !== null && ly !== activeYear) return false;
            if (ly === null && !includedTripIds.has(l.tripId)) return false;
        } else if (options.template === 'aviation') {
            if (l.mode !== 'flight') return false;
            if (candidates.some(t => t.id === l.tripId) && !includedTripIds.has(l.tripId)) return false;
        } else if (candidates.some(t => t.id === l.tripId) && !includedTripIds.has(l.tripId)) {
            return false;
        }
        return true;
    });

    // Place labels
    const labelMap = new Map<string, string>();
    for (const p of [...model.airports, ...model.places]) {
        labelMap.set(p.id, p.label);
    }

    // Earliest country discovery across ALL past legs to compute true "first visits"
    const earliestCountryDate = new Map<string, string>();
    for (const l of pastLegs) {
        const d = isoDay(l.date);
        if (!d) continue;
        const cFrom = resolveCountryAt(l.origin, l.physicalFrom ?? l.from, countryCodeOf);
        if (cFrom) {
            const prev = earliestCountryDate.get(cFrom.code);
            if (!prev || d < prev) earliestCountryDate.set(cFrom.code, d);
        }
        if (!l.isLayover) {
            const cTo = resolveCountryAt(l.destination, l.physicalTo ?? l.to, countryCodeOf);
            if (cTo) {
                const prev = earliestCountryDate.get(cTo.code);
                if (!prev || d < prev) earliestCountryDate.set(cTo.code, d);
            }
        }
    }

    // Scope metrics
    const corridors = new Set<string>();
    const countryMap = new Map<string, string>();
    const firstVisits = new Map<string, string>();
    const placeCounts = new Map<string, number>();
    const modeMap = new Map<MapLeg['mode'], { count: number; distanceKm: number }>();
    let totalDistKm = 0;
    let longest: TravelRecap['longestJourney'] = null;

    let minLat = 90;
    let maxLat = -90;
    let minLng = 180;
    let maxLng = -180;
    let northMost: RecapExtreme | undefined;
    let southMost: RecapExtreme | undefined;
    let eastMost: RecapExtreme | undefined;
    let westMost: RecapExtreme | undefined;

    const minWindowDate = options.template === 'annual' && activeYear ? `${activeYear}-01-01` : undefined;
    const maxWindowDate = options.template === 'annual' && activeYear ? `${activeYear}-12-31` : undefined;

    const touchPoint = (id: string, pt: [number, number]) => {
        const [lng, lat] = pt;
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
        const label = includeLocations ? (labelMap.get(id) ?? id) : 'Location hidden';
        if (lat < minLat) { minLat = lat; southMost = { label, lat, lng }; }
        if (lat > maxLat) { maxLat = lat; northMost = { label, lat, lng }; }
        if (lng < minLng) { minLng = lng; westMost = { label, lat, lng }; }
        if (lng > maxLng) { maxLng = lng; eastMost = { label, lat, lng }; }
    };

    for (const l of scopeLegs) {
        corridors.add(l.corridorId);
        const km = Math.max(0, l.distanceKm || 0);
        totalDistKm += km;

        const mEntry = modeMap.get(l.mode) ?? { count: 0, distanceKm: 0 };
        mEntry.count += 1;
        mEntry.distanceKm += km;
        modeMap.set(l.mode, mEntry);

        placeCounts.set(l.origin, (placeCounts.get(l.origin) ?? 0) + 1);
        placeCounts.set(l.destination, (placeCounts.get(l.destination) ?? 0) + 1);

        const cFrom = resolveCountryAt(l.origin, l.physicalFrom ?? l.from, countryCodeOf);
        if (cFrom) {
            countryMap.set(cFrom.code, cFrom.name);
            const first = earliestCountryDate.get(cFrom.code);
            if (first && (!minWindowDate || first >= minWindowDate) && (!maxWindowDate || first <= maxWindowDate)) {
                firstVisits.set(cFrom.code, cFrom.name);
            }
        }
        if (!l.isLayover) {
            const cTo = resolveCountryAt(l.destination, l.physicalTo ?? l.to, countryCodeOf);
            if (cTo) {
                countryMap.set(cTo.code, cTo.name);
                const first = earliestCountryDate.get(cTo.code);
                if (first && (!minWindowDate || first >= minWindowDate) && (!maxWindowDate || first <= maxWindowDate)) {
                    firstVisits.set(cTo.code, cTo.name);
                }
            }
        }

        touchPoint(l.origin, l.physicalFrom ?? l.from);
        touchPoint(l.destination, l.physicalTo ?? l.to);

        if (!longest || km > longest.distanceKm) {
            longest = {
                origin: includeLocations ? (labelMap.get(l.origin) ?? l.origin) : 'Redacted origin',
                destination: includeLocations ? (labelMap.get(l.destination) ?? l.destination) : 'Redacted destination',
                distanceKm: Math.round(km),
                mode: l.mode,
                date: includeDates ? isoDay(l.date) : undefined,
            };
        }
    }

    if (options.template === 'scratch' || (options.template !== 'annual' && options.template !== 'trip')) {
        for (const v of visitedItems) {
            const st = v.residenceStatus ?? (v.isTransit ? 'layover' : 'visited');
            if (st === 'visited' || st === 'lived_past' || st === 'lived_current') {
                const code = normalizeCountryCode(v.code || v.name);
                if (code) countryMap.set(code, canonicalCountryName(v.name) || v.name);
            }
        }
    }

    // Travel days from included trips with known dates
    const intervals: Array<[string, string]> = [];
    for (const t of includedTrips) {
        const s = isoDay(t.startDate);
        const e = isoDay(t.endDate);
        if (!s || !e) continue;
        if (options.template === 'annual' && activeYear !== null) {
            const cs = s < `${activeYear}-01-01` ? `${activeYear}-01-01` : s;
            const ce = e > `${activeYear}-12-31` ? `${activeYear}-12-31` : e;
            if (cs <= ce) intervals.push([cs, ce]);
        } else if (s <= e) {
            intervals.push([s, e]);
        }
    }
    const travelDays = !includeDates || intervals.length === 0 ? null : mergeDateIntervals(intervals);

    const mostVisitedPlaces: RecapPlaceStat[] = includeLocations
        ? [...placeCounts.entries()]
            .map(([id, count]) => ({ id, label: labelMap.get(id) ?? id, count }))
            .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
            .slice(0, 6)
        : [];

    const modeBreakdown: RecapModeStat[] = [...modeMap.entries()]
        .map(([mode, v]) => ({
            mode,
            count: v.count,
            distanceKm: Math.round(v.distanceKm),
            sharePct: totalDistKm > 0 ? Math.round((v.distanceKm / totalDistKm) * 100) : 0,
        }))
        .sort((a, b) => b.distanceKm - a.distanceKm || b.count - a.count);

    const firstVisitCountries = [...firstVisits.entries()]
        .map(([code, name]) => ({ code, name }))
        .sort((a, b) => a.name.localeCompare(b.name));

    const peopleNames = includePeople
        ? [...new Set(
            includedTrips
                .flatMap(t => t.participants ?? [])
                .map(id => users.find(u => u.id === id || u.email?.toLowerCase() === String(id).toLowerCase()))
                .map(u => firstNameOf(u?.name))
                .filter(Boolean)
        )]
        : [];

    const photos = includeLocations
        ? includedTrips
            .map(t => ({ tripId: t.id, title: t.name, url: (t as { coverImage?: string }).coverImage || '' }))
            .filter(p => p.url.trim().length > 0)
            .slice(0, 6)
        : [];

    const notes: string[] = [];
    if (!includeDates) notes.push('Travel dates are hidden from this recap preview.');
    else if (intervals.length === 0 && includedTrips.length > 0) notes.push('Some included trips lack start/end dates; travel days omitted.');
    if (!includeLocations) notes.push('Specific place names are redacted for privacy.');

    const periodLabel = !includeDates
        ? 'Dates hidden'
        : options.template === 'annual' && activeYear
            ? `${activeYear}`
            : options.template === 'trip' && includedTrips[0]
                ? [isoDay(includedTrips[0].startDate), isoDay(includedTrips[0].endDate)].filter(Boolean).join(' – ') || 'Undated trip'
                : 'All recorded travels';

    const headline = options.template === 'annual' && activeYear
        ? `Your ${activeYear} in motion`
        : options.template === 'trip' && includedTrips[0]
            ? includedTrips[0].name
            : TEMPLATE_LABELS[options.template];

    return {
        template: options.template,
        templateLabel: TEMPLATE_LABELS[options.template],
        headline,
        periodLabel,
        totals: {
            trips: new Set(scopeLegs.map(l => l.tripId).concat(includedTrips.map(t => t.id))).size,
            journeys: scopeLegs.length,
            corridors: corridors.size,
            distanceKm: Math.round(totalDistKm),
            countriesCount: countryMap.size,
            placesCount: placeCounts.size,
            travelDays,
            earthOrbits: Number((totalDistKm / ORBIT_KM).toFixed(2)),
        },
        firstVisitCountries,
        mostVisitedPlaces,
        modeBreakdown,
        longestJourney: longest,
        geographicSpread: {
            northMost,
            southMost,
            eastMost,
            westMost,
            latSpanDeg: northMost && southMost ? Number((maxLat - minLat).toFixed(1)) : 0,
            lngSpanDeg: eastMost && westMost ? Number((maxLng - minLng).toFixed(1)) : 0,
        },
        candidateTrips,
        peopleNames,
        photos,
        notes,
    };
};
