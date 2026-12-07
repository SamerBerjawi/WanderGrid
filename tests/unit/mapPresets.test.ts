import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_MAP_APPEARANCE } from '../../types/mapAppearance';
import {
    BUILT_IN_PRESETS,
    applyPresetAppearance,
    createUserPreset,
    deleteUserPreset,
    duplicateUserPreset,
    loadUserPresets,
    renameUserPreset,
    validatePreset,
} from '../../utils/mapPresets';
import { buildLegendModel } from '../../components/new/map/MapLegend';

describe('mapPresets & legend (UX-02)', () => {
    beforeEach(() => {
        localStorage.clear();
    });

    it('provides 6 valid built-in presets using only supported settings', () => {
        expect(BUILT_IN_PRESETS).toHaveLength(6);
        for (const p of BUILT_IN_PRESETS) {
            expect(validatePreset(p)).not.toBeNull();
            const merged = applyPresetAppearance(DEFAULT_MAP_APPEARANCE, p);
            expect(merged.projection).toBeDefined();
        }
    });

    it('isolates personal presets per user, supports CRUD, and strips disallowed fields', () => {
        const created = createUserPreset('user-1', {
            name: 'My Flight View',
            mode: 'flights',
            groupAirports: true,
            appearance: { ...DEFAULT_MAP_APPEARANCE, projection: 'globe' },
        });
        expect(created).not.toBeNull();
        expect(loadUserPresets('user-1')).toHaveLength(1);
        expect(loadUserPresets('user-2')).toHaveLength(0);

        const renamed = renameUserPreset('user-1', created!.id, 'Globe Flights');
        expect(renamed[0].name).toBe('Globe Flights');

        const duped = duplicateUserPreset('user-1', renamed[0]);
        expect(duped).toHaveLength(2);
        expect(duped[1].name).toBe('Globe Flights (copy)');

        const afterDelete = deleteUserPreset('user-1', created!.id);
        expect(afterDelete).toHaveLength(1);

        const sanitized = validatePreset({
            id: 'x',
            name: 'Safe',
            mode: 'aviation',
            appearance: { projection: 'globe', openAipApiKey: 'SECRET-KEY', unknownProp: 123 },
        });
        expect(sanitized?.mode).toBe('flights');
        expect((sanitized?.appearance as Record<string, unknown>).openAipApiKey).toBeUndefined();
        expect((sanitized?.appearance as Record<string, unknown>).unknownProp).toBeUndefined();
    });

    it('builds contextual legend consistent with mode, color strategy, and overlays', () => {
        const staticLegend = buildLegendModel('all', { ...DEFAULT_MAP_APPEARANCE, routeColorMode: 'static' }, true);
        expect(staticLegend.routeItems.map(i => i.label)).toEqual(['Past', 'Upcoming', 'Planning', 'Sea / ferry']);

        const scratchLegend = buildLegendModel(
            'scratch',
            { ...DEFAULT_MAP_APPEARANCE, showWishlistCountries: false },
            true
        );
        expect(scratchLegend.atlasItems.map(i => i.label)).toEqual(['Lived in', 'Visited', 'Airport layover only']);

        const radarLegend = buildLegendModel(
            'all',
            { ...DEFAULT_MAP_APPEARANCE, rainRadar: true },
            true,
            { formattedTime: '14:20', stale: false, unavailable: false }
        );
        expect(radarLegend.overlays.some(o => o.includes('14:20'))).toBe(true);
    });
});
