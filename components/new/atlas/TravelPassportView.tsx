import React, { useMemo, useState } from 'react';
import {
    Calendar, Check, DownloadSimple, Globe, Lock, Sparkle, Trophy,
} from '../../ui/hugeicons';
import type { VisitedItem } from '../../../types';
import type { AtlasData } from '../../../hooks/useAtlasData';
import type { Stamp } from '../../../utils/achievements';
import { buildPassportStamps } from '../../../utils/achievements';
import { computeAtlasAnalytics } from '../../../utils/atlasAnalytics';
import { FlagBadge } from './AtlasParts';
import { InfoPopover, SegmentedControl } from '../controls';
import { RpSheet } from '../ui';
import { downloadBlob } from '../../../utils/downloadBlob';

const escapeXml = (s: string) => s.replace(/[<>&'"]/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c] || c));

export interface TravelPassportViewProps {
    data: AtlasData;
    stamps: Stamp[];
    onOpenCountry: (item: VisitedItem) => void;
    onOpenAchievements: () => void;
}

export const TravelPassportView: React.FC<TravelPassportViewProps> = ({
    data,
    stamps,
    onOpenCountry,
    onOpenAchievements,
}) => {
    const [periodMode, setPeriodMode] = useState<'all' | 'year' | 'custom'>('all');
    const [selectedYear, setSelectedYear] = useState<string>('2026');
    const [customStart, setCustomStart] = useState<string>('2020-01-01');
    const [customEnd, setCustomEnd] = useState<string>('2026-12-31');

    const [exportOpen, setExportOpen] = useState(false);
    const [includeDates, setIncludeDates] = useState(true);
    const [includeNotes, setIncludeNotes] = useState(false); // Private notes OFF by default (`AT-41`)
    const [includePrivateItems, setIncludePrivateItems] = useState(false);

    const availableYears = useMemo(() => {
        const set = new Set<string>();
        data.visitedCountries.forEach(c => {
            if (c.visitDate && /^\d{4}/.test(c.visitDate)) set.add(c.visitDate.slice(0, 4));
            (c.visitEvents || []).forEach(e => {
                if (e.startDate && /^\d{4}/.test(e.startDate)) set.add(e.startDate.slice(0, 4));
            });
        });
        data.trips.forEach(t => { if (/^\d{4}/.test(t.startDate)) set.add(t.startDate.slice(0, 4)); });
        const list = Array.from(set).sort((a, b) => b.localeCompare(a));
        return list.length > 0 ? list : ['2026'];
    }, [data.visitedCountries, data.trips]);

    const period = useMemo(() => {
        if (periodMode === 'year') {
            return { startDate: `${selectedYear}-01-01`, endDate: `${selectedYear}-12-31`, label: `Year ${selectedYear}` };
        }
        if (periodMode === 'custom') {
            return { startDate: customStart, endDate: customEnd, label: `${customStart} to ${customEnd}` };
        }
        return { label: 'All-time cumulative' };
    }, [periodMode, selectedYear, customStart, customEnd]);

    const analytics = useMemo(
        () => computeAtlasAnalytics({
            countries: data.countries,
            cities: data.cities,
            trips: data.trips,
            evidence: data.derivedEvidence,
            standardId: data.standardId,
            period: periodMode === 'all' ? undefined : period,
        }),
        [data.countries, data.cities, data.trips, data.derivedEvidence, data.standardId, period, periodMode],
    );

    const geoStamps = useMemo(() => {
        const list = buildPassportStamps(data.visitedCountries, data.derivedEvidence);
        if (periodMode === 'all') return list;
        const start = period.startDate || '';
        const end = period.endDate || '9999-12-31';
        return list.filter(s => !s.undated && s.firstKnownDate && s.firstKnownDate >= start && s.firstKnownDate <= end);
    }, [data.visitedCountries, data.derivedEvidence, periodMode, period]);

    const exportableCountries = useMemo(
        () => data.visitedCountries.filter(c => includePrivateItems || c.privacy !== 'private'),
        [data.visitedCountries, includePrivateItems],
    );

    const buildPassportSvg = (): string => {
        const rows = exportableCountries.slice(0, 24);
        const cards = rows.map((c, idx) => {
            const col = idx % 3;
            const row = Math.floor(idx / 3);
            const x = 40 + col * 246;
            const y = 210 + row * 68;
            const stamp = geoStamps.find(s => s.code === c.code.toUpperCase());
            const sub = includeDates ? (stamp?.firstKnownDate || c.visitDate || 'Undated') : c.code;
            const noteLine = includeNotes && c.notes ? ` · ${c.notes.slice(0, 18)}` : '';
            return `
              <g transform="translate(${x}, ${y})">
                <rect width="230" height="54" rx="12" fill="rgba(255,255,255,0.08)" stroke="rgba(228,176,78,0.45)" />
                <text x="14" y="24" fill="#f6efe0" font-family="system-ui, sans-serif" font-size="13" font-weight="600">${escapeXml(c.name)}</text>
                <text x="14" y="42" fill="#e4b04e" font-family="ui-monospace, monospace" font-size="11">${escapeXml(sub + noteLine)}</text>
              </g>
            `;
        }).join('');

        const height = Math.max(460, 240 + Math.ceil(rows.length / 3) * 68);
        return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="${height}" viewBox="0 0 800 ${height}">
          <rect width="800" height="${height}" rx="28" fill="#1a2a28" />
          <rect x="18" y="18" width="764" height="${height - 36}" rx="20" fill="none" stroke="rgba(228,176,78,0.4)" stroke-dasharray="4 4" />
          <text x="40" y="64" fill="#e4b04e" font-family="system-ui, sans-serif" font-size="11" letter-spacing="3" font-weight="700">WANDERGRID PERSONAL TRAVEL LOG · NOT AN OFFICIAL DOCUMENT</text>
          <text x="40" y="104" fill="#f6efe0" font-family="system-ui, sans-serif" font-size="28" font-weight="700">Travel Passport — ${escapeXml(period.label)}</text>
          <text x="40" y="136" fill="#d8d2c2" font-family="system-ui, sans-serif" font-size="15">${analytics.coverage.visitedCount} of ${analytics.coverage.eligibleCount} (${analytics.coverage.percentage}%) · ${escapeXml(analytics.coverage.standardLabel)} · ${analytics.citiesCount} cities</text>
          <line x1="40" y1="164" x2="760" y2="164" stroke="rgba(255,255,255,0.14)" />
          <text x="40" y="190" fill="#e4b04e" font-family="system-ui, sans-serif" font-size="12" font-weight="600">GEOGRAPHICAL STAMPS (${exportableCountries.length})</text>
          ${cards}
        </svg>`;
    };

    const downloadSvg = () => {
        const svg = buildPassportSvg();
        downloadBlob(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }), `wandergrid-passport-${periodMode === 'year' ? selectedYear : 'all'}.svg`);
    };

    const downloadPng = () => {
        const svg = buildPassportSvg();
        const img = new Image();
        const svgBlob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
        const url = URL.createObjectURL(svgBlob);
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = img.width * 2;
            canvas.height = img.height * 2;
            const ctx = canvas.getContext('2d');
            if (ctx) {
                ctx.scale(2, 2);
                ctx.drawImage(img, 0, 0);
                canvas.toBlob(pngBlob => {
                    if (!pngBlob) return;
                    downloadBlob(pngBlob, `wandergrid-passport-${periodMode === 'year' ? selectedYear : 'all'}.png`);
                }, 'image/png');
            }
            URL.revokeObjectURL(url);
        };
        img.src = url;
    };

    return (
        <div className="space-y-5">
            {/* Editorial Passport Cover */}
            <div className="relative overflow-hidden rounded-rp-card bg-at-passport-bg text-at-passport-ink p-6 sm:p-8 rp-shadow-float border border-at-gold/35 space-y-6">
                {/* Original decorative geometric guilloche line art */}
                <svg aria-hidden className="pointer-events-none absolute -right-12 -top-12 size-64 opacity-15 text-at-gold" viewBox="0 0 200 200" fill="none">
                    <circle cx="100" cy="100" r="88" stroke="currentColor" strokeWidth="1" strokeDasharray="4 4" />
                    <circle cx="100" cy="100" r="68" stroke="currentColor" strokeWidth="0.75" />
                    <circle cx="100" cy="100" r="46" stroke="currentColor" strokeWidth="1" strokeDasharray="2 3" />
                    <path d="M12 100 H188 M100 12 V188" stroke="currentColor" strokeWidth="0.5" />
                </svg>

                <div className="relative flex flex-wrap items-start justify-between gap-4">
                    <div className="space-y-1.5">
                        <p className="text-xs font-semibold uppercase tracking-widest text-at-gold">
                            Personal Travel Log · Not an Official Document
                        </p>
                        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight">WanderGrid Travel Passport</h2>
                        <p className="text-sm opacity-80">
                            {data.scope === 'mine' ? 'My travels' : 'Everyone'} · {periodMode === 'all' ? 'All time' : period.label}
                        </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setExportOpen(true)}
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-at-gold/40 bg-white/10 px-4 text-xs font-semibold hover:bg-white/20"
                        >
                            <DownloadSimple size={14} /> Private Export
                        </button>
                        <button
                            type="button"
                            onClick={onOpenAchievements}
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-at-gold px-4 text-xs font-semibold text-rp-ink hover:opacity-90"
                        >
                            <Trophy size={14} /> Tiers ({stamps.filter(s => s.level > 0).length}/{stamps.length})
                        </button>
                    </div>
                </div>

                {/* Period Controls */}
                <div className="relative flex flex-wrap items-center gap-2 pt-2 border-t border-white/10">
                    <SegmentedControl<'all' | 'year' | 'custom'>
                        tone="dark"
                        compact
                        label="Passport period"
                        value={periodMode}
                        onChange={setPeriodMode}
                        options={[
                            { value: 'all', label: 'All time' },
                            { value: 'year', label: 'Year' },
                            { value: 'custom', label: 'Custom' },
                        ]}
                    />
                    {periodMode === 'year' ? (
                        <select
                            aria-label="Passport year"
                            value={selectedYear}
                            onChange={e => setSelectedYear(e.target.value)}
                            className="h-9 rounded-full border border-white/20 bg-white/10 px-3 text-xs font-semibold text-at-passport-ink"
                        >
                            {availableYears.map(y => <option key={y} value={y} className="text-rp-ink">{y}</option>)}
                        </select>
                    ) : null}
                    {periodMode === 'custom' ? (
                        <div className="flex items-center gap-1.5 text-xs">
                            <input type="date" value={customStart} onChange={e => setCustomStart(e.target.value)} className="h-9 rounded-lg border border-white/20 bg-white/10 px-2" />
                            <span>to</span>
                            <input type="date" value={customEnd} onChange={e => setCustomEnd(e.target.value)} className="h-9 rounded-lg border border-white/20 bg-white/10 px-2" />
                        </div>
                    ) : null}
                </div>

                {/* Headline Statistics */}
                <div className="relative grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
                    <div className="rounded-rp-inset bg-white/10 px-4 py-3 border border-white/10">
                        <p className="text-xs opacity-75">{periodMode === 'all' ? analytics.coverage.standardLabel : 'Visited in period'}</p>
                        <p className="mt-1 text-2xl font-semibold rp-tabular">
                            {analytics.coverage.visitedCount}
                            <span className="text-sm font-normal opacity-75">/{analytics.coverage.eligibleCount}</span>
                        </p>
                        <p className="text-xs text-at-gold rp-tabular">{analytics.coverage.percentage}% coverage</p>
                    </div>
                    <div className="rounded-rp-inset bg-white/10 px-4 py-3 border border-white/10">
                        <p className="text-xs opacity-75">Recorded visits</p>
                        <p className="mt-1 text-2xl font-semibold rp-tabular">{analytics.totalEpisodesCount}</p>
                        <p className="text-xs opacity-70">{analytics.repeatDestinations.length} return places</p>
                    </div>
                    <div className="rounded-rp-inset bg-white/10 px-4 py-3 border border-white/10">
                        <p className="text-xs opacity-75">Cities explored</p>
                        <p className="mt-1 text-2xl font-semibold rp-tabular">{analytics.citiesCount}</p>
                        <p className="text-xs opacity-70">Tracked &amp; verified</p>
                    </div>
                    <div className="rounded-rp-inset bg-white/10 px-4 py-3 border border-white/10">
                        <p className="text-xs opacity-75">Known days away</p>
                        <p className="mt-1 text-2xl font-semibold rp-tabular">
                            {analytics.daysAbroad > 0 ? `${analytics.daysAbroad}d` : 'Unknown'}
                        </p>
                        <p className="text-xs opacity-70">
                            {analytics.undatedCount > 0 ? `${analytics.undatedCount} undated` : 'All visits dated'}
                        </p>
                    </div>
                </div>
            </div>

            {/* Digital Geographical Stamps Showcase (`A20-051`, `AT-35`) */}
            <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <div className="flex items-center gap-1">
                            <h3 className="text-base font-semibold text-rp-ink">Geographical Entry Stamps</h3>
                            <InfoPopover label="About entry stamps" title="How entry stamps work">
                                <p>Each stamp is linked to your earliest confirmed trip or visit date.</p>
                                <p>Older entries without a recorded date remain unmarked rather than guessed.</p>
                            </InfoPopover>
                        </div>
                        <p className="text-xs text-rp-muted">Earliest confirmed visit dates.</p>
                    </div>
                    <span className="text-xs font-medium text-rp-muted rp-tabular">
                        {geoStamps.length} {geoStamps.length === 1 ? 'stamp' : 'stamps'}
                    </span>
                </div>

                {geoStamps.length === 0 ? (
                    <p className="py-6 text-center text-sm text-rp-muted">
                        No confirmed entry stamps match this filter. Confirm a visit date or select All-time cumulative above.
                    </p>
                ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                        {geoStamps.map(st => {
                            const item = data.visitedCountries.find(c => c.code.toUpperCase() === st.code);
                            return (
                                <button
                                    key={st.code}
                                    type="button"
                                    onClick={() => item && onOpenCountry(item)}
                                    className="flex items-center justify-between gap-3 rounded-rp-tile border border-at-gold/35 bg-rp-inset/40 px-3.5 py-3 text-left hover:border-at-gold transition-colors"
                                >
                                    <div className="flex items-center gap-3 min-w-0">
                                        {item ? <FlagBadge code={st.code} /> : <Globe size={18} />}
                                        <div className="min-w-0">
                                            <p className="font-semibold text-sm text-rp-ink truncate">{st.name}</p>
                                            <p className="text-xs text-rp-muted flex items-center gap-1 rp-tabular">
                                                <Calendar size={11} />
                                                {st.undated ? 'Date unknown' : `First: ${st.firstKnownDate}`}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="shrink-0 flex size-12 flex-col items-center justify-center rounded-full border-2 border-dashed border-at-gold/60 text-at-gold">
                                        <span className="text-xs font-bold leading-none">{st.code}</span>
                                        <span className="text-xs leading-none opacity-80">{st.visitCount}×</span>
                                    </div>
                                </button>
                            );
                        })}
                    </div>
                )}
            </div>

            {/* First Visits Year-by-Year Summary */}
            {analytics.firstVisitsByYear.length > 0 ? (
                <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-3">
                    <h3 className="text-base font-semibold text-rp-ink flex items-center gap-2">
                        <Sparkle size={16} className="text-at-gold" /> First Known Country Discoveries
                    </h3>
                    <div className="space-y-2.5">
                        {analytics.firstVisitsByYear.map(row => (
                            <div key={row.year} className="flex flex-wrap items-baseline gap-2 border-b border-rp-line pb-2 last:border-0 last:pb-0">
                                <span className="w-14 shrink-0 text-sm font-bold text-rp-ink rp-tabular">{row.year}</span>
                                <div className="flex flex-wrap gap-1.5">
                                    {row.countries.map(c => (
                                        <span key={c.code} className="rounded-full border border-rp-line bg-rp-inset px-2.5 py-0.5 text-xs font-medium text-rp-ink">
                                            {c.name}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            ) : null}

            {/* Private Export Preview Modal (`A20-057`, `AT-41`) */}
            <RpSheet
                open={exportOpen}
                onClose={() => setExportOpen(false)}
                title="Private Passport Export"
                subtitle="Local personal download only — no public links created"
                width={480}
            >
                <div className="space-y-4">
                    <div className="rounded-rp-inset border border-at-emerald/30 bg-at-emerald/10 p-3 text-xs text-rp-ink flex items-start gap-2">
                        <Lock size={15} className="mt-0.5 shrink-0 text-at-emerald" />
                        <span>
                            Privacy protection active: home coordinates, traveler identity fields, and private records/notes remain excluded unless explicitly toggled below.
                        </span>
                    </div>

                    <div className="space-y-2">
                        <label className="flex items-center justify-between gap-2 rounded-rp-inset border border-rp-line px-3 py-2.5 text-sm">
                            <span>Include first visit dates</span>
                            <input type="checkbox" checked={includeDates} onChange={e => setIncludeDates(e.target.checked)} />
                        </label>
                        <label className="flex items-center justify-between gap-2 rounded-rp-inset border border-rp-line px-3 py-2.5 text-sm">
                            <span>Include personal notes snippets</span>
                            <input type="checkbox" checked={includeNotes} onChange={e => setIncludeNotes(e.target.checked)} />
                        </label>
                        <label className="flex items-center justify-between gap-2 rounded-rp-inset border border-rp-line px-3 py-2.5 text-sm">
                            <span>Include private-scoped entries</span>
                            <input type="checkbox" checked={includePrivateItems} onChange={e => setIncludePrivateItems(e.target.checked)} />
                        </label>
                    </div>

                    <div className="rounded-rp-inset bg-at-passport-bg text-at-passport-ink p-4 text-xs space-y-1">
                        <p className="font-semibold text-at-gold">Preview Summary</p>
                        <p>{exportableCountries.length} countries included · Period: {period.label}</p>
                        <p>Standard: {analytics.coverage.standardLabel}</p>
                    </div>

                    <div className="grid grid-cols-3 gap-2 pt-2">
                        <button type="button" onClick={downloadSvg} className="inline-flex min-h-10 items-center justify-center gap-1 rounded-full bg-rp-ink px-3 text-xs font-semibold text-rp-on-ink">
                            <Check size={13} /> SVG
                        </button>
                        <button type="button" onClick={downloadPng} className="inline-flex min-h-10 items-center justify-center gap-1 rounded-full bg-at-emerald px-3 text-xs font-semibold text-white">
                            <DownloadSimple size={13} /> PNG
                        </button>
                        <button type="button" onClick={() => window.print()} className="inline-flex min-h-10 items-center justify-center gap-1 rounded-full border border-rp-line bg-rp-surface px-3 text-xs font-semibold text-rp-ink">
                            Print PDF
                        </button>
                    </div>
                </div>
            </RpSheet>
        </div>
    );
};
