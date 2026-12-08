import { type VisitedItem, getResidenceStatuses } from '../types';
import { normalizeCountryCode } from '../services/countryRegistry';
import { getRegion } from '../services/geoData';
import { isValidCoords } from './atlasIdentity';

export const ATLAS_COLLECTIONS_VERSION = '2026.1';

export type SmartRuleField = 'country' | 'status' | 'tag' | 'minRating' | 'favorite' | 'year' | 'continent';

export interface SmartRuleCondition {
    id: string;
    field: SmartRuleField;
    value: string | number | boolean;
}

export interface SmartCollectionRule {
    id: string;
    name: string;
    description?: string;
    logic: 'AND' | 'OR';
    conditions: SmartRuleCondition[];
    createdAt?: string;
}

export interface CuratedCollectionMember {
    key: string;
    name: string;
    countryCode: string;
    kind: 'city' | 'poi' | 'region' | 'experience';
    designation?: string;
    lat?: number;
    lng?: number;
}

export interface CuratedCollection {
    id: string;
    title: string;
    category: 'capitals' | 'heritage' | 'parks' | 'landmarks';
    source: string;
    version: string;
    disclaimer: string;
    members: CuratedCollectionMember[];
}

export interface EvaluatedCollectionProgress<T> {
    id: string;
    title: string;
    visitedCount: number;
    totalEligible: number;
    percentage: number;
    entries: Array<{ member: T; visited: boolean; matchedItem?: VisitedItem }>;
}

const norm = (s?: string) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

const isConfirmedVisitedOrLived = (item: VisitedItem): boolean => {
    if (item.excluded) return false;
    const st = getResidenceStatuses(item);
    if (item.type === 'country') {
        return st.includes('visited') || st.some(s => s.startsWith('lived_'));
    }
    // Non-country record counts as visited if not purely wishlist/layover
    if (st.length === 0) return !item.isTransit;
    return st.some(s => s === 'visited' || s.startsWith('lived_'));
};

const itemCanonicalKey = (item: VisitedItem): string => {
    if (item.canonicalPlaceId) return `place:${item.canonicalPlaceId}`;
    if (item.type === 'country') return `country:${normalizeCountryCode(item.code)}`;
    return `city:${norm(item.name)}_${normalizeCountryCode(item.countryCode || 'XX').toLowerCase()}`;
};

export const CURATED_COLLECTIONS: CuratedCollection[] = [
    {
        id: 'curated_eu_capitals',
        title: 'European Capitals',
        category: 'capitals',
        source: 'UN / Sovereign Capitals Reference (2026.1)',
        version: ATLAS_COLLECTIONS_VERSION,
        disclaimer: 'Curated set of major European sovereign capitals; expand with custom collections anytime.',
        members: [
            { key: 'paris_fr', name: 'Paris', countryCode: 'FR', kind: 'city', lat: 48.8566, lng: 2.3522 },
            { key: 'london_gb', name: 'London', countryCode: 'GB', kind: 'city', lat: 51.5074, lng: -0.1278 },
            { key: 'rome_it', name: 'Rome', countryCode: 'IT', kind: 'city', lat: 41.9028, lng: 12.4964 },
            { key: 'madrid_es', name: 'Madrid', countryCode: 'ES', kind: 'city', lat: 40.4168, lng: -3.7038 },
            { key: 'lisbon_pt', name: 'Lisbon', countryCode: 'PT', kind: 'city', lat: 38.7223, lng: -9.1393 },
            { key: 'berlin_de', name: 'Berlin', countryCode: 'DE', kind: 'city', lat: 52.52, lng: 13.405 },
            { key: 'amsterdam_nl', name: 'Amsterdam', countryCode: 'NL', kind: 'city', lat: 52.3676, lng: 4.9041 },
            { key: 'brussels_be', name: 'Brussels', countryCode: 'BE', kind: 'city', lat: 50.8503, lng: 4.3517 },
            { key: 'vienna_at', name: 'Vienna', countryCode: 'AT', kind: 'city', lat: 48.2082, lng: 16.3738 },
            { key: 'prague_cz', name: 'Prague', countryCode: 'CZ', kind: 'city', lat: 50.0755, lng: 14.4378 },
            { key: 'athens_gr', name: 'Athens', countryCode: 'GR', kind: 'city', lat: 37.9838, lng: 23.7275 },
            { key: 'dublin_ie', name: 'Dublin', countryCode: 'IE', kind: 'city', lat: 53.3498, lng: -6.2603 },
            { key: 'copenhagen_dk', name: 'Copenhagen', countryCode: 'DK', kind: 'city', lat: 55.6761, lng: 12.5683 },
            { key: 'stockholm_se', name: 'Stockholm', countryCode: 'SE', kind: 'city', lat: 59.3293, lng: 18.0686 },
            { key: 'oslo_no', name: 'Oslo', countryCode: 'NO', kind: 'city', lat: 59.9139, lng: 10.7522 },
            { key: 'helsinki_fi', name: 'Helsinki', countryCode: 'FI', kind: 'city', lat: 60.1699, lng: 24.9384 },
            { key: 'reykjavik_is', name: 'Reykjavik', countryCode: 'IS', kind: 'city', lat: 64.1466, lng: -21.9426 },
            { key: 'bern_ch', name: 'Bern', countryCode: 'CH', kind: 'city', lat: 46.948, lng: 7.4474 },
            { key: 'warsaw_pl', name: 'Warsaw', countryCode: 'PL', kind: 'city', lat: 52.2297, lng: 21.0122 },
            { key: 'budapest_hu', name: 'Budapest', countryCode: 'HU', kind: 'city', lat: 47.4979, lng: 19.0402 },
        ],
    },
    {
        id: 'curated_world_heritage',
        title: 'World Heritage Cultural Highlights',
        category: 'heritage',
        source: 'UNESCO WHL Reference Selection (Non-exhaustive, 2026.1)',
        version: ATLAS_COLLECTIONS_VERSION,
        disclaimer: 'Starter cultural selection noting official World Heritage sites; does not represent all 1,200+ global properties.',
        members: [
            { key: 'kyoto_jp', name: 'Kyoto', countryCode: 'JP', kind: 'city', designation: 'UNESCO Historic Monuments of Ancient Kyoto', lat: 35.0116, lng: 135.7681 },
            { key: 'rome_it', name: 'Rome', countryCode: 'IT', kind: 'city', designation: 'UNESCO Historic Centre of Rome', lat: 41.9028, lng: 12.4964 },
            { key: 'venice_it', name: 'Venice', countryCode: 'IT', kind: 'city', designation: 'UNESCO Venice and its Lagoon', lat: 45.4408, lng: 12.3155 },
            { key: 'cusco_pe', name: 'Cusco', countryCode: 'PE', kind: 'city', designation: 'UNESCO Historic Sanctuary of Machu Picchu / Cusco', lat: -13.5319, lng: -71.9675 },
            { key: 'cairo_eg', name: 'Cairo', countryCode: 'EG', kind: 'city', designation: 'UNESCO Historic Cairo / Memphis', lat: 30.0444, lng: 31.2357 },
            { key: 'istanbul_tr', name: 'Istanbul', countryCode: 'TR', kind: 'city', designation: 'UNESCO Historic Areas of Istanbul', lat: 41.0082, lng: 28.9784 },
            { key: 'granada_es', name: 'Granada', countryCode: 'ES', kind: 'city', designation: 'UNESCO Alhambra, Generalife and Albayzín', lat: 37.1773, lng: -3.5986 },
            { key: 'marrakesh_ma', name: 'Marrakesh', countryCode: 'MA', kind: 'city', designation: 'UNESCO Medina of Marrakesh', lat: 31.6295, lng: -7.9811 },
            { key: 'dubrovnik_hr', name: 'Dubrovnik', countryCode: 'HR', kind: 'city', designation: 'UNESCO Old City of Dubrovnik', lat: 42.6507, lng: 18.0944 },
            { key: 'angkor_kh', name: 'Siem Reap', countryCode: 'KH', kind: 'city', designation: 'UNESCO Angkor Archaeological Park', lat: 13.3671, lng: 103.8448 },
            { key: 'petra_jo', name: 'Petra', countryCode: 'JO', kind: 'poi', designation: 'UNESCO Petra', lat: 30.3285, lng: 35.4444 },
            { key: 'segovia_es', name: 'Segovia', countryCode: 'ES', kind: 'city', designation: 'UNESCO Old Town of Segovia', lat: 40.9429, lng: -4.1088 },
        ],
    },
    {
        id: 'curated_us_parks',
        title: 'US National Parks Highlights',
        category: 'parks',
        source: 'National Park Service Reference Selection (2026.1)',
        version: ATLAS_COLLECTIONS_VERSION,
        disclaimer: 'Curated starter pack of flagship US National Parks; not an exhaustive 63-park registry.',
        members: [
            { key: 'yosemite_us', name: 'Yosemite Valley', countryCode: 'US', kind: 'poi', designation: 'NPS Designated', lat: 37.7456, lng: -119.5936 },
            { key: 'yellowstone_us', name: 'Yellowstone', countryCode: 'US', kind: 'poi', designation: 'NPS Designated', lat: 44.428, lng: -110.5885 },
            { key: 'grand_canyon_us', name: 'Grand Canyon', countryCode: 'US', kind: 'poi', designation: 'NPS Designated', lat: 36.1069, lng: -112.1129 },
            { key: 'zion_us', name: 'Zion Canyon', countryCode: 'US', kind: 'poi', designation: 'NPS Designated', lat: 37.2982, lng: -113.0263 },
            { key: 'acadia_us', name: 'Bar Harbor', countryCode: 'US', kind: 'city', designation: 'NPS Acadia Gateway', lat: 44.3876, lng: -68.2039 },
            { key: 'glacier_us', name: 'Glacier National Park', countryCode: 'US', kind: 'poi', designation: 'NPS Designated', lat: 48.7596, lng: -113.787 },
            { key: 'joshua_tree_us', name: 'Joshua Tree', countryCode: 'US', kind: 'poi', designation: 'NPS Designated', lat: 33.8734, lng: -115.901 },
            { key: 'olympic_us', name: 'Olympic Peninsula', countryCode: 'US', kind: 'poi', designation: 'NPS Designated', lat: 47.8021, lng: -123.6044 },
        ],
    },
    {
        id: 'curated_natural_landmarks',
        title: 'Iconic Landmarks & Mountains',
        category: 'landmarks',
        source: 'WanderGrid Geographic Curated Set (2026.1)',
        version: ATLAS_COLLECTIONS_VERSION,
        disclaimer: 'Community editorial landmark highlights matched by canonical city/POI identity.',
        members: [
            { key: 'chamonix_fr', name: 'Chamonix', countryCode: 'FR', kind: 'city', designation: 'Mont Blanc Massif', lat: 45.9237, lng: 6.8694 },
            { key: 'zermatt_ch', name: 'Zermatt', countryCode: 'CH', kind: 'city', designation: 'Matterhorn', lat: 46.0207, lng: 7.7491 },
            { key: 'banff_ca', name: 'Banff', countryCode: 'CA', kind: 'city', designation: 'Canadian Rockies', lat: 51.1784, lng: -115.5708 },
            { key: 'queenstown_nz', name: 'Queenstown', countryCode: 'NZ', kind: 'city', designation: 'Southern Alps & Fiordland', lat: -45.0312, lng: 168.6626 },
            { key: 'tromso_no', name: 'Tromsø', countryCode: 'NO', kind: 'city', designation: 'Arctic Fjords', lat: 69.6492, lng: 18.9553 },
            { key: 'mount_fuji_jp', name: 'Fujikawaguchiko', countryCode: 'JP', kind: 'city', designation: 'Mount Fuji', lat: 35.4992, lng: 138.7556 },
            { key: 'santorini_gr', name: 'Santorini', countryCode: 'GR', kind: 'city', designation: 'Aegean Caldera', lat: 36.3932, lng: 25.4615 },
            { key: 'moab_us', name: 'Moab', countryCode: 'US', kind: 'city', designation: 'Red Rock Canyons', lat: 38.5733, lng: -109.5498 },
        ],
    },
];

export const evaluateCuratedCollection = (
    collection: CuratedCollection,
    trackedPlaces: VisitedItem[],
): EvaluatedCollectionProgress<CuratedCollectionMember> => {
    const confirmedPlaces = trackedPlaces.filter(isConfirmedVisitedOrLived);
    const seenMemberKeys = new Set<string>();
    const entries: Array<{ member: CuratedCollectionMember; visited: boolean; matchedItem?: VisitedItem }> = [];

    for (const member of collection.members) {
        if (seenMemberKeys.has(member.key)) continue;
        seenMemberKeys.add(member.key);
        const cc = normalizeCountryCode(member.countryCode);
        const targetNorm = norm(member.name);
        const matchedItem = confirmedPlaces.find(p => {
            if (p.type === 'country') return false;
            const pcc = normalizeCountryCode(p.countryCode || '');
            if (pcc !== cc && cc !== 'XX') return false;
            if (norm(p.name) === targetNorm) return true;
            if (member.lat !== undefined && member.lng !== undefined && isValidCoords(p.lat, p.lng)) {
                const dLat = Math.abs((p.lat || 0) - member.lat);
                const dLng = Math.abs((p.lng || 0) - member.lng);
                if (dLat < 0.15 && dLng < 0.15 && norm(p.name).includes(targetNorm.slice(0, 4))) return true;
            }
            return false;
        });
        entries.push({ member, visited: Boolean(matchedItem), matchedItem });
    }

    const visitedCount = entries.filter(e => e.visited).length;
    const totalEligible = entries.length;
    const percentage = totalEligible > 0 ? Math.min(100, Math.round((visitedCount / totalEligible) * 1000) / 10) : 0;

    return { id: collection.id, title: collection.title, visitedCount, totalEligible, percentage, entries };
};

const matchesCondition = (item: VisitedItem, cond: SmartRuleCondition): boolean => {
    const val = String(cond.value ?? '').trim();
    switch (cond.field) {
        case 'country': {
            const target = normalizeCountryCode(val);
            const itemCountry = normalizeCountryCode(item.type === 'country' ? item.code : (item.countryCode || ''));
            return itemCountry === target;
        }
        case 'status': {
            const st = getResidenceStatuses(item);
            if (val === 'lived') return st.some(s => s.startsWith('lived_'));
            return st.includes(val as any);
        }
        case 'tag':
            return (item.tags || []).some(t => norm(t) === norm(val));
        case 'minRating':
            return Number(item.rating || 0) >= Number(cond.value || 1);
        case 'favorite':
            return Boolean(item.favorite) === Boolean(cond.value);
        case 'year': {
            const yr = val.slice(0, 4);
            if (!yr) return false;
            if ((item.visitDate || '').startsWith(yr)) return true;
            return (item.visitEvents || []).some(e => (e.startDate || '').startsWith(yr) || (e.endDate || '').startsWith(yr));
        }
        case 'continent': {
            const code = normalizeCountryCode(item.type === 'country' ? item.code : (item.countryCode || ''));
            return norm(getRegion(code)) === norm(val);
        }
        default:
            return false;
    }
};

/**
 * Deterministically evaluates a typed Smart Collection rule (`AND`/`OR`) over canonical items.
 * Deduplicates canonical identities (`AT-33`) and excludes transit-only entries from visited totals.
 */
export const evaluateSmartCollection = (
    rule: SmartCollectionRule,
    items: VisitedItem[],
): EvaluatedCollectionProgress<VisitedItem> => {
    const dedup = new Map<string, VisitedItem>();
    for (const item of items) {
        if (item.excluded) continue;
        // Skip transit-only unless the smart rule explicitly filters for `'layover'`
        const explicitTransitRule = rule.conditions.some(c => c.field === 'status' && String(c.value) === 'layover');
        if (!explicitTransitRule && item.type === 'country') {
            const st = getResidenceStatuses(item);
            if (!st.includes('visited') && !st.some(s => s.startsWith('lived_')) && !st.includes('wishlist') && st.includes('layover')) {
                continue;
            }
        }
        const key = itemCanonicalKey(item);
        if (!dedup.has(key)) dedup.set(key, item);
    }

    const matched: VisitedItem[] = [];
    for (const item of dedup.values()) {
        if (rule.conditions.length === 0) continue;
        const hit = rule.logic === 'OR'
            ? rule.conditions.some(c => matchesCondition(item, c))
            : rule.conditions.every(c => matchesCondition(item, c));
        if (hit) matched.push(item);
    }

    const entries = matched.map(m => ({ member: m, visited: isConfirmedVisitedOrLived(m), matchedItem: m }));
    const visitedCount = entries.filter(e => e.visited).length;
    const totalEligible = entries.length;
    const percentage = totalEligible > 0 ? Math.min(100, Math.round((visitedCount / totalEligible) * 1000) / 10) : 0;

    return { id: rule.id, title: rule.name, visitedCount, totalEligible, percentage, entries };
};

export const createDefaultSmartRules = (): SmartCollectionRule[] => [
    {
        id: 'smart_favorites',
        name: 'Top-Rated & Favorite Places',
        description: 'Everything you favorited or rated 4–5 stars',
        logic: 'OR',
        conditions: [
            { id: 'c1', field: 'favorite', value: true },
            { id: 'c2', field: 'minRating', value: 4 },
        ],
    },
    {
        id: 'smart_lived',
        name: 'Places I Have Lived',
        description: 'Historical and current residence countries',
        logic: 'AND',
        conditions: [{ id: 'c3', field: 'status', value: 'lived' }],
    },
    {
        id: 'smart_europe_visited',
        name: 'Visited in Europe',
        description: 'Confirmed visited destinations across Europe',
        logic: 'AND',
        conditions: [
            { id: 'c4', field: 'continent', value: 'Europe' },
            { id: 'c5', field: 'status', value: 'visited' },
        ],
    },
];
