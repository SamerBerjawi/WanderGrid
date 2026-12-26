import { describe, expect, it } from 'vitest';
import { BUNDLED_AIRCRAFT_RENDERS, resolveAircraftVisual } from '../../utils/aircraftVisuals';

describe('aircraftVisuals studio render mapping', () => {
    const cases: Array<[string, string, string]> = [
        ['Airbus A220-300', 'a220', 'narrowbody'],
        ['Airbus A319-111', 'a319', 'narrowbody'],
        ['Airbus A320neo', 'a320', 'narrowbody'],
        ['A321XLR', 'a321', 'narrowbody'],
        ['Airbus A330-900', 'a330', 'widebody'],
        ['Airbus A340-600', 'a340', 'widebody'],
        ['Airbus A350-900', 'a350', 'widebody'],
        ['Airbus A380-800', 'a380', 'a380'],
        ['Boeing 737 MAX 8', 'b737', 'narrowbody'],
        ['Boeing 747-8I', 'b747', 'b747'],
        ['Boeing 757-200', 'b757', 'narrowbody'],
        ['Boeing 767-300ER', 'b767', 'widebody'],
        ['Boeing 777-300ER', 'b777', 'widebody'],
        ['Boeing 787-9', 'b787', 'widebody'],
        ['Embraer E195', 'ejet', 'regional'],
        ['CRJ-900', 'crj', 'regional'],
        ['ATR 72-600', 'atr', 'turboprop'],
        ['De Havilland Dash 8 Q400', 'dash8', 'turboprop'],
    ];

    it('maps all 18 models to renderKey/family and gates renderUrl to bundled JPEGs only', () => {
        for (const [model, expectedKey, expectedFamily] of cases) {
            const vis = resolveAircraftVisual(model);
            expect(vis.renderKey, model).toBe(expectedKey);
            expect(vis.family, model).toBe(expectedFamily);
            expect(vis.isFallbackSilhouette, model).toBe(false);
            if (BUNDLED_AIRCRAFT_RENDERS.has(expectedKey as any)) {
                expect(vis.renderUrl, model).toBe(`/assets/aircraft/${expectedKey}.jpg`);
            } else {
                expect(vis.renderUrl, model).toBeNull();
            }
        }
    });

    it('returns null renderUrl for unknown experimental aircraft', () => {
        const vis = resolveAircraftVisual('Experimental Glider');
        expect(vis.renderKey).toBeNull();
        expect(vis.renderUrl).toBeNull();
        expect(vis.isFallbackSilhouette).toBe(true);
    });
});
