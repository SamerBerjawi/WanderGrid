import { describe, expect, it } from 'vitest';
import { computeShortestBounds } from '../../utils/mapBounds';
import { filterPlacesByViewport } from '../../utils/mapDiscovery';
import { mapLink, readMapLink, resolveMapLinkTarget } from '../../utils/mapLinks';
import { buildTemporalSnapshot } from '../../utils/mapTimeline';
import { exportMapToGPX, exportMapToKML, DEFAULT_MAP_EXPORT_OPTIONS } from '../../utils/mapExports';
import { fetchLocalMapLibrary } from '../../utils/mapResilience';
import { createMapShare } from '../../utils/sharedMap';
import { buildMapModel } from '../../components/new/map/mapModel';
import type { PlaceCard } from '../../types/tripStudio';
import type { Trip, VisitedItem } from '../../types';

describe('Map 2.0 Acceptance Matrix (QA-01)', () => {
    it('Geography: handles antimeridian bounds, polar spans, and dateline viewport discovery', () => {
        const pacBounds = computeShortestBounds([[179.2, -16.5], [-179.4, -14.2]]);
        expect(pacBounds).not.toBeNull();
        expect(pacBounds![0][0]).toBeCloseTo(179.2, 1);
        expect(pacBounds![1][0]).toBeCloseTo(180.6, 1);

        const polar = computeShortestBounds([[-150, 78], [30, -68]]);
        expect(polar).not.toBeNull();

        const places: PlaceCard[] = [
            {
                id: 'fiji-east',
                destinationId: 'fj',
                kind: 'site',
                parentId: null,
                concept: false,
                name: 'Taveuni',
                localName: null,
                categories: ['nature'],
                summary: 'Island',
                lat: -16.8,
                lon: 179.9,
                duration: null,
                setting: 'outdoor',
                priority: 'standard',
                hiddenGem: null,
                booking: null,
                image: null,
                heritage: [],
                seasons: [],
                events: [],
                hasHours: false,
                hasPrice: false,
                fit: null,
            },
            {
                id: 'fiji-west',
                destinationId: 'fj',
                kind: 'site',
                parentId: null,
                concept: false,
                name: 'Samoa West Edge',
                localName: null,
                categories: ['nature'],
                summary: 'Atoll',
                lat: -14.0,
                lon: -172.0,
                duration: null,
                setting: 'outdoor',
                priority: 'standard',
                hiddenGem: null,
                booking: null,
                image: null,
                heritage: [],
                seasons: [],
                events: [],
                hasHours: false,
                hasPrice: false,
                fit: null,
            },
        ];
        // Dateline-spanning box: west=+175, east=-170
        const hits = filterPlacesByViewport(places, [[175, -20], [-170, -10]]);
        expect(hits.map(p => p.id)).toEqual(['fiji-east', 'fiji-west']);
    });

    it('Deep links: preserves hyphenated IDs, malformed queries, and neutral missing-target handling', () => {
        const url = mapLink({ routeId: 'saint-malo-paris|rail', tripId: 'trip-2026-eu', mode: 'rail' });
        const search = url.slice(url.indexOf('?'));
        const parsed = readMapLink(search);
        expect(parsed.routeId).toBe('saint-malo-paris|rail');
        expect(parsed.tripId).toBe('trip-2026-eu');

        const malformed = readMapLink('?focus=200,400');
        expect(malformed.malformedFocus).toBe(true);

        const resolved = resolveMapLinkTarget({ tripId: 'nonexistent-trip-id' }, [], []);
        expect(resolved.status).toBe('not_found');
    });

    it('History & Timeline: cutoff excludes later visits and keeps prior trips only', () => {
        const trips: Trip[] = [
            {
                id: 't1',
                name: 'Tokyo 2025',
                kind: 'trip',
                status: 'Past',
                location: 'Tokyo',
                startDate: '2025-05-01',
                endDate: '2025-05-08',
                participants: ['u1'],
                transports: [
                    {
                        id: 'leg-layover',
                        itineraryId: 'i1',
                        type: 'One-Way',
                        mode: 'Flight',
                        origin: 'BRU',
                        destination: 'DOH',
                        originLat: 50.9,
                        originLng: 4.48,
                        destLat: 25.27,
                        destLng: 51.61,
                        departureDate: '2025-05-01',
                        departureTime: '10:00',
                        arrivalDate: '2025-05-01',
                        arrivalTime: '17:00',
                        distance: 4900,
                        provider: 'QR',
                        identifier: 'QR1',
                        confirmationCode: 'C1',
                        isLayover: true,
                    },
                ],
            },
            {
                id: 't2',
                name: 'Iceland 2026',
                kind: 'trip',
                status: 'Past',
                location: 'Reykjavik',
                startDate: '2026-08-01',
                endDate: '2026-08-05',
                participants: ['u1'],
                transports: [],
            },
        ];
        const visited: VisitedItem[] = [
            { id: 'm1', name: 'Iceland', code: 'IS', type: 'country', visitDate: '2026-08-01', residenceStatus: 'visited' },
        ];
        const snap = buildTemporalSnapshot(
            trips,
            visited,
            { enabled: true, mode: 'cumulative', cutoffDate: '2025-12-31', startDate: '2025-01-01', compareYear: null, includeUndatedManual: false },
            '2026-10-01',
        );
        expect(snap.filteredTrips.map(t => t.id)).toEqual(['t1']);
        expect(snap.visitedCountryCodes).not.toContain('IS');
    });

    it('Exports, Security & Local Mode Honesty: escapes XSS XML, refuses fake server shares or local packs', async () => {
        const model = buildMapModel([], { mode: 'all', groupAirports: false, today: '2026-06-15' });
        const xssAnn = [{
            id: 'a1',
            name: '<script>alert("xss")</script>',
            note: 'A & B <test>',
            kind: 'point' as const,
            coordinates: [[4.5, 50.9] as [number, number]],
            createdAt: '2026-04-01T00:00:00Z',
        }];
        const kml = exportMapToKML(model, xssAnn, DEFAULT_MAP_EXPORT_OPTIONS);
        const gpx = exportMapToGPX(model, xssAnn, DEFAULT_MAP_EXPORT_OPTIONS);
        expect(kml).not.toContain('<script>');
        expect(gpx).not.toContain('<script>');

        // Local/Demo mode defaults cleanly without backend session
        expect(await fetchLocalMapLibrary()).toBeNull();
        await expect(createMapShare({
            title: 'Test',
            mode: 'all',
            redactPrecise: true,
            totals: { journeys: 0, corridors: 0, distanceKm: 0, countriesCount: 0 },
            routes: [],
            places: [],
            countries: [],
        })).rejects.toThrow();
    });
});
