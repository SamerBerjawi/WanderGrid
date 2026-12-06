import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import { MapboxOverlay } from '@deck.gl/mapbox';
import { PathLayer } from '@deck.gl/layers';
import type { SportActivityMapItem, SportActivitySummary, VisitedItem } from '../../../types';
import { dataService } from '../../../services/dataService';
import { OPENFREEMAP_STYLES, getBasemapTileConfig, withApiAuth, isLightEffectiveBasemap } from '../../../services/mapStyle';
import { GLYPHS_URL } from '../../../services/airportOverlayStyle';
import { getEffectiveBasemap, type EffectiveBasemap } from '../../../types/mapAppearance';
import { initMapLibre } from '../map/mapEngineInit';
import { ACTIVITY_BASEMAPS, exploredCells, exploredGeoJson, isActivityBasemap, mapPaths, pathsBounds, type ActivityBasemap, type MapPath } from '../../../utils/activityMap';
import { formatDistance, sportLabel, type SportGroup } from '../../../utils/activityStats';
import { LIGHT_PRESETS, areaCellFor, cityFocus, isLightPreset, prebuildPlaces, type AreaQueue, type LightPreset } from '../../../utils/cityMap';
import { readSessionUser } from '../../../hooks/useMemberData';
import { formatDate } from '../../../utils/formatters';
import { RpChip } from '../ui';
import { Hexagon } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

/**
 * Hike, Bike, Run (D-09): the activity map. Routes over the member's basemap, coloured by sport, with the explored
 * H3 hexes as an optional shade (merged into one outline). MapLibre draws the basemap and the explored area, deck.gl
 * the routes, like the main map (components/new/map/RpMapCanvas.tsx) but without its travel layers.
 */

type RGB = [number, number, number];

// The 3D city map (Mapbox GL JS) loads only when chosen.
const ActivityCityMap = lazy(() => import('./ActivityCityMap'));

interface Prefs { basemap: ActivityBasemap; hexes: boolean; light: LightPreset }
const PREF_KEY = 'wandergrid_activity_map';
const readPrefs = (): Prefs => {
    try {
        const p = JSON.parse(localStorage.getItem(PREF_KEY) || '{}');
        return { basemap: isActivityBasemap(p.basemap) ? p.basemap : 'default', hexes: p.hexes !== false, light: isLightPreset(p.light) ? p.light : 'day' };
    } catch { return { basemap: 'default', hexes: true, light: 'day' }; }
};
const writePrefs = (p: Prefs) => { try { localStorage.setItem(PREF_KEY, JSON.stringify(p)); } catch { /* storage unavailable */ } };

const GROUP_TOKEN: Record<SportGroup, string> = { run: '--rp-rust', ride: '--rp-green', hike: '--rp-ochre', swim: '--rp-navy', other: '--rp-plum' };

const token = (el: Element, name: string, fallback: RGB): RGB => {
    const parts = getComputedStyle(el).getPropertyValue(name).trim().split(/\s+/).map(Number);
    return parts.length === 3 && parts.every(Number.isFinite) ? (parts as RGB) : fallback;
};

const useIsDark = () => {
    const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
    useEffect(() => {
        const o = new MutationObserver(() => setDark(document.documentElement.classList.contains('dark')));
        o.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        return () => o.disconnect();
    }, []);
    return dark;
};

const styleFor = (basemap: EffectiveBasemap, failed: boolean, canvas: RGB): string | maplibregl.StyleSpecification => {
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

interface Props {
    /** The activities the page shows (filters applied), with their cells. */
    activities: SportActivitySummary[];
    className?: string;
}

/** What the 3D city map says about our city areas (tools/city-areas), so a missing or unreadable folder shows. */
const cityAreaNote = ({ count, inside }: { count: number | null; inside: string | null }) =>
    count === null ? 'City areas could not be loaded from the server.'
        : count === 0 ? 'No city areas on this server yet, so this is plain Mapbox.'
            : inside ? `Stylised 3D: ${inside}.`
                : `${count} city ${count === 1 ? 'area' : 'areas'} with stylised 3D; zoom in on one to see it.`;

/** For admins: whether new areas can be built, and the builder's progress. */
type BuilderState = 'none' | 'ready' | 'unreachable';
const buildNote = (state: BuilderState | null, q: AreaQueue | null) => {
    if (state === 'none') return ' No area builder on the server, so no new areas are built.';
    if (state === 'unreachable') return ' The area builder could not be reached.';
    if (state !== 'ready') return '';
    if (!q || (q.queued === 0 && !q.running)) return ` Area builder ready.${q?.failed ? ` ${q.failed} ${q.failed === 1 ? 'area' : 'areas'} could not be built.` : ''}`;
    const waiting = q.queued ? `${q.queued} waiting` : '';
    const now = q.running ? `building ${q.running}` : '';
    return ` 3D areas: ${[now, waiting].filter(Boolean).join(', ')}.`;
};

/** Build areas only where the map looks at streets. */
const LOOK_BUILD_ZOOM = 14;
/** Places sent to the builder ahead of time, by grid square, so each is sent at most once a day from this browser. */
const PREBUILD_KEY = 'wandergrid_city_prebuild_v2';
const DAY_MS = 86_400_000;
const readSent = (): Record<string, number> => {
    try {
        const raw = JSON.parse(localStorage.getItem(PREBUILD_KEY) || '{}');
        const now = Date.now();
        return Object.fromEntries(Object.entries(raw).filter(([, t]) => typeof t === 'number' && now - t < DAY_MS)) as Record<string, number>;
    } catch { return {}; }
};
const writeSent = (sent: Record<string, number>) => { try { localStorage.setItem(PREBUILD_KEY, JSON.stringify(sent)); } catch { /* storage unavailable */ } };
const QUEUE_POLL_MS = 10_000;

export const ActivityMap: React.FC<Props> = ({ activities, className }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const overlayRef = useRef<MapboxOverlay | null>(null);
    const isDark = useIsDark();
    const [prefs, setPrefs] = useState(readPrefs);
    const [failed, setFailed] = useState(false);
    const [tracks, setTracks] = useState<Map<string, SportActivityMapItem> | null>(null);
    const [loadError, setLoadError] = useState(false);
    const [selected, setSelected] = useState<{ id: string; x: number; y: number } | null>(null);
    const [ready, setReady] = useState(false);
    const [styleVersion, setStyleVersion] = useState(0);
    const [mapboxToken, setMapboxToken] = useState<string | null>(null);
    const [tokenRefused, setTokenRefused] = useState(false);
    const [cityError, setCityError] = useState<string | null>(null);
    const [cityAreas, setCityAreas] = useState<{ count: number | null; inside: string | null } | null>(null);
    /** Admins with an area builder set up can have areas built (tools/city-areas/builder.py). */
    const [builderState, setBuilderState] = useState<BuilderState | null>(null);
    const canBuild = builderState === 'ready' || builderState === 'unreachable';
    const [buildQueue, setBuildQueue] = useState<AreaQueue | null>(null);
    const [polling, setPolling] = useState(false);
    const [areasVersion, setAreasVersion] = useState(0);
    const asked = useRef(new Set<string>());

    useEffect(() => {
        let live = true;
        dataService.getMapConfig().then(c => { if (live) setMapboxToken(c.mapboxToken); }).catch(() => undefined);
        return () => { live = false; };
    }, []);

    const updatePrefs = (p: Partial<typeof prefs>) => setPrefs(prev => { const next = { ...prev, ...p }; writePrefs(next); return next; });

    // The light route copies, loaded once and again when activities change.
    useEffect(() => {
        let live = true;
        const load = () => {
            (dataService.getActivities({ map: true }) as Promise<SportActivityMapItem[]>)
                .then(list => { if (live) { setTracks(new Map(list.map(a => [a.id, a]))); setLoadError(false); } })
                .catch(() => { if (live) setLoadError(true); });
        };
        load();
        const onChange = (e: Event) => {
            const cols = (e as CustomEvent<{ collections?: string[] }>).detail?.collections;
            if (!cols || cols.includes('activities')) load();
        };
        window.addEventListener('wandergrid_db_updated', onChange);
        return () => { live = false; window.removeEventListener('wandergrid_db_updated', onChange); };
    }, []);

    const paths = useMemo<MapPath[]>(() => {
        if (!tracks) return [];
        // Oldest first, so the newest routes are drawn on top.
        const items = [...activities].sort((a, b) => a.startTime.localeCompare(b.startTime)).map(a => tracks.get(a.id)).filter((a): a is SportActivityMapItem => !!a);
        return mapPaths(items);
    }, [activities, tracks]);
    const cells = useMemo(() => exploredCells(activities), [activities]);
    const explored = useMemo(() => (prefs.hexes ? exploredGeoJson(cells) : null), [cells, prefs.hexes]);
    const bounds = useMemo(() => pathsBounds(paths), [paths]);
    const cityBounds = useMemo(() => cityFocus(cells) ?? bounds, [cells, bounds]);
    const byId = useMemo(() => new Map(activities.map(a => [a.id, a])), [activities]);

    const city = prefs.basemap === 'city3d' && !!mapboxToken && !tokenRefused;
    // Under the 3D city map the MapLibre map keeps the member's default basemap, ready for when they switch back.
    const effective = getEffectiveBasemap(prefs.basemap === 'city3d' ? 'default' : prefs.basemap, isDark);
    const lightBase = isLightEffectiveBasemap(effective);

    const palette = useMemo(() => {
        const el = containerRef.current || document.documentElement;
        const groups = Object.fromEntries(Object.entries(GROUP_TOKEN).map(([g, t]) => [g, token(el, t, [128, 128, 128])])) as Record<SportGroup, RGB>;
        return { groups, canvas: token(el, '--rp-canvas', [235, 232, 225]), mustard: token(el, '--rp-mustard', [240, 201, 76]), ink: token(el, '--rp-ink', [24, 26, 26]) };
        // Tokens change with the theme.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isDark, ready]);

    const cityColors = useMemo(() => Object.fromEntries(Object.entries(palette.groups).map(([g, c]) => [g, `rgb(${c.join(',')})`])), [palette]);

    /* ------------------------------------------------------------------ building city areas */

    // Whether this member may have areas built: an admin, with a builder on the server. Checked when the 3D map opens.
    useEffect(() => {
        if (!city || readSessionUser()?.role !== 'Admin') return;
        let live = true;
        dataService.getMapAreas().then(r => {
            if (!live) return;
            setBuilderState(r.builder ? 'ready' : 'none');
            if (r.builder) setPolling(true);
        }).catch(() => undefined);
        return () => { live = false; };
    }, [city]);

    // Ahead of time: the explored places (busiest first) and the member's visited cities, each square once a day.
    useEffect(() => {
        if (!canBuild) return;
        let live = true;
        const me = readSessionUser()?.id;
        dataService.getVisited().then(async visited => {
            if (!live) return;
            const cities = (visited as VisitedItem[]).filter(v => v.type === 'city' && !v.excluded && (!v.ownerId || v.ownerId === me));
            const sent = readSent();
            const places = prebuildPlaces(cells, cities).filter(p => !sent[areaCellFor(p.lat, p.lon).id]);
            if (places.length === 0) return;
            try { await dataService.buildMapAreas(places); } catch { if (live) setBuilderState('unreachable'); return; }
            if (live) setBuilderState('ready');
            const now = Date.now();
            for (const p of places) sent[areaCellFor(p.lat, p.lon).id] = now;
            writeSent(sent);
            if (live) setPolling(true);
        }).catch(() => undefined);
        return () => { live = false; };
    }, [canBuild, cells]);

    // Where the map stops at street level: build that square next. A square that is already built is asked for too,
    // because the server queues it again when it was built in an older format (and answers "done" otherwise).
    const onLook = useCallback((look: { lat: number; lon: number; zoom: number; covered: boolean }) => {
        if (!canBuild || look.zoom < LOOK_BUILD_ZOOM) return;
        const cell = areaCellFor(look.lat, look.lon);
        if (asked.current.has(cell.id)) return;
        asked.current.add(cell.id);
        dataService.buildMapAreas([{ lat: cell.lat, lon: cell.lon }])
            .then(() => { setBuilderState('ready'); setPolling(true); })
            .catch(() => { asked.current.delete(cell.id); setBuilderState('unreachable'); });
    }, [canBuild]);

    // The builder's progress while it has work; finished areas make the map read its list again.
    useEffect(() => {
        if (!canBuild || !polling) return;
        let live = true;
        let lastDone: number | null = null;
        const tick = async () => {
            const q = await dataService.getMapAreaQueue().catch(() => undefined);
            if (!live) return;
            if (q === undefined) { setBuilderState('unreachable'); setPolling(false); return; }
            setBuildQueue(q);
            if (q) setBuilderState('ready');
            if (q && lastDone !== null && q.done > lastDone) setAreasVersion(v => v + 1);
            if (q) lastDone = q.done;
            if (!q || (q.queued === 0 && !q.running)) setPolling(false);
        };
        void tick();
        const t = window.setInterval(tick, QUEUE_POLL_MS);
        return () => { live = false; window.clearInterval(t); };
    }, [canBuild, polling]);

    /* ------------------------------------------------------------------ map lifecycle */

    const failedRef = useRef(failed);
    failedRef.current = failed;
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        initMapLibre();
        const map = new maplibregl.Map({
            container,
            center: [10, 30],
            zoom: 1.2,
            attributionControl: false,
            transformRequest: withApiAuth as any,
            dragRotate: false,
            pitchWithRotate: false,
            cooperativeGestures: false,
        });
        map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
        map.touchZoomRotate.disableRotation();
        const overlay = new MapboxOverlay({ interleaved: false, layers: [] });
        map.addControl(overlay as unknown as maplibregl.IControl);
        mapRef.current = map;
        if (import.meta.env.DEV) (window as any).__hbrMap = map;
        overlayRef.current = overlay;
        let errors: number[] = [];
        map.on('error', (e: any) => {
            if (failedRef.current) return;
            const styleFailed = !e?.sourceId && !(map as any).style?._loaded;
            const now = Date.now();
            errors = [...errors.filter(t => now - t < 15000), now];
            if (styleFailed || errors.length >= 3) { errors = []; setFailed(true); }
        });
        map.once('load', () => setReady(true));
        map.on('style.load', () => setStyleVersion(v => v + 1));
        const ro = new ResizeObserver(() => map.resize());
        ro.observe(container);
        return () => { ro.disconnect(); overlayRef.current = null; mapRef.current = null; map.remove(); };
    }, []);

    useEffect(() => {
        mapRef.current?.setStyle(styleFor(effective, failed, palette.canvas) as any, { diff: false } as any);
    }, [effective, failed, palette.canvas]);

    // A new basemap choice gets a fresh chance.
    useEffect(() => { setFailed(false); }, [effective]);

    // Fit the routes whenever the set of routes changes (filters, import).
    const fitKey = bounds ? bounds.flat().map(v => v.toFixed(4)).join(',') : '';
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !bounds) return;
        const [[w, s], [e, n]] = bounds;
        const pad = Math.min(48, Math.round(Math.min(map.getContainer().clientWidth, map.getContainer().clientHeight) / 8));
        if (e - w < 1e-6 && n - s < 1e-6) map.jumpTo({ center: [w, s], zoom: 13 });
        else map.fitBounds(bounds, { padding: pad, maxZoom: 15, duration: 0 });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [fitKey, ready]);

    /* ------------------------------------------------------------------ explored area */

    // MapLibre draws the explored area (merged hexes) under the basemap labels; it goes with each new style.
    useEffect(() => {
        const map = mapRef.current;
        // A newer style may be loading; its own style.load runs this again.
        if (!map || !styleVersion || !(map as any).style?._loaded) return;
        const fill = lightBase ? palette.ink : palette.mustard;
        const before = map.getStyle()?.layers?.find(l => l.type === 'symbol')?.id;
        for (const id of ['hbr-explored-line', 'hbr-explored-fill']) if (map.getLayer(id)) map.removeLayer(id);
        if (map.getSource('hbr-explored')) map.removeSource('hbr-explored');
        if (!explored || explored.features.length === 0) return;
        map.addSource('hbr-explored', { type: 'geojson', data: explored, tolerance: 0 });
        map.addLayer({ id: 'hbr-explored-fill', type: 'fill', source: 'hbr-explored', paint: {
            'fill-color': `rgb(${fill.join(',')})`,
            // A hex is about 150 m: a pixel or two when zoomed out to a whole region, so it is stronger there.
            'fill-opacity': ['interpolate', ['linear'], ['zoom'], 9, lightBase ? 0.5 : 0.55, 13, lightBase ? 0.14 : 0.22],
        } }, before);
        map.addLayer({ id: 'hbr-explored-line', type: 'line', source: 'hbr-explored', paint: { 'line-color': `rgb(${fill.join(',')})`, 'line-opacity': 0.5, 'line-width': ['interpolate', ['linear'], ['zoom'], 9, 1.5, 13, 1] } }, before);
    }, [explored, styleVersion, lightBase, palette]);

    /* ------------------------------------------------------------------ deck layers (routes) */

    const onPick = useCallback((info: any) => {
        const id = info?.object?.id;
        setSelected(id ? { id, x: info.x, y: info.y } : null);
    }, []);

    useEffect(() => {
        const overlay = overlayRef.current;
        if (!overlay) return;
        const halo: RGB = lightBase ? [255, 255, 255] : [12, 14, 13];
        const layers = [
            new PathLayer<MapPath>({
                id: 'hbr-halo',
                data: paths,
                getPath: (p: MapPath) => p.path,
                getColor: [...halo, lightBase ? 150 : 120] as any,
                getWidth: 5,
                widthUnits: 'pixels',
                capRounded: true,
                jointRounded: true,
            }),
            new PathLayer<MapPath>({
                id: 'hbr-routes',
                data: paths,
                getPath: (p: MapPath) => p.path,
                getColor: (p: MapPath) => [...palette.groups[p.group], p.id === selected?.id ? 255 : 220] as any,
                getWidth: (p: MapPath) => (p.id === selected?.id ? 4.5 : 2.5),
                widthUnits: 'pixels',
                capRounded: true,
                jointRounded: true,
                pickable: true,
                updateTriggers: { getColor: [selected?.id, palette], getWidth: [selected?.id] },
                onClick: onPick,
            }),
        ].filter(Boolean);
        overlay.setProps({ layers, pickingRadius: 10, onClick: (info: any) => { if (!info?.object) setSelected(null); } } as any);
    }, [paths, palette, lightBase, selected, onPick]);

    const sel = selected ? byId.get(selected.id) : undefined;
    const noRoutes = tracks !== null && paths.length === 0;

    return (
        <section aria-labelledby="hbr-map" className={cn('flex flex-col gap-3 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest sm:p-5', className)}>
            <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 id="hbr-map" className="text-base font-medium text-rp-ink">Map</h2>
                <div className="flex flex-wrap items-center gap-2">
                    <RpChip selected={prefs.hexes} onClick={() => updatePrefs({ hexes: !prefs.hexes })}>
                        <Hexagon size={16} aria-hidden /> Explored hexes
                    </RpChip>
                    <label className="sr-only" htmlFor="hbr-basemap">Basemap</label>
                    <select
                        id="hbr-basemap"
                        value={prefs.basemap === 'city3d' && !mapboxToken ? 'default' : prefs.basemap}
                        onChange={e => { setTokenRefused(false); updatePrefs({ basemap: e.target.value as ActivityBasemap }); }}
                        className="min-h-11 rounded-full bg-rp-inset px-4 text-sm font-medium text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        {ACTIVITY_BASEMAPS.filter(b => b.id !== 'city3d' || mapboxToken).map(b => <option key={b.id} value={b.id}>{b.label}</option>)}
                    </select>
                    {city ? (
                        <>
                            <label className="sr-only" htmlFor="hbr-light">Light</label>
                            <select
                                id="hbr-light"
                                value={prefs.light}
                                onChange={e => updatePrefs({ light: e.target.value as LightPreset })}
                                className="min-h-11 rounded-full bg-rp-inset px-4 text-sm font-medium text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                {LIGHT_PRESETS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
                            </select>
                        </>
                    ) : null}
                </div>
            </div>
            <div className="relative h-[65vh] min-h-[22rem] overflow-hidden rounded-rp-inset bg-rp-inset sm:h-[78vh] sm:min-h-[32rem]">
                <div ref={containerRef} className={cn('h-full w-full', city && 'hidden')} role="region" aria-label="Map of your activities" aria-hidden={city || undefined} />
                {city ? (
                    <div className="absolute inset-0">
                        <Suspense fallback={<p role="status" className="absolute left-3 top-3 rounded-full bg-rp-surface/90 px-3 py-1 text-xs text-rp-muted">Loading the 3D city map</p>}>
                            <ActivityCityMap
                                token={mapboxToken!}
                                paths={paths}
                                explored={explored}
                                bounds={cityBounds}
                                colors={cityColors}
                                exploredColor={`rgb(${(prefs.light === 'dusk' || prefs.light === 'night' ? palette.mustard : palette.ink).join(',')})`}
                                lightPreset={prefs.light}
                                selectedId={selected?.id ?? null}
                                onSelect={setSelected}
                                onTokenError={() => setTokenRefused(true)}
                                onMapError={setCityError}
                                onAreas={setCityAreas}
                                onLook={onLook}
                                areasVersion={areasVersion}
                            />
                        </Suspense>
                    </div>
                ) : null}
                {city && cityError ? <p role="status" className="absolute bottom-10 left-3 max-w-[80%] rounded-rp-inset bg-rp-surface/90 px-3 py-1 text-xs text-rp-muted">Mapbox: {cityError}</p> : null}
                {tokenRefused && prefs.basemap === 'city3d' ? <p role="status" className="absolute left-3 top-3 rounded-full bg-rp-surface/90 px-3 py-1 text-xs text-rp-muted">Mapbox refused the token. Check it in Settings, Integrations.</p> : null}
                {tracks === null && !loadError ? <p role="status" className="absolute left-3 top-3 rounded-full bg-rp-surface/90 px-3 py-1 text-xs text-rp-muted">Loading routes</p> : null}
                {loadError ? <p role="status" className="absolute left-3 top-3 rounded-full bg-rp-surface/90 px-3 py-1 text-xs text-rp-muted">Couldn't load the routes</p> : null}
                {noRoutes ? <p role="status" className="absolute left-3 top-3 rounded-full bg-rp-surface/90 px-3 py-1 text-xs text-rp-muted">No routes for these activities</p> : null}
                {sel && selected ? (
                    <div
                        className="pointer-events-none absolute z-popover max-w-[16rem] rounded-rp-inset bg-rp-surface px-3 py-2 text-sm text-rp-ink rp-shadow-rest"
                        style={{ left: Math.min(selected.x + 12, (containerRef.current?.clientWidth || 300) - 200), top: Math.max(8, selected.y - 56) }}
                    >
                        <p className="truncate font-medium">{sel.name || sportLabel(sel.sport)}</p>
                        <p className="text-xs text-rp-muted">{sportLabel(sel.sport)} · {formatDate(sel.startTime, 'short-with-year')}{sel.distanceM ? ` · ${formatDistance(sel.distanceM)}` : ''}</p>
                    </div>
                ) : null}
            </div>
            <p className="text-xs text-rp-muted">
                Tap a route to see which activity it is. Hexes are the explored ones for the activities shown.
                {city && cityAreas ? ` ${cityAreaNote(cityAreas)}` : ''}
                {city ? buildNote(builderState, buildQueue) : ''}
            </p>
        </section>
    );
};

export default ActivityMap;
