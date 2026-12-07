import type { PredefinedMapMode } from '../types';

/**
 * Declarative map workspace modes (UX-01).
 * Preserves legacy mode IDs ('all' | 'flights' | 'land_sea' | 'scratch') while exposing
 * travel-intelligence labels and layer rules. Future modes (Analytics, Discovery) are
 * deferred until Phases 3 and 6 so no placeholder tabs appear.
 */

export type MapWorkspaceMode = Exclude<PredefinedMapMode, 'none'>;
export type LandSeaSubMode = 'road' | 'rail' | 'sea';

export const ALL_LAND_SEA_MODES: readonly LandSeaSubMode[] = ['road', 'rail', 'sea'];

export interface ModeDescriptor {
    id: MapWorkspaceMode;
    label: string;
    shortLabel: string;
    description: string;
    pillBg: string;
    pillText: string;
    iconClassName?: string;
}

export const MODE_CONFIG: Record<MapWorkspaceMode, ModeDescriptor> = {
    all: {
        id: 'all',
        label: 'Overview',
        shortLabel: 'Overview',
        description: 'All trips, destinations, and transport modes',
        pillBg: 'bg-rp-ink',
        pillText: 'text-rp-on-ink',
    },
    flights: {
        id: 'flights',
        label: 'Aviation',
        shortLabel: 'Aviation',
        description: 'Flight corridors, airports, airlines, and aviation charts',
        pillBg: 'bg-rp-rust',
        pillText: 'text-rp-paper',
        iconClassName: 'text-rp-rust',
    },
    land_sea: {
        id: 'land_sea',
        label: 'Land & Sea',
        shortLabel: 'Land & Sea',
        description: 'Road, rail, ferry, and cruise journeys',
        pillBg: 'bg-rp-green',
        pillText: 'text-rp-paper',
        iconClassName: 'text-rp-green',
    },
    scratch: {
        id: 'scratch',
        label: 'Travel Atlas',
        shortLabel: 'Atlas',
        description: 'Visited, lived, layover, and wishlist countries and cities',
        pillBg: 'bg-rp-mustard',
        pillText: 'text-rp-on-mustard',
        iconClassName: 'text-rp-ochre',
    },
    analytics: {
        id: 'analytics',
        label: 'Analytics',
        shortLabel: 'Analytics',
        description: 'Density, choropleth, hubs, time spent, distance rings, and patterns',
        pillBg: 'bg-rp-ink',
        pillText: 'text-rp-on-ink',
        iconClassName: 'text-rp-ink',
    },
};

const MODE_ALIASES: Record<string, MapWorkspaceMode> = {
    all: 'all',
    overview: 'all',
    flights: 'flights',
    aviation: 'flights',
    land_sea: 'land_sea',
    'land-sea': 'land_sea',
    overland: 'land_sea',
    scratch: 'scratch',
    atlas: 'scratch',
    travel_atlas: 'scratch',
    analytics: 'analytics',
};

export const normalizeMapMode = (raw: unknown): MapWorkspaceMode => {
    if (typeof raw !== 'string') return 'all';
    const key = raw.trim().toLowerCase();
    return MODE_ALIASES[key] ?? 'all';
};

export const normalizeLandSeaModes = (raw?: readonly string[]): LandSeaSubMode[] => {
    if (!Array.isArray(raw)) return [...ALL_LAND_SEA_MODES];
    const valid = raw.filter((m): m is LandSeaSubMode => m === 'road' || m === 'rail' || m === 'sea');
    return Array.from(new Set(valid));
};
