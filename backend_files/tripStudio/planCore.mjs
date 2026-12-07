// Trip Studio planner (docs/TRIP_STUDIO.md, phase 2, D-13): WanderEngine.
//
// Turns a draft (destinations with nights, places marked Must do or Save, pins) and a brief (dates, pace, travellers)
// into a day-by-day plan, using only what the installed pack says. Plain, dependency-free ES module like packCore.mjs:
// the server, the app and local mode run the same code. Deterministic: no clock and no randomness inside, "today" is
// never read, and every tie breaks on stable ids. Nothing here is destination-specific.
//
// Honesty rules: a fact the pack does not give stays unknown and is said to be unknown. Travel times between places are
// straight-line estimates and are labelled as such until real routing replaces them. Nothing is booked or priced.
import { isSeasonGated, seasonStatusOnDate, seasonStatusInRange, climateForMonth } from './packCore.mjs';

export const PACES = Object.freeze({
    relaxed: { label: 'Relaxed', hours: 5 },
    balanced: { label: 'Balanced', hours: 7 },
    intensive: { label: 'Intensive', hours: 9 },
});

// How a stay between two bases is estimated until routing gives a real time: the straight line stretched by 1.2 at
// 120 km/h (rail, decision 112 in UI_UX_DESIGN_REFERENCE.md), plus an hour for getting to and from stations. Short
// hops (under 15 km) count as local travel, 0.75 h.
const TRANSFER = { stretch: 1.2, kmh: 120, overheadH: 1, localKm: 15, localH: 0.75 };
// Moving between places inside a day: the straight line stretched by 1.4 at 4.5 km/h on foot up to 2 km, else 25 km/h
// by local transport, plus 10 minutes. Summed per day and shown as an estimate.
const LOCAL = { stretch: 1.4, walkKmh: 4.5, walkMaxKm: 2, transitKmh: 25, overheadH: 1 / 6 };
// While filling days, each visit also reserves this much for getting there (the real sum is worked out afterwards).
const MOVE_ALLOW = 0.5;

const PRIORITY_RANK = { iconic: 0, highlight: 1, standard: 2, 'hidden-gem': 3 };
const STATE_RANK = { must: 0, saved: 1 };
const DAY_MS = 86400000;
const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const OSM_DAYS = { Su: 0, Mo: 1, Tu: 2, We: 3, Th: 4, Fr: 5, Sa: 6 };
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// ---------------------------------------------------------------------------------------------------------------- dates

const isIso = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`));
const toT = (iso) => Date.parse(`${iso}T00:00:00Z`);
const fromT = (t) => new Date(t).toISOString().slice(0, 10);
export const addDays = (iso, n) => fromT(toT(iso) + n * DAY_MS);
export const daysBetween = (a, b) => Math.round((toT(b) - toT(a)) / DAY_MS);
const weekday = (iso) => new Date(toT(iso)).getUTCDay();
const monthOf = (iso) => Number(iso.slice(5, 7));
const mmdd = (iso) => iso.slice(5);

// ----------------------------------------------------------------------------------------------------------- distances

const rad = Math.PI / 180;
export const km = (a, b) => {
    if (!a || !b || a.lat == null || a.lon == null || b.lat == null || b.lon == null) return null;
    const dLat = (b.lat - a.lat) * rad;
    const dLon = (b.lon - a.lon) * rad;
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
};
const round1 = (n) => Math.round(n * 10) / 10;
const BASIS_WORD = { own: 'your time', routed: 'routed, estimate', estimate: 'straight-line estimate', unknown: 'assumed' };
/** "45 min", "1 h 30", "4 h". */
export const hoursText = (h) => {
    if (h < 1) return `${Math.round(h * 60)} min`;
    const whole = Math.floor(h);
    const min = Math.round((h - whole) * 60);
    return min ? `${whole} h ${min}` : `${whole} h`;
};
const quarter = (h) => Math.round(h * 4) / 4;

/** A straight-line transfer estimate between two points, labelled. null when either has no position. */
export const transferEstimate = (a, b) => {
    const d = km(a, b);
    if (d == null) return null;
    if (d < TRANSFER.localKm) return { km: round1(d), hours: TRANSFER.localH, basis: 'estimate', note: 'Short local hop (straight line under 15 km)' };
    const hours = quarter((d * TRANSFER.stretch) / TRANSFER.kmh + TRANSFER.overheadH);
    return { km: round1(d), hours, basis: 'estimate', note: 'Straight line x 1.2 at 120 km/h plus 1 h; not a timetable' };
};

/** The key of a pair of destinations, the same both ways. */
export const pairKey = (a, b) => (a < b ? `${a}|${b}` : `${b}|${a}`);

// Routed legs: rail is timed from the length of track at the 120 km/h average (OpenRailRouting's own times are for
// freight and local trains), road from the routing engine's driving time; both plus the station or parking hour.
const routedEstimate = (route) => {
    if (!route || !Number.isFinite(route.km) || route.km <= 0) return null;
    if (route.mode === 'rail') {
        return { km: round1(route.km), hours: quarter(route.km / TRANSFER.kmh + TRANSFER.overheadH), basis: 'routed', mode: 'rail', note: `${Math.round(route.km)} km of track (OpenRailRouting) at 120 km/h plus 1 h; not a timetable` };
    }
    if (route.mode === 'road' && Number.isFinite(route.minutes)) {
        return { km: round1(route.km), hours: quarter(route.minutes / 60 + 0.25), basis: 'routed', mode: 'road', note: `${Math.round(route.km)} km by road, ${hoursText(route.minutes / 60)} driving (OpenStreetMap routing) plus 15 min` };
    }
    return null;
};

/**
 * The time between two destinations: the person's own time first, then a routed leg for the brief's way of travel,
 * then the straight-line estimate. Every answer says which it is.
 */
export const legEstimate = (a, b, { routes, own, travel } = {}) => {
    const key = pairKey(a.id, b.id);
    const mine = own?.get(key);
    if (mine && Number.isFinite(mine.hours) && mine.hours >= 0) {
        const d = km(a, b);
        return { km: d == null ? null : round1(d), hours: quarter(mine.hours), basis: 'own', note: 'Your time' };
    }
    const routed = routedEstimate(routes?.get(`${travel}|${key}`));
    if (routed) return routed;
    return transferEstimate(a, b);
};

const localHop = (a, b) => {
    const d = km(a, b);
    if (d == null) return 0;
    const road = d * LOCAL.stretch;
    return road / (road <= LOCAL.walkMaxKm ? LOCAL.walkKmh : LOCAL.transitKmh) + LOCAL.overheadH;
};

// -------------------------------------------------------------------------------------------------------- opening hours

const DAY_RE = /^(Mo|Tu|We|Th|Fr|Sa|Su)(?:-(Mo|Tu|We|Th|Fr|Sa|Su))?$/;
const MONTH_PREFIX = new RegExp(`^(?:(?:${MONTHS.join('|')})(?: \\d{1,2})?(?:-(?:(?:${MONTHS.join('|')})(?: \\d{1,2})?|\\d{1,2}))?)(?:,(?:${MONTHS.join('|')})(?: \\d{1,2})?(?:-(?:(?:${MONTHS.join('|')})(?: \\d{1,2})?|\\d{1,2}))?)*\\s+`);
const DATE_RANGE = new RegExp(`^(${MONTHS.join('|')}) (\\d{1,2})(?:-(?:(${MONTHS.join('|')}) )?(\\d{1,2}))?$`);

const expandDays = (sel) => {
    const out = new Set();
    for (const part of sel.split(',')) {
        const p = part.trim();
        if (p === 'PH' || p === 'SH') continue;
        const m = DAY_RE.exec(p);
        if (!m) return null;
        const a = OSM_DAYS[m[1]];
        const b = m[2] ? OSM_DAYS[m[2]] : a;
        for (let d = a, n = 0; n < 7; d = (d + 1) % 7, n++) { out.add(d); if (d === b) break; }
    }
    return out;
};

/**
 * Reads the weekdays a place is open from an OpenStreetMap opening_hours value, for planning only (not for a door
 * time). Returns { open: Set<weekday> | null, closedDates: [{ start: 'MM-DD', end: 'MM-DD' }], text } where open null
 * means unknown (syntax this reader does not follow). Month-limited rules count a weekday as open if it is open in any
 * month; dated "off" rules (such as New Year) become closed dates.
 */
export const readOpeningHours = (osm) => {
    const text = typeof osm === 'string' ? osm.trim() : '';
    if (!text) return { open: null, closedDates: [], text };
    if (text === '24/7') return { open: new Set([0, 1, 2, 3, 4, 5, 6]), closedDates: [], text };
    const open = new Set();
    const off = new Set();
    const closedDates = [];
    let anyRule = false;
    for (const raw of text.split(';')) {
        let rule = raw.trim().replace(/\s*"[^"]*"\s*/g, ' ').replace(/,\s+(?=(Mo|Tu|We|Th|Fr|Sa|Su|PH|SH)\b)/g, ',').trim();
        if (!rule) continue;
        const isOff = /\boff$|\bclosed$/.test(rule);
        const body = rule.replace(/\s*\b(off|closed)$/, '').trim();
        // A dated closure: "Dec 29-Jan 01 off", "Dec 29-31 off".
        const dr = DATE_RANGE.exec(body);
        if (isOff && dr) {
            const m1 = MONTHS.indexOf(dr[1]) + 1;
            const m2 = dr[3] ? MONTHS.indexOf(dr[3]) + 1 : m1;
            const d2 = dr[4] ? Number(dr[4]) : Number(dr[2]);
            const pad = (n) => String(n).padStart(2, '0');
            closedDates.push({ start: `${pad(m1)}-${pad(Number(dr[2]))}`, end: `${pad(m2)}-${pad(d2)}` });
            continue;
        }
        rule = body.replace(MONTH_PREFIX, '').trim();
        const [first, ...rest] = rule.split(/\s+/);
        if (!first) { if (isOff) return { open: null, closedDates, text }; continue; }
        const days = /^\d/.test(first) ? new Set([0, 1, 2, 3, 4, 5, 6]) : expandDays(first);
        if (!days) return { open: null, closedDates, text };
        if (!isOff && /^\d/.test(first) === false && rest.length === 0) return { open: null, closedDates, text };
        anyRule = true;
        for (const d of days) (isOff ? off : open).add(d);
    }
    if (!anyRule) return { open: null, closedDates, text };
    // Only "off" rules ("Su off") say nothing about the other days.
    if (open.size === 0) return { open: null, closedDates, text };
    for (const d of off) open.delete(d);
    return { open, closedDates, text };
};

const nightsText = (n) => `${n} ${n === 1 ? 'night' : 'nights'}`;

const inMmddRange = (md, r) => (r.start <= r.end ? md >= r.start && md <= r.end : md >= r.start || md <= r.end);

/** 'open' | 'closed' | 'unknown' for a date, with the reason. */
export const openOnDate = (hours, iso) => {
    if (!hours || hours.open == null) {
        if (hours?.closedDates?.some(r => inMmddRange(mmdd(iso), r))) return { status: 'closed', reason: 'closed on these dates (OpenStreetMap)' };
        return { status: 'unknown', reason: hours?.text ? 'hours not readable here; check before you go' : 'hours unknown' };
    }
    if (hours.closedDates.some(r => inMmddRange(mmdd(iso), r))) return { status: 'closed', reason: 'closed on these dates (OpenStreetMap)' };
    if (!hours.open.has(weekday(iso))) return { status: 'closed', reason: `closed on ${WEEKDAY_NAMES[weekday(iso)]}s (OpenStreetMap)` };
    return { status: 'open', reason: 'open that day (OpenStreetMap)' };
};

// -------------------------------------------------------------------------------------------------------------- brief

/**
 * The trip's dates from a brief: start + end, or start + nights, or nights from the draft. A month without dates is
 * not enough to plan days: the caller asks for date windows first (dateWindows).
 */
export const tripDates = (brief, draftNights) => {
    const start = isIso(brief?.start) ? brief.start : null;
    if (!start) return null;
    let nights = null;
    if (isIso(brief?.end) && brief.end >= start) nights = daysBetween(start, brief.end);
    else if (Number.isInteger(brief?.nights) && brief.nights >= 0) nights = brief.nights;
    else if (draftNights > 0) nights = draftNights;
    if (nights == null) return null;
    nights = Math.min(nights, 90);
    return { start, end: addDays(start, nights), nights };
};

const paceOf = (brief) => (PACES[brief?.pace] ? brief.pace : 'balanced');

// ------------------------------------------------------------------------------------------------------ catalog index

const indexCatalog = (catalog) => ({
    destinations: new Map((catalog.destinations || []).map(d => [d.id, d])),
    places: new Map((catalog.places || []).map(p => [p.id, p])),
    seasons: new Map((catalog.seasons || []).map(s => [s.id, s])),
    climate: new Map((catalog.climate || []).map(c => [c.destinationId, c])),
});

const typicalHours = (place) => {
    const d = place?.duration;
    if (!d || !Number.isFinite(d.typical)) return { hours: 2, known: false };
    // Durations are stored in minutes unless their unit says hours or days.
    const unit = d.unit || 'minutes';
    const h = unit === 'hours' ? d.typical : unit === 'days' ? d.typical * 8 : d.typical / 60;
    return { hours: Math.max(0.5, quarter(h)), known: true };
};

// --------------------------------------------------------------------------------------------------------- stays

/**
 * Which chosen destinations are stays and which are day trips. A destination that is only a day trip ("daytrip"), or a
 * "both" destination the draft gives 0 nights, becomes a day trip from the nearest chosen base it lists in dayTripFrom
 * (else the nearest chosen base within 150 km). One with no base nearby becomes a stay of its own.
 */
const splitStays = (draftDests, idx) => {
    const chosen = draftDests.filter(d => idx.destinations.has(d.id));
    const missing = draftDests.filter(d => !idx.destinations.has(d.id)).map(d => d.id);
    const isBase = (d) => {
        const dest = idx.destinations.get(d.id);
        if (dest.kind === 'base') return true;
        if (dest.kind === 'both') return d.nights > 0;
        return false;
    };
    const bases = chosen.filter(isBase);
    const dayTrips = [];
    for (const d of chosen.filter(x => !isBase(x))) {
        const dest = idx.destinations.get(d.id);
        const listed = bases.filter(b => (dest.dayTripFrom || []).includes(b.id));
        const pool = listed.length ? listed : bases.filter(b => (km(dest, idx.destinations.get(b.id)) ?? Infinity) <= 150);
        const from = [...pool].sort((a, b) => (km(dest, idx.destinations.get(a.id)) ?? Infinity) - (km(dest, idx.destinations.get(b.id)) ?? Infinity) || a.id.localeCompare(b.id))[0];
        if (from) dayTrips.push({ id: d.id, from: from.id, reason: listed.length ? `a day trip from ${idx.destinations.get(from.id).name} (the pack lists it as one)` : `a day trip from ${idx.destinations.get(from.id).name}, the nearest base (${Math.round(km(dest, idx.destinations.get(from.id)))} km straight line)` });
        else bases.push({ ...d, nights: Math.max(1, d.nights), promoted: true });
    }
    return { bases, dayTrips, missing };
};

/** Orders stays: the draft's order, or nearest-next from the first stay. */
const orderStays = (bases, idx, route = 'nearest') => {
    if (route === 'draft' || bases.length < 3) return [...bases];
    const left = [...bases.slice(1)];
    const out = [bases[0]];
    while (left.length) {
        const here = idx.destinations.get(out[out.length - 1].id);
        left.sort((a, b) => (km(here, idx.destinations.get(a.id)) ?? Infinity) - (km(here, idx.destinations.get(b.id)) ?? Infinity) || a.id.localeCompare(b.id));
        out.push(left.shift());
    }
    return out;
};

/**
 * Shares the trip's nights among the stays. Each stay asks for its draft nights (or the pack's typical stay), raised to
 * what its chosen places need at this pace; the total is then fitted to the trip's nights by largest remainder, never
 * below 1 night per stay (the pack's minimum when that is lower than the share). Returns nights and a reason per stay.
 */
const allocateNights = (stays, totalNights, needHours, idx, paceHours) => {
    if (stays.length === 0) return [];
    const want = stays.map(s => {
        const dest = idx.destinations.get(s.id);
        const asked = Number.isFinite(s.nights) && s.nights > 0 ? s.nights : Math.max(1, Math.round(dest?.stay?.typical ?? 1));
        const needDays = Math.ceil((needHours.get(s.id) || 0) / paceHours);
        return { id: s.id, asked, needDays, want: Math.max(asked, needDays - 1, 1) };
    });
    const sum = want.reduce((n, w) => n + w.want, 0);
    if (totalNights == null || totalNights === sum) {
        return want.map(w => ({ id: w.id, nights: w.want, reason: w.want > w.asked ? `${nightsText(w.want)}: your places here need about ${w.needDays} days at this pace (you set ${w.asked})` : `${nightsText(w.want)}, as set in the draft` }));
    }
    const floor = Math.min(1, Math.floor(totalNights / stays.length));
    const spare = Math.max(0, totalNights - floor * stays.length);
    const extra = want.map(w => Math.max(0, w.want - floor));
    const extraSum = extra.reduce((n, x) => n + x, 0) || 1;
    const shares = extra.map(x => (x / extraSum) * spare);
    const nights = shares.map(s => floor + Math.floor(s));
    let left = totalNights - nights.reduce((n, x) => n + x, 0);
    const order = shares.map((s, i) => ({ i, r: s - Math.floor(s) })).sort((a, b) => b.r - a.r || a.i - b.i);
    for (let k = 0; left > 0 && order.length; k = (k + 1) % order.length, left--) nights[order[k].i]++;
    return want.map((w, i) => ({
        id: w.id, nights: nights[i],
        reason: nights[i] === w.want ? nightsText(nights[i]) : `${nightsText(nights[i])} of the ${w.want} it asks for, shared to fit ${totalNights} nights (by what each stay asks for)`,
    }));
};

// ------------------------------------------------------------------------------------------------------- scheduling

const placeLabel = (p) => p.name || p.id;

/** Why a place can or cannot go on a date: season, then opening days. */
const dayFit = (place, iso, idx, hours) => {
    const notes = [];
    let ok = true;
    let rank = 0;
    if (isSeasonGated(place)) {
        const ids = [...(place.seasons || []), ...(place.events || [])];
        let best = null;
        for (const id of ids) {
            const s = idx.seasons.get(id);
            if (!s) continue;
            const st = seasonStatusOnDate(s, iso);
            const order = { in: 0, edge: 1, unknown: 2, out: 3 }[st.status];
            if (!best || order < best.order) best = { order, st, label: s.label };
        }
        if (best) {
            if (best.st.status === 'out') { ok = false; notes.push(`${best.label}: ${best.st.reason}`); }
            else if (best.st.status === 'edge') { rank += 2; notes.push(`${best.label} may be on (${best.st.reason})`); }
            else if (best.st.status === 'unknown') { rank += 3; notes.push(`${best.label}: ${best.st.reason}`); }
            else notes.push(`${best.label}: ${best.st.reason}`);
        }
    }
    const open = openOnDate(hours, iso);
    if (open.status === 'closed') { ok = false; notes.push(open.reason); }
    else if (open.status === 'unknown') rank += 1;
    return { ok, rank, notes, open: open.status };
};

/**
 * Plans the trip. input: { brief, destinations: [{ id, nights }], items: [{ placeId, state }], pins: [{ placeId, date }] }.
 * catalog: { destinations, places, seasons, climate } of the draft's pack. Returns stays, transfers, days, what was left
 * out and why, and warnings. Every list is in a stable order.
 */
export const planTrip = (input, catalog, options = {}) => {
    const idx = indexCatalog(catalog);
    const brief = input?.brief || {};
    const pace = PACES[options.pace] ? options.pace : paceOf(brief);
    const paceHours = PACES[pace].hours;
    const draftDests = (input?.destinations || []).filter(d => d && typeof d.id === 'string');
    const draftNights = draftDests.reduce((n, d) => n + (Number.isFinite(d.nights) ? d.nights : 0), 0);
    const dates = tripDates(brief, draftNights);
    const warnings = [];
    if (!dates) return { ok: false, pace, error: 'needs-dates', message: 'Choose dates (or a start date and nights) to plan the days.' };
    if (draftDests.length === 0) return { ok: false, pace, error: 'needs-destinations', message: 'Add at least one destination to the draft.' };

    const { bases, dayTrips, missing } = splitStays(draftDests, idx);
    for (const id of missing) warnings.push({ kind: 'missing', message: `A destination in the draft is not in the installed pack (${id}).` });
    if (bases.length === 0) return { ok: false, pace, error: 'needs-base', message: 'None of the draft destinations can be a stay.' };
    const baseOf = new Map(bases.map(b => [b.id, b.id]));
    for (const t of dayTrips) baseOf.set(t.id, t.from);

    // The places to plan: Must do and Save, not Skip, in a destination of the plan.
    const chosen = [];
    const leftOut = [];
    for (const item of input?.items || []) {
        if (!item || (item.state !== 'must' && item.state !== 'saved')) continue;
        const place = idx.places.get(item.placeId);
        if (!place) { leftOut.push({ placeId: item.placeId, name: item.name || item.placeId, state: item.state, reason: 'not in the installed pack' }); continue; }
        if (!baseOf.has(place.destinationId)) { leftOut.push({ placeId: place.id, name: placeLabel(place), state: item.state, destinationId: place.destinationId, reason: `${idx.destinations.get(place.destinationId)?.name || 'Its destination'} is not in the draft` }); continue; }
        chosen.push({ place, state: item.state, ...typicalHours(place), openingHours: readOpeningHours(place.openingHours?.osm) });
    }

    // Hours each stay's places need, day-trip places counted at their base.
    const needHours = new Map();
    for (const c of chosen) {
        const b = baseOf.get(c.place.destinationId);
        needHours.set(b, (needHours.get(b) || 0) + c.hours);
    }
    const legOpts = {
        travel: brief.travel === 'road' ? 'road' : 'rail',
        routes: new Map(Object.entries(input?.routes && typeof input.routes === 'object' ? input.routes : {})),
        own: new Map((input?.transferTimes || []).filter(t => t && typeof t.from === 'string' && typeof t.to === 'string').map(t => [pairKey(t.from, t.to), t])),
    };
    const route = brief.route === 'draft' ? 'draft' : 'nearest';
    const ordered = orderStays(bases, idx, route);
    const alloc = allocateNights(ordered, dates.nights, needHours, idx, paceHours);

    // Stays with dates, and the transfers between them.
    const stays = [];
    const transfers = [];
    let cursor = dates.start;
    alloc.forEach((a, i) => {
        const dest = idx.destinations.get(a.id);
        stays.push({ destinationId: a.id, name: dest.name, countryCode: dest.countryCode ?? null, lat: dest.lat ?? null, lon: dest.lon ?? null, nights: a.nights, from: cursor, to: addDays(cursor, a.nights), reason: a.reason, dayTrips: dayTrips.filter(t => t.from === a.id).map(t => { const td = idx.destinations.get(t.id); return { destinationId: t.id, name: td.name, lat: td.lat ?? null, lon: td.lon ?? null, reason: t.reason }; }) });
        if (i > 0) {
            const prev = idx.destinations.get(alloc[i - 1].id);
            const est = legEstimate(prev, dest, legOpts);
            transfers.push({ from: prev.id, to: dest.id, date: cursor, ...(est || { km: null, hours: 2, basis: 'unknown', note: 'No position for one of the places; 2 h assumed' }) });
        }
        cursor = addDays(cursor, a.nights);
    });
    if (route === 'nearest' && ordered.some((b, i) => b.id !== bases[i].id)) warnings.push({ kind: 'route', message: `Stays reordered by distance from ${stays[0].name}, so less time goes on transfers. Pick "Keep my order" to use the draft's order.` });

    // Days: arrival and departure days are half days; a transfer takes its estimated hours off the day it happens.
    const days = [];
    for (let i = 0; i <= dates.nights; i++) {
        const iso = addDays(dates.start, i);
        const stay = stays.find(s => iso >= s.from && iso < s.to) || stays[stays.length - 1];
        const transfer = transfers.find(t => t.date === iso) || null;
        let capacity = paceHours;
        const notes = [];
        if (i === 0) { capacity = paceHours / 2; notes.push('Arrival day: half a day'); }
        if (i === dates.nights) { capacity = Math.min(capacity, paceHours / 2); notes.push('Departure day: half a day'); }
        if (transfer) { capacity = Math.max(0, capacity - transfer.hours); notes.push(`Travel to ${idx.destinations.get(transfer.to).name}, about ${hoursText(transfer.hours)} (${BASIS_WORD[transfer.basis] || 'estimate'})`); }
        days.push({ date: iso, weekday: WEEKDAY_NAMES[weekday(iso)], base: stay.destinationId, dayTrip: null, capacity: quarter(capacity), used: 0, travel: 0, items: [], notes });
    }

    // Order of placing: pinned first, then the places with the fewest possible days, Must do before Save, then priority.
    const candidates = chosen.map(c => {
        const base = baseOf.get(c.place.destinationId);
        const isTrip = base !== c.place.destinationId;
        const fits = days.map(d => (d.base === base ? dayFit(c.place, d.date, idx, c.openingHours) : null));
        const pin = (input?.pins || []).find(p => p && p.placeId === c.place.id && isIso(p.date));
        return { ...c, base, isTrip, fits, pin: pin?.date || null, possible: fits.filter(f => f?.ok).length };
    });
    candidates.sort((a, b) => (a.pin ? 0 : 1) - (b.pin ? 0 : 1) || a.possible - b.possible || STATE_RANK[a.state] - STATE_RANK[b.state]
        || (PRIORITY_RANK[a.place.priority] ?? 9) - (PRIORITY_RANK[b.place.priority] ?? 9) || a.place.id.localeCompare(b.place.id));

    // A day trip takes a whole day at its base; its round trip is subtracted once.
    const tripDayOf = new Map();
    const reserveTripDay = (c) => {
        if (tripDayOf.has(c.place.destinationId)) return tripDayOf.get(c.place.destinationId);
        const dest = idx.destinations.get(c.place.destinationId);
        const est = legEstimate(idx.destinations.get(c.base), dest, legOpts) || { hours: 2, km: null };
        const options2 = days.map((d, i) => ({ d, i })).filter(({ d, i }) => d.base === c.base && !d.dayTrip && d.items.length === 0 && c.fits[i]?.ok && d.capacity - est.hours * 2 >= c.hours + MOVE_ALLOW);
        options2.sort((x, y) => (c.fits[x.i].rank - c.fits[y.i].rank) || (y.d.capacity - x.d.capacity) || x.i - y.i);
        const pick = options2[0];
        if (!pick) return null;
        pick.d.dayTrip = { destinationId: dest.id, name: dest.name, hours: est.hours * 2, km: est.km, basis: est.basis ?? 'unknown', note: est.note ?? null };
        pick.d.capacity = quarter(pick.d.capacity - est.hours * 2);
        pick.d.notes.push(`Day trip to ${dest.name}, about ${hoursText(est.hours)} each way (${BASIS_WORD[est.basis] || 'estimate'})`);
        tripDayOf.set(dest.id, pick.i);
        return pick.i;
    };

    const placed = [];
    const itemOf = new Map();
    for (const c of candidates) {
        // A site chosen together with one of its seasonal variants (the walk and the walk in bloom) is one visit.
        const variant = !c.pin && [...itemOf.values()].find(it => idx.places.get(it.placeId)?.parentId === c.place.id);
        if (variant) {
            variant.why.push(`Also covers ${placeLabel(c.place)}`);
            placed.push(c.place.id);
            continue;
        }
        const why = [c.state === 'must' ? 'Must do' : 'Saved'];
        let dayIndex = null;
        if (c.pin) {
            dayIndex = days.findIndex(d => d.date === c.pin);
            if (dayIndex < 0) { warnings.push({ kind: 'pin', placeId: c.place.id, message: `${placeLabel(c.place)} is pinned to ${c.pin}, outside the trip.` }); dayIndex = null; }
            else {
                why.push('Pinned by you');
                if (days[dayIndex].base !== c.base) warnings.push({ kind: 'pin', placeId: c.place.id, message: `${placeLabel(c.place)} is pinned to ${c.pin}, when you stay in ${idx.destinations.get(days[dayIndex].base).name}.` });
                const f = c.fits[dayIndex] || dayFit(c.place, c.pin, idx, c.openingHours);
                if (!f.ok) warnings.push({ kind: 'pin', placeId: c.place.id, message: `${placeLabel(c.place)} on ${c.pin}: ${f.notes.join('; ')}.` });
            }
        }
        if (dayIndex == null && !c.pin) {
            if (c.isTrip) {
                const t = reserveTripDay(c);
                if (t != null && days[t].capacity - days[t].used >= c.hours + MOVE_ALLOW) dayIndex = t;
                if (t != null) why.push(`On the day trip to ${idx.destinations.get(c.place.destinationId).name}`);
            } else {
                // The day that fits best: allowed and with room; then the surest season and hours; then a mix of
                // closeness to what is already planned that day and how full the day is, so days fill evenly; earliest.
                let best = null;
                days.forEach((d, i) => {
                    const f = c.fits[i];
                    if (!f?.ok || d.dayTrip || d.capacity - d.used < c.hours + MOVE_ALLOW) return;
                    const located = d.items.filter(it => it.lat != null && it.lon != null);
                    const centre = located.length ? located.reduce((acc, it) => ({ lat: acc.lat + it.lat / located.length, lon: acc.lon + it.lon / located.length }), { lat: 0, lon: 0 }) : null;
                    const near = centre && c.place.lat != null ? km(centre, c.place) : null;
                    const cost = f.rank * 100 + (near == null ? 6 : Math.min(near, 12) / 2) + (d.used / Math.max(0.5, d.capacity)) * 8;
                    if (!best || cost < best.cost - 1e-9) best = { i, cost };
                });
                if (best) dayIndex = best.i;
            }
        }
        if (dayIndex == null) {
            const reason = c.possible === 0
                ? (c.fits.filter(Boolean).flatMap(f => f.notes)[0] ? `no day of your stay fits: ${[...new Set(c.fits.filter(Boolean).flatMap(f => f.notes))].slice(0, 2).join('; ')}` : 'no day of your stay is free for it')
                : `not enough time at a ${PACES[pace].label.toLowerCase()} pace`;
            leftOut.push({ placeId: c.place.id, name: placeLabel(c.place), state: c.state, destinationId: c.place.destinationId, reason });
            continue;
        }
        const d = days[dayIndex];
        const f = c.fits[dayIndex] || dayFit(c.place, d.date, idx, c.openingHours);
        why.push(...f.notes);
        if (c.state === 'must' && c.place.priority === 'iconic') why.push('Iconic');
        if (!c.known) why.push('Time to allow is not in the pack: 2 h assumed');
        if (f.open === 'unknown') why.push(c.place.openingHours?.osm ? `Hours: ${c.place.openingHours.osm} (check before you go)` : 'Hours unknown');
        const entry = { placeId: c.place.id, name: placeLabel(c.place), state: c.state, priority: c.place.priority ?? null, destinationId: c.place.destinationId, hours: c.hours, lat: c.place.lat ?? null, lon: c.place.lon ?? null, booking: c.place.booking ?? null, why };
        d.items.push(entry);
        itemOf.set(c.place.id, entry);
        d.used = quarter(d.used + c.hours + MOVE_ALLOW);
        d.reserved = (d.reserved || 0) + MOVE_ALLOW;
        placed.push(c.place.id);
    }

    // Visit order inside each day: nearest next from the stay (or the day trip's town), then local travel time.
    for (const d of days) {
        const start = idx.destinations.get(d.dayTrip?.destinationId || d.base);
        const left = [...d.items];
        const out = [];
        let here = start;
        while (left.length) {
            left.sort((a, b) => (km(here, a) ?? 1e9) - (km(here, b) ?? 1e9) || a.placeId.localeCompare(b.placeId));
            const next = left.shift();
            d.travel += localHop(here, next);
            if (next.lat != null) here = next;
            out.push(next);
        }
        d.items = out;
        d.used = quarter(d.used - (d.reserved || 0));
        delete d.reserved;
        d.travel = quarter(d.travel);
        d.load = d.capacity > 0 ? Math.min(2, round1((d.used + d.travel) / Math.max(0.5, d.capacity))) : (d.items.length ? 2 : 0);
        if (d.used + d.travel > d.capacity + 0.5) d.notes.push('Full day: over the time this pace allows once local travel is counted');
    }

    // Warnings people should see before they go.
    for (const d of days) for (const it of d.items) {
        const place = idx.places.get(it.placeId);
        if (place?.booking && place.booking.startsWith('required')) warnings.push({ kind: 'booking', placeId: it.placeId, message: `${it.name} needs booking${place.booking === 'required-timed' ? ' for a time slot' : place.booking === 'required-dated' ? ' for a date' : ''}.` });
        const s = place?.suitability;
        const needs = brief.needs || {};
        if (needs.stroller && s?.stroller === 'no') warnings.push({ kind: 'access', placeId: it.placeId, message: `${it.name}: not suitable for a stroller (pack).` });
        if (needs.wheelchair && s?.wheelchair === 'no') warnings.push({ kind: 'access', placeId: it.placeId, message: `${it.name}: not wheelchair accessible (pack).` });
        const youngest = Array.isArray(brief.travellers?.childAges) && brief.travellers.childAges.length ? Math.min(...brief.travellers.childAges) : null;
        if (youngest != null && Number.isFinite(s?.minAge) && youngest < s.minAge) warnings.push({ kind: 'access', placeId: it.placeId, message: `${it.name}: minimum age ${s.minAge} (pack).` });
    }
    for (const lo of leftOut) if (lo.state === 'must') warnings.push({ kind: 'left-out', placeId: lo.placeId, message: `Must do left out: ${lo.name} (${lo.reason}).` });
    const accessUnknown = (brief.needs?.stroller || brief.needs?.wheelchair) && placed.some(id => { const s = idx.places.get(id)?.suitability; return !s || (brief.needs.stroller && (s.stroller ?? 'unknown') === 'unknown') || (brief.needs.wheelchair && (s.wheelchair ?? 'unknown') === 'unknown'); });
    if (accessUnknown) warnings.push({ kind: 'access', message: 'Access for strollers or wheelchairs is unknown for some places: the pack does not say.' });

    const summary = {
        nights: dates.nights, days: days.length, stays: stays.length, dayTrips: tripDayOf.size,
        placed: placed.length, leftOut: leftOut.length,
        mustPlaced: candidates.filter(c => c.state === 'must' && placed.includes(c.place.id)).length,
        mustTotal: chosen.filter(c => c.state === 'must').length + leftOut.filter(l => l.state === 'must' && !chosen.some(c => c.place.id === l.placeId)).length,
        travelHours: quarter(transfers.reduce((n, t) => n + t.hours, 0)),
        freeHours: quarter(days.reduce((n, d) => n + Math.max(0, d.capacity - d.used - d.travel), 0)),
    };
    // The legs this plan would like routed: between stays and to each day trip, for the brief's way of travel.
    const legs = [...transfers.map(t => [t.from, t.to]), ...[...tripDayOf.keys()].map(id => [baseOf.get(id), id])]
        .map(([a, b]) => ({ from: a, to: b, key: pairKey(a, b), travel: legOpts.travel }))
        .filter((l, i, all) => all.findIndex(x => x.key === l.key) === i);
    return { ok: true, pace, paceHours, dates, route, travel: legOpts.travel, stays, transfers, days, leftOut, legs, warnings: dedupe(warnings), summary };
};

const dedupe = (list) => {
    const seen = new Set();
    return list.filter(w => (seen.has(w.message) ? false : (seen.add(w.message), true)));
};

/** The same draft planned at each pace, for comparing. */
export const planAlternatives = (input, catalog) => Object.keys(PACES).map(pace => {
    const plan = planTrip(input, catalog, { pace });
    return { pace, label: PACES[pace].label, ok: plan.ok, summary: plan.ok ? plan.summary : null };
});

// ------------------------------------------------------------------------------------------------- months and windows

// WanderGrid's comfort rule for sightseeing, shown with the result: daily highs of 15 to 27 °C, under 150 mm of rain.
export const COMFORT = Object.freeze({ minHigh: 15, maxHigh: 27, wetMm: 150 });

const comfortOf = (m) => {
    if (!m) return { level: 'unknown', reason: 'no climate data' };
    const reasons = [];
    let level = 2;
    if (m.tmax < COMFORT.minHigh) { level--; reasons.push(`cool (${Math.round(m.tmax)} °C highs)`); }
    if (m.tmax > COMFORT.maxHigh) { level--; reasons.push(`hot (${Math.round(m.tmax)} °C highs)`); }
    if (m.precip > COMFORT.wetMm) { level--; reasons.push(`wet (${Math.round(m.precip)} mm)`); }
    return { level: level === 2 ? 'good' : level === 1 ? 'fair' : 'poor', reason: reasons.length ? reasons.join(', ') : 'mild and fairly dry' };
};

/**
 * Twelve months for the draft: each destination's climate comfort (rule above) and how many of the chosen seasonal
 * places are in season, may be on, or are out. Returns rows per month with a short reason; no hidden score.
 */
export const monthOverview = (input, catalog, year) => {
    const idx = indexCatalog(catalog);
    const dests = (input?.destinations || []).filter(d => idx.destinations.has(d.id));
    const gated = (input?.items || []).filter(i => i && (i.state === 'must' || i.state === 'saved')).map(i => ({ item: i, place: idx.places.get(i.placeId) })).filter(x => x.place && isSeasonGated(x.place));
    return Array.from({ length: 12 }, (_, k) => {
        const month = k + 1;
        const climate = dests.map(d => {
            const m = climateForMonth(idx.climate.get(d.id), month);
            return { destinationId: d.id, name: idx.destinations.get(d.id).name, tmax: m?.tmax ?? null, tmin: m?.tmin ?? null, precip: m?.precip ?? null, comfort: comfortOf(m) };
        });
        const seasonal = { in: [], edge: [], out: [], unknown: [] };
        const mm = String(month).padStart(2, '0');
        const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
        for (const { item, place } of gated) {
            let best = null;
            for (const id of [...(place.seasons || []), ...(place.events || [])]) {
                const s = idx.seasons.get(id);
                if (!s) continue;
                const st = seasonStatusInRange(s, `${year}-${mm}-01`, `${year}-${mm}-${String(last).padStart(2, '0')}`);
                if (!best || { in: 0, edge: 1, unknown: 2, out: 3 }[st.status] < { in: 0, edge: 1, unknown: 2, out: 3 }[best]) best = st.status;
            }
            seasonal[best || 'unknown'].push({ placeId: place.id, name: place.name, state: item.state });
        }
        const good = climate.filter(c => c.comfort.level === 'good').length;
        const poor = climate.filter(c => c.comfort.level === 'poor').length;
        const mustIn = seasonal.in.filter(x => x.state === 'must').length;
        const mustOut = seasonal.out.filter(x => x.state === 'must').length;
        // Plain ranking, explained: Must do places in season count most, then comfortable stays, then the rest.
        const score = mustIn * 3 - mustOut * 3 + seasonal.in.length - seasonal.out.length + good - poor;
        return { month, climate, seasonal, score, reason: monthReason(seasonal, good, poor, climate.length) };
    });
};

const monthReason = (seasonal, good, poor, n) => {
    const parts = [];
    if (seasonal.in.length) parts.push(`${seasonal.in.length} seasonal ${seasonal.in.length === 1 ? 'pick' : 'picks'} in season`);
    if (seasonal.edge.length) parts.push(`${seasonal.edge.length} may be on`);
    if (seasonal.out.length) parts.push(`${seasonal.out.length} out of season`);
    if (n) parts.push(good === n ? 'comfortable weather everywhere' : poor === n ? 'uncomfortable weather everywhere' : `comfortable in ${good} of ${n}`);
    return parts.join(', ') || 'no seasonal picks';
};

/**
 * The best start dates in a period for a trip of `nights` nights: how many seasonal picks are in season during the
 * trip, how many leave days it costs (weekdays that are not in freeDates, such as public holidays or leave already
 * booked), and the weather of its middle month. Returns up to `limit` windows that do not overlap by more than half.
 */
export const dateWindows = (input, catalog, { from, to, nights, freeDates = [], weekend = [0, 6], limit = 5 } = {}) => {
    if (!isIso(from) || !isIso(to) || !Number.isInteger(nights) || nights < 1 || nights > 60 || to < from) return [];
    const idx = indexCatalog(catalog);
    const free = new Set(freeDates.filter(isIso));
    const gated = (input?.items || []).filter(i => i && (i.state === 'must' || i.state === 'saved')).map(i => ({ state: i.state, place: idx.places.get(i.placeId) })).filter(x => x.place && isSeasonGated(x.place));
    const dests = (input?.destinations || []).filter(d => idx.destinations.has(d.id));
    const span = Math.min(daysBetween(from, to), 366);
    const all = [];
    for (let i = 0; i <= span; i++) {
        const start = addDays(from, i);
        const end = addDays(start, nights);
        let leave = 0;
        for (let k = 0; k <= nights; k++) {
            const day = addDays(start, k);
            if (!weekend.includes(weekday(day)) && !free.has(day)) leave++;
        }
        const inSeason = [];
        let mustIn = 0;
        for (const g of gated) {
            const hit = [...(g.place.seasons || []), ...(g.place.events || [])].some(id => { const s = idx.seasons.get(id); return s && seasonStatusInRange(s, start, end).status === 'in'; });
            if (hit) { inSeason.push(g.place.name); if (g.state === 'must') mustIn++; }
        }
        const mid = monthOf(addDays(start, Math.floor(nights / 2)));
        const comfort = dests.map(d => comfortOf(climateForMonth(idx.climate.get(d.id), mid)));
        const good = comfort.filter(c => c.level === 'good').length;
        all.push({ start, end, nights, leaveDays: leave, inSeason, mustIn, comfortGood: good, comfortOf: dests.length, i });
    }
    all.sort((a, b) => b.mustIn - a.mustIn || b.inSeason.length - a.inSeason.length || a.leaveDays - b.leaveDays || b.comfortGood - a.comfortGood || a.i - b.i);
    const picked = [];
    for (const w of all) {
        if (picked.some(p => Math.abs(daysBetween(p.start, w.start)) < Math.ceil((nights + 1) / 2))) continue;
        picked.push(w);
        if (picked.length >= limit) break;
    }
    return picked.map(({ i, ...w }) => ({
        ...w,
        reason: [
            w.inSeason.length ? `${w.inSeason.length} seasonal ${w.inSeason.length === 1 ? 'pick' : 'picks'} in season` : null,
            `${w.leaveDays} leave ${w.leaveDays === 1 ? 'day' : 'days'}`,
            w.comfortOf ? `comfortable weather in ${w.comfortGood} of ${w.comfortOf}` : null,
        ].filter(Boolean).join(', '),
    }));
};

// ------------------------------------------------------------------------------------------------------ one request

const asList = (v, max) => (Array.isArray(v) ? v.slice(0, max) : []);

/**
 * What POST /api/studio/plan (and local mode) answers for a draft: the plan at the brief's pace, the three paces
 * compared, the twelve months, and date windows when asked. `body` is untrusted: only the known fields are read.
 */
export const planResponse = (body, catalog, { year, routes, travelModes } = {}) => {
    const b = body && typeof body === 'object' ? body : {};
    const brief = b.brief && typeof b.brief === 'object' ? b.brief : {};
    // The pack's ways of travel (a country without trains plans by car whatever the brief says).
    const modes = Array.isArray(travelModes) && travelModes.length ? travelModes.filter(t => t === 'rail' || t === 'road') : ['rail', 'road'];
    const wanted = brief.travel === 'road' ? 'road' : 'rail';
    const input = {
        brief: {
            start: isIso(brief.start) ? brief.start : undefined,
            end: isIso(brief.end) ? brief.end : undefined,
            nights: Number.isInteger(brief.nights) && brief.nights >= 0 && brief.nights <= 90 ? brief.nights : undefined,
            pace: PACES[brief.pace] ? brief.pace : 'balanced',
            route: brief.route === 'draft' ? 'draft' : 'nearest',
            travel: modes.includes(wanted) ? wanted : modes[0] || 'rail',
            needs: { stroller: brief.needs?.stroller === true, wheelchair: brief.needs?.wheelchair === true },
            travellers: { childAges: asList(brief.travellers?.childAges, 20).filter(n => Number.isInteger(n) && n >= 0 && n < 18) },
        },
        destinations: asList(b.destinations, 200).filter(d => d && typeof d.id === 'string').map(d => ({ id: d.id.slice(0, 200), nights: Number.isInteger(d.nights) && d.nights >= 0 && d.nights <= 365 ? d.nights : 0 })),
        items: asList(b.items, 2000).filter(i => i && typeof i.placeId === 'string').map(i => ({ placeId: i.placeId.slice(0, 200), state: i.state, name: typeof i.name === 'string' ? i.name.slice(0, 200) : undefined })),
        pins: asList(b.pins, 500).filter(p => p && typeof p.placeId === 'string' && isIso(p.date)).map(p => ({ placeId: p.placeId.slice(0, 200), date: p.date })),
        transferTimes: asList(b.transferTimes, 200).filter(t => t && typeof t.from === 'string' && typeof t.to === 'string' && Number.isFinite(t.hours) && t.hours >= 0 && t.hours <= 48)
            .map(t => ({ from: t.from.slice(0, 200), to: t.to.slice(0, 200), hours: t.hours })),
        routes: routes && typeof routes === 'object' ? routes : {},
    };
    const planYear = Number.isInteger(b.year) && b.year >= 1900 && b.year <= 2200 ? b.year : (input.brief.start ? Number(input.brief.start.slice(0, 4)) : year);
    const out = { input, plan: planTrip(input, catalog), months: monthOverview(input, catalog, planYear), year: planYear };
    if (out.plan.ok) out.alternatives = planAlternatives(input, catalog);
    const w = b.windows;
    if (w && typeof w === 'object') {
        out.windows = dateWindows(input, catalog, {
            from: w.from, to: w.to, nights: w.nights,
            freeDates: asList(w.freeDates, 400).filter(isIso),
            limit: Number.isInteger(w.limit) ? Math.min(Math.max(w.limit, 1), 10) : 5,
        });
    }
    return out;
};
