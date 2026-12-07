import type { Trip, User } from '../types';
import { getAirport, type AirportRef } from '../services/airportIndex';
import { airportRow } from '../services/geocoding';
import { normalizeCountryCode } from '../services/countryRegistry';
import { placeMatchesRoute, type GeometryProvenance, type MapLeg, type MapModel, type MapPlace, type MapRoute } from '../components/new/map/mapModel';
import type { ScratchCityPin } from '../hooks/useExpeditionMapData';
import { isPastTrip, todayISO, tripDays } from './tripsModel';
import { personName } from './tripPeople';
import { isoDay } from './mapFilters';

/**
 * Pure intelligence builders for map detail sheets (UX-05).
 * Reads only verified records; missing dates, metadata, and counts remain null rather than invented.
 */

export interface CountryIntelTrip {
    trip: Trip;
    phase: 'past' | 'upcoming' | 'planning';
    transitOnly: boolean;
    firstDate: string | null;
    lastDate: string | null;
    days: number;
}

export interface CountryIntel {
    code: string;
    name: string;
    pastTrips: CountryIntelTrip[];
    upcomingTrips: CountryIntelTrip[];
    planningTrips: CountryIntelTrip[];
    confirmedTripCount: number;
    transitOnlyTripCount: number;
    firstVisitDate: string | null;
    lastVisitDate: string | null;
    travelDays: number | null;
    cities: ScratchCityPin[];
    travelers: Array<{ id: string; name: string }>;
}

const airportIsoOf = (raw?: string | null): string => {
    const key = (raw || '').trim().toUpperCase();
    if (!key) return '';
    const ref = getAirport(key);
    if (ref?.countryCode) return normalizeCountryCode(ref.countryCode);
    const row = airportRow(key);
    return row ? normalizeCountryCode(row.iso || row.countryCode) : '';
};

const foldName = (v?: string): string => (v || '').trim().toLowerCase();

const legTouchesCountry = (tr: any, upperCode: string, upperName: string): { matched: boolean; layover: boolean } => {
    const origCode = tr.originCountryCode
        ? normalizeCountryCode(tr.originCountryCode)
        : airportIsoOf(tr.origin);
    const destCode = tr.destCountryCode
        ? normalizeCountryCode(tr.destCountryCode)
        : airportIsoOf(tr.destination);
    const origMatch = origCode === upperCode || (upperName && foldName(tr.origin) === upperName);
    const destMatch = destCode === upperCode || (upperName && foldName(tr.destination) === upperName);
    if (!origMatch && !destMatch) return { matched: false, layover: false };
    return { matched: true, layover: tr.isLayover === true || tr.layover === true };
};

export const buildCountryIntel = (
    code: string,
    name: string,
    trips: Trip[],
    visitedPlaces: ScratchCityPin[],
    users: User[] = [],
    today: string = todayISO(),
): CountryIntel => {
    const upperCode = normalizeCountryCode(code);
    const foldedCountryName = foldName(name);

    const cities = (visitedPlaces || [])
        .filter(p => normalizeCountryCode(p.countryCode) === upperCode)
        .sort((a, b) => b.tripIds.length - a.tripIds.length || a.name.localeCompare(b.name));
    const cityTripIds = new Set(cities.flatMap(c => c.tripIds));

    const pastTrips: CountryIntelTrip[] = [];
    const upcomingTrips: CountryIntelTrip[] = [];
    const planningTrips: CountryIntelTrip[] = [];
    const travelerMap = new Map<string, string>();

    for (const trip of trips || []) {
        if (trip.status === 'Cancelled') continue;

        const matchesPin = cityTripIds.has(trip.id);
        const matchesCoord = normalizeCountryCode(trip.coordinates?.countryCode) === upperCode;
        const matchesStop = (trip.locations || []).some(
            loc => normalizeCountryCode(loc.coordinates?.countryCode) === upperCode || (foldedCountryName && foldName(loc.coordinates?.country) === foldedCountryName)
        );
        const matchesAcc = (trip.accommodations || []).some(
            acc => normalizeCountryCode(acc.coordinates?.countryCode) === upperCode || (foldedCountryName && foldName(acc.coordinates?.country) === foldedCountryName)
        );
        const matchesLocLabel = Boolean(
            foldedCountryName && trip.location && foldName(trip.location).includes(foldedCountryName)
        );

        const legHits = (trip.transports || [])
            .map(tr => ({ tr, ...legTouchesCountry(tr, upperCode, foldedCountryName) }))
            .filter(h => h.matched);

        const hasConfirmedNonTransit = matchesPin || matchesCoord || matchesStop || matchesAcc || matchesLocLabel || legHits.some(h => !h.layover);
        const matched = hasConfirmedNonTransit || legHits.length > 0;
        if (!matched) continue;

        const transitOnly = !hasConfirmedNonTransit && legHits.length > 0 && legHits.every(h => h.layover);

        const phase: 'past' | 'upcoming' | 'planning' = isPastTrip(trip, today)
            ? 'past'
            : trip.status === 'Planning'
                ? 'planning'
                : 'upcoming';

        const dated = [
            isoDay(trip.startDate),
            isoDay(trip.endDate),
            ...legHits.flatMap(h => [isoDay(h.tr.departureDate), isoDay(h.tr.arrivalDate)]),
        ].filter(Boolean).sort();

        const entry: CountryIntelTrip = {
            trip,
            phase,
            transitOnly,
            firstDate: dated[0] ?? null,
            lastDate: dated[dated.length - 1] ?? null,
            days: tripDays(trip),
        };

        if (phase === 'past') pastTrips.push(entry);
        else if (phase === 'planning') planningTrips.push(entry);
        else upcomingTrips.push(entry);

        for (const pid of trip.participants || []) {
            if (!pid || travelerMap.has(pid)) continue;
            travelerMap.set(pid, personName(pid, trip, users));
        }
        for (const comp of trip.companions || []) {
            if (comp.isPayerOnly || !comp.id || travelerMap.has(comp.id)) continue;
            travelerMap.set(comp.id, comp.name);
        }
    }

    const byNewest = (a: CountryIntelTrip, b: CountryIntelTrip) => (b.lastDate || '').localeCompare(a.lastDate || '');
    pastTrips.sort(byNewest);
    upcomingTrips.sort((a, b) => (a.firstDate || '9999').localeCompare(b.firstDate || '9999'));
    planningTrips.sort(byNewest);

    const confirmedPastDates = pastTrips
        .filter(t => !t.transitOnly)
        .flatMap(t => [t.firstDate, t.lastDate])
        .filter((d): d is string => Boolean(d))
        .sort();

    const confirmedTrips = [...pastTrips, ...upcomingTrips, ...planningTrips].filter(t => !t.transitOnly);
    const transitOnlyTripCount = [...pastTrips, ...upcomingTrips, ...planningTrips].filter(t => t.transitOnly).length;

    const datedPastDays = pastTrips.filter(t => !t.transitOnly && t.days > 0).reduce((s, t) => s + t.days, 0);

    return {
        code: upperCode,
        name,
        pastTrips,
        upcomingTrips,
        planningTrips,
        confirmedTripCount: confirmedTrips.length,
        transitOnlyTripCount,
        firstVisitDate: confirmedPastDates[0] ?? null,
        lastVisitDate: confirmedPastDates[confirmedPastDates.length - 1] ?? null,
        travelDays: datedPastDays > 0 ? datedPastDays : null,
        cities,
        travelers: Array.from(travelerMap.entries())
            .map(([id, label]) => ({ id, name: label }))
            .sort((a, b) => a.name.localeCompare(b.name)),
    };
};

export interface AirportIntel {
    airportRef: AirportRef | null;
    memberRefs: Array<{ id: string; ref: AirportRef | null }>;
    departures: number;
    arrivals: number;
    distinctJourneys: number;
    carriers: Array<{ name: string; count: number }>;
    firstDate: string | null;
    lastDate: string | null;
    topCorridors: MapRoute[];
}

export const buildAirportIntel = (place: MapPlace, model: MapModel): AirportIntel => {
    const memberSet = new Set(place.memberIds?.length ? place.memberIds : [place.id]);
    const airportRef = !place.isCluster ? (getAirport(place.id) ?? null) : null;
    const memberRefs = (place.members ?? []).map(m => ({ id: m.id, ref: getAirport(m.id) ?? null }));

    let departures = 0;
    let arrivals = 0;
    const seenLegKeys = new Set<string>();
    const carrierCounts = new Map<string, number>();
    const dates: string[] = [];

    for (const leg of model.legs) {
        const isDep = memberSet.has(leg.origin);
        const isArr = memberSet.has(leg.destination);
        if (!isDep && !isArr) continue;
        if (isDep) departures += 1;
        if (isArr) arrivals += 1;
        if (!seenLegKeys.has(leg.key)) {
            seenLegKeys.add(leg.key);
            const carrier = leg.provider?.trim();
            if (carrier) carrierCounts.set(carrier, (carrierCounts.get(carrier) ?? 0) + 1);
            const day = isoDay(leg.date);
            if (day) dates.push(day);
        }
    }

    dates.sort();
    const carriers = Array.from(carrierCounts.entries())
        .map(([name, count]) => ({ name, count }))
        .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));

    const topCorridors = model.routes
        .filter(r => placeMatchesRoute(place, r))
        .sort((a, b) => b.count - a.count);

    return {
        airportRef,
        memberRefs,
        departures,
        arrivals,
        distinctJourneys: seenLegKeys.size,
        carriers,
        firstDate: dates[0] ?? null,
        lastDate: dates[dates.length - 1] ?? null,
        topCorridors,
    };
};

export interface RouteIntelVariant {
    id: string;
    label: string;
    count: number;
    distanceKm: number;
    provenance: GeometryProvenance;
    waypointCount: number;
    hasRecordedTrack: boolean;
    isPartialTrack: boolean;
    trackPointCount: number;
}

export interface RouteIntel {
    allLegs: MapLeg[];
    forwardLegs: MapLeg[];
    reverseLegs: MapLeg[];
    operators: Array<{ name: string; count: number }>;
    firstDate: string | null;
    lastDate: string | null;
    distinctTrips: number;
    provenanceLabel: string;
    pathVariantSummaries: RouteIntelVariant[];
}

export const buildRouteIntel = (route: MapRoute): RouteIntel => {
    const byNewest = (a: MapLeg, b: MapLeg) => (b.date || '').localeCompare(a.date || '');
    const allLegs = [...route.legs].sort(byNewest);
    const forwardLegs = allLegs.filter(l => l.origin === route.origin);
    const reverseLegs = allLegs.filter(l => l.origin !== route.origin);

    const operatorCounts = new Map<string, number>();
    const dates: string[] = [];
    const tripIds = new Set<string>();

    for (const l of allLegs) {
        if (l.sourceId) tripIds.add(l.sourceId);
        else if (l.tripId) tripIds.add(l.tripId);
        const op = l.provider?.trim();
        if (op) operatorCounts.set(op, (operatorCounts.get(op) ?? 0) + 1);
        const day = isoDay(l.date);
        if (day) dates.push(day);
    }

    dates.sort();

    const provenanceLabel = route.geometryProvenance === 'recorded'
        ? (route.isPartialTrack ? 'Partial recorded track' : 'Recorded track')
        : route.geometryProvenance === 'calculated'
            ? 'Routed path'
            : 'Great-circle estimate';

    const pathVariantSummaries: RouteIntelVariant[] = (route.pathVariants ?? []).map((v, idx) => ({
        id: v.id,
        label: v.track?.length
            ? (v.isPartialTrack ? `Partial recorded path ${idx + 1}` : `Recorded path ${idx + 1}`)
            : v.waypoints?.length
                ? `Via ${v.waypoints.length} ${v.waypoints.length === 1 ? 'stop' : 'stops'}`
                : `Standard path ${idx + 1}`,
        count: v.count,
        distanceKm: Math.round(v.distanceKm),
        provenance: v.geometryProvenance,
        waypointCount: v.waypoints?.length ?? 0,
        hasRecordedTrack: Boolean(v.track && v.track.length >= 2),
        isPartialTrack: Boolean(v.isPartialTrack),
        trackPointCount: v.trackPointCount ?? v.track?.length ?? 0,
    }));

    return {
        allLegs,
        forwardLegs,
        reverseLegs,
        operators: Array.from(operatorCounts.entries())
            .map(([name, count]) => ({ name, count }))
            .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)),
        firstDate: dates[0] ?? null,
        lastDate: dates[dates.length - 1] ?? null,
        distinctTrips: route.distinctTripCount ?? tripIds.size,
        provenanceLabel,
        pathVariantSummaries,
    };
};
