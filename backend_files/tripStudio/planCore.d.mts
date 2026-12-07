// Types for planCore.mjs (Trip Studio planner, docs/TRIP_STUDIO.md phase 2). Plain JS shared by the server and the app.
import type { Climate, Destination, Place, Season } from './packCore.mjs';

export type Pace = 'relaxed' | 'balanced' | 'intensive';
export const PACES: Readonly<Record<Pace, { label: string; hours: number }>>;
export const COMFORT: Readonly<{ minHigh: number; maxHigh: number; wetMm: number }>;

export interface PlanBrief {
    start?: string; end?: string; nights?: number; pace?: Pace; route?: 'nearest' | 'draft'; travel?: 'rail' | 'road';
    needs?: { stroller?: boolean; wheelchair?: boolean };
    travellers?: { childAges?: number[] };
}
export interface PlanInput {
    brief: PlanBrief;
    destinations: { id: string; nights: number }[];
    items: { placeId: string; state: 'must' | 'saved' | 'skip'; name?: string }[];
    pins?: { placeId: string; date: string }[];
    transferTimes?: { from: string; to: string; hours: number }[];
    routes?: Record<string, { mode: 'rail' | 'road'; km: number; minutes?: number }>;
}
export interface PlanCatalog { destinations: Destination[]; places: Place[]; seasons: Season[]; climate: Climate[] }

export interface Estimate { km: number | null; hours: number; basis: 'own' | 'routed' | 'estimate' | 'unknown'; note: string; mode?: 'rail' | 'road' }
export interface PlanStay {
    destinationId: string; name: string; countryCode: string | null; lat: number | null; lon: number | null; nights: number; from: string; to: string; reason: string;
    dayTrips: { destinationId: string; name: string; lat: number | null; lon: number | null; reason: string }[];
}
export interface PlanTransfer extends Estimate { from: string; to: string; date: string }
export interface PlanItem {
    placeId: string; name: string; state: 'must' | 'saved'; priority: string | null; destinationId: string; hours: number;
    lat: number | null; lon: number | null; booking: string | null; why: string[];
}
export interface PlanDay {
    date: string; weekday: string; base: string; dayTrip: { destinationId: string; name: string; hours: number; km: number | null; basis: Estimate['basis']; note: string | null } | null;
    capacity: number; used: number; travel: number; load: number; items: PlanItem[]; notes: string[];
}
export interface PlanLeftOut { placeId: string; name: string; state: 'must' | 'saved'; destinationId?: string; reason: string }
export interface PlanWarning { kind: 'missing' | 'route' | 'pin' | 'booking' | 'access' | 'left-out'; message: string; placeId?: string }
export interface PlanSummary {
    nights: number; days: number; stays: number; dayTrips: number; placed: number; leftOut: number;
    mustPlaced: number; mustTotal: number; travelHours: number; freeHours: number;
}
export type Plan =
    | { ok: true; pace: Pace; paceHours: number; dates: { start: string; end: string; nights: number }; route: 'nearest' | 'draft';
        travel: 'rail' | 'road'; legs: { from: string; to: string; key: string; travel: 'rail' | 'road' }[];
        stays: PlanStay[]; transfers: PlanTransfer[]; days: PlanDay[]; leftOut: PlanLeftOut[]; warnings: PlanWarning[]; summary: PlanSummary }
    | { ok: false; pace: Pace; error: 'needs-dates' | 'needs-destinations' | 'needs-base'; message: string };

export interface MonthRow {
    month: number; score: number; reason: string;
    climate: { destinationId: string; name: string; tmax: number | null; tmin: number | null; precip: number | null; comfort: { level: 'good' | 'fair' | 'poor' | 'unknown'; reason: string } }[];
    seasonal: Record<'in' | 'edge' | 'out' | 'unknown', { placeId: string; name: string; state: string }[]>;
}
export interface DateWindow {
    start: string; end: string; nights: number; leaveDays: number; inSeason: string[]; mustIn: number;
    comfortGood: number; comfortOf: number; reason: string;
}
export interface PlanAlternative { pace: Pace; label: string; ok: boolean; summary: PlanSummary | null }
export interface PlanResponse {
    input: PlanInput; plan: Plan; months: MonthRow[]; year: number; alternatives?: PlanAlternative[]; windows?: DateWindow[];
    pack?: { id: string; version: string };
    /** Legs still being routed (server only): ask again shortly. */
    routesPending?: number;
}

export function hoursText(hours: number): string;
export function addDays(iso: string, n: number): string;
export function daysBetween(a: string, b: string): number;
export function km(a: { lat?: number | null; lon?: number | null } | null | undefined, b: { lat?: number | null; lon?: number | null } | null | undefined): number | null;
export function pairKey(a: string, b: string): string;
export function legEstimate(a: { id: string; lat?: number | null; lon?: number | null }, b: { id: string; lat?: number | null; lon?: number | null }, options?: { routes?: Map<string, { mode: string; km: number; minutes?: number }>; own?: Map<string, { hours: number }>; travel?: 'rail' | 'road' }): Estimate | null;
export function transferEstimate(a: { lat?: number | null; lon?: number | null }, b: { lat?: number | null; lon?: number | null }): Estimate | null;
export function readOpeningHours(osm: string | null | undefined): { open: Set<number> | null; closedDates: { start: string; end: string }[]; text: string };
export function openOnDate(hours: ReturnType<typeof readOpeningHours> | null, iso: string): { status: 'open' | 'closed' | 'unknown'; reason: string };
export function tripDates(brief: PlanBrief | undefined, draftNights: number): { start: string; end: string; nights: number } | null;
export function planTrip(input: PlanInput, catalog: PlanCatalog, options?: { pace?: Pace }): Plan;
export function planAlternatives(input: PlanInput, catalog: PlanCatalog): PlanAlternative[];
export function monthOverview(input: PlanInput, catalog: PlanCatalog, year: number): MonthRow[];
export function dateWindows(input: PlanInput, catalog: PlanCatalog, options: { from: string; to: string; nights: number; freeDates?: string[]; weekend?: number[]; limit?: number }): DateWindow[];
export function planResponse(body: unknown, catalog: PlanCatalog, options?: { year?: number; routes?: PlanInput['routes']; travelModes?: ('rail' | 'road')[] }): PlanResponse;
