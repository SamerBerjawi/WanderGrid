// Hike, Bike, Run 3D city map helpers. Routes here are made up (in the ocean off 0,0).
import { describe, expect, it } from 'vitest';
import { gridDisk, latLngToCell } from 'h3-js';
import { asCityMapCommand, asCityMapEvent, cityFocus, groupColorExpression, isLightPreset, isTokenError, routesGeoJson, standardConfig } from '../../utils/cityMap';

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

    it('opens on the neighbourhood with the most explored hexes', () => {
        const home = gridDisk(latLngToCell(0.1, 0.1, 10), 3);
        const trip = gridDisk(latLngToCell(10.1, 20.1, 10), 1);
        const b = cityFocus([...trip, ...home])!;
        expect(b[0][0]).toBeGreaterThan(0.08);
        expect(b[1][0]).toBeLessThan(0.12);
        expect(b[1][1] - b[0][1]).toBeLessThan(0.02);
        expect(cityFocus([])).toBeNull();
    });

    it('accepts only well-formed messages between the page and the map frame', () => {
        const state = { token: 'pk.test', paths: [], explored: null, bounds: null, colors: {}, exploredColor: '#000', lightPreset: 'day', selectedId: null };
        expect(asCityMapCommand({ source: 'hbr-city', type: 'init', state })?.type).toBe('init');
        expect(asCityMapCommand({ source: 'hbr-city', type: 'init', state: { ...state, lightPreset: 'noon' } })).toBeNull();
        expect(asCityMapCommand({ source: 'hbr-city', type: 'update', state: { selectedId: 'a' } })?.type).toBe('update');
        expect(asCityMapCommand({ source: 'other', type: 'init', state })).toBeNull();
        expect(asCityMapCommand('init')).toBeNull();
        expect(asCityMapEvent({ source: 'hbr-city', type: 'select', pick: { id: 'a', x: 1, y: 2 } })?.type).toBe('select');
        expect(asCityMapEvent({ source: 'hbr-city', type: 'select', pick: null })?.type).toBe('select');
        expect(asCityMapEvent({ source: 'hbr-city', type: 'select', pick: { id: 3 } })).toBeNull();
        expect(asCityMapEvent({ source: 'hbr-city', type: 'error', message: '401 Unauthorized' })?.type).toBe('error');
        expect(asCityMapEvent({ source: 'hbr-city', type: 'shout' })).toBeNull();
        expect(asCityMapEvent({ source: 'hbr-city', type: 'areas', count: 1, inside: 'Royal Palace' })?.type).toBe('areas');
        expect(asCityMapEvent({ source: 'hbr-city', type: 'areas', count: null, inside: null })?.type).toBe('areas');
        expect(asCityMapEvent({ source: 'hbr-city', type: 'areas', count: '1', inside: null })).toBeNull();
    });
});
