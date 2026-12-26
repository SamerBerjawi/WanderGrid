import React, { useMemo, useState } from 'react';
import {
    Calendar, ChartBar, Compass, CurrencyDollar, Globe, House, Sparkle, Table as TableIcon, Users, WarningCircle,
} from '../../ui/hugeicons';
import { canonicalCountryName } from '../../../services/countryRegistry';
import type { AtlasData } from '../../../hooks/useAtlasData';
import { computeAtlasAnalytics, computeFamilyComparison } from '../../../utils/atlasAnalytics';
import { InfoPopover, SelectMenu } from '../controls';
import { RpChip } from '../ui';

export interface InsightsFamilyViewProps {
    data: AtlasData;
    onOpenCountryCode: (code: string, name: string) => void;
    onOpenQualityCenter: () => void;
}

export const InsightsFamilyView: React.FC<InsightsFamilyViewProps> = ({
    data,
    onOpenCountryCode,
    onOpenQualityCenter,
}) => {
    const [selectedMemberIds, setSelectedMemberIds] = useState<string[]>(() =>
        data.members.length >= 2
            ? [data.members[0].id, data.members[1].id]
            : data.me?.id ? [data.me.id] : [],
    );
    const [recapYear, setRecapYear] = useState<string>('ALL');
    const [showTable, setShowTable] = useState(false);
    const [homeLabel, setHomeLabel] = useState('');
    const [homeLat, setHomeLat] = useState('');
    const [homeLng, setHomeLng] = useState('');

    const referenceHome = useMemo(() => {
        const lat = Number(homeLat);
        const lng = Number(homeLng);
        if (!homeLat.trim() || !homeLng.trim() || !Number.isFinite(lat) || !Number.isFinite(lng)) return null;
        return { label: homeLabel.trim() || 'Reference Home', lat, lng };
    }, [homeLabel, homeLat, homeLng]);

    const yearsAvailable = useMemo(() => {
        const set = new Set<string>();
        data.visitedCountries.forEach(c => {
            if (c.visitDate && /^\d{4}/.test(c.visitDate)) set.add(c.visitDate.slice(0, 4));
            (c.visitEvents || []).forEach(e => {
                if (e.startDate && /^\d{4}/.test(e.startDate)) set.add(e.startDate.slice(0, 4));
            });
        });
        data.trips.forEach(t => { if (/^\d{4}/.test(t.startDate)) set.add(t.startDate.slice(0, 4)); });
        return Array.from(set).sort((a, b) => b.localeCompare(a));
    }, [data.visitedCountries, data.trips]);

    const analytics = useMemo(
        () => computeAtlasAnalytics({
            countries: data.countries,
            cities: data.cities,
            trips: data.trips,
            evidence: data.derivedEvidence,
            standardId: data.standardId,
            period: recapYear === 'ALL'
                ? undefined
                : { startDate: `${recapYear}-01-01`, endDate: `${recapYear}-12-31`, label: `Recap ${recapYear}` },
            referenceHome,
        }),
        [data.countries, data.cities, data.trips, data.derivedEvidence, data.standardId, recapYear, referenceHome],
    );

    const family = useMemo(
        () => computeFamilyComparison(
            data.allVisited,
            data.allTrips,
            selectedMemberIds.length > 0 ? selectedMemberIds : data.members.map(m => m.id),
        ),
        [data.allVisited, data.allTrips, data.members, selectedMemberIds],
    );

    const toggleMember = (id: string) => {
        setSelectedMemberIds(cur => cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]);
    };

    const maxMonth = Math.max(1, ...analytics.seasonalityByMonth.map(m => m.count));

    return (
        <div className="space-y-5">
            {/* Scope & Annual Recap Controls */}
            <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest flex flex-wrap items-center justify-between gap-3">
                <div>
                    <div className="flex items-center gap-1">
                        <h2 className="text-lg font-semibold text-rp-ink flex items-center gap-2">
                            <ChartBar size={18} className="text-rp-sea" />
                            Exploration Insights &amp; Annual Recap
                        </h2>
                        <InfoPopover label="About insights methodology" title="How insights are calculated">
                            <p>Country set: {analytics.coverage.standardLabel}.</p>
                            <p>Sample: {analytics.sampleSizeDisclosure}.</p>
                            <p>Overlapping stays are counted once so days away are never double-counted.</p>
                        </InfoPopover>
                    </div>
                    <p className="text-xs text-rp-muted">
                        Based on {analytics.coverage.visitedCount} countries and {analytics.citiesCount} cities
                    </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <SelectMenu
                        size="sm"
                        label="Annual recap period"
                        value={recapYear}
                        onChange={setRecapYear}
                        options={[
                            { value: 'ALL', label: 'All time' },
                            ...yearsAvailable.map(y => ({ value: y, label: `Recap ${y}` })),
                        ]}
                    />
                    <button
                        type="button"
                        onClick={() => setShowTable(v => !v)}
                        aria-pressed={showTable}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-rp-line bg-rp-surface px-3.5 text-xs font-medium text-rp-ink hover:bg-rp-inset md:min-h-9 md:px-3"
                    >
                        <TableIcon size={13} /> {showTable ? 'Charts view' : 'Accessible tables'}
                    </button>
                    <button
                        type="button"
                        onClick={onOpenQualityCenter}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-rp-line bg-rp-surface px-3.5 text-xs font-medium text-rp-ink hover:bg-rp-inset md:min-h-9 md:px-3"
                    >
                        Data Quality Center
                    </button>
                </div>
            </div>

            {/* Key Personal Duration & Repeat Metrics (`AT-28`, `AT-29`) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-rp-tile bg-rp-surface p-4 rp-shadow-rest">
                    <p className="text-xs text-rp-muted">Countries ({recapYear === 'ALL' ? 'all-time' : recapYear})</p>
                    <p className="mt-1 text-2xl font-semibold text-rp-ink rp-tabular">{analytics.coverage.visitedCount}</p>
                    <p className="text-xs text-rp-muted rp-tabular">of {analytics.coverage.eligibleCount} ({analytics.coverage.percentage}%)</p>
                </div>
                <div className="rounded-rp-tile bg-rp-surface p-4 rp-shadow-rest">
                    <p className="text-xs text-rp-muted">Days away</p>
                    <p className="mt-1 text-2xl font-semibold text-rp-ink rp-tabular">
                        {analytics.daysAbroad > 0 ? `${analytics.daysAbroad}d` : 'Unknown'}
                    </p>
                    <p className="text-xs text-rp-muted">
                        {analytics.unknownDurationCount > 0 ? `${analytics.unknownDurationCount} undated/open` : 'Overlapping stays counted once'}
                    </p>
                </div>
                <div className="rounded-rp-tile bg-rp-surface p-4 rp-shadow-rest">
                    <p className="text-xs text-rp-muted">Longest trip</p>
                    <p className="mt-1 text-2xl font-semibold text-rp-ink rp-tabular">
                        {analytics.longestTripDays > 0 ? `${analytics.longestTripDays}d` : 'Unknown'}
                    </p>
                    <p className="text-xs text-rp-muted">Completed trips only</p>
                </div>
                <div className="rounded-rp-tile bg-rp-surface p-4 rp-shadow-rest">
                    <p className="text-xs text-rp-muted flex items-center gap-1"><House size={12} /> Residence time</p>
                    <p className="mt-1 text-2xl font-semibold text-rp-ink rp-tabular">
                        {analytics.residenceDays > 0 ? `${analytics.residenceDays}d` : '0d'}
                    </p>
                    <p className="text-xs text-rp-muted">
                        {analytics.residenceActiveAsOfDate ? 'Incl. current residence' : 'Past residences'}
                    </p>
                </div>
            </div>

            {/* Seasonality & Repeat Destinations */}
            <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-3">
                    <div className="flex items-center justify-between">
                        <h3 className="text-base font-semibold text-rp-ink flex items-center gap-1.5">
                            <Calendar size={16} className="text-at-emerald" /> Seasonality by Month
                        </h3>
                        <span className="text-xs text-rp-muted">Dated visits &amp; trips</span>
                    </div>

                    {showTable ? (
                        <table className="w-full text-xs text-left border-collapse">
                            <thead>
                                <tr className="border-b border-rp-line text-rp-muted">
                                    <th className="py-1.5 font-medium">Month</th>
                                    <th className="py-1.5 font-medium text-right">Confirmed visits</th>
                                </tr>
                            </thead>
                            <tbody>
                                {analytics.seasonalityByMonth.map(m => (
                                    <tr key={m.monthIndex} className="border-b border-rp-line/60">
                                        <td className="py-1 text-rp-ink">{m.label}</td>
                                        <td className="py-1 text-right rp-tabular text-rp-ink">{m.count}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    ) : (
                        <div className="space-y-2">
                            <div className="grid grid-cols-12 items-end gap-1.5 h-32 pt-2">
                                {analytics.seasonalityByMonth.map(m => (
                                    <div key={m.monthIndex} className="flex flex-col items-center justify-end h-full gap-1">
                                        <span className="text-xs text-rp-muted rp-tabular">{m.count > 0 ? m.count : ''}</span>
                                        <div
                                            className="w-full rounded-t-md bg-at-emerald transition-all"
                                            style={{ height: `${Math.max(6, Math.round((m.count / maxMonth) * 85))}%`, opacity: m.count > 0 ? 1 : 0.18 }}
                                            title={`${m.label}: ${m.count}`}
                                        />
                                        <span className="text-xs text-rp-muted">{m.label.slice(0, 1)}</span>
                                    </div>
                                ))}
                            </div>
                            <div className="grid grid-cols-4 gap-2 pt-2 border-t border-rp-line text-center text-xs">
                                {analytics.seasonalityBySeason.map(s => (
                                    <div key={s.season} className="rounded-rp-inset bg-rp-inset px-2 py-1.5">
                                        <p className="text-rp-muted">{s.season}</p>
                                        <p className="font-semibold text-rp-ink rp-tabular">{s.count}</p>
                                    </div>
                                ))}
                            </div>
                        </div>
                    )}
                </div>

                <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-3">
                    <h3 className="text-base font-semibold text-rp-ink flex items-center gap-1.5">
                        <Sparkle size={16} className="text-at-gold" /> Most Returned Destinations
                    </h3>
                    {analytics.repeatDestinations.length === 0 ? (
                        <p className="text-sm text-rp-muted py-4">
                            Log repeat visit episodes inside any country profile to rank your most returned destinations.
                        </p>
                    ) : (
                        <ul className="space-y-2">
                            {analytics.repeatDestinations.slice(0, 6).map(d => (
                                <li key={d.code}>
                                    <button
                                        type="button"
                                        onClick={() => onOpenCountryCode(d.code, d.name)}
                                        className="w-full flex items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-inset/40 px-3 py-2 text-left hover:border-rp-ink"
                                    >
                                        <div className="min-w-0">
                                            <p className="text-sm font-medium text-rp-ink truncate">{d.name}</p>
                                            {d.lastDate ? <p className="text-xs text-rp-muted rp-tabular">Last: {d.lastDate}</p> : null}
                                        </div>
                                        <span className="rounded-full bg-at-emerald/15 px-2.5 py-0.5 text-xs font-semibold text-at-emerald rp-tabular">
                                            {d.count} visits
                                        </span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    )}
                </div>
            </div>

            {/* Family & Household Explorer (`A20-053`, `AT-31`) */}
            <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                        <h3 className="text-base font-semibold text-rp-ink flex items-center gap-2">
                            <Users size={17} className="text-at-emerald" />
                            Family &amp; Household Explorer
                        </h3>
                        <p className="text-xs text-rp-muted">
                            Intersection shows places visited by every selected member independently; Shared Events shows places traveled together on the same trip.
                        </p>
                    </div>
                    {data.members.length > 0 ? (
                        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Select household members to compare">
                            {data.members.map(m => (
                                <RpChip key={m.id} selected={selectedMemberIds.includes(m.id)} onClick={() => toggleMember(m.id)}>
                                    {m.name}
                                </RpChip>
                            ))}
                        </div>
                    ) : null}
                </div>

                {family.memberIds.length === 0 ? (
                    <p className="text-sm text-rp-muted">Select one or more household members to compare footprints cleanly.</p>
                ) : (
                    <div className="grid gap-3 md:grid-cols-3">
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset/40 p-3.5 space-y-1.5">
                            <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">
                                Combined Union ({family.unionCodes.length})
                            </p>
                            <p className="text-xs text-rp-muted">Visited by at least one selected member</p>
                            <div className="flex flex-wrap gap-1 pt-1">
                                {family.unionCodes.slice(0, 12).map(c => (
                                    <button key={c} type="button" onClick={() => onOpenCountryCode(c, canonicalCountryName(c))} className="rounded-full bg-rp-surface border border-rp-line px-2 py-0.5 text-xs text-rp-ink hover:border-rp-ink">
                                        {canonicalCountryName(c)}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset/40 p-3.5 space-y-1.5">
                            <p className="text-xs font-semibold uppercase tracking-wider text-at-gold">
                                All Visited Independently ({family.intersectionCodes.length})
                            </p>
                            <p className="text-xs text-rp-muted">Visited by every member (even separately)</p>
                            <div className="flex flex-wrap gap-1 pt-1">
                                {family.intersectionCodes.length === 0 ? (
                                    <span className="text-xs text-rp-muted">None in common yet</span>
                                ) : family.intersectionCodes.map(c => (
                                    <button key={c} type="button" onClick={() => onOpenCountryCode(c, canonicalCountryName(c))} className="rounded-full bg-rp-surface border border-at-gold/40 px-2 py-0.5 text-xs text-rp-ink">
                                        {canonicalCountryName(c)}
                                    </button>
                                ))}
                            </div>
                        </div>
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset/40 p-3.5 space-y-1.5">
                            <p className="text-xs font-semibold uppercase tracking-wider text-at-emerald">
                                Traveled Together ({family.sharedEventCodes.length})
                            </p>
                            <p className="text-xs text-rp-muted">Confirmed shared trips / joint events</p>
                            <div className="flex flex-wrap gap-1 pt-1">
                                {family.sharedEventCodes.length === 0 ? (
                                    <span className="text-xs text-rp-muted">No shared trip events recorded</span>
                                ) : family.sharedEventCodes.map(c => (
                                    <button key={c} type="button" onClick={() => onOpenCountryCode(c, canonicalCountryName(c))} className="rounded-full bg-at-emerald/15 border border-at-emerald/40 px-2 py-0.5 text-xs text-at-emerald font-medium">
                                        {canonicalCountryName(c)}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                )}
            </div>

            {/* Geographic Extremes & Attributed Spend */}
            <div className="grid gap-4 lg:grid-cols-2">
                <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-3">
                    <h3 className="text-base font-semibold text-rp-ink flex items-center gap-1.5">
                        <Compass size={16} className="text-at-emerald" /> Geographic Extremes
                    </h3>
                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                        <div className="rounded-rp-inset bg-rp-inset p-3">
                            <p className="text-rp-muted">Northernmost</p>
                            <p className="font-semibold text-rp-ink truncate">{analytics.extremes.northernmost?.name || 'No coordinates'}</p>
                            {analytics.extremes.northernmost ? <p className="text-rp-muted rp-tabular">{analytics.extremes.northernmost.lat.toFixed(2)}°</p> : null}
                        </div>
                        <div className="rounded-rp-inset bg-rp-inset p-3">
                            <p className="text-rp-muted">Southernmost</p>
                            <p className="font-semibold text-rp-ink truncate">{analytics.extremes.southernmost?.name || 'No coordinates'}</p>
                            {analytics.extremes.southernmost ? <p className="text-rp-muted rp-tabular">{analytics.extremes.southernmost.lat.toFixed(2)}°</p> : null}
                        </div>
                        <div className="rounded-rp-inset bg-rp-inset p-3">
                            <p className="text-rp-muted">Westernmost</p>
                            <p className="font-semibold text-rp-ink truncate">{analytics.extremes.westernmost?.name || 'No coordinates'}</p>
                            {analytics.extremes.westernmost ? <p className="text-rp-muted rp-tabular">{analytics.extremes.westernmost.lng.toFixed(2)}°</p> : null}
                        </div>
                        <div className="rounded-rp-inset bg-rp-inset p-3">
                            <p className="text-rp-muted">Easternmost</p>
                            <p className="font-semibold text-rp-ink truncate">{analytics.extremes.easternmost?.name || 'No coordinates'}</p>
                            {analytics.extremes.easternmost ? <p className="text-rp-muted rp-tabular">{analytics.extremes.easternmost.lng.toFixed(2)}°</p> : null}
                        </div>
                    </div>

                    {/* Optional Reference Home for Great-Circle Distance (`A20-054`) */}
                    <div className="border-t border-rp-line pt-3 space-y-2">
                        <p className="text-xs font-medium text-rp-muted">Farthest great-circle distance from reference point (optional)</p>
                        <div className="grid grid-cols-3 gap-2">
                            <input type="text" placeholder="Home city" value={homeLabel} onChange={e => setHomeLabel(e.target.value)} className="h-9 rounded-lg border border-rp-line bg-rp-inset px-2 text-xs text-rp-ink" />
                            <input type="number" step="0.01" placeholder="Lat (e.g. 50.85)" value={homeLat} onChange={e => setHomeLat(e.target.value)} className="h-9 rounded-lg border border-rp-line bg-rp-inset px-2 text-xs text-rp-ink" />
                            <input type="number" step="0.01" placeholder="Lng (e.g. 4.35)" value={homeLng} onChange={e => setHomeLng(e.target.value)} className="h-9 rounded-lg border border-rp-line bg-rp-inset px-2 text-xs text-rp-ink" />
                        </div>
                        {analytics.extremes.farthestFromHome ? (
                            <p className="text-xs font-medium text-at-emerald rp-tabular">
                                Farthest from {analytics.extremes.farthestFromHome.fromLabel}: {analytics.extremes.farthestFromHome.name} ({analytics.extremes.farthestFromHome.km.toLocaleString()} km great-circle)
                            </p>
                        ) : null}
                        <p className="text-xs text-rp-muted">{analytics.extremes.antimeridianNote}</p>
                    </div>
                </div>

                {/* Attributed Cost Governance (`AT-36`) */}
                <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-3">
                    <h3 className="text-base font-semibold text-rp-ink flex items-center gap-1.5">
                        <CurrencyDollar size={16} className="text-at-gold" /> Attributable Country Spend
                    </h3>
                    <p className="text-xs text-rp-muted">
                        Includes only completed single-country trips or explicitly allocated expenses; unallocated multi-country trips are never double-counted.
                    </p>
                    {analytics.spendByCountry.length === 0 ? (
                        <p className="text-sm text-rp-muted py-3 flex items-center gap-1.5">
                            <Globe size={14} /> No attributable single-country trip expenses in this scope.
                        </p>
                    ) : (
                        <ul className="space-y-1.5">
                            {analytics.spendByCountry.map(s => (
                                <li key={`${s.code}_${s.currency}`} className="flex items-center justify-between rounded-rp-inset bg-rp-inset px-3 py-2 text-xs">
                                    <span className="font-medium text-rp-ink">{s.name}</span>
                                    <span className="font-semibold text-rp-ink rp-tabular">{s.amount.toLocaleString()} {s.currency}</span>
                                </li>
                            ))}
                        </ul>
                    )}
                    {analytics.unallocatedMultiCountryTrips > 0 ? (
                        <p className="rounded-rp-inset border border-at-gold/30 bg-at-gold-soft/40 px-3 py-2 text-xs text-rp-ink flex items-center gap-1.5">
                            <WarningCircle size={14} className="text-at-gold shrink-0" />
                            {analytics.unallocatedMultiCountryTrips} multi-country trip(s) omitted from per-country totals because expenses lack per-country splits.
                        </p>
                    ) : null}
                </div>
            </div>
        </div>
    );
};
