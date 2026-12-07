import type { Transport, Trip, User } from '../types';
import { airportRow } from '../services/geocoding';
import { normalizeCountryCode } from '../services/countryRegistry';
import { buildMapModel } from '../components/new/map/mapModel';
import { personName } from './tripPeople';
import { todayISO } from './tripsModel';

/**
 * Traveler scoping and comparison helpers (INT-02).
 * Strictly honors explicit passenger/participant attribution; never silently assigns
 * standalone flights, standalone road trips, or unattributed Atlas records to a member.
 */

export type TravelerViewMode = 'workspace' | 'shared' | 'compare' | 'selected';
export type RouteOwnerTag = 'a' | 'b' | 'shared';

export interface TravelerFilterResult {
    trips: Trip[];
    unattributedTrips: number;
    unattributedLegs: number;
}

export interface TravelerComparisonStats {
    legs: number;
    corridors: number;
    distanceKm: number;
    trips: number;
}

export interface TravelerComparisonResult {
    memberAId: string;
    memberBId: string;
    memberAName: string;
    memberBName: string;
    routeOwnership: Record<string, RouteOwnerTag>;
    statsA: TravelerComparisonStats;
    statsB: TravelerComparisonStats;
    sharedStats: TravelerComparisonStats;
    overlapCountries: string[];
    onlyACountries: string[];
    onlyBCountries: string[];
    unattributedLegs: number;
    atlasLimitationNote: string;
}

export const attributeTripMembers = (trip: Trip, tr?: Transport): string[] => {
    if (tr && Array.isArray(tr.passengers) && tr.passengers.length > 0) {
        return Array.from(new Set(tr.passengers.filter(Boolean)));
    }
    if (Array.isArray(trip.participants) && trip.participants.length > 0) {
        return Array.from(new Set(trip.participants.filter(Boolean)));
    }
    return [];
};

const matchesMemberSelection = (members: string[], targetIds: string[], match: 'any' | 'all'): boolean => {
    if (targetIds.length === 0) return true;
    if (members.length === 0) return false;
    const set = new Set(members);
    return match === 'all' ? targetIds.every(id => set.has(id)) : targetIds.some(id => set.has(id));
};

export const filterTripsByTravelerScope = (
    trips: Trip[],
    scope: { mode: 'workspace' | 'shared' | 'selected'; memberIds?: string[]; match?: 'any' | 'all' },
): TravelerFilterResult => {
    const out: Trip[] = [];
    let unattributedTrips = 0;
    let unattributedLegs = 0;
    const memberIds = scope.memberIds ?? [];
    const match = scope.match ?? 'any';

    for (const trip of trips || []) {
        if (trip.status === 'Cancelled') continue;
        const transports = trip.transports || [];

        if (transports.length === 0) {
            const members = attributeTripMembers(trip);
            if (members.length === 0) unattributedTrips += 1;
            if (scope.mode === 'workspace') {
                out.push(trip);
            } else if (scope.mode === 'shared' && members.length >= 2) {
                out.push(trip);
            } else if (scope.mode === 'selected' && matchesMemberSelection(members, memberIds, match)) {
                out.push(trip);
            }
            continue;
        }

        const keptLegs: Transport[] = [];
        for (const tr of transports) {
            const members = attributeTripMembers(trip, tr);
            if (members.length === 0) unattributedLegs += 1;
            if (scope.mode === 'workspace') {
                keptLegs.push(tr);
            } else if (scope.mode === 'shared') {
                if (members.length >= 2) keptLegs.push(tr);
            } else if (matchesMemberSelection(members, memberIds, match)) {
                keptLegs.push(tr);
            }
        }

        if (keptLegs.length > 0) {
            out.push(keptLegs.length === transports.length ? trip : { ...trip, transports: keptLegs });
        }
    }

    return { trips: out, unattributedTrips, unattributedLegs };
};

const countriesForTrips = (trips: Trip[]): Set<string> => {
    const set = new Set<string>();
    const addCode = (c?: string | null) => {
        const clean = normalizeCountryCode(c);
        if (clean && clean !== 'XX') set.add(clean);
    };
    const airportIso = (raw?: string) => {
        const key = (raw || '').trim().toUpperCase();
        if (!key) return '';
        const row = airportRow(key);
        return row?.iso || row?.countryCode || '';
    };
    for (const t of trips) {
        addCode(t.coordinates?.countryCode);
        for (const l of t.locations || []) addCode(l.coordinates?.countryCode);
        for (const tr of t.transports || []) {
            addCode((tr as any).originCountryCode || airportIso(tr.origin));
            addCode((tr as any).destCountryCode || airportIso(tr.destination));
        }
    }
    return set;
};

export const compareTwoTravelers = (
    trips: Trip[],
    memberAId: string,
    memberBId: string,
    users: User[] = [],
    today: string = todayISO(),
): TravelerComparisonResult => {
    const memberAName = personName(memberAId, undefined, users) || memberAId;
    const memberBName = personName(memberBId, undefined, users) || memberBId;

    const scopeA = filterTripsByTravelerScope(trips, { mode: 'selected', memberIds: [memberAId], match: 'any' });
    const scopeB = filterTripsByTravelerScope(trips, { mode: 'selected', memberIds: [memberBId], match: 'any' });
    const scopeShared = filterTripsByTravelerScope(trips, { mode: 'selected', memberIds: [memberAId, memberBId], match: 'all' });

    const modelA = buildMapModel(scopeA.trips, { mode: 'all', groupAirports: false, today });
    const modelB = buildMapModel(scopeB.trips, { mode: 'all', groupAirports: false, today });
    const modelShared = buildMapModel(scopeShared.trips, { mode: 'all', groupAirports: false, today });

    const idsA = new Set(modelA.routes.map(r => r.id));
    const idsB = new Set(modelB.routes.map(r => r.id));
    const routeOwnership: Record<string, RouteOwnerTag> = {};

    for (const id of idsA) {
        routeOwnership[id] = idsB.has(id) ? 'shared' : 'a';
    }
    for (const id of idsB) {
        if (!idsA.has(id)) routeOwnership[id] = 'b';
    }

    const cA = countriesForTrips(scopeA.trips);
    const cB = countriesForTrips(scopeB.trips);
    const overlapCountries = Array.from(cA).filter(c => cB.has(c)).sort();
    const onlyACountries = Array.from(cA).filter(c => !cB.has(c)).sort();
    const onlyBCountries = Array.from(cB).filter(c => !cA.has(c)).sort();

    return {
        memberAId,
        memberBId,
        memberAName,
        memberBName,
        routeOwnership,
        statsA: {
            legs: modelA.legs.length,
            corridors: modelA.routes.length,
            distanceKm: modelA.totals.distanceKm,
            trips: new Set(scopeA.trips.map(t => t.id)).size,
        },
        statsB: {
            legs: modelB.legs.length,
            corridors: modelB.routes.length,
            distanceKm: modelB.totals.distanceKm,
            trips: new Set(scopeB.trips.map(t => t.id)).size,
        },
        sharedStats: {
            legs: modelShared.legs.length,
            corridors: modelShared.routes.length,
            distanceKm: modelShared.totals.distanceKm,
            trips: new Set(scopeShared.trips.map(t => t.id)).size,
        },
        overlapCountries,
        onlyACountries,
        onlyBCountries,
        unattributedLegs: scopeA.unattributedLegs,
        atlasLimitationNote:
            'Manual Atlas country entries do not store per-traveler attribution; comparison uses explicitly attributed trip & leg records only.',
    };
};
