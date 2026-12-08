/**
 * Countries and their time zones for the pack builder (WG-29): names from the browser's own region names and zones
 * from Intl.Locale where the browser knows them (no data file). A pack destination needs one zone; for a country with
 * several the admin picks, starting from the main one below.
 */

/** Retired or reserved codes the browser still names (see utils/countryCodes.ts). */
const RETIRED = new Set(['AN', 'BU', 'CS', 'DD', 'FX', 'NT', 'SU', 'TP', 'UK', 'YD', 'YU', 'ZR', 'EU', 'EZ', 'UN', 'QO', 'ZZ', 'XA', 'XB', 'XK']);

/** The zone most of the country lives in, where it has several. */
const MAIN_ZONE: Record<string, string> = {
    AR: 'America/Argentina/Buenos_Aires', AU: 'Australia/Sydney', BR: 'America/Sao_Paulo', CA: 'America/Toronto',
    CL: 'America/Santiago', CN: 'Asia/Shanghai', CD: 'Africa/Kinshasa', DE: 'Europe/Berlin', EC: 'America/Guayaquil',
    ES: 'Europe/Madrid', FM: 'Pacific/Pohnpei', GL: 'America/Nuuk', ID: 'Asia/Jakarta', KZ: 'Asia/Almaty',
    KI: 'Pacific/Tarawa', MN: 'Asia/Ulaanbaatar', MX: 'America/Mexico_City', MY: 'Asia/Kuala_Lumpur', NZ: 'Pacific/Auckland',
    PF: 'Pacific/Tahiti', PG: 'Pacific/Port_Moresby', PT: 'Europe/Lisbon', RU: 'Europe/Moscow', UA: 'Europe/Kyiv',
    UM: 'Pacific/Wake', US: 'America/New_York', UZ: 'Asia/Tashkent', CY: 'Asia/Nicosia', GB: 'Europe/London',
    FR: 'Europe/Paris', NL: 'Europe/Amsterdam', NO: 'Europe/Oslo', DK: 'Europe/Copenhagen', CR: 'America/Costa_Rica',
};

export interface CountryOption { code: string; name: string }

let countries: CountryOption[] | null = null;

/** Every country the browser names, by name. */
export const countryOptions = (): CountryOption[] => {
    if (countries) return countries;
    const out: CountryOption[] = [];
    try {
        const display = new Intl.DisplayNames(['en'], { type: 'region' });
        for (let i = 0; i < 26; i++) {
            for (let j = 0; j < 26; j++) {
                const code = String.fromCharCode(65 + i, 65 + j);
                const name = display.of(code);
                if (name && name !== code && !RETIRED.has(code)) out.push({ code, name });
            }
        }
    } catch { /* no Intl.DisplayNames: the list stays empty and the code field still works */ }
    countries = out.sort((a, b) => a.name.localeCompare(b.name, 'en'));
    return countries;
};

export const countryName = (code: string): string => countryOptions().find(c => c.code === code)?.name || code;

/** All zones the browser knows. */
export const allZones = (): string[] => {
    try { return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone'); } catch { return []; }
};

/** The country's zones, where the browser knows them (Intl.Locale timeZones), else []. */
export const zonesOf = (code: string): string[] => {
    try {
        const loc = new Intl.Locale(`und-${code}`) as Intl.Locale & { timeZones?: string[]; getTimeZones?: () => string[] };
        const zones = loc.getTimeZones?.() || loc.timeZones || [];
        return [...zones];
    } catch { return []; }
};

/** A zone name this browser accepts (the server checks the same way). */
export const validZone = (tz: string): boolean => {
    if (!/^[A-Za-z_]+\/[A-Za-z_\-/]+$/.test(tz)) return false;
    try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
};

/** The zone to start from: the only one, the main one, or '' (the admin picks). */
export const mainZone = (code: string): string => {
    const zones = zonesOf(code);
    if (zones.length === 1) return zones[0];
    if (MAIN_ZONE[code] && validZone(MAIN_ZONE[code])) return MAIN_ZONE[code];
    return '';
};
