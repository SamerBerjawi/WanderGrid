import { describe, expect, it } from 'vitest';
import { renderBudgetFor, resolveRenderProfile } from '../../utils/mapPerformance';

describe('mapPerformance (INF-01, INF-02)', () => {
    it('resolves auto render profile from device class and reduced-motion preference', () => {
        expect(resolveRenderProfile('auto', false, false)).toBe('high');
        expect(resolveRenderProfile('auto', true, false)).toBe('balanced');
        expect(resolveRenderProfile('auto', false, true)).toBe('low');
        expect(resolveRenderProfile('low', false, false)).toBe('low');
        expect(resolveRenderProfile('high', true, true)).toBe('high');
    });

    it('returns deterministic vertex & pulse budgets per profile', () => {
        const low = renderBudgetFor('low');
        expect(low.arcSegments).toBe(24);
        expect(low.gradientRuns).toBe(2);
        expect(low.allowPulse).toBe(false);

        const balanced = renderBudgetFor('balanced');
        expect(balanced.arcSegments).toBe(40);
        expect(balanced.gradientRuns).toBe(3);

        const high = renderBudgetFor('high');
        expect(high.arcSegments).toBe(64);
        expect(high.gradientRuns).toBe(4);
        expect(high.allowPulse).toBe(true);
    });
});
