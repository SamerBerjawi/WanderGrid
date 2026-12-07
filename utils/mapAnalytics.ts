import type { Trip } from '../types';
import { formatProperLocationName, airportRow } from '../services/geocoding';
import { canonicalCountryName, normalizeCountryCode } from '../services/countryRegistry';
import type { LngLat, MapLeg, MapModel, MapPlace, MapRoute } from '../components/new/map/mapModel';
import type { ScratchCityPin } from '../hooks/useExpeditionMapData';
import { footprintKg, formatKg } from './footprint';
import { isCostExcluded } from './tripPeople';
import { kmBetween } from './mapPoints';
import { isoDay, seasonOfIso, yearOfIso } from './mapFilters';
import { tripDays } from './tripsModel';

/**
 * Pure travel analytics layer builders for Analytics map mode (INT-03).
 * Every metric carries its definition, scope, and completeness counts; missing dates, costs,
 * or distances are surfaced honestly rather than padded with synthetic zeros.
 */

export type AnalyticsLayerId =
    | 'visit_density'
    | 'country_choropleth'
    | 'hub_analysis'
    | 'corridor_frequency'
    | 'time_spent'
    | 'distance_origin'
    | 'traveler_compare'
    | 'travel_patterns';

export interface AnalyticsMeta {
    id: AnalyticsLayerId;
    title: string;
    definition: string;
    scope: string;
    completeness: { known: number; total: number; note?: string };
}

const DAY_MS = 86_400_000;
const toUtcDayNumber = (iso: string): number => {
    const d = isoDay(iso);
    if (!d) return NaN;
    const [y, m, day] = d.split('-').map(Number);
    return Math.floor(Date.UTC(y, m - 1, day) / DAY_MS);
};

/** Overlap-deduplicated inclusive calendar day counter. */
export const mergeDateIntervals = (intervals: Array<[string, string]>): number => {
    const parsed: Array<[number, number]> = [];
    for (const [rawStart, rawEnd] of intervals) {
        const s = toUtcDayNumber(rawStart);
        const e = toUtcDayNumber(rawEnd || rawStart);
        if (Number.isNaN(s) || Number.isNaN(e) || e < s) continue;
        parsed.push([s, e]);
    }
    if (parsed.length === 0) return 0;
    parsed.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    let total = 0;
    let [curS, curE] = parsed[0];
    for (let i = 1; i < parsed.length; i += 1) {
        const [s, e] = parsed[i];
        if (s <= curE + 1) {
            if (e > curE) curE = e;
        } else {
            total += curE - curS + 1;
            curS = s;
            curE = e;
        }
    }
    total += curE - curS + 1;
    return total;
};

const countryCodesOfTrip = (trip: Trip): Array<{ code: string; name: string }> => {
    const out = new Map<string, string>();
    const add = (raw?: string | null, label?: string) => {
        const code = normalizeCountryCode(raw);
        if (!code || code === 'XX') return;
        if (!out.has(code)) out.set(code, canonicalCountryName(code, label || code));
    };
    add(trip.coordinates?.countryCode, trip.coordinates?.country);
    for (const loc of trip.locations || []) {
        add(loc.coordinates?.countryCode, loc.coordinates?.country);
    }
    for (const acc of trip.accommodations || []) {
        add(acc.coordinates?.countryCode, acc.coordinates?.country);
    }
    for (const tr of trip.transports || []) {
        if (tr.isLayover) continue;
        const origKey = (tr.origin || '').trim().toUpperCase();
        const destKey = (tr.destination || '').trim().toUpperCase();
        const origIso = (tr as any).originCountryCode || airportRow(origKey)?.iso || airportRow(origKey)?.countryCode;
        const destIso = (tr as any).destCountryCode || airportRow(destKey)?.iso || airportRow(destKey)?.countryCode;
        add(origIso);
        add(destIso);
    }
    return Array.from(out.entries()).map(([code, name]) => ({ code, name }));
};

export interface VisitDensityPoint {
    id: string;
    lng: number;
    lat: number;
    label: string;
    weight: number;
    tripCount: number;
}

export const computeVisitDensity = (
    trips: Trip[],
    visitedPlaces: ScratchCityPin[],
): { meta: AnalyticsMeta; points: VisitDensityPoint[] } => {
    const pts: VisitDensityPoint[] = [];
    const seenBuckets = new Set<string>();

    for (const pin of visitedPlaces) {
        const weight = Math.max(1, pin.tripIds.length);
        pts.push({
            id: pin.id,
            lng: pin.lng,
            lat: pin.lat,
            label: pin.name,
            weight,
            tripCount: pin.tripIds.length,
        });
        seenBuckets.add(`${pin.lat.toFixed(2)},${pin.lng.toFixed(2)}`);
    }

    for (const t of trips) {
        if (t.status === 'Cancelled') continue;
        const c = t.coordinates;
        if (c && Number.isFinite(c.lat) && Number.isFinite(c.lng)) {
            const key = `${c.lat.toFixed(2)},${c.lng.toFixed(2)}`;
            if (!seenBuckets.has(key)) {
                seenBuckets.add(key);
                pts.push({
                    id: `trip-pt:${t.id}`,
                    lng: c.lng,
                    lat: c.lat,
                    label: formatProperLocationName(t.location || t.name),
                    weight: 1,
                    tripCount: 1,
                });
            }
        }
    }

    const activeTrips = trips.filter(t => t.status !== 'Cancelled').length;
    return {
        meta: {
            id: 'visit_density',
            title: 'Visit density',
            definition: 'Confirmed city/place stops weighted by distinct recorded trips (excludes airport transits).',
            scope: 'Active non-cancelled trips and city pins',
            completeness: { known: pts.length, total: Math.max(pts.length, activeTrips), note: 'Points with verified coordinates' },
        },
        points: pts.sort((a, b) => b.weight - a.weight || a.label.localeCompare(b.label)),
    };
};

export type ChoroplethMetric = 'trips' | 'days' | 'visits';

export const computeCountryChoropleth = (
    trips: Trip[],
    visitedPlaces: ScratchCityPin[],
    metric: ChoroplethMetric = 'trips',
): {
    meta: AnalyticsMeta;
    metric: ChoroplethMetric;
    values: Record<string, number>;
    max: number;
    rows: Array<{ code: string; name: string; value: number }>;
} => {
    const activeTrips = trips.filter(t => t.status !== 'Cancelled');
    const tripIntervals = new Map<string, Array<[string, string]>>();
    const tripCounts = new Map<string, Set<string>>();
    const visitCounts = new Map<string, number>();
    const names = new Map<string, string>();

    for (const trip of activeTrips) {
        const s = isoDay(trip.startDate);
        const e = isoDay(trip.endDate) || s;
        for (const c of countryCodesOfTrip(trip)) {
            names.set(c.code, c.name);
            if (!tripCounts.has(c.code)) tripCounts.set(c.code, new Set());
            tripCounts.get(c.code)!.add(trip.id);
            if (s) {
                if (!tripIntervals.has(c.code)) tripIntervals.set(c.code, []);
                tripIntervals.get(c.code)!.push([s, e]);
            }
        }
    }

    for (const pin of visitedPlaces) {
        const code = normalizeCountryCode(pin.countryCode);
        if (!code || code === 'XX') continue;
        if (!names.has(code)) names.set(code, canonicalCountryName(code, code));
        visitCounts.set(code, (visitCounts.get(code) ?? 0) + Math.max(1, pin.tripIds.length));
    }

    const values: Record<string, number> = {};
    const rows: Array<{ code: string; name: string; value: number }> = [];
    let max = 0;

    for (const [code, name] of names.entries()) {
        const val = metric === 'days'
            ? mergeDateIntervals(tripIntervals.get(code) ?? [])
            : metric === 'visits'
                ? Math.max(visitCounts.get(code) ?? 0, tripCounts.get(code)?.size ?? 0)
                : (tripCounts.get(code)?.size ?? 0);
        if (val <= 0) continue;
        values[code] = val;
        if (val > max) max = val;
        rows.push({ code, name, value: val });
    }

    rows.sort((a, b) => b.value - a.value || a.name.localeCompare(b.name));

    const label = metric === 'days' ? 'calendar days (overlap-deduplicated)' : metric === 'visits' ? 'confirmed place visits' : 'recorded trips';
    return {
        meta: {
            id: 'country_choropleth',
            title: 'Country choropleth',
            definition: `Countries shaded by ${label}; unvisited countries stay uncolored (null, not 0).`,
            scope: 'Non-cancelled trips excluding layover-only airports',
            completeness: { known: rows.length, total: rows.length, note: metric === 'days' ? 'Excludes undated trips' : undefined },
        },
        metric,
        values,
        max,
        rows,
    };
};

export interface HubAnalysisRow {
    place: MapPlace;
    departures: number;
    arrivals: number;
    movements: number;
    corridors: number;
}

export const computeHubAnalysis = (model: MapModel): { meta: AnalyticsMeta; rows: HubAnalysisRow[] } => {
    const depMap = new Map<string, number>();
    const arrMap = new Map<string, number>();
    for (const l of model.legs) {
        depMap.set(l.origin, (depMap.get(l.origin) ?? 0) + 1);
        arrMap.set(l.destination, (arrMap.get(l.destination) ?? 0) + 1);
    }

    const allPlaces = [...model.airports, ...model.places];
    const rows: HubAnalysisRow[] = allPlaces.map(place => {
        const ids = place.memberIds?.length ? place.memberIds : [place.id];
        let departures = 0;
        let arrivals = 0;
        for (const id of ids) {
            departures += depMap.get(id) ?? 0;
            arrivals += arrMap.get(id) ?? 0;
        }
        const idSet = new Set(ids);
        const corridors = model.routes.filter(r => idSet.has(r.origin) || idSet.has(r.destination)).length;
        return {
            place,
            departures,
            arrivals,
            movements: departures + arrivals,
            corridors,
        };
    }).sort((a, b) => b.movements - a.movements || b.corridors - a.corridors || a.place.label.localeCompare(b.place.label));

    return {
        meta: {
            id: 'hub_analysis',
            title: 'Hub analysis',
            definition: 'Airports and cities ranked by total inbound + outbound transport legs and connected corridors.',
            scope: 'Current filtered map model',
            completeness: { known: rows.length, total: rows.length },
        },
        rows,
    };
};

export const computeCorridorFrequency = (model: MapModel): { meta: AnalyticsMeta; rows: MapRoute[] } => {
    const rows = [...model.routes].sort((a, b) => b.count - a.count || b.distanceKm - a.distanceKm);
    return {
        meta: {
            id: 'corridor_frequency',
            title: 'Corridor frequency',
            definition: 'Unique origin–destination corridors ranked by leg frequency and direction breakdown.',
            scope: 'Current filtered map model',
            completeness: { known: rows.length, total: rows.length },
        },
        rows,
    };
};

export const computeTimeSpent = (trips: Trip[]): {
    meta: AnalyticsMeta;
    rows: Array<{ code: string; name: string; days: number; tripsCount: number }>;
    undatedTripsCount: number;
} => {
    const activeTrips = trips.filter(t => t.status !== 'Cancelled');
    let undatedTripsCount = 0;
    const intervalsByCode = new Map<string, Array<[string, string]>>();
    const tripsByCode = new Map<string, Set<string>>();
    const names = new Map<string, string>();

    for (const t of activeTrips) {
        const s = isoDay(t.startDate);
        const e = isoDay(t.endDate) || s;
        if (!s) {
            undatedTripsCount += 1;
            continue;
        }
        for (const c of countryCodesOfTrip(t)) {
            names.set(c.code, c.name);
            if (!intervalsByCode.has(c.code)) intervalsByCode.set(c.code, []);
            intervalsByCode.get(c.code)!.push([s, e]);
            if (!tripsByCode.has(c.code)) tripsByCode.set(c.code, new Set());
            tripsByCode.get(c.code)!.add(t.id);
        }
    }

    const rows = Array.from(names.entries()).map(([code, name]) => ({
        code,
        name,
        days: mergeDateIntervals(intervalsByCode.get(code) ?? []),
        tripsCount: tripsByCode.get(code)?.size ?? 0,
    })).filter(r => r.days > 0).sort((a, b) => b.days - a.days || a.name.localeCompare(b.name));

    return {
        meta: {
            id: 'time_spent',
            title: 'Time spent by country',
            definition: 'Calendar days covered by dated non-cancelled trips per country with overlapping intervals merged.',
            scope: 'Dated non-cancelled trips',
            completeness: {
                known: activeTrips.length - undatedTripsCount,
                total: activeTrips.length,
                note: undatedTripsCount > 0 ? `${undatedTripsCount} undated trips excluded` : undefined,
            },
        },
        rows,
        undatedTripsCount,
    };
};

const EARTH_RADIUS_KM = 6371;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

const destinationPoint = (origin: LngLat, distanceKm: number, bearingDeg: number): LngLat => {
    const lat1 = toRad(origin[1]);
    const lon1 = toRad(origin[0]);
    const brng = toRad(bearingDeg);
    const angular = distanceKm / EARTH_RADIUS_KM;
    const lat2 = Math.asin(
        Math.sin(lat1) * Math.cos(angular) + Math.cos(lat1) * Math.sin(angular) * Math.cos(brng),
    );
    const lon2 = lon1 + Math.atan2(
        Math.sin(brng) * Math.sin(angular) * Math.cos(lat1),
        Math.cos(angular) - Math.sin(lat1) * Math.sin(lat2),
    );
    return [((toDeg(lon2) + 540) % 360) - 180, Math.max(-85, Math.min(85, toDeg(lat2)))];
};

const unwrapRing = (coords: LngLat[]): LngLat[] => {
    if (coords.length === 0) return coords;
    const out: LngLat[] = [coords[0]];
    for (let i = 1; i < coords.length; i += 1) {
        let [x, y] = coords[i];
        const prev = out[i - 1][0];
        while (x - prev > 180) x -= 360;
        while (x - prev < -180) x += 360;
        out.push([x, y]);
    }
    return out;
};

export const computeDistanceRings = (
    origin: LngLat,
    originLabel: string,
    model: MapModel,
    radiiKm: number[] = [500, 1500, 3000, 6000, 10000],
): {
    meta: AnalyticsMeta;
    geojson: GeoJSON.FeatureCollection;
    bands: Array<{ radiusKm: number; placesCount: number; legsTouchingCount: number }>;
} => {
    const seenCoord = new Set<string>();
    const places: MapPlace[] = [];
    for (const p of [...model.airports, ...model.places]) {
        const k = `${p.coords[1].toFixed(2)},${p.coords[0].toFixed(2)}`;
        if (seenCoord.has(k)) continue;
        seenCoord.add(k);
        places.push(p);
    }
    const sortedRadii = [...radiiKm].filter(r => Number.isFinite(r) && r > 0).sort((a, b) => a - b);

    const features: GeoJSON.Feature[] = sortedRadii.map(radiusKm => {
        const ring: LngLat[] = [];
        for (let step = 0; step <= 48; step += 1) {
            ring.push(destinationPoint(origin, radiusKm, (step / 48) * 360));
        }
        return {
            type: 'Feature',
            properties: { radiusKm, label: `${radiusKm.toLocaleString('en-US')} km` },
            geometry: { type: 'LineString', coordinates: unwrapRing(ring) },
        };
    });

    const bands = sortedRadii.map((radiusKm, i) => {
        const minR = i === 0 ? 0 : sortedRadii[i - 1];
        const placesCount = places.filter(p => {
            const d = kmBetween(origin, p.coords);
            return d > minR && d <= radiusKm;
        }).length;
        const legsTouchingCount = model.legs.filter(l => {
            const dFrom = kmBetween(origin, l.from);
            const dTo = kmBetween(origin, l.to);
            const d = Math.max(dFrom, dTo);
            return d > minR && d <= radiusKm;
        }).length;
        return { radiusKm, placesCount, legsTouchingCount };
    });

    return {
        meta: {
            id: 'distance_origin',
            title: `Distance rings from ${originLabel}`,
            definition: 'Great-circle geodesic distance bands (WGS84 sphere) from the selected point.',
            scope: 'User-selected origin and visible destinations',
            completeness: { known: places.length, total: places.length },
        },
        geojson: { type: 'FeatureCollection', features },
        bands,
    };
};

export interface TravelPatternsSummary {
    meta: AnalyticsMeta;
    seasons: Array<{ season: 'spring' | 'summer' | 'autumn' | 'winter'; label: string; count: number }>;
    years: Array<{ year: string; legs: number; distanceKm: number }>;
    continents: Array<{ continent: string; count: number }>;
    farthestLeg: MapLeg | null;
    longestTrip: { trip: Trip; days: number } | null;
    mostFrequentPlace: MapPlace | null;
    co2TotalKg: number;
    co2Formatted: string;
    co2UnknownLegs: number;
    totalBookedCost: number | null;
    costedTripsCount: number;
    totalTripsCount: number;
    currency: string;
}

export const computeTravelPatterns = (
    trips: Trip[],
    model: MapModel,
    continentsMap: Map<string, string> | null = null,
    currency: string = 'USD',
): TravelPatternsSummary => {
    const activeTrips = trips.filter(t => t.status !== 'Cancelled');
    const seasonMap: Record<'spring' | 'summer' | 'autumn' | 'winter', number> = {
        spring: 0, summer: 0, autumn: 0, winter: 0,
    };
    const yearMap = new Map<string, { legs: number; distanceKm: number }>();

    let co2TotalKg = 0;
    let co2UnknownLegs = 0;
    let farthestLeg: MapLeg | null = null;

    for (const l of model.legs) {
        const s = seasonOfIso(l.date);
        if (s) seasonMap[s] += 1;
        const y = yearOfIso(l.date);
        if (y) {
            const cur = yearMap.get(y) ?? { legs: 0, distanceKm: 0 };
            cur.legs += 1;
            cur.distanceKm += Math.round(l.distanceKm || 0);
            yearMap.set(y, cur);
        }
        if (!farthestLeg || (l.distanceKm || 0) > (farthestLeg.distanceKm || 0)) {
            farthestLeg = l;
        }
        if (l.distanceKm > 0) {
            const trStub = {
                mode: l.rawMode as any,
                distance: l.distanceKm,
                travelClass: undefined,
            };
            co2TotalKg += footprintKg(trStub as any);
        } else {
            co2UnknownLegs += 1;
        }
    }

    let longestTrip: { trip: Trip; days: number } | null = null;
    let totalBookedCost = 0;
    let costedTripsCount = 0;

    const continentCounts = new Map<string, number>();

    for (const t of activeTrips) {
        const d = tripDays(t);
        if (d > 0 && (!longestTrip || d > longestTrip.days)) {
            longestTrip = { trip: t, days: d };
        }

        if (continentsMap && continentsMap.size > 0) {
            const seenContinents = new Set<string>();
            for (const c of countryCodesOfTrip(t)) {
                const cont = continentsMap.get(c.code) || (c.code.startsWith('GB-') ? continentsMap.get('GB') : undefined);
                if (cont) seenContinents.add(cont);
            }
            for (const cont of seenContinents) {
                continentCounts.set(cont, (continentCounts.get(cont) ?? 0) + 1);
            }
        }

        let tripCost = 0;
        let hasCost = false;
        if (!t.excludeCostsFromAnalytics) {
            for (const tr of t.transports || []) {
                if (typeof tr.cost === 'number' && tr.cost > 0 && !isCostExcluded(tr, t)) {
                    tripCost += tr.cost;
                    hasCost = true;
                }
            }
            for (const acc of t.accommodations || []) {
                if (typeof acc.cost === 'number' && acc.cost > 0 && !isCostExcluded(acc, t)) {
                    tripCost += acc.cost;
                    hasCost = true;
                }
            }
            for (const act of t.activities || []) {
                if (typeof act.cost === 'number' && act.cost > 0 && !isCostExcluded(act, t)) {
                    tripCost += act.cost;
                    hasCost = true;
                }
            }
            for (const exp of t.expenses || []) {
                if (typeof exp.amount === 'number' && exp.amount > 0 && !isCostExcluded(exp, t)) {
                    tripCost += exp.amount;
                    hasCost = true;
                }
            }
        }
        if (hasCost) {
            totalBookedCost += tripCost;
            costedTripsCount += 1;
        }
    }

    const mostFrequentPlace = [...model.airports, ...model.places]
        .sort((a, b) => b.count - a.count)[0] ?? null;

    return {
        meta: {
            id: 'travel_patterns',
            title: 'Travel patterns & sustainability',
            definition: 'Seasonality, annual totals, continents, records, trip-level booked costs, and ballpark DEFRA/EEA CO2e estimates.',
            scope: 'Filtered trips and legs (CO2 excludes radiative forcing)',
            completeness: {
                known: model.legs.length - co2UnknownLegs,
                total: model.legs.length,
                note: co2UnknownLegs > 0 ? `${co2UnknownLegs} legs lack distance for CO2` : undefined,
            },
        },
        seasons: [
            { season: 'spring', label: 'Spring', count: seasonMap.spring },
            { season: 'summer', label: 'Summer', count: seasonMap.summer },
            { season: 'autumn', label: 'Autumn', count: seasonMap.autumn },
            { season: 'winter', label: 'Winter', count: seasonMap.winter },
        ],
        years: Array.from(yearMap.entries())
            .map(([year, v]) => ({ year, legs: v.legs, distanceKm: v.distanceKm }))
            .sort((a, b) => b.year.localeCompare(a.year)),
        continents: Array.from(continentCounts.entries())
            .map(([continent, count]) => ({ continent, count }))
            .sort((a, b) => b.count - a.count || a.continent.localeCompare(b.continent)),
        farthestLeg,
        longestTrip,
        mostFrequentPlace,
        co2TotalKg: Math.round(co2TotalKg),
        co2Formatted: formatKg(Math.round(co2TotalKg)),
        co2UnknownLegs,
        totalBookedCost: costedTripsCount > 0 ? Math.round(totalBookedCost) : null,
        costedTripsCount,
        totalTripsCount: activeTrips.length,
        currency,
    };
};
