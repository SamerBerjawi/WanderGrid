export type RoutePoint = [number, number] | [number, number, number | null];
export interface PlannedRouteRecord {
    id: string; ownerId?: string; name: string; sport: 'hike'; source: 'drawn' | 'gpx';
    points: RoutePoint[]; elevationSource?: 'gpx' | 'open-meteo' | 'none';
    waypoints?: Array<{ lat: number; lon: number; name?: string }>;
    followsPaths?: boolean; tripId?: string | null; date?: string | null; placeId?: string | null; activityId?: string | null;
    notes?: string | null; createdAt?: string; updatedAt?: string; version?: number;
}
export interface RouteMetrics {
    distanceKm: number; ascentM: number | null; descentM: number | null; minEleM: number | null; maxEleM: number | null; maxGradePct: number | null;
    elevationCoverage: number; durationMin: number; loop: boolean; difficulty: { level: 'easy' | 'moderate' | 'hard'; reasons: string[] };
}
export declare const PLANNED_ROUTE_ID: RegExp;
export declare const PLANNED_SPORTS: readonly string[];
export declare const ROUTE_SOURCES: readonly string[];
export declare const ELEVATION_SOURCES: readonly string[];
export declare const ROUTE_LIMITS: Readonly<{ points: number; name: number; notes: number; waypoints: number }>;
export declare const ELEVATION_THRESHOLD_M: number;
export declare function plannedRouteProblem(r: unknown): string | null;
export declare function metresBetween(a: RoutePoint | number[], b: RoutePoint | number[]): number;
export declare function routeProfile(points: RoutePoint[]): { d: number[]; ele: Array<number | null> };
export declare function hikingMinutes(km: number, ascentM: number | null, descentM: number | null): number;
export declare function routeMetrics(points: RoutePoint[]): RouteMetrics;
export declare function difficultyOf(km: number, ascentM: number | null, maxGradePct: number | null): RouteMetrics['difficulty'];
export declare function thinPoints<T>(points: T[], max?: number): T[];
export declare function trackMatch(routePoints: RoutePoint[], track: Array<[number, number]>): number;
export declare function plannedRouteGpx(route: Pick<PlannedRouteRecord, 'name' | 'points' | 'waypoints'>): string;
