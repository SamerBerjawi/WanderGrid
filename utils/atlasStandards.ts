/**
 * Versioned Geographical Counting Standards for WanderGrid Atlas 2.0 (`A20-017`, `ATL-12`, `ATL-13`).
 *
 * Never hardcode a universal country denominator like 198: every numerator, denominator, continent tally,
 * and percentage is derived deterministically from the selected standard's explicit eligible ISO list.
 * UK parent (`GB`) and UK constituent nations (`GB-ENG`, `GB-SCT`, `GB-WLS`, `GB-NIR`) are never double-counted
 * in any sovereign standard. Geographic UI taxonomy is strictly neutral and never constitutes political endorsement.
 */

import type { AtlasCountingStandardId } from '../types';

export const ATLAS_STANDARDS_VERSION = '2026.1';

export type AtlasContinent =
    | 'Africa'
    | 'Asia'
    | 'Europe'
    | 'North America'
    | 'South America'
    | 'Oceania'
    | 'Antarctica';

export interface GeoEntityMeta {
    code: string;
    name: string;
    continent: AtlasContinent;
    subregion: string;
    kind: 'sovereign' | 'observer' | 'territory' | 'constituent';
    territoryOf?: string;
    parentCode?: string;
    statusNote?: string;
    transcontinentalRegions?: AtlasContinent[];
}

/**
 * Complete 193 UN Member States (ISO-3166-1 alpha-2) grouped by primary continent & UN subregion.
 */
const UN_MEMBER_DEFS: Array<[string, string, AtlasContinent, string, AtlasContinent[]?]> = [
    // Africa (54)
    ['DZ', 'Algeria', 'Africa', 'North Africa'],
    ['EG', 'Egypt', 'Africa', 'North Africa', ['Africa', 'Asia']],
    ['LY', 'Libya', 'Africa', 'North Africa'],
    ['MA', 'Morocco', 'Africa', 'North Africa'],
    ['SD', 'Sudan', 'Africa', 'North Africa'],
    ['TN', 'Tunisia', 'Africa', 'North Africa'],
    ['AO', 'Angola', 'Africa', 'Sub-Saharan Africa'],
    ['BJ', 'Benin', 'Africa', 'Sub-Saharan Africa'],
    ['BW', 'Botswana', 'Africa', 'Sub-Saharan Africa'],
    ['BF', 'Burkina Faso', 'Africa', 'Sub-Saharan Africa'],
    ['BI', 'Burundi', 'Africa', 'Sub-Saharan Africa'],
    ['CV', 'Cabo Verde', 'Africa', 'Sub-Saharan Africa'],
    ['CM', 'Cameroon', 'Africa', 'Sub-Saharan Africa'],
    ['CF', 'Central African Republic', 'Africa', 'Sub-Saharan Africa'],
    ['TD', 'Chad', 'Africa', 'Sub-Saharan Africa'],
    ['KM', 'Comoros', 'Africa', 'Sub-Saharan Africa'],
    ['CG', 'Congo', 'Africa', 'Sub-Saharan Africa'],
    ['CD', 'Democratic Republic of the Congo', 'Africa', 'Sub-Saharan Africa'],
    ['CI', "Côte d'Ivoire", 'Africa', 'Sub-Saharan Africa'],
    ['DJ', 'Djibouti', 'Africa', 'Sub-Saharan Africa'],
    ['GQ', 'Equatorial Guinea', 'Africa', 'Sub-Saharan Africa'],
    ['ER', 'Eritrea', 'Africa', 'Sub-Saharan Africa'],
    ['SZ', 'Eswatini', 'Africa', 'Sub-Saharan Africa'],
    ['ET', 'Ethiopia', 'Africa', 'Sub-Saharan Africa'],
    ['GA', 'Gabon', 'Africa', 'Sub-Saharan Africa'],
    ['GM', 'Gambia', 'Africa', 'Sub-Saharan Africa'],
    ['GH', 'Ghana', 'Africa', 'Sub-Saharan Africa'],
    ['GN', 'Guinea', 'Africa', 'Sub-Saharan Africa'],
    ['GW', 'Guinea-Bissau', 'Africa', 'Sub-Saharan Africa'],
    ['KE', 'Kenya', 'Africa', 'Sub-Saharan Africa'],
    ['LS', 'Lesotho', 'Africa', 'Sub-Saharan Africa'],
    ['LR', 'Liberia', 'Africa', 'Sub-Saharan Africa'],
    ['MG', 'Madagascar', 'Africa', 'Sub-Saharan Africa'],
    ['MW', 'Malawi', 'Africa', 'Sub-Saharan Africa'],
    ['ML', 'Mali', 'Africa', 'Sub-Saharan Africa'],
    ['MR', 'Mauritania', 'Africa', 'Sub-Saharan Africa'],
    ['MU', 'Mauritius', 'Africa', 'Sub-Saharan Africa'],
    ['MZ', 'Mozambique', 'Africa', 'Sub-Saharan Africa'],
    ['NA', 'Namibia', 'Africa', 'Sub-Saharan Africa'],
    ['NE', 'Niger', 'Africa', 'Sub-Saharan Africa'],
    ['NG', 'Nigeria', 'Africa', 'Sub-Saharan Africa'],
    ['RW', 'Rwanda', 'Africa', 'Sub-Saharan Africa'],
    ['ST', 'Sao Tome and Principe', 'Africa', 'Sub-Saharan Africa'],
    ['SN', 'Senegal', 'Africa', 'Sub-Saharan Africa'],
    ['SC', 'Seychelles', 'Africa', 'Sub-Saharan Africa'],
    ['SL', 'Sierra Leone', 'Africa', 'Sub-Saharan Africa'],
    ['SO', 'Somalia', 'Africa', 'Sub-Saharan Africa'],
    ['ZA', 'South Africa', 'Africa', 'Sub-Saharan Africa'],
    ['SS', 'South Sudan', 'Africa', 'Sub-Saharan Africa'],
    ['TG', 'Togo', 'Africa', 'Sub-Saharan Africa'],
    ['UG', 'Uganda', 'Africa', 'Sub-Saharan Africa'],
    ['TZ', 'Tanzania', 'Africa', 'Sub-Saharan Africa'],
    ['ZM', 'Zambia', 'Africa', 'Sub-Saharan Africa'],
    ['ZW', 'Zimbabwe', 'Africa', 'Sub-Saharan Africa'],

    // Asia (48)
    ['AF', 'Afghanistan', 'Asia', 'South & West Asia'],
    ['AM', 'Armenia', 'Asia', 'South & West Asia', ['Asia', 'Europe']],
    ['AZ', 'Azerbaijan', 'Asia', 'South & West Asia', ['Asia', 'Europe']],
    ['BH', 'Bahrain', 'Asia', 'South & West Asia'],
    ['BD', 'Bangladesh', 'Asia', 'South & West Asia'],
    ['BT', 'Bhutan', 'Asia', 'South & West Asia'],
    ['BN', 'Brunei', 'Asia', 'Southeast Asia'],
    ['KH', 'Cambodia', 'Asia', 'Southeast Asia'],
    ['CN', 'China', 'Asia', 'East Asia'],
    ['CY', 'Cyprus', 'Asia', 'South & West Asia', ['Asia', 'Europe']],
    ['GE', 'Georgia', 'Asia', 'South & West Asia', ['Asia', 'Europe']],
    ['IN', 'India', 'Asia', 'South & West Asia'],
    ['ID', 'Indonesia', 'Asia', 'Southeast Asia', ['Asia', 'Oceania']],
    ['IR', 'Iran', 'Asia', 'South & West Asia'],
    ['IQ', 'Iraq', 'Asia', 'South & West Asia'],
    ['IL', 'Israel', 'Asia', 'South & West Asia'],
    ['JP', 'Japan', 'Asia', 'East Asia'],
    ['JO', 'Jordan', 'Asia', 'South & West Asia'],
    ['KZ', 'Kazakhstan', 'Asia', 'South & West Asia', ['Asia', 'Europe']],
    ['KP', 'North Korea', 'Asia', 'East Asia'],
    ['KR', 'South Korea', 'Asia', 'East Asia'],
    ['KW', 'Kuwait', 'Asia', 'South & West Asia'],
    ['KG', 'Kyrgyzstan', 'Asia', 'South & West Asia'],
    ['LA', 'Laos', 'Asia', 'Southeast Asia'],
    ['LB', 'Lebanon', 'Asia', 'South & West Asia'],
    ['MY', 'Malaysia', 'Asia', 'Southeast Asia'],
    ['MV', 'Maldives', 'Asia', 'South & West Asia'],
    ['MN', 'Mongolia', 'Asia', 'East Asia'],
    ['MM', 'Myanmar', 'Asia', 'Southeast Asia'],
    ['NP', 'Nepal', 'Asia', 'South & West Asia'],
    ['OM', 'Oman', 'Asia', 'South & West Asia'],
    ['PK', 'Pakistan', 'Asia', 'South & West Asia'],
    ['PH', 'Philippines', 'Asia', 'Southeast Asia'],
    ['QA', 'Qatar', 'Asia', 'South & West Asia'],
    ['SA', 'Saudi Arabia', 'Asia', 'South & West Asia'],
    ['SG', 'Singapore', 'Asia', 'Southeast Asia'],
    ['LK', 'Sri Lanka', 'Asia', 'South & West Asia'],
    ['SY', 'Syria', 'Asia', 'South & West Asia'],
    ['TJ', 'Tajikistan', 'Asia', 'South & West Asia'],
    ['TH', 'Thailand', 'Asia', 'Southeast Asia'],
    ['TL', 'Timor-Leste', 'Asia', 'Southeast Asia'],
    ['TR', 'Turkey', 'Asia', 'South & West Asia', ['Asia', 'Europe']],
    ['TM', 'Turkmenistan', 'Asia', 'South & West Asia'],
    ['AE', 'United Arab Emirates', 'Asia', 'South & West Asia'],
    ['UZ', 'Uzbekistan', 'Asia', 'South & West Asia'],
    ['VN', 'Vietnam', 'Asia', 'Southeast Asia'],
    ['YE', 'Yemen', 'Asia', 'South & West Asia'],

    // Europe (43: counting RU once under Europe as primary)
    ['AL', 'Albania', 'Europe', 'Southern Europe'],
    ['AD', 'Andorra', 'Europe', 'Southern Europe'],
    ['AT', 'Austria', 'Europe', 'Western Europe'],
    ['BY', 'Belarus', 'Europe', 'Eastern Europe'],
    ['BE', 'Belgium', 'Europe', 'Western Europe'],
    ['BA', 'Bosnia and Herzegovina', 'Europe', 'Southern Europe'],
    ['BG', 'Bulgaria', 'Europe', 'Eastern Europe'],
    ['HR', 'Croatia', 'Europe', 'Southern Europe'],
    ['CZ', 'Czechia', 'Europe', 'Eastern Europe'],
    ['DK', 'Denmark', 'Europe', 'Northern Europe'],
    ['EE', 'Estonia', 'Europe', 'Northern Europe'],
    ['FI', 'Finland', 'Europe', 'Northern Europe'],
    ['FR', 'France', 'Europe', 'Western Europe'],
    ['DE', 'Germany', 'Europe', 'Western Europe'],
    ['GR', 'Greece', 'Europe', 'Southern Europe'],
    ['HU', 'Hungary', 'Europe', 'Eastern Europe'],
    ['IS', 'Iceland', 'Europe', 'Northern Europe'],
    ['IE', 'Ireland', 'Europe', 'Western Europe'],
    ['IT', 'Italy', 'Europe', 'Southern Europe'],
    ['LV', 'Latvia', 'Europe', 'Northern Europe'],
    ['LI', 'Liechtenstein', 'Europe', 'Western Europe'],
    ['LT', 'Lithuania', 'Europe', 'Northern Europe'],
    ['LU', 'Luxembourg', 'Europe', 'Western Europe'],
    ['MT', 'Malta', 'Europe', 'Southern Europe'],
    ['MD', 'Moldova', 'Europe', 'Eastern Europe'],
    ['MC', 'Monaco', 'Europe', 'Western Europe'],
    ['ME', 'Montenegro', 'Europe', 'Southern Europe'],
    ['NL', 'Netherlands', 'Europe', 'Western Europe'],
    ['MK', 'North Macedonia', 'Europe', 'Southern Europe'],
    ['NO', 'Norway', 'Europe', 'Northern Europe'],
    ['PL', 'Poland', 'Europe', 'Eastern Europe'],
    ['PT', 'Portugal', 'Europe', 'Southern Europe'],
    ['RO', 'Romania', 'Europe', 'Eastern Europe'],
    ['RU', 'Russia', 'Europe', 'Eastern Europe', ['Europe', 'Asia']],
    ['SM', 'San Marino', 'Europe', 'Southern Europe'],
    ['RS', 'Serbia', 'Europe', 'Southern Europe'],
    ['SK', 'Slovakia', 'Europe', 'Eastern Europe'],
    ['SI', 'Slovenia', 'Europe', 'Southern Europe'],
    ['ES', 'Spain', 'Europe', 'Southern Europe'],
    ['SE', 'Sweden', 'Europe', 'Northern Europe'],
    ['CH', 'Switzerland', 'Europe', 'Western Europe'],
    ['UA', 'Ukraine', 'Europe', 'Eastern Europe'],
    ['GB', 'United Kingdom', 'Europe', 'Western Europe'],

    // North America & Central America & Caribbean (23)
    ['AG', 'Antigua and Barbuda', 'North America', 'Central America'],
    ['BS', 'Bahamas', 'North America', 'Central America'],
    ['BB', 'Barbados', 'North America', 'Central America'],
    ['BZ', 'Belize', 'North America', 'Central America'],
    ['CA', 'Canada', 'North America', 'North America'],
    ['CR', 'Costa Rica', 'North America', 'Central America'],
    ['CU', 'Cuba', 'North America', 'Central America'],
    ['DM', 'Dominica', 'North America', 'Central America'],
    ['DO', 'Dominican Republic', 'North America', 'Central America'],
    ['SV', 'El Salvador', 'North America', 'Central America'],
    ['GD', 'Grenada', 'North America', 'Central America'],
    ['GT', 'Guatemala', 'North America', 'Central America'],
    ['HT', 'Haiti', 'North America', 'Central America'],
    ['HN', 'Honduras', 'North America', 'Central America'],
    ['JM', 'Jamaica', 'North America', 'Central America'],
    ['MX', 'Mexico', 'North America', 'North America'],
    ['NI', 'Nicaragua', 'North America', 'Central America'],
    ['PA', 'Panama', 'North America', 'Central America', ['North America', 'South America']],
    ['KN', 'Saint Kitts and Nevis', 'North America', 'Central America'],
    ['LC', 'Saint Lucia', 'North America', 'Central America'],
    ['VC', 'Saint Vincent and the Grenadines', 'North America', 'Central America'],
    ['TT', 'Trinidad and Tobago', 'North America', 'Central America'],
    ['US', 'United States', 'North America', 'North America'],

    // South America (12)
    ['AR', 'Argentina', 'South America', 'South America'],
    ['BO', 'Bolivia', 'South America', 'South America'],
    ['BR', 'Brazil', 'South America', 'South America'],
    ['CL', 'Chile', 'South America', 'South America'],
    ['CO', 'Colombia', 'South America', 'South America'],
    ['EC', 'Ecuador', 'South America', 'South America'],
    ['GY', 'Guyana', 'South America', 'South America'],
    ['PY', 'Paraguay', 'South America', 'South America'],
    ['PE', 'Peru', 'South America', 'South America'],
    ['SR', 'Suriname', 'South America', 'South America'],
    ['UY', 'Uruguay', 'South America', 'South America'],
    ['VE', 'Venezuela', 'South America', 'South America'],

    // Oceania (14)
    ['AU', 'Australia', 'Oceania', 'Oceania'],
    ['FJ', 'Fiji', 'Oceania', 'Oceania'],
    ['KI', 'Kiribati', 'Oceania', 'Oceania'],
    ['MH', 'Marshall Islands', 'Oceania', 'Oceania'],
    ['FM', 'Micronesia', 'Oceania', 'Oceania'],
    ['NR', 'Nauru', 'Oceania', 'Oceania'],
    ['NZ', 'New Zealand', 'Oceania', 'Oceania'],
    ['PW', 'Palau', 'Oceania', 'Oceania'],
    ['PG', 'Papua New Guinea', 'Oceania', 'Oceania'],
    ['WS', 'Samoa', 'Oceania', 'Oceania'],
    ['SB', 'Solomon Islands', 'Oceania', 'Oceania'],
    ['TO', 'Tonga', 'Oceania', 'Oceania'],
    ['TV', 'Tuvalu', 'Oceania', 'Oceania'],
    ['VU', 'Vanuatu', 'Oceania', 'Oceania'],
];

const OBSERVER_DEFS: Array<[string, string, AtlasContinent, string]> = [
    ['VA', 'Vatican City', 'Europe', 'Southern Europe'],
    ['PS', 'Palestine', 'Asia', 'South & West Asia'],
];

const TERRITORY_DEFS: Array<[string, string, AtlasContinent, string, string?, string?]> = [
    ['TW', 'Taiwan', 'Asia', 'East Asia', undefined, 'Special status / non-UN ISO-3166 entity'],
    ['HK', 'Hong Kong', 'Asia', 'East Asia', 'CN', 'Special Administrative Region'],
    ['MO', 'Macao', 'Asia', 'East Asia', 'CN', 'Special Administrative Region'],
    ['PR', 'Puerto Rico', 'North America', 'Central America', 'US', 'US Commonwealth territory'],
    ['VI', 'U.S. Virgin Islands', 'North America', 'Central America', 'US', 'US unincorporated territory'],
    ['GU', 'Guam', 'Oceania', 'Oceania', 'US', 'US unincorporated territory'],
    ['AS', 'American Samoa', 'Oceania', 'Oceania', 'US', 'US unincorporated territory'],
    ['MP', 'Northern Mariana Islands', 'Oceania', 'Oceania', 'US', 'US Commonwealth territory'],
    ['GL', 'Greenland', 'North America', 'North America', 'DK', 'Autonomous territory within Denmark'],
    ['FO', 'Faroe Islands', 'Europe', 'Northern Europe', 'DK', 'Autonomous territory within Denmark'],
    ['PF', 'French Polynesia', 'Oceania', 'Oceania', 'FR', 'French overseas collectivity'],
    ['NC', 'New Caledonia', 'Oceania', 'Oceania', 'FR', 'French sui generis collectivity'],
    ['GP', 'Guadeloupe', 'North America', 'Central America', 'FR', 'French overseas region'],
    ['MQ', 'Martinique', 'North America', 'Central America', 'FR', 'French overseas region'],
    ['RE', 'Réunion', 'Africa', 'Sub-Saharan Africa', 'FR', 'French overseas region'],
    ['YT', 'Mayotte', 'Africa', 'Sub-Saharan Africa', 'FR', 'French overseas region'],
    ['GF', 'French Guiana', 'South America', 'South America', 'FR', 'French overseas region'],
    ['PM', 'Saint Pierre and Miquelon', 'North America', 'North America', 'FR', 'French overseas collectivity'],
    ['WF', 'Wallis and Futuna', 'Oceania', 'Oceania', 'FR', 'French overseas collectivity'],
    ['BL', 'Saint Barthélemy', 'North America', 'Central America', 'FR', 'French overseas collectivity'],
    ['MF', 'Saint Martin', 'North America', 'Central America', 'FR', 'French overseas collectivity'],
    ['AW', 'Aruba', 'North America', 'Central America', 'NL', 'Constituent country of the Netherlands'],
    ['CW', 'Curaçao', 'North America', 'Central America', 'NL', 'Constituent country of the Netherlands'],
    ['SX', 'Sint Maarten', 'North America', 'Central America', 'NL', 'Constituent country of the Netherlands'],
    ['BQ', 'Caribbean Netherlands', 'North America', 'Central America', 'NL', 'Special municipalities of the Netherlands'],
    ['BM', 'Bermuda', 'North America', 'North America', 'GB', 'British Overseas Territory'],
    ['KY', 'Cayman Islands', 'North America', 'Central America', 'GB', 'British Overseas Territory'],
    ['GI', 'Gibraltar', 'Europe', 'Southern Europe', 'GB', 'British Overseas Territory'],
    ['FK', 'Falkland Islands', 'South America', 'South America', 'GB', 'British Overseas Territory'],
    ['VG', 'British Virgin Islands', 'North America', 'Central America', 'GB', 'British Overseas Territory'],
    ['TC', 'Turks and Caicos Islands', 'North America', 'Central America', 'GB', 'British Overseas Territory'],
    ['AI', 'Anguilla', 'North America', 'Central America', 'GB', 'British Overseas Territory'],
    ['MS', 'Montserrat', 'North America', 'Central America', 'GB', 'British Overseas Territory'],
    ['SH', 'Saint Helena, Ascension and Tristan da Cunha', 'Africa', 'Sub-Saharan Africa', 'GB', 'British Overseas Territory'],
    ['JE', 'Jersey', 'Europe', 'Western Europe', 'GB', 'British Crown Dependency'],
    ['GG', 'Guernsey', 'Europe', 'Western Europe', 'GB', 'British Crown Dependency'],
    ['IM', 'Isle of Man', 'Europe', 'Western Europe', 'GB', 'British Crown Dependency'],
    ['AX', 'Åland Islands', 'Europe', 'Northern Europe', 'FI', 'Autonomous region of Finland'],
    ['SJ', 'Svalbard and Jan Mayen', 'Europe', 'Northern Europe', 'NO', 'Norwegian Arctic archipelago'],
    ['CK', 'Cook Islands', 'Oceania', 'Oceania', 'NZ', 'Free association with New Zealand'],
    ['NU', 'Niue', 'Oceania', 'Oceania', 'NZ', 'Free association with New Zealand'],
    ['TK', 'Tokelau', 'Oceania', 'Oceania', 'NZ', 'Dependent territory of New Zealand'],
    ['NF', 'Norfolk Island', 'Oceania', 'Oceania', 'AU', 'External territory of Australia'],
    ['CX', 'Christmas Island', 'Asia', 'Southeast Asia', 'AU', 'External territory of Australia'],
    ['CC', 'Cocos (Keeling) Islands', 'Asia', 'Southeast Asia', 'AU', 'External territory of Australia'],
    ['EH', 'Western Sahara', 'Africa', 'North Africa', undefined, 'Non-self-governing / disputed territory'],
    ['XK', 'Kosovo', 'Europe', 'Southern Europe', undefined, 'Partial diplomatic recognition (user-assigned XK)'],
    ['AQ', 'Antarctica', 'Antarctica', 'Antarctica', undefined, 'Antarctic Treaty System'],
];

const UK_CONSTITUENT_DEFS: Array<[string, string]> = [
    ['GB-ENG', 'England'],
    ['GB-SCT', 'Scotland'],
    ['GB-WLS', 'Wales'],
    ['GB-NIR', 'Northern Ireland'],
];

export const GEO_ENTITIES: Record<string, GeoEntityMeta> = {};
export const UN_MEMBER_CODES: string[] = [];
export const UN_PLUS_OBSERVER_CODES: string[] = [];
export const ALL_TERRITORY_AND_COUNTRY_CODES: string[] = [];
export const CONSTITUENT_STANDARD_CODES: string[] = [];
export const UN_SUBREGION_BY_CODE: Record<string, string> = {};

for (const [code, name, continent, subregion, transcontinentalRegions] of UN_MEMBER_DEFS) {
    GEO_ENTITIES[code] = { code, name, continent, subregion, kind: 'sovereign', transcontinentalRegions };
    UN_MEMBER_CODES.push(code);
    UN_PLUS_OBSERVER_CODES.push(code);
    ALL_TERRITORY_AND_COUNTRY_CODES.push(code);
    UN_SUBREGION_BY_CODE[code] = subregion;
    if (code !== 'GB') CONSTITUENT_STANDARD_CODES.push(code);
}
for (const [code, name, continent, subregion] of OBSERVER_DEFS) {
    GEO_ENTITIES[code] = { code, name, continent, subregion, kind: 'observer', statusNote: 'UN Observer State' };
    UN_PLUS_OBSERVER_CODES.push(code);
    ALL_TERRITORY_AND_COUNTRY_CODES.push(code);
    UN_SUBREGION_BY_CODE[code] = subregion;
    CONSTITUENT_STANDARD_CODES.push(code);
}
for (const [code, name, continent, subregion, territoryOf, statusNote] of TERRITORY_DEFS) {
    GEO_ENTITIES[code] = { code, name, continent, subregion, kind: 'territory', territoryOf, statusNote };
    ALL_TERRITORY_AND_COUNTRY_CODES.push(code);
    UN_SUBREGION_BY_CODE[code] = subregion;
}
for (const [code, name] of UK_CONSTITUENT_DEFS) {
    GEO_ENTITIES[code] = { code, name, continent: 'Europe', subregion: 'Western Europe', kind: 'constituent', parentCode: 'GB' };
    CONSTITUENT_STANDARD_CODES.push(code);
    UN_SUBREGION_BY_CODE[code] = 'Western Europe';
}

export interface CountingStandardDefinition {
    id: AtlasCountingStandardId;
    label: string;
    shortLabel: string;
    version: string;
    description: string;
    eligibleCodes: readonly string[];
    includeAntarctica: boolean;
}

export const COUNTING_STANDARDS: Record<AtlasCountingStandardId, CountingStandardDefinition> = {
    un_members: {
        id: 'un_members',
        label: 'UN Member States',
        shortLabel: '193 UN',
        version: ATLAS_STANDARDS_VERSION,
        description: 'Sovereign UN Member States (UK counted once as GB; territories excluded from denominator).',
        eligibleCodes: UN_MEMBER_CODES,
        includeAntarctica: false,
    },
    un_plus_observers: {
        id: 'un_plus_observers',
        label: 'UN + Observer States',
        shortLabel: '195 UN+',
        version: ATLAS_STANDARDS_VERSION,
        description: '193 UN Member States plus Vatican City and Palestine.',
        eligibleCodes: UN_PLUS_OBSERVER_CODES,
        includeAntarctica: false,
    },
    countries_territories: {
        id: 'countries_territories',
        label: 'Countries & Territories',
        shortLabel: 'Countries & Terr.',
        version: ATLAS_STANDARDS_VERSION,
        description: 'UN + observer states plus ISO-3166-1 territories and autonomous regions.',
        eligibleCodes: ALL_TERRITORY_AND_COUNTRY_CODES,
        includeAntarctica: false,
    },
    constituent_nations: {
        id: 'constituent_nations',
        label: 'Travel Regions (UK Nations Split)',
        shortLabel: 'UK Nations Split',
        version: ATLAS_STANDARDS_VERSION,
        description: 'UN + observers with England, Scotland, Wales, and Northern Ireland counted separately (GB parent excluded to avoid double counting).',
        eligibleCodes: CONSTITUENT_STANDARD_CODES,
        includeAntarctica: false,
    },
    custom_collection: {
        id: 'custom_collection',
        label: 'Custom Set',
        shortLabel: 'Custom',
        version: ATLAS_STANDARDS_VERSION,
        description: 'User-defined eligible country/region set.',
        eligibleCodes: UN_MEMBER_CODES,
        includeAntarctica: false,
    },
};

export interface StandardBreakdownRow {
    key: string;
    visited: number;
    eligible: number;
    percentage: number;
}

export interface StandardCoverageResult {
    standardId: AtlasCountingStandardId;
    standardLabel: string;
    standardVersion: string;
    visitedCount: number;
    eligibleCount: number;
    percentage: number;
    visitedEligibleCodes: string[];
    /** Visited codes outside this standard's eligible list (e.g. territories when viewing UN-193). */
    excludedVisitedCodes: string[];
    /** Codes not recognized in GEO_ENTITIES. */
    unknownCodes: string[];
    byContinent: StandardBreakdownRow[];
    bySubregion: StandardBreakdownRow[];
}

const normStandardCode = (raw: string): string => {
    const c = (raw || '').trim().toUpperCase().replace(/_/g, '-');
    if (c === 'UK' || c === 'GBR') return 'GB';
    if (c === 'USA') return 'US';
    return c;
};

/**
 * Expand or collapse GB / GB-* cleanly for the selected counting standard without ever double-counting
 * both `GB` and its constituent nations in the same numerator or denominator (`ATL-13`, `AT-19`).
 */
export const projectCodesForStandard = (codes: string[], standardId: AtlasCountingStandardId): string[] => {
    const out = new Set<string>();
    const hasUKNation = codes.some(c => normStandardCode(c).startsWith('GB-'));
    for (const raw of codes) {
        const c = normStandardCode(raw);
        if (!c || c === 'XX') continue;
        if (standardId === 'constituent_nations') {
            if (c === 'GB') {
                // Only infer England fallback if no specific UK nation exists; never emit GB parent alongside nations.
                if (!hasUKNation) out.add('GB-ENG');
            } else {
                out.add(c);
            }
        } else {
            out.add(c.startsWith('GB-') ? 'GB' : c);
        }
    }
    return Array.from(out);
};

export interface CoverageOptions {
    customEligibleCodes?: string[];
    includeAntarctica?: boolean;
}

export const computeStandardCoverage = (
    visitedCodes: string[],
    standardId: AtlasCountingStandardId = 'un_members',
    options: CoverageOptions = {},
): StandardCoverageResult => {
    const def = COUNTING_STANDARDS[standardId] || COUNTING_STANDARDS.un_members;
    const baseEligible = standardId === 'custom_collection' && options.customEligibleCodes?.length
        ? Array.from(new Set(options.customEligibleCodes.map(normStandardCode).filter(Boolean)))
        : [...def.eligibleCodes];

    const includeAQ = options.includeAntarctica ?? def.includeAntarctica;
    const eligibleList = includeAQ ? baseEligible : baseEligible.filter(c => c !== 'AQ');
    const eligibleSet = new Set(eligibleList);

    const projected = projectCodesForStandard(visitedCodes, standardId);
    const visitedEligibleSet = new Set<string>();
    const excludedVisitedSet = new Set<string>();
    const unknownSet = new Set<string>();

    for (const c of projected) {
        if (eligibleSet.has(c)) {
            visitedEligibleSet.add(c);
        } else if (GEO_ENTITIES[c]) {
            excludedVisitedSet.add(c);
        } else {
            unknownSet.add(c);
        }
    }

    const continentTotals = new Map<string, { visited: number; eligible: number }>();
    const subregionTotals = new Map<string, { visited: number; eligible: number }>();

    for (const c of eligibleList) {
        const meta = GEO_ENTITIES[c];
        if (!meta) continue;
        const cont = continentTotals.get(meta.continent) || { visited: 0, eligible: 0 };
        cont.eligible += 1;
        if (visitedEligibleSet.has(c)) cont.visited += 1;
        continentTotals.set(meta.continent, cont);

        const sub = subregionTotals.get(meta.subregion) || { visited: 0, eligible: 0 };
        sub.eligible += 1;
        if (visitedEligibleSet.has(c)) sub.visited += 1;
        subregionTotals.set(meta.subregion, sub);
    }

    const toRow = ([key, v]: [string, { visited: number; eligible: number }]): StandardBreakdownRow => ({
        key,
        visited: Math.min(v.visited, v.eligible),
        eligible: v.eligible,
        percentage: v.eligible > 0 ? Math.min(100, Math.round((Math.min(v.visited, v.eligible) / v.eligible) * 1000) / 10) : 0,
    });

    const eligibleCount = eligibleList.length;
    const visitedCount = Math.min(visitedEligibleSet.size, eligibleCount);
    const percentage = eligibleCount > 0 ? Math.min(100, Math.round((visitedCount / eligibleCount) * 1000) / 10) : 0;

    return {
        standardId,
        standardLabel: def.label,
        standardVersion: def.version,
        visitedCount,
        eligibleCount,
        percentage,
        visitedEligibleCodes: Array.from(visitedEligibleSet).sort(),
        excludedVisitedCodes: Array.from(excludedVisitedSet).sort(),
        unknownCodes: Array.from(unknownSet).sort(),
        byContinent: Array.from(continentTotals.entries()).map(toRow).sort((a, b) => a.key.localeCompare(b.key)),
        bySubregion: Array.from(subregionTotals.entries()).map(toRow).sort((a, b) => a.key.localeCompare(b.key)),
    };
};
