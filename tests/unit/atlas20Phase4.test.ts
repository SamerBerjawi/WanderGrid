import { describe, expect, it } from 'vitest';
import { type VisitedItem, toggleCountryResidenceStatus } from '../../types';
import {
    ATLAS_COLLECTIONS_VERSION,
    CURATED_COLLECTIONS,
    evaluateCuratedCollection,
    evaluateSmartCollection,
    type SmartCollectionRule,
} from '../../utils/atlasCollections';
import { buildTrackedCities, promoteToVisited } from '../../utils/atlasModel';

describe('Atlas 2.0 Phase 4 — Bucket List 2.0 & Geographical Collections', () => {
    it('AT-33: Smart collection evaluates typed rules deterministically, deduplicates canonical identities, and excludes transit', () => {
        const items: VisitedItem[] = [
            { id: 'c1', type: 'country', code: 'JP', name: 'Japan', residenceStatuses: ['visited'], rating: 5, tags: ['rail', 'food'], canonicalPlaceId: 'place-jp' },
            { id: 'c1_dup', type: 'country', code: 'JP', name: 'Japan Duplicate', residenceStatuses: ['visited'], rating: 5, tags: ['rail'], canonicalPlaceId: 'place-jp' },
            { id: 'c2', type: 'country', code: 'TR', name: 'Turkey', residenceStatuses: ['layover'], rating: 5, tags: ['rail'] },
            { id: 'c3', type: 'country', code: 'CH', name: 'Switzerland', residenceStatuses: ['visited'], rating: 4, tags: ['rail', 'mountains'] },
            { id: 'c4', type: 'country', code: 'IT', name: 'Italy', residenceStatuses: ['wishlist'], rating: 5, tags: ['food'] },
        ];

        const ruleAnd: SmartCollectionRule = {
            id: 'r1',
            name: 'High-rated rail',
            logic: 'AND',
            conditions: [
                { id: '1', field: 'tag', value: 'rail' },
                { id: '2', field: 'minRating', value: 4 },
            ],
        };
        const resAnd = evaluateSmartCollection(ruleAnd, items);
        expect(resAnd.totalEligible).toBe(2); // JP (deduped) + CH; TR transit excluded
        expect(resAnd.visitedCount).toBe(2);
        expect(resAnd.percentage).toBe(100);

        const ruleOr: SmartCollectionRule = {
            id: 'r2',
            name: 'Food or Wishlist',
            logic: 'OR',
            conditions: [
                { id: '3', field: 'tag', value: 'food' },
                { id: '4', field: 'status', value: 'wishlist' },
            ],
        };
        const resOr = evaluateSmartCollection(ruleOr, items);
        expect(resOr.totalEligible).toBe(2); // JP (visited) + IT (wishlist)
        expect(resOr.visitedCount).toBe(1); // Only JP is confirmed visited
        expect(resOr.percentage).toBe(50);

        // Changing a tag removes it from the smart collection deterministically
        const updatedItems = items.map(it => it.id === 'c3' ? { ...it, tags: ['mountains'] } : it);
        expect(evaluateSmartCollection(ruleAnd, updatedItems).totalEligible).toBe(1);
    });

    it('A20-044 / AT-33: Curated collections carry version metadata and match canonical places accurately', () => {
        expect(ATLAS_COLLECTIONS_VERSION).toBe('2026.1');
        const capitals = CURATED_COLLECTIONS.find(c => c.id === 'curated_eu_capitals')!;
        expect(capitals.version).toBe('2026.1');

        const cities: VisitedItem[] = [
            { id: 'city_paris', type: 'city', code: 'Paris', name: 'Paris', countryCode: 'FR', lat: 48.85, lng: 2.35 },
            { id: 'city_lisbon', type: 'city', code: 'Lisbon', name: 'Lisbon', countryCode: 'PT', lat: 38.72, lng: -9.14 },
            { id: 'wish_rome', type: 'city', code: 'Rome', name: 'Rome', countryCode: 'IT', residenceStatuses: ['wishlist'] },
        ];
        const res = evaluateCuratedCollection(capitals, cities);
        // Rome is wishlist only, so only Paris + Lisbon count as visited
        expect(res.visitedCount).toBe(2);
    });

    it('AT-13 / AT-34 / A20-040: Non-country wishlist entries never count as visited cities; trip linking keeps planned state without auto-fulfillment; promotion preserves lineage', () => {
        const groupWish: VisitedItem = {
            id: 'wish_group_alps',
            type: 'city',
            entityKind: 'group',
            code: 'Bernina Express Corridor',
            name: 'Bernina Express Corridor',
            countryCode: 'CH',
            residenceStatuses: ['wishlist'],
            wishlistMeta: {
                priority: 'high',
                targetYear: 2027,
                durationDays: 5,
                linkedTripIds: ['trip_future_1'],
                lifecycle: 'planned',
            },
        };
        const tracked = buildTrackedCities([groupWish], [], [], [], '2026-12-08');
        expect(tracked).toHaveLength(0); // Never pollutes visited cities!

        // Return aspiration can coexist with visited (`AT-13`)
        const coexisting = toggleCountryResidenceStatus(['visited'], 'wishlist');
        expect(coexisting).toContain('visited');
        expect(coexisting).toContain('wishlist');

        // Promoting wishlist fulfills lineage while preserving historical date cleanly
        const promoted = promoteToVisited({
            id: 'country_PT',
            type: 'country',
            code: 'PT',
            name: 'Portugal',
            residenceStatuses: ['wishlist'],
            wishlistMeta: { lifecycle: 'planned', priority: 'high', linkedTripIds: ['trip_1'] },
        }, true, '2025-09-14');
        expect(promoted.wishlistMeta?.lifecycle).toBe('fulfilled');
        expect(promoted.wishlistMeta?.fulfilledAt).toBe('2025-09-14');
        expect(promoted.wishlistMeta?.linkedTripIds).toEqual(['trip_1']);
    });
});
