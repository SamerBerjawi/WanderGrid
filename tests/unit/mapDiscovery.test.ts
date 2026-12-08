import { describe, expect, it } from 'vitest';
import type { Place, PlaceCard, StudioPlaceDetail } from '../../types/tripStudio';
import type { Trip } from '../../types';
import {
    appendCatalogPlaceToTrip,
    buildContextualRecommendation,
    discoveryPlacesToGeoJSON,
    filterPlacesByViewport,
    findCorridorCatalogPlaces,
    findNearbyCatalogPlaces,
    routeDetourProfile,
    routeLineOf,
} from '../../utils/mapDiscovery';

const placeCard = (id: string, name: string, lat: number | null, lon: number | null, extra: Partial<PlaceCard> = {}): PlaceCard => ({
    id,
    destinationId: 'jp:kyoto',
    kind: 'site',
    parentId: null,
    concept: false,
    name,
    localName: null,
    categories: ['culture-history'],
    summary: 'Historic site',
    lat,
    lon,
    duration: { min: 60, typical: 90, max: 120 },
    setting: 'outdoor',
    priority: 'highlight',
    hiddenGem: null,
    booking: null,
    image: null,
    heritage: [],
    seasons: [],
    events: [],
    hasHours: true,
    hasPrice: false,
    fit: null,
    ...extra,
});

describe('mapDiscovery (STUDIO-01..STUDIO-04)', () => {
    it('builds valid discovery GeoJSON and filters viewport & geodesic radius cleanly', () => {
        const cards = [
            placeCard('p1', 'Kiyomizu', 34.9949, 135.785),
            placeCard('p2', 'Distant Island', 35.0, 145.0),
            placeCard('p3', 'Missing Coords', null, null),
        ];

        const geo = discoveryPlacesToGeoJSON(cards, 'p1', new Set(['p1']));
        expect(geo.features).toHaveLength(2);
        expect(geo.features[0].properties?.selected).toBe(true);
        expect(geo.features[0].properties?.saved).toBe(true);

        const inView = filterPlacesByViewport(cards, [[135.0, 34.0], [136.5, 36.0]]);
        expect(inView.map(p => p.id)).toEqual(['p1']);

        const nearby = findNearbyCatalogPlaces([135.768, 35.011], cards, 15);
        expect(nearby).toHaveLength(1);
        expect(nearby[0].place.id).toBe('p1');
        expect(nearby[0].distanceLabel).toContain('straight-line');
    });

    it('finds places along a corridor polyline and builds deterministic indoor suggestions', () => {
        const cards = [
            placeCard('p-mid', 'En-route Shrine', 35.05, 136.5),
            placeCard('p-far', 'Far Town', 37.5, 136.5),
        ];
        const hits = findCorridorCatalogPlaces([[135.7, 35.0], [137.0, 35.1]], cards, 20);
        expect(hits.map(h => h.place.id)).toEqual(['p-mid']);

        const detail: StudioPlaceDetail = {
            place: {
                id: 'p-out',
                destinationId: 'jp:kyoto',
                kind: 'site',
                name: 'Garden Walk',
                categories: ['nature'],
                summary: 'Outdoor garden',
                lat: 35.0,
                lon: 135.7,
                setting: 'outdoor',
                priority: 'hidden-gem',
                hiddenGem: { reason: 'Moss garden without tour buses.' },
                booking: 'required-timed',
                sources: [],
            },
            fit: { seasonId: 'sakura', label: 'Cherry blossom', status: 'out', reason: 'Blooms in April' },
            seasons: [],
            sources: [],
            pack: { id: 'jp', version: '1.0.0' },
        };
        const rec = buildContextualRecommendation(detail);
        expect(rec.reasons[0]).toContain('Moss garden');
        expect(rec.caveats.length).toBeGreaterThanOrEqual(2);
        expect(rec.suggestIndoorAlternatives).toBe(true);
    });

    it('appends a catalog place as a candidate activity and prevents duplicate entries', () => {
        const trip: Trip = {
            id: 'trip-1',
            name: 'Kyoto',
            kind: 'trip',
            location: 'Kyoto',
            startDate: '2027-04-01',
            endDate: '2027-04-05',
            status: 'Planning',
            participants: ['u1'],
            activities: [],
        };
        const place: Place = {
            id: 'jp:kiyomizu',
            destinationId: 'jp:kyoto',
            kind: 'site',
            name: 'Kiyomizu-dera',
            categories: ['culture-history'],
            summary: 'Wooden stage overlooking Kyoto',
            lat: 34.9949,
            lon: 135.785,
            priority: 'iconic',
            sources: [],
        };

        const first = appendCatalogPlaceToTrip(trip, place);
        expect(first.duplicate).toBe(false);
        expect(first.nextTrip.activities).toHaveLength(1);
        expect(first.nextTrip.activities![0].plan?.bookingStatus).toBe('candidate');

        const second = appendCatalogPlaceToTrip(first.nextTrip, place);
        expect(second.duplicate).toBe(true);
        expect(second.nextTrip.activities).toHaveLength(1);
    });
});

describe('WG-07 corridor geometry', () => {
    it('measures the corridor on the sphere, across 180°', () => {
        const reef = placeCard('reef', 'Made-up Reef', -16.81, -179.95);
        const far = placeCard('far', 'Made-up Far', -16.8, 0);
        const hits = findCorridorCatalogPlaces([[179.8, -16.8], [-179.8, -16.8]], [reef, far], 5);
        expect(hits.map(h => h.place.id)).toEqual(['reef']);
        expect(hits[0].distanceKm).toBeCloseTo(1.1, 1);
    });
    it('uses the traced track as the line, else from, waypoints and to', () => {
        expect(routeLineOf({ from: [0, 0], to: [2, 2], waypoints: [{ coordinates: { lat: 1, lng: 1 } }] })).toEqual([[0, 0], [1, 1], [2, 2]]);
        expect(routeLineOf({ from: [0, 0], to: [2, 2], pathVariants: [{ track: [] }, { track: [[0, 0], [0.5, 0.4], [2, 2]] }] })).toEqual([[0, 0], [0.5, 0.4], [2, 2]]);
        expect(routeDetourProfile('road')).toBe('car');
        expect(routeDetourProfile('flight')).toBeNull();
    });
});
