import React, { forwardRef, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { TripsLayer } from '@deck.gl/geo-layers';
import { PathLayer, ScatterplotLayer } from '@deck.gl/layers';
import { RpGlobeCullExtension } from './RpGlobeCullExtension';
import type { CountryResidenceStatus, PredefinedMapMode, SportActivityMapItem } from '../../../types';
import { getEffectiveBasemap, normalizeAirportDetail, type MapAppearanceSettings } from '../../../types/mapAppearance';
import {
    AIRPORT_SOURCE_ID, GLYPHS_URL, createAirportOverlaySource, createAirportOverlayLayers, getAirportOverlayGroups,
} from '../../../services/airportOverlayStyle';
import { OPENAIP_AIRSPACE_SOURCE_ID, ensureOpenAipIcons, getOpenAipOverlayLayers } from '../../../services/openAipStyle';
import {
    OPENAIP_PROXY_TILES, OPENFREEMAP_STYLES, RAILROADS_GEOJSON_URL, COUNTRIES_GEOJSON_URL, COUNTRIES_FINE_GEOJSON_URL, COUNTRIES_FINE_MIN_ZOOM, TERRARIUM_DEM_TILES,
    getBasemapTileConfig, withApiAuth, isLightEffectiveBasemap,
} from '../../../services/mapStyle';
import { getCachedMultiModalRoute, fetchMultiModalRoute, getGeodesicArcPoints } from '../../../services/multiModalRouting';
import { NIGHT_LIGHTS_SOURCE_ID, composeNightLightsStyle, nightLightsTileSize } from '../../../services/nightLights';
import { getTwilightGradientGeoJSON } from '../../../services/solarTerminator';
import { calculateDistance } from '../../../services/geocoding';
import { fetchRainRadarStatus, RAIN_RADAR_REFRESH_MS } from '../../../services/rainViewer';
import type { ScratchCityPin } from '../../../hooks/useExpeditionMapData';
import { attachMissingImageLoader, initMapLibre } from './mapEngineInit';
import { normalizePlaceLabels } from './basemapLabels';
import { cn } from '../../../utils/cn';
import { readRpPalette, rpTokensReady, rgba, css, mix, type RGB, type RpPalette } from './mapPalette';
import { featureCentroid, geoColor, gradientRuns, staticRouteColor } from './mapGeoColor';
import type { MapModel, MapPlace, MapRoute, LngLat } from './mapModel';
import type { SavedCameraState } from '../../../utils/mapCamera';
import { buildActivitiesGeoJSON } from '../../../utils/mapActivities';
import { annotationsToGeoJSON, type MapAnnotation } from '../../../utils/mapAnnotations';
import type { PlaceCard } from '../../../types/tripStudio';
import { discoveryPlacesToGeoJSON } from '../../../utils/mapDiscovery';
import { renderBudgetFor, resolveRenderProfile } from '../../../utils/mapPerformance';
import {
    compositeCanvasesToPng, type SnapshotCaptureOptions, type SnapshotCaptureResult,
} from '../../../utils/mapSnapshot';
import type { MapAnalyticsOverlayData } from './MapAnalyticsSheet';
import { markerSizes, scratchKindOf, scratchToggles } from './mapScratch';

/**
 * The New map engine: MapLibre for the basemap and its native overlays (airport detail, aviation
 * charts, relief, rail, rain radar), deck.gl for the travel data
 * (routes, airports, places, scratch countries, day/night). Colours come from the rp-* tokens.
 */

export interface RpMapHandle {
    zoomIn: () => void;
    zoomOut: () => void;
    fitAll: () => void;
    flyTo: (lng: number, lat: number, zoom?: number, duration?: number) => void;
    fitBounds: (bounds: [LngLat, LngLat], options?: { maxZoom?: number; duration?: number }) => void;
    getBounds: () => [LngLat, LngLat] | null;
    resetNorth: () => void;
    getCamera: () => SavedCameraState | null;
    setCamera: (camera: SavedCameraState, options?: { animate?: boolean }) => void;
    captureSnapshot: (options: SnapshotCaptureOptions) => Promise<SnapshotCaptureResult>;
}

export interface RpMapPadding { top: number; right: number; bottom: number; left: number }

export type RpMapHover =
    | { kind: 'route'; x: number; y: number; route: MapRoute }
    | { kind: 'place'; x: number; y: number; place: MapPlace }
    | { kind: 'country'; x: number; y: number; code: string; name: string; statuses: CountryResidenceStatus[] }
    | { kind: 'pin'; x: number; y: number; name: string; pin?: ScratchCityPin }
    | { kind: 'activity'; x: number; y: number; activity: SportActivityMapItem }
    | { kind: 'discovery'; x: number; y: number; place: PlaceCard };

export interface RainRadarStatus {
    formattedTime?: string;
    relativeTime?: string;
    stale: boolean;
    unavailable: boolean;
}

export interface RpMapCanvasProps {
    model: MapModel;
    mode: PredefinedMapMode;
    appearance: MapAppearanceSettings;
    isDark: boolean;
    visitedCountryCodes: string[];
    countryStatusMap: Record<string, CountryResidenceStatus[] | CountryResidenceStatus>;
    visitedPlaces: ScratchCityPin[];
    openAipAvailable: boolean;
    defaultBasemapLight?: string;
    defaultBasemapDark?: string;
    padding: RpMapPadding;
    onRouteClick?: (route: MapRoute) => void;
    onPlaceClick?: (place: MapPlace) => void;
    onPinClick?: (pin: ScratchCityPin) => void;
    onCountryClick?: (code: string, name: string) => void;
    onHover?: (hover: RpMapHover | null) => void;
    onMapReady?: () => void;
    onRadarStatus?: (status: RainRadarStatus | null) => void;
    /** Routes to emphasise (a selected route, or the routes of a selected place); the rest fade back. */
    highlightRouteIds?: string[] | null;
    /** Route replay extras: countries filled as they are first reached (in any mode), and a plane flying the newest routes. */
    replay?: {
        countries?: { reached: string[]; newest: string[] } | null;
        flight?: { routeIds: string[]; key: string; durationMs: number } | null;
    };
    /** Called once when the chosen basemap fails and a backup basemap is shown instead. */
    onBasemapFallback?: (failed: string) => void;
    initialCamera?: SavedCameraState | null;
    onCameraChange?: (camera: SavedCameraState) => void;
    measuring?: boolean;
    measureMode?: 'distance' | 'area';
    measurePoints?: LngLat[];
    onMeasureClick?: (pt: LngLat) => void;
    annotations?: MapAnnotation[] | null;
    analyticsOverlay?: MapAnalyticsOverlayData | null;
    activities?: SportActivityMapItem[] | null;
    onActivityClick?: (activity: SportActivityMapItem) => void;
    discoveryPlaces?: PlaceCard[] | null;
    selectedDiscoveryId?: string | null;
    savedDiscoveryIds?: string[];
    onDiscoveryClick?: (place: PlaceCard) => void;
    className?: string;
}

const FONT = '"Urbanist Variable", Urbanist, -apple-system, sans-serif';
const WORLD = { center: [12, 28] as LngLat, zoom: 1.4 };
const ROUTE_WIDTH = { thin: 1.25, normal: 2, thick: 3.25 } as const;
/** Animated routes move at one speed everywhere, so a long route takes longer than a short one. */
const PULSE_KM_PER_S = 2200;
/** Length of the moving pulse's tail, in km of route. */
const PULSE_TRAIL_KM = 900;

const countryCodeOf = (p: any): string => {
    const a2 = p?.ISO_A2 && p.ISO_A2 !== '-99' ? p.ISO_A2 : p?.ISO_A2_EH;
    return (a2 && a2 !== '-99' ? a2 : '').toUpperCase();
};

const asList = (s?: CountryResidenceStatus[] | CountryResidenceStatus): CountryResidenceStatus[] =>
    !s ? [] : Array.isArray(s) ? s : [s];

const beforeFirstSymbol = (map: maplibregl.Map) =>
    map.getStyle()?.layers?.find(l => l.type === 'symbol')?.id;

/** The style JSON is in, so sources and layers can be added (sources may still be fetching tiles). */
const styleParsed = (map: maplibregl.Map) => Boolean((map as any).style?._loaded);

const removeLayer = (map: maplibregl.Map, id: string) => { if (map.getLayer(id)) map.removeLayer(id); };
const removeSource = (map: maplibregl.Map, id: string) => { if (map.getSource(id)) map.removeSource(id); };

/** A flat great-circle path, or a raised arc for the globe. */
const geodesic = (from: LngLat, to: LngLat, raised: boolean, segments = 64): number[][] => {
    const pts = getGeodesicArcPoints(from[1], from[0], to[1], to[0], segments, raised ? 0.15 : 0);
    // Unwrap longitudes so a path across the antimeridian stays continuous.
    const out: number[][] = [];
    let prev: number | null = null;
    pts.forEach(([lng, lat, alt]) => {
        let x = lng;
        if (prev !== null) {
            while (x - prev > 180) x -= 360;
            while (x - prev < -180) x += 360;
        }
        prev = x;
        out.push(raised ? [x, lat, alt] : [x, lat]);
    });
    return out;
};

/**
 * A great circle lifted off the globe: altitude follows a sine over the route, peaking at 10% of
 * the distance (capped), so long flights arc higher than short hops. Used for the globe arcs and
 * their pulse, so both follow exactly the same curve.
 */
const raise = (ground: number[][], distanceKm: number): number[][] => {
    const peakM = Math.min(1200, Math.max(100, distanceKm * 0.1)) * 1000;
    const n = Math.max(1, ground.length - 1);
    return ground.map(([lng, lat], i) => [lng, lat, Math.sin((i / n) * Math.PI) * peakM]);
};

export const RpMapCanvas = forwardRef<RpMapHandle, RpMapCanvasProps>(function RpMapCanvas(props, ref) {
    const {
        model, mode, appearance, isDark, visitedCountryCodes, countryStatusMap, visitedPlaces,
        openAipAvailable, defaultBasemapLight, defaultBasemapDark, padding,
        onRouteClick, onPlaceClick, onPinClick, onCountryClick, onHover, onMapReady, onRadarStatus,
        highlightRouteIds, onBasemapFallback, initialCamera, onCameraChange, measuring, measureMode = 'distance', measurePoints, onMeasureClick,
        annotations, analyticsOverlay, activities, onActivityClick, discoveryPlaces, selectedDiscoveryId, savedDiscoveryIds, onDiscoveryClick, className, replay,
    } = props;

    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const overlayRef = useRef<MapboxOverlay | null>(null);
    const [styleVersion, setStyleVersion] = useState(0);
    const [mapInitFailed, setMapInitFailed] = useState<string | null>(null);
    const [webglLost, setWebglLost] = useState(false);
    const [zoom, setZoom] = useState(WORLD.zoom);
    const [routeVersion, setRouteVersion] = useState(0);
    const [now, setNow] = useState(() => new Date());
    const [animTime, setAnimTime] = useState(0);
    const [flightT, setFlightT] = useState<number | null>(null);
    const pulseLoopKmRef = useRef(1);
    const [countries, setCountries] = useState<any>(null);
    const [radarUrl, setRadarUrl] = useState<string | null>(null);
    const [palette, setPalette] = useState<RpPalette>(() => readRpPalette(null));
    const fittedRef = useRef(Boolean(initialCamera));
    const cameraChangeRef = useRef(onCameraChange);
    cameraChangeRef.current = onCameraChange;
    const projectionRef = useRef(appearance.projection);
    projectionRef.current = appearance.projection;
    const scaleCtrlRef = useRef<maplibregl.ScaleControl | null>(null);
    const paddingRef = useRef(padding);
    paddingRef.current = padding;
    const modelRef = useRef(model);
    modelRef.current = model;

    const isGlobe = appearance.projection === 'globe';
    const airportsOnly = Boolean(appearance.airportsOnly);
    const reducedMotion = useMemo(() => typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches, []);
    const renderBudget = useMemo(
        () => renderBudgetFor(resolveRenderProfile(
            appearance.renderProfile,
            typeof window !== 'undefined' && window.innerWidth < 768,
            reducedMotion,
        )),
        [appearance.renderProfile, reducedMotion]
    );

    // Re-read the token colours whenever the theme flips, waiting for the stylesheet if it is still loading.
    useEffect(() => {
        let id = 0;
        let tries = 0;
        const read = () => {
            if (rpTokensReady(containerRef.current) || tries++ > 120) setPalette(readRpPalette(containerRef.current));
            else id = requestAnimationFrame(read);
        };
        id = requestAnimationFrame(read);
        return () => cancelAnimationFrame(id);
    }, [isDark]);

    /* ------------------------------------------------------------------ basemap style */

    const effectiveBasemap = getEffectiveBasemap(appearance.basemap, isDark, defaultBasemapLight, defaultBasemapDark);
    const lightBasemap = isLightEffectiveBasemap(effectiveBasemap);
    // Set when the chosen basemap keeps failing to load; cleared whenever another basemap is chosen.
    const [basemapFailed, setBasemapFailed] = useState(false);
    useEffect(() => setBasemapFailed(false), [effectiveBasemap]);
    const nightComposite = effectiveBasemap === 'citylights' && !basemapFailed;
    const styleOptions = useCallback((): maplibregl.StyleSwapOptions & maplibregl.StyleOptions => ({
        diff: false,
        transformStyle: nightComposite
            ? (_prev: any, next: any) => composeNightLightsStyle(next, { tileSize: nightLightsTileSize(window.devicePixelRatio || 1), canvas: css(palette.canvas) })
            : undefined,
    }), [nightComposite, palette]);
    const styleOptionsRef = useRef(styleOptions);
    styleOptionsRef.current = styleOptions;
    const baseStyle = useMemo<string | maplibregl.StyleSpecification>(() => {
        // Night lights is NASA imagery under OpenFreeMap's dark vector detail: the dark style is loaded and
        // recomposed by `styleOptions` (the raster-only style below is the fallback when it is not available).
        if (nightComposite) return OPENFREEMAP_STYLES.dark!;
        const vector = OPENFREEMAP_STYLES[effectiveBasemap];
        // Backup basemaps come from the other provider: a failed vector style falls back to Esri's grey
        // raster, and a failed raster (Esri, NASA) falls back to OpenFreeMap's vector light or dark map.
        if (basemapFailed && !vector) return OPENFREEMAP_STYLES[lightBasemap ? 'positron' : 'dark']!;
        if (vector && !basemapFailed) return vector;
        const { tiles, maxzoom, attribution } = getBasemapTileConfig(basemapFailed ? (lightBasemap ? 'positron' : 'dark') : effectiveBasemap);
        return {
            version: 8,
            glyphs: GLYPHS_URL,
            sources: { 'rp-base': { type: 'raster', tiles, tileSize: 256, maxzoom, attribution } },
            layers: [
                { id: 'rp-background', type: 'background', paint: { 'background-color': css(palette.canvas) } },
                { id: 'rp-base', type: 'raster', source: 'rp-base' },
            ],
        };
        // palette.canvas only matters for the raster fallback background
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [effectiveBasemap, isDark, basemapFailed, nightComposite]);

    // Watch for the basemap failing: repeated tile errors from the base source, or the style itself.
    const fallbackRef = useRef({ failed: false, label: effectiveBasemap, notify: onBasemapFallback });
    fallbackRef.current = { failed: basemapFailed, label: effectiveBasemap, notify: onBasemapFallback };

    /* ------------------------------------------------------------------ map lifecycle */

    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        let map: maplibregl.Map;
        try {
            initMapLibre();
            map = new maplibregl.Map({
                container,
                center: initialCamera?.center ?? WORLD.center,
                zoom: initialCamera?.zoom ?? WORLD.zoom,
                bearing: initialCamera?.bearing ?? 0,
                pitch: initialCamera?.pitch ?? 0,
                attributionControl: false,
                transformRequest: withApiAuth as any,
                renderWorldCopies: true,
                dragRotate: false,
                pitchWithRotate: false,
            });
        } catch {
            setMapInitFailed('Interactive map rendering requires WebGL support in your browser.');
            return;
        }
        setMapInitFailed(null);
        map.setStyle(baseStyle as any, styleOptionsRef.current() as any);
        map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
        // Start collapsed so the compact attribution pill never covers the bottom mobile nav bar.
        if (window.matchMedia('(max-width: 767px)').matches) {
            const collapseAttrib = () => {
                const el = map.getContainer().querySelector('.maplibregl-ctrl-attrib');
                el?.classList.remove('maplibregl-compact-show');
                el?.removeAttribute('open');
            };
            requestAnimationFrame(collapseAttrib);
            map.once('load', collapseAttrib);
        }
        attachMissingImageLoader(map);
        map.touchZoomRotate.disableRotation();

        // Interleaved rendering fails against MapLibre 6's transform; deck draws on its own canvas above the map.
        const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
        map.addControl(overlay as unknown as maplibregl.IControl);
        overlayRef.current = overlay;
        mapRef.current = map;
        if (import.meta.env.DEV) (window as any).__rpMap = map;

        const canvas = map.getCanvas();
        const onContextLost = (ev: Event) => {
            ev.preventDefault?.();
            setWebglLost(true);
        };
        const onContextRestored = () => setWebglLost(false);
        canvas?.addEventListener('webglcontextlost', onContextLost);
        canvas?.addEventListener('webglcontextrestored', onContextRestored);

        map.on('style.load', () => setStyleVersion(v => v + 1));
        const OVERLAY_SOURCES = new Set(['rp-dem', 'rp-rail', 'rp-radar', 'rp-night', NIGHT_LIGHTS_SOURCE_ID, 'rp-countries', 'rp-routes', 'rp-route-arrows', 'rp-measure', 'rp-annotations-poly', 'rp-annotations-lines', 'rp-annotations-pts', 'rp-discovery', 'rp-analytics-density', 'rp-analytics-rings', 'rp-activities-pts', 'rp-activities-lines', 'rp-places', 'rp-pins', 'rp-airports', AIRPORT_SOURCE_ID, OPENAIP_AIRSPACE_SOURCE_ID]);
        let errorTimes: number[] = [];
        map.on('error', (e: any) => {
            const f = fallbackRef.current;
            if (f.failed) return;
            const sourceId: string | undefined = e?.sourceId;
            if (sourceId && OVERLAY_SOURCES.has(sourceId)) return;
            const styleFailed = !sourceId && !(map as any).style?._loaded;
            const now = Date.now();
            errorTimes = [...errorTimes.filter(t => now - t < 15000), now];
            if (styleFailed || errorTimes.length >= 3) {
                errorTimes = [];
                setBasemapFailed(true);
                f.notify?.(f.label);
            }
        });
        map.on('zoomend', () => setZoom(map.getZoom()));
        map.on('moveend', () => {
            const c = map.getCenter();
            cameraChangeRef.current?.({
                center: [c.lng, c.lat],
                zoom: map.getZoom(),
                bearing: map.getBearing(),
                pitch: map.getPitch(),
                projection: projectionRef.current === 'flat' ? 'flat' : 'globe',
            });
        });

        const ro = new ResizeObserver(() => map.resize());
        ro.observe(container);
        return () => {
            canvas?.removeEventListener('webglcontextlost', onContextLost);
            canvas?.removeEventListener('webglcontextrestored', onContextRestored);
            ro.disconnect();
            if (scaleCtrlRef.current) {
                try { map.removeControl(scaleCtrlRef.current); } catch { /* control removed */ }
                scaleCtrlRef.current = null;
            }
            overlayRef.current = null;
            mapRef.current = null;
            map.remove();
        };
        // The map is created once; style changes go through setStyle below.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    const readyNotifiedRef = useRef(false);
    useEffect(() => {
        if (styleVersion > 0 && !readyNotifiedRef.current) {
            readyNotifiedRef.current = true;
            onMapReady?.();
        }
    }, [styleVersion, onMapReady]);

    const firstStyle = useRef(true);
    useEffect(() => {
        if (firstStyle.current) { firstStyle.current = false; return; }
        mapRef.current?.setStyle(baseStyle as any, styleOptionsRef.current() as any);
    }, [baseStyle, nightComposite]);

    /* ------------------------------------------------------------------ projection & sky */

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !styleVersion) return;
        try {
            map.setProjection({ type: isGlobe ? 'globe' : 'mercator' });
            if (isGlobe && appearance.atmosphere !== false) {
                // A thin, soft glow that matches the basemap: warm haze on light maps, deep blue on dark ones.
                const glow: RGB = lightBasemap ? mix(palette.surface, palette.mustard, 0.25) : [70, 110, 170];
                map.setSky({
                    'sky-color': css(glow, lightBasemap ? 0.9 : 0.85),
                    'horizon-color': css(glow, 0.6),
                    'fog-color': css(lightBasemap ? palette.surface : [10, 14, 26], 0.9),
                    'sky-horizon-blend': 0.6,
                    'horizon-fog-blend': 0.4,
                    'fog-ground-blend': 0.6,
                    'atmosphere-blend': ['interpolate', ['linear'], ['zoom'], 0, 0.55, 4, 0.35, 7, 0],
                } as any);
            } else {
                map.setSky(undefined as any);
            }
        } catch {
            // Older styles without projection support.
        }
        isGlobe ? map.dragRotate.enable() : map.dragRotate.disable();
    }, [styleVersion, isGlobe, appearance.atmosphere, palette, lightBasemap]);

    // Flat map metric scale bar (removed cleanly in globe projection where horizontal scale varies sharply).
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !styleVersion) return;
        if (isGlobe) {
            if (scaleCtrlRef.current) {
                try { map.removeControl(scaleCtrlRef.current); } catch { /* already removed */ }
                scaleCtrlRef.current = null;
            }
            return;
        }
        if (!scaleCtrlRef.current) {
            const ctrl = new maplibregl.ScaleControl({ maxWidth: 110, unit: 'metric' });
            map.addControl(ctrl, 'bottom-left');
            scaleCtrlRef.current = ctrl;
        }
        return () => {
            if (scaleCtrlRef.current) {
                try { map.removeControl(scaleCtrlRef.current); } catch { /* already removed */ }
                scaleCtrlRef.current = null;
            }
        };
    }, [styleVersion, isGlobe]);

    /* ------------------------------------------------------------------ native overlays */

    // Rain radar tiles are time-stamped: fetch on enable, refresh on RainViewer cadence while visible, abort on disable/unmount (MAP-08).
    const radarStatusRef = useRef(onRadarStatus);
    radarStatusRef.current = onRadarStatus;
    useEffect(() => {
        if (!appearance.rainRadar) {
            setRadarUrl(null);
            radarStatusRef.current?.(null);
            return;
        }
        let alive = true;
        let controller: AbortController | null = null;
        let lastSuccessAt = 0;

        const pull = async (force: boolean) => {
            controller?.abort();
            controller = new AbortController();
            const res = await fetchRainRadarStatus(appearance.rainRadarColorScheme || 2, {
                signal: controller.signal,
                force,
            });
            if (!alive || controller.signal.aborted) return;
            if (res.metadata) {
                setRadarUrl(res.metadata.tileUrl);
                if (!res.stale) lastSuccessAt = Date.now();
                radarStatusRef.current?.({
                    formattedTime: res.metadata.formattedTime,
                    relativeTime: res.metadata.relativeTime,
                    stale: res.stale,
                    unavailable: false,
                });
            } else {
                setRadarUrl(null);
                radarStatusRef.current?.({ stale: false, unavailable: true });
            }
        };

        void pull(false);
        const intervalId = window.setInterval(() => {
            if (typeof document === 'undefined' || document.visibilityState === 'visible') {
                void pull(true);
            }
        }, RAIN_RADAR_REFRESH_MS);

        const onVis = () => {
            if (document.visibilityState === 'visible' && Date.now() - lastSuccessAt >= RAIN_RADAR_REFRESH_MS) {
                void pull(true);
            }
        };
        document.addEventListener('visibilitychange', onVis);

        return () => {
            alive = false;
            controller?.abort();
            window.clearInterval(intervalId);
            document.removeEventListener('visibilitychange', onVis);
        };
    }, [appearance.rainRadar, appearance.rainRadarColorScheme]);

    const airportLayerIds = useRef<string[]>([]);
    const openAipLayerIds = useRef<string[]>([]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !styleVersion) return;
        if (!styleParsed(map)) { map.once('idle', () => setStyleVersion(v => v + 1)); return; }
        const theme = isDark ? 'dark' : 'light';

        // Same place-label density on every vector basemap as on Streets.
        normalizePlaceLabels(map);

        // Airport detail (runways, taxiways, terminals...) from the local PMTiles archive.
        airportLayerIds.current.forEach(id => removeLayer(map, id));
        airportLayerIds.current = [];
        const detail = normalizeAirportDetail(appearance.airportDetail);
        if (detail !== 'none') {
            if (!map.getSource(AIRPORT_SOURCE_ID)) map.addSource(AIRPORT_SOURCE_ID, createAirportOverlaySource());
            createAirportOverlayLayers(isDark, getAirportOverlayGroups(detail)).forEach(layer => {
                try { map.addLayer(layer as any); airportLayerIds.current.push(layer.id); } catch { /* bad layer */ }
            });
        } else {
            removeSource(map, AIRPORT_SOURCE_ID);
        }

        // Aviation charts (OpenAIP), through the backend proxy.
        openAipLayerIds.current.forEach(id => removeLayer(map, id));
        openAipLayerIds.current = [];
        if (appearance.openAipOverlay && openAipAvailable && !airportsOnly) {
            if (!map.getSource(OPENAIP_AIRSPACE_SOURCE_ID)) {
                map.addSource(OPENAIP_AIRSPACE_SOURCE_ID, {
                    type: 'vector', tiles: [OPENAIP_PROXY_TILES], minzoom: 0, maxzoom: 14,
                    attribution: '<a href="https://www.openaip.net" target="_blank" rel="noopener noreferrer">openAIP</a>',
                });
            }
            void ensureOpenAipIcons(map, theme);
            const opacity = appearance.openAipOpacity ?? 0.85;
            getOpenAipOverlayLayers(appearance.openAipGroups as any, theme, appearance.openAipAirportCategories).forEach((layer: any) => {
                try {
                    map.addLayer(layer);
                    openAipLayerIds.current.push(layer.id);
                    const prop = layer.type === 'line' ? 'line-opacity' : layer.type === 'fill' ? 'fill-opacity' : layer.type === 'circle' ? 'circle-opacity' : null;
                    if (prop) map.setPaintProperty(layer.id, prop, opacity);
                    if (layer.type === 'symbol') { map.setPaintProperty(layer.id, 'text-opacity', opacity); map.setPaintProperty(layer.id, 'icon-opacity', opacity); }
                } catch { /* bad layer */ }
            });
        } else {
            removeSource(map, OPENAIP_AIRSPACE_SOURCE_ID);
        }

        const below = beforeFirstSymbol(map);

        // Relief shading from the Terrarium elevation tiles.
        removeLayer(map, 'rp-hillshade');
        if (appearance.terrainHillshade) {
            if (!map.getSource('rp-dem')) map.addSource('rp-dem', { type: 'raster-dem', tiles: [TERRARIUM_DEM_TILES], encoding: 'terrarium', tileSize: 256, maxzoom: 15, attribution: 'Mapzen / AWS Elevation Tiles' });
            const strength = Math.min(1, Math.max(0.1, (appearance.terrainHillshadeOpacity ?? 0.8) * 0.75));
            map.addLayer({
                id: 'rp-hillshade', type: 'hillshade', source: 'rp-dem',
                paint: {
                    'hillshade-exaggeration': strength,
                    'hillshade-shadow-color': lightBasemap ? css(palette.ink, 0.55) : css([255, 255, 255], 0.28),
                    'hillshade-highlight-color': lightBasemap ? css([255, 255, 255], 0.45) : css([255, 255, 255], 0.08),
                    'hillshade-accent-color': lightBasemap ? css(palette.ink, 0.25) : css([255, 255, 255], 0.18),
                },
            }, below);
        } else {
            removeSource(map, 'rp-dem');
        }

        // Rail lines.
        removeLayer(map, 'rp-rail');
        if (appearance.transitOverlay && !airportsOnly) {
            if (!map.getSource('rp-rail')) map.addSource('rp-rail', { type: 'geojson', data: RAILROADS_GEOJSON_URL, attribution: 'Natural Earth Global Railroads' });
            map.addLayer({ id: 'rp-rail', type: 'line', source: 'rp-rail', paint: { 'line-color': css(palette.muted), 'line-width': 1, 'line-opacity': appearance.transitOverlayOpacity ?? 0.4 } }, below);
        } else {
            removeSource(map, 'rp-rail');
        }

        // Rain radar.
        removeLayer(map, 'rp-radar'); removeSource(map, 'rp-radar');
        if (appearance.rainRadar && radarUrl && !airportsOnly) {
            map.addSource('rp-radar', { type: 'raster', tiles: [radarUrl], tileSize: 256, maxzoom: 7, attribution: 'RainViewer' });
            map.addLayer({ id: 'rp-radar', type: 'raster', source: 'rp-radar', paint: { 'raster-opacity': appearance.rainRadarOpacity ?? 0.85 } }, below);
        }
    }, [
        styleVersion, isDark, palette, airportsOnly, radarUrl, openAipAvailable, lightBasemap,
        appearance.airportDetail, appearance.openAipOverlay, appearance.openAipGroups, appearance.openAipOpacity, appearance.openAipAirportCategories,
        appearance.terrainHillshade, appearance.terrainHillshadeOpacity,
        appearance.transitOverlay, appearance.transitOverlayOpacity, appearance.rainRadar, appearance.rainRadarOpacity,
    ]);

    /* ------------------------------------------------------------------ data for deck layers */

    // Countries for the scratch map, from the app's own copies: the 50m borders draw first (fast), and the
    // finer 10m ones replace them once the map is zoomed in, so a coastline stays crisp up close.
    const [fineCountries, setFineCountries] = useState<any>(null);
    useEffect(() => {
        if ((mode !== 'scratch' && !replay?.countries) || countries) return;
        let alive = true;
        fetch(COUNTRIES_GEOJSON_URL).then(r => r.json()).then(d => { if (alive) setCountries(d); }).catch(() => undefined);
        return () => { alive = false; };
    }, [mode, countries, Boolean(replay?.countries)]);
    const wantFine = mode === 'scratch' && zoom >= COUNTRIES_FINE_MIN_ZOOM;
    useEffect(() => {
        if (!wantFine || fineCountries) return;
        let alive = true;
        fetch(COUNTRIES_FINE_GEOJSON_URL).then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); }).then(d => { if (alive) setFineCountries(d); }).catch(() => undefined);
        return () => { alive = false; };
    }, [wantFine, fineCountries]);
    const borders = fineCountries ?? countries; // once the fine set is in, it stays

    // Day and night shading refreshes every minute.
    useEffect(() => {
        if (!appearance.timeOfDay) return;
        const id = window.setInterval(() => setNow(new Date()), 60_000);
        return () => window.clearInterval(id);
    }, [appearance.timeOfDay]);

    // Animated routes pause cleanly in hidden tabs and obey the active render budget (INF-02).
    useEffect(() => {
        if (!appearance.animateRoutes || reducedMotion || !renderBudget.allowPulse) return;
        let frame = 0;
        const start = performance.now();
        const tick = (t: number) => {
            if (typeof document !== 'undefined' && document.visibilityState !== 'visible') {
                frame = 0;
                return;
            }
            // The clock is in km travelled; every route restarts together once the longest has finished.
            setAnimTime((((t - start) / 1000) * PULSE_KM_PER_S) % pulseLoopKmRef.current);
            frame = requestAnimationFrame(tick);
        };
        const startLoop = () => {
            if (!frame && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
                frame = requestAnimationFrame(tick);
            }
        };
        const onVis = () => {
            if (document.visibilityState === 'visible') startLoop();
            else if (frame) { cancelAnimationFrame(frame); frame = 0; }
        };
        startLoop();
        if (typeof document !== 'undefined') document.addEventListener('visibilitychange', onVis);
        return () => {
            if (frame) cancelAnimationFrame(frame);
            if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', onVis);
        };
    }, [appearance.animateRoutes, reducedMotion, renderBudget.allowPulse]);

    // A replay's plane: 0 to 1 over the step, restarting whenever a new step begins.
    const flight = replay?.flight ?? null;
    useEffect(() => {
        if (!flight || reducedMotion) { setFlightT(null); return; }
        let frame = 0;
        const start = performance.now();
        const tick = (t: number) => {
            const p = Math.min(1, (t - start) / Math.max(200, flight.durationMs));
            setFlightT(p);
            if (p < 1) frame = requestAnimationFrame(tick);
        };
        setFlightT(0);
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [flight?.key, flight?.durationMs, reducedMotion]);

    const showRoutes = !airportsOnly && mode !== 'none' && (mode !== 'scratch' || model.routes.length > 0);

    // Asynchronous road/rail route tracing runs in a controlled effect with batched UI updates (never inside useMemo).
    useEffect(() => {
        if (appearance.routeTracing === false || !showRoutes) return;
        let alive = true;
        let batchTimer: ReturnType<typeof setTimeout> | null = null;
        const scheduleRefresh = () => {
            if (!alive || batchTimer !== null) return;
            batchTimer = setTimeout(() => {
                batchTimer = null;
                if (alive) setRouteVersion(ver => ver + 1);
            }, 120);
        };

        for (const r of model.routes) {
            if (r.mode === 'flight') continue;
            const variants = r.pathVariants?.length
                ? r.pathVariants
                : [{ id: r.id, waypoints: r.waypoints, from: r.from, to: r.to, legKeys: r.legs.map(l => l.key), count: r.count, distanceKm: r.distanceKm, geometryProvenance: r.geometryProvenance ?? 'geodesic' }];
            for (const v of variants) {
                if (v.track && v.track.length >= 2) continue;
                const cached = getCachedMultiModalRoute(r.rawMode, v.from[1], v.from[0], v.to[1], v.to[0], v.waypoints);
                if (!cached) {
                    void fetchMultiModalRoute(r.rawMode, v.from[1], v.from[0], v.to[1], v.to[0], scheduleRefresh, v.waypoints);
                }
            }
        }

        return () => {
            alive = false;
            if (batchTimer !== null) clearTimeout(batchTimer);
        };
    }, [model.routes, appearance.routeTracing, showRoutes]);

    // Pure route geometry computation reading only already-cached geometries and tracks.
    const routePaths = useMemo(() => {
        const traced = appearance.routeTracing !== false;
        const segments = renderBudget.arcSegments;
        const unwrapTrack = (pts: LngLat[]): number[][] => {
            const out: number[][] = [];
            let prev: number | null = null;
            for (const [lng, lat] of pts) {
                let x = lng;
                if (prev !== null) {
                    while (x - prev > 180) x -= 360;
                    while (x - prev < -180) x += 360;
                }
                prev = x;
                out.push([x, lat]);
            }
            return out;
        };

        return model.routes.flatMap(r => {
            const variants = r.pathVariants?.length
                ? r.pathVariants
                : [{ id: r.id, waypoints: r.waypoints, from: r.from, to: r.to, legKeys: r.legs.map(l => l.key), count: r.count, distanceKm: r.distanceKm, geometryProvenance: r.geometryProvenance ?? 'geodesic' }];
            return variants.map(v => {
                if (v.track && v.track.length >= 2) {
                    return { route: r, variantId: v.id, path: unwrapTrack(v.track), traced: true };
                }
                if (r.mode === 'flight') {
                    return { route: r, variantId: v.id, path: geodesic(v.from, v.to, false, segments), traced: true };
                }
                if (traced) {
                    const cached = getCachedMultiModalRoute(r.rawMode, v.from[1], v.from[0], v.to[1], v.to[0], v.waypoints);
                    if (cached) return { route: r, variantId: v.id, path: cached.map(([lng, lat]) => [lng, lat]), traced: true };
                }
                return { route: r, variantId: v.id, path: geodesic(v.from, v.to, false, segments), traced: !traced };
            });
        });
        // routeVersion re-reads the routing cache when batched traced routes arrive
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [model.routes, appearance.routeTracing, routeVersion, renderBudget.arcSegments]);

    const maxCount = useMemo(() => Math.max(1, ...model.routes.map(r => r.count)), [model.routes]);

    // Land and sea legs keep one colour each; flights take the regional gradient (or frequency).
    // "Static" colours each route by its status (past / upcoming / planning), picked for the basemap underneath (see staticRouteColor).
    const fixedColor = useCallback((m: MapRoute['mode'], status: MapRoute['status']): RGB | null => (
        appearance.routeColorMode === 'static' ? staticRouteColor(lightBasemap, status)
            : m === 'sea' ? mix(palette.green, palette.ink, 0.3) : m === 'flight' ? null : palette.ink
    ), [palette, appearance.routeColorMode, lightBasemap]);

    /* ------------------------------------------------------------------ travel data (native MapLibre layers) */

    // Drawn with MapLibre's own layers so they follow both the flat map and the globe.
    const hex = (c: RGB) => `#${c.map(v => v.toString(16).padStart(2, '0')).join('')}`;
    // 'default' (the old Status colouring) no longer exists: stored settings fall back to the gradient.
    const colorMode = appearance.routeColorMode === 'frequency' ? 'frequency' : appearance.routeColorMode === 'static' ? 'static' : 'gradient';

    const { routesGeo, routeFeatureMap } = useMemo(() => {
        const base = ROUTE_WIDTH[appearance.routeScale || 'normal'];
        const features: any[] = [];
        const featureMap = new Map<string, string[]>();
        let seq = 0;
        if (showRoutes) routePaths.forEach(({ route: r, path, traced }) => {
            const width = (appearance.routeWidthMode === 'frequency' ? base * (1 + Math.log2(r.count) * 0.6) : base) * (r.mode === 'flight' ? 1 : 0.85);
            const opacity = traced ? (r.status === 'past' ? 0.85 : 0.95) : 0.35;
            const feature = (color: RGB, coordinates: any) => {
                const featureId = `${r.id}#${seq++}`;
                const list = featureMap.get(r.id);
                if (list) list.push(featureId);
                else featureMap.set(r.id, [featureId]);
                const singleDirection = !(r.directions && r.directions.forward > 0 && r.directions.reverse > 0);
                return {
                    type: 'Feature' as const,
                    id: featureId,
                    properties: { featureId, id: r.id, mode: r.mode, color: hex(color), width, opacity, singleDirection },
                    geometry: { type: 'LineString' as const, coordinates },
                };
            };
            const ownerTag = analyticsOverlay?.routeComparisonMap?.[r.id];
            const ownerColor: RGB | null = ownerTag === 'a'
                ? palette.rust
                : ownerTag === 'b'
                    ? palette.green
                    : ownerTag === 'shared'
                        ? palette.mustard
                        : null;
            const fixed = ownerColor ?? fixedColor(r.mode, r.status);
            if (fixed) features.push(feature(fixed, path));
            else if (colorMode === 'frequency') features.push(feature(mix(palette.mustard, palette.rust, (r.count - 1) / Math.max(1, maxCount - 1)), path));
            else {
                // Region colour of the origin blends into that of the destination along the route.
                const from = geoColor(r.from[1], r.from[0], palette);
                const to = geoColor(r.to[1], r.to[0], palette);
                gradientRuns(path as [number, number][], from, to, renderBudget.gradientRuns).forEach(run => features.push(feature(run.color, run.path)));
            }
        });
        return { routesGeo: { type: 'FeatureCollection' as const, features }, routeFeatureMap: featureMap };
    }, [showRoutes, routePaths, colorMode, palette, maxCount, fixedColor, appearance.routeScale, appearance.routeWidthMode, analyticsOverlay?.routeComparisonMap, renderBudget.gradientRuns]);

    const sizes = markerSizes(mode === 'scratch', appearance);

    const airportsGeo = useMemo(() => {
        const size = sizes.airport;
        const byTraffic = appearance.airportMode !== 'uniform';
        const features = (showRoutes || airportsOnly) && size > 0 ? model.airports.map(a => ({
            type: 'Feature' as const,
            id: a.id,
            properties: { key: a.id, label: a.id.length <= 4 ? a.id : a.label, radius: byTraffic ? size * Math.min(2.4, 0.8 + Math.sqrt(a.count) * 0.32) : size },
            geometry: { type: 'Point' as const, coordinates: a.coords },
        })) : [];
        return { type: 'FeatureCollection' as const, features };
    }, [showRoutes, airportsOnly, model.airports, sizes.airport, appearance.airportMode]);

    const placesGeo = useMemo(() => {
        const size = sizes.city;
        const features = showRoutes && size > 0 ? model.places.map(p => ({
            type: 'Feature' as const,
            id: p.id,
            properties: { key: p.id, radius: size * Math.min(1.8, 0.85 + Math.sqrt(p.count) * 0.2) },
            geometry: { type: 'Point' as const, coordinates: p.coords },
        })) : [];
        return { type: 'FeatureCollection' as const, features };
    }, [showRoutes, model.places, sizes.city]);

    const pinsGeo = useMemo(() => {
        const size = sizes.pins;
        const features = mode === 'scratch' && !airportsOnly && size > 0 ? visitedPlaces.map(v => ({
            type: 'Feature' as const,
            id: v.id,
            properties: { id: v.id, name: v.name, radius: size },
            geometry: { type: 'Point' as const, coordinates: [v.lng, v.lat] },
        })) : [];
        return { type: 'FeatureCollection' as const, features };
    }, [mode, airportsOnly, visitedPlaces, sizes.pins]);

    const countriesGeo = useMemo(() => {
        const rc = replay?.countries;
        const choropleth = analyticsOverlay?.choropleth;
        const showChoropleth = !rc && mode === 'analytics' && Boolean(choropleth);
        if ((mode !== 'scratch' && !rc && !showChoropleth) || !borders || airportsOnly) return { type: 'FeatureCollection' as const, features: [] as any[] };
        if (rc) {
            // A replay fills each country as it is first reached, the newest one lit, whatever the mode.
            const reached = new Set(rc.reached.map(c => c.toUpperCase()));
            const newest = new Set(rc.newest.map(c => c.toUpperCase()));
            const features = borders.features.map((f: any, i: number) => {
                const code = countryCodeOf(f.properties);
                const name = String(f.properties?.NAME || code);
                let fill = hex(palette.surface);
                let opacity = 0.01;
                if (newest.has(code)) { fill = hex(palette.mustard); opacity = 0.9; }
                else if (reached.has(code)) { const centre = featureCentroid(f.geometry); fill = hex(geoColor(centre.lat, centre.lng, palette)); opacity = 0.6; }
                return { type: 'Feature', id: i, properties: { code, name, fill, opacity }, geometry: f.geometry };
            });
            return { type: 'FeatureCollection' as const, features };
        }
        if (showChoropleth && choropleth) {
            const maxVal = Math.max(1, choropleth.max);
            const features = borders.features.map((f: any, i: number) => {
                const code = countryCodeOf(f.properties);
                const name = String(f.properties?.NAME || code);
                const val = choropleth.values[code];
                let fill = hex(palette.surface);
                let opacity = 0.01;
                if (typeof val === 'number' && val > 0) {
                    const t = Math.min(1, val / maxVal);
                    fill = hex(mix(palette.mustard, palette.rust, t));
                    opacity = 0.25 + t * 0.6;
                }
                return { type: 'Feature', id: i, properties: { code, name, fill, opacity }, geometry: f.geometry };
            });
            return { type: 'FeatureCollection' as const, features };
        }
        const visited = new Set(visitedCountryCodes.map(c => c.toUpperCase()));
        const toggles = scratchToggles(appearance);
        const features = borders.features.map((f: any, i: number) => {
            const code = countryCodeOf(f.properties);
            const name = String(f.properties?.NAME || code);
            const statuses = asList(countryStatusMap[code] ?? countryStatusMap[name.toUpperCase()]);
            const kind = scratchKindOf(statuses, visited.has(code), toggles);
            let fill = hex(palette.surface);
            let opacity = 0.01; // not 0: MapLibre skips invisible features when querying clicks
            if (kind === 'lived') { fill = hex(mix(palette.green, palette.ink, 0.2)); opacity = 0.8; }
            else if (kind === 'visited') {
                const centre = featureCentroid(f.geometry);
                fill = hex(geoColor(centre.lat, centre.lng, palette));
                opacity = 0.85;
            } else if (kind === 'layover') { fill = hex(palette.mustard); opacity = 0.6; }
            else if (kind === 'wishlist') { fill = hex(palette.rust); opacity = 0.35; }
            return { type: 'Feature', id: i, properties: { code, name, fill, opacity }, geometry: f.geometry };
        });
        return { type: 'FeatureCollection' as const, features };
        // appearance is read through scratchToggles; only its three toggles matter
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [mode, borders, airportsOnly, visitedCountryCodes, countryStatusMap, palette, replay?.countries, analyticsOverlay?.choropleth, appearance.showLivedCountries, appearance.showVisitedCountries, appearance.showLayoverCountries, appearance.showWishlistCountries]);

    const densityGeo = useMemo(() => {
        const pts = mode === 'analytics' ? (analyticsOverlay?.densityPoints ?? []) : [];
        return {
            type: 'FeatureCollection' as const,
            features: pts.map(p => ({
                type: 'Feature' as const,
                properties: { weight: p.weight, label: p.label, radius: Math.min(24, 6 + Math.sqrt(p.weight) * 4) },
                geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] },
            })),
        };
    }, [mode, analyticsOverlay?.densityPoints]);

    const ringsGeo = useMemo(
        () => (mode === 'analytics' && analyticsOverlay?.distanceRings
            ? analyticsOverlay.distanceRings
            : { type: 'FeatureCollection' as const, features: [] as any[] }),
        [mode, analyticsOverlay?.distanceRings]
    );

    const activitiesGeo = useMemo(
        () => buildActivitiesGeoJSON(!airportsOnly && activities?.length ? activities : []),
        [airportsOnly, activities]
    );

    // Eight stacked caps (civil, nautical, astronomical twilight, then night): each adds a little shade,
    // so the edge fades from dusk into deep night instead of a hard line.
    const nightGeo = useMemo(() => (
        appearance.timeOfDay && !airportsOnly ? getTwilightGradientGeoJSON(now) : { type: 'FeatureCollection', features: [] }
    ), [appearance.timeOfDay, airportsOnly, now]);

    const measureGeo = useMemo(() => {
        const pts = measurePoints ?? [];
        const features: any[] = [];
        if (measureMode === 'area' && pts.length >= 3) {
            features.push({
                type: 'Feature',
                properties: { kind: 'poly' },
                geometry: { type: 'Polygon', coordinates: [[...pts, pts[0]]] },
            });
        }
        for (let i = 1; i < pts.length; i += 1) {
            const arc = geodesic(pts[i - 1], pts[i], false);
            features.push({
                type: 'Feature',
                properties: { kind: 'line' },
                geometry: { type: 'LineString', coordinates: arc },
            });
        }
        if (measureMode === 'area' && pts.length >= 3) {
            const closing = geodesic(pts[pts.length - 1], pts[0], false);
            features.push({
                type: 'Feature',
                properties: { kind: 'line' },
                geometry: { type: 'LineString', coordinates: closing },
            });
        }
        pts.forEach((pt, idx) => {
            features.push({
                type: 'Feature',
                properties: { kind: 'pt', idx },
                geometry: { type: 'Point', coordinates: pt },
            });
        });
        return { type: 'FeatureCollection' as const, features };
    }, [measurePoints, measureMode]);

    const annotationsGeo = useMemo(
        () => annotationsToGeoJSON(annotations ?? []),
        [annotations]
    );

    const discoveryGeo = useMemo(
        () => discoveryPlacesToGeoJSON(discoveryPlaces ?? [], selectedDiscoveryId, new Set(savedDiscoveryIds ?? [])),
        [discoveryPlaces, selectedDiscoveryId, savedDiscoveryIds]
    );

    const DATA_LAYERS = ['rp-night', 'rp-country-fill', 'rp-country-line', 'rp-analytics-rings-line', 'rp-routes', 'rp-routes-sea', 'rp-route-arrows', 'rp-activities-lines', 'rp-activities-pts', 'rp-analytics-density-circle', 'rp-annotations-fill', 'rp-annotations-line', 'rp-annotations-pts', 'rp-places', 'rp-pins', 'rp-airports', 'rp-airport-labels', 'rp-discovery-pts', 'rp-measure-fill', 'rp-measure-line', 'rp-measure-pts'];

    // Create the sources and layers after each style load, then keep their data and paint current.
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !styleVersion) return;
        if (!styleParsed(map)) { map.once('idle', () => setStyleVersion(v => v + 1)); return; }
        const p = palette;
        const source = (id: string, data: any, extra: Record<string, unknown> = {}) => {
            const s = map.getSource(id) as maplibregl.GeoJSONSource | undefined;
            if (s) s.setData(data);
            else map.addSource(id, { type: 'geojson', data, ...extra } as any);
        };
        source('rp-night', nightGeo);
        source('rp-countries', countriesGeo, { tolerance: 0.15 });
        source('rp-routes', routesGeo, { lineMetrics: true, promoteId: 'featureId' });
        source('rp-places', placesGeo, { promoteId: 'key' });
        source('rp-pins', pinsGeo, { promoteId: 'id' });
        source('rp-airports', airportsGeo, { promoteId: 'key' });
        source('rp-measure', measureGeo);
        source('rp-annotations-poly', annotationsGeo.polygons);
        source('rp-annotations-lines', annotationsGeo.lines);
        source('rp-annotations-pts', annotationsGeo.points);
        source('rp-discovery', discoveryGeo, { promoteId: 'id' });
        source('rp-analytics-density', densityGeo);
        source('rp-analytics-rings', ringsGeo);
        source('rp-activities-lines', activitiesGeo.lines, { promoteId: 'id' });
        source('rp-activities-pts', activitiesGeo.points, { promoteId: 'id' });

        const below = beforeFirstSymbol(map);
        const add = (layer: any, before?: string) => { if (!map.getLayer(layer.id)) map.addLayer(layer, before); };
        add({ id: 'rp-country-fill', type: 'fill', source: 'rp-countries', paint: { 'fill-color': ['get', 'fill'], 'fill-opacity': ['get', 'opacity'] } }, below);
        add({ id: 'rp-country-line', type: 'line', source: 'rp-countries', layout: { 'line-join': 'round' }, paint: { 'line-width': 0.5 } }, below);
        add({ id: 'rp-night', type: 'fill', source: 'rp-night', paint: {} });
        add({ id: 'rp-analytics-rings-line', type: 'line', source: 'rp-analytics-rings', layout: { 'line-join': 'round' }, paint: {} }, below);
        add({ id: 'rp-routes', type: 'line', source: 'rp-routes', filter: ['!=', ['get', 'mode'], 'sea'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: {} });
        add({ id: 'rp-routes-sea', type: 'line', source: 'rp-routes', filter: ['==', ['get', 'mode'], 'sea'], layout: { 'line-join': 'round' }, paint: { 'line-dasharray': [2, 1.5] } });
        add({
            id: 'rp-route-arrows',
            type: 'symbol',
            source: 'rp-routes',
            minzoom: 3,
            filter: ['==', ['get', 'singleDirection'], true],
            layout: {
                'symbol-placement': 'line',
                'symbol-spacing': 120,
                'text-field': '▸',
                'text-size': 13,
                'text-keep-upright': false,
                'text-rotation-alignment': 'map',
                'text-allow-overlap': true,
            },
            paint: {},
        });
        add({ id: 'rp-activities-lines', type: 'line', source: 'rp-activities-lines', minzoom: 9, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: {} });
        add({ id: 'rp-activities-pts', type: 'circle', source: 'rp-activities-pts', maxzoom: 10, paint: {} });
        add({ id: 'rp-analytics-density-circle', type: 'circle', source: 'rp-analytics-density', paint: {} });
        add({ id: 'rp-annotations-fill', type: 'fill', source: 'rp-annotations-poly', paint: {} });
        add({ id: 'rp-annotations-line', type: 'line', source: 'rp-annotations-lines', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: {} });
        add({ id: 'rp-annotations-pts', type: 'circle', source: 'rp-annotations-pts', paint: {} });
        add({ id: 'rp-places', type: 'circle', source: 'rp-places', paint: {} });
        add({ id: 'rp-pins', type: 'circle', source: 'rp-pins', paint: {} });
        add({ id: 'rp-airports', type: 'circle', source: 'rp-airports', paint: {} });
        add({
            id: 'rp-airport-labels', type: 'symbol', source: 'rp-airports', minzoom: 3,
            layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Bold'], 'text-size': 12, 'text-offset': [0, -1.4], 'text-anchor': 'bottom', 'text-optional': true },
            paint: {},
        });
        add({ id: 'rp-discovery-pts', type: 'circle', source: 'rp-discovery', paint: {} });
        add({ id: 'rp-measure-fill', type: 'fill', source: 'rp-measure', filter: ['==', ['geometry-type'], 'Polygon'], paint: {} });
        add({ id: 'rp-measure-line', type: 'line', source: 'rp-measure', filter: ['==', ['geometry-type'], 'LineString'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: {} });
        add({ id: 'rp-measure-pts', type: 'circle', source: 'rp-measure', filter: ['==', ['geometry-type'], 'Point'], paint: {} });

        // Paint follows the palette, the theme and the settings.
        const hover = (on: any, off: any): any => ['case', ['boolean', ['feature-state', 'hover'], false], on, off];
        map.setPaintProperty('rp-country-line', 'line-color', css(p.ink, 0.25));
        map.setPaintProperty('rp-night', 'fill-color', lightBasemap ? hex(p.ink) : '#02050f');
        map.setPaintProperty('rp-night', 'fill-opacity', lightBasemap ? 0.055 : 0.085);
        // A selected route (or a selected place's routes) stays strong; everything else fades back.
        const highlighted: any = highlightRouteIds?.length ? ['in', ['get', 'id'], ['literal', highlightRouteIds]] : null;
        ['rp-routes', 'rp-routes-sea'].forEach(id => {
            map.setPaintProperty(id, 'line-width', highlighted
                ? ['case', highlighted, ['+', ['get', 'width'], 1.5], ['get', 'width']]
                : hover(['+', ['get', 'width'], 2], ['get', 'width']));
            map.setPaintProperty(id, 'line-opacity', highlighted ? ['case', highlighted, 1, 0.14] : ['get', 'opacity']);
            map.setPaintProperty(id, 'line-color', ['get', 'color']);
        });
        map.setPaintProperty('rp-places', 'circle-radius', hover(['+', ['get', 'radius'], 2], ['get', 'radius']));
        map.setPaintProperty('rp-places', 'circle-color', hover(hex(p.mustard), hex(p.ink)));
        map.setPaintProperty('rp-places', 'circle-stroke-color', hex(p.surface));
        map.setPaintProperty('rp-places', 'circle-stroke-width', 1.5);
        map.setPaintProperty('rp-pins', 'circle-radius', hover(['+', ['get', 'radius'], 2], ['get', 'radius']));
        map.setPaintProperty('rp-pins', 'circle-color', hover(hex(p.mustard), hex(p.ink)));
        map.setPaintProperty('rp-pins', 'circle-stroke-color', hex(p.surface));
        map.setPaintProperty('rp-pins', 'circle-stroke-width', 1.5);
        map.setPaintProperty('rp-airports', 'circle-radius', hover(['+', ['get', 'radius'], 2], ['get', 'radius']));
        map.setPaintProperty('rp-airports', 'circle-color', hover(hex(p.mustard), hex(p.surface)));
        map.setPaintProperty('rp-airports', 'circle-stroke-color', hex(p.ink));
        map.setPaintProperty('rp-airports', 'circle-stroke-width', 1.75);
        map.setPaintProperty('rp-airport-labels', 'text-color', hex(p.ink));
        map.setPaintProperty('rp-airport-labels', 'text-halo-color', hex(p.surface));
        map.setPaintProperty('rp-airport-labels', 'text-halo-width', 2);
        map.setPaintProperty('rp-route-arrows', 'text-color', hex(p.ink));
        map.setPaintProperty('rp-route-arrows', 'text-halo-color', hex(p.surface));
        map.setPaintProperty('rp-route-arrows', 'text-halo-width', 1.25);
        map.setPaintProperty('rp-measure-fill', 'fill-color', css(p.mustard, 0.18));
        map.setPaintProperty('rp-measure-line', 'line-color', hex(p.mustard));
        map.setPaintProperty('rp-measure-line', 'line-width', 2.5);
        map.setPaintProperty('rp-measure-line', 'line-dasharray', [2, 1.5]);
        map.setPaintProperty('rp-measure-pts', 'circle-radius', 5.5);
        map.setPaintProperty('rp-measure-pts', 'circle-color', hex(p.surface));
        map.setPaintProperty('rp-measure-pts', 'circle-stroke-color', hex(p.mustard));
        map.setPaintProperty('rp-measure-pts', 'circle-stroke-width', 2);
        const annotationColor = mix(p.mustard, p.rust, 0.35);
        map.setPaintProperty('rp-annotations-fill', 'fill-color', css(annotationColor, 0.2));
        map.setPaintProperty('rp-annotations-line', 'line-color', hex(annotationColor));
        map.setPaintProperty('rp-annotations-line', 'line-width', 2);
        map.setPaintProperty('rp-annotations-pts', 'circle-radius', 5.5);
        map.setPaintProperty('rp-annotations-pts', 'circle-color', hex(annotationColor));
        map.setPaintProperty('rp-annotations-pts', 'circle-stroke-color', hex(p.surface));
        map.setPaintProperty('rp-annotations-pts', 'circle-stroke-width', 1.5);
        map.setPaintProperty('rp-analytics-rings-line', 'line-color', css(p.rust, 0.55));
        map.setPaintProperty('rp-analytics-rings-line', 'line-width', 1.5);
        map.setPaintProperty('rp-analytics-rings-line', 'line-dasharray', [4, 3]);
        map.setPaintProperty('rp-analytics-density-circle', 'circle-radius', ['get', 'radius']);
        map.setPaintProperty('rp-analytics-density-circle', 'circle-color', css(p.rust, 0.28));
        map.setPaintProperty('rp-analytics-density-circle', 'circle-stroke-color', hex(p.rust));
        map.setPaintProperty('rp-analytics-density-circle', 'circle-stroke-width', 1);
        map.setPaintProperty('rp-activities-lines', 'line-color', hex(p.green));
        map.setPaintProperty('rp-activities-lines', 'line-width', 2.5);
        map.setPaintProperty('rp-activities-lines', 'line-opacity', 0.85);
        map.setPaintProperty('rp-activities-pts', 'circle-radius', 5);
        map.setPaintProperty('rp-activities-pts', 'circle-color', hex(p.green));
        map.setPaintProperty('rp-activities-pts', 'circle-stroke-color', hex(p.surface));
        map.setPaintProperty('rp-activities-pts', 'circle-stroke-width', 1.5);
        map.setPaintProperty('rp-discovery-pts', 'circle-radius', ['case', ['==', ['get', 'selected'], true], 8, ['==', ['get', 'saved'], true], 6.5, 5.5]);
        map.setPaintProperty('rp-discovery-pts', 'circle-color', ['case', ['==', ['get', 'selected'], true], hex(p.mustard), ['==', ['get', 'saved'], true], hex(p.rust), hex(p.green)]);
        map.setPaintProperty('rp-discovery-pts', 'circle-stroke-color', hex(p.surface));
        map.setPaintProperty('rp-discovery-pts', 'circle-stroke-width', 2);
        // A marker size of Off hides its layers outright, so no dot or label can draw at radius 0.
        const shown = (on: boolean) => (on ? 'visible' : 'none');
        map.setLayoutProperty('rp-discovery-pts', 'visibility', shown(discoveryGeo.features.length > 0));
        map.setLayoutProperty('rp-activities-lines', 'visibility', shown(!airportsOnly && activitiesGeo.lines.features.length > 0));
        map.setLayoutProperty('rp-activities-pts', 'visibility', shown(!airportsOnly && activitiesGeo.points.features.length > 0));
        map.setLayoutProperty('rp-analytics-rings-line', 'visibility', shown(mode === 'analytics' && ringsGeo.features.length > 0));
        map.setLayoutProperty('rp-analytics-density-circle', 'visibility', shown(mode === 'analytics' && densityGeo.features.length > 0));
        map.setLayoutProperty('rp-route-arrows', 'visibility', shown(Boolean(appearance.showDirectionArrows) && showRoutes && !isGlobe));
        map.setLayoutProperty('rp-measure-fill', 'visibility', shown(measureMode === 'area' && (measurePoints?.length ?? 0) >= 3));
        map.setLayoutProperty('rp-measure-line', 'visibility', shown((measurePoints?.length ?? 0) >= 2));
        map.setLayoutProperty('rp-measure-pts', 'visibility', shown((measurePoints?.length ?? 0) > 0));
        map.setLayoutProperty('rp-annotations-fill', 'visibility', shown(annotationsGeo.polygons.features.length > 0));
        map.setLayoutProperty('rp-annotations-line', 'visibility', shown(annotationsGeo.lines.features.length > 0));
        map.setLayoutProperty('rp-annotations-pts', 'visibility', shown(annotationsGeo.points.features.length > 0));
        map.setLayoutProperty('rp-places', 'visibility', shown(sizes.city > 0));
        map.setLayoutProperty('rp-pins', 'visibility', shown(sizes.pins > 0));
        map.setLayoutProperty('rp-airports', 'visibility', shown(sizes.airport > 0));
        map.setLayoutProperty('rp-airport-labels', 'visibility', shown(sizes.airport > 0));
        // Keep the travel data above any overlay added later (radar, charts...).
        DATA_LAYERS.slice(2).forEach(id => { if (map.getLayer(id)) map.moveLayer(id); });
        // On the globe, flights are raised deck.gl arcs (below); the flat lines would double them.
        map.setFilter('rp-routes', isGlobe ? ['all', ['!=', ['get', 'mode'], 'sea'], ['!=', ['get', 'mode'], 'flight']] : ['!=', ['get', 'mode'], 'sea']);
    }, [styleVersion, palette, isDark, lightBasemap, isGlobe, colorMode, routesGeo, airportsGeo, placesGeo, pinsGeo, countriesGeo, nightGeo, measureGeo, annotationsGeo, discoveryGeo, densityGeo, ringsGeo, activitiesGeo, measurePoints, measureMode, highlightRouteIds, sizes.city, sizes.pins, sizes.airport, appearance.showDirectionArrows, showRoutes, airportsOnly, mode]);

    /* ------------------------------------------------------------------ raised arcs (globe) and the moving pulse */

    // On the globe, flights are drawn raised; ground legs stay on the surface.
    const deckRoutes = useMemo(() => routePaths.map(rp => (
        isGlobe && rp.route.mode === 'flight' ? { ...rp, path: raise(rp.path, rp.route.distanceKm) } : rp
    )), [routePaths, isGlobe]);

    // Each vertex is timed by the distance travelled to reach it, in km (altitude ignored).
    const pulseTimeline = useMemo(() => {
        let longest = 0;
        const routes = deckRoutes.map(({ route, path }) => {
            let km = 0;
            const timestamps = path.map((pt, i) => {
                if (i > 0) {
                    const prev = path[i - 1];
                    km += calculateDistance(prev[1], prev[0], pt[1], pt[0]);
                }
                return km;
            });
            longest = Math.max(longest, km);
            return { route, path, timestamps };
        });
        return { routes, loopKm: longest + PULSE_TRAIL_KM };
    }, [deckRoutes]);
    pulseLoopKmRef.current = Math.max(1, pulseTimeline.loopKm);

    useEffect(() => {
        const layers: any[] = [];
        const hl = highlightRouteIds?.length ? new Set(highlightRouteIds) : null;
        const dim = (id: string) => (hl && !hl.has(id) ? 0.14 : 1);
        const style = new Map(routesGeo.features.map(f => [f.properties.id, f.properties]));
        const toRgb = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
        const cull = isGlobe ? [new RpGlobeCullExtension()] : [];
        const flights = isGlobe && showRoutes ? deckRoutes.filter(d => d.route.mode === 'flight') : [];
        if (flights.length) {
            // On the globe deck.gl subdivides long paths, so a per-vertex colour list runs out before the
            // end of the arc (the tail drew transparent). A gradient is drawn as short single-colour
            // segments instead; each segment keeps its route for picking.
            const gradient = colorMode === 'gradient';
            const data = gradient
                ? flights.flatMap(d => {
                    const from = geoColor(d.route.from[1], d.route.from[0], palette);
                    const to = geoColor(d.route.to[1], d.route.to[0], palette);
                    return gradientRuns(d.path as [number, number][], from, to).map(run => ({ route: d.route, path: run.path, color: run.color }));
                })
                : flights;
            layers.push(new PathLayer({
                id: 'rp-flight-arcs',
                data,
                getPath: (d: any) => d.path,
                getColor: (d: any) => {
                    const a = dim(d.route.id) * 0.95;
                    if (gradient) return rgba(d.color, a);
                    const c = style.get(d.route.id)?.color;
                    return rgba(c ? toRgb(c) : palette.muted, a);
                },
                // Slimmer than the flat lines: a raised arc reads heavier against the sky.
                getWidth: (d: any) => (style.get(d.route.id)?.width || 2) * 0.7 + (hl?.has(d.route.id) ? 1.5 : 0),
                widthUnits: 'pixels',
                // Extrude in screen space: on the globe deck.gl otherwise sizes the line on the surface,
                // so the far end of an arc thinned out with distance and broke into dashes over the sky.
                billboard: true,
                capRounded: true,
                jointRounded: true,
                parameters: { cullMode: 'none', depthWriteEnabled: false, depthCompare: 'always' } as any,
                extensions: cull,
                pickable: true,
                autoHighlight: true,
                highlightColor: rgba(palette.mustard),
                updateTriggers: { getColor: [colorMode, palette, highlightRouteIds, routesGeo], getWidth: [routesGeo, highlightRouteIds] },
            }));
        }
        if (appearance.animateRoutes && !reducedMotion && showRoutes && pulseTimeline.routes.length) {
            // While something is selected, only its routes animate.
            const pulsing = hl ? pulseTimeline.routes.filter(r => hl.has(r.route.id)) : pulseTimeline.routes;
            layers.push(new TripsLayer({
                id: 'rp-route-pulse',
                data: pulsing,
                getPath: (d: any) => d.path,
                getTimestamps: (d: any) => d.timestamps,
                getColor: rgba(palette.mustard),
                widthMinPixels: ROUTE_WIDTH[appearance.routeScale || 'normal'] + 1,
                trailLength: PULSE_TRAIL_KM,
                billboard: true,
                currentTime: animTime,
                capRounded: true,
                jointRounded: true,
                fadeTrail: true,
                parameters: isGlobe ? ({ depthWriteEnabled: false, depthCompare: 'always' } as any) : undefined,
                extensions: cull,
            }));
        }
        if (flight && flightT !== null && flightT < 1 && showRoutes) {
            const mine = pulseTimeline.routes.filter(r => flight.routeIds.includes(r.route.id) && r.timestamps.length > 1);
            const flown = Math.min(1, flightT / 0.7);
            const ping = flightT > 0.7 ? (flightT - 0.7) / 0.3 : -1;
            const at = (r: { path: any[]; timestamps: number[] }, f: number) => {
                const total = r.timestamps[r.timestamps.length - 1] || 1;
                const target = f * total;
                let i = 1;
                while (i < r.timestamps.length - 1 && r.timestamps[i] < target) i += 1;
                const span = Math.max(1e-6, r.timestamps[i] - r.timestamps[i - 1]);
                const k = Math.max(0, Math.min(1, (target - r.timestamps[i - 1]) / span));
                const a = r.path[i - 1], b = r.path[i];
                return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, (a[2] || 0) + ((b[2] || 0) - (a[2] || 0)) * k] as [number, number, number];
            };
            if (mine.length) {
                layers.push(new TripsLayer({
                    id: 'rp-replay-trail',
                    data: mine,
                    getPath: (d: any) => d.path,
                    getTimestamps: (d: any) => d.timestamps,
                    getColor: rgba(palette.mustard),
                    widthMinPixels: ROUTE_WIDTH[appearance.routeScale || 'normal'] + 2.5,
                    trailLength: 1e9,
                    billboard: true,
                    currentTime: flown * Math.max(...mine.map(r => r.timestamps[r.timestamps.length - 1])),
                    capRounded: true,
                    jointRounded: true,
                    fadeTrail: false,
                    parameters: isGlobe ? ({ depthWriteEnabled: false, depthCompare: 'always' } as any) : undefined,
                    extensions: cull,
                }));
                const dots = mine.map(r => ({ position: at(r, flown) }));
                const common = { data: dots, getPosition: (d: any) => d.position, radiusUnits: 'pixels', parameters: { depthWriteEnabled: false, depthCompare: 'always' } as any, extensions: cull } as any;
                layers.push(new ScatterplotLayer({ ...common, id: 'rp-replay-halo', getRadius: 15, getFillColor: rgba(palette.mustard, 0.3) }));
                layers.push(new ScatterplotLayer({ ...common, id: 'rp-replay-dot', getRadius: 6.5, stroked: true, lineWidthUnits: 'pixels', getLineWidth: 2, getLineColor: rgba(palette.ink), getFillColor: rgba(palette.surface) }));
                if (ping >= 0) {
                    const ends = mine.map(r => ({ position: r.path[r.path.length - 1] }));
                    layers.push(new ScatterplotLayer({ ...common, data: ends, id: 'rp-replay-ping', getRadius: 8 + ping * 34, filled: false, stroked: true, lineWidthUnits: 'pixels', getLineWidth: 2.5, getLineColor: rgba(palette.mustard, 1 - ping), updateTriggers: { getRadius: [ping], getLineColor: [ping] } }));
                }
            }
        }
        overlayRef.current?.setProps({ layers, pickingRadius: 8 } as any);
    }, [flight, flightT, deckRoutes, routesGeo, highlightRouteIds, colorMode, appearance.animateRoutes, appearance.routeScale, reducedMotion, isGlobe, showRoutes, pulseTimeline, animTime, palette]);

    /* ------------------------------------------------------------------ interaction */

    const pickIndexes = useMemo(() => ({
        routes: new Map(model.routes.map(r => [r.id, r])),
        airports: new Map(model.airports.map(a => [a.id, a])),
        places: new Map(model.places.map(p => [p.id, p])),
        pinsById: new Map(visitedPlaces.map(vp => [vp.id, vp])),
        pinsByName: new Map(visitedPlaces.map(vp => [vp.name, vp])),
        activities: new Map((activities ?? []).map(a => [a.id, a])),
        discovery: new Map((discoveryPlaces ?? []).map(p => [p.id, p])),
    }), [model.routes, model.airports, model.places, visitedPlaces, activities, discoveryPlaces]);

    const hoverRef = useRef(onHover);
    hoverRef.current = onHover;
    const clickRef = useRef({ onRouteClick, onPlaceClick, onPinClick, onCountryClick, onActivityClick, onDiscoveryClick });
    clickRef.current = { onRouteClick, onPlaceClick, onPinClick, onCountryClick, onActivityClick, onDiscoveryClick };
    const lookupRef = useRef({ countryStatusMap, routeFeatureMap, pickIndexes });
    lookupRef.current = { countryStatusMap, routeFeatureMap, pickIndexes };
    const measureRef = useRef({ measuring: Boolean(measuring), onMeasureClick });
    measureRef.current = { measuring: Boolean(measuring), onMeasureClick };

    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;
        let hovered: Array<{ source: string; id: string | number }> = [];
        let hoveredSignature = '';
        let hoverRafId = 0;

        const pick = (point: maplibregl.Point, tol = 8): RpMapHover | null => {
            const arc = (overlayRef.current as any)?.pickObject?.({ x: point.x, y: point.y, radius: tol, layerIds: ['rp-flight-arcs'] });
            if (arc?.object?.route) return { kind: 'route', x: point.x, y: point.y, route: arc.object.route };
            const box: [maplibregl.PointLike, maplibregl.PointLike] = [[point.x - tol, point.y - tol], [point.x + tol, point.y + tol]];
            const layers = ['rp-discovery-pts', 'rp-airports', 'rp-places', 'rp-pins', 'rp-activities-pts', 'rp-activities-lines', 'rp-routes', 'rp-routes-sea', 'rp-country-fill'].filter(id => map.getLayer(id));
            if (!layers.length) return null;
            const hits = map.queryRenderedFeatures(box, { layers });
            const rank = (id: string) => layers.indexOf(id);
            const f = hits.sort((a, b) => rank(a.layer.id) - rank(b.layer.id))[0];
            if (!f) return null;
            const { countryStatusMap: csm, pickIndexes: idx } = lookupRef.current;
            const at = { x: point.x, y: point.y };
            if (f.layer.id === 'rp-discovery-pts') {
                const dp = idx.discovery.get(String(f.properties.id));
                return dp ? { kind: 'discovery', ...at, place: dp } : null;
            }
            if (f.layer.id === 'rp-airports' || f.layer.id === 'rp-places') {
                const place = (f.layer.id === 'rp-airports' ? idx.airports : idx.places).get(String(f.properties.key));
                return place ? { kind: 'place', ...at, place } : null;
            }
            if (f.layer.id === 'rp-pins') {
                const pin = idx.pinsById.get(String(f.properties.id)) ?? idx.pinsByName.get(String(f.properties.name));
                return { kind: 'pin', ...at, name: String(f.properties.name), pin };
            }
            if (f.layer.id === 'rp-activities-pts' || f.layer.id === 'rp-activities-lines') {
                const activity = idx.activities.get(String(f.properties.id));
                return activity ? { kind: 'activity', ...at, activity } : null;
            }
            if (f.layer.id.startsWith('rp-routes')) {
                const route = idx.routes.get(String(f.properties.id));
                return route ? { kind: 'route', ...at, route } : null;
            }
            const code = String(f.properties.code || '');
            const name = String(f.properties.name || code);
            return { kind: 'country', ...at, code, name, statuses: asList(csm[code] ?? csm[name.toUpperCase()]) };
        };
        const setHover = (next: Array<{ source: string; id: string | number }>) => {
            const sig = next.map(item => `${item.source}:${item.id}`).join('|');
            if (sig === hoveredSignature) return;
            hoveredSignature = sig;
            for (const prev of hovered) {
                if (map.getSource(prev.source)) {
                    try { map.setFeatureState(prev, { hover: false }); } catch { /* feature removed */ }
                }
            }
            hovered = next;
            for (const cur of hovered) {
                if (map.getSource(cur.source)) {
                    try { map.setFeatureState(cur, { hover: true }); } catch { /* feature missing */ }
                }
            }
        };
        const onMove = (e: maplibregl.MapMouseEvent) => {
            if (measureRef.current.measuring) {
                map.getCanvas().style.cursor = 'crosshair';
                setHover([]);
                hoverRef.current?.(null);
                return;
            }
            const pt = e.point;
            if (hoverRafId) cancelAnimationFrame(hoverRafId);
            hoverRafId = requestAnimationFrame(() => {
                hoverRafId = 0;
                const h = pick(pt, 8);
                map.getCanvas().style.cursor = h ? 'pointer' : '';
                if (h?.kind === 'route') {
                    const fids = lookupRef.current.routeFeatureMap.get(h.route.id) ?? [];
                    setHover(fids.map(id => ({ source: 'rp-routes', id })));
                } else if (h?.kind === 'place') {
                    setHover([{ source: h.place.kind === 'airport' ? 'rp-airports' : 'rp-places', id: h.place.id }]);
                } else if (h?.kind === 'pin' && h.pin) {
                    setHover([{ source: 'rp-pins', id: h.pin.id }]);
                } else {
                    setHover([]);
                }
                hoverRef.current?.(h);
            });
        };
        const onLeave = () => {
            if (hoverRafId) { cancelAnimationFrame(hoverRafId); hoverRafId = 0; }
            setHover([]);
            hoverRef.current?.(null);
        };
        const onClick = (e: maplibregl.MapMouseEvent) => {
            if (measureRef.current.measuring) {
                measureRef.current.onMeasureClick?.([e.lngLat.lng, e.lngLat.lat]);
                return;
            }
            const isTouch = typeof (e.originalEvent as PointerEvent | undefined)?.pointerType === 'string'
                && (e.originalEvent as PointerEvent).pointerType !== 'mouse';
            const h = pick(e.point, isTouch ? 14 : 8);
            if (!h) return;
            if (h.kind === 'route') clickRef.current.onRouteClick?.(h.route);
            if (h.kind === 'place') clickRef.current.onPlaceClick?.(h.place);
            if (h.kind === 'pin' && h.pin) clickRef.current.onPinClick?.(h.pin);
            if (h.kind === 'activity') clickRef.current.onActivityClick?.(h.activity);
            if (h.kind === 'discovery') clickRef.current.onDiscoveryClick?.(h.place);
            if (h.kind === 'country') clickRef.current.onCountryClick?.(h.code, h.name);
        };
        const onStyle = () => { hovered = []; hoveredSignature = ''; };
        map.on('mousemove', onMove);
        map.on('mouseout', onLeave);
        map.on('click', onClick);
        map.on('style.load', onStyle);
        return () => {
            if (hoverRafId) cancelAnimationFrame(hoverRafId);
            map.off('mousemove', onMove);
            map.off('mouseout', onLeave);
            map.off('click', onClick);
            map.off('style.load', onStyle);
        };
    }, []);

    /* ------------------------------------------------------------------ camera */

    const fitAll = useCallback(() => {
        const map = mapRef.current;
        if (!map) return;
        const b = modelRef.current.bounds;
        const pad = paddingRef.current;
        if (b && (b[1][0] - b[0][0] > 0.01 || b[1][1] - b[0][1] > 0.01)) {
            map.fitBounds(b as any, { padding: pad, maxZoom: 5.5, duration: reducedMotion ? 0 : 900 });
        } else if (b) {
            map.flyTo({ center: b[0], zoom: 5, padding: pad, duration: reducedMotion ? 0 : 900 });
        } else {
            map.flyTo({ center: WORLD.center, zoom: WORLD.zoom, padding: pad, duration: reducedMotion ? 0 : 900 });
        }
    }, [reducedMotion]);

    // Frame the travels once, when they first arrive.
    useEffect(() => {
        if (fittedRef.current || !model.bounds || !styleVersion) return;
        fittedRef.current = true;
        fitAll();
    }, [model.bounds, styleVersion, fitAll]);

    useImperativeHandle(ref, () => ({
        zoomIn: () => mapRef.current?.zoomIn(),
        zoomOut: () => mapRef.current?.zoomOut(),
        fitAll,
        flyTo: (lng, lat, z, duration) => mapRef.current?.flyTo({ center: [lng, lat], zoom: z ?? 6, padding: paddingRef.current, duration: reducedMotion ? 0 : duration ?? 1100 }),
        fitBounds: (b, o) => {
            const map = mapRef.current;
            if (!map) return;
            if (Math.abs(b[1][0] - b[0][0]) <= 0.01 && Math.abs(b[1][1] - b[0][1]) <= 0.01) {
                map.flyTo({ center: b[0], zoom: o?.maxZoom ?? 7, padding: paddingRef.current, duration: reducedMotion ? 0 : o?.duration ?? 900 });
            } else {
                map.fitBounds(b as any, { padding: paddingRef.current, maxZoom: o?.maxZoom ?? 7, duration: reducedMotion ? 0 : o?.duration ?? 900 });
            }
        },
        getBounds: () => {
            const map = mapRef.current;
            if (!map) return null;
            const b = map.getBounds();
            return [[b.getWest(), b.getSouth()], [b.getEast(), b.getNorth()]];
        },
        resetNorth: () => {
            mapRef.current?.easeTo({ bearing: 0, pitch: 0, duration: reducedMotion ? 0 : 400 });
        },
        getCamera: () => {
            const map = mapRef.current;
            if (!map) return null;
            const c = map.getCenter();
            return {
                center: [c.lng, c.lat],
                zoom: map.getZoom(),
                bearing: map.getBearing(),
                pitch: map.getPitch(),
                projection: isGlobe ? 'globe' : 'flat',
            };
        },
        setCamera: (camera, opts) => {
            const map = mapRef.current;
            if (!map) return;
            map.easeTo({
                center: camera.center,
                zoom: camera.zoom,
                bearing: camera.bearing ?? 0,
                pitch: camera.pitch ?? 0,
                duration: reducedMotion || opts?.animate === false ? 0 : 750,
            });
        },
        captureSnapshot: (opts) => new Promise(resolve => {
            const map = mapRef.current;
            const container = containerRef.current;
            if (!map || !container) {
                resolve({ ok: false, reason: 'unavailable', message: 'Map is not ready yet.' });
                return;
            }
            let done = false;
            const captureNow = () => {
                if (done) return;
                done = true;
                try {
                    (overlayRef.current as any)?._deck?.redraw?.('snapshot');
                } catch { /* optional overlay redraw */ }
                const canvases = Array.from(container.querySelectorAll('canvas')) as HTMLCanvasElement[];
                resolve(compositeCanvasesToPng(canvases, opts));
            };
            const timer = window.setTimeout(captureNow, 250);
            map.once('render', () => {
                window.clearTimeout(timer);
                captureNow();
            });
            map.triggerRepaint();
        }),
    }), [fitAll, reducedMotion, isGlobe]);

    // MapLibre sets `position: relative` on its container, so positioning lives on a wrapper.
    return (
        <div className={cn(className, isGlobe && appearance.atmosphere !== false && !lightBasemap && 'rp-stars')} aria-label="Travel map" role="region">
            <div ref={containerRef} className="h-full w-full" />
            {(mapInitFailed || webglLost) ? (
                <div role="alert" className="absolute inset-0 z-raised flex items-center justify-center bg-rp-canvas/95 p-6 text-center">
                    <div className="max-w-sm rounded-rp-card bg-rp-surface p-6 rp-shadow-float">
                        <p className="text-base font-semibold text-rp-ink">
                            {mapInitFailed ? 'Map unavailable' : 'Map graphics context paused'}
                        </p>
                        <p className="mt-2 text-sm text-rp-muted">
                            {mapInitFailed ?? 'WebGL context was interrupted by your browser. Reload the page to restore the map.'}
                        </p>
                        <button
                            type="button"
                            onClick={() => window.location.reload()}
                            className="mt-4 min-h-11 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink"
                        >
                            Reload page
                        </button>
                    </div>
                </div>
            ) : null}
        </div>
    );
});
