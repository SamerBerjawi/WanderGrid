import type { PlaceCategory, PlaceRef } from '../places/placeCore.mjs';

export type DiscoverySourceId = 'library' | 'packs' | 'osm' | 'wikipedia';
export type DiscoveryTier = 'iconic' | 'highlight' | 'hidden-gem' | 'standard';
export type DiscoveryStatus = 'ok' | 'skipped' | 'quota' | 'timeout' | 'error';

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
}
/** Facts as their source gives them; absent means unknown. */
export interface DiscoveryFacts { summary?: string; minutes?: number; hiddenGemReason?: string; osmTag?: string; openingHours?: string; wheelchair?: string }

/** One real place, with every source that knows it and why it ranks where it does. */
export interface DiscoveryResult {
    key: string; name: string; lat: number; lon: number; category: PlaceCategory | null; tier: DiscoveryTier | null; distanceM: number;
    wikidata: string | null; placeId: string | null; saved: boolean;
    sources: Array<{ source: DiscoverySourceId; sourceId: string; url: string | null }>;
    facts: DiscoveryFacts; why: string[]; score: number; refs: PlaceRef[];
}
export interface DiscoverySourceStatus {
    id: DiscoverySourceId; name: string; status: DiscoveryStatus; count: number; license: string | null; credit: string | null; url: string | null; cached?: boolean;
}
export interface DiscoveryResponse { center: { lat: number; lon: number }; radiusM: number; liveRadiusM: number; results: DiscoveryResult[]; sources: DiscoverySourceStatus[] }

export declare function overpassAroundQuery(lat: number, lon: number, r: number): string;
export declare function readOverpassPois(body: unknown, lang?: string): DiscoveryPoi[];
export declare function wikipediaGeoRequest(lat: number, lon: number, r: number, lang?: string): { url: string; lang: string };
export declare function readWikipediaGeo(body: unknown, lang?: string): DiscoveryPoi[];
export declare function packPoi(place: unknown): DiscoveryPoi;
export declare function libraryPoi(place: unknown): DiscoveryPoi;
export declare function mergeDiscovery(lists: DiscoveryPoi[][], options?: { lat: number; lon: number; saved?: Set<string>; categories?: string[] }): DiscoveryResult[];
export declare function resultToPlace(result: DiscoveryResult, at: string): { name: string; lat: number; lon: number; category?: PlaceCategory; refs: PlaceRef[]; capture: { kind: 'discovery'; at: string } };
export declare function discoveryQueryProblem(q: { lat: number; lon: number; r: number }): string | null;
