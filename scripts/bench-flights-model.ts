import { performance } from 'node:perf_hooks';
import type { Transport, Trip } from '../types';
import {
    byAirport, byCarrier, groupJourneys, journeyTotals, routeLines, sortJourneys, totalsByYear,
    type JourneyRecord,
} from '../utils/journeysModel';

export interface FlightsBenchmarkRow {
    segments: number;
    distribution: 'repeated' | 'diverse';
    totalsMs: number;
    byYearMs: number;
    groupMs: number;
    sortMs: number;
    talliesMs: number;
    routesMs: number;
    dedupeIndexMs: number;
    heapDeltaMb: number;
}

const HUBS: [string, number, number][] = [
    ['LHR', 51.47, -0.4543],
    ['CDG', 49.0097, 2.5479],
    ['JFK', 40.6413, -73.7781],
    ['NRT', 35.7647, 140.3864],
    ['HNL', 21.3187, -157.9225],
    ['SYD', -33.9461, 151.1772],
    ['GRU', -23.4356, -46.4731],
    ['DXB', 25.2532, 55.3657],
    ['SIN', 1.3644, 103.9915],
    ['LAX', 33.9416, -118.4085],
    ['FRA', 50.0379, 8.5622],
    ['BRU', 50.901, 4.4844],
];

const CARRIERS = ['KLM', 'British Airways', 'Lufthansa', 'Air France', 'Middle East Airlines', 'Delta Air Lines', 'ANA', 'Singapore Airlines'];

export function generateSyntheticFlightRecords(segmentCount: number, distribution: 'repeated' | 'diverse'): JourneyRecord[] {
    const records: JourneyRecord[] = [];
    const independentCount = Math.floor(segmentCount * 0.4);
    const legsPerTrip = 6;
    const unassignedTrip: Trip = {
        id: 'unassigned',
        name: 'Independent Flights',
        location: 'Various',
        startDate: '',
        endDate: '',
        status: 'Planning',
        participants: [],
        transports: [],
    };

    const tripPool: Trip[] = [];
    const neededTrips = Math.ceil((segmentCount - independentCount) / legsPerTrip);
    for (let t = 0; t < neededTrips; t++) {
        tripPool.push({
            id: `bench-trip-${t}`,
            name: `Trip ${t}`,
            location: 'Global',
            startDate: '2020-01-01',
            endDate: '2026-12-31',
            status: 'Past',
            participants: t % 3 === 0 ? ['u1', 'u2'] : ['u1'],
            transports: [],
        } as unknown as Trip);
    }

    for (let i = 0; i < segmentCount; i++) {
        const year = 2010 + (i % 17);
        const month = String((i % 12) + 1).padStart(2, '0');
        const day = String((i % 27) + 1).padStart(2, '0');
        const a = HUBS[i % HUBS.length];
        const b = HUBS[(i + (distribution === 'repeated' ? 3 : 1 + (i % (HUBS.length - 1)))) % HUBS.length];
        const carrier = CARRIERS[i % CARRIERS.length];
        const trip = i < independentCount ? unassignedTrip : tripPool[Math.floor((i - independentCount) / legsPerTrip)];

        const flight: Transport = {
            id: `bench-flt-${i}`,
            itineraryId: `bench-it-${Math.floor(i / 2)}`,
            type: 'One-Way',
            mode: 'Flight',
            provider: carrier,
            identifier: `${carrier.slice(0, 2).toUpperCase()}${100 + (i % 900)}`,
            confirmationCode: i % 4 === 0 ? `PNR${Math.floor(i / 2)}` : '',
            origin: a[0],
            destination: b[0],
            originLat: a[1],
            originLng: a[2],
            destLat: b[1],
            destLng: b[2],
            departureDate: `${year}-${month}-${day}`,
            departureTime: `${String(6 + (i % 15)).padStart(2, '0')}:15`,
            arrivalDate: `${year}-${month}-${day}`,
            arrivalTime: `${String(8 + (i % 15)).padStart(2, '0')}:45`,
            duration: 150 + (i % 480),
            distance: 600 + ((i * 173) % 9000),
            travelClass: i % 5 === 0 ? 'Business' : 'Economy',
            cost: i % 3 === 0 ? 350 + (i % 1200) : undefined,
            passengers: i % 3 === 0 ? ['u1', 'u2'] : ['u1'],
        };
        records.push({ flight, trip });
    }

    return records;
}

const ms = (fn: () => void): number => {
    const t0 = performance.now();
    fn();
    return Math.round((performance.now() - t0) * 100) / 100;
};

export function runFlightsBenchmarkSuite(): FlightsBenchmarkRow[] {
    const cases: Array<[number, 'repeated' | 'diverse']> = [
        [100, 'repeated'],
        [1000, 'repeated'],
        [10000, 'repeated'],
        [50000, 'diverse'],
    ];

    const results: FlightsBenchmarkRow[] = [];
    for (const [segments, distribution] of cases) {
        if (typeof globalThis.gc === 'function') globalThis.gc();
        const memBefore = process.memoryUsage().heapUsed;
        const records = generateSyntheticFlightRecords(segments, distribution);

        const totalsMs = ms(() => { journeyTotals(records); });
        const byYearMs = ms(() => { totalsByYear(records); });
        const groupMs = ms(() => { groupJourneys(records); });
        const sortMs = ms(() => { sortJourneys(records, 'date', false); });
        const talliesMs = ms(() => {
            byCarrier(records);
            byAirport(records);
        });
        const routesMs = ms(() => { routeLines(records); });
        const dedupeIndexMs = ms(() => {
            const keys = new Set<string>();
            for (const r of records) {
                const f = r.flight;
                keys.add([f.origin, f.destination, f.departureDate, f.identifier].join('|').toUpperCase());
            }
        });

        const memAfter = process.memoryUsage().heapUsed;
        results.push({
            segments,
            distribution,
            totalsMs,
            byYearMs,
            groupMs,
            sortMs,
            talliesMs,
            routesMs,
            dedupeIndexMs,
            heapDeltaMb: Math.round(((memAfter - memBefore) / (1024 * 1024)) * 100) / 100,
        });
    }
    return results;
}
