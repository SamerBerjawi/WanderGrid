import React, { useMemo } from 'react';
import type { Trip, User } from '../../../types';
import type { LngLat, MapModel, MapPlace, MapRoute } from './mapModel';
import type { ScratchCityPin } from '../../../hooks/useExpeditionMapData';
import {
    computeCorridorFrequency,
    computeCountryChoropleth,
    computeDistanceRings,
    computeHubAnalysis,
    computeTimeSpent,
    computeTravelPatterns,
    computeVisitDensity,
    type AnalyticsLayerId,
    type ChoroplethMetric,
} from '../../../utils/mapAnalytics';
import { compareTwoTravelers } from '../../../utils/mapTravelers';
import { getFlagEmoji } from '../../../services/routeCorridor';
import {
    Airplane,
    ArrowRight,
    ChartBar,
    Clock,
    Compass,
    Globe,
    MapPin,
    Path,
    TrendUp,
    Users,
} from '../../ui/hugeicons';
import { RpChip, RpSection, RpSheet } from '../ui';
import { RpSegmented } from './MapSettingsSheet';

export interface MapAnalyticsOverlayData {
    choropleth?: { values: Record<string, number>; max: number } | null;
    densityPoints?: Array<{ lng: number; lat: number; weight: number; label: string }> | null;
    distanceRings?: GeoJSON.FeatureCollection | null;
    routeComparisonMap?: Record<string, 'a' | 'b' | 'shared'> | null;
}

export interface MapAnalyticsSheetProps {
    open: boolean;
    onClose: () => void;
    topOffset: number;
    layer: AnalyticsLayerId;
    onLayerChange: (layer: AnalyticsLayerId) => void;
    choroplethMetric: ChoroplethMetric;
    onChoroplethMetricChange: (m: ChoroplethMetric) => void;
    ringOriginId: string | null;
    onRingOriginChange: (placeId: string | null) => void;
    compareA: string;
    compareB: string;
    onCompareChange: (a: string, b: string) => void;
    trips: Trip[];
    visitedPlaces: ScratchCityPin[];
    model: MapModel;
    users: User[];
    continentsMap: Map<string, string> | null;
    currency?: string;
    onSelectRoute: (route: MapRoute) => void;
    onSelectPlace: (place: MapPlace) => void;
    onSelectCountry: (code: string, name: string) => void;
    onFocusPoint: (lng: number, lat: number, zoom?: number) => void;
}

const LAYERS: Array<{ id: AnalyticsLayerId; label: string; icon: any }> = [
    { id: 'country_choropleth', label: 'Countries', icon: Globe },
    { id: 'visit_density', label: 'Density', icon: MapPin },
    { id: 'hub_analysis', label: 'Hubs', icon: Airplane },
    { id: 'corridor_frequency', label: 'Corridors', icon: Path },
    { id: 'time_spent', label: 'Time spent', icon: Clock },
    { id: 'distance_origin', label: 'Distance rings', icon: Compass },
    { id: 'traveler_compare', label: 'Travelers', icon: Users },
    { id: 'travel_patterns', label: 'Patterns', icon: TrendUp },
];

export const buildAnalyticsOverlay = (
    layer: AnalyticsLayerId,
    options: {
        trips: Trip[];
        visitedPlaces: ScratchCityPin[];
        model: MapModel;
        users: User[];
        choroplethMetric: ChoroplethMetric;
        ringOriginPlace: MapPlace | null;
        compareA: string;
        compareB: string;
    },
): MapAnalyticsOverlayData => {
    if (layer === 'country_choropleth') {
        const ch = computeCountryChoropleth(options.trips, options.visitedPlaces, options.choroplethMetric);
        return { choropleth: { values: ch.values, max: ch.max } };
    }
    if (layer === 'time_spent') {
        const ts = computeTimeSpent(options.trips);
        const values: Record<string, number> = {};
        let max = 0;
        for (const r of ts.rows) {
            values[r.code] = r.days;
            if (r.days > max) max = r.days;
        }
        return { choropleth: { values, max } };
    }
    if (layer === 'visit_density') {
        const vd = computeVisitDensity(options.trips, options.visitedPlaces);
        return { densityPoints: vd.points };
    }
    if (layer === 'distance_origin' && options.ringOriginPlace) {
        const rings = computeDistanceRings(options.ringOriginPlace.coords, options.ringOriginPlace.label, options.model);
        return { distanceRings: rings.geojson };
    }
    if (layer === 'traveler_compare' && options.compareA && options.compareB && options.compareA !== options.compareB) {
        const cmp = compareTwoTravelers(options.trips, options.compareA, options.compareB, options.users);
        return { routeComparisonMap: cmp.routeOwnership };
    }
    return {};
};

export const MapAnalyticsSheet: React.FC<MapAnalyticsSheetProps> = ({
    open,
    onClose,
    topOffset,
    layer,
    onLayerChange,
    choroplethMetric,
    onChoroplethMetricChange,
    ringOriginId,
    onRingOriginChange,
    compareA,
    compareB,
    onCompareChange,
    trips,
    visitedPlaces,
    model,
    users,
    continentsMap,
    currency = 'USD',
    onSelectRoute,
    onSelectPlace,
    onSelectCountry,
    onFocusPoint,
}) => {
    const allPlaces = useMemo(
        () => [...model.airports, ...model.places].sort((a, b) => b.count - a.count),
        [model.airports, model.places],
    );
    const ringOrigin = useMemo(
        () => allPlaces.find(p => p.id === ringOriginId) ?? null,
        [allPlaces, ringOriginId],
    );

    const density = useMemo(() => computeVisitDensity(trips, visitedPlaces), [trips, visitedPlaces]);
    const choropleth = useMemo(
        () => computeCountryChoropleth(trips, visitedPlaces, choroplethMetric),
        [trips, visitedPlaces, choroplethMetric],
    );
    const hubs = useMemo(() => computeHubAnalysis(model), [model]);
    const corridors = useMemo(() => computeCorridorFrequency(model), [model]);
    const timeSpent = useMemo(() => computeTimeSpent(trips), [trips]);
    const patterns = useMemo(
        () => computeTravelPatterns(trips, model, continentsMap, currency),
        [trips, model, continentsMap, currency],
    );
    const rings = useMemo(
        () => (ringOrigin ? computeDistanceRings(ringOrigin.coords, ringOrigin.label, model) : null),
        [ringOrigin, model],
    );
    const comparison = useMemo(
        () => (compareA && compareB && compareA !== compareB ? compareTwoTravelers(trips, compareA, compareB, users) : null),
        [trips, compareA, compareB, users],
    );

    const activeMeta =
        layer === 'visit_density' ? density.meta
            : layer === 'country_choropleth' ? choropleth.meta
            : layer === 'hub_analysis' ? hubs.meta
            : layer === 'corridor_frequency' ? corridors.meta
            : layer === 'time_spent' ? timeSpent.meta
            : layer === 'distance_origin' && rings ? rings.meta
            : patterns.meta;

    return (
        <RpSheet
            open={open}
            modal={false}
            onClose={onClose}
            topOffset={topOffset}
            title="Travel Analytics"
            subtitle={activeMeta.title}
        >
            <div className="flex flex-col gap-4">
                <div className="flex flex-wrap gap-1.5">
                    {LAYERS.map(item => {
                        const Icon = item.icon;
                        return (
                            <RpChip
                                key={item.id}
                                selected={layer === item.id}
                                onClick={() => onLayerChange(item.id)}
                                className="px-3 text-xs"
                            >
                                <Icon size={14} aria-hidden />
                                {item.label}
                            </RpChip>
                        );
                    })}
                </div>

                {/* Definition & completeness note */}
                <div className="rounded-rp-inset bg-rp-inset/60 px-3.5 py-2.5 text-xs text-rp-muted space-y-1">
                    <p className="text-rp-ink font-medium">{activeMeta.definition}</p>
                    <p className="flex flex-wrap justify-between gap-2">
                        <span>Scope: {activeMeta.scope}</span>
                        <span className="rp-tabular">Coverage: {activeMeta.completeness.known}/{activeMeta.completeness.total}</span>
                    </p>
                    {activeMeta.completeness.note ? <p>{activeMeta.completeness.note}</p> : null}
                </div>

                {layer === 'country_choropleth' ? (
                    <>
                        <RpSegmented
                            label="Choropleth metric"
                            value={choroplethMetric}
                            onChange={onChoroplethMetricChange}
                            options={[
                                { value: 'trips', label: 'Trips' },
                                { value: 'days', label: 'Days' },
                                { value: 'visits', label: 'Visits' },
                            ]}
                        />
                        <RpSection icon={Globe} title="Ranked countries">
                            {choropleth.rows.length === 0 ? (
                                <p className="py-3 text-xs text-rp-muted">No recorded country data for the active filters.</p>
                            ) : (
                                <ul className="divide-y divide-rp-line">
                                    {choropleth.rows.slice(0, 20).map(row => (
                                        <li key={row.code}>
                                            <button
                                                type="button"
                                                onClick={() => onSelectCountry(row.code, row.name)}
                                                className="flex min-h-11 w-full items-center justify-between gap-2 py-2 text-left text-sm hover:opacity-80"
                                            >
                                                <span className="truncate">{getFlagEmoji(row.code)} {row.name}</span>
                                                <span className="rp-tabular font-medium text-rp-ink">{row.value}</span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </RpSection>
                    </>
                ) : null}

                {layer === 'visit_density' ? (
                    <RpSection icon={MapPin} title="Top confirmed places">
                        {density.points.length === 0 ? (
                            <p className="py-3 text-xs text-rp-muted">No geolocated confirmed stays or pins yet.</p>
                        ) : (
                            <ul className="divide-y divide-rp-line">
                                {density.points.slice(0, 20).map(pt => (
                                    <li key={pt.id}>
                                        <button
                                            type="button"
                                            onClick={() => onFocusPoint(pt.lng, pt.lat, 8)}
                                            className="flex min-h-11 w-full items-center justify-between gap-2 py-2 text-left text-sm hover:opacity-80"
                                        >
                                            <span className="truncate text-rp-ink">{pt.label}</span>
                                            <span className="rp-tabular text-xs text-rp-muted">{pt.tripCount} {pt.tripCount === 1 ? 'trip' : 'trips'}</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </RpSection>
                ) : null}

                {layer === 'hub_analysis' ? (
                    <RpSection icon={Airplane} title="Top hubs">
                        {hubs.rows.length === 0 ? (
                            <p className="py-3 text-xs text-rp-muted">No hubs in the active filter view.</p>
                        ) : (
                            <ul className="divide-y divide-rp-line">
                                {hubs.rows.slice(0, 20).map(row => (
                                    <li key={row.place.id}>
                                        <button
                                            type="button"
                                            onClick={() => onSelectPlace(row.place)}
                                            className="flex min-h-12 w-full items-center justify-between gap-2 py-2 text-left"
                                        >
                                            <div className="min-w-0 flex-1">
                                                <span className="block truncate text-sm font-medium text-rp-ink">{row.place.label}</span>
                                                <span className="block text-xs text-rp-muted rp-tabular">
                                                    {row.departures} out · {row.arrivals} in · {row.corridors} corridors
                                                </span>
                                            </div>
                                            <span className="rp-tabular text-sm font-semibold text-rp-ink">{row.movements}</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </RpSection>
                ) : null}

                {layer === 'corridor_frequency' ? (
                    <RpSection icon={Path} title="Most travelled corridors">
                        {corridors.rows.length === 0 ? (
                            <p className="py-3 text-xs text-rp-muted">No corridors match active filters.</p>
                        ) : (
                            <ul className="divide-y divide-rp-line">
                                {corridors.rows.slice(0, 20).map(r => (
                                    <li key={r.id}>
                                        <button
                                            type="button"
                                            onClick={() => onSelectRoute(r)}
                                            className="flex min-h-12 w-full items-center justify-between gap-2 py-2 text-left"
                                        >
                                            <div className="min-w-0 flex-1">
                                                <span className="block truncate text-sm font-medium text-rp-ink">
                                                    {r.originLabel || r.origin} → {r.destinationLabel || r.destination}
                                                </span>
                                                <span className="block text-xs text-rp-muted rp-tabular">
                                                    {Math.round(r.distanceKm).toLocaleString('en-US')} km
                                                </span>
                                            </div>
                                            <span className="rp-tabular text-sm font-semibold text-rp-ink">{r.count}×</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </RpSection>
                ) : null}

                {layer === 'time_spent' ? (
                    <RpSection icon={Clock} title="Days by country (overlap merged)">
                        {timeSpent.rows.length === 0 ? (
                            <p className="py-3 text-xs text-rp-muted">No dated trips available for time-spent analysis.</p>
                        ) : (
                            <ul className="divide-y divide-rp-line">
                                {timeSpent.rows.slice(0, 20).map(r => (
                                    <li key={r.code}>
                                        <button
                                            type="button"
                                            onClick={() => onSelectCountry(r.code, r.name)}
                                            className="flex min-h-11 w-full items-center justify-between gap-2 py-2 text-left text-sm"
                                        >
                                            <span className="truncate">{getFlagEmoji(r.code)} {r.name}</span>
                                            <span className="rp-tabular text-rp-ink font-medium">{r.days} days · {r.tripsCount} trips</span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </RpSection>
                ) : null}

                {layer === 'distance_origin' ? (
                    <div className="flex flex-col gap-3">
                        <label className="flex flex-col gap-1">
                            <span className="px-1 text-xs font-medium text-rp-muted">Select origin hub or city</span>
                            <select
                                aria-label="Distance rings origin"
                                value={ringOriginId ?? ''}
                                onChange={e => onRingOriginChange(e.target.value || null)}
                                className="min-h-11 rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink"
                            >
                                <option value="">Choose an origin (no automatic home)</option>
                                {allPlaces.map(p => (
                                    <option key={p.id} value={p.id}>{p.label}</option>
                                ))}
                            </select>
                        </label>
                        {rings ? (
                            <RpSection icon={Compass} title="Geodesic distance bands">
                                <ul className="divide-y divide-rp-line text-xs">
                                    {rings.bands.map(b => (
                                        <li key={b.radiusKm} className="flex items-center justify-between py-2.5">
                                            <span className="font-medium text-rp-ink">Up to {b.radiusKm.toLocaleString('en-US')} km</span>
                                            <span className="rp-tabular text-rp-muted">{b.placesCount} places · {b.legsTouchingCount} legs</span>
                                        </li>
                                    ))}
                                </ul>
                            </RpSection>
                        ) : (
                            <p className="rounded-rp-inset bg-rp-inset/50 px-3.5 py-3 text-xs text-rp-muted">
                                Pick an airport or city above to draw geodesic distance bands around it.
                            </p>
                        )}
                    </div>
                ) : null}

                {layer === 'traveler_compare' ? (
                    <div className="flex flex-col gap-3">
                        <div className="grid grid-cols-2 gap-2">
                            <label className="flex flex-col gap-1">
                                <span className="px-1 text-xs text-rp-muted">Traveler A</span>
                                <select
                                    aria-label="Traveler A"
                                    value={compareA}
                                    onChange={e => onCompareChange(e.target.value, compareB)}
                                    className="min-h-11 rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink"
                                >
                                    <option value="">Select…</option>
                                    {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                                </select>
                            </label>
                            <label className="flex flex-col gap-1">
                                <span className="px-1 text-xs text-rp-muted">Traveler B</span>
                                <select
                                    aria-label="Traveler B"
                                    value={compareB}
                                    onChange={e => onCompareChange(compareA, e.target.value)}
                                    className="min-h-11 rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink"
                                >
                                    <option value="">Select…</option>
                                    {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                                </select>
                            </label>
                        </div>
                        {comparison ? (
                            <div className="flex flex-col gap-3">
                                <div className="grid grid-cols-3 gap-2 rounded-rp-inset bg-rp-inset/60 p-3 text-xs rp-tabular">
                                    <div>
                                        <span className="block text-rp-rust font-semibold">{comparison.memberAName}</span>
                                        <span>{comparison.statsA.legs} legs</span>
                                    </div>
                                    <div>
                                        <span className="block text-rp-ochre font-semibold">Shared</span>
                                        <span>{comparison.sharedStats.legs} legs</span>
                                    </div>
                                    <div>
                                        <span className="block text-rp-green font-semibold">{comparison.memberBName}</span>
                                        <span>{comparison.statsB.legs} legs</span>
                                    </div>
                                </div>
                                <p className="text-xs text-rp-muted">{comparison.atlasLimitationNote}</p>
                            </div>
                        ) : (
                            <p className="rounded-rp-inset bg-rp-inset/50 px-3.5 py-3 text-xs text-rp-muted">
                                Select two distinct travelers to compare shared and exclusive corridors.
                            </p>
                        )}
                    </div>
                ) : null}

                {layer === 'travel_patterns' ? (
                    <div className="flex flex-col gap-4">
                        <div className="grid grid-cols-2 gap-2">
                            <div className="rounded-rp-inset bg-rp-inset/60 p-3">
                                <span className="block text-xs text-rp-muted">Est. CO2e (DEFRA)</span>
                                <span className="rp-tabular text-base font-semibold text-rp-ink">{patterns.co2Formatted}</span>
                            </div>
                            <div className="rounded-rp-inset bg-rp-inset/60 p-3">
                                <span className="block text-xs text-rp-muted">Trip costs ({patterns.costedTripsCount}/{patterns.totalTripsCount})</span>
                                <span className="rp-tabular text-base font-semibold text-rp-ink">
                                    {patterns.totalBookedCost !== null ? `${patterns.totalBookedCost.toLocaleString('en-US')} ${patterns.currency}` : '—'}
                                </span>
                            </div>
                        </div>

                        <RpSection icon={ChartBar} title="By season">
                            <div className="grid grid-cols-4 gap-2 py-2 text-center text-xs rp-tabular">
                                {patterns.seasons.map(s => (
                                    <div key={s.season} className="rounded-rp-inset bg-rp-surface py-2">
                                        <span className="block text-rp-muted">{s.label}</span>
                                        <span className="font-semibold text-rp-ink">{s.count}</span>
                                    </div>
                                ))}
                            </div>
                        </RpSection>

                        {patterns.continents.length > 0 ? (
                            <RpSection icon={Globe} title="By continent (trips)">
                                <ul className="divide-y divide-rp-line text-xs">
                                    {patterns.continents.map(c => (
                                        <li key={c.continent} className="flex items-center justify-between py-2">
                                            <span>{c.continent}</span>
                                            <span className="rp-tabular font-medium text-rp-ink">{c.count}</span>
                                        </li>
                                    ))}
                                </ul>
                            </RpSection>
                        ) : null}

                        {(patterns.farthestLeg || patterns.longestTrip || patterns.mostFrequentPlace) ? (
                            <RpSection icon={TrendUp} title="Records">
                                <ul className="divide-y divide-rp-line text-xs">
                                    {patterns.farthestLeg ? (
                                        <li className="flex items-center justify-between gap-2 py-2">
                                            <span className="text-rp-muted">Farthest leg</span>
                                            <span className="font-medium text-rp-ink truncate">
                                                {patterns.farthestLeg.originLabel} <ArrowRight size={11} className="inline" /> {patterns.farthestLeg.destinationLabel} ({Math.round(patterns.farthestLeg.distanceKm).toLocaleString('en-US')} km)
                                            </span>
                                        </li>
                                    ) : null}
                                    {patterns.longestTrip ? (
                                        <li className="flex items-center justify-between gap-2 py-2">
                                            <span className="text-rp-muted">Longest trip</span>
                                            <span className="font-medium text-rp-ink truncate">{patterns.longestTrip.trip.name} ({patterns.longestTrip.days} days)</span>
                                        </li>
                                    ) : null}
                                    {patterns.mostFrequentPlace ? (
                                        <li className="flex items-center justify-between gap-2 py-2">
                                            <span className="text-rp-muted">Most frequent place</span>
                                            <span className="font-medium text-rp-ink truncate">{patterns.mostFrequentPlace.label} ({patterns.mostFrequentPlace.count}×)</span>
                                        </li>
                                    ) : null}
                                </ul>
                            </RpSection>
                        ) : null}
                    </div>
                ) : null}
            </div>
        </RpSheet>
    );
};
