/**
 * Hike, Bike, Run (D-12): reads an Apple Health export ("Export All Health Data" in the Health app). Its
 * `export.xml` holds every sample the phone and watch ever recorded (often gigabytes), then the workouts; routes are
 * GPX files under `workout-routes/`. The XML is read as a stream of pieces (`HealthXmlReader`), keeping only the
 * workouts and the heart-rate samples, so memory stays small. Pure functions and classes, no I/O.
 */
import type { SportActivity } from '../types';
import type { TrackPoint } from './activityTrack';
import type { ParsedActivity } from './activityFiles';

/* ------------------------------------------------------------------ sports ------------------------------------------------------------------ */

/**
 * HealthKit workout types (`HKWorkoutActivityType…`) as the sport names used across WanderGrid, which follow
 * Strava's. A type not listed keeps its own name ("Fencing"), so nothing is lost.
 */
const APPLE_SPORTS: Record<string, string> = {
    Running: 'Run', Cycling: 'Ride', Walking: 'Walk', Hiking: 'Hike', Swimming: 'Swim', WheelchairWalkPace: 'Wheelchair',
    WheelchairRunPace: 'Wheelchair', HandCycling: 'Handcycle', CrossCountrySkiing: 'NordicSki', DownhillSkiing: 'AlpineSki',
    Snowboarding: 'Snowboard', SnowSports: 'AlpineSki', Rowing: 'Rowing', PaddleSports: 'Kayaking', Sailing: 'Sail',
    SurfingSports: 'Surfing', WaterSports: 'WaterSport', SkatingSports: 'IceSkate', Climbing: 'RockClimbing',
    Yoga: 'Yoga', Pilates: 'Pilates', TraditionalStrengthTraining: 'WeightTraining', FunctionalStrengthTraining: 'WeightTraining',
    CoreTraining: 'WeightTraining', CrossTraining: 'Crossfit', HighIntensityIntervalTraining: 'HIIT', MixedCardio: 'Workout',
    Elliptical: 'Elliptical', StairClimbing: 'StairStepper', Stairs: 'StairStepper', StepTraining: 'StairStepper',
    Cooldown: 'Workout', Flexibility: 'Yoga', MindAndBody: 'Yoga', Barre: 'Pilates', Dance: 'Dance',
    CardioDance: 'Dance', SocialDance: 'Dance', DanceInspiredTraining: 'Dance', JumpRope: 'Workout', Boxing: 'Boxing',
    Kickboxing: 'Boxing', MartialArts: 'MartialArts', Tennis: 'Tennis', TableTennis: 'TableTennis', Badminton: 'Badminton',
    Squash: 'Squash', Racquetball: 'Squash', Pickleball: 'Pickleball', Soccer: 'Soccer', Basketball: 'Basketball',
    Volleyball: 'Volleyball', AmericanFootball: 'Football', AustralianFootball: 'Football', Rugby: 'Rugby', Baseball: 'Baseball',
    Softball: 'Baseball', Cricket: 'Cricket', Hockey: 'Hockey', Lacrosse: 'Lacrosse', Golf: 'Golf', Handball: 'Handball',
    Equestrian: 'Equestrian', Fishing: 'Fishing', Hunting: 'Hunting', Play: 'Workout', Preparation: 'Workout',
    PreparationAndRecovery: 'Workout', Fitness: 'Workout', Gymnastics: 'Gymnastics', TrackAndField: 'Run',
    UnderwaterDiving: 'Diving', SwimBikeRun: 'Multisport', Transition: 'Multisport', Archery: 'Archery', Bowling: 'Bowling',
    Curling: 'Curling', Fencing: 'Fencing', Wrestling: 'Wrestling', DiscSports: 'DiscGolf', Other: 'Workout',
};

/** One HealthKit workout type ("HKWorkoutActivityTypeWalking") as a WanderGrid sport ("Walk"). */
export const appleSport = (type: string | undefined): string => {
    const key = (type || '').replace(/^HKWorkoutActivityType/, '');
    return APPLE_SPORTS[key] || key.slice(0, 50) || 'Workout';
};

/* ------------------------------------------------------------------- dates ------------------------------------------------------------------- */

/** "2026-05-02 07:30:00 +0200" (the export's format) as epoch milliseconds; also takes ISO. NaN when unreadable. */
export const appleTime = (v: string | undefined): number => {
    if (!v) return NaN;
    const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)? ?([+-])(\d{2}):?(\d{2})$/.exec(v.trim());
    if (!m) return Date.parse(v);
    const offsetMin = (m[7] === '-' ? -1 : 1) * (Number(m[8]) * 60 + Number(m[9]));
    return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]) - offsetMin * 60000;
};

/* ------------------------------------------------------------------ the XML ------------------------------------------------------------------ */

export interface HealthWorkout {
    type: string;
    sourceName?: string;
    device?: string;
    start: number;
    end: number;
    /** Active time in seconds (the export's `duration`, pauses left out). */
    durationS?: number;
    /** Metres (from `totalDistance` or the distance statistic). */
    distanceM?: number;
    /** Kilocalories of active energy. */
    calories?: number;
    avgHeartRate?: number;
    maxHeartRate?: number;
    elevationGainM?: number;
    indoor?: boolean;
    timezone?: string;
    /** Paths of the route files as the export names them ("/workout-routes/route_2026-05-02_7.30am.gpx"). */
    routes: string[];
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = (s: string) => (s.indexOf('&') < 0 ? s : s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (all, e: string) => {
    if (e[0] === '#') { const n = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); return Number.isFinite(n) ? String.fromCodePoint(n) : all; }
    return ENTITIES[e] ?? all;
}));

/** The attributes of one start tag (`<Workout a="1" b="2">`). */
export const tagAttributes = (tag: string): Record<string, string> => {
    const out: Record<string, string> = {};
    const re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(tag))) out[m[1]] = decode(m[2] ?? m[3] ?? '');
    return out;
};

const num = (v: string | undefined) => { const n = v === undefined ? NaN : Number(v); return Number.isFinite(n) ? n : undefined; };

/** A distance in metres from a value and HealthKit unit (km, mi, m, yd, ft). */
const metres = (value: number | undefined, unit: string | undefined): number | undefined => {
    if (value === undefined) return undefined;
    const f: Record<string, number> = { km: 1000, m: 1, mi: 1609.344, yd: 0.9144, ft: 0.3048, cm: 0.01 };
    const k = f[(unit || 'km').toLowerCase()];
    return k === undefined ? undefined : value * k;
};
/** Energy in kilocalories (kcal and Cal are the same; kJ is converted). */
const kcal = (value: number | undefined, unit: string | undefined): number | undefined => {
    if (value === undefined) return undefined;
    const u = (unit || 'kcal').toLowerCase();
    return u === 'kj' ? value / 4.184 : u === 'kcal' || u === 'cal' ? value : undefined;
};
/** A metadata quantity such as "4523 cm" or "12.5 m", in metres. */
const quantityMetres = (v: string | undefined): number | undefined => {
    const m = /^\s*([\d.]+)\s*([a-z]+)?\s*$/i.exec(v || '');
    return m ? metres(Number(m[1]), m[2] || 'm') : undefined;
};
/** "<<HKDevice: 0x…>, name:Apple Watch, manufacturer:Apple Inc., model:Watch, …>" → "Apple Watch". */
const deviceName = (v: string | undefined): string | undefined => /name:([^,>]+)/.exec(v || '')?.[1]?.trim() || undefined;

const HEART_RATE = 'type="HKQuantityTypeIdentifierHeartRate"';

/**
 * Heart-rate samples from the whole export, kept compactly (time, beats per minute and which app or device wrote
 * each), so a workout's own heart rate can be picked out once the workouts are known (they come last in the file).
 */
export class HeartRateSamples {
    private t = new Float64Array(1024);
    private v = new Uint16Array(1024);
    private s = new Uint8Array(1024);
    private n = 0;
    private sorted = true;
    private sources = new Map<string, number>();

    get size() { return this.n; }

    add(time: number, bpm: number, source: string | undefined) {
        if (!Number.isFinite(time) || !(bpm >= 20 && bpm <= 260)) return;
        if (this.n === this.t.length) {
            const grow = <T extends Float64Array | Uint16Array | Uint8Array>(a: T): T => { const b = new (a.constructor as new (n: number) => T)(a.length * 2); b.set(a); return b; };
            this.t = grow(this.t); this.v = grow(this.v); this.s = grow(this.s);
        }
        let id = this.sources.get(source || '');
        if (id === undefined) { id = Math.min(255, this.sources.size); this.sources.set(source || '', id); }
        if (this.n && time < this.t[this.n - 1]) this.sorted = false;
        this.t[this.n] = time; this.v[this.n] = bpm; this.s[this.n] = id; this.n++;
    }

    private sort() {
        if (this.sorted) return;
        const order = Array.from({ length: this.n }, (_, i) => i).sort((a, b) => this.t[a] - this.t[b]);
        const t = new Float64Array(this.t.length), v = new Uint16Array(this.v.length), s = new Uint8Array(this.s.length);
        order.forEach((from, to) => { t[to] = this.t[from]; v[to] = this.v[from]; s[to] = this.s[from]; });
        this.t = t; this.v = v; this.s = s; this.sorted = true;
    }

    /**
     * The samples between two times. When the workout's own app or device wrote some (the watch that recorded it),
     * only those, so a second heart-rate source worn at the same time doesn't mix in.
     */
    between(start: number, end: number, preferSource?: string): { t: number; bpm: number }[] {
        this.sort();
        let lo = 0, hi = this.n;
        while (lo < hi) { const mid = (lo + hi) >> 1; if (this.t[mid] < start) lo = mid + 1; else hi = mid; }
        const out: { t: number; bpm: number; s: number }[] = [];
        for (let i = lo; i < this.n && this.t[i] <= end; i++) out.push({ t: this.t[i], bpm: this.v[i], s: this.s[i] });
        const own = preferSource !== undefined ? this.sources.get(preferSource) : undefined;
        const pick = own !== undefined && out.some(x => x.s === own) ? out.filter(x => x.s === own) : out;
        return pick.map(({ t, bpm }) => ({ t, bpm }));
    }
}

/**
 * Reads export.xml as it streams in: `push` each decoded piece of text, then `end`. Keeps the workouts (with their
 * statistics, metadata and route files) and the heart-rate samples; skips everything else without parsing it.
 */
export class HealthXmlReader {
    readonly workouts: HealthWorkout[] = [];
    readonly heartRate = new HeartRateSamples();
    private buf = '';
    private stack: string[] = [];
    private workout: HealthWorkout | null = null;
    private sawRoot = false;

    push(text: string) { this.buf += text; this.drain(); }

    end() {
        this.drain();
        if (!this.sawRoot) throw new Error('This is not an Apple Health export: export.xml has no HealthData');
    }

    private drain() {
        const s = this.buf;
        let i = 0;
        for (;;) {
            const lt = s.indexOf('<', i);
            if (lt < 0) { i = s.length; break; }
            i = lt;
            const c = s.charCodeAt(lt + 1);
            if (Number.isNaN(c)) break;
            if (c === 63 /* ? */) { const e = s.indexOf('?>', lt); if (e < 0) break; i = e + 2; continue; }
            if (c === 33 /* ! */) {
                const e = this.declarationEnd(s, lt);
                if (e < 0) break;
                i = e; continue;
            }
            const e = tagEnd(s, lt);
            if (e < 0) break;
            const tag = s.slice(lt, e + 1);
            i = e + 1;
            if (c === 47 /* / */) { this.close(this.stack.pop()); continue; }
            const nameEnd = tag.search(/[\s/>]/);
            const name = tag.slice(1, nameEnd < 0 ? undefined : nameEnd);
            this.open(name, tag);
            if (tag.charCodeAt(tag.length - 2) === 47) this.close(name); else this.stack.push(name);
        }
        this.buf = s.slice(i);
    }

    /** End (just past) of a comment, CDATA or DOCTYPE starting at `lt`; -1 when it isn't all here yet. */
    private declarationEnd(s: string, lt: number): number {
        if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt + 4); return e < 0 ? -1 : e + 3; }
        if (s.startsWith('<![CDATA[', lt)) { const e = s.indexOf(']]>', lt); return e < 0 ? -1 : e + 3; }
        // <!DOCTYPE HealthData [ <!ATTLIST …> … ]>: the internal subset holds its own '>'s.
        let depth = 0, quote = 0;
        for (let k = lt + 2; k < s.length; k++) {
            const ch = s.charCodeAt(k);
            if (quote) { if (ch === quote) quote = 0; continue; }
            if (ch === 34 || ch === 39) quote = ch;
            else if (ch === 91) depth++;
            else if (ch === 93) depth--;
            else if (ch === 62 && depth <= 0) return k + 1;
        }
        return -1;
    }

    private open(name: string, tag: string) {
        const parent = this.stack[this.stack.length - 1];
        if (name === 'Record') {
            if (tag.indexOf(HEART_RATE) < 0) return;
            const a = tagAttributes(tag);
            this.heartRate.add(appleTime(a.startDate), Number(a.value), a.sourceName);
            return;
        }
        if (name === 'HealthData') { this.sawRoot = true; return; }
        if (name === 'Workout') {
            const a = tagAttributes(tag);
            const start = appleTime(a.startDate), end = appleTime(a.endDate);
            const durationMin = num(a.duration);
            const unit = (a.durationUnit || 'min').toLowerCase();
            this.workout = {
                type: a.workoutActivityType || '',
                sourceName: a.sourceName,
                device: deviceName(a.device),
                start, end,
                durationS: durationMin === undefined ? undefined : unit === 's' || unit === 'sec' ? durationMin : unit === 'hr' || unit === 'h' ? durationMin * 3600 : durationMin * 60,
                distanceM: metres(num(a.totalDistance), a.totalDistanceUnit),
                calories: kcal(num(a.totalEnergyBurned), a.totalEnergyBurnedUnit),
                routes: [],
            };
            return;
        }
        const w = this.workout;
        if (!w) return;
        if (name === 'WorkoutStatistics' && parent === 'Workout') {
            const a = tagAttributes(tag);
            const type = a.type || '';
            if (/^HKQuantityTypeIdentifierDistance/.test(type)) { const d = metres(num(a.sum), a.unit); if (d !== undefined) w.distanceM = d; }
            else if (type === 'HKQuantityTypeIdentifierActiveEnergyBurned') { const k = kcal(num(a.sum), a.unit); if (k !== undefined) w.calories = k; }
            else if (type === 'HKQuantityTypeIdentifierHeartRate') { w.avgHeartRate = num(a.average); w.maxHeartRate = num(a.maximum); }
        } else if (name === 'MetadataEntry' && parent === 'Workout') {
            const a = tagAttributes(tag);
            if (a.key === 'HKElevationAscended') w.elevationGainM = quantityMetres(a.value);
            else if (a.key === 'HKIndoorWorkout') w.indoor = a.value === '1';
            else if (a.key === 'HKTimeZone' && /^[A-Za-z_]+(\/[A-Za-z0-9_+-]+)*$/.test(a.value || '')) w.timezone = a.value;
        } else if (name === 'FileReference' && parent === 'WorkoutRoute') {
            const path = tagAttributes(tag).path;
            if (path) w.routes.push(path);
        }
    }

    private close(name: string | undefined) {
        if (name === 'Workout' && this.workout) {
            if (Number.isFinite(this.workout.start)) this.workouts.push(this.workout);
            this.workout = null;
        }
    }
}

/** End of the start or end tag at `lt` (its '>', outside quoted attribute values); -1 when it isn't all here yet. */
const tagEnd = (s: string, lt: number): number => {
    let e = s.indexOf('>', lt);
    while (e >= 0) {
        // An even number of quotes before the '>' means it closes the tag (almost always the first one).
        let quotes = 0;
        for (let k = s.indexOf('"', lt); k >= 0 && k < e; k = s.indexOf('"', k + 1)) quotes++;
        if (quotes % 2 === 0) return e;
        e = s.indexOf('>', e + 1);
    }
    return -1;
};

/* --------------------------------------------------------------- to activities --------------------------------------------------------------- */

/** A stable id: the same workout imported twice is the same activity. */
export const appleActivityId = (w: Pick<HealthWorkout, 'start' | 'type'>) => `apple-${Math.round(w.start / 1000)}-${appleSport(w.type).toLowerCase()}`;

/** Finds a route named by the export ("/workout-routes/x.gpx") among the archive's files ("apple_health_export/workout-routes/x.gpx"). */
export const findRouteFile = (names: string[], path: string): string | undefined => {
    const want = path.replace(/^\.?\//, '').toLowerCase();
    return names.find(n => n.toLowerCase() === want) || names.find(n => n.toLowerCase().endsWith(`/${want}`));
};

/** Gives each route point the heart rate measured nearest to it (within 30 s), so the charts get a heart-rate line. */
export const withHeartRate = (points: TrackPoint[], samples: { t: number; bpm: number }[]): TrackPoint[] => {
    if (!samples.length) return points;
    let j = 0;
    return points.map(p => {
        if (p.t === undefined || p.hr !== undefined) return p;
        while (j + 1 < samples.length && samples[j + 1].t <= p.t) j++;
        const near = [samples[j], samples[j + 1]].filter(Boolean).reduce((a, b) => (Math.abs(b.t - p.t!) < Math.abs(a.t - p.t!) ? b : a));
        return Math.abs(near.t - p.t) <= 30000 ? { ...p, hr: near.bpm } : p;
    });
};

/**
 * One workout as a parsed activity (route points, the workout's own totals), ready for `toSportActivity`. Heart
 * rate comes from the workout's statistics, or else from the samples recorded during it.
 */
export const workoutToParsed = (w: HealthWorkout, routePoints: TrackPoint[], heartRate: { t: number; bpm: number }[]): ParsedActivity => {
    const points = withHeartRate(routePoints, heartRate);
    const bpm = heartRate.map(s => s.bpm);
    const elapsed = Number.isFinite(w.end) && w.end > w.start ? (w.end - w.start) / 1000 : undefined;
    return {
        sport: appleSport(w.type),
        startTime: new Date(w.start).toISOString(),
        points,
        totals: {
            distanceM: w.distanceM && w.distanceM > 0 ? w.distanceM : undefined,
            movingTimeS: w.durationS ?? elapsed,
            elapsedTimeS: elapsed,
            elevationGainM: w.elevationGainM,
            avgHeartRate: w.avgHeartRate ?? (bpm.length ? bpm.reduce((a, b) => a + b, 0) / bpm.length : undefined),
            maxHeartRate: w.maxHeartRate ?? (bpm.length ? Math.max(...bpm) : undefined),
            calories: w.calories,
        },
    };
};

/** What the import adds to `toSportActivity`'s result: the zone where it happened. */
export const withWorkoutExtras = (act: SportActivity, w: HealthWorkout): SportActivity => (w.timezone ? { ...act, timezone: w.timezone } : act);
