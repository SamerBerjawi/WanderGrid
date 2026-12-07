export declare const R: number;
export interface LatLonBox { s: number; n: number; w: number; e: number }
export declare const haversineM: (lat1: number, lon1: number, lat2: number, lon2: number) => number;
export declare const wrapLon: (lon: number) => number;
export declare const isValidLatLon: (lat: unknown, lon: unknown) => boolean;
export declare const splitLon: (s: number, n: number, w: number, e: number) => LatLonBox[];
export declare const boxesAround: (lat: number, lon: number, r: number) => LatLonBox[];
export declare const pointArcM: (lat: number, lon: number, aLat: number, aLon: number, bLat: number, bLon: number) => number;
export declare const pointLineM: (lat: number, lon: number, line: Array<[number, number]>) => number;
export declare const interpolate: (aLat: number, aLon: number, bLat: number, bLon: number, f: number) => [number, number];
export declare const densify: (aLat: number, aLon: number, bLat: number, bLon: number, stepM: number) => Array<[number, number]>;
