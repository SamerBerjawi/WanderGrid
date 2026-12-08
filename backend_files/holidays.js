/** Public holiday lookups, using Nager.Date Community v4 and OpenHolidays with the shared upstream cache. */
const { fetchUpstream } = require('./upstream');

const NAGER = 'https://nagerholidays.com/api/v4';
const OPEN_HOLIDAYS = 'https://openholidaysapi.org';
const DAY_MS = 24 * 3600 * 1000;
const COUNTRY_CODE = /^[A-Za-z]{2}$/;

const isValidYear = year => Number.isInteger(year) && year >= 1970 && year <= 2100;
const isValidCountryCode = code => COUNTRY_CODE.test(String(code || ''));
/** An ISO 3166-2 subdivision ("DE-BY", "BE-VLG", "GB-SCT"). */
const REGION_CODE = /^[A-Za-z]{2}-[A-Za-z0-9]{1,4}$/;
const isValidRegion = (region, code) => REGION_CODE.test(String(region || '')) && (!code || String(region).toUpperCase().startsWith(`${String(code).toUpperCase()}-`));

const upstream = (key, url, fetchImpl, ttlMs = DAY_MS) =>
    fetchUpstream({ key, url, ttlMs, staleMs: 30 * DAY_MS, timeoutMs: 3500, maxBytes: 1024 * 1024, hostGate: { minIntervalMs: 100 }, ...(fetchImpl ? { fetchImpl } : {}) });

const isoDay = value => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
    const iso = value.slice(0, 10);
    const parsed = new Date(`${iso}T00:00:00Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === iso ? iso : null;
};

const addDays = (iso, n) => {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
};

/**
 * Nager.Date rows to ours: nationwide public holidays, plus, when a region is given, the public holidays of that region
 * (marked `regional`). Other regions' days are left out and counted.
 */
const nagerCodes = row => row?.subdivisionCodes ?? row?.counties ?? [];
const nagerYear = (code, year, fetchImpl) => upstream(
    `holidays:nager:v4:${code}:${year}`, `${NAGER}/Holidays/${code}/${year}`, fetchImpl,
);

function fromNager(rows, year, code, region) {
    if (!Array.isArray(rows)) return null;
    const want = region ? String(region).toUpperCase() : '';
    let regional = 0;
    const holidays = [];
    for (const r of rows) {
        const date = isoDay(r?.date);
        if (!date || !date.startsWith(String(year))) continue;
        if (r.countryCode && r.countryCode !== code) continue;
        const types = r.holidayTypes ?? r.types;
        if (!Array.isArray(types) || types.length === 0) continue;
        if (!types.includes('Public')) continue;
        const codes = nagerCodes(r);
        const subdivisions = Array.isArray(codes) ? codes.map(c => String(c).toUpperCase()) : [];
        const nationwide = (r.nationalHoliday ?? r.global) === true && subdivisions.length === 0;
        const mine = !nationwide && want && subdivisions.includes(want);
        if (!nationwide && !mine) { regional++; continue; }
        holidays.push({ date, name: String(r.name || r.localName || 'Public holiday'), localName: String(r.localName || r.name || ''), ...(mine ? { regional: true } : {}) });
    }
    return { holidays, regionalSkipped: regional };
}

/** OpenHolidays rows to ours (same rule as above); a multi-day holiday (up to a week) becomes one entry per day. */
function fromOpenHolidays(rows, year, region) {
    if (!Array.isArray(rows)) return null;
    const want = region ? String(region).toUpperCase() : '';
    let regional = 0;
    const holidays = [];
    for (const r of rows) {
        const start = isoDay(r?.startDate);
        if (!start) continue;
        if (r.type && r.type !== 'Public') continue;
        const subdivisions = Array.isArray(r.subdivisions) ? r.subdivisions.map(x => String(x?.code || x?.shortName || '').toUpperCase()) : [];
        const mine = r.nationwide === false && want && subdivisions.some(c => c === want || c.startsWith(`${want}-`));
        if (r.nationwide === false && !mine) { regional++; continue; }
        const names = Array.isArray(r.name) ? r.name : [];
        const en = names.find(n => String(n.language).toUpperCase() === 'EN') || names[0];
        const name = String(en?.text || 'Public holiday');
        const end = isoDay(r.endDate) || start;
        for (let i = 0, d = start; d <= end && i < 7; i++, d = addDays(start, i)) {
            if (d.startsWith(String(year))) holidays.push({ date: d, name, localName: name, ...(mine ? { regional: true } : {}) });
        }
    }
    return { holidays, regionalSkipped: regional };
}

/** Keeps the first entry per date and name, sorted by date. */
const tidy = holidays => {
    const seen = new Set();
    return holidays
        .filter(h => { const k = `${h.date}|${h.name}`; if (seen.has(k)) return false; seen.add(k); return true; })
        .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.name.localeCompare(b.name)));
};

/**
 * @returns {Promise<{ ok: true, countryCode: string, year: number, source: string, holidays: object[], regionalSkipped: number } | { ok: false, status: number, error: string }>}
 */
async function listHolidays(year, countryCode, { fetchImpl, region } = {}) {
    if (!isValidYear(year)) return { ok: false, status: 400, error: 'Year must be between 1970 and 2100' };
    if (!isValidCountryCode(countryCode)) return { ok: false, status: 400, error: 'Country must be a two-letter code' };
    if (region && !isValidRegion(region, countryCode)) return { ok: false, status: 400, error: 'Region must be a code like DE-BY within the country' };
    const code = String(countryCode).toUpperCase();
    const reg = region ? String(region).toUpperCase() : undefined;

    const response = (parsed, source, stale) => ({
        ok: true, countryCode: code, region: reg, year, source,
        holidays: tidy(parsed.holidays), regionalSkipped: parsed.regionalSkipped,
        coverage: reg && !parsed.holidays.some(h => h.regional) ? 'partial' : 'reported',
        stale: Boolean(stale),
    });
    const nager = await nagerYear(code, year, fetchImpl);
    const primary = nager.ok ? fromNager(nager.data, year, code, reg) : null;
    const hasPrimary = Boolean(primary?.holidays.length);
    if (!reg && hasPrimary && !nager.stale) return response(primary, 'nager', false);

    const url = `${OPEN_HOLIDAYS}/PublicHolidays?countryIsoCode=${code}&languageIsoCode=EN&validFrom=${year}-01-01&validTo=${year}-12-31`;
    const fallback = await upstream(`holidays:open:${year}:${code}`, url, fetchImpl);
    const secondary = fallback.ok ? fromOpenHolidays(fallback.data, year, reg) : null;
    if (reg && hasPrimary && !primary.holidays.some(h => h.regional)) {
        const regional = secondary?.holidays.filter(h => h.regional) ?? [];
        if (regional.length) return response({
            ...primary, holidays: [...primary.holidays, ...regional],
        }, 'nager+openholidays', nager.stale || fallback.stale);
    }
    if (secondary?.holidays.length && (!hasPrimary || (nager.stale && !fallback.stale))) {
        return response(secondary, 'openholidays', fallback.stale);
    }
    if (hasPrimary) return response(primary, 'nager', nager.stale);

    // Nager answers 404 for a country it does not know; both empty means there is nothing to add.
    const answered = (nager.ok || nager.status === 404) && (fallback.ok || fallback.status === 404);
    return answered
        ? { ok: false, status: 404, error: `No public holidays found for ${code} in ${year}` }
        : { ok: false, status: 502, error: 'The holiday services could not be reached. Try again later.' };
}

/** @returns {Promise<{ ok: true, countries: Array<{ code: string, name: string }> } | { ok: false, status: number, error: string }>} */
async function listCountries({ fetchImpl } = {}) {
    const nager = await upstream('holidays:nager:v4:countries', `${NAGER}/Countries/Available`, fetchImpl, 7 * DAY_MS);
    if (nager.ok && Array.isArray(nager.data) && nager.data.length > 0) {
        const countries = nager.data.filter(c => isValidCountryCode(c?.countryCode) && c.name).map(c => ({ code: String(c.countryCode).toUpperCase(), name: String(c.name) }));
        if (countries.length > 0) return { ok: true, countries: countries.sort((a, b) => a.name.localeCompare(b.name)) };
    }
    const fallback = await upstream('holidays:open:countries', `${OPEN_HOLIDAYS}/Countries?languageIsoCode=EN`, fetchImpl, 7 * DAY_MS);
    if (fallback.ok && Array.isArray(fallback.data)) {
        const countries = fallback.data
            .map(c => ({ code: String(c?.isoCode || '').toUpperCase(), name: String((c?.name || []).find(n => String(n.language).toUpperCase() === 'EN')?.text || c?.name?.[0]?.text || '') }))
            .filter(c => isValidCountryCode(c.code) && c.name);
        if (countries.length > 0) return { ok: true, countries: countries.sort((a, b) => a.name.localeCompare(b.name)) };
    }
    return { ok: false, status: 502, error: 'The holiday services could not be reached. Try again later.' };
}

/**
 * A country's regions (ISO 3166-2 subdivisions) for regional holidays: names from OpenHolidays; when it does not know the
 * country, the region codes Nager.Date uses in this year's holidays (named by their code).
 * @returns {Promise<{ ok: true, regions: Array<{ code: string, name: string }> } | { ok: false, status: number, error: string }>}
 */
async function listRegions(countryCode, { fetchImpl, year = new Date().getFullYear() } = {}) {
    if (!isValidCountryCode(countryCode)) return { ok: false, status: 400, error: 'Country must be a two-letter code' };
    const code = String(countryCode).toUpperCase();
    const open = await upstream(`holidays:open:regions:${code}`, `${OPEN_HOLIDAYS}/Subdivisions?countryIsoCode=${code}&languageIsoCode=EN`, fetchImpl, 7 * DAY_MS);
    if (open.ok && Array.isArray(open.data) && open.data.length > 0) {
        const regions = open.data
            .map(r => ({ code: String(r?.isoCode || r?.code || '').toUpperCase(), name: String((r?.name || []).find(n => String(n.language).toUpperCase() === 'EN')?.text || r?.name?.[0]?.text || '') }))
            .filter(r => isValidRegion(r.code, code) && r.name);
        if (regions.length > 0) return { ok: true, regions: regions.sort((a, b) => a.name.localeCompare(b.name)) };
    }
    const nager = await nagerYear(code, year, fetchImpl);
    if (nager.ok && Array.isArray(nager.data)) {
        const codes = new Set();
        for (const row of nager.data) {
            const subdivisions = nagerCodes(row);
            if (!Array.isArray(subdivisions)) continue;
            for (const c of subdivisions) if (isValidRegion(c, code)) codes.add(c.toUpperCase());
        }
        return { ok: true, regions: [...codes].sort().map(c => ({ code: c, name: c })) };
    }
    return nager.status === 404 || open.status === 404 ? { ok: true, regions: [] } : { ok: false, status: 502, error: 'The holiday services could not be reached. Try again later.' };
}

/** Express handlers (mounted under /api/proxy/holidays; the whole /api is behind the session token). */
const handleCountries = async (req, res) => {
    const r = await listCountries();
    if (!r.ok) return res.status(r.status).json({ error: r.error });
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.json({ countries: r.countries });
};
const handleHolidays = async (req, res) => {
    const region = typeof req.query?.region === 'string' && req.query.region ? req.query.region : undefined;
    const r = await listHolidays(Number(req.params.year), req.params.countryCode, { region });
    if (!r.ok) return res.status(r.status).json({ error: r.error });
    res.setHeader('Cache-Control', 'private, max-age=3600');
    return res.json({ countryCode: r.countryCode, region: r.region, year: r.year, source: r.source, holidays: r.holidays, regionalSkipped: r.regionalSkipped, coverage: r.coverage, stale: r.stale });
};
const handleRegions = async (req, res) => {
    const r = await listRegions(req.params.countryCode);
    if (!r.ok) return res.status(r.status).json({ error: r.error });
    res.setHeader('Cache-Control', 'private, max-age=86400');
    return res.json({ regions: r.regions });
};

module.exports = { listHolidays, listCountries, listRegions, handleCountries, handleHolidays, handleRegions, fromNager, fromOpenHolidays, isValidYear, isValidCountryCode, isValidRegion };
