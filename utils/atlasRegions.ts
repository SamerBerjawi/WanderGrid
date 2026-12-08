import { AtlasVisitEvent, VisitedItem } from '../types';
import { normalizeCountryCode } from '../services/countryRegistry';
import { isValidCoords, toFiniteCoord } from './atlasIdentity';

/**
 * Versioned administrative subdivision catalogs & regional rollup engine (`A20-030`..`A20-033`, `AT-21`..`AT-23`).
 *
 * Rules:
 * - Coordinates may only be used on canonical Place/City entries (never GPS tracks / photo EXIF).
 * - Country-level visits NEVER automatically mark all regions visited.
 * - Tracked cities & saved places roll up into parent regions when unambiguously resolved.
 * - Border/overlapping bbox matches surface `ambiguous` candidates for explicit user confirmation.
 */
export const ATLAS_REGIONS_VERSION = '2026.1';

export interface AdminSubdivision {
    code: string;
    name: string;
    kind: 'state' | 'prefecture' | 'region' | 'province' | 'territory' | 'nation' | 'autonomous_community';
    overseas?: boolean;
    /** [minLat, minLng, maxLat, maxLng] conservative bounding box for canonical place fallback. */
    bbox: [number, number, number, number];
    /** Approximate center [lat, lng]. */
    center: [number, number];
    /** Canonical city/island names belonging to this subdivision. */
    cityAliases: string[];
    /** Cartogram tile grid coordinates [row, col] (0-indexed) for visual scratch map layout. */
    tile?: [number, number];
}

export interface CountryRegionCatalog {
    countryCode: string;
    label: string;
    version: string;
    source: string;
    subdivisions: AdminSubdivision[];
}

const US_STATES: AdminSubdivision[] = [
    { code: 'US-AK', name: 'Alaska', kind: 'state', bbox: [51.2, -179.2, 71.4, -129.9], center: [64.2, -152.5], cityAliases: ['anchorage', 'fairbanks', 'juneau'], tile: [0, 0] },
    { code: 'US-ME', name: 'Maine', kind: 'state', bbox: [43.0, -71.1, 47.5, -66.9], center: [45.3, -69.4], cityAliases: ['portland, me', 'bar harbor', 'bangor'], tile: [0, 10] },
    { code: 'US-VT', name: 'Vermont', kind: 'state', bbox: [42.7, -73.4, 45.0, -71.5], center: [44.0, -72.7], cityAliases: ['burlington', 'montpelier'], tile: [1, 9] },
    { code: 'US-NH', name: 'New Hampshire', kind: 'state', bbox: [42.7, -72.6, 45.3, -70.6], center: [43.7, -71.6], cityAliases: ['manchester, nh', 'portsmouth, nh', 'concord, nh'], tile: [1, 10] },
    { code: 'US-WA', name: 'Washington', kind: 'state', bbox: [45.5, -124.8, 49.0, -116.9], center: [47.4, -120.7], cityAliases: ['seattle', 'spokane', 'tacoma', 'olympia'], tile: [2, 0] },
    { code: 'US-ID', name: 'Idaho', kind: 'state', bbox: [42.0, -117.2, 49.0, -111.0], center: [44.1, -114.7], cityAliases: ['boise', 'sun valley'], tile: [2, 1] },
    { code: 'US-MT', name: 'Montana', kind: 'state', bbox: [44.4, -116.1, 49.0, -104.0], center: [46.9, -110.4], cityAliases: ['bozeman', 'missoula', 'billings', 'helena'], tile: [2, 2] },
    { code: 'US-ND', name: 'North Dakota', kind: 'state', bbox: [45.9, -104.1, 49.0, -96.6], center: [47.6, -100.5], cityAliases: ['fargo', 'bismarck'], tile: [2, 3] },
    { code: 'US-MN', name: 'Minnesota', kind: 'state', bbox: [43.5, -97.2, 49.4, -89.5], center: [46.4, -94.6], cityAliases: ['minneapolis', 'saint paul', 'st. paul', 'duluth'], tile: [2, 4] },
    { code: 'US-WI', name: 'Wisconsin', kind: 'state', bbox: [42.5, -92.9, 47.1, -86.8], center: [44.5, -89.8], cityAliases: ['milwaukee', 'madison', 'green bay'], tile: [2, 5] },
    { code: 'US-MI', name: 'Michigan', kind: 'state', bbox: [41.7, -90.4, 48.3, -82.4], center: [44.3, -85.6], cityAliases: ['detroit', 'ann arbor', 'grand rapids'], tile: [2, 6] },
    { code: 'US-NY', name: 'New York', kind: 'state', bbox: [40.5, -79.8, 45.0, -71.8], center: [42.9, -75.5], cityAliases: ['new york', 'new york city', 'nyc', 'manhattan', 'brooklyn', 'queens', 'buffalo', 'albany', 'rochester'], tile: [2, 8] },
    { code: 'US-MA', name: 'Massachusetts', kind: 'state', bbox: [41.2, -73.5, 42.9, -69.9], center: [42.3, -71.8], cityAliases: ['boston', 'cambridge, ma', 'nantucket', 'cape cod', 'worcester'], tile: [2, 9] },
    { code: 'US-RI', name: 'Rhode Island', kind: 'state', bbox: [41.1, -71.9, 42.0, -71.1], center: [41.7, -71.5], cityAliases: ['providence', 'newport'], tile: [2, 10] },
    { code: 'US-OR', name: 'Oregon', kind: 'state', bbox: [42.0, -124.6, 46.3, -116.5], center: [43.8, -120.6], cityAliases: ['portland', 'eugene', 'bend'], tile: [3, 0] },
    { code: 'US-NV', name: 'Nevada', kind: 'state', bbox: [35.0, -120.0, 42.0, -114.0], center: [39.5, -116.9], cityAliases: ['las vegas', 'reno', 'carson city'], tile: [3, 1] },
    { code: 'US-WY', name: 'Wyoming', kind: 'state', bbox: [41.0, -111.1, 45.0, -104.0], center: [43.1, -107.3], cityAliases: ['jackson', 'cheyenne', 'yellowstone'], tile: [3, 2] },
    { code: 'US-SD', name: 'South Dakota', kind: 'state', bbox: [42.5, -104.1, 45.9, -96.4], center: [44.4, -100.2], cityAliases: ['rapid city', 'sioux falls'], tile: [3, 3] },
    { code: 'US-IA', name: 'Iowa', kind: 'state', bbox: [40.4, -96.6, 43.5, -90.1], center: [42.0, -93.2], cityAliases: ['des moines', 'cedar rapids'], tile: [3, 4] },
    { code: 'US-IL', name: 'Illinois', kind: 'state', bbox: [37.0, -91.5, 42.5, -87.5], center: [40.6, -89.4], cityAliases: ['chicago', 'springfield', 'naperville'], tile: [3, 5] },
    { code: 'US-IN', name: 'Indiana', kind: 'state', bbox: [37.8, -88.1, 41.8, -84.8], center: [40.3, -86.1], cityAliases: ['indianapolis', 'fort wayne'], tile: [3, 6] },
    { code: 'US-OH', name: 'Ohio', kind: 'state', bbox: [38.4, -84.8, 42.0, -80.5], center: [40.4, -82.9], cityAliases: ['columbus', 'cleveland', 'cincinnati'], tile: [3, 7] },
    { code: 'US-PA', name: 'Pennsylvania', kind: 'state', bbox: [39.7, -80.5, 42.3, -74.7], center: [41.2, -77.2], cityAliases: ['philadelphia', 'pittsburgh', 'harrisburg'], tile: [3, 8] },
    { code: 'US-NJ', name: 'New Jersey', kind: 'state', bbox: [38.9, -75.6, 41.4, -73.9], center: [40.1, -74.5], cityAliases: ['newark', 'jersey city', 'princeton', 'atlantic city'], tile: [3, 9] },
    { code: 'US-CT', name: 'Connecticut', kind: 'state', bbox: [41.0, -73.7, 42.1, -71.8], center: [41.6, -72.7], cityAliases: ['new haven', 'hartford', 'stamford'], tile: [3, 10] },
    { code: 'US-CA', name: 'California', kind: 'state', bbox: [32.5, -124.5, 42.0, -114.1], center: [36.8, -119.4], cityAliases: ['los angeles', 'san francisco', 'san diego', 'san jose', 'sacramento', 'oakland', 'santa barbara', 'napa', 'palm springs', 'anaheim'], tile: [4, 0] },
    { code: 'US-UT', name: 'Utah', kind: 'state', bbox: [37.0, -114.1, 42.0, -109.0], center: [39.3, -111.1], cityAliases: ['salt lake city', 'park city', 'moab'], tile: [4, 1] },
    { code: 'US-CO', name: 'Colorado', kind: 'state', bbox: [37.0, -109.1, 41.0, -102.0], center: [39.1, -105.6], cityAliases: ['denver', 'boulder', 'aspen', 'colorado springs'], tile: [4, 2] },
    { code: 'US-NE', name: 'Nebraska', kind: 'state', bbox: [40.0, -104.1, 43.0, -95.3], center: [41.5, -99.9], cityAliases: ['omaha', 'lincoln'], tile: [4, 3] },
    { code: 'US-MO', name: 'Missouri', kind: 'state', bbox: [36.0, -95.8, 40.6, -89.1], center: [38.5, -92.5], cityAliases: ['st. louis', 'saint louis', 'kansas city'], tile: [4, 4] },
    { code: 'US-KY', name: 'Kentucky', kind: 'state', bbox: [36.5, -89.6, 39.1, -82.0], center: [37.8, -84.3], cityAliases: ['louisville', 'lexington'], tile: [4, 5] },
    { code: 'US-WV', name: 'West Virginia', kind: 'state', bbox: [37.2, -82.6, 40.6, -77.7], center: [38.6, -80.5], cityAliases: ['charleston, wv', 'morgantown'], tile: [4, 6] },
    { code: 'US-VA', name: 'Virginia', kind: 'state', bbox: [36.5, -83.7, 39.5, -75.2], center: [37.5, -78.7], cityAliases: ['richmond', 'virginia beach', 'alexandria', 'arlington', 'charlottesville'], tile: [4, 7] },
    { code: 'US-MD', name: 'Maryland', kind: 'state', bbox: [37.9, -79.5, 39.7, -75.0], center: [39.0, -76.6], cityAliases: ['baltimore', 'annapolis', 'bethesda'], tile: [4, 8] },
    { code: 'US-DE', name: 'Delaware', kind: 'state', bbox: [38.4, -75.8, 39.8, -75.0], center: [39.0, -75.5], cityAliases: ['wilmington', 'rehoboth beach'], tile: [4, 9] },
    { code: 'US-DC', name: 'District of Columbia', kind: 'territory', bbox: [38.79, -77.12, 38.995, -76.91], center: [38.9, -77.04], cityAliases: ['washington', 'washington, d.c.', 'washington dc', 'dc'], tile: [4, 10] },
    { code: 'US-AZ', name: 'Arizona', kind: 'state', bbox: [31.3, -114.8, 37.0, -109.0], center: [34.0, -111.1], cityAliases: ['phoenix', 'scottsdale', 'tucson', 'sedona', 'flagstaff'], tile: [5, 1] },
    { code: 'US-NM', name: 'New Mexico', kind: 'state', bbox: [31.3, -109.1, 37.0, -103.0], center: [34.5, -105.9], cityAliases: ['santa fe', 'albuquerque', 'taos'], tile: [5, 2] },
    { code: 'US-KS', name: 'Kansas', kind: 'state', bbox: [37.0, -102.1, 40.0, -94.6], center: [38.5, -98.5], cityAliases: ['wichita', 'topeka'], tile: [5, 3] },
    { code: 'US-AR', name: 'Arkansas', kind: 'state', bbox: [33.0, -94.6, 36.5, -89.6], center: [35.2, -91.8], cityAliases: ['little rock', 'bentonville'], tile: [5, 4] },
    { code: 'US-TN', name: 'Tennessee', kind: 'state', bbox: [35.0, -90.3, 36.7, -81.6], center: [35.8, -86.6], cityAliases: ['nashville', 'memphis', 'knoxville', 'chattanooga'], tile: [5, 5] },
    { code: 'US-NC', name: 'North Carolina', kind: 'state', bbox: [33.8, -84.3, 36.6, -75.4], center: [35.8, -79.0], cityAliases: ['charlotte', 'raleigh', 'durham', 'asheville'], tile: [5, 6] },
    { code: 'US-SC', name: 'South Carolina', kind: 'state', bbox: [32.0, -83.4, 35.2, -78.5], center: [33.8, -81.2], cityAliases: ['charleston', 'hilton head', 'columbia, sc'], tile: [5, 7] },
    { code: 'US-OK', name: 'Oklahoma', kind: 'state', bbox: [33.6, -103.0, 37.0, -94.4], center: [35.5, -97.5], cityAliases: ['oklahoma city', 'tulsa'], tile: [6, 3] },
    { code: 'US-LA', name: 'Louisiana', kind: 'state', bbox: [28.9, -94.0, 33.0, -88.8], center: [30.9, -91.9], cityAliases: ['new orleans', 'baton rouge'], tile: [6, 4] },
    { code: 'US-MS', name: 'Mississippi', kind: 'state', bbox: [30.2, -91.7, 35.0, -88.1], center: [32.4, -89.4], cityAliases: ['jackson, ms', 'biloxi'], tile: [6, 5] },
    { code: 'US-AL', name: 'Alabama', kind: 'state', bbox: [30.2, -88.5, 35.0, -84.9], center: [32.3, -86.9], cityAliases: ['birmingham', 'huntsville', 'mobile'], tile: [6, 6] },
    { code: 'US-GA', name: 'Georgia', kind: 'state', bbox: [30.4, -85.6, 35.0, -80.8], center: [32.2, -82.9], cityAliases: ['atlanta', 'savannah', 'athens, ga'], tile: [6, 7] },
    { code: 'US-HI', name: 'Hawaii', kind: 'state', bbox: [18.9, -160.3, 22.3, -154.8], center: [20.8, -156.3], cityAliases: ['honolulu', 'maui', 'kahului', 'kona', 'kauai', 'oahu'], tile: [7, 0] },
    { code: 'US-TX', name: 'Texas', kind: 'state', bbox: [25.8, -106.7, 36.5, -93.5], center: [31.5, -99.3], cityAliases: ['austin', 'dallas', 'houston', 'san antonio', 'fort worth', 'el paso'], tile: [7, 3] },
    { code: 'US-FL', name: 'Florida', kind: 'state', bbox: [24.4, -87.6, 31.0, -80.0], center: [27.8, -81.7], cityAliases: ['miami', 'orlando', 'tampa', 'key west', 'jacksonville', 'fort lauderdale'], tile: [7, 8] },
];

const JP_PREFECTURES: AdminSubdivision[] = [
    { code: 'JP-01', name: 'Hokkaido', kind: 'prefecture', bbox: [41.3, 139.3, 45.6, 145.9], center: [43.2, 142.8], cityAliases: ['sapporo', 'hakodate', 'niseko', 'asahikawa', 'otaru', 'furano'], tile: [0, 8] },
    { code: 'JP-02', name: 'Aomori', kind: 'prefecture', bbox: [40.2, 139.5, 41.6, 141.7], center: [40.8, 140.7], cityAliases: ['aomori', 'hirosaki'], tile: [1, 8] },
    { code: 'JP-03', name: 'Iwate', kind: 'prefecture', bbox: [38.7, 140.6, 40.5, 142.1], center: [39.7, 141.1], cityAliases: ['morioka'], tile: [2, 8] },
    { code: 'JP-05', name: 'Akita', kind: 'prefecture', bbox: [38.9, 139.7, 40.5, 141.0], center: [39.7, 140.1], cityAliases: ['akita'], tile: [2, 7] },
    { code: 'JP-04', name: 'Miyagi', kind: 'prefecture', bbox: [37.8, 140.3, 39.0, 141.7], center: [38.3, 140.9], cityAliases: ['sendai', 'matsushima'], tile: [3, 8] },
    { code: 'JP-06', name: 'Yamagata', kind: 'prefecture', bbox: [37.7, 139.5, 39.2, 140.7], center: [38.2, 140.3], cityAliases: ['yamagata', 'zao'], tile: [3, 7] },
    { code: 'JP-07', name: 'Fukushima', kind: 'prefecture', bbox: [36.8, 139.2, 38.0, 141.0], center: [37.4, 140.2], cityAliases: ['fukushima', 'aizuwakamatsu'], tile: [4, 8] },
    { code: 'JP-15', name: 'Niigata', kind: 'prefecture', bbox: [36.7, 137.6, 38.6, 140.0], center: [37.6, 139.0], cityAliases: ['niigata', 'echigo-yuzawa'], tile: [4, 7] },
    { code: 'JP-08', name: 'Ibaraki', kind: 'prefecture', bbox: [35.7, 139.7, 36.9, 140.9], center: [36.3, 140.4], cityAliases: ['mito', 'tsukuba'], tile: [5, 8] },
    { code: 'JP-09', name: 'Tochigi', kind: 'prefecture', bbox: [36.2, 139.3, 37.2, 140.3], center: [36.6, 139.9], cityAliases: ['nikko', 'utsunomiya'], tile: [5, 7] },
    { code: 'JP-10', name: 'Gunma', kind: 'prefecture', bbox: [36.0, 138.4, 37.1, 139.7], center: [36.5, 139.0], cityAliases: ['kusatsu', 'takasaki'], tile: [5, 6] },
    { code: 'JP-20', name: 'Nagano', kind: 'prefecture', bbox: [35.2, 137.3, 37.0, 138.8], center: [36.2, 138.0], cityAliases: ['nagano', 'matsumoto', 'hakuba', 'karuizawa'], tile: [5, 5] },
    { code: 'JP-16', name: 'Toyama', kind: 'prefecture', bbox: [36.3, 136.8, 37.0, 137.8], center: [36.7, 137.2], cityAliases: ['toyama', 'tateyama'], tile: [4, 6] },
    { code: 'JP-17', name: 'Ishikawa', kind: 'prefecture', bbox: [36.1, 136.2, 37.6, 137.4], center: [36.6, 136.6], cityAliases: ['kanazawa'], tile: [4, 5] },
    { code: 'JP-12', name: 'Chiba', kind: 'prefecture', bbox: [34.9, 139.7, 36.1, 140.9], center: [35.6, 140.2], cityAliases: ['narita', 'chiba', 'urayasu'], tile: [6, 8] },
    { code: 'JP-11', name: 'Saitama', kind: 'prefecture', bbox: [35.75, 138.7, 36.3, 139.9], center: [35.9, 139.5], cityAliases: ['saitama', 'kawagoe'], tile: [6, 7] },
    { code: 'JP-13', name: 'Tokyo', kind: 'prefecture', bbox: [35.5, 138.9, 35.9, 139.95], center: [35.68, 139.77], cityAliases: ['tokyo', 'shinjuku', 'shibuya', 'asakusa', 'ginza', 'haneda'], tile: [7, 7] },
    { code: 'JP-14', name: 'Kanagawa', kind: 'prefecture', bbox: [35.1, 138.9, 35.65, 139.8], center: [35.4, 139.5], cityAliases: ['yokohama', 'kamakura', 'hakone'], tile: [8, 7] },
    { code: 'JP-19', name: 'Yamanashi', kind: 'prefecture', bbox: [35.2, 138.2, 35.95, 139.15], center: [35.6, 138.6], cityAliases: ['kofu', 'fujikawaguchiko', 'mount fuji'], tile: [6, 6] },
    { code: 'JP-22', name: 'Shizuoka', kind: 'prefecture', bbox: [34.6, 137.4, 35.65, 139.2], center: [35.0, 138.4], cityAliases: ['shizuoka', 'atami', 'izu', 'hamamatsu'], tile: [7, 6] },
    { code: 'JP-21', name: 'Gifu', kind: 'prefecture', bbox: [35.1, 136.3, 36.5, 137.7], center: [35.8, 137.0], cityAliases: ['takayama', 'shirakawa-go', 'gifu'], tile: [6, 5] },
    { code: 'JP-23', name: 'Aichi', kind: 'prefecture', bbox: [34.6, 136.65, 35.4, 137.85], center: [35.1, 137.0], cityAliases: ['nagoya', 'inuyama'], tile: [7, 5] },
    { code: 'JP-18', name: 'Fukui', kind: 'prefecture', bbox: [35.4, 135.4, 36.3, 136.8], center: [35.9, 136.2], cityAliases: ['fukui'], tile: [5, 4] },
    { code: 'JP-25', name: 'Shiga', kind: 'prefecture', bbox: [34.8, 135.75, 35.7, 136.5], center: [35.2, 136.1], cityAliases: ['otsu', 'hikone'], tile: [6, 4] },
    { code: 'JP-24', name: 'Mie', kind: 'prefecture', bbox: [33.7, 135.85, 35.25, 136.95], center: [34.5, 136.4], cityAliases: ['ise', 'tsu'], tile: [7, 4] },
    { code: 'JP-26', name: 'Kyoto', kind: 'prefecture', bbox: [34.7, 134.85, 35.8, 136.05], center: [35.01, 135.76], cityAliases: ['kyoto', 'uji', 'arashiyama'], tile: [5, 3] },
    { code: 'JP-27', name: 'Osaka', kind: 'prefecture', bbox: [34.25, 135.1, 35.05, 135.75], center: [34.69, 135.5], cityAliases: ['osaka', 'kansai', 'namba'], tile: [6, 3] },
    { code: 'JP-29', name: 'Nara', kind: 'prefecture', bbox: [33.85, 135.55, 34.78, 136.2], center: [34.4, 135.85], cityAliases: ['nara', 'yoshino'], tile: [7, 3] },
    { code: 'JP-30', name: 'Wakayama', kind: 'prefecture', bbox: [33.4, 135.05, 34.4, 136.0], center: [33.9, 135.5], cityAliases: ['wakayama', 'koyasan', 'shirahama'], tile: [8, 3] },
    { code: 'JP-28', name: 'Hyogo', kind: 'prefecture', bbox: [34.2, 134.25, 35.7, 135.45], center: [35.0, 134.8], cityAliases: ['kobe', 'himeji', 'kinosaki'], tile: [6, 2] },
    { code: 'JP-31', name: 'Tottori', kind: 'prefecture', bbox: [35.05, 133.15, 35.65, 134.55], center: [35.4, 133.8], cityAliases: ['tottori'], tile: [5, 2] },
    { code: 'JP-33', name: 'Okayama', kind: 'prefecture', bbox: [34.4, 133.25, 35.35, 134.4], center: [34.9, 133.8], cityAliases: ['okayama', 'kurashiki', 'naoshima'], tile: [7, 2] },
    { code: 'JP-32', name: 'Shimane', kind: 'prefecture', bbox: [34.3, 131.65, 35.6, 133.4], center: [35.0, 132.5], cityAliases: ['matsue', 'izumo'], tile: [5, 1] },
    { code: 'JP-34', name: 'Hiroshima', kind: 'prefecture', bbox: [34.05, 132.0, 35.1, 133.45], center: [34.4, 132.45], cityAliases: ['hiroshima', 'miyajima', 'onomichi'], tile: [6, 1] },
    { code: 'JP-35', name: 'Yamaguchi', kind: 'prefecture', bbox: [33.7, 130.8, 34.8, 132.4], center: [34.2, 131.5], cityAliases: ['shimonoseki', 'yamaguchi'], tile: [6, 0] },
    { code: 'JP-36', name: 'Tokushima', kind: 'prefecture', bbox: [33.55, 133.65, 34.25, 134.8], center: [33.9, 134.2], cityAliases: ['tokushima', 'naruto'], tile: [8, 2] },
    { code: 'JP-37', name: 'Kagawa', kind: 'prefecture', bbox: [34.0, 133.55, 34.6, 134.45], center: [34.25, 134.0], cityAliases: ['takamatsu', 'shodoshima'], tile: [7, 1] },
    { code: 'JP-38', name: 'Ehime', kind: 'prefecture', bbox: [32.9, 132.0, 34.3, 133.7], center: [33.7, 132.8], cityAliases: ['matsuyama', 'dogo onsen'], tile: [8, 1] },
    { code: 'JP-39', name: 'Kochi', kind: 'prefecture', bbox: [32.7, 132.45, 33.9, 134.3], center: [33.5, 133.4], cityAliases: ['kochi'], tile: [9, 1] },
    { code: 'JP-40', name: 'Fukuoka', kind: 'prefecture', bbox: [33.0, 130.0, 34.0, 131.2], center: [33.6, 130.4], cityAliases: ['fukuoka', 'hakata', 'kitakyushu'], tile: [7, 0] },
    { code: 'JP-41', name: 'Saga', kind: 'prefecture', bbox: [33.0, 129.7, 33.65, 130.55], center: [33.3, 130.1], cityAliases: ['saga', 'arita'], tile: [8, 0] },
    { code: 'JP-42', name: 'Nagasaki', kind: 'prefecture', bbox: [32.55, 128.6, 34.7, 130.4], center: [32.75, 129.87], cityAliases: ['nagasaki', 'sasebo'], tile: [9, 0] },
    { code: 'JP-43', name: 'Kumamoto', kind: 'prefecture', bbox: [32.1, 129.9, 33.2, 131.3], center: [32.7, 130.7], cityAliases: ['kumamoto', 'aso'], tile: [8, 0] },
    { code: 'JP-44', name: 'Oita', kind: 'prefecture', bbox: [32.7, 130.8, 33.75, 132.1], center: [33.2, 131.4], cityAliases: ['beppu', 'yufuin', 'oita'], tile: [7, 0] },
    { code: 'JP-45', name: 'Miyazaki', kind: 'prefecture', bbox: [31.35, 130.7, 32.85, 131.9], center: [32.0, 131.3], cityAliases: ['miyazaki', 'takachiho'], tile: [9, 0] },
    { code: 'JP-46', name: 'Kagoshima', kind: 'prefecture', bbox: [27.0, 128.4, 32.3, 131.2], center: [31.5, 130.5], cityAliases: ['kagoshima', 'yakushima'], tile: [10, 0] },
    { code: 'JP-47', name: 'Okinawa', kind: 'prefecture', bbox: [24.0, 122.9, 27.1, 131.4], center: [26.2, 127.7], cityAliases: ['naha', 'okinawa', 'ishigaki', 'miyakojima'], tile: [11, 0] },
];

const GB_NATIONS: AdminSubdivision[] = [
    { code: 'GB-ENG', name: 'England', kind: 'nation', bbox: [49.9, -5.75, 55.82, 1.8], center: [52.35, -1.17], cityAliases: ['london', 'manchester', 'liverpool', 'birmingham', 'oxford', 'cambridge', 'bath', 'york', 'bristol', 'brighton'], tile: [1, 1] },
    { code: 'GB-SCT', name: 'Scotland', kind: 'nation', bbox: [54.63, -8.65, 60.86, -0.7], center: [56.49, -4.2], cityAliases: ['edinburgh', 'glasgow', 'aberdeen', 'inverness', 'st andrews', 'skye'], tile: [0, 1] },
    { code: 'GB-WLS', name: 'Wales', kind: 'nation', bbox: [51.37, -5.36, 53.44, -2.65], center: [52.13, -3.78], cityAliases: ['cardiff', 'swansea', 'snowdonia', 'newport, wales'], tile: [1, 0] },
    { code: 'GB-NIR', name: 'Northern Ireland', kind: 'nation', bbox: [54.02, -8.18, 55.31, -5.43], center: [54.78, -6.49], cityAliases: ['belfast', 'derry', 'londonderry', 'portrush'], tile: [0, 0] },
];

const FR_REGIONS: AdminSubdivision[] = [
    { code: 'FR-IDF', name: 'Île-de-France', kind: 'region', bbox: [48.12, 1.44, 49.25, 3.56], center: [48.85, 2.35], cityAliases: ['paris', 'versailles', 'fontainebleau'], tile: [1, 2] },
    { code: 'FR-HDF', name: 'Hauts-de-France', kind: 'region', bbox: [48.83, 1.38, 51.09, 4.26], center: [50.1, 2.8], cityAliases: ['lille', 'amiens', 'calais'], tile: [0, 2] },
    { code: 'FR-NOR', name: 'Normandie', kind: 'region', bbox: [48.18, -1.95, 50.07, 1.8], center: [49.1, 0.1], cityAliases: ['rouen', 'caen', 'le havre', 'deauville', 'etretat'], tile: [0, 1] },
    { code: 'FR-BRE', name: 'Bretagne', kind: 'region', bbox: [47.27, -5.15, 48.9, -1.01], center: [48.2, -2.9], cityAliases: ['rennes', 'brest', 'saint-malo', 'quimper'], tile: [1, 0] },
    { code: 'FR-GES', name: 'Grand Est', kind: 'region', bbox: [47.42, 3.38, 50.17, 8.24], center: [48.7, 5.9], cityAliases: ['strasbourg', 'colmar', 'reims', 'metz', 'nancy'], tile: [0, 3] },
    { code: 'FR-PDL', name: 'Pays de la Loire', kind: 'region', bbox: [46.26, -2.56, 48.57, 0.92], center: [47.47, -0.55], cityAliases: ['nantes', 'angers', 'le mans'], tile: [2, 0] },
    { code: 'FR-CVL', name: 'Centre-Val de Loire', kind: 'region', bbox: [46.34, 0.05, 48.94, 3.13], center: [47.5, 1.7], cityAliases: ['tours', 'orleans', 'chartres', 'blois'], tile: [2, 1] },
    { code: 'FR-BFC', name: 'Bourgogne-Franche-Comté', kind: 'region', bbox: [46.15, 2.84, 48.4, 7.15], center: [47.2, 4.9], cityAliases: ['dijon', 'besancon', 'beaune'], tile: [1, 3] },
    { code: 'FR-NAQ', name: 'Nouvelle-Aquitaine', kind: 'region', bbox: [42.77, -1.8, 47.18, 2.62], center: [45.2, 0.3], cityAliases: ['bordeaux', 'biarritz', 'la rochelle', 'poitiers', 'sarlat'], tile: [3, 0] },
    { code: 'FR-ARA', name: 'Auvergne-Rhône-Alpes', kind: 'region', bbox: [44.11, 2.06, 46.8, 7.19], center: [45.5, 4.9], cityAliases: ['lyon', 'chamonix', 'annecy', 'grenoble', 'clermont-ferrand'], tile: [2, 3] },
    { code: 'FR-OCC', name: 'Occitanie', kind: 'region', bbox: [42.33, -0.33, 45.05, 4.85], center: [43.7, 2.1], cityAliases: ['toulouse', 'montpellier', 'carcassonne', 'nimes'], tile: [3, 1] },
    { code: 'FR-PAC', name: "Provence-Alpes-Côte d'Azur", kind: 'region', bbox: [42.98, 4.23, 45.13, 7.72], center: [43.9, 6.0], cityAliases: ['marseille', 'nice', 'cannes', 'aix-en-provence', 'avignon', 'antibes'], tile: [3, 3] },
    { code: 'FR-COR', name: 'Corse', kind: 'region', bbox: [41.33, 8.53, 43.03, 9.56], center: [42.04, 9.01], cityAliases: ['ajaccio', 'bastia', 'bonifacio'], tile: [4, 3] },
    { code: 'FR-971', name: 'Guadeloupe', kind: 'region', overseas: true, bbox: [15.83, -61.81, 16.52, -61.0], center: [16.26, -61.55], cityAliases: ['pointe-a-pitre', 'guadeloupe'], tile: [4, 0] },
    { code: 'FR-972', name: 'Martinique', kind: 'region', overseas: true, bbox: [14.38, -61.23, 14.88, -60.8], center: [14.64, -61.02], cityAliases: ['fort-de-france', 'martinique'], tile: [4, 1] },
    { code: 'FR-973', name: 'Guyane', kind: 'region', overseas: true, bbox: [2.1, -54.6, 5.75, -51.6], center: [3.93, -53.12], cityAliases: ['cayenne', 'kourou'], tile: [4, 2] },
    { code: 'FR-974', name: 'La Réunion', kind: 'region', overseas: true, bbox: [-21.39, 55.21, -20.87, 55.84], center: [-21.11, 55.53], cityAliases: ['saint-denis, reunion', 'reunion'], tile: [5, 0] },
    { code: 'FR-976', name: 'Mayotte', kind: 'region', overseas: true, bbox: [-13.02, 45.01, -12.63, 45.31], center: [-12.82, 45.16], cityAliases: ['mamoudzou', 'mayotte'], tile: [5, 1] },
];

const IT_REGIONS: AdminSubdivision[] = [
    { code: 'IT-21', name: 'Piemonte', kind: 'region', bbox: [44.06, 6.62, 46.46, 9.21], center: [45.07, 7.68], cityAliases: ['turin', 'torino', 'alba'], tile: [0, 0] },
    { code: 'IT-23', name: "Valle d'Aosta", kind: 'region', bbox: [45.46, 6.8, 45.99, 7.95], center: [45.73, 7.32], cityAliases: ['aosta', 'courmayeur'], tile: [0, 1] },
    { code: 'IT-25', name: 'Lombardia', kind: 'region', bbox: [44.67, 8.49, 46.63, 11.43], center: [45.47, 9.19], cityAliases: ['milan', 'milano', 'como', 'bergamo', 'brescia', 'bellagio'], tile: [0, 2] },
    { code: 'IT-32', name: 'Trentino-Alto Adige', kind: 'region', bbox: [45.67, 10.38, 47.09, 12.48], center: [46.49, 11.35], cityAliases: ['bolzano', 'trento', 'ortisei', 'dolomites'], tile: [0, 3] },
    { code: 'IT-34', name: 'Veneto', kind: 'region', bbox: [44.79, 10.62, 46.68, 13.1], center: [45.44, 12.32], cityAliases: ['venice', 'venezia', 'verona', 'padua', 'cortina'], tile: [1, 3] },
    { code: 'IT-36', name: 'Friuli-Venezia Giulia', kind: 'region', bbox: [45.57, 12.32, 46.65, 13.92], center: [45.65, 13.77], cityAliases: ['trieste', 'udine'], tile: [1, 4] },
    { code: 'IT-42', name: 'Liguria', kind: 'region', bbox: [43.77, 7.49, 44.68, 10.07], center: [44.41, 8.93], cityAliases: ['genoa', 'genova', 'portofino', 'cinque terre', 'sanremo'], tile: [1, 0] },
    { code: 'IT-45', name: 'Emilia-Romagna', kind: 'region', bbox: [43.73, 9.2, 45.14, 12.76], center: [44.49, 11.34], cityAliases: ['bologna', 'parma', 'modena', 'rimini', 'ravenna'], tile: [1, 2] },
    { code: 'IT-52', name: 'Toscana', kind: 'region', bbox: [42.24, 9.68, 44.47, 12.37], center: [43.77, 11.25], cityAliases: ['florence', 'firenze', 'siena', 'pisa', 'lucca', 'montepulciano'], tile: [2, 1] },
    { code: 'IT-55', name: 'Umbria', kind: 'region', bbox: [42.36, 11.89, 43.62, 13.26], center: [43.11, 12.39], cityAliases: ['perugia', 'assisi', 'orvieto'], tile: [2, 2] },
    { code: 'IT-57', name: 'Marche', kind: 'region', bbox: [42.69, 12.21, 43.98, 13.92], center: [43.62, 13.52], cityAliases: ['ancona', 'urbino'], tile: [2, 3] },
    { code: 'IT-62', name: 'Lazio', kind: 'region', bbox: [40.78, 11.45, 42.84, 14.03], center: [41.9, 12.5], cityAliases: ['rome', 'roma', 'fiumicino', 'tivoli'], tile: [3, 1] },
    { code: 'IT-65', name: 'Abruzzo', kind: 'region', bbox: [41.68, 13.02, 42.9, 14.78], center: [42.35, 13.4], cityAliases: ['pescara', "l'aquila"], tile: [3, 2] },
    { code: 'IT-67', name: 'Molise', kind: 'region', bbox: [41.36, 13.94, 42.08, 15.17], center: [41.56, 14.66], cityAliases: ['campobasso'], tile: [3, 3] },
    { code: 'IT-72', name: 'Campania', kind: 'region', bbox: [39.99, 13.76, 41.51, 15.81], center: [40.85, 14.27], cityAliases: ['naples', 'napoli', 'amalfi', 'positano', 'sorrento', 'capri', 'pompeii'], tile: [4, 2] },
    { code: 'IT-75', name: 'Puglia', kind: 'region', bbox: [39.79, 14.94, 42.22, 18.52], center: [41.12, 16.87], cityAliases: ['bari', 'lecce', 'alberobello', 'ostuni', 'polignano a mare'], tile: [4, 4] },
    { code: 'IT-77', name: 'Basilicata', kind: 'region', bbox: [39.89, 15.34, 41.14, 16.87], center: [40.66, 16.6], cityAliases: ['matera', 'potenza'], tile: [4, 3] },
    { code: 'IT-78', name: 'Calabria', kind: 'region', bbox: [37.92, 15.63, 40.14, 17.21], center: [38.91, 16.59], cityAliases: ['tropea', 'reggio calabria'], tile: [5, 3] },
    { code: 'IT-82', name: 'Sicilia', kind: 'region', bbox: [35.49, 11.93, 38.82, 15.66], center: [37.6, 14.01], cityAliases: ['palermo', 'catania', 'taormina', 'syracuse', 'ortigia'], tile: [6, 2] },
    { code: 'IT-88', name: 'Sardegna', kind: 'region', bbox: [38.86, 8.13, 41.31, 9.85], center: [40.12, 9.01], cityAliases: ['cagliari', 'olbia', 'alghero', 'costa smeralda'], tile: [4, 0] },
];

const ES_REGIONS: AdminSubdivision[] = [
    { code: 'ES-GA', name: 'Galicia', kind: 'autonomous_community', bbox: [41.8, -9.3, 43.79, -6.73], center: [42.88, -8.54], cityAliases: ['santiago de compostela', 'vigo', 'a coruna'], tile: [0, 0] },
    { code: 'ES-AS', name: 'Asturias', kind: 'autonomous_community', bbox: [42.88, -7.18, 43.67, -4.51], center: [43.36, -5.85], cityAliases: ['oviedo', 'gijon'], tile: [0, 1] },
    { code: 'ES-CB', name: 'Cantabria', kind: 'autonomous_community', bbox: [42.76, -4.85, 43.51, -3.15], center: [43.46, -3.81], cityAliases: ['santander'], tile: [0, 2] },
    { code: 'ES-PV', name: 'País Vasco', kind: 'autonomous_community', bbox: [42.47, -3.45, 43.46, -1.73], center: [43.26, -2.93], cityAliases: ['bilbao', 'san sebastian', 'donostia', 'vitoria-gasteiz'], tile: [0, 3] },
    { code: 'ES-NC', name: 'Navarra', kind: 'autonomous_community', bbox: [41.91, -2.5, 43.31, -0.72], center: [42.81, -1.64], cityAliases: ['pamplona'], tile: [1, 3] },
    { code: 'ES-RI', name: 'La Rioja', kind: 'autonomous_community', bbox: [41.92, -3.13, 42.64, -1.68], center: [42.46, -2.44], cityAliases: ['logrono', 'haro'], tile: [1, 2] },
    { code: 'ES-AR', name: 'Aragón', kind: 'autonomous_community', bbox: [39.85, -2.17, 42.92, 0.77], center: [41.65, -0.89], cityAliases: ['zaragoza', 'huesca'], tile: [1, 4] },
    { code: 'ES-CT', name: 'Cataluña', kind: 'autonomous_community', bbox: [40.52, 0.16, 42.86, 3.33], center: [41.39, 2.17], cityAliases: ['barcelona', 'girona', 'tarragona', 'sitges'], tile: [1, 5] },
    { code: 'ES-CL', name: 'Castilla y León', kind: 'autonomous_community', bbox: [40.08, -7.08, 43.24, -1.77], center: [41.65, -4.72], cityAliases: ['segovia', 'salamanca', 'valladolid', 'leon', 'burgos'], tile: [1, 1] },
    { code: 'ES-MD', name: 'Madrid', kind: 'autonomous_community', bbox: [39.88, -4.58, 41.16, -3.05], center: [40.42, -3.7], cityAliases: ['madrid'], tile: [2, 2] },
    { code: 'ES-EX', name: 'Extremadura', kind: 'autonomous_community', bbox: [37.94, -7.55, 40.48, -4.65], center: [39.48, -6.37], cityAliases: ['caceres', 'merida'], tile: [2, 1] },
    { code: 'ES-CM', name: 'Castilla-La Mancha', kind: 'autonomous_community', bbox: [38.02, -5.41, 41.33, -0.92], center: [39.86, -4.02], cityAliases: ['toledo', 'cuenca'], tile: [2, 3] },
    { code: 'ES-VC', name: 'Comunitat Valenciana', kind: 'autonomous_community', bbox: [37.84, -1.53, 40.79, 0.69], center: [39.47, -0.38], cityAliases: ['valencia', 'alicante', 'benidorm'], tile: [2, 4] },
    { code: 'ES-IB', name: 'Illes Balears', kind: 'autonomous_community', bbox: [38.64, 1.19, 40.1, 4.33], center: [39.69, 3.01], cityAliases: ['palma', 'palma de mallorca', 'mallorca', 'ibiza', 'menorca'], tile: [2, 5] },
    { code: 'ES-MC', name: 'Región de Murcia', kind: 'autonomous_community', bbox: [37.37, -2.35, 38.76, -0.65], center: [37.99, -1.13], cityAliases: ['murcia', 'cartagena'], tile: [3, 3] },
    { code: 'ES-AN', name: 'Andalucía', kind: 'autonomous_community', bbox: [36.0, -7.52, 38.73, -1.63], center: [37.39, -5.98], cityAliases: ['seville', 'sevilla', 'malaga', 'granada', 'cordoba', 'marbella', 'cadiz', 'ronda'], tile: [3, 2] },
    { code: 'ES-CN', name: 'Canarias', kind: 'autonomous_community', overseas: true, bbox: [27.63, -18.17, 29.42, -13.33], center: [28.29, -16.63], cityAliases: ['tenerife', 'gran canaria', 'las palmas', 'lanzarote', 'fuerteventura'], tile: [4, 0] },
    { code: 'ES-CE', name: 'Ceuta', kind: 'territory', overseas: true, bbox: [35.87, -5.36, 35.91, -5.28], center: [35.89, -5.32], cityAliases: ['ceuta'], tile: [4, 2] },
    { code: 'ES-ML', name: 'Melilla', kind: 'territory', overseas: true, bbox: [35.27, -2.97, 35.32, -2.92], center: [35.29, -2.94], cityAliases: ['melilla'], tile: [4, 3] },
];

const DE_STATES: AdminSubdivision[] = [
    { code: 'DE-SH', name: 'Schleswig-Holstein', kind: 'state', bbox: [53.36, 8.2, 55.06, 11.32], center: [54.32, 10.13], cityAliases: ['kiel', 'lubeck', 'sylt'], tile: [0, 1] },
    { code: 'DE-MV', name: 'Mecklenburg-Vorpommern', kind: 'state', bbox: [53.11, 10.59, 54.68, 14.41], center: [53.63, 11.41], cityAliases: ['rostock', 'schwerin', 'rugen'], tile: [0, 3] },
    { code: 'DE-HH', name: 'Hamburg', kind: 'state', bbox: [53.39, 9.73, 53.74, 10.33], center: [53.55, 10.0], cityAliases: ['hamburg'], tile: [1, 1] },
    { code: 'DE-HB', name: 'Bremen', kind: 'state', bbox: [53.01, 8.48, 53.61, 8.99], center: [53.08, 8.8], cityAliases: ['bremen'], tile: [1, 0] },
    { code: 'DE-NI', name: 'Niedersachsen', kind: 'state', bbox: [51.3, 6.65, 53.89, 11.6], center: [52.37, 9.73], cityAliases: ['hannover', 'hanover', 'gottingen'], tile: [1, 2] },
    { code: 'DE-BB', name: 'Brandenburg', kind: 'state', bbox: [51.36, 11.27, 53.56, 14.77], center: [52.4, 13.06], cityAliases: ['potsdam', 'cottbus'], tile: [1, 3] },
    { code: 'DE-BE', name: 'Berlin', kind: 'state', bbox: [52.33, 13.09, 52.68, 13.76], center: [52.52, 13.4], cityAliases: ['berlin'], tile: [1, 4] },
    { code: 'DE-NW', name: 'Nordrhein-Westfalen', kind: 'state', bbox: [50.32, 5.87, 52.53, 9.46], center: [51.23, 6.78], cityAliases: ['cologne', 'koln', 'dusseldorf', 'dortmund', 'bonn', 'munster'], tile: [2, 0] },
    { code: 'DE-HE', name: 'Hessen', kind: 'state', bbox: [49.39, 7.77, 51.66, 10.24], center: [50.11, 8.68], cityAliases: ['frankfurt', 'frankfurt am main', 'wiesbaden', 'kassel'], tile: [2, 1] },
    { code: 'DE-ST', name: 'Sachsen-Anhalt', kind: 'state', bbox: [50.94, 10.56, 53.04, 13.19], center: [52.12, 11.63], cityAliases: ['magdeburg', 'halle'], tile: [2, 2] },
    { code: 'DE-TH', name: 'Thüringen', kind: 'state', bbox: [50.2, 9.88, 51.65, 12.65], center: [50.98, 11.03], cityAliases: ['erfurt', 'weimar', 'jena'], tile: [2, 3] },
    { code: 'DE-SN', name: 'Sachsen', kind: 'state', bbox: [50.17, 11.87, 51.68, 15.04], center: [51.05, 13.74], cityAliases: ['dresden', 'leipzig'], tile: [2, 4] },
    { code: 'DE-RP', name: 'Rheinland-Pfalz', kind: 'state', bbox: [48.97, 6.11, 50.94, 8.51], center: [49.99, 8.25], cityAliases: ['mainz', 'trier', 'koblenz'], tile: [3, 0] },
    { code: 'DE-SL', name: 'Saarland', kind: 'state', bbox: [49.11, 6.36, 49.64, 7.4], center: [49.24, 7.0], cityAliases: ['saarbrucken'], tile: [4, 0] },
    { code: 'DE-BW', name: 'Baden-Württemberg', kind: 'state', bbox: [47.53, 7.51, 49.79, 10.5], center: [48.78, 9.18], cityAliases: ['stuttgart', 'heidelberg', 'baden-baden', 'freiburg', 'konstanz'], tile: [3, 1] },
    { code: 'DE-BY', name: 'Bayern', kind: 'state', bbox: [47.27, 8.98, 50.56, 13.84], center: [48.14, 11.58], cityAliases: ['munich', 'munchen', 'nuremberg', 'nurnberg', 'augsburg', 'bamberg', 'rothenburg'], tile: [3, 2] },
];

const CA_PROVINCES: AdminSubdivision[] = [
    { code: 'CA-YT', name: 'Yukon', kind: 'territory', bbox: [60.0, -141.0, 69.65, -123.8], center: [60.72, -135.05], cityAliases: ['whitehorse', 'dawson city'], tile: [0, 0] },
    { code: 'CA-NT', name: 'Northwest Territories', kind: 'territory', bbox: [60.0, -136.5, 78.8, -102.0], center: [62.45, -114.37], cityAliases: ['yellowknife'], tile: [0, 1] },
    { code: 'CA-NU', name: 'Nunavut', kind: 'territory', bbox: [51.7, -120.7, 83.1, -61.2], center: [63.75, -68.52], cityAliases: ['iqaluit'], tile: [0, 2] },
    { code: 'CA-BC', name: 'British Columbia', kind: 'province', bbox: [48.3, -139.1, 60.0, -114.0], center: [49.28, -123.12], cityAliases: ['vancouver', 'victoria', 'whistler', 'kelowna', 'tofino'], tile: [1, 0] },
    { code: 'CA-AB', name: 'Alberta', kind: 'province', bbox: [49.0, -120.0, 60.0, -110.0], center: [51.04, -114.07], cityAliases: ['calgary', 'edmonton', 'banff', 'jasper', 'lake louise'], tile: [1, 1] },
    { code: 'CA-SK', name: 'Saskatchewan', kind: 'province', bbox: [49.0, -110.0, 60.0, -101.4], center: [52.13, -106.67], cityAliases: ['saskatoon', 'regina'], tile: [1, 2] },
    { code: 'CA-MB', name: 'Manitoba', kind: 'province', bbox: [49.0, -102.0, 60.0, -88.9], center: [49.9, -97.14], cityAliases: ['winnipeg', 'churchill'], tile: [1, 3] },
    { code: 'CA-ON', name: 'Ontario', kind: 'province', bbox: [41.7, -95.2, 56.9, -74.3], center: [43.65, -79.38], cityAliases: ['toronto', 'ottawa', 'niagara falls', 'kingston', 'muskoka'], tile: [1, 4] },
    { code: 'CA-QC', name: 'Québec', kind: 'province', bbox: [44.99, -79.76, 62.58, -57.1], center: [45.5, -73.57], cityAliases: ['montreal', 'quebec city', 'quebec', 'mont-tremblant'], tile: [1, 5] },
    { code: 'CA-NB', name: 'New Brunswick', kind: 'province', bbox: [44.6, -69.05, 48.07, -63.77], center: [45.96, -66.64], cityAliases: ['fredericton', 'moncton', 'saint john'], tile: [1, 6] },
    { code: 'CA-NS', name: 'Nova Scotia', kind: 'province', bbox: [43.39, -66.33, 47.03, -59.68], center: [44.65, -63.58], cityAliases: ['halifax', 'cape breton'], tile: [2, 6] },
    { code: 'CA-PE', name: 'Prince Edward Island', kind: 'province', bbox: [45.95, -64.45, 47.06, -61.97], center: [46.24, -63.13], cityAliases: ['charlottetown'], tile: [1, 7] },
    { code: 'CA-NL', name: 'Newfoundland and Labrador', kind: 'province', bbox: [46.61, -67.8, 60.38, -52.62], center: [47.56, -52.71], cityAliases: ["st. john's", 'gros morne'], tile: [0, 7] },
];

const PT_REGIONS: AdminSubdivision[] = [
    { code: 'PT-11', name: 'Norte', kind: 'region', bbox: [40.8, -8.87, 42.15, -6.19], center: [41.16, -8.63], cityAliases: ['porto', 'braga', 'guimaraes', 'douro'], tile: [0, 1] },
    { code: 'PT-16', name: 'Centro', kind: 'region', bbox: [39.3, -9.49, 41.15, -6.8], center: [40.2, -8.41], cityAliases: ['coimbra', 'aveiro', 'nazare', 'obidos'], tile: [1, 1] },
    { code: 'PT-17', name: 'Lisboa', kind: 'region', bbox: [38.4, -9.5, 39.05, -8.65], center: [38.72, -9.14], cityAliases: ['lisbon', 'lisboa', 'sintra', 'cascais'], tile: [2, 1] },
    { code: 'PT-18', name: 'Alentejo', kind: 'region', bbox: [37.4, -8.92, 39.66, -6.93], center: [38.57, -7.91], cityAliases: ['evora', 'comporta'], tile: [2, 2] },
    { code: 'PT-15', name: 'Algarve', kind: 'region', bbox: [36.96, -8.99, 37.53, -7.4], center: [37.02, -7.93], cityAliases: ['faro', 'lagos', 'albufeira', 'tavira'], tile: [3, 1] },
    { code: 'PT-20', name: 'Açores', kind: 'autonomous_community', overseas: true, bbox: [36.9, -31.3, 39.73, -25.0], center: [37.74, -25.67], cityAliases: ['ponta delgada', 'azores', 'sao miguel'], tile: [1, 0] },
    { code: 'PT-30', name: 'Madeira', kind: 'autonomous_community', overseas: true, bbox: [32.35, -17.3, 33.13, -16.25], center: [32.67, -16.92], cityAliases: ['funchal', 'madeira'], tile: [2, 0] },
];

const AU_STATES: AdminSubdivision[] = [
    { code: 'AU-WA', name: 'Western Australia', kind: 'state', bbox: [-35.2, 112.9, -13.6, 129.0], center: [-31.95, 115.86], cityAliases: ['perth', 'margaret river', 'broome'], tile: [1, 0] },
    { code: 'AU-NT', name: 'Northern Territory', kind: 'territory', bbox: [-26.0, 129.0, -10.9, 138.0], center: [-12.46, 130.84], cityAliases: ['darwin', 'alice springs', 'uluru'], tile: [0, 1] },
    { code: 'AU-SA', name: 'South Australia', kind: 'state', bbox: [-38.1, 129.0, -26.0, 141.0], center: [-34.93, 138.6], cityAliases: ['adelaide', 'barossa valley'], tile: [1, 1] },
    { code: 'AU-QLD', name: 'Queensland', kind: 'state', bbox: [-29.2, 138.0, -9.2, 153.6], center: [-27.47, 153.03], cityAliases: ['brisbane', 'cairns', 'gold coast', 'port douglas', 'whitsundays'], tile: [0, 2] },
    { code: 'AU-NSW', name: 'New South Wales', kind: 'state', bbox: [-37.5, 141.0, -28.15, 153.65], center: [-33.87, 151.21], cityAliases: ['sydney', 'byron bay', 'newcastle, au'], tile: [1, 2] },
    { code: 'AU-ACT', name: 'Australian Capital Territory', kind: 'territory', bbox: [-35.92, 148.76, -35.12, 149.4], center: [-35.28, 149.13], cityAliases: ['canberra'], tile: [1, 3] },
    { code: 'AU-VIC', name: 'Victoria', kind: 'state', bbox: [-39.2, 140.96, -33.98, 150.0], center: [-37.81, 144.96], cityAliases: ['melbourne', 'geelong'], tile: [2, 2] },
    { code: 'AU-TAS', name: 'Tasmania', kind: 'state', bbox: [-43.65, 144.6, -40.6, 148.5], center: [-42.88, 147.33], cityAliases: ['hobart', 'launceston'], tile: [3, 2] },
];

export const COUNTRY_REGION_CATALOGS: Record<string, CountryRegionCatalog> = {
    US: { countryCode: 'US', label: 'States & DC', version: ATLAS_REGIONS_VERSION, source: 'ISO 3166-2:US (2026.1)', subdivisions: US_STATES },
    JP: { countryCode: 'JP', label: 'Prefectures', version: ATLAS_REGIONS_VERSION, source: 'ISO 3166-2:JP (2026.1)', subdivisions: JP_PREFECTURES },
    GB: { countryCode: 'GB', label: 'Constituent Nations', version: ATLAS_REGIONS_VERSION, source: 'ISO 3166-2:GB (2026.1)', subdivisions: GB_NATIONS },
    FR: { countryCode: 'FR', label: 'Régions', version: ATLAS_REGIONS_VERSION, source: 'INSEE / ISO 3166-2:FR (2026.1)', subdivisions: FR_REGIONS },
    IT: { countryCode: 'IT', label: 'Regioni', version: ATLAS_REGIONS_VERSION, source: 'ISTAT / ISO 3166-2:IT (2026.1)', subdivisions: IT_REGIONS },
    ES: { countryCode: 'ES', label: 'Comunidades Autónomas', version: ATLAS_REGIONS_VERSION, source: 'INE / ISO 3166-2:ES (2026.1)', subdivisions: ES_REGIONS },
    DE: { countryCode: 'DE', label: 'Bundesländer', version: ATLAS_REGIONS_VERSION, source: 'ISO 3166-2:DE (2026.1)', subdivisions: DE_STATES },
    CA: { countryCode: 'CA', label: 'Provinces & Territories', version: ATLAS_REGIONS_VERSION, source: 'StatCan / ISO 3166-2:CA (2026.1)', subdivisions: CA_PROVINCES },
    PT: { countryCode: 'PT', label: 'Regiões & Regiões Autónomas', version: ATLAS_REGIONS_VERSION, source: 'NUTS-2 PT (2026.1)', subdivisions: PT_REGIONS },
    AU: { countryCode: 'AU', label: 'States & Territories', version: ATLAS_REGIONS_VERSION, source: 'ISO 3166-2:AU (2026.1)', subdivisions: AU_STATES },
};

const normText = (s?: string) => (s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().trim();

export const getCountryRegions = (countryCode: string): CountryRegionCatalog & { supported: boolean } => {
    const code = normalizeCountryCode(countryCode);
    const hit = COUNTRY_REGION_CATALOGS[code];
    if (!hit) {
        return {
            countryCode: code,
            label: 'Regions',
            version: ATLAS_REGIONS_VERSION,
            source: 'Local catalog unavailable',
            subdivisions: [],
            supported: false,
        };
    }
    return { ...hit, supported: true };
};

export const listSupportedRegionPacks = () =>
    Object.values(COUNTRY_REGION_CATALOGS).map(c => ({
        countryCode: c.countryCode,
        label: c.label,
        version: c.version,
        source: c.source,
        subdivisionCount: c.subdivisions.length,
        overseasCount: c.subdivisions.filter(s => s.overseas).length,
    }));

export interface PlaceRegionResolution {
    status: 'resolved' | 'ambiguous' | 'unmapped' | 'unsupported';
    region?: AdminSubdivision;
    candidates?: AdminSubdivision[];
    method?: 'explicit' | 'alias' | 'bbox';
}

/**
 * Resolves a canonical Place or City (NOT GPS tracks) to an administrative subdivision.
 * - Priority 1: explicit `regionCode` or `regionName` match.
 * - Priority 2: canonical city/region alias crosswalk (e.g. "Tokyo" -> JP-13, "Kyoto" -> JP-26).
 * - Priority 3: bounding-box match on canonical place coordinates; overlapping bboxes yield `ambiguous` (`AT-23`).
 */
export const resolveRegionForPlace = (place: {
    countryCode?: string;
    regionCode?: string;
    regionName?: string;
    name?: string;
    lat?: number;
    lng?: number;
}): PlaceRegionResolution => {
    const cc = normalizeCountryCode(place.countryCode || '');
    const cat = getCountryRegions(cc);
    if (!cat.supported) return { status: 'unsupported' };

    if (place.regionCode) {
        const target = place.regionCode.trim().toUpperCase();
        const exact = cat.subdivisions.find(s =>
            s.code.toUpperCase() === target
            || s.code.toUpperCase() === `${cc}-${target}`
        );
        if (exact) return { status: 'resolved', region: exact, method: 'explicit' };
    }

    if (place.regionName) {
        const rn = normText(place.regionName);
        const byRegionName = cat.subdivisions.find(s => normText(s.name) === rn);
        if (byRegionName) return { status: 'resolved', region: byRegionName, method: 'explicit' };
    }

    const q = normText(place.name);
    if (q) {
        const bySubdivisionName = cat.subdivisions.find(s => normText(s.name) === q);
        if (bySubdivisionName) return { status: 'resolved', region: bySubdivisionName, method: 'alias' };

        const aliasMatches = cat.subdivisions.filter(s =>
            s.cityAliases.some(a => normText(a) === q)
        );
        if (aliasMatches.length === 1) {
            return { status: 'resolved', region: aliasMatches[0], method: 'alias' };
        }
        if (aliasMatches.length > 1) {
            return { status: 'ambiguous', candidates: aliasMatches, method: 'alias' };
        }
    }

    if (isValidCoords(place.lat, place.lng)) {
        const lat = toFiniteCoord(place.lat)!;
        const lng = toFiniteCoord(place.lng)!;
        const hits = cat.subdivisions.filter(s =>
            lat >= s.bbox[0] && lat <= s.bbox[2] && lng >= s.bbox[1] && lng <= s.bbox[3]
        );
        if (hits.length === 1) {
            return { status: 'resolved', region: hits[0], method: 'bbox' };
        }
        if (hits.length > 1) {
            // Multiple overlapping bboxes near an internal border -> require explicit selection rather than guessing (`AT-23`).
            return { status: 'ambiguous', candidates: hits, method: 'bbox' };
        }
    }

    return { status: 'unmapped' };
};

export const MANUAL_REGION_EVENT_PREFIX = 'reg_';

export const extractManualRegionCodes = (countryRecord?: VisitedItem | null): Set<string> => {
    const out = new Set<string>();
    if (!countryRecord?.visitEvents) return out;
    for (const ev of countryRecord.visitEvents) {
        if (ev.id?.startsWith(MANUAL_REGION_EVENT_PREFIX)) {
            const code = ev.id.slice(MANUAL_REGION_EVENT_PREFIX.length).toUpperCase();
            if (code) out.add(code);
        }
    }
    return out;
};

/** Toggle a manual region check-in on a country record without fabricating dates or affecting country-level rules. */
export const toggleManualRegionEvent = (
    events: AtlasVisitEvent[] | undefined,
    region: AdminSubdivision,
): AtlasVisitEvent[] => {
    const list = [...(events || [])];
    const id = `${MANUAL_REGION_EVENT_PREFIX}${region.code.toUpperCase()}`;
    const idx = list.findIndex(e => e.id === id);
    if (idx >= 0) {
        list.splice(idx, 1);
        return list;
    }
    list.push({
        id,
        placeKey: region.code,
        placeKind: 'region',
        kind: 'visit',
        confirmation: 'confirmed',
        precision: 'unknown',
        provenance: 'manual',
        evidence: [{
            id: `ev_${id}`,
            sourceKind: 'manual',
            sourceId: region.code,
            label: region.name,
            fingerprint: `manual:${region.code}`,
            reason: 'Manual region selection',
        }],
        note: `Visited region: ${region.name} (${region.code})`,
    });
    return list;
};

export interface RegionStatusEntry {
    region: AdminSubdivision;
    visited: boolean;
    source: 'city' | 'manual' | null;
    derivedFrom: string[];
}

export interface RegionalCoverageSummary {
    supported: boolean;
    countryCode: string;
    label: string;
    version: string;
    source: string;
    includeOverseas: boolean;
    hasOverseas: boolean;
    visitedCount: number;
    total: number;
    percentage: number;
    entries: RegionStatusEntry[];
    ambiguousPlaces: Array<{ place: VisitedItem; candidates: AdminSubdivision[] }>;
}

/**
 * Computes regional completion inside a country (`A20-031`, `A20-032`, `AT-21`..`AT-23`).
 * - A country-level visit alone gives 0 regions until a city/place or manual region check-in exists.
 * - Cities resolved unambiguously roll up into their parent region.
 */
export const computeRegionalCoverage = (
    countryCode: string,
    countryRecord: VisitedItem | undefined | null,
    trackedCities: VisitedItem[],
    options: { includeOverseas?: boolean } = {},
): RegionalCoverageSummary => {
    const code = normalizeCountryCode(countryCode);
    const catalog = getCountryRegions(code);
    const includeOverseas = options.includeOverseas ?? true;

    if (!catalog.supported) {
        return {
            supported: false,
            countryCode: code,
            label: 'Regions',
            version: ATLAS_REGIONS_VERSION,
            source: catalog.source,
            includeOverseas,
            hasOverseas: false,
            visitedCount: 0,
            total: 0,
            percentage: 0,
            entries: [],
            ambiguousPlaces: [],
        };
    }

    const hasOverseas = catalog.subdivisions.some(s => !!s.overseas);
    const eligible = includeOverseas
        ? catalog.subdivisions
        : catalog.subdivisions.filter(s => !s.overseas);

    const manualCodes = extractManualRegionCodes(countryRecord);
    const derivedByCode = new Map<string, Set<string>>();
    const ambiguousPlaces: Array<{ place: VisitedItem; candidates: AdminSubdivision[] }> = [];

    for (const city of trackedCities) {
        if (normalizeCountryCode(city.countryCode || '') !== code) continue;
        const res = resolveRegionForPlace({
            countryCode: code,
            regionCode: city.regionCode,
            regionName: city.regionName,
            name: city.name,
            lat: city.lat,
            lng: city.lng,
        });
        if (res.status === 'resolved' && res.region) {
            const set = derivedByCode.get(res.region.code) || new Set<string>();
            set.add(city.name);
            derivedByCode.set(res.region.code, set);
        } else if (res.status === 'ambiguous' && res.candidates) {
            ambiguousPlaces.push({ place: city, candidates: res.candidates });
        }
    }

    const entries: RegionStatusEntry[] = eligible.map(region => {
        const derivedFrom = Array.from(derivedByCode.get(region.code) || []);
        const isManual = manualCodes.has(region.code.toUpperCase());
        const visited = derivedFrom.length > 0 || isManual;
        const source = derivedFrom.length > 0 ? 'city' : isManual ? 'manual' : null;
        return { region, visited, source, derivedFrom };
    });

    const visitedCount = entries.filter(e => e.visited).length;
    const total = entries.length;
    const percentage = total > 0 ? Math.min(100, Math.round((visitedCount / total) * 1000) / 10) : 0;

    return {
        supported: true,
        countryCode: code,
        label: catalog.label,
        version: catalog.version,
        source: catalog.source,
        includeOverseas,
        hasOverseas,
        visitedCount,
        total,
        percentage,
        entries,
        ambiguousPlaces,
    };
};
