import { performance } from 'node:perf_hooks';
import type { Trip, VisitedItem } from '../types';
import { activityForCountry, buildTrackedCities } from '../utils/atlasModel';
import { buildMergePlan } from '../utils/atlasMergePlan';
import { mergeCountryRecords } from '../services/countryRegistry';

export interface AtlasBenchmarkRow {
    records: number;
    mergeCountriesMs: number;
    buildCitiesMs: number;
    mergePlanMs: number;
    activityMs: number;
    heapDeltaMb: number;
}

const CODES = ['US', 'FR', 'JP', 'GB', 'DE', 'IT', 'ES', 'PT', 'BR', 'AU', 'CA', 'NL'];
const CITIES = ['New York', 'Paris', 'Tokyo', 'London', 'Berlin', 'Rome', 'Madrid', 'Lisbon', 'Rio', 'Sydney', 'Toronto', 'Amsterdam'];

export function generateSyntheticAtlasFixture(count: number): {
    visited: VisitedItem[];
    trips: Trip[];
    flights: any[];
    roadTrips: any[];
} {
    const visited: VisitedItem[] = [];
    const trips: Trip[] = [];
    const flights: any[] = [];
    const roadTrips: any[] = [];

    for (let i = 0; i < count; i++) {
        const idx = i % CODES.length;
        const code = CODES[idx];
        const city = CITIES[idx];
        const year = 2012 + (i % 14);
        const month = String((i % 12) + 1).padStart(2, '0');
        const day = String((i % 27) + 1).padStart(2, '0');
        const date = `${year}-${month}-${day}`;

        if (i % 3 === 0) {
            visited.push({
                id: i % 6 === 0 ? `country_${code}` : `legacy_${code}_${i}`,
                type: 'country',
                code,
                name: code,
                residenceStatus: i % 9 === 0 ? 'wishlist' : 'visited',
                visitDate: date,
                isManual: true,
                notes: `Visit note ${i}`,
            });
        } else {
            visited.push({
                id: `city_${i}`,
                type: 'city',
                code: city,
                name: i % 5 === 0 ? `${city} ` : city,
                countryCode: i % 7 === 0 ? 'XX' : code,
                countryName: code,
                lat: 10 + (i % 40),
                lng: -20 + (i % 60),
                visitDate: date,
                isManual: i % 2 === 0,
            });
        }

        if (i < Math.max(10, Math.floor(count / 4))) {
            trips.push({
                id: `trip_${i}`,
                name: `Trip ${i}`,
                location: `${city}, ${code}`,
                startDate: date,
                endDate: date,
                status: 'Past',
                coordinates: { lat: 10 + (i % 40), lng: -20 + (i % 60), countryCode: code, country: code },
                participants: ['u1'],
                transports: [],
                locations: [{ id: `loc_${i}`, name: `Stop ${city}`, coordinates: { lat: 11, lng: 12 } }],
            } as unknown as Trip);
        }

        if (i < Math.max(10, Math.floor(count / 4))) {
            flights.push({
                id: `flt_${i}`,
                origin: 'BRU',
                destination: code === 'US' ? 'JFK' : 'CDG',
                destCity: city,
                destCountryCode: code,
                destLat: 10 + (i % 40),
                destLng: -20 + (i % 60),
                departureDate: date,
                arrivalDate: date,
                status: 'Past',
                mode: 'Flight',
            });
        }
    }

    return { visited, trips, flights, roadTrips };
}

const ms = (fn: () => void): number => {
    const t0 = performance.now();
    fn();
    return Math.round((performance.now() - t0) * 100) / 100;
};

export function runAtlasBenchmarkSuite(counts: number[] = [100, 1000, 10000, 50000]): AtlasBenchmarkRow[] {
    const rows: AtlasBenchmarkRow[] = [];
    for (const records of counts) {
        if (typeof globalThis.gc === 'function') globalThis.gc();
        const memBefore = process.memoryUsage().heapUsed;
        const { visited, trips, flights, roadTrips } = generateSyntheticAtlasFixture(records);

        const mergeCountriesMs = ms(() => { mergeCountryRecords(visited); });
        const buildCitiesMs = ms(() => { buildTrackedCities(visited, trips, flights, roadTrips); });
        const mergePlanMs = ms(() => { buildMergePlan(visited); });
        const activityMs = ms(() => { activityForCountry('FR', trips, flights, roadTrips); });

        const memAfter = process.memoryUsage().heapUsed;
        rows.push({
            records,
            mergeCountriesMs,
            buildCitiesMs,
            mergePlanMs,
            activityMs,
            heapDeltaMb: Math.round(((memAfter - memBefore) / (1024 * 1024)) * 100) / 100,
        });
    }
    return rows;
}
