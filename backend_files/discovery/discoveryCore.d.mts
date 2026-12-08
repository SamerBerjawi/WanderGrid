import type { PlaceCategory, PlaceRef } from '../places/placeCore.mjs';

export type DiscoverySourceId = 'library' | 'packs' | 'osm' | 'wikipedia';
export type DiscoveryTier = 'iconic' | 'highlight' | 'hidden-gem' | 'standard';
export type DiscoveryStatus = 'ok' | 'skipped' | 'quota' | 'timeout' | 'error' | 'resting';

export interface DiscoverySource {
    id: DiscoverySourceId; name: string; live: boolean; license: string | null; credit: string | null; url: string | null;
    cacheHours?: number; perDay?: number; keeps: string;
}
export declare const DISCOVERY_SOURCES: readonly DiscoverySource[];
export declare const sourceById: (id: string) => DiscoverySource | null;
export declare const DISCOVERY_LIMITS: Readonly<{ radiusM: number; liveRadiusM: number; wikipediaRadiusM: number; results: number; perSource: number }>;
export declare const DISCOVERY_CATEGORIES: readonly PlaceCategory[];
export declare const TIERS: readonly DiscoveryTier[];
export declare const OVERPASS_URLS: readonly string[];

/** What one source said about one place. */
export interface DiscoveryPoi {
    source: DiscoverySourceId; sourceId: string; name: string; lat: number; lon: number; category: PlaceCategory | null;
    wikidata: string | null; tier?: DiscoveryTier | null; refs?: PlaceRef[]; facts: DiscoveryFacts; url: string | null;
    /** OpenStreetMap results: what the mappers recorded (WG-29 PR 5). */
    notability?: OsmNotability;
}
export type OsmSignal = 'wikidata' | 'wikipedia' | 'website' | 'hours' | 'image';
export interface OsmNotability { points: number; signals: OsmSignal[] }
export declare const OSM_NOTABILITY: Readonly<Record<OsmSignal | 'cap', number>>;
export declare function osmNotability(tags?: Record<string, string>): OsmNotability;
/** Facts as their source gives them; absent means unknown. */
export interface DiscoveryFacts { summary?: string; minutes?: number; hiddenGemReason?: string; osmTag?: string; openingHours?: string; wheelchair?: string }

/** One real place, with every source that knows it and why it ranks where it does. */
export interface DiscoveryResult {
    key: string; name: string; lat: number; lon: number; category: PlaceCategory | null; tier: DiscoveryTier | null; distanceM: number;
    wikidata: string | null; placeId: string | null; saved: boolean;
    sources: Array<{ source: DiscoverySourceId; sourceId: string; url: string | null }>;
    facts: DiscoveryFacts; why: string[]; score: number; refs: PlaceRef[];
    /** Route areas (WG-07): how far along the route its nearest spot is, in metres. */
    alongM?: number;
    /** Route areas with a profile: the routed detour; point areas with a profile: the routed way there. */
    detour?: DiscoveryDetour;
    routed?: DiscoveryRouted;
}
export type DiscoveryDetour =
    | { status: 'ok'; extraKm: number; extraMin: number; attribution: string | null; approximate?: boolean }
    | { status: 'pending' } | { status: 'none' | 'error' | 'skipped'; reason: string };
export type DiscoveryRouted =
    | { status: 'ok'; km: number; min: number; attribution: string | null }
    | { status: 'pending' } | { status: 'none' | 'error' | 'skipped'; reason: string };
export interface DiscoverySourceStatus {
    id: DiscoverySourceId; name: string; status: DiscoveryStatus; count: number; license: string | null; credit: string | null; url: string | null; cached?: boolean;
    /** Why a source was not asked, in words (WG-07: an area too large for live sources). */
    reason?: string;
}
export interface DiscoveryResponse {
    center: { lat: number; lon: number }; radiusM: number; liveRadiusM: number; results: DiscoveryResult[]; sources: DiscoverySourceStatus[];
    /** WG-07 areas: what was searched, and whether routed answers are still being worked out (ask again shortly). */
    area?: DiscoveryAreaSummary; pending?: boolean;
}
export type DiscoveryAreaSummary =
    | { kind: 'point'; lat: number; lon: number; r: number; profile: DetourProfile | null }
    | { kind: 'box'; s: number; n: number; w: number; e: number }
    | { kind: 'route'; bufferM: number; lengthM: number; points: number; profile: DetourProfile | null };
export type DetourProfile = 'car' | 'bike' | 'foot';
export type DiscoveryAreaInput =
    | { kind: 'point'; lat: number; lon: number; r: number; profile?: DetourProfile | null }
    | { kind: 'box'; s: number; n: number; w: number; e: number }
    | { kind: 'route'; line: Array<[number, number]>; bufferM?: number; profile?: DetourProfile | null };
export type DiscoveryArea =
    | { kind: 'point'; lat: number; lon: number; r: number; profile: DetourProfile | null }
    | { kind: 'box'; s: number; n: number; w: number; e: number; profile: null }
    | { kind: 'route'; line: Array<[number, number]>; bufferM: number; lengthM: number; profile: DetourProfile | null };
export declare const AREA_LIMITS: Readonly<{
    boxDiagonalM: number; routeLengthM: number; routePoints: number; bufferM: { min: number; max: number; standard: number };
    liveBoxDiagonalM: number; liveRouteLengthM: number; liveBufferM: number; livePoints: number; detours: number; maxBoxes: number;
}>;
export declare const DETOUR_PROFILES: readonly DetourProfile[];
export declare function lineLengthM(line: Array<[number, number]>): number;
export declare function thinLine<T>(line: T[], max: number): T[];
export declare function boxCenter(box: { s: number; n: number; w: number; e: number }): { lat: number; lon: number; halfDiagonalM: number; spanLon: number };
export declare function boxContains(box: { s: number; n: number; w: number; e: number }, lat: number, lon: number): boolean;
export declare function readArea(raw: unknown): { area: DiscoveryArea; problem?: undefined } | { problem: string; area?: undefined };
export declare function lineBoxes(line: Array<[number, number]>, bufferM: number, maxBoxes?: number): Array<{ s: number; n: number; w: number; e: number }>;
export declare function lineLocate(lat: number, lon: number, line: Array<[number, number]>): { offsetM: number; alongM: number };
export declare function pointAlong(line: Array<[number, number]>, m: number): [number, number];
export declare function detourAnchors(line: Array<[number, number]>, lengthM: number, alongM: number, offsetM: number): { a: [number, number]; b: [number, number] };
export declare function readDetour(direct: unknown, via: unknown): DiscoveryDetour;
export declare function readRouted(r: unknown): DiscoveryRouted;
export declare function overpassLineQuery(line: Array<[number, number]>, r: number): string;

export declare function overpassAroundQuery(lat: number, lon: number, r: number): string;
export declare function readOverpassPois(body: unknown, lang?: string): DiscoveryPoi[];
export declare function wikipediaGeoRequest(lat: number, lon: number, r: number, lang?: string): { url: string; lang: string };
export declare function readWikipediaGeo(body: unknown, lang?: string): DiscoveryPoi[];
export declare function packPoi(place: unknown): DiscoveryPoi;
export declare function libraryPoi(place: unknown): DiscoveryPoi;
export declare function mergeDiscovery(lists: DiscoveryPoi[][], options?: { lat: number; lon: number; saved?: Set<string>; categories?: string[]; measure?: ((lat: number, lon: number) => number) | null; distanceWords?: string }): DiscoveryResult[];
export declare function resultToPlace(result: DiscoveryResult, at: string): { name: string; lat: number; lon: number; category?: PlaceCategory; refs: PlaceRef[]; capture: { kind: 'discovery'; at: string } };
export declare function discoveryQueryProblem(q: { lat: number; lon: number; r: number }): string | null;
