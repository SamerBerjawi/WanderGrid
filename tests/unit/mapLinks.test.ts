import { describe, expect, it } from 'vitest';
import { buildMapModel } from '../../components/new/map/mapModel';
import { mapLink, readMapLink, resolveMapLinkTarget } from '../../utils/mapLinks';
import { filterTripsForMap } from '../../utils/mapFilters';
import { TEST_TODAY, UPCOMING_DEEP_LINK_TRIP } from '../fixtures/mapFixtures';

describe('mapLinks (MAP-03)', () => {
    it('round-trips route names containing hyphens unambiguously via from/to/mode', () => {
        const url = mapLink({ route: ['Saint-Denis', 'New-York'], mode: 'flight' });
        expect(url).toContain('from=SAINT-DENIS');
        expect(url).toContain('to=NEW-YORK');
        expect(url).toContain('mode=flight');

        const parsed = readMapLink(url.split('?')[1]);
        expect(parsed.route).toEqual(['SAINT-DENIS', 'NEW-YORK']);
        expect(parsed.mode).toBe('flight');
    });

    it('preserves backward compatibility with legacy ?route=JFK-CDG links and ambiguous hyphen splits', () => {
        const parsed = readMapLink('?route=JFK-CDG');
        expect(parsed.route).toEqual(['JFK', 'CDG']);
        expect(parsed.rawRoute).toBe('JFK-CDG');
    });

    it('validates focus coordinates and zoom bounds, rejecting malformed values', () => {
        expect(readMapLink('?focus=50.9,4.48,7').focus).toEqual({ lat: 50.9, lng: 4.48, zoom: 7 });
        expect(readMapLink('?focus=0,0').focus).toEqual({ lat: 0, lng: 0, zoom: undefined });
        expect(readMapLink('?focus=95,10').focus).toBeUndefined();
        expect(readMapLink('?focus=95,10').malformedFocus).toBe(true);
        expect(readMapLink('?focus=40,200').focus).toBeUndefined();
        expect(readMapLink('?focus=40,10,40').focus).toBeUndefined();
        expect(readMapLink('?focus=abc,def').malformedFocus).toBe(true);
    });

    it('opens the exact flight even when the link includes a visible route fallback', () => {
        const { routes } = buildMapModel([UPCOMING_DEEP_LINK_TRIP], { mode: 'all', groupAirports: false, today: TEST_TODAY });
        const [route] = routes;
        const id = route.legs[0].legId;
        const target = { route: [route.origin, route.destination] as [string, string], flightId: id };
        expect(resolveMapLinkTarget(target, [{ ...route, legs: [] }], routes)).toEqual({ status: 'hidden_by_filters', route });
        expect(resolveMapLinkTarget({ ...target, flightId: 'missing' }, routes, routes).status).toBe('not_found');
        expect(resolveMapLinkTarget({ ...target, flightId: undefined, mode: 'rail' }, routes, routes).status).toBe('not_found');
        expect(mapLink({ mode: 'flight' })).toBe('/map?mode=flight');
        expect(readMapLink('?focus=10,20,').malformedFocus).toBe(true);
    });

    it('resolves hidden upcoming trip deep links against unfiltered authorized trips', () => {
        const trips = [UPCOMING_DEEP_LINK_TRIP];
        const filtered = filterTripsForMap(
            trips,
            { statusFilter: 'Past', yearFilter: 'all', countryFilter: [], depFilter: [], arrFilter: [], dateFrom: '', dateTo: '' },
            null,
            () => undefined,
            TEST_TODAY
        );
        const filteredModel = buildMapModel(filtered, { mode: 'all', groupAirports: false, today: TEST_TODAY });
        const unfilteredModel = buildMapModel(trips, { mode: 'all', groupAirports: false, today: TEST_TODAY });

        const target = readMapLink(`?trip=${UPCOMING_DEEP_LINK_TRIP.id}`);
        const res = resolveMapLinkTarget(target, filteredModel.routes, unfilteredModel.routes);
        expect(res.status).toBe('hidden_by_filters');
        expect(res.tripRouteIds).toHaveLength(1);

        const unknown = resolveMapLinkTarget(readMapLink('?trip=nonexistent-private-trip'), filteredModel.routes, unfilteredModel.routes);
        expect(unknown.status).toBe('not_found');
    });
});
