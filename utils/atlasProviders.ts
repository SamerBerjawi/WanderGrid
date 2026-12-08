/**
 * Atlas 2.0 Provider Capability & Policy Registry (`A20-060`, `AT-37`, `AT-38`).
 *
 * Source precedence order (field-specific, never overriding manual locks):
 * 1. Explicit manual user edits / manualLock fields
 * 2. Local canonical Places Library / confirmed user logs
 * 3. Permitted local open reference datasets (Natural Earth, bundled regions, Airports CSV)
 * 4. Optional authorized server proxies (geoBoundaries, geocoding chain, Wikivoyage)
 */

export interface AtlasProviderCapability {
    id: string;
    name: string;
    category: 'boundaries' | 'places' | 'geocoding' | 'editorial';
    accessMode: 'bundled_local' | 'server_proxy' | 'optional_external';
    requiresApiKey: boolean;
    defaultEnabled: boolean;
    license: string;
    attribution: string;
    retentionPolicy: string;
    privacyGuarantee: string;
    fallbackBehavior: string;
    supportsOfflineLocalMode: boolean;
}

export const ATLAS_PROVIDER_REGISTRY: AtlasProviderCapability[] = [
    {
        id: 'wandergrid_places_local',
        name: 'WanderGrid Canonical Places & Visits',
        category: 'places',
        accessMode: 'bundled_local',
        requiresApiKey: false,
        defaultEnabled: true,
        license: 'User-owned workspace records',
        attribution: 'Workspace user input & confirmed trips/stays',
        retentionPolicy: 'Persisted in PostgreSQL / local IndexedDB',
        privacyGuarantee: 'Never sent to third-party services; owner-isolated when privacy=private.',
        fallbackBehavior: 'Full CRUD & reconciliation continues locally without network.',
        supportsOfflineLocalMode: true,
    },
    {
        id: 'natural_earth_admin0',
        name: 'Natural Earth Admin-0 Boundaries (110m/50m/10m)',
        category: 'boundaries',
        accessMode: 'bundled_local',
        requiresApiKey: false,
        defaultEnabled: true,
        license: 'Public Domain (Natural Earth Terms of Use)',
        attribution: 'Made with Natural Earth',
        retentionPolicy: 'Served from static /data/*.geojson bundle',
        privacyGuarantee: 'Static client/server files; zero external calls.',
        fallbackBehavior: 'Map renders country/city lists gracefully if GeoJSON asset fails to load.',
        supportsOfflineLocalMode: true,
    },
    {
        id: 'wandergrid_subdivisions_2026',
        name: 'WanderGrid ISO 3166-2 Subdivision Crosswalks',
        category: 'boundaries',
        accessMode: 'bundled_local',
        requiresApiKey: false,
        defaultEnabled: true,
        license: 'ISO 3166-2 Reference / Open Data',
        attribution: 'ISO / INSEE / ISTAT / INE / StatCan crosswalks (v2026.1)',
        retentionPolicy: 'Bundled versioned catalog + optional server-side pack verification',
        privacyGuarantee: 'Resolution runs strictly locally against canonical Place coordinates (never GPS tracks).',
        fallbackBehavior: 'Unsupported countries report N/A without fabricating fake regions.',
        supportsOfflineLocalMode: true,
    },
    {
        id: 'geoboundaries_adm1',
        name: 'geoBoundaries ADM1 Open Boundaries',
        category: 'boundaries',
        accessMode: 'server_proxy',
        requiresApiKey: false,
        defaultEnabled: true,
        license: 'CC BY 4.0 (wmgeolab/geoBoundaries)',
        attribution: 'geoBoundaries (Runfola et al.)',
        retentionPolicy: 'Server-side metadata verification + SHA-256 checksum on Admin refresh',
        privacyGuarantee: 'Only sends 3-letter country code to allowlisted https://www.geoboundaries.org/ API.',
        fallbackBehavior: 'Local/air-gapped deployments continue with built-in v2026.1 subdivision catalogs.',
        supportsOfflineLocalMode: false,
    },
    {
        id: 'geocoding_proxy',
        name: 'WanderGrid Geocoding Proxy (Open-Meteo / Photon / Nominatim)',
        category: 'geocoding',
        accessMode: 'server_proxy',
        requiresApiKey: false,
        defaultEnabled: true,
        license: 'ODbL / CC BY (provider dependent)',
        attribution: 'OpenStreetMap contributors / Photon / Open-Meteo',
        retentionPolicy: 'PostgreSQL geocoding_cache table + 3s AbortController limit',
        privacyGuarantee: 'Sends only place query/coordinate strings; zero trip or personal user context.',
        fallbackBehavior: 'Returns empty suggestions on timeout/outage without losing manual entry.',
        supportsOfflineLocalMode: false,
    },
    {
        id: 'wikimedia_wikivoyage_open',
        name: 'Wikivoyage / Wikimedia Open Reference',
        category: 'editorial',
        accessMode: 'optional_external',
        requiresApiKey: false,
        defaultEnabled: false,
        license: 'CC BY-SA 3.0 / 4.0',
        attribution: 'Wikivoyage & Wikimedia Commons contributors',
        retentionPolicy: 'Read-only on-demand summary when enabled',
        privacyGuarantee: 'No visit history sent; read-only country/city lookup.',
        fallbackBehavior: 'Country/city profiles render cleanly with user data only when disabled.',
        supportsOfflineLocalMode: false,
    },
];

export type FieldPriority = 'manual' | 'local_canonical' | 'open_dataset' | 'external_provider';

const PRIORITY_RANK: Record<FieldPriority, number> = {
    manual: 4,
    local_canonical: 3,
    open_dataset: 2,
    external_provider: 1,
};

/**
 * Merges an incoming provider/enriched value onto an existing field while respecting
 * manual locks (`AT-38`) and field-specific precedence (`A20-060`).
 */
export const mergeEnrichedField = <T>(
    current: { value: T | undefined; priority: FieldPriority; manualLock?: boolean },
    incoming: { value: T | undefined; priority: FieldPriority },
): { value: T | undefined; updated: boolean; blockedByLock: boolean; priority: FieldPriority } => {
    if (incoming.value === undefined || incoming.value === null || incoming.value === '') {
        return { value: current.value, updated: false, blockedByLock: false, priority: current.priority };
    }
    if (current.manualLock) {
        return { value: current.value, updated: false, blockedByLock: true, priority: current.priority };
    }
    if (current.value === undefined || current.value === null || current.value === '') {
        return { value: incoming.value, updated: true, blockedByLock: false, priority: incoming.priority };
    }
    if (PRIORITY_RANK[incoming.priority] >= PRIORITY_RANK[current.priority]) {
        return { value: incoming.value, updated: current.value !== incoming.value, blockedByLock: false, priority: incoming.priority };
    }
    return { value: current.value, updated: false, blockedByLock: false, priority: current.priority };
};

export const queryProviderAvailability = (id: string, isOnline = true) => {
    const cap = ATLAS_PROVIDER_REGISTRY.find(p => p.id === id);
    if (!cap) return { available: false, reason: 'Unknown provider', capability: null };
    if (!cap.defaultEnabled) return { available: false, reason: 'Optional provider disabled', capability: cap };
    if (!isOnline && !cap.supportsOfflineLocalMode) {
        return { available: false, reason: cap.fallbackBehavior, capability: cap };
    }
    return { available: true, reason: 'Ready', capability: cap };
};
