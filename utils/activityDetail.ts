/**
 * Hike, Bike, Run: what an activity's detail card shows, worked out from the stored activity. Pure functions.
 * Pace (minutes per kilometre) for runs, hikes and walks; speed (km/h) for rides; pace per 100 m for swims.
 */
import type { SportActivity, SportActivitySummary } from '../types';
import { formatDistance, formatDuration, sportGroup } from './activityStats';
import { speedSeries } from './activityStreams';

type Act = Pick<SportActivitySummary, 'sport' | 'startTime'> & Partial<Pick<SportActivity, 'distanceM' | 'movingTimeS' | 'elapsedTimeS' | 'elevationGainM' | 'avgHeartRate' | 'maxHeartRate' | 'calories' | 'timezone'>>;

/** How an activity's speed reads: pace per km, km/h, or pace per 100 m. */
export type SpeedStyle = 'pace' | 'speed' | 'swim';
export const speedStyle = (sport: string): SpeedStyle => {
    const g = sportGroup(sport);
    return g === 'ride' ? 'speed' : g === 'swim' ? 'swim' : g === 'other' && /ski|skate|row|kayak|paddl|canoe/i.test(sport) ? 'speed' : 'pace';
};

/** "1:02:03" or "4:05": a clock-style duration (rounded to the second; never "4:60"). */
export const formatClock = (seconds: number): string => {
    const s = Math.max(0, Math.round(seconds));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(sec).padStart(2, '0')}` : `${m}:${String(sec).padStart(2, '0')}`;
};

/** A speed in metres per second as the sport reads it: "5:02 /km", "24.3 km/h" or "1:55 /100 m". */
export const formatSpeed = (metresPerSecond: number | null | undefined, style: SpeedStyle): string => {
    if (!metresPerSecond || !Number.isFinite(metresPerSecond) || metresPerSecond <= 0) return '–';
    if (style === 'speed') return `${(metresPerSecond * 3.6).toFixed(1)} km/h`;
    if (style === 'swim') return `${formatClock(100 / metresPerSecond)} /100 m`;
    return `${formatClock(1000 / metresPerSecond)} /km`;
};

/** Average moving speed in m/s, or undefined without distance and time. */
export const averageSpeed = (a: Act): number | undefined => {
    const t = a.movingTimeS ?? a.elapsedTimeS;
    return a.distanceM && t ? a.distanceM / t : undefined;
};

/** "07:32" in the zone where the activity happened (or the browser's, when it is not known). */
export const timeOfDay = (iso: string, timeZone?: string): string => {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '';
    try {
        return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(d);
    } catch {
        return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', hour12: false }).format(d);
    }
};

/** "Morning", "Lunch", "Afternoon", "Evening" or "Night", from the local start hour. */
export const partOfDay = (iso: string, timeZone?: string): string => {
    const h = Number(timeOfDay(iso, timeZone).slice(0, 2));
    if (!Number.isFinite(h)) return '';
    return h < 5 ? 'Night' : h < 11 ? 'Morning' : h < 14 ? 'Lunch' : h < 18 ? 'Afternoon' : h < 22 ? 'Evening' : 'Night';
};

export interface Fact { label: string; value: string }

/** The key figures under the hero distance, in reading order; only those the activity has. */
export const keyFacts = (a: Act): Fact[] => {
    const style = speedStyle(a.sport);
    const moving = a.movingTimeS ?? a.elapsedTimeS;
    const out: Fact[] = [];
    if (moving) out.push({ label: 'Moving time', value: formatDuration(moving) });
    const v = averageSpeed(a);
    if (v) out.push({ label: style === 'speed' ? 'Avg speed' : 'Avg pace', value: formatSpeed(v, style) });
    if (a.elevationGainM !== undefined) out.push({ label: 'Climb', value: `${Math.round(a.elevationGainM).toLocaleString('en-US')} m` });
    if (a.elapsedTimeS && a.movingTimeS && a.elapsedTimeS - a.movingTimeS >= 60) out.push({ label: 'Elapsed', value: formatDuration(a.elapsedTimeS) });
    if (a.avgHeartRate) out.push({ label: 'Avg heart rate', value: `${Math.round(a.avgHeartRate)} bpm` });
    if (a.maxHeartRate) out.push({ label: 'Max heart rate', value: `${Math.round(a.maxHeartRate)} bpm` });
    if (a.calories) out.push({ label: 'Calories', value: `${Math.round(a.calories).toLocaleString('en-US')} kcal` });
    return out;
};

/** The big number on the card: distance, or the time when there is no distance (a workout, a treadmill without GPS). */
export const heroFigure = (a: Act): { value: string; unit: string } | null => {
    if (a.distanceM && a.distanceM >= 10) {
        const [value, unit] = formatDistance(a.distanceM).split(' ');
        return { value, unit: unit === 'km' ? 'kilometres' : unit };
    }
    const t = a.movingTimeS ?? a.elapsedTimeS;
    return t ? { value: formatClock(t), unit: 'moving' } : null;
};

/**
 * The heart rate the zones are measured against: the highest the member has recorded (a good stand-in for their
 * maximum when none is set), and at least the activity's own maximum.
 */
export const zoneMaxHeartRate = (acts: Pick<SportActivitySummary, 'maxHeartRate'>[], own?: number): number | undefined => {
    const all = acts.map(a => a.maxHeartRate || 0).concat(own || 0).filter(v => v > 0 && v < 260);
    return all.length ? Math.max(...all) : undefined;
};

/** Why an activity has no charts, in one line for the card, or null when it has them. */
export const streamsNote = (a: Pick<SportActivity, 'source' | 'streams'> & { hasTrack?: boolean; track?: string }): string | null => {
    if (a.streams) return null;
    if (a.source === 'strava') return 'Strava sync brings totals and the route only. Import the activity file to see charts and splits.';
    if (a.source === 'manual') return null;
    if (!a.track && !a.hasTrack) return null;
    return 'Charts and splits come from the activity file. Import your Strava export (or the file) again to add them.';
};

/** The speed line drawn on the card, in the sport's unit: minutes per km (pace), km/h, or minutes per 100 m. */
export const speedChartValues = (a: Pick<SportActivity, 'sport' | 'streams'>): (number | null)[] => {
    const style = speedStyle(a.sport);
    return speedSeries(a.streams).map(v => {
        if (v === null || v <= 0) return null;
        if (style === 'speed') return Math.round(v * 36) / 10;
        // A pace slower than 30 min/km (or 10 min/100 m) is standing about, not moving: left out of the line.
        const pace = style === 'swim' ? 100 / v / 60 : 1000 / v / 60;
        return pace > (style === 'swim' ? 10 : 30) ? null : Math.round(pace * 100) / 100;
    });
};
