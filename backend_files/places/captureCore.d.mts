import type { PlaceRef } from './placeCore.mjs';

export type CaptureKind = 'link' | 'coordinates' | 'pluscode' | 'name' | 'csv' | 'kml' | 'discovery';
export declare const CAPTURE_KINDS: readonly CaptureKind[];
export declare const CAPTURE_LIMITS: Readonly<{
    lines: number; text: number; csvRows: number; csvBytes: number; kmlBytes: number; placemarks: number;
    kmzBytes: number; kmzEntry: number; kmzEntries: number; name: number; note: number; url: number;
}>;

export interface LatLon { lat: number; lon: number }
export interface CaptureError { error: string }

export declare const parseCoordinates: (input: unknown) => LatLon | CaptureError | null;

export declare const isValidPlusCode: (code: unknown) => boolean;
export declare const isFullPlusCode: (code: unknown) => boolean;
export declare const decodePlusCode: (code: unknown) => LatLon | null;
export declare const encodePlusCode: (lat: number, lon: number, length?: number) => string | null;
export declare const recoverPlusCode: (code: unknown, refLat: number, refLon: number) => (LatLon & { code: string }) | null;
export interface PlusCodeRead { code: string; full: boolean; locality?: string; lat?: number; lon?: number }
export declare const parsePlusCode: (input: unknown) => PlusCodeRead | CaptureError | null;

export type LinkSource = 'google' | 'apple' | 'osm' | 'geo';
/** `view`: where the map was looking, not a pinned place. */
export type PositionPrecision = 'pin' | 'view';
export interface LinkRead {
    source: LinkSource;
    name?: string;
    address?: string;
    lat?: number;
    lon?: number;
    precision?: PositionPrecision;
    refs?: PlaceRef[];
    needsResolve?: boolean;
}
export declare const SHORT_LINK_HOSTS: readonly string[];
export declare const isResolvableStart: (url: string) => boolean;
export declare const isAllowedRedirect: (url: string) => boolean;
export declare const needsResolving: (url: string) => boolean;
export declare const parseMapLink: (input: unknown) => LinkRead | CaptureError;

/** One pasted line (or one shared link with its title). Any kind may carry `error`. */
export interface CaptureItem {
    line?: number;
    row?: number;
    kind: CaptureKind;
    input?: string;
    error?: string;
    source?: LinkSource;
    name?: string;
    address?: string;
    note?: string;
    tags?: string[];
    category?: string;
    lat?: number;
    lon?: number;
    precision?: PositionPrecision;
    refs?: PlaceRef[];
    needsResolve?: boolean;
    /** Plus Codes: the code; `full` false means `locality` must be looked up first. */
    code?: string;
    full?: boolean;
    pluscode?: string;
    locality?: string;
}
export declare const parseCaptureText: (input: unknown) => CaptureItem[];

export declare const csvRows: (text: string, delimiter?: string) => string[][];
export interface FileRead { items: CaptureItem[]; skipped: number; error?: string }
export declare const parsePlaceCsv: (input: unknown) => FileRead;
export declare const parseKml: (input: unknown) => FileRead;

export declare const dedupeCaptureItems: <T extends Pick<CaptureItem, 'name' | 'address' | 'lat' | 'lon' | 'refs' | 'error' | 'needsResolve'>>(
    items: T[],
    options?: { fold?: (s: unknown) => string; distanceM?: (aLat: number, aLon: number, bLat: number, bLon: number) => number },
) => T[];
export declare const captureProblem: (c: unknown) => string | null;
