import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetPlaceSearchCacheForTest } from '../../services/placeSearch';
import { __resetGeocodingCacheForTest, farFromTrip, getCoordinates, getCoordinatesSync } from '../../services/geocoding';

const SAN_SEBASTIAN = { lat: 43.32, lon: -1.98 };
const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });

/** Open-Meteo answers with these; every other provider finds nothing. */
const meteo = (results: object[]) => vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    return url.includes('open-meteo') ? json({ results }) : json({ results: [], features: [] });
}));

describe('ground leg ends near their trip', () => {
    beforeEach(() => { __resetGeocodingCacheForTest(); __resetPlaceSearchCacheForTest(); });
    afterEach(() => vi.unstubAllGlobals());

    it('tells a namesake far from the trip', () => {
        expect(farFromTrip(14.56, -91.65, { lat: 43.32, lng: -1.98 })).toBe(true);
        expect(farFromTrip(43.29, -2.25, { lat: 43.32, lng: -1.98 })).toBe(false);
        expect(farFromTrip(14.56, -91.65, undefined)).toBe(false);
    });

    it('picks the San Sebastián near the trip over a bigger one abroad', async () => {
        meteo([
            { name: 'San Sebastián', latitude: 14.56, longitude: -91.65, country: 'Guatemala', country_code: 'GT', population: 29167, feature_code: 'PPLA2' },
            { name: 'San Sebastián', latitude: 43.6, longitude: -5.9, country: 'Spain', country_code: 'ES', population: 28, feature_code: 'PPL' },
        ]);
        const near = await getCoordinates('San Sebastián', SAN_SEBASTIAN);
        expect(near?.lat).toBeCloseTo(43.6, 1);
        // Remembered for that area only: the name on its own still means what the search ranks first.
        expect(getCoordinatesSync('San Sebastián', SAN_SEBASTIAN)?.lat).toBeCloseTo(43.6, 1);
        expect(getCoordinatesSync('San Sebastián')).toBeUndefined();
    });

    it('finds nothing rather than a small namesake or airport far away', async () => {
        meteo([{ name: 'Airport Hotel', latitude: 25.07, longitude: 121.22, country: 'Taiwan', country_code: 'TW', feature_code: 'PPL' }]);
        expect(await getCoordinates('Airport hotel', SAN_SEBASTIAN)).toBeUndefined();
    });

    it('still finds a major city far away, for a long train leg', async () => {
        meteo([{ name: 'Moscow', latitude: 55.75, longitude: 37.62, country: 'Russia', country_code: 'RU', population: 12_000_000, feature_code: 'PPLC' }]);
        expect((await getCoordinates('Moscow', SAN_SEBASTIAN))?.lat).toBeCloseTo(55.75, 1);
    });
});
