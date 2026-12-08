import { describe, expect, it } from 'vitest';
import type { VisitedItem } from '../../types';
import {
    ATLAS_REGIONS_VERSION,
    computeRegionalCoverage,
    getCountryRegions,
    listSupportedRegionPacks,
    resolveRegionForPlace,
    toggleManualRegionEvent,
} from '../../utils/atlasRegions';
import { computeStandardCoverage } from '../../utils/atlasStandards';

describe('Atlas 2.0 Phase 2 & 3 — Regions, Scratch Map & Counting Standards', () => {
    it('A20-030: ships versioned regional catalogs for major countries and reports unsupported honestly', () => {
        expect(ATLAS_REGIONS_VERSION).toBe('2026.1');
        const packs = listSupportedRegionPacks();
        const byCode = Object.fromEntries(packs.map(p => [p.countryCode, p]));
        expect(byCode.US.subdivisionCount).toBe(51);
        expect(byCode.JP.subdivisionCount).toBe(47);
        expect(byCode.GB.subdivisionCount).toBe(4);
        expect(byCode.FR.subdivisionCount).toBe(18);
        expect(byCode.FR.overseasCount).toBe(5);
        expect(byCode.IT.subdivisionCount).toBe(20);
        expect(byCode.ES.subdivisionCount).toBe(19);
        expect(byCode.DE.subdivisionCount).toBe(16);
        expect(byCode.CA.subdivisionCount).toBe(13);
        expect(byCode.PT.subdivisionCount).toBe(7);
        expect(byCode.AU.subdivisionCount).toBe(8);

        const unknown = getCountryRegions('AQ');
        expect(unknown.supported).toBe(false);
        expect(unknown.subdivisions).toEqual([]);
    });

    it('AT-22: canonical city visits roll up into parent regions; country-only visit never fills every region', () => {
        const japan: VisitedItem = {
            id: 'country_JP',
            type: 'country',
            code: 'JP',
            name: 'Japan',
            residenceStatus: 'visited',
        };
        const onlyCountry = computeRegionalCoverage('JP', japan, []);
        expect(onlyCountry.supported).toBe(true);
        expect(onlyCountry.total).toBe(47);
        expect(onlyCountry.visitedCount).toBe(0);

        const tokyo: VisitedItem = {
            id: 'city_tokyo_jp',
            type: 'city',
            code: 'Tokyo',
            name: 'Tokyo',
            countryCode: 'JP',
        };
        const kyoto: VisitedItem = {
            id: 'city_kyoto_jp',
            type: 'city',
            code: 'Kyoto',
            name: 'Kyoto',
            countryCode: 'JP',
        };
        const withCities = computeRegionalCoverage('JP', japan, [tokyo, kyoto]);
        expect(withCities.visitedCount).toBe(2);
        const jp13 = withCities.entries.find(e => e.region.code === 'JP-13');
        const jp26 = withCities.entries.find(e => e.region.code === 'JP-26');
        expect(jp13?.visited).toBe(true);
        expect(jp13?.source).toBe('city');
        expect(jp13?.derivedFrom).toContain('Tokyo');
        expect(jp26?.visited).toBe(true);
    });

    it('AT-21 / AT-23: flags overlapping internal border bbox coordinates as ambiguous instead of guessing', () => {
        // Point inside overlapping bounding boxes near Kansas/Missouri (Kansas City area ~39.1N, -94.6W)
        const ambiguous = resolveRegionForPlace({
            countryCode: 'US',
            name: 'Unnamed Border Marker',
            lat: 39.1,
            lng: -94.6,
        });
        expect(ambiguous.status).toBe('ambiguous');
        expect(ambiguous.candidates?.length).toBeGreaterThanOrEqual(2);
        const candCodes = ambiguous.candidates!.map(c => c.code);
        expect(candCodes).toContain('US-KS');
        expect(candCodes).toContain('US-MO');

        // Explicit regionCode resolves ambiguity cleanly
        const resolved = resolveRegionForPlace({
            countryCode: 'US',
            regionCode: 'US-KS',
            name: 'Unnamed Border Marker',
            lat: 39.1,
            lng: -94.6,
        });
        expect(resolved.status).toBe('resolved');
        expect(resolved.region?.code).toBe('US-KS');

        // Overseas policy toggle on France (`AT-21`)
        const frAll = computeRegionalCoverage('FR', undefined, [], { includeOverseas: true });
        const frMainland = computeRegionalCoverage('FR', undefined, [], { includeOverseas: false });
        expect(frAll.total).toBe(18);
        expect(frMainland.total).toBe(13);
    });

    it('AT-23 / A20-031: manual region check-ins toggle without fabricating dates and preserve unsupported fallback', () => {
        const ca = getCountryRegions('US').subdivisions.find(r => r.code === 'US-CA')!;
        const afterAdd = toggleManualRegionEvent([], ca);
        expect(afterAdd.length).toBe(1);
        expect(afterAdd[0].precision).toBe('unknown');
        expect(afterAdd[0].startDate).toBeUndefined();

        const usSummary = computeRegionalCoverage('US', { id: 'country_US', type: 'country', code: 'US', name: 'United States', visitEvents: afterAdd }, []);
        expect(usSummary.visitedCount).toBe(1);
        expect(usSummary.entries.find(e => e.region.code === 'US-CA')?.source).toBe('manual');

        const afterRemove = toggleManualRegionEvent(afterAdd, ca);
        expect(afterRemove.length).toBe(0);

        const unsupported = computeRegionalCoverage('IS', undefined, []);
        expect(unsupported.supported).toBe(false);
        expect(unsupported.visitedCount).toBe(0);
    });

    it('AT-19 / AT-20: UK constituent vs sovereign standard updates coverage without >100%', () => {
        const visited = ['FR', 'DE', 'GB-ENG', 'GB-SCT', 'GB'];
        const sovereign = computeStandardCoverage(visited, 'un_members');
        const nations = computeStandardCoverage(visited, 'constituent_nations');
        // Sovereign counts FR, DE, GB once (=3 of 193), constituent counts FR, DE, GB-ENG, GB-SCT (=4 of 196)
        expect(sovereign.visitedCount).toBe(3);
        expect(nations.visitedCount).toBe(4);
        expect(sovereign.percentage).toBeLessThanOrEqual(100);
        expect(nations.percentage).toBeLessThanOrEqual(100);
    });
});
