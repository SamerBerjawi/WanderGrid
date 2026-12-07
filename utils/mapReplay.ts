import type { MapLeg, MapModel, MapPlace, MapRoute } from '../components/new/map/mapModel';
import { computeShortestBounds } from './mapBounds';

/**
 * Route replay (MAP-01): your past journeys drawn in chronological order (default: every dated
 * completed leg, grouped by date) or first-discovered corridors (`mode: 'corridors'`).
 * Pure: it takes the map model the page already has and returns a cutoff-safe snapshot for the
 * step you are at, summing individual leg distances and counts without future leakage.
 */

export type ReplayMode = 'chronological' | 'corridors' | 'trips' | 'year';

export interface ReplayStep {
    id: string;
    date: string;
    /** Leg keys occurring on this step. */
    legKeys: string[];
    /** Corridor route IDs touched on this step. */
    routeIds: string[];
    /** Present in `'trips'` replay mode. */
    tripId?: string;
    tripName?: string;
}

export interface ReplayOptions {
    year?: number | null;
    fromDate?: string;
    toDate?: string;
    memberId?: string | null;
    tripNames?: Record<string, string>;
    legParticipantIds?: Record<string, string[]>;
}

export interface ReplayDiagnostics {
    eligiblePastLegs: number;
    datedPastLegs: number;
    undatedPastLegs: number;
    futureOrPlanningLegs: number;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}/;
const legDateKey = (leg: MapLeg): string | undefined => {
    if (!leg.date || !ISO_DAY.test(leg.date)) return undefined;
    return leg.date.slice(0, 10);
};

const legMatchesOptions = (leg: MapLeg, mode: ReplayMode, options?: ReplayOptions): string | undefined => {
    if (leg.status !== 'past') return undefined;
    const d = legDateKey(leg);
    if (!d) return undefined;
    if (mode === 'year' && options?.year) {
        if (!d.startsWith(`${options.year}-`)) return undefined;
    }
    if (options?.fromDate && d < options.fromDate.slice(0, 10)) return undefined;
    if (options?.toDate && d > options.toDate.slice(0, 10)) return undefined;
    if (options?.memberId && options.legParticipantIds) {
        const members = options.legParticipantIds[leg.key] || [];
        if (!members.includes(options.memberId)) return undefined;
    }
    return d;
};

const datedPastLegsOf = (route: MapRoute, mode: ReplayMode = 'chronological', options?: ReplayOptions): MapLeg[] =>
    route.legs
        .filter(l => Boolean(legMatchesOptions(l, mode, options)))
        .sort((a, b) => (legDateKey(a)!.localeCompare(legDateKey(b)!)) || a.key.localeCompare(b.key));

/** Distinct years present in dated past legs, descending. */
export const availableReplayYears = (routes: MapRoute[]): number[] => {
    const years = new Set<number>();
    for (const r of routes) {
        for (const l of r.legs) {
            if (l.status !== 'past') continue;
            const d = legDateKey(l);
            if (!d) continue;
            const y = Number(d.slice(0, 4));
            if (Number.isFinite(y)) years.add(y);
        }
    }
    return [...years].sort((a, b) => b - a);
};

export const replayDiagnostics = (model: MapModel): ReplayDiagnostics => {
    let eligiblePastLegs = 0;
    let datedPastLegs = 0;
    let undatedPastLegs = 0;
    let futureOrPlanningLegs = 0;

    for (const l of model.legs) {
        if (l.status !== 'past') {
            futureOrPlanningLegs += 1;
            continue;
        }
        eligiblePastLegs += 1;
        if (legDateKey(l)) datedPastLegs += 1;
        else undatedPastLegs += 1;
    }

    return { eligiblePastLegs, datedPastLegs, undatedPastLegs, futureOrPlanningLegs };
};

/**
 * Build replay steps from routes.
 * - `'chronological'` (default): every dated past leg on its date (repeats appear, totals reconcile).
 * - `'corridors'`: first-discovered-corridor stepping (earliest dated past leg per corridor).
 * - `'trips'`: step once per trip ordered by earliest dated past leg.
 * - `'year'`: chronological stepping restricted to `options.year` (or date window).
 */
export const replaySteps = (routes: MapRoute[], mode: ReplayMode = 'chronological', options?: ReplayOptions): ReplayStep[] => {
    if (mode === 'trips') {
        const byTrip = new Map<string, { earliestDate: string; legKeys: string[]; routeIds: Set<string>; tripName: string }>();
        for (const r of routes) {
            for (const leg of datedPastLegsOf(r, mode, options)) {
                const date = legDateKey(leg)!;
                const tripId = leg.tripId || leg.tripName || r.id;
                const label = options?.tripNames?.[tripId] || leg.tripName || tripId;
                const existing = byTrip.get(tripId) ?? { earliestDate: date, legKeys: [], routeIds: new Set<string>(), tripName: label };
                if (date < existing.earliestDate) existing.earliestDate = date;
                existing.legKeys.push(leg.key);
                existing.routeIds.add(r.id);
                byTrip.set(tripId, existing);
            }
        }
        return [...byTrip.entries()]
            .sort((a, b) => a[1].earliestDate.localeCompare(b[1].earliestDate) || a[0].localeCompare(b[0]))
            .map(([tripId, v]) => ({
                id: `trip:${tripId}`,
                date: v.earliestDate,
                legKeys: v.legKeys,
                routeIds: Array.from(v.routeIds),
                tripId,
                tripName: v.tripName,
            }));
    }

    const byDate = new Map<string, { legKeys: string[]; routeIds: Set<string> }>();

    if (mode === 'corridors') {
        for (const route of routes) {
            const past = datedPastLegsOf(route, mode, options);
            if (!past.length) continue;
            const date = legDateKey(past[0])!;
            const entry = byDate.get(date) ?? { legKeys: [], routeIds: new Set<string>() };
            entry.legKeys.push(past[0].key);
            entry.routeIds.add(route.id);
            byDate.set(date, entry);
        }
    } else {
        const allLegs: Array<{ date: string; leg: MapLeg; routeId: string }> = [];
        for (const route of routes) {
            for (const leg of datedPastLegsOf(route, mode, options)) {
                allLegs.push({ date: legDateKey(leg)!, leg, routeId: route.id });
            }
        }
        allLegs.sort((a, b) => a.date.localeCompare(b.date) || a.leg.key.localeCompare(b.leg.key));
        for (const item of allLegs) {
            const entry = byDate.get(item.date) ?? { legKeys: [], routeIds: new Set<string>() };
            entry.legKeys.push(item.leg.key);
            entry.routeIds.add(item.routeId);
            byDate.set(item.date, entry);
        }
    }

    return [...byDate.entries()]
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, v]) => ({
            id: date,
            date,
            legKeys: v.legKeys,
            routeIds: Array.from(v.routeIds),
        }));
};

export interface Revealed {
    model: MapModel & {
        totals: { routes: number; distanceKm: number; corridors?: number; trips?: number };
    };
    /** The routes of the newest step (and the one before), shown strong while older ones are muted. */
    latest: string[];
    /** The date the replay has reached; undefined before the first step. */
    date?: string;
}

/**
 * The model after the first `count` steps: only the legs flown up to the cutoff date,
 * cutoff-safe place visit counts, historical `'past'` status, and summed individual leg distances.
 */
export const revealRoutes = (
    model: MapModel,
    steps: ReplayStep[],
    count: number,
    mode: ReplayMode = 'chronological',
): Revealed => {
    const shown = Math.max(0, Math.min(count, steps.length));
    if (shown === 0) {
        return {
            model: {
                ...model,
                legs: [],
                routes: [],
                airports: [],
                places: [],
                totals: { routes: 0, distanceKm: 0, corridors: 0, trips: 0 },
            },
            latest: [],
        };
    }

    const cutoff = steps[shown - 1].date;
    const revealedLegKeys = new Set<string>();
    const startedRouteIds = new Set<string>();
    for (let i = 0; i < shown; i++) {
        for (const k of steps[i].legKeys) revealedLegKeys.add(k);
        for (const rId of steps[i].routeIds) startedRouteIds.add(rId);
    }

    const routes: MapRoute[] = [];
    const placeCounts = new Map<string, number>();

    for (const r of model.routes) {
        if (!startedRouteIds.has(r.id)) continue;
        const legs = r.legs
            .filter(l => {
                if (l.status !== 'past') return false;
                const d = legDateKey(l);
                if (!d) return false;
                if (mode === 'corridors') return d <= cutoff;
                return revealedLegKeys.has(l.key);
            })
            .sort((a, b) => (legDateKey(a)!.localeCompare(legDateKey(b)!)) || a.key.localeCompare(b.key));
        if (!legs.length) continue;

        let routeDist = 0;
        let forward = 0;
        let reverse = 0;
        const tripIds = new Set<string>();

        for (const l of legs) {
            routeDist += l.distanceKm || 0;
            tripIds.add(l.tripId);
            if (l.origin === r.origin && l.destination === r.destination) forward += 1;
            else reverse += 1;
            placeCounts.set(l.origin, (placeCounts.get(l.origin) ?? 0) + 1);
            placeCounts.set(l.destination, (placeCounts.get(l.destination) ?? 0) + 1);
        }

        routes.push({
            ...r,
            status: 'past',
            legs,
            count: legs.length,
            distinctTripCount: tripIds.size,
            totalDistanceKm: Math.round(routeDist),
            directions: { forward, reverse },
        });
    }

    const legs = routes.flatMap(r => r.legs);
    const updatePlaces = (list: MapPlace[]): MapPlace[] => {
        const out: MapPlace[] = [];
        for (const p of list) {
            const ids = p.memberIds?.length ? p.memberIds : [p.id];
            let sum = 0;
            for (const id of ids) sum += placeCounts.get(id) ?? 0;
            if (sum > 0) out.push({ ...p, count: sum });
        }
        return out;
    };

    const totalDistanceKm = Math.round(legs.reduce((n, l) => n + (l.distanceKm || 0), 0));
    const distinctTrips = new Set(legs.map(l => l.tripId)).size;
    const latest = steps.slice(Math.max(0, shown - 2), shown).flatMap(s => s.routeIds);

    return {
        model: {
            ...model,
            legs,
            routes,
            airports: updatePlaces(model.airports),
            places: updatePlaces(model.places),
            totals: {
                routes: legs.length,
                distanceKm: totalDistanceKm,
                corridors: routes.length,
                trips: distinctTrips,
            },
        },
        latest,
        date: cutoff,
    };
};

/** Milliseconds between steps: the whole replay takes about twenty seconds at 1x, never faster than 120 ms a step or slower than 900. */
export const stepInterval = (steps: number, speed: number): number =>
    Math.round(Math.min(900, Math.max(120, 20_000 / Math.max(1, steps))) / Math.max(0.25, speed));

/** With flights and captions on, each step gets time to be read and flown: about 45 seconds at 1x, never under 450 ms or over 1.6 s a step. */
export const richStepInterval = (steps: number, speed: number): number =>
    Math.round(Math.min(1600, Math.max(450, 45_000 / Math.max(1, steps))) / Math.max(0.25, speed));

export const SPEEDS = [0.5, 1, 2, 4] as const;

/* ------------------------------------------------------------------ what you have reached */

export interface ReplayFacts {
    /** Country code to name, for confirmed visited countries reached so far (excludes transit-only layovers). */
    countries: Map<string, string>;
    /** Country code to name, for transit-only layover countries (not yet visited). */
    transitCountries: Map<string, string>;
    /** The places (cities and airports) reached, by their id. */
    places: Set<string>;
    arrivalsByPlace: Map<string, number>;
    departuresByPlace: Map<string, number>;
    airlines: Set<string>;
    flights: number;
    legs: number;
    corridors: number;
    trips: number;
    distanceKm: number;
    /** The longest single journey leg so far. */
    longest?: { origin: string; destination: string; km: number };
}

export type CountryOf = (lng: number, lat: number) => { code: string; name: string } | null;

const airlineOf = (leg: MapLeg): string => (leg.mode === 'flight' ? String(leg.provider || '').trim() : '');

/** Everything the replay has reached in a (revealed) model: countries, places, airlines, flights, corridors, trips and distance. */
export const replayFacts = (model: MapModel, countryOf?: CountryOf): ReplayFacts => {
    const countries = new Map<string, string>();
    const transitCountries = new Map<string, string>();
    const places = new Set<string>();
    const arrivalsByPlace = new Map<string, number>();
    const departuresByPlace = new Map<string, number>();
    const airlines = new Set<string>();
    const tripIds = new Set<string>();
    let flights = 0;
    let legs = 0;
    let totalDistance = 0;
    let longest: ReplayFacts['longest'];

    const placeCoordMap = new Map<string, [number, number]>();
    for (const place of [...model.airports, ...model.places]) {
        places.add(place.id);
        placeCoordMap.set(place.id, place.coords);
        if (place.members) {
            for (const m of place.members) placeCoordMap.set(m.id, m.coords);
        }
    }

    const markCountry = (coords: [number, number], transitOnly: boolean) => {
        const c = countryOf?.(coords[0], coords[1]);
        if (!c) return;
        if (transitOnly) {
            if (!countries.has(c.code)) transitCountries.set(c.code, c.name);
        } else {
            countries.set(c.code, c.name);
            transitCountries.delete(c.code);
        }
    };

    const layoverEndpoints = new Set<string>();
    for (const route of model.routes) {
        for (const leg of route.legs) {
            if (leg.isLayover) layoverEndpoints.add(`${leg.tripId}|${leg.destination}`);
        }
    }

    for (const route of model.routes) {
        for (const leg of route.legs) {
            legs += 1;
            totalDistance += leg.distanceKm || 0;
            tripIds.add(leg.tripId);
            if (leg.mode === 'flight') flights += 1;

            const km = Math.round(leg.distanceKm || 0);
            if (!longest || km > longest.km) {
                longest = { origin: leg.origin, destination: leg.destination, km };
            }

            const airline = airlineOf(leg);
            if (airline) airlines.add(airline);

            places.add(leg.origin);
            places.add(leg.destination);
            departuresByPlace.set(leg.origin, (departuresByPlace.get(leg.origin) ?? 0) + 1);
            arrivalsByPlace.set(leg.destination, (arrivalsByPlace.get(leg.destination) ?? 0) + 1);

            const fromCoords = leg.physicalFrom ?? placeCoordMap.get(leg.origin) ?? leg.from;
            const toCoords = leg.physicalTo ?? placeCoordMap.get(leg.destination) ?? leg.to;
            // Origin of a non-layover leg and destination of a non-layover leg confirm visits;
            // an airport layover leg only counts its endpoint as transit until a non-layover stay occurs.
            const originIsLayover = layoverEndpoints.has(`${leg.tripId}|${leg.origin}`);
            markCountry(fromCoords, originIsLayover);
            markCountry(toCoords, Boolean(leg.isLayover));
        }
    }

    return {
        countries,
        transitCountries,
        places,
        arrivalsByPlace,
        departuresByPlace,
        airlines,
        flights,
        legs,
        corridors: model.routes.length,
        trips: tripIds.size,
        distanceKm: Math.round(totalDistance),
        longest,
    };
};

export interface StepRoute {
    id: string;
    from: string;
    to: string;
    mode: MapRoute['mode'];
    km: number;
    airlines: string[];
    legs: number;
    totalLegs?: number;
    isRepeat?: boolean;
}

export interface StepNews {
    date: string;
    routes: StepRoute[];
    newCountries: { code: string; name: string }[];
    newPlaces: string[];
    newAirlines: string[];
    /** Distance and country milestones crossed by this step ("Once round the world"). */
    milestones: string[];
}

export const ORBIT_KM = 40_075;
const DISTANCE_MARKS: [number, string][] = [
    [10_000, '10,000 km travelled'],
    [ORBIT_KM, 'Once round the world: 40,075 km'],
    [100_000, '100,000 km travelled'],
    [ORBIT_KM * 5, 'Five times round the world'],
    [500_000, '500,000 km travelled'],
    [1_000_000, 'A million kilometres'],
];
const COUNT_MARKS = [5, 10, 20, 30, 50, 75, 100];

/**
 * What the newest step brought: its journeys on this date, the countries, places and airlines reached for the first time,
 * and any milestone it crossed. `before` and `after` are the facts one step apart.
 */
export const stepNews = (
    step: ReplayStep,
    before: ReplayFacts,
    after: ReplayFacts,
    routes: MapRoute[],
    labelOf: (placeId: string) => string
): StepNews => {
    const newCountries = [...after.countries].filter(([code]) => !before.countries.has(code)).map(([code, name]) => ({ code, name }));
    const newPlaces = [...after.places].filter(id => !before.places.has(id)).map(labelOf);
    const newAirlines = [...after.airlines].filter(a => !before.airlines.has(a));
    const milestones: string[] = [];
    for (const [mark, text] of DISTANCE_MARKS) if (before.distanceKm < mark && after.distanceKm >= mark) milestones.push(text);
    for (const n of COUNT_MARKS) if (before.countries.size < n && after.countries.size >= n) milestones.push(`${n} countries`);

    const stepLegKeys = new Set(step.legKeys);
    const mine = routes
        .filter(r => step.routeIds.includes(r.id))
        .map<StepRoute>(r => {
            const stepLegs = stepLegKeys.size > 0
                ? r.legs.filter(l => stepLegKeys.has(l.key))
                : r.legs.filter(l => legDateKey(l) === step.date);
            const active = stepLegs.length ? stepLegs : r.legs;
            const stepKm = Math.round(active.reduce((s, l) => s + (l.distanceKm || 0), 0));
            const firstLeg = active[0];
            return {
                id: r.id,
                from: labelOf(firstLeg?.origin ?? r.origin),
                to: labelOf(firstLeg?.destination ?? r.destination),
                mode: r.mode,
                km: stepKm,
                airlines: [...new Set(active.map(airlineOf).filter(Boolean))],
                legs: active.length,
                totalLegs: r.legs.length,
                isRepeat: r.legs.length > active.length,
            };
        });

    return { date: step.date, routes: mine, newCountries, newPlaces, newAirlines, milestones };
};

/* ------------------------------------------------------------------ settings */

export type ReplayCamera = 'world' | 'follow' | 'close';

export interface ReplaySettings {
    mode: ReplayMode;
    /** Optional selected year for `'year'` mode. */
    year?: number | null;
    /** Whole map: the camera stays put. Follow: it frames each new route. Close-up: it flies in to where the route ends. */
    camera: ReplayCamera;
    /** A plane flies each new route, drawing it as it goes. */
    fly: boolean;
    /** A card names each new route with its airline, distance and anything reached for the first time. */
    captions: boolean;
    /** Countries fill in as you first reach them. */
    countries: boolean;
    /** Running totals of countries, places, airlines, flights and distance. */
    stats: boolean;
}

export const DEFAULT_REPLAY: ReplaySettings = {
    mode: 'chronological',
    camera: 'follow',
    fly: true,
    captions: true,
    countries: true,
    stats: true,
};
const CAMERAS: ReplayCamera[] = ['world', 'follow', 'close'];
const MODES: ReplayMode[] = ['chronological', 'corridors', 'trips', 'year'];

/** Settings read back from storage, with anything missing or wrong replaced by its default. */
export const readReplaySettings = (raw: unknown): ReplaySettings => {
    const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    const flag = (k: keyof ReplaySettings) => (typeof o[k] === 'boolean' ? (o[k] as boolean) : (DEFAULT_REPLAY[k] as boolean));
    const parsedYear = typeof o.year === 'number' && Number.isFinite(o.year) ? o.year : undefined;
    return {
        mode: MODES.includes(o.mode as ReplayMode) ? (o.mode as ReplayMode) : DEFAULT_REPLAY.mode,
        ...(parsedYear !== undefined ? { year: parsedYear } : {}),
        camera: CAMERAS.includes(o.camera as ReplayCamera) ? (o.camera as ReplayCamera) : DEFAULT_REPLAY.camera,
        fly: flag('fly'),
        captions: flag('captions'),
        countries: flag('countries'),
        stats: flag('stats'),
    };
};

/** The smallest antimeridian-aware box around some points, as [[west, south], [east, north]]; undefined for none. */
export const boundsOf = (points: [number, number][]): [[number, number], [number, number]] | undefined =>
    computeShortestBounds(points) ?? undefined;
