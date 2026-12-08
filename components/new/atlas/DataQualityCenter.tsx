import React, { useMemo, useState } from 'react';
import {
    Check, DownloadSimple, Globe, Lock, MagnifyingGlass, MapPin, ShieldCheck,
    Sparkle, Stack, UploadSimple, WarningCircle,
} from '../../ui/hugeicons';
import type { AtlasData } from '../../../hooks/useAtlasData';
import { planLegacyAtlasMigration, applyLegacyAtlasMigration } from '../../../utils/atlasVisitEngine';
import { ATLAS_PROVIDER_REGISTRY } from '../../../utils/atlasProviders';
import {
    exportAtlasCsv,
    exportAtlasJson,
    parseAtlasImport,
    type AtlasImportFormat,
} from '../../../utils/atlasImportExport';
import { RpChip, RpSheet } from '../ui';
import { toast } from '../../../services/toast';
import { cn } from '../../../utils/cn';

type QualityTab = 'health' | 'migration' | 'io' | 'providers';

export interface DataQualityCenterProps {
    open: boolean;
    onClose: () => void;
    data: AtlasData;
    onOpenScan: () => void;
    onOpenMerge: () => void;
    onOpenFindNames: () => void;
    onOpenBackfill: () => void;
}

export const DataQualityCenter: React.FC<DataQualityCenterProps> = ({
    open,
    onClose,
    data,
    onOpenScan,
    onOpenMerge,
    onOpenFindNames,
    onOpenBackfill,
}) => {
    const [tab, setTab] = useState<QualityTab>('health');
    const [includePrivateExport, setIncludePrivateExport] = useState(false);
    const [importFormat, setImportFormat] = useState<AtlasImportFormat>('json');
    const [importText, setImportText] = useState('');
    const [applying, setApplying] = useState(false);
    const [migrating, setMigrating] = useState(false);

    const migrationPreview = useMemo(
        () => planLegacyAtlasMigration(data.visited),
        [data.visited],
    );

    const importPreview = useMemo(
        () => (importText.trim() ? parseAtlasImport(importText, importFormat, data.visited) : null),
        [importText, importFormat, data.visited],
    );

    const rejectionCount = useMemo(
        () => data.visited.reduce((sum, v) => sum + Object.keys(v.rejectionFingerprints || {}).length, 0),
        [data.visited],
    );

    const undatedCount = useMemo(
        () => data.visitedCountries.filter(c => !c.visitDate && !(c.visitEvents || []).some(e => e.startDate)).length,
        [data.visitedCountries],
    );

    const triggerDownload = (content: string, filename: string, mime: string) => {
        const blob = new Blob([content], { type: mime });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const lower = file.name.toLowerCase();
        if (lower.endsWith('.csv')) setImportFormat('csv');
        else if (lower.endsWith('.geojson')) setImportFormat('geojson');
        else if (lower.endsWith('.kml')) setImportFormat('kml');
        else setImportFormat('json');
        const text = await file.text();
        setImportText(text);
    };

    const applyImport = async () => {
        if (!importPreview || importPreview.blockedReason || importPreview.validRecords.length === 0) return;
        setApplying(true);
        try {
            let applied = 0;
            for (const rec of importPreview.validRecords) {
                await data.saveRawItem(rec, false);
                applied += 1;
            }
            toast.success(`Imported ${applied} record${applied === 1 ? '' : 's'} (${importPreview.duplicates.length} duplicates skipped).`);
            setImportText('');
        } finally {
            setApplying(false);
        }
    };

    const applyMigration = async () => {
        if (migrationPreview.report.migratedCount === 0) return;
        setMigrating(true);
        try {
            const { migrated } = applyLegacyAtlasMigration(data.visited);
            const origById = new Map(data.visited.map(v => [v.id, v]));
            for (const rec of migrated) {
                const orig = origById.get(rec.id);
                if (!orig || orig.atlasSchemaVersion !== rec.atlasSchemaVersion) {
                    await data.saveRawItem(rec, true);
                }
            }
            toast.success(`Migrated ${migrationPreview.report.migratedCount} legacy record(s) losslessly.`);
        } finally {
            setMigrating(false);
        }
    };

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Atlas Data Quality Center"
            subtitle="Reconciliation, legacy migration dry-run, structured import/export, and source policy"
            width={600}
        >
            <div className="space-y-4">
                <div className="flex flex-wrap gap-1.5 border-b border-rp-line pb-3" role="tablist">
                    {([
                        ['health', 'Reconciliation'],
                        ['migration', 'Migration Dry-Run'],
                        ['io', 'Import & Export'],
                        ['providers', 'Sources & Policy'],
                    ] as Array<[QualityTab, string]>).map(([id, label]) => (
                        <RpChip key={id} selected={tab === id} onClick={() => setTab(id)}>
                            {label}
                        </RpChip>
                    ))}
                </div>

                {tab === 'health' ? (
                    <div className="space-y-3">
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                            <div className="rounded-rp-inset border border-rp-line bg-rp-inset p-3">
                                <p className="text-xs text-rp-muted">Duplicates</p>
                                <p className="text-lg font-semibold text-rp-ink rp-tabular">{data.cleanup.count}</p>
                            </div>
                            <div className="rounded-rp-inset border border-rp-line bg-rp-inset p-3">
                                <p className="text-xs text-rp-muted">Unnamed places</p>
                                <p className="text-lg font-semibold text-rp-ink rp-tabular">{data.unknownCities.length}</p>
                            </div>
                            <div className="rounded-rp-inset border border-rp-line bg-rp-inset p-3">
                                <p className="text-xs text-rp-muted">Undated countries</p>
                                <p className="text-lg font-semibold text-rp-ink rp-tabular">{undatedCount}</p>
                            </div>
                            <div className="rounded-rp-inset border border-rp-line bg-rp-inset p-3">
                                <p className="text-xs text-rp-muted">Suppressed hits</p>
                                <p className="text-lg font-semibold text-rp-ink rp-tabular">{rejectionCount}</p>
                            </div>
                        </div>

                        <div className="space-y-2">
                            <button
                                type="button"
                                onClick={() => { onClose(); onOpenScan(); }}
                                className="w-full flex items-center justify-between rounded-rp-inset border border-rp-line bg-rp-surface px-4 py-3 text-left text-sm hover:border-rp-ink"
                            >
                                <span className="flex items-center gap-2 font-medium text-rp-ink">
                                    <Sparkle size={16} className="text-at-gold" /> Scan Trips, Stays &amp; Flights for Candidates
                                </span>
                                <span className="text-xs text-rp-muted">Respects rejections</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => { onClose(); onOpenMerge(); }}
                                className="w-full flex items-center justify-between rounded-rp-inset border border-rp-line bg-rp-surface px-4 py-3 text-left text-sm hover:border-rp-ink"
                            >
                                <span className="flex items-center gap-2 font-medium text-rp-ink">
                                    <Stack size={16} className="text-at-emerald" /> Review Duplicate Merge Plan
                                </span>
                                <span className="text-xs font-semibold text-rp-ink rp-tabular">{data.cleanup.count} group(s)</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => { onClose(); onOpenFindNames(); }}
                                className="w-full flex items-center justify-between rounded-rp-inset border border-rp-line bg-rp-surface px-4 py-3 text-left text-sm hover:border-rp-ink"
                            >
                                <span className="flex items-center gap-2 font-medium text-rp-ink">
                                    <MagnifyingGlass size={16} className="text-rp-sea" /> Resolve Unknown City Names
                                </span>
                                <span className="text-xs font-semibold text-rp-ink rp-tabular">{data.unknownCities.length} pending</span>
                            </button>
                            <button
                                type="button"
                                onClick={() => { onClose(); onOpenBackfill(); }}
                                className="w-full flex items-center justify-between rounded-rp-inset border border-rp-line bg-rp-surface px-4 py-3 text-left text-sm hover:border-rp-ink"
                            >
                                <span className="flex items-center gap-2 font-medium text-rp-ink">
                                    <MapPin size={16} className="text-rp-rust" /> Backfill Shared Places Library
                                </span>
                                <span className="text-xs text-rp-muted">Canonical identities</span>
                            </button>
                        </div>
                    </div>
                ) : null}

                {tab === 'migration' ? (
                    <div className="space-y-3">
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset p-4 space-y-2 text-xs">
                            <p className="font-semibold text-sm text-rp-ink">Atlas 2.0 Schema Upgrade Dry-Run (`AT-27`)</p>
                            <p className="text-rp-muted">
                                Preserves unknown dates, legacy statuses, manual notes, wishlist lineage, and UK parent flags without duplicates.
                            </p>
                            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 pt-2">
                                <div><span className="text-rp-muted">Total stored:</span> <strong className="rp-tabular text-rp-ink">{migrationPreview.report.totalStored}</strong></div>
                                <div><span className="text-rp-muted">To upgrade:</span> <strong className="rp-tabular text-at-emerald">{migrationPreview.report.migratedCount}</strong></div>
                                <div><span className="text-rp-muted">Already v2:</span> <strong className="rp-tabular text-rp-ink">{migrationPreview.report.unchangedCount}</strong></div>
                                <div><span className="text-rp-muted">Unknown dates kept:</span> <strong className="rp-tabular text-rp-ink">{migrationPreview.report.preservedUnknownDates}</strong></div>
                                <div><span className="text-rp-muted">Wishlists kept:</span> <strong className="rp-tabular text-rp-ink">{migrationPreview.report.preservedWishlistCount}</strong></div>
                                <div><span className="text-rp-muted">Layovers kept:</span> <strong className="rp-tabular text-rp-ink">{migrationPreview.report.preservedLayoverCount}</strong></div>
                            </div>
                        </div>

                        {migrationPreview.report.migratedCount > 0 ? (
                            <button
                                type="button"
                                disabled={migrating}
                                onClick={applyMigration}
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-at-emerald px-5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40"
                            >
                                <Check size={14} /> {migrating ? 'Upgrading...' : `Upgrade ${migrationPreview.report.migratedCount} legacy record(s)`}
                            </button>
                        ) : (
                            <p className="text-xs text-at-emerald font-medium flex items-center gap-1.5">
                                <Check size={14} /> All stored records are already upgraded to Atlas Schema v2.
                            </p>
                        )}
                    </div>
                ) : null}

                {tab === 'io' ? (
                    <div className="space-y-4">
                        {/* Export Controls */}
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset p-4 space-y-3">
                            <div className="flex items-center justify-between gap-2">
                                <p className="text-sm font-semibold text-rp-ink">Private Structured Export</p>
                                <label className="inline-flex items-center gap-1.5 text-xs text-rp-ink">
                                    <input type="checkbox" checked={includePrivateExport} onChange={e => setIncludePrivateExport(e.target.checked)} />
                                    <Lock size={12} /> Include private records
                                </label>
                            </div>
                            <p className="text-xs text-rp-muted">
                                JSON preserves exact date precision, visit episodes, residence intervals, and wishlist metadata. CSV sanitizes formula prefixes (`= + - @`).
                            </p>
                            <div className="flex flex-wrap gap-2">
                                <button
                                    type="button"
                                    onClick={() => triggerDownload(exportAtlasJson(data.visited, { includePrivate: includePrivateExport, includePrivateNotes: includePrivateExport, ownerId: data.me?.id }), 'wandergrid-atlas-2.0.json', 'application/json')}
                                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-rp-ink px-4 text-xs font-semibold text-rp-on-ink"
                                >
                                    <DownloadSimple size={13} /> Export JSON
                                </button>
                                <button
                                    type="button"
                                    onClick={() => triggerDownload(exportAtlasCsv(data.visited, { includePrivate: includePrivateExport, includePrivateNotes: includePrivateExport, ownerId: data.me?.id }), 'wandergrid-atlas-2.0.csv', 'text/csv;charset=utf-8')}
                                    className="inline-flex min-h-9 items-center gap-1.5 rounded-full border border-rp-line bg-rp-surface px-4 text-xs font-semibold text-rp-ink"
                                >
                                    <DownloadSimple size={13} /> Export CSV
                                </button>
                            </div>
                        </div>

                        {/* Import Dry-Run & Validation */}
                        <div className="rounded-rp-inset border border-rp-line bg-rp-surface p-4 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-sm font-semibold text-rp-ink flex items-center gap-1.5">
                                    <UploadSimple size={14} /> Import with Dry-Run Validation
                                </p>
                                <select
                                    aria-label="Import format"
                                    value={importFormat}
                                    onChange={e => setImportFormat(e.target.value as AtlasImportFormat)}
                                    className="h-8 rounded-lg border border-rp-line bg-rp-inset px-2 text-xs text-rp-ink"
                                >
                                    <option value="json">JSON</option>
                                    <option value="csv">CSV</option>
                                    <option value="geojson">GeoJSON (Points only)</option>
                                    <option value="kml">KML (Placemark Points)</option>
                                </select>
                            </div>
                            <input
                                type="file"
                                accept=".json,.csv,.geojson,.kml"
                                onChange={handleFilePick}
                                className="block w-full text-xs text-rp-muted"
                            />
                            <textarea
                                rows={4}
                                value={importText}
                                onChange={e => setImportText(e.target.value)}
                                placeholder="Paste JSON, CSV, GeoJSON Points, or KML Placemarks to preview before importing..."
                                className="w-full rounded-rp-inset border border-rp-line bg-rp-inset p-2.5 text-xs font-mono text-rp-ink"
                            />
                            {importPreview ? (
                                importPreview.blockedReason ? (
                                    <div className="rounded-rp-inset border border-rp-terra/40 bg-rp-terra/10 p-3 text-xs text-rp-terra flex items-start gap-2">
                                        <WarningCircle size={14} className="mt-0.5 shrink-0" />
                                        <span>{importPreview.blockedReason}</span>
                                    </div>
                                ) : (
                                    <div className="space-y-2 rounded-rp-inset border border-rp-line bg-rp-inset p-3 text-xs">
                                        <p className="font-semibold text-rp-ink rp-tabular">
                                            Dry-run: {importPreview.validRecords.length} ready · {importPreview.duplicates.length} duplicate(s) skipped · {importPreview.rejectedRows.length} rejected
                                        </p>
                                        {importPreview.warnings.map(warning => (
                                            <p key={warning} className="text-rp-muted">{warning}</p>
                                        ))}
                                        {importPreview.rejectedRows.slice(0, 3).map(r => (
                                            <p key={r.index} className="text-rp-terra">{r.label}: {r.reason}</p>
                                        ))}
                                        {importPreview.validRecords.length > 0 ? (
                                            <button
                                                type="button"
                                                disabled={applying}
                                                onClick={applyImport}
                                                className="inline-flex min-h-9 items-center gap-1 rounded-full bg-at-emerald px-4 text-xs font-semibold text-white disabled:opacity-40"
                                            >
                                                <Check size={13} /> {applying ? 'Importing...' : `Commit ${importPreview.validRecords.length} record(s)`}
                                            </button>
                                        ) : null}
                                    </div>
                                )
                            ) : null}
                        </div>
                    </div>
                ) : null}

                {tab === 'providers' ? (
                    <div className="space-y-2.5">
                        {ATLAS_PROVIDER_REGISTRY.map(p => (
                            <div key={p.id} className="rounded-rp-inset border border-rp-line bg-rp-inset/50 p-3.5 space-y-1 text-xs">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-semibold text-sm text-rp-ink flex items-center gap-1.5">
                                        <ShieldCheck size={14} className="text-at-emerald" /> {p.name}
                                    </span>
                                    <span className={cn(
                                        'rounded-full px-2 py-0.5 text-xs font-medium',
                                        p.defaultEnabled ? 'bg-at-emerald/15 text-at-emerald' : 'bg-rp-surface text-rp-muted border border-rp-line',
                                    )}>
                                        {p.defaultEnabled ? (p.supportsOfflineLocalMode ? 'Local active' : 'Server proxy') : 'Optional off'}
                                    </span>
                                </div>
                                <p className="text-rp-muted"><strong className="text-rp-ink">License:</strong> {p.license} · <strong className="text-rp-ink">Attribution:</strong> {p.attribution}</p>
                                <p className="text-rp-muted"><strong className="text-rp-ink">Privacy:</strong> {p.privacyGuarantee}</p>
                                <p className="text-rp-muted"><strong className="text-rp-ink">Fallback:</strong> {p.fallbackBehavior}</p>
                            </div>
                        ))}
                        <p className="text-xs text-rp-muted flex items-center gap-1 pt-1">
                            <Globe size={12} /> Manual user edits &amp; locked fields always take precedence over automated enrichment (`AT-38`).
                        </p>
                    </div>
                ) : null}
            </div>
        </RpSheet>
    );
};
