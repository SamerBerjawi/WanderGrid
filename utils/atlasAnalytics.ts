import {
    type AtlasCountingStandardId,
    type AtlasPrivacyScope,
    type Trip,
    type VisitedItem,
    getResidenceStatuses,
} from '../types';
import { canonicalCountryName, normalizeCountryCode } from '../services/countryRegistry';
import { haversineKm, isValidCoords, toFiniteCoord } from './atlasIdentity';
import { computeStandardCoverage, type StandardCoverageResult } from './atlasStandards';
import {
    computeNonOverlappingDuration,
    computeResidenceDuration,
    evaluateTripEligibility,
    type ClassifiedEvidence,
} from './atlasVisitEngine';

const currentIsoDate = () => new Date().toISOString().slice(0, 10);

/**
 * Atlas 2.0 Historical Projections, Family Explorer & Analytics (`A20-052`..`A20-058`).
 * Every figure preserves unknown dates/durations rather than fabricating defaults (`AT-28`..`AT-36`).
 */

export interface HistoricalProjection {
    asOfDate: string;
    confirmedCountryCodes: string[];
    livedCountryCodes: string[];
    confirmedCityIds: string[];
    undatedCountries: VisitedItem[];
    undatedCities: VisitedItem[];
    futureExcludedCount: number;
    coverage: StandardCoverageResult;
}

const isVisitedOrLivedCountry = (c: VisitedItem) => {
    const st = getResidenceStatuses(c);
    return !c.excluded && (st.includes('visited') || st.some(s => s.startsWith('lived_')));
};

const extractEarliestConfirmedDate = (
    item: VisitedItem,
    evidence: ClassifiedEvidence[],
): string | undefined => {
    const dates: string[] = [];
    const code = normalizeCountryCode(item.type === 'country' ? item.code : (item.countryCode || ''));
    if (item.visitDate && /^\d{4}/.test(item.visitDate)) {
        dates.push(item.visitDate.slice(0, 10));
    }
    for (const ev of item.visitEvents || []) {
        if (ev.confirmation !== 'confirmed' || ev.kind === 'transit' || ev.kind === 'passed_through') continue;
        if (ev.precision !== 'unknown' && ev.startDate && /^\d{4}/.test(ev.startDate)) {
            dates.push(ev.startDate.slice(0, 10));
        }
    }
    for (const res of item.residenceIntervals || []) {
        if (res.precision !== 'unknown' && res.startDate && /^\d{4}/.test(res.startDate)) {
            dates.push(res.startDate.slice(0, 10));
        }
    }
    for (const link of evidence) {
        if (link.classification !== 'confirmed_visit') continue;
        if (link.countryCode && normalizeCountryCode(link.countryCode) === code && link.evidence.date) {
            if (item.type === 'country' || link.placeName.toLowerCase() === item.name.toLowerCase()) {
                dates.push(link.evidence.date.slice(0, 10));
            }
        }
    }
    return dates.sort()[0];
};

const padYearForAsOfComparison = (partialIso: string): string => {
    // Normalize partial dates conservatively: YYYY -> YYYY-12-31 or YYYY-01-01?
    // For strict as-of coloring: year-only `2019` means known visited during 2019, so compare against YYYY if target is YYYY, or treat full ISO `YYYY-01-01` vs `asOfDate`.
    if (/^\d{4}$/.test(partialIso)) return `${partialIso}-01-01`;
    if (/^\d{4}-\d{2}$/.test(partialIso)) return `${partialIso}-01`;
    return partialIso.slice(0, 10);
};

/**
 * Projects cumulative confirmed geographical footprint strictly `<= asOfDate` (`AT-30`).
 * Never retroactively colors a country before first verified evidence establishes it, and separates undated records cleanly.
 */
export const projectAtlasAsOf = (
    countries: VisitedItem[],
    cities: VisitedItem[],
    evidence: ClassifiedEvidence[],
    asOfDate: string,
    standardId: AtlasCountingStandardId = 'un_members',
): HistoricalProjection => {
    const cutoff = asOfDate.slice(0, 10);
    const confirmedSet = new Set<string>();
    const livedSet = new Set<string>();
    const undatedCountries: VisitedItem[] = [];
    let futureExcludedCount = 0;

    for (const c of countries) {
        if (!isVisitedOrLivedCountry(c)) continue;
        const earliest = extractEarliestConfirmedDate(c, evidence);
        if (!earliest) {
            undatedCountries.push(c);
            continue;
        }
        const cmpDate = padYearForAsOfComparison(earliest);
        if (cmpDate > cutoff) {
            futureExcludedCount += 1;
            continue;
        }
        const code = normalizeCountryCode(c.code);
        confirmedSet.add(code);
        if (getResidenceStatuses(c).some(s => s.startsWith('lived_'))) {
            livedSet.add(code);
        }
    }

    const confirmedCityIds: string[] = [];
    const undatedCities: VisitedItem[] = [];
    for (const city of cities) {
        if (city.excluded) continue;
        const rawDate = city.visitDate || city.visitEvents?.find(e => e.startDate)?.startDate;
        if (!rawDate || !/^\d{4}/.test(rawDate)) {
            undatedCities.push(city);
            continue;
        }
        if (padYearForAsOfComparison(rawDate) > cutoff) {
            futureExcludedCount += 1;
            continue;
        }
        confirmedCityIds.push(city.id);
    }

    const confirmedCountryCodes = Array.from(confirmedSet);
    return {
        asOfDate: cutoff,
        confirmedCountryCodes,
        livedCountryCodes: Array.from(livedSet),
        confirmedCityIds,
        undatedCountries,
        undatedCities,
        futureExcludedCount,
        coverage: computeStandardCoverage(confirmedCountryCodes, standardId),
    };
};

export interface FamilyComparisonResult {
    memberIds: string[];
    perMember: Record<string, {
        memberId: string;
        visitedCodes: string[];
        livedCodes: string[];
        firstInternationalDate?: string;
    }>;
    /** Visited by AT LEAST ONE selected member (A union B). */
    unionCodes: string[];
    /** Visited by EVERY selected member, potentially separately (A intersect B). */
    intersectionCodes: string[];
    /** Countries where selected members ACTUALLY traveled together on the same completed trip/event (`AT-31`). */
    sharedEventCodes: string[];
}

export const computeFamilyComparison = (
    allVisited: VisitedItem[],
    allTrips: Trip[],
    memberIds: string[],
    todayIso = currentIsoDate(),
): FamilyComparisonResult => {
    const cleanIds = Array.from(new Set(memberIds.filter(Boolean)));
    const perMember: FamilyComparisonResult['perMember'] = {};

    for (const mid of cleanIds) {
        const visitedSet = new Set<string>();
        const livedSet = new Set<string>();
        const intlDates: string[] = [];

        for (const rec of allVisited) {
            if (rec.excluded || !isVisitedOrLivedCountry(rec)) continue;
            // Private records stay strictly scoped to their owner; shared workspace records with explicit owner belong to ownerId
            if (rec.privacy === 'private' && rec.ownerId !== mid) continue;
            if (rec.ownerId && rec.ownerId !== mid) continue;
            // If unowned workspace record, attribute only if no member ownership filter conflicts (or explicitly listed)
            if (rec.type !== 'country') continue;
            const code = normalizeCountryCode(rec.code);
            visitedSet.add(code);
            if (getResidenceStatuses(rec).some(s => s.startsWith('lived_'))) livedSet.add(code);
            if (rec.visitDate) intlDates.push(rec.visitDate.slice(0, 10));
        }

        // Also check member participation in confirmed historical trips
        for (const t of allTrips) {
            const evalRes = evaluateTripEligibility(t, todayIso);
            if (evalRes.status !== 'completed') continue;
            const participants = t.participants || [];
            if (!participants.includes(mid)) continue;
            const code = normalizeCountryCode(t.coordinates?.countryCode || '');
            if (code && code !== 'XX') {
                visitedSet.add(code);
                if (t.startDate) intlDates.push(t.startDate.slice(0, 10));
            }
        }

        perMember[mid] = {
            memberId: mid,
            visitedCodes: Array.from(visitedSet).sort(),
            livedCodes: Array.from(livedSet).sort(),
            firstInternationalDate: intlDates.sort()[0],
        };
    }

    const unionSet = new Set<string>();
    Object.values(perMember).forEach(m => m.visitedCodes.forEach(c => unionSet.add(c)));

    let intersectionCodes: string[] = [];
    if (cleanIds.length > 0) {
        const first = new Set(perMember[cleanIds[0]]?.visitedCodes || []);
        intersectionCodes = Array.from(first).filter(code =>
            cleanIds.every(mid => perMember[mid]?.visitedCodes.includes(code)),
        ).sort();
    }

    // Shared events: trips strictly involving ALL selected members together (`AT-31`)
    const sharedEventSet = new Set<string>();
    if (cleanIds.length >= 2) {
        for (const t of allTrips) {
            const evalRes = evaluateTripEligibility(t, todayIso);
            if (evalRes.status !== 'completed') continue;
            const participants = new Set((t.participants || []).map(p => p.trim()));
            if (!cleanIds.every(mid => participants.has(mid))) continue;
            const code = normalizeCountryCode(t.coordinates?.countryCode || '');
            if (code && code !== 'XX') sharedEventSet.add(code);
        }
        // Also inspect country visitEvents that explicitly list multiple participants traveling together
        for (const rec of allVisited) {
            if (rec.type !== 'country' || rec.excluded) continue;
            for (const ev of rec.visitEvents || []) {
                if (ev.confirmation !== 'confirmed' || ev.kind === 'transit') continue;
                const parts = new Set(ev.participants || []);
                if (cleanIds.every(mid => parts.has(mid))) {
                    sharedEventSet.add(normalizeCountryCode(rec.code));
                }
            }
        }
    }

    return {
        memberIds: cleanIds,
        perMember,
        unionCodes: Array.from(unionSet).sort(),
        intersectionCodes,
        sharedEventCodes: Array.from(sharedEventSet).sort(),
    };
};

export interface AtlasAnalyticsSummary {
    periodLabel: string;
    coverage: StandardCoverageResult;
    confirmedCountriesCount: number;
    citiesCount: number;
    totalEpisodesCount: number;
    repeatDestinations: Array<{ code: string; name: string; count: number; lastDate?: string }>;
    firstVisitsByYear: Array<{ year: number; countries: Array<{ code: string; name: string }> }>;
    longestTripDays: number;
    daysAbroad: number;
    unknownDurationCount: number;
    residenceDays: number;
    residenceActiveAsOfDate: boolean;
    seasonalityByMonth: Array<{ monthIndex: number; label: string; count: number }>;
    seasonalityBySeason: Array<{ season: 'Winter' | 'Spring' | 'Summer' | 'Autumn'; count: number }>;
    extremes: {
        northernmost?: { name: string; lat: number; lng: number };
        southernmost?: { name: string; lat: number; lng: number };
        easternmost?: { name: string; lat: number; lng: number };
        westernmost?: { name: string; lat: number; lng: number };
        farthestFromHome?: { name: string; km: number; fromLabel: string };
        antimeridianNote: string;
    };
    spendByCountry: Array<{ code: string; name: string; currency: string; amount: number }>;
    unallocatedMultiCountryTrips: number;
    undatedCount: number;
    sampleSizeDisclosure: string;
}

const MONTH_LABELS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export const computeAtlasAnalytics = (opts: {
    countries: VisitedItem[];
    cities: VisitedItem[];
    trips: Trip[];
    evidence: ClassifiedEvidence[];
    standardId?: AtlasCountingStandardId;
    period?: { startDate?: string; endDate?: string; label?: string };
    asOfDate?: string;
    referenceHome?: { label: string; lat: number; lng: number } | null;
}): AtlasAnalyticsSummary => {
    const todayIso = opts.asOfDate || currentIsoDate();
    const startCut = opts.period?.startDate?.slice(0, 10);
    const endCut = (opts.period?.endDate || todayIso).slice(0, 10);
    const inPeriod = (d?: string) => {
        if (!d || !/^\d{4}/.test(d)) return !startCut;
        const iso = d.slice(0, 10);
        if (iso > endCut) return false;
        if (startCut && iso < startCut) return false;
        return true;
    };

    const eligibleCountries = opts.countries.filter(isVisitedOrLivedCountry);
    const matchingPeriodCountries = eligibleCountries.filter(c => {
        if (!startCut) return true;
        if (c.visitDate && inPeriod(c.visitDate)) return true;
        return (c.visitEvents || []).some(e => e.confirmation === 'confirmed' && inPeriod(e.startDate));
    });

    const coverage = computeStandardCoverage(
        matchingPeriodCountries.map(c => c.code),
        opts.standardId || 'un_members',
    );

    const monthCounts = Array.from({ length: 12 }, () => 0);
    const firstVisitYearMap = new Map<number, Array<{ code: string; name: string }>>();
    const repeatDestinations: AtlasAnalyticsSummary['repeatDestinations'] = [];
    const intervals: Array<{ startDate?: string; endDate?: string }> = [];
    const allResidences: NonNullable<VisitedItem['residenceIntervals']> = [];
    let totalEpisodesCount = 0;
    let undatedCount = 0;

    for (const c of matchingPeriodCountries) {
        const events = (c.visitEvents || []).filter(e => !e.id.startsWith('reg_') && e.confirmation === 'confirmed' && e.kind !== 'transit');
        const periodEvents = startCut ? events.filter(e => inPeriod(e.startDate)) : events;
        const code = normalizeCountryCode(c.code);
        const epCount = Math.max(periodEvents.length, 1);
        totalEpisodesCount += epCount;

        if (periodEvents.length > 1) {
            const dates = periodEvents.map(e => e.startDate).filter(Boolean).sort();
            repeatDestinations.push({
                code,
                name: canonicalCountryName(code, c.name),
                count: periodEvents.length,
                lastDate: dates[dates.length - 1] || c.visitDate,
            });
        }

        const firstDate = extractEarliestConfirmedDate(c, opts.evidence);
        if (!firstDate) {
            undatedCount += 1;
        } else {
            const y = Number(firstDate.slice(0, 4));
            if (Number.isFinite(y) && (!startCut || inPeriod(firstDate))) {
                const arr = firstVisitYearMap.get(y) || [];
                arr.push({ code, name: canonicalCountryName(code, c.name) });
                firstVisitYearMap.set(y, arr);
            }
        }

        for (const ev of periodEvents) {
            intervals.push({ startDate: ev.startDate, endDate: ev.endDate });
            const m = /^\d{4}-(\d{2})/.exec(ev.startDate || '');
            if (m) {
                const idx = Number(m[1]) - 1;
                if (idx >= 0 && idx < 12) monthCounts[idx] += 1;
            }
        }
        if (periodEvents.length === 0 && c.visitDate) {
            const m = /^\d{4}-(\d{2})/.exec(c.visitDate);
            if (m) {
                const idx = Number(m[1]) - 1;
                if (idx >= 0 && idx < 12) monthCounts[idx] += 1;
            }
        }
        if (c.residenceIntervals) allResidences.push(...c.residenceIntervals);
    }

    // Also include completed trips inside period for non-overlapping duration & seasonality if no duplicate explicit visit intervals
    let longestTripDays = 0;
    const spendMap = new Map<string, { code: string; name: string; currency: string; amount: number }>();
    let unallocatedMultiCountryTrips = 0;

    for (const t of opts.trips) {
        const evalRes = evaluateTripEligibility(t, todayIso);
        if (evalRes.status !== 'completed') continue;
        if (!inPeriod(t.startDate)) continue;
        const dur = computeNonOverlappingDuration([{ startDate: t.startDate, endDate: t.endDate }]);
        if (dur.knownDays > longestTripDays) longestTripDays = dur.knownDays;
        if (intervals.length === 0) {
            intervals.push({ startDate: t.startDate, endDate: t.endDate });
            const m = /^\d{4}-(\d{2})/.exec(t.startDate || '');
            if (m) {
                const idx = Number(m[1]) - 1;
                if (idx >= 0 && idx < 12) monthCounts[idx] += 1;
            }
        }

        // Strict multi-country cost rule (`AT-36`)
        const expenses = t.expenses || [];
        if (expenses.length > 0) {
            const tripCountryCodes = new Set<string>();
            if (t.coordinates?.countryCode) tripCountryCodes.add(normalizeCountryCode(t.coordinates.countryCode));
            (t.accommodations || []).forEach(a => {
                if (a.coordinates?.countryCode) tripCountryCodes.add(normalizeCountryCode(a.coordinates.countryCode));
            });
            const totalAmt = expenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
            const cur = expenses[0]?.currency || 'USD';
            if (tripCountryCodes.size === 1 && totalAmt > 0) {
                const onlyCode = Array.from(tripCountryCodes)[0];
                const key = `${onlyCode}_${cur}`;
                const existing = spendMap.get(key) || { code: onlyCode, name: canonicalCountryName(onlyCode), currency: cur, amount: 0 };
                existing.amount += totalAmt;
                spendMap.set(key, existing);
            } else if (tripCountryCodes.size > 1 && totalAmt > 0) {
                unallocatedMultiCountryTrips += 1;
            }
        }
    }

    const durTotal = computeNonOverlappingDuration(intervals);
    const resTotal = computeResidenceDuration(allResidences, endCut);

    // Geographic extremes from confirmed visited places with valid canonical coordinates
    const geoPoints = opts.cities
        .filter(c => !c.excluded && isValidCoords(c.lat, c.lng))
        .map(c => ({ name: c.name, lat: toFiniteCoord(c.lat)!, lng: toFiniteCoord(c.lng)! }));

    let northernmost: AtlasAnalyticsSummary['extremes']['northernmost'];
    let southernmost: AtlasAnalyticsSummary['extremes']['southernmost'];
    let easternmost: AtlasAnalyticsSummary['extremes']['easternmost'];
    let westernmost: AtlasAnalyticsSummary['extremes']['westernmost'];
    let farthestFromHome: AtlasAnalyticsSummary['extremes']['farthestFromHome'];

    for (const p of geoPoints) {
        if (!northernmost || p.lat > northernmost.lat) northernmost = p;
        if (!southernmost || p.lat < southernmost.lat) southernmost = p;
        if (!easternmost || p.lng > easternmost.lng) easternmost = p;
        if (!westernmost || p.lng < westernmost.lng) westernmost = p;
        if (opts.referenceHome && isValidCoords(opts.referenceHome.lat, opts.referenceHome.lng)) {
            const km = Math.round(haversineKm(opts.referenceHome, p));
            if (!farthestFromHome || km > farthestFromHome.km) {
                farthestFromHome = { name: p.name, km, fromLabel: opts.referenceHome.label };
            }
        }
    }

    const seasonalityByMonth = monthCounts.map((count, idx) => ({
        monthIndex: idx,
        label: MONTH_LABELS[idx],
        count,
    }));
    const seasonalityBySeason: AtlasAnalyticsSummary['seasonalityBySeason'] = [
        { season: 'Winter', count: monthCounts[11] + monthCounts[0] + monthCounts[1] },
        { season: 'Spring', count: monthCounts[2] + monthCounts[3] + monthCounts[4] },
        { season: 'Summer', count: monthCounts[5] + monthCounts[6] + monthCounts[7] },
        { season: 'Autumn', count: monthCounts[8] + monthCounts[9] + monthCounts[10] },
    ];

    const firstVisitsByYear = Array.from(firstVisitYearMap.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([year, countries]) => ({ year, countries }));

    repeatDestinations.sort((a, b) => b.count - a.count);

    return {
        periodLabel: opts.period?.label || 'All time',
        coverage,
        confirmedCountriesCount: matchingPeriodCountries.length,
        citiesCount: opts.cities.length,
        totalEpisodesCount,
        repeatDestinations,
        firstVisitsByYear,
        longestTripDays: Math.max(longestTripDays, durTotal.knownDays),
        daysAbroad: durTotal.knownDays,
        unknownDurationCount: durTotal.unknownDurationCount,
        residenceDays: resTotal.days,
        residenceActiveAsOfDate: resTotal.activeAsOfDate,
        seasonalityByMonth,
        seasonalityBySeason,
        extremes: {
            northernmost,
            southernmost,
            easternmost,
            westernmost,
            farthestFromHome,
            antimeridianNote: 'Standard [-180°, +180°] longitude bounds measured across canonical place coordinates.',
        },
        spendByCountry: Array.from(spendMap.values()),
        unallocatedMultiCountryTrips,
        undatedCount,
        sampleSizeDisclosure: `${matchingPeriodCountries.length} countries (${undatedCount} undated), ${geoPoints.length} geocoded places`,
    };
};

export const exportScopedPrivacyCheck = (privacy?: AtlasPrivacyScope, includePrivateNotes?: boolean) =>
    privacy === 'private' ? Boolean(includePrivateNotes) : true;
