export declare const WORLD_HERITAGE: 'Q9259';
export declare const HERITAGE_PROPERTY: 'P1435';
export declare const DESIGNATION_LIMIT: number;
export interface Designation { qid: string; label: string; worldHeritage: boolean; source: 'wikidata'; read: string }
export declare function readDesignationIds(entity: unknown): string[];
export declare function toDesignations(ids: string[], labels: Record<string, string>, read: string): Designation[];
export declare function designationsProblem(list: unknown, read?: unknown): string | null;
export declare function wikidataOf(place: { refs?: Array<{ provider: string; externalId: string }> } | null | undefined): string | null;
export declare function needsRead(place: { refs?: Array<{ provider: string; externalId: string }>; designationsRead?: string | null }, today: string, days?: number): boolean;
