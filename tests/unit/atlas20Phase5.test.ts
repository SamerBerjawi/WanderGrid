import { describe, expect, it } from 'vitest';
import type { Trip, VisitedItem } from '../../types';
import { buildPassportStamps } from '../../utils/achievements';
import {
    computeAtlasAnalytics,
    computeFamilyComparison,
    exportScopedPrivacyCheck,
    projectAtlasAsOf,
} from '../../utils/atlasAnalytics';

describe('Atlas 2.0 Phase 5 — Passport, Historical Atlas, Family Explorer & Insights', () => {
    it('AT-30: historical timeline excludes future dates, refuses to color before first evidence, and isolates undated', () => {
        const countries: VisitedItem[] = [
            { id: 'c_jp', type: 'country', code: 'JP', name: 'Japan', residenceStatuses: ['visited'], visitDate: '2022-05-01' },
            { id: 'c_fr', type: 'country', code: 'FR', name: 'France', residenceStatuses: ['visited'], visitDate: '2025-08-10' },
            { id: 'c_es', type: 'country', code: 'ES', name: 'Spain', residenceStatuses: ['visited'] }, // undated
        ];
        const cities: VisitedItem[] = [
            { id: 'ci_tokyo', type: 'city', code: 'Tokyo', name: 'Tokyo', countryCode: 'JP', visitDate: '2022-05-03' },
            { id: 'ci_paris', type: 'city', code: 'Paris', name: 'Paris', countryCode: 'FR', visitDate: '2025-08-11' },
        ];

        const asOf2020 = projectAtlasAsOf(countries, cities, [], '2020-12-31', 'un_members');
        expect(asOf2020.confirmedCountryCodes).toEqual([]);
        expect(asOf2020.confirmedCityIds).toEqual([]);
        expect(asOf2020.undatedCountries.map(c => c.code)).toEqual(['ES']);
        expect(asOf2020.futureExcludedCount).toBe(4); // 2 countries + 2 cities after 2020

        const asOf2023 = projectAtlasAsOf(countries, cities, [], '2023-12-31', 'un_members');
        expect(asOf2023.confirmedCountryCodes).toEqual(['JP']);
        expect(asOf2023.confirmedCityIds).toEqual(['ci_tokyo']);
    });

    it('AT-31: Family Explorer cleanly distinguishes Union, Independent Intersection, and Shared Travel Events', () => {
        const allVisited: VisitedItem[] = [
            // Ann visited JP alone & FR
            { id: 'ann_jp', type: 'country', code: 'JP', name: 'Japan', ownerId: 'ann', residenceStatuses: ['visited'], visitDate: '2021-04-01' },
            { id: 'ann_fr', type: 'country', code: 'FR', name: 'France', ownerId: 'ann', residenceStatuses: ['visited'], visitDate: '2023-07-01' },
            // Bob visited JP separately in 2019 & IT alone
            { id: 'bob_jp', type: 'country', code: 'JP', name: 'Japan', ownerId: 'bob', residenceStatuses: ['visited'], visitDate: '2019-10-01' },
            { id: 'bob_it', type: 'country', code: 'IT', name: 'Italy', ownerId: 'bob', residenceStatuses: ['visited'], visitDate: '2022-06-01' },
        ];
        const allTrips: Trip[] = [
            {
                id: 't_fr_shared',
                name: 'Paris & Loire Together',
                location: 'Paris, France',
                startDate: '2023-07-01',
                endDate: '2023-07-10',
                status: 'Past',
                participants: ['ann', 'bob'],
                coordinates: { lat: 48.85, lng: 2.35, countryCode: 'FR' },
            },
        ];

        const cmp = computeFamilyComparison(allVisited, allTrips, ['ann', 'bob'], '2026-12-08');
        // Union: JP, FR, IT
        expect(cmp.unionCodes).toEqual(['FR', 'IT', 'JP']);
        // Intersection: FR (both visited, together) & JP (both visited separately!)
        expect(cmp.intersectionCodes).toEqual(['FR', 'JP']);
        // Shared events: ONLY FR! JP was separate so NOT in sharedEventCodes (`AT-31`)
        expect(cmp.sharedEventCodes).toEqual(['FR']);
    });

    it('AT-28 / AT-29 / AT-35 / AT-36 / AT-41: validates duration dedup, open-ended residence, undated stamps, multi-country spend & privacy export', () => {
        const countries: VisitedItem[] = [
            {
                id: 'c_jp',
                type: 'country',
                code: 'JP',
                name: 'Japan',
                residenceStatuses: ['visited'],
                visitDate: '2024-04-01',
                visitEvents: [
                    {
                        id: 'v1', placeKey: 'JP', placeKind: 'country', kind: 'visit', confirmation: 'confirmed', precision: 'day',
                        startDate: '2024-04-01', endDate: '2024-04-05', evidence: [], provenance: 'manual',
                    },
                    {
                        id: 'v2', placeKey: 'JP', placeKind: 'country', kind: 'visit', confirmation: 'confirmed', precision: 'day',
                        startDate: '2024-04-03', endDate: '2024-04-06', evidence: [], provenance: 'manual',
                    },
                ],
                residenceIntervals: [
                    { id: 'r1', placeKey: 'JP', precision: 'day', startDate: '2026-01-01', openEnded: true },
                ],
            },
            { id: 'c_legacy', type: 'country', code: 'PT', name: 'Portugal', residenceStatuses: ['visited'] },
        ];
        const trips: Trip[] = [
            // Single-country trip (1000 EUR allocated)
            {
                id: 't_single',
                name: 'Tokyo Spring',
                location: 'Tokyo, Japan',
                startDate: '2024-04-01',
                endDate: '2024-04-06',
                status: 'Past',
                participants: ['ann'],
                coordinates: { lat: 35.68, lng: 139.77, countryCode: 'JP' },
                expenses: [{
                    id: 'e1',
                    amount: 1000,
                    currency: 'EUR',
                    rate: 1,
                    category: 'Stay',
                    title: 'Hotel',
                    date: '2024-04-01',
                    paidBy: 'ann',
                    split: { mode: 'equal', among: ['ann'] },
                }],
            },
            // Unallocated multi-country trip (5000 EUR across FR & CH -> must NOT be counted as 5000 in each!)
            {
                id: 't_multi',
                name: 'Alps Cross-border',
                location: 'Chamonix, France & Zermatt, Switzerland',
                startDate: '2024-08-01',
                endDate: '2024-08-08',
                status: 'Past',
                participants: ['ann'],
                coordinates: { lat: 45.92, lng: 6.86, countryCode: 'FR' },
                accommodations: [{
                    id: 'a1',
                    name: 'Chalet',
                    address: 'Zermatt',
                    type: 'Hotel',
                    checkInDate: '2024-08-04',
                    checkInTime: '15:00',
                    checkOutDate: '2024-08-08',
                    checkOutTime: '11:00',
                    coordinates: { lat: 46.02, lng: 7.75, countryCode: 'CH' },
                }],
                expenses: [{
                    id: 'e2',
                    amount: 5000,
                    currency: 'EUR',
                    rate: 1,
                    category: 'Stay',
                    title: 'Tour',
                    date: '2024-08-01',
                    paidBy: 'ann',
                    split: { mode: 'equal', among: ['ann'] },
                }],
            },
        ];

        const analytics = computeAtlasAnalytics({
            countries,
            cities: [{ id: 'ci_tyo', type: 'city', code: 'Tokyo', name: 'Tokyo', countryCode: 'JP', lat: 35.68, lng: 139.77 }],
            trips,
            evidence: [],
            asOfDate: '2026-01-10',
            referenceHome: { label: 'Brussels', lat: 50.85, lng: 4.35 },
        });

        // 2024-04-01..05 (5d) union 04-03..06 (4d) = 6 days non-overlapping (`AT-28`)
        expect(analytics.daysAbroad).toBe(6);
        // Open-ended residence 2026-01-01..2026-01-10 = 10 days (`AT-29`)
        expect(analytics.residenceDays).toBe(10);
        expect(analytics.residenceActiveAsOfDate).toBe(true);
        // Single-country trip spend only; multi-country unallocated counted cleanly (`AT-36`)
        expect(analytics.spendByCountry).toEqual([{ code: 'JP', name: 'Japan', currency: 'EUR', amount: 1000 }]);
        expect(analytics.unallocatedMultiCountryTrips).toBe(1);
        expect(analytics.extremes.farthestFromHome?.name).toBe('Tokyo');
        expect(analytics.extremes.farthestFromHome?.km).toBeGreaterThan(9000);

        // Stamps (`AT-35`): JP has 2024-04-01; PT stays undated!
        const stamps = buildPassportStamps(countries, []);
        const jpStamp = stamps.find(s => s.code === 'JP')!;
        const ptStamp = stamps.find(s => s.code === 'PT')!;
        expect(jpStamp.firstKnownDate).toBe('2024-04-01');
        expect(jpStamp.undated).toBe(false);
        expect(ptStamp.undated).toBe(true);
        expect(ptStamp.firstKnownDate).toBeUndefined();

        // Private entries excluded from export unless toggled (`AT-41`)
        expect(exportScopedPrivacyCheck('private', false)).toBe(false);
        expect(exportScopedPrivacyCheck('private', true)).toBe(true);
    });
});
