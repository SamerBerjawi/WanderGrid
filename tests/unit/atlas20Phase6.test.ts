import { describe, expect, it } from 'vitest';
import type { Trip, VisitedItem } from '../../types';
import {
    ATLAS_PROVIDER_REGISTRY,
    mergeEnrichedField,
    queryProviderAvailability,
} from '../../utils/atlasProviders';
import {
    exportAtlasCsv,
    exportAtlasJson,
    parseAtlasImport,
    sanitizeCsvCell,
} from '../../utils/atlasImportExport';
import {
    getConfirmedCountryProjections,
    getDashboardAtlasSummary,
    getMemberAtlasFootprint,
} from '../../utils/atlasProjections';

describe('Atlas 2.0 Phase 6 — Providers, Import/Export & Projections', () => {
    it('AT-37 / AT-38: Provider registry honors manual locks and falls back honestly when offline or disabled', () => {
        expect(ATLAS_PROVIDER_REGISTRY.length).toBeGreaterThanOrEqual(5);

        const locked = mergeEnrichedField(
            { value: 'Kyoto (Edited)', priority: 'manual', manualLock: true },
            { value: 'Kyoto City', priority: 'external_provider' },
        );
        expect(locked.updated).toBe(false);
        expect(locked.blockedByLock).toBe(true);
        expect(locked.value).toBe('Kyoto (Edited)');

        const unlocked = mergeEnrichedField(
            { value: undefined, priority: 'external_provider' },
            { value: 'JP-26', priority: 'open_dataset' },
        );
        expect(unlocked.updated).toBe(true);
        expect(unlocked.value).toBe('JP-26');

        // Offline / outage fallback
        const offlineGeo = queryProviderAvailability('geocoding_proxy', false);
        expect(offlineGeo.available).toBe(false);
        expect(queryProviderAvailability('wandergrid_subdivisions_2026', false).available).toBe(true);
        expect(queryProviderAvailability('wikimedia_wikivoyage_open', true).available).toBe(false);
    });

    it('AT-40 / AT-45 / AT-26: Structured import/export round-trips cleanly, escapes CSV injection, deduplicates repeats, and rejects GPX/polylines', () => {
        const sample: VisitedItem[] = [
            {
                id: 'c_jp',
                type: 'country',
                code: 'JP',
                name: 'Japan',
                residenceStatuses: ['visited'],
                visitDate: '2023-05',
                visitPrecision: 'month',
                notes: '=CMD|" /C calc"!A0',
                privacy: 'workspace',
                wishlistMeta: { lifecycle: 'fulfilled', priority: 'high' },
            },
            {
                id: 'c_priv',
                type: 'country',
                code: 'CH',
                name: 'Switzerland',
                residenceStatuses: ['visited'],
                privacy: 'private',
                ownerId: 'ann',
            },
        ];

        // Privacy exclusion by default (`AT-41`)
        const jsonDefault = exportAtlasJson(sample);
        expect(jsonDefault).toContain('Japan');
        expect(jsonDefault).not.toContain('Switzerland');

        // Lossless JSON round-trip with private opted in (`AT-12`, `AT-40`)
        const jsonWithPriv = exportAtlasJson(sample, { includePrivate: true, ownerId: 'ann' });
        expect(jsonWithPriv).toContain('Switzerland');
        const roundTrip = parseAtlasImport(jsonWithPriv, 'json', []);
        expect(roundTrip.validRecords).toHaveLength(2);
        expect(roundTrip.validRecords[0].visitPrecision).toBe('month');
        expect(roundTrip.validRecords[0].visitDate).toBe('2023-05');

        // Idempotent repeat import detects existing records cleanly (`AT-26`)
        const repeat = parseAtlasImport(jsonWithPriv, 'json', sample);
        expect(repeat.validRecords).toHaveLength(0);
        expect(repeat.duplicates).toHaveLength(2);

        // CSV formula injection protection (`A20-063`)
        expect(sanitizeCsvCell('=1+1')).toBe("'=1+1");
        const csv = exportAtlasCsv(sample);
        expect(csv).toContain("'=CMD|");

        // Rejects GeoJSON LineString & GPX polylines (`AT-45`)
        const gpxRejected = parseAtlasImport('<gpx><trk><name>Run</name></trk></gpx>', 'kml', []);
        expect(gpxRejected.blockedReason).toContain('GPX/GPS track');

        const mixedGeoJson = JSON.stringify({
            type: 'FeatureCollection',
            features: [
                { type: 'Feature', geometry: { type: 'Point', coordinates: [135.76, 35.01] }, properties: { name: 'Kyoto', countryCode: 'JP' } },
                { type: 'Feature', geometry: { type: 'LineString', coordinates: [[0, 0], [1, 1]] }, properties: { name: 'Track' } },
            ],
        });
        const geoRes = parseAtlasImport(mixedGeoJson, 'geojson', []);
        expect(geoRes.validRecords).toHaveLength(1);
        expect(geoRes.validRecords[0].name).toBe('Kyoto');
        expect(geoRes.rejectedRows).toHaveLength(1);
    });

    it('round-trips CSV visibility and signed coordinates while keeping text escaped', () => {
        const lisbon: VisitedItem = {
            id: 'lisbon', type: 'city', code: 'Lisbon', name: 'Lisbon', countryCode: 'PT',
            privacy: 'private', lat: 38.7223, lng: -9.1393, notes: '=1+1',
        };
        const csv = exportAtlasCsv([lisbon, {
            id: 'quito', type: 'city', code: 'Quito', name: 'Quito', countryCode: 'EC',
            privacy: 'workspace', lat: -0.18, lng: -78.47,
        }], { includePrivate: true });
        const preview = parseAtlasImport(csv, 'csv');
        expect(preview.rejectedRows).toEqual([]);
        expect(preview.validRecords).toMatchObject([
            { id: 'lisbon', privacy: 'private', lat: 38.7223, lng: -9.1393 },
            { id: 'quito', privacy: 'workspace', lat: -0.18, lng: -78.47 },
        ]);
        expect(csv).toContain("'=1+1");

        const oldExport = csv.split('\n').map(line => line.slice(0, line.lastIndexOf(','))).join('\n');
        const legacy = parseAtlasImport(oldExport, 'csv');
        expect(legacy.warnings).toHaveLength(1);
        expect(legacy.validRecords.map(record => record.privacy)).toEqual(['private', 'private']);
        expect(parseAtlasImport('name,countryCode\nLisbon,PT', 'csv').validRecords[0].privacy).toBe('workspace');
        expect(parseAtlasImport("name,lat,lng\nLisbon,38.72,'-200", 'csv').rejectedRows).toHaveLength(1);
    });

    it('distinguishes cities with the same name in different regions on first and repeat import', () => {
        const oregon: VisitedItem = {
            id: 'portland-or', type: 'city', name: 'Portland', code: 'Portland',
            countryCode: 'US', regionCode: 'us-or',
        };
        const maine = { ...oregon, id: 'portland-me', regionCode: 'US-ME' };
        const batch = JSON.stringify([oregon, maine]);
        const preview = parseAtlasImport(batch, 'json');
        expect(preview.validRecords.map(record => record.id)).toEqual([oregon.id, maine.id]);
        expect(preview.duplicates).toEqual([]);

        const repeat = parseAtlasImport(batch, 'json', [{ ...oregon, id: 'existing-or' }]);
        expect(repeat.validRecords.map(record => record.id)).toEqual([maine.id]);
        expect(repeat.duplicates.map(record => record.existingId)).toEqual(['existing-or']);
    });

    it('suppresses top-level and nested notes together without changing source records', () => {
        const record: VisitedItem = {
            id: 'japan', type: 'country', code: 'JP', name: 'Japan', notes: 'record note',
            visitEvents: [{
                id: 'visit', placeKey: 'country:JP', placeKind: 'country', kind: 'visit',
                confirmation: 'confirmed', precision: 'month', evidence: [], provenance: 'manual',
                note: 'visit note',
            }],
            residenceIntervals: [{
                id: 'residence', placeKey: 'country:JP', precision: 'year', note: 'residence note',
            }],
            wishlistMeta: { lifecycle: 'saved', notes: 'wishlist note' },
        };
        const content = exportAtlasJson([record], { includePrivateNotes: false });
        expect(content).not.toContain(' note');
        const redacted = JSON.parse(content).records[0];
        expect(redacted.notes).toBeUndefined();
        expect(redacted.visitEvents[0]).toMatchObject({ id: 'visit', precision: 'month' });
        expect(redacted.residenceIntervals[0]).toMatchObject({ id: 'residence', precision: 'year' });
        expect(redacted.wishlistMeta).toEqual({ lifecycle: 'saved' });
        expect(JSON.parse(exportAtlasJson([record], { includePrivateNotes: true })).records[0]).toEqual(record);
    });

    it('A20-064 / AT-18: Shared Atlas projections provide consistent country/dashboard/member footprints without leaking private entries', () => {
        const visited: VisitedItem[] = [
            { id: 'c_fr', type: 'country', code: 'FR', name: 'France', residenceStatuses: ['visited'], ownerId: 'ann' },
            { id: 'c_tr', type: 'country', code: 'TR', name: 'Turkey', residenceStatuses: ['layover'], ownerId: 'ann' },
            { id: 'c_secret', type: 'country', code: 'MC', name: 'Monaco', residenceStatuses: ['visited'], ownerId: 'ann', privacy: 'private' },
        ];
        const cities: VisitedItem[] = [
            { id: 'ci_par', type: 'city', code: 'Paris', name: 'Paris', countryCode: 'FR' },
        ];
        const trips: Trip[] = [];

        const mapProj = getConfirmedCountryProjections(visited, { id: 'bob' });
        expect(mapProj.FR.isConfirmedPhysicalVisit).toBe(true);
        expect(mapProj.TR.status).toBe('layover');
        expect(mapProj.MC).toBeUndefined(); // Private isolated from Bob!

        const dash = getDashboardAtlasSummary(visited, cities, 'un_members');
        expect(dash.confirmedCountriesCount).toBe(1);
        expect(dash.layoverCountriesCount).toBe(1);

        const annFootprint = getMemberAtlasFootprint(visited, trips, 'ann', 'un_members');
        expect(annFootprint.visitedCodes).toContain('MC');
    });
});
