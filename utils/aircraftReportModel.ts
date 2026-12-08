import type { Transport } from '../types';
import {
    buildAircraftCatalog,
    type AircraftBodyClass,
    type AirframeEntry,
    type AircraftModelEntry,
} from './flightLogbook';
import { filterRecordsByScope, type ScopedFlightDataset } from './flightReportScope';
import { carrierLabel, placeCode, type JourneyRecord } from './journeysModel';
import { resolveRegistrationCountry } from './aircraftVisuals';

/**
 * Aircraft Report & Verified Historical Age Model (`FUI-040`..`FUI-045`, `A22`, `A24`).
 * Separates aircraft type variants from unique registrations, derives age strictly at historical
 * flight date without inferring from model launch years, and never guesses seat positions.
 */

export interface AircraftAgeResult {
    ageYears: number;
    precision: 'day' | 'month' | 'year';
    referenceYear: number;
    referenceDateLabel: string;
}

export interface AgedFlightRecord {
    flightId: string;
    flightDate: string;
    flightNumber: string;
    airline: string;
    originCode: string;
    destCode: string;
    model: string;
    tailNumber: string;
    referenceDateLabel: string;
    precision: 'day' | 'month' | 'year';
    ageYears: number;
}

export interface AgeDecadeBin {
    decade: string;
    decadeStart: number;
    segments: number;
}

export interface AirframeReportItem extends AirframeEntry {
    registryCountry: { countryCode: string; name: string; flag: string } | null;
}

export interface AircraftReportData {
    scoped: ScopedFlightDataset;
    unit: 'km' | 'mi';
    models: AircraftModelEntry[];
    airframes: AirframeReportItem[];
    distinctModelsCount: number;
    distinctAirframesCount: number;
    completedTotal: number;
    withAircraftTypeCount: number;
    withTailNumberCount: number;
    manufacturers: Array<{ label: string; count: number; pct: number }>;
    bodyClasses: Array<{ bodyClass: AircraftBodyClass; label: string; count: number; pct: number }>;
    ages: {
        knownCount: number;
        unknownCount: number;
        mixedPrecision: boolean;
        medianAgeYears: number | null;
        newest: AgedFlightRecord | null;
        oldest: AgedFlightRecord | null;
        byDecade: AgeDecadeBin[];
    };
    cabins: Array<{ label: string; count: number; pct: number }>;
    seatPositions: {
        window: number;
        aisle: number;
        middle: number;
        unknown: number;
        explicitCount: number;
    };
    topSeats: Array<{ seat: string; count: number }>;
}

const BODY_LABELS: Record<AircraftBodyClass, string> = {
    'wide-body': 'Wide-body',
    'narrow-body': 'Narrow-body',
    regional: 'Regional / Prop',
    unknown: 'Unknown type',
};

/**
 * Computes historical aircraft age at the date of flight (`A22`).
 * Supports `YYYY-MM-DD`, `YYYY-MM`, and `YYYY` precision. Rejects negative ages or future ref dates.
 */
export function computeHistoricalAircraftAge(
    referenceDateRaw?: string,
    flightDateRaw?: string,
): AircraftAgeResult | null {
    const refStr = (referenceDateRaw || '').trim();
    const fltStr = (flightDateRaw || '').trim();
    if (!refStr || !fltStr) return null;

    const fltDayM = fltStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
    const fltMonM = !fltDayM ? fltStr.match(/^(\d{4})-(\d{2})$/) : null;
    const fltYrM = !fltDayM && !fltMonM ? fltStr.match(/^(\d{4})$/) : null;
    if (!fltDayM && !fltMonM && !fltYrM) return null;

    const fy = Number((fltDayM || fltMonM || fltYrM)![1]);
    const fm = fltDayM ? Number(fltDayM[2]) : fltMonM ? Number(fltMonM[2]) : 7;
    const fd = fltDayM ? Number(fltDayM[3]) : 1;
    const fltMs = Date.UTC(fy, fm - 1, fd);

    const dayM = refStr.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (dayM && fltDayM) {
        const ry = Number(dayM[1]);
        const rm = Number(dayM[2]);
        const rd = Number(dayM[3]);
        const refMs = Date.UTC(ry, rm - 1, rd);
        if (!Number.isFinite(refMs) || fltMs < refMs) return null;
        const years = Math.round(((fltMs - refMs) / (365.25 * 86_400_000)) * 10) / 10;
        return { ageYears: years, precision: 'day', referenceYear: ry, referenceDateLabel: dayM[0] };
    }

    const monthM = refStr.match(/^(\d{4})-(\d{2})/) || dayM;
    if (monthM && (fltDayM || fltMonM)) {
        const ry = Number(monthM[1]);
        const rm = Number(monthM[2]);
        if (rm < 1 || rm > 12) return null;
        const totalMonths = (fy - ry) * 12 + (fm - rm);
        if (totalMonths < 0) return null;
        return {
            ageYears: Math.round((totalMonths / 12) * 10) / 10,
            precision: 'month',
            referenceYear: ry,
            referenceDateLabel: `${monthM[1]}-${monthM[2]}`,
        };
    }

    const yearM = refStr.match(/^(\d{4})/);
    if (yearM) {
        const ry = Number(yearM[1]);
        const diff = fy - ry;
        if (diff < 0) return null;
        return {
            ageYears: diff,
            precision: 'year',
            referenceYear: ry,
            referenceDateLabel: yearM[1],
        };
    }

    return null;
}

function normalizeCabin(raw?: string): string {
    const clean = (raw || '').trim().toLowerCase();
    if (!clean) return 'Unknown';
    if (/first/.test(clean)) return 'First';
    if (/business|upper/.test(clean)) return 'Business';
    if (/premium/.test(clean)) return 'Premium Economy';
    if (/economy|coach|basic/.test(clean)) return 'Economy';
    return 'Other';
}

export function buildAircraftReport(
    allRecords: JourneyRecord[],
    options: {
        year?: string;
        travelerId?: string;
        unit?: 'km' | 'mi';
        now?: number;
    } = {},
): AircraftReportData {
    const now = options.now ?? Date.now();
    const scoped = filterRecordsByScope(
        allRecords,
        {
            period: options.year || 'all',
            memberId: options.travelerId || 'all',
            horizon: 'completed',
        },
        now,
    );
    const flights = scoped.completedFlown;
    const catalog = buildAircraftCatalog(flights, now);

    const mfgCounts = new Map<string, number>();
    const bodyCounts = new Map<AircraftBodyClass, number>([
        ['wide-body', 0],
        ['narrow-body', 0],
        ['regional', 0],
        ['unknown', 0],
    ]);

    for (const m of catalog.models) {
        mfgCounts.set(m.manufacturer, (mfgCounts.get(m.manufacturer) || 0) + m.completedCount);
        bodyCounts.set(m.bodyClass, (bodyCounts.get(m.bodyClass) || 0) + m.completedCount);
    }

    const totalFlights = Math.max(0, flights.length);
    const knownTypeDenom = Math.max(1, catalog.coverage.withAircraftType);

    const manufacturers = Array.from(mfgCounts.entries())
        .map(([label, count]) => ({
            label,
            count,
            pct: Math.round((count / knownTypeDenom) * 100),
        }))
        .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));

    const bodyClasses = (['wide-body', 'narrow-body', 'regional', 'unknown'] as AircraftBodyClass[])
        .map(bc => ({
            bodyClass: bc,
            label: BODY_LABELS[bc],
            count: bodyCounts.get(bc) || 0,
            pct: totalFlights > 0 ? Math.round(((bodyCounts.get(bc) || 0) / totalFlights) * 100) : 0,
        }))
        .filter(b => b.count > 0);

    const agedRecords: AgedFlightRecord[] = [];
    const decadeMap = new Map<number, number>();
    const precisionSet = new Set<'day' | 'month' | 'year'>();

    const cabinCounts = new Map<string, number>();
    let windowSeat = 0;
    let aisleSeat = 0;
    let middleSeat = 0;
    let unknownSeatPos = 0;
    const seatNumberCounts = new Map<string, number>();

    for (const rec of flights) {
        const f: Transport = rec.flight;
        const flightDate = f.actualDepartureDate || f.departureDate || '';
        const ageRes = computeHistoricalAircraftAge(f.aircraftReferenceDate, flightDate);
        if (ageRes) {
            precisionSet.add(ageRes.precision);
            agedRecords.push({
                flightId: f.id,
                flightDate,
                flightNumber: f.identifier || '—',
                airline: carrierLabel(f) || f.provider || 'Unknown',
                originCode: placeCode(f.origin, 'Flight') || '—',
                destCode: placeCode(f.destination, 'Flight') || '—',
                model: f.vehicleModel?.trim() || 'Unknown aircraft',
                tailNumber: f.tailNumber?.trim() || 'Unknown tail',
                referenceDateLabel: ageRes.referenceDateLabel,
                precision: ageRes.precision,
                ageYears: ageRes.ageYears,
            });
            const decadeStart = Math.floor(ageRes.referenceYear / 10) * 10;
            decadeMap.set(decadeStart, (decadeMap.get(decadeStart) || 0) + 1);
        }

        const cabin = normalizeCabin(f.travelClass);
        cabinCounts.set(cabin, (cabinCounts.get(cabin) || 0) + 1);

        // Seat preference ONLY from explicit f.seatType (never guess from seat letter)
        const st = (f.seatType || '').trim().toLowerCase();
        if (st === 'window') windowSeat++;
        else if (st === 'aisle') aisleSeat++;
        else if (st === 'middle') middleSeat++;
        else unknownSeatPos++;

        const sn = (f.seatNumber || '').trim().toUpperCase();
        if (sn) seatNumberCounts.set(sn, (seatNumberCounts.get(sn) || 0) + 1);
    }

    const sortedAges = agedRecords.slice().sort((a, b) => a.ageYears - b.ageYears || a.flightDate.localeCompare(b.flightDate));
    let medianAgeYears: number | null = null;
    if (sortedAges.length > 0) {
        const mid = Math.floor(sortedAges.length / 2);
        medianAgeYears = sortedAges.length % 2 === 1
            ? sortedAges[mid].ageYears
            : Math.round(((sortedAges[mid - 1].ageYears + sortedAges[mid].ageYears) / 2) * 10) / 10;
    }

    const byDecade: AgeDecadeBin[] = Array.from(decadeMap.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([decadeStart, segments]) => ({
            decade: `${decadeStart}s`,
            decadeStart,
            segments,
        }));

    const cabins = ['Economy', 'Premium Economy', 'Business', 'First', 'Other', 'Unknown']
        .map(label => {
            const count = cabinCounts.get(label) || 0;
            return {
                label,
                count,
                pct: totalFlights > 0 ? Math.round((count / totalFlights) * 100) : 0,
            };
        })
        .filter(c => c.count > 0);

    const topSeats = Array.from(seatNumberCounts.entries())
        .map(([seat, count]) => ({ seat, count }))
        .sort((a, b) => b.count - a.count || a.seat.localeCompare(b.seat))
        .slice(0, 8);

    const airframes: AirframeReportItem[] = catalog.airframes.map(af => ({
        ...af,
        registryCountry: resolveRegistrationCountry(af.registration),
    }));

    return {
        scoped,
        unit: options.unit ?? 'km',
        models: catalog.models,
        airframes,
        distinctModelsCount: catalog.models.length,
        distinctAirframesCount: airframes.length,
        completedTotal: catalog.coverage.completedTotal,
        withAircraftTypeCount: catalog.coverage.withAircraftType,
        withTailNumberCount: catalog.coverage.withTailNumber,
        manufacturers,
        bodyClasses,
        ages: {
            knownCount: agedRecords.length,
            unknownCount: Math.max(0, totalFlights - agedRecords.length),
            mixedPrecision: precisionSet.size > 1,
            medianAgeYears,
            newest: sortedAges.length > 0 ? sortedAges[0] : null,
            oldest: sortedAges.length > 0 ? sortedAges[sortedAges.length - 1] : null,
            byDecade,
        },
        cabins,
        seatPositions: {
            window: windowSeat,
            aisle: aisleSeat,
            middle: middleSeat,
            unknown: unknownSeatPos,
            explicitCount: windowSeat + aisleSeat + middleSeat,
        },
        topSeats,
    };
}
