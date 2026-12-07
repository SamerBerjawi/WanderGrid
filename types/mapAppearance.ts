export type BasemapMode =
    | 'default'
    | 'liberty'
    | 'bright'
    | 'positron'
    | '3d'
    | 'dark'
    | 'fiord'
    | 'satellite'
    | 'onyx'
    | 'citylights'
    | 'ocean'
    | 'ofm_liberty'
    | 'ofm_bright'
    | 'ofm_positron'
    | 'snow'
    | 'vibrant';

/** Basemaps the map can actually render. Legacy stored ids are mapped onto these by getEffectiveBasemap. */
export type EffectiveBasemap =
    | 'liberty'
    | 'bright'
    | 'positron'
    | '3d'
    | 'dark'
    | 'fiord'
    | 'satellite'
    | 'citylights'
    | 'ocean';

export const getEffectiveBasemap = (
    basemap: string | undefined,
    isDark: boolean,
    defaultLight?: string,
    defaultDark?: string
): EffectiveBasemap => {
    // Explicit layer requested other than 'default'
    if (basemap && basemap !== 'default') {
        if (basemap === 'liberty' || basemap === 'ofm_liberty') return 'liberty';
        if (basemap === 'bright' || basemap === 'ofm_bright') return 'bright';
        if (basemap === 'positron' || basemap === 'ofm_positron' || basemap === 'snow') return 'positron';
        if (basemap === '3d' || basemap === 'liberty-3d') return '3d';
        if (basemap === 'dark' || basemap === 'onyx') return 'dark';
        if (basemap === 'fiord') return 'fiord';
        if (basemap === 'satellite') return 'satellite';
        if (basemap === 'citylights') return 'citylights';
        if (basemap === 'ocean') return isDark ? 'ocean' : 'liberty';
    }

    // Resolve from arguments or persistent workspace settings
    let resolvedLight = defaultLight;
    let resolvedDark = defaultDark;

    if (!resolvedLight || !resolvedDark) {
        try {
            const raw = typeof localStorage !== 'undefined' 
                ? (localStorage.getItem('wandergrid_workspace_settings') || localStorage.getItem('wandergrid_settings')) 
                : null;
            if (raw) {
                const parsed = JSON.parse(raw);
                if (!resolvedLight && parsed.defaultBasemapLight) resolvedLight = parsed.defaultBasemapLight;
                if (!resolvedDark && parsed.defaultBasemapDark) resolvedDark = parsed.defaultBasemapDark;
            }
        } catch {}
    }

    if (isDark) {
        if (resolvedDark === 'dark' || resolvedDark === 'onyx') return 'dark';
        if (resolvedDark === 'fiord') return 'fiord';
        if (resolvedDark === 'ocean') return 'ocean';
        if (resolvedDark === 'satellite') return 'satellite';
        if (resolvedDark === 'citylights') return 'citylights';
        return 'dark';
    } else {
        if (resolvedLight === 'positron' || resolvedLight === 'snow' || resolvedLight === 'ofm_positron') return 'positron';
        if (resolvedLight === 'bright' || resolvedLight === 'ofm_bright') return 'bright';
        if (resolvedLight === '3d' || resolvedLight === 'liberty-3d') return '3d';
        if (resolvedLight === 'satellite') return 'satellite';
        if (resolvedLight === 'liberty' || resolvedLight === 'ofm_liberty') return 'liberty';
        return 'liberty';
    }
};

export type AirportCategory = 'international' | 'regional' | 'military' | 'cargo' | 'local';

export const ALL_AIRPORT_CATEGORIES: AirportCategory[] = [
    'international',
    'regional',
    'military',
    'cargo',
    'local'
];

export const AIRPORT_OVERLAY_GROUP_IDS = [
    'boundary',
    'runways',
    'taxiways',
    'aprons',
    'terminals',
    'gates',
    'markings',
    'navaids',
    'landmarks',
    'names',
] as const;
export type AirportOverlayGroup = (typeof AIRPORT_OVERLAY_GROUP_IDS)[number];

export type AirportDetail = 'none' | 'simple' | 'detailed';

// Legacy 'standard' (circles only, no overlay) maps to 'none'; unknown/missing falls back to the default.
export const normalizeAirportDetail = (value?: string): AirportDetail =>
    value === 'none' || value === 'standard' ? 'none' : value === 'simple' ? 'simple' : 'detailed';

export interface MapAppearanceSettings {
    // Atlas & Cartography
    basemap: BasemapMode;
    airportDetail: AirportDetail; // none = markers only, simple = boundary/runways/taxiways/names, detailed = everything
    airportsOnly?: boolean; // Solo aerodrome focus: only display airports on the map (hides flights, roads, visited cities, weather & territories)
    projection: 'flat' | 'globe';

    // Flights & Hubs Tab
    airportSize: 'off' | 'small' | 'medium' | 'large';
    airportMode: 'frequency' | 'uniform';
    citySize?: 'off' | 'small' | 'medium' | 'large';
    routeWidthMode: 'uniform' | 'frequency';
    routeScale: 'thin' | 'normal' | 'thick';
    routeColorMode: 'default' | 'frequency' | 'gradient' | 'static';

    // Route Intelligence & Tracing (Road & Rail)
    routeTracing?: boolean; // Realistic road (OSRM) and rail (OSM) tracing
    preferRecordedTracks?: boolean; // Use recorded GPS / ADS-B tracks when present (false falls back to calculated/great-circle)
    renderProfile?: 'auto' | 'low' | 'balanced' | 'high'; // Adaptive GPU/geometry density profile
    animateRoutes?: boolean; // Moving pulse along routes (New map; the original map keeps it as page state)
    showDirectionArrows?: boolean; // Show directional chevrons along single-direction routes
    landSeaModes?: ('road' | 'rail' | 'sea')[]; // Granular Land & Sea switches
    showActivitiesOverlay?: boolean; // Optional overlay for authorized Hike, Bike, Run tracks
    activitySports?: ('hike' | 'bike' | 'run' | 'other')[];

    // Layers Tab
    timeOfDay: boolean; // Live solar day/night shading
    atmosphere?: boolean; // Subtle 3D globe atmospheric glow, stars & solar cosmos
    rainRadar: boolean; // Global RainViewer precipitation radar
    rainRadarOpacity?: number; // 0.2 to 1.0
    rainRadarColorScheme?: number; // 1 to 8

    // OpenAIP Aeronautical Chart Overlay
    openAipOverlay?: boolean;
    openAipGroups?: ('airspaces' | 'airspaceLabels' | 'airports' | 'navaids' | 'reportingPoints')[];
    openAipOpacity?: number; // 0.1 to 1.0 (opacity of aviation charts / airports dots & labels)
    openAipAirportCategories?: AirportCategory[];

    // Terrain, Elevation & Infrastructure Overlays
    terrainHillshade?: boolean; // Esri World Hillshade 3D relief shading
    terrainHillshadeOpacity?: number; // 0.1 to 1.0
    transitOverlay?: boolean; // OpenRailwayMap global transit & rail infrastructure
    transitOverlayOpacity?: number; // 0.1 to 1.0


    // Scratch Map Mode Filters & Toggles
    scratchCitySize?: 'off' | 'small' | 'medium' | 'large';
    showVisitedCountries?: boolean; // Show/hide visited countries (by trips or status)
    showLivedCountries?: boolean; // Show/hide lived (current & past) residence highlights
    showWishlistCountries?: boolean; // Show/hide dream wishlist targets
    showLayoverCountries?: boolean; // Show/hide layover-only transit territories
    scratchRoutes?: ('flight' | 'land' | 'sea')[]; // New map: route types drawn over the scratch map (none by default)
}

export const DEFAULT_MAP_APPEARANCE: MapAppearanceSettings = {
    basemap: 'default',
    airportDetail: 'detailed',
    airportsOnly: false,
    projection: 'flat',
    airportSize: 'medium',
    airportMode: 'frequency',
    citySize: 'medium',
    routeWidthMode: 'frequency',
    routeScale: 'normal',
    routeColorMode: 'gradient',
    routeTracing: true,
    preferRecordedTracks: true,
    renderProfile: 'auto',
    showDirectionArrows: false,
    landSeaModes: ['road', 'rail', 'sea'],
    showActivitiesOverlay: false,
    activitySports: ['hike', 'bike', 'run', 'other'],
    timeOfDay: false,
    atmosphere: true,
    rainRadar: false,
    rainRadarOpacity: 0.85,
    rainRadarColorScheme: 2,
    openAipOverlay: false,
    openAipGroups: ['airspaces', 'airspaceLabels', 'airports'],
    openAipOpacity: 0.85,
    openAipAirportCategories: ['international', 'regional', 'military', 'cargo', 'local'],
    terrainHillshade: false,
    terrainHillshadeOpacity: 0.8,
    transitOverlay: false,
    transitOverlayOpacity: 0.4,
    scratchCitySize: 'medium',
    showVisitedCountries: true,
    showLivedCountries: true,
    showWishlistCountries: true,
    showLayoverCountries: true,
    scratchRoutes: [],
};

const MAP_APPEARANCE_STORAGE_KEY = 'wandergrid_map_appearance_v1';

export const loadMapAppearanceSettings = (): MapAppearanceSettings => {
    if (typeof window === 'undefined') return { ...DEFAULT_MAP_APPEARANCE };
    try {
        const stored = localStorage.getItem(MAP_APPEARANCE_STORAGE_KEY);
        if (stored) {
            const parsed = JSON.parse(stored);
            if (parsed.airportDetail === 'standard' && !localStorage.getItem('wandergrid_user_customized_airport_detail')) {
                parsed.airportDetail = 'detailed';
            }
            // Settings from the removed daily-satellite and 3D-elevation layers.
            for (const key of ['gibsDaily', 'gibsDailyDate', 'gibsDailyOpacity', 'terrain3d', 'terrain3dExaggeration']) delete parsed[key];
            return { ...DEFAULT_MAP_APPEARANCE, ...parsed };
        }
    } catch (e) {
        console.warn('Failed to load map appearance settings:', e);
    }
    return { ...DEFAULT_MAP_APPEARANCE };
};

export const saveMapAppearanceSettings = (settings: MapAppearanceSettings): void => {
    if (typeof window === 'undefined') return;
    try {
        localStorage.setItem(MAP_APPEARANCE_STORAGE_KEY, JSON.stringify(settings));
        window.dispatchEvent(new CustomEvent('wandergrid_map_appearance_updated', { detail: settings }));
    } catch (e) {
        console.warn('Failed to save map appearance settings:', e);
    }
};
