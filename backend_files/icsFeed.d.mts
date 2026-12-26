export interface FeedOptions {
    trips: boolean;
    flights: boolean;
    transport: boolean;
    stays: boolean;
    activities: boolean;
    leave: boolean;
    holidays: boolean;
    planning: boolean;
    stay: 'split' | 'span';
    cost: boolean;
    reminders: boolean;
    private: 'full' | 'busy' | 'hide';
    redactPrivate?: boolean;
    remindFlight: number;
    remindStay: number;
    remindActivity: number;
}

export interface FeedContext {
    now?: number;
    baseUrl?: string;
    name?: string;
    currency?: string;
    viewer?: 'owner';
    airportTz?: (iata: string) => string | undefined;
    airportName?: (iata: string) => string;
    placeTz?: (place: string, coords?: { lat?: number; lng?: number; tz?: string; countryCode?: string; country?: string } | null) => string | undefined;
    entitlementName?: (id?: string) => string | undefined;
    holidayWorkingDays?: number[];
    holidayWeekendRule?: 'none' | 'monday' | 'lieu';
    holidayCalendars?: Array<{ id: string; countryName?: string; year?: number; holidays?: Array<{ id?: string; name: string; date: string; isIncluded?: boolean }> }>;
    /** The person's leave entries, for the Leave layer. */
    leave?: Array<Record<string, any>>;
    /** Their leave entries linked to a trip (defaults to a lookup in `leave`). */
    leaveForTrip?: (tripId: string) => Array<Record<string, any>>;
}

type AnyRecord = Record<string, any>;

export const DEFAULT_FEED_OPTIONS: Readonly<FeedOptions>;
export const TRIP_FILE_OPTIONS: Readonly<FeedOptions>;
export const FEED_REFRESH: string;
export function parseFeedOptions(query: string | URLSearchParams | AnyRecord | undefined | null): FeedOptions;
export function feedOptionsToQuery(options: Partial<FeedOptions>): string;
export function icsEscape(value: unknown): string;
export function icsFold(line: string): string;
export function validDay(iso: unknown): iso is string;
export function zonedToUtcMs(dateIso: string, time: string, tz?: string): number | null;
export function singleCountryZone(countryCode?: string | null): string | undefined;
export function createPlaceTzResolver(opts?: {
    airports?: Iterable<{ iata?: string; city_name?: string; city?: string; country_code?: string; countryCode?: string; country?: string; timezone?: string; tz?: string; kind?: string }>;
    lookupGeocoded?: (query: string) => string | undefined;
}): (place: string, coords?: { lat?: number; lng?: number; tz?: string; countryCode?: string; country?: string } | null, overrideLookup?: (query: string) => string | undefined) => string | undefined;
export function transportEvent(t: AnyRecord, trip: AnyRecord | null | undefined, options: FeedOptions, ctx: FeedContext): string | null;
export function tripEvents(trip: AnyRecord, options: Partial<FeedOptions>, ctx: FeedContext): string[];
export function leaveEntryEvent(entry: AnyRecord, ctx: FeedContext): string;
export function wrapCalendar(events: string[], name?: string, opts?: { refresh?: boolean }): string;
export function buildFeed(trips: AnyRecord[], options?: Partial<FeedOptions>, ctx?: FeedContext): string;
