import React, { useMemo } from 'react';
import type { Carrier, User } from '../../../types';
import {
    Airplane, Airport, ArrowRight, Broadcast, Buildings, Clock, Globe, Plus, Suitcase, UploadSimple, Warning,
} from '../../ui/hugeicons';
import { RpEmpty } from '../ui';
import { CarrierCell, StatusPill, DelayChip } from './JourneyParts';
import { formatDate } from '../../../utils/formatters';
import { compareDepartureMs, getFlightDepartureUtcMs } from '../../../utils/flightTime';
import { computeFlightMetrics } from '../../../utils/flightMetrics';
import { computeDataQualityCounts, type FlightFilterState, type FlightsSubview } from '../../../utils/flightFilters';
import {
    formatMinutes, isIndependent, isLiveWindow, journeyStatus, placeCode, placeName,
    type JourneyRecord,
} from '../../../utils/journeysModel';
import { resolveSegmentPassengers } from '../../../utils/flightScope';
import { personName } from '../../../utils/tripPeople';
import { cn } from '../../../utils/cn';

/**
 * Travel-aware Overview subview (`UX-02`):
 * Prioritizes all currently airborne and imminent (< 24h) flights (including multi-member family
 * trips), summarizes upcoming journeys, displays compact flown totals, surfaces data quality gaps,
 * and offers actionable onboarding without front-loading heavy manual forms.
 */

const StatBox: React.FC<{
    label: string;
    value: string;
    sub?: string;
    onClick?: () => void;
    tone?: 'default' | 'accent';
}> = ({ label, value, sub, onClick, tone = 'default' }) => {
    const inner = (
        <>
            <span className={cn('text-xs font-medium', tone === 'accent' ? 'text-rp-on-ink/75' : 'text-rp-muted')}>{label}</span>
            <span className="rp-tabular text-2xl leading-tight font-semibold">{value}</span>
            {sub ? <span className={cn('truncate text-xs', tone === 'accent' ? 'text-rp-on-ink/75' : 'text-rp-muted')}>{sub}</span> : null}
        </>
    );
    const cls = cn(
        'flex min-h-24 flex-col justify-between gap-1 rounded-rp-tile p-4 text-left transition-transform duration-150',
        tone === 'accent' ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-surface text-rp-ink rp-shadow-rest',
        onClick && 'hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rp-muted'
    );
    return onClick ? <button type="button" onClick={onClick} className={cls}>{inner}</button> : <div className={cls}>{inner}</div>;
};

export const FlightsOverview: React.FC<{
    records: JourneyRecord[];
    users: User[];
    now: number;
    brandfetchApiKey?: string;
    carriers?: Carrier[];
    onOpenFlight: (rec: JourneyRecord) => void;
    onNewFlight: () => void;
    onImportFlights: () => void;
    onNavigateSubview: (view: FlightsSubview, patchFilter?: Partial<FlightFilterState>) => void;
}> = ({
    records,
    users,
    now,
    brandfetchApiKey,
    carriers,
    onOpenFlight,
    onNewFlight,
    onImportFlights,
    onNavigateSubview,
}) => {
    const metrics = useMemo(() => computeFlightMetrics(records, now), [records, now]);
    const quality = useMemo(() => computeDataQualityCounts(records), [records]);

    const activeAndImminent = useMemo(() => {
        return records
            .filter(r => {
                const st = journeyStatus(r.flight, now);
                if (st.state === 'cancelled' || st.state === 'done') return false;
                if (st.state === 'travelling') return true;
                return isLiveWindow(r.flight, 24, now);
            })
            .sort((a, b) => compareDepartureMs(getFlightDepartureUtcMs(a.flight), getFlightDepartureUtcMs(b.flight), true));
    }, [records, now]);

    const activeIds = useMemo(() => new Set(activeAndImminent.map(r => r.flight.id)), [activeAndImminent]);

    const upcoming = useMemo(() => {
        return records
            .filter(r => {
                if (activeIds.has(r.flight.id)) return false;
                const st = journeyStatus(r.flight, now);
                const dep = getFlightDepartureUtcMs(r.flight);
                return st.state === 'scheduled' && dep != null && dep >= now;
            })
            .sort((a, b) => compareDepartureMs(getFlightDepartureUtcMs(a.flight), getFlightDepartureUtcMs(b.flight), true))
            .slice(0, 5);
    }, [records, activeIds, now]);

    if (records.length === 0) {
        return (
            <div className="rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                <RpEmpty
                    title="Start your aviation log"
                    action={
                        <div className="flex flex-wrap justify-center gap-2">
                            <button type="button" onClick={onNewFlight} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none hover:bg-rp-ink/90 focus-visible:ring-2 focus-visible:ring-rp-muted">
                                <Plus size={16} aria-hidden /> Add by flight number
                            </button>
                            <button type="button" onClick={onImportFlights} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-inset px-5 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">
                                <UploadSimple size={16} aria-hidden /> Import history
                            </button>
                        </div>
                    }
                >
                    Enter a flight number and local date to pull route and schedule details automatically, or import CSV, Excel, or AirTrail exports.
                </RpEmpty>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-5">
            {activeAndImminent.length > 0 ? (
                <section aria-label="Active and imminent flights" className="flex flex-col gap-3">
                    <div className="flex items-center justify-between gap-2">
                        <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.12em] text-rp-muted">
                            <Broadcast size={15} className="text-rp-green" aria-hidden /> Happening now ({activeAndImminent.length})
                        </h2>
                        <button type="button" onClick={() => onNavigateSubview('live')} className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-rp-ink outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted">
                            Open live board
                        </button>
                    </div>
                    <div className="grid gap-3 md:grid-cols-2">
                        {activeAndImminent.map(rec => {
                            const f = rec.flight;
                            const st = journeyStatus(f, now);
                            const depMs = getFlightDepartureUtcMs(f);
                            const minsTo = depMs != null ? Math.round((depMs - now) / 60_000) : null;
                            const pax = resolveSegmentPassengers(f, isIndependent(rec.trip.id) ? undefined : rec.trip).map(id => personName(id, rec.trip, users));
                            return (
                                <button
                                    key={rec.flight.id}
                                    type="button"
                                    onClick={() => onOpenFlight(rec)}
                                    className="flex flex-col gap-3 rounded-rp-tile bg-rp-ink p-4 text-left text-rp-on-ink rp-shadow-rest transition-transform duration-150 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    <div className="flex items-center justify-between gap-2">
                                        <CarrierCell t={f} size="sm" tone="onInk" brandfetchApiKey={brandfetchApiKey} carriers={carriers} />
                                        <span className="flex shrink-0 items-center gap-1.5">
                                            <DelayChip delay={st.delay} className="bg-rp-surface text-rp-ink" />
                                            <StatusPill status={st} mode={f.mode} className="bg-rp-surface text-rp-ink" />
                                        </span>
                                    </div>
                                    <div className="flex items-baseline justify-between gap-3">
                                        <span className="rp-tabular flex items-center gap-2 text-2xl font-semibold">
                                            {placeCode(f.origin, f.mode)}
                                            <ArrowRight size={16} className="text-rp-mustard" aria-hidden />
                                            {placeCode(f.destination, f.mode)}
                                        </span>
                                        <span className="rp-tabular text-xs text-rp-on-ink/80">
                                            {st.state === 'travelling' ? 'In flight' : minsTo != null && minsTo > 0 ? `Departs in ${formatMinutes(minsTo)}` : f.departureTime || 'Today'}
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-rp-on-ink/75">
                                        <span>{placeName(f.origin)} → {placeName(f.destination)}</span>
                                        <span className="rp-tabular">
                                            {[f.departureDate ? formatDate(f.departureDate, 'short') : '', f.departureTime || '--:--', f.departureGate ? `Gate ${f.departureGate}` : f.departureTerminal ? `T${f.departureTerminal}` : ''].filter(Boolean).join(' · ')}
                                        </span>
                                    </div>
                                    {pax.length > 0 ? (
                                        <span className="truncate text-2xs text-rp-on-ink/70">Travellers: {pax.join(', ')}</span>
                                    ) : null}
                                </button>
                            );
                        })}
                    </div>
                </section>
            ) : null}

            <section aria-label="Flight totals summary" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <StatBox
                    tone="accent"
                    label="Flown flights"
                    value={String(metrics.counts.flown)}
                    sub={`${metrics.counts.upcoming} upcoming · ${metrics.flown.carriers} airlines`}
                    onClick={() => onNavigateSubview('log', { time: 'past' })}
                />
                <StatBox
                    label="Flown distance"
                    value={`${Math.round(metrics.flown.km).toLocaleString('en-US')} km`}
                    sub={`${metrics.flown.airports} airports · ${metrics.flown.countries} countries`}
                    onClick={() => onNavigateSubview('stats')}
                />
                <StatBox
                    label="Hours in the air"
                    value={`${Math.round(metrics.flown.minutes / 60)} h`}
                    sub={metrics.flown.actualMinutesCount > 0 ? `${metrics.flown.actualMinutesCount} with actual block times` : 'Scheduled block total'}
                    onClick={() => onNavigateSubview('stats')}
                />
                <StatBox
                    label="Log health"
                    value={quality.needsAttention === 0 ? 'Complete' : `${quality.needsAttention} need review`}
                    sub={quality.unassignedTrip > 0 ? `${quality.unassignedTrip} without a trip` : 'All trip links assigned'}
                    onClick={() => onNavigateSubview('log', quality.needsAttention > 0 ? { missingDataOnly: true } : { time: 'all' })}
                />
            </section>

            <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                <section aria-label="Upcoming schedule" className="flex flex-col gap-3 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                    <div className="flex items-center justify-between gap-2">
                        <h2 className="flex items-center gap-2 text-sm font-semibold text-rp-ink">
                            <Clock size={16} className="text-rp-ochre" aria-hidden /> Upcoming flights ({metrics.counts.upcoming})
                        </h2>
                        <button type="button" onClick={() => onNavigateSubview('log', { time: 'upcoming' })} className="inline-flex min-h-11 items-center rounded-full px-3 text-xs font-medium text-rp-muted outline-none hover:bg-rp-inset hover:text-rp-ink">
                            See all upcoming
                        </button>
                    </div>
                    {upcoming.length === 0 ? (
                        <p className="py-6 text-center text-sm text-rp-muted">No scheduled flights coming up.</p>
                    ) : (
                        <ul className="flex flex-col divide-y divide-rp-line">
                            {upcoming.map(rec => {
                                const f = rec.flight;
                                return (
                                    <li key={f.id}>
                                        <button
                                            type="button"
                                            onClick={() => onOpenFlight(rec)}
                                            className="flex min-h-14 w-full items-center justify-between gap-3 py-2.5 text-left outline-none hover:bg-rp-inset/60 focus-visible:ring-2 focus-visible:ring-rp-muted"
                                        >
                                            <div className="flex min-w-0 items-center gap-3">
                                                <CarrierCell t={f} size="sm" brandfetchApiKey={brandfetchApiKey} carriers={carriers} className="min-w-0" />
                                            </div>
                                            <div className="flex shrink-0 flex-col items-end">
                                                <span className="rp-tabular flex items-center gap-1.5 text-sm font-semibold text-rp-ink">
                                                    {placeCode(f.origin, f.mode)} <ArrowRight size={12} className="text-rp-rust" aria-hidden /> {placeCode(f.destination, f.mode)}
                                                </span>
                                                <span className="rp-tabular text-xs text-rp-muted">
                                                    {f.departureDate ? formatDate(f.departureDate, 'short-with-year') : 'Undated'}{f.departureTime ? ` · ${f.departureTime}` : ''}
                                                    {!isIndependent(rec.trip.id) ? ` · ${rec.trip.name}` : ''}
                                                </span>
                                            </div>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </section>

                <section aria-label="Quick actions and data quality" className="flex flex-col gap-3 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                    <h2 className="flex items-center gap-2 text-sm font-semibold text-rp-ink">
                        <Globe size={16} className="text-rp-ochre" aria-hidden /> Quick actions & quality
                    </h2>
                    <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={onNewFlight} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-4 text-sm font-medium text-rp-on-ink outline-none hover:bg-rp-ink/90 focus-visible:ring-2 focus-visible:ring-rp-muted">
                            <Plus size={15} aria-hidden /> Add by number
                        </button>
                        <button type="button" onClick={onImportFlights} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-inset px-4 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">
                            <UploadSimple size={15} aria-hidden /> Import history
                        </button>
                        <button type="button" onClick={() => onNavigateSubview('logbook')} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-inset px-4 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">
                            <Buildings size={15} aria-hidden /> Logbook
                        </button>
                    </div>
                    <ul className="mt-1 flex flex-col gap-2 text-xs">
                        {quality.undated > 0 ? (
                            <li className="flex items-center justify-between gap-2 rounded-rp-inset bg-rp-inset/60 px-3 py-2">
                                <span className="flex items-center gap-1.5 text-rp-ink"><Warning size={14} className="text-rp-mustard" aria-hidden /> {quality.undated} undated flights</span>
                                <button type="button" onClick={() => onNavigateSubview('log', { missingDataOnly: true })} className="font-semibold text-rp-ink underline">Review</button>
                            </li>
                        ) : null}
                        {quality.missingTimes > 0 ? (
                            <li className="flex items-center justify-between gap-2 rounded-rp-inset bg-rp-inset/60 px-3 py-2">
                                <span className="flex items-center gap-1.5 text-rp-muted"><Clock size={14} aria-hidden /> {quality.missingTimes} missing departure/arrival times</span>
                                <button type="button" onClick={() => onNavigateSubview('log', { missingDataOnly: true })} className="font-semibold text-rp-ink underline">Fill</button>
                            </li>
                        ) : null}
                        {quality.missingAircraft > 0 ? (
                            <li className="flex items-center justify-between gap-2 rounded-rp-inset bg-rp-inset/60 px-3 py-2">
                                <span className="flex items-center gap-1.5 text-rp-muted"><Airplane size={14} aria-hidden /> {quality.missingAircraft} missing aircraft/tail</span>
                                <button type="button" onClick={() => onNavigateSubview('log', { missingDataOnly: true })} className="font-semibold text-rp-ink underline">Inspect</button>
                            </li>
                        ) : null}
                        {quality.unassignedTrip > 0 ? (
                            <li className="flex items-center justify-between gap-2 rounded-rp-inset bg-rp-inset/60 px-3 py-2">
                                <span className="flex items-center gap-1.5 text-rp-muted"><Suitcase size={14} aria-hidden /> {quality.unassignedTrip} independent flights</span>
                                <button type="button" onClick={() => onNavigateSubview('log', { tripScope: 'independent' })} className="font-semibold text-rp-ink underline">Organize</button>
                            </li>
                        ) : null}
                        {quality.needsAttention === 0 && quality.unassignedTrip === 0 ? (
                            <li className="rounded-rp-inset bg-rp-inset/60 px-3 py-2.5 text-rp-muted">All logged flights have dates, times, aircraft metadata, and trip links.</li>
                        ) : null}
                    </ul>
                </section>
            </div>
        </div>
    );
};
