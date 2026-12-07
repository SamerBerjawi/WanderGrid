import { useEffect, useState } from 'react';
import type * as maplibregl from 'maplibre-gl';
import { OPENFREEMAP_STYLES, getBasemapTileConfig, isLightEffectiveBasemap } from '../../../services/mapStyle';
import { GLYPHS_URL } from '../../../services/airportOverlayStyle';
import type { EffectiveBasemap } from '../../../types/mapAppearance';
import type { SportGroup } from '../../../utils/activityStats';

/** Hike, Bike, Run: what the activity map and an activity's route map share (basemap style, sport colours, dark mode). */

export type RGB = [number, number, number];

export const GROUP_TOKEN: Record<SportGroup, string> = { run: '--rp-ochre', ride: '--rp-rust', hike: '--rp-green', swim: '--rp-navy', other: '--rp-plum' };

export const token = (el: Element, name: string, fallback: RGB): RGB => {
    const parts = getComputedStyle(el).getPropertyValue(name).trim().split(/\s+/).map(Number);
    return parts.length === 3 && parts.every(Number.isFinite) ? (parts as RGB) : fallback;
};

export const useIsDark = () => {
    const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
    useEffect(() => {
        const o = new MutationObserver(() => setDark(document.documentElement.classList.contains('dark')));
        o.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        return () => o.disconnect();
    }, []);
    return dark;
};

export const styleFor = (basemap: EffectiveBasemap, failed: boolean, canvas: RGB): string | maplibregl.StyleSpecification => {
    const light = isLightEffectiveBasemap(basemap);
    const vector = OPENFREEMAP_STYLES[basemap];
    // Same backups as the main map: a failed vector style falls back to Esri's grey raster, a failed raster to OpenFreeMap.
    if (failed && !vector) return OPENFREEMAP_STYLES[light ? 'positron' : 'dark']!;
    if (vector && !failed) return vector;
    const { tiles, maxzoom, attribution } = getBasemapTileConfig(failed ? (light ? 'positron' : 'dark') : basemap);
    return {
        version: 8,
        glyphs: GLYPHS_URL,
        sources: { 'hbr-base': { type: 'raster', tiles, tileSize: 256, maxzoom, attribution } },
        layers: [
            { id: 'hbr-background', type: 'background', paint: { 'background-color': `rgb(${canvas.join(',')})` } },
            { id: 'hbr-base', type: 'raster', source: 'hbr-base' },
        ],
    };
};

