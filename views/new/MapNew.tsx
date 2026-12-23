import React, { Suspense, lazy, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import NumberFlow from '@number-flow/react';
import { Toolbar, type DockTool } from '../../components/kokonutui/tool-dock';
import SwipeTabs from '../../components/kokonutui/swipe-tabs';
import ActionSearchBar, { type CommandItem } from '../../components/kokonutui/command-palette';
import {
    Airplane, ArrowExpand, ArrowShrink, ArrowUndo, BookOpen, Calendar, ChartBar, CloudRain, Compass, CornersOut, Export, Eye, EyeSlash, FloppyDisk, Funnel,
    Globe, GlobeHemisphereWest, MapPin, MapTrifold, Maping, MagnifyingGlass, MountainSnow, Path, Settings04,
    Minus, NavigationArrow, Plus, Sparkle, Suitcase, ClockCounterClockwise, WifiSlash, X,
} from '../../components/ui/hugeicons';
import { useExpeditionMapData, type ScratchCityPin } from '../../hooks/useExpeditionMapData';
import { dataService } from '../../services/mockDb';
import { searchPlaces, type Place } from '../../services/placeSearch';
import {
    getEffectiveBasemap, loadMapAppearanceSettings, saveMapAppearanceSettings, type MapAppearanceSettings,
} from '../../types/mapAppearance';
import { isLightEffectiveBasemap } from '../../services/mapStyle';
import type { CountryResidenceStatus, PredefinedMapMode, SportActivityMapItem, TripClassification, WorkspaceSettings } from '../../types';
import { RpMapCanvas, type RainRadarStatus, type RpMapHandle, type RpMapHover } from '../../components/new/map/RpMapCanvas';
import { buildMapModel, placeMatchesRoute, type LngLat, type MapRoute } from '../../components/new/map/mapModel';
import { MapSettingsSheet } from '../../components/new/map/MapSettingsSheet';
import { MapFilterSheet } from '../../components/new/map/MapFilterSheet';
import { buildAnalyticsOverlay, MapAnalyticsSheet } from '../../components/new/map/MapAnalyticsSheet';
import { MapTimelineBar } from '../../components/new/map/MapTimelineBar';
import { MapRecapSheet } from '../../components/new/map/MapRecapSheet';
import { MapExportSheet } from '../../components/new/map/MapExportSheet';
import { MapDiscoverySheet } from '../../components/new/map/MapDiscoverySheet';
import type { DiscoverArea } from '../../components/new/places/DiscoverSheet';
import { routeDetourProfile, routeLineOf } from '../../utils/mapDiscovery';
import { viewToBox } from '../../utils/discovery';
import { toast } from '../../services/toast';
import type { PlaceCard } from '../../types/tripStudio';
import { ReplayBar } from '../../components/new/map/ReplayBar';
import { buildTemporalSnapshot, timelineBounds, type TimelineConfig } from '../../utils/mapTimeline';
import type { AnalyticsLayerId, ChoroplethMetric } from '../../utils/mapAnalytics';
import { loadContinents } from '../../services/countryContinents';
import { affectsCollections } from '../../hooks/useWanderSync';
import { filterActivitiesForMap } from '../../utils/mapActivities';
import { useMapReplay } from '../../hooks/useMapReplay';
import { useCountryIndex, useReplaySettings } from '../../hooks/useReplaySettings';
import { ReplayCaption } from '../../components/new/map/ReplayCaption';
import {
    availableReplayYears, boundsOf, replayDiagnostics, replayFacts, replaySteps, revealRoutes, richStepInterval, stepInterval, stepNews,
} from '../../utils/mapReplay';
import { collectRoutePoints, computeShortestBounds } from '../../utils/mapBounds';
import { toLngLat } from '../../utils/mapPoints';
import { placeLabel } from '../../utils/bookingImport';
import {
    buildUnifiedSearchEntries, clearRecentMapSearches, loadRecentMapSearches, pushRecentMapSearch, rankLocalSearch,
    type MapSearchEntry, type RecentMapSearch,
} from '../../utils/mapSearch';
import { MapDetailSheet, type MapSelection } from '../../components/new/map/MapDetailSheet';
import { MapLegend } from '../../components/new/map/MapLegend';
import {
    applyPresetAppearance, createUserPreset, deleteUserPreset, duplicateUserPreset, loadUserPresets, renameUserPreset, type MapPreset,
} from '../../utils/mapPresets';
import { activeSessionUserId } from '../../hooks/useExpeditionMapData';
import { RpEmpty, useIsMobile } from '../../components/new/ui';
import { TripMenu } from '../../components/new/trips/TripMenu';
import { cn } from '../../utils/cn';
import { mapLink, MAP_PATH, readMapLink, resolveMapLinkTarget } from '../../utils/mapLinks';
import { formatProperLocationName } from '../../services/geocoding';
import type {
    CabinFilterValue, FilterLegMode, MapFilterScope, MapFilterState, ProvenanceFilterValue, TravelSeason,
} from '../../utils/mapFilters';
import { MODE_CONFIG, normalizeLandSeaModes, normalizeMapMode, type MapWorkspaceMode } from '../../utils/mapModes';
import {
    createCameraBookmark, deleteCameraBookmark, loadCameraBookmarks, loadSavedCamera, measurePolylineKm,
    saveCameraState, type CameraBookmark, type SavedCameraState,
} from '../../utils/mapCamera';
import {
    clearUserMapCaches, fetchLocalMapLibrary, inspectUserMapCaches, type LocalMapLibraryReport, type MapCacheSummary,
} from '../../utils/mapResilience';
import {
    computePolygonAreaKm2, createMapAnnotation, deleteMapAnnotation, loadMapAnnotations, type MapAnnotation,
} from '../../utils/mapAnnotations';

/**
 * MapNew (UI_UX_DESIGN_REFERENCE.md §5.0): the redesigned map at /map. Features come from the
 * data layer (useExpeditionMapData, map appearance settings, routing and place search); the layout is
 * a full-bleed map, a floating ink dock, mode tabs, and sheets for settings, filters and details.
 */

export interface MapNewProps {
    onTripClick?: (tripId: string) => void;
    onOpenAtlas?: () => void;
    onOpenActivities?: () => void;
    onOpenStudio?: (draftId?: string) => void;
    /** Lets a light or dark basemap switch the app theme to match. */
    onThemeChange?: (theme: 'light' | 'dark') => void;
}

type Tool = 'explore' | 'search' | 'layers' | 'filter' | 'measure';
type Mode = MapWorkspaceMode;

type SelectedRef =
    | { kind: 'route'; id: string }
    | { kind: 'place'; id: string; placeKind: 'airport' | 'place' }
    | { kind: 'pin'; id: string }
    | { kind: 'activity'; id: string }
    | { kind: 'country'; code: string; name: string };

type PendingCamera =
    | { type: 'fitBounds'; bounds: [LngLat, LngLat] }
    | { type: 'flyTo'; lng: number; lat: number; zoom?: number };

type SavedFiltersSnapshot = MapFilterState;

const MODE_KEY = 'wandergrid_map_new_mode';
const GROUP_KEY = 'wandergrid_map_new_group_airports';
const HEADER = 68;

const readLocal = <T,>(key: string, fallback: T, valid: (v: any) => boolean): T => {
    try {
        const raw = localStorage.getItem(key);
        if (raw == null) return fallback;
        const v = JSON.parse(raw);
        return valid(v) ? v : fallback;
    } catch { return fallback; }
};
const writeLocal = (key: string, v: unknown) => { try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage unavailable */ } };

const useIsDark = () => {
    const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
    useEffect(() => {
        const o = new MutationObserver(() => setDark(document.documentElement.classList.contains('dark')));
        o.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
        return () => o.disconnect();
    }, []);
    return dark;
};

const MapAreaDiscover = lazy(() => import('../../components/new/map/MapAreaDiscover'));
/** "Brussels to Paris" for a selected route. */
const routeName = (r: MapRoute) => `${r.originLabel || r.origin} to ${r.destinationLabel || r.destination}`;

export const MapNew: React.FC<MapNewProps> = ({ onTripClick, onOpenAtlas, onOpenActivities, onOpenStudio, onThemeChange }) => {
    const [appearance, setAppearance] = useState<MapAppearanceSettings>(() => loadMapAppearanceSettings());
    const data = useExpeditionMapData(appearance);
    const isDark = useIsDark();
    const mobile = useIsMobile();
    const mapRef = useRef<RpMapHandle>(null);
    const [mapReady, setMapReady] = useState(false);
    const [pendingCamera, setPendingCamera] = useState<PendingCamera | null>(null);

    const [settings, setSettings] = useState<WorkspaceSettings | null>(null);
    const [mode, setMode] = useState<Mode>(() => {
        try {
            const raw = localStorage.getItem(MODE_KEY);
            return raw ? normalizeMapMode(JSON.parse(raw)) : 'all';
        } catch { return 'all'; }
    });
    const [groupAirports, setGroupAirports] = useState<boolean>(() => readLocal(GROUP_KEY, false, v => typeof v === 'boolean'));
    const [tool, setTool] = useState<Tool>('explore');
    const [selectedRef, setSelectedRef] = useState<SelectedRef | null>(null);
    const [selectionHistory, setSelectionHistory] = useState<SelectedRef[]>([]);
    const [hover, setHover] = useState<RpMapHover | null>(null);
    const [fullscreen, setFullscreen] = useState(false);
    const [placeResults, setPlaceResults] = useState<Place[]>([]);
    const [searchQuery, setSearchQuery] = useState('');
    const [visibleAreaOnly, setVisibleAreaOnly] = useState(false);
    const [recentSearches, setRecentSearches] = useState<RecentMapSearch[]>(() => loadRecentMapSearches(activeSessionUserId()));
    const [tripFocusIds, setTripFocusIds] = useState<string[] | null>(null);
    const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
    const [radarStatus, setRadarStatus] = useState<RainRadarStatus | null>(null);
    const [relaxedFiltersBanner, setRelaxedFiltersBanner] = useState<SavedFiltersSnapshot | null>(null);
    const sessionUserId = activeSessionUserId();
    const [userPresets, setUserPresets] = useState<MapPreset[]>(() => loadUserPresets(activeSessionUserId()));
    const [activePresetId, setActivePresetId] = useState<string | null>(null);
    const [bookmarks, setBookmarks] = useState<CameraBookmark[]>(() => loadCameraBookmarks(activeSessionUserId()));
    const [measurePoints, setMeasurePoints] = useState<LngLat[]>([]);
    const [measureMode, setMeasureMode] = useState<'distance' | 'area'>('distance');
    const [annotationName, setAnnotationName] = useState('');
    const [annotations, setAnnotations] = useState<MapAnnotation[]>(() => loadMapAnnotations(activeSessionUserId()));
    const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
    const [cacheSummary, setCacheSummary] = useState<MapCacheSummary | null>(null);
    const [libraryReport, setLibraryReport] = useState<LocalMapLibraryReport | null>(null);
    const [recapOpen, setRecapOpen] = useState(false);
    const [exportOpen, setExportOpen] = useState(false);
    const [discoveryOpen, setDiscoveryOpen] = useState(false);
    const [areaDiscover, setAreaDiscover] = useState<DiscoverArea | null>(null);
    const [discoveryPlaces, setDiscoveryPlaces] = useState<PlaceCard[]>([]);
    const [selectedDiscoveryPlace, setSelectedDiscoveryPlace] = useState<PlaceCard | null>(null);
    const [savedDiscoveryIds, setSavedDiscoveryIds] = useState<string[]>([]);
    const [mapCenter, setMapCenter] = useState<LngLat>([12, 28]);
    const [viewportBounds, setViewportBounds] = useState<[LngLat, LngLat] | null>(null);
    const [presentation, setPresentation] = useState(false);
    const [cameraTilted, setCameraTilted] = useState(false);
    const [initialCamera] = useState<SavedCameraState | null>(() => {
        if (typeof window === 'undefined') return null;
        const t = readMapLink(window.location.search);
        if (t.route || t.rawRoute || t.routeId || t.tripId || t.flightId || t.airport || t.focus) return null;
        return loadSavedCamera(activeSessionUserId(), mode);
    });

    useEffect(() => { dataService.getWorkspaceSettings().then(setSettings).catch(() => undefined); }, []);
    useEffect(() => {
        const sync = () => setFullscreen(Boolean(document.fullscreenElement));
        document.addEventListener('fullscreenchange', sync);
        return () => document.removeEventListener('fullscreenchange', sync);
    }, []);
    useEffect(() => {
        const onOnline = () => setIsOnline(true);
        const onOffline = () => setIsOnline(false);
        window.addEventListener('online', onOnline);
        window.addEventListener('offline', onOffline);
        return () => {
            window.removeEventListener('online', onOnline);
            window.removeEventListener('offline', onOffline);
        };
    }, []);
    useEffect(() => {
        setAnnotations(loadMapAnnotations(sessionUserId));
    }, [sessionUserId]);
    useEffect(() => {
        if (tool !== 'layers') return;
        setCacheSummary(inspectUserMapCaches(sessionUserId));
        if (!libraryReport) {
            fetchLocalMapLibrary().then(rep => { if (rep) setLibraryReport(rep); }).catch(() => undefined);
        }
    }, [tool, sessionUserId, libraryReport]);

    const updateAppearance = useCallback((patch: Partial<MapAppearanceSettings>) => {
        setAppearance(prev => {
            const next = { ...prev, ...patch };
            saveMapAppearanceSettings(next);
            return next;
        });
    }, []);
    const replaceAppearance = useCallback((next: MapAppearanceSettings) => { setAppearance(next); saveMapAppearanceSettings(next); setActivePresetId(null); }, []);
    const applyPreset = useCallback((preset: MapPreset) => {
        setMode(preset.mode);
        writeLocal(MODE_KEY, preset.mode);
        setGroupAirports(preset.groupAirports);
        writeLocal(GROUP_KEY, preset.groupAirports);
        setAppearance(prev => {
            const next = applyPresetAppearance(prev, preset);
            saveMapAppearanceSettings(next);
            return next;
        });
        if (preset.filters?.statusFilter) data.setStatusFilter(preset.filters.statusFilter);
        if (preset.filters?.filterScope) data.setFilterScope(preset.filters.filterScope);
        setActivePresetId(preset.id);
    }, [data]);
    const handleSavePreset = useCallback((name: string) => {
        const created = createUserPreset(sessionUserId, {
            name,
            mode,
            groupAirports,
            appearance,
            filters: { statusFilter: data.statusFilter, filterScope: data.filterScope },
        });
        if (created) {
            setUserPresets(loadUserPresets(sessionUserId));
            setActivePresetId(created.id);
        }
    }, [sessionUserId, mode, groupAirports, appearance, data.statusFilter, data.filterScope]);
    const changeMode = (m: Mode) => {
        setMode(m);
        writeLocal(MODE_KEY, m);
        setSelectedRef(null);
        setSelectionHistory([]);
        if (m === 'analytics') setAnalyticsOpen(true);
        const saved = loadSavedCamera(sessionUserId, m);
        if (saved) mapRef.current?.setCamera(saved);
    };
    const changeGroup = (v: boolean) => { setGroupAirports(v); writeLocal(GROUP_KEY, v); };

    const handleCameraChange = useCallback((cam: SavedCameraState) => {
        saveCameraState(sessionUserId, mode, cam);
        setCameraTilted(Math.abs(cam.bearing) > 1 || Math.abs(cam.pitch) > 1);
        setMapCenter(cam.center);
        setViewportBounds(mapRef.current?.getBounds() ?? null);
    }, [sessionUserId, mode]);

    const handleSaveBookmark = useCallback((name: string) => {
        const cam = mapRef.current?.getCamera();
        if (!cam) return;
        const created = createCameraBookmark(sessionUserId, name, cam);
        if (created) setBookmarks(loadCameraBookmarks(sessionUserId));
    }, [sessionUserId]);

    const handleApplyBookmark = useCallback((id: string) => {
        const bm = bookmarks.find(b => b.id === id);
        if (!bm) return;
        if (bm.projection && bm.projection !== appearance.projection) {
            updateAppearance({ projection: bm.projection });
        }
        mapRef.current?.setCamera(bm);
    }, [bookmarks, appearance.projection, updateAppearance]);

    const handleDeleteBookmark = useCallback((id: string) => {
        setBookmarks(deleteCameraBookmark(sessionUserId, id));
    }, [sessionUserId]);

    const handleClearMapCaches = useCallback(() => {
        clearUserMapCaches(sessionUserId);
        setCacheSummary(inspectUserMapCaches(sessionUserId));
    }, [sessionUserId]);

    const handleSaveAnnotation = useCallback(() => {
        const minPts = measureMode === 'area' ? 3 : 1;
        if (measurePoints.length < minPts) return;
        const kind = measureMode === 'area' ? 'polygon' : measurePoints.length >= 2 ? 'line' : 'point';
        const fallbackLabel = kind === 'polygon' ? 'Measured area' : kind === 'line' ? 'Measured path' : 'Pinned note';
        const created = createMapAnnotation(sessionUserId, {
            name: annotationName.trim() || fallbackLabel,
            kind,
            coordinates: measurePoints,
        });
        if (created) {
            setAnnotations(loadMapAnnotations(sessionUserId));
            setAnnotationName('');
            setMeasurePoints([]);
        }
    }, [measureMode, measurePoints, sessionUserId, annotationName]);

    const handleFocusAnnotation = useCallback((ann: MapAnnotation) => {
        if (ann.coordinates.length === 1) {
            mapRef.current?.flyTo(ann.coordinates[0][0], ann.coordinates[0][1], 9);
        } else if (ann.coordinates.length >= 2) {
            const box = computeShortestBounds(ann.coordinates);
            if (box) mapRef.current?.fitBounds(box, { maxZoom: 12 });
        }
        setTool('explore');
    }, []);

    const handleDeleteAnnotation = useCallback((id: string) => {
        setAnnotations(deleteMapAnnotation(sessionUserId, id));
    }, [sessionUserId]);

    const measureStats = useMemo(() => measurePolylineKm(measurePoints), [measurePoints]);
    const measureAreaKm2 = useMemo(
        () => (measureMode === 'area' ? computePolygonAreaKm2(measurePoints) : 0),
        [measureMode, measurePoints]
    );

    const tlBounds = useMemo(
        () => timelineBounds(data.filteredTrips, data.visitedItems),
        [data.filteredTrips, data.visitedItems]
    );
    const [timelineConfig, setTimelineConfig] = useState<TimelineConfig>({
        enabled: false,
        mode: 'cumulative',
        cutoffDate: '',
        startDate: '',
        compareYear: null,
        includeUndatedManual: false,
    });
    const deferredTimelineConfig = useDeferredValue(timelineConfig);
    const temporalSnapshot = useMemo(
        () => deferredTimelineConfig.enabled
            ? buildTemporalSnapshot(data.filteredTrips, data.visitedItems, {
                ...deferredTimelineConfig,
                cutoffDate: deferredTimelineConfig.cutoffDate || tlBounds.maxDate,
                startDate: deferredTimelineConfig.startDate || tlBounds.minDate,
            })
            : null,
        [deferredTimelineConfig, data.filteredTrips, data.visitedItems, tlBounds.maxDate, tlBounds.minDate]
    );
    const activeTrips = temporalSnapshot?.filteredTrips ?? data.filteredTrips;
    const activeVisitedCountryCodes = temporalSnapshot?.visitedCountryCodes ?? data.visitedCountryCodes;
    const activeCountryStatusMap = temporalSnapshot?.countryStatusMap ?? data.countryStatusMap;

    const [analyticsOpen, setAnalyticsOpen] = useState(mode === 'analytics');
    const [analyticsLayer, setAnalyticsLayer] = useState<AnalyticsLayerId>('country_choropleth');
    const [choroplethMetric, setChoroplethMetric] = useState<ChoroplethMetric>('trips');
    const [ringOriginId, setRingOriginId] = useState<string | null>(null);
    const [compareA, setCompareA] = useState<string>(() => activeSessionUserId());
    const [compareB, setCompareB] = useState<string>('');
    const [continentsMap, setContinentsMap] = useState<Map<string, string> | null>(null);
    const [rawActivities, setRawActivities] = useState<SportActivityMapItem[]>([]);

    useEffect(() => {
        if (!appearance.showActivitiesOverlay) return;
        let alive = true;
        const loadActs = () => {
            void dataService.getActivities({ map: true })
                .then(list => { if (alive) setRawActivities((list || []) as SportActivityMapItem[]); })
                .catch(() => undefined);
        };
        loadActs();
        const onUpdate = (e: Event) => {
            if (affectsCollections(e, ['activities'])) loadActs();
        };
        window.addEventListener('wandergrid_db_updated', onUpdate);
        return () => {
            alive = false;
            window.removeEventListener('wandergrid_db_updated', onUpdate);
        };
    }, [appearance.showActivitiesOverlay]);

    const visibleActivities = useMemo(
        () => appearance.showActivitiesOverlay
            ? filterActivitiesForMap(rawActivities, {
                sports: appearance.activitySports,
                year: data.yearFilter,
                dateFrom: data.dateFrom,
                dateTo: data.dateTo,
                cutoffDate: temporalSnapshot ? (timelineConfig.cutoffDate || tlBounds.maxDate) : undefined,
                startDate: temporalSnapshot && timelineConfig.mode === 'period' ? (timelineConfig.startDate || tlBounds.minDate) : undefined,
            })
            : [],
        [
            appearance.showActivitiesOverlay, appearance.activitySports, rawActivities,
            data.yearFilter, data.dateFrom, data.dateTo, temporalSnapshot,
            timelineConfig.cutoffDate, timelineConfig.mode, timelineConfig.startDate, tlBounds.maxDate, tlBounds.minDate,
        ]
    );

    useEffect(() => {
        if (mode !== 'analytics') return;
        if (!continentsMap) {
            void loadContinents().then(setContinentsMap);
        }
        if (!compareB && data.users.length > 1) {
            const other = data.users.find(u => u.id !== compareA);
            if (other) setCompareB(other.id);
        }
    }, [mode, continentsMap, data.users, compareA, compareB]);

    const landSeaModes = useMemo(() => normalizeLandSeaModes(appearance.landSeaModes), [appearance.landSeaModes]);
    const model = useMemo(
        () => buildMapModel(activeTrips, {
            mode,
            groupAirports,
            scratchRoutes: appearance.scratchRoutes,
            landSeaModes,
            preferRecordedTracks: appearance.preferRecordedTracks !== false,
        }),
        [activeTrips, mode, groupAirports, appearance.scratchRoutes, landSeaModes, appearance.preferRecordedTracks]
    );

    const analyticsOverlay = useMemo(() => {
        if (mode !== 'analytics') return null;
        const allPlaces = [...model.airports, ...model.places];
        const ringOriginPlace = ringOriginId ? allPlaces.find(p => p.id === ringOriginId) ?? null : null;
        return buildAnalyticsOverlay(analyticsLayer, {
            trips: activeTrips,
            visitedPlaces: data.visitedPlaces,
            model,
            users: data.users,
            choroplethMetric,
            ringOriginPlace,
            compareA,
            compareB,
        });
    }, [mode, analyticsLayer, activeTrips, data.visitedPlaces, model, data.users, choroplethMetric, ringOriginId, compareA, compareB]);

    // Derive live MapSelection from stable IDs so selection never holds stale objects across filter/data updates (MAP-03).
    const selection: MapSelection | null = useMemo(() => {
        if (!selectedRef) return null;
        if (selectedRef.kind === 'route') {
            const route = model.routes.find(r => r.id === selectedRef.id);
            return route ? { kind: 'route', route } : null;
        }
        if (selectedRef.kind === 'place') {
            const list = selectedRef.placeKind === 'airport' ? model.airports : model.places;
            const place = list.find(p => p.id === selectedRef.id)
                ?? [...model.airports, ...model.places].find(p => p.memberIds?.includes(selectedRef.id));
            return place ? { kind: 'place', place } : null;
        }
        if (selectedRef.kind === 'pin') {
            const pin = data.visitedPlaces.find(vp => vp.id === selectedRef.id);
            return pin ? { kind: 'pin', pin } : null;
        }
        if (selectedRef.kind === 'activity') {
            const activity = visibleActivities.find(a => a.id === selectedRef.id);
            return activity ? { kind: 'activity', activity } : null;
        }
        return { kind: 'country', code: selectedRef.code, name: selectedRef.name };
    }, [selectedRef, model, data.visitedPlaces, visibleActivities]);

    useEffect(() => {
        if (selectedRef && !selection && !data.loading) {
            setSelectedRef(null);
        }
    }, [selectedRef, selection, data.loading]);

    const [replaySettings, changeReplaySettings] = useReplaySettings();
    const availableReplayYrs = useMemo(() => availableReplayYears(model.routes), [model.routes]);
    const activeReplayYear = replaySettings.mode === 'year'
        ? (replaySettings.year && availableReplayYrs.includes(replaySettings.year) ? replaySettings.year : (availableReplayYrs[0] ?? null))
        : null;
    const tripNameMap = useMemo(() => Object.fromEntries(data.trips.map(t => [t.id, t.name])), [data.trips]);
    const steps = useMemo(
        () => replaySteps(model.routes, replaySettings.mode, { year: activeReplayYear, tripNames: tripNameMap }),
        [model.routes, replaySettings.mode, activeReplayYear, tripNameMap]
    );
    const replayDiag = useMemo(() => replayDiagnostics(model), [model]);
    const [replayOpen, setReplayOpen] = useState(false);
    const richReplay = replaySettings.fly || replaySettings.captions;
    const replay = useMapReplay(steps.length, replayOpen && steps.length > 0, richReplay);
    const revealed = useMemo(() => (replayOpen && steps.length > 0 ? revealRoutes(model, steps, replay.index, replaySettings.mode) : null), [replayOpen, steps, model, replay.index, replaySettings.mode]);
    const canvasModel = revealed?.model ?? model;
    const countryIndex = useCountryIndex(recapOpen || (replayOpen && (replaySettings.countries || replaySettings.captions || replaySettings.stats)));
    const countryOf = useMemo(() => (countryIndex ? (lng: number, lat: number) => countryIndex.find(lng, lat) : undefined), [countryIndex]);
    const replayView = useMemo(() => {
        if (!revealed || replay.index < 1) return null;
        const facts = replayFacts(revealed.model, countryOf);
        const before = replayFacts(revealRoutes(model, steps, replay.index - 1, replaySettings.mode).model, countryOf);
        const labels = new Map([...model.airports, ...model.places].map(p => [p.id, placeLabel(p.label)] as const));
        const news = stepNews(steps[replay.index - 1], before, facts, revealed.model.routes, id => labels.get(id) ?? id);
        return { facts, news };
    }, [revealed, replay.index, model, steps, countryOf, replaySettings.mode]);
    const stepMs = (richReplay ? richStepInterval : stepInterval)(steps.length, replay.speed);

    // Camera tracking during replay
    const wasOpen = useRef(false);
    useEffect(() => {
        if (!replayOpen) { if (wasOpen.current) mapRef.current?.fitAll(); wasOpen.current = false; return; }
        wasOpen.current = true;
        if (replaySettings.camera === 'world' || replay.index < 1) return;
        const fresh = (revealed?.model.routes ?? []).filter(r => steps[replay.index - 1]?.routeIds.includes(r.id));
        if (!fresh.length) return;
        const duration = Math.max(500, Math.min(1400, stepMs * 0.9));
        if (replaySettings.camera === 'close') mapRef.current?.flyTo(fresh[0].to[0], fresh[0].to[1], fresh[0].distanceKm > 3000 ? 3.2 : 5.5, duration);
        else {
            const box = boundsOf(fresh.flatMap(r => collectRoutePoints(r)));
            if (box) mapRef.current?.fitBounds(box, { maxZoom: 5.5, duration });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [replayOpen, replay.index, replaySettings.camera]);
    useEffect(() => { if (replayOpen && steps.length === 0 && replaySettings.mode !== 'year') setReplayOpen(false); }, [replayOpen, steps.length, replaySettings.mode]);

    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            const target = e.target as HTMLElement | null;
            const inEditable = target && (
                target.tagName === 'INPUT' ||
                target.tagName === 'TEXTAREA' ||
                target.tagName === 'SELECT' ||
                target.isContentEditable
            );
            if (e.key === 'Escape') {
                if (presentation) { setPresentation(false); return; }
                if (tool === 'measure') { setTool('explore'); setMeasurePoints([]); return; }
                if (replayOpen) { setReplayOpen(false); return; }
                if (timelineConfig.enabled) { setTimelineConfig(c => ({ ...c, enabled: false })); return; }
                if (recapOpen || exportOpen || discoveryOpen) {
                    setRecapOpen(false);
                    setExportOpen(false);
                    setDiscoveryOpen(false);
                }
            }
            if (!inEditable && (e.key === 'p' || e.key === 'P') && !e.metaKey && !e.ctrlKey && !e.altKey) {
                setPresentation(p => !p);
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [presentation, tool, replayOpen, timelineConfig.enabled, recapOpen, exportOpen, discoveryOpen]);

    const openAipAvailable = Boolean(settings?.openAipApiKey || settings?.configuredKeys?.openAipApiKey);
    const metrics = data.expeditionTypeMetrics;

    /* -------------------------------------------------- panels & selection */

    const openTool = (t: Tool) => { setTool(t); if (t !== 'explore') { setSelectedRef(null); setSelectionHistory([]); setRecapOpen(false); setExportOpen(false); setDiscoveryOpen(false); } };
    const toSelectedRef = (s: MapSelection): SelectedRef => {
        if (s.kind === 'route') return { kind: 'route', id: s.route.id };
        if (s.kind === 'place') return { kind: 'place', id: s.place.id, placeKind: s.place.kind };
        if (s.kind === 'pin') return { kind: 'pin', id: s.pin.id };
        if (s.kind === 'activity') return { kind: 'activity', id: s.activity.id };
        return { kind: 'country', code: s.code, name: s.name };
    };
    const sameRef = (a: SelectedRef, b: SelectedRef) =>
        a.kind === b.kind &&
        ((a.kind === 'country' && b.kind === 'country' && a.code === b.code) ||
            (a.kind !== 'country' && b.kind !== 'country' && a.id === b.id));

    const select = useCallback((s: MapSelection | null) => {
        setTripFocusIds(null);
        if (!s) {
            setSelectedRef(null);
            setSelectionHistory([]);
        } else {
            const nextRef = toSelectedRef(s);
            setSelectedRef(prev => {
                if (prev && !sameRef(prev, nextRef)) {
                    setSelectionHistory(h => [...h.slice(-19), prev]);
                }
                return nextRef;
            });
        }
        if (s && tool !== 'explore') setTool('explore');
        if (s) {
            setRecapOpen(false);
            setExportOpen(false);
            setDiscoveryOpen(false);
        }

        try {
            const next = s?.kind === 'route'
                ? mapLink({ route: [s.route.origin, s.route.destination], mode: s.route.mode })
                : MAP_PATH;
            if (window.location.pathname === MAP_PATH && `${window.location.pathname}${window.location.search}` !== next) {
                window.history.replaceState({}, '', next);
            }
        } catch { /* history unavailable */ }
    }, [tool]);

    const goBackDetail = useCallback(() => {
        setSelectionHistory(prev => {
            if (prev.length === 0) return prev;
            const next = prev[prev.length - 1];
            setSelectedRef(next);
            return prev.slice(0, -1);
        });
    }, []);

    const copyShareLink = useCallback((path: string) => {
        const full = typeof window !== 'undefined' ? `${window.location.origin}${path}` : path;
        if (navigator.clipboard?.writeText) {
            navigator.clipboard.writeText(full)
                .then(() => setFallbackNotice('Map link copied.'))
                .catch(() => setFallbackNotice('Copy failed — copy the address bar URL.'));
        } else {
            setFallbackNotice('Clipboard unavailable — copy the address bar URL.');
        }
    }, []);

    const highlightRouteIds = useMemo(() => {
        if (selection?.kind === 'route') return [selection.route.id];
        if (selection?.kind === 'place') {
            return model.routes.filter(r => placeMatchesRoute(selection.place, r)).map(r => r.id);
        }
        return tripFocusIds;
    }, [selection, model.routes, tripFocusIds]);

    // Execute queued deep-link camera movement once the map canvas reports ready (no arbitrary 400ms timeout).
    useEffect(() => {
        if (!mapReady || !pendingCamera || !mapRef.current) return;
        if (pendingCamera.type === 'flyTo') {
            mapRef.current.flyTo(pendingCamera.lng, pendingCamera.lat, pendingCamera.zoom ?? 6);
        } else {
            mapRef.current.fitBounds(pendingCamera.bounds);
        }
        setPendingCamera(null);
    }, [mapReady, pendingCamera]);

    // Deep-link resolution against unfiltered authorized records, plus browser history (popstate) support (MAP-03).
    const [linkSearch, setLinkSearch] = useState(() => window.location.search);
    const handledSearchRef = useRef<string | null>(null);

    useEffect(() => {
        const onPopState = () => {
            handledSearchRef.current = null;
            setSelectedRef(null);
            setTripFocusIds(null);
            setFallbackNotice(null);
            setLinkSearch(window.location.search);
        };
        window.addEventListener('popstate', onPopState);
        return () => window.removeEventListener('popstate', onPopState);
    }, []);

    const hasTargetQuery = useMemo(() => {
        const t = readMapLink(linkSearch);
        return Boolean(t.route || t.rawRoute || t.routeId || t.tripId || t.flightId || t.airport || t.focus || t.malformedFocus);
    }, [linkSearch]);

    const unfilteredAllModel = useMemo(
        () => (hasTargetQuery ? buildMapModel(data.trips, { mode: 'all', groupAirports }) : null),
        [hasTargetQuery, data.trips, groupAirports]
    );

    const snapshotFilters = useCallback((): SavedFiltersSnapshot => ({
        statusFilter: data.statusFilter,
        yearFilter: data.yearFilter,
        countryFilter: data.countryFilter,
        depFilter: data.depFilter,
        arrFilter: data.arrFilter,
        dateFrom: data.dateFrom,
        dateTo: data.dateTo,
        filterScope: data.filterScope,
        modeFilter: data.modeFilter,
        seasonFilter: data.seasonFilter,
        providerFilter: data.providerFilter,
        cabinFilter: data.cabinFilter,
        classificationFilter: data.classificationFilter,
        memberFilter: data.memberFilter,
        memberMatch: data.memberMatch,
        minDistanceKm: data.minDistanceKm,
        maxDistanceKm: data.maxDistanceKm,
        provenanceFilter: data.provenanceFilter,
    }), [
        data.statusFilter, data.yearFilter, data.countryFilter, data.depFilter, data.arrFilter,
        data.dateFrom, data.dateTo, data.filterScope, data.modeFilter, data.seasonFilter,
        data.providerFilter, data.cabinFilter, data.classificationFilter, data.memberFilter,
        data.memberMatch, data.minDistanceKm, data.maxDistanceKm, data.provenanceFilter,
    ]);

    useEffect(() => {
        if (handledSearchRef.current === linkSearch) return;
        const target = readMapLink(linkSearch);

        if (target.malformedFocus && !target.route && !target.tripId && !target.routeId && !target.flightId && !target.airport) {
            handledSearchRef.current = linkSearch;
            setFallbackNotice('That map coordinate link is invalid.');
            return;
        }
        if (!target.route && !target.rawRoute && !target.routeId && !target.tripId && !target.flightId && !target.airport && !target.focus) {
            handledSearchRef.current = linkSearch;
            if (target.mode) changeMode(target.mode === 'flight' ? 'flights' : 'land_sea');
            return;
        }
        if (target.focus) {
            handledSearchRef.current = linkSearch;
            setPendingCamera({ type: 'flyTo', lng: target.focus.lng, lat: target.focus.lat, zoom: target.focus.zoom });
            return;
        }
        if (data.loading) return;

        // A linked route or trip may belong to a mode outside the current view: switch to 'all'.
        if (mode !== 'all') {
            changeMode('all');
            return;
        }

        const resolution = resolveMapLinkTarget(target, model.routes, unfilteredAllModel?.routes ?? []);

        if (resolution.status === 'hidden_by_filters') {
            // Temporarily relax filters so an upcoming or off-year linked item can be shown with a restore banner.
            if (timelineConfig.enabled) setTimelineConfig(c => ({ ...c, enabled: false }));
            if (replayOpen) setReplayOpen(false);
            setRelaxedFiltersBanner(previous => previous ?? snapshotFilters());
            data.handleClearFilters();
            return;
        }

        handledSearchRef.current = linkSearch;

        if (resolution.status === 'visible' && resolution.route) {
            setSelectedRef({ kind: 'route', id: resolution.route.id });
            const box = computeShortestBounds(collectRoutePoints(resolution.route));
            if (box) setPendingCamera({ type: 'fitBounds', bounds: box });
            return;
        }

        if (resolution.status === 'visible' && resolution.tripRouteIds?.length) {
            const routes = model.routes.filter(r => resolution.tripRouteIds!.includes(r.id));
            setTripFocusIds(resolution.tripRouteIds);
            const box = computeShortestBounds(routes.flatMap(r => collectRoutePoints(r)));
            if (box) setPendingCamera({ type: 'fitBounds', bounds: box });
            return;
        }

        setFallbackNotice("That link wasn't found on your map.");
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [linkSearch, data.loading, data.trips, model.routes, unfilteredAllModel, mode, timelineConfig.enabled, replayOpen]);

    const restoreRelaxedFilters = () => {
        if (!relaxedFiltersBanner) return;
        data.setStatusFilter(relaxedFiltersBanner.statusFilter);
        data.setYearFilter(relaxedFiltersBanner.yearFilter);
        data.setCountryFilter(relaxedFiltersBanner.countryFilter);
        data.setDepFilter(relaxedFiltersBanner.depFilter);
        data.setArrFilter(relaxedFiltersBanner.arrFilter);
        data.setDateFrom(relaxedFiltersBanner.dateFrom);
        data.setDateTo(relaxedFiltersBanner.dateTo);
        data.setFilterScope(relaxedFiltersBanner.filterScope ?? 'matching_legs');
        data.setModeFilter(relaxedFiltersBanner.modeFilter ?? []);
        data.setSeasonFilter(relaxedFiltersBanner.seasonFilter ?? []);
        data.setProviderFilter(relaxedFiltersBanner.providerFilter ?? []);
        data.setCabinFilter(relaxedFiltersBanner.cabinFilter ?? []);
        data.setClassificationFilter(relaxedFiltersBanner.classificationFilter ?? []);
        data.setMemberFilter(relaxedFiltersBanner.memberFilter ?? []);
        data.setMemberMatch(relaxedFiltersBanner.memberMatch ?? 'any');
        data.setMinDistanceKm(relaxedFiltersBanner.minDistanceKm ?? null);
        data.setMaxDistanceKm(relaxedFiltersBanner.maxDistanceKm ?? null);
        data.setProvenanceFilter(relaxedFiltersBanner.provenanceFilter ?? []);
        setRelaxedFiltersBanner(null);
    };

    useEffect(() => {
        if (!fallbackNotice) return;
        const id = window.setTimeout(() => setFallbackNotice(null), 6000);
        return () => window.clearTimeout(id);
    }, [fallbackNotice]);

    const noticeInsideSheet = mobile && selection?.kind === 'route';
    const relaxedFilterNotice = relaxedFiltersBanner ? (
        <div className="pointer-events-auto flex flex-wrap items-center gap-2 rounded-rp-card bg-rp-surface px-4 py-1.5 text-xs font-medium text-rp-ink rp-shadow-raised" role="status">
            <span>Filters adjusted to show linked item</span>
            <button
                type="button"
                onClick={restoreRelaxedFilters}
                className="min-h-11 rounded-full bg-rp-ink px-4 text-xs font-medium text-rp-on-ink"
            >
                Restore
            </button>
            <button
                type="button"
                aria-label="Dismiss filter notice"
                onClick={() => setRelaxedFiltersBanner(null)}
                className="inline-flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset"
            >
                <X size={14} aria-hidden />
            </button>
        </div>
    ) : null;

    const sheetOpen = tool === 'layers' || tool === 'filter' || selection !== null || (mode === 'analytics' && analyticsOpen) || recapOpen || exportOpen || discoveryOpen;
    const padding = useMemo(() => mobile
        ? { top: replayOpen ? HEADER + (replaySettings.captions ? 230 : 24) : HEADER + 24, right: 24, bottom: replayOpen ? 250 : 170, left: 24 }
        : { top: replayOpen && replaySettings.captions ? HEADER + 190 : HEADER + 72, right: sheetOpen ? 460 : 40, bottom: replayOpen ? 190 : 104, left: 104 },
    [mobile, sheetOpen, replayOpen, replaySettings.captions]);

    const toggleFullscreen = () => {
        if (document.fullscreenElement) {
            Promise.resolve(document.exitFullscreen()).catch(() => setFallbackNotice('Could not exit full screen.'));
        } else if (document.documentElement.requestFullscreen) {
            Promise.resolve(document.documentElement.requestFullscreen()).catch(() => setFallbackNotice('Full screen was blocked by your browser.'));
        } else {
            setFallbackNotice('Full screen is not supported in this browser.');
        }
    };

    const tools: DockTool[] = useMemo(() => {
        const panels: DockTool[] = [
            { id: 'explore', label: 'Explore', icon: NavigationArrow as any, shortcut: 'E' },
            { id: 'search', label: 'Search', icon: MagnifyingGlass as any, shortcut: 'S' },
            { id: 'layers', label: 'Map settings', icon: Settings04 as any, shortcut: 'L' },
            { id: 'filter', label: data.activeFilterCount ? `Filter (${data.activeFilterCount})` : 'Filter', icon: Funnel as any, shortcut: 'F' },
            { id: 'measure', label: 'Measure distance', icon: Path as any, shortcut: 'M' },
        ];
        const replayTool: DockTool[] = steps.length > 0
            ? [{ id: 'replay', label: replayOpen ? 'Close replay' : 'Replay your travels', icon: ClockCounterClockwise as any, action: () => { setReplayOpen(o => !o); setTimelineConfig(c => ({ ...c, enabled: false })); setSelectedRef(null); }, dividerBefore: true }]
            : [];
        const timelineTool: DockTool = {
            id: 'timeline',
            label: timelineConfig.enabled ? 'Close timeline' : 'Historical timeline',
            icon: Calendar as any,
            shortcut: 'T',
            action: () => {
                setReplayOpen(false);
                setTimelineConfig(c => ({
                    ...c,
                    enabled: !c.enabled,
                    cutoffDate: c.cutoffDate || tlBounds.maxDate,
                    startDate: c.startDate || tlBounds.minDate,
                }));
            },
            dividerBefore: replayTool.length === 0,
        };
        const fit: DockTool = { id: 'fit', label: 'Fit all', icon: CornersOut as any, action: () => mapRef.current?.fitAll(), dividerBefore: true };
        const compass: DockTool = {
            id: 'reset-north',
            label: cameraTilted ? 'Reset north & tilt' : 'Reset north',
            icon: Compass as any,
            action: () => mapRef.current?.resetNorth(),
        };
        const present: DockTool = {
            id: 'presentation',
            label: presentation ? 'Exit presentation' : 'Presentation mode',
            icon: (presentation ? EyeSlash : Eye) as any,
            shortcut: 'P',
            action: () => setPresentation(p => !p),
        };
        const discoveryTool: DockTool = {
            id: 'discover',
            label: 'Discover nearby places',
            icon: Sparkle as any,
            action: () => { setTool('explore'); setSelectedRef(null); setRecapOpen(false); setExportOpen(false); setDiscoveryOpen(o => !o); },
        };
        const recapTool: DockTool = {
            id: 'recap',
            label: 'Travel story & recap',
            icon: BookOpen as any,
            action: () => { setTool('explore'); setSelectedRef(null); setDiscoveryOpen(false); setExportOpen(false); setRecapOpen(o => !o); },
        };
        const exportTool: DockTool = {
            id: 'export',
            label: 'Export & share map',
            icon: Export as any,
            action: () => { setTool('explore'); setSelectedRef(null); setDiscoveryOpen(false); setRecapOpen(false); setExportOpen(o => !o); },
        };
        if (mobile) return [...panels, ...replayTool, timelineTool, discoveryTool, recapTool, exportTool, fit, compass];
        return [
            ...panels,
            ...replayTool,
            timelineTool,
            discoveryTool,
            recapTool,
            exportTool,
            fit,
            { id: 'zoom-in', label: 'Zoom in', icon: Plus as any, action: () => mapRef.current?.zoomIn() },
            { id: 'zoom-out', label: 'Zoom out', icon: Minus as any, action: () => mapRef.current?.zoomOut() },
            {
                id: 'projection',
                label: appearance.projection === 'globe' ? 'Flat map' : 'Globe',
                icon: (appearance.projection === 'globe' ? MapTrifold : GlobeHemisphereWest) as any,
                action: () => updateAppearance({ projection: appearance.projection === 'globe' ? 'flat' : 'globe' }),
            },
            present,
            { id: 'fullscreen', label: fullscreen ? 'Exit full screen' : 'Full screen', icon: (fullscreen ? ArrowShrink : ArrowExpand) as any, action: toggleFullscreen },
        ];
    }, [mobile, appearance.projection, fullscreen, data.activeFilterCount, updateAppearance, replayOpen, steps.length, cameraTilted, presentation, timelineConfig.enabled, tlBounds.maxDate, tlBounds.minDate]);

    /* -------------------------------------------------- search */

    const searchSeq = useRef(0);
    const searchTimerRef = useRef<number | null>(null);
    useEffect(() => () => {
        if (searchTimerRef.current !== null) window.clearTimeout(searchTimerRef.current);
    }, []);

    const onQuery = useCallback((q: string) => {
        setSearchQuery(q);
        const seq = ++searchSeq.current;
        if (searchTimerRef.current !== null) {
            window.clearTimeout(searchTimerRef.current);
            searchTimerRef.current = null;
        }
        if (q.trim().length < 2) { setPlaceResults([]); return; }
        searchTimerRef.current = window.setTimeout(() => {
            void searchPlaces(q, { limit: 6, onUpdate: places => { if (seq === searchSeq.current) setPlaceResults(places.slice(0, 6)); } })
                .then(places => { if (seq === searchSeq.current) setPlaceResults(places.slice(0, 6)); })
                .catch(() => undefined);
        }, 220);
    }, []);

    const searchModel = useMemo(
        () => buildMapModel(data.trips, { mode: 'all', groupAirports, scratchRoutes: appearance.scratchRoutes, landSeaModes }),
        [data.trips, groupAirports, appearance.scratchRoutes, landSeaModes]
    );

    const unifiedEntries = useMemo(
        () => buildUnifiedSearchEntries({
            trips: data.trips,
            model: searchModel,
            visitedPlaces: data.visitedPlaces,
            visitedCountryCodes: data.visitedCountryCodes,
            countryStatusMap: data.countryStatusMap,
            countryOptions: data.uniqueCountries,
        }),
        [data.trips, searchModel, data.visitedPlaces, data.visitedCountryCodes, data.countryStatusMap, data.uniqueCountries]
    );

    const visibleBounds = useMemo(
        () => (visibleAreaOnly && tool === 'search' ? mapRef.current?.getBounds() ?? null : null),
        [visibleAreaOnly, tool, searchQuery]
    );

    const rankedEntries = useMemo(
        () => rankLocalSearch(unifiedEntries, searchQuery, { visibleBounds, limit: 40 }),
        [unifiedEntries, searchQuery, visibleBounds]
    );

    const iconForSearchEntry = (entry: MapSearchEntry) => {
        if (entry.kind === 'trip') return <Suitcase size={16} />;
        if (entry.kind === 'journey') return <Path size={16} />;
        if (entry.kind === 'airport') return <Airplane size={16} />;
        if (entry.kind === 'country') return <Globe size={16} />;
        return <MapPin size={16} />;
    };

    const searchItems: CommandItem[] = useMemo(() => {
        const local = rankedEntries.map(e => ({
            id: e.id,
            label: e.label,
            group: e.group,
            icon: iconForSearchEntry(e),
            keywords: e.keywords,
        }));
        const found = placeResults.map(p => ({
            id: `geo:${p.id}`,
            label: p.label || p.name,
            group: 'Places',
            icon: <MapPin size={16} />,
            keywords: [p.name, p.subtitle, p.country, p.iata || ''].filter(Boolean),
        }));
        return [...local, ...found];
    }, [rankedEntries, placeResults]);

    const onSearchSelectById = (itemId: string, label: string, group?: string) => {
        setRecentSearches(pushRecentMapSearch(sessionUserId, { id: itemId, label, group: group || 'Recent' }));
        const [kind, ...rest] = itemId.split(':');
        const entry = unifiedEntries.find(e => e.id === itemId);

        if (kind === 'trip') {
            const tripId = rest.join(':');
            const isVisible = data.filteredTrips.some(t => t.id === tripId);
            if (!isVisible && data.activeFilterCount > 0) {
                setRelaxedFiltersBanner(snapshotFilters());
                data.handleClearFilters();
            }
            if (mode === 'scratch') changeMode('all');
            const trip = data.trips.find(t => t.id === tripId);
            const routeIds = searchModel.routes.filter(r => r.legs.some(l => l.tripId === tripId)).map(r => r.id);
            if (routeIds.length) setTripFocusIds(routeIds);
            const pts = entry?.coords?.length ? entry.coords : (trip?.transports || []).flatMap(tr => {
                const o = toLngLat({ lat: tr.originLat, lng: tr.originLng });
                const d = toLngLat({ lat: tr.destLat, lng: tr.destLng });
                const wps = (tr.waypoints || []).map(w => toLngLat(w?.coordinates ?? w)).filter((p): p is [number, number] => Boolean(p));
                return [...(o ? [o] : []), ...(d ? [d] : []), ...wps];
            });
            const box = entry?.bounds ?? computeShortestBounds(pts);
            if (box) mapRef.current?.fitBounds(box);
            else if (pts[0]) mapRef.current?.flyTo(pts[0][0], pts[0][1], 6);
        } else if (kind === 'journey') {
            const routeId = rest.join(':');
            const visibleRoute = model.routes.find(r => r.id === routeId);
            const route = visibleRoute ?? searchModel.routes.find(r => r.id === routeId);
            if (route) {
                if (!visibleRoute) {
                    if (mode !== 'all') changeMode('all');
                    if (data.activeFilterCount > 0) {
                        setRelaxedFiltersBanner(snapshotFilters());
                        data.handleClearFilters();
                    }
                }
                const box = computeShortestBounds(collectRoutePoints(route));
                if (box) mapRef.current?.fitBounds(box);
                setSelectedRef({ kind: 'route', id: route.id });
            }
        } else if (kind === 'airport' || kind === 'place') {
            const id = rest.join(':');
            const visiblePlace = [...model.airports, ...model.places].find(p => p.id === id);
            const place = visiblePlace ?? [...searchModel.airports, ...searchModel.places].find(p => p.id === id);
            if (place) {
                if (!visiblePlace && mode !== 'all') changeMode('all');
                mapRef.current?.flyTo(place.coords[0], place.coords[1], 7);
                setSelectedRef({ kind: 'place', id: place.id, placeKind: place.kind });
            }
        } else if (kind === 'pin') {
            const pinId = rest.join(':');
            const pin = data.visitedPlaces.find(vp => vp.id === pinId);
            if (pin) {
                if (mode !== 'scratch') changeMode('scratch');
                mapRef.current?.flyTo(pin.lng, pin.lat, 7);
                setSelectedRef({ kind: 'pin', id: pin.id });
            }
        } else if (kind === 'country') {
            const code = rest.join(':');
            const name = entry?.countryName || label;
            setSelectedRef({ kind: 'country', code, name });
            if (entry?.bounds) mapRef.current?.fitBounds(entry.bounds);
            else if (entry?.coords?.[0]) mapRef.current?.flyTo(entry.coords[0][0], entry.coords[0][1], 4);
        } else if (kind === 'geo') {
            const place = placeResults.find(p => p.id === rest.join(':'));
            if (place) mapRef.current?.flyTo(place.lng, place.lat, place.kind === 'country' ? 4 : 8);
        }
        setTool('explore');
    };

    const onSearchSelect = (item: CommandItem) => onSearchSelectById(item.id, item.label, item.group);

    /* -------------------------------------------------- mode tabs */

    const modeItems = ([
        { id: 'all', title: MODE_CONFIG.all.shortLabel, icon: Globe, badge: metrics.all.count, iconClassName: MODE_CONFIG.all.iconClassName },
        { id: 'flights', title: MODE_CONFIG.flights.shortLabel, icon: Airplane, badge: metrics.flights.count, iconClassName: MODE_CONFIG.flights.iconClassName },
        { id: 'land_sea', title: MODE_CONFIG.land_sea.shortLabel, icon: MountainSnow, badge: metrics.land_sea.count, iconClassName: MODE_CONFIG.land_sea.iconClassName },
        { id: 'scratch', title: MODE_CONFIG.scratch.shortLabel, icon: Maping, badge: metrics.scratch.count, iconClassName: MODE_CONFIG.scratch.iconClassName },
        { id: 'analytics', title: MODE_CONFIG.analytics.shortLabel, icon: ChartBar, iconClassName: MODE_CONFIG.analytics.iconClassName },
    ] as const).map(item => ({ ...item, hideTitle: false }));

    const onUpdateCountryStatus = (code: string, name: string, status: CountryResidenceStatus[] | 'none') => {
        void data.handleUpdateCountryStatus(code, name, status);
    };

    const showEmpty = !data.loading && !data.enriching && !data.error && mode !== 'scratch' && model.legs.length === 0;
    const sheetTop = mobile ? 0 : HEADER + 8;

    return (
        <div className="absolute inset-0">
            <RpMapCanvas
                ref={mapRef}
                className="absolute inset-0"
                model={canvasModel}
                mode={mode}
                appearance={appearance}
                isDark={isDark}
                visitedCountryCodes={revealed ? [] : activeVisitedCountryCodes}
                countryStatusMap={activeCountryStatusMap}
                visitedPlaces={data.visitedPlaces}
                openAipAvailable={openAipAvailable}
                defaultBasemapLight={settings?.defaultBasemapLight}
                defaultBasemapDark={settings?.defaultBasemapDark}
                padding={padding}
                onMapReady={() => setMapReady(true)}
                onRadarStatus={setRadarStatus}
                onRouteClick={(route: MapRoute) => select({ kind: 'route', route })}
                onPlaceClick={place => select({ kind: 'place', place })}
                onPinClick={(pin: ScratchCityPin) => select({ kind: 'pin', pin })}
                onCountryClick={(code, name) => select({ kind: 'country', code, name })}
                onHover={mobile ? undefined : setHover}
                highlightRouteIds={revealed ? revealed.latest : highlightRouteIds}
                initialCamera={initialCamera}
                onCameraChange={handleCameraChange}
                measuring={tool === 'measure'}
                measureMode={measureMode}
                measurePoints={measurePoints}
                onMeasureClick={pt => setMeasurePoints(prev => [...prev, pt])}
                annotations={annotations}
                analyticsOverlay={analyticsOverlay}
                activities={appearance.showActivitiesOverlay ? visibleActivities : null}
                onActivityClick={activity => select({ kind: 'activity', activity })}
                discoveryPlaces={discoveryOpen ? discoveryPlaces : null}
                selectedDiscoveryId={selectedDiscoveryPlace?.id ?? null}
                savedDiscoveryIds={savedDiscoveryIds}
                onDiscoveryClick={place => { setDiscoveryOpen(true); setSelectedDiscoveryPlace(place); }}
                replay={revealed ? {
                    countries: replaySettings.countries && replayView ? { reached: [...replayView.facts.countries.keys()], newest: replayView.news.newCountries.map(c => c.code) } : null,
                    flight: replaySettings.fly && replay.index > 0 ? { routeIds: steps[replay.index - 1].routeIds, key: `${replay.index}`, durationMs: Math.max(500, stepMs * 0.95) } : null,
                } : temporalSnapshot ? {
                    countries: { reached: temporalSnapshot.visitedCountryCodes, newest: temporalSnapshot.firstVisitCountries },
                    flight: null,
                } : undefined}
                onBasemapFallback={() => setFallbackNotice("That basemap isn't loading, so a backup map is showing.")}
            />

            {presentation ? (
                <div className="pointer-events-none absolute inset-x-0 z-float flex justify-end px-4" style={{ top: HEADER + 8 }}>
                    <button
                        type="button"
                        onClick={() => setPresentation(false)}
                        aria-label="Exit presentation mode"
                        className="pointer-events-auto inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-surface px-4 text-xs font-medium text-rp-ink rp-shadow-raised hover:bg-rp-inset"
                    >
                        <EyeSlash size={15} aria-hidden />
                        <span>Exit presentation (Esc)</span>
                    </button>
                </div>
            ) : null}

            {/* Geodesic distance & area measurement / personal annotation readout */}
            {!presentation && tool === 'measure' ? (
                <div className="pointer-events-none absolute inset-x-0 z-float flex justify-center px-3" style={{ top: HEADER + 8 }}>
                    <div className="pointer-events-auto flex max-w-2xl flex-wrap items-center gap-3 rounded-rp-card bg-rp-surface px-4 py-2.5 text-sm text-rp-ink rp-shadow-raised">
                        <div className="inline-flex rounded-full bg-rp-inset p-0.5 text-xs">
                            <button
                                type="button"
                                onClick={() => setMeasureMode('distance')}
                                className={cn(
                                    'min-h-11 rounded-full px-3.5 font-medium transition-colors',
                                    measureMode === 'distance' ? 'bg-rp-surface text-rp-ink rp-shadow-soft' : 'text-rp-muted hover:text-rp-ink'
                                )}
                            >
                                Distance
                            </button>
                            <button
                                type="button"
                                onClick={() => setMeasureMode('area')}
                                className={cn(
                                    'min-h-11 rounded-full px-3.5 font-medium transition-colors',
                                    measureMode === 'area' ? 'bg-rp-surface text-rp-ink rp-shadow-soft' : 'text-rp-muted hover:text-rp-ink'
                                )}
                            >
                                Area
                            </button>
                        </div>
                        <div className="flex min-w-0 flex-col">
                            <span className="text-2xs font-medium text-rp-muted">
                                {measureMode === 'area' ? 'Geodesic area (WGS84 sphere)' : 'Geodesic distance (great-circle)'}
                            </span>
                            <span className="rp-tabular text-base font-semibold text-rp-ink">
                                {measureMode === 'area'
                                    ? (measurePoints.length < 3
                                        ? 'Click 3+ points on map for area'
                                        : `${measureAreaKm2 >= 10 ? Math.round(measureAreaKm2).toLocaleString('en-US') : measureAreaKm2.toFixed(1)} km² · ${(measureAreaKm2 * 0.386102).toFixed(measureAreaKm2 >= 25 ? 0 : 1)} mi²`)
                                    : (measurePoints.length < 2
                                        ? 'Click points on the map to measure'
                                        : `${Math.round(measureStats.totalKm).toLocaleString('en-US')} km · ${Math.round(measureStats.totalKm * 0.621371).toLocaleString('en-US')} mi (${measureStats.segmentsKm.length} ${measureStats.segmentsKm.length === 1 ? 'leg' : 'legs'})`)}
                            </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                            <input
                                type="text"
                                value={annotationName}
                                onChange={e => setAnnotationName(e.target.value)}
                                placeholder="Note name…"
                                aria-label="Annotation name"
                                className="min-h-11 w-32 rounded-full border border-rp-line bg-rp-inset px-3 text-xs text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                            />
                            <button
                                type="button"
                                disabled={measurePoints.length < (measureMode === 'area' ? 3 : 1)}
                                onClick={handleSaveAnnotation}
                                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-3.5 text-xs font-medium text-rp-ink hover:bg-rp-line disabled:opacity-40"
                            >
                                <FloppyDisk size={14} aria-hidden />
                                Save note
                            </button>
                            <button
                                type="button"
                                disabled={measurePoints.length === 0}
                                onClick={() => setMeasurePoints(prev => prev.slice(0, -1))}
                                className="inline-flex min-h-11 items-center gap-1 rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink hover:bg-rp-line disabled:opacity-40"
                            >
                                <ArrowUndo size={14} aria-hidden />
                                Undo
                            </button>
                            <button
                                type="button"
                                disabled={measurePoints.length === 0}
                                onClick={() => setMeasurePoints([])}
                                className="inline-flex min-h-11 items-center rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink hover:bg-rp-line disabled:opacity-40"
                            >
                                Clear
                            </button>
                            <button
                                type="button"
                                onClick={() => { setMeasurePoints([]); setAnnotationName(''); setTool('explore'); }}
                                className="inline-flex min-h-11 items-center rounded-full bg-rp-ink px-4 text-xs font-medium text-rp-on-ink"
                            >
                                Done
                            </button>
                        </div>
                    </div>
                </div>
            ) : null}

            {/* The search palette, at the top while searching */}
            {!presentation && tool === 'search' ? (
                <div className="pointer-events-none absolute inset-x-0 z-float flex justify-center px-3" style={{ top: HEADER + 4 }}>
                    <div className="pointer-events-auto w-full max-w-xl space-y-2">
                        <ActionSearchBar
                            autoFocus
                            items={searchItems}
                            defaultRecent={recentSearches.map(r => r.id)}
                            onQueryChange={onQuery}
                            onSelect={item => onSearchSelect(item)}
                            onOpenChange={open => { if (!open) { setSearchQuery(''); setTool('explore'); } }}
                            label="Search the map"
                            placeholder="Search trips, journeys, airports, cities and countries"
                        />
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-full border border-rp-line/70 bg-rp-surface/95 px-3 py-1 rp-shadow-soft backdrop-blur-md">
                            <button
                                type="button"
                                onClick={() => setVisibleAreaOnly(v => !v)}
                                aria-pressed={visibleAreaOnly}
                                className={cn(
                                    'inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors',
                                    visibleAreaOnly
                                        ? 'bg-rp-ink text-rp-on-ink'
                                        : 'text-rp-ink hover:bg-rp-inset'
                                )}
                            >
                                <span>{visibleAreaOnly ? 'Filtering: in visible area' : 'In visible area'}</span>
                            </button>
                            <div className="flex items-center gap-2 text-xs text-rp-muted">
                                <span>{rankedEntries.length} local matches</span>
                                {recentSearches.length > 0 ? (
                                    <button
                                        type="button"
                                        onClick={() => { clearRecentMapSearches(sessionUserId); setRecentSearches([]); }}
                                        className="min-h-11 rounded-full px-2.5 text-xs font-medium text-rp-ink hover:bg-rp-inset"
                                    >
                                        Clear recent
                                    </button>
                                ) : null}
                            </div>
                        </div>
                    </div>
                </div>
            ) : null}

            {!presentation && revealed && replaySettings.captions ? <div className="pointer-events-none absolute inset-x-0 z-float" style={{ top: mobile ? 72 : sheetTop + 8 }}><ReplayCaption news={replayView?.news ?? null} /></div> : null}

            {/* Mode tabs at the bottom: above the tab bar on phones, bottom centre otherwise */}
            {!presentation ? (
                <div
                    className={cn(
                        'pointer-events-none absolute inset-x-0 z-float flex justify-center px-3',
                        mobile ? 'bottom-[calc(64px+env(safe-area-inset-bottom,0px))]' : 'bottom-4'
                    )}
                >
                        {temporalSnapshot ? (
                            <MapTimelineBar
                                config={{
                                    ...timelineConfig,
                                    cutoffDate: timelineConfig.cutoffDate || tlBounds.maxDate,
                                    startDate: timelineConfig.startDate || tlBounds.minDate,
                                }}
                                onChange={patch => setTimelineConfig(c => ({ ...c, ...patch }))}
                                onClose={() => setTimelineConfig(c => ({ ...c, enabled: false }))}
                                minDate={tlBounds.minDate}
                                maxDate={tlBounds.maxDate}
                                years={tlBounds.years}
                                summary={temporalSnapshot.summary}
                                undatedManualCount={temporalSnapshot.undatedManualCount}
                                compareSummary={temporalSnapshot.compareSummary}
                            />
                        ) : revealed ? (
                            <ReplayBar
                                steps={steps}
                                index={replay.index}
                                playing={replay.playing}
                                finished={replay.finished}
                                speed={replay.speed}
                                date={revealed.date}
                                stepLabel={replay.index > 0 ? steps[replay.index - 1]?.tripName : undefined}
                                routes={revealed.model.totals.routes}
                                corridors={revealed.model.totals.corridors}
                                distanceKm={revealed.model.totals.distanceKm}
                                diagnostics={replayDiag}
                                availableYears={availableReplayYrs}
                                selectedYear={activeReplayYear}
                                onPlay={replay.play}
                                onPause={replay.pause}
                                onStepBack={replay.stepBack}
                                onStepForward={replay.stepForward}
                                onScrub={replay.scrub}
                                onSpeed={replay.setSpeed}
                                onClose={() => setReplayOpen(false)}
                                onOpenRecap={() => { setReplayOpen(false); setRecapOpen(true); }}
                                facts={replayView?.facts}
                                settings={replaySettings}
                                onSettings={changeReplaySettings}
                            />
                        ) : (
                        <div className={cn('pointer-events-auto max-w-full', mobile && 'rp-mob-scroll-fade overflow-x-auto rounded-full [scrollbar-width:none]')}>
                            <SwipeTabs
                                items={modeItems}
                                value={mode}
                                onChange={id => changeMode(id as Mode)}
                                panels={false}
                                label="What to show"
                                className={mobile ? 'w-max' : 'w-auto'}
                                compact={mobile}
                                listClassName="bg-rp-surface rp-shadow-soft"
                                activeColor={MODE_CONFIG[mode].pillBg}
                                activeTextColor={MODE_CONFIG[mode].pillText}
                            />
                        </div>
                        )}
                </div>
            ) : null}

            {/* Mobile native floating map chrome vs desktop left dock */}
            {!presentation ? (
                mobile ? (
                    <>
                        {tool !== 'search' ? (
                            <div
                                className="pointer-events-none absolute left-3 z-float flex items-center gap-2"
                                style={{ top: 'calc(env(safe-area-inset-top, 0px) + 10px)' }}
                            >
                                <button
                                    type="button"
                                    aria-label="Search the map"
                                    onClick={() => openTool('search')}
                                    className="pointer-events-auto inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-surface/90 px-4 text-sm font-medium text-rp-ink rp-shadow-soft backdrop-blur-md active:scale-[0.97]"
                                >
                                    <MagnifyingGlass size={18} aria-hidden />
                                    <span>Search</span>
                                </button>
                                {!isOnline ? (
                                    <span role="status" className="inline-flex items-center gap-1 rounded-full bg-rp-surface/90 px-2.5 py-1.5 text-2xs font-medium text-rp-rust rp-shadow-soft backdrop-blur-md">
                                        <WifiSlash size={13} aria-hidden />
                                        <span>Offline</span>
                                    </span>
                                ) : null}
                            </div>
                        ) : null}

                        <div
                            className="pointer-events-none absolute right-3 z-float flex flex-col items-center gap-2"
                            style={{ top: 'calc(env(safe-area-inset-top, 0px) + 10px)' }}
                        >
                            <button
                                type="button"
                                aria-label="Map settings"
                                aria-pressed={tool === 'layers'}
                                onClick={() => openTool(tool === 'layers' ? 'explore' : 'layers')}
                                className={cn(
                                    'pointer-events-auto flex size-11 items-center justify-center rounded-full rp-shadow-soft backdrop-blur-md active:scale-[0.97]',
                                    tool === 'layers' ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-surface/90 text-rp-ink'
                                )}
                            >
                                <Settings04 size={20} aria-hidden />
                            </button>
                            <button
                                type="button"
                                aria-label={data.activeFilterCount ? `Filter (${data.activeFilterCount})` : 'Filter'}
                                aria-pressed={tool === 'filter'}
                                onClick={() => openTool(tool === 'filter' ? 'explore' : 'filter')}
                                className={cn(
                                    'pointer-events-auto relative flex size-11 items-center justify-center rounded-full rp-shadow-soft backdrop-blur-md active:scale-[0.97]',
                                    tool === 'filter' ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-surface/90 text-rp-ink'
                                )}
                            >
                                <Funnel size={20} aria-hidden />
                                {data.activeFilterCount > 0 ? (
                                    <span aria-hidden className="absolute top-2 right-2 size-2.5 rounded-full bg-rp-rust ring-2 ring-rp-surface" />
                                ) : null}
                            </button>
                            {steps.length > 0 ? (
                                <button
                                    type="button"
                                    aria-label={replayOpen ? 'Close replay' : 'Replay your travels'}
                                    aria-pressed={replayOpen}
                                    onClick={() => { setReplayOpen(o => !o); setTimelineConfig(c => ({ ...c, enabled: false })); setSelectedRef(null); }}
                                    className={cn(
                                        'pointer-events-auto flex size-11 items-center justify-center rounded-full rp-shadow-soft backdrop-blur-md active:scale-[0.97]',
                                        replayOpen ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-surface/90 text-rp-ink'
                                    )}
                                >
                                    <ClockCounterClockwise size={20} aria-hidden />
                                </button>
                            ) : null}
                            <div className="pointer-events-auto">
                                <TripMenu
                                    label="More map tools"
                                    triggerClassName="!size-11 !rounded-full bg-rp-surface/90 text-rp-ink rp-shadow-soft backdrop-blur-md"
                                    items={[
                                        { id: 'measure', label: 'Measure distance', icon: Path, selected: tool === 'measure', onSelect: () => openTool(tool === 'measure' ? 'explore' : 'measure') },
                                        {
                                            id: 'timeline',
                                            label: timelineConfig.enabled ? 'Close timeline' : 'Historical timeline',
                                            icon: Calendar,
                                            selected: timelineConfig.enabled,
                                            onSelect: () => {
                                                setReplayOpen(false);
                                                setTimelineConfig(c => ({
                                                    ...c,
                                                    enabled: !c.enabled,
                                                    cutoffDate: c.cutoffDate || tlBounds.maxDate,
                                                    startDate: c.startDate || tlBounds.minDate,
                                                }));
                                            },
                                        },
                                        { id: 'discover', label: 'Discover nearby places', icon: Sparkle, separated: true, onSelect: () => { setTool('explore'); setSelectedRef(null); setRecapOpen(false); setExportOpen(false); setDiscoveryOpen(o => !o); } },
                                        { id: 'recap', label: 'Travel story & recap', icon: BookOpen, onSelect: () => { setTool('explore'); setSelectedRef(null); setDiscoveryOpen(false); setExportOpen(false); setRecapOpen(o => !o); } },
                                        { id: 'export', label: 'Export & share map', icon: Export, onSelect: () => { setTool('explore'); setSelectedRef(null); setDiscoveryOpen(false); setRecapOpen(false); setExportOpen(o => !o); } },
                                        { id: 'fit', label: 'Fit all', icon: CornersOut, separated: true, onSelect: () => mapRef.current?.fitAll() },
                                        { id: 'north', label: cameraTilted ? 'Reset north & tilt' : 'Reset north', icon: Compass, onSelect: () => mapRef.current?.resetNorth() },
                                    ]}
                                />
                            </div>
                        </div>
                    </>
                ) : (
                    <Toolbar
                        tools={tools}
                        value={tool}
                        onValueChange={id => openTool(id as Tool)}
                        toggleTo="explore"
                        tone="surface"
                        defaultEdge="left"
                        fixed={false}
                        shortcuts="global"
                        ariaLabel="Map tools"
                        className="pointer-events-none absolute inset-x-0 top-[128px] bottom-0 z-float"
                        dockClassName="pointer-events-auto"
                        key="desktop"
                    >
                        <span />
                    </Toolbar>
                )
            ) : null}

            {/* Totals & status pills: top-left, under the header */}
            {!presentation && !mobile ? (
                <div className="pointer-events-none absolute left-4 z-float flex flex-wrap items-center gap-2" style={{ top: HEADER + 8 }}>
                    <div className="rp-tabular flex items-center gap-4 rounded-full bg-rp-surface px-5 py-2.5 text-sm text-rp-ink rp-shadow-soft">
                        {mode === 'scratch' ? (
                            <span className="flex items-center gap-1.5">
                                <Maping size={16} className="text-rp-ochre" aria-hidden />
                                <NumberFlow value={metrics.scratch.count} />{' '}
                                <span className="text-rp-muted">
                                    {metrics.scratch.onlyVisitedAndLived
                                        ? (metrics.scratch.count === 1 ? 'country visited' : 'countries visited')
                                        : (metrics.scratch.count === 1 ? 'country shown' : 'countries shown')}
                                </span>
                            </span>
                        ) : (
                            <>
                                <span className="flex items-center gap-1.5"><Airplane size={16} className="text-rp-rust" aria-hidden /><NumberFlow value={model.totals.routes} /> <span className="text-rp-muted">{model.totals.routes === 1 ? 'journey' : 'journeys'}</span></span>
                                <span className="h-4 w-px bg-rp-line" aria-hidden />
                                <span className="flex items-center gap-1.5"><Path size={16} className="text-rp-green" aria-hidden /><NumberFlow value={model.totals.distanceKm} /> <span className="text-rp-muted">km</span></span>
                                {(model.missingGeometryCount ?? 0) > 0 ? (
                                    <>
                                        <span className="h-4 w-px bg-rp-line" aria-hidden />
                                        <span className="text-xs text-rp-muted" title="Journeys missing valid coordinates">
                                            {model.missingGeometryCount} unmapped
                                        </span>
                                    </>
                                ) : null}
                            </>
                        )}
                    </div>
                    {(data.loading || data.enriching) ? (
                        <span role="status" className="rounded-full bg-rp-surface/95 px-3.5 py-2 text-xs font-medium text-rp-muted rp-shadow-soft">
                            {data.loading ? 'Loading map…' : 'Resolving locations…'}
                        </span>
                    ) : null}
                    {!isOnline ? (
                        <span role="status" className="inline-flex items-center gap-1.5 rounded-full bg-rp-surface/95 px-3.5 py-2 text-xs font-medium text-rp-rust rp-shadow-soft">
                            <WifiSlash size={14} aria-hidden />
                            <span>Offline · cached map data</span>
                        </span>
                    ) : null}
                    {mode === 'analytics' && !analyticsOpen && !selection ? (
                        <button
                            type="button"
                            onClick={() => setAnalyticsOpen(true)}
                            className="pointer-events-auto inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-surface/95 px-3.5 text-xs font-medium text-rp-ink rp-shadow-soft hover:bg-rp-inset"
                        >
                            <ChartBar size={14} aria-hidden />
                            <span>Analytics</span>
                        </button>
                    ) : null}
                    {!recapOpen && !exportOpen && !discoveryOpen && !selection ? (
                        <>
                            <button
                                type="button"
                                onClick={() => { setTool('explore'); setRecapOpen(false); setExportOpen(false); setDiscoveryOpen(true); }}
                                className="pointer-events-auto inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-surface/95 px-3.5 text-xs font-medium text-rp-ink rp-shadow-soft hover:bg-rp-inset"
                            >
                                <Sparkle size={14} aria-hidden />
                                <span>Discover</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => { setTool('explore'); setExportOpen(false); setDiscoveryOpen(false); setRecapOpen(true); }}
                                className="pointer-events-auto inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-surface/95 px-3.5 text-xs font-medium text-rp-ink rp-shadow-soft hover:bg-rp-inset"
                            >
                                <BookOpen size={14} aria-hidden />
                                <span>Recap</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => { setTool('explore'); setRecapOpen(false); setDiscoveryOpen(false); setExportOpen(true); }}
                                className="pointer-events-auto inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-surface/95 px-3.5 text-xs font-medium text-rp-ink rp-shadow-soft hover:bg-rp-inset"
                            >
                                <Export size={14} aria-hidden />
                                <span>Export</span>
                            </button>
                        </>
                    ) : null}
                    {appearance.rainRadar && radarStatus ? (
                        <span role="status" className="inline-flex items-center gap-1.5 rounded-full bg-rp-surface/95 px-3.5 py-2 text-xs text-rp-muted rp-shadow-soft">
                            <CloudRain size={14} className="text-rp-ink" aria-hidden />
                            {radarStatus.unavailable
                                ? 'Rain radar unavailable'
                                : radarStatus.stale
                                    ? `Radar stale (${radarStatus.formattedTime})`
                                    : `Rain radar · ${radarStatus.formattedTime} · RainViewer`}
                        </span>
                    ) : null}
                </div>
            ) : null}

            {!presentation && mobile && !isOnline ? (
                <div className="pointer-events-none absolute left-3 z-float" style={{ top: HEADER + 8 }}>
                    <span role="status" className="inline-flex items-center gap-1.5 rounded-full bg-rp-surface/95 px-3 py-1.5 text-2xs font-medium text-rp-rust rp-shadow-soft">
                        <WifiSlash size={13} aria-hidden />
                        <span>Offline</span>
                    </span>
                </div>
            ) : null}

            {/* Hover label */}
            {hover && !sheetOpen ? (
                <div
                    className="pointer-events-none absolute z-tooltip -translate-x-1/2 -translate-y-[calc(100%+12px)] whitespace-nowrap rounded-full bg-rp-ink px-3 py-1.5 text-xs font-medium text-rp-on-ink rp-shadow-raised"
                    style={{ left: hover.x, top: hover.y }}
                >
                    {hover.kind === 'route' ? `${formatProperLocationName(hover.route.origin)} → ${formatProperLocationName(hover.route.destination)} · ${hover.route.count}×`
                        : hover.kind === 'place' ? `${hover.place.label} · ${hover.place.count}`
                        : hover.kind === 'pin' ? hover.name
                        : hover.kind === 'activity' ? `${hover.activity.name?.trim() || hover.activity.sport} · ${hover.activity.sport}`
                        : hover.kind === 'discovery' ? hover.place.name
                        : hover.name}
                </div>
            ) : null}

            {relaxedFilterNotice && !noticeInsideSheet ? (
                <div className="pointer-events-none absolute inset-x-0 z-toast flex justify-center px-3" style={{ top: HEADER + 56 }}>
                    {relaxedFilterNotice}
                </div>
            ) : null}

            {/* Error banner (preserves map & last valid data when stale) */}
            {data.error ? (
                <div className="pointer-events-none absolute inset-x-0 z-toast flex justify-center px-3" style={{ top: HEADER + 64 }} role="alert">
                    <div className="pointer-events-auto flex items-center gap-3 rounded-full bg-rp-rust px-4 py-2 text-sm font-medium text-rp-paper rp-shadow-raised">
                        <span>{data.isStale ? `${data.error} Showing last loaded data.` : data.error}</span>
                        <button
                            type="button"
                            onClick={data.retry}
                            className="min-h-11 rounded-full bg-rp-surface px-4 text-xs font-semibold text-rp-ink"
                        >
                            Retry
                        </button>
                    </div>
                </div>
            ) : null}

            {fallbackNotice ? (
                <div className="pointer-events-none absolute inset-x-0 z-toast flex justify-center px-3" style={{ top: HEADER + 104 }} role="status">
                    <span className="rounded-full bg-rp-mustard px-4 py-2 text-sm font-medium text-rp-on-mustard rp-shadow-soft">{fallbackNotice}</span>
                </div>
            ) : null}

            {showEmpty ? (
                <div className="pointer-events-none absolute inset-0 z-raised flex items-center justify-center p-6">
                    <div className="pointer-events-auto max-w-sm rounded-rp-card bg-rp-surface rp-shadow-float">
                        {data.activeFilterCount ? (
                            <RpEmpty
                                title="Nothing matches these filters"
                                action={<button type="button" onClick={data.handleClearFilters} className="min-h-11 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink">Clear filters</button>}
                            />
                        ) : (model.missingGeometryCount ?? 0) > 0 ? (
                            <RpEmpty title="Journeys are missing coordinates">
                                {model.missingGeometryCount} {model.missingGeometryCount === 1 ? 'journey lacks' : 'journeys lack'} valid coordinates to draw on the map.
                            </RpEmpty>
                        ) : (
                            <RpEmpty title="No journeys to show yet">Trips with flights or road trips appear here.</RpEmpty>
                        )}
                    </div>
                </div>
            ) : null}

            {/* Legend pill (desktop bottom-left; hidden on <768px to keep the map unobstructed) */}
            {!presentation && !revealed && !mobile ? (
                <div className="pointer-events-none absolute bottom-4 left-4 z-float">
                    <MapLegend
                        mode={mode}
                        appearance={appearance}
                        lightBasemap={isLightEffectiveBasemap(getEffectiveBasemap(appearance.basemap, isDark, settings?.defaultBasemapLight, settings?.defaultBasemapDark))}
                        radarStatus={radarStatus}
                        mobile={false}
                    />
                </div>
            ) : null}

            <MapSettingsSheet
                open={tool === 'layers'}
                onClose={() => setTool('explore')}
                mode={mode}
                appearance={appearance}
                onChange={updateAppearance}
                onReplace={replaceAppearance}
                groupAirports={groupAirports}
                onGroupAirports={changeGroup}
                isDark={isDark}
                openAipAvailable={openAipAvailable}
                topOffset={sheetTop}
                onThemeChange={onThemeChange}
                userPresets={userPresets}
                activePresetId={activePresetId}
                onApplyPreset={applyPreset}
                onSavePreset={handleSavePreset}
                onRenamePreset={(id, name) => setUserPresets(renameUserPreset(sessionUserId, id, name))}
                onDuplicatePreset={p => setUserPresets(duplicateUserPreset(sessionUserId, p))}
                onDeletePreset={id => {
                    setUserPresets(deleteUserPreset(sessionUserId, id));
                    if (activePresetId === id) setActivePresetId(null);
                }}
                bookmarks={bookmarks.map(b => ({ id: b.id, name: b.name, zoom: b.zoom }))}
                onSaveBookmark={handleSaveBookmark}
                onApplyBookmark={handleApplyBookmark}
                onDeleteBookmark={handleDeleteBookmark}
                annotations={annotations}
                onFocusAnnotation={handleFocusAnnotation}
                onDeleteAnnotation={handleDeleteAnnotation}
                cacheSummary={cacheSummary}
                onClearMapCaches={handleClearMapCaches}
                libraryReport={libraryReport}
            />
            <MapFilterSheet
                open={tool === 'filter'}
                onClose={() => setTool('explore')}
                topOffset={sheetTop}
                statusFilter={data.statusFilter}
                setStatusFilter={data.setStatusFilter}
                yearFilter={data.yearFilter}
                setYearFilter={data.setYearFilter}
                years={data.years}
                countries={data.uniqueCountries}
                countryFilter={data.countryFilter}
                setCountryFilter={data.setCountryFilter}
                origins={data.uniqueAirports.origins}
                destinations={data.uniqueAirports.destinations}
                depFilter={data.depFilter}
                setDepFilter={data.setDepFilter}
                arrFilter={data.arrFilter}
                setArrFilter={data.setArrFilter}
                dateFrom={data.dateFrom}
                setDateFrom={data.setDateFrom}
                dateTo={data.dateTo}
                setDateTo={data.setDateTo}
                filterScope={data.filterScope}
                setFilterScope={data.setFilterScope}
                modeFilter={data.modeFilter}
                setModeFilter={data.setModeFilter}
                seasonFilter={data.seasonFilter}
                setSeasonFilter={data.setSeasonFilter}
                providerFilter={data.providerFilter}
                setProviderFilter={data.setProviderFilter}
                cabinFilter={data.cabinFilter}
                setCabinFilter={data.setCabinFilter}
                classificationFilter={data.classificationFilter}
                setClassificationFilter={data.setClassificationFilter}
                memberFilter={data.memberFilter}
                setMemberFilter={data.setMemberFilter}
                memberMatch={data.memberMatch}
                setMemberMatch={data.setMemberMatch}
                minDistanceKm={data.minDistanceKm}
                setMinDistanceKm={data.setMinDistanceKm}
                maxDistanceKm={data.maxDistanceKm}
                setMaxDistanceKm={data.setMaxDistanceKm}
                provenanceFilter={data.provenanceFilter}
                setProvenanceFilter={data.setProvenanceFilter}
                facets={data.filterFacets}
                stats={data.filterStats}
                isScratchMode={mode === 'scratch'}
                activeFilterCount={data.activeFilterCount}
                onClear={data.handleClearFilters}
            />
            <MapAnalyticsSheet
                open={!presentation && mode === 'analytics' && analyticsOpen && tool === 'explore' && !selection}
                onClose={() => setAnalyticsOpen(false)}
                topOffset={sheetTop}
                layer={analyticsLayer}
                onLayerChange={setAnalyticsLayer}
                choroplethMetric={choroplethMetric}
                onChoroplethMetricChange={setChoroplethMetric}
                ringOriginId={ringOriginId}
                onRingOriginChange={setRingOriginId}
                compareA={compareA}
                compareB={compareB}
                onCompareChange={(a, b) => { setCompareA(a); setCompareB(b); }}
                trips={activeTrips}
                visitedPlaces={data.visitedPlaces}
                model={model}
                users={data.users}
                continentsMap={continentsMap}
                currency={settings?.currency}
                onSelectRoute={route => select({ kind: 'route', route })}
                onSelectPlace={place => select({ kind: 'place', place })}
                onSelectCountry={(code, name) => select({ kind: 'country', code, name })}
                onFocusPoint={(lng, lat, z) => mapRef.current?.flyTo(lng, lat, z)}
            />
            <MapDetailSheet
                selection={selection}
                routeNotice={noticeInsideSheet ? relaxedFilterNotice : null}
                onClose={() => select(null)}
                onSelect={select}
                onTripClick={onTripClick}
                onOpenAtlas={onOpenAtlas}
                onOpenActivities={onOpenActivities}
                trips={data.filteredTrips}
                allTrips={data.trips}
                users={data.users}
                visitedPlaces={data.visitedPlaces}
                model={model}
                countryStatusMap={data.countryStatusMap}
                visitedCountryCodes={data.visitedCountryCodes}
                onUpdateCountryStatus={onUpdateCountryStatus}
                topOffset={sheetTop}
                brandfetchApiKey={settings?.brandfetchApiKey}
                carriers={settings?.carriers}
                canGoBack={selectionHistory.length > 0}
                onBack={goBackDetail}
                onFocusBounds={box => mapRef.current?.fitBounds(box)}
                onFocusPoint={(lng, lat, z) => mapRef.current?.flyTo(lng, lat, z)}
                onCopyLink={copyShareLink}
            />
            <MapRecapSheet
                open={!presentation && recapOpen}
                onClose={() => setRecapOpen(false)}
                topOffset={sheetTop}
                trips={activeTrips}
                visitedItems={data.visitedItems}
                model={model}
                users={data.users}
                countryCodeOf={countryOf}
                onPlayReplay={({ year }) => {
                    if (year) changeReplaySettings({ mode: 'year', year });
                    setReplayOpen(true);
                }}
                onOpenExport={() => setExportOpen(true)}
            />
            <MapExportSheet
                open={!presentation && exportOpen}
                onClose={() => setExportOpen(false)}
                topOffset={sheetTop}
                model={model}
                annotations={annotations}
                mode={mode}
                visitedCountryCodes={activeVisitedCountryCodes}
                effectiveBasemap={getEffectiveBasemap(appearance.basemap, isDark, settings?.defaultBasemapLight, settings?.defaultBasemapDark)}
                isDark={isDark}
                privateShareUrl={typeof window !== 'undefined' ? window.location.href : ''}
                onSwitchBasemap={b => updateAppearance({ basemap: b })}
                onCaptureSnapshot={opts => (
                    mapRef.current
                        ? mapRef.current.captureSnapshot(opts)
                        : Promise.resolve({ ok: false, reason: 'unavailable', message: 'Map is not ready yet.' })
                )}
            />
            <MapDiscoverySheet
                open={!presentation && discoveryOpen}
                onClose={() => { setDiscoveryOpen(false); setSelectedDiscoveryPlace(null); }}
                topOffset={sheetTop}
                trips={data.trips}
                viewportBounds={viewportBounds}
                mapCenter={mapCenter}
                selectedRoutePts={selection?.kind === 'route' ? collectRoutePoints(selection.route) : null}
                selectedPlace={selectedDiscoveryPlace}
                onPlacesChange={setDiscoveryPlaces}
                onSelectPlace={setSelectedDiscoveryPlace}
                onFocusPlace={p => { if (p.lat != null && p.lon != null) mapRef.current?.flyTo(p.lon, p.lat, 12); }}
                onSavedIdsChange={setSavedDiscoveryIds}
                onOpenStudio={onOpenStudio}
                onSaveTripActivity={async nextTrip => { await dataService.updateTrip(nextTrip); }}
                selectedRoute={selection?.kind === 'route' ? routeName(selection.route) : null}
                onDiscoverArea={kind => {
                    if (kind === 'route' && selection?.kind === 'route') {
                        const r = selection.route;
                        setAreaDiscover({ kind: 'route', line: routeLineOf(r), label: routeName(r), profile: routeDetourProfile(r.mode) });
                        return;
                    }
                    const box = viewportBounds ? viewToBox(viewportBounds) : null;
                    if (box) setAreaDiscover({ kind: 'box', ...box, label: 'In the current map view' });
                    else toast.info('Zoom in to a city or region first: the whole world is too large to search.');
                }}
            />
            {areaDiscover ? (
                <Suspense fallback={null}>
                    <MapAreaDiscover area={presentation ? null : areaDiscover} onClose={() => setAreaDiscover(null)} />
                </Suspense>
            ) : null}
        </div>
    );
};

export default MapNew;
