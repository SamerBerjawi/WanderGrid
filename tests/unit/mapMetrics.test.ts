import { describe, expect, it } from 'vitest';
import { buildMapModel } from '../../components/new/map/mapModel';
import { computeMapMetrics } from '../../utils/mapMetrics';
import { scratchToggles } from '../../components/new/map/mapScratch';
import {
    CANCELLED_TRIP,
    COORDINATE_EDGE_TRIP,
    REPEATED_CORRIDOR_TRIP,
    SAME_NAME_PLACES_TRIP,
    TEST_TODAY,
} from '../fixtures/mapFixtures';

describe('mapMetrics (MAP-11)', () => {
    it('matches buildMapModel counts and distances across all modes and excludes cancelled trips', () => {
        const trips = [REPEATED_CORRIDOR_TRIP, SAME_NAME_PLACES_TRIP, COORDINATE_EDGE_TRIP, CANCELLED_TRIP];
        const modelAll = buildMapModel(trips, { mode: 'all', groupAirports: false, today: TEST_TODAY });
        const modelFlights = buildMapModel(trips, { mode: 'flights', groupAirports: false, today: TEST_TODAY });
        const modelLandSea = buildMapModel(trips, { mode: 'land_sea', groupAirports: false, today: TEST_TODAY });

        const metrics = computeMapMetrics(
            trips,
            {
                visitedCountryCodes: ['PT', 'BE'],
                countryStatusesByCode: { PT: ['visited'], BE: ['lived_current'], IS: ['wishlist'], QA: ['layover'] },
                toggles: scratchToggles({}),
            },
            { today: TEST_TODAY }
        );

        expect(metrics.all.drawableLegs).toBe(modelAll.totals.routes);
        expect(metrics.all.totalDistanceKm).toBe(modelAll.totals.distanceKm);
        expect(metrics.all.missingGeometryLegs).toBe(1);
        expect(metrics.all.eligibleLegs).toBe(modelAll.totals.routes + 1);

        expect(metrics.flights.drawableLegs).toBe(modelFlights.totals.routes);
        expect(metrics.flights.uniqueCorridors).toBe(modelFlights.routes.length);
        expect(metrics.land_sea.drawableLegs).toBe(modelLandSea.totals.routes);

        expect(metrics.flights.drawableLegs + metrics.land_sea.drawableLegs).toBe(metrics.all.drawableLegs);
    });

    it('distinguishes visited/lived from wishlist/layover in scratch metrics', () => {
        const metrics = computeMapMetrics([], {
            visitedCountryCodes: ['PT'],
            countryStatusesByCode: {
                PT: ['visited'],
                BE: ['lived_current'],
                IS: ['wishlist'],
                QA: ['layover'],
            },
            toggles: scratchToggles({}),
        });
        expect(metrics.scratch.count).toBe(4);
        expect(metrics.scratch.visitedCount).toBe(1);
        expect(metrics.scratch.livedCount).toBe(1);
        expect(metrics.scratch.layoverCount).toBe(1);
        expect(metrics.scratch.wishlistCount).toBe(1);
        expect(metrics.scratch.onlyVisitedAndLived).toBe(false);
    });
});
