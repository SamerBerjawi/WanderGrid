import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { withApiAuth } from '../../../services/mapStyle';
import { getEffectiveBasemap } from '../../../types/mapAppearance';
import { initMapLibre } from '../map/mapEngineInit';
import { styleFor, token, useIsDark, type RGB } from '../activities/activityMapStyle';
import { cn } from '../../../utils/cn';

/**
 * Trip Studio map (docs/TRIP_STUDIO.md): destinations of a pack, or the places of one destination, as dots over the
 * app's basemap, so what is near what is easy to see. Day-trip links are dashed lines from their base. Dots are
 * coloured by the draft: green in it (destinations), mustard must do, ink saved, rust skipped (places). A click opens
 * the destination or place. Scroll-wheel zoom is off so the page scrolls; the buttons and pinch zoom.
 */

export interface StudioMapPoint {
    id: string;
    name: string;
    lat: number;
    lon: number;
    /** draft: in the draft (destinations); must, saved, skip: the draft state (places); none: nothing chosen. */
    tone: 'draft' | 'must' | 'saved' | 'skip' | 'none';
    /** Bigger dots for bigger destinations (place count). */
    weight?: number;
}

interface Props {
    points: StudioMapPoint[];
    /** Dashed lines between points (day trips from a base). */
    links?: { from: string; to: string }[];
    onSelect: (id: string) => void;
    label: string;
    className?: string;
}

const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });

export const StudioMap: React.FC<Props> = ({ points, links = [], onSelect, label, className }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const isDark = useIsDark();
    const [failed, setFailed] = useState(false);
    const [styleVersion, setStyleVersion] = useState(0);
    const onSelectRef = useRef(onSelect);
    onSelectRef.current = onSelect;
    const effective = getEffectiveBasemap('default', isDark);

    const located = useMemo(() => points.filter(p => Number.isFinite(p.lat) && Number.isFinite(p.lon)), [points]);
    const boundsKey = located.map(p => p.id).sort().join('|');

    const palette = useMemo(() => {
        const el = containerRef.current || document.documentElement;
        return {
            ink: token(el, '--rp-ink', [24, 26, 26]),
            green: token(el, '--rp-green', [44, 93, 79]),
            mustard: token(el, '--rp-mustard', [226, 180, 60]),
            rust: token(el, '--rp-rust', [199, 68, 30]),
            muted: token(el, '--rp-muted', [120, 120, 120]),
            // The page surface: light in light mode, dark in dark mode, so label halos and dot rings separate from the map in both.
            surface: token(el, '--rp-surface', [246, 244, 239]),
            canvas: token(el, '--rp-canvas', [235, 232, 225]),
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isDark, styleVersion]);

    const failedRef = useRef(failed);
    failedRef.current = failed;
    useEffect(() => {
        const container = containerRef.current;
        if (!container || located.length === 0) return;
        initMapLibre();
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const p of located) { w = Math.min(w, p.lon); e = Math.max(e, p.lon); s = Math.min(s, p.lat); n = Math.max(n, p.lat); }
        const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
        const map = new maplibregl.Map({
            container,
            bounds: [[w - 0.02, s - 0.02], [e + 0.02, n + 0.02]],
            fitBoundsOptions: { padding: 40, maxZoom: 14 },
            attributionControl: false,
            transformRequest: withApiAuth as any,
            dragRotate: false,
            pitchWithRotate: false,
            scrollZoom: false,
            cooperativeGestures: coarse,
        });
        map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
        map.touchZoomRotate.disableRotation();
        mapRef.current = map;
        let errors: number[] = [];
        map.on('error', (ev: any) => {
            if (failedRef.current) return;
            const styleFailed = !ev?.sourceId && !(map as any).style?._loaded;
            const now = Date.now();
            errors = [...errors.filter(t => now - t < 15000), now];
            if (styleFailed || errors.length >= 3) { errors = []; setFailed(true); }
        });
        map.on('style.load', () => setStyleVersion(v => v + 1));
        map.on('click', 'studio-dots', (ev: any) => {
            const id = ev.features?.[0]?.properties?.id;
            if (id) onSelectRef.current(id);
        });
        map.on('mouseenter', 'studio-dots', () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'studio-dots', () => { map.getCanvas().style.cursor = ''; });
        const ro = new ResizeObserver(() => map.resize());
        ro.observe(container);
        return () => { ro.disconnect(); mapRef.current = null; map.remove(); };
        // The map is made again only when the set of points changes, not when a dot changes colour.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [boundsKey]);

    useEffect(() => {
        mapRef.current?.setStyle(styleFor(effective, failed, palette.canvas) as any, { diff: false } as any);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [effective, failed, boundsKey]);

    const data = useMemo(() => {
        const byId = new Map(located.map(p => [p.id, p]));
        const dots = collection(located.map(p => ({
            type: 'Feature', properties: { id: p.id, name: p.name, tone: p.tone, weight: p.weight ?? 1 }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
        })));
        const lines = collection(links.flatMap(l => {
            const a = byId.get(l.from); const b = byId.get(l.to);
            return a && b ? [{ type: 'Feature' as const, properties: {}, geometry: { type: 'LineString' as const, coordinates: [[a.lon, a.lat], [b.lon, b.lat]] } }] : [];
        }));
        return { dots, lines };
    }, [located, links]);

    // Lines, dots and names go on top of each new style.
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !styleVersion || !(map as any).style?._loaded) return;
        const rgb = (c: RGB) => `rgb(${c.join(',')})`;
        const lines = map.getSource('studio-lines') as maplibregl.GeoJSONSource | undefined;
        const dots = map.getSource('studio-dots') as maplibregl.GeoJSONSource | undefined;
        if (lines && dots) { lines.setData(data.lines); dots.setData(data.dots); return; }
        map.addSource('studio-lines', { type: 'geojson', data: data.lines });
        map.addSource('studio-dots', { type: 'geojson', data: data.dots });
        map.addLayer({ id: 'studio-lines', type: 'line', source: 'studio-lines', paint: { 'line-color': rgb(palette.muted), 'line-width': 1.5, 'line-dasharray': [2, 2] } });
        map.addLayer({ id: 'studio-dots', type: 'circle', source: 'studio-dots', paint: {
            'circle-radius': ['interpolate', ['linear'], ['get', 'weight'], 1, 6, 30, 12],
            'circle-color': ['match', ['get', 'tone'], 'draft', rgb(palette.green), 'must', rgb(palette.mustard), 'saved', rgb(palette.ink), 'skip', rgb(palette.rust), rgb(palette.muted)],
            'circle-stroke-color': rgb(palette.surface),
            'circle-stroke-width': 2,
        } });
        // Names need the style's glyphs; a raster fallback without them simply shows dots.
        if ((map.getStyle() as any)?.glyphs) {
            map.addLayer({ id: 'studio-names', type: 'symbol', source: 'studio-dots', layout: {
                'text-field': ['get', 'name'], 'text-size': 12, 'text-offset': [0, 1.3], 'text-anchor': 'top', 'text-font': ['Noto Sans Regular'], 'text-optional': true,
            }, paint: { 'text-color': rgb(palette.ink), 'text-halo-color': rgb(palette.surface), 'text-halo-width': 1.5, 'text-halo-blur': 0.5 } });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [styleVersion, data]);

    if (located.length === 0) return null;
    return (
        <div className={cn('relative overflow-hidden rounded-rp-tile bg-rp-inset', className)}>
            <div ref={containerRef} className="h-full w-full" role="img" aria-label={label} />
        </div>
    );
};

export default StudioMap;
