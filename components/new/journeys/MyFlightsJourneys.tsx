import React, { useMemo, useState } from 'react';
import type { Carrier } from '../../../types';
import type { MyFlightsLayout, MyFlightsTab } from '../../../utils/flightFilters';
import { formatDate } from '../../../utils/formatters';
import { formatMinutes, isIndependent, journeyMinutes, placeCode, placeName, type JourneyRecord } from '../../../utils/journeysModel';
import {
    buildLegVisualTiming,
    groupCardsByDateHeader,
    partitionMyFlights,
    type LegSeparator,
    type MyFlightsCardItem,
} from '../../../utils/myFlightsModel';
import {
    Airplane, Bed, Car, CaretRight, CheckSquare, Clock, Compass, DotsThreeOutline, Hourglass, LinkSimple, List, Plus,
    SquaresFour, Table, Train, Warning,
} from '../../ui/hugeicons';
import { RpCarrierLogo } from '../CarrierLogos';
import { RpEmpty } from '../ui';
import { TripMenu, type TripMenuItem } from '../trips/TripMenu';
import { StatusTimeReadout } from './AviationPrimitives';
import { getAirport } from '../../../services/airportIndex';
import { countryFlagEmoji } from '../../../utils/aviationPassportModel';
import { cn } from '../../../utils/cn';

/**
 * ByAir-inspired My Flights Experience (`FUI-005`..`FUI-011`):
 * - Active & Finished journey toggle with honest counts
 * - Year filter bar synchronized with unified scope
 * - Chronological full-journey cards with outbound/return legs, connection MCT risk,
 *   booked/unbooked stay intervals, open-jaw ground transfers & Flighty-style compact rows.
 */

const STATUS_PILL: Record<'early' | 'ontime' | 'late' | 'live' | 'scheduled' | 'cancelled' | 'diverted' | 'proposed', string> = {
    early: 'bg-av-early/15 text-av-early',
    ontime: 'bg-av-early/15 text-av-early',
    late: 'bg-av-late/15 text-av-late',
    live: 'bg-rp-sea text-white',
    scheduled: 'bg-rp-inset text-rp-ink',
    cancelled: 'bg-rp-rust/15 text-rp-rust',
    diverted: 'bg-av-signage text-av-signage-ink',
    proposed: 'bg-rp-inset text-rp-muted',
};

const SeparatorIcon: React.FC<{ sep: LegSeparator }> = ({ sep }) => {
    if (sep.kind === 'destination_stay') return sep.bookedStay ? <Bed size={14} className="shrink-0 text-rp-ochre" aria-hidden /> : <Hourglass size={14} className="shrink-0 text-rp-muted" aria-hidden />;
    if (sep.kind === 'connection' || sep.kind === 'airport_change') return <Clock size={14} className="shrink-0 text-rp-sea" aria-hidden />;
    if (sep.kind === 'ground_gap') {
        if (sep.groundTransport?.mode === 'Train') return <Train size={14} className="shrink-0 text-rp-green" aria-hidden />;
        if (sep.groundTransport?.mode === 'Car Rental' || sep.groundTransport?.mode === 'Personal Car') return <Car size={14} className="shrink-0 text-rp-green" aria-hidden />;
        return <Compass size={14} className="shrink-0 text-rp-muted" aria-hidden />;
    }
    return <Warning size={14} className="shrink-0 text-rp-muted" aria-hidden />;
};

const LegRow: React.FC<{
    rec: JourneyRecord;
    showDate: boolean;
    now: number;
    brandfetchApiKey?: string;
    carriers?: Carrier[];
    onOpen: (rec: JourneyRecord) => void;
    onOpenAirport?: (code: string) => void;
}> = ({ rec, showDate, now, brandfetchApiKey, carriers, onOpen, onOpenAirport }) => {
    const f = rec.flight;
    const timing = useMemo(() => buildLegVisualTiming(rec, now), [rec, now]);
    const fromCode = placeCode(f.origin, f.mode);
    const toCode = placeCode(f.destination, f.mode);
    const fromCity = placeName(f.origin) || fromCode;
    const toCity = placeName(f.destination) || toCode;
    const fromIso = getAirport(fromCode)?.countryCode;
    const toIso = getAirport(toCode)?.countryCode;
    const fromFlag = fromIso ? countryFlagEmoji(fromIso) : '';
    const toFlag = toIso ? countryFlagEmoji(toIso) : '';
    const depSubtitle = f.departureTerminal
        ? `Terminal ${f.departureTerminal.replace(/^T(?:erminal)?\s*/i, '')}`
        : fromCity;
    const arrSubtitle = f.arrivalTerminal
        ? `Terminal ${f.arrivalTerminal.replace(/^T(?:erminal)?\s*/i, '')}`
        : toCity;

    const pill = (
        <span className={cn('shrink-0 rounded-lg px-2 py-0.5 text-2xs font-bold uppercase tracking-wider', STATUS_PILL[timing.stateTone])}>
            {timing.stateBadge}
        </span>
    );

    // ByAir-inspired vertical leg layout across all screen sizes:
    // Header (carrier + flight number + date | status badge) -> 3-col body (dep time/flag/IATA/sub | plane + countdown | arr time/IATA/flag/sub).
    return (
        <div className="flex flex-col gap-1.5 py-2.5">
            <div className="flex min-w-0 items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-2">
                    <RpCarrierLogo
                        provider={f.provider}
                        identifier={f.identifier}
                        src={f.logoUrl}
                        brandfetchApiKey={brandfetchApiKey}
                        carriers={carriers}
                        fallback={Airplane}
                        size="sm"
                    />
                    <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 text-sm">
                        <span className="rp-tabular truncate font-semibold text-rp-ink">{f.identifier || f.provider || f.mode}</span>
                        {f.identifier && f.provider ? (
                            <span className="truncate text-xs text-rp-muted">· {f.provider}</span>
                        ) : null}
                        {showDate && f.departureDate ? (
                            <span className="rp-tabular truncate text-xs text-rp-muted">· {formatDate(f.departureDate, 'short-with-year')}</span>
                        ) : null}
                    </span>
                </span>
                {pill}
            </div>

            <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 sm:gap-4">
                <div className="flex min-w-0 flex-col items-start">
                    <StatusTimeReadout
                        primaryTime={timing.depPrimary}
                        scheduledTime={timing.depScheduled}
                        superseded={timing.depSuperseded}
                        tone={timing.depTone}
                        sublabel={timing.depSublabel}
                        align="left"
                        size="hero"
                    />
                    <button
                        type="button"
                        onClick={() => onOpen(rec)}
                        className="group mt-1 flex min-w-0 items-center gap-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        {fromFlag && fromFlag !== '🏳️' ? <span aria-hidden className="shrink-0 text-sm leading-none">{fromFlag}</span> : null}
                        <span className="rp-tabular text-sm font-bold tracking-tight text-rp-ink group-hover:underline sm:text-base">{fromCode}</span>
                    </button>
                    <span className="mt-0.5 max-w-full truncate text-xs leading-tight text-rp-muted">{depSubtitle}</span>
                </div>

                <button
                    type="button"
                    onClick={() => onOpen(rec)}
                    aria-label={`Inspect ${f.identifier || fromCode + ' to ' + toCode}`}
                    className="flex min-h-11 flex-col items-center justify-center gap-0.5 px-1.5 outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                >
                    <Airplane size={16} className={cn('shrink-0', timing.stateTone === 'live' ? 'text-rp-sea' : 'text-rp-muted')} aria-hidden />
                    <span className={cn(
                        'rp-tabular whitespace-nowrap text-sm font-bold sm:text-base',
                        timing.centerTone === 'early' ? 'text-av-early' : timing.centerTone === 'late' ? 'text-av-late' : 'text-rp-ink',
                    )}>
                        {timing.centerLabel}
                    </span>
                    {timing.durationMinutes > 0 && timing.centerLabel.startsWith('in ') ? (
                        <span className="rp-tabular whitespace-nowrap text-2xs text-rp-muted">{formatMinutes(timing.durationMinutes)}</span>
                    ) : null}
                </button>

                <div className="flex min-w-0 flex-col items-end text-right">
                    <StatusTimeReadout
                        primaryTime={timing.arrPrimary}
                        scheduledTime={timing.arrScheduled}
                        superseded={timing.arrSuperseded}
                        tone={timing.arrTone}
                        sublabel={timing.arrSublabel}
                        dayOffset={timing.arrRollover}
                        align="right"
                        size="hero"
                    />
                    <button
                        type="button"
                        onClick={() => onOpen(rec)}
                        className="group mt-1 flex min-w-0 items-center justify-end gap-1.5 text-right outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <span className="rp-tabular text-sm font-bold tracking-tight text-rp-ink group-hover:underline sm:text-base">{toCode}</span>
                        {toFlag && toFlag !== '🏳️' ? <span aria-hidden className="shrink-0 text-sm leading-none">{toFlag}</span> : null}
                    </button>
                    <span className="mt-0.5 max-w-full truncate text-xs leading-tight text-rp-muted">{arrSubtitle}</span>
                </div>
            </div>

            {onOpenAirport ? (
                <div className="sr-only">
                    <button type="button" onClick={() => onOpenAirport(fromCode)}>Open {fromCode}</button>
                    <button type="button" onClick={() => onOpenAirport(toCode)}>Open {toCode}</button>
                </div>
            ) : null}
        </div>
    );
};

const JourneyCard: React.FC<{
    card: MyFlightsCardItem;
    now: number;
    brandfetchApiKey?: string;
    carriers?: Carrier[];
    selectedIds?: Set<string>;
    onOpen: (rec: JourneyRecord) => void;
    onOpenTrip?: (tripId: string) => void;
    onOpenAirport?: (code: string) => void;
    onUngroup?: (legIds: string[]) => void;
    onToggleSelect?: (legIds: string[]) => void;
}> = ({ card, now, brandfetchApiKey, carriers, selectedIds, onOpen, onOpenTrip, onOpenAirport, onUngroup, onToggleSelect }) => {
    const [openSepIdx, setOpenSepIdx] = useState<number | null>(null);
    const first = card.visibleLegs[0];
    const hasLinkedTrip = !isIndependent(first.trip.id);
    const cardLegIds = card.visibleLegs.map(l => l.flight.id);
    const allSelected = Boolean(selectedIds && cardLegIds.length > 0 && cardLegIds.every(id => selectedIds.has(id)));

    const menuItems: TripMenuItem[] = [
        { id: 'open-first', label: 'Inspect first flight', icon: Airplane, onSelect: () => onOpen(first) },
        ...(hasLinkedTrip && onOpenTrip ? [{ id: 'open-trip', label: `Open trip: ${first.trip.name}`, icon: LinkSimple, onSelect: () => onOpenTrip(first.trip.id) }] : []),
        ...(onToggleSelect ? [{ id: 'select', label: allSelected ? 'Deselect group' : 'Select legs in group', icon: CheckSquare, onSelect: () => onToggleSelect(cardLegIds) }] : []),
        ...(card.group && card.visibleLegs.length > 1 && onUngroup && card.group.source !== 'trip'
            ? [{ id: 'ungroup', label: 'Separate flights', icon: Compass, separated: true, onSelect: () => onUngroup(cardLegIds) }]
            : []),
    ];

    return (
        <article
            aria-label={`Journey ${card.title}`}
            className={cn(
                'overflow-hidden rounded-rp-card bg-rp-surface rp-shadow-rest transition-shadow',
                allSelected && 'ring-2 ring-rp-ink',
            )}
        >
            {/* Card header */}
            <div className="flex items-center justify-between gap-2 border-b border-rp-line bg-rp-inset/45 px-3.5 py-2 sm:px-4">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <h3 className="truncate text-sm font-semibold text-rp-ink sm:text-base">{card.title}</h3>
                    {hasLinkedTrip && onOpenTrip ? (
                        <button
                            type="button"
                            onClick={() => onOpenTrip(first.trip.id)}
                            className="inline-flex min-h-11 items-center gap-1 rounded-full bg-rp-surface px-3 text-2xs font-medium text-rp-ink hover:bg-rp-line md:min-h-8 md:px-2.5"
                        >
                            <LinkSimple size={11} aria-hidden />
                            <span>Trip</span>
                        </button>
                    ) : null}
                    {card.hiddenLegLabel ? (
                        <span className="rounded-full bg-rp-mustard/25 px-2.5 py-0.5 text-2xs font-medium text-rp-ink">
                            {card.hiddenLegLabel}
                        </span>
                    ) : null}
                </div>
                <TripMenu
                    label={`Actions for ${card.title}`}
                    pill={{ label: 'Actions', icon: DotsThreeOutline }}
                    items={menuItems}
                />
            </div>

            {/* Chronological legs + inline separators */}
            <div className="px-3.5 py-0.5 sm:px-4">
                {card.visibleLegs.map((rec, idx) => {
                    const sep = idx > 0 ? card.separators[idx - 1] : null;
                    const showDate = idx > 0 && (rec.flight.departureDate || '').slice(0, 10) !== card.departureDate;
                    return (
                        <React.Fragment key={rec.flight.id}>
                            {sep ? (
                                <div className="py-0.5">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            if (sep.kind === 'destination_stay' && sep.bookedStay && hasLinkedTrip && onOpenTrip) {
                                                onOpenTrip(first.trip.id);
                                                return;
                                            }
                                            setOpenSepIdx(cur => (cur === idx ? null : idx));
                                        }}
                                        aria-expanded={openSepIdx === idx}
                                        className="flex min-h-11 w-full items-center justify-between gap-2 rounded-xl bg-rp-inset/80 px-3 py-1.5 text-left text-xs transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted md:min-h-9"
                                    >
                                        <span className="flex min-w-0 items-center gap-2 font-medium text-rp-ink">
                                            <SeparatorIcon sep={sep} />
                                            <span className="truncate">{sep.label}</span>
                                        </span>
                                        <span className="flex shrink-0 items-center gap-1 text-rp-muted">
                                            {sep.detail ? <span className="hidden truncate sm:inline">{sep.detail}</span> : null}
                                            <CaretRight size={14} aria-hidden />
                                        </span>
                                    </button>
                                    {openSepIdx === idx ? (
                                        <div className="mt-1.5 rounded-xl bg-rp-inset/45 px-3.5 py-2 text-xs text-rp-muted">
                                            <p className="font-medium text-rp-ink">{sep.label}{sep.detail ? ` · ${sep.detail}` : ''}</p>
                                            {sep.connection ? (
                                                <p className="mt-1">
                                                    MCT heuristic ({sep.connection.requiredMctMinutes}m min) ·{' '}
                                                    {sep.connection.isSelfTransfer ? 'Separate ticket / self-transfer buffer' : 'Connection timing basis: ' + sep.connection.inboundArrivalBasis}
                                                </p>
                                            ) : null}
                                            {sep.kind === 'destination_stay' && !sep.bookedStay ? (
                                                <p className="mt-1">No linked hotel booking detected for this interval — link or import a stay inside Trips to track check-in details.</p>
                                            ) : null}
                                            {sep.kind === 'ground_gap' && !sep.groundTransport ? (
                                                <p className="mt-1">Overland gap between distinct airports — no air leg fabricated.</p>
                                            ) : null}
                                        </div>
                                    ) : null}
                                </div>
                            ) : idx > 0 ? (
                                <div className="border-t border-rp-line" />
                            ) : null}
                            <LegRow
                                rec={rec}
                                showDate={showDate}
                                now={now}
                                brandfetchApiKey={brandfetchApiKey}
                                carriers={carriers}
                                onOpen={onOpen}
                                onOpenAirport={onOpenAirport}
                            />
                        </React.Fragment>
                    );
                })}
            </div>
        </article>
    );
};

export const CompactPastFlightList: React.FC<{
    records: JourneyRecord[];
    brandfetchApiKey?: string;
    carriers?: Carrier[];
    onOpen: (rec: JourneyRecord) => void;
}> = ({ records, brandfetchApiKey, carriers, onOpen }) => {
    const byYear = useMemo(() => {
        const sorted = [...records].sort((a, b) => (b.flight.departureDate || '').localeCompare(a.flight.departureDate || ''));
        const map = new Map<string, JourneyRecord[]>();
        for (const r of sorted) {
            const y = /^\d{4}/.test(r.flight.departureDate || '') ? r.flight.departureDate.slice(0, 4) : 'Undated';
            const list = map.get(y) || [];
            list.push(r);
            map.set(y, list);
        }
        return Array.from(map.entries());
    }, [records]);

    if (records.length === 0) {
        return <RpEmpty title="No matching flights">Try clearing a search or year filter.</RpEmpty>;
    }

    return (
        <div className="flex flex-col gap-5">
            {byYear.map(([year, list]) => (
                <section key={year} aria-label={`${year} flights`} className="flex flex-col gap-2">
                    <div className="flex items-baseline justify-between px-1">
                        <h3 className="rp-tabular text-base font-bold text-rp-ink">{year}</h3>
                        <span className="rp-tabular text-xs font-semibold uppercase tracking-wider text-rp-muted">
                            {list.length} {list.length === 1 ? 'flight' : 'flights'}
                        </span>
                    </div>
                    <div className="divide-y divide-rp-line rounded-rp-card bg-rp-surface px-4 rp-shadow-rest">
                        {list.map(rec => {
                            const f = rec.flight;
                            const fromCode = placeCode(f.origin, f.mode);
                            const toCode = placeCode(f.destination, f.mode);
                            const fromName = placeName(f.origin) || fromCode;
                            const toName = placeName(f.destination) || toCode;
                            const mins = journeyMinutes(f);
                            return (
                                <button
                                    key={f.id}
                                    type="button"
                                    onClick={() => onOpen(rec)}
                                    className="grid min-h-11 w-full grid-cols-[2.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1.5 py-3 text-left outline-none transition-colors hover:bg-rp-inset/40 focus-visible:ring-2 focus-visible:ring-rp-muted md:grid-cols-[2.5rem_minmax(0,1.2fr)_minmax(0,1fr)_auto]"
                                >
                                    <RpCarrierLogo
                                        provider={f.provider}
                                        identifier={f.identifier}
                                        src={f.logoUrl}
                                        brandfetchApiKey={brandfetchApiKey}
                                        carriers={carriers}
                                        fallback={Airplane}
                                        size="md"
                                    />
                                    <span className="flex min-w-0 flex-col">
                                        <span className="flex min-w-0 items-baseline gap-2">
                                            <span className="rp-tabular shrink-0 text-base font-semibold text-rp-ink">{fromCode} → {toCode}</span>
                                            {f.identifier ? <span className="rp-tabular truncate text-xs text-rp-muted">{f.identifier}</span> : null}
                                        </span>
                                        <span className="truncate text-sm text-rp-muted">{fromName} to {toName}</span>
                                    </span>
                                    <span className="col-start-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-xs text-rp-muted md:col-start-3 md:row-start-1">
                                        {mins > 0 ? <span className="rp-tabular font-medium text-rp-ink">{formatMinutes(mins)}</span> : null}
                                        {f.vehicleModel ? <span className="truncate">{f.vehicleModel}</span> : null}
                                        {f.tailNumber ? <span className="font-mono">{f.tailNumber}</span> : null}
                                        {f.seatNumber ? <span>Seat {f.seatNumber}</span> : null}
                                        {f.travelClass ? <span>{f.travelClass}</span> : null}
                                    </span>
                                    <span className="rp-tabular col-start-3 row-start-1 whitespace-nowrap text-right text-sm text-rp-muted md:col-start-4">{f.departureDate ? formatDate(f.departureDate, 'short-with-year') : '—'}</span>
                                </button>
                            );
                        })}
                    </div>
                </section>
            ))}
        </div>
    );
};

export const MyFlightsJourneys: React.FC<{
    allRecords: JourneyRecord[];
    filteredRecords: JourneyRecord[];
    selectedYear: string;
    onYearChange: (year: string) => void;
    tab: MyFlightsTab;
    onTabChange: (tab: MyFlightsTab) => void;
    layout: MyFlightsLayout;
    onLayoutChange: (layout: MyFlightsLayout) => void;
    now: number;
    brandfetchApiKey?: string;
    carriers?: Carrier[];
    selectedIds?: Set<string>;
    onOpen: (rec: JourneyRecord) => void;
    onOpenTrip?: (tripId: string) => void;
    onOpenAirport?: (code: string) => void;
    onAddFlight: () => void;
    onClearFilters?: () => void;
    onUngroup?: (legIds: string[]) => void;
    onToggleSelect?: (legIds: string[]) => void;
    hasActiveFilter: boolean;
    showWholeJourneys?: boolean;
    showYearBar?: boolean;
}> = ({
    allRecords,
    filteredRecords,
    selectedYear,
    onYearChange,
    tab,
    onTabChange,
    layout,
    onLayoutChange,
    now,
    brandfetchApiKey,
    carriers,
    selectedIds,
    onOpen,
    onOpenTrip,
    onOpenAirport,
    onAddFlight,
    onClearFilters,
    onUngroup,
    onToggleSelect,
    hasActiveFilter,
    showWholeJourneys,
    showYearBar = false,
}) => {
    const partition = useMemo(
        () => partitionMyFlights(allRecords, filteredRecords, now, showWholeJourneys),
        [allRecords, filteredRecords, now, showWholeJourneys],
    );

    const cardsForTab = tab === 'active' ? partition.active : partition.finished;
    const datedGroups = useMemo(() => groupCardsByDateHeader(cardsForTab), [cardsForTab]);
    const recordsForCompact = useMemo(
        () => cardsForTab.flatMap(c => c.visibleLegs),
        [cardsForTab],
    );

    return (
        <div className="flex flex-col gap-4" data-testid="my-flights-journeys">
            {/* Top segmented Active / Finished control + Layout toggle (FUI-005 / FUI-011) */}
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div role="tablist" aria-label="Journey timeline stage" className="inline-flex rounded-full bg-rp-surface p-1 rp-shadow-soft">
                    {([
                        ['active', 'Active', partition.activeSegments],
                        ['finished', 'Finished', partition.finishedSegments],
                    ] as const).map(([id, label, count]) => {
                        const selected = tab === id;
                        return (
                            <button
                                key={id}
                                type="button"
                                role="tab"
                                aria-selected={selected}
                                onClick={() => onTabChange(id)}
                                className={cn(
                                    'rp-tabular inline-flex min-h-11 items-center gap-1.5 rounded-full px-4 text-xs font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-rp-muted',
                                    selected ? 'bg-rp-ink text-rp-on-ink' : 'text-rp-muted hover:text-rp-ink',
                                )}
                            >
                                <span>{label}</span>
                                <span className={cn('text-2xs', selected ? 'opacity-80' : 'opacity-70')}>{count}</span>
                            </button>
                        );
                    })}
                </div>

                <div role="group" aria-label="View layout" className="inline-flex rounded-full bg-rp-surface p-1 rp-shadow-soft">
                    {([
                        ['journeys', 'Journeys', SquaresFour],
                        ['compact', 'Compact', List],
                        ['table', 'Table', Table],
                    ] as const).map(([id, label, IconC]) => {
                        const selected = layout === id;
                        return (
                            <button
                                key={id}
                                type="button"
                                onClick={() => onLayoutChange(id)}
                                aria-label={label}
                                aria-pressed={selected}
                                className={cn(
                                    'inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-rp-muted',
                                    selected ? 'bg-rp-inset font-semibold text-rp-ink' : 'text-rp-muted hover:text-rp-ink',
                                )}
                            >
                                <IconC size={14} aria-hidden />
                                <span className="hidden sm:inline">{label}</span>
                            </button>
                        );
                    })}
                </div>
            </div>

            {/* Optional Horizontal Year pill bar when rendered standalone without parent year bar */}
            {showYearBar && partition.yearsAvailable.length > 0 ? (
                <div className="flex items-center gap-1.5 overflow-x-auto py-0.5 [scrollbar-width:none]" role="group" aria-label="Filter journeys by year">
                    {(['all', ...partition.yearsAvailable] as const).map(y => (
                        <button
                            key={y}
                            type="button"
                            onClick={() => onYearChange(y)}
                            className={cn(
                                'rp-tabular min-h-11 shrink-0 rounded-full px-4 text-xs font-semibold transition-colors outline-none focus-visible:ring-2 focus-visible:ring-rp-muted',
                                selectedYear === y ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-surface text-rp-muted rp-shadow-rest hover:text-rp-ink',
                            )}
                        >
                            {y === 'all' ? 'All Time' : y}
                        </button>
                    ))}
                </div>
            ) : null}

            {/* Journey Cards or Compact Rows */}
            {cardsForTab.length === 0 ? (
                <div className="rounded-rp-card bg-rp-surface p-4 rp-shadow-rest">
                    <RpEmpty
                        title={
                            hasActiveFilter
                                ? 'No journeys match your filters'
                                : tab === 'active'
                                    ? 'No upcoming journeys scheduled'
                                    : 'No finished flights yet'
                        }
                        action={
                            hasActiveFilter && onClearFilters ? (
                                <button type="button" onClick={onClearFilters} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink">
                                    Clear filters
                                </button>
                            ) : (
                                <button type="button" onClick={onAddFlight} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink">
                                    <Plus size={16} aria-hidden /> Add flight
                                </button>
                            )
                        }
                    >
                        {tab === 'active'
                            ? 'Add an upcoming flight or switch to Finished to explore past journeys.'
                            : 'Completed flights appear here grouped cleanly by journey.'}
                    </RpEmpty>
                </div>
            ) : layout === 'compact' ? (
                <CompactPastFlightList
                    records={recordsForCompact}
                    brandfetchApiKey={brandfetchApiKey}
                    carriers={carriers}
                    onOpen={onOpen}
                />
            ) : (
                <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2">
                    {datedGroups.map(group => (
                        <section key={group.dateKey} aria-label={group.heading} className="flex flex-col gap-1.5">
                            <h2 className="rp-tabular px-1 text-sm font-semibold text-rp-ink">{group.heading}</h2>
                            <div className="flex flex-col gap-2.5">
                                {group.cards.map(card => (
                                    <JourneyCard
                                        key={card.id}
                                        card={card}
                                        now={now}
                                        brandfetchApiKey={brandfetchApiKey}
                                        carriers={carriers}
                                        selectedIds={selectedIds}
                                        onOpen={onOpen}
                                        onOpenTrip={onOpenTrip}
                                        onOpenAirport={onOpenAirport}
                                        onUngroup={onUngroup}
                                        onToggleSelect={onToggleSelect}
                                    />
                                ))}
                            </div>
                        </section>
                    ))}
                </div>
            )}
        </div>
    );
};
