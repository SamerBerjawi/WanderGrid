import React, { useMemo, useState } from 'react';
import { RpChip, RpRow, RpSection, RpSheet, RpToggle } from '../ui';
import {
    Airplane, BookOpen, Calendar, Check, Export, Globe, MapPin, Path, Play, Users,
} from '../../ui/hugeicons';
import type { Trip, User, VisitedItem } from '../../../types';
import type { MapModel } from './mapModel';
import { availableRecapYears, buildTravelRecap, type RecapTemplate } from '../../../utils/mapRecap';
import { isRealTrip } from '../../../utils/tripKind';
import { formatDate } from '../../../utils/formatters';

export interface MapRecapSheetProps {
    open: boolean;
    onClose: () => void;
    topOffset: number;
    trips: Trip[];
    visitedItems: VisitedItem[];
    model: MapModel;
    users: User[];
    countryCodeOf?: (lng: number, lat: number) => { code: string; name: string } | null;
    onPlayReplay: (options: { year?: number | null }) => void;
    onOpenExport: () => void;
}

const TEMPLATES: Array<{ id: RecapTemplate; label: string }> = [
    { id: 'annual', label: 'Annual' },
    { id: 'trip', label: 'Trip story' },
    { id: 'family', label: 'Family' },
    { id: 'aviation', label: 'Aviation' },
    { id: 'scratch', label: 'Scratch map' },
];

export const MapRecapSheet: React.FC<MapRecapSheetProps> = ({
    open,
    onClose,
    topOffset,
    trips,
    visitedItems,
    model,
    users,
    countryCodeOf,
    onPlayReplay,
    onOpenExport,
}) => {
    const years = useMemo(() => availableRecapYears(trips, model.legs), [trips, model.legs]);
    const [template, setTemplate] = useState<RecapTemplate>('annual');
    const [year, setYear] = useState<number | null>(() => years[0] ?? null);
    const [tripId, setTripId] = useState<string | null>(null);
    const [excludedTripIds, setExcludedTripIds] = useState<string[]>([]);
    const [includePeople, setIncludePeople] = useState(true);
    const [includeDates, setIncludeDates] = useState(true);
    const [includeLocations, setIncludeLocations] = useState(true);

    const activeYear = year && years.includes(year) ? year : (years[0] ?? null);

    const recap = useMemo(() => buildTravelRecap({
        trips,
        visitedItems,
        model,
        users,
        countryCodeOf,
        options: {
            template,
            year: activeYear,
            tripId,
            excludedTripIds,
            includePeople,
            includeDates,
            includeLocations,
        },
    }), [trips, visitedItems, model, users, countryCodeOf, template, activeYear, tripId, excludedTripIds, includePeople, includeDates, includeLocations]);

    const toggleTripExcluded = (id: string) => {
        setExcludedTripIds(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
    };

    const realTrips = useMemo(() => trips.filter(t => t.status !== 'Cancelled' && isRealTrip(t)), [trips]);

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Travel story & recap"
            subtitle="Deterministic summary of your authorized journeys"
            topOffset={topOffset}
            width={440}
            footer={
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                        type="button"
                        onClick={() => {
                            onClose();
                            onPlayReplay({ year: template === 'annual' ? activeYear : null });
                        }}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-ink px-4 text-xs font-medium text-rp-on-ink hover:bg-rp-ink/90"
                    >
                        <Play size={14} aria-hidden />
                        Play in Replay
                    </button>
                    <button
                        type="button"
                        onClick={() => { onClose(); onOpenExport(); }}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-4 text-xs font-medium text-rp-ink hover:bg-rp-line"
                    >
                        <Export size={14} aria-hidden />
                        Export &amp; share
                    </button>
                </div>
            }
        >
            <div className="flex flex-col gap-5 py-2">
                {/* Template picker */}
                <div className="space-y-2">
                    <span className="block text-2xs font-semibold uppercase tracking-wide text-rp-muted">Story format</span>
                    <div className="flex flex-wrap gap-1.5">
                        {TEMPLATES.map(t => (
                            <RpChip key={t.id} selected={template === t.id} onClick={() => setTemplate(t.id)}>
                                {t.label}
                            </RpChip>
                        ))}
                    </div>
                    {template === 'annual' && years.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5 pt-1" role="group" aria-label="Recap year">
                            {years.map(y => (
                                <RpChip key={y} selected={activeYear === y} onClick={() => setYear(y)}>{y}</RpChip>
                            ))}
                        </div>
                    ) : null}
                    {template === 'trip' && realTrips.length > 0 ? (
                        <select
                            aria-label="Choose trip for story"
                            value={tripId || realTrips[0]?.id || ''}
                            onChange={e => setTripId(e.target.value)}
                            className="min-h-11 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                        >
                            {realTrips.map(t => (
                                <option key={t.id} value={t.id}>{t.name}</option>
                            ))}
                        </select>
                    ) : null}
                </div>

                {/* Deterministic Recap Preview Card */}
                <div className="rounded-rp-tile border border-rp-line bg-rp-inset p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                        <div>
                            <p className="text-2xs font-medium uppercase tracking-wide text-rp-muted">{recap.templateLabel}</p>
                            <h3 className="text-lg font-semibold text-rp-ink">{recap.headline}</h3>
                            <p className="text-xs text-rp-muted">{recap.periodLabel}</p>
                        </div>
                        <BookOpen size={18} className="shrink-0 text-rp-muted" aria-hidden />
                    </div>

                    <div className="grid grid-cols-3 gap-2 text-center">
                        <div className="rounded-rp-inset bg-rp-surface px-2 py-2.5">
                            <span className="rp-tabular block text-base font-semibold text-rp-ink">{recap.totals.journeys.toLocaleString('en-US')}</span>
                            <span className="text-2xs text-rp-muted">Journeys</span>
                        </div>
                        <div className="rounded-rp-inset bg-rp-surface px-2 py-2.5">
                            <span className="rp-tabular block text-base font-semibold text-rp-ink">{recap.totals.distanceKm.toLocaleString('en-US')}</span>
                            <span className="text-2xs text-rp-muted">km ({recap.totals.earthOrbits}× Earth)</span>
                        </div>
                        <div className="rounded-rp-inset bg-rp-surface px-2 py-2.5">
                            <span className="rp-tabular block text-base font-semibold text-rp-ink">{recap.totals.countriesCount}</span>
                            <span className="text-2xs text-rp-muted">{recap.totals.travelDays !== null ? `${recap.totals.travelDays}d away` : 'Countries'}</span>
                        </div>
                    </div>

                    {recap.longestJourney ? (
                        <div className="rounded-rp-inset bg-rp-surface px-3 py-2 text-xs">
                            <span className="block text-2xs text-rp-muted">Longest leg</span>
                            <span className="font-medium text-rp-ink">
                                {recap.longestJourney.origin} → {recap.longestJourney.destination}
                            </span>
                            <span className="rp-tabular text-rp-muted">
                                {' · '}
                                {recap.longestJourney.distanceKm.toLocaleString('en-US')} km
                                {recap.longestJourney.date ? ` · ${formatDate(recap.longestJourney.date, 'short-with-year')}` : ''}
                            </span>
                        </div>
                    ) : null}

                    {recap.modeBreakdown.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5 text-2xs">
                            {recap.modeBreakdown.map(m => (
                                <span key={m.mode} className="rounded-full bg-rp-surface px-2.5 py-1 text-rp-ink">
                                    <span className="capitalize font-medium">{m.mode}</span> · {m.count} ({m.sharePct}%)
                                </span>
                            ))}
                        </div>
                    ) : null}

                    {recap.firstVisitCountries.length > 0 ? (
                        <div className="space-y-1">
                            <span className="block text-2xs text-rp-muted">Countries explored</span>
                            <div className="flex flex-wrap gap-1">
                                {recap.firstVisitCountries.map(c => (
                                    <span key={c.code} className="rounded-full bg-rp-green/15 px-2.5 py-0.5 text-2xs font-medium text-rp-green">
                                        {c.name}
                                    </span>
                                ))}
                            </div>
                        </div>
                    ) : null}

                    {recap.mostVisitedPlaces.length > 0 ? (
                        <div className="space-y-1">
                            <span className="block text-2xs text-rp-muted">Most visited places</span>
                            <ul className="space-y-1 text-xs">
                                {recap.mostVisitedPlaces.map(p => (
                                    <li key={p.id} className="flex items-center justify-between text-rp-ink">
                                        <span className="truncate">{p.label}</span>
                                        <span className="rp-tabular text-rp-muted">{p.count}×</span>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    ) : null}

                    {recap.geographicSpread.northMost && recap.geographicSpread.southMost ? (
                        <p className="text-2xs text-rp-muted">
                            Span: {recap.geographicSpread.latSpanDeg}° N/S · {recap.geographicSpread.lngSpanDeg}° E/W
                            {includeLocations ? ` (${recap.geographicSpread.northMost.label} to ${recap.geographicSpread.southMost.label})` : ''}
                        </p>
                    ) : null}

                    {recap.peopleNames.length > 0 ? (
                        <p className="text-2xs text-rp-muted">
                            Travelers included: {recap.peopleNames.join(', ')}
                        </p>
                    ) : null}

                    {recap.photos.length > 0 ? (
                        <div className="grid grid-cols-3 gap-1.5">
                            {recap.photos.map(ph => (
                                <img
                                    key={ph.tripId}
                                    src={ph.url}
                                    alt={ph.title}
                                    className="aspect-[4/3] w-full rounded-rp-inset object-cover"
                                />
                            ))}
                        </div>
                    ) : null}

                    {recap.notes.map(n => (
                        <p key={n} className="text-2xs text-rp-muted">{n}</p>
                    ))}
                </div>

                {/* Privacy & inclusion controls */}
                <RpSection icon={Globe} title="Privacy & content">
                    <RpToggle icon={Users} label="Include travelers" hint="First names only from included trips" checked={includePeople} onChange={setIncludePeople} />
                    <RpToggle icon={Calendar} label="Include dates" hint="Show calendar years and trip duration" checked={includeDates} onChange={setIncludeDates} />
                    <RpToggle icon={MapPin} label="Include place names & photos" hint="Hide specific cities and covers when off" checked={includeLocations} onChange={setIncludeLocations} />
                </RpSection>

                {recap.candidateTrips.length > 0 ? (
                    <RpSection icon={Path} title={`Trips in recap (${recap.candidateTrips.filter(c => c.included).length}/${recap.candidateTrips.length})`}>
                        <ul className="space-y-1 py-1">
                            {recap.candidateTrips.map(t => (
                                <li key={t.id}>
                                    <button
                                        type="button"
                                        aria-pressed={t.included}
                                        onClick={() => toggleTripExcluded(t.id)}
                                        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-rp-inset bg-rp-surface px-3 py-2 text-left text-xs hover:bg-rp-inset"
                                    >
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate font-medium text-rp-ink">{t.name}</span>
                                            <span className="text-2xs text-rp-muted">{t.legsCount} legs · {t.distanceKm.toLocaleString('en-US')} km</span>
                                        </span>
                                        <span className={`flex size-6 shrink-0 items-center justify-center rounded-full ${t.included ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset text-rp-muted'}`}>
                                            {t.included ? <Check size={13} aria-hidden /> : null}
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    </RpSection>
                ) : (
                    <RpRow icon={Airplane} label="No matching past trips" hint="Try selecting another year or story template.">
                        <span className="text-2xs text-rp-muted">Empty</span>
                    </RpRow>
                )}
            </div>
        </RpSheet>
    );
};
