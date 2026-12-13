import React, { useMemo } from 'react';
import type { Carrier, User } from '../../../types';
import {
    Airplane, ArrowRight, BookOpen, Broadcast, CalendarBlank, CheckCircle, Clock, Globe, Plus, Suitcase, UploadSimple, Warning,
    type Icon,
} from '../../ui/hugeicons';
import { RpEmpty } from '../ui';
import { CarrierCell, StatusPill, DelayChip, FlightScheduleRow, departsIn } from './JourneyParts';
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
    icon: Icon;
    iconClass: string;
    onClick?: () => void;
}> = ({ label, value, sub, icon: IconC, iconClass, onClick }) => {
    const inner = (
        <>
            <span className="flex items-center gap-2 text-xs font-medium text-rp-muted">
                <IconC size={16} className={iconClass} aria-hidden /> {label}
            </span>
            <span className="rp-tabular text-2xl leading-tight font-semibold text-rp-ink">{value}</span>
            {sub ? <span className="truncate text-xs text-rp-muted">{sub}</span> : null}
        </>
    );
    const cls = cn(
        'flex min-w-0 flex-col gap-1 rounded-rp-tile bg-rp-surface p-4 text-left rp-shadow-rest transition-colors duration-150',
        onClick && 'hover:bg-rp-inset focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rp-muted'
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
            .slice(0, 7);
    }, [records, activeIds, now]);

    // With nothing in the air, the first upcoming flight gets the large card and the rest list below it.
    const hero = activeAndImminent.length === 0 ? upcoming[0] ?? null : null;
    const rest = hero ? upcoming.slice(1) : upcoming.slice(0, 6);
    const attention: { id: string; label: string; count: number; icon: Icon; run: () => void }[] = [
        { id: 'undated', label: 'Undated flights', count: quality.undated, icon: Warning, run: () => onNavigateSubview('log', { missingDataOnly: true }) },
        { id: 'times', label: 'Missing departure or arrival times', count: quality.missingTimes, icon: Clock, run: () => onNavigateSubview('log', { missingDataOnly: true }) },
        { id: 'aircraft', label: 'Missing aircraft or tail', count: quality.missingAircraft, icon: Airplane, run: () => onNavigateSubview('log', { missingDataOnly: true }) },
        { id: 'trip', label: 'Flights without a trip', count: quality.unassignedTrip, icon: Suitcase, run: () => onNavigateSubview('log', { tripScope: 'independent' }) },
    ].filter(a => a.count > 0);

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

            {hero ? (
                <button
                    type="button"
                    onClick={() => onOpenFlight(hero)}
                    aria-label={`Next flight: ${placeCode(hero.flight.origin, hero.flight.mode)} to ${placeCode(hero.flight.destination, hero.flight.mode)}`}
                    className="grid gap-4 rounded-rp-card bg-rp-surface p-5 text-left rp-shadow-rest outline-none transition-colors hover:bg-rp-inset/60 focus-visible:ring-2 focus-visible:ring-rp-muted sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end sm:p-6"
                >
                    <span className="flex min-w-0 flex-col gap-2">
                        <span className="flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-rp-muted">
                            <Airplane size={16} className="text-rp-ochre" aria-hidden /> Next flight <span className="rp-tabular text-rp-ink">{departsIn(getFlightDepartureUtcMs(hero.flight), now)}</span>
                        </span>
                        <span className="rp-tabular flex items-center gap-3 text-4xl leading-none font-semibold tracking-tight text-rp-ink sm:text-5xl">
                            {placeCode(hero.flight.origin, hero.flight.mode)}
                            <ArrowRight size={28} className="text-rp-rust" aria-hidden />
                            {placeCode(hero.flight.destination, hero.flight.mode)}
                        </span>
                        <span className="rp-tabular truncate text-sm text-rp-muted">
                            {[`${placeName(hero.flight.origin)} to ${placeName(hero.flight.destination)}`, hero.flight.departureDate ? formatDate(hero.flight.departureDate, 'short-with-year') : '', hero.flight.departureTime].filter(Boolean).join(' · ')}
                        </span>
                    </span>
                    <span className="flex min-w-0 flex-col gap-2 sm:items-end">
                        <CarrierCell t={hero.flight} brandfetchApiKey={brandfetchApiKey} carriers={carriers} />
                        {!isIndependent(hero.trip.id) ? (
                            <span className="inline-flex min-h-7 max-w-[16rem] items-center gap-1.5 self-start rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink sm:self-end">
                                <Suitcase size={14} aria-hidden /> <span className="truncate">{hero.trip.name}</span>
                            </span>
                        ) : null}
                    </span>
                </button>
            ) : null}

            <section aria-label="Flight totals summary" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
                <StatBox
                    icon={Airplane}
                    iconClass="text-rp-ochre"
                    label="Flown flights"
                    value={String(metrics.counts.flown)}
                    sub={`${metrics.counts.upcoming} upcoming · ${metrics.flown.carriers} airlines`}
                    onClick={() => onNavigateSubview('log', { time: 'past' })}
                />
                <StatBox
                    icon={Globe}
                    iconClass="text-rp-sea"
                    label="Flown distance"
                    value={`${Math.round(metrics.flown.km).toLocaleString('en-US')} km`}
                    sub={`${metrics.flown.airports} airports · ${metrics.flown.countries} countries`}
                    onClick={() => onNavigateSubview('stats')}
                />
                <StatBox
                    icon={Clock}
                    iconClass="text-rp-green"
                    label="Hours in the air"
                    value={`${Math.round(metrics.flown.minutes / 60).toLocaleString('en-US')} h`}
                    sub={metrics.flown.actualMinutesCount > 0 ? `${metrics.flown.actualMinutesCount} with actual block times` : 'From scheduled times'}
                    onClick={() => onNavigateSubview('stats')}
                />
                <StatBox
                    icon={Warning}
                    iconClass={quality.needsAttention > 0 ? 'text-rp-mustard' : 'text-rp-green'}
                    label="Log health"
                    value={quality.needsAttention === 0 ? 'Complete' : `${quality.needsAttention} to review`}
                    sub={quality.unassignedTrip > 0 ? `${quality.unassignedTrip} without a trip` : 'All trip links assigned'}
                    onClick={() => onNavigateSubview('log', quality.needsAttention > 0 ? { missingDataOnly: true } : { time: 'all' })}
                />
            </section>

            <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
                <section aria-label="Upcoming schedule" className="flex flex-col gap-1 rounded-rp-card bg-rp-surface p-3 rp-shadow-rest sm:p-4">
                    <div className="flex items-center justify-between gap-2 px-2">
                        <h2 className="flex items-center gap-2 text-base font-semibold text-rp-ink">
                            <CalendarBlank size={18} className="text-rp-ochre" aria-hidden /> Coming up
                            <span className="rp-tabular text-sm font-normal text-rp-muted">{metrics.counts.upcoming}</span>
                        </h2>
                        <button type="button" onClick={() => onNavigateSubview('live')} className="inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-sm font-medium text-rp-muted outline-none hover:bg-rp-inset hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted">
                            Live Board <ArrowRight size={14} aria-hidden />
                        </button>
                    </div>
                    {rest.length === 0 ? (
                        <p className="px-2 py-6 text-center text-sm text-rp-muted">{hero ? 'Nothing else scheduled after your next flight.' : 'No scheduled flights coming up.'}</p>
                    ) : (
                        <ul className="flex flex-col divide-y divide-rp-line">
                            {rest.map(rec => (
                                <li key={rec.flight.id}>
                                    <FlightScheduleRow rec={rec} now={now} onOpen={onOpenFlight} brandfetchApiKey={brandfetchApiKey} carriers={carriers} />
                                </li>
                            ))}
                        </ul>
                    )}
                </section>

                <section aria-label="Quick actions and data quality" className="flex flex-col gap-4 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                    <div className="grid grid-cols-3 gap-2">
                        {([
                            ['Add flight', Plus, onNewFlight, 'text-rp-green'],
                            ['Import', UploadSimple, onImportFlights, 'text-rp-sea'],
                            ['Logbook', BookOpen, () => onNavigateSubview('logbook'), 'text-rp-ochre'],
                        ] as const).map(([label, IconC, run, tone]) => (
                            <button
                                key={label}
                                type="button"
                                onClick={run}
                                className="flex min-h-16 flex-col items-center justify-center gap-1.5 rounded-rp-tile bg-rp-inset/70 px-2 text-sm font-medium text-rp-ink outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                <IconC size={20} className={tone} aria-hidden /> {label}
                            </button>
                        ))}
                    </div>
                    <div className="flex flex-col gap-1">
                        <h2 className="px-1 text-xs font-semibold uppercase tracking-[0.12em] text-rp-muted">Needs attention</h2>
                        <ul className="flex flex-col divide-y divide-rp-line">
                            {attention.map(item => (
                                <li key={item.id}>
                                    <button
                                        type="button"
                                        onClick={item.run}
                                        className="flex min-h-11 w-full items-center justify-between gap-3 rounded-rp-inset px-1 py-2 text-left text-sm outline-none hover:bg-rp-inset/60 focus-visible:ring-2 focus-visible:ring-rp-muted"
                                    >
                                        <span className="flex min-w-0 items-center gap-2.5 text-rp-ink">
                                            <item.icon size={16} className="shrink-0 text-rp-mustard" aria-hidden />
                                            <span className="truncate">{item.label}</span>
                                        </span>
                                        <span className="rp-tabular shrink-0 rounded-full bg-rp-inset px-2.5 py-0.5 text-xs font-semibold text-rp-ink">{item.count}</span>
                                    </button>
                                </li>
                            ))}
                            {attention.length === 0 ? (
                                <li className="flex items-center gap-2 px-1 py-2 text-sm text-rp-muted"><CheckCircle size={16} className="text-rp-green" aria-hidden /> Every flight has dates, times, aircraft and a trip.</li>
                            ) : null}
                        </ul>
                    </div>
                </section>
            </div>
        </div>
    );
};
