import React, { useMemo, useState } from 'react';
import type { Carrier, User } from '../../../types';
import type { JourneyRecord } from '../../../utils/journeysModel';
import type { FlightFilterState } from '../../../utils/flightFilters';
import {
    buildRecapExportPayload,
    computeAdvancedBreakdowns,
    computeAviationRecap,
    computeMemberProfiles,
    computePunctualityAnalytics,
    filterByAnalyticsHorizon,
    type AnalyticsHorizon,
} from '../../../utils/flightAnalytics';
import { formatCurrency } from '../../../utils/formatters';
import { downloadText } from '../../../utils/downloadBlob';
import { Airplane, ChartBar, Clock, DownloadSimple, Star, Trophy, Users } from '../../ui/hugeicons';
import { RpCarrierLogo } from '../CarrierLogos';
import { InfoPopover, SelectMenu } from '../controls';
import { RpChip } from '../ui';
import { cn } from '../../../utils/cn';

/**
 * Advanced Aviation Statistics Panel (`ANA-01` through `ANA-05`):
 * Horizon switcher, actual arrival punctuality & delay distribution, seasonal/timing breakdowns,
 * cost efficiency & track distance comparison, family/member profiles, achievements & Year-in-Review export.
 */

/** A labelled horizontal bar per row, scaled to the largest value in the list. */
const BarRows: React.FC<{ title: string; tone: string; rows: { label: string; value: number; note?: string }[]; footer?: string }> = ({ title, tone, rows, footer }) => {
    const max = Math.max(1, ...rows.map(r => r.value));
    return (
        <div className="flex flex-col gap-2.5">
            <h3 className="text-sm font-semibold text-rp-ink">{title}</h3>
            {rows.map(r => (
                <div key={r.label} className="flex flex-col gap-1">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                        <span className="truncate text-rp-muted">{r.label}</span>
                        <span className="rp-tabular shrink-0 font-semibold text-rp-ink">
                            {r.value}{r.note ? <span className="ml-1.5 font-normal text-rp-muted">{r.note}</span> : null}
                        </span>
                    </div>
                    <div className="h-2 rounded-full bg-rp-inset">
                        <div className={cn('h-full rounded-full', tone)} style={{ width: `${Math.round((r.value / max) * 100)}%` }} />
                    </div>
                </div>
            ))}
            {footer ? <p className="text-xs text-rp-muted">{footer}</p> : null}
        </div>
    );
};

type AnalyticsSubtab = 'trends' | 'spend' | 'members' | 'recap';

export const FlightsAnalyticsPanel: React.FC<{
    records: JourneyRecord[];
    users: User[];
    now?: number;
    onFilterLog: (patch: Partial<FlightFilterState>) => void;
    onOpenFlight: (rec: JourneyRecord) => void;
    brandfetchApiKey?: string;
    carriers?: Carrier[];
}> = ({ records, users, now = Date.now(), onFilterLog, onOpenFlight, brandfetchApiKey, carriers }) => {
    const [horizon, setHorizon] = useState<AnalyticsHorizon>('completed');
    const [subtab, setSubtab] = useState<AnalyticsSubtab>('trends');
    const [recapYear, setRecapYear] = useState<string>('all');

    const scoped = useMemo(() => filterByAnalyticsHorizon(records, horizon, now), [records, horizon, now]);
    const adv = useMemo(() => computeAdvancedBreakdowns(scoped, now), [scoped, now]);
    const punctuality = useMemo(() => computePunctualityAnalytics(scoped, 15, now), [scoped, now]);
    const memberProfiles = useMemo(() => computeMemberProfiles(records, users, now), [records, users, now]);

    const yearsAvailable = useMemo(() => {
        const s = new Set<string>();
        for (const r of records) {
            const y = (r.flight.departureDate || '').slice(0, 4);
            if (/^\d{4}$/.test(y)) s.add(y);
        }
        return Array.from(s).sort((a, b) => b.localeCompare(a));
    }, [records]);

    const recap = useMemo(() => computeAviationRecap(records, recapYear, now), [records, recapYear, now]);

    const downloadRecap = (format: 'json' | 'csv') => {
        const text = buildRecapExportPayload(recap, format);
        downloadText(
            text,
            `wandergrid-aviation-recap-${recap.year}.${format}`,
            format === 'json' ? 'application/json' : 'text/csv;charset=utf-8',
        );
    };

    const maxMonth = Math.max(1, ...adv.byMonth.map(m => m.count));

    return (
        <div className="flex flex-col gap-5">
            {/* Horizon + Flight count summary */}
            <section aria-label="Analytics horizon" className="flex flex-wrap items-center justify-between gap-3 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                <SelectMenu<typeof horizon>
                    size="sm"
                    prefix="Show"
                    label="Time horizon"
                    value={horizon}
                    onChange={setHorizon}
                    options={[
                        { value: 'completed', label: 'Completed' },
                        { value: 'all', label: 'All logged' },
                        { value: 'upcoming', label: 'Upcoming' },
                        { value: 'planned', label: 'Planned' },
                        { value: 'disruptions', label: 'Disruptions' },
                    ]}
                />
                <span className="rp-tabular text-xs text-rp-muted">
                    {adv.segmentCount} flights ({adv.uniquePhysicalFlights} unique)
                </span>
            </section>

            {/* Punctuality & Delay Distribution */}
            <section aria-label="Punctuality and delays" className="flex flex-col gap-3 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1">
                        <h2 className="flex items-center gap-2 text-sm font-semibold text-rp-ink">
                            <Clock size={16} className="text-rp-ochre" aria-hidden /> Arrival punctuality
                        </h2>
                        <InfoPopover label="About punctuality data" title="How punctuality is calculated">
                            <p>Compares actual gate arrival time against the scheduled arrival time.</p>
                            <p>Flights missing actual arrival times are excluded rather than assumed on-time.</p>
                        </InfoPopover>
                    </div>
                    <span className="rp-tabular text-xs text-rp-muted">
                        {punctuality.sampleSize} of {punctuality.totalEvaluatedEligible} flights with arrival data
                    </span>
                </div>

                {punctuality.sampleSize === 0 ? (
                    <p className="text-sm text-rp-muted">
                        No completed flights currently carry verified actual arrival times. Missing actuals are never treated as on-time.
                    </p>
                ) : (
                    <>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                            <div className="rounded-rp-inset bg-rp-inset/60 p-3">
                                <span className="text-xs text-rp-muted">On-time (&lt; {punctuality.thresholdMinutes}m)</span>
                                <p className="rp-tabular text-lg font-semibold text-rp-green">{punctuality.onTimePct}%</p>
                            </div>
                            <div className="rounded-rp-inset bg-rp-inset/60 p-3">
                                <span className="text-xs text-rp-muted">Median / Mean variance</span>
                                <p className="rp-tabular text-lg font-semibold text-rp-ink">{punctuality.medianDelayMin}m / {punctuality.meanDelayMin}m</p>
                            </div>
                            <div className="rounded-rp-inset bg-rp-inset/60 p-3">
                                <span className="text-xs text-rp-muted">Positive delay sum</span>
                                <p className="rp-tabular text-lg font-semibold text-rp-rust">{punctuality.totalPositiveDelayMin} min</p>
                            </div>
                            <div className="rounded-rp-inset bg-rp-inset/60 p-3">
                                <span className="text-xs text-rp-muted">Cancelled / Diverted</span>
                                <p className="rp-tabular text-lg font-semibold text-rp-ink">{punctuality.cancelledCount} / {punctuality.divertedCount}</p>
                            </div>
                        </div>

                        <div className="grid grid-cols-5 gap-2 text-center text-xs">
                            {[
                                ['Early (<= -5m)', punctuality.buckets.early, 'bg-rp-green/15 text-rp-green'],
                                ['On time', punctuality.buckets.onTime, 'bg-rp-green/10 text-rp-ink'],
                                ['15–59m', punctuality.buckets.minor, 'bg-rp-mustard/25 text-rp-on-mustard'],
                                ['60–179m', punctuality.buckets.major, 'bg-rp-rust/15 text-rp-rust'],
                                ['180m+', punctuality.buckets.severe, 'bg-rp-rust/25 text-rp-rust'],
                            ].map(([label, count, cls]) => (
                                <div key={String(label)} className={cn('rounded-rp-inset px-2 py-2', String(cls))}>
                                    <p className="rp-tabular text-base font-semibold">{String(count)}</p>
                                    <p className="truncate">{String(label)}</p>
                                </div>
                            ))}
                        </div>
                        <p className="text-2xs text-rp-muted">{punctuality.disclaimer}</p>
                    </>
                )}
            </section>

            {/* Progressive breakdown tabs */}
            <section className="flex flex-col gap-4 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest sm:p-5">
                <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Detailed analytics tabs">
                    <RpChip selected={subtab === 'trends'} onClick={() => setSubtab('trends')}>
                        <ChartBar size={14} aria-hidden /> Trends & Timing
                    </RpChip>
                    <RpChip selected={subtab === 'spend'} onClick={() => setSubtab('spend')}>
                        <Airplane size={14} aria-hidden /> Superlatives & Spend
                    </RpChip>
                    <RpChip selected={subtab === 'members'} onClick={() => setSubtab('members')}>
                        <Users size={14} aria-hidden /> Members ({memberProfiles.length})
                    </RpChip>
                    <RpChip selected={subtab === 'recap'} onClick={() => setSubtab('recap')}>
                        <Trophy size={14} aria-hidden /> Records & Recap
                    </RpChip>
                </div>

                {subtab === 'trends' ? (
                    <div className="flex flex-col gap-6">
                        <div className="flex flex-col gap-3">
                            <h3 className="text-sm font-semibold text-rp-ink">Flights by month</h3>
                            <div className="grid grid-cols-12 items-end gap-1.5 sm:gap-3" role="img" aria-label={adv.byMonth.map(m => `${m.label} ${m.count}`).join(', ')}>
                                {adv.byMonth.map(m => (
                                    <div key={m.label} className="flex flex-col items-center gap-1.5">
                                        <span className={cn('rp-tabular text-xs font-semibold', m.count > 0 ? 'text-rp-ink' : 'text-rp-muted')}>{m.count}</span>
                                        <div className="flex h-32 w-full items-end justify-center">
                                            <div
                                                className={cn('w-full max-w-10 rounded-t-md', m.count > 0 ? 'bg-rp-ochre' : 'bg-rp-line')}
                                                style={{ height: m.count > 0 ? `${Math.max(6, Math.round((m.count / maxMonth) * 100))}%` : '2px' }}
                                            />
                                        </div>
                                        <span className="text-xs text-rp-muted">{m.label}</span>
                                    </div>
                                ))}
                            </div>
                        </div>

                        <div className="grid gap-6 md:grid-cols-3">
                            <BarRows title="By season" tone="bg-rp-sea" rows={adv.bySeason.map(x => ({ label: x.label, value: x.count, note: `${x.km.toLocaleString('en-US')} km` }))} />
                            <BarRows title="Departure time" tone="bg-rp-ochre" rows={adv.byTimeOfDay.map(x => ({ label: x.label, value: x.count }))} />
                            <BarRows
                                title="Distance"
                                tone="bg-rp-green"
                                rows={adv.byHaulBand.map(x => ({ label: x.label, value: x.count }))}
                                footer={`${adv.domesticCount} domestic · ${adv.internationalCount} international`}
                            />
                        </div>
                    </div>
                ) : null}

                {subtab === 'spend' ? (
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                        <div className="rounded-rp-inset bg-rp-inset/60 p-4 text-sm">
                            <p className="text-rp-muted">Longest & shortest flight</p>
                            {adv.longestFlight ? (() => {
                                const longestRec = scoped.find(r => r.flight.id === adv.longestFlight?.flightId);
                                return (
                                    <button
                                        type="button"
                                        onClick={() => { if (longestRec) onOpenFlight(longestRec); }}
                                        className="mt-1.5 flex w-full items-center gap-2 text-left font-semibold text-rp-ink hover:underline"
                                    >
                                        {longestRec ? (
                                            <RpCarrierLogo
                                                provider={longestRec.flight.provider}
                                                identifier={longestRec.flight.identifier}
                                                src={longestRec.flight.logoUrl}
                                                brandfetchApiKey={brandfetchApiKey}
                                                carriers={carriers}
                                                fallback={Airplane}
                                                iconClassName="text-rp-rust"
                                                size="sm"
                                                className="size-6 rounded-md"
                                            />
                                        ) : null}
                                        <span className="min-w-0 truncate">Longest: {adv.longestFlight.label} ({adv.longestFlight.km.toLocaleString('en-US')} km)</span>
                                    </button>
                                );
                            })() : <p className="mt-1 text-rp-muted">Longest: —</p>}
                            {adv.shortestFlight ? (() => {
                                const shortestRec = scoped.find(r => r.flight.id === adv.shortestFlight?.flightId);
                                return (
                                    <button
                                        type="button"
                                        onClick={() => { if (shortestRec) onOpenFlight(shortestRec); }}
                                        className="mt-1.5 flex w-full items-center gap-2 text-left font-medium text-rp-ink hover:underline"
                                    >
                                        {shortestRec ? (
                                            <RpCarrierLogo
                                                provider={shortestRec.flight.provider}
                                                identifier={shortestRec.flight.identifier}
                                                src={shortestRec.flight.logoUrl}
                                                brandfetchApiKey={brandfetchApiKey}
                                                carriers={carriers}
                                                fallback={Airplane}
                                                iconClassName="text-rp-rust"
                                                size="sm"
                                                className="size-6 rounded-md"
                                            />
                                        ) : null}
                                        <span className="min-w-0 truncate">Shortest: {adv.shortestFlight.label} ({adv.shortestFlight.km.toLocaleString('en-US')} km)</span>
                                    </button>
                                );
                            })() : null}
                        </div>

                        <div className="rounded-rp-inset bg-rp-inset/60 p-4 text-sm">
                            <p className="text-rp-muted">Spend efficiency (cost-bearing flights)</p>
                            <p className="rp-tabular mt-1 font-semibold text-rp-ink">Per flight: {adv.costPerFlight != null ? formatCurrency(adv.costPerFlight) : '—'}</p>
                            <p className="rp-tabular mt-0.5 text-rp-muted">Per km: {adv.costPerKm != null ? `${formatCurrency(adv.costPerKm)}/km` : '—'} · Per hour: {adv.costPerHour != null ? `${formatCurrency(adv.costPerHour)}/hr` : '—'}</p>
                        </div>

                        <div className="rounded-rp-inset bg-rp-inset/60 p-4 text-sm">
                            <p className="text-rp-muted">Seat position & track comparison</p>
                            <p className="mt-1 text-rp-ink">{adv.bySeatType.slice(0, 3).map(s => `${s.label}: ${s.count}`).join(' · ') || 'No seat preferences'}</p>
                            <p className="mt-1 text-rp-muted">
                                {adv.verifiedTrackCompare.sampleSize > 0
                                    ? `Full tracks (${adv.verifiedTrackCompare.sampleSize}): ${adv.verifiedTrackCompare.totalActualKm.toLocaleString('en-US')} km vs ${adv.verifiedTrackCompare.totalGreatCircleKm.toLocaleString('en-US')} km geodesic (${adv.verifiedTrackCompare.deltaPct != null && adv.verifiedTrackCompare.deltaPct >= 0 ? '+' : ''}${adv.verifiedTrackCompare.deltaPct}%)`
                                    : 'No >=85% verified flown tracks recorded in this horizon.'}
                            </p>
                        </div>
                    </div>
                ) : null}

                {subtab === 'members' ? (
                    memberProfiles.length === 0 ? (
                        <p className="py-3 text-sm text-rp-muted">No member or companion passenger assignments found on logged flights.</p>
                    ) : (
                        <div className="grid gap-2 sm:grid-cols-2">
                            {memberProfiles.map(m => (
                                <button
                                    key={m.id}
                                    type="button"
                                    onClick={() => onFilterLog({ query: m.name })}
                                    className="flex flex-col gap-1 rounded-rp-inset bg-rp-inset/60 p-3 text-left text-xs outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="font-semibold text-rp-ink">{m.name}{m.isCompanion ? ' (Companion)' : ''}</span>
                                        <span className="rp-tabular text-rp-muted">{m.completedCount} flown · {m.upcomingCount} upcoming</span>
                                    </div>
                                    <p className="rp-tabular text-rp-muted">
                                        {m.km.toLocaleString('en-US')} km · {Math.round(m.minutes / 60)} hrs · {m.airports} airports · Solo {m.soloCount} / Together {m.togetherCount}
                                    </p>
                                    {m.firstFlightDate ? (
                                        <p className="text-2xs text-rp-muted">First logged: {m.firstFlightDate}{m.firstAirline ? ` on ${m.firstAirline}` : ''}{m.firstAirport ? ` (${m.firstAirport})` : ''}</p>
                                    ) : null}
                                </button>
                            ))}
                        </div>
                    )
                ) : null}

                {subtab === 'recap' ? (
                    <div className="flex flex-col gap-4">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                                <RpChip selected={recapYear === 'all'} onClick={() => setRecapYear('all')}>All-time</RpChip>
                                {yearsAvailable.map(y => (
                                    <RpChip key={y} selected={recapYear === y} onClick={() => setRecapYear(y)}>{y}</RpChip>
                                ))}
                            </div>
                            <div className="flex items-center gap-1.5">
                                <button type="button" onClick={() => downloadRecap('json')} className="inline-flex min-h-9 items-center gap-1 rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink hover:bg-rp-line">
                                    <DownloadSimple size={13} aria-hidden /> Recap JSON
                                </button>
                                <button type="button" onClick={() => downloadRecap('csv')} className="inline-flex min-h-9 items-center gap-1 rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink hover:bg-rp-line">
                                    <DownloadSimple size={13} aria-hidden /> Recap CSV
                                </button>
                            </div>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-3">
                            <div className="rounded-rp-inset bg-rp-inset/60 p-4 text-sm">
                                <span className="text-rp-muted">{recap.year === 'all' ? 'All-time' : recap.year} summary</span>
                                <p className="rp-tabular mt-1 font-semibold text-rp-ink">{recap.completedFlights} completed · {recap.totalKm.toLocaleString('en-US')} km · {recap.totalHours} hrs</p>
                                <p className="rp-tabular text-rp-muted">{recap.uniqueAirports} airports · {recap.uniqueCountries} destination countries</p>
                            </div>
                            <div className="rounded-rp-inset bg-rp-inset/60 p-4 text-sm">
                                <span className="text-rp-muted">Top favorites</span>
                                <div className="mt-1 flex items-center gap-2">
                                    {recap.topCarrier ? (
                                        <RpCarrierLogo
                                            provider={recap.topCarrier.replace(/\s*\(\d+\)$/, '')}
                                            brandfetchApiKey={brandfetchApiKey}
                                            carriers={carriers}
                                            fallback={Airplane}
                                            iconClassName="text-rp-rust"
                                            size="sm"
                                            className="size-6 rounded-md"
                                        />
                                    ) : null}
                                    <p className="truncate font-medium text-rp-ink">Airline: {recap.topCarrier || '—'}</p>
                                </div>
                                <p className="mt-1 text-rp-muted">Airport: {recap.topAirport || '—'} · Aircraft: {recap.topAircraft || '—'}</p>
                            </div>
                            <div className="rounded-rp-inset bg-rp-inset/60 p-4 text-sm">
                                <span className="text-rp-muted">Earth circumference & longest</span>
                                <p className="rp-tabular mt-1 font-semibold text-rp-ink">{recap.earthCircumferences}× the Earth</p>
                                <p className="text-rp-muted">{recap.longestFlightLabel ? `${recap.longestFlightLabel} (${recap.longestKm.toLocaleString('en-US')} km)` : 'No distance logged'}</p>
                            </div>
                        </div>

                        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                            {recap.achievements.map(ach => (
                                <div key={ach.id} className={cn('rounded-rp-inset p-3 text-xs', ach.unlocked ? 'bg-rp-green/10' : 'bg-rp-inset/50 opacity-75')}>
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="inline-flex items-center gap-1.5 font-semibold text-rp-ink">
                                            <Star size={14} weight={ach.unlocked ? 'fill' : 'regular'} className={ach.unlocked ? 'text-rp-green' : 'text-rp-muted'} aria-hidden />
                                            {ach.title}
                                        </span>
                                        <span className="rounded-full bg-rp-surface px-2 py-0.5 text-2xs text-rp-muted">
                                            {ach.basis === 'verified_actual' ? 'Verified' : 'Estimated'}
                                        </span>
                                    </div>
                                    <p className="mt-1 text-rp-muted">{ach.description}</p>
                                    <p className="rp-tabular mt-1 font-medium text-rp-ink">{ach.valueLabel}</p>
                                </div>
                            ))}
                        </div>
                        <p className="text-2xs text-rp-muted">{recap.methodologyNote}</p>
                    </div>
                ) : null}
            </section>
        </div>
    );
};
