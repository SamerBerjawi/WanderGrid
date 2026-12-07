import { describe, expect, it } from 'vitest';
import { buildMapModel } from '../../components/new/map/mapModel';
import { ALL_LAND_SEA_MODES, MODE_CONFIG, normalizeLandSeaModes, normalizeMapMode } from '../../utils/mapModes';
import { NEW_YEAR_SPAN_TRIP, SAME_NAME_PLACES_TRIP, ANTIMERIDIAN_TRIP, TEST_TODAY } from '../fixtures/mapFixtures';

describe('mapModes (UX-01)', () => {
    it('preserves legacy mode IDs and normalizes aliases safely', () => {
        expect(normalizeMapMode('all')).toBe('all');
        expect(normalizeMapMode('overview')).toBe('all');
        expect(normalizeMapMode('flights')).toBe('flights');
        expect(normalizeMapMode('aviation')).toBe('flights');
        expect(normalizeMapMode('land_sea')).toBe('land_sea');
        expect(normalizeMapMode('scratch')).toBe('scratch');
        expect(normalizeMapMode('atlas')).toBe('scratch');
        expect(normalizeMapMode('analytics')).toBe('analytics');
        expect(normalizeMapMode('unknown')).toBe('all');
        expect(normalizeMapMode(null)).toBe('all');
        expect(Object.keys(MODE_CONFIG)).toEqual(['all', 'flights', 'land_sea', 'scratch', 'analytics']);
    });

    it('filters Land & Sea sub-modes granularly in buildMapModel', () => {
        const trips = [NEW_YEAR_SPAN_TRIP, SAME_NAME_PLACES_TRIP, ANTIMERIDIAN_TRIP];
        expect(normalizeLandSeaModes(undefined)).toEqual([...ALL_LAND_SEA_MODES]);

        const railOnly = buildMapModel(trips, {
            mode: 'land_sea',
            groupAirports: false,
            landSeaModes: ['rail'],
            today: TEST_TODAY,
        });
        expect(railOnly.legs.every(l => l.mode === 'rail')).toBe(true);
        expect(railOnly.legs.length).toBeGreaterThan(0);

        const seaOnly = buildMapModel(trips, {
            mode: 'land_sea',
            groupAirports: false,
            landSeaModes: ['sea'],
            today: TEST_TODAY,
        });
        expect(seaOnly.legs.every(l => l.mode === 'sea')).toBe(true);
        expect(seaOnly.legs).toHaveLength(1);
    });
});
