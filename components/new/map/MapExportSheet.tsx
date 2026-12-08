import React, { useEffect, useMemo, useState } from 'react';
import SwipeTabs from '../../kokonutui/swipe-tabs';
import { RpChip, RpSection, RpSheet, RpToggle } from '../ui';
import {
    Camera, Check, Copy, DownloadSimple, FileText, Globe, Lock, Sparkle, Trash, WarningCircle,
} from '../../ui/hugeicons';
import type { MapAnnotation } from '../../../utils/mapAnnotations';
import type { MapModel } from './mapModel';
import type { MapAppearanceSettings } from '../../../types/mapAppearance';
import type { MapWorkspaceMode } from '../../../utils/mapModes';
import {
    checkBasemapExportable,
    DEFAULT_MAP_EXPORT_OPTIONS,
    exportMapToGeoJSON,
    exportMapToGPX,
    exportMapToKML,
    summarizeExportPreview,
    triggerFileDownload,
    type MapExportFormat,
    type MapExportOptions,
} from '../../../utils/mapExports';
import type { SnapshotAspect, SnapshotCaptureOptions, SnapshotCaptureResult } from '../../../utils/mapSnapshot';
import { formatBytes } from '../../../utils/mapResilience';
import {
    buildShareableMapSnapshot,
    createMapShare,
    listMapShares,
    revokeMapShare,
    sharedMapUrlFor,
    type MapShareRecord,
} from '../../../utils/sharedMap';
import { dataService } from '../../../services/mockDb';
import { formatDate } from '../../../utils/formatters';

export interface MapExportSheetProps {
    open: boolean;
    onClose: () => void;
    topOffset: number;
    model: MapModel;
    annotations: MapAnnotation[];
    mode: MapWorkspaceMode;
    visitedCountryCodes: string[];
    effectiveBasemap: MapAppearanceSettings['basemap'];
    isDark: boolean;
    privateShareUrl: string;
    onSwitchBasemap?: (basemap: 'liberty' | 'dark') => void;
    onCaptureSnapshot: (opts: SnapshotCaptureOptions) => Promise<SnapshotCaptureResult>;
}

const ASPECTS: Array<{ id: SnapshotAspect; label: string }> = [
    { id: 'current', label: 'Current view' },
    { id: '16:9', label: '16:9 wide' },
    { id: '4:3', label: '4:3 frame' },
    { id: '1:1', label: '1:1 square' },
];

export const MapExportSheet: React.FC<MapExportSheetProps> = ({
    open,
    onClose,
    topOffset,
    model,
    annotations,
    mode,
    visitedCountryCodes,
    effectiveBasemap,
    isDark,
    privateShareUrl,
    onSwitchBasemap,
    onCaptureSnapshot,
}) => {
    const [tab, setTab] = useState<'snapshot' | 'data' | 'share'>('snapshot');

    // Snapshot state
    const [snapTitle, setSnapTitle] = useState('WanderGrid Travel Map');
    const [snapAspect, setSnapAspect] = useState<SnapshotAspect>('16:9');
    const [includeLegend, setIncludeLegend] = useState(true);
    const [capturing, setCapturing] = useState(false);
    const [snapError, setSnapError] = useState<string | null>(null);
    const [snapPreviewUrl, setSnapPreviewUrl] = useState<string | null>(null);

    // Data export state
    const [format, setFormat] = useState<MapExportFormat>('geojson');
    const [exportOpts, setExportOpts] = useState<MapExportOptions>(DEFAULT_MAP_EXPORT_OPTIONS);

    // Sharing state
    const dbConnected = dataService.isDatabaseMode();
    const [copiedPrivate, setCopiedPrivate] = useState(false);
    const [shareTitle, setShareTitle] = useState('My Travel Snapshot');
    const [redactPublic, setRedactPublic] = useState(true);
    const [includePlaceLabels, setIncludePlaceLabels] = useState(false);
    const [expiresDays, setExpiresDays] = useState<7 | 30 | 90>(30);
    const [shares, setShares] = useState<MapShareRecord[]>([]);
    const [creatingShare, setCreatingShare] = useState(false);
    const [shareError, setShareError] = useState<string | null>(null);
    const [copiedToken, setCopiedToken] = useState<string | null>(null);

    useEffect(() => {
        if (!open || !dbConnected) return;
        listMapShares().then(setShares).catch(() => undefined);
    }, [open, dbConnected]);

    const basemapStatus = useMemo(() => checkBasemapExportable(effectiveBasemap), [effectiveBasemap]);
    const preview = useMemo(
        () => open && tab === 'data' ? summarizeExportPreview(model, annotations, exportOpts) : null,
        [open, tab, model, annotations, exportOpts],
    );

    const handleCapture = async () => {
        setCapturing(true);
        setSnapError(null);
        const subtitle = `${model.totals.routes.toLocaleString('en-US')} journeys · ${model.totals.distanceKm.toLocaleString('en-US')} km`;
        const res = await onCaptureSnapshot({
            title: snapTitle,
            subtitle,
            aspect: snapAspect,
            includeLegend,
            attribution: basemapStatus.attribution,
            isDark,
        });
        setCapturing(false);
        if (res.ok) {
            setSnapPreviewUrl(res.dataUrl);
        } else {
            setSnapPreviewUrl(null);
            setSnapError(res.message);
        }
    };

    const handleDownloadSnapshot = () => {
        if (!snapPreviewUrl) return;
        const a = document.createElement('a');
        a.href = snapPreviewUrl;
        a.download = `wandergrid-map-${new Date().toISOString().slice(0, 10)}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
    };

    const handleDownloadData = () => {
        const day = new Date().toISOString().slice(0, 10);
        if (format === 'geojson') {
            triggerFileDownload(`wandergrid-map-${day}.geojson`, exportMapToGeoJSON(model, annotations, exportOpts), 'application/geo+json');
        } else if (format === 'kml') {
            triggerFileDownload(`wandergrid-map-${day}.kml`, exportMapToKML(model, annotations, exportOpts), 'application/vnd.google-earth.kml+xml');
        } else {
            triggerFileDownload(`wandergrid-map-${day}.gpx`, exportMapToGPX(model, annotations, exportOpts), 'application/gpx+xml');
        }
    };

    const handleCreatePublicShare = async () => {
        setCreatingShare(true);
        setShareError(null);
        try {
            const snap = buildShareableMapSnapshot(model, {
                title: shareTitle,
                mode,
                countries: visitedCountryCodes,
                redactPrecise: redactPublic,
                includePlaceLabels: !redactPublic && includePlaceLabels,
            });
            const created = await createMapShare(snap, expiresDays);
            setShares(prev => [created, ...prev]);
        } catch (err: any) {
            setShareError(err?.message || 'Could not create public share link.');
        } finally {
            setCreatingShare(false);
        }
    };

    const handleRevoke = async (token: string) => {
        try {
            await revokeMapShare(token);
            setShares(prev => prev.filter(s => s.token !== token));
        } catch (err: any) {
            setShareError(err?.message || 'Could not revoke link.');
        }
    };

    const snapshotTab = (
        <div className="flex flex-col gap-4 py-2">
            {!basemapStatus.exportable ? (
                <div className="space-y-2 rounded-rp-tile border border-rp-line bg-rp-inset p-3 text-xs">
                    <p className="flex items-start gap-2 font-medium text-rp-rust">
                        <WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden />
                        <span>{basemapStatus.reason}</span>
                    </p>
                    {onSwitchBasemap && basemapStatus.fallbackBasemap ? (
                        <button
                            type="button"
                            onClick={() => onSwitchBasemap(basemapStatus.fallbackBasemap!)}
                            className="min-h-11 rounded-full bg-rp-surface px-4 text-xs font-medium text-rp-ink ring-1 ring-rp-line hover:bg-rp-line"
                        >
                            Switch to open {basemapStatus.fallbackBasemap === 'dark' ? 'Dark' : 'Streets'} basemap
                        </button>
                    ) : null}
                </div>
            ) : null}

            <div className="space-y-2">
                <label htmlFor="snap-title" className="block text-xs font-medium text-rp-muted">Snapshot title</label>
                <input
                    id="snap-title"
                    type="text"
                    value={snapTitle}
                    onChange={e => setSnapTitle(e.target.value)}
                    className="min-h-11 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                />
            </div>

            <div className="space-y-2">
                <span className="block text-xs font-medium text-rp-muted">Frame aspect ratio</span>
                <div className="flex flex-wrap gap-1.5">
                    {ASPECTS.map(a => (
                        <RpChip key={a.id} selected={snapAspect === a.id} onClick={() => setSnapAspect(a.id)}>
                            {a.label}
                        </RpChip>
                    ))}
                </div>
            </div>

            <RpToggle
                icon={Globe}
                label="Attribution & legend bar"
                hint="Required OpenStreetMap / provider credits on exported PNG"
                checked={includeLegend}
                onChange={setIncludeLegend}
            />

            <button
                type="button"
                disabled={capturing || !basemapStatus.exportable}
                onClick={handleCapture}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-rp-ink px-5 text-xs font-medium text-rp-on-ink hover:bg-rp-ink/90 disabled:opacity-40"
            >
                <Camera size={15} aria-hidden />
                {capturing ? 'Rendering snapshot…' : 'Render PNG preview'}
            </button>

            {snapError ? <p className="text-xs text-rp-rust">{snapError}</p> : null}

            {snapPreviewUrl ? (
                <div className="space-y-2 rounded-rp-tile border border-rp-line bg-rp-inset p-3">
                    <img src={snapPreviewUrl} alt="Map PNG snapshot preview" className="w-full rounded-rp-inset border border-rp-line" />
                    <button
                        type="button"
                        onClick={handleDownloadSnapshot}
                        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-rp-surface px-4 text-xs font-medium text-rp-ink ring-1 ring-rp-line hover:bg-rp-line"
                    >
                        <DownloadSimple size={15} aria-hidden />
                        Download PNG image
                    </button>
                </div>
            ) : null}

            <div className="rounded-rp-tile bg-rp-inset p-3 text-2xs leading-relaxed text-rp-muted">
                <p className="font-semibold text-rp-ink">Video replay export (Deferred)</p>
                <p className="mt-0.5">
                    Animated video export is deferred until offline WebCodecs frame encoding resolves cross-origin tile tainting and mobile memory limits without cloud encoding (see <code className="text-rp-ink">docs/MAP_VIDEO_EXPORT_FEASIBILITY.md</code>).
                </p>
            </div>
        </div>
    );

    const dataTab = preview && (
        <div className="flex flex-col gap-4 py-2">
            <div className="space-y-2">
                <span className="block text-xs font-medium text-rp-muted">Export format</span>
                <div className="flex flex-wrap gap-1.5">
                    {([
                        ['geojson', 'GeoJSON (RFC 7946)'],
                        ['kml', 'KML 2.2 (Google Earth)'],
                        ['gpx', 'GPX 1.1 (Tracks & Waypoints)'],
                    ] as [MapExportFormat, string][]).map(([id, label]) => (
                        <RpChip key={id} selected={format === id} onClick={() => setFormat(id)}>
                            {label}
                        </RpChip>
                    ))}
                </div>
            </div>

            <RpSection icon={FileText} title="Included geometry & privacy redaction">
                <RpToggle
                    icon={Globe}
                    label="Routes & tracks"
                    checked={exportOpts.includeRoutes}
                    onChange={v => setExportOpts(o => ({ ...o, includeRoutes: v }))}
                />
                <RpToggle
                    icon={Globe}
                    label="Places & airports"
                    checked={exportOpts.includePlaces}
                    onChange={v => setExportOpts(o => ({ ...o, includePlaces: v }))}
                />
                <RpToggle
                    icon={Sparkle}
                    label="Personal annotations"
                    checked={exportOpts.includeAnnotations}
                    onChange={v => setExportOpts(o => ({ ...o, includeAnnotations: v }))}
                />
                <RpToggle
                    icon={Lock}
                    label="Redact precise coordinates"
                    hint="Round points (~11 km) & omit recorded GPS tracks"
                    checked={exportOpts.redactPreciseLocations}
                    onChange={v => setExportOpts(o => ({ ...o, redactPreciseLocations: v }))}
                />
                <RpToggle
                    icon={Lock}
                    label="Redact travel dates"
                    checked={exportOpts.redactDates}
                    onChange={v => setExportOpts(o => ({ ...o, redactDates: v }))}
                />
                <RpToggle
                    icon={Lock}
                    label="Redact airlines, trip names & notes"
                    checked={exportOpts.redactIdentifiers}
                    onChange={v => setExportOpts(o => ({ ...o, redactIdentifiers: v }))}
                />
            </RpSection>

            <div className="rounded-rp-tile bg-rp-inset p-3 text-xs space-y-1">
                <p className="font-medium text-rp-ink">
                    Preview: {preview.routesCount} routes ({preview.recordedTracksCount} GPX/recorded), {preview.placesCount} places, {preview.annotationsCount} notes · ~{formatBytes(preview.approxBytes)}
                </p>
                {preview.redactedFields.length > 0 ? (
                    <p className="text-2xs text-rp-muted">Redacted: {preview.redactedFields.join(' · ')}</p>
                ) : (
                    <p className="text-2xs text-rp-muted">Private local file download. Never shared publicly without opt-in.</p>
                )}
            </div>

            <button
                type="button"
                disabled={preview.routesCount === 0 && preview.placesCount === 0 && preview.annotationsCount === 0}
                onClick={handleDownloadData}
                className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-rp-ink px-5 text-xs font-medium text-rp-on-ink hover:bg-rp-ink/90 disabled:opacity-40"
            >
                <DownloadSimple size={15} aria-hidden />
                Download .{format}
            </button>
        </div>
    );

    const shareTab = (
        <div className="flex flex-col gap-5 py-2">
            <RpSection icon={Lock} title="Private workspace link">
                <p className="py-1 text-xs text-rp-muted">
                    Works only for authenticated workspace members viewing your current map mode and selection.
                </p>
                <button
                    type="button"
                    onClick={async () => {
                        try { await navigator.clipboard.writeText(privateShareUrl); setCopiedPrivate(true); setTimeout(() => setCopiedPrivate(false), 1800); } catch { /* clipboard unavailable */ }
                    }}
                    className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-rp-surface px-4 text-xs font-medium text-rp-ink ring-1 ring-rp-line hover:bg-rp-inset"
                >
                    {copiedPrivate ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                    {copiedPrivate ? 'Copied private map link' : 'Copy private map link'}
                </button>
            </RpSection>

            <RpSection icon={Globe} title="Public read-only snapshot (Opt-in)">
                {!dbConnected ? (
                    <p className="py-2 text-xs text-rp-muted">
                        Public map links require the self-hosted PostgreSQL database backend. Local/Demo mode never publishes data outside your browser.
                    </p>
                ) : (
                    <div className="space-y-3 py-1">
                        <p className="text-2xs text-rp-muted">
                            Generates an immutable sanitized snapshot with its own unguessable 192-bit token (<code className="text-rp-ink">noindex</code>). Live trips, participants, confirmation codes, and GPX tracks are never queried by public links.
                        </p>
                        <input
                            type="text"
                            value={shareTitle}
                            onChange={e => setShareTitle(e.target.value)}
                            aria-label="Public snapshot title"
                            className="min-h-11 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                        />
                        <RpToggle
                            icon={Lock}
                            label="Round coordinates & hide place names"
                            hint="Recommended default: ~11 km grid precision"
                            checked={redactPublic}
                            onChange={setRedactPublic}
                        />
                        {!redactPublic ? (
                            <RpToggle
                                icon={Globe}
                                label="Show place labels in public snapshot"
                                checked={includePlaceLabels}
                                onChange={setIncludePlaceLabels}
                            />
                        ) : null}
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <span className="text-rp-muted">Expires in:</span>
                            {([7, 30, 90] as const).map(d => (
                                <RpChip key={d} selected={expiresDays === d} onClick={() => setExpiresDays(d)}>{d} days</RpChip>
                            ))}
                        </div>
                        {shareError ? <p className="text-xs text-rp-rust">{shareError}</p> : null}
                        <button
                            type="button"
                            disabled={creatingShare}
                            onClick={handleCreatePublicShare}
                            className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-rp-ink px-4 text-xs font-medium text-rp-on-ink hover:bg-rp-ink/90 disabled:opacity-40"
                        >
                            {creatingShare ? 'Publishing snapshot…' : 'Create read-only public snapshot'}
                        </button>

                        {shares.length > 0 ? (
                            <ul className="space-y-1.5 pt-2">
                                {shares.map(s => (
                                    <li key={s.token} className="flex items-center justify-between gap-2 rounded-rp-inset bg-rp-surface px-3 py-2 text-xs">
                                        <div className="min-w-0 flex-1">
                                            <p className="truncate font-medium text-rp-ink">{s.title}</p>
                                            <p className="text-2xs text-rp-muted">
                                                {s.expiresAt ? `Expires ${formatDate(s.expiresAt, 'short-with-year')}` : 'No expiry'}
                                            </p>
                                        </div>
                                        <button
                                            type="button"
                                            aria-label={`Copy link for ${s.title}`}
                                            onClick={async () => {
                                                try { await navigator.clipboard.writeText(sharedMapUrlFor(s.token)); setCopiedToken(s.token); setTimeout(() => setCopiedToken(null), 1500); } catch { /* ignore */ }
                                            }}
                                            className="inline-flex size-11 items-center justify-center rounded-full text-rp-ink hover:bg-rp-inset"
                                        >
                                            {copiedToken === s.token ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                                        </button>
                                        <button
                                            type="button"
                                            aria-label={`Revoke link for ${s.title}`}
                                            onClick={() => handleRevoke(s.token)}
                                            className="inline-flex size-11 items-center justify-center rounded-full text-rp-rust hover:bg-rp-inset"
                                        >
                                            <Trash size={14} aria-hidden />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                    </div>
                )}
            </RpSection>
        </div>
    );

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Export & share map"
            subtitle="PNG snapshots, GIS files, and privacy-first sharing"
            topOffset={topOffset}
            width={440}
        >
            <SwipeTabs
                label="Export and share tabs"
                listClassName="bg-rp-inset"
                value={tab}
                onChange={v => setTab(v as typeof tab)}
                items={[
                    { id: 'snapshot', title: 'Snapshot', icon: Camera, content: snapshotTab },
                    { id: 'data', title: 'Data', icon: FileText, content: dataTab },
                    { id: 'share', title: 'Share', icon: Globe, content: shareTab },
                ]}
            />
        </RpSheet>
    );
};
