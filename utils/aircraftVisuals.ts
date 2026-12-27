import { countryFlagEmoji, resolveCountryName } from './aviationPassportModel';

/**
 * Original Offline-Safe Aircraft Visual Library & License Manifest (`FUI-037`..`FUI-039`, `A23`).
 * Provides distinct original side-profile vector aircraft silhouettes, illustrative carrier tail motifs,
 * and strict ITU/ICAO registration country prefixes without scraping third-party copyrighted graphics.
 */

export type AircraftSilhouetteFamily =
    | 'a380'
    | 'b747'
    | 'widebody'
    | 'narrowbody'
    | 'regional'
    | 'turboprop'
    | 'generic';

export interface AircraftAssetManifestEntry {
    key: string;
    family: AircraftSilhouetteFamily;
    label: string;
    source: 'authored-vector';
    license: 'Original WanderGrid SVG';
    attribution: string;
    offlineSafe: true;
    exportable: true;
}

export type AircraftRenderKey =
    | 'a220'
    | 'a319'
    | 'a320'
    | 'a321'
    | 'a330'
    | 'a340'
    | 'a350'
    | 'a380'
    | 'b737'
    | 'b747'
    | 'b757'
    | 'b767'
    | 'b777'
    | 'b787'
    | 'ejet'
    | 'crj'
    | 'atr'
    | 'dash8';

export interface ResolvedAircraftVisual extends AircraftAssetManifestEntry {
    viewBox: string;
    fuselagePath: string;
    tailPath: string;
    wingPath: string;
    enginesPath: string;
    windowsPath: string;
    isFallbackSilhouette: boolean;
    renderKey: AircraftRenderKey | null;
    renderUrl: string | null;
    renderLabel: string;
}

export const BUNDLED_AIRCRAFT_RENDERS = new Set<AircraftRenderKey>([
    'a220', 'a319', 'a320', 'a321', 'a330', 'a340', 'a350', 'a380',
    'b737', 'b747', 'b757', 'b767', 'b777', 'b787',
    'ejet', 'crj', 'atr', 'dash8',
]);

const AIRCRAFT_RENDER_RULES: Array<{ key: AircraftRenderKey; label: string; pattern: RegExp }> = [
    { key: 'a380', label: 'Airbus A380', pattern: /(A380|A388|\b388\b|\b380\b)/ },
    { key: 'b747', label: 'Boeing 747', pattern: /(747|\b744\b|\b748\b|\b742\b|\b743\b|\b74S\b)/ },
    { key: 'a350', label: 'Airbus A350', pattern: /(A350|A359|A35K|\b359\b|\b35K\b|\b351\b|\b350\b)/ },
    { key: 'a340', label: 'Airbus A340', pattern: /(A340|A342|A343|A345|A346|\b342\b|\b343\b|\b345\b|\b346\b|\b340\b)/ },
    { key: 'a330', label: 'Airbus A330', pattern: /(A330|A332|A333|A338|A339|\b332\b|\b333\b|\b338\b|\b339\b|\b330\b)/ },
    { key: 'b787', label: 'Boeing 787 Dreamliner', pattern: /(B787|787|788|789|78X|\b781\b)/ },
    { key: 'b777', label: 'Boeing 777', pattern: /(B777|777|772|773|77W|77L|77X)/ },
    { key: 'b767', label: 'Boeing 767', pattern: /(B767|767|762|763|764)/ },
    { key: 'b757', label: 'Boeing 757', pattern: /(B757|757|752|753)/ },
    { key: 'b737', label: 'Boeing 737', pattern: /(B737|737|738|739|73G|73H|73J|73W|73S|7M7|7M8|7M9|7MJ|\bMAX\s*[789]?\b)/ },
    { key: 'a220', label: 'Airbus A220', pattern: /(A220|BCS1|BCS3|CS100|CS300|\b221\b|\b223\b|\b220\b)/ },
    { key: 'a321', label: 'Airbus A321', pattern: /(A321|321|32Q|32B|A21N|XLR)/ },
    { key: 'a319', label: 'Airbus A319', pattern: /(A318|A319|318|319|31N|A19N)/ },
    { key: 'a320', label: 'Airbus A320', pattern: /(A320|320|32N|32A|A20N)/ },
    { key: 'dash8', label: 'De Havilland Dash 8 / Q400', pattern: /(DASH\s*8|Q400|Q300|Q200|DHC-?8|\bDH8\b|\bDH4\b|\bDH3\b)/ },
    { key: 'atr', label: 'ATR 42 / 72', pattern: /(\bATR\b|ATR[\s-]?(42|72)|\bAT7\b|\bAT4\b|\bAT72\b|\bAT42\b)/ },
    { key: 'crj', label: 'Bombardier CRJ', pattern: /(\bCRJ|\bCR2\b|\bCR7\b|\bCR9\b|\bCRK\b|\bCR1\b)/ },
    { key: 'ejet', label: 'Embraer E-Jet', pattern: /(EMBRAER|\bE1[79][05]\b|\bE17[05]\b|\bE19[05]\b|\bE70\b|\bE75\b|\bE90\b|\bE95\b|\bE29\b|\bE2\b|\bERJ\b)/ },
];

export const AIRCRAFT_ASSET_MANIFEST: AircraftAssetManifestEntry[] = [
    { key: 'wg-svg-a380', family: 'a380', label: 'Double-Deck Quadjet (A380)', source: 'authored-vector', license: 'Original WanderGrid SVG', attribution: 'WanderGrid Original Vector Art', offlineSafe: true, exportable: true },
    { key: 'wg-svg-b747', family: 'b747', label: 'Upper-Deck Quadjet (747)', source: 'authored-vector', license: 'Original WanderGrid SVG', attribution: 'WanderGrid Original Vector Art', offlineSafe: true, exportable: true },
    { key: 'wg-svg-widebody', family: 'widebody', label: 'Wide-Body Twinjet', source: 'authored-vector', license: 'Original WanderGrid SVG', attribution: 'WanderGrid Original Vector Art', offlineSafe: true, exportable: true },
    { key: 'wg-svg-narrowbody', family: 'narrowbody', label: 'Narrow-Body Twinjet', source: 'authored-vector', license: 'Original WanderGrid SVG', attribution: 'WanderGrid Original Vector Art', offlineSafe: true, exportable: true },
    { key: 'wg-svg-regional', family: 'regional', label: 'Regional Jet / T-Tail', source: 'authored-vector', license: 'Original WanderGrid SVG', attribution: 'WanderGrid Original Vector Art', offlineSafe: true, exportable: true },
    { key: 'wg-svg-turboprop', family: 'turboprop', label: 'Regional Turboprop', source: 'authored-vector', license: 'Original WanderGrid SVG', attribution: 'WanderGrid Original Vector Art', offlineSafe: true, exportable: true },
    { key: 'wg-svg-generic', family: 'generic', label: 'Commercial Aircraft Silhouette', source: 'authored-vector', license: 'Original WanderGrid SVG', attribution: 'WanderGrid Original Vector Art', offlineSafe: true, exportable: true },
];

const FAMILY_GEOMETRY: Record<AircraftSilhouetteFamily, Omit<ResolvedAircraftVisual, keyof AircraftAssetManifestEntry | 'isFallbackSilhouette' | 'renderKey' | 'renderUrl' | 'renderLabel'>> = {
    a380: {
        viewBox: '0 0 260 76',
        tailPath: 'M 26 42 L 10 10 L 28 10 L 46 34 Z',
        fuselagePath: 'M 20 44 C 24 34, 48 31, 90 31 L 210 31 C 234 31, 248 39, 250 47 C 248 53, 232 56, 206 56 L 44 56 C 28 56, 20 51, 20 44 Z',
        wingPath: 'M 110 47 L 155 47 L 136 60 L 104 60 Z',
        enginesPath: 'M 116 57 h 16 v 7 h -16 z M 142 56 h 14 v 6 h -14 z',
        windowsPath: 'M 72 37 h 134 v 2.5 h -134 z M 62 43 h 148 v 2.5 h -148 z',
    },
    b747: {
        viewBox: '0 0 260 76',
        tailPath: 'M 24 44 L 8 12 L 26 12 L 45 38 Z',
        fuselagePath: 'M 18 46 L 154 38 C 166 32, 205 32, 224 38 C 239 42, 249 46, 250 51 C 248 56, 232 58, 206 58 L 42 58 C 24 58, 18 52, 18 46 Z',
        wingPath: 'M 112 49 L 158 49 L 138 61 L 105 61 Z',
        enginesPath: 'M 118 57 h 15 v 7 h -15 z M 142 56 h 13 v 6 h -13 z',
        windowsPath: 'M 176 37 h 40 v 2.5 h -40 z M 58 44 h 166 v 2.5 h -166 z',
    },
    widebody: {
        viewBox: '0 0 260 76',
        tailPath: 'M 24 42 L 9 13 L 26 13 L 45 38 Z',
        fuselagePath: 'M 18 46 C 22 39, 44 37, 84 37 L 214 37 C 236 37, 249 43, 250 49 C 249 54, 234 57, 208 57 L 42 57 C 26 57, 18 52, 18 46 Z',
        wingPath: 'M 114 49 L 160 49 L 138 61 L 106 61 Z',
        enginesPath: 'M 124 56 h 20 v 8 h -20 z',
        windowsPath: 'M 64 43 h 154 v 2.5 h -154 z',
    },
    narrowbody: {
        viewBox: '0 0 260 76',
        tailPath: 'M 32 42 L 18 16 L 34 16 L 52 38 Z',
        fuselagePath: 'M 24 46 C 28 40, 48 38, 86 38 L 212 38 C 232 38, 245 44, 246 49 C 245 54, 230 56, 206 56 L 46 56 C 32 56, 24 52, 24 46 Z',
        wingPath: 'M 116 49 L 154 49 L 136 59 L 110 59 Z',
        enginesPath: 'M 124 55 h 16 v 7 h -16 z',
        windowsPath: 'M 68 43 h 144 v 2.5 h -144 z',
    },
    regional: {
        viewBox: '0 0 260 76',
        tailPath: 'M 28 42 L 16 14 L 44 14 L 44 19 L 32 19 L 44 40 Z',
        fuselagePath: 'M 28 46 C 32 41, 50 40, 86 40 L 204 40 C 226 40, 238 45, 240 49 C 238 53, 224 55, 200 55 L 48 55 C 34 55, 28 52, 28 46 Z',
        wingPath: 'M 120 49 L 152 49 L 136 57 L 114 57 Z',
        enginesPath: 'M 52 39 h 18 v 6 h -18 z',
        windowsPath: 'M 78 44 h 124 v 2.2 h -124 z',
    },
    turboprop: {
        viewBox: '0 0 260 76',
        tailPath: 'M 30 43 L 18 16 L 48 16 L 48 21 L 34 21 L 46 41 Z',
        fuselagePath: 'M 26 48 C 30 42, 48 41, 86 41 L 204 41 C 224 41, 236 46, 238 51 C 236 55, 222 57, 198 57 L 48 57 C 34 57, 26 53, 26 48 Z',
        wingPath: 'M 102 38 L 158 38 L 150 43 L 110 43 Z',
        enginesPath: 'M 124 40 h 16 v 6 h -16 z M 142 32 v 22',
        windowsPath: 'M 72 46 h 130 v 2.2 h -130 z',
    },
    generic: {
        viewBox: '0 0 260 76',
        tailPath: 'M 32 42 L 18 17 L 34 17 L 50 38 Z',
        fuselagePath: 'M 24 46 C 28 40, 48 39, 86 39 L 210 39 C 230 39, 243 44, 244 49 C 243 54, 228 56, 204 56 L 46 56 C 32 56, 24 52, 24 46 Z',
        wingPath: 'M 116 49 L 152 49 L 134 59 L 110 59 Z',
        enginesPath: 'M 124 55 h 14 v 6 h -14 z',
        windowsPath: 'M 70 44 h 136 v 2 h -136 z',
    },
};

export function resolveAircraftVisual(modelRaw?: string | null): ResolvedAircraftVisual {
    const u = (modelRaw || '').trim().toUpperCase();
    let family: AircraftSilhouetteFamily = 'generic';
    let isFallbackSilhouette = true;

    if (/(A380|A388|\b388\b)/.test(u)) {
        family = 'a380';
        isFallbackSilhouette = false;
    } else if (/(747|\b744\b|\b748\b)/.test(u)) {
        family = 'b747';
        isFallbackSilhouette = false;
    } else if (/(A300|A310|A330|A340|A350|B767|B777|B787|\b767\b|\b763\b|\b764\b|\b777\b|\b772\b|\b773\b|\b77W\b|\b77L\b|\b787\b|\b788\b|\b789\b|\b78X\b|\b332\b|\b333\b|\b338\b|\b339\b|\b343\b|\b346\b|\b359\b|\b35K\b)/.test(u)) {
        family = 'widebody';
        isFallbackSilhouette = false;
    } else if (/(A220|A318|A319|A320|A321|B717|B727|B737|B757|C919|\b221\b|\b223\b|\b319\b|\b320\b|\b321\b|\b32N\b|\b32Q\b|\b737\b|\b738\b|\b73H\b|\b73J\b|\b7M8\b|\b7M9\b|\b757\b|\b752\b|\b753\b)/.test(u)) {
        family = 'narrowbody';
        isFallbackSilhouette = false;
    } else if (/(ATR|DASH\s*8|Q400|DHC-?8|\bDH8\b|\bAT7\b|\bAT4\b)/.test(u)) {
        family = 'turboprop';
        isFallbackSilhouette = false;
    } else if (/(CRJ|ERJ|EMBRAER|E170|E175|E190|E195|\bE75\b|\bE90\b|\bE29\b)/.test(u)) {
        family = 'regional';
        isFallbackSilhouette = false;
    }

    const renderHit = AIRCRAFT_RENDER_RULES.find(r => r.pattern.test(u)) || null;
    const entry = AIRCRAFT_ASSET_MANIFEST.find(m => m.family === family) || AIRCRAFT_ASSET_MANIFEST[AIRCRAFT_ASSET_MANIFEST.length - 1];
    return {
        ...entry,
        ...FAMILY_GEOMETRY[family],
        isFallbackSilhouette,
        renderKey: renderHit ? renderHit.key : null,
        renderUrl: renderHit && BUNDLED_AIRCRAFT_RENDERS.has(renderHit.key) ? `/assets/aircraft/${renderHit.key}.jpg` : null,
        renderLabel: renderHit ? renderHit.label : entry.label,
    };
}

export interface CarrierTailVisual {
    monogram: string;
    primaryHex: string;
    accentHex: string;
    textHex: string;
    licenseNote: string;
}

const KNOWN_CARRIER_PALETTES: Record<string, { primary: string; accent: string; text: string }> = {
    SN: { primary: '#12284C', accent: '#E1261C', text: '#FFFFFF' },
    LH: { primary: '#05164D', accent: '#FFAD00', text: '#FFFFFF' },
    LX: { primary: '#C8102E', accent: '#FFFFFF', text: '#FFFFFF' },
    AF: { primary: '#002157', accent: '#ED2939', text: '#FFFFFF' },
    KL: { primary: '#00A1DE', accent: '#003082', text: '#FFFFFF' },
    BA: { primary: '#075AAA', accent: '#EF3340', text: '#FFFFFF' },
    UA: { primary: '#0033A0', accent: '#62A8E5', text: '#FFFFFF' },
    DL: { primary: '#003366', accent: '#C01933', text: '#FFFFFF' },
    AA: { primary: '#0078D2', accent: '#B61F23', text: '#FFFFFF' },
    NH: { primary: '#132968', accent: '#009AD6', text: '#FFFFFF' },
    JL: { primary: '#FFFFFF', accent: '#CC0000', text: '#181A1A' },
    SQ: { primary: '#1D2951', accent: '#F2A900', text: '#FFFFFF' },
    EK: { primary: '#D71921', accent: '#F2C75C', text: '#FFFFFF' },
    QR: { primary: '#5C0632', accent: '#B4915C', text: '#FFFFFF' },
};

const TAIL_HUES = [
    { primary: '#1E3A5F', accent: '#F59E0B', text: '#FFFFFF' },
    { primary: '#2D4F40', accent: '#E2E8F0', text: '#FFFFFF' },
    { primary: '#5B2145', accent: '#FBBF24', text: '#FFFFFF' },
    { primary: '#312E81', accent: '#38BDF8', text: '#FFFFFF' },
    { primary: '#7C2D12', accent: '#FDE047', text: '#FFFFFF' },
];

export function resolveCarrierTailVisual(carrierCode?: string | null, carrierName?: string | null): CarrierTailVisual {
    const cleanCode = (carrierCode || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
    const monogram = cleanCode || (carrierName || 'FL').trim().slice(0, 2).toUpperCase() || 'FL';
    const known = KNOWN_CARRIER_PALETTES[cleanCode];
    if (known) {
        return {
            monogram,
            primaryHex: known.primary,
            accentHex: known.accent,
            textHex: known.text,
            licenseNote: 'Illustrative WanderGrid carrier color motif',
        };
    }
    let hash = 0;
    for (let i = 0; i < monogram.length; i++) hash = (hash * 31 + monogram.charCodeAt(i)) | 0;
    const picked = TAIL_HUES[Math.abs(hash) % TAIL_HUES.length];
    return {
        monogram,
        primaryHex: picked.primary,
        accentHex: picked.accent,
        textHex: picked.text,
        licenseNote: 'Generated offline geometric tail monogram',
    };
}

// Strict non-ambiguous civil aircraft registration ITU/ICAO prefixes (explicitly excludes ambiguous prefixes such as 'B-')
const REG_PREFIXES: Array<[string, string]> = [
    ['OO-', 'BE'],
    ['PH-', 'NL'],
    ['HB-', 'CH'],
    ['OE-', 'AT'],
    ['EC-', 'ES'],
    ['CS-', 'PT'],
    ['EI-', 'IE'],
    ['SE-', 'SE'],
    ['LN-', 'NO'],
    ['OY-', 'DK'],
    ['OH-', 'FI'],
    ['9H-', 'MT'],
    ['OD-', 'LB'],
    ['9V-', 'SG'],
    ['A6-', 'AE'],
    ['A7-', 'QA'],
    ['VH-', 'AU'],
    ['ZK-', 'NZ'],
    ['TC-', 'TR'],
    ['SP-', 'PL'],
    ['OK-', 'CZ'],
    ['YR-', 'RO'],
    ['SX-', 'GR'],
    ['G-', 'GB'],
    ['F-', 'FR'],
    ['D-', 'DE'],
    ['I-', 'IT'],
    ['C-', 'CA'],
];

export function resolveRegistrationCountry(tailNumber?: string | null): { countryCode: string; name: string; flag: string } | null {
    const clean = (tailNumber || '').trim().toUpperCase();
    if (clean.length < 3) return null;

    let cc: string | null = null;
    for (const [prefix, code] of REG_PREFIXES) {
        if (clean.startsWith(prefix)) {
            cc = code;
            break;
        }
    }
    if (!cc && /^N\d{1,5}[A-Z]{0,2}$/.test(clean)) cc = 'US';
    if (!cc && /^JA\d{3,4}[A-Z]{0,2}$/.test(clean)) cc = 'JP';
    if (!cc && /^HL\d{4}$/.test(clean)) cc = 'KR';
    if (!cc) return null;

    return {
        countryCode: cc,
        name: resolveCountryName(cc),
        flag: countryFlagEmoji(cc),
    };
}
