/**
 * Adaptive render profile & GPU/geometry budgets for Map 2.0 (INF-01, INF-02).
 */

export type RenderProfileSetting = 'auto' | 'low' | 'balanced' | 'high';
export type EffectiveRenderProfile = 'low' | 'balanced' | 'high';

export interface RenderBudget {
    profile: EffectiveRenderProfile;
    arcSegments: number;
    gradientRuns: number;
    allowPulse: boolean;
    allowArrows: boolean;
}

export const resolveRenderProfile = (
    setting: RenderProfileSetting | undefined,
    isMobile: boolean,
    reducedMotion: boolean,
): EffectiveRenderProfile => {
    if (setting === 'low' || setting === 'balanced' || setting === 'high') {
        return setting;
    }
    if (reducedMotion) return 'low';
    if (isMobile) return 'balanced';
    return 'high';
};

export const renderBudgetFor = (profile: EffectiveRenderProfile): RenderBudget => {
    if (profile === 'low') {
        return {
            profile: 'low',
            arcSegments: 24,
            gradientRuns: 2,
            allowPulse: false,
            allowArrows: false,
        };
    }
    if (profile === 'balanced') {
        return {
            profile: 'balanced',
            arcSegments: 40,
            gradientRuns: 3,
            allowPulse: true,
            allowArrows: true,
        };
    }
    return {
        profile: 'high',
        arcSegments: 64,
        gradientRuns: 4,
        allowPulse: true,
        allowArrows: true,
    };
};
