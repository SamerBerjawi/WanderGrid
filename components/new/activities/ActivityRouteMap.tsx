import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { withApiAuth } from '../../../services/mapStyle';
import { getEffectiveBasemap } from '../../../types/mapAppearance';
import { initMapLibre } from '../map/mapEngineInit';
import { decodePolyline } from '../../../utils/activityTrack';
import { isActivityBasemap } from '../../../utils/activityMap';
import { sportGroup } from '../../../utils/activityStats';
import { GROUP_TOKEN, styleFor, token, useIsDark, type RGB } from './activityMapStyle';
import { cn } from '../../../utils/cn';

/**
 * Hike, Bike, Run: one activity's route over the member's basemap (the one picked on the activity map; the 3D city
 * map is not used here), with its start and finish and a dot that follows the charts' cursor. MapLibre only, in the
 * detail card. Scroll-wheel zoom is off so the card scrolls; the buttons and pinch still zoom.
 */

const PREF_KEY = 'wandergrid_activity_map';
const readBasemap = () => {
    try {
        const b = JSON.parse(localStorage.getItem(PREF_KEY) || '{}').basemap;
        return isActivityBasemap(b) && b !== 'city3d' ? b : 'default';
    } catch { return 'default'; }
};

const lineFeature = (coords: [number, number][]): GeoJSON.Feature => ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
const point = (c: [number, number], kind: string): GeoJSON.Feature => ({ type: 'Feature', properties: { kind }, geometry: { type: 'Point', coordinates: c } });
const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });

interface Props {
    /** The stored route (encoded polyline). */
    track: string;
    sport: string;
    /** Positions of the stream samples (lat, lon), so the cursor can follow the charts. */
    samples?: [number, number][];
    activeIndex?: number | null;
    className?: string;
}

export const ActivityRouteMap: React.FC<Props> = ({ track, sport, samples, activeIndex, className }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const isDark = useIsDark();
    const [failed, setFailed] = useState(false);
    const [styleVersion, setStyleVersion] = useState(0);
    const coords = useMemo(() => decodePolyline(track).map(([lat, lon]) => [lon, lat] as [number, number]), [track]);
    const effective = getEffectiveBasemap(readBasemap(), isDark);

    const palette = useMemo(() => {
        const el = containerRef.current || document.documentElement;
        return {
            route: token(el, GROUP_TOKEN[sportGroup(sport)], [199, 68, 30]),
            ink: token(el, '--rp-ink', [24, 26, 26]),
            green: token(el, '--rp-green', [44, 93, 79]),
            paper: token(el, '--rp-paper', [255, 255, 255]),
            canvas: token(el, '--rp-canvas', [235, 232, 225]),
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sport, isDark, styleVersion]);

    const failedRef = useRef(failed);
    failedRef.current = failed;
    useEffect(() => {
        const container = containerRef.current;
        if (!container || coords.length < 2) return;
        initMapLibre();
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const [lon, lat] of coords) { w = Math.min(w, lon); e = Math.max(e, lon); s = Math.min(s, lat); n = Math.max(n, lat); }
        const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
        const map = new maplibregl.Map({
            container,
            bounds: [[w, s], [e, n]],
            fitBoundsOptions: { padding: 36, maxZoom: 16 },
            attributionControl: false,
            transformRequest: withApiAuth as any,
            dragRotate: false,
            pitchWithRotate: false,
            scrollZoom: false,
            // On phones one finger scrolls the sheet; two fingers move the map.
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
        const ro = new ResizeObserver(() => map.resize());
        ro.observe(container);
        return () => { ro.disconnect(); mapRef.current = null; map.remove(); };
    }, [coords]);

    useEffect(() => {
        mapRef.current?.setStyle(styleFor(effective, failed, palette.canvas) as any, { diff: false } as any);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [effective, failed]);

    // The route, its ends and the cursor go on top of each new style.
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !styleVersion || !(map as any).style?._loaded || coords.length < 2) return;
        const rgb = (c: RGB) => `rgb(${c.join(',')})`;
        for (const id of ['hbr-route-cursor', 'hbr-route-ends', 'hbr-route-line', 'hbr-route-casing']) if (map.getLayer(id)) map.removeLayer(id);
        for (const id of ['hbr-route', 'hbr-route-points', 'hbr-route-cursor']) if (map.getSource(id)) map.removeSource(id);
        map.addSource('hbr-route', { type: 'geojson', data: lineFeature(coords) });
        map.addSource('hbr-route-points', { type: 'geojson', data: collection([point(coords[0], 'start'), point(coords[coords.length - 1], 'end')]) });
        map.addSource('hbr-route-cursor', { type: 'geojson', data: collection([]) });
        map.addLayer({ id: 'hbr-route-casing', type: 'line', source: 'hbr-route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': rgb(palette.paper), 'line-width': 7, 'line-opacity': 0.85 } });
        map.addLayer({ id: 'hbr-route-line', type: 'line', source: 'hbr-route', layout: { 'line-join': 'round', 'line-cap': 'round' }, paint: { 'line-color': rgb(palette.route), 'line-width': 4 } });
        map.addLayer({ id: 'hbr-route-ends', type: 'circle', source: 'hbr-route-points', paint: {
            'circle-radius': 6,
            'circle-color': ['match', ['get', 'kind'], 'start', rgb(palette.green), rgb(palette.ink)],
            'circle-stroke-color': rgb(palette.paper),
            'circle-stroke-width': 2.5,
        } });
        map.addLayer({ id: 'hbr-route-cursor', type: 'circle', source: 'hbr-route-cursor', paint: {
            'circle-radius': 7, 'circle-color': rgb(palette.route), 'circle-stroke-color': rgb(palette.paper), 'circle-stroke-width': 3,
        } });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [styleVersion, coords]);

    // The cursor follows the charts.
    useEffect(() => {
        const src = mapRef.current?.getSource('hbr-route-cursor') as maplibregl.GeoJSONSource | undefined;
        if (!src) return;
        const at = activeIndex !== null && activeIndex !== undefined ? samples?.[activeIndex] : undefined;
        src.setData(collection(at ? [point([at[1], at[0]], 'cursor')] : []));
    }, [activeIndex, samples, styleVersion]);

    return (
        <div className={cn('relative overflow-hidden rounded-rp-tile bg-rp-inset', className)}>
            <div ref={containerRef} className="absolute inset-0" role="img" aria-label="Map of the route, from the green start dot to the dark finish dot" />
        </div>
    );
};

export default ActivityRouteMap;
