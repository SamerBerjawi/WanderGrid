import React, { useMemo } from 'react';
import type { Carrier } from '../../../types';
import type { FlightAlert } from '../../../utils/flightAlerts';
import { Airplane, Broadcast, Clock, Plus } from '../../ui/hugeicons';
import { RpEmpty } from '../ui';
import { CarrierCell, DelayChip, FlightScheduleRow, StatusPill } from './JourneyParts';
import { FlightAlerts } from './FlightAlerts';
import { FlightEventCenter } from './FlightEventCenter';
import { FlightProgress } from './FlightProgress';
import { formatDate } from '../../../utils/formatters';
import { compareDepartureMs, getFlightDepartureUtcMs } from '../../../utils/flightTime';
import { isIndependent, isLiveWindow, journeyStatus, type JourneyRecord } from '../../../utils/journeysModel';
import { useLiveFlight } from '../../../hooks/useLiveFlight';

/**
 * Dedicated Live & Upcoming subview (`UX-01`, `UX-02`):
 * Tracks all airborne/imminent flights simultaneously, displays active browser-only alerts,
 * and groups upcoming itineraries cleanly into Next 24h / Next 7 days / Later upcoming.
 */

const ActiveCard: React.FC<{ rec: JourneyRecord; now: number; brandfetchApiKey?: string; carriers?: Carrier[]; onOpen: (r: JourneyRecord) => void }> = ({ rec, now, brandfetchApiKey, carriers, onOpen }) => {
    const f = rec.flight;
    const st = journeyStatus(f, now);
    const { data, candidate, stale } = useLiveFlight(f, isLiveWindow(f, 3, now));
    return (
        <button
            type="button"
            onClick={() => onOpen(rec)}
            className="flex w-full flex-col gap-3 rounded-rp-tile bg-rp-ink p-4 text-left text-rp-on-ink rp-shadow-rest transition-transform duration-150 hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
        >
            <div className="flex items-center justify-between gap-2">
                <CarrierCell t={f} size="sm" tone="onInk" brandfetchApiKey={brandfetchApiKey} carriers={carriers} className="min-w-0" />
                <span className="flex shrink-0 items-center gap-1.5">
                    {stale ? <span className="rounded-full bg-rp-mustard px-2 py-0.5 text-2xs font-semibold text-rp-on-mustard">Stale</span> : null}
                    <DelayChip delay={st.delay} className="bg-rp-surface text-rp-ink" />
                    <StatusPill status={st} mode={f.mode} className="bg-rp-surface text-rp-ink" />
                </span>
            </div>
            <FlightProgress flight={f} candidate={candidate} tone="onInk" />
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-rp-on-ink/75">
                <span className="rp-tabular">
                    {f.departureDate ? formatDate(f.departureDate, 'short') : 'Undated'}
                    {data?.departure.terminal ? ` · T${data.departure.terminal}` : f.departureTerminal ? ` · T${f.departureTerminal}` : ''}
                    {data?.departure.gate ? ` · Gate ${data.departure.gate}` : f.departureGate ? ` · Gate ${f.departureGate}` : ''}
                </span>
                {!isIndependent(rec.trip.id) ? <span className="truncate">{rec.trip.name}</span> : null}
            </div>
        </button>
    );
};

export const FlightsLiveBoard: React.FC<{
    records: JourneyRecord[];
    now: number;
    alerts: FlightAlert[];
    onDismissAlert: (id: string) => void;
    notify: boolean;
    canNotify: boolean;
    onToggleNotify: () => void;
    watching: number;
    browserOnly?: boolean;
    brandfetchApiKey?: string;
    carriers?: Carrier[];
    onOpenFlight: (rec: JourneyRecord) => void;
    onNewFlight: () => void;
}> = ({
    records,
    now,
    alerts,
    onDismissAlert,
    notify,
    canNotify,
    onToggleNotify,
    watching,
    browserOnly = true,
    brandfetchApiKey,
    carriers,
    onOpenFlight,
    onNewFlight,
}) => {
    const active = useMemo(() => {
        return records
            .filter(r => {
                const st = journeyStatus(r.flight, now);
                if (st.state === 'cancelled' || st.state === 'done') return false;
                return st.state === 'travelling' || isLiveWindow(r.flight, 3, now);
            })
            .sort((a, b) => compareDepartureMs(getFlightDepartureUtcMs(a.flight), getFlightDepartureUtcMs(b.flight), true));
    }, [records, now]);

    const activeIds = useMemo(() => new Set(active.map(r => r.flight.id)), [active]);

    const buckets = useMemo(() => {
        const soon24: JourneyRecord[] = [];
        const week7: JourneyRecord[] = [];
        const later: JourneyRecord[] = [];
        const upcoming = records
            .filter(r => {
                if (activeIds.has(r.flight.id)) return false;
                const st = journeyStatus(r.flight, now);
                const dep = getFlightDepartureUtcMs(r.flight);
                return st.state === 'scheduled' && dep != null && dep >= now;
            })
            .sort((a, b) => compareDepartureMs(getFlightDepartureUtcMs(a.flight), getFlightDepartureUtcMs(b.flight), true));

        for (const r of upcoming) {
            const dep = getFlightDepartureUtcMs(r.flight)!;
            const hrs = (dep - now) / 3_600_000;
            if (hrs <= 24) soon24.push(r);
            else if (hrs <= 168) week7.push(r);
            else later.push(r);
        }
        return { soon24, week7, later };
    }, [records, activeIds, now]);

    const hasAny = active.length > 0 || buckets.soon24.length > 0 || buckets.week7.length > 0 || buckets.later.length > 0;

    if (!hasAny) {
        return (
            <div className="rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                <RpEmpty
                    title="No active or upcoming flights"
                    action={
                        <button type="button" onClick={onNewFlight} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none hover:bg-rp-ink/90 focus-visible:ring-2 focus-visible:ring-rp-muted">
                            <Plus size={16} aria-hidden /> Add upcoming flight
                        </button>
                    }
                >
                    Flights departing within 3 hours or currently in the air appear here automatically for live status tracking.
                </RpEmpty>
            </div>
        );
    }

    const renderGroup = (title: string, items: JourneyRecord[]) => items.length > 0 ? (
        <section key={title} aria-label={title} className="flex flex-col gap-1">
            <h3 className="flex items-center gap-2 px-2 pt-2 text-xs font-semibold uppercase tracking-[0.12em] text-rp-muted">
                {title} <span className="rp-tabular text-rp-ink">{items.length}</span>
            </h3>
            <ul className="flex flex-col divide-y divide-rp-line">
                {items.map(rec => (
                    <li key={rec.flight.id}>
                        <FlightScheduleRow rec={rec} now={now} onOpen={onOpenFlight} brandfetchApiKey={brandfetchApiKey} carriers={carriers} showStatus />
                    </li>
                ))}
            </ul>
        </section>
    ) : null;

    const tiles: [string, number, string][] = [
        ['Live now', active.length, 'text-rp-green'],
        ['Next 24 hours', buckets.soon24.length, 'text-rp-ochre'],
        ['Next 7 days', buckets.week7.length, 'text-rp-sea'],
        ['Later', buckets.later.length, 'text-rp-muted'],
    ];

    return (
        <div className="flex flex-col gap-5">
            <FlightAlerts alerts={alerts} onDismiss={onDismissAlert} notify={notify} canNotify={canNotify} onToggleNotify={onToggleNotify} watching={watching} browserOnly={browserOnly} />
            <FlightEventCenter onSelectFlightId={fid => { const hit = records.find(r => r.flight.id === fid); if (hit) onOpenFlight(hit); }} />

            <section aria-label="Board summary" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {tiles.map(([label, count, tone]) => (
                    <div key={label} className="flex flex-col gap-1 rounded-rp-tile bg-rp-surface p-4 rp-shadow-rest">
                        <span className="flex items-center gap-2 text-xs font-medium text-rp-muted"><Clock size={16} className={tone} aria-hidden /> {label}</span>
                        <span className="rp-tabular text-2xl font-semibold text-rp-ink">{count}</span>
                    </div>
                ))}
            </section>

            {active.length > 0 ? (
                <section aria-label="Flights live now" className="flex flex-col gap-3">
                    <h2 className="flex items-center gap-2 text-sm font-semibold uppercase tracking-[0.12em] text-rp-muted">
                        <Broadcast size={15} className="text-rp-green" aria-hidden /> Live now ({active.length})
                    </h2>
                    <div className="grid gap-3 md:grid-cols-2">
                        {active.map(rec => (
                            <ActiveCard key={rec.flight.id} rec={rec} now={now} brandfetchApiKey={brandfetchApiKey} carriers={carriers} onOpen={onOpenFlight} />
                        ))}
                    </div>
                </section>
            ) : null}

            {buckets.soon24.length + buckets.week7.length + buckets.later.length > 0 ? (
                <div className="flex flex-col gap-2 rounded-rp-card bg-rp-surface p-3 rp-shadow-rest sm:p-4">
                    {renderGroup('Departing within 24 hours', buckets.soon24)}
                    {renderGroup('Next 7 days', buckets.week7)}
                    {renderGroup('Later', buckets.later)}
                </div>
            ) : (
                <p className="flex items-center justify-center gap-2 py-4 text-sm text-rp-muted"><Airplane size={16} aria-hidden /> No other scheduled flights after your active itinerary.</p>
            )}
        </div>
    );
};
