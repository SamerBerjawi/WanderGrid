import { DEFAULT_MAP_APPEARANCE, type MapAppearanceSettings } from '../types/mapAppearance';
import type { MapFilterState } from './mapFilters';
import { normalizeMapMode, type MapWorkspaceMode } from './mapModes';

/**
 * Versioned, per-user Map 2.0 presets (UX-02).
 * Stores only validated appearance, mode, grouping, and filter parameters — never API keys or
 * personal travel records — and scopes storage to the active authenticated user ID.
 */

export const MAP_PRESET_VERSION = 1 as const;
const PRESETS_STORAGE_PREFIX = 'wandergrid_map_presets_v1';

export interface MapPreset {
    id: string;
    version: typeof MAP_PRESET_VERSION;
    name: string;
    description?: string;
    builtIn?: boolean;
    mode: MapWorkspaceMode;
    groupAirports: boolean;
    appearance: Partial<MapAppearanceSettings>;
    filters?: Partial<Pick<MapFilterState, 'statusFilter' | 'filterScope'>>;
}

export const BUILT_IN_PRESETS: readonly MapPreset[] = [
    {
        id: 'everywhere',
        version: MAP_PRESET_VERSION,
        name: "Everywhere I've been",
        description: 'Travel Atlas countries, residence history, and city pins',
        builtIn: true,
        mode: 'scratch',
        groupAirports: false,
        appearance: {
            projection: 'flat',
            basemap: 'default',
            scratchCitySize: 'medium',
            showVisitedCountries: true,
            showLivedCountries: true,
            showLayoverCountries: true,
            showWishlistCountries: true,
            scratchRoutes: [],
            airportsOnly: false,
        },
        filters: { statusFilter: 'Past' },
    },
    {
        id: 'aviation',
        version: MAP_PRESET_VERSION,
        name: 'Aviation enthusiast',
        description: '3D globe with flight corridors, runway detail, and frequency sizing',
        builtIn: true,
        mode: 'flights',
        groupAirports: false,
        appearance: {
            projection: 'globe',
            atmosphere: true,
            airportDetail: 'detailed',
            airportSize: 'medium',
            airportMode: 'frequency',
            routeColorMode: 'gradient',
            routeWidthMode: 'frequency',
            routeScale: 'normal',
            airportsOnly: false,
        },
        filters: { statusFilter: 'all' },
    },
    {
        id: 'upcoming',
        version: MAP_PRESET_VERSION,
        name: 'Upcoming adventures',
        description: 'Confirmed upcoming trips with status-coded traced routes',
        builtIn: true,
        mode: 'all',
        groupAirports: false,
        appearance: {
            projection: 'flat',
            routeColorMode: 'static',
            routeTracing: true,
            routeScale: 'normal',
            airportsOnly: false,
        },
        filters: { statusFilter: 'Upcoming', filterScope: 'matching_trips' },
    },
    {
        id: 'family',
        version: MAP_PRESET_VERSION,
        name: 'Family travel',
        description: 'Complete trips view across all transport modes',
        builtIn: true,
        mode: 'all',
        groupAirports: true,
        appearance: {
            projection: 'flat',
            routeColorMode: 'gradient',
            routeTracing: true,
            airportSize: 'medium',
            citySize: 'medium',
            airportsOnly: false,
        },
        filters: { statusFilter: 'all', filterScope: 'matching_trips' },
    },
    {
        id: 'minimalist',
        version: MAP_PRESET_VERSION,
        name: 'Minimalist globe',
        description: 'Clean dark-blue globe with thin lines and no clutter',
        builtIn: true,
        mode: 'all',
        groupAirports: true,
        appearance: {
            projection: 'globe',
            basemap: 'fiord',
            atmosphere: true,
            routeScale: 'thin',
            routeColorMode: 'static',
            airportSize: 'small',
            citySize: 'off',
            airportDetail: 'none',
            rainRadar: false,
            terrainHillshade: false,
            transitOverlay: false,
            openAipOverlay: false,
            timeOfDay: false,
            airportsOnly: false,
        },
        filters: { statusFilter: 'Past' },
    },
    {
        id: 'photography',
        version: MAP_PRESET_VERSION,
        name: 'Photography',
        description: 'Satellite imagery with relief shading and live solar terminator',
        builtIn: true,
        mode: 'all',
        groupAirports: false,
        appearance: {
            projection: 'globe',
            basemap: 'satellite',
            atmosphere: true,
            terrainHillshade: true,
            terrainHillshadeOpacity: 0.75,
            timeOfDay: true,
            routeScale: 'thin',
            airportDetail: 'none',
            airportsOnly: false,
        },
        filters: { statusFilter: 'all' },
    },
];

const ALLOWED_APPEARANCE_KEYS = new Set<keyof MapAppearanceSettings>(
    Object.keys(DEFAULT_MAP_APPEARANCE) as Array<keyof MapAppearanceSettings>
);

const sanitizeAppearancePatch = (raw: unknown): Partial<MapAppearanceSettings> => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
    const out: Partial<MapAppearanceSettings> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!ALLOWED_APPEARANCE_KEYS.has(k as keyof MapAppearanceSettings)) continue;
        if (v === undefined) continue;
        (out as Record<string, unknown>)[k] = v;
    }
    return out;
};

export const validatePreset = (raw: unknown): MapPreset | null => {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const r = raw as Record<string, unknown>;
    const id = typeof r.id === 'string' && r.id.trim() ? r.id.trim().slice(0, 80) : '';
    const name = typeof r.name === 'string' && r.name.trim() ? r.name.trim().slice(0, 80) : '';
    if (!id || !name) return null;

    const filtersRaw = r.filters && typeof r.filters === 'object' && !Array.isArray(r.filters)
        ? (r.filters as Record<string, unknown>)
        : null;
    const filters: MapPreset['filters'] = filtersRaw
        ? {
            ...(filtersRaw.statusFilter === 'all' || filtersRaw.statusFilter === 'Past' || filtersRaw.statusFilter === 'Upcoming' || filtersRaw.statusFilter === 'Planning'
                ? { statusFilter: filtersRaw.statusFilter }
                : {}),
            ...(filtersRaw.filterScope === 'matching_legs' || filtersRaw.filterScope === 'matching_trips'
                ? { filterScope: filtersRaw.filterScope }
                : {}),
        }
        : undefined;

    return {
        id,
        version: MAP_PRESET_VERSION,
        name,
        description: typeof r.description === 'string' ? r.description.slice(0, 180) : undefined,
        builtIn: Boolean(r.builtIn),
        mode: normalizeMapMode(r.mode),
        groupAirports: Boolean(r.groupAirports),
        appearance: sanitizeAppearancePatch(r.appearance),
        filters,
    };
};

const storageKey = (userId: string) => `${PRESETS_STORAGE_PREFIX}:${userId || 'anon'}`;

export const loadUserPresets = (userId: string): MapPreset[] => {
    try {
        if (typeof localStorage === 'undefined') return [];
        const raw = localStorage.getItem(storageKey(userId));
        if (!raw) return [];
        const parsed = JSON.parse(raw);
        if (!Array.isArray(parsed)) return [];
        return parsed.map(validatePreset).filter((p): p is MapPreset => p !== null && !p.builtIn);
    } catch {
        return [];
    }
};

export const saveUserPresets = (userId: string, presets: MapPreset[]): void => {
    try {
        if (typeof localStorage === 'undefined') return;
        const clean = presets.map(validatePreset).filter((p): p is MapPreset => p !== null && !p.builtIn);
        localStorage.setItem(storageKey(userId), JSON.stringify(clean));
    } catch {
        // storage unavailable
    }
};

export const createUserPreset = (
    userId: string,
    input: {
        name: string;
        mode: MapWorkspaceMode;
        groupAirports: boolean;
        appearance: MapAppearanceSettings;
        filters?: MapPreset['filters'];
    },
): MapPreset | null => {
    const trimmed = input.name.trim().slice(0, 80);
    if (!trimmed) return null;
    const preset: MapPreset = {
        id: `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        version: MAP_PRESET_VERSION,
        name: trimmed,
        builtIn: false,
        mode: normalizeMapMode(input.mode),
        groupAirports: input.groupAirports,
        appearance: sanitizeAppearancePatch(input.appearance),
        filters: input.filters,
    };
    const next = [...loadUserPresets(userId), preset];
    saveUserPresets(userId, next);
    return preset;
};

export const renameUserPreset = (userId: string, id: string, name: string): MapPreset[] => {
    const trimmed = name.trim().slice(0, 80);
    const list = loadUserPresets(userId);
    if (!trimmed) return list;
    const next = list.map(p => (p.id === id ? { ...p, name: trimmed } : p));
    saveUserPresets(userId, next);
    return next;
};

export const duplicateUserPreset = (userId: string, source: MapPreset): MapPreset[] => {
    const copy: MapPreset = {
        ...source,
        id: `preset-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        name: `${source.name} (copy)`.slice(0, 80),
        builtIn: false,
    };
    const next = [...loadUserPresets(userId), copy];
    saveUserPresets(userId, next);
    return next;
};

export const deleteUserPreset = (userId: string, id: string): MapPreset[] => {
    const next = loadUserPresets(userId).filter(p => p.id !== id);
    saveUserPresets(userId, next);
    return next;
};

export const applyPresetAppearance = (
    current: MapAppearanceSettings,
    preset: MapPreset,
): MapAppearanceSettings => ({
    ...current,
    ...sanitizeAppearancePatch(preset.appearance),
});
