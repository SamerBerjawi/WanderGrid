export interface LocPoint { t: number; lat: number; lon: number; acc?: number }
export interface MaskZone { lat: number; lon: number; radiusM: number }
export interface Stop { key: string; lat: number; lon: number; start: number; end: number; minutes: number; points: number }
export interface Candidate { itemId: string; kind: 'activity' | 'stay' | 'stop'; placeId?: string | null; name: string; lat: number; lon: number; date: string; endDate?: string }
export interface Suggestion { stopKey: string; itemId: string; kind: Candidate['kind']; placeId: string | null; name: string; distanceM: number; date: string }
export interface Dropped { invalid: number; duplicates: number; accuracy: number; spikes: number; masked: number }
export interface RecordedTrack {
    segments: Array<Array<[number, number, number]>>; stops: Stop[]; distanceKm: number; method: string; points: number; received: number; gaps: number; dropped: Dropped; from: number | null; to: number | null;
}
export declare const LOCATION_DEFAULTS: Readonly<{ maxAccuracyM: number; spikeKmh: number; gapMinutes: number; jumpKm: number; stopRadiusM: number; stopMinutes: number; matchRadiusM: number; maxPoints: number }>;
export declare const DISTANCE_METHOD: string;
export declare const metres: (a: { lat: number; lon: number }, b: { lat: number; lon: number }) => number;
export declare const parsePoint: (p: unknown) => LocPoint | null;
export declare const masked: (p: { lat: number; lon: number }, zones?: MaskZone[]) => boolean;
export declare const cleanPoints: (raw: unknown[], options?: { zones?: MaskZone[]; maxAccuracyM?: number; spikeKmh?: number }) => { points: LocPoint[]; dropped: Dropped };
export declare const segmentsOf: (points: LocPoint[], options?: { gapMinutes?: number; jumpKm?: number }) => LocPoint[][];
export declare const distanceKm: (segs: LocPoint[][]) => number;
export declare const detectStops: (points: LocPoint[], options?: { radiusM?: number; minMinutes?: number }) => Stop[];
export declare const localDate: (t: number, zone?: string | null) => string;
export declare const matchStops: (stops: Stop[], candidates: Candidate[], options?: { radiusM?: number; zone?: string | null; rejected?: string[] }) => Suggestion[];
export declare const thin: <T>(points: T[], max?: number) => T[];
export declare const buildTrack: (raw: unknown[], options?: { zones?: MaskZone[]; stopRadiusM?: number; stopMinutes?: number }) => RecordedTrack;
export declare const parseZones: (text: string) => { zones: MaskZone[]; bad: string[] };
