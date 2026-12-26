import React, { useId, useMemo, useState } from 'react';
import {
    Airplane,
    AirplaneLanding,
    AirplaneTakeoff,
    Boat,
    Calendar,
    CalendarBlank,
    Car,
    CaretDown,
    Globe,
    MagnifyingGlass,
    Path,
    SlidersHorizontal,
    Sun,
    Tag,
    Train,
    Users,
    X,
} from '../../ui/hugeicons';
import { PrimaryButton, SelectMenu } from '../controls';
import { RpChip, RpSection, RpSheet } from '../ui';
import { RP_FIELD } from '../fields';
import { RpDatePicker } from '../DateFields';
import { RpSegmented } from './MapSettingsSheet';
import type {
    CabinFilterValue,
    FilterFacets,
    FilterLegMode,
    FilterStats,
    MapFilterScope,
    ProvenanceFilterValue,
    TravelSeason,
} from '../../../utils/mapFilters';
import type { TripClassification } from '../../../types';
import { cn } from '../../../utils/cn';

type Status = 'all' | 'Past' | 'Upcoming' | 'Planning';
interface Option { label: string; value: string }

export interface MapFilterSheetProps {
    open: boolean;
    onClose: () => void;
    topOffset: number;
    statusFilter: Status;
    setStatusFilter: (s: Status) => void;
    yearFilter: string;
    setYearFilter: (y: string) => void;
    years: string[];
    countries: Option[];
    countryFilter: string[];
    setCountryFilter: (v: string[]) => void;
    origins: Option[];
    destinations: Option[];
    depFilter: string[];
    setDepFilter: (v: string[]) => void;
    arrFilter: string[];
    setArrFilter: (v: string[]) => void;
    dateFrom: string;
    setDateFrom: (v: string) => void;
    dateTo: string;
    setDateTo: (v: string) => void;
    filterScope?: MapFilterScope;
    setFilterScope?: (s: MapFilterScope) => void;
    modeFilter?: FilterLegMode[];
    setModeFilter?: (v: FilterLegMode[]) => void;
    seasonFilter?: TravelSeason[];
    setSeasonFilter?: (v: TravelSeason[]) => void;
    providerFilter?: string[];
    setProviderFilter?: (v: string[]) => void;
    cabinFilter?: CabinFilterValue[];
    setCabinFilter?: (v: CabinFilterValue[]) => void;
    classificationFilter?: TripClassification[];
    setClassificationFilter?: (v: TripClassification[]) => void;
    memberFilter?: string[];
    setMemberFilter?: (v: string[]) => void;
    memberMatch?: 'any' | 'all';
    setMemberMatch?: (v: 'any' | 'all') => void;
    minDistanceKm?: number | null;
    setMinDistanceKm?: (v: number | null) => void;
    maxDistanceKm?: number | null;
    setMaxDistanceKm?: (v: number | null) => void;
    provenanceFilter?: ProvenanceFilterValue[];
    setProvenanceFilter?: (v: ProvenanceFilterValue[]) => void;
    facets?: FilterFacets;
    stats?: FilterStats;
    isScratchMode?: boolean;
    activeFilterCount: number;
    onClear: () => void;
}

const STATUSES: { value: Status; label: string }[] = [
    { value: 'all', label: 'All statuses' },
    { value: 'Past', label: 'Past' },
    { value: 'Upcoming', label: 'Upcoming' },
    { value: 'Planning', label: 'Planning' },
];

const SelectDropdown: React.FC<{
    label: string;
    value: string;
    options: { value: string; label: string }[];
    onChange: (value: string) => void;
}> = ({ label, value, options, onChange }) => (
    <div className="flex flex-col gap-1">
        <span className="px-1 text-xs text-rp-muted">{label}</span>
        <SelectMenu<string>
            size="sm"
            label={label}
            value={value}
            options={options}
            onChange={onChange}
            className="w-full justify-between"
        />
    </div>
);

/** Searchable dropdown menu with checkboxes; selected items stay pinned at the top. */
const MultiSelectDropdown: React.FC<{
    label: string;
    placeholder: string;
    searchPlaceholder: string;
    options: Option[];
    selected: string[];
    onChange: (v: string[]) => void;
}> = ({ label, placeholder, searchPlaceholder, options, selected, onChange }) => {
    const [open, setOpen] = useState(false);
    const [query, setQuery] = useState('');
    const listId = useId();

    const selectedSet = useMemo(() => new Set(selected), [selected]);

    const sortedOptions = useMemo(() => {
        const needle = query.trim().toLowerCase();
        const picked = options.filter(o => selectedSet.has(o.value));
        const rest = options.filter(o => !selectedSet.has(o.value));
        const filterMatch = (o: Option) =>
            !needle || o.label.toLowerCase().includes(needle) || o.value.toLowerCase().includes(needle);
        return [...picked.filter(filterMatch), ...rest.filter(filterMatch)];
    }, [options, selectedSet, query]);

    const summary = useMemo(() => {
        if (selected.length === 0) return placeholder;
        const labels = selected
            .map(v => options.find(o => o.value === v)?.label ?? v);
        if (labels.length <= 2) return labels.join(', ');
        return `${labels[0]}, ${labels[1]} +${labels.length - 2}`;
    }, [selected, options, placeholder]);

    const toggle = (val: string) => {
        onChange(
            selectedSet.has(val)
                ? selected.filter(v => v !== val)
                : [...selected, val]
        );
    };

    return (
        <div className="flex flex-col gap-2 py-1">
            <button
                type="button"
                aria-expanded={open}
                aria-controls={listId}
                aria-label={label}
                onClick={() => setOpen(o => !o)}
                className={cn(
                    'flex min-h-11 w-full items-center justify-between gap-2 rounded-rp-inset bg-rp-surface px-3.5 text-left text-sm transition-colors',
                    'outline-none focus-visible:ring-2 focus-visible:ring-rp-muted',
                    selected.length > 0 ? 'font-medium text-rp-ink' : 'text-rp-muted'
                )}
            >
                <span className="min-w-0 flex-1 truncate">{summary}</span>
                <span className="flex shrink-0 items-center gap-1.5">
                    {selected.length > 0 ? (
                        <span className="rounded-full bg-rp-ink px-2 py-0.5 text-xs font-medium text-rp-on-ink rp-tabular">
                            {selected.length}
                        </span>
                    ) : null}
                    <CaretDown
                        size={16}
                        aria-hidden
                        className={cn('text-rp-muted transition-transform duration-150', open && 'rotate-180')}
                    />
                </span>
            </button>

            {open ? (
                <div
                    id={listId}
                    className="overflow-hidden rounded-rp-inset border border-rp-line bg-rp-surface"
                >
                    <label className="flex min-h-11 items-center gap-2 border-b border-rp-line px-3">
                        <MagnifyingGlass size={15} className="shrink-0 text-rp-muted" aria-hidden />
                        <span className="sr-only">Search {label}</span>
                        <input
                            value={query}
                            onChange={e => setQuery(e.target.value)}
                            placeholder={searchPlaceholder}
                            className="min-w-0 flex-1 bg-transparent text-sm text-rp-ink outline-none placeholder:text-rp-muted"
                        />
                        {query ? (
                            <button
                                type="button"
                                onClick={() => setQuery('')}
                                aria-label="Clear search"
                                className="inline-flex size-7 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                            >
                                <X size={14} />
                            </button>
                        ) : null}
                    </label>
                    <div className="max-h-52 overflow-y-auto custom-scrollbar divide-y divide-rp-line/40">
                        {sortedOptions.map(o => {
                            const checked = selectedSet.has(o.value);
                            return (
                                <label
                                    key={o.value}
                                    className={cn(
                                        'flex min-h-11 cursor-pointer items-center gap-2.5 px-3.5 py-2 text-sm transition-colors hover:bg-rp-inset/70',
                                        checked ? 'font-medium text-rp-ink' : 'text-rp-ink'
                                    )}
                                >
                                    <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => toggle(o.value)}
                                        className="size-4 shrink-0 cursor-pointer rounded accent-rp-ink"
                                    />
                                    <span className="min-w-0 flex-1 truncate">{o.label}</span>
                                </label>
                            );
                        })}
                        {sortedOptions.length === 0 ? (
                            <p className="px-3.5 py-3 text-sm text-rp-muted">No matches</p>
                        ) : null}
                    </div>
                </div>
            ) : null}
        </div>
    );
};

const SEASONS: Array<{ value: TravelSeason; label: string }> = [
    { value: 'spring', label: 'Spring' },
    { value: 'summer', label: 'Summer' },
    { value: 'autumn', label: 'Autumn' },
    { value: 'winter', label: 'Winter' },
];

const MODE_META: Record<FilterLegMode, { label: string; icon: any }> = {
    flight: { label: 'Flight', icon: Airplane },
    rail: { label: 'Rail', icon: Train },
    road: { label: 'Road', icon: Car },
    sea: { label: 'Sea', icon: Boat },
};

const DISTANCE_PRESETS: Array<{ id: string; label: string; min: number | null; max: number | null }> = [
    { id: 'any', label: 'Any distance', min: null, max: null },
    { id: 'short', label: 'Short (<500 km)', min: null, max: 500 },
    { id: 'medium', label: 'Medium (500–3,000 km)', min: 500, max: 3000 },
    { id: 'long', label: 'Long (3,000+ km)', min: 3000, max: null },
];

const toggleItem = <T,>(list: T[] | undefined, value: T): T[] => {
    const arr = list || [];
    return arr.includes(value) ? arr.filter(x => x !== value) : [...arr, value];
};

export const MapFilterSheet: React.FC<MapFilterSheetProps> = props => {
    const { open, onClose, topOffset, activeFilterCount, onClear, facets, stats } = props;
    const [moreOpen, setMoreOpen] = useState(false);
    const currentYear = String(new Date().getFullYear());
    const yearOptions = useMemo(
        () => [{ value: 'all', label: 'All years' }, ...props.years.map(y => ({ value: y, label: y }))],
        [props.years]
    );

    const advancedActiveCount =
        ((props.seasonFilter?.length ?? 0) > 0 ? 1 : 0) +
        ((props.classificationFilter?.length ?? 0) > 0 ? 1 : 0) +
        ((props.providerFilter?.length ?? 0) > 0 ? 1 : 0) +
        ((props.cabinFilter?.length ?? 0) > 0 ? 1 : 0) +
        ((props.memberFilter?.length ?? 0) > 0 ? 1 : 0) +
        (props.minDistanceKm != null || props.maxDistanceKm != null ? 1 : 0) +
        ((props.provenanceFilter?.length ?? 0) > 0 ? 1 : 0);

    const clearAction = (count: number, clear: () => void, label: string) =>
        count > 0 ? (
            <button
                type="button"
                onClick={clear}
                className="min-h-11 px-2 text-xs font-medium text-rp-muted hover:text-rp-ink"
                aria-label={`Clear ${label} filter`}
            >
                Clear ({count})
            </button>
        ) : null;

    const flightsOnlyActive =
        props.modeFilter?.length === 1 && props.modeFilter[0] === 'flight';
    const railRoadActive =
        props.modeFilter?.length === 2 &&
        props.modeFilter.includes('rail') &&
        props.modeFilter.includes('road');

    const parseKmInput = (raw: string): number | null => {
        if (!raw.trim()) return null;
        const n = Number(raw);
        return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
    };

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Filter"
            subtitle={activeFilterCount ? `${activeFilterCount} active` : undefined}
            topOffset={topOffset}
            footer={
                <>
                    <button
                        type="button"
                        onClick={onClear}
                        disabled={!activeFilterCount}
                        className="min-h-11 rounded-full px-4 text-sm font-medium text-rp-muted hover:bg-rp-inset hover:text-rp-ink disabled:opacity-40"
                    >
                        Clear filters
                    </button>
                    <PrimaryButton onClick={onClose}>
                        {stats
                            ? `Show ${stats.visibleLegs.toLocaleString('en-US')} ${stats.visibleLegs === 1 ? 'journey' : 'journeys'}`
                            : 'Done'}
                    </PrimaryButton>
                </>
            }
        >
            <div className="flex flex-col gap-5">
                {stats ? (
                    <div className="flex items-center justify-between rounded-rp-inset bg-rp-inset/60 px-3.5 py-2.5 text-xs text-rp-muted">
                        <span>Showing</span>
                        <span className="rp-tabular font-medium text-rp-ink">
                            {stats.visibleLegs} of {stats.eligibleLegs} journeys · {stats.visibleTrips} of {stats.eligibleTrips} trips
                        </span>
                    </div>
                ) : null}

                {props.isScratchMode ? (
                    <p className="rounded-rp-inset bg-rp-inset/60 px-3.5 py-2.5 text-xs text-rp-muted">
                        Atlas country statuses (visited, lived, layover, wishlist) are shown globally. Filters below apply to route overlays only.
                    </p>
                ) : null}

                {/* Quick presets (subtle neutral toggle style, never competing dark CTAs) */}
                <div className="flex flex-wrap gap-1.5">
                    {(['Past', 'Upcoming', 'Planning'] as const).map(st => {
                        const active = props.statusFilter === st;
                        return (
                            <button
                                key={st}
                                type="button"
                                aria-pressed={active}
                                onClick={() => props.setStatusFilter(active ? 'all' : st)}
                                className={cn(
                                    'inline-flex min-h-11 items-center rounded-full border px-3.5 text-xs font-medium transition-colors md:min-h-9',
                                    active
                                        ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink'
                                        : 'border-rp-line bg-rp-surface text-rp-muted hover:text-rp-ink'
                                )}
                            >
                                {st}
                            </button>
                        );
                    })}
                    {props.setModeFilter ? (
                        <>
                            <button
                                type="button"
                                aria-pressed={Boolean(flightsOnlyActive)}
                                onClick={() => props.setModeFilter?.(flightsOnlyActive ? [] : ['flight'])}
                                className={cn(
                                    'inline-flex min-h-11 items-center rounded-full border px-3.5 text-xs font-medium transition-colors md:min-h-9',
                                    flightsOnlyActive
                                        ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink'
                                        : 'border-rp-line bg-rp-surface text-rp-muted hover:text-rp-ink'
                                )}
                            >
                                Flights only
                            </button>
                            <button
                                type="button"
                                aria-pressed={Boolean(railRoadActive)}
                                onClick={() => props.setModeFilter?.(railRoadActive ? [] : ['rail', 'road'])}
                                className={cn(
                                    'inline-flex min-h-11 items-center rounded-full border px-3.5 text-xs font-medium transition-colors md:min-h-9',
                                    railRoadActive
                                        ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink'
                                        : 'border-rp-line bg-rp-surface text-rp-muted hover:text-rp-ink'
                                )}
                            >
                                Rail &amp; road
                            </button>
                        </>
                    ) : null}
                    {props.years.includes(currentYear) ? (
                        <button
                            type="button"
                            aria-pressed={props.yearFilter === currentYear}
                            onClick={() => props.setYearFilter(props.yearFilter === currentYear ? 'all' : currentYear)}
                            className={cn(
                                'inline-flex min-h-11 items-center rounded-full border px-3.5 text-xs font-medium transition-colors md:min-h-9',
                                props.yearFilter === currentYear
                                    ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink'
                                    : 'border-rp-line bg-rp-surface text-rp-muted hover:text-rp-ink'
                            )}
                        >
                            {currentYear}
                        </button>
                    ) : null}
                </div>

                {props.setFilterScope ? (
                    <div className="flex flex-col gap-1.5">
                        <span className="px-1 text-xs font-medium text-rp-muted">Filter scope</span>
                        <RpSegmented
                            label="Filter scope"
                            value={props.filterScope ?? 'matching_legs'}
                            onChange={props.setFilterScope}
                            options={[
                                { value: 'matching_legs', label: 'Matching journeys' },
                                { value: 'matching_trips', label: 'Entire trips' },
                            ]}
                        />
                    </div>
                ) : null}

                <RpSection icon={Calendar} title="Trip">
                    <div className={cn('grid gap-2 py-2', props.years.length > 0 ? 'grid-cols-2' : 'grid-cols-1')}>
                        <SelectDropdown
                            label="Status"
                            value={props.statusFilter}
                            options={STATUSES}
                            onChange={v => props.setStatusFilter(v as Status)}
                        />
                        {props.years.length > 0 ? (
                            <SelectDropdown
                                label="Year"
                                value={props.yearFilter}
                                options={yearOptions}
                                onChange={props.setYearFilter}
                            />
                        ) : null}
                    </div>
                </RpSection>

                {props.setModeFilter && (facets?.modes?.length ?? 0) > 0 ? (
                    <RpSection
                        icon={Airplane}
                        title="Transport mode"
                        action={clearAction(props.modeFilter?.length ?? 0, () => props.setModeFilter?.([]), 'transport mode')}
                    >
                        <div className="flex flex-wrap gap-2 py-2">
                            {facets!.modes.map(m => {
                                const Icon = MODE_META[m.value].icon;
                                return (
                                    <RpChip
                                        key={m.value}
                                        selected={Boolean(props.modeFilter?.includes(m.value))}
                                        onClick={() => props.setModeFilter?.(toggleItem(props.modeFilter, m.value))}
                                    >
                                        <Icon size={15} aria-hidden />
                                        {m.label}
                                    </RpChip>
                                );
                            })}
                        </div>
                    </RpSection>
                ) : null}

                <RpSection
                    icon={Globe}
                    title="Country"
                    action={clearAction(props.countryFilter.length, () => props.setCountryFilter([]), 'country')}
                >
                    <MultiSelectDropdown
                        label="Country"
                        placeholder="Any country"
                        searchPlaceholder="Search countries"
                        options={props.countries}
                        selected={props.countryFilter}
                        onChange={props.setCountryFilter}
                    />
                    <p className="px-1 pb-1 text-xs text-rp-muted">
                        Matches origin or destination countries.
                    </p>
                </RpSection>

                <RpSection
                    icon={AirplaneTakeoff}
                    title="From"
                    action={clearAction(props.depFilter.length, () => props.setDepFilter([]), 'origin')}
                >
                    <MultiSelectDropdown
                        label="From"
                        placeholder="Any airport or city"
                        searchPlaceholder="Search origin"
                        options={props.origins}
                        selected={props.depFilter}
                        onChange={props.setDepFilter}
                    />
                </RpSection>

                <RpSection
                    icon={AirplaneLanding}
                    title="To"
                    action={clearAction(props.arrFilter.length, () => props.setArrFilter([]), 'destination')}
                >
                    <MultiSelectDropdown
                        label="To"
                        placeholder="Any airport or city"
                        searchPlaceholder="Search destination"
                        options={props.destinations}
                        selected={props.arrFilter}
                        onChange={props.setArrFilter}
                    />
                </RpSection>

                <RpSection icon={CalendarBlank} title="Dates">
                    <div className="grid grid-cols-2 gap-2 py-2">
                        <div className="flex flex-col gap-1">
                            <span className="px-1 text-xs text-rp-muted">From</span>
                            <RpDatePicker label="From" value={props.dateFrom} max={props.dateTo || undefined} onChange={props.setDateFrom} placeholder="Any" clearable className="rounded-full px-4" />
                        </div>
                        <div className="flex flex-col gap-1">
                            <span className="px-1 text-xs text-rp-muted">To</span>
                            <RpDatePicker label="To" value={props.dateTo} min={props.dateFrom || undefined} onChange={props.setDateTo} placeholder="Any" clearable className="rounded-full px-4" />
                        </div>
                    </div>
                </RpSection>

                {/* Progressive disclosure: More filters */}
                <div className="border-t border-rp-line pt-2">
                    <button
                        type="button"
                        aria-expanded={moreOpen}
                        onClick={() => setMoreOpen(o => !o)}
                        className="flex min-h-11 w-full items-center justify-between rounded-rp-inset px-2 text-sm font-medium text-rp-ink hover:bg-rp-inset/70"
                    >
                        <span className="inline-flex items-center gap-2">
                            <SlidersHorizontal size={16} className="text-rp-muted" aria-hidden />
                            <span>More filters</span>
                            {advancedActiveCount > 0 ? (
                                <span className="rounded-full bg-rp-ink px-2 py-0.5 text-xs font-medium text-rp-on-ink rp-tabular">
                                    {advancedActiveCount}
                                </span>
                            ) : null}
                        </span>
                        <CaretDown
                            size={16}
                            aria-hidden
                            className={cn('text-rp-muted transition-transform duration-150', moreOpen && 'rotate-180')}
                        />
                    </button>

                    {moreOpen ? (
                        <div className="mt-3 flex flex-col gap-5">
                            {props.setSeasonFilter ? (
                                <RpSection
                                    icon={Sun}
                                    title="Season"
                                    action={clearAction(props.seasonFilter?.length ?? 0, () => props.setSeasonFilter?.([]), 'season')}
                                >
                                    <div className="flex flex-wrap gap-2 py-2">
                                        {SEASONS.map(s => (
                                            <RpChip
                                                key={s.value}
                                                selected={Boolean(props.seasonFilter?.includes(s.value))}
                                                onClick={() => props.setSeasonFilter?.(toggleItem(props.seasonFilter, s.value))}
                                            >
                                                {s.label}
                                            </RpChip>
                                        ))}
                                    </div>
                                </RpSection>
                            ) : null}

                            {props.setClassificationFilter && (facets?.classifications?.length ?? 0) > 0 ? (
                                <RpSection
                                    icon={Tag}
                                    title="Trip type"
                                    action={clearAction(props.classificationFilter?.length ?? 0, () => props.setClassificationFilter?.([]), 'trip type')}
                                >
                                    <div className="flex flex-wrap gap-2 py-2">
                                        {facets!.classifications.map(c => (
                                            <RpChip
                                                key={c.value}
                                                selected={Boolean(props.classificationFilter?.includes(c.value))}
                                                onClick={() => props.setClassificationFilter?.(toggleItem(props.classificationFilter, c.value))}
                                            >
                                                {c.label}
                                            </RpChip>
                                        ))}
                                    </div>
                                </RpSection>
                            ) : null}

                            {props.setProviderFilter && (facets?.providers?.length ?? 0) > 0 ? (
                                <RpSection
                                    icon={Airplane}
                                    title="Operators & carriers"
                                    action={clearAction(props.providerFilter?.length ?? 0, () => props.setProviderFilter?.([]), 'operator')}
                                >
                                    <MultiSelectDropdown
                                        label="Operators"
                                        placeholder="Any operator"
                                        searchPlaceholder="Search airlines or operators"
                                        options={facets!.providers}
                                        selected={props.providerFilter ?? []}
                                        onChange={props.setProviderFilter}
                                    />
                                </RpSection>
                            ) : null}

                            {props.setCabinFilter && (facets?.cabins?.length ?? 0) > 0 ? (
                                <RpSection
                                    icon={Airplane}
                                    title="Cabin class"
                                    action={clearAction(props.cabinFilter?.length ?? 0, () => props.setCabinFilter?.([]), 'cabin')}
                                >
                                    <div className="flex flex-wrap gap-2 py-2">
                                        {facets!.cabins.map(c => (
                                            <RpChip
                                                key={c.value}
                                                selected={Boolean(props.cabinFilter?.includes(c.value))}
                                                onClick={() => props.setCabinFilter?.(toggleItem(props.cabinFilter, c.value))}
                                            >
                                                {c.label}
                                            </RpChip>
                                        ))}
                                    </div>
                                </RpSection>
                            ) : null}

                            {props.setMemberFilter && (facets?.members?.length ?? 0) > 0 ? (
                                <RpSection
                                    icon={Users}
                                    title="Travelers"
                                    action={clearAction(props.memberFilter?.length ?? 0, () => props.setMemberFilter?.([]), 'traveler')}
                                >
                                    <MultiSelectDropdown
                                        label="Travelers"
                                        placeholder="Anyone"
                                        searchPlaceholder="Search travelers"
                                        options={facets!.members}
                                        selected={props.memberFilter ?? []}
                                        onChange={props.setMemberFilter}
                                    />
                                    {(props.memberFilter?.length ?? 0) > 1 && props.setMemberMatch ? (
                                        <div className="flex flex-col gap-1.5 pt-1">
                                            <span className="px-1 text-xs text-rp-muted">Match selected travelers</span>
                                            <RpSegmented
                                                label="Traveler match mode"
                                                value={props.memberMatch ?? 'any'}
                                                onChange={props.setMemberMatch}
                                                options={[
                                                    { value: 'any', label: 'Any selected' },
                                                    { value: 'all', label: 'All together' },
                                                ]}
                                            />
                                        </div>
                                    ) : null}
                                </RpSection>
                            ) : null}

                            {props.setMinDistanceKm && props.setMaxDistanceKm ? (
                                <RpSection
                                    icon={Path}
                                    title="Distance (km)"
                                    action={clearAction(
                                        props.minDistanceKm != null || props.maxDistanceKm != null ? 1 : 0,
                                        () => { props.setMinDistanceKm?.(null); props.setMaxDistanceKm?.(null); },
                                        'distance'
                                    )}
                                >
                                    <div className="flex flex-wrap gap-2 py-2">
                                        {DISTANCE_PRESETS.map(p => (
                                            <RpChip
                                                key={p.id}
                                                selected={(props.minDistanceKm ?? null) === p.min && (props.maxDistanceKm ?? null) === p.max}
                                                onClick={() => { props.setMinDistanceKm?.(p.min); props.setMaxDistanceKm?.(p.max); }}
                                            >
                                                {p.label}
                                            </RpChip>
                                        ))}
                                    </div>
                                    <div className="grid grid-cols-2 gap-2 pb-1">
                                        <label className="flex flex-col gap-1">
                                            <span className="px-1 text-xs text-rp-muted">Min km</span>
                                            <input
                                                type="number"
                                                min={0}
                                                inputMode="numeric"
                                                placeholder="0"
                                                value={props.minDistanceKm ?? ''}
                                                onChange={e => props.setMinDistanceKm?.(parseKmInput(e.target.value))}
                                                className={RP_FIELD}
                                            />
                                        </label>
                                        <label className="flex flex-col gap-1">
                                            <span className="px-1 text-xs text-rp-muted">Max km</span>
                                            <input
                                                type="number"
                                                min={0}
                                                inputMode="numeric"
                                                placeholder="Any"
                                                value={props.maxDistanceKm ?? ''}
                                                onChange={e => props.setMaxDistanceKm?.(parseKmInput(e.target.value))}
                                                className={RP_FIELD}
                                            />
                                        </label>
                                    </div>
                                </RpSection>
                            ) : null}

                            {props.setProvenanceFilter && (facets?.provenances?.length ?? 0) > 1 ? (
                                <RpSection
                                    icon={Path}
                                    title="Path source"
                                    action={clearAction(props.provenanceFilter?.length ?? 0, () => props.setProvenanceFilter?.([]), 'path source')}
                                >
                                    <div className="flex flex-wrap gap-2 py-2">
                                        {facets!.provenances.map(p => (
                                            <RpChip
                                                key={p.value}
                                                selected={Boolean(props.provenanceFilter?.includes(p.value))}
                                                onClick={() => props.setProvenanceFilter?.(toggleItem(props.provenanceFilter, p.value))}
                                            >
                                                {p.label}
                                            </RpChip>
                                        ))}
                                    </div>
                                </RpSection>
                            ) : null}
                        </div>
                    ) : null}
                </div>
            </div>
        </RpSheet>
    );
};
