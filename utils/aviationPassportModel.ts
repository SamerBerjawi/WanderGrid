import { getAirport } from '../services/airportIndex';
import type { Transport, User } from '../types';
import {
    computeAdvancedBreakdowns,
    computePunctualityAnalytics,
    uniquePhysicalFlightCount,
    type PunctualityReport,
} from './flightAnalytics';
import {
    buildAircraftCatalog,
    buildAirlinePassport,
    buildAirportPassport,
    resolveHistoricalAlliance,
    type AircraftCatalogResult,
    type AirlinePassportEntry,
    type AirportPassportEntry,
} from './flightLogbook';
import { canonicalSegmentDistance } from './flightMetrics';
import {
    countAirportVisits,
    filterRecordsByScope,
    resolveCarrierKey,
    type AirportVisitStat,
    type CarrierAttribution,
    type ScopedFlightDataset,
} from './flightReportScope';
import { actualBlockMinutes, scheduledBlockMinutes } from './flightTime';
import { carrierLabel, journeyEnds, placeCode, placeName, type JourneyRecord, type RouteLine } from './journeysModel';

/**
 * Unified Aviation Passport Model (`FUI-023`..`FUI-036`).
 * Produces atomic report sections, rankings, records, and methodologies from one shared scope.
 */

export const EARTH_CIRCUMFERENCE_KM = 40_075;
export const MOON_AVG_DISTANCE_KM = 384_400;
export const SHORT_HAUL_MAX_KM = 1500;
export const MEDIUM_HAUL_MAX_KM = 4000;
export const DAYS_PER_MONTH_AVG = 30.4375;
export const DAYS_PER_YEAR_AVG = 365.25;

export interface FrequencyBin {
    key: string;
    label: string;
    flights: number;
    km: number;
    minutes: number;
}

export interface RankedFlightRecord {
    flightId: string;
    date: string;
    originCode: string;
    destCode: string;
    airline: string;
    flightNumber: string;
    km: number;
    distanceBasis: 'track' | 'great_circle' | 'saved' | 'unknown';
    minutes: number;
    timeBasis: 'actual' | 'scheduled' | 'unknown';
}

export interface RankedCarrierEntry {
    key: string;
    name: string;
    code: string;
    flights: number;
    km: number;
    minutes: number;
    alliances: string[];
    fleetTypes: string[];
    onTimePct: number | null;
    sampleSize: number;
    firstDate: string;
    lastDate: string;
}

export interface RankedAirportEntry extends AirportVisitStat {
    name: string;
    city: string;
    countryCode: string;
    flag: string;
    transitOnly: boolean;
    stayCount: number;
    passport?: AirportPassportEntry;
}

export interface RankedRouteEntry {
    key: string;
    originCode: string;
    destCode: string;
    label: string;
    flights: number;
    km: number;
    minutes: number;
    airlines: string[];
    lastDate: string;
    bidirectional: boolean;
}

export interface CountryAviationStat {
    countryCode: string;
    name: string;
    flag: string;
    departures: number;
    arrivals: number;
    flights: number;
    airports: string[];
}

export interface AviationPassportReportData {
    scoped: ScopedFlightDataset;
    unit: 'km' | 'mi';
    carrierAttribution: CarrierAttribution;
    airportVisitMode: 'dedup_8h' | 'movements';
    headline: {
        flightsCount: number;
        uniquePhysicalFlights: number;
        distanceKm: number;
        distanceDisplay: number;
        recordedDistanceCount: number;
        greatCircleCount: number;
        unknownDistanceCount: number;
        earthLaps: number;
        moonFraction: number;
        totalMinutes: number;
        actualTimeCount: number;
        scheduledFallbackCount: number;
        unknownTimeCount: number;
        timeEquivalents: { days: number; weeks: number; months: number; years: number };
        matchedTimingSample: {
            sampleCount: number;
            blockMinutes: number;
            airborneMinutes: number;
            taxiOutMinutes: number;
            taxiInMinutes: number;
        };
        distinctAirports: number;
        distinctAirlines: number;
        distinctRoutesDirectional: number;
        distinctRoutesCombined: number;
        distinctCountries: number;
    };
    classifications: {
        domestic: number;
        international: number;
        unknownGeography: number;
        shortHaul: number;
        mediumHaul: number;
        longHaul: number;
        unknownHaul: number;
    };
    frequencies: {
        byYear: FrequencyBin[];
        byMonth: FrequencyBin[];
        byWeekday: FrequencyBin[];
    };
    yoy: {
        currentPeriod: string;
        priorPeriod: string;
        currentFlights: number;
        priorFlights: number;
        currentKm: number;
        priorKm: number;
        elapsedComparable: boolean;
    } | null;
    records: {
        longestByDistance: RankedFlightRecord[];
        shortestByDistance: RankedFlightRecord[];
        longestByDuration: RankedFlightRecord[];
        shortestByDuration: RankedFlightRecord[];
        matchedTrackCompare: {
            sampleSize: number;
            totalActualKm: number;
            totalGreatCircleKm: number;
            deltaPct: number | null;
        };
    };
    airports: RankedAirportEntry[];
    airlines: RankedCarrierEntry[];
    routesDirectional: RankedRouteEntry[];
    routesCombined: RankedRouteEntry[];
    countries: CountryAviationStat[];
    worldRoutes: RouteLine[];
    punctuality: PunctualityReport;
    aircraftCatalog: AircraftCatalogResult;
    airportPassportMap: Map<string, AirportPassportEntry>;
    airlinePassportMap: Map<string, AirlinePassportEntry>;
}

const MONTH_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_MON_FIRST: Array<{ utcDay: number; label: string }> = [
    { utcDay: 1, label: 'Mon' },
    { utcDay: 2, label: 'Tue' },
    { utcDay: 3, label: 'Wed' },
    { utcDay: 4, label: 'Thu' },
    { utcDay: 5, label: 'Fri' },
    { utcDay: 6, label: 'Sat' },
    { utcDay: 0, label: 'Sun' },
];

export function formatDistanceUnit(km: number, unit: 'km' | 'mi' = 'km'): string {
    const val = unit === 'mi' ? Math.round(km * 0.621371) : Math.round(km);
    return `${val.toLocaleString()} ${unit}`;
}

export function countryFlagEmoji(iso2?: string): string {
    const clean = (iso2 || '').trim().toUpperCase().split('-')[0];
    if (!/^[A-Z]{2}$/.test(clean)) return '🏳️';
    return String.fromCodePoint(
        0x1f1e6 + clean.charCodeAt(0) - 65,
        0x1f1e6 + clean.charCodeAt(1) - 65,
    );
}

export function resolveCountryName(iso2: string): string {
    const clean = (iso2 || '').trim().toUpperCase().split('-')[0];
    if (!/^[A-Z]{2}$/.test(clean)) return 'Unknown';
    try {
        const dn = new Intl.DisplayNames(['en'], { type: 'region' });
        return dn.of(clean) || clean;
    } catch {
        return clean;
    }
}

function normalizeCountryCode(raw?: string): string {
    return (raw || '').trim().toUpperCase().split('-')[0];
}

function buildRankedRecord(r: JourneyRecord): RankedFlightRecord {
    const f = r.flight;
    const dist = canonicalSegmentDistance(f);
    const hasExplicitSchedDuration =
        (typeof f.duration === 'number' && f.duration > 0) ||
        Boolean((f.departureTime || '').trim() && (f.arrivalTime || '').trim());
    const actMin = actualBlockMinutes(f);
    const schMin = actMin === null && hasExplicitSchedDuration ? scheduledBlockMinutes(f) : null;
    const mins = actMin ?? schMin ?? 0;
    return {
        flightId: f.id,
        date: f.departureDate || '',
        originCode: placeCode(f.origin, 'Flight') || '—',
        destCode: placeCode(f.destination, 'Flight') || '—',
        airline: carrierLabel(f) || f.provider || 'Unknown',
        flightNumber: f.identifier || '—',
        km: dist.km,
        distanceBasis: dist.source,
        minutes: mins,
        timeBasis: actMin !== null ? 'actual' : schMin !== null ? 'scheduled' : 'unknown',
    };
}

export function buildAviationPassport(
    allRecords: JourneyRecord[],
    options: {
        year?: string;
        travelerId?: string;
        dedup8h?: boolean;
        carrierAttribution?: CarrierAttribution;
        unit?: 'km' | 'mi';
        now?: number;
    } = {},
): AviationPassportReportData {
    const now = options.now ?? Date.now();
    const year = options.year || 'all';
    const travelerId = options.travelerId || 'all';
    const carrierAttribution: CarrierAttribution = options.carrierAttribution ?? 'operating';
    const airportVisitMode = options.dedup8h === false ? 'movements' : 'dedup_8h';
    const unit = options.unit ?? 'km';

    const scoped = filterRecordsByScope(
        allRecords,
        {
            period: year,
            memberId: travelerId,
            horizon: 'completed',
            attribution: carrierAttribution,
            airportVisitMode,
        },
        now,
    );

    const flights = scoped.completedFlown;
    const punctuality = computePunctualityAnalytics(flights, 15, now);
    const adv = computeAdvancedBreakdowns(flights, now);
    const aircraftCatalog = buildAircraftCatalog(flights, now);
    const airlinePassports = buildAirlinePassport(flights, now);
    const airportPassports = buildAirportPassport(flights, now);

    const airportPassportMap = new Map(airportPassports.map(a => [a.code, a]));
    const airlinePassportMap = new Map(airlinePassports.map(a => [a.key, a]));

    let distanceKm = 0;
    let recordedDistanceCount = 0;
    let greatCircleCount = 0;
    let unknownDistanceCount = 0;

    let totalMinutes = 0;
    let actualTimeCount = 0;
    let scheduledFallbackCount = 0;
    let unknownTimeCount = 0;

    let matchedSampleCount = 0;
    let matchedBlockMin = 0;
    let matchedAirborneMin = 0;
    let matchedTaxiOutMin = 0;
    let matchedTaxiInMin = 0;

    let domestic = 0;
    let international = 0;
    let unknownGeography = 0;
    let shortHaul = 0;
    let mediumHaul = 0;
    let longHaul = 0;
    let unknownHaul = 0;

    const yearBins = new Map<string, FrequencyBin>();
    for (const y of scoped.yearsAvailable.slice().sort()) {
        yearBins.set(y, { key: y, label: y, flights: 0, km: 0, minutes: 0 });
    }
    const monthBins: FrequencyBin[] = MONTH_SHORT.map((label, idx) => ({
        key: String(idx + 1).padStart(2, '0'),
        label,
        flights: 0,
        km: 0,
        minutes: 0,
    }));
    const weekdayBins: FrequencyBin[] = WEEKDAY_MON_FIRST.map(d => ({
        key: String(d.utcDay),
        label: d.label,
        flights: 0,
        km: 0,
        minutes: 0,
    }));

    const carrierMap = new Map<string, RankedCarrierEntry & { alliSet: Set<string>; fleetSet: Set<string> }>();
    const dirRouteMap = new Map<string, RankedRouteEntry & { airSet: Set<string> }>();
    const combRouteMap = new Map<string, RankedRouteEntry & { airSet: Set<string> }>();
    const countryMap = new Map<string, CountryAviationStat & { airportSet: Set<string> }>();
    const worldRouteMap = new Map<string, RouteLine>();
    const rankedRows: RankedFlightRecord[] = [];

    for (const rec of flights) {
        const f: Transport = rec.flight;
        const ranked = buildRankedRecord(rec);
        rankedRows.push(ranked);

        if (ranked.km > 0) {
            distanceKm += ranked.km;
            if (ranked.distanceBasis === 'track') recordedDistanceCount++;
            else greatCircleCount++;

            if (ranked.km < SHORT_HAUL_MAX_KM) shortHaul++;
            else if (ranked.km < MEDIUM_HAUL_MAX_KM) mediumHaul++;
            else longHaul++;
        } else {
            unknownDistanceCount++;
            unknownHaul++;
        }

        if (ranked.minutes > 0) {
            totalMinutes += ranked.minutes;
            if (ranked.timeBasis === 'actual') actualTimeCount++;
            else scheduledFallbackCount++;
        } else {
            unknownTimeCount++;
        }

        if (
            typeof f.airborneMinutes === 'number' &&
            f.airborneMinutes > 0 &&
            ranked.minutes > 0 &&
            (typeof f.taxiOutMinutes === 'number' || typeof f.taxiInMinutes === 'number')
        ) {
            matchedSampleCount++;
            matchedBlockMin += ranked.minutes;
            matchedAirborneMin += Math.round(f.airborneMinutes);
            matchedTaxiOutMin += Math.round(f.taxiOutMinutes || 0);
            matchedTaxiInMin += Math.round(f.taxiInMinutes || 0);
        }

        const origAp = getAirport(ranked.originCode);
        const destAp = getAirport(ranked.destCode);
        const origCc = normalizeCountryCode(origAp?.countryCode);
        const destCc = normalizeCountryCode(destAp?.countryCode);
        if (origCc && destCc) {
            if (origCc === destCc) domestic++;
            else international++;
        } else {
            unknownGeography++;
        }

        const touchCountry = (cc: string, code: string, kind: 'dep' | 'arr') => {
            if (!cc) return;
            let entry = countryMap.get(cc);
            if (!entry) {
                entry = {
                    countryCode: cc,
                    name: resolveCountryName(cc),
                    flag: countryFlagEmoji(cc),
                    departures: 0,
                    arrivals: 0,
                    flights: 0,
                    airports: [],
                    airportSet: new Set(),
                };
                countryMap.set(cc, entry);
            }
            if (kind === 'dep') entry.departures++;
            else entry.arrivals++;
            entry.flights++;
            if (code && code !== '—') entry.airportSet.add(code);
        };
        touchCountry(origCc, ranked.originCode, 'dep');
        touchCountry(destCc, ranked.destCode, 'arr');

        // Frequency bins from departure local YYYY-MM-DD
        const dm = (f.departureDate || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (dm) {
            const yr = dm[1];
            const mo = Number(dm[2]);
            const da = Number(dm[3]);
            const yBin = yearBins.get(yr);
            if (yBin) {
                yBin.flights++;
                yBin.km += ranked.km;
                yBin.minutes += ranked.minutes;
            }
            if (mo >= 1 && mo <= 12) {
                const mBin = monthBins[mo - 1];
                mBin.flights++;
                mBin.km += ranked.km;
                mBin.minutes += ranked.minutes;
            }
            const utcDay = new Date(Date.UTC(Number(yr), mo - 1, da)).getUTCDay();
            const wBin = weekdayBins.find(w => Number(w.key) === utcDay);
            if (wBin) {
                wBin.flights++;
                wBin.km += ranked.km;
                wBin.minutes += ranked.minutes;
            }
        }

        // Airline aggregation respecting attribution choice
        const rawKey = resolveCarrierKey(rec, carrierAttribution);
        const normKey = rawKey.trim().toUpperCase() || 'UNKNOWN';
        const displayName =
            carrierAttribution === 'operating' && f.operatingCarrier?.trim()
                ? f.operatingCarrier.trim()
                : carrierLabel(f) || rawKey;
        const carrierCode =
            (carrierAttribution === 'operating' ? f.operatingCarrierCode : f.providerCode) ||
            f.providerCode ||
            f.operatingCarrierCode ||
            '';
        let cEntry = carrierMap.get(normKey);
        if (!cEntry) {
            cEntry = {
                key: normKey,
                name: displayName,
                code: carrierCode.toUpperCase(),
                flights: 0,
                km: 0,
                minutes: 0,
                alliances: [],
                fleetTypes: [],
                onTimePct: null,
                sampleSize: 0,
                firstDate: f.departureDate || '',
                lastDate: f.departureDate || '',
                alliSet: new Set(),
                fleetSet: new Set(),
            };
            carrierMap.set(normKey, cEntry);
        }
        cEntry.flights++;
        cEntry.km += ranked.km;
        cEntry.minutes += ranked.minutes;
        if (f.vehicleModel?.trim()) cEntry.fleetSet.add(f.vehicleModel.trim());
        const ally = resolveHistoricalAlliance(carrierCode || normKey, f.departureDate);
        if (ally) cEntry.alliSet.add(ally);
        if (f.departureDate) {
            if (!cEntry.firstDate || f.departureDate < cEntry.firstDate) cEntry.firstDate = f.departureDate;
            if (!cEntry.lastDate || f.departureDate > cEntry.lastDate) cEntry.lastDate = f.departureDate;
        }

        // Directional & combined routes
        if (ranked.originCode !== '—' && ranked.destCode !== '—') {
            const dKey = `${ranked.originCode}->${ranked.destCode}`;
            let dRoute = dirRouteMap.get(dKey);
            if (!dRoute) {
                dRoute = {
                    key: dKey,
                    originCode: ranked.originCode,
                    destCode: ranked.destCode,
                    label: `${ranked.originCode} → ${ranked.destCode}`,
                    flights: 0,
                    km: 0,
                    minutes: 0,
                    airlines: [],
                    lastDate: f.departureDate || '',
                    bidirectional: false,
                    airSet: new Set(),
                };
                dirRouteMap.set(dKey, dRoute);
            }
            dRoute.flights++;
            dRoute.km += ranked.km;
            dRoute.minutes += ranked.minutes;
            dRoute.airSet.add(displayName);
            if (f.departureDate && (!dRoute.lastDate || f.departureDate > dRoute.lastDate)) dRoute.lastDate = f.departureDate;

            const pair = [ranked.originCode, ranked.destCode].sort();
            const cKey = `${pair[0]}<->${pair[1]}`;
            let cRoute = combRouteMap.get(cKey);
            if (!cRoute) {
                cRoute = {
                    key: cKey,
                    originCode: pair[0],
                    destCode: pair[1],
                    label: `${pair[0]} ↔ ${pair[1]}`,
                    flights: 0,
                    km: 0,
                    minutes: 0,
                    airlines: [],
                    lastDate: f.departureDate || '',
                    bidirectional: true,
                    airSet: new Set(),
                };
                combRouteMap.set(cKey, cRoute);
            }
            cRoute.flights++;
            cRoute.km += ranked.km;
            cRoute.minutes += ranked.minutes;
            cRoute.airSet.add(displayName);
            if (f.departureDate && (!cRoute.lastDate || f.departureDate > cRoute.lastDate)) cRoute.lastDate = f.departureDate;

            const ends = journeyEnds(f);
            if (ends) {
                const wr = worldRouteMap.get(cKey);
                if (wr) wr.count += 1;
                else {
                    worldRouteMap.set(cKey, {
                        from: ends.from,
                        to: ends.to,
                        count: 1,
                        label: `${pair[0]} ↔ ${pair[1]}`,
                        mode: 'Flight',
                    });
                }
            }
        }
    }

    const visitStats = countAirportVisits(flights, airportVisitMode);
    const airports: RankedAirportEntry[] = visitStats.map(st => {
        const ap = getAirport(st.code);
        const pp = airportPassportMap.get(st.code);
        const cc = normalizeCountryCode(ap?.countryCode || pp?.countryCode);
        return {
            ...st,
            name: ap?.name || pp?.name || placeName(st.code) || st.code,
            city: ap?.city || placeName(st.code) || st.code,
            countryCode: cc,
            flag: countryFlagEmoji(cc),
            transitOnly: Boolean(pp?.transitOnly),
            stayCount: pp?.stayCount ?? st.visits,
            passport: pp,
        };
    });

    const airlines: RankedCarrierEntry[] = Array.from(carrierMap.values())
        .map(c => {
            const matchedPassport = airlinePassports.find(
                p => p.code.toUpperCase() === c.code || p.label.toLowerCase() === c.name.toLowerCase()
            );
            return {
                key: c.key,
                name: c.name,
                code: c.code,
                flights: c.flights,
                km: c.km,
                minutes: c.minutes,
                alliances: Array.from(c.alliSet),
                fleetTypes: Array.from(c.fleetSet),
                onTimePct: matchedPassport?.onTimePct ?? null,
                sampleSize: matchedPassport?.punctualitySampleSize ?? 0,
                firstDate: c.firstDate,
                lastDate: c.lastDate,
            };
        })
        .sort((a, b) => b.flights - a.flights || b.km - a.km || a.name.localeCompare(b.name));

    const routesDirectional = Array.from(dirRouteMap.values())
        .map(r => ({ ...r, airlines: Array.from(r.airSet) }))
        .sort((a, b) => b.flights - a.flights || b.km - a.km || a.label.localeCompare(b.label));

    const routesCombined = Array.from(combRouteMap.values())
        .map(r => ({ ...r, airlines: Array.from(r.airSet) }))
        .sort((a, b) => b.flights - a.flights || b.km - a.km || a.label.localeCompare(b.label));

    const countries: CountryAviationStat[] = Array.from(countryMap.values())
        .map(c => ({
            countryCode: c.countryCode,
            name: c.name,
            flag: c.flag,
            departures: c.departures,
            arrivals: c.arrivals,
            flights: c.flights,
            airports: Array.from(c.airportSet).sort(),
        }))
        .sort((a, b) => b.flights - a.flights || a.name.localeCompare(b.name));

    const withDist = rankedRows.filter(r => r.km > 0);
    const longestByDistance = withDist.slice().sort((a, b) => b.km - a.km || b.date.localeCompare(a.date)).slice(0, 10);
    const shortestByDistance = withDist.slice().sort((a, b) => a.km - b.km || b.date.localeCompare(a.date)).slice(0, 10);

    const withDur = rankedRows.filter(r => r.minutes > 0);
    const longestByDuration = withDur.slice().sort((a, b) => b.minutes - a.minutes || b.date.localeCompare(a.date)).slice(0, 10);
    const shortestByDuration = withDur.slice().sort((a, b) => a.minutes - b.minutes || b.date.localeCompare(a.date)).slice(0, 10);

    // Year-on-year comparison (using identical traveler & horizon scope)
    let yoy: AviationPassportReportData['yoy'] = null;
    if (/^\d{4}$/.test(year)) {
        const priorYear = String(Number(year) - 1);
        const nowDate = new Date(now);
        const nowYear = String(nowDate.getUTCFullYear());
        const elapsedComparable = year === nowYear;
        const mmddCutoff = `${String(nowDate.getUTCMonth() + 1).padStart(2, '0')}-${String(nowDate.getUTCDate()).padStart(2, '0')}`;
        const priorDataset = filterRecordsByScope(
            allRecords,
            { period: priorYear, memberId: travelerId, horizon: 'completed', attribution: carrierAttribution, airportVisitMode },
            now,
        );
        const priorEligible = elapsedComparable
            ? priorDataset.completedFlown.filter(r => ((r.flight.departureDate || '').slice(5, 10) || '99-99') <= mmddCutoff)
            : priorDataset.completedFlown;
        const priorKm = priorEligible.reduce((s, r) => s + canonicalSegmentDistance(r.flight).km, 0);
        yoy = {
            currentPeriod: year,
            priorPeriod: priorYear,
            currentFlights: flights.length,
            priorFlights: priorEligible.length,
            currentKm: distanceKm,
            priorKm,
            elapsedComparable,
        };
    }

    const totalDays = totalMinutes / 1440;

    return {
        scoped,
        unit,
        carrierAttribution,
        airportVisitMode,
        headline: {
            flightsCount: flights.length,
            uniquePhysicalFlights: uniquePhysicalFlightCount(flights),
            distanceKm,
            distanceDisplay: unit === 'mi' ? Math.round(distanceKm * 0.621371) : distanceKm,
            recordedDistanceCount,
            greatCircleCount,
            unknownDistanceCount,
            earthLaps: Math.round((distanceKm / EARTH_CIRCUMFERENCE_KM) * 100) / 100,
            moonFraction: Math.round((distanceKm / MOON_AVG_DISTANCE_KM) * 1000) / 1000,
            totalMinutes,
            actualTimeCount,
            scheduledFallbackCount,
            unknownTimeCount,
            timeEquivalents: {
                days: Math.round(totalDays * 10) / 10,
                weeks: Math.round((totalDays / 7) * 10) / 10,
                months: Math.round((totalDays / DAYS_PER_MONTH_AVG) * 10) / 10,
                years: Math.round((totalDays / DAYS_PER_YEAR_AVG) * 100) / 100,
            },
            matchedTimingSample: {
                sampleCount: matchedSampleCount,
                blockMinutes: matchedBlockMin,
                airborneMinutes: matchedAirborneMin,
                taxiOutMinutes: matchedTaxiOutMin,
                taxiInMinutes: matchedTaxiInMin,
            },
            distinctAirports: airports.length,
            distinctAirlines: airlines.length,
            distinctRoutesDirectional: routesDirectional.length,
            distinctRoutesCombined: routesCombined.length,
            distinctCountries: countries.length,
        },
        classifications: {
            domestic,
            international,
            unknownGeography,
            shortHaul,
            mediumHaul,
            longHaul,
            unknownHaul,
        },
        frequencies: {
            byYear: Array.from(yearBins.values()),
            byMonth: monthBins,
            byWeekday: weekdayBins,
        },
        yoy,
        records: {
            longestByDistance,
            shortestByDistance,
            longestByDuration,
            shortestByDuration,
            matchedTrackCompare: adv.verifiedTrackCompare,
        },
        airports,
        airlines,
        routesDirectional,
        routesCombined,
        countries,
        worldRoutes: Array.from(worldRouteMap.values()),
        punctuality,
        aircraftCatalog,
        airportPassportMap,
        airlinePassportMap,
    };
}
