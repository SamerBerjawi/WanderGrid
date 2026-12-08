import type { Designation } from './heritageCore.mjs';
export type { Designation } from './heritageCore.mjs';
export declare const PLACE_ID: RegExp;
export declare const SAVED_PLACE_ID: RegExp;
export type PlaceCategory = 'sight' | 'museum' | 'nature' | 'food' | 'drink' | 'shop' | 'stay' | 'transport' | 'venue' | 'city' | 'other';
export declare const PLACE_CATEGORIES: readonly PlaceCategory[];
export type PlaceProvider = 'studio' | 'wikidata' | 'osm' | 'google' | 'tripadvisor' | 'geonames';
export declare const PLACE_PROVIDERS: Readonly<Record<PlaceProvider, RegExp>>;
export declare const MATCH_RADIUS_M: number;
export declare const LIMITS: Readonly<{ name: number; aliases: number; refs: number; locality: number; note: number; tags: number; tag: number }>;

export interface PlaceCapture { kind: 'link' | 'coordinates' | 'pluscode' | 'name' | 'csv' | 'kml' | 'discovery'; at: string; file?: string }
export interface PlaceRef { provider: PlaceProvider; externalId: string }
export interface MergeEntry { id: string; addedAliases: string[]; addedRefs: PlaceRef[]; filled: Array<'category' | 'countryCode' | 'locality' | 'designations' | 'designationsRead'> }
/** A shared, household-wide place identity. */
export interface PlaceRecord {
    id: string;
    name: string;
    aliases?: string[];
    lat: number;
    lon: number;
    category?: PlaceCategory;
    countryCode?: string;
    locality?: string;
    refs?: PlaceRef[];
    mergedInto?: string | null;
    merged?: MergeEntry[];
    /** How the place first came in (WG-05). */
    capture?: PlaceCapture;
    /** Heritage designations read from Wikidata (WG-30), and the day they were read. */
    designations?: Designation[];
    designationsRead?: string | null;
    createdBy?: string;
    version?: number;
    updatedAt?: string;
}
/** One member's own note on a place: owner-only. */
export interface SavedPlaceRecord {
    id: string;
    placeId: string;
    ownerId?: string;
    note?: string;
    tags?: string[];
    rating?: number;
    version?: number;
    updatedAt?: string;
}
export type MatchVerdict = 'same' | 'maybe' | 'different';
export interface Comparison { verdict: MatchVerdict; distanceM: number | null; nameScore: number; reasons: string[] }
export interface PlaceLike { id?: string; name?: string; aliases?: string[]; lat?: number; lon?: number; category?: string; countryCode?: string; locality?: string; refs?: PlaceRef[]; mergedInto?: string | null }

export declare const foldName: (value: unknown) => string;
export declare const nameSimilarity: (a: string, b: string) => number;
export declare const namesOf: (p: PlaceLike) => string[];
export declare const refKey: (ref: unknown) => string | null;
export declare const comparePlaces: (a: PlaceLike, b: PlaceLike) => Comparison;
export declare const findMatches: <T extends PlaceLike>(candidate: PlaceLike, pool: T[], options?: { limit?: number }) => Array<Comparison & { place: T }>;
export declare const resolvePlace: <T extends PlaceLike & { id: string }>(id: string, byId: Map<string, T>) => T | null;
export declare const placeProblem: (r: unknown) => string | null;
export declare const savedPlaceProblem: (r: unknown) => string | null;
export declare const mergePlaces: (target: PlaceRecord, source: PlaceRecord) => { target: PlaceRecord; source: PlaceRecord };
export declare const unmergePlaces: (target: PlaceRecord, source: PlaceRecord) => { target: PlaceRecord; source: PlaceRecord };
