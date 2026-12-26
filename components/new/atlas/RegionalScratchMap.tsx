import React, { useMemo, useState } from 'react';
import { Buildings, Check, Info, MapPin, Sparkle } from '../../ui/hugeicons';
import type { VisitedItem } from '../../../types';
import {
    computeRegionalCoverage,
    type AdminSubdivision,
    type RegionStatusEntry,
} from '../../../utils/atlasRegions';
import {
    InfoPopover,
    SegmentedControl,
    SelectMenu,
} from '../controls';
import { RpEmpty, useIsMobile } from '../ui';
import { cn } from '../../../utils/cn';

type FilterMode = 'all' | 'visited' | 'unvisited';

export interface RegionalScratchMapProps {
    countryCode: string;
    countryRecord?: VisitedItem | null;
    trackedCities: VisitedItem[];
    onToggleRegion: (region: AdminSubdivision) => void;
    onAssignAmbiguous?: (place: VisitedItem, region: AdminSubdivision) => void;
}

const shortCode = (code: string) => {
    const idx = code.indexOf('-');
    return idx >= 0 ? code.slice(idx + 1) : code;
};

export const RegionalScratchMap: React.FC<RegionalScratchMapProps> = ({
    countryCode,
    countryRecord,
    trackedCities,
    onToggleRegion,
    onAssignAmbiguous,
}) => {
    const [filter, setFilter] = useState<FilterMode>('all');
    const [includeOverseas, setIncludeOverseas] = useState(true);
    const [layout, setLayout] = useState<'cartogram' | 'list'>('cartogram');
    const mobile = useIsMobile();
    const tileMin = mobile ? '44px' : '36px';

    const summary = useMemo(
        () => computeRegionalCoverage(countryCode, countryRecord, trackedCities, { includeOverseas }),
        [countryCode, countryRecord, trackedCities, includeOverseas],
    );

    const filteredEntries = useMemo(() => {
        if (filter === 'visited') return summary.entries.filter(e => e.visited);
        if (filter === 'unvisited') return summary.entries.filter(e => !e.visited);
        return summary.entries;
    }, [summary.entries, filter]);

    const gridMetrics = useMemo(() => {
        const tiled = summary.entries.filter(e => !!e.region.tile);
        if (tiled.length === 0) return null;
        let maxRow = 0;
        let maxCol = 0;
        tiled.forEach(e => {
            if (e.region.tile) {
                maxRow = Math.max(maxRow, e.region.tile[0]);
                maxCol = Math.max(maxCol, e.region.tile[1]);
            }
        });
        return { maxRow: maxRow + 1, maxCol: maxCol + 1 };
    }, [summary.entries]);

    if (!summary.supported) {
        return (
            <RpEmpty title={`No subdivision boundary pack for ${countryCode}`}>
                Regional scratch maps currently cover curated administrative packs. Your city and country visit history still tracks every stay and trip here without fabricating missing subdivisions.
            </RpEmpty>
        );
    }

    const tileToneClass = (entry: RegionStatusEntry) => {
        if (!entry.visited) {
            return 'bg-rp-surface text-rp-muted border-rp-line hover:border-rp-ink/40 hover:text-rp-ink';
        }
        if (entry.source === 'city') {
            return 'bg-at-emerald/15 text-at-emerald border-at-emerald/45 hover:bg-at-emerald/25';
        }
        return 'bg-at-forest/15 text-at-forest border-at-forest/45 hover:bg-at-forest/25';
    };

    const matchesFilter = (entry: RegionStatusEntry) =>
        filter === 'all' || (filter === 'visited' ? entry.visited : !entry.visited);

    return (
        <div className="space-y-4">
            {/* Header & Coverage Progress */}
            <div className="rounded-rp-inset border border-rp-line bg-rp-inset/60 p-3.5 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                        <div className="flex items-center gap-1">
                            <span className="text-xs font-semibold uppercase tracking-wider text-rp-muted">
                                {summary.label}
                            </span>
                            <InfoPopover label="About region data" title={`${summary.label} data`}>
                                <p>Source: {summary.source} (v{summary.version}).</p>
                                <p>Regions turn emerald when matched from a city you visited, or forest when toggled manually.</p>
                            </InfoPopover>
                        </div>
                        <p className="mt-0.5 text-sm font-semibold text-rp-ink rp-tabular">
                            {summary.visitedCount} of {summary.total} visited ({summary.percentage}%)
                        </p>
                    </div>
                    {gridMetrics ? (
                        <SegmentedControl<'cartogram' | 'list'>
                            compact
                            label="Region view"
                            value={layout}
                            onChange={setLayout}
                            options={[
                                { value: 'cartogram', label: 'Map' },
                                { value: 'list', label: 'List' },
                            ]}
                        />
                    ) : null}
                </div>

                {/* Continuous rounded progress bar */}
                <div className="h-2 w-full overflow-hidden rounded-full bg-rp-line/60">
                    <div
                        className="h-full rounded-full bg-at-emerald transition-all duration-300"
                        style={{ width: `${Math.min(100, summary.percentage)}%` }}
                    />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-rp-muted">
                    <div className="flex items-center gap-3">
                        <span className="inline-flex items-center gap-1">
                            <span className="size-2 rounded-full bg-at-emerald" aria-hidden />
                            From city
                        </span>
                        <span className="inline-flex items-center gap-1">
                            <span className="size-2 rounded-full bg-at-forest" aria-hidden />
                            Manual
                        </span>
                    </div>
                    <div className="flex items-center gap-2">
                        {summary.hasOverseas ? (
                            <button
                                type="button"
                                aria-pressed={includeOverseas}
                                onClick={() => setIncludeOverseas(v => !v)}
                                className="inline-flex min-h-11 items-center rounded-full border border-rp-line bg-rp-surface px-3 text-xs font-medium text-rp-ink hover:bg-rp-inset md:min-h-8 md:px-2.5"
                            >
                                {includeOverseas ? 'Incl. overseas' : 'Mainland only'}
                            </button>
                        ) : null}
                        <SelectMenu<FilterMode>
                            size="sm"
                            label="Filter regions"
                            value={filter}
                            onChange={setFilter}
                            options={[
                                { value: 'all', label: 'All', count: summary.total },
                                { value: 'visited', label: 'Visited', count: summary.visitedCount },
                                { value: 'unvisited', label: 'Unvisited', count: summary.total - summary.visitedCount },
                            ]}
                        />
                    </div>
                </div>
            </div>

            {/* Ambiguous Border Resolution Prompt (`AT-23`) */}
            {summary.ambiguousPlaces.length > 0 ? (
                <div className="rounded-rp-inset border border-at-gold/40 bg-at-gold-soft/40 p-3 space-y-2">
                    <div className="flex items-start gap-2 text-xs text-rp-ink">
                        <Info size={16} className="mt-0.5 shrink-0 text-at-gold" />
                        <div>
                            <p className="font-semibold">
                                {summary.ambiguousPlaces.length} {summary.ambiguousPlaces.length === 1 ? 'place needs' : 'places need'} an explicit region selection
                            </p>
                            <p className="text-rp-muted">
                                Overlapping border bounds detected; pick the right subdivision rather than guessing.
                            </p>
                        </div>
                    </div>
                    <div className="space-y-1.5">
                        {summary.ambiguousPlaces.map(({ place, candidates }) => (
                            <div key={place.id} className="flex flex-wrap items-center gap-1.5 text-xs">
                                <span className="font-medium text-rp-ink mr-1">
                                    <MapPin size={12} className="inline mr-0.5" />
                                    {place.name}:
                                </span>
                                {candidates.map(cand => (
                                    <button
                                        key={cand.code}
                                        type="button"
                                        onClick={() => onAssignAmbiguous?.(place, cand)}
                                        className="min-h-11 rounded-full border border-rp-line bg-rp-surface px-3 py-1 text-xs font-medium text-rp-ink hover:border-at-emerald hover:text-at-emerald md:min-h-8 md:px-2.5"
                                    >
                                        {cand.name}
                                    </button>
                                ))}
                            </div>
                        ))}
                    </div>
                </div>
            ) : null}

            {/* Tile Cartogram Scratch Map */}
            {layout === 'cartogram' && gridMetrics ? (
                <div className="overflow-x-auto pb-1">
                    <div
                        className="inline-grid gap-1.5 min-w-full rounded-rp-inset border border-rp-line bg-rp-canvas p-3"
                        style={{
                            gridTemplateColumns: `repeat(${gridMetrics.maxCol}, minmax(${tileMin}, 1fr))`,
                            gridTemplateRows: `repeat(${gridMetrics.maxRow}, minmax(${tileMin}, auto))`,
                        }}
                        role="grid"
                        aria-label={`${countryCode} regional scratch cartogram`}
                    >
                        {summary.entries.map(entry => {
                            if (!entry.region.tile) return null;
                            const visible = matchesFilter(entry);
                            const titleText = entry.derivedFrom.length > 0
                                ? `${entry.region.name} (${entry.region.code}) — From ${entry.derivedFrom.join(', ')}`
                                : `${entry.region.name} (${entry.region.code})${entry.visited ? ' — Manual' : ' — Click to mark visited'}`;
                            return (
                                <button
                                    key={entry.region.code}
                                    type="button"
                                    title={titleText}
                                    aria-label={titleText}
                                    aria-pressed={entry.visited}
                                    onClick={() => onToggleRegion(entry.region)}
                                    style={{
                                        gridColumn: entry.region.tile[1] + 1,
                                        gridRow: entry.region.tile[0] + 1,
                                    }}
                                    className={cn(
                                        'relative flex flex-col items-center justify-center rounded-xl border px-1 py-1.5 text-center transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rp-ink',
                                        tileToneClass(entry),
                                        !visible && 'opacity-25',
                                    )}
                                >
                                    <span className="text-xs font-bold leading-none rp-tabular">
                                        {shortCode(entry.region.code)}
                                    </span>
                                    {entry.region.overseas ? (
                                        <span className="mt-0.5 text-xs leading-none opacity-75">OVR</span>
                                    ) : null}
                                </button>
                            );
                        })}
                    </div>
                </div>
            ) : null}

            {/* Accessible Keyboard & Screen-Reader Region Checklist */}
            <div className="max-h-60 overflow-y-auto pr-1 grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                {filteredEntries.length === 0 ? (
                    <p className="col-span-full py-3 text-center text-xs text-rp-muted">
                        No subdivisions match this filter yet.
                    </p>
                ) : (
                    filteredEntries.map(entry => (
                        <button
                            key={entry.region.code}
                            type="button"
                            aria-pressed={entry.visited}
                            onClick={() => onToggleRegion(entry.region)}
                            className={cn(
                                'flex min-h-11 items-center justify-between gap-2 rounded-rp-inset border px-3 py-2 text-left transition-colors',
                                tileToneClass(entry),
                            )}
                        >
                            <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                    <span className="text-xs font-mono opacity-75">{shortCode(entry.region.code)}</span>
                                    <span className="truncate text-sm font-medium">{entry.region.name}</span>
                                    {entry.region.overseas ? (
                                        <span className="rounded-full border border-current/25 px-1.5 py-0.5 text-xs leading-none">
                                            Overseas
                                        </span>
                                    ) : null}
                                </div>
                                {entry.derivedFrom.length > 0 ? (
                                    <p className="mt-0.5 truncate text-xs opacity-80 flex items-center gap-1">
                                        <Buildings size={11} className="shrink-0" />
                                        {entry.derivedFrom.join(', ')}
                                    </p>
                                ) : null}
                            </div>
                            <span className="shrink-0 flex items-center gap-1 text-xs font-semibold">
                                {entry.visited ? <Check size={14} weight="bold" /> : <Sparkle size={12} className="opacity-40" />}
                            </span>
                        </button>
                    ))
                )}
            </div>
        </div>
    );
};
