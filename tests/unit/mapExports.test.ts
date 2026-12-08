import { describe, expect, it } from 'vitest';
import { buildMapModel } from '../../components/new/map/mapModel';
import {
    checkBasemapExportable,
    DEFAULT_MAP_EXPORT_OPTIONS,
    escapeXml,
    exportMapToGeoJSON,
    exportMapToGPX,
    exportMapToKML,
    summarizeExportPreview,
} from '../../utils/mapExports';
import type { MapAnnotation } from '../../utils/mapAnnotations';
import type { Trip } from '../../types';

const sampleTrip: Trip = {
    id: 'tr-1',
    name: 'Alpine Rail <Express>',
    kind: 'trip',
    status: 'Past',
    location: 'Switzerland',
    startDate: '2026-04-01',
    endDate: '2026-04-03',
    participants: [],
    transports: [
        {
            id: 'leg-1',
            itineraryId: 'it-1',
            type: 'One-Way',
            mode: 'Train',
            provider: 'SBB & CFF',
            identifier: 'IC2',
            confirmationCode: 'ABC123',
            origin: 'Zurich',
            destination: 'Lugano',
            originLat: 47.3779,
            originLng: 8.5402,
            destLat: 46.005,
            destLng: 8.947,
            departureDate: '2026-04-01',
            departureTime: '08:00',
            arrivalDate: '2026-04-01',
            arrivalTime: '10:05',
            distance: 210,
            track: [[8.5402, 47.3779], [8.61, 46.88], [8.947, 46.005]],
        },
    ],
};

const annotations: MapAnnotation[] = [
    {
        id: 'ann-1',
        name: 'Home base <Secret>',
        note: 'Key & "pin" info',
        kind: 'point',
        coordinates: [[8.5402, 47.3779]],
        createdAt: '2026-04-01T10:00:00Z',
    },
];

describe('mapExports (STORY-03)', () => {
    const model = buildMapModel([sampleTrip], { mode: 'all', groupAirports: false, today: '2026-06-15' });

    it('exports valid GeoJSON, KML, GPX with XML escaping and accurate preview counts', () => {
        const preview = summarizeExportPreview(model, annotations, DEFAULT_MAP_EXPORT_OPTIONS);
        expect(preview.routesCount).toBe(1);
        expect(preview.recordedTracksCount).toBe(1);
        expect(preview.annotationsCount).toBe(1);
        expect(preview.redactedFields).toEqual([]);

        const geo = JSON.parse(exportMapToGeoJSON(model, annotations, DEFAULT_MAP_EXPORT_OPTIONS));
        expect(geo.type).toBe('FeatureCollection');
        const routeFeat = geo.features.find((f: any) => f.properties.featureType === 'track');
        expect(routeFeat.geometry.coordinates).toHaveLength(3);
        expect(routeFeat.properties.firstDate).toBe('2026-04-01');

        const kml = exportMapToKML(model, annotations, DEFAULT_MAP_EXPORT_OPTIONS);
        expect(kml).toContain('<name>Home base &lt;Secret&gt;</name>');
        expect(kml).toContain('Key &amp; &quot;pin&quot; info');

        const gpx = exportMapToGPX(model, annotations, DEFAULT_MAP_EXPORT_OPTIONS);
        expect(gpx).toContain('<desc>Departure date: 2026-04-01</desc>');
        expect(gpx).not.toContain('<time>');
        expect(escapeXml(`<script>"'`)).toBe('&lt;script&gt;&quot;&apos;');
    });

    it('redacts precise coordinates, recorded tracks, dates, notes, and identifiers when enabled', () => {
        const redactedOpts = {
            ...DEFAULT_MAP_EXPORT_OPTIONS,
            redactPreciseLocations: true,
            redactDates: true,
            redactIdentifiers: true,
        };
        const preview = summarizeExportPreview(model, annotations, redactedOpts);
        expect(preview.recordedTracksCount).toBe(0);
        expect(preview.annotationsCount).toBe(0);
        expect(preview.redactedFields).toHaveLength(3);

        const geo = JSON.parse(exportMapToGeoJSON(model, annotations, redactedOpts));
        const routeFeat = geo.features[0];
        expect(routeFeat.properties.firstDate).toBeUndefined();
        expect(routeFeat.properties.providers).toBeUndefined();
        expect(routeFeat.properties.trips).toBeUndefined();
        expect(routeFeat.geometry.coordinates).toEqual([[8.5, 47.4], [8.9, 46]]);
        expect(geo.features.some((f: any) => f.properties.featureType === 'annotation')).toBe(false);
    });

    it('cuts Pacific routes at the date line and labels endpoint-only redactions honestly', () => {
        const pacific = {
            ...model,
            routes: [{ ...model.routes[0], from: [179, 10] as [number, number], to: [-179, 12] as [number, number] }],
        };
        const options = { ...DEFAULT_MAP_EXPORT_OPTIONS, redactPreciseLocations: true };
        const [feature] = JSON.parse(exportMapToGeoJSON(pacific, [], options)).features;
        expect(feature.geometry).toEqual({
            type: 'MultiLineString',
            coordinates: [[[179, 10], [180, 11]], [[-180, 11], [-179, 12]]],
        });
        expect(feature.properties.provenance).toBe('geodesic');
        expect(exportMapToKML(pacific, [], options)).toContain('<MultiGeometry>');
        expect(exportMapToGPX(pacific, [], options).match(/<trkseg>/g)).toHaveLength(2);
    });

    it('classifies open vector basemaps as exportable and raster third-party styles with fallback', () => {
        expect(checkBasemapExportable('liberty').exportable).toBe(true);
        expect(checkBasemapExportable('dark').exportable).toBe(true);
        const sat = checkBasemapExportable('satellite');
        expect(sat.exportable).toBe(false);
        expect(sat.fallbackBasemap).toBe('liberty');
    });
});
