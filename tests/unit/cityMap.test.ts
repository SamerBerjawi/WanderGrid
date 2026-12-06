// Hike, Bike, Run 3D city map helpers. Routes here are made up (in the ocean off 0,0).
import { describe, expect, it } from 'vitest';
import { gridDisk, latLngToCell } from 'h3-js';
import { areaCellFor, asCityMapCommand, asCityMapEvent, cityFocus, prebuildPlaces, groupColorExpression, isLightPreset, isTokenError, routesGeoJson, standardConfig } from '../../utils/cityMap';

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

    it('snaps a place to the same area grid square as the server (backend_files/mapAreas.js)', () => {
        expect(areaCellFor(-33.86, 151.21)).toEqual({ id: 'cm3142_11647', lat: -33.864535, lon: 151.208333, half: 650 });
        expect(areaCellFor(40.7, -74.0)).toEqual({ id: 'c3775_m5205', lat: 40.698886, lon: -74.000326, half: 650 });
        // Every point of a square gives that square.
        const c = areaCellFor(0.1, 0.1);
        expect(areaCellFor(c.lat + 0.004, c.lon - 0.004).id).toBe(c.id);
    });

    it('lists places to build ahead: busiest explored squares first, then visited cities, one per square', () => {
        const busy = gridDisk(latLngToCell(0.1, 0.1, 10), 3); // 37 hexes
        const quiet = gridDisk(latLngToCell(0.3, 0.3, 10), 1); // 7
        const clipped = [latLngToCell(0.6, 0.6, 10)]; // a route passing by: skipped
        const places = prebuildPlaces([...quiet, ...busy, ...clipped], [
            { name: 'Port Nowhere', lat: 0.1, lng: 0.1 }, // same square as the busy one
            { name: 'Isla Falsa', lat: -1.5, lng: 2.5 },
            { name: 'No position' },
        ]);
        expect(places.map(p => areaCellFor(p.lat, p.lon).id)).toEqual([
            areaCellFor(0.1, 0.1).id, areaCellFor(0.3, 0.3).id, areaCellFor(-1.5, 2.5).id,
        ]);
        expect(places[2].label).toBe('Isla Falsa');
        expect(prebuildPlaces(busy, [{ name: 'Isla Falsa', lat: -1.5, lng: 2.5 }], 1)).toHaveLength(1);
    });

    it('accepts where the camera stopped from the frame', () => {
        expect(asCityMapEvent({ source: 'hbr-city', type: 'look', lat: 0.1, lon: 0.2, zoom: 15, covered: false })).not.toBeNull();
        expect(asCityMapEvent({ source: 'hbr-city', type: 'look', lat: 'x', lon: 0.2, zoom: 15, covered: false })).toBeNull();
    });
});
