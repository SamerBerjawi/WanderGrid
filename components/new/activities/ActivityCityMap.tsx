import React, { useEffect, useRef } from 'react';
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import type { MapPath } from '../../../utils/activityMap';
import { CITY_MIN_ZOOM, groupColorExpression, isTokenError, routesGeoJson, standardConfig, type LightPreset } from '../../../utils/cityMap';

/**
 * Hike, Bike, Run: the 3D city map. Mapbox Standard (Mapbox GL JS v3) with 3D buildings, facades and landmark
 * models, in the chosen light, and the activities drawn on top. It needs the workspace's public Mapbox token.
 * Mapbox bills per map load, so this map is created once while the option is on and only its data and light
 * change. Mapbox data is never stored or proxied: the browser loads it directly.
 */

interface Props {
    token: string;
    paths: MapPath[];
    explored: GeoJSON.FeatureCollection | null;
    /** Where to open: the busiest explored neighbourhood (utils/cityMap.ts cityFocus), else the routes. */
    bounds: [[number, number], [number, number]] | null;
    /** Sport group to CSS colour. */
    colors: Record<string, string>;
    exploredColor: string;
    lightPreset: LightPreset;
    selectedId: string | null;
    onSelect: (pick: { id: string; x: number; y: number } | null) => void;
    onTokenError: () => void;
    /** The first Mapbox error, shown on the card so a screenshot says what went wrong. */
    onMapError?: (message: string) => void;
}

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

export const ActivityCityMap: React.FC<Props> = ({ token, paths, explored, bounds, colors, exploredColor, lightPreset, selectedId, onSelect, onTokenError, onMapError }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<mapboxgl.Map | null>(null);
    const loadedRef = useRef(false);
    const latest = useRef({ paths, explored, bounds, colors, exploredColor, selectedId, onSelect, onTokenError, onMapError });
    latest.current = { paths, explored, bounds, colors, exploredColor, selectedId, onSelect, onTokenError, onMapError };

    const fit = (map: mapboxgl.Map, b: Props['bounds']) => {
        if (!b) return;
        const [[w, s], [e, n]] = b;
        if (e - w < 1e-6 && n - s < 1e-6) { map.jumpTo({ center: [w, s], zoom: 15, pitch: 55 }); return; }
        const cam = map.cameraForBounds(b, { padding: 40, maxZoom: 16 });
        // Tilted and zoomed out, a 3D map is all sky and haze: stay at street level.
        map.jumpTo({ center: cam?.center ?? [(w + e) / 2, (s + n) / 2], zoom: Math.max(CITY_MIN_ZOOM, cam?.zoom ?? CITY_MIN_ZOOM), pitch: 55, bearing: -15 });
    };

    /* ------------------------------------------------------------------ map lifecycle */

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        const map = new mapboxgl.Map({
            container,
            accessToken: token,
            style: 'mapbox://styles/mapbox/standard',
            config: { basemap: standardConfig(lightPreset) },
            center: [4.35, 50.85],
            zoom: 12,
            pitch: 55,
            antialias: true,
            attributionControl: true,
            // The app sends no Referer (helmet's Referrer-Policy: no-referrer), but a URL-restricted Mapbox token is
            // checked against it. Mapbox requests alone send the site's origin (never the page path).
            transformRequest: (url: string) => (/^https:\/\/([a-z0-9-]+\.)*mapbox\.com\//i.test(url) ? { url, referrerPolicy: 'strict-origin' as ReferrerPolicy } : { url }),
        });
        mapRef.current = map;
        if (import.meta.env.DEV) (window as any).__hbrCityMap = map;
        map.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), 'top-right');

        map.on('style.load', () => {
            const l = latest.current;
            map.addSource('hbr-explored', { type: 'geojson', data: l.explored || EMPTY });
            map.addSource('hbr-routes', { type: 'geojson', data: routesGeoJson(l.paths) });
            // Explored hexes sit on the ground, under the buildings; routes on top of everything.
            map.addLayer({ id: 'hbr-explored-fill', type: 'fill', source: 'hbr-explored', slot: 'middle', paint: { 'fill-color': l.exploredColor, 'fill-opacity': 0.22, 'fill-emissive-strength': 1 } });
            map.addLayer({ id: 'hbr-route-halo', type: 'line', source: 'hbr-routes', slot: 'top', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-opacity': 0.7, 'line-width': 5, 'line-emissive-strength': 1 } });
            map.addLayer({ id: 'hbr-routes', type: 'line', source: 'hbr-routes', slot: 'top', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': groupColorExpression(l.colors, '#777777') as any, 'line-width': 2.75, 'line-emissive-strength': 1 } });
            map.addLayer({ id: 'hbr-route-selected', type: 'line', source: 'hbr-routes', slot: 'top', filter: ['==', ['get', 'id'], l.selectedId || ''], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': groupColorExpression(l.colors, '#777777') as any, 'line-width': 5, 'line-emissive-strength': 1 } });
            // A wide, nearly invisible copy makes routes easy to tap.
            map.addLayer({ id: 'hbr-route-hit', type: 'line', source: 'hbr-routes', slot: 'top', paint: { 'line-color': '#000000', 'line-opacity': 0.01, 'line-width': 14 } });
            loadedRef.current = true;
            fit(map, l.bounds);
        });

        map.on('click', e => {
            const hit = map.getLayer('hbr-route-hit') ? map.queryRenderedFeatures(e.point, { layers: ['hbr-route-hit'] }) : [];
            const id = hit[0]?.properties?.id;
            latest.current.onSelect(typeof id === 'string' ? { id, x: e.point.x, y: e.point.y } : null);
        });
        map.on('mouseenter', 'hbr-route-hit', () => { map.getCanvas().style.cursor = 'pointer'; });
        map.on('mouseleave', 'hbr-route-hit', () => { map.getCanvas().style.cursor = ''; });
        let reported = false;
        map.on('error', e => {
            if (isTokenError(e)) latest.current.onTokenError();
            if (!reported) {
                reported = true;
                const err = (e as any)?.error;
                latest.current.onMapError?.(`${err?.status ? `${err.status} ` : ''}${String(err?.message || 'Mapbox error').slice(0, 160)}`);
            }
        });

        const ro = new ResizeObserver(() => map.resize());
        ro.observe(container);
        return () => { ro.disconnect(); loadedRef.current = false; mapRef.current = null; map.remove(); };
        // One map per token: the light and data change below without a new map load.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [token]);

    /* ------------------------------------------------------------------ updates */

    useEffect(() => {
        const map = mapRef.current;
        if (map && loadedRef.current) map.setConfigProperty('basemap', 'lightPreset', lightPreset);
    }, [lightPreset]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !loadedRef.current) return;
        (map.getSource('hbr-routes') as mapboxgl.GeoJSONSource | undefined)?.setData(routesGeoJson(paths));
    }, [paths]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !loadedRef.current) return;
        (map.getSource('hbr-explored') as mapboxgl.GeoJSONSource | undefined)?.setData(explored || EMPTY);
    }, [explored]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !loadedRef.current) return;
        map.setPaintProperty('hbr-routes', 'line-color', groupColorExpression(colors, '#777777') as any);
        map.setPaintProperty('hbr-route-selected', 'line-color', groupColorExpression(colors, '#777777') as any);
        map.setPaintProperty('hbr-explored-fill', 'fill-color', exploredColor);
    }, [colors, exploredColor]);

    useEffect(() => {
        const map = mapRef.current;
        if (map && loadedRef.current) map.setFilter('hbr-route-selected', ['==', ['get', 'id'], selectedId || '']);
    }, [selectedId]);

    const fitKey = bounds ? bounds.flat().map(v => v.toFixed(4)).join(',') : '';
    useEffect(() => {
        const map = mapRef.current;
        if (map && loadedRef.current) fit(map, bounds);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fitKey]);

    return <div ref={containerRef} className="h-full w-full" role="region" aria-label="3D city map of your activities" />;
};

export default ActivityCityMap;
