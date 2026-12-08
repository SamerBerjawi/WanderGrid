export declare const RULES_VERSION: number;
export interface VoyageDestination { title: string; qid: string | null; list: 'cities' | 'other' | 'population' }
export interface VoyageListing { qid: string; name: string; type: 'see' | 'do' }
export interface EntityFacts {
    qid: string; rev: number | null; en: string | null; local: string | null; desc: string | null;
    lat: number | null; lon: number | null; web: string | null; heritage: string[]; classes: string[];
    country: string | null; population: number | null; image: string | null;
    wikivoyage: string | null; wikipedia: string | null; wikipedias: number;
}
export interface RuleReport { rule: string; qid?: string; title?: string; dest?: string; kept: boolean; score?: number; priority?: string; places?: number; kind?: string }
export declare function templateParams(call: string): Record<string, string>;
export declare function templateCalls(text: string): string[];
export declare function readVoyageDestinations(wikitext: string): VoyageDestination[];
export declare function readVoyageListings(wikitext: string): VoyageListing[];
export declare function entityFacts(entity: unknown, localLang?: string | null): EntityFacts;
export declare const PLACE_CLASSES: Readonly<Record<string, { cat: string; setting: 'indoor' | 'outdoor' | 'mixed'; dur: string }>>;
export declare const DURATIONS: Readonly<Record<string, [number, number, number]>>;
export declare const LIMITS: Readonly<{ destinations: number; placesPerDestination: number; placeRadiusKm: number; minWikipedias: number; dayTripKm: [number, number]; iconicMinWikipedias: number; gemMaxWikipedias: number }>;
export declare function kmBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number;
export declare function notability(f: Pick<EntityFacts, 'wikipedias' | 'heritage' | 'web' | 'image' | 'desc'>, opts?: { listed?: boolean; osm?: { website?: string; opening_hours?: string } | null }): number;
export declare function applyRules(input: {
    destinations: VoyageDestination[];
    facts: Record<string, EntityFacts>;
    candidates: Record<string, string[]>;
    listed?: Record<string, string[]>;
    osm?: Record<string, { website?: string; opening_hours?: string; ref?: string }>;
    countryOf: Record<string, string>;
    timezones: Record<string, string>;
}): { curated: { destinations: object[]; activities: object[]; variants: []; experiences: []; events: [] }; report: RuleReport[] };
export declare function snapshotRows(facts: EntityFacts[], opts: { images?: Record<string, { artist: string | null; license: string | null; ratio: number | null }>; localLabel?: string; retrieved: string; heritageLabels?: Record<string, string> }): { retrieved: string; fields: string[]; heritageLabels: Record<string, string>; rows: unknown[][] };
export declare function climateNormals(daily: unknown): [number, number, number, number, number][] | null;
