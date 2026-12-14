// Types for packCore.mjs (Trip Studio catalog core, docs/TRIP_STUDIO.md). The module is plain JS shared by the server
// and the app; these declarations let the app import it with types, like icsFeed.d.mts.

export type CategoryId =
    | 'iconic' | 'nature' | 'parks-gardens' | 'beaches' | 'wildlife' | 'culture-history' | 'heritage' | 'religious'
    | 'architecture' | 'museums-art' | 'food-markets' | 'shopping' | 'nightlife' | 'family' | 'theme-parks'
    | 'hiking-adventure' | 'wellness' | 'photography' | 'events-festivals' | 'tours-classes' | 'local-traditions' | 'unique';
export type Priority = 'iconic' | 'highlight' | 'standard' | 'hidden-gem';
export type PlaceKind = 'site' | 'experience' | 'variant' | 'event';
export type DestinationKind = 'base' | 'daytrip' | 'both';
export type Setting = 'indoor' | 'outdoor' | 'mixed';
export type Booking = 'required' | 'required-timed' | 'required-dated' | 'recommended' | 'none';
export type Tri = 'yes' | 'no' | 'limited' | 'unknown';
export type SeasonKind = 'phenology' | 'event' | 'operating';
export type Confidence = 'observed-normal' | 'official' | 'documented' | 'approximate';
export type TrailDifficulty = 'easy' | 'moderate' | 'challenging' | 'alpine';
export type TrailRouteType = 'loop' | 'out-and-back' | 'point-to-point';
export type PackStatus = 'not-installed' | 'importing' | 'ready' | 'stale' | 'failed';
export type SeasonStatus = 'in' | 'edge' | 'out' | 'unknown';

export interface PackSource { id: string; name: string; url: string; license: string; attribution?: string | null; retrieved?: string | null }
export interface SourceRef { id: string; fields?: string[]; ref?: string | null; url?: string | null; retrieved?: string | null; revision?: number | string | null }
export interface PackImage { file: string; author?: string | null; credit?: string | null; license: string; ratio?: number | null }
export declare const RANGE_BASES: readonly ['editorial', 'sourced', 'rule'];
export interface Range { min: number; typical: number; max: number; basis?: 'editorial' | 'sourced' | 'rule'; rule?: string; unit?: string }
export interface Link { label: string; url: string }
/** An editor's pick: an article elsewhere worth reading (link only). */
export interface Pick { site: string; title: string; url: string }

export interface Destination {
    id: string; name: string; localName?: string | null; region?: string | null; countryCode: string; timezone: string;
    lat?: number | null; lon?: number | null; kind: DestinationKind; stay?: Range | null; dayTripFrom?: string[];
    tags: CategoryId[]; summary: string; image?: PackImage | null; wikidata?: string | null; website?: string | null;
    links?: Link[]; picks?: Pick[]; sources: SourceRef[];
}

export type SeasonWindow =
    | { type: 'normal'; start: string; end: string; peak?: string | null; spreadDays: number; period?: string }
    | { type: 'annual'; ranges: { start: string; end: string }[] }
    | { type: 'dated'; ranges: { start: string; end: string }[] }
    | { type: 'monthly'; day: number }
    | { type: 'nth-weekday'; month: number; weekday: number; nth: number; days: number }
    | { type: 'varies'; months: number[] };

export interface Season {
    id: string; kind: SeasonKind; label: string; destinationIds: string[]; window: SeasonWindow; confidence: Confidence;
    note?: string | null; sources: SourceRef[];
}

export interface PlaceTrail {
    difficulty?: TrailDifficulty | null;
    distanceKm?: number | null;
    ascentM?: number | null;
    elevationM?: number | null;
    routeType?: TrailRouteType | null;
    sacScale?: string | null;
}

export interface Place {
    id: string; destinationId: string; kind: PlaceKind; parentId?: string | null; concept?: boolean; name: string;
    localName?: string | null; categories: CategoryId[]; summary: string; lat?: number | null; lon?: number | null;
    duration?: Range | null; setting?: Setting | null; priority: Priority; hiddenGem?: { reason: string } | null;
    booking?: Booking | null; openingHours?: { osm: string; source: string } | null;
    price?: { amount: number; currency: string; asOf: string; source: string; note?: string | null } | null;
    seasons?: string[]; events?: string[];
    suitability?: { stroller?: Tri; wheelchair?: Tri; minAge?: number | null; notes?: string[] } | null;
    heritage?: string[]; trail?: PlaceTrail | null; website?: string | null; image?: PackImage | null; wikidata?: string | null; links?: Link[]; picks?: Pick[];
    sources: SourceRef[];
}

export interface ClimateMonth { tmax: number; tmin: number; precip: number; wetDays?: number | null; daylightH?: number | null }
export interface Climate { destinationId: string; period: string; kind?: string; months: ClimateMonth[]; sources: SourceRef[] }

export interface PackManifest {
    id: string; version: string; title: string; description: string | null; countries: string[]; coverage: 'partial' | 'complete';
    builtAt: string | null; schemaVersion: string; sources: PackSource[];
    counts: { destinations: number; places: number; seasons: number; climate: number };
    /** Ways of travel between stays the planner offers (absent in packs installed before this field: both). */
    travel?: ('rail' | 'road')[];
}

export interface PackDocument {
    format: string; schema_version: string;
    pack: { id: string; version: string; title: string; description?: string; countries: string[]; coverage: 'partial' | 'complete'; sources: PackSource[]; builtAt?: string; travel?: ('rail' | 'road')[] };
    destinations: Destination[]; places: Place[]; seasons?: Season[]; climate?: Climate[];
}

export type When = { month: number; year: number; start?: undefined; end?: undefined } | { start: string; end: string; month?: undefined; year?: undefined };
export interface StatusResult { status: SeasonStatus; reason: string; date?: string }
export interface Fit extends StatusResult { seasonId: string; label: string }

export interface PlaceCard {
    id: string; destinationId: string; kind: PlaceKind; parentId: string | null; concept: boolean; name: string; localName: string | null;
    categories: CategoryId[]; summary: string; lat: number | null; lon: number | null; duration: Range | null; setting: Setting | null;
    priority: Priority; hiddenGem: { reason: string } | null; booking: Booking | null; image: PackImage | null; heritage: string[];
    trail?: PlaceTrail | null;
    seasons: string[]; events: string[]; hasHours: boolean; hasPrice: boolean; fit: Fit | null;
}
export interface SeasonHighlight extends StatusResult { id: string; label: string; kind: SeasonKind }
export interface DestinationCard {
    id: string; name: string; localName: string | null; region: string | null; countryCode: string; kind: DestinationKind;
    stay: Range | null; dayTripFrom: string[]; tags: CategoryId[]; summary: string; image: PackImage | null;
    lat: number | null; lon: number | null; placeCount: number;
    climateMonth: (ClimateMonth & { period: string }) | null; seasonHighlights: SeasonHighlight[];
}

export interface PlaceFilters {
    q?: string; destinationId?: string; categories?: string[]; setting?: Setting; maxMinutes?: number; priorities?: string[];
    kinds?: string[]; difficulties?: TrailDifficulty[]; when?: When | null; inSeasonOnly?: boolean; includeOutOfSeason?: boolean;
}

export const PACK_FORMAT: string;
export const IMAGE_LICENSE: RegExp;
export const TRAVEL_MODES: readonly ('rail' | 'road')[];
export const PACK_MAJOR: number;
export const MAX_PACK_BYTES: number;
export const CATEGORIES: Readonly<Record<CategoryId, string>>;
export const PRIORITIES: readonly Priority[];
export const PLACE_KINDS: readonly PlaceKind[];
export const DESTINATION_KINDS: readonly DestinationKind[];
export const SETTINGS: readonly Setting[];
export const BOOKING: readonly Booking[];
export const TRI: readonly Tri[];
export const SEASON_KINDS: readonly SeasonKind[];
export const CONFIDENCE: readonly Confidence[];
export const TRAIL_DIFFICULTIES: readonly TrailDifficulty[];
export const TRAIL_ROUTE_TYPES: readonly TrailRouteType[];
export const PACK_STATUSES: readonly PackStatus[];

export function isSafePublicUrl(value: unknown): boolean;
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number;
export function validatePack(doc: unknown, options?: { byteLength?: number }): { ok: boolean; errors: string[]; warnings: string[]; counts: PackManifest['counts'] | null; manifest: PackManifest | null };
export function foldText(value: unknown): string;
export function searchTextOf(record: Partial<Place> & Partial<Destination>): string;
export function seasonStatusOnDate(season: Season, isoDate: string): StatusResult;
export function seasonStatusInRange(season: Season, startIso: string, endIso?: string): StatusResult;
export function seasonStatusInMonth(season: Season, month: number, year: number): StatusResult;
export function placeSeasonFit(place: Place | PlaceCard, seasonsById: Map<string, Season>, when: When | null | undefined): Fit | null;
export function isSeasonGated(place: { kind: PlaceKind }): boolean;
export function filterPlaces(places: Place[], seasonsById: Map<string, Season>, filters?: PlaceFilters): { place: Place; fit: Fit | null }[];
export function filterDestinations(dests: Destination[], filters?: { q?: string; tags?: string[]; kind?: DestinationKind }): Destination[];
export function climateForMonth(climate: Climate | null | undefined, month: number): ClimateMonth | null;
export function commonsThumbUrl(file: string, width?: number): string;
export function commonsPageUrl(file: string): string;
export function whenOf(query: Record<string, unknown> | null | undefined, defaultYear: number): When | null;
export function placeCard(place: Place, fit?: Fit | null): PlaceCard;
export function seasonHighlights(seasons: Season[], destinationId: string, when: When | null): SeasonHighlight[];
export function destinationCard(d: Destination, options?: { climate?: Climate | null; seasons?: Season[]; placeCount?: number; when?: When | null }): DestinationCard;
export function seasonMonths(seasons: Season[], year: number): { id: string; months: SeasonStatus[] }[];
export function sourcesUsedBy(place: Place, seasons: Season[], packSources: PackSource[] | null | undefined): PackSource[];
/** An installed pack as a re-installable pack file (records sorted by id). */
export function packFromCatalog(manifest: PackManifest, records: { destinations?: Destination[]; places?: Place[]; seasons?: Season[]; climate?: Climate[] }): PackDocument;
/** Plain-text credits for a pack file: sources with licences, then each image's author and licence. */
export function packCredits(doc: PackDocument): string;
export declare function validMonthDay(s: string): boolean;
