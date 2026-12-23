import React, { useEffect, useMemo, useRef, useState } from 'react';
import type { Accommodation, Activity, EntitlementType, LeaveEntry, Transport, Trip, TripAllocation, User } from '../../../types';
import type { TripDraft } from '../../../hooks/useTripsData';
import { useFlightLegAssist } from '../../../hooks/useFlightLegAssist';
import { extractIata } from '../../../hooks/useFlightLog';
import { BUCKET_STATUS, tripDays, type TripBucket } from '../../../utils/tripsModel';
import { datedItems, daysBetween } from '../../../utils/tripShift';
import { durationBetween, type JourneyRecord } from '../../../utils/journeysModel';
import { isFlightLeg } from '../../../utils/legMode';
import { TRIP_CLASSIFICATIONS, isCostExcluded, personName, tripAllPeople, tripTravellers, type TripPerson } from '../../../utils/tripPeople';
import { formatCurrency, formatDate } from '../../../utils/formatters';
import HoldButton from '../../kokonutui/hold-button';
import ParticleButton from '../../kokonutui/particle-button';
import {
    Airplane, ArrowLeft, ArrowRight, ArrowUpRight, Bed, CalendarBlank, CalendarCheck, CaretDown, Check, CheckCircle, Clock, Globe, Lock, MapPin,
    Palette, Plus, Suitcase, Tag, X, type Icon,
} from '../../ui/hugeicons';
import { RP_FIELD, RpField } from '../fields';
import { IconPicker } from '../IconPicker';
import { PlaceField } from '../PlaceField';
import { RpHugeicon } from '../RpHugeicon';
import { RpChip, RpIconButton, RpLogo, RpSection, RpSheet, RpToggle, useIsMobile } from '../ui';
import { FlightLookupLead } from '../journeys/FlightFinder';
import { TripMenu } from './TripMenu';
import { stayIcon } from './stayIcon';
import { STAY_ACCENT } from './accents';
import { modeLook } from './transportModes';
import { LegForm } from './LegForm';
import { LoggedFlights } from './LoggedFlights';
import { ItemSharingFields } from './ItemSharingFields';
import { PlaceLinkField } from '../places/PlaceLinkField';
import { TripCompanionsSection } from './TripCompanionsSection';
import { calculateDistance, calculateDurationMinutes } from '../../../services/geocoding';
import { cn } from '../../../utils/cn';
import { RpCarrierLogo } from '../CarrierLogos';
import { RpDatePicker, RpDateRangePicker } from '../DateFields';

/**
 * Sheets of the New Trips page: a three-step New trip flow (Trip basics, Transport, Stays); an edit
 * sheet with the same plus Activities, where every leg, stay and activity can be changed or removed;
 * and the delete confirmation.
 */

/** `step` opens an edit on a given step: 0 Basics, 1 Transport, 2 Stays, 3 Activities. */
export type TripSheetTarget = { kind: 'create'; bucket: TripBucket; /** Fields to start with (a suggested break and place). */ prefill?: Partial<Pick<TripDraft, 'name' | 'destination' | 'startDate' | 'endDate'>> } | { kind: 'edit'; trip: Trip; step?: number };

const STATUS_CHOICES: { status: Trip['status']; label: string; icon: Icon; on: string }[] = [
    { status: 'Planning', label: 'Planned', icon: Clock, on: 'bg-rp-mustard text-rp-on-mustard hover:bg-rp-mustard' },
    { status: 'Upcoming', label: 'Confirmed', icon: Suitcase, on: 'bg-rp-green text-rp-paper hover:bg-rp-green' },
    { status: 'Past', label: 'Past', icon: CheckCircle, on: 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink' },
];


const STAY_TYPES: Accommodation['type'][] = ['Hotel', 'Airbnb', 'Resort', 'Villa', 'Apartment', 'Hostel', 'Campground', 'Friends/Family'];
const ACTIVITY_TYPES = ['Activity', 'Dining', 'Tour', 'Sightseeing', 'Museum', 'Outdoor', 'Entertainment', 'Shopping', 'Wellness', 'Nightlife'];

const emptyDraft = (status: Trip['status']): TripDraft => ({
    tripId: crypto.randomUUID(), name: '', destination: '', startDate: '', endDate: '', status, classification: 'Personal', excludeCostsFromAnalytics: false,
    participants: [], companions: [], notes: '', icon: undefined,
    privacy: 'Private', entitlementId: undefined, allocations: [], coordinates: undefined, transports: [], stays: [], activities: [],
});
const draftOf = (trip: Trip, leave?: LeaveEntry): TripDraft => ({
    name: trip.name,
    destination: trip.location || '',
    startDate: trip.startDate || '',
    endDate: trip.endDate || '',
    status: trip.status,
    classification: trip.classification || 'Personal',
    excludeCostsFromAnalytics: Boolean(trip.excludeCostsFromAnalytics),
    participants: trip.participants || [],
    companions: (trip.companions || []).map(c => ({ ...c })),
    notes: trip.notes || '',
    icon: trip.hugeicon,
    iconData: trip.hugeiconData,
    privacy: trip.privacy === 'Public' ? 'Public' : 'Private',
    entitlementId: leave?.entitlementId,
    allocations: (leave?.allocations || []).map(a => ({ ...a })),
    coordinates: trip.coordinates,
    transports: (trip.transports || []).map(t => ({ ...t })),
    stays: (trip.accommodations || []).map(a => ({ ...a })),
    activities: (trip.activities || []).map(a => ({ ...a })),
});

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * Shown under the dates when an existing trip's start moves: what is planned on it does not move with this save; the
 * trip page then shows a preview of moving it (WG-10), where booked items keep their dates unless ticked.
 */
const ShiftPlanChoice: React.FC<{ original: Trip; draft: TripDraft }> = ({ original, draft }) => {
    const days = daysBetween(original.startDate, draft.startDate);
    const n = datedItems(original);
    const parts = [
        n.legs && plural(n.legs, 'leg'), n.stays && plural(n.stays, 'stay'), n.activities && plural(n.activities, 'activity', 'activities'),
        n.days && plural(n.days, 'planned day'), n.stops > 1 && plural(n.stops, 'stop'),
    ].filter(Boolean) as string[];
    if (!days || !parts.length) return null;
    const what = parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}` : parts[0];
    return (
        <p className="rounded-xl bg-rp-inset px-3 py-2 text-sm text-rp-muted" data-testid="shift-plan-note">
            The trip moves {plural(Math.abs(days), 'day')} {days > 0 ? 'later' : 'earlier'}. After you save, you can review moving its {what} with it; booked items keep their dates unless you choose otherwise.
        </p>
    );
};

const num = (v: string): number | undefined => {
    const n = parseFloat(v);
    return Number.isFinite(n) && n >= 0 ? n : undefined;
};
const costText = (n?: number) => (n != null ? String(n) : '');
const DATE = cn(RP_FIELD, 'rp-date rp-tabular');

type SetDraft = <K extends keyof TripDraft>(key: K, value: TripDraft[K]) => void;

/* ------------------------------------------------------------------ */
/* Leave */
/* ------------------------------------------------------------------ */

const yearOf = (d: string) => Number(d.slice(0, 4)) || undefined;

/** The fields of a draft that the leave section reads and writes (the calendar's leave sheet reuses it). */
export type LeaveDraft = Pick<TripDraft, 'entitlementId' | 'allocations' | 'startDate' | 'endDate'>;
type SetLeave = <K extends 'entitlementId' | 'allocations'>(key: K, value: TripDraft[K]) => void;

/**
 * The leave a trip counts against: one type, or its days split across types (and years). `length` is the
 * number of days to assign when it is not the trip's calendar length (the calendar counts working days).
 */
export const LeaveSection: React.FC<{ draft: LeaveDraft; set: SetLeave; entitlements: EntitlementType[]; length?: number; noneLabel?: string; hint?: { on: string; off: string } }> = ({ draft, set, entitlements, length: countedLength, noneLabel = 'No leave', hint }) => {
    const allocations = draft.allocations || [];
    const split = allocations.length > 0;
    const length = countedLength ?? tripDays({ startDate: draft.startDate, endDate: draft.endDate || draft.startDate } as Trip);
    const assigned = allocations.reduce((sum, a) => sum + (Number(a.days) || 0), 0);
    const startYear = yearOf(draft.startDate);
    const endYear = yearOf(draft.endDate || draft.startDate);
    const years = startYear && endYear && endYear > startYear ? Array.from({ length: endYear - startYear + 1 }, (_, i) => startYear + i) : [];
    const nameOf = (id: string) => entitlements.find(e => e.id === id)?.name || 'Leave type';

    const setAllocations = (next: TripAllocation[]) => set('allocations', next);
    const update = (i: number, patch: Partial<TripAllocation>) => setAllocations(allocations.map((a, j) => (j === i ? { ...a, ...patch } : a)));
    const toggleSplit = (on: boolean) => {
        if (on && draft.entitlementId) {
            setAllocations([{ entitlementId: draft.entitlementId, days: length }]);
        } else {
            // Back to one type: keep the first one as the trip's leave.
            if (allocations[0]) set('entitlementId', allocations[0].entitlementId);
            setAllocations([]);
        }
    };

    return (
        <RpSection title="Leave" icon={CalendarCheck}>
            {!split ? (
                <div role="group" aria-label="Leave type" className="flex flex-wrap gap-2 py-2">
                    <RpChip selected={!draft.entitlementId} onClick={() => set('entitlementId', undefined)}>{noneLabel}</RpChip>
                    {entitlements.map(e => (
                        <RpChip key={e.id} selected={draft.entitlementId === e.id} onClick={() => set('entitlementId', e.id)}>{e.name}</RpChip>
                    ))}
                </div>
            ) : null}

            {entitlements.length > 1 && (draft.entitlementId || split) ? (
                <RpToggle label="Split across leave types" hint={split ? undefined : 'Use more than one type, or more than one year.'} checked={split} onChange={toggleSplit} />
            ) : null}

            {split ? (
                <div className="flex flex-col gap-2 py-2">
                    {allocations.map((a, i) => (
                        <div key={i} className="flex flex-col gap-2 rounded-rp-inset bg-rp-surface p-3">
                            <div className="flex flex-wrap items-center gap-2">
                                <TripMenu
                                    label={`Leave type for part ${i + 1}`}
                                    pill={{ label: nameOf(a.entitlementId), icon: CalendarCheck }}
                                    items={entitlements.map(e => ({ id: e.id, label: e.name, icon: CalendarCheck, selected: a.entitlementId === e.id, onSelect: () => update(i, { entitlementId: e.id }) }))}
                                />
                                <label className="ml-auto flex items-center gap-2 text-sm text-rp-muted">
                                    <span className="sr-only">Days for {nameOf(a.entitlementId)}</span>
                                    <input
                                        type="number"
                                        inputMode="decimal"
                                        min={0}
                                        step={0.5}
                                        value={a.days}
                                        onChange={e => update(i, { days: Math.max(0, Number(e.target.value) || 0) })}
                                        className={cn(RP_FIELD, 'rp-tabular w-20 text-right')}
                                    />
                                    days
                                </label>
                                {allocations.length > 1 ? (
                                    <RpIconButton label={`Remove ${nameOf(a.entitlementId)}`} tone="ghost" onClick={() => setAllocations(allocations.filter((_, j) => j !== i))}><X size={18} /></RpIconButton>
                                ) : null}
                            </div>
                            {years.length > 0 ? (
                                <div role="group" aria-label="Year this part counts in" className="flex flex-wrap gap-2">
                                    <RpChip selected={a.targetYear === undefined} onClick={() => update(i, { targetYear: undefined })}>Any year</RpChip>
                                    {years.map(y => <RpChip key={y} selected={a.targetYear === y} onClick={() => update(i, { targetYear: y })} className="rp-tabular">{y}</RpChip>)}
                                </div>
                            ) : null}
                        </div>
                    ))}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                            type="button"
                            onClick={() => setAllocations([...allocations, { entitlementId: entitlements.find(e => !allocations.some(a => a.entitlementId === e.id))?.id || entitlements[0].id, days: Math.max(0, length - assigned) }])}
                            className={GHOST_BUTTON}
                        >
                            <Plus size={16} aria-hidden /> Add a type
                        </button>
                        <p className={cn('rp-tabular text-xs', assigned > length && length > 0 ? 'text-rp-rust' : 'text-rp-muted')} role="status">
                            {assigned} of {length} {length === 1 ? 'day' : 'days'} assigned{assigned > length && length > 0 ? ` (${assigned - length} over)` : ''}
                        </p>
                    </div>
                </div>
            ) : (
                <p className="px-1 pb-2 text-xs text-rp-muted">{draft.entitlementId ? (hint?.on ?? 'Your leave for this trip comes from that type. Change its dates on the Calendar.') : (hint?.off ?? 'No leave is booked for this trip.')}</p>
            )}
        </RpSection>
    );
};

/* ------------------------------------------------------------------ */
/* Basics */
/* ------------------------------------------------------------------ */

const Basics: React.FC<{
    draft: TripDraft;
    set: SetDraft;
    users: User[];
    trips: Trip[];
    savedCompanions?: import('../../../types').TripCompanion[];
    entitlements: EntitlementType[];
    showErrors: boolean;
    autoFocus: boolean;
    brandfetchApiKey?: string;
    /** The trip as saved, when editing: its dated plan can move with new dates. */
    original?: Trip;
}> = ({ draft, set, users, trips, savedCompanions = [], entitlements, showErrors, autoFocus, brandfetchApiKey, original }) => {
    const mobile = useIsMobile();
    const [pickingIcon, setPickingIcon] = useState(false);
    const [moreOptions, setMoreOptions] = useState(!mobile || Boolean(original));
    const nameError = showErrors && !draft.name.trim() ? 'Give the trip a name.' : undefined;
    const startError = showErrors && !draft.startDate ? 'Pick a start date.' : undefined;
    const endError = draft.startDate && draft.endDate && draft.endDate < draft.startDate ? 'The trip ends before it starts.' : undefined;
    const classification = draft.classification || 'Personal';

    const statusSection = (
        <RpSection title="Status" icon={Clock}>
            <div role="group" aria-label="Status" className="flex flex-wrap gap-2 py-2">
                {STATUS_CHOICES.map(c => (
                    <RpChip key={c.status} selected={draft.status === c.status} onClick={() => set('status', c.status)} className={cn(draft.status === c.status && c.on)}>
                        <c.icon size={16} aria-hidden /> {c.label}
                    </RpChip>
                ))}
            </div>
        </RpSection>
    );
    const tripSection = (
        <RpSection title="Trip" icon={MapPin}>
            <RpField label="Name" error={nameError}>
                {id => <input id={id} value={draft.name} onChange={e => set('name', e.target.value)} className={RP_FIELD} autoComplete="off" placeholder="Summer in Lisbon" autoFocus={autoFocus} />}
            </RpField>
            <RpField label="Destination">
                {id => (
                    <PlaceField
                        id={id}
                        value={draft.destination}
                        located={Boolean(draft.coordinates)}
                        placeholder="Lisbon, Portugal"
                        onChange={text => { set('destination', text); if (draft.coordinates) set('coordinates', undefined); }}
                        onPick={(text, coordinates) => { set('destination', text); set('coordinates', coordinates); }}
                    />
                )}
            </RpField>
        </RpSection>
    );
    const datesSection = (
        <RpSection title="Dates" icon={CalendarBlank}>
            <RpField label="Start and end" error={startError || endError}>
                {id => <RpDateRangePicker label="Trip dates" id={id} value={{ start: draft.startDate, end: draft.endDate }} onChange={r => { set('startDate', r.start); set('endDate', r.end); }} />}
            </RpField>
            {original ? <ShiftPlanChoice original={original} draft={draft} /> : null}
        </RpSection>
    );
    const classificationSection = (
        <RpSection title="Classification" icon={Tag}>
            <div role="group" aria-label="Trip classification" className="flex flex-wrap gap-2 py-2">
                {TRIP_CLASSIFICATIONS.map(c => (
                    <RpChip key={c} selected={classification === c} onClick={() => set('classification', c)}>
                        {c}
                    </RpChip>
                ))}
            </div>
            <RpToggle
                label="Exclude trip costs from personal analytics"
                hint="Useful for employer-paid business trips; individual items can override this."
                checked={Boolean(draft.excludeCostsFromAnalytics)}
                onChange={v => set('excludeCostsFromAnalytics', v || undefined)}
            />
        </RpSection>
    );
    const extraSections = (
        <>
            <LoggedFlights draft={draft} set={set} brandfetchApiKey={brandfetchApiKey} />

            <RpSection title="Icon" icon={Palette}>
                <div className="flex items-center gap-3 py-2">
                    <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-rp-ink text-rp-on-ink">
                        <RpHugeicon name={draft.icon} data={draft.iconData} size={22} fallback={<Suitcase size={22} aria-hidden />} />
                    </span>
                    <button
                        type="button"
                        aria-expanded={pickingIcon}
                        onClick={() => setPickingIcon(p => !p)}
                        className="min-h-11 rounded-full bg-rp-surface px-4 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        {pickingIcon ? 'Done' : draft.icon ? 'Change icon' : 'Choose an icon'}
                    </button>
                </div>
                {pickingIcon ? <IconPicker value={draft.icon} onChange={(name, data) => { set('icon', name); set('iconData', data); }} /> : null}
            </RpSection>

            {entitlements.length > 0 ? <LeaveSection draft={draft} set={set} entitlements={entitlements} /> : null}

            <RpSection title="Who can see it" icon={draft.privacy === 'Public' ? Globe : Lock}>
                <div role="group" aria-label="Privacy" className="flex flex-wrap gap-2 py-2">
                    <RpChip selected={draft.privacy !== 'Public'} onClick={() => set('privacy', 'Private')}><Lock size={16} aria-hidden /> Private</RpChip>
                    <RpChip selected={draft.privacy === 'Public'} onClick={() => set('privacy', 'Public')}><Globe size={16} aria-hidden /> Public</RpChip>
                </div>
            </RpSection>

            <TripCompanionsSection
                users={users}
                participants={draft.participants}
                onParticipantsChange={next => set('participants', next)}
                companions={draft.companions || []}
                onCompanionsChange={next => set('companions', next)}
                trips={trips}
                savedCompanions={savedCompanions}
            />

            <RpSection title="Notes">
                <textarea aria-label="Notes" value={draft.notes} onChange={e => set('notes', e.target.value)} rows={3} className={cn(RP_FIELD, 'my-2 resize-none py-2.5')} />
            </RpSection>
        </>
    );

    if (mobile) {
        return (
            <div className="flex flex-col gap-5">
                {tripSection}
                {datesSection}
                {statusSection}
                <button
                    type="button"
                    aria-expanded={moreOptions}
                    onClick={() => setMoreOptions(o => !o)}
                    className="flex min-h-11 w-full items-center justify-between gap-2 rounded-rp-inset bg-rp-inset px-4 text-sm font-medium text-rp-ink outline-none transition-colors hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"
                >
                    <span>More options</span>
                    <CaretDown size={16} className={cn('text-rp-muted transition-transform duration-150', moreOptions && 'rotate-180')} aria-hidden />
                </button>
                {moreOptions ? (
                    <div className="flex flex-col gap-5">
                        {classificationSection}
                        {extraSections}
                    </div>
                ) : null}
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-5">
            {statusSection}
            {classificationSection}
            {tripSection}
            {datesSection}
            {extraSections}
        </div>
    );
};

/* ------------------------------------------------------------------ */
/* Shared bits of the list steps */
/* ------------------------------------------------------------------ */

const ADD_BUTTON = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none transition-opacity hover:bg-rp-ink/90 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-40';
const GHOST_BUTTON = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-rp-surface px-5 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted';

/** A row of the "added so far" list: tap it to edit, X to remove. */
const ItemRow: React.FC<{ logo: React.ReactNode; title: string; meta: string; active: boolean; onEdit: () => void; onRemove: () => void; removeLabel: string }> = ({
    logo, title, meta, active, onEdit, onRemove, removeLabel,
}) => (
    <li className={cn('flex items-center gap-2 rounded-rp-inset bg-rp-surface py-1 pr-1 pl-3', active && 'ring-2 ring-rp-ink')}>
        {logo}
        <button type="button" onClick={onEdit} aria-label={`Edit ${title}`} className="min-h-11 min-w-0 flex-1 rounded-rp-inset px-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-rp-muted">
            <span className="block truncate text-sm font-medium text-rp-ink">{title}</span>
            {meta ? <span className="block truncate text-xs text-rp-muted">{meta}</span> : null}
        </button>
        <RpIconButton label={removeLabel} tone="ghost" onClick={onRemove}><X size={18} /></RpIconButton>
    </li>
);

const FormActions: React.FC<{ editing: boolean; valid: boolean; addLabel: string; onSave: () => void; onCancel: () => void }> = ({ editing, valid, addLabel, onSave, onCancel }) => (
    <div className="mt-2 mb-1 flex flex-wrap gap-2">
        <button type="button" onClick={onSave} disabled={!valid} className={ADD_BUTTON}>
            {editing ? <><Check size={16} aria-hidden /> Save changes</> : <><Plus size={16} aria-hidden /> {addLabel}</>}
        </button>
        {editing ? <button type="button" onClick={onCancel} className={GHOST_BUTTON}>Cancel</button> : null}
    </div>
);

const modeOf = modeLook;

/** Replace item `at` (when editing) or append, and give back the new list. */
const upsert = <T,>(list: T[], at: number | null, item: T): T[] => (at === null ? [...list, item] : list.map((x, i) => (i === at ? item : x)));

const sharingMeta = (
    item: { cost?: number; paidBy?: string; excludeFromAnalytics?: boolean },
    selectedMembers: string[] | undefined,
    travellers: TripPerson[],
    draft: TripDraft,
    users: User[],
): string[] => {
    const out: string[] = [];
    if (selectedMembers !== undefined && travellers.length > 1) {
        out.push(`${selectedMembers.length} of ${travellers.length} travellers`);
    }
    if (item.paidBy) out.push(`Paid by ${personName(item.paidBy, draft, users)}`);
    if ((item.cost || 0) > 0 && isCostExcluded(item, draft)) out.push('Excluded');
    return out;
};

/* ------------------------------------------------------------------ */
/* Transport */
/* ------------------------------------------------------------------ */

const TransportStep: React.FC<{
    draft: TripDraft;
    set: SetDraft;
    users: User[];
    people: TripPerson[];
    travellers: TripPerson[];
    brandfetchApiKey?: string;
    history?: JourneyRecord[];
    commitRef?: React.MutableRefObject<(() => Partial<TripDraft> | undefined) | null>;
}> = ({ draft, set, users, people, travellers, brandfetchApiKey, history = [], commitRef }) => {
    const blank = (): Partial<Transport> => ({
        mode: 'Flight', origin: '', destination: '', departureDate: draft.startDate, departureTime: '10:00',
        arrivalDate: draft.startDate, arrivalTime: '14:00', provider: '', identifier: '', confirmationCode: '',
    });
    const [leg, setLeg] = useState<Partial<Transport>>(blank);
    const [cost, setCost] = useState('');
    const [editing, setEditing] = useState<number | null>(null);
    const [resetSeq, setResetSeq] = useState(0);
    const [estimateError, setEstimateError] = useState('');
    const list = draft.transports || [];
    const patch = (p: Partial<Transport>) => setLeg(l => ({ ...l, ...p }));
    const valid = Boolean(leg.origin?.trim() && leg.destination?.trim());
    const assist = useFlightLegAssist({
        leg,
        setLeg,
        editing: editing !== null,
        resetKey: `${editing ?? 'new'}:${resetSeq}`,
        history,
    });

    const reset = () => {
        setLeg(blank());
        setCost('');
        setEditing(null);
        setEstimateError('');
        setResetSeq(s => s + 1);
    };
    const save = (): Partial<TripDraft> | undefined => {
        if (!valid) return undefined;
        const flight = leg.mode === 'Flight';
        const origin = flight ? extractIata(leg.origin || '').toUpperCase() || leg.origin!.trim() : leg.origin!.trim();
        const destination = flight ? extractIata(leg.destination || '').toUpperCase() || leg.destination!.trim() : leg.destination!.trim();
        const arrivalDate = leg.arrivalDate || leg.departureDate;
        const duration = flight && leg.departureDate && arrivalDate
            ? (durationBetween(origin, destination, leg.departureDate, leg.departureTime || '00:00', arrivalDate, leg.arrivalTime || '00:00')
                ?? calculateDurationMinutes(origin, destination, leg.departureDate, leg.departureTime || '00:00', arrivalDate, leg.arrivalTime || '00:00')) || leg.duration
            : leg.duration;
        // Distance is worked out from the two places when it wasn't typed; empty stops are dropped.
        const distance = flight ? undefined : (leg.distance ?? (leg.originLat != null && leg.originLng != null && leg.destLat != null && leg.destLng != null
            ? Math.round(calculateDistance(leg.originLat, leg.originLng, leg.destLat, leg.destLng))
            : undefined));
        const waypoints = (leg.waypoints || []).filter(w => w.name.trim()).map(w => ({ ...w, name: w.name.trim() }));
        const next = upsert(list, editing, {
            ...leg,
            origin,
            destination,
            identifier: (leg.identifier || '').toUpperCase(),
            confirmationCode: (leg.confirmationCode || '').toUpperCase(),
            duration,
            cost: num(cost),
            distance,
            waypoints: waypoints.length ? waypoints : undefined,
        });
        set('transports', next);
        reset();
        return { transports: next };
    };
    useEffect(() => {
        if (!commitRef) return;
        commitRef.current = () => (valid ? save() : undefined);
        return () => { commitRef.current = null; };
    });
    const edit = (i: number) => { setLeg({ ...list[i] }); setCost(costText(list[i].cost)); setEditing(i); setEstimateError(''); };
    const remove = (i: number) => {
        const removed = list[i];
        let next = list.filter((_, j) => j !== i);
        // A round trip's price may sit on one leg: removing that leg hands it to a remaining leg of the same booking.
        if (removed?.cost && removed.itineraryId) {
            const k = next.findIndex(t => t.itineraryId === removed.itineraryId);
            if (k >= 0) next = next.map((t, j) => (j === k ? { ...t, cost: (t.cost || 0) + removed.cost! } : t));
        }
        set('transports', next);
        if (editing === i) reset(); else if (editing !== null && editing > i) setEditing(editing - 1);
    };

    return (
        <div className="flex flex-col gap-5">
            <LoggedFlights draft={draft} set={set} brandfetchApiKey={brandfetchApiKey} />
            {list.length > 0 ? (
                <RpSection title={`Added (${list.length})`} icon={Airplane}>
                    <ul className="flex flex-col gap-2 py-2">
                        {list.map((t, i) => {
                            const tm = modeOf(t.mode);
                            return (
                                <ItemRow
                                    key={t.id || i}
                                    active={editing === i}
                                    logo={<RpCarrierLogo provider={t.provider} identifier={t.identifier} src={t.logoUrl} fallback={tm.icon} iconClassName={tm.text} />}
                                    title={`${t.origin} → ${t.destination}`}
                                    meta={[
                                        t.provider,
                                        t.identifier,
                                        t.departureDate ? formatDate(t.departureDate, 'short') : '',
                                        t.cost != null ? formatCurrency(t.cost) : '',
                                        ...sharingMeta(t, t.passengers, travellers, draft, users),
                                    ].filter(Boolean).join(' · ') || tm.label}
                                    onEdit={() => edit(i)}
                                    onRemove={() => remove(i)}
                                    removeLabel={`Remove ${t.origin} to ${t.destination}`}
                                />
                            );
                        })}
                    </ul>
                </RpSection>
            ) : null}

            <RpSection title={editing !== null ? 'Edit transport' : list.length ? 'Add another' : 'Add a flight, train or ride'} icon={editing !== null ? Airplane : Plus}>
                <LegForm
                    leg={leg}
                    patch={patch}
                    cost={cost}
                    onCost={setCost}
                    brandfetchApiKey={brandfetchApiKey}
                    bias={draft.coordinates}
                    detailsKey={editing ?? 'new'}
                    detailsOpen={editing !== null && Boolean(leg.waypoints?.length)}
                    omit={assist.flight ? ['identifier', 'departureDate'] : []}
                    lead={assist.flight ? (
                        <FlightLookupLead
                            leg={leg}
                            patch={patch}
                            lookup={assist.lookup}
                            appliedIndex={assist.appliedIndex}
                            onUse={assist.useCandidate}
                            editing={editing !== null}
                            logged={assist.logged}
                            onUseLogged={assist.useLogged}
                            brandfetchApiKey={brandfetchApiKey}
                        />
                    ) : undefined}
                />
                {assist.canEstimate ? (
                    <button
                        type="button"
                        onClick={() => {
                            const r = assist.estimate();
                            setEstimateError(r.ok ? '' : r.error);
                        }}
                        className="mt-1 inline-flex min-h-11 items-center gap-2 self-start rounded-full bg-rp-inset px-4 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        Estimate arrival time
                    </button>
                ) : null}
                {estimateError ? <p role="alert" className="text-sm text-rp-rust">{estimateError}</p> : null}
                <ItemSharingFields
                    travellers={travellers}
                    people={people}
                    selectedMembers={leg.passengers}
                    onSelectedMembersChange={next => patch({ passengers: next })}
                    membersLabel={assist.flight ? "Who's flying" : "Who's travelling"}
                    paidBy={leg.paidBy}
                    onPaidByChange={next => patch({ paidBy: next })}
                    excludeFromAnalytics={leg.excludeFromAnalytics}
                    onExcludeChange={next => patch({ excludeFromAnalytics: next })}
                    trip={draft}
                />
                <FormActions editing={editing !== null} valid={valid} addLabel="Add transport" onSave={save} onCancel={reset} />
            </RpSection>
        </div>
    );
};

/* ------------------------------------------------------------------ */
/* Stays */
/* ------------------------------------------------------------------ */

const StaysStep: React.FC<{
    draft: TripDraft;
    set: SetDraft;
    users: User[];
    people: TripPerson[];
    travellers: TripPerson[];
    brandfetchApiKey?: string;
    commitRef?: React.MutableRefObject<(() => Partial<TripDraft> | undefined) | null>;
}> = ({ draft, set, users, people, travellers, brandfetchApiKey, commitRef }) => {
    const blank = (): Partial<Accommodation> => ({
        name: '', type: 'Hotel', address: draft.destination, checkInDate: draft.startDate, checkInTime: '15:00',
        checkOutDate: draft.endDate || draft.startDate, checkOutTime: '11:00', confirmationCode: '',
    });
    const [stay, setStay] = useState<Partial<Accommodation>>(blank);
    const [cost, setCost] = useState('');
    const [editing, setEditing] = useState<number | null>(null);
    const list = draft.stays || [];
    const patch = (p: Partial<Accommodation>) => setStay(s => ({ ...s, ...p }));
    const valid = Boolean(stay.name?.trim());

    const reset = () => { setStay(blank()); setCost(''); setEditing(null); };
    const save = (): Partial<TripDraft> | undefined => {
        if (!valid) return undefined;
        const next = upsert(list, editing, { ...stay, name: stay.name!.trim(), cost: num(cost) });
        set('stays', next);
        reset();
        return { stays: next };
    };
    useEffect(() => {
        if (!commitRef) return;
        commitRef.current = () => (valid ? save() : undefined);
        return () => { commitRef.current = null; };
    });
    const edit = (i: number) => { setStay({ ...list[i] }); setCost(costText(list[i].cost)); setEditing(i); };
    const remove = (i: number) => { set('stays', list.filter((_, j) => j !== i)); if (editing === i) reset(); else if (editing !== null && editing > i) setEditing(editing - 1); };

    return (
        <div className="flex flex-col gap-5">
            {list.length > 0 ? (
                <RpSection title={`Added (${list.length})`} icon={Bed}>
                    <ul className="flex flex-col gap-2 py-2">
                        {list.map((a, i) => (
                            <ItemRow
                                key={a.id || i}
                                active={editing === i}
                                logo={<RpLogo name={a.name} src={a.logoUrl} brandfetchApiKey={brandfetchApiKey} fallback={stayIcon(a.type)} iconClassName={STAY_ACCENT} />}
                                title={a.name || 'Stay'}
                                meta={[
                                    a.type,
                                    a.checkInDate && a.checkOutDate ? `${formatDate(a.checkInDate, 'short')} – ${formatDate(a.checkOutDate, 'short')}` : '',
                                    a.cost != null ? formatCurrency(a.cost) : '',
                                    ...sharingMeta(a, a.participants, travellers, draft, users),
                                ].filter(Boolean).join(' · ')}
                                onEdit={() => edit(i)}
                                onRemove={() => remove(i)}
                                removeLabel={`Remove ${a.name}`}
                            />
                        ))}
                    </ul>
                </RpSection>
            ) : null}

            <RpSection title={editing !== null ? 'Edit stay' : list.length ? 'Add another' : 'Add a place to stay'} icon={editing !== null ? Bed : Plus}>
                <RpField label="Name">
                    {id => (
                        <div className="flex items-center gap-2">
                            <RpLogo name={stay.name} src={stay.logoUrl} brandfetchApiKey={brandfetchApiKey} fallback={stayIcon(stay.type)} iconClassName={STAY_ACCENT} />
                            <input id={id} value={stay.name} onChange={e => patch({ name: e.target.value })} className={RP_FIELD} placeholder="Hotel Avenida" autoComplete="off" />
                        </div>
                    )}
                </RpField>
                <div role="group" aria-label="Type of stay" className="flex flex-wrap gap-2 py-2">
                    {STAY_TYPES.map(t => <RpChip key={t} selected={stay.type === t} onClick={() => patch({ type: t })}>{t}</RpChip>)}
                </div>
                <RpField label="Address">{id => <input id={id} value={stay.address} onChange={e => patch({ address: e.target.value })} className={RP_FIELD} autoComplete="off" />}</RpField>
                <PlaceLinkField placeId={stay.placeId} seed={{ name: stay.name || '', category: 'stay' }} onChange={placeId => patch({ placeId })} />
                <div className="grid gap-x-3 sm:grid-cols-2">
                    <div className="sm:col-span-2"><RpField label="Check-in and check-out">{id => <RpDateRangePicker label="Check-in and check-out" id={id} value={{ start: stay.checkInDate, end: stay.checkOutDate }} onChange={r => patch({ checkInDate: r.start, checkOutDate: r.end })} clearable />}</RpField></div>
                    <RpField label="Check-in time">{id => <input id={id} type="time" value={stay.checkInTime} onChange={e => patch({ checkInTime: e.target.value })} className={DATE} />}</RpField>
                    <RpField label="Check-out time">{id => <input id={id} type="time" value={stay.checkOutTime} onChange={e => patch({ checkOutTime: e.target.value })} className={DATE} />}</RpField>
                    <RpField label="Confirmation">{id => <input id={id} value={stay.confirmationCode} onChange={e => patch({ confirmationCode: e.target.value })} className={RP_FIELD} autoComplete="off" />}</RpField>
                    <RpField label="Cost">{id => <input id={id} inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} className={cn(RP_FIELD, 'rp-tabular')} placeholder="0" autoComplete="off" />}</RpField>
                </div>
                <ItemSharingFields
                    travellers={travellers}
                    people={people}
                    selectedMembers={stay.participants}
                    onSelectedMembersChange={next => patch({ participants: next })}
                    membersLabel="Who's staying"
                    paidBy={stay.paidBy}
                    onPaidByChange={next => patch({ paidBy: next })}
                    excludeFromAnalytics={stay.excludeFromAnalytics}
                    onExcludeChange={next => patch({ excludeFromAnalytics: next })}
                    trip={draft}
                />
                <FormActions editing={editing !== null} valid={valid} addLabel="Add stay" onSave={save} onCancel={reset} />
            </RpSection>
        </div>
    );
};

/* ------------------------------------------------------------------ */
/* Activities (editing only) */
/* ------------------------------------------------------------------ */

const ActivitiesStep: React.FC<{
    draft: TripDraft;
    set: SetDraft;
    users: User[];
    people: TripPerson[];
    travellers: TripPerson[];
    commitRef?: React.MutableRefObject<(() => Partial<TripDraft> | undefined) | null>;
}> = ({ draft, set, users, people, travellers, commitRef }) => {
    const blank = (): Partial<Activity> => ({ title: '', type: 'Activity', date: draft.startDate, time: '10:00', location: '', description: '' });
    const [item, setItem] = useState<Partial<Activity>>(blank);
    const [cost, setCost] = useState('');
    const [editing, setEditing] = useState<number | null>(null);
    const list = draft.activities || [];
    const patch = (p: Partial<Activity>) => setItem(a => ({ ...a, ...p }));
    const valid = Boolean(item.title?.trim());

    const reset = () => { setItem(blank()); setCost(''); setEditing(null); };
    const save = (): Partial<TripDraft> | undefined => {
        if (!valid) return undefined;
        const next = upsert(list, editing, { ...item, title: item.title!.trim(), cost: num(cost) });
        set('activities', next);
        reset();
        return { activities: next };
    };
    useEffect(() => {
        if (!commitRef) return;
        commitRef.current = () => (valid ? save() : undefined);
        return () => { commitRef.current = null; };
    });
    const edit = (i: number) => { setItem({ ...list[i] }); setCost(costText(list[i].cost)); setEditing(i); };
    const remove = (i: number) => { set('activities', list.filter((_, j) => j !== i)); if (editing === i) reset(); else if (editing !== null && editing > i) setEditing(editing - 1); };

    return (
        <div className="flex flex-col gap-5">
            {list.length > 0 ? (
                <RpSection title={`Added (${list.length})`} icon={CalendarBlank}>
                    <ul className="flex flex-col gap-2 py-2">
                        {list.map((a, i) => (
                            <ItemRow
                                key={a.id || i}
                                active={editing === i}
                                logo={<span className="flex size-9 shrink-0 items-center justify-center rounded-[10px] bg-white"><CalendarBlank size={16} className="text-rp-muted" aria-hidden /></span>}
                                title={a.title || 'Activity'}
                                meta={[
                                    a.date ? formatDate(a.date, 'short') : '',
                                    a.time,
                                    a.location,
                                    a.cost != null && a.cost > 0 ? formatCurrency(a.cost) : '',
                                    ...sharingMeta(a, a.participants, travellers, draft, users),
                                ].filter(Boolean).join(' · ')}
                                onEdit={() => edit(i)}
                                onRemove={() => remove(i)}
                                removeLabel={`Remove ${a.title}`}
                            />
                        ))}
                    </ul>
                </RpSection>
            ) : null}

            <RpSection title={editing !== null ? 'Edit activity' : list.length ? 'Add another' : 'Add an activity'} icon={editing !== null ? CalendarBlank : Plus}>
                <RpField label="Title">{id => <input id={id} value={item.title} onChange={e => patch({ title: e.target.value })} className={RP_FIELD} placeholder="Tea ceremony" autoComplete="off" />}</RpField>
                <div role="group" aria-label="Type of activity" className="flex flex-wrap gap-2 py-2">
                    {ACTIVITY_TYPES.map(t => <RpChip key={t} selected={item.type === t} onClick={() => patch({ type: t })}>{t}</RpChip>)}
                </div>
                <div className="grid gap-x-3 sm:grid-cols-2">
                    <RpField label="Date">{id => <RpDatePicker label="Date" id={id} value={item.date} onChange={v => patch({ date: v })} clearable />}</RpField>
                    <RpField label="Time">{id => <input id={id} type="time" value={item.time} onChange={e => patch({ time: e.target.value })} className={DATE} />}</RpField>
                    <RpField label="Where">{id => <input id={id} value={item.location} onChange={e => patch({ location: e.target.value })} className={RP_FIELD} autoComplete="off" />}</RpField>
                    <RpField label="Cost">{id => <input id={id} inputMode="decimal" value={cost} onChange={e => setCost(e.target.value)} className={cn(RP_FIELD, 'rp-tabular')} placeholder="0" autoComplete="off" />}</RpField>
                </div>
                <PlaceLinkField
                    placeId={item.placeId}
                    seed={{ name: item.title || item.location || '', lat: item.coordinates?.lat, lon: item.coordinates?.lng, countryCode: item.coordinates?.countryCode || undefined }}
                    onChange={placeId => patch({ placeId })}
                />
                <ItemSharingFields
                    travellers={travellers}
                    people={people}
                    selectedMembers={item.participants}
                    onSelectedMembersChange={next => patch({ participants: next })}
                    membersLabel="Who's joining"
                    paidBy={item.paidBy}
                    onPaidByChange={next => patch({ paidBy: next })}
                    excludeFromAnalytics={item.excludeFromAnalytics}
                    onExcludeChange={next => patch({ excludeFromAnalytics: next })}
                    trip={draft}
                />
                <RpField label="Notes">{id => <textarea id={id} value={item.description} onChange={e => patch({ description: e.target.value })} rows={2} className={cn(RP_FIELD, 'resize-none py-2.5')} />}</RpField>
                <FormActions editing={editing !== null} valid={valid} addLabel="Add activity" onSave={save} onCancel={reset} />
            </RpSection>
        </div>
    );
};

/* ------------------------------------------------------------------ */
/* The sheet */
/* ------------------------------------------------------------------ */

const CREATE_STEPS = ['Basics', 'Transport', 'Stays'] as const;
const EDIT_STEPS = ['Basics', 'Transport', 'Stays', 'Activities'] as const;

const Stepper: React.FC<{ labels: readonly string[]; step: number; reached: number; onGo: (i: number) => void; numbered: boolean }> = ({ labels, step, reached, onGo, numbered }) => (
    <ol aria-label="Steps" className={cn('mb-5 flex items-center', numbered ? 'gap-2' : 'gap-1 sm:gap-2')}>
        {labels.map((label, i) => {
            const done = numbered && i < step;
            const active = i === step;
            return (
                <li key={label} className="flex min-w-0 flex-1 items-center">
                    <button
                        type="button"
                        aria-current={active ? 'step' : undefined}
                        disabled={i > reached}
                        onClick={() => onGo(i)}
                        className={cn(
                            'flex min-h-11 w-full min-w-0 items-center justify-center gap-2 rounded-full text-sm font-medium outline-none', numbered ? 'px-3' : 'px-1.5 sm:px-3', ' transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted',
                            active ? 'bg-rp-ink text-rp-on-ink' : done ? 'bg-rp-green text-rp-paper' : 'bg-rp-inset text-rp-muted',
                            i > reached && 'opacity-60'
                        )}
                    >
                        {numbered ? (
                            <span className={cn('rp-tabular flex size-5 shrink-0 items-center justify-center rounded-full text-2xs font-semibold', active ? 'bg-rp-on-ink text-rp-ink' : done ? 'bg-rp-paper text-rp-green' : 'bg-rp-line text-rp-muted')}>
                                {done ? <Check size={12} aria-hidden /> : i + 1}
                            </span>
                        ) : null}
                        <span className="truncate">{label}</span>
                    </button>
                </li>
            );
        })}
    </ol>
);

export const TripSheet: React.FC<{
    target: TripSheetTarget | null;
    trips?: Trip[];
    users: User[];
    savedCompanions?: import('../../../types').TripCompanion[];
    entitlements: EntitlementType[];
    currentUserId?: string;
    brandfetchApiKey?: string;
    /** The traveller's leave entry linked to a trip, shown in the Leave section. */
    linkedLeaveOf?: (trip: Trip) => LeaveEntry | undefined;
    onClose: () => void;
    onSave: (draft: TripDraft, trip?: Trip) => Promise<void>;
    onDelete: (trip: Trip) => void;
    onOpenTrip: (trip: Trip) => void;
}> = ({ target, trips = [], users, savedCompanions = [], entitlements, currentUserId, brandfetchApiKey, linkedLeaveOf, onClose, onSave, onDelete, onOpenTrip }) => {
    const [draft, setDraft] = useState<TripDraft>(() => emptyDraft('Planning'));
    const [touched, setTouched] = useState(false);
    const [step, setStep] = useState(0);
    const [reached, setReached] = useState(0);
    const adoptionAttempt = useRef<{ draft: string; id: string } | null>(null);
    const commitStepRef = useRef<(() => Partial<TripDraft> | undefined) | null>(null);
    const flightHistory = useMemo<JourneyRecord[]>(
        () => trips.flatMap(trip => (trip.transports || []).filter(isFlightLeg).map(flight => ({ flight, trip }))),
        [trips],
    );
    const people = useMemo(() => tripAllPeople(draft, users), [draft.participants, draft.companions, users]);
    const travellers = useMemo(() => tripTravellers(draft, users), [draft.participants, draft.companions, users]);

    useEffect(() => {
        if (!target) return;
        adoptionAttempt.current = null;
        setTouched(false);
        setStep(target.kind === 'edit' ? target.step ?? 0 : 0);
        setReached(target.kind === 'edit' ? EDIT_STEPS.length - 1 : 0);
        setDraft(target.kind === 'edit'
            ? draftOf(target.trip, linkedLeaveOf?.(target.trip))
            : { ...emptyDraft(BUCKET_STATUS[target.bucket]), ...target.prefill, participants: currentUserId ? [currentUserId] : [] });
    }, [target, currentUserId]);

    if (!target) return <RpSheet open={false} onClose={onClose} title="">{null}</RpSheet>;
    const editing = target.kind === 'edit' ? target.trip : undefined;
    const set: SetDraft = (key, value) => setDraft(d => ({ ...d, [key]: value }));

    const endError = Boolean(draft.startDate && draft.endDate && draft.endDate < draft.startDate);
    const basicsValid = Boolean(draft.name.trim() && draft.startDate && !endError);

    const go = (i: number) => {
        if (i > 0 && !basicsValid) { setTouched(true); setStep(0); return; }
        if (step > 0 && i !== step) commitStepRef.current?.();
        setStep(i);
        setReached(r => Math.max(r, i));
    };

    const save = async () => {
        setTouched(true);
        if (!basicsValid) { setStep(0); throw new Error('invalid'); }
        const stepPatch = step > 0 ? commitStepRef.current?.() : undefined;
        const submitted = { ...draft, ...stepPatch };
        if (submitted.adoptedFlightIds?.length) {
            const signature = JSON.stringify(submitted);
            if (adoptionAttempt.current?.draft !== signature) {
                adoptionAttempt.current = { draft: signature, id: crypto.randomUUID() };
            }
            submitted.adoptionId = adoptionAttempt.current.id;
        }
        await onSave(submitted, editing);
        onClose();
    };

    const pane = (
        <>
            {step === 0 ? (
                <Basics
                    draft={draft}
                    set={set}
                    users={users}
                    trips={trips}
                    savedCompanions={savedCompanions}
                    entitlements={entitlements}
                    showErrors={touched}
                    autoFocus={!editing}
                    brandfetchApiKey={brandfetchApiKey}
                    original={editing}
                />
            ) : null}
            {step === 1 ? <TransportStep draft={draft} set={set} users={users} people={people} travellers={travellers} brandfetchApiKey={brandfetchApiKey} history={flightHistory} commitRef={commitStepRef} /> : null}
            {step === 2 ? <StaysStep draft={draft} set={set} users={users} people={people} travellers={travellers} brandfetchApiKey={brandfetchApiKey} commitRef={commitStepRef} /> : null}
            {step === 3 && editing ? <ActivitiesStep draft={draft} set={set} users={users} people={people} travellers={travellers} commitRef={commitStepRef} /> : null}
        </>
    );

    if (editing) {
        return (
            <RpSheet
                open
                onClose={onClose}
                title={editing.name}
                width={460}
                subtitle={(
                    <button type="button" onClick={() => onOpenTrip(editing)} className="inline-flex min-h-11 items-center gap-1 rounded-full text-sm text-rp-ink underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-rp-muted">
                        Open trip <ArrowUpRight size={14} aria-hidden />
                    </button>
                )}
                footer={
                    <>
                        <HoldButton onHoldComplete={() => onDelete(editing)} resetAfter={0}>Hold to delete</HoldButton>
                        <ParticleButton onClick={save} pendingLabel="Saving" successLabel="Saved" errorLabel="Check the details">Save</ParticleButton>
                    </>
                }
            >
                <Stepper labels={EDIT_STEPS} step={step} reached={reached} onGo={go} numbered={false} />
                {pane}
            </RpSheet>
        );
    }

    const last = step === CREATE_STEPS.length - 1;
    return (
        <RpSheet
            open
            onClose={onClose}
            title="New trip"
            subtitle={`Step ${step + 1} of ${CREATE_STEPS.length}${step > 0 ? ' · optional' : ''}`}
            width={460}
            footer={
                <>
                    {step > 0 ? (
                        <button type="button" onClick={() => go(step - 1)} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-inset px-5 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">
                            <ArrowLeft size={16} aria-hidden /> Back
                        </button>
                    ) : <span />}
                    {last ? (
                        <ParticleButton onClick={save} pendingLabel="Creating" successLabel="Created" errorLabel="Check the details">Create trip</ParticleButton>
                    ) : (
                        <button type="button" onClick={() => go(step + 1)} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none hover:bg-rp-ink/90 focus-visible:ring-2 focus-visible:ring-rp-muted">
                            Next <ArrowRight size={16} aria-hidden />
                        </button>
                    )}
                </>
            }
        >
            <Stepper labels={CREATE_STEPS} step={step} reached={reached} onGo={go} numbered />
            {pane}
        </RpSheet>
    );
};

/** Dropping a trip on the Delete zone ends here: a permanent delete always needs a hold. */
export const DeleteTripSheet: React.FC<{ trip: Trip | null; onClose: () => void; onConfirm: (trip: Trip) => void }> = ({ trip, onClose, onConfirm }) => (
    <RpSheet
        open={Boolean(trip)}
        onClose={onClose}
        title={trip ? `Delete ${trip.name}?` : ''}
        footer={
            trip ? (
                <>
                    <button type="button" onClick={onClose} className="inline-flex min-h-11 items-center rounded-full bg-rp-inset px-5 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">
                        Keep trip
                    </button>
                    <HoldButton onHoldComplete={() => onConfirm(trip)} resetAfter={0}>Hold to delete</HoldButton>
                </>
            ) : null
        }
    >
        <p className="text-sm text-rp-muted">Its stays, activities and packing list go with it. This can't be undone. To keep it, archive it instead.</p>
    </RpSheet>
);
