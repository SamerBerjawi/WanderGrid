import type { CountryResidenceStatus, Trip, VisitedItem } from '../types';
import { getResidenceStatuses } from '../types';
import { airportRow } from '../services/geocoding';
import { excludedCountryCodes, normalizeCountryCode, resolveCountryCode } from '../services/countryRegistry';
import { buildMapModel, legStatusOf, type MapModel } from '../components/new/map/mapModel';
import { isLayoverOnly } from '../components/new/map/mapScratch';
import { isFlightLeg } from './legMode';
import { isoDay } from './mapFilters';
import { todayISO, tripIntent } from './tripsModel';

/**
 * Historical timeline and temporal Atlas derivation (INT-01).
 * Never projects undated present-day statuses backward unless explicitly requested,
 * never leaks future legs/countries past cutoffDate, and never counts airport layovers as confirmed visits.
 */

export type TimelineMode = 'cumulative' | 'period';

export interface TimelineConfig {
    enabled: boolean;
    mode: TimelineMode;
    cutoffDate: string;
    startDate: string;
    compareYear?: string | null;
    includeUndatedManual: boolean;
}

export interface TimelineSummary {
    countriesVisited: number;
    distinctPlaces: number;
    legs: number;
    uniqueTrips: number;
    distanceKm: number;
}

export interface TemporalSnapshot {
    filteredTrips: Trip[];
    model: MapModel;
    visitedCountryCodes: string[];
    countryStatusMap: Record<string, CountryResidenceStatus[]>;
    firstVisitCountries: string[];
    undatedManualCountries: string[];
    undatedManualCount: number;
    summary: TimelineSummary;
    compareSummary?: TimelineSummary & { year: string };
}

const geoIsoOf = (raw?: string | null): string => {
    const key = (raw || '').trim().toUpperCase();
    if (!key) return '';
    const row = airportRow(key);
    const iso = normalizeCountryCode(row?.iso || row?.countryCode);
    return iso && iso !== 'XX' ? iso : '';
};

const inWindow = (day: string, winStart: string, winEnd: string): boolean => {
    if (!day) return false;
    if (winEnd && day > winEnd) return false;
    if (winStart && day < winStart) return false;
    return true;
};

export const timelineBounds = (
    trips: Trip[],
    visitedItems: VisitedItem[],
    today: string = todayISO(),
): { minDate: string; maxDate: string; years: string[] } => {
    const dates: string[] = [];
    for (const trip of trips || []) {
        if (tripIntent(trip) !== 'confirmed') continue;
        const ts = isoDay(trip.startDate);
        const te = isoDay(trip.endDate);
        if (ts) dates.push(ts);
        if (te) dates.push(te);
        for (const tr of trip.transports || []) {
            const ld = isoDay(tr.departureDate);
            const la = isoDay(tr.arrivalDate);
            if (ld) dates.push(ld);
            if (la) dates.push(la);
        }
    }
    for (const item of visitedItems || []) {
        if (item.excluded) continue;
        const vd = isoDay(item.visitDate);
        if (vd) dates.push(vd);
    }

    dates.sort();
    const minDate = dates[0] ?? today;
    const maxDate = dates.length && dates[dates.length - 1] > today ? today : (dates[dates.length - 1] ?? today);
    const years = Array.from(new Set(dates.map(d => d.slice(0, 4)).filter(y => y <= maxDate.slice(0, 4)))).sort();
    return { minDate: minDate > maxDate ? maxDate : minDate, maxDate, years };
};

export const buildTemporalSnapshot = (
    trips: Trip[],
    visitedItems: VisitedItem[],
    config: TimelineConfig,
    today: string = todayISO(),
): TemporalSnapshot => {
    const cutoff = isoDay(config.cutoffDate);
    const winEnd = cutoff && cutoff < today ? cutoff : today;
    const winStart = config.mode === 'period' ? isoDay(config.startDate) : '';
    const highlightStart = winStart || `${winEnd.slice(0, 4)}-01-01`;

    // 1. Filter trips & transport legs cleanly without future leakage.
    const filteredTrips: Trip[] = [];
    const eligibleTransports = new Map<string, NonNullable<Trip['transports']>>();
    for (const trip of trips || []) {
        if (tripIntent(trip) !== 'confirmed') continue;
        const tStart = isoDay(trip.startDate);
        const tEnd = isoDay(trip.endDate) || tStart;

        const transports = (trip.transports || [])
            .filter(tr => legStatusOf(trip, tr, today) === 'past')
            .sort((a, b) => `${a.departureDate || ''}T${a.departureTime || ''}`.localeCompare(`${b.departureDate || ''}T${b.departureTime || ''}`));
        eligibleTransports.set(trip.id, transports);
        if (!trip.transports?.length) {
            if (!tStart) {
                if (config.includeUndatedManual && (!winStart || winEnd >= today)) filteredTrips.push(trip);
                continue;
            }
            if (tStart <= winEnd && (!winStart || tEnd >= winStart)) {
                filteredTrips.push(trip);
            }
            continue;
        }

        const matchedLegs = transports.filter(tr => {
            const lDay = isoDay(tr.departureDate) || tStart;
            const arrival = isoDay(tr.actualArrivalDate) || isoDay(tr.arrivalDate) || lDay;
            return inWindow(lDay, winStart, winEnd) && inWindow(arrival, '', winEnd);
        });
        if (matchedLegs.length === 0) continue;
        filteredTrips.push(matchedLegs.length === trip.transports?.length ? trip : { ...trip, transports: matchedLegs });
    }

    const excludedCodes = excludedCountryCodes(visitedItems || []);
    const countryStatusMap: Record<string, CountryResidenceStatus[]> = {};
    const confirmedCountries = new Set<string>();
    const layoverCountries = new Set<string>();
    const earliestConfirmedDate = new Map<string, string>();
    const undatedManualSet = new Set<string>();
    let undatedManualCount = 0;

    const recordConfirmed = (code: string, dateStr?: string) => {
        const clean = normalizeCountryCode(code);
        if (!clean || clean === 'XX' || excludedCodes.has(clean)) return;
        confirmedCountries.add(clean);
        if (dateStr) {
            const prev = earliestConfirmedDate.get(clean);
            if (!prev || dateStr < prev) earliestConfirmedDate.set(clean, dateStr);
        }
    };

    const mergeStatus = (code: string, statuses: CountryResidenceStatus[]) => {
        const clean = normalizeCountryCode(code);
        if (!clean || clean === 'XX' || excludedCodes.has(clean)) return;
        const existing = countryStatusMap[clean] ?? [];
        countryStatusMap[clean] = Array.from(new Set([...existing, ...statuses]));
    };

    // 2. Atlas records: separate dated history from undated manual statuses.
    for (const item of visitedItems || []) {
        if (!item || item.excluded) continue;
        const code = normalizeCountryCode(
            item.type === 'country' ? resolveCountryCode(item) : (item.countryCode || ''),
        );
        if (!code || code === 'XX' || excludedCodes.has(code)) continue;

        const statuses = getResidenceStatuses(item);
        const hasConfirmed = statuses.some(s => s === 'visited' || s === 'lived_current' || s === 'lived_past');
        const vDate = isoDay(item.visitDate);

        if (!vDate) {
            if (item.type === 'country' || hasConfirmed) {
                undatedManualSet.add(code);
                undatedManualCount += 1;
            }
            if (!config.includeUndatedManual) continue;
            mergeStatus(code, statuses);
            if (hasConfirmed && !isLayoverOnly(statuses)) recordConfirmed(code);
            continue;
        }

        // Cumulative statuses (lived/visited/layover) carry forward up to winEnd; period mode restricts to window.
        if (!inWindow(vDate, winStart, winEnd)) continue;
        mergeStatus(code, statuses);
        if (hasConfirmed && !isLayoverOnly(statuses)) {
            recordConfirmed(code, vDate);
        } else if (statuses.includes('layover')) {
            layoverCountries.add(code);
        }
    }

    // 3. Trip-derived geography (distinguishing confirmed destinations/stops vs airport layovers).
    for (const trip of filteredTrips) {
        const tDate = isoDay(trip.startDate);
        if (trip.coordinates?.countryCode && inWindow(tDate, winStart, winEnd)) {
            recordConfirmed(trip.coordinates.countryCode, tDate);
        }
        for (const loc of trip.locations || []) {
            const ld = isoDay(loc.startDate) || tDate;
            if (!inWindow(ld, winStart, winEnd)) continue;
            if (loc.coordinates?.countryCode) {
                recordConfirmed(loc.coordinates.countryCode, ld);
            } else if (loc.name) {
                const iso = geoIsoOf(loc.name);
                if (iso) recordConfirmed(iso, ld);
            }
        }
        if (trip.location && inWindow(tDate, winStart, winEnd)) {
            const iso = geoIsoOf(trip.location);
            if (iso) recordConfirmed(iso, tDate);
        }

        const transports = eligibleTransports.get(trip.id) || [];
        const included = new Set(trip.transports || []);
        transports.forEach((tr, idx) => {
            if (!included.has(tr)) return;
            const lDay = isoDay(tr.departureDate) || tDate;
            const originCode = tr.origin?.trim().toUpperCase() || '';
            const destCode = tr.destination?.trim().toUpperCase() || '';
            const originIso = geoIsoOf(originCode);
            const destIso = geoIsoOf(destCode);
            const isFlight = isFlightLeg(tr);

            const prev = idx > 0 ? transports[idx - 1] : null;
            const prevIsFlight = Boolean(prev) && isFlightLeg(prev);
            const prevDestCode = prev?.destination?.trim().toUpperCase() || '';
            const isSameAirportConnection = prevIsFlight && Boolean(prevDestCode) && prevDestCode === originCode;

            if (originIso && !isSameAirportConnection) {
                recordConfirmed(originIso, lDay);
            }

            if (isFlight) {
                const next = idx < transports.length - 1 ? transports[idx + 1] : null;
                const nextIsFlight = Boolean(next) && isFlightLeg(next);
                const nextOriginCode = next?.origin?.trim().toUpperCase() || '';
                const explicitLayover = tr.isLayover === true;
                const isIntermediate = nextIsFlight && nextOriginCode === destCode;

                if (destIso) {
                    if (isIntermediate || explicitLayover) {
                        layoverCountries.add(destIso);
                    } else {
                        recordConfirmed(destIso, isoDay(tr.actualArrivalDate) || isoDay(tr.arrivalDate) || lDay);
                    }
                }
            } else if (destIso) {
                recordConfirmed(destIso, isoDay(tr.actualArrivalDate) || isoDay(tr.arrivalDate) || lDay);
            }
        });
    }

    for (const code of confirmedCountries) {
        mergeStatus(code, ['visited']);
    }
    for (const code of layoverCountries) {
        if (!confirmedCountries.has(code) && !excludedCodes.has(code) && !countryStatusMap[code]) {
            countryStatusMap[code] = ['layover'];
        }
    }

    // Recompute confirmed set against earliestConfirmedDate across ALL history up to winEnd for first-visit highlights in cumulative mode.
    const firstVisitCountries: string[] = [];
    for (const [code, d] of earliestConfirmedDate.entries()) {
        if (d >= highlightStart && d <= winEnd) {
            firstVisitCountries.push(code);
        }
    }

    const model = buildMapModel(filteredTrips, {
        mode: 'all',
        groupAirports: false,
        today,
    });

    const summary: TimelineSummary = {
        countriesVisited: confirmedCountries.size,
        distinctPlaces: model.airports.length + model.places.length,
        legs: model.legs.length,
        uniqueTrips: filteredTrips.length,
        distanceKm: model.totals.distanceKm,
    };

    let compareSummary: (TimelineSummary & { year: string }) | undefined;
    if (config.compareYear && /^\d{4}$/.test(config.compareYear)) {
        const cmp = buildTemporalSnapshot(
            trips,
            visitedItems,
            {
                enabled: true,
                mode: 'period',
                startDate: `${config.compareYear}-01-01`,
                cutoffDate: `${config.compareYear}-12-31`,
                includeUndatedManual: false,
            },
            today,
        );
        compareSummary = { ...cmp.summary, year: config.compareYear };
    }

    return {
        filteredTrips,
        model,
        visitedCountryCodes: Array.from(confirmedCountries).sort(),
        countryStatusMap,
        firstVisitCountries: firstVisitCountries.sort(),
        undatedManualCountries: Array.from(undatedManualSet).sort(),
        undatedManualCount,
        summary,
        compareSummary,
    };
};
