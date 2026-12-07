import type { CountryResidenceStatus, Trip } from '../types';
import { buildMapModel, type MapLeg, type MapRoute } from '../components/new/map/mapModel';
import { countScratchCountries, scratchKindOf, asStatusList, type ScratchToggles } from '../components/new/map/mapScratch';

/**
 * Single authoritative metrics model (MAP-11): tab badges, summary strip, detail sheets, and replay
 * all derive counts and distances from `buildMapModel` + `countScratchCountries` so they never diverge.
 */

export interface ModeMetrics {
    count: number;
    eligibleLegs: number;
    drawableLegs: number;
    missingGeometryLegs: number;
    uniqueCorridors: number;
    distinctTrips: number;
    totalDistanceKm: number;
    unknownDistanceLegs: number;
    distanceStr: string;
}

export interface ScratchMetrics {
    count: number;
    visitedCount: number;
    livedCount: number;
    layoverCount: number;
    wishlistCount: number;
    onlyVisitedAndLived: boolean;
    distanceStr: string;
}

export interface MapMetricsSummary {
    all: ModeMetrics;
    flights: ModeMetrics;
    land_sea: ModeMetrics;
    none: ModeMetrics;
    scratch: ScratchMetrics;
    activeSectorsCount: number;
    totalDistanceKm: number;
}

const summarizeMode = (
    legs: MapLeg[],
    routes: MapRoute[],
    missingGeometryLegs: number,
): ModeMetrics => {
    const drawableLegs = legs.length;
    const totalDistanceKm = Math.round(legs.reduce((sum, l) => sum + (l.distanceKm || 0), 0));
    const unknownDistanceLegs = legs.filter(l => l.distanceProvenance === 'unknown' || !l.distanceKnown).length;
    const distinctTrips = new Set(legs.map(l => l.tripId)).size;
    return {
        count: drawableLegs,
        eligibleLegs: drawableLegs + missingGeometryLegs,
        drawableLegs,
        missingGeometryLegs,
        uniqueCorridors: routes.length,
        distinctTrips,
        totalDistanceKm,
        unknownDistanceLegs,
        distanceStr: `${totalDistanceKm.toLocaleString('en-US')} km`,
    };
};

export const computeScratchMetrics = (
    visitedCountryCodes: string[],
    countryStatusesByCode: Record<string, CountryResidenceStatus[] | CountryResidenceStatus>,
    toggles: ScratchToggles,
): ScratchMetrics => {
    const visited = new Set(visitedCountryCodes.map(c => c.trim().toUpperCase()).filter(c => c && c !== 'XX'));
    const statusByKey = new Map<string, CountryResidenceStatus[]>();
    Object.entries(countryStatusesByCode).forEach(([rawKey, val]) => {
        const key = rawKey.trim().toUpperCase();
        if (!key || key === 'XX') return;
        statusByKey.set(key, asStatusList(val));
    });

    const keys = new Set<string>([...visited, ...statusByKey.keys()]);
    let visitedCount = 0;
    let livedCount = 0;
    let layoverCount = 0;
    let wishlistCount = 0;

    keys.forEach(key => {
        const statuses = statusByKey.get(key) ?? [];
        const kind = scratchKindOf(statuses, visited.has(key), toggles);
        if (kind === 'lived') livedCount += 1;
        else if (kind === 'visited') visitedCount += 1;
        else if (kind === 'layover') layoverCount += 1;
        else if (kind === 'wishlist') wishlistCount += 1;
    });

    const count = countScratchCountries(visitedCountryCodes, countryStatusesByCode, toggles);
    const onlyVisitedAndLived = layoverCount === 0 && wishlistCount === 0;
    const label = onlyVisitedAndLived ? 'visited' : 'countries';
    return {
        count,
        visitedCount,
        livedCount,
        layoverCount,
        wishlistCount,
        onlyVisitedAndLived,
        distanceStr: `${count} ${label}`,
    };
};

export const computeMapMetrics = (
    trips: Trip[],
    scratch: {
        visitedCountryCodes: string[];
        countryStatusesByCode: Record<string, CountryResidenceStatus[] | CountryResidenceStatus>;
        toggles: ScratchToggles;
    },
    options?: { groupAirports?: boolean; today?: string },
): MapMetricsSummary => {
    const modelAll = buildMapModel(trips, {
        mode: 'all',
        groupAirports: options?.groupAirports ?? false,
        today: options?.today,
    });
    const missingByMode = modelAll.missingGeometryByMode ?? { flight: 0, land_sea: 0 };

    const flightLegs = modelAll.legs.filter(l => l.mode === 'flight');
    const flightRoutes = modelAll.routes.filter(r => r.mode === 'flight');

    const landSeaLegs = modelAll.legs.filter(l => l.mode !== 'flight');
    const landSeaRoutes = modelAll.routes.filter(r => r.mode !== 'flight');

    const all = summarizeMode(modelAll.legs, modelAll.routes, modelAll.missingGeometryCount ?? 0);
    const flights = summarizeMode(flightLegs, flightRoutes, missingByMode.flight);
    const land_sea = summarizeMode(landSeaLegs, landSeaRoutes, missingByMode.land_sea);
    const none = summarizeMode([], [], 0);
    const scratchMetrics = computeScratchMetrics(
        scratch.visitedCountryCodes,
        scratch.countryStatusesByCode,
        scratch.toggles,
    );

    return {
        all,
        flights,
        land_sea,
        none,
        scratch: scratchMetrics,
        activeSectorsCount: all.count,
        totalDistanceKm: all.totalDistanceKm,
    };
};
