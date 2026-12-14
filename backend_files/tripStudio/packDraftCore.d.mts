export type PackFocus = 'balanced' | 'nature-hiking' | 'culture';
export declare const PACK_FOCUSES: readonly PackFocus[];
export declare const DRAFT_STATUSES: readonly ['building', 'ready', 'failed', 'cancelled'];
export declare const EDIT_LIMITS: Readonly<{ items: number; added: number; seasons: number; summary: number; name: number; reason: number }>;
export interface DestinationEdit { off?: boolean; name?: string; summary?: string; nights?: [number, number, number] }
export interface PlaceEdit { off?: boolean; name?: string; summary?: string; dur?: [number, number, number]; priority?: 'iconic' | 'highlight' | 'standard' | 'hidden-gem'; gemReason?: string }
export interface AddedPlace { id: string; qid: string; dest: string; entry: Record<string, unknown> }
export interface SeasonEdit { id: string; kind: 'phenology' | 'event' | 'operating'; label: string; dest: string[]; start: string; end: string; sourceName: string; sourceUrl: string; note?: string }
export interface DraftEdits { destinations?: Record<string, DestinationEdit>; places?: Record<string, PlaceEdit>; added?: AddedPlace[]; seasons?: SeasonEdit[] }
export declare function editsProblem(edits: unknown): string | null;
export declare function applyEdits(curated: { destinations: object[]; activities: object[] }, edits?: DraftEdits): { curated: object; seasons: { seasons: object[] } };
export declare function draftSources(edits: DraftEdits | undefined, retrieved: string, opts?: { hasGeoapify?: boolean }): object[];
export declare function nextVersion(today: string, installedVersion: string | null): string;
export declare function packIdFor(scope: { voyageTitle?: string | null; countries: { code: string }[] }, takenIds?: string[]): string;
export declare function readBuildRequest(body: unknown, deps: { isTimeZone: (tz: unknown) => boolean }): { scope?: { voyageTitle: string | null; title: string | null; countries: { code: string; timezone: string }[]; focus?: PackFocus; includeTrails?: boolean; natureRadiusKm?: number }; error?: string };
export declare function draftManifest(draft: object, opts: { version: string; retrieved: string }): object;
export declare const CATEGORY_IDS: readonly string[];
