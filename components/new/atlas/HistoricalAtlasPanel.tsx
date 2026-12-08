import React, { useMemo, useState } from 'react';
import { Calendar, ClockCounterClockwise, WarningCircle } from '../../ui/hugeicons';
import type { AtlasData } from '../../../hooks/useAtlasData';
import { projectAtlasAsOf } from '../../../utils/atlasAnalytics';
const currentIsoDate = () => new Date().toISOString().slice(0, 10);
import { AtlasMap } from './AtlasMap';
import type { AtlasTone } from './atlasStatus';

export interface HistoricalAtlasPanelProps {
    data: AtlasData;
    onOpenCountryCode: (code: string, name: string) => void;
}

export const HistoricalAtlasPanel: React.FC<HistoricalAtlasPanelProps> = ({ data, onOpenCountryCode }) => {
    const today = useMemo(() => currentIsoDate(), []);
    const currentYear = Number(today.slice(0, 4)) || 2026;

    const minYear = useMemo(() => {
        let min = currentYear - 10;
        for (const c of data.visitedCountries) {
            const m = /^(\d{4})/.exec(c.visitDate || '');
            if (m && Number(m[1]) < min) min = Number(m[1]);
        }
        return Math.max(1950, min);
    }, [data.visitedCountries, currentYear]);

    const [asOfYear, setAsOfYear] = useState<number>(currentYear);
    const asOfDate = asOfYear >= currentYear ? today : `${asOfYear}-12-31`;

    const projection = useMemo(
        () => projectAtlasAsOf(data.countries, data.cities, data.derivedEvidence, asOfDate, data.standardId),
        [data.countries, data.cities, data.derivedEvidence, asOfDate, data.standardId],
    );

    const asOfTones = useMemo(() => {
        const out: Record<string, AtlasTone> = {};
        projection.confirmedCountryCodes.forEach(c => { out[c] = 'visited'; });
        projection.livedCountryCodes.forEach(c => { out[c] = 'lived'; });
        return out;
    }, [projection.confirmedCountryCodes, projection.livedCountryCodes]);

    const asOfCounts: Record<AtlasTone, number> = useMemo(() => ({
        visited: projection.confirmedCountryCodes.length - projection.livedCountryCodes.length,
        lived: projection.livedCountryCodes.length,
        wishlist: 0,
        layover: 0,
    }), [projection]);

    return (
        <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                    <h3 className="text-base font-semibold text-rp-ink flex items-center gap-2">
                        <ClockCounterClockwise size={17} className="text-at-emerald" />
                        Historical Time Machine
                    </h3>
                    <p className="text-xs text-rp-muted">
                        Cumulative confirmed footprint as of <strong className="text-rp-ink">{asOfDate}</strong> — places only appear once dated evidence establishes them (`AT-30`).
                    </p>
                </div>
                <div className="text-right">
                    <span className="text-lg font-bold text-at-emerald rp-tabular">
                        {projection.coverage.visitedCount}/{projection.coverage.eligibleCount}
                    </span>
                    <p className="text-xs text-rp-muted rp-tabular">
                        {projection.coverage.percentage}% ({projection.confirmedCityIds.length} dated cities)
                    </p>
                </div>
            </div>

            {/* Interactive Timeline Slider */}
            <div className="rounded-rp-inset border border-rp-line bg-rp-inset px-4 py-3 space-y-2">
                <div className="flex items-center justify-between text-xs font-medium text-rp-ink rp-tabular">
                    <span>{minYear}</span>
                    <span className="inline-flex items-center gap-1 rounded-full bg-at-forest px-3 py-0.5 text-white">
                        <Calendar size={12} /> Year {asOfYear}
                    </span>
                    <span>{currentYear}</span>
                </div>
                <input
                    type="range"
                    aria-label="Historical year slider"
                    min={minYear}
                    max={currentYear}
                    value={asOfYear}
                    onChange={e => setAsOfYear(Number(e.target.value))}
                    className="w-full accent-at-emerald cursor-pointer"
                />
            </div>

            <AtlasMap
                tones={asOfTones}
                counts={asOfCounts}
                standardLabel={`As of ${asOfDate}`}
                onCountryClick={onOpenCountryCode}
            />

            {(projection.undatedCountries.length > 0 || projection.futureExcludedCount > 0) ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-inset/50 px-3.5 py-2.5 text-xs text-rp-muted">
                    <span className="flex items-center gap-1.5">
                        <WarningCircle size={14} className="text-at-gold shrink-0" />
                        {projection.undatedCountries.length} undated {projection.undatedCountries.length === 1 ? 'country' : 'countries'} kept out of historical timeline until dated
                    </span>
                    {projection.futureExcludedCount > 0 ? (
                        <span className="rp-tabular">
                            {projection.futureExcludedCount} later/future record(s) excluded
                        </span>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
};
