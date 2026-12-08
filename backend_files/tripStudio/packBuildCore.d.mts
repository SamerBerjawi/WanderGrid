import type { validatePack } from './packCore.mjs';

export interface PackBuildInputs {
    packJson: Record<string, unknown> & { id: string; version: string; countries: string[]; build?: { countryCode?: string; timezone?: string; localLabel?: string; dropNameSuffix?: string } };
    curated: Record<string, unknown>;
    seasons?: { seasons: unknown[] };
    picks?: { destinations?: Record<string, unknown>; places?: Record<string, unknown> };
    wikidata: { retrieved: string; fields: string[]; rows: unknown[][]; heritageLabels?: Record<string, string> };
    climate?: { period?: string; retrieved?: string; destinations: Record<string, unknown> };
    hours?: { retrieved: string | null; hours: Record<string, { osm: string; ref: string }> };
}

export declare function buildPack(inputs: PackBuildInputs): {
    doc: Record<string, unknown>;
    json: string;
    result: ReturnType<typeof validatePack>;
    droppedImages: string[];
};
