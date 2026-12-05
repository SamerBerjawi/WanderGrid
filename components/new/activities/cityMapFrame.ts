/**
 * Hike, Bike, Run: the 3D city map, running alone in its frame (city-map.html). Mapbox Standard (Mapbox GL JS v3)
 * with 3D buildings, facades and landmark models, in the chosen light, and the activities drawn on top. Inside one
 * of our city areas (tools/city-areas, GET /api/map/areas) our open-data buildings, trees and street detail are
 * drawn in the watercolour theme (city3d/hybridMap.js) and Mapbox keeps only its landmark models there. Where the
 * camera stops it tells the page, which may have the area there built (ActivityMap, tools/city-areas/builder.py).
 * It is kept out of the page because MapLibre and Mapbox GL JS break each other's worker messages in one window
 * (see CityMapCommand in utils/cityMap.ts). Mapbox bills per map load, so the map is created once per frame and
 * only its data and light change. Mapbox data is never stored or proxied: the browser loads it directly.
 */
import mapboxgl from 'mapbox-gl';
import 'mapbox-gl/dist/mapbox-gl.css';
import './cityMapFrame.css';
import { attachHybrid, pickArea, type Hybrid } from './city3d/hybridMap.js';
import {
    asCityMapCommand, CITY_MIN_ZOOM, groupColorExpression, isTokenError, routesGeoJson, standardConfig,
    type CityArea, type CityMapEvent, type CityMapState, type Untagged,
} from '../../../utils/cityMapStyle';

const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };
const FALLBACK = '#777777';

const post = (event: Untagged<CityMapEvent>) => {
    if (window.parent !== window) window.parent.postMessage({ source: 'hbr-city', ...event }, location.origin);
};

let map: mapboxgl.Map | null = null;
let loaded = false;
let state: CityMapState | null = null;
/** Our city areas' controller, once the style and the area list are both loaded. */
let hybrid: Hybrid<CityArea> | null = null;
/** Whether the camera is inside one of our areas (Mapbox's own buildings and trees are then hidden). */
let covered = false;

/** The member's session, for the area endpoints (this frame shares the app's origin and storage). */
const apiGet = async <T>(url: string): Promise<T | null> => {
    let token: string | null = null;
    try { token = localStorage.getItem('wandergrid_session_token'); } catch { /* storage blocked */ }
    try {
        const res = await fetch(url, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
        return res.ok ? await res.json() as T : null;
    } catch {
        return null;
    }
};
/** The areas the server lists; the same array is handed to the hybrid controller and updated in place. */
const areas: CityArea[] = [];
let areasRead = false;
const readAreas = async () => {
    const r = await apiGet<{ areas: CityArea[] }>('/api/map/areas');
    if (r) { areas.splice(0, areas.length, ...r.areas); areasRead = true; }
    post({ type: 'areas', count: r ? areas.length : null, inside: hybrid?.area?.label ?? null });
};
const firstRead = readAreas();

/** Standard's configuration for the light and the area coverage (a style without the `basemap` import ignores it). */
const setBasemap = (m: mapboxgl.Map, lightPreset: CityMapState['lightPreset']) => {
    try { m.setConfig('basemap', standardConfig(lightPreset, covered)); } catch { /* no Standard import */ }
};

const attachAreas = async (m: mapboxgl.Map) => {
    await firstRead;
    if (map !== m || hybrid || areas.length === 0) return;
    hybrid = attachHybrid({
        map: m,
        mapboxgl,
        areas,
        theme: 'watercolour',
        lightPreset: state!.lightPreset,
        // Under the explored hexes and the routes.
        beforeId: 'hbr-explored-fill',
        loadBundle: area => apiGet(`/api/map/areas/${encodeURIComponent(area.id)}`),
        onCoverage: area => {
            covered = !!area;
            setBasemap(m, state!.lightPreset);
            post({ type: 'areas', count: areas.length, inside: area?.label ?? null });
        },
        onError: message => post({ type: 'error', message: message.slice(0, 160) }),
    });
};

/** New areas were built: read the list again and show the one under the camera, if any. */
const refreshAreas = async (m: mapboxgl.Map) => {
    await readAreas();
    if (hybrid) hybrid.refresh(); else await attachAreas(m);
};

/** Tells the page where the camera stopped, so it can have the area there built. */
const reportLook = (m: mapboxgl.Map) => {
    if (!areasRead) return;
    const c = m.getCenter();
    const zoom = m.getZoom();
    post({ type: 'look', lat: c.lat, lon: c.lng, zoom, covered: !!pickArea(areas, c.lng, c.lat, zoom) });
};

const fit = (m: mapboxgl.Map, b: CityMapState['bounds']) => {
    if (!b) return;
    const [[w, s], [e, n]] = b;
    if (e - w < 1e-6 && n - s < 1e-6) { m.jumpTo({ center: [w, s], zoom: 15, pitch: 55 }); return; }
    const cam = m.cameraForBounds(b, { padding: 40, maxZoom: 16 });
    // Tilted and zoomed out, a 3D map is all sky and haze: stay at street level.
    m.jumpTo({ center: cam?.center ?? [(w + e) / 2, (s + n) / 2], zoom: Math.max(CITY_MIN_ZOOM, cam?.zoom ?? CITY_MIN_ZOOM), pitch: 55, bearing: -15 });
};

const create = (s: CityMapState) => {
    const container = document.getElementById('map');
    if (!container || map) return;
    const m = new mapboxgl.Map({
        container,
        accessToken: s.token,
        style: 'mapbox://styles/mapbox/standard',
        config: { basemap: standardConfig(s.lightPreset) },
        center: [4.35, 50.85],
        zoom: 12,
        pitch: 55,
        antialias: true,
        attributionControl: true,
        // The app sends no Referer (helmet's Referrer-Policy: no-referrer), but a URL-restricted Mapbox token is
        // checked against it. Mapbox requests alone send the site's origin (never the page path).
        transformRequest: (url: string) => (/^https:\/\/([a-z0-9-]+\.)*mapbox\.com\//i.test(url) ? { url, referrerPolicy: 'strict-origin' as ReferrerPolicy } : { url }),
    });
    map = m;
    if (import.meta.env.DEV) (window as any).__hbrCityMap = m;
    m.addControl(new mapboxgl.NavigationControl({ visualizePitch: true }), 'top-right');

    m.on('style.load', () => {
        const l = state!;
        m.addSource('hbr-explored', { type: 'geojson', data: l.explored || EMPTY });
        m.addSource('hbr-routes', { type: 'geojson', data: routesGeoJson(l.paths) });
        // Explored hexes sit on the ground, under the buildings; routes on top of everything.
        m.addLayer({ id: 'hbr-explored-fill', type: 'fill', source: 'hbr-explored', slot: 'middle', paint: { 'fill-color': l.exploredColor, 'fill-opacity': 0.22, 'fill-emissive-strength': 1 } });
        m.addLayer({ id: 'hbr-route-halo', type: 'line', source: 'hbr-routes', slot: 'top', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-opacity': 0.7, 'line-width': 5, 'line-emissive-strength': 1 } });
        m.addLayer({ id: 'hbr-routes', type: 'line', source: 'hbr-routes', slot: 'top', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': groupColorExpression(l.colors, FALLBACK) as any, 'line-width': 2.75, 'line-emissive-strength': 1 } });
        m.addLayer({ id: 'hbr-route-selected', type: 'line', source: 'hbr-routes', slot: 'top', filter: ['==', ['get', 'id'], l.selectedId || ''], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': groupColorExpression(l.colors, FALLBACK) as any, 'line-width': 5, 'line-emissive-strength': 1 } });
        // A wide, nearly invisible copy makes routes easy to tap.
        m.addLayer({ id: 'hbr-route-hit', type: 'line', source: 'hbr-routes', slot: 'top', paint: { 'line-color': '#000000', 'line-opacity': 0.01, 'line-width': 14 } });
        loaded = true;
        fit(m, l.bounds);
        void attachAreas(m);
        void firstRead.then(() => reportLook(m));
    });
    m.on('moveend', () => reportLook(m));

    m.on('click', e => {
        const hit = m.getLayer('hbr-route-hit') ? m.queryRenderedFeatures(e.point, { layers: ['hbr-route-hit'] }) : [];
        const id = hit[0]?.properties?.id;
        post({ type: 'select', pick: typeof id === 'string' ? { id, x: e.point.x, y: e.point.y } : null });
    });
    m.on('mouseenter', 'hbr-route-hit', () => { m.getCanvas().style.cursor = 'pointer'; });
    m.on('mouseleave', 'hbr-route-hit', () => { m.getCanvas().style.cursor = ''; });
    let reported = false;
    m.on('error', e => {
        if (isTokenError(e)) post({ type: 'tokenError' });
        if (!reported) {
            reported = true;
            const err = (e as any)?.error;
            post({ type: 'error', message: `${err?.status ? `${err.status} ` : ''}${String(err?.message || 'Mapbox error').slice(0, 160)}` });
        }
    });
    new ResizeObserver(() => m.resize()).observe(container);
};

const apply = (next: Partial<CityMapState>) => {
    const prev = state!;
    state = { ...prev, ...next };
    const m = map;
    if (!m || !loaded) return;
    if (next.lightPreset && next.lightPreset !== prev.lightPreset) {
        setBasemap(m, next.lightPreset);
        hybrid?.setLightPreset(next.lightPreset);
    }
    if (next.paths) (m.getSource('hbr-routes') as mapboxgl.GeoJSONSource | undefined)?.setData(routesGeoJson(next.paths));
    if (next.explored !== undefined) (m.getSource('hbr-explored') as mapboxgl.GeoJSONSource | undefined)?.setData(next.explored || EMPTY);
    if (next.colors) {
        m.setPaintProperty('hbr-routes', 'line-color', groupColorExpression(next.colors, FALLBACK) as any);
        m.setPaintProperty('hbr-route-selected', 'line-color', groupColorExpression(next.colors, FALLBACK) as any);
    }
    if (next.exploredColor) m.setPaintProperty('hbr-explored-fill', 'fill-color', next.exploredColor);
    if (next.selectedId !== undefined) m.setFilter('hbr-route-selected', ['==', ['get', 'id'], next.selectedId || '']);
    if (next.bounds !== undefined) fit(m, next.bounds);
    if (next.areasVersion !== undefined && next.areasVersion !== prev.areasVersion) void refreshAreas(m);
};

window.addEventListener('message', event => {
    if (event.origin !== location.origin || event.source !== window.parent) return;
    const cmd = asCityMapCommand(event.data);
    if (!cmd) return;
    if (cmd.type === 'init') {
        if (state) apply(cmd.state); else { state = cmd.state; create(cmd.state); }
    } else if (state) apply(cmd.state);
});

post({ type: 'ready' });
