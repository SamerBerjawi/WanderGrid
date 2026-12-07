import React, { useMemo } from 'react';
import { Calendar, CaretLeft, CaretRight, Globe, Path, X } from '../../ui/hugeicons';
import { formatDate } from '../../../utils/formatters';
import { RpSegmented } from './MapSettingsSheet';
import type { TimelineConfig, TimelineMode, TimelineSummary } from '../../../utils/mapTimeline';

export interface MapTimelineBarProps {
    config: TimelineConfig;
    onChange: (patch: Partial<TimelineConfig>) => void;
    onClose: () => void;
    minDate: string;
    maxDate: string;
    years: string[];
    summary: TimelineSummary;
    undatedManualCount: number;
    compareSummary?: TimelineSummary & { year: string };
}

const addMonths = (ym: string, delta: number): string => {
    const [y, m] = ym.split('-').map(Number);
    const total = y * 12 + (m - 1) + delta;
    const ny = Math.floor(total / 12);
    const nm = (total % 12) + 1;
    return `${String(ny).padStart(4, '0')}-${String(nm).padStart(2, '0')}`;
};

const monthListBetween = (minDate: string, maxDate: string): string[] => {
    const startYm = (minDate || maxDate).slice(0, 7);
    const endYm = maxDate.slice(0, 7);
    if (!startYm || !endYm || startYm > endYm) return [endYm || '2026-01'];
    const out: string[] = [];
    let cur = startYm;
    let guard = 0;
    while (cur <= endYm && guard < 1200) {
        out.push(cur);
        cur = addMonths(cur, 1);
        guard += 1;
    }
    return out;
};

const endOfMonthDay = (ym: string, maxDate: string): string => {
    if (ym === maxDate.slice(0, 7)) return maxDate;
    const [y, m] = ym.split('-').map(Number);
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return `${ym}-${String(lastDay).padStart(2, '0')}`;
};

export const MapTimelineBar: React.FC<MapTimelineBarProps> = ({
    config,
    onChange,
    onClose,
    minDate,
    maxDate,
    years,
    summary,
    undatedManualCount,
    compareSummary,
}) => {
    const months = useMemo(() => monthListBetween(minDate, maxDate), [minDate, maxDate]);
    const currentYm = (config.cutoffDate || maxDate).slice(0, 7);
    const sliderIdx = useMemo(() => {
        const exact = months.indexOf(currentYm);
        if (exact >= 0) return exact;
        return Math.max(0, months.length - 1);
    }, [months, currentYm]);

    const jumpToIndex = (idx: number) => {
        const clamped = Math.max(0, Math.min(months.length - 1, idx));
        const ym = months[clamped];
        const cutoffDate = endOfMonthDay(ym, maxDate);
        onChange({ cutoffDate });
    };

    const setMode = (mode: TimelineMode) => {
        if (mode === 'period' && !config.startDate) {
            const yr = (config.cutoffDate || maxDate).slice(0, 4);
            onChange({ mode, startDate: `${yr}-01-01` });
        } else {
            onChange({ mode });
        }
    };

    const selectYear = (y: string) => {
        const end = `${y}-12-31` > maxDate ? maxDate : `${y}-12-31`;
        onChange({
            startDate: `${y}-01-01`,
            cutoffDate: end,
        });
    };

    return (
        <div
            role="region"
            aria-label="Historical travel timeline"
            className="pointer-events-auto w-full max-w-3xl rounded-rp-card bg-rp-surface px-4 py-3 text-rp-ink rp-shadow-float"
        >
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
                <div className="flex items-center gap-2">
                    <Calendar size={16} className="text-rp-muted" aria-hidden />
                    <span className="text-sm font-semibold">
                        {config.mode === 'period' && config.startDate
                            ? `${formatDate(config.startDate, 'month-year')} – ${formatDate(config.cutoffDate, 'month-year')}`
                            : `Through ${formatDate(config.cutoffDate, 'medium')}`}
                    </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <RpSegmented
                        label="Timeline mode"
                        value={config.mode}
                        onChange={setMode}
                        options={[
                            { value: 'cumulative', label: 'Cumulative' },
                            { value: 'period', label: 'Period only' },
                        ]}
                    />
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close historical timeline"
                        className="inline-flex size-11 items-center justify-center rounded-full bg-rp-inset text-rp-ink hover:bg-rp-line"
                    >
                        <X size={16} aria-hidden />
                    </button>
                </div>
            </div>

            {/* Scrubber row */}
            <div className="flex items-center gap-2">
                <button
                    type="button"
                    aria-label="Previous month"
                    disabled={sliderIdx <= 0}
                    onClick={() => jumpToIndex(sliderIdx - 1)}
                    className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-rp-inset text-rp-ink hover:bg-rp-line disabled:opacity-40"
                >
                    <CaretLeft size={16} aria-hidden />
                </button>
                <input
                    type="range"
                    aria-label="Historical timeline date"
                    min={0}
                    max={Math.max(0, months.length - 1)}
                    step={1}
                    value={sliderIdx}
                    onChange={e => jumpToIndex(Number(e.target.value))}
                    className="h-11 min-w-0 flex-1 cursor-pointer accent-rp-ink"
                />
                <button
                    type="button"
                    aria-label="Next month"
                    disabled={sliderIdx >= months.length - 1}
                    onClick={() => jumpToIndex(sliderIdx + 1)}
                    className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-rp-inset text-rp-ink hover:bg-rp-line disabled:opacity-40"
                >
                    <CaretRight size={16} aria-hidden />
                </button>
            </div>

            {/* Year shortcuts + controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                    {years.slice(-6).map(y => (
                        <button
                            key={y}
                            type="button"
                            onClick={() => selectYear(y)}
                            className="min-h-11 rounded-full bg-rp-inset px-3 font-medium text-rp-ink hover:bg-rp-line"
                        >
                            {y}
                        </button>
                    ))}
                    <button
                        type="button"
                        onClick={() => onChange({ mode: 'cumulative', startDate: minDate, cutoffDate: maxDate })}
                        className="min-h-11 rounded-full bg-rp-ink px-3 font-medium text-rp-on-ink"
                    >
                        Current ({maxDate.slice(0, 4)})
                    </button>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {years.length > 1 ? (
                        <label className="inline-flex min-h-11 items-center gap-1.5 text-rp-muted">
                            <span>Compare</span>
                            <select
                                aria-label="Compare year"
                                value={config.compareYear ?? ''}
                                onChange={e => onChange({ compareYear: e.target.value || null })}
                                className="min-h-11 rounded-full border border-rp-line bg-rp-surface px-2.5 text-xs text-rp-ink"
                            >
                                <option value="">None</option>
                                {years.map(y => <option key={y} value={y}>{y}</option>)}
                            </select>
                        </label>
                    ) : null}
                    {undatedManualCount > 0 ? (
                        <label
                            className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full bg-rp-inset px-3 text-rp-muted"
                            title="Manual Atlas countries without a visit date are excluded from historical snapshots by default"
                        >
                            <input
                                type="checkbox"
                                checked={config.includeUndatedManual}
                                onChange={e => onChange({ includeUndatedManual: e.target.checked })}
                                className="size-4 accent-rp-ink"
                            />
                            <span>Undated Atlas ({undatedManualCount})</span>
                        </label>
                    ) : null}
                </div>
            </div>

            {/* Summary metrics */}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-t border-rp-line/60 pt-2 text-xs text-rp-muted rp-tabular">
                <div className="flex flex-wrap items-center gap-3">
                    <span className="inline-flex items-center gap-1 text-rp-ink font-medium">
                        <Globe size={14} aria-hidden />
                        {summary.countriesVisited} {summary.countriesVisited === 1 ? 'country' : 'countries'}
                    </span>
                    <span>{summary.distinctPlaces} places</span>
                    <span className="inline-flex items-center gap-1">
                        <Path size={14} aria-hidden />
                        {summary.legs} {summary.legs === 1 ? 'journey' : 'journeys'} · {summary.uniqueTrips} trips
                    </span>
                    <span>{summary.distanceKm.toLocaleString('en-US')} km</span>
                </div>
                {compareSummary ? (
                    <span className="rounded-full bg-rp-inset px-2.5 py-0.5 text-rp-ink">
                        vs {compareSummary.year}: {compareSummary.countriesVisited} countries · {compareSummary.legs} journeys · {compareSummary.distanceKm.toLocaleString('en-US')} km
                    </span>
                ) : null}
            </div>
        </div>
    );
};
