/** Shared browser/server normalization of saved public holidays and their observed civil dates. */
const asDate = iso => new Date(`${iso}T00:00:00Z`);
const valid = iso => /^\d{4}-\d{2}-\d{2}$/.test(iso) && Number.isFinite(asDate(iso).getTime()) &&
    asDate(iso).toISOString().slice(0, 10) === iso;
const isWeekend = (iso, workingDays) => !workingDays.includes(asDate(iso).getUTCDay());

export const observedDate = (date, rule, workingDays, taken) => {
    if (!valid(date) || rule !== 'monday' || !workingDays.length || !isWeekend(date, workingDays)) return date;
    let iso = date;
    for (let i = 0; i < 31 && (isWeekend(iso, workingDays) || taken?.has(iso)); i++) {
        const next = asDate(iso);
        next.setUTCDate(next.getUTCDate() + 1);
        iso = next.toISOString().slice(0, 10);
    }
    return iso;
};

export function resolveHolidayDays(configs, rule, workingDays) {
    const byIdentity = new Map();
    for (const config of configs || []) {
        if (!config || !Array.isArray(config.holidays)) continue;
        for (const day of config.holidays) {
            if (!day || !valid(day.date) || typeof day.name !== 'string' || !day.name.trim()) continue;
            const key = `${day.date}|${day.name.trim().toLowerCase()}`;
            const candidate = {
                ...day, configId: config.id, observed: day.date, countryName: config.countryName || '',
                calendarYear: config.year, counted: day.isIncluded !== false,
            };
            const existing = byIdentity.get(key);
            // An explicit switch-off takes precedence over an included copy of the same holiday.
            if (!existing || Number(candidate.counted) < Number(existing.counted) ||
                (candidate.counted === existing.counted && config.id.localeCompare(existing.configId) < 0)) {
                byIdentity.set(key, candidate);
            }
        }
    }

    const all = [...byIdentity.values()].sort((a, b) => a.date.localeCompare(b.date) || a.name.localeCompare(b.name));
    const onWeekend = h => workingDays.length > 0 && isWeekend(h.date, workingDays);
    const taken = new Set(all.filter(day => day.counted && !onWeekend(day)).map(day => day.date));
    const observed = all.map(day => {
        if (!onWeekend(day)) return day;
        if (rule === 'lieu' && day.counted) return { ...day, inLieu: true };
        if (rule !== 'monday') return day;
        const iso = observedDate(day.date, rule, workingDays, taken);
        if (day.counted) taken.add(iso);
        return { ...day, observed: iso };
    });
    const once = new Set();
    return observed.filter(day => {
        const key = `${day.observed}|${day.name}`;
        if (once.has(key)) return false;
        once.add(key);
        return true;
    }).sort((a, b) => a.observed.localeCompare(b.observed));
}
