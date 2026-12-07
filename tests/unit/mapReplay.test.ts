import { describe, expect, it } from 'vitest';
import { buildMapModel, type MapLeg, type MapModel, type MapPlace, type MapRoute } from '../../components/new/map/mapModel';
import {
    DEFAULT_REPLAY,
    SPEEDS,
    availableReplayYears,
    boundsOf,
    readReplaySettings,
    replayDiagnostics,
    replayFacts,
    replaySteps,
    revealRoutes,
    richStepInterval,
    stepInterval,
    stepNews,
} from '../../utils/mapReplay';
import { REPEATED_CORRIDOR_TRIP, TEST_TODAY } from '../fixtures/mapFixtures';

const leg = (
    key: string,
    date: string | undefined,
    status: MapLeg['status'] = 'past',
    origin = 'A',
    destination = 'B',
    km = 100,
    extra: Partial<MapLeg> = {},
): MapLeg => ({
    key,
    tripId: 't',
    tripName: 't',
    status,
    mode: 'flight',
    rawMode: 'Flight',
    origin,
    destination,
    from: [0, 0],
    to: [1, 1],
    date,
    corridorId: origin < destination ? `${origin}<->${destination}` : `${destination}<->${origin}`,
    distanceKm: km,
    ...extra,
});

const route = (id: string, origin: string, destination: string, legs: MapLeg[], km = 100): MapRoute => ({
    id,
    corridorId: id,
    mode: 'flight',
    rawMode: 'Flight',
    from: [0, 0],
    to: [1, 1],
    origin,
    destination,
    count: legs.length,
    status: legs.some(l => l.status === 'upcoming') ? 'upcoming' : 'past',
    legs,
    distanceKm: km,
});

const place = (id: string, coords: [number, number] = [0, 0]): MapPlace => ({
    id,
    label: id,
    coords,
    count: 1,
    kind: 'airport',
});

const coords: Record<string, [number, number]> = {
    BRU: [4.48, 50.9],
    LIS: [-9.13, 38.77],
    NRT: [140.39, 35.76],
    OPO: [-8.68, 41.24],
    KIX: [135.24, 34.43],
    DOH: [51.61, 25.27],
};

const countryOf = (lng: number) =>
    lng < 0
        ? { code: 'PT', name: 'Portugal' }
        : lng < 20
            ? { code: 'BE', name: 'Belgium' }
            : lng < 60
                ? { code: 'QA', name: 'Qatar' }
                : { code: 'JP', name: 'Japan' };

const routes: MapRoute[] = [
    route(
        'bru-lis',
        'BRU',
        'LIS',
        [
            leg('1', '2026-03-03', 'past', 'BRU', 'LIS', 1700, { provider: 'TAP', physicalFrom: coords.BRU, physicalTo: coords.LIS }),
            leg('2', '2026-03-07', 'past', 'LIS', 'BRU', 1700, { provider: 'TAP', physicalFrom: coords.LIS, physicalTo: coords.BRU }),
            leg('9', '2027-01-01', 'upcoming', 'BRU', 'LIS', 1700, { provider: 'TAP', physicalFrom: coords.BRU, physicalTo: coords.LIS }),
        ],
        1700
    ),
    route('bru-nrt', 'BRU', 'NRT', [leg('3', '2026-10-28', 'past', 'BRU', 'NRT', 9500, { provider: 'ANA', physicalFrom: coords.BRU, physicalTo: coords.NRT })], 9500),
    route('lis-opo', 'LIS', 'OPO', [leg('4', '2026-03-03', 'past', 'LIS', 'OPO', 300, { physicalFrom: coords.LIS, physicalTo: coords.OPO })], 300),
    route('later', 'NRT', 'KIX', [leg('5', '2026-11-01', 'past', 'NRT', 'KIX', 400, { physicalFrom: coords.NRT, physicalTo: coords.KIX })], 400),
    route('undated', 'X', 'Y', [leg('6', undefined, 'past', 'X', 'Y', 200)]),
    route('future', 'P', 'Q', [leg('7', '2027-05-01', 'upcoming', 'P', 'Q', 500)]),
];

const model: MapModel = {
    legs: routes.flatMap(r => r.legs),
    routes,
    airports: ['BRU', 'LIS', 'NRT', 'OPO', 'KIX', 'X', 'Y', 'P', 'Q'].map(id => place(id, coords[id] ?? [0, 0])),
    places: [],
    bounds: [[-10, 30], [141, 60]],
    totals: { routes: routes.flatMap(r => r.legs).length, distanceKm: 0 },
};

describe('chronological replay (MAP-01)', () => {
    it('emits one step per date with every dated past leg, including repeat journeys, and omits undated/future legs', () => {
        const steps = replaySteps(routes, 'chronological');
        expect(steps).toEqual([
            { id: '2026-03-03', date: '2026-03-03', legKeys: ['1', '4'], routeIds: ['bru-lis', 'lis-opo'] },
            { id: '2026-03-07', date: '2026-03-07', legKeys: ['2'], routeIds: ['bru-lis'] },
            { id: '2026-10-28', date: '2026-10-28', legKeys: ['3'], routeIds: ['bru-nrt'] },
            { id: '2026-11-01', date: '2026-11-01', legKeys: ['5'], routeIds: ['later'] },
        ]);
        expect(replaySteps([], 'chronological')).toEqual([]);

        const diag = replayDiagnostics(model);
        expect(diag).toEqual({
            eligiblePastLegs: 6,
            datedPastLegs: 5,
            undatedPastLegs: 1,
            futureOrPlanningLegs: 2,
        });
    });

    it('supports explicit first-discovered-corridor mode as an alternate mode', () => {
        const steps = replaySteps(routes, 'corridors');
        expect(steps.map(s => ({ date: s.date, routeIds: s.routeIds }))).toEqual([
            { date: '2026-03-03', routeIds: ['bru-lis', 'lis-opo'] },
            { date: '2026-10-28', routeIds: ['bru-nrt'] },
            { date: '2026-11-01', routeIds: ['later'] },
        ]);
    });

    it('computes cutoff-safe counts, historical statuses, and sums individual leg distances', () => {
        const steps = replaySteps(routes, 'chronological');

        const step0 = revealRoutes(model, steps, 0, 'chronological');
        expect(step0.model.routes).toEqual([]);
        expect(step0.model.airports).toEqual([]);
        expect(step0.latest).toEqual([]);
        expect(step0.date).toBeUndefined();

        const step1 = revealRoutes(model, steps, 1, 'chronological');
        expect(step1.date).toBe('2026-03-03');
        expect(step1.model.routes.map(r => r.id)).toEqual(['bru-lis', 'lis-opo']);
        expect(step1.model.routes[0].status).toBe('past'); // never leaks upcoming status
        expect(step1.model.routes[0].legs.map(l => l.key)).toEqual(['1']);
        expect(step1.model.totals).toEqual({ routes: 2, distanceKm: 2000, corridors: 2, trips: 1 });
        // Cutoff-safe airport counts: BRU(1), LIS(2: 1 arrival + 1 dep), OPO(1)
        const lisCount1 = step1.model.airports.find(a => a.id === 'LIS')?.count;
        expect(lisCount1).toBe(2);

        const step2 = revealRoutes(model, steps, 2, 'chronological');
        // Repeat leg '2' on 2026-03-07 adds 1700 km and bumps LIS & BRU counts
        expect(step2.model.routes.find(r => r.id === 'bru-lis')!.legs.map(l => l.key)).toEqual(['1', '2']);
        expect(step2.model.totals).toEqual({ routes: 3, distanceKm: 3700, corridors: 2, trips: 1 });
        expect(step2.model.airports.find(a => a.id === 'LIS')?.count).toBe(3);
        expect(step2.model.airports.find(a => a.id === 'BRU')?.count).toBe(2);
    });

    it('reconciles 4x 3,150 km legs on one corridor to 4 journeys, 12,600 km, and 1 corridor', () => {
        const repeatedModel = buildMapModel([REPEATED_CORRIDOR_TRIP], {
            mode: 'all',
            groupAirports: false,
            today: TEST_TODAY,
        });
        const steps = replaySteps(repeatedModel.routes, 'chronological');
        expect(steps).toHaveLength(4);

        const final = revealRoutes(repeatedModel, steps, steps.length, 'chronological');
        const facts = replayFacts(final.model, countryOf);
        expect(final.model.totals.routes).toBe(4);
        expect(final.model.totals.corridors).toBe(1);
        expect(final.model.totals.distanceKm).toBe(12600);
        expect(facts.legs).toBe(4);
        expect(facts.corridors).toBe(1);
        expect(facts.distanceKm).toBe(12600);
        // Reconciles with filtered completed history outside replay
        expect(final.model.totals.routes).toBe(repeatedModel.totals.routes);
        expect(final.model.totals.distanceKm).toBe(repeatedModel.totals.distanceKm);
    });

    it('treats airport layover as an endpoint, not proof of visiting a country', () => {
        const layoverRoutes: MapRoute[] = [
            route('bru-doh', 'BRU', 'DOH', [
                leg('l1', '2026-01-05', 'past', 'BRU', 'DOH', 4900, {
                    isLayover: true,
                    physicalFrom: coords.BRU,
                    physicalTo: coords.DOH,
                }),
            ], 4900),
            route('doh-nrt', 'DOH', 'NRT', [
                leg('l2', '2026-01-05', 'past', 'DOH', 'NRT', 8200, {
                    physicalFrom: coords.DOH,
                    physicalTo: coords.NRT,
                }),
            ], 8200),
        ];
        const m: MapModel = {
            legs: layoverRoutes.flatMap(r => r.legs),
            routes: layoverRoutes,
            airports: ['BRU', 'DOH', 'NRT'].map(id => place(id, coords[id])),
            places: [],
            bounds: null,
            totals: { routes: 2, distanceKm: 13100 },
        };
        const facts = replayFacts(m, countryOf);
        expect(facts.places.has('DOH')).toBe(true);
        expect(facts.countries.has('BE')).toBe(true);
        expect(facts.countries.has('JP')).toBe(true);
        expect(facts.countries.has('QA')).toBe(false);
        expect(facts.transitCountries.has('QA')).toBe(true);
    });

    it('supports trip-by-trip and year-in-review replay modes and reconciles empty periods cleanly', () => {
        const tripRoutes: MapRoute[] = [
            route('bru-lis', 'BRU', 'LIS', [
                leg('l1', '2025-04-01', 'past', 'BRU', 'LIS', 1700, { tripId: 't-apr', tripName: 'Lisbon Spring' }),
                leg('l2', '2025-04-06', 'past', 'LIS', 'BRU', 1700, { tripId: 't-apr', tripName: 'Lisbon Spring' }),
                leg('l3', '2026-08-10', 'past', 'BRU', 'LIS', 1700, { tripId: 't-aug', tripName: 'Second Lisbon' }),
            ], 1700),
            route('bru-nrt', 'BRU', 'NRT', [
                leg('l4', '2026-02-14', 'past', 'BRU', 'NRT', 9500, { tripId: 't-jp', tripName: 'Tokyo Winter' }),
            ], 9500),
        ];
        const m: MapModel = {
            legs: tripRoutes.flatMap(r => r.legs),
            routes: tripRoutes,
            airports: ['BRU', 'LIS', 'NRT'].map(id => place(id, coords[id])),
            places: [],
            bounds: null,
            totals: { routes: 4, distanceKm: 14600 },
        };

        expect(availableReplayYears(tripRoutes)).toEqual([2026, 2025]);

        const byTrip = replaySteps(tripRoutes, 'trips', { tripNames: { 't-apr': 'Lisbon Spring', 't-jp': 'Tokyo Winter', 't-aug': 'Second Lisbon' } });
        expect(byTrip.map(s => s.tripName)).toEqual(['Lisbon Spring', 'Tokyo Winter', 'Second Lisbon']);

        const firstTrip = revealRoutes(m, byTrip, 1, 'trips');
        expect(firstTrip.model.totals.routes).toBe(2); // includes return flight from 2025-04-06 inside trip 1
        expect(firstTrip.model.totals.distanceKm).toBe(3400);

        const year2026 = replaySteps(tripRoutes, 'year', { year: 2026 });
        expect(year2026.map(s => s.date)).toEqual(['2026-02-14', '2026-08-10']);
        expect(revealRoutes(m, year2026, 2, 'year').model.totals.distanceKm).toBe(11200);

        // Empty year yields 0 steps without errors
        expect(replaySteps(tripRoutes, 'year', { year: 1999 })).toEqual([]);
    });

    it('reports step news with first-time discoveries and milestones', () => {
        const steps = replaySteps(routes, 'chronological');
        const before = replayFacts(revealRoutes(model, steps, 2, 'chronological').model, countryOf);
        const afterModel = revealRoutes(model, steps, 3, 'chronological').model;
        const after = replayFacts(afterModel, countryOf);
        const news = stepNews(steps[2], before, after, afterModel.routes, id => id);
        expect(news.newCountries).toEqual([{ code: 'JP', name: 'Japan' }]);
        expect(news.newPlaces).toEqual(['NRT']);
        expect(news.newAirlines).toEqual(['ANA']);
        expect(news.milestones).toContain('10,000 km travelled');
    });
});

describe('replay pacing and settings', () => {
    it('paces standard and rich replays within bounds', () => {
        expect(stepInterval(40, 1)).toBe(500);
        expect(stepInterval(1000, 1)).toBe(120);
        expect(stepInterval(2, 1)).toBe(900);
        expect(richStepInterval(30, 1)).toBe(1500);
        expect(richStepInterval(200, 1)).toBe(450);
        expect(SPEEDS).toEqual([0.5, 1, 2, 4]);
    });

    it('reads stored settings and falls back to defaults', () => {
        expect(readReplaySettings(null)).toEqual(DEFAULT_REPLAY);
        expect(readReplaySettings({ mode: 'corridors', camera: 'close', fly: false, captions: 'yes', stats: false })).toEqual({
            mode: 'corridors',
            camera: 'close',
            fly: false,
            captions: true,
            countries: true,
            stats: false,
        });
        expect(readReplaySettings({ camera: 'sideways', mode: 'bogus' })).toMatchObject({ camera: 'follow', mode: 'chronological' });
    });

    it('frames points with antimeridian awareness', () => {
        expect(boundsOf([[4, 50], [-9, 38], [10, 41]])).toEqual([[-9, 38], [10, 50]]);
        expect(boundsOf([[179, -16], [-179, -14]])).toEqual([[179, -16], [181, -14]]);
        expect(boundsOf([])).toBeUndefined();
    });
});
