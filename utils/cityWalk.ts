// City Walk Builder (WG-11, D-26): a themed walk from places that discovery found (WG-06), ordered for walking,
// timed with stated assumptions, and added to a trip day as ordinary activities. Pure; the sheet does the I/O.
//
// Honesty rules: a walking distance or time is either routed (the route store's pedestrian answer) or an estimate
// that says so (straight line x 1.3 at the chosen pace). Visit times come from the source when it gives one and are
// otherwise marked as assumed. Opening days come from OpenStreetMap's opening_hours only; anything else is unknown.
import type { DiscoveryResult } from '../backend_files/discovery/discoveryCore.mjs';
import { openOnDate, readOpeningHours } from '../backend_files/tripStudio/planCore.mjs';
import type { Activity } from '../types';

export type WalkThemeId = 'historic' | 'photography' | 'street-food' | 'hidden-gems' | 'gardens' | 'family';

export interface WalkTheme {
    id: WalkThemeId;
    label: string;
    /** Categories asked of discovery. */
    cats: string[];
    /** OSM tags (key=value) that fit the theme best. */
    tags: string[];
}

export const WALK_THEMES: readonly WalkTheme[] = [
    { id: 'historic', label: 'Historic architecture', cats: ['sight', 'museum'], tags: ['historic=castle', 'historic=monument', 'historic=ruins', 'historic=fort', 'historic=palace', 'historic=city_gate', 'historic=manor', 'historic=tower', 'historic=archaeological_site', 'amenity=place_of_worship', 'historic=memorial'] },
    { id: 'photography', label: 'Photography', cats: ['sight', 'nature'], tags: ['tourism=viewpoint', 'tourism=artwork', 'natural=waterfall', 'natural=peak', 'tourism=attraction', 'historic=tower'] },
    { id: 'street-food', label: 'Street food', cats: ['food', 'drink', 'venue'], tags: ['amenity=marketplace', 'amenity=food_court'] },
    { id: 'hidden-gems', label: 'Hidden gems', cats: [], tags: [] },
    { id: 'gardens', label: 'Gardens', cats: ['nature'], tags: ['leisure=garden', 'leisure=park', 'leisure=nature_reserve'] },
    { id: 'family', label: 'Family walk', cats: ['nature', 'venue', 'museum'], tags: ['tourism=zoo', 'tourism=aquarium', 'tourism=theme_park', 'leisure=park', 'tourism=museum'] },
];
export const themeById = (id: WalkThemeId) => WALK_THEMES.find(t => t.id === id)!;

/** Minutes for a visit when the source gives none (assumed, and shown as such). */
export const VISIT_ASSUMED: Record<string, number> = { museum: 60, sight: 20, nature: 30, food: 25, drink: 20, venue: 40, shop: 15, other: 15 };
/** Walking estimate when no route is known: straight line times this factor. */
export const DETOUR_FACTOR = 1.3;

const toRad = (d: number) => (d * Math.PI) / 180;
export const metresBetween = (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => {
    const dLat = toRad(b.lat - a.lat), dLon = toRad(b.lon - a.lon);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLon / 2) ** 2;
    return 2 * 6371008.8 * Math.asin(Math.min(1, Math.sqrt(h)));
};

export interface WalkPoint { lat: number; lon: number; label: string }

export interface WalkInput {
    start: WalkPoint;
    /** Where it ends; absent means back at the start. */
    end?: WalkPoint | null;
    theme: WalkThemeId;
    /** Time available, minutes (walking, visits and breaks together). */
    minutes: number;
    /** Most walking, km. */
    maxKm: number;
    /** Walking pace, km/h. */
    paceKmh: number;
    /** The day of the walk (ISO), for opening days; empty = unknown day. */
    date: string;
    /** A break of `breakMin` after each `breakEveryMin` minutes; 0 turns breaks off. */
    breakEveryMin: number;
    breakMin: number;
    /** Leave out places marked not wheelchair accessible, and mark unknown ones. */
    stepFree: boolean;
    candidates: DiscoveryResult[];
    /** Result keys that must be on the walk. */
    locked: string[];
    /** Result keys left out (by the member, or to make an alternative). */
    exclude: string[];
}

export interface WalkStop {
    key: string;
    name: string;
    lat: number;
    lon: number;
    category: string | null;
    visitMin: number;
    visitAssumed: boolean;
    locked: boolean;
    why: string[];
    hours: 'open' | 'closed' | 'unknown';
    hoursText: string;
    access: 'yes' | 'no' | 'limited' | 'unknown';
    result: DiscoveryResult;
}

export interface WalkLeg {
    /** Index of the point it starts from: 0 = start, i = stop i. */
    from: number;
    km: number;
    min: number;
    source: 'routed' | 'estimate';
    /** Routed geometry as [lon, lat] pairs, when routed. */
    line?: Array<[number, number]>;
    attribution?: string | null;
}

export interface Walk {
    theme: WalkThemeId;
    start: WalkPoint;
    end: WalkPoint;
    stops: WalkStop[];
    legs: WalkLeg[];
    totals: { walkKm: number; walkMin: number; visitMin: number; breakMin: number; totalMin: number; routedLegs: number };
    feasible: boolean;
    notes: string[];
    left: Array<{ name: string; reason: string }>;
}

interface Candidate { r: DiscoveryResult; score: number; why: string[]; visitMin: number; visitAssumed: boolean; hours: WalkStop['hours']; hoursText: string; access: WalkStop['access']; locked: boolean }

const accessOf = (w?: string): WalkStop['access'] => (w === 'yes' || w === 'designated' ? 'yes' : w === 'no' ? 'no' : w === 'limited' ? 'limited' : 'unknown');

/** How well a place fits a theme: null when it does not fit at all. */
export const themeFit = (theme: WalkTheme, r: DiscoveryResult): { score: number; why: string[] } | null => {
    const why: string[] = [];
    let score = 0;
    const tag = r.facts.osmTag || '';
    if (theme.id === 'hidden-gems') {
        if (r.tier !== 'hidden-gem' && !r.facts.hiddenGemReason) return null;
        score += 3; why.push(r.facts.hiddenGemReason || 'Marked a hidden gem by its source');
    } else {
        const tagFit = theme.tags.includes(tag);
        const catFit = r.category != null && theme.cats.includes(r.category);
        if (!tagFit && !catFit) return null;
        if (tagFit) { score += 3; why.push(`Fits the theme (${tag.replace('=', ': ').replace(/_/g, ' ')})`); }
        else { score += 1; why.push(`Fits the theme (${r.category})`); }
    }
    if (r.tier === 'iconic') { score += 2; why.push('An iconic sight'); }
    else if (r.tier === 'highlight') { score += 1; why.push('A highlight'); }
    if (r.wikidata) score += 0.5;
    if (r.saved) { score += 1; why.push('In your saved places'); }
    return { score, why };
};

const pointAt = (i: number, start: WalkPoint, stops: Array<{ lat: number; lon: number }>, end: WalkPoint) => (i === 0 ? start : i <= stops.length ? stops[i - 1] : end);

/** Estimated walking (km, minutes) between two points. */
export const estimateLeg = (a: { lat: number; lon: number }, b: { lat: number; lon: number }, paceKmh: number) => {
    const km = (metresBetween(a, b) / 1000) * DETOUR_FACTOR;
    return { km, min: (km / paceKmh) * 60 };
};

const pathKm = (start: WalkPoint, stops: Array<{ lat: number; lon: number }>, end: WalkPoint) => {
    let km = 0;
    const pts = [start, ...stops, end];
    for (let i = 1; i < pts.length; i++) km += (metresBetween(pts[i - 1], pts[i]) / 1000) * DETOUR_FACTOR;
    return km;
};

/** 2-opt on the stops between fixed start and end. */
const improveOrder = <T extends { lat: number; lon: number }>(start: WalkPoint, stops: T[], end: WalkPoint): T[] => {
    let best = [...stops];
    let bestKm = pathKm(start, best, end);
    for (let pass = 0; pass < 20; pass++) {
        let improved = false;
        for (let i = 0; i < best.length - 1; i++) {
            for (let j = i + 1; j < best.length; j++) {
                const next = [...best.slice(0, i), ...best.slice(i, j + 1).reverse(), ...best.slice(j + 1)];
                const km = pathKm(start, next, end);
                if (km < bestKm - 1e-9) { best = next; bestKm = km; improved = true; }
            }
        }
        if (!improved) break;
    }
    return best;
};

const breaksFor = (input: Pick<WalkInput, 'breakEveryMin' | 'breakMin'>, activeMin: number) =>
    (input.breakEveryMin > 0 ? Math.floor(activeMin / input.breakEveryMin) * input.breakMin : 0);

/**
 * The walk: places that fit the theme (and every locked one), chosen greedily by fit per minute added, ordered to
 * walk less, within the time and distance budgets. Leg figures are estimates until `withRoutes` adds routed ones.
 */
export const buildWalk = (input: WalkInput): Walk => {
    const theme = themeById(input.theme);
    const end = input.end || input.start;
    const left: Walk['left'] = [];
    const notes: string[] = [];
    const pool: Candidate[] = [];
    const seen = new Set<string>();
    for (const r of input.candidates) {
        if (seen.has(r.key)) continue;
        seen.add(r.key);
        const locked = input.locked.includes(r.key);
        if (input.exclude.includes(r.key) && !locked) continue;
        const fit = themeFit(theme, r);
        if (!fit && !locked) continue;
        const why = fit ? [...fit.why] : ['You kept this stop'];
        const hoursRead = r.facts.openingHours ? readOpeningHours(r.facts.openingHours) : null;
        const open = input.date && hoursRead ? openOnDate(hoursRead, input.date) : { status: 'unknown' as const, reason: '' };
        if (open.status === 'closed' && !locked) { left.push({ name: r.name, reason: `Closed that day (${r.facts.openingHours})` }); continue; }
        const access = accessOf(r.facts.wheelchair);
        if (input.stepFree && access === 'no' && !locked) { left.push({ name: r.name, reason: 'Marked not wheelchair accessible' }); continue; }
        const visitAssumed = !(typeof r.facts.minutes === 'number' && r.facts.minutes > 0);
        pool.push({
            r, locked, why, score: fit?.score ?? 0,
            visitMin: visitAssumed ? VISIT_ASSUMED[r.category || 'other'] ?? 15 : Math.round(r.facts.minutes!),
            visitAssumed,
            hours: open.status, hoursText: r.facts.openingHours || '',
            access,
        });
    }

    // Locked stops first (cheapest place each), then the best fit per added minute while it fits.
    const chosen: Candidate[] = [];
    const cost = (list: Candidate[]) => {
        const km = pathKm(input.start, list.map(c => c.r), end);
        const walkMin = (km / input.paceKmh) * 60;
        const visitMin = list.reduce((s, c) => s + c.visitMin, 0);
        return { km, total: walkMin + visitMin + breaksFor(input, walkMin + visitMin) };
    };
    const cheapestInsert = (list: Candidate[], c: Candidate) => {
        let best: Candidate[] = [...list, c];
        let bestCost = cost(best);
        for (let i = 0; i < list.length; i++) {
            const next = [...list.slice(0, i), c, ...list.slice(i)];
            const k = cost(next);
            if (k.total < bestCost.total) { best = next; bestCost = k; }
        }
        return { list: best, ...bestCost };
    };
    let current: Candidate[] = [];
    pool.filter(c => c.locked).forEach(c => { current = cheapestInsert(current, c).list; });
    chosen.push(...current);
    const lockedCost = cost(current);
    let feasible = lockedCost.total <= input.minutes && lockedCost.km <= input.maxKm;
    if (!feasible) notes.push(`The stops you kept need about ${Math.round(lockedCost.total)} minutes and ${lockedCost.km.toFixed(1)} km of walking, more than the time or distance you have.`);
    const rest = pool.filter(c => !c.locked);
    while (feasible) {
        const base = cost(current);
        let pick: { list: Candidate[]; ratio: number; c: Candidate } | null = null;
        for (const c of rest) {
            if (current.includes(c)) continue;
            const ins = cheapestInsert(current, c);
            if (ins.total > input.minutes || ins.km > input.maxKm) continue;
            const ratio = (c.score + 0.5) / Math.max(1, ins.total - base.total);
            if (!pick || ratio > pick.ratio) pick = { list: ins.list, ratio, c };
        }
        if (!pick) break;
        current = pick.list;
    }
    const ordered = improveOrder(input.start, current.map(c => ({ ...c, lat: c.r.lat, lon: c.r.lon })), end);
    const stops: WalkStop[] = ordered.map(c => ({
        key: c.r.key, name: c.r.name, lat: c.r.lat, lon: c.r.lon, category: c.r.category, visitMin: c.visitMin, visitAssumed: c.visitAssumed,
        locked: c.locked, why: c.why, hours: c.hours, hoursText: c.hoursText, access: c.access, result: c.r,
    }));
    const legs: WalkLeg[] = [];
    for (let i = 0; i <= stops.length; i++) {
        const e = estimateLeg(pointAt(i, input.start, stops, end), pointAt(i + 1, input.start, stops, end), input.paceKmh);
        legs.push({ from: i, km: e.km, min: e.min, source: 'estimate' });
    }
    if (!stops.length && feasible) notes.push(pool.length ? 'No place that fits the theme can be reached in the time and distance you have.' : 'No places that fit the theme were found here.');
    if (stops.some(s => s.hours === 'unknown')) notes.push('Opening days are unknown for some stops: check before you go.');
    if (input.stepFree && stops.some(s => s.access === 'unknown')) notes.push('Step-free access is unknown for some stops.');
    if (stops.some(s => s.visitAssumed)) notes.push('Visit times marked "assumed" are a typical length, not from a source.');
    return totalsOf({ theme: input.theme, start: input.start, end, stops, legs, totals: { walkKm: 0, walkMin: 0, visitMin: 0, breakMin: 0, totalMin: 0, routedLegs: 0 }, feasible: feasible && stops.length > 0, notes, left }, input);
};

/** Totals from the legs and stops (after routed legs replace estimates, too). */
export const totalsOf = (walk: Walk, input: Pick<WalkInput, 'breakEveryMin' | 'breakMin' | 'minutes' | 'maxKm'>): Walk => {
    const walkKm = walk.legs.reduce((s, l) => s + l.km, 0);
    const walkMin = walk.legs.reduce((s, l) => s + l.min, 0);
    const visitMin = walk.stops.reduce((s, x) => s + x.visitMin, 0);
    const breakMin = breaksFor(input, walkMin + visitMin);
    const totalMin = walkMin + visitMin + breakMin;
    const routedLegs = walk.legs.filter(l => l.source === 'routed').length;
    const over = walk.stops.length > 0 && (totalMin > input.minutes + 1 || walkKm > input.maxKm + 0.05);
    const notes = walk.notes.filter(n => !n.startsWith('With routed walking'));
    if (over && routedLegs) notes.unshift(`With routed walking the walk takes ${Math.round(totalMin)} minutes and ${walkKm.toFixed(1)} km, over what you set: take a stop out or allow more.`);
    return { ...walk, notes, totals: { walkKm, walkMin, visitMin, breakMin, totalMin, routedLegs }, feasible: walk.stops.length > 0 && !over && walk.feasible };
};

/** What the route store said for one leg (POST /api/proxy/routes/resolve, mode road, profile foot). */
export type RouteAnswer = { status: 'ok'; distanceKm: number; durationMin: number; geometry?: string; attribution?: string | null } | { status: 'pending' | 'none' | 'error'; reason?: string };

/** The route store's requests for a walk's legs: one per leg, so each is cached on its own. */
export const legRequests = (walk: Walk) => walk.legs.map((l, i) => {
    const a = pointAt(l.from, walk.start, walk.stops, walk.end), b = pointAt(l.from + 1, walk.start, walk.stops, walk.end);
    return { id: `walk-${i}`, mode: 'road' as const, profile: 'foot', coords: [[a.lon, a.lat], [b.lon, b.lat]] };
});

/**
 * A walk with routed legs where the route store answered. Its minutes are kept at the walker's pace (the router's
 * own time assumes its own pace), so a routed leg is the router's distance at the chosen pace.
 */
export const withRoutes = (walk: Walk, answers: Record<string, RouteAnswer | undefined>, input: Pick<WalkInput, 'paceKmh' | 'breakEveryMin' | 'breakMin' | 'minutes' | 'maxKm'>, decode: (s: string) => Array<[number, number]>): Walk => {
    const legs = walk.legs.map((l, i) => {
        const a = answers[`walk-${i}`];
        if (!a || a.status !== 'ok' || !(a.distanceKm >= 0)) return l;
        return { ...l, km: a.distanceKm, min: (a.distanceKm / input.paceKmh) * 60, source: 'routed' as const, line: a.geometry ? decode(a.geometry).map(([lat, lon]) => [lon, lat] as [number, number]) : undefined, attribution: a.attribution ?? null };
    });
    return totalsOf({ ...walk, legs }, input);
};

/** Up to two other walks: different stops (the best unlocked half left out), and a shorter one. */
export const alternatives = (input: WalkInput, walk: Walk): Array<{ label: string; walk: Walk }> => {
    const out: Array<{ label: string; walk: Walk }> = [];
    const free = walk.stops.filter(s => !s.locked).map(s => s.key);
    const sig = (w: Walk) => w.stops.map(s => s.key).join('|');
    if (free.length) {
        const other = buildWalk({ ...input, exclude: [...input.exclude, ...free.slice(0, Math.ceil(free.length / 2))] });
        if (other.stops.length && sig(other) !== sig(walk)) out.push({ label: 'Different stops', walk: other });
    }
    const shorter = buildWalk({ ...input, minutes: Math.round(input.minutes * 0.6), maxKm: input.maxKm * 0.6 });
    if (shorter.stops.length && sig(shorter) !== sig(walk) && !out.some(o => sig(o.walk) === sig(shorter))) out.push({ label: 'Shorter', walk: shorter });
    return out;
};

const pad = (n: number) => String(n).padStart(2, '0');
const addMinutes = (hhmm: string, min: number) => {
    const [h, m] = hhmm.split(':').map(Number);
    const t = (h * 60 + m + Math.round(min)) % 1440;
    return `${pad(Math.floor(t / 60))}:${pad(t % 60)}`;
};

/** The clock time each stop is reached, from a start time, walking then visiting in order (breaks after a stop). */
export const stopTimes = (walk: Walk, startTime: string, input: Pick<WalkInput, 'breakEveryMin' | 'breakMin'>): string[] => {
    let t = 0, sinceBreak = 0;
    return walk.stops.map((s, i) => {
        t += walk.legs[i].min; sinceBreak += walk.legs[i].min;
        const at = addMinutes(startTime, t);
        t += s.visitMin; sinceBreak += s.visitMin;
        if (input.breakEveryMin > 0 && sinceBreak >= input.breakEveryMin) { t += input.breakMin; sinceBreak = 0; }
        return at;
    });
};

const minutesText = (m: number) => (m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h${Math.round(m % 60) ? ` ${Math.round(m % 60)} min` : ''}`);
export { minutesText };

/**
 * The walk as ordinary trip activities: one per stop, on `date`, with a tentative time, linked to its library place,
 * as unbooked ideas in walk order. The description says it came from a walk and how its figures were found.
 */
export const walkActivities = (walk: Walk, date: string, startTime: string, placeIds: Record<string, string>, input: Pick<WalkInput, 'breakEveryMin' | 'breakMin'>, makeId: () => string): Activity[] => {
    const times = stopTimes(walk, startTime, input);
    const theme = themeById(walk.theme).label;
    return walk.stops.map((s, i) => {
        const leg = walk.legs[i];
        const walkText = `${minutesText(leg.min)} on foot from the ${i ? 'previous stop' : 'start'} (${leg.source === 'routed' ? 'routed' : 'estimate'})`;
        const visit = `about ${minutesText(s.visitMin)} here${s.visitAssumed ? ' (assumed)' : ''}`;
        return {
            id: makeId(),
            ...(placeIds[s.key] ? { placeId: placeIds[s.key] } : {}),
            date, time: times[i], title: s.name, type: 'Sightseeing',
            coordinates: { lat: s.lat, lng: s.lon },
            description: `${theme} walk, stop ${i + 1} of ${walk.stops.length}: ${walkText}; ${visit}.`,
            plan: { priority: 'recommended', bookingStatus: 'unbooked', timeStatus: 'tentative', order: i },
        };
    });
};

const xml = (s: string) => s.replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));

/** GPX 1.1: the stops as waypoints and the walk as a track (routed lines where known, straight lines otherwise). */
export const walkToGpx = (walk: Walk, name: string): string => {
    const pts: Array<[number, number]> = [];
    walk.legs.forEach(l => {
        const a = pointAt(l.from, walk.start, walk.stops, walk.end), b = pointAt(l.from + 1, walk.start, walk.stops, walk.end);
        const line = l.line?.length ? l.line : [[a.lon, a.lat], [b.lon, b.lat]] as Array<[number, number]>;
        line.forEach(p => { const last = pts[pts.length - 1]; if (!last || last[0] !== p[0] || last[1] !== p[1]) pts.push(p); });
    });
    const f = (n: number) => n.toFixed(6);
    return [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<gpx version="1.1" creator="WanderGrid" xmlns="http://www.topografix.com/GPX/1/1">',
        `<metadata><name>${xml(name)}</name></metadata>`,
        ...walk.stops.map((s, i) => `<wpt lat="${f(s.lat)}" lon="${f(s.lon)}"><name>${i + 1}. ${xml(s.name)}</name></wpt>`),
        `<trk><name>${xml(name)}</name><trkseg>`,
        ...pts.map(([lon, lat]) => `<trkpt lat="${f(lat)}" lon="${f(lon)}"></trkpt>`),
        '</trkseg></trk>',
        '</gpx>',
    ].join('\n');
};

/** The walk's line for a map: routed lines where known, straight lines otherwise ([lon, lat]). */
export const walkLine = (walk: Walk): Array<[number, number]> => {
    const out: Array<[number, number]> = [];
    walk.legs.forEach(l => {
        const a = pointAt(l.from, walk.start, walk.stops, walk.end), b = pointAt(l.from + 1, walk.start, walk.stops, walk.end);
        (l.line?.length ? l.line : [[a.lon, a.lat], [b.lon, b.lat]] as Array<[number, number]>).forEach(p => out.push(p));
    });
    return out;
};

/** The discovery radius for a walk: half the walking distance, at least 500 m and at most 2 km. */
export const searchRadius = (maxKm: number) => Math.max(500, Math.min(2000, Math.round((maxKm * 1000) / 2 / 100) * 100));
