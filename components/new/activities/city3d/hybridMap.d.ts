// Types for hybridMap.js (plain JS ported from Traquets).
import type mapboxgl from 'mapbox-gl';

export interface HybridArea {
    id: string;
    label?: string;
    origin: [number, number];
    bounds: [number, number, number, number];
    built?: string | null;
}

export interface HybridOptions<A extends HybridArea> {
    map: mapboxgl.Map;
    mapboxgl: typeof mapboxgl;
    areas: A[];
    loadBundle: (area: A) => Promise<unknown>;
    minZoom?: number;
    useHostLandmarks?: boolean;
    theme?: 'watercolour' | 'atlas' | 'classic';
    lightPreset?: string;
    layers?: Partial<Record<'ground' | 'buildings' | 'trees' | 'street', boolean>>;
    onCoverage?: (area: A | null) => void;
    onStats?: (area: A, stats: Record<string, number>) => void;
    onError?: (message: string) => void;
    beforeId?: string;
    maxAreas?: number;
    keepAreas?: number;
    layerId?: string;
}

export interface Hybrid<A extends HybridArea> {
    readonly area: A | null;
    readonly areas: A[];
    setEnabled(on: boolean): void;
    setLightPreset(name: string): void;
    setVisible(key: 'ground' | 'buildings' | 'trees' | 'street', on: boolean): void;
    refresh(): void;
    destroy(): void;
}

export function attachHybrid<A extends HybridArea>(options: HybridOptions<A>): Hybrid<A>;
export function areaLngLatBounds(area: HybridArea): [number, number, number, number];
export function pickArea<A extends HybridArea>(areas: A[], lng: number, lat: number, zoom: number, minZoom?: number): A | null;
export function areaCellBounds(area: HybridArea): [number, number, number, number] | null;
export function cellIdFor(lat: number, lon: number): string;
export function pickAreas<A extends HybridArea>(areas: A[], view: [number, number, number, number], lng: number, lat: number, zoom: number, minZoom?: number, max?: number): A[];
