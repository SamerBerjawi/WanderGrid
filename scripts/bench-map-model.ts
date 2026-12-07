import { performance } from 'node:perf_hooks';
import type { Transport, Trip } from '../types';
import { buildMapModel } from '../components/new/map/mapModel';
import { filterTripsForMap } from '../utils/mapFilters';
import { replayFacts, replaySteps, revealRoutes } from '../utils/mapReplay';

export interface BenchmarkRow {
    legs: number;
    distribution: 'repeated' | 'distinct';
    buildMs: number;
    filterMs: number;
    replayMs: number;
    routesCount: number;
    airportsCount: number;
    geojsonBytes: number;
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

export function generateSyntheticTrips(legCount: number, distribution: 'repeated' | 'distinct'): Trip[] {
    const trips: Trip[] = [];
    const legsPerTrip = 10;
    const tripCount = Math.ceil(legCount / legsPerTrip);

    let generated = 0;
    for (let t = 0; t < tripCount; t++) {
        const transports: Transport[] = [];
        const year = 2015 + (t % 11);
        const month = String((t % 12) + 1).padStart(2, '0');
        const startDate = `${year}-${month}-01`;
        const endDate = `${year}-${month}-15`;

        for (let l = 0; l < legsPerTrip && generated < legCount; l++, generated++) {
            let origin: string;
            let destination: string;
            let originLat: number;
            let originLng: number;
            let destLat: number;
            let destLng: number;

            if (distribution === 'repeated') {
                const a = HUBS[generated % HUBS.length];
                const b = HUBS[(generated + 3) % HUBS.length];
                [origin, originLat, originLng] = a;
                [destination, destLat, destLng] = b;
            } else {
                const idxA = generated * 2;
                const idxB = generated * 2 + 1;
                origin = `City_${idxA}`;
                destination = `City_${idxB}`;
                originLat = ((idxA * 37) % 140) - 70;
                originLng = ((idxA * 73) % 340) - 170;
                destLat = ((idxB * 41) % 140) - 70;
                destLng = ((idxB * 89) % 340) - 170;
            }

            const day = String((l % 25) + 1).padStart(2, '0');
            transports.push({
                id: `bench-leg-${generated}`,
                itineraryId: `bench-it-${t}`,
                type: 'One-Way',
                mode: distribution === 'repeated' ? 'Flight' : (l % 3 === 0 ? 'Flight' : l % 3 === 1 ? 'Train' : 'Personal Car'),
                provider: 'BenchCarrier',
                identifier: `BC${generated}`,
                confirmationCode: 'BENCH',
                origin,
                destination,
                originLat,
                originLng,
                destLat,
                destLng,
                departureDate: `${year}-${month}-${day}`,
                departureTime: '09:00',
                arrivalDate: `${year}-${month}-${day}`,
                arrivalTime: '12:00',
                distance: 1250,
            });
        }

        trips.push({
            id: `bench-trip-${t}`,
            name: `Synthetic Trip ${t}`,
            location: 'Global',
            startDate,
            endDate,
            status: 'Past',
            participants: ['user-bench'],
            privacy: 'Public',
            transports,
        });
    }
    return trips;
}

export function runBenchmarkSuite(): BenchmarkRow[] {
    const sizes = [100, 1000, 10000, 50000];
    const distributions: Array<'repeated' | 'distinct'> = ['repeated', 'distinct'];
    const rows: BenchmarkRow[] = [];

    for (const legs of sizes) {
        for (const distribution of distributions) {
            const trips = generateSyntheticTrips(legs, distribution);
            const memBefore = process.memoryUsage().heapUsed;

            const t0 = performance.now();
            const filtered = filterTripsForMap(
                trips,
                {
                    statusFilter: 'Past',
                    yearFilter: 'all',
                    countryFilter: [],
                    depFilter: [],
                    arrFilter: [],
                    dateFrom: '',
                    dateTo: '',
                },
                null,
                () => undefined,
                '2026-12-07'
            );
            const t1 = performance.now();

            const model = buildMapModel(filtered, { mode: 'all', groupAirports: false });
            const t2 = performance.now();

            const steps = replaySteps(model.routes);
            const revealed = revealRoutes(model, steps, Math.ceil(steps.length / 2));
            replayFacts(revealed.model);
            const t3 = performance.now();

            const geojson = JSON.stringify({
                type: 'FeatureCollection',
                features: model.routes.map(r => ({
                    type: 'Feature',
                    id: r.id,
                    properties: { id: r.id, mode: r.mode, count: r.count },
                    geometry: { type: 'LineString', coordinates: [r.from, r.to] },
                })),
            });
            const memAfter = process.memoryUsage().heapUsed;

            rows.push({
                legs,
                distribution,
                buildMs: Number((t2 - t1).toFixed(2)),
                filterMs: Number((t1 - t0).toFixed(2)),
                replayMs: Number((t3 - t2).toFixed(2)),
                routesCount: model.routes.length,
                airportsCount: model.airports.length,
                geojsonBytes: Buffer.byteLength(geojson, 'utf8'),
                heapDeltaMb: Number(((memAfter - memBefore) / (1024 * 1024)).toFixed(2)),
            });
        }
    }
    return rows;
}
