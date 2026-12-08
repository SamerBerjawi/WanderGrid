import type { Transport, User } from '../types';
import { getCoordinatesSync } from '../services/geocoding';
import { resolveSegmentPassengers } from './flightScope';
import { computeFlightMetrics } from './flightMetrics';
import { getActualGateDelayMinutes } from './flightTime';
import { detectDisruptions } from './flightDisruptions';
import { formatDate } from './formatters';
import {
    carrierLabel,
    journeyKm,
    journeyMinutes,
    journeyStatus,
    placeCode,
    placeName,
    type JourneyRecord,
} from './journeysModel';

/**
 * Advanced Aviation Analytics, Punctuality, Member Profiles, Achievements & Recap Engine (`ANA-01`..`ANA-05`).
 */

export type AnalyticsHorizon = 'completed' | 'all' | 'upcoming' | 'planned' | 'disruptions';

export function filterByAnalyticsHorizon(
    records: JourneyRecord[],
    horizon: AnalyticsHorizon,
    now = Date.now()
): JourneyRecord[] {
    if (horizon === 'all') return records;
    if (horizon === 'disruptions') {
        const disruptedIds = new Set(detectDisruptions(records, now).map(d => d.record.flight.id));
        return records.filter(r => disruptedIds.has(r.flight.id));
    }
    return records.filter(r => {
        const st = journeyStatus(r.flight, now);
        const isIndependentTrip = r.trip.id === 'unassigned' || r.trip.id.startsWith('unassigned');
        const isProposed = r.flight.bookingStatus === 'planned' || (!r.flight.bookingStatus && !isIndependentTrip && r.trip.status === 'Planning');
        if (horizon === 'completed') return st.state === 'done' && !isProposed;
        if (horizon === 'upcoming') return st.state === 'scheduled' && !isProposed;
        if (horizon === 'planned') return st.state === 'scheduled' && isProposed;
        return true;
    });
}

export function uniquePhysicalFlightCount(records: JourneyRecord[]): number {
    const keys = new Set<string>();
    for (const r of records) {
        const f = r.flight;
        const key = f.flightInstanceId
            || `${(f.identifier || '').replace(/[\s-]+/g, '').toUpperCase()}|${placeCode(f.origin, f.mode)}|${placeCode(f.destination, f.mode)}|${(f.departureDate || '').slice(0, 10)}|${f.departureTime || ''}`;
        keys.add(key);
    }
    return keys.size;
}

/* ------------------------------------------------------------------ */
/* ANA-02: Trends, Timing, Geography, Spend Efficiency & Track Ratio  */
/* ------------------------------------------------------------------ */

export interface LabelValueCount {
    label: string;
    count: number;
    km: number;
}

export interface AdvancedAnalyticsSummary {
    uniquePhysicalFlights: number;
    segmentCount: number;
    byMonth: LabelValueCount[];
    bySeason: LabelValueCount[];
    byWeekday: LabelValueCount[];
    byTimeOfDay: LabelValueCount[];
    byHaulBand: LabelValueCount[];
    bySeatType: LabelValueCount[];
    domesticCount: number;
    internationalCount: number;
    longestFlight: { label: string; km: number; date: string; flightId: string } | null;
    shortestFlight: { label: string; km: number; date: string; flightId: string } | null;
    costPerFlight: number | null;
    costPerKm: number | null;
    costPerHour: number | null;
    verifiedTrackCompare: {
        sampleSize: number;
        totalActualKm: number;
        totalGreatCircleKm: number;
        deltaPct: number | null;
    };
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function computeAdvancedBreakdowns(records: JourneyRecord[], now = Date.now()): AdvancedAnalyticsSummary {
    const active = records.filter(r => journeyStatus(r.flight, now).state !== 'cancelled');
    const metrics = computeFlightMetrics(records, now);

    const byMonth: LabelValueCount[] = MONTH_NAMES.map(label => ({ label, count: 0, km: 0 }));
    const bySeason: LabelValueCount[] = [
        { label: 'Winter (Dec–Feb)', count: 0, km: 0 },
        { label: 'Spring (Mar–May)', count: 0, km: 0 },
        { label: 'Summer (Jun–Aug)', count: 0, km: 0 },
        { label: 'Autumn (Sep–Nov)', count: 0, km: 0 },
    ];
    const byWeekday: LabelValueCount[] = WEEKDAY_NAMES.map(label => ({ label, count: 0, km: 0 }));
    const byTimeOfDay: LabelValueCount[] = [
        { label: 'Night (00–06)', count: 0, km: 0 },
        { label: 'Morning (06–12)', count: 0, km: 0 },
        { label: 'Afternoon (12–18)', count: 0, km: 0 },
        { label: 'Evening (18–24)', count: 0, km: 0 },
    ];
    const byHaulBand: LabelValueCount[] = [
        { label: 'Short (< 1,500 km)', count: 0, km: 0 },
        { label: 'Medium (1,500–4,000 km)', count: 0, km: 0 },
        { label: 'Long (4,000–10,000 km)', count: 0, km: 0 },
        { label: 'Ultra-long (> 10,000 km)', count: 0, km: 0 },
    ];
    const seatMap = new Map<string, LabelValueCount>();

    let domesticCount = 0;
    let internationalCount = 0;
    let longestFlight: AdvancedAnalyticsSummary['longestFlight'] = null;
    let shortestFlight: AdvancedAnalyticsSummary['shortestFlight'] = null;

    let trackSample = 0;
    let totalActualTrackKm = 0;
    let totalGcTrackKm = 0;

    for (const r of active) {
        const f = r.flight;
        const km = Math.round(journeyKm(f));
        const depDate = (f.departureDate || '').slice(0, 10);

        if (/^\d{4}-\d{2}-\d{2}$/.test(depDate)) {
            const m = Number(depDate.slice(5, 7)) - 1;
            if (m >= 0 && m < 12) {
                byMonth[m].count++;
                byMonth[m].km += km;
                const sIdx = m === 11 || m <= 1 ? 0 : m <= 4 ? 1 : m <= 7 ? 2 : 3;
                bySeason[sIdx].count++;
                bySeason[sIdx].km += km;
            }
            const wd = new Date(`${depDate}T12:00:00Z`).getUTCDay();
            if (wd >= 0 && wd < 7) {
                byWeekday[wd].count++;
                byWeekday[wd].km += km;
            }
        }

        if (/^\d{2}:\d{2}/.test(f.departureTime || '')) {
            const hh = Number(f.departureTime.slice(0, 2));
            const tIdx = hh < 6 ? 0 : hh < 12 ? 1 : hh < 18 ? 2 : 3;
            byTimeOfDay[tIdx].count++;
            byTimeOfDay[tIdx].km += km;
        }

        if (km > 0) {
            const hIdx = km < 1500 ? 0 : km <= 4000 ? 1 : km <= 10000 ? 2 : 3;
            byHaulBand[hIdx].count++;
            byHaulBand[hIdx].km += km;

            const label = `${placeCode(f.origin, f.mode)} → ${placeCode(f.destination, f.mode)}`;
            if (!longestFlight || km > longestFlight.km) {
                longestFlight = { label, km, date: depDate, flightId: f.id };
            }
            if (!shortestFlight || km < shortestFlight.km) {
                shortestFlight = { label, km, date: depDate, flightId: f.id };
            }
        }

        const seatKey = f.seatType || 'Unspecified';
        const sEntry = seatMap.get(seatKey) ?? { label: seatKey, count: 0, km: 0 };
        sEntry.count++;
        sEntry.km += km;
        seatMap.set(seatKey, sEntry);

        const oc = getCoordinatesSync(f.origin)?.countryCode;
        const dc = getCoordinatesSync(f.destination)?.countryCode;
        if (oc && dc) {
            if (oc === dc) domesticCount++;
            else internationalCount++;
        }

        if (f.trackMetadata && !f.trackMetadata.isPartial && f.trackMetadata.actualDistanceKm && f.trackMetadata.actualDistanceKm > 0 && km > 0) {
            trackSample++;
            totalActualTrackKm += f.trackMetadata.actualDistanceKm;
            totalGcTrackKm += km;
        }
    }

    const activeFlownKm = active.reduce((s, r) => s + journeyKm(r.flight), 0);
    const activeFlownHours = active.reduce((s, r) => s + journeyMinutes(r.flight), 0) / 60;
    const totalCost = metrics.costs.total;
    const costBearing = metrics.costs.costBearingCount;

    return {
        uniquePhysicalFlights: uniquePhysicalFlightCount(active),
        segmentCount: active.length,
        byMonth,
        bySeason,
        byWeekday,
        byTimeOfDay,
        byHaulBand,
        bySeatType: Array.from(seatMap.values()).sort((a, b) => b.count - a.count),
        domesticCount,
        internationalCount,
        longestFlight,
        shortestFlight,
        costPerFlight: costBearing > 0 ? Math.round(totalCost / costBearing) : null,
        costPerKm: totalCost > 0 && activeFlownKm > 0 ? Math.round((totalCost / activeFlownKm) * 100) / 100 : null,
        costPerHour: totalCost > 0 && activeFlownHours > 0 ? Math.round(totalCost / activeFlownHours) : null,
        verifiedTrackCompare: {
            sampleSize: trackSample,
            totalActualKm: Math.round(totalActualTrackKm),
            totalGreatCircleKm: Math.round(totalGcTrackKm),
            deltaPct: trackSample > 0 && totalGcTrackKm > 0
                ? Math.round(((totalActualTrackKm - totalGcTrackKm) / totalGcTrackKm) * 1000) / 10
                : null,
        },
    };
}

/* ------------------------------------------------------------------ */
/* ANA-03: Actual Arrival Punctuality & Delay Distribution            */
/* ------------------------------------------------------------------ */

export interface PunctualityReport {
    totalEvaluatedEligible: number;
    sampleSize: number;
    anyLateCount: number;
    unverifiedCount: number;
    cancelledCount: number;
    divertedCount: number;
    coveragePct: number;
    onTimePct: number | null;
    thresholdMinutes: number;
    meanDelayMin: number | null;
    medianDelayMin: number | null;
    totalPositiveDelayMin: number;
    netDelayMin: number;
    buckets: {
        early: number;     // <= -5m
        onTime: number;    // -4 .. threshold - 1
        minor: number;     // threshold .. 59m
        major: number;     // 60 .. 179m
        severe: number;    // >= 180m
    };
    disclaimer: string;
}

export function computePunctualityAnalytics(
    records: JourneyRecord[],
    thresholdMinutes = 15,
    now = Date.now()
): PunctualityReport {
    const delays: number[] = [];
    let unverifiedCount = 0;
    let cancelledCount = 0;
    let divertedCount = 0;
    const buckets = { early: 0, onTime: 0, minor: 0, major: 0, severe: 0 };

    for (const r of records) {
        const f = r.flight;
        const st = journeyStatus(f, now);
        if (st.state === 'cancelled') { cancelledCount++; continue; }
        if (f.operationalStatus === 'diverted') { divertedCount++; continue; }
        if (st.state !== 'done' || f.operationalStatus === 'returned') continue;

        const delay = getActualGateDelayMinutes(f, 'arrival');
        if (delay === null) {
            unverifiedCount++;
            continue;
        }

        delays.push(delay);
        if (delay <= -5) buckets.early++;
        else if (delay < thresholdMinutes) buckets.onTime++;
        else if (delay < 60) buckets.minor++;
        else if (delay < 180) buckets.major++;
        else buckets.severe++;
    }

    const totalEligible = delays.length + unverifiedCount;
    const coveragePct = totalEligible > 0 ? Math.round((delays.length / totalEligible) * 100) : 0;
    const sorted = [...delays].sort((a, b) => a - b);
    const medianDelayMin = sorted.length === 0
        ? null
        : sorted.length % 2 === 1
            ? Math.round(sorted[(sorted.length - 1) / 2])
            : Math.round((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2);

    const netDelayMin = delays.reduce((s, d) => s + d, 0);
    const totalPositiveDelayMin = delays.filter(d => d > 0).reduce((s, d) => s + d, 0);
    const onTimeCount = buckets.early + buckets.onTime;

    return {
        totalEvaluatedEligible: totalEligible,
        sampleSize: delays.length,
        anyLateCount: delays.filter(d => d > 0).length,
        unverifiedCount,
        cancelledCount,
        divertedCount,
        coveragePct,
        onTimePct: delays.length > 0 ? Math.round((onTimeCount / delays.length) * 100) : null,
        thresholdMinutes,
        meanDelayMin: delays.length > 0 ? Math.round(netDelayMin / delays.length) : null,
        medianDelayMin,
        totalPositiveDelayMin: Math.round(totalPositiveDelayMin),
        netDelayMin: Math.round(netDelayMin),
        buckets,
        disclaimer: 'Historical on-time rate includes only completed flights with verified actual arrival timestamps and is not a predictive guarantee for future schedules.',
    };
}

/* ------------------------------------------------------------------ */
/* ANA-04: Workspace Member & Companion Aviation Profiles             */
/* ------------------------------------------------------------------ */

export interface MemberAviationProfile {
    id: string;
    name: string;
    isCompanion: boolean;
    completedCount: number;
    upcomingCount: number;
    km: number;
    minutes: number;
    airports: number;
    soloCount: number;
    togetherCount: number;
    firstFlightDate: string;
    firstAirline: string;
    firstAirport: string;
}

export function computeMemberProfiles(records: JourneyRecord[], users: User[], now = Date.now()): MemberAviationProfile[] {
    const names = new Map<string, { name: string; isCompanion: boolean }>();
    for (const u of users) names.set(u.id, { name: u.name || u.email || u.id, isCompanion: false });
    for (const r of records) {
        for (const c of r.trip.companions || []) {
            if (!c.isPayerOnly && c.id && !names.has(c.id)) {
                names.set(c.id, { name: c.name || c.id, isCompanion: true });
            }
        }
    }

    const accum = new Map<string, MemberAviationProfile & { airportsSet: Set<string>; sortedLegs: Array<{ date: string; airline: string; airport: string }> }>();

    for (const r of records) {
        const f = r.flight;
        const st = journeyStatus(f, now);
        if (st.state === 'cancelled') continue;
        const done = st.state === 'done';
        const pax = resolveSegmentPassengers(f, r.trip);
        if (pax.length === 0) continue;

        const isSolo = pax.length === 1;
        const km = done ? journeyKm(f) : 0;
        const min = done ? journeyMinutes(f) : 0;
        const org = placeCode(f.origin, f.mode);
        const dst = placeCode(f.destination, f.mode);
        const depDate = (f.departureDate || '').slice(0, 10);
        const airline = carrierLabel(f).trim();

        for (const pid of pax) {
            const meta = names.get(pid) ?? { name: pid, isCompanion: false };
            const cur = accum.get(pid) ?? {
                id: pid,
                name: meta.name,
                isCompanion: meta.isCompanion,
                completedCount: 0,
                upcomingCount: 0,
                km: 0,
                minutes: 0,
                airports: 0,
                soloCount: 0,
                togetherCount: 0,
                firstFlightDate: '',
                firstAirline: '',
                firstAirport: '',
                airportsSet: new Set<string>(),
                sortedLegs: [],
            };

            if (done) {
                cur.completedCount++;
                cur.km += km;
                cur.minutes += min;
            } else {
                cur.upcomingCount++;
            }
            if (isSolo) cur.soloCount++;
            else cur.togetherCount++;

            if (org && org !== '—') cur.airportsSet.add(org);
            if (dst && dst !== '—') cur.airportsSet.add(dst);
            cur.sortedLegs.push({ date: depDate, airline, airport: org !== '—' ? org : dst });
            accum.set(pid, cur);
        }
    }

    return Array.from(accum.values())
        .map(({ airportsSet, sortedLegs, ...rest }) => {
            const ordered = sortedLegs
                .filter(l => l.date)
                .sort((a, b) => a.date.localeCompare(b.date));
            const first = ordered[0];
            return {
                ...rest,
                km: Math.round(rest.km),
                airports: airportsSet.size,
                firstFlightDate: first?.date || '',
                firstAirline: first?.airline || '',
                firstAirport: first?.airport || '',
            };
        })
        .sort((a, b) => b.completedCount - a.completedCount || b.km - a.km || a.name.localeCompare(b.name));
}

/* ------------------------------------------------------------------ */
/* ANA-05: Achievements, Year-in-Review Recap & Methodology Export    */
/* ------------------------------------------------------------------ */

export interface AviationAchievement {
    id: string;
    title: string;
    description: string;
    unlocked: boolean;
    valueLabel: string;
    basis: 'verified_actual' | 'estimated';
}

export interface AviationRecap {
    year: string;
    completedFlights: number;
    uniqueAirports: number;
    uniqueCountries: number;
    totalKm: number;
    totalHours: number;
    earthCircumferences: number;
    topCarrier: string | null;
    topAirport: string | null;
    topAircraft: string | null;
    longestFlightLabel: string | null;
    longestKm: number;
    onTimePct: number | null;
    punctualitySampleSize: number;
    achievements: AviationAchievement[];
    methodologyNote: string;
}

export function computeAviationRecap(records: JourneyRecord[], year: string, now = Date.now()): AviationRecap {
    const completedAll = records.filter(r => journeyStatus(r.flight, now).state === 'done');
    const yearFiltered = year === 'all'
        ? completedAll
        : completedAll.filter(r => (r.flight.departureDate || '').startsWith(year));

    const m = computeFlightMetrics(yearFiltered, now);
    const punctuality = computePunctualityAnalytics(yearFiltered, 15, now);
    const adv = computeAdvancedBreakdowns(yearFiltered, now);

    const carrierCounts = new Map<string, number>();
    const airportCounts = new Map<string, number>();
    const aircraftCounts = new Map<string, number>();
    let longHaulCount = 0;

    for (const r of yearFiltered) {
        const f = r.flight;
        const c = carrierLabel(f).trim();
        if (c) carrierCounts.set(c, (carrierCounts.get(c) || 0) + 1);
        const o = placeCode(f.origin, f.mode);
        const d = placeCode(f.destination, f.mode);
        if (o && o !== '—') airportCounts.set(o, (airportCounts.get(o) || 0) + 1);
        if (d && d !== '—') airportCounts.set(d, (airportCounts.get(d) || 0) + 1);
        if (f.vehicleModel?.trim()) {
            const ac = f.vehicleModel.trim();
            aircraftCounts.set(ac, (aircraftCounts.get(ac) || 0) + 1);
        }
        if (journeyKm(f) >= 4000) longHaulCount++;
    }

    const topOf = (map: Map<string, number>) => {
        const entries = Array.from(map.entries()).sort((a, b) => b[1] - a[1]);
        return entries[0] ? `${entries[0][0]} (${entries[0][1]})` : null;
    };

    const totalKm = Math.round(m.flown.km);
    const totalHours = Math.round((m.flown.minutes / 60) * 10) / 10;
    const hasActualBasis = m.flown.actualMinutesCount > 0 || m.flown.recordedTrackKmCount > 0;
    const basis: AviationAchievement['basis'] = hasActualBasis ? 'verified_actual' : 'estimated';

    const achievements: AviationAchievement[] = [
        {
            id: 'first-flight',
            title: 'First Takeoff',
            description: 'Complete your first logged flight',
            unlocked: completedAll.length >= 1,
            valueLabel: `${completedAll.length} completed`,
            basis,
        },
        {
            id: 'around-earth',
            title: 'Once Around the World',
            description: 'Fly at least 40,075 km cumulative distance',
            unlocked: computeFlightMetrics(completedAll, now).flown.km >= 40075,
            valueLabel: `${Math.round(computeFlightMetrics(completedAll, now).flown.km).toLocaleString('en-US')} km`,
            basis: m.flown.recordedTrackKmCount > 0 ? 'verified_actual' : 'estimated',
        },
        {
            id: 'airports-10',
            title: 'Airport Collector (10+)',
            description: 'Pass through 10 unique airports (stays or connections)',
            unlocked: computeFlightMetrics(completedAll, now).flown.airports >= 10,
            valueLabel: `${computeFlightMetrics(completedAll, now).flown.airports} airports`,
            basis: 'verified_actual',
        },
        {
            id: 'long-haul',
            title: 'Long-Haul Explorer',
            description: 'Complete a flight exceeding 4,000 km',
            unlocked: longHaulCount >= 1 || completedAll.some(r => journeyKm(r.flight) >= 4000),
            valueLabel: adv.longestFlight ? `${adv.longestFlight.km.toLocaleString('en-US')} km max` : '0 km',
            basis: 'estimated',
        },
        {
            id: 'century-air',
            title: '100 Hours Aloft',
            description: 'Spend 100 cumulative block hours flying',
            unlocked: computeFlightMetrics(completedAll, now).flown.minutes >= 6000,
            valueLabel: `${Math.round(computeFlightMetrics(completedAll, now).flown.minutes / 60)} hrs`,
            basis: m.flown.actualMinutesCount > 0 ? 'verified_actual' : 'estimated',
        },
    ];

    return {
        year,
        completedFlights: yearFiltered.length,
        uniqueAirports: m.flown.airports,
        uniqueCountries: m.flown.stayCountries,
        totalKm,
        totalHours,
        earthCircumferences: Math.round((totalKm / 40075) * 100) / 100,
        topCarrier: topOf(carrierCounts),
        topAirport: topOf(airportCounts),
        topAircraft: topOf(aircraftCounts),
        longestFlightLabel: adv.longestFlight?.label || null,
        longestKm: adv.longestFlight?.km || 0,
        onTimePct: punctuality.onTimePct,
        punctualitySampleSize: punctuality.sampleSize,
        achievements,
        methodologyNote: `Generated ${formatDate(new Date(now).toISOString().slice(0, 10), 'short-with-year')}. Completed flights exclude cancelled segments; stay countries exclude transit-only layovers; on-time rate covers only flights with verified actual arrival timestamps (${punctuality.sampleSize}/${punctuality.totalEvaluatedEligible}).`,
    };
}

export function buildRecapExportPayload(recap: AviationRecap, format: 'json' | 'csv'): string {
    if (format === 'json') {
        return JSON.stringify(recap, null, 2);
    }
    const rows = [
        ['Metric', 'Value'],
        ['Period', recap.year],
        ['Completed flights', String(recap.completedFlights)],
        ['Total distance (km)', String(recap.totalKm)],
        ['Block hours', String(recap.totalHours)],
        ['Unique airports', String(recap.uniqueAirports)],
        ['Destination countries (excl. transit)', String(recap.uniqueCountries)],
        ['Top carrier', recap.topCarrier || '—'],
        ['Top airport', recap.topAirport || '—'],
        ['Top aircraft', recap.topAircraft || '—'],
        ['Longest route', recap.longestFlightLabel ? `${recap.longestFlightLabel} (${recap.longestKm} km)` : '—'],
        ['On-time arrival rate', recap.onTimePct != null ? `${recap.onTimePct}% (n=${recap.punctualitySampleSize})` : 'Insufficient verified actuals'],
        ['Methodology', recap.methodologyNote],
    ];
    const escapeCsvCell = (raw: string): string => {
        const str = String(raw ?? '');
        const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
        return `"${safe.replace(/"/g, '""')}"`;
    };
    return rows.map(r => r.map(escapeCsvCell).join(',')).join('\n');
}
