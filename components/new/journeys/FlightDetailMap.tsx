import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import type { Transport } from '../../../types';
import { initMapLibre } from '../map/mapEngineInit';
import { getBasemapTileConfig, OPENFREEMAP_STYLES, withApiAuth } from '../../../services/mapStyle';
import { computeShortestBounds, normalizeLng } from '../../../utils/mapBounds';
import type { FlightTrackPoint, RoutePresentation, TrackChartPoint } from '../../../utils/flightTrack';
import { journeyEnds, placeCode, type RouteLine } from '../../../utils/journeysModel';
import { RoutesMap } from './RoutesMap';
import { RouteLegendChip } from './AviationPrimitives';
import { ArrowsClockwise, Compass, MapTrifold } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

type BasemapChoice = 'street' | 'dark' | 'satellite';

function detectWebGL(): boolean {
    if (typeof document === 'undefined' || typeof window === 'undefined') return false;
    try {
        const canvas = document.createElement('canvas');
        return Boolean(canvas.getContext('webgl2') || canvas.getContext('webgl'));
    } catch {
        return false;
    }
}

function resolveStyle(choice: BasemapChoice): string | maplibregl.StyleSpecification {
    if (choice === 'street' && OPENFREEMAP_STYLES.liberty) return OPENFREEMAP_STYLES.liberty;
    if (choice === 'dark' && OPENFREEMAP_STYLES.dark) return OPENFREEMAP_STYLES.dark;
    const raster = getBasemapTileConfig(choice === 'satellite' ? 'satellite' : choice === 'dark' ? 'dark' : 'positron');
    return {
        version: 8,
        sources: {
            basemap: {
                type: 'raster',
                tiles: raster.tiles,
                tileSize: 256,
                maxzoom: raster.maxzoom,
                attribution: raster.attribution,
            },
        },
        layers: [{ id: 'basemap-raster', type: 'raster', source: 'basemap' }],
    };
}

/** Great-circle sampled polyline split safely across the antimeridian. */
function buildGreatCircleParts(from: [number, number], to: [number, number], steps = 64): [number, number][][] {
    const toRad = (d: number) => (d * Math.PI) / 180;
    const toDeg = (r: number) => (r * 180) / Math.PI;
    const lat1 = toRad(from[1]);
    const lon1 = toRad(from[0]);
    const lat2 = toRad(to[1]);
    const lon2 = toRad(to[0]);

    const d = 2 * Math.asin(Math.sqrt(
        Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2
    ));
    if (!Number.isFinite(d) || d < 1e-6) return [[from, to]];

    const pts: [number, number][] = [];
    for (let i = 0; i <= steps; i++) {
        const f = i / steps;
        const A = Math.sin((1 - f) * d) / Math.sin(d);
        const B = Math.sin(f * d) / Math.sin(d);
        const x = A * Math.cos(lat1) * Math.cos(lon1) + B * Math.cos(lat2) * Math.cos(lon2);
        const y = A * Math.cos(lat1) * Math.sin(lon1) + B * Math.cos(lat2) * Math.sin(lon2);
        const z = A * Math.sin(lat1) + B * Math.sin(lat2);
        const lat = toDeg(Math.atan2(z, Math.sqrt(x * x + y * y)));
        const lng = normalizeLng(toDeg(Math.atan2(y, x)));
        pts.push([lng, lat]);
    }

    const parts: [number, number][][] = [];
    let current: [number, number][] = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
        if (Math.abs(pts[i][0] - pts[i - 1][0]) > 180) {
            parts.push(current);
            current = [pts[i]];
        } else {
            current.push(pts[i]);
        }
    }
    if (current.length > 0) parts.push(current);
    return parts;
}

function splitAntimeridianLine(coords: [number, number][]): [number, number][][] {
    if (coords.length < 2) return coords.length ? [coords] : [];
    const out: [number, number][][] = [];
    let cur: [number, number][] = [[normalizeLng(coords[0][0]), coords[0][1]]];
    for (let i = 1; i < coords.length; i++) {
        const prev = cur[cur.length - 1];
        const next: [number, number] = [normalizeLng(coords[i][0]), coords[i][1]];
        if (Math.abs(next[0] - prev[0]) > 180) {
            out.push(cur);
            cur = [next];
        } else {
            cur.push(next);
        }
    }
    if (cur.length > 0) out.push(cur);
    return out;
}

export const FlightDetailMap: React.FC<{
    flight: Transport;
    segments: FlightTrackPoint[][];
    presentation: RoutePresentation;
    activePoint?: TrackChartPoint | null;
    onOpenFullMap?: () => void;
    className?: string;
}> = ({ flight, segments, presentation, activePoint, onOpenFullMap, className }) => {
    const isInitialDark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');
    const [basemap, setBasemap] = useState<BasemapChoice>(isInitialDark ? 'dark' : 'street');
    const [canWebGL] = useState<boolean>(() => detectWebGL());
    const [mapFailed, setMapFailed] = useState(false);
    const [mapReady, setMapReady] = useState(false);

    const containerRef = useRef<HTMLDivElement | null>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const activeMarkerRef = useRef<maplibregl.Marker | null>(null);

    const ends = useMemo(() => journeyEnds(flight), [flight]);
    const originCode = placeCode(flight.origin, flight.mode);
    const destCode = placeCode(flight.destination, flight.mode);

    const observedParts = useMemo(() => {
        const parts: [number, number][][] = [];
        for (const seg of segments) {
            if (seg.length < 2) continue;
            const rawCoords = seg.map(p => [p.lng, p.lat] as [number, number]);
            parts.push(...splitAntimeridianLine(rawCoords));
        }
        return parts;
    }, [segments]);

    const referenceParts = useMemo(() => {
        if (flight.plannedRoutePath && flight.plannedRoutePath.length >= 2) {
            return splitAntimeridianLine(flight.plannedRoutePath);
        }
        if (ends) {
            return buildGreatCircleParts(ends.from, ends.to);
        }
        return [];
    }, [flight.plannedRoutePath, ends]);

    const bounds = useMemo(() => {
        const allPts: [number, number][] = [];
        observedParts.forEach(part => allPts.push(...part));
        if (flight.plannedRoutePath) allPts.push(...flight.plannedRoutePath);
        if (ends) {
            allPts.push(ends.from, ends.to);
        }
        return computeShortestBounds(allPts);
    }, [observedParts, flight.plannedRoutePath, ends]);

    const fitRoute = () => {
        const map = mapRef.current;
        if (!map || !bounds) return;
        try {
            map.fitBounds(bounds, { padding: 48, duration: 500, maxZoom: 7 });
        } catch {
            // Ignore resize race conditions
        }
    };

    useEffect(() => {
        if (!canWebGL || mapFailed || !containerRef.current) return;
        let disposed = false;
        let map: maplibregl.Map;
        setMapReady(false);
        try {
            initMapLibre();
            map = new maplibregl.Map({
                container: containerRef.current,
                style: resolveStyle(basemap),
                center: ends ? [(ends.from[0] + ends.to[0]) / 2, (ends.from[1] + ends.to[1]) / 2] : [0, 20],
                zoom: 2.5,
                transformRequest: withApiAuth,
                attributionControl: { compact: true },
            });
            mapRef.current = map;
        } catch {
            setMapFailed(true);
            return;
        }

        const applyLayers = () => {
            if (disposed) return;

            const refGeo = {
                type: 'FeatureCollection' as const,
                features: referenceParts.map(coords => ({
                    type: 'Feature' as const,
                    properties: {},
                    geometry: { type: 'LineString' as const, coordinates: coords },
                })),
            };
            const obsGeo = {
                type: 'FeatureCollection' as const,
                features: observedParts.map(coords => ({
                    type: 'Feature' as const,
                    properties: {},
                    geometry: { type: 'LineString' as const, coordinates: coords },
                })),
            };
            const airportFeatures = ends
                ? [
                    { type: 'Feature' as const, properties: { code: originCode, kind: 'origin' }, geometry: { type: 'Point' as const, coordinates: ends.from } },
                    { type: 'Feature' as const, properties: { code: destCode, kind: 'dest' }, geometry: { type: 'Point' as const, coordinates: ends.to } },
                ]
                : [];
            const airportsGeo = { type: 'FeatureCollection' as const, features: airportFeatures };

            try {
                if (!map.getSource('fd-ref')) {
                    map.addSource('fd-ref', { type: 'geojson', data: refGeo });
                    map.addLayer({
                        id: 'fd-ref-line',
                        type: 'line',
                        source: 'fd-ref',
                        paint: {
                            'line-color': presentation.kind === 'planned' ? '#4f46e5' : '#64748b',
                            'line-width': observedParts.length > 0 ? 1.5 : 2.5,
                            'line-opacity': observedParts.length > 0 ? 0.35 : 0.85,
                            'line-dasharray': [4, 3],
                        },
                    });
                } else {
                    (map.getSource('fd-ref') as maplibregl.GeoJSONSource).setData(refGeo);
                }

                if (!map.getSource('fd-obs')) {
                    map.addSource('fd-obs', { type: 'geojson', data: obsGeo });
                    map.addLayer({
                        id: 'fd-obs-line',
                        type: 'line',
                        source: 'fd-obs',
                        layout: { 'line-cap': 'round', 'line-join': 'round' },
                        paint: {
                            'line-color': presentation.kind === 'partial' ? '#d97706' : '#059669',
                            'line-width': 3.5,
                            'line-opacity': 0.95,
                        },
                    });
                } else {
                    (map.getSource('fd-obs') as maplibregl.GeoJSONSource).setData(obsGeo);
                }

                if (!map.getSource('fd-airports')) {
                    map.addSource('fd-airports', { type: 'geojson', data: airportsGeo });
                    map.addLayer({
                        id: 'fd-airport-dots',
                        type: 'circle',
                        source: 'fd-airports',
                        paint: {
                            'circle-radius': 6,
                            'circle-color': '#182436',
                            'circle-stroke-width': 2,
                            'circle-stroke-color': '#ffffff',
                        },
                    });
                } else {
                    (map.getSource('fd-airports') as maplibregl.GeoJSONSource).setData(airportsGeo);
                }

                if (bounds) {
                    map.fitBounds(bounds, { padding: 48, duration: 0, maxZoom: 7 });
                }
                setMapReady(true);
            } catch {
                // Style reload safety
            }
        };

        map.on('load', applyLayers);
        map.on('styledata', applyLayers);
        map.on('error', () => {
            if (!disposed && !map.loaded()) {
                setMapFailed(true);
            }
        });

        return () => {
            disposed = true;
            if (activeMarkerRef.current) {
                activeMarkerRef.current.remove();
                activeMarkerRef.current = null;
            }
            mapRef.current = null;
            try {
                map.remove();
            } catch {
                // Ignore
            }
        };
    }, [canWebGL, mapFailed, basemap, flight.id]);

    // Sync geojson sources without rebuilding map instance on track updates
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !map.isStyleLoaded()) return;
        try {
            const refSrc = map.getSource('fd-ref') as maplibregl.GeoJSONSource | undefined;
            if (refSrc) {
                refSrc.setData({
                    type: 'FeatureCollection',
                    features: referenceParts.map(coords => ({
                        type: 'Feature',
                        properties: {},
                        geometry: { type: 'LineString', coordinates: coords },
                    })),
                });
            }
            const obsSrc = map.getSource('fd-obs') as maplibregl.GeoJSONSource | undefined;
            if (obsSrc) {
                obsSrc.setData({
                    type: 'FeatureCollection',
                    features: observedParts.map(coords => ({
                        type: 'Feature',
                        properties: {},
                        geometry: { type: 'LineString', coordinates: coords },
                    })),
                });
            }
        } catch {
            // Ignore transient unloaded style
        }
    }, [observedParts, referenceParts]);

    // Sync active telemetry scrubber marker
    useEffect(() => {
        const map = mapRef.current;
        if (!map) return;
        if (!activePoint) {
            if (activeMarkerRef.current) {
                activeMarkerRef.current.remove();
                activeMarkerRef.current = null;
            }
            return;
        }
        try {
            if (!activeMarkerRef.current) {
                const el = document.createElement('div');
                el.className = 'size-4 rounded-full bg-av-early ring-4 ring-rp-surface shadow-md';
                activeMarkerRef.current = new maplibregl.Marker({ element: el })
                    .setLngLat([activePoint.lng, activePoint.lat])
                    .addTo(map);
            } else {
                activeMarkerRef.current.setLngLat([activePoint.lng, activePoint.lat]);
            }
        } catch {
            // Ignore
        }
    }, [activePoint]);

    const fallbackRoutes: RouteLine[] = useMemo(() => {
        if (!ends) return [];
        return [{
            from: ends.from,
            to: ends.to,
            count: 1,
            label: `${originCode} → ${destCode}`,
            path: flight.plannedRoutePath,
        }];
    }, [ends, flight.plannedRoutePath, originCode, destCode]);

    const fallbackTrackSegments = useMemo(
        () => segments.map(segment => segment.map(p => [p.lng, p.lat] as [number, number])),
        [segments]
    );

    const legendKind = presentation.kind === 'estimated' ? 'geodesic' : presentation.kind;

    return (
        <div
            data-testid="flight-detail-map"
            className={cn('relative flex h-full w-full flex-col overflow-hidden bg-rp-inset', className)}
        >
            {/* Top floating map controls & path honesty legend */}
            <div className="pointer-events-none absolute inset-x-3 top-3 z-raised flex flex-wrap items-center justify-between gap-2">
                <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
                    <RouteLegendChip kind={legendKind} className="bg-rp-surface/90 backdrop-blur-sm rp-shadow-soft" />
                    {presentation.coverageRatio !== null ? (
                        <span className="rp-tabular rounded-full bg-rp-surface/90 px-2.5 py-1 text-2xs font-semibold text-rp-ink backdrop-blur-sm rp-shadow-soft">
                            {Math.round(presentation.coverageRatio * 100)}% track
                            {presentation.gapCount > 0 ? ` · ${presentation.gapCount} gap${presentation.gapCount > 1 ? 's' : ''}` : ''}
                        </span>
                    ) : null}
                </div>

                <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
                    {canWebGL && !mapFailed ? (
                        <div role="group" aria-label="Basemap style" className="flex rounded-full bg-rp-surface/90 p-0.5 backdrop-blur-sm rp-shadow-soft">
                            {(['street', 'dark', 'satellite'] as BasemapChoice[]).map(opt => (
                                <button
                                    key={opt}
                                    type="button"
                                    onClick={() => setBasemap(opt)}
                                    className={cn(
                                        'min-h-8 rounded-full px-2.5 text-2xs font-semibold capitalize transition-colors',
                                        basemap === opt ? 'bg-rp-ink text-rp-on-ink' : 'text-rp-muted hover:text-rp-ink'
                                    )}
                                >
                                    {opt}
                                </button>
                            ))}
                        </div>
                    ) : null}
                    {canWebGL && !mapFailed && bounds ? (
                        <button
                            type="button"
                            onClick={fitRoute}
                            aria-label="Fit flight route"
                            className="inline-flex min-h-8 items-center gap-1 rounded-full bg-rp-surface/90 px-2.5 text-2xs font-semibold text-rp-ink backdrop-blur-sm hover:bg-rp-surface rp-shadow-soft"
                        >
                            <ArrowsClockwise size={12} aria-hidden /> Fit
                        </button>
                    ) : null}
                    {onOpenFullMap ? (
                        <button
                            type="button"
                            onClick={onOpenFullMap}
                            className="inline-flex min-h-8 items-center gap-1 rounded-full bg-rp-surface/90 px-2.5 text-2xs font-semibold text-rp-ink backdrop-blur-sm hover:bg-rp-surface rp-shadow-soft"
                        >
                            <MapTrifold size={12} aria-hidden /> Full map
                        </button>
                    ) : null}
                </div>
            </div>

            {/* Instant SVG RoutesMap base layer until MapLibre finishes style load (or permanent fallback when offline/non-WebGL) */}
            {(!canWebGL || mapFailed || !mapReady) ? (
                <div className="flex h-full w-full items-center justify-center bg-rp-canvas p-4 pt-14">
                    <RoutesMap
                        routes={fallbackRoutes}
                        trackSegments={fallbackTrackSegments}
                        dashedRoutes
                        marker={activePoint ? { lng: activePoint.lng, lat: activePoint.lat } : undefined}
                        label={`Flight path ${originCode} to ${destCode}`}
                        maxZoom={48}
                        className="h-full max-h-[320px] w-full"
                    />
                </div>
            ) : null}
            {canWebGL && !mapFailed ? (
                <div
                    ref={containerRef}
                    className={cn('h-full w-full transition-opacity duration-200', mapReady ? 'opacity-100' : 'pointer-events-none absolute inset-0 opacity-0')}
                    aria-label={`Interactive flight path map ${originCode} to ${destCode}`}
                />
            ) : null}

            {/* Bottom telemetry readout bar when Track Explorer scrubber is active */}
            {activePoint ? (
                <div className="pointer-events-none absolute inset-x-3 bottom-3 z-raised flex justify-start">
                    <div className="pointer-events-auto inline-flex flex-wrap items-center gap-3 rounded-rp-card border border-rp-line bg-rp-surface/95 px-3 py-2 text-xs text-rp-ink backdrop-blur-sm rp-shadow-soft">
                        <span className="inline-flex items-center gap-1 font-semibold text-av-early">
                            <Compass size={13} aria-hidden />
                            Point {activePoint.index + 1}
                        </span>
                        <span className="rp-tabular text-rp-muted">
                            {activePoint.lat.toFixed(2)}°, {activePoint.lng.toFixed(2)}°
                        </span>
                        {activePoint.altitudeM !== null ? (
                            <span className="rp-tabular font-medium">
                                {Math.round(activePoint.altitudeM).toLocaleString()} m ({Math.round(activePoint.altitudeM * 3.28084).toLocaleString()} ft)
                            </span>
                        ) : null}
                        {activePoint.speedKmh !== null ? (
                            <span className="rp-tabular font-medium">{activePoint.speedKmh} km/h</span>
                        ) : null}
                        {activePoint.elapsedMin !== null ? (
                            <span className="rp-tabular text-rp-muted">+{activePoint.elapsedMin}m</span>
                        ) : null}
                    </div>
                </div>
            ) : null}
        </div>
    );
};
