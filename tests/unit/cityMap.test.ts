// Hike, Bike, Run 3D city map helpers. Routes here are made up (in the ocean off 0,0).
import { describe, expect, it } from 'vitest';
import { groupColorExpression, isLightPreset, isTokenError, routesGeoJson, standardConfig } from '../../utils/cityMap';

describe('cityMap', () => {
    it('configures Standard for a light with 3D buildings and landmarks', () => {
        expect(standardConfig('dusk')).toMatchObject({ lightPreset: 'dusk', show3dBuildings: true, show3dLandmarks: true, show3dFacades: true });
        expect(isLightPreset('night')).toBe(true);
        expect(isLightPreset('noon')).toBe(false);
    });

    it('turns routes into GeoJSON lines', () => {
        const fc = routesGeoJson([{ id: 'a', group: 'ride', path: [[0.1, 0.2], [0.2, 0.3]] }]);
        expect(fc.features[0]).toEqual({ type: 'Feature', properties: { id: 'a', group: 'ride' }, geometry: { type: 'LineString', coordinates: [[0.1, 0.2], [0.2, 0.3]] } });
    });

    it('colours by sport group', () => {
        expect(groupColorExpression({ run: 'rgb(1,2,3)', ride: 'rgb(4,5,6)' }, 'grey')).toEqual(['match', ['get', 'group'], 'run', 'rgb(1,2,3)', 'ride', 'rgb(4,5,6)', 'grey']);
    });

    it('recognises a refused token', () => {
        expect(isTokenError({ error: { status: 401 } })).toBe(true);
        expect(isTokenError({ error: { message: 'Not Authorized - Invalid Token' } })).toBe(true);
        expect(isTokenError({ error: { message: 'A valid access token is required' } })).toBe(true);
        expect(isTokenError({ error: { status: 404 } })).toBe(false);
    });
});
