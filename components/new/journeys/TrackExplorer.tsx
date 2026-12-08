import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Transport } from '../../../types';
import {
    buildTrackChartSeries,
    deriveTelemetryStats,
    exportObservedTrack,
    parseManualTrackFile,
    validateAndSegmentTrack,
    type FlightTrackPoint,
    type RoutePresentation,
    type TrackChartPoint,
} from '../../../utils/flightTrack';
import { journeyEnds, placeCode } from '../../../utils/journeysModel';
import { RouteLegendChip } from './AviationPrimitives';
import { ArrowLeft, ArrowRight, Compass, DownloadSimple, UploadSimple } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';
import { toast } from '../../../services/toast';

function prefersReducedMotion(): boolean {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false;
    try {
        return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    } catch {
        return false;
    }
}

function downloadTextFile(filename: string, content: string, mime: string) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
}

const TelemetrySvgChart: React.FC<{
    title: string;
    unit: string;
    series: TrackChartPoint[];
    accessor: (p: TrackChartPoint) => number | null;
    activeIndex: number | null;
    onSelectIndex: (idx: number) => void;
    toneClass: string;
}> = ({ title, unit, series, accessor, activeIndex, onSelectIndex, toneClass }) => {
    const width = 420;
    const height = 96;
    const padX = 8;
    const padY = 10;

    const { paths, minVal, maxVal, activeCoord } = useMemo(() => {
        const vals = series.map(accessor).filter((v): v is number => v !== null);
        if (vals.length === 0) return { paths: [] as string[], minVal: 0, maxVal: 0, activeCoord: null as { x: number; y: number } | null };
        const lo = Math.min(...vals);
        const hi = Math.max(...vals);
        const span = hi - lo || 1;
        const maxIdx = Math.max(1, series.length - 1);

        const toX = (i: number) => padX + (i / maxIdx) * (width - padX * 2);
        const toY = (v: number) => height - padY - ((v - lo) / span) * (height - padY * 2);

        const segPaths: string[] = [];
        let curD = '';
        let prevSeg = -1;

        series.forEach((pt, idx) => {
            const v = accessor(pt);
            if (v === null) {
                if (curD) {
                    segPaths.push(curD);
                    curD = '';
                }
                prevSeg = pt.segmentIndex;
                return;
            }
            const x = toX(idx).toFixed(1);
            const y = toY(v).toFixed(1);
            if (!curD || pt.segmentIndex !== prevSeg) {
                if (curD) segPaths.push(curD);
                curD = `M ${x} ${y}`;
            } else {
                curD += ` L ${x} ${y}`;
            }
            prevSeg = pt.segmentIndex;
        });
        if (curD) segPaths.push(curD);

        let marker: { x: number; y: number } | null = null;
        if (activeIndex !== null && series[activeIndex]) {
            const av = accessor(series[activeIndex]);
            if (av !== null) {
                marker = { x: toX(activeIndex), y: toY(av) };
            }
        }

        return { paths: segPaths, minVal: lo, maxVal: hi, activeCoord: marker };
    }, [series, accessor, activeIndex]);

    const handleSvgClick = (e: React.MouseEvent<SVGSVGElement>) => {
        if (series.length < 2) return;
        const rect = e.currentTarget.getBoundingClientRect();
        if (!rect.width) return;
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        const idx = Math.round(ratio * (series.length - 1));
        onSelectIndex(idx);
    };

    return (
        <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3">
            <div className="mb-1.5 flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-rp-ink">{title}</span>
                <span className="rp-tabular text-2xs text-rp-muted">
                    {minVal.toLocaleString()}–{maxVal.toLocaleString()} {unit}
                </span>
            </div>
            <svg
                viewBox={`0 0 ${width} ${height}`}
                onClick={handleSvgClick}
                role="img"
                aria-label={`${title} telemetry profile (${minVal} to ${maxVal} ${unit})`}
                className={cn('h-24 w-full cursor-pointer select-none', toneClass)}
            >
                <line x1={padX} y1={height - padY} x2={width - padX} y2={height - padY} stroke="currentColor" strokeOpacity="0.12" strokeWidth="1" />
                {paths.map((d, i) => (
                    <path key={i} d={d} fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
                ))}
                {activeCoord ? (
                    <>
                        <line x1={activeCoord.x} y1={padY / 2} x2={activeCoord.x} y2={height - padY} stroke="currentColor" strokeOpacity="0.35" strokeDasharray="3 3" />
                        <circle cx={activeCoord.x} cy={activeCoord.y} r="4.5" fill="currentColor" />
                    </>
                ) : null}
            </svg>
        </div>
    );
};

export const TrackExplorer: React.FC<{
    flight: Transport;
    segments: FlightTrackPoint[][];
    presentation: RoutePresentation;
    activeIndex: number | null;
    onActivePointChange: (pt: TrackChartPoint | null, index: number | null) => void;
    onSaveDetails?: (patch: Partial<Transport>) => Promise<void>;
}> = ({ flight, segments, presentation, activeIndex, onActivePointChange, onSaveDetails }) => {
    const fileInputRef = useRef<HTMLInputElement | null>(null);
    const [playing, setPlaying] = useState(false);
    const [importError, setImportError] = useState<string | null>(null);
    const reducedMotion = useMemo(() => prefersReducedMotion(), []);

    const series = useMemo(() => buildTrackChartSeries(segments), [segments]);
    const stats = useMemo(() => deriveTelemetryStats(segments), [segments]);
    const ends = useMemo(() => journeyEnds(flight), [flight]);

    const currentIdx = activeIndex !== null && activeIndex >= 0 && activeIndex < series.length ? activeIndex : 0;
    const currentPoint = series.length > 0 ? series[currentIdx] : null;

    useEffect(() => {
        setPlaying(false);
    }, [flight.id, segments.length]);

    useEffect(() => {
        if (!playing || reducedMotion || series.length < 2) return;
        const timer = window.setInterval(() => {
            onActivePointChange(
                series[currentIdx + 1 >= series.length ? 0 : currentIdx + 1],
                currentIdx + 1 >= series.length ? 0 : currentIdx + 1
            );
            if (currentIdx + 1 >= series.length) {
                setPlaying(false);
            }
        }, 120);
        return () => window.clearInterval(timer);
    }, [playing, reducedMotion, series, currentIdx, onActivePointChange]);

    const handleUploadFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file || !onSaveDetails) return;
        setImportError(null);

        if (file.size > 2 * 1024 * 1024) {
            setImportError('Choose a GPX, KML or GeoJSON file under 2 MB.');
            return;
        }

        try {
            const parsed = parseManualTrackFile(await file.text(), file.name);
            if (parsed.length > 5_000) {
                setImportError('Choose a track with at most 5,000 points.');
                return;
            }
            const validated = validateAndSegmentTrack(parsed, ends?.from ?? null, ends?.to ?? null);
            if (!validated.segments.some(segment => segment.length >= 2)) {
                setImportError('No valid track segment found in the uploaded file.');
                return;
            }
            await onSaveDetails({
                track: validated.flatLonLat,
                trackTelemetry: validated.segments.flat(),
                trackMetadata: {
                    source: 'manual_import',
                    coverageRatio: validated.coverageRatio,
                    isPartial: validated.isPartial,
                    segmentCount: validated.segments.length,
                    actualDistanceKm: validated.actualDistanceKm,
                    importedAt: new Date().toISOString(),
                },
            });
            toast.success(`Saved ${validated.pointCount} observed track points`);
        } catch {
            setImportError('Could not read or save this track. Try again.');
        }
    };

    const handleExport = (format: 'gpx' | 'kml' | 'geojson') => {
        if (segments.length === 0) return;
        const content = exportObservedTrack(segments, format, {
            identifier: flight.identifier,
            origin: placeCode(flight.origin, flight.mode),
            destination: placeCode(flight.destination, flight.mode),
        });
        const base = `${flight.identifier || 'flight'}-${placeCode(flight.origin, flight.mode)}-${placeCode(flight.destination, flight.mode)}`
            .toLowerCase()
            .replace(/[^a-z0-9-]+/g, '-');
        const mime = format === 'geojson' ? 'application/geo+json' : 'application/xml';
        downloadTextFile(`${base}.${format}`, content, mime);
    };

    const legendKind = presentation.kind === 'estimated' ? 'geodesic' : presentation.kind;

    return (
        <div className="flex flex-col gap-4" data-testid="track-explorer">
            {/* Classification + upload trigger */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-rp-card border border-rp-line bg-rp-inset/40 p-3">
                <div className="flex flex-wrap items-center gap-2">
                    <RouteLegendChip kind={legendKind} />
                    {presentation.gapCount > 0 ? (
                        <span className="rp-tabular rounded-full bg-rp-ochre/15 px-2.5 py-0.5 text-2xs font-semibold text-rp-ochre">
                            {presentation.gapCount} gap{presentation.gapCount > 1 ? 's' : ''} preserved
                        </span>
                    ) : null}
                </div>
                {onSaveDetails ? (
                    <>
                        <input
                            ref={fileInputRef}
                            type="file"
                            accept=".gpx,.kml,.geojson,.json"
                            onChange={e => void handleUploadFile(e)}
                            className="sr-only"
                            aria-label="Import observed track file"
                        />
                        <button
                            type="button"
                            onClick={() => fileInputRef.current?.click()}
                            className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-rp-surface px-3 text-xs font-semibold text-rp-ink hover:bg-rp-inset rp-shadow-soft"
                        >
                            <UploadSimple size={14} aria-hidden /> Import GPX / KML / GeoJSON
                        </button>
                    </>
                ) : null}
            </div>

            {importError ? (
                <p role="alert" className="rounded-rp-inset bg-rp-rust/10 px-3 py-2 text-xs font-medium text-rp-rust">
                    {importError}
                </p>
            ) : null}

            {series.length === 0 ? (
                <div className="rounded-rp-card border border-dashed border-rp-line p-5 text-center">
                    <Compass size={22} className="mx-auto mb-2 text-rp-muted" aria-hidden />
                    <p className="text-sm font-semibold text-rp-ink">No recorded ADS-B or GPX track on file</p>
                    <p className="mt-1 text-xs text-rp-muted">
                        The map shows a {presentation.kind === 'planned' ? 'filed route' : 'great-circle estimate'} until recorded telemetry is captured or imported.
                    </p>
                </div>
            ) : (
                <>
                    {/* Summary telemetry KPIs */}
                    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                        <div className="rounded-rp-inset bg-rp-inset/60 p-2.5">
                            <dt className="text-2xs font-semibold uppercase tracking-wide text-rp-muted">Observed Span</dt>
                            <dd className="rp-tabular mt-0.5 text-sm font-bold text-rp-ink">
                                {stats.observedDistanceKm !== null ? `${stats.observedDistanceKm.toLocaleString()} km` : '—'}
                            </dd>
                        </div>
                        <div className="rounded-rp-inset bg-rp-inset/60 p-2.5">
                            <dt className="text-2xs font-semibold uppercase tracking-wide text-rp-muted">Max Altitude</dt>
                            <dd className="rp-tabular mt-0.5 text-sm font-bold text-rp-ink">
                                {stats.maxAltitudeM !== null ? `${stats.maxAltitudeM.toLocaleString()} m` : 'Not recorded'}
                            </dd>
                        </div>
                        <div className="rounded-rp-inset bg-rp-inset/60 p-2.5">
                            <dt className="text-2xs font-semibold uppercase tracking-wide text-rp-muted">
                                {stats.speedSource === 'reported' ? 'Peak Speed' : stats.speedSource === 'derived' ? 'Derived Peak' : 'Speed'}
                            </dt>
                            <dd className="rp-tabular mt-0.5 text-sm font-bold text-rp-ink">
                                {stats.maxSpeedKmh !== null ? `${stats.maxSpeedKmh} km/h` : 'Not recorded'}
                            </dd>
                        </div>
                        <div className="rounded-rp-inset bg-rp-inset/60 p-2.5">
                            <dt className="text-2xs font-semibold uppercase tracking-wide text-rp-muted">Track Points</dt>
                            <dd className="rp-tabular mt-0.5 text-sm font-bold text-rp-ink">
                                {stats.pointCount} ({stats.segmentCount} seg{stats.segmentCount > 1 ? 's' : ''})
                            </dd>
                        </div>
                    </dl>

                    {stats.isCoordinateOnly ? (
                        <div className="rounded-rp-card border border-rp-line bg-rp-inset/40 px-3 py-2.5 text-xs text-rp-muted">
                            Coordinate-only track — altitude, speed, and timestamps were not supplied in this track source and are omitted rather than estimated.
                        </div>
                    ) : null}

                    {/* Scrubber + Replay Controls */}
                    <div className="flex flex-col gap-2 rounded-rp-card border border-rp-line bg-rp-surface p-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    disabled={reducedMotion || series.length < 2}
                                    onClick={() => setPlaying(p => !p)}
                                    className={cn(
                                        'inline-flex min-h-9 items-center rounded-full px-3 text-xs font-semibold transition-colors',
                                        reducedMotion
                                            ? 'cursor-not-allowed bg-rp-inset text-rp-muted'
                                            : 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90'
                                    )}
                                >
                                    {reducedMotion ? 'Auto-replay off (reduced motion)' : playing ? 'Pause replay' : 'Play track'}
                                </button>
                                <button
                                    type="button"
                                    aria-label="Previous track point"
                                    onClick={() => {
                                        const next = Math.max(0, currentIdx - 1);
                                        onActivePointChange(series[next], next);
                                    }}
                                    className="inline-flex size-9 items-center justify-center rounded-full bg-rp-inset text-rp-ink hover:bg-rp-line"
                                >
                                    <ArrowLeft size={14} />
                                </button>
                                <button
                                    type="button"
                                    aria-label="Next track point"
                                    onClick={() => {
                                        const next = Math.min(series.length - 1, currentIdx + 1);
                                        onActivePointChange(series[next], next);
                                    }}
                                    className="inline-flex size-9 items-center justify-center rounded-full bg-rp-inset text-rp-ink hover:bg-rp-line"
                                >
                                    <ArrowRight size={14} />
                                </button>
                            </div>
                            {currentPoint ? (
                                <span className="rp-tabular text-xs font-medium text-rp-ink">
                                    #{currentPoint.index + 1}/{series.length} · {currentPoint.distanceKm} km
                                    {currentPoint.elapsedMin !== null ? ` · +${currentPoint.elapsedMin}m` : ''}
                                </span>
                            ) : null}
                        </div>

                        <label className="flex flex-col gap-1">
                            <span className="sr-only">Scrub flight track position</span>
                            <input
                                type="range"
                                min={0}
                                max={Math.max(0, series.length - 1)}
                                value={currentIdx}
                                onChange={e => {
                                    const idx = Number(e.target.value);
                                    setPlaying(false);
                                    onActivePointChange(series[idx] || null, idx);
                                }}
                                className="w-full accent-av-early"
                            />
                        </label>
                    </div>

                    {/* Interactive Charts (only when real altitude/speed exists) */}
                    {stats.hasAltitude ? (
                        <TelemetrySvgChart
                            title="Altitude Profile"
                            unit="m"
                            series={series}
                            accessor={p => p.altitudeM}
                            activeIndex={currentIdx}
                            onSelectIndex={idx => onActivePointChange(series[idx] || null, idx)}
                            toneClass="text-av-early"
                        />
                    ) : null}

                    {stats.hasSpeed ? (
                        <TelemetrySvgChart
                            title={stats.speedSource === 'reported' ? 'Ground Speed Profile' : 'Derived Ground Speed'}
                            unit="km/h"
                            series={series}
                            accessor={p => p.speedKmh}
                            activeIndex={currentIdx}
                            onSelectIndex={idx => onActivePointChange(series[idx] || null, idx)}
                            toneClass="text-rp-sea"
                        />
                    ) : null}

                    {/* Screen-reader accessible telemetry summary */}
                    <table className="sr-only">
                        <caption>Flight telemetry checkpoints</caption>
                        <thead>
                            <tr>
                                <th>Point</th>
                                <th>Latitude</th>
                                <th>Longitude</th>
                                <th>Altitude m</th>
                                <th>Speed km/h</th>
                            </tr>
                        </thead>
                        <tbody>
                            {series.filter((_, i) => i === 0 || i === series.length - 1 || i % Math.max(1, Math.floor(series.length / 8)) === 0).map(pt => (
                                <tr key={pt.index}>
                                    <td>{pt.index + 1}</td>
                                    <td>{pt.lat.toFixed(3)}</td>
                                    <td>{pt.lng.toFixed(3)}</td>
                                    <td>{pt.altitudeM ?? 'N/A'}</td>
                                    <td>{pt.speedKmh ?? 'N/A'}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>

                    {/* Discrete-segment Export */}
                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rp-line pt-3">
                        <span className="text-xs font-medium text-rp-muted">Export observed track</span>
                        <div className="flex flex-wrap gap-1.5">
                            {(['gpx', 'kml', 'geojson'] as const).map(fmt => (
                                <button
                                    key={fmt}
                                    type="button"
                                    onClick={() => handleExport(fmt)}
                                    className="inline-flex min-h-9 items-center gap-1 rounded-full bg-rp-inset px-3 text-xs font-semibold uppercase text-rp-ink hover:bg-rp-line"
                                >
                                    <DownloadSimple size={13} aria-hidden /> {fmt}
                                </button>
                            ))}
                        </div>
                    </div>
                </>
            )}
        </div>
    );
};
