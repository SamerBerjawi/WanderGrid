import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import NumberFlow from '@number-flow/react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import type { Carrier, CountryResidenceStatus, SportActivityMapItem, Trip, User } from '../../../types';
import { toggleCountryResidenceStatus } from '../../../types';
import { buildRouteCorridors, getFlagEmoji, getRouteTransportSummary } from '../../../services/routeCorridor';
import { formatDate } from '../../../utils/formatters';
import { formatProperLocationName } from '../../../services/geocoding';
import { WeatherChip } from '../WeatherChip';
import {
    Airplane, AirplaneLanding, ArrowLeft, ArrowRight, Boat, Car, CheckCircle, Clock, ClockCounterClockwise,
    Copy, CornersOut, Heart, Hiking, House, type Icon, Maping, MapPin, Mountains, Path, Suitcase, Ticket, Train, Users, XCircle,
} from '../../ui/hugeicons';
import { RpChip, RpSection, RpSheet } from '../ui';
import { RpSegmented } from './MapSettingsSheet';
import { cn } from '../../../utils/cn';
import { placeMatchesRoute, type LegMode, type LegStatus, type LngLat, type MapModel, type MapPlace, type MapRoute } from './mapModel';
import { placeNameFromKey } from '../../../utils/mapPoints';
import { collectRoutePoints, computeShortestBounds } from '../../../utils/mapBounds';
import { buildAirportIntel, buildCountryIntel, buildRouteIntel } from '../../../utils/mapDetails';
import { activityAnchorCoord } from '../../../utils/mapActivities';
import { openPage } from '../../../utils/appNavigation';
import { mapLink } from '../../../utils/mapLinks';
import { RpCarrierLogo } from '../CarrierLogos';
import type { ScratchCityPin } from '../../../hooks/useExpeditionMapData';

export type MapSelection =
    | { kind: 'route'; route: MapRoute }
    | { kind: 'place'; place: MapPlace }
    | { kind: 'pin'; pin: ScratchCityPin }
    | { kind: 'country'; code: string; name: string }
    | { kind: 'activity'; activity: SportActivityMapItem };

// The Sankey (visx responsive + motion) loads when a place sheet first opens, not with the map.
const PlaceFlowChart = lazy(() => import('./PlaceFlowChart'));

const ROUTE_LIST_LIMIT = 12;

const MODE_ICON: Record<LegMode, Icon> = {
    flight: Airplane, rail: Train, road: Car, sea: Boat,
};
const MODE_LABEL: Record<LegMode, string> = { flight: 'Flight', rail: 'Train', road: 'Road', sea: 'Sea' };
const STATUS_DOT: Record<LegStatus, string> = { past: 'bg-rp-ink', upcoming: 'bg-rp-green', planning: 'bg-rp-mustard' };
const STATUS_LABEL: Record<LegStatus, string> = { past: 'Past', upcoming: 'Upcoming', planning: 'Planning' };

const COUNTRY_STATUSES: { value: CountryResidenceStatus; label: string; icon: Icon }[] = [
    { value: 'visited', label: 'Visited', icon: CheckCircle },
    { value: 'lived_current', label: 'Live here', icon: House },
    { value: 'lived_past', label: 'Lived here', icon: ClockCounterClockwise },
    { value: 'layover', label: 'Layover', icon: AirplaneLanding },
    { value: 'wishlist', label: 'Wishlist', icon: Heart },
];


/** Text that slides and fades when it changes (dates, labels), to match NumberFlow's rolling numbers. */
const SwapText: React.FC<{ text: string }> = ({ text }) => {
    const reduce = useReducedMotion();
    return (
        <span className="relative inline-flex overflow-hidden">
            <AnimatePresence mode="popLayout" initial={false}>
                <motion.span
                    key={text}
                    initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={reduce ? { opacity: 0 } : { opacity: 0, y: -8 }}
                    transition={{ duration: 0.25, ease: [0.23, 1, 0.32, 1] }}
                >
                    {text}
                </motion.span>
            </AnimatePresence>
        </span>
    );
};

const Stat: React.FC<{ label: string; value: React.ReactNode }> = ({ label, value }) => (
    <div className="flex min-w-0 flex-col">
        <span className="text-xs text-rp-muted">{label}</span>
        <span className="rp-tabular truncate text-base font-medium text-rp-ink">{value}</span>
    </div>
);

const SheetActionsBar: React.FC<{
    canGoBack?: boolean;
    onBack?: () => void;
    onFocus?: () => void;
    focusLabel?: string;
    onCopy?: () => void;
}> = ({ canGoBack, onBack, onFocus, focusLabel = 'Focus on map', onCopy }) => {
    if (!canGoBack && !onFocus && !onCopy) return null;
    return (
        <div className="flex flex-wrap items-center gap-2">
            {canGoBack && onBack ? (
                <button
                    type="button"
                    onClick={onBack}
                    aria-label="Back to previous detail"
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-3.5 text-xs font-medium text-rp-ink hover:bg-rp-line outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                >
                    <ArrowLeft size={14} aria-hidden />
                    Back
                </button>
            ) : null}
            {onFocus ? (
                <button
                    type="button"
                    onClick={onFocus}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-3.5 text-xs font-medium text-rp-ink hover:bg-rp-line outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                >
                    <CornersOut size={14} aria-hidden />
                    {focusLabel}
                </button>
            ) : null}
            {onCopy ? (
                <button
                    type="button"
                    onClick={onCopy}
                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-3.5 text-xs font-medium text-rp-ink hover:bg-rp-line outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                >
                    <Copy size={14} aria-hidden />
                    Copy link
                </button>
            ) : null}
        </div>
    );
};

export interface MapDetailSheetProps {
    selection: MapSelection | null;
    routeNotice?: React.ReactNode;
    onClose: () => void;
    onSelect: (s: MapSelection) => void;
    onTripClick?: (tripId: string) => void;
    onOpenAtlas?: () => void;
    onOpenActivities?: () => void;
    trips: Trip[];
    allTrips?: Trip[];
    users?: User[];
    visitedPlaces?: ScratchCityPin[];
    model: MapModel;
    countryStatusMap: Record<string, CountryResidenceStatus[] | CountryResidenceStatus>;
    visitedCountryCodes: string[];
    onUpdateCountryStatus: (code: string, name: string, status: CountryResidenceStatus[] | 'none') => void;
    topOffset: number;
    brandfetchApiKey?: string;
    carriers?: Carrier[];
    canGoBack?: boolean;
    onBack?: () => void;
    onFocusBounds?: (bounds: [LngLat, LngLat]) => void;
    onFocusPoint?: (lng: number, lat: number, zoom?: number) => void;
    onCopyLink?: (url: string) => void;
}

export const MapDetailSheet: React.FC<MapDetailSheetProps> = ({
    selection, routeNotice, onClose, onSelect, onTripClick, onOpenAtlas, onOpenActivities, trips, allTrips, users = [], visitedPlaces = [], model,
    countryStatusMap, visitedCountryCodes, onUpdateCountryStatus, topOffset, brandfetchApiKey, carriers,
    canGoBack, onBack, onFocusBounds, onFocusPoint, onCopyLink,
}) => {
    const corridors = useMemo(() => (selection?.kind === 'route' ? buildRouteCorridors(trips) : null), [selection, trips]);
    // Long route lists show the first few until "+N others" in the Sankey (or the button) opens them.
    const [showAllRoutes, setShowAllRoutes] = useState(false);
    const [routeTab, setRouteTab] = useState<'overview' | 'journeys'>('overview');
    const [routeDir, setRouteDir] = useState<'all' | 'forward' | 'reverse'>('all');
    const listRef = useRef<HTMLDivElement>(null);
    const selectionKey = selection?.kind === 'place'
        ? selection.place.id
        : selection?.kind === 'route'
            ? selection.route.id
            : selection?.kind === 'pin'
                ? selection.pin.id
                : selection?.kind === 'activity'
                    ? selection.activity.id
                    : selection?.kind === 'country'
                        ? selection.code
                        : null;
    useEffect(() => {
        setShowAllRoutes(false);
        setRouteTab('overview');
        setRouteDir('all');
    }, [selectionKey]);

    if (!selection) return <RpSheet open={false} onClose={onClose} title="">{null}</RpSheet>;

    if (selection.kind === 'route') {
        const r = selection.route;
        const corridor = corridors?.get(r.corridorId);
        const summary = corridor ? getRouteTransportSummary(corridor) : null;
        const intel = buildRouteIntel(r);
        const Icon = MODE_ICON[r.mode];
        const title = `${r.originLabel || formatProperLocationName(placeNameFromKey(r.origin))} → ${r.destinationLabel || formatProperLocationName(placeNameFromKey(r.destination))}`;
        const repKm = Math.round(r.representativeDistanceKm ?? r.distanceKm);
        const totalKm = Math.round(r.totalDistanceKm ?? (r.legs.reduce((s, l) => s + (l.distanceKm || 0), 0)));
        const hasBothDirs = intel.forwardLegs.length > 0 && intel.reverseLegs.length > 0;
        const displayedLegs = routeDir === 'forward'
            ? intel.forwardLegs
            : routeDir === 'reverse'
                ? intel.reverseLegs
                : intel.allLegs;
        const routeBox = computeShortestBounds(collectRoutePoints(r));
        const sharePath = mapLink({ route: [r.origin, r.destination], mode: r.mode, routeId: r.id });

        return (
            <RpSheet
                open
                modal={false}
                onClose={onClose}
                topOffset={topOffset}
                title={title}
                subtitle={<span className="inline-flex items-center gap-1.5"><Icon size={14} /> <SwapText text={MODE_LABEL[r.mode]} /> · <NumberFlow value={repKm} /> km · {intel.provenanceLabel}</span>}
            >
                <div className="flex flex-col gap-5">
                    {routeNotice}
                    <SheetActionsBar
                        canGoBack={canGoBack}
                        onBack={onBack}
                        onFocus={routeBox && onFocusBounds ? () => onFocusBounds(routeBox) : undefined}
                        focusLabel="Fit route"
                        onCopy={onCopyLink ? () => onCopyLink(sharePath) : undefined}
                    />

                    <RpSegmented
                        label="Route view"
                        value={routeTab}
                        onChange={v => setRouteTab(v)}
                        options={[
                            { value: 'overview', label: 'Overview' },
                            { value: 'journeys', label: `Journeys (${r.count})` },
                        ]}
                    />

                    {routeTab === 'overview' ? (
                        <>
                            {corridor ? (
                                <div className="flex items-center gap-3 rounded-rp-inset bg-rp-inset/60 px-4 py-3">
                                    <div className="min-w-0 flex-1">
                                        <p className="truncate text-sm font-medium text-rp-ink">{corridor.originFlag} {corridor.originCity || corridor.originName}</p>
                                        <p className="truncate text-xs text-rp-muted">{corridor.originCountry}</p>
                                    </div>
                                    <ArrowRight size={16} className="shrink-0 text-rp-muted" />
                                    <div className="min-w-0 flex-1 text-right">
                                        <p className="truncate text-sm font-medium text-rp-ink">{corridor.destCity || corridor.destName} {corridor.destFlag}</p>
                                        <p className="truncate text-xs text-rp-muted">{corridor.destCountry}</p>
                                    </div>
                                </div>
                            ) : null}
                            <div className="grid grid-cols-3 gap-3 px-1">
                                <Stat label={summary?.activityLabel || 'Journeys'} value={<NumberFlow value={r.count} />} />
                                <Stat label="First" value={<SwapText text={intel.firstDate ? formatDate(intel.firstDate, 'month-year') : '—'} />} />
                                <Stat label="Last" value={<SwapText text={intel.lastDate ? formatDate(intel.lastDate, 'month-year') : '—'} />} />
                            </div>
                            <div className="flex flex-wrap gap-x-4 gap-y-1 rounded-rp-inset bg-rp-inset/40 px-3.5 py-2.5 text-xs text-rp-muted">
                                <span><span className="rp-tabular font-semibold text-rp-ink">{intel.distinctTrips}</span> {intel.distinctTrips === 1 ? 'trip' : 'trips'}</span>
                                <span>Total distance: <span className="rp-tabular font-semibold text-rp-ink">{totalKm.toLocaleString('en-US')} km</span></span>
                                {r.directions && r.directions.reverse > 0 ? (
                                    <span><span className="rp-tabular font-semibold text-rp-ink">{r.directions.forward}</span> outbound · <span className="rp-tabular font-semibold text-rp-ink">{r.directions.reverse}</span> return</span>
                                ) : null}
                            </div>
                            {intel.pathVariantSummaries.length > 0 && (intel.pathVariantSummaries.length > 1 || intel.pathVariantSummaries.some(v => v.hasRecordedTrack)) ? (
                                <RpSection icon={Path} title="Path variants & provenance">
                                    <ul className="flex flex-col divide-y divide-rp-line/60 text-xs">
                                        {intel.pathVariantSummaries.map(v => (
                                            <li key={v.id} className="flex items-center justify-between gap-2 py-2">
                                                <span className="font-medium text-rp-ink">
                                                    {v.label}
                                                    {v.hasRecordedTrack ? ` (${v.trackPointCount} pts)` : ''}
                                                </span>
                                                <span className="rp-tabular text-rp-muted">{v.count}× · {v.distanceKm.toLocaleString('en-US')} km</span>
                                            </li>
                                        ))}
                                    </ul>
                                </RpSection>
                            ) : null}
                            {intel.operators.length ? (
                                <RpSection icon={Icon} title={summary?.providerLabel || 'Operators'}>
                                    <div className="flex flex-wrap gap-2 py-2">
                                        {intel.operators.map(o => (
                                            <span key={o.name} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-surface py-1 pr-4 pl-1 text-sm text-rp-ink">
                                                <RpCarrierLogo provider={o.name} brandfetchApiKey={brandfetchApiKey} carriers={carriers} fallback={Icon} size="sm" className="rounded-full" />
                                                <span>{o.name}</span>
                                                {o.count > 1 ? <span className="rp-tabular text-xs text-rp-muted">{o.count}×</span> : null}
                                            </span>
                                        ))}
                                    </div>
                                </RpSection>
                            ) : null}
                        </>
                    ) : (
                        <>
                            {hasBothDirs ? (
                                <RpSegmented
                                    label="Direction filter"
                                    value={routeDir}
                                    onChange={v => setRouteDir(v)}
                                    options={[
                                        { value: 'all', label: `All (${intel.allLegs.length})` },
                                        { value: 'forward', label: `Outbound (${intel.forwardLegs.length})` },
                                        { value: 'reverse', label: `Return (${intel.reverseLegs.length})` },
                                    ]}
                                />
                            ) : null}
                            <RpSection icon={Ticket} title="Journeys">
                                <ul className="flex flex-col divide-y divide-rp-line">
                                    {displayedLegs.map(l => (
                                        <li key={l.key}>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (l.mode === 'flight' && l.sourceEntity === 'flight' && l.legId) {
                                                        openPage(`/flights?flight=${encodeURIComponent(l.legId)}`);
                                                    } else {
                                                        onTripClick?.(l.tripId);
                                                    }
                                                }}
                                                className="flex min-h-14 w-full items-center gap-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                                            >
                                                <span className="relative">
                                                    <RpCarrierLogo provider={l.provider} identifier={l.identifier} brandfetchApiKey={brandfetchApiKey} carriers={carriers} fallback={Icon} />
                                                    <span className={cn('absolute -right-0.5 -bottom-0.5 size-2.5 rounded-full ring-2 ring-rp-inset', STATUS_DOT[l.status])} aria-label={STATUS_LABEL[l.status]} />
                                                </span>
                                                <span className="min-w-0 flex-1">
                                                    <span className="block truncate text-sm font-medium text-rp-ink">{l.tripName.replace(/^Independent: /, '')}</span>
                                                    <span className="block truncate text-xs text-rp-muted">
                                                        {[
                                                            `${l.originLabel} → ${l.destinationLabel}`,
                                                            l.date ? formatDate(l.date, 'medium') : null,
                                                            [l.provider, l.identifier].filter(Boolean).join(' '),
                                                        ].filter(Boolean).join(' · ')}
                                                    </span>
                                                </span>
                                                <ArrowRight size={16} className="shrink-0 text-rp-muted" />
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            </RpSection>
                        </>
                    )}
                </div>
            </RpSheet>
        );
    }

    if (selection.kind === 'place') {
        const p = selection.place;
        const intel = buildAirportIntel(p, model);
        const routes = intel.topCorridors;
        const listed = showAllRoutes ? routes : routes.slice(0, ROUTE_LIST_LIMIT);
        const memberSet = new Set(p.memberIds?.length ? p.memberIds : [p.id]);
        const revealRoutes = () => {
            setShowAllRoutes(true);
            requestAnimationFrame(() => listRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }));
        };
        return (
            <RpSheet open modal={false} onClose={onClose} topOffset={topOffset} title={p.label} subtitle={<span>{p.isCluster ? `Airport group (${p.members?.length ?? 1})` : p.kind === 'airport' ? 'Airport' : 'Place'} · <NumberFlow value={p.count} /> {p.count === 1 ? 'visit' : 'visits'}</span>}>
                <div className="flex flex-col gap-4">
                    <SheetActionsBar
                        canGoBack={canGoBack}
                        onBack={onBack}
                        onFocus={onFocusPoint ? () => onFocusPoint(p.coords[0], p.coords[1], p.kind === 'airport' ? 8 : 9) : undefined}
                    />
                    {p.kind === 'airport' ? (
                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                onClick={() => openPage(`/flights?view=logbook&airport=${encodeURIComponent(p.id)}`)}
                                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-3.5 text-xs font-medium text-rp-ink hover:bg-rp-line outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                <Airplane size={14} aria-hidden />
                                Open in Flights
                            </button>
                        </div>
                    ) : null}
                    <div className="px-1"><WeatherChip lat={p.coords[1]} lng={p.coords[0]} /></div>
                    {intel.airportRef ? (
                        <div className="flex flex-wrap gap-2 px-1 text-xs text-rp-muted">
                            {intel.airportRef.icao ? <span className="rounded-full bg-rp-inset px-2.5 py-1 font-medium text-rp-ink">ICAO {intel.airportRef.icao}</span> : null}
                            {intel.airportRef.city || intel.airportRef.country ? (
                                <span className="rounded-full bg-rp-inset px-2.5 py-1">{[intel.airportRef.city, intel.airportRef.country].filter(Boolean).join(', ')}</span>
                            ) : null}
                            {intel.airportRef.tz ? <span className="rounded-full bg-rp-inset px-2.5 py-1">{intel.airportRef.tz}</span> : null}
                        </div>
                    ) : null}
                    <div className="grid grid-cols-3 gap-3 px-1">
                        <Stat label="Departures" value={<NumberFlow value={intel.departures} />} />
                        <Stat label="Arrivals" value={<NumberFlow value={intel.arrivals} />} />
                        <Stat label="Corridors" value={<NumberFlow value={routes.length} />} />
                    </div>
                    {intel.firstDate || intel.lastDate ? (
                        <div className="flex items-center justify-between rounded-rp-inset bg-rp-inset/40 px-3.5 py-2 text-xs text-rp-muted">
                            <span>First: <strong className="font-medium text-rp-ink">{intel.firstDate ? formatDate(intel.firstDate, 'month-year') : '—'}</strong></span>
                            <span>Last: <strong className="font-medium text-rp-ink">{intel.lastDate ? formatDate(intel.lastDate, 'month-year') : '—'}</strong></span>
                        </div>
                    ) : null}
                    {p.isCluster && p.members && p.members.length > 1 ? (
                        <RpSection icon={Airplane} title="Airports in group">
                            <div className="flex flex-wrap gap-2 py-2">
                                {p.members.map(member => (
                                    <button
                                        key={member.id}
                                        type="button"
                                        onClick={() => onSelect({ kind: 'place', place: member })}
                                        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-surface px-3.5 text-xs font-medium text-rp-ink outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                    >
                                        <span>{member.id}</span>
                                        <span className="rp-tabular text-rp-muted">{member.count}×</span>
                                    </button>
                                ))}
                            </div>
                        </RpSection>
                    ) : null}
                    {intel.carriers.length ? (
                        <RpSection icon={Airplane} title="Carriers & operators">
                            <div className="flex flex-wrap gap-2 py-2">
                                {intel.carriers.slice(0, 8).map(c => (
                                    <span key={c.name} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-surface px-3.5 text-xs font-medium text-rp-ink">
                                        <RpCarrierLogo provider={c.name} brandfetchApiKey={brandfetchApiKey} carriers={carriers} fallback={Airplane} iconClassName="text-rp-rust" size="sm" className="size-6 rounded-md" />
                                        <span>{c.name}</span>
                                        <span className="rp-tabular text-rp-muted">{c.count}×</span>
                                    </span>
                                ))}
                            </div>
                        </RpSection>
                    ) : null}
                    {routes.length ? (
                        <RpSection icon={Path} title="Flow">
                            <Suspense fallback={<div className="h-[350px]" aria-hidden />}>
                                <PlaceFlowChart placeId={p.id} memberIds={p.memberIds} routes={model.routes} onOpenRoute={route => onSelect({ kind: 'route', route })} onShowOthers={revealRoutes} />
                            </Suspense>
                        </RpSection>
                    ) : null}
                    <RpSection icon={Path} title="Routes">
                        <div ref={listRef} />
                        <ul className="flex flex-col divide-y divide-rp-line">
                            {listed.map(r => {
                                const other = memberSet.has(r.origin) ? (r.destinationLabel || formatProperLocationName(placeNameFromKey(r.destination))) : (r.originLabel || formatProperLocationName(placeNameFromKey(r.origin)));
                                const Icon = MODE_ICON[r.mode];
                                return (
                                    <li key={r.id}>
                                        <button type="button" onClick={() => onSelect({ kind: 'route', route: r })} className="flex min-h-12 w-full items-center gap-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-rp-muted">
                                            <Icon size={16} className="shrink-0 text-rp-muted" />
                                            <span className="min-w-0 flex-1 truncate text-sm font-medium text-rp-ink">{other}</span>
                                            <span className="rp-tabular text-xs text-rp-muted">{r.count}×</span>
                                        </button>
                                    </li>
                                );
                            })}
                        </ul>
                        {routes.length > listed.length ? (
                            <button type="button" onClick={() => setShowAllRoutes(true)} className="mt-1 inline-flex min-h-11 items-center rounded-full px-3 text-sm font-medium text-rp-ink underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-rp-muted">
                                Show all {routes.length} routes
                            </button>
                        ) : null}
                    </RpSection>
                </div>
            </RpSheet>
        );
    }

    if (selection.kind === 'pin') {
        const pin = selection.pin;
        const flag = pin.countryCode ? getFlagEmoji(pin.countryCode) : '';
        const statusLabels = pin.statuses.length
            ? COUNTRY_STATUSES.filter(s => pin.statuses.includes(s.value)).map(s => s.label)
            : [];
        const linkedTrips = pin.tripIds
            .map(id => trips.find(t => t.id === id))
            .filter((t): t is Trip => Boolean(t));
        const subtitleParts = [
            pin.countryCode || null,
            ...statusLabels,
            pin.source === 'atlas' ? 'Atlas city' : pin.source === 'both' ? 'Atlas & trips' : 'Trip stop',
        ].filter(Boolean);

        return (
            <RpSheet
                open
                modal={false}
                onClose={onClose}
                topOffset={topOffset}
                title={flag ? `${flag} ${pin.name}` : pin.name}
                subtitle={subtitleParts.join(' · ')}
            >
                <div className="flex flex-col gap-5">
                    <SheetActionsBar
                        canGoBack={canGoBack}
                        onBack={onBack}
                        onFocus={onFocusPoint ? () => onFocusPoint(pin.lng, pin.lat, 8) : undefined}
                    />
                    <div className="px-1"><WeatherChip lat={pin.lat} lng={pin.lng} /></div>
                    {statusLabels.length ? (
                        <RpSection icon={MapPin} title="Atlas status">
                            <div className="flex flex-wrap gap-2 py-2">
                                {COUNTRY_STATUSES.filter(s => pin.statuses.includes(s.value)).map(s => (
                                    <span key={s.value} className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-rp-ink px-3.5 py-1 text-xs font-medium text-rp-on-ink">
                                        <s.icon size={15} aria-hidden />
                                        {s.label}
                                    </span>
                                ))}
                            </div>
                        </RpSection>
                    ) : null}
                    {linkedTrips.length ? (
                        <RpSection icon={Suitcase} title="Trips">
                            <ul className="flex flex-col divide-y divide-rp-line">
                                {linkedTrips.map(t => (
                                    <li key={t.id}>
                                        <button
                                            type="button"
                                            onClick={() => onTripClick?.(t.id)}
                                            className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                                        >
                                            <span className="min-w-0 flex-1">
                                                <span className="block truncate text-sm font-medium text-rp-ink">{t.name.replace(/^Independent: /, '')}</span>
                                                {t.startDate ? (
                                                    <span className="block truncate text-xs text-rp-muted">{formatDate(t.startDate, 'medium')}</span>
                                                ) : null}
                                            </span>
                                            <ArrowRight size={16} className="shrink-0 text-rp-muted" />
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        </RpSection>
                    ) : null}
                    {pin.coLocated?.length ? (
                        <RpSection icon={MapPin} title="Also at this location">
                            <ul className="flex flex-col gap-1.5 py-2 text-sm text-rp-ink">
                                {pin.coLocated.map(c => (
                                    <li key={c.id} className="flex items-center justify-between gap-2">
                                        <span className="truncate">{c.name}</span>
                                        <span className="text-xs text-rp-muted">{c.source === 'atlas' ? 'Atlas' : 'Trip'}</span>
                                    </li>
                                ))}
                            </ul>
                        </RpSection>
                    ) : null}
                    {onOpenAtlas ? (
                        <button
                            type="button"
                            onClick={onOpenAtlas}
                            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none hover:bg-rp-ink/90 focus-visible:ring-2 focus-visible:ring-rp-muted"
                        >
                            <Maping size={16} aria-hidden />
                            Open in Atlas
                        </button>
                    ) : null}
                </div>
            </RpSheet>
        );
    }

    if (selection.kind === 'activity') {
        const a = selection.activity;
        const distKm = typeof a.distanceM === 'number' && a.distanceM > 0 ? `${(a.distanceM / 1000).toFixed(1)} km` : '—';
        const sec = a.movingTimeS ?? a.elapsedTimeS ?? 0;
        const hrs = Math.floor(sec / 3600);
        const mins = Math.round((sec % 3600) / 60);
        const durLabel = sec > 0 ? (hrs > 0 ? `${hrs}h ${mins}m` : `${mins}m`) : '—';
        const elevLabel = typeof a.elevationGainM === 'number' && a.elevationGainM > 0 ? `${Math.round(a.elevationGainM)} m` : '—';
        const dateStr = a.startTime ? formatDate(a.startTime.slice(0, 10), 'medium') : 'Date not recorded';
        const bboxBounds: [LngLat, LngLat] | null = a.bbox && a.bbox.length === 4
            ? [[a.bbox[0], a.bbox[1]], [a.bbox[2], a.bbox[3]]]
            : null;
        const anchor = activityAnchorCoord(a);

        return (
            <RpSheet
                open
                modal={false}
                onClose={onClose}
                topOffset={topOffset}
                title={a.name?.trim() || a.sport}
                subtitle={`${a.sport} · ${dateStr}`}
            >
                <div className="flex flex-col gap-5">
                    <SheetActionsBar
                        canGoBack={canGoBack}
                        onBack={onBack}
                        onFocus={
                            bboxBounds && onFocusBounds
                                ? () => onFocusBounds(bboxBounds)
                                : anchor && onFocusPoint
                                    ? () => onFocusPoint(anchor[0], anchor[1], 12)
                                    : undefined
                        }
                        focusLabel="Focus activity"
                    />
                    <div className="grid grid-cols-3 gap-3 px-1">
                        <Stat label="Distance" value={distKm} />
                        <Stat label="Duration" value={durLabel} />
                        <Stat label="Elevation" value={elevLabel} />
                    </div>
                    <RpSection icon={Hiking} title="Recorded Move">
                        <div className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs text-rp-muted">
                            <span className="inline-flex items-center gap-1"><Clock size={14} aria-hidden /> {dateStr}</span>
                            <span className="inline-flex items-center gap-1"><Mountains size={14} aria-hidden /> {a.hasTrack ? 'Recorded track' : 'Summary record'}</span>
                        </div>
                    </RpSection>
                    {onOpenActivities ? (
                        <button
                            type="button"
                            onClick={onOpenActivities}
                            className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none hover:bg-rp-ink/90 focus-visible:ring-2 focus-visible:ring-rp-muted"
                        >
                            <Hiking size={16} aria-hidden />
                            Open in Moves
                        </button>
                    ) : null}
                </div>
            </RpSheet>
        );
    }

    // Country intelligence + status editing (scratch map / search)
    const { code, name } = selection;
    const raw = countryStatusMap[code] ?? countryStatusMap[name.toUpperCase()];
    const stored: CountryResidenceStatus[] = !raw ? [] : Array.isArray(raw) ? raw : [raw];
    const current = stored.length ? stored : visitedCountryCodes.includes(code) ? ['visited' as CountryResidenceStatus] : [];
    const countryIntel = buildCountryIntel(code, name, allTrips ?? trips, visitedPlaces, users);
    const renderTripList = (label: string, items: typeof countryIntel.pastTrips) =>
        items.length ? (
            <RpSection icon={Suitcase} title={label}>
                <ul className="flex flex-col divide-y divide-rp-line">
                    {items.map(({ trip: t, transitOnly, firstDate }) => (
                        <li key={t.id}>
                            <button
                                type="button"
                                onClick={() => onTripClick?.(t.id)}
                                className="flex min-h-12 w-full items-center justify-between gap-3 py-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-medium text-rp-ink">{t.name.replace(/^Independent: /, '')}</span>
                                    <span className="block truncate text-xs text-rp-muted">
                                        {[firstDate ? formatDate(firstDate, 'medium') : null, transitOnly ? 'Transit only' : null].filter(Boolean).join(' · ') || 'Dates not recorded'}
                                    </span>
                                </span>
                                <ArrowRight size={16} className="shrink-0 text-rp-muted" />
                            </button>
                        </li>
                    ))}
                </ul>
            </RpSection>
        ) : null;

    return (
        <RpSheet open modal={false} onClose={onClose} topOffset={topOffset} title={`${getFlagEmoji(code)} ${name}`} subtitle={current.length ? COUNTRY_STATUSES.filter(s => current.includes(s.value)).map(s => s.label).join(' · ') : 'Not visited'}>
            <div className="flex flex-col gap-5">
                <SheetActionsBar canGoBack={canGoBack} onBack={onBack} />
                <div className="grid grid-cols-3 gap-3 px-1">
                    <Stat label="Trips" value={<NumberFlow value={countryIntel.confirmedTripCount} />} />
                    <Stat label="Days" value={countryIntel.travelDays !== null ? <NumberFlow value={countryIntel.travelDays} /> : '—'} />
                    <Stat label="First visit" value={countryIntel.firstVisitDate ? formatDate(countryIntel.firstVisitDate, 'month-year') : '—'} />
                </div>
                {countryIntel.lastVisitDate || countryIntel.transitOnlyTripCount > 0 ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-rp-inset bg-rp-inset/40 px-3.5 py-2 text-xs text-rp-muted">
                        {countryIntel.lastVisitDate ? (
                            <span>Last supported: <strong className="font-medium text-rp-ink">{formatDate(countryIntel.lastVisitDate, 'month-year')}</strong></span>
                        ) : <span />}
                        {countryIntel.transitOnlyTripCount > 0 ? (
                            <span>{countryIntel.transitOnlyTripCount} transit-only</span>
                        ) : null}
                    </div>
                ) : null}
                <RpSection icon={CheckCircle} title="Status">
                    <div className="flex flex-wrap gap-2 py-2">
                        {COUNTRY_STATUSES.map(s => (
                            <RpChip
                                key={s.value}
                                selected={current.includes(s.value)}
                                onClick={() => {
                                    const next = toggleCountryResidenceStatus(current, s.value);
                                    onUpdateCountryStatus(code, name, next.length ? next : 'none');
                                }}
                            >
                                <s.icon size={16} aria-hidden />
                                {s.label}
                            </RpChip>
                        ))}
                        <RpChip selected={false} onClick={() => onUpdateCountryStatus(code, name, 'none')}>
                            <XCircle size={16} aria-hidden />
                            Clear
                        </RpChip>
                    </div>
                </RpSection>
                {countryIntel.cities.length ? (
                    <RpSection icon={MapPin} title="Cities & stops">
                        <div className="flex flex-wrap gap-2 py-2">
                            {countryIntel.cities.map(pin => (
                                <button
                                    key={pin.id}
                                    type="button"
                                    onClick={() => onSelect({ kind: 'pin', pin })}
                                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-surface px-3.5 text-xs font-medium text-rp-ink hover:bg-rp-inset outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    <span>{pin.name}</span>
                                    {pin.tripIds.length > 0 ? <span className="rp-tabular text-rp-muted">{pin.tripIds.length}×</span> : null}
                                </button>
                            ))}
                        </div>
                    </RpSection>
                ) : null}
                {countryIntel.travelers.length ? (
                    <RpSection icon={Users} title="Travelers">
                        <div className="flex flex-wrap gap-2 py-2">
                            {countryIntel.travelers.map(t => (
                                <span key={t.id} className="inline-flex min-h-9 items-center rounded-full bg-rp-surface px-3 text-xs font-medium text-rp-ink">
                                    {t.name}
                                </span>
                            ))}
                        </div>
                    </RpSection>
                ) : null}
                {renderTripList('Past trips', countryIntel.pastTrips)}
                {renderTripList('Upcoming trips', countryIntel.upcomingTrips)}
                {renderTripList('Planning', countryIntel.planningTrips)}
                {onOpenAtlas ? (
                    <button
                        type="button"
                        onClick={onOpenAtlas}
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none hover:bg-rp-ink/90 focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <Maping size={16} aria-hidden />
                        Open in Atlas
                    </button>
                ) : null}
            </div>
        </RpSheet>
    );
};
