import { type AtlasCountingStandardId, type Trip, type VisitedItem, getResidenceStatuses } from '../types';
import { canonicalCountryName, mergeCountryRecords, normalizeCountryCode } from '../services/countryRegistry';
import { computeStandardCoverage, type StandardCoverageResult } from './atlasStandards';
import { computeFamilyComparison } from './atlasAnalytics';

/**
 * Shared read-only Atlas 2.0 projections for Map, Dashboard, and Member profiles (`A20-064`).
 * Ensures cross-surface consistency without creating competing storage models.
 */

export interface CountryStatusProjection {
    code: string;
    name: string;
    status: 'visited' | 'lived' | 'wishlist' | 'layover';
    statuses: string[];
    firstKnownDate?: string;
    isConfirmedPhysicalVisit: boolean;
}

export const getConfirmedCountryProjections = (
    visited: VisitedItem[],
    memberUser?: { id?: string; role?: string } | null,
): Record<string, CountryStatusProjection> => {
    const visible = memberUser?.id
        ? visited.filter(r => r.privacy !== 'private' || r.ownerId === memberUser.id)
        : visited.filter(r => r.privacy !== 'private');

    const merged = mergeCountryRecords(visible);
    const out: Record<string, CountryStatusProjection> = {};

    for (const c of merged) {
        if (c.excluded) continue;
        const code = normalizeCountryCode(c.code);
        const statuses = getResidenceStatuses(c);
        const isLived = statuses.some(s => s.startsWith('lived_'));
        const isVisited = statuses.includes('visited');
        const isWishlist = statuses.includes('wishlist');
        const status: CountryStatusProjection['status'] =
            isLived ? 'lived' : isVisited ? 'visited' : isWishlist ? 'wishlist' : 'layover';

        out[code] = {
            code,
            name: canonicalCountryName(code, c.name),
            status,
            statuses,
            firstKnownDate: c.visitDate,
            isConfirmedPhysicalVisit: isLived || isVisited,
        };
    }
    return out;
};

export interface DashboardAtlasSummary {
    coverage: StandardCoverageResult;
    confirmedCountriesCount: number;
    citiesCount: number;
    layoverCountriesCount: number;
    wishlistCount: number;
}

export const getDashboardAtlasSummary = (
    visited: VisitedItem[],
    cities: VisitedItem[],
    standardId: AtlasCountingStandardId = 'un_members',
): DashboardAtlasSummary => {
    const projections = getConfirmedCountryProjections(visited);
    const values = Object.values(projections);
    const confirmedCodes = values.filter(p => p.isConfirmedPhysicalVisit).map(p => p.code);

    return {
        coverage: computeStandardCoverage(confirmedCodes, standardId),
        confirmedCountriesCount: confirmedCodes.length,
        citiesCount: cities.filter(c => !c.excluded).length,
        layoverCountriesCount: values.filter(p => p.status === 'layover').length,
        wishlistCount: values.filter(p => p.statuses.includes('wishlist')).length,
    };
};

export const getMemberAtlasFootprint = (
    allVisited: VisitedItem[],
    allTrips: Trip[],
    memberId: string,
    standardId: AtlasCountingStandardId = 'un_members',
) => {
    const cmp = computeFamilyComparison(allVisited, allTrips, [memberId]);
    const member = cmp.perMember[memberId] || { memberId, visitedCodes: [], livedCodes: [] };
    return {
        memberId,
        visitedCodes: member.visitedCodes,
        livedCodes: member.livedCodes,
        firstInternationalDate: member.firstInternationalDate,
        coverage: computeStandardCoverage(member.visitedCodes, standardId),
    };
};
