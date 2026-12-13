import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useOverlayA11y, useSheetFlag } from '../../../hooks/useOverlayA11y';
import type { Carrier, FlightFieldProvenance, Transport, Trip, User } from '../../../types';
import { cardsForFlight } from '../../../utils/loyalty';
import SmoothDrawer from '../../kokonutui/smooth-drawer';
import HoldButton from '../../kokonutui/hold-button';
import {
    Airplane, ArrowUpRight, Broadcast, Clock, Cloud, Copy, Eye, EyeSlash, Funnel,
    Lock, LockOpen, MapTrifold, PencilSimple, Plus, Seat, Star, Suitcase, Tag, Trash, Warning, X,
} from '../../ui/hugeicons';
import { RpCarrierLogo } from '../CarrierLogos';
import { modeLook } from '../trips/transportModes';
import { RpChip, RpSection, RpSheet, useIsMobile } from '../ui';
import { SearchablePicker } from './SearchablePicker';
import { BoardingPass } from './BoardingPass';
import { JetLagCard, TimeZoneChips } from './JetLag';
import { DelayChip, StatusPill } from './JourneyParts';
import { TrackPanel } from './TrackPanel';
import { ShareMenu } from './ShareMenu';
import { SeatMap } from './SeatMap';
import { FlightPrepPanel } from './FlightPrepPanel';
import { FlightDetailMap } from './FlightDetailMap';
import { TrackExplorer } from './TrackExplorer';
import { AirportSignageChip, StatusTimeReadout } from './AviationPrimitives';
import { formatDate } from '../../../utils/formatters';
import {
    carrierLabel, formatMinutes, isIndependent, journeyStatus, placeCode, placeName,
    type JourneyRecord,
} from '../../../utils/journeysModel';
import { safeFlightSummaryText } from '../../../utils/flightFilters';
import {
    classifyRoutePresentation, readFlightTrack,
    type FlightTrackPoint, type TrackChartPoint,
} from '../../../utils/flightTrack';
import {
    buildAirlineCardInfo, buildDetailedTimetable, buildInboundRotationState,
    buildRoutePersonalHistory, isHistoricalWeatherInapplicable,
} from '../../../utils/flightDetailModel';
import {
    getFlightActualArrivalUtcMs,
    getFlightActualDepartureUtcMs,
    getFlightArrivalUtcMs,
    getFlightDepartureUtcMs,
} from '../../../utils/flightTime';
import { buildLegVisualTiming } from '../../../utils/myFlightsModel';
import { toast } from '../../../services/toast';
import { cn } from '../../../utils/cn';

/**
 * Flight & journey detail workspace (`UX-05`, `UX-06`, Flights 2.1 `FUI-013`–`FUI-022`):
 * - Flights render inside a map-first desktop split modal / mobile 3-snap draggable bottom sheet.
 * - Non-flight transport modes keep the existing `RpSheet` / `SmoothDrawer` path (`RoadTripsNew.tsx`).
 * - Syncs discrete recorded telemetry & route classifications between `FlightDetailMap` and `TrackExplorer`.
 */

const GHOST = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted';

type DetailTab = 'overview' | 'track' | 'live' | 'aircraft' | 'prep' | 'personal';
type SheetSnap = 'peek' | 'medium' | 'full';

const SNAP_HEIGHT: Record<SheetSnap, string> = {
    peek: 'h-[26dvh]',
    medium: 'h-[58dvh]',
    full: 'h-[92dvh]',
};

const useLast = <T,>(value: T | null): T | null => {
    const ref = useRef<T | null>(value);
    if (value) ref.current = value;
    return value ?? ref.current;
};

const RatingRow: React.FC<{ label: string; value?: number; onChange: (v: number) => void }> = ({ label, value = 0, onChange }) => (
    <div className="flex min-h-11 items-center justify-between gap-2">
        <span className="text-sm text-rp-ink">{label}</span>
        <div role="group" aria-label={label} className="flex items-center gap-1">
            {[1, 2, 3, 4, 5].map(n => (
                <button
                    key={n}
                    type="button"
                    aria-label={`${label}: ${n} of 5`}
                    aria-pressed={value === n}
                    onClick={() => onChange(value === n ? 0 : n)}
                    className={cn(
                        'inline-flex size-9 items-center justify-center rounded-full outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted',
                        n <= value ? 'text-rp-ochre' : 'text-rp-muted/50'
                    )}
                >
                    <Star size={16} weight={n <= value ? 'fill' : 'regular'} />
                </button>
            ))}
        </div>
    </div>
);

interface MetarObservation {
    ok: boolean;
    code: string;
    icao: string;
    observedAtUtc: string;
    tempC: number | null;
    windDirDeg: number | null;
    windSpeedKt: number | null;
    flightCategory: string | null;
    wxString?: string;
    rawMetar?: string;
    attribution?: string;
    disclaimer?: string;
}

const AirportWeatherCard: React.FC<{ codes: string[] }> = ({ codes }) => {
    const [loading, setLoading] = useState(false);
    const [obs, setObs] = useState<MetarObservation[]>([]);
    const key = codes.join(',');

    useEffect(() => {
        setObs([]);
    }, [key]);

    const load = async () => {
        setLoading(true);
        const headers: Record<string, string> = {};
        try { const tok = localStorage.getItem('wandergrid_session_token'); if (tok) headers.Authorization = `Bearer ${tok}`; } catch { /* ignore */ }
        const fetched = await Promise.all(
            codes.slice(0, 2).map(async code => {
                try {
                    const res = await fetch(`/api/aviation/weather/${encodeURIComponent(code)}`, { headers });
                    if (!res.ok) return null;
                    const body = await res.json() as MetarObservation;
                    return body?.ok ? body : null;
                } catch {
                    return null;
                }
            })
        );
        setObs(fetched.filter((x): x is MetarObservation => x !== null));
        setLoading(false);
    };

    return (
        <RpSection
            title="Airport surface weather"
            icon={Cloud}
            action={
                <button
                    type="button"
                    disabled={loading}
                    onClick={() => void load()}
                    className="inline-flex min-h-8 items-center rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink hover:bg-rp-line disabled:opacity-50"
                >
                    {loading ? 'Loading…' : obs.length > 0 ? 'Refresh METAR' : 'Check METAR'}
                </button>
            }
        >
            {obs.length > 0 ? (
                <div className="flex flex-col gap-2 py-1">
                    {obs.map(w => (
                        <div key={w.icao} className="rounded-rp-inset bg-rp-inset/60 px-3 py-2 text-xs">
                            <div className="flex items-center justify-between gap-2">
                                <span className="rp-tabular font-semibold text-rp-ink">{w.code} ({w.icao})</span>
                                <span className="rp-tabular text-rp-muted">
                                    {w.tempC != null ? `${Math.round(w.tempC)}°C` : '—'}
                                    {w.windSpeedKt != null ? ` · ${w.windDirDeg != null ? `${w.windDirDeg}° ` : ''}${w.windSpeedKt} kt` : ''}
                                    {w.flightCategory ? ` · ${w.flightCategory}` : ''}
                                </span>
                            </div>
                            <p className="rp-tabular mt-0.5 text-2xs text-rp-muted">
                                Observed {w.observedAtUtc.replace('T', ' ').slice(0, 16)} UTC{w.wxString ? ` · ${w.wxString}` : ''}
                            </p>
                        </div>
                    ))}
                    <p className="text-2xs text-rp-muted">{obs[0].attribution || 'NOAA/NWS'} · {obs[0].disclaimer || 'Informational surface observation only.'}</p>
                </div>
            ) : (
                <p className="py-1 text-xs text-rp-muted">Fetch official NOAA/NWS METAR observations for {codes.join(' and ')} on demand.</p>
            )}
        </RpSection>
    );
};

export const JourneySheet: React.FC<{
    record: JourneyRecord | null;
    trips: Trip[];
    noun: string;
    allFlights?: Transport[];
    onClose: () => void;
    onEdit: (record: JourneyRecord) => void;
    onDelete: (record: JourneyRecord) => Promise<void> | void;
    onAssign: (record: JourneyRecord, tripId: string) => void;
    onCreateTrip?: (record: JourneyRecord) => void;
    onOpenTrip?: (tripId: string) => void;
    onShowOnMap?: (record: JourneyRecord) => void;
    onSaveDetails?: (record: JourneyRecord, patch: Partial<Transport>) => Promise<void>;
    onFilterAirline?: (carrierKey: string) => void;
    onFilterRoute?: (origin: string, destination: string) => void;
    onOpenDisruption?: (record: JourneyRecord) => void;
    brandfetchApiKey?: string;
    carriers?: Carrier[];
    /** Members whose loyalty numbers can show on the pass. */
    members?: User[];
}> = ({
    record, trips, noun, allFlights, onClose, onEdit, onDelete, onAssign, onCreateTrip, onOpenTrip, onShowOnMap,
    onSaveDetails, onFilterAirline, onFilterRoute, onOpenDisruption, brandfetchApiKey, carriers, members,
}) => {
    const mobile = useIsMobile();
    const shown = useLast(record);
    const [confirming, setConfirming] = useState(false);
    const [tab, setTab] = useState<DetailTab>('overview');
    const [showUtc, setShowUtc] = useState(false);
    const [revealPnr, setRevealPnr] = useState(false);
    const [revealLoyalty, setRevealLoyalty] = useState(false);
    const [snap, setSnap] = useState<SheetSnap>('medium');
    const [activeTrackIndex, setActiveTrackIndex] = useState<number | null>(null);
    const [activePoint, setActivePoint] = useState<TrackChartPoint | null>(null);
    const [tagDraft, setTagDraft] = useState('');
    const [diaryDraft, setDiaryDraft] = useState('');
    const [attachName, setAttachName] = useState('');
    const [attachUrl, setAttachUrl] = useState('');
    const dragStartY = useRef<number | null>(null);

    useEffect(() => {
        setConfirming(false);
        setTab('overview');
        setRevealPnr(false);
        setRevealLoyalty(false);
        setSnap('medium');
        setActiveTrackIndex(null);
        setActivePoint(null);
        setTagDraft('');
        setDiaryDraft(record?.flight.diaryNote || '');
        setAttachName('');
        setAttachUrl('');
    }, [record?.flight.id]);

    const dialogRef = useRef<HTMLDivElement>(null);
    const flightOpen = record?.flight.mode === 'Flight';
    useOverlayA11y(flightOpen, dialogRef, onClose);
    useSheetFlag(flightOpen && mobile);

    const t = shown?.flight;
    const trackSegments = useMemo<FlightTrackPoint[][]>(() => {
        if (!t || t.mode !== 'Flight') return [];
        return readFlightTrack(t);
    }, [t]);

    const presentation = useMemo(
        () => (t ? classifyRoutePresentation(t) : { kind: 'estimated' as const, label: 'Estimated Great-Circle', badgeTone: 'slate' as const, coverageRatio: null, gapCount: 0, pointCount: 0 }),
        [t]
    );

    const timetable = useMemo(() => (t && t.mode === 'Flight' ? buildDetailedTimetable(t) : null), [t]);
    const flightCorpus = useMemo(() => (allFlights && allFlights.length > 0 ? allFlights : t ? [t] : []), [allFlights, t]);
    const inboundRotation = useMemo(
        () => (t && t.mode === 'Flight' ? buildInboundRotationState(t, flightCorpus) : null),
        [t, flightCorpus]
    );
    const routeHistory = useMemo(
        () => (t && t.mode === 'Flight' ? buildRoutePersonalHistory(t, flightCorpus) : null),
        [t, flightCorpus]
    );
    const airlineInfo = useMemo(
        () => (shown && t?.mode === 'Flight' ? buildAirlineCardInfo(shown, members || []) : null),
        [shown, t?.mode, members]
    );
    const weatherInapplicable = useMemo(() => (t ? isHistoricalWeatherInapplicable(t) : true), [t]);
    const legVisual = useMemo(() => (shown && t?.mode === 'Flight' ? buildLegVisualTiming(shown) : null), [shown, t?.mode]);

    if (!shown || !record || !t) return null;

    const isFlight = t.mode === 'Flight';
    const independent = isIndependent(shown.trip.id);
    const status = journeyStatus(t);
    const title = `${placeCode(t.origin, t.mode)} → ${placeCode(t.destination, t.mode)}`;
    const subtitle = [carrierLabel(t), t.identifier].filter(Boolean).join(' ') + ` · ${t.departureDate ? formatDate(t.departureDate, 'short-with-year') : 'Undated'}`;
    const tripOptions = trips.map(tr => ({ id: tr.id, label: tr.name, icon: Suitcase }));

    const savePatch = (patch: Partial<Transport>) => {
        if (onSaveDetails) void onSaveDetails(shown, patch);
    };

    const toggleLock = (field: string) => {
        const cur: Record<string, FlightFieldProvenance> = { ...(t.fieldProvenance || {}) };
        const prev = cur[field] || { source: 'Manual', confidence: 'user_confirmed' as const };
        cur[field] = { ...prev, locked: !prev.locked };
        savePatch({ fieldProvenance: cur });
    };

    const addTag = () => {
        const clean = tagDraft.trim();
        if (!clean) return;
        const next = Array.from(new Set([...(t.tags || []), clean]));
        savePatch({ tags: next });
        setTagDraft('');
    };

    const removeTag = (tg: string) => {
        savePatch({ tags: (t.tags || []).filter(x => x !== tg) });
    };

    const addAttachment = () => {
        const name = attachName.trim();
        if (!name) return;
        const entry = {
            id: Math.random().toString(36).slice(2, 10),
            name,
            url: attachUrl.trim() || undefined,
            addedAt: new Date().toISOString(),
        };
        savePatch({ attachments: [...(t.attachments || []), entry] });
        setAttachName('');
        setAttachUrl('');
    };

    const copySafeSummary = async () => {
        const text = safeFlightSummaryText(t);
        try {
            await navigator.clipboard.writeText(text);
            toast.success('Safe summary copied (no PNR/loyalty details)');
        } catch {
            toast.info(text);
        }
    };

    const actions = (
        <>
            <button type="button" onClick={() => setConfirming(true)} className={cn(GHOST, 'text-rp-rust hover:bg-rp-rust/10')}>
                <Trash size={16} aria-hidden /> Delete
            </button>
            <span className="flex flex-wrap items-center justify-end gap-2">
                <ShareMenu records={[shown]} name={`${t.origin}-${t.destination}`.toLowerCase()} />
                {onShowOnMap ? (
                    <button type="button" onClick={() => onShowOnMap(shown)} className={cn(GHOST, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>
                        <MapTrifold size={16} aria-hidden /> Map
                    </button>
                ) : null}
                <button type="button" onClick={() => onEdit(shown)} className={cn(GHOST, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}>
                    <PencilSimple size={16} aria-hidden /> Edit
                </button>
            </span>
        </>
    );

    const lockedFields = [
        ['departureTime', 'Scheduled departure', t.departureTime],
        ['arrivalTime', 'Scheduled arrival', t.arrivalTime],
        ['actualDepartureTime', 'Actual departure', t.actualDepartureTime],
        ['actualArrivalTime', 'Actual arrival', t.actualArrivalTime],
        ['vehicleModel', 'Aircraft', t.vehicleModel],
        ['tailNumber', 'Registration', t.tailNumber],
    ].filter(([, , val]) => Boolean(val)) as Array<[string, string, string]>;

    const utcHm = (ms: number | null) => (ms != null && Number.isFinite(ms) ? `${new Date(ms).toISOString().slice(11, 16)}Z` : undefined);
    const depHeroPrimary = showUtc
        ? (utcHm(getFlightActualDepartureUtcMs(t) ?? getFlightDepartureUtcMs(t)) || legVisual?.depPrimary)
        : legVisual?.depPrimary;
    const depHeroSched = showUtc
        ? (utcHm(getFlightDepartureUtcMs(t)) || legVisual?.depScheduled)
        : legVisual?.depScheduled;
    const arrHeroPrimary = showUtc
        ? (utcHm(getFlightActualArrivalUtcMs(t) ?? getFlightArrivalUtcMs(t)) || legVisual?.arrPrimary)
        : legVisual?.arrPrimary;
    const arrHeroSched = showUtc
        ? (utcHm(getFlightArrivalUtcMs(t)) || legVisual?.arrScheduled)
        : legVisual?.arrScheduled;

    const outcomeTone = status.state === 'cancelled'
        ? { pill: 'border-av-late/30 bg-av-late/15 text-av-late', dot: 'bg-av-late', line: 'border-av-late/45 text-av-late' }
        : status.state === 'travelling'
            ? { pill: 'border-rp-sea/30 bg-rp-sea/15 text-rp-sea', dot: 'bg-rp-sea', line: 'border-rp-sea/45 text-rp-sea' }
            : status.state === 'done'
                ? (legVisual?.arrTone === 'late' || status.delay > 5
                    ? { pill: 'border-av-late/30 bg-av-late/15 text-av-late', dot: 'bg-av-late', line: 'border-av-late/45 text-av-late' }
                    : legVisual?.arrTone === 'early' || legVisual?.arrTone === 'ontime'
                        ? { pill: 'border-av-early/30 bg-av-early/15 text-av-early', dot: 'bg-av-early', line: 'border-av-early/45 text-av-early' }
                        // Landed with no actual arrival time: neutral, not a green "on time" it can't prove.
                        : { pill: 'border-rp-line bg-rp-inset text-rp-ink', dot: 'bg-rp-muted', line: 'border-rp-line text-rp-muted' })
                : { pill: 'border-rp-navy/30 bg-rp-navy/15 text-rp-navy', dot: 'bg-rp-navy', line: 'border-rp-navy/45 text-rp-navy' };

    const showOoooDepartureExtras = Boolean(
        timetable?.departure.takeoff.actual ||
        timetable?.departure.takeoff.scheduled ||
        timetable?.departure.taxiOutMinutes !== null
    );
    const showOoooArrivalExtras = Boolean(
        timetable?.arrival.landing.actual ||
        timetable?.arrival.landing.scheduled ||
        timetable?.arrival.taxiInMinutes !== null
    );
    const showAirlineCard = Boolean(
        isFlight &&
        airlineInfo &&
        (airlineInfo.operatingLabel || airlineInfo.loyaltyCards.length > 0)
    );

    const body = confirming ? (
        <div className="flex flex-col gap-4 py-2">
            <p className="text-sm text-rp-muted">Delete {title} on {t.departureDate ? formatDate(t.departureDate, 'short-with-year') : 'Undated'}? This can't be undone.</p>
            <div className="flex flex-wrap items-center justify-between gap-3">
                <button type="button" onClick={() => setConfirming(false)} className={cn(GHOST, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Keep {noun}</button>
                <HoldButton onHoldComplete={() => { void onDelete(shown); }} resetAfter={0}>Hold to delete</HoldButton>
            </div>
        </div>
    ) : (
        <div className="flex flex-col gap-4">
            {isFlight ? (
                <div role="tablist" aria-label="Flight detail sections" className="flex items-center gap-0.5 overflow-x-auto rounded-full bg-rp-inset p-1 [scrollbar-width:none] sm:gap-1">
                    {(
                        [
                            ['overview', 'Overview'],
                            ['track', 'Track'],
                            ['live', 'Live'],
                            ['aircraft', 'Aircraft'],
                            ['prep', 'Prep'],
                            ['personal', 'Personal'],
                        ] as Array<[DetailTab, string]>
                    ).map(([id, label]) => (
                        <button
                            key={id}
                            role="tab"
                            type="button"
                            aria-selected={tab === id}
                            onClick={() => setTab(id)}
                            className={cn(
                                'inline-flex min-h-9 flex-1 shrink-0 items-center justify-center whitespace-nowrap rounded-full px-2 text-xs font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-rp-muted sm:min-h-10 sm:px-3 sm:text-sm',
                                tab === id ? 'bg-rp-surface text-rp-ink rp-shadow-soft' : 'text-rp-muted hover:text-rp-ink'
                            )}
                        >
                            {label}
                        </button>
                    ))}
                </div>
            ) : null}

            {tab === 'overview' ? (
                <div className="flex flex-col gap-4">
                    {isFlight && legVisual ? (
                        <div className="flex flex-col gap-4 rounded-rp-card border border-rp-line bg-rp-surface p-4 rp-shadow-rest sm:p-5">
                            {/* Outcome Banner */}
                            <div className={cn('flex flex-wrap items-center justify-between gap-2 rounded-full border px-4 py-1.5 text-sm font-semibold', outcomeTone.pill)}>
                                <span className="inline-flex items-center gap-2">
                                    <span className={cn('size-2 rounded-full', outcomeTone.dot)} aria-hidden />
                                    <span>{legVisual.stateBadge}</span>
                                    {status.delay !== 0 ? (
                                        <span className="rp-tabular opacity-90">
                                            · {status.delay < 0 ? `${Math.abs(status.delay)}m early` : `${status.delay}m late`}
                                        </span>
                                    ) : null}
                                </span>
                                {legVisual.km > 0 ? (
                                    <span className="rp-tabular opacity-85">{legVisual.km.toLocaleString()} km</span>
                                ) : null}
                            </div>

                            {/* Hero Route & Operational Time Display */}
                            <div className="grid grid-cols-[minmax(0,auto)_minmax(3.5rem,1fr)_minmax(0,auto)] items-start gap-3 sm:gap-5">
                                <div className="min-w-0">
                                    <div className="flex flex-col">
                                        <span className="rp-tabular text-4xl leading-none font-bold tracking-tight text-rp-ink">{placeCode(t.origin, t.mode)}</span>
                                        <span className="mt-1 truncate text-sm text-rp-muted">{placeName(t.origin)}</span>
                                    </div>
                                    <div className="mt-2">
                                        <StatusTimeReadout
                                            size="hero"
                                            primaryTime={depHeroPrimary}
                                            scheduledTime={depHeroSched}
                                            superseded={legVisual.depSuperseded}
                                            tone={legVisual.depTone}
                                            sublabel={legVisual.depSublabel}
                                        />
                                    </div>
                                    {(t.departureTerminal || t.departureGate) ? (
                                        <div className="mt-2 flex flex-wrap gap-1.5">
                                            {t.departureTerminal ? <AirportSignageChip kind="terminal" value={`T${t.departureTerminal}`} /> : null}
                                            {t.departureGate ? <AirportSignageChip kind="gate-depart" value={t.departureGate} /> : null}
                                        </div>
                                    ) : null}
                                </div>

                                <div className="flex flex-col items-center gap-1.5 pt-3 text-center">
                                    <span className={cn('flex w-full items-center gap-1.5', outcomeTone.line)} aria-hidden>
                                        <span className="h-px flex-1 border-t-2 border-dotted border-current" />
                                        <Airplane size={20} />
                                        <span className="h-px flex-1 border-t-2 border-dotted border-current" />
                                    </span>
                                    <span className="rp-tabular rounded-full bg-rp-inset px-3 py-0.5 text-xs font-semibold text-rp-ink">
                                        {legVisual.durationMinutes > 0 ? formatMinutes(legVisual.durationMinutes) : legVisual.centerLabel}
                                    </span>
                                </div>

                                <div className="min-w-0 text-right">
                                    <div className="flex flex-col items-end">
                                        <span className="rp-tabular text-4xl leading-none font-bold tracking-tight text-rp-ink">{placeCode(t.destination, t.mode)}</span>
                                        <span className="mt-1 truncate text-sm text-rp-muted">{placeName(t.destination)}</span>
                                    </div>
                                    <div className="mt-2">
                                        <StatusTimeReadout
                                            size="hero"
                                            align="right"
                                            primaryTime={arrHeroPrimary}
                                            scheduledTime={arrHeroSched}
                                            superseded={legVisual.arrSuperseded}
                                            tone={legVisual.arrTone}
                                            sublabel={legVisual.arrSublabel}
                                            dayOffset={legVisual.arrRollover}
                                        />
                                    </div>
                                    {(t.arrivalTerminal || t.arrivalGate || t.arrivalBaggage) ? (
                                        <div className="mt-2 flex flex-wrap justify-end gap-1.5">
                                            {t.arrivalTerminal ? <AirportSignageChip kind="terminal" value={`T${t.arrivalTerminal}`} /> : null}
                                            {t.arrivalGate ? <AirportSignageChip kind="gate-arrive" value={t.arrivalGate} /> : null}
                                            {t.arrivalBaggage ? <AirportSignageChip kind="baggage" value={t.arrivalBaggage} /> : null}
                                        </div>
                                    ) : null}
                                </div>
                            </div>

                            {/* Booking Code (masked by default), Seat, Class, UTC & Quick Filter Actions */}
                            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rp-line pt-3 text-xs">
                                <div className="flex flex-wrap items-center gap-1.5">
                                    {t.confirmationCode ? (
                                        <span className="inline-flex items-center gap-1.5 rounded-full bg-rp-inset px-3 py-1 font-semibold text-rp-ink">
                                            <span className="text-rp-muted font-medium">PNR</span>
                                            <span className="rp-tabular tracking-wider">{revealPnr ? t.confirmationCode : '••••••'}</span>
                                            <button
                                                type="button"
                                                aria-label={revealPnr ? 'Hide booking code' : 'Reveal booking code'}
                                                onClick={() => setRevealPnr(v => !v)}
                                                className="inline-flex size-6 items-center justify-center rounded-full text-rp-muted hover:bg-rp-surface hover:text-rp-ink"
                                            >
                                                {revealPnr ? <EyeSlash size={13} /> : <Eye size={13} />}
                                            </button>
                                        </span>
                                    ) : null}
                                    {t.seatNumber ? (
                                        <span className="rp-tabular inline-flex items-center gap-1 rounded-full bg-rp-navy/10 px-3 py-1 font-semibold text-rp-navy">
                                            <Seat size={12} aria-hidden />
                                            {t.seatNumber}{t.seatType ? ` · ${t.seatType}` : ''}
                                        </span>
                                    ) : null}
                                    {t.travelClass ? (
                                        <span className="inline-flex items-center rounded-full bg-rp-plum/10 px-3 py-1 font-semibold text-rp-plum">
                                            {t.travelClass}
                                        </span>
                                    ) : null}
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => setShowUtc(u => !u)}
                                        className={cn(
                                            'inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-xs font-semibold transition-colors',
                                            showUtc ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset text-rp-ink hover:bg-rp-line'
                                        )}
                                    >
                                        <Clock size={12} aria-hidden /> {showUtc ? 'UTC' : 'Local'}
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => void copySafeSummary()}
                                        className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-rp-inset px-3.5 text-xs font-semibold text-rp-ink hover:bg-rp-line"
                                    >
                                        <Copy size={12} aria-hidden /> Copy
                                    </button>
                                    {onFilterAirline && carrierLabel(t) ? (
                                        <button
                                            type="button"
                                            onClick={() => { onFilterAirline(carrierLabel(t).toLowerCase()); onClose(); }}
                                            className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-rp-inset px-3.5 text-xs font-semibold text-rp-ink hover:bg-rp-line"
                                        >
                                            <Funnel size={12} aria-hidden /> {carrierLabel(t)}
                                        </button>
                                    ) : null}
                                    {onOpenDisruption && (status.state === 'cancelled' || t.operationalStatus === 'diverted' || Math.abs(status.delay) >= 60) ? (
                                        <button
                                            type="button"
                                            onClick={() => onOpenDisruption(shown)}
                                            className="inline-flex min-h-9 items-center gap-1.5 rounded-full bg-av-late/15 px-3.5 text-xs font-semibold text-av-late hover:bg-av-late/25"
                                        >
                                            <Warning size={12} aria-hidden /> Disruption
                                        </button>
                                    ) : null}
                                </div>
                            </div>
                        </div>
                    ) : null}

                    {/* Good to Know (with strict compact historical METAR suppression) */}
                    {isFlight && (Boolean(t.operationalStatus === 'diverted' && t.divertedTo) || weatherInapplicable || status.state !== 'cancelled') ? (
                        <div className={cn('rounded-rp-tile', weatherInapplicable ? 'bg-rp-inset/50 px-3.5 py-2.5' : 'border border-rp-line bg-rp-surface p-3.5 rp-shadow-rest')}>
                            <div className="flex flex-col gap-2 text-sm">
                                {t.operationalStatus === 'diverted' && t.divertedTo ? (
                                    <p className="rounded-2xl bg-rp-mustard/20 px-3 py-2 font-semibold text-rp-ink">
                                        Diverted to {t.divertedTo}
                                    </p>
                                ) : null}
                                {weatherInapplicable ? (
                                    <div className="flex items-center gap-2.5 text-xs text-rp-muted" data-testid="historical-weather-notice">
                                        <span className="inline-flex size-7 shrink-0 items-center justify-center rounded-full bg-rp-sea/15 text-rp-sea">
                                            <Cloud size={14} aria-hidden />
                                        </span>
                                        <span>Past flight, so no live airport weather.</span>
                                    </div>
                                ) : status.state !== 'cancelled' ? (
                                    <AirportWeatherCard codes={[placeCode(t.origin, t.mode), placeCode(t.destination, t.mode)].filter(c => c && c !== '—')} />
                                ) : null}
                            </div>
                        </div>
                    ) : null}

                    {/* Detailed OOOI Timetable */}
                    {isFlight && timetable ? (
                        <div className="rounded-rp-tile border border-rp-line bg-rp-surface p-4 rp-shadow-rest">
                            <div className="mb-3 flex items-center gap-2">
                                <span className="inline-flex size-7 items-center justify-center rounded-full bg-rp-ochre/15 text-rp-ochre">
                                    <Clock size={14} aria-hidden />
                                </span>
                                <h3 className="text-sm font-semibold text-rp-ink">Detailed timetable</h3>
                            </div>
                            <div className="flex flex-col gap-2.5 text-sm" data-testid="detailed-timetable">
                                <div className="grid grid-cols-2 gap-2.5">
                                    <div className="rounded-2xl bg-rp-inset/70 p-3">
                                        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-rp-navy">Departure</p>
                                        <dl className="mt-1.5 space-y-1">
                                            <div className="flex justify-between gap-2"><dt className="text-rp-muted">Scheduled</dt><dd className="rp-tabular font-medium text-rp-ink">{timetable.departure.gate.scheduled || '—'}</dd></div>
                                            {timetable.departure.gate.estimated ? <div className="flex justify-between gap-2"><dt className="text-rp-muted">Estimated</dt><dd className="rp-tabular font-medium text-rp-ochre">{timetable.departure.gate.estimated}</dd></div> : null}
                                            <div className="flex justify-between gap-2"><dt className="text-rp-muted">Actual</dt><dd className={cn('rp-tabular font-bold', legVisual?.depTone === 'late' ? 'text-av-late' : legVisual?.depTone === 'early' ? 'text-av-early' : 'text-rp-ink')}>{timetable.departure.gate.actual || '—'}</dd></div>
                                            {showOoooDepartureExtras ? (
                                                <>
                                                    {(timetable.departure.takeoff.actual || timetable.departure.takeoff.scheduled) ? (
                                                        <div className="flex justify-between gap-2"><dt className="text-rp-muted">Takeoff</dt><dd className="rp-tabular text-rp-ink">{timetable.departure.takeoff.actual || timetable.departure.takeoff.scheduled}</dd></div>
                                                    ) : null}
                                                    {timetable.departure.taxiOutMinutes !== null ? <div className="flex justify-between gap-2"><dt className="text-rp-muted">Taxi-out</dt><dd className="rp-tabular text-rp-muted">{timetable.departure.taxiOutMinutes}m</dd></div> : null}
                                                </>
                                            ) : null}
                                        </dl>
                                    </div>
                                    <div className="rounded-2xl bg-rp-inset/70 p-3">
                                        <p className="text-xs font-semibold uppercase tracking-[0.12em] text-rp-sea">Arrival</p>
                                        <dl className="mt-1.5 space-y-1">
                                            <div className="flex justify-between gap-2"><dt className="text-rp-muted">Scheduled</dt><dd className="rp-tabular font-medium text-rp-ink">{timetable.arrival.gate.scheduled || '—'}</dd></div>
                                            {timetable.arrival.gate.estimated ? <div className="flex justify-between gap-2"><dt className="text-rp-muted">Estimated</dt><dd className="rp-tabular font-medium text-rp-ochre">{timetable.arrival.gate.estimated}</dd></div> : null}
                                            <div className="flex justify-between gap-2"><dt className="text-rp-muted">Actual</dt><dd className={cn('rp-tabular font-bold', legVisual?.arrTone === 'late' ? 'text-av-late' : legVisual?.arrTone === 'early' ? 'text-av-early' : 'text-rp-ink')}>{timetable.arrival.gate.actual || '—'}</dd></div>
                                            {showOoooArrivalExtras ? (
                                                <>
                                                    {(timetable.arrival.landing.actual || timetable.arrival.landing.scheduled) ? (
                                                        <div className="flex justify-between gap-2"><dt className="text-rp-muted">Landing</dt><dd className="rp-tabular text-rp-ink">{timetable.arrival.landing.actual || timetable.arrival.landing.scheduled}</dd></div>
                                                    ) : null}
                                                    {timetable.arrival.taxiInMinutes !== null ? <div className="flex justify-between gap-2"><dt className="text-rp-muted">Taxi-in</dt><dd className="rp-tabular text-rp-muted">{timetable.arrival.taxiInMinutes}m</dd></div> : null}
                                                </>
                                            ) : null}
                                        </dl>
                                    </div>
                                </div>
                                {(timetable.blockTime.scheduledMinutes || timetable.blockTime.actualMinutes || timetable.blockTime.airborneMinutes) ? (
                                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-rp-inset/50 px-3 py-2 text-xs text-rp-muted">
                                        <span>Scheduled block: <strong className="rp-tabular text-rp-ink">{timetable.blockTime.scheduledMinutes ? formatMinutes(timetable.blockTime.scheduledMinutes) : '—'}</strong></span>
                                        <span>Actual block: <strong className="rp-tabular text-rp-ink">{timetable.blockTime.actualMinutes ? formatMinutes(timetable.blockTime.actualMinutes) : '—'}</strong></span>
                                        {timetable.blockTime.airborneMinutes ? <span>Airborne: <strong className="rp-tabular text-rp-ink">{formatMinutes(timetable.blockTime.airborneMinutes)}</strong></span> : null}
                                    </div>
                                ) : null}
                            </div>
                        </div>
                    ) : null}

                    {/* Where's My Plane? */}
                    {isFlight && inboundRotation ? (
                        <div className="rounded-rp-tile border border-rp-line bg-rp-surface p-4 rp-shadow-rest">
                            <div className="mb-2 flex items-center gap-2">
                                <span className="inline-flex size-7 items-center justify-center rounded-full bg-rp-navy/15 text-rp-navy">
                                    <Airplane size={14} aria-hidden />
                                </span>
                                <h3 className="text-sm font-semibold text-rp-ink">Where&apos;s my plane?</h3>
                            </div>
                            <div className="text-xs" data-testid="inbound-rotation">
                                {inboundRotation.status === 'live' && inboundRotation.priorFlight ? (
                                    <div className={cn('rounded-2xl px-3.5 py-2.5', inboundRotation.atRisk ? 'bg-av-late/10 text-av-late' : 'bg-av-early/10 text-av-early')}>
                                        <p className="font-semibold">
                                            Tail {inboundRotation.normalizedTail} arriving from {placeCode(inboundRotation.priorFlight.origin)} ({inboundRotation.turnaroundMinutes}m turnaround)
                                        </p>
                                        <p className="mt-0.5 text-2xs opacity-90">{inboundRotation.reason}</p>
                                    </div>
                                ) : inboundRotation.status === 'completed' ? (
                                    <div className="rounded-2xl bg-rp-inset/60 px-3.5 py-2.5 text-rp-muted">
                                        <p className="font-semibold text-rp-ink">Tail {inboundRotation.normalizedTail}</p>
                                        <p className="mt-0.5 text-2xs">{inboundRotation.reason}</p>
                                    </div>
                                ) : (
                                    <p className="text-rp-muted">{inboundRotation.reason}</p>
                                )}
                            </div>
                        </div>
                    ) : null}

                    {/* Conditional Airline & Frequent Flyer (only when operating carrier or loyalty cards add non-duplicate info) */}
                    {showAirlineCard && airlineInfo ? (
                        <div className="rounded-rp-tile border border-rp-line bg-rp-surface p-4 rp-shadow-rest">
                            <div className="mb-2 flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <span className="inline-flex size-7 items-center justify-center rounded-full bg-rp-plum/15 text-rp-plum">
                                        <Airplane size={14} aria-hidden />
                                    </span>
                                    <h3 className="text-sm font-semibold text-rp-ink">Airline &amp; frequent flyer</h3>
                                </div>
                                {airlineInfo.loyaltyCards.length > 0 ? (
                                    <button
                                        type="button"
                                        onClick={() => setRevealLoyalty(v => !v)}
                                        className="inline-flex min-h-8 items-center gap-1 rounded-full bg-rp-inset px-2.5 text-2xs font-medium text-rp-ink hover:bg-rp-line"
                                    >
                                        {revealLoyalty ? <EyeSlash size={12} /> : <Eye size={12} />}
                                        {revealLoyalty ? 'Mask numbers' : 'Show numbers'}
                                    </button>
                                ) : null}
                            </div>
                            <div className="flex flex-col gap-2 text-xs">
                                {airlineInfo.operatingLabel ? (
                                    <p className="font-medium text-rp-ink">{airlineInfo.operatingLabel}</p>
                                ) : null}
                                {airlineInfo.loyaltyCards.map((lc, idx) => (
                                    <div key={idx} className="flex items-center justify-between gap-2 rounded-2xl bg-rp-inset/60 px-3 py-2">
                                        <span className="font-medium text-rp-ink">{lc.memberName} · {lc.programLabel}{lc.tier ? ` (${lc.tier})` : ''}</span>
                                        <span className="rp-tabular font-semibold text-rp-ink">{revealLoyalty ? lc.rawNumber : lc.maskedNumber}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : null}

                    {isFlight && routeHistory ? (
                        <div className="rounded-rp-tile border border-rp-line bg-rp-surface p-4 rp-shadow-rest">
                            <div className="mb-2 flex items-center justify-between gap-2">
                                <div className="flex items-center gap-2">
                                    <span className="inline-flex size-7 items-center justify-center rounded-full bg-av-early/15 text-av-early">
                                        <Airplane size={14} aria-hidden />
                                    </span>
                                    <h3 className="text-sm font-semibold text-rp-ink">Your history on this route</h3>
                                </div>
                                {onFilterRoute ? (
                                    <button
                                        type="button"
                                        onClick={() => { onFilterRoute(routeHistory.originCode, routeHistory.destCode); onClose(); }}
                                        className="inline-flex min-h-8 items-center rounded-full bg-rp-inset px-3 text-2xs font-semibold text-rp-ink hover:bg-rp-line"
                                    >
                                        Filter route
                                    </button>
                                ) : null}
                            </div>
                            <div className="flex flex-col gap-2 text-xs" data-testid="route-personal-history">
                                <div className="flex flex-wrap items-center gap-3 text-rp-muted">
                                    <span><strong className="rp-tabular text-rp-ink">{routeHistory.corridorCount}</strong> corridor flight{routeHistory.corridorCount === 1 ? '' : 's'} ({routeHistory.directionalCount} {routeHistory.originCode}→{routeHistory.destCode})</span>
                                    <span><strong className="rp-tabular text-rp-ink">{routeHistory.totalDistanceKm.toLocaleString()}</strong> km total</span>
                                    {routeHistory.totalFlightMinutes > 0 ? <span><strong className="rp-tabular text-rp-ink">{formatMinutes(routeHistory.totalFlightMinutes)}</strong> in air</span> : null}
                                </div>
                                {routeHistory.otherFlights.slice(0, 3).map(prev => (
                                    <div key={prev.id} className="flex items-center justify-between gap-2 rounded-2xl bg-rp-inset/60 px-3 py-2">
                                        <span className="truncate font-medium text-rp-ink">
                                            {prev.departureDate ? formatDate(prev.departureDate, 'short-with-year') : 'Undated'} · {prev.identifier || prev.provider}
                                        </span>
                                        <span className="rp-tabular text-2xs text-rp-muted">{placeCode(prev.origin)} → {placeCode(prev.destination)}</span>
                                    </div>
                                ))}
                            </div>
                        </div>
                    ) : null}

                    {/* Keep BoardingPass card for non-flight Road Trips & Rail modes only */}
                    {!isFlight ? (
                        <BoardingPass t={t} showUtc={showUtc} brandfetchApiKey={brandfetchApiKey} carriers={carriers} wallet={members ? cardsForFlight(shown, members) : undefined} />
                    ) : null}

                    {status.state !== 'cancelled' ? <TimeZoneChips t={t} done={status.state === 'done'} /> : null}

                    <RpSection title="Trip" icon={Suitcase}>
                        <div className="flex min-h-11 items-center justify-between gap-3 py-1">
                            <span className="min-w-0 truncate text-sm text-rp-ink">{independent ? 'Not on a trip' : shown.trip.name}</span>
                            <span className="flex shrink-0 items-center gap-1">
                                {!independent && onOpenTrip ? (
                                    <button type="button" aria-label={`Open ${shown.trip.name}`} onClick={() => onOpenTrip(shown.trip.id)} className="inline-flex size-11 items-center justify-center rounded-full text-rp-muted outline-none hover:bg-rp-line hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted">
                                        <ArrowUpRight size={18} />
                                    </button>
                                ) : null}
                                {independent && onCreateTrip ? (
                                    <button type="button" onClick={() => onCreateTrip(shown)} className="inline-flex min-h-11 items-center gap-1 rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">
                                        <Plus size={14} aria-hidden /> New trip
                                    </button>
                                ) : null}
                                <SearchablePicker
                                    label="Choose a trip"
                                    pillLabel={independent ? 'Add to trip' : 'Change'}
                                    icon={Suitcase}
                                    value={independent ? 'unassigned' : shown.trip.id}
                                    options={tripOptions}
                                    allOptionLabel="No trip"
                                    allOptionId="unassigned"
                                    searchPlaceholder="Find trip…"
                                    onSelect={id => onAssign(shown, id)}
                                />
                            </span>
                        </div>
                    </RpSection>

                    {isFlight && !weatherInapplicable && status.state !== 'cancelled' && status.state !== 'done' ? <JetLagCard t={t} /> : null}

                    {isFlight && onSaveDetails && lockedFields.length > 0 ? (
                        <RpSection title="Field provenance & locks" icon={Lock}>
                            <ul className="flex flex-col divide-y divide-rp-line">
                                {lockedFields.map(([key, label, val]) => {
                                    const locked = Boolean(t.fieldProvenance?.[key]?.locked);
                                    const src = t.fieldProvenance?.[key]?.source || 'Manual / Imported';
                                    return (
                                        <li key={key} className="flex min-h-11 items-center justify-between gap-2 py-1.5 text-xs">
                                            <span className="flex min-w-0 flex-col">
                                                <span className="font-medium text-rp-ink">{label}: <span className="rp-tabular">{val}</span></span>
                                                <span className="text-2xs text-rp-muted">{src}{locked ? ' · Locked from provider overwrite' : ''}</span>
                                            </span>
                                            <button
                                                type="button"
                                                aria-pressed={locked}
                                                aria-label={locked ? `Unlock ${label}` : `Lock ${label}`}
                                                onClick={() => toggleLock(key)}
                                                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                                            >
                                                {locked ? <Lock size={15} className="text-rp-green" /> : <LockOpen size={15} />}
                                            </button>
                                        </li>
                                    );
                                })}
                            </ul>
                        </RpSection>
                    ) : null}
                </div>
            ) : null}

            {tab === 'track' && isFlight ? (
                <TrackExplorer
                    flight={t}
                    segments={trackSegments}
                    presentation={presentation}
                    activeIndex={activeTrackIndex}
                    onActivePointChange={(pt, idx) => {
                        setActivePoint(pt);
                        setActiveTrackIndex(idx);
                    }}
                    onSaveDetails={onSaveDetails ? patch => onSaveDetails(shown, patch) : undefined}
                />
            ) : null}

            {tab === 'live' && isFlight ? (
                status.state !== 'cancelled'
                    ? (
                        <div className="flex flex-col gap-4">
                            <TrackPanel flight={t} onSave={onSaveDetails ? patch => onSaveDetails(shown, patch) : undefined} />
                            {!weatherInapplicable && (status.state === 'scheduled' || status.state === 'travelling') ? (
                                <AirportWeatherCard codes={[placeCode(t.origin, t.mode), placeCode(t.destination, t.mode)].filter(c => c && c !== '—')} />
                            ) : (
                                <p className="rounded-rp-inset bg-rp-inset/60 p-3 text-xs text-rp-muted">
                                    Live surface METAR is suppressed for flights more than 12 hours after arrival.
                                </p>
                            )}
                        </div>
                    )
                    : <p className="rounded-rp-inset bg-rp-inset/60 p-4 text-sm text-rp-muted">Live tracking is unavailable for cancelled flights.</p>
            ) : null}

            {tab === 'aircraft' && isFlight ? (
                <div className="flex flex-col gap-4">
                    <RpSection title="Aircraft details" icon={Airplane}>
                        <div className="flex flex-col divide-y divide-rp-line text-sm">
                            <div className="flex min-h-10 items-center justify-between gap-2"><span className="text-rp-muted">Model</span><span className="font-medium text-rp-ink">{t.vehicleModel || 'Not recorded'}</span></div>
                            <div className="flex min-h-10 items-center justify-between gap-2"><span className="text-rp-muted">Registration / Tail</span><span className="rp-tabular font-medium text-rp-ink">{t.tailNumber || 'Not recorded'}</span></div>
                            <div className="flex min-h-10 items-center justify-between gap-2"><span className="text-rp-muted">Cabin</span><span className="font-medium text-rp-ink">{t.travelClass || 'Not set'}</span></div>
                        </div>
                    </RpSection>
                    {t.seatNumber && /\d+\s*[A-Za-z]/.test(t.seatNumber) ? (
                        <RpSection title="Seat" icon={Seat}><SeatMap t={t} /></RpSection>
                    ) : (
                        <p className="rounded-rp-inset bg-rp-inset/60 p-4 text-sm text-rp-muted">No seat number saved on this flight yet. Edit the flight to add one.</p>
                    )}
                </div>
            ) : null}

            {tab === 'prep' && isFlight ? (
                <FlightPrepPanel flight={t} />
            ) : null}

            {tab === 'personal' && isFlight ? (
                <div className="flex flex-col gap-4">
                    <RpSection title="Favorite & ratings" icon={Star}>
                        <div className="flex flex-col gap-2 py-1">
                            <RpChip selected={Boolean(t.favorite)} onClick={() => savePatch({ favorite: !t.favorite })} className="self-start">
                                <Star size={15} weight={t.favorite ? 'fill' : 'regular'} className="text-rp-ochre" aria-hidden />
                                {t.favorite ? 'Starred flight' : 'Mark as favorite'}
                            </RpChip>
                            <RatingRow label="Overall flight" value={t.rating} onChange={v => savePatch({ rating: v || undefined })} />
                            <RatingRow label="Airline service" value={t.airlineRating} onChange={v => savePatch({ airlineRating: v || undefined })} />
                            <RatingRow label="Aircraft / cabin" value={t.aircraftRating} onChange={v => savePatch({ aircraftRating: v || undefined })} />
                        </div>
                    </RpSection>

                    <RpSection title="Tags" icon={Tag}>
                        <div className="flex flex-col gap-2 py-1">
                            <div className="flex flex-wrap gap-1.5">
                                {(t.tags || []).map(tg => (
                                    <button
                                        key={tg}
                                        type="button"
                                        onClick={() => removeTag(tg)}
                                        aria-label={`Remove tag ${tg}`}
                                        className="inline-flex min-h-9 items-center gap-1 rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink hover:bg-rp-line"
                                    >
                                        {tg} <X size={12} aria-hidden />
                                    </button>
                                ))}
                            </div>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    value={tagDraft}
                                    onChange={e => setTagDraft(e.target.value)}
                                    onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
                                    placeholder="Add tag (e.g. window-sunset, upgrade)"
                                    aria-label="New tag"
                                    className="min-h-11 flex-1 rounded-rp-inset bg-rp-inset px-3 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                                />
                                <button type="button" onClick={addTag} className="inline-flex min-h-11 items-center rounded-full bg-rp-ink px-4 text-xs font-medium text-rp-on-ink">Add</button>
                            </div>
                        </div>
                    </RpSection>

                    <RpSection title="Flight diary" icon={PencilSimple}>
                        <div className="flex flex-col gap-2 py-1">
                            <textarea
                                rows={3}
                                value={diaryDraft}
                                onChange={e => setDiaryDraft(e.target.value)}
                                placeholder="Memories, seat view notes, lounge feedback…"
                                aria-label="Flight diary"
                                className="w-full rounded-rp-inset bg-rp-inset p-3 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                            />
                            <button
                                type="button"
                                onClick={() => savePatch({ diaryNote: diaryDraft.trim() || undefined })}
                                className="inline-flex min-h-11 items-center self-end rounded-full bg-rp-inset px-4 text-xs font-medium text-rp-ink hover:bg-rp-line"
                            >
                                Save note
                            </button>
                        </div>
                    </RpSection>

                    <RpSection title="Document references" icon={Broadcast}>
                        <div className="flex flex-col gap-2 py-1">
                            {(t.attachments || []).map(att => (
                                <div key={att.id} className="flex min-h-11 items-center justify-between gap-2 rounded-rp-inset bg-rp-inset/60 px-3 text-xs">
                                    {att.url ? (
                                        <a href={att.url} target="_blank" rel="noopener noreferrer" className="truncate font-medium text-rp-ink underline">{att.name}</a>
                                    ) : <span className="truncate font-medium text-rp-ink">{att.name}</span>}
                                    <button
                                        type="button"
                                        aria-label={`Remove ${att.name}`}
                                        onClick={() => savePatch({ attachments: (t.attachments || []).filter(x => x.id !== att.id) })}
                                        className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-rp-muted hover:text-rp-rust"
                                    >
                                        <X size={14} />
                                    </button>
                                </div>
                            ))}
                            <div className="grid gap-2 sm:grid-cols-2">
                                <input type="text" value={attachName} onChange={e => setAttachName(e.target.value)} placeholder="Receipt or confirmation name" aria-label="Document name" className="min-h-11 rounded-rp-inset bg-rp-inset px-3 text-xs text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted" />
                                <input type="url" value={attachUrl} onChange={e => setAttachUrl(e.target.value)} placeholder="Optional link (https://...)" aria-label="Document URL" className="min-h-11 rounded-rp-inset bg-rp-inset px-3 text-xs text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted" />
                            </div>
                            <button type="button" onClick={addAttachment} className="inline-flex min-h-11 items-center self-end rounded-full bg-rp-inset px-4 text-xs font-medium text-rp-ink hover:bg-rp-line">
                                Add attachment reference
                            </button>
                        </div>
                    </RpSection>
                </div>
            ) : null}

            {mobile && isFlight && !confirming ? (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rp-line pt-4">{actions}</div>
            ) : null}
        </div>
    );

    // Non-flight fallback preserves `RoadTripsNew.tsx` & ground legs cleanly
    if (!isFlight) {
        if (mobile) {
            return (
                <SmoothDrawer
                    open={Boolean(record)}
                    onOpenChange={o => { if (!o) onClose(); }}
                    title={title}
                    description={subtitle}
                    aside={<span className="flex flex-col items-end gap-1"><StatusPill status={status} mode={t.mode} /><DelayChip delay={status.delay} /></span>}
                    detailsLabel="Show pass and details"
                    hideDetailsLabel="Hide details"
                    defaultExpanded
                    peekHeight={150}
                >
                    {body}
                </SmoothDrawer>
            );
        }

        return (
            <RpSheet
                open={Boolean(record)}
                onClose={onClose}
                title={title}
                subtitle={subtitle}
                width={440}
                footer={confirming ? undefined : actions}
            >
                {body}
            </RpSheet>
        );
    }

    const look = modeLook(t.mode);

    const handleHandlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        dragStartY.current = e.clientY;
    };
    const handleHandlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
        if (dragStartY.current === null) return;
        const delta = e.clientY - dragStartY.current;
        dragStartY.current = null;
        if (delta < -40) {
            setSnap(s => (s === 'peek' ? 'medium' : 'full'));
        } else if (delta > 40) {
            setSnap(s => (s === 'full' ? 'medium' : 'peek'));
        }
    };

    // Mobile Map-First 3-Snap Bottom Sheet (`A09`, `FUI-014`)
    if (mobile) {
        return (
            <div
                ref={dialogRef}
                tabIndex={-1}
                role="dialog"
                aria-modal="true"
                aria-label={`Flight details ${title}`}
                data-testid="flight-detail-mobile-sheet"
                className="fixed inset-0 z-modal flex flex-col bg-rp-surface"
            >
                <div className="relative flex-1 overflow-hidden">
                    <FlightDetailMap
                        flight={t}
                        segments={trackSegments}
                        presentation={presentation}
                        activePoint={activePoint}
                        onOpenFullMap={onShowOnMap ? () => onShowOnMap(shown) : undefined}
                    />
                </div>

                <div
                    className={cn(
                        'relative z-float flex flex-col rounded-t-[28px] border-t border-rp-line bg-rp-surface rp-shadow-float transition-[height] duration-200 motion-reduce:transition-none',
                        SNAP_HEIGHT[snap]
                    )}
                >
                    <div className="shrink-0 border-b border-rp-line px-3 pb-1.5">
                        <div
                            onPointerDown={handleHandlePointerDown}
                            onPointerUp={handleHandlePointerUp}
                            onPointerCancel={() => { dragStartY.current = null; }}
                            className="flex h-5 touch-none cursor-grab items-center justify-center"
                            aria-hidden
                        >
                            <div className="h-1 w-10 rounded-full bg-rp-line" />
                        </div>
                        <div className="flex w-full items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-2">
                                <RpCarrierLogo provider={t.provider} identifier={t.identifier} src={t.logoUrl} brandfetchApiKey={brandfetchApiKey} carriers={carriers} fallback={look.icon} size="sm" />
                                <div className="min-w-0">
                                    <h2 className="truncate text-sm font-bold text-rp-ink">{title}</h2>
                                    <p className="truncate text-2xs text-rp-muted">{subtitle}</p>
                                </div>
                            </div>
                            <div role="group" aria-label="Sheet size" className="flex shrink-0 items-center">
                                {(['peek', 'medium', 'full'] as SheetSnap[]).map(s => (
                                    <button
                                        key={s}
                                        type="button"
                                        aria-pressed={snap === s}
                                        onClick={() => setSnap(s)}
                                        className={cn(
                                            'min-h-11 min-w-11 rounded-full px-1 text-2xs font-semibold capitalize',
                                            snap === s ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset text-rp-muted'
                                        )}
                                    >
                                        {s === 'medium' ? 'Half' : s}
                                    </button>
                                ))}
                            </div>
                            <button
                                type="button"
                                onClick={onClose}
                                aria-label="Close flight details"
                                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-rp-inset text-rp-ink"
                            >
                                <X size={18} />
                            </button>
                        </div>
                    </div>

                    <div className="flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
                        {body}
                        {!confirming ? <div className="mt-4 flex flex-wrap justify-between gap-2 border-t border-rp-line pt-3">{actions}</div> : null}
                    </div>
                </div>
            </div>
        );
    }

    // Desktop Map-First Split Modal (`A09`, `FUI-014`)
    return (
        <div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label={`Flight details ${title}`}
            data-testid="flight-detail-desktop-split"
            onClick={e => { if (e.target === e.currentTarget) onClose(); }}
            className="fixed inset-0 z-modal flex items-center justify-center bg-rp-ink/40 p-3 backdrop-blur-sm sm:p-5"
        >
            <div className="flex h-[88vh] max-h-[820px] w-full max-w-6xl overflow-hidden rounded-rp-card border border-rp-line bg-rp-surface rp-shadow-float">
                {/* Left: Persistent interactive flight map pane */}
                <div className="w-[46%] shrink-0 border-r border-rp-line lg:w-1/2">
                    <FlightDetailMap
                        flight={t}
                        segments={trackSegments}
                        presentation={presentation}
                        activePoint={activePoint}
                        onOpenFullMap={onShowOnMap ? () => onShowOnMap(shown) : undefined}
                    />
                </div>

                {/* Right: Operational detail workspace */}
                <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
                    <header className="flex shrink-0 items-center justify-between gap-3 border-b border-rp-line px-5 py-3.5">
                        <div className="flex min-w-0 items-center gap-3">
                            <RpCarrierLogo provider={t.provider} identifier={t.identifier} src={t.logoUrl} brandfetchApiKey={brandfetchApiKey} carriers={carriers} fallback={look.icon} size="md" />
                            <div className="min-w-0">
                                <h2 className="truncate text-base font-bold tracking-tight text-rp-ink">
                                    {[carrierLabel(t), t.identifier].filter(Boolean).join(' ') || title}
                                </h2>
                                <p className="truncate text-xs text-rp-muted">
                                    {t.departureDate ? formatDate(t.departureDate, 'short-with-year') : 'Undated'}
                                    {t.tailNumber ? ` · ${t.tailNumber}` : ''}
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close flight details"
                            className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-rp-inset text-rp-ink hover:bg-rp-line"
                        >
                            <X size={18} />
                        </button>
                    </header>

                    <div className="flex-1 overflow-y-auto p-5">{body}</div>

                    {!confirming ? (
                        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-rp-line bg-rp-surface px-5 py-3">
                            {actions}
                        </footer>
                    ) : null}
                </div>
            </div>
        </div>
    );
};
