import React, { useEffect, useRef, useState } from 'react';
import type { Carrier, FlightFieldProvenance, Transport, Trip, User } from '../../../types';
import { cardsForFlight } from '../../../utils/loyalty';
import SmoothDrawer from '../../kokonutui/smooth-drawer';
import HoldButton from '../../kokonutui/hold-button';
import {
    Airplane, ArrowUpRight, Broadcast, Clock, Cloud, Copy, Funnel, Lock, LockOpen, MapTrifold, PencilSimple, Plus, Seat, Star, Suitcase, Tag, Trash, Warning, X,
} from '../../ui/hugeicons';
import { RpChip, RpSection, RpSheet, useIsMobile } from '../ui';
import { SearchablePicker } from './SearchablePicker';
import { BoardingPass } from './BoardingPass';
import { JetLagCard, TimeZoneChips } from './JetLag';
import { DelayChip, StatusPill } from './JourneyParts';
import { TrackPanel } from './TrackPanel';
import { ShareMenu } from './ShareMenu';
import { SeatMap } from './SeatMap';
import { FlightPrepPanel } from './FlightPrepPanel';
import { formatDate } from '../../../utils/formatters';
import { carrierLabel, isIndependent, journeyStatus, placeCode, type JourneyRecord } from '../../../utils/journeysModel';
import { safeFlightSummaryText } from '../../../utils/flightFilters';
import { toast } from '../../../services/toast';
import { cn } from '../../../utils/cn';

/**
 * Flight & journey detail workspace (`UX-05`, `UX-06`):
 * - Overview (itinerary card, local/UTC toggle, TZ chips, trip link, event history + source lock toggles, quick filter/copy actions)
 * - Live & Activity (`TrackPanel`)
 * - Aircraft & Seat (aircraft type/tail, seat map schematic)
 * - Personal (favorite star, 1-5 star ratings, tags, flight diary, attachment links)
 */

const GHOST = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted';

type DetailTab = 'overview' | 'live' | 'aircraft' | 'prep' | 'personal';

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
    record, trips, noun, onClose, onEdit, onDelete, onAssign, onCreateTrip, onOpenTrip, onShowOnMap,
    onSaveDetails, onFilterAirline, onFilterRoute, onOpenDisruption, brandfetchApiKey, carriers, members,
}) => {
    const mobile = useIsMobile();
    const shown = useLast(record);
    const [confirming, setConfirming] = useState(false);
    const [tab, setTab] = useState<DetailTab>('overview');
    const [showUtc, setShowUtc] = useState(false);
    const [tagDraft, setTagDraft] = useState('');
    const [diaryDraft, setDiaryDraft] = useState('');
    const [attachName, setAttachName] = useState('');
    const [attachUrl, setAttachUrl] = useState('');

    useEffect(() => {
        setConfirming(false);
        setTab('overview');
        setTagDraft('');
        setDiaryDraft(record?.flight.diaryNote || '');
        setAttachName('');
        setAttachUrl('');
    }, [record?.flight.id]);

    if (!shown) return null;

    const t = shown.flight;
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
                <div role="tablist" aria-label="Flight detail sections" className="flex flex-wrap gap-1.5 rounded-rp-inset bg-rp-inset p-1">
                    {(
                        [
                            ['overview', 'Overview'],
                            ['live', 'Live'],
                            ['aircraft', 'Seat & Aircraft'],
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
                                'inline-flex min-h-11 flex-1 items-center justify-center rounded-rp-inset px-2.5 text-xs font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-rp-muted',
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
                    <BoardingPass t={t} showUtc={showUtc} brandfetchApiKey={brandfetchApiKey} carriers={carriers} wallet={members ? cardsForFlight(shown, members) : undefined} />
                    {isFlight ? (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <RpChip selected={showUtc} onClick={() => setShowUtc(u => !u)}>
                                <Clock size={14} aria-hidden /> {showUtc ? 'Showing UTC' : 'Airport-local times'}
                            </RpChip>
                            <div className="flex flex-wrap gap-1.5">
                                <button type="button" onClick={() => void copySafeSummary()} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink hover:bg-rp-line">
                                    <Copy size={14} aria-hidden /> Safe copy
                                </button>
                                {onFilterAirline && carrierLabel(t) ? (
                                    <button type="button" onClick={() => { onFilterAirline(carrierLabel(t).toLowerCase()); onClose(); }} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink hover:bg-rp-line">
                                        <Funnel size={14} aria-hidden /> {carrierLabel(t)}
                                    </button>
                                ) : null}
                                {onOpenDisruption && (status.state === 'cancelled' || t.operationalStatus === 'diverted' || Math.abs(status.delay) >= 60) ? (
                                    <button type="button" onClick={() => onOpenDisruption(shown)} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-rust/15 px-3 text-xs font-semibold text-rp-rust hover:bg-rp-rust/25">
                                        <Warning size={14} aria-hidden /> Disruption options
                                    </button>
                                ) : null}
                                {onFilterRoute ? (
                                    <button type="button" onClick={() => { onFilterRoute(placeCode(t.origin), placeCode(t.destination)); onClose(); }} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink hover:bg-rp-line">
                                        <Airplane size={14} aria-hidden /> Same route
                                    </button>
                                ) : null}
                            </div>
                        </div>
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
                    {isFlight && status.state !== 'cancelled' && status.state !== 'done' ? <JetLagCard t={t} /> : null}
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

            {tab === 'live' && isFlight ? (
                status.state !== 'cancelled'
                    ? (
                        <div className="flex flex-col gap-4">
                            <TrackPanel flight={t} onSave={onSaveDetails ? patch => onSaveDetails(shown, patch) : undefined} />
                            {(status.state === 'scheduled' || status.state === 'travelling') ? (
                                <AirportWeatherCard codes={[placeCode(t.origin, t.mode), placeCode(t.destination, t.mode)].filter(c => c && c !== '—')} />
                            ) : null}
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

            {mobile ? <div className="flex flex-wrap items-center justify-between gap-2 border-t border-rp-line pt-4">{actions}</div> : null}
        </div>
    );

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
};
