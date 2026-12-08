import type { PlaceCategory, PlaceRecord, SavedPlaceRecord } from './placeCore.mjs';
import type { VisitRecord, VisitSummary } from './visitCore.mjs';

export declare const COLLECTION_ID: RegExp;
export type CollectionKind = 'manual' | 'smart';
export type PlaceState = 'saved' | 'visited' | 'not_visited' | 'skipped';
export type RuleField = 'category' | 'tag' | 'country' | 'state' | 'month' | 'rating' | 'near';
export declare const COLLECTION_KINDS: readonly CollectionKind[];
export declare const RULE_VERSION: 1;
export declare const RULE_FIELDS: readonly RuleField[];
export declare const PLACE_STATES: readonly PlaceState[];
export declare const COLLECTION_LIMITS: Readonly<{ name: number; description: number; places: number; conditions: number; values: number }>;

export type RuleCondition =
    | { field: 'category'; values: PlaceCategory[] }
    | { field: 'tag'; values: string[] }
    | { field: 'country'; values: string[] }
    | { field: 'state'; values: PlaceState[] }
    | { field: 'month'; values: number[] }
    | { field: 'rating'; min: number }
    | { field: 'near'; lat: number; lon: number; km: number; label?: string | null; placeId?: string | null };

export interface SmartRule { v: 1; match: 'all' | 'any'; conditions: RuleCondition[] }

/** A member's named list of places: owner-only. */
export interface CollectionRecord {
    id: string;
    ownerId?: string;
    name: string;
    description?: string | null;
    kind: CollectionKind;
    placeIds?: string[];
    rule?: SmartRule;
    version?: number;
    updatedAt?: string;
}

export interface RuleContext {
    byId: Map<string, PlaceRecord>;
    resolve: (id: string) => string | null;
    savedByPlace: Map<string, SavedPlaceRecord>;
    summary: Map<string, VisitSummary>;
    mine: Set<string>;
}

export declare const conditionProblem: (c: unknown) => string | null;
export declare const ruleProblem: (rule: unknown) => string | null;
export declare const collectionProblem: (r: unknown) => string | null;
export declare const dedupePlaceIds: (ids: string[] | undefined, resolve?: (id: string) => string | null) => string[];
export declare const ruleContext: (input: { places: PlaceRecord[]; saved: SavedPlaceRecord[]; visits: VisitRecord[] }) => RuleContext;
export declare const meets: (place: PlaceRecord, c: RuleCondition, ctx: RuleContext) => boolean;
export declare const evaluateRule: (rule: SmartRule | undefined, ctx: RuleContext) => PlaceRecord[];
export declare const collectionPlaces: (collection: CollectionRecord | null | undefined, ctx: RuleContext) => PlaceRecord[];
export declare const withPlace: (collection: CollectionRecord, placeId: string, resolve?: (id: string) => string | null) => CollectionRecord;
export declare const withoutPlace: (collection: CollectionRecord, placeId: string, resolve?: (id: string) => string | null) => CollectionRecord;
