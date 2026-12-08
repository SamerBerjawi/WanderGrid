// Moving a whole trip to other dates: when the trip's start date changes, everything planned on it can move by the same
// number of days, so a plan does not have to be made again. Pure; dates are ISO days and all arithmetic is in UTC.
import type { Accommodation, Activity, LeaveEntry, ProposalOperation, Transport, Trip, User } from '../types';
import { shiftDate } from './tripItinerary';
import { moveLeave } from './leaveEntry';
import { fieldOperations, PROPOSAL_TTL_MS, setAt, type Proposal, type ProposalConflict } from './proposal';

/** Whole days from one ISO date to another (negative when earlier); 0 when either is missing. */
export const daysBetween = (from: string | undefined, to: string | undefined): number => {
    if (!from || !to) return 0;
    const a = Date.parse(`${from.slice(0, 10)}T00:00:00Z`), b = Date.parse(`${to.slice(0, 10)}T00:00:00Z`);
    return Number.isNaN(a) || Number.isNaN(b) ? 0 : Math.round((b - a) / 86_400_000);
};

const move = (date: string | undefined, days: number) => (date ? shiftDate(date, days) : date);

/**
 * A leg on other dates. What was recorded on the day it was flown (actual times, gates, aircraft, the flown track,
 * the live-data mark) is dropped, because it belongs to the old day; the booking itself is kept.
 */
export const shiftTransport = <T extends Partial<Transport>>(t: T, days: number): T => {
    if (!days) return t;
    const { actualDepartureTime: _a, actualArrivalTime: _b, departureGate: _c, arrivalGate: _d, tailNumber: _e, track: _f, liveDataSource: _g, ...rest } = t;
    return { ...rest, departureDate: move(t.departureDate, days), arrivalDate: move(t.arrivalDate, days) } as T;
};

export const shiftStay = <T extends Partial<Accommodation>>(a: T, days: number): T =>
    (days ? { ...a, checkInDate: move(a.checkInDate, days), checkOutDate: move(a.checkOutDate, days) } : a);

export const shiftActivity = <T extends Partial<Activity>>(a: T, days: number): T => (days && a.date ? { ...a, date: move(a.date, days) } : a);

/**
 * The parts of a trip the trip form does not edit item by item: its stops, the plan's days, stays and day trips, and
 * the days marked as not counted. Legs, stays and activities are moved with the functions above.
 */
export const shiftTripPlan = (trip: Trip, days: number): Pick<Trip, 'locations' | 'plan' | 'excludedDates'> => {
    if (!days) return { locations: trip.locations, plan: trip.plan, excludedDates: trip.excludedDates };
    const plan = trip.plan
        ? {
            ...trip.plan,
            ...(trip.plan.days ? { days: trip.plan.days.map(d => ({ ...d, date: shiftDate(d.date, days) })) } : {}),
            ...(trip.plan.stays ? { stays: trip.plan.stays.map(s => ({ ...s, checkIn: shiftDate(s.checkIn, days), checkOut: shiftDate(s.checkOut, days) })) } : {}),
            ...(trip.plan.dayTrips ? { dayTrips: trip.plan.dayTrips.map(d => ({ ...d, date: shiftDate(d.date, days) })) } : {}),
        }
        : trip.plan;
    return {
        locations: trip.locations?.map(l => ({ ...l, startDate: move(l.startDate, days)!, endDate: move(l.endDate, days)! })),
        plan,
        excludedDates: trip.excludedDates?.map(d => shiftDate(d, days)),
    };
};

/** A whole trip moved by `days`: its dates and everything dated on it. Spending already logged keeps its own dates. */
export const shiftTrip = (trip: Trip, days: number): Trip => {
    if (!days) return trip;
    return {
        ...trip,
        startDate: shiftDate(trip.startDate, days),
        endDate: trip.endDate ? shiftDate(trip.endDate, days) : trip.endDate,
        transports: trip.transports?.map(t => shiftTransport(t, days)),
        accommodations: trip.accommodations?.map(a => shiftStay(a, days)),
        activities: trip.activities?.map(a => shiftActivity(a, days)),
        ...shiftTripPlan(trip, days),
    };
};

/** How much of a trip has dates of its own, for the form's "move the plan too" line. */
export const datedItems = (trip: Pick<Trip, 'transports' | 'accommodations' | 'activities' | 'locations' | 'plan'>) => ({
    legs: (trip.transports || []).filter(t => t.departureDate).length,
    stays: (trip.accommodations || []).filter(a => a.checkInDate).length,
    activities: (trip.activities || []).filter(a => a.date).length,
    days: (trip.plan?.days || []).length,
    stops: (trip.locations || []).filter(l => l.startDate).length,
});

/* ---------------------------------------------------------------- WG-10: shifting as a proposal (C-03, C-04, D-25) */

/** Why an item keeps its date unless the member chooses to move it (C-03). */
export type FixedReason = 'locked' | 'booked' | 'reference' | 'number' | 'time' | 'approved';

export const FIXED_TEXT: Record<FixedReason, string> = {
    locked: 'you locked it',
    booked: 'it is booked',
    reference: 'it has a booking reference',
    number: 'it has a service number',
    time: 'it has a set time',
    approved: 'it is approved',
};

const filled = (v: unknown) => typeof v === 'string' ? v.trim() !== '' : v != null;

/**
 * C-03: an item is fixed when it is locked, booked or paid, or has a booking reference, a service number or a clock
 * time. An item the plan marks unbooked (or a candidate) is flexible whatever else it has, and so is a time the plan
 * marks tentative or unscheduled.
 */
type Dated = { plan?: Activity['plan']; bookingStatus?: string; confirmationCode?: string; identifier?: string; departureTime?: string; checkInTime?: string; time?: string };

export const fixedReason = (kind: 'leg' | 'stay' | 'activity', item: Dated): FixedReason | undefined => {
    const plan = item.plan;
    if (plan?.locked) return 'locked';
    if (plan?.bookingStatus === 'booked' || plan?.bookingStatus === 'paid') return 'booked';
    if (plan?.bookingStatus === 'unbooked' || plan?.bookingStatus === 'candidate') return undefined;
    if (kind === 'leg' && item.bookingStatus === 'booked') return 'booked';
    if (kind === 'leg' && item.bookingStatus && item.bookingStatus !== 'booked') return undefined;
    if (filled(item.confirmationCode)) return 'reference';
    if (kind === 'leg' && filled(item.identifier)) return 'number';
    const loose = plan?.timeStatus === 'tentative' || plan?.timeStatus === 'unscheduled';
    const time = kind === 'leg' ? item.departureTime : kind === 'stay' ? item.checkInTime : item.time;
    if (!loose && filled(time)) return 'time';
    return undefined;
};

export type ShiftItemKind = 'leg' | 'stay' | 'activity' | 'leave';

/** One row of the preview: something with dates of its own that moves or stays. */
export interface ShiftItem {
    key: string;
    kind: ShiftItemKind;
    label: string;
    /** Its first date now and after the move (the same when it stays). */
    from: string;
    to: string;
    fixed?: FixedReason;
    move: boolean;
}

export interface ShiftInput {
    trip: Trip;
    /** Whole days, negative for earlier. */
    days: number;
    /** Move the trip's own start and end too (the trip page). False after the trip form already moved them. */
    moveTripDates: boolean;
    /** Leave entries (only those linked to this trip are read). */
    leave: LeaveEntry[];
    users: Pick<User, 'id' | 'name' | 'leaveApproval'>[];
    /** The member's choice per item key, over the default (flexible moves, fixed stays). */
    choices?: Record<string, boolean>;
    /** Items that move by default but should not (re-dated in the same edit); a choice still wins. */
    keep?: string[];
    /** Today, ISO, for the "lands in the past" check. */
    today: string;
    now: number;
    id: string;
}

export interface ShiftPreview {
    proposal: Proposal;
    items: ShiftItem[];
    /** Planned days, stops and the like that move with the trip, as counts. */
    alongside: { days: number; stops: number };
    after: Trip;
}

const DAY = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00Z`);
export const dayText = (iso: string) => (iso ? DAY(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' }) : '');
const monthText = (iso: string) => DAY(iso).toLocaleDateString('en-GB', { month: 'long', timeZone: 'UTC' });

export const legLabel = (t: Partial<Transport>) => {
    const what = [t.mode || 'Leg', t.identifier].filter(filled).join(' ');
    return t.origin && t.destination ? `${what}, ${t.origin} to ${t.destination}` : what;
};

/** Minutes east of UTC in `tz` at the given local day and time; undefined when the zone is unknown. */
export const zoneOffset = (tz: string, date: string, time = '12:00'): number | undefined => {
    try {
        const at = new Date(`${date}T${/^\d{2}:\d{2}/.test(time) ? time.slice(0, 5) : '12:00'}:00Z`);
        const name = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'longOffset' }).formatToParts(at).find(p => p.type === 'timeZoneName')?.value || '';
        const m = /GMT(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(name);
        if (!m) return undefined;
        return m[1] ? (m[1] === '-' ? -1 : 1) * (Number(m[2]) * 60 + Number(m[3] || 0)) : 0;
    } catch { return undefined; }
};

/** A leg's time in the air or on the road from its local times and zones, in minutes; undefined when not knowable. */
export const legMinutes = (t: Partial<Transport>): number | undefined => {
    if (!t.departureDate || !t.arrivalDate || !t.departureTime || !t.arrivalTime) return undefined;
    const depTz = t.departureTimezone, arrTz = t.arrivalTimezone || t.departureTimezone;
    if (!depTz || !arrTz) return undefined;
    const a = zoneOffset(depTz, t.departureDate, t.departureTime), b = zoneOffset(arrTz, t.arrivalDate, t.arrivalTime);
    if (a == null || b == null) return undefined;
    const dep = Date.parse(`${t.departureDate}T${t.departureTime.slice(0, 5)}:00Z`) - a * 60_000;
    const arr = Date.parse(`${t.arrivalDate}T${t.arrivalTime.slice(0, 5)}:00Z`) - b * 60_000;
    return Number.isNaN(dep) || Number.isNaN(arr) ? undefined : Math.round((arr - dep) / 60_000);
};

const nightsOf = (trip: Trip): string[] => {
    const out: string[] = [];
    const end = trip.endDate || trip.startDate;
    for (let d = trip.startDate; d && d < end && out.length < 400; d = shiftDate(d, 1)) out.push(d);
    return out;
};

/** Relative night index (from the trip start) of nights with no stay, and with two or more stays. */
const stayCover = (trip: Trip) => {
    const nights = nightsOf(trip);
    const count = nights.map(n => (trip.accommodations || []).filter(a => a.checkInDate && a.checkOutDate && a.checkInDate <= n && n < a.checkOutDate).length);
    return { nights, gaps: new Set(count.flatMap((c, i) => (c === 0 ? [i] : []))), doubles: new Set(count.flatMap((c, i) => (c > 1 ? [i] : []))) };
};

const clock = (time?: string) => (time && /^\d{2}:\d{2}/.test(time) ? time.slice(0, 5) : '');
const stamp = (date?: string, time?: string) => `${date || ''}T${clock(time) || '00:00'}`;
/** True when the first moment is after the second; with a time unknown on either side, only a later day counts. */
const later = (d1?: string, t1?: string, d2?: string, t2?: string) =>
    (clock(t1) && clock(t2) ? stamp(d1, t1) > stamp(d2, t2) : (d1 || '') > (d2 || ''));

/** Pairs of legs where one arrives after the next one leaves, by local clock time. */
const badSequence = (trip: Trip): Map<string, string> => {
    const legs = (trip.transports || []).filter(t => t.departureDate).sort((a, b) => stamp(a.departureDate, a.departureTime).localeCompare(stamp(b.departureDate, b.departureTime)));
    const out = new Map<string, string>();
    for (let i = 1; i < legs.length; i++) {
        const prev = legs[i - 1], next = legs[i];
        if (prev.itineraryId && prev.itineraryId === next.itineraryId && prev.isLayover) continue;
        if (later(prev.arrivalDate || prev.departureDate, prev.arrivalTime, next.departureDate, next.departureTime)) out.set(`${prev.id}|${next.id}`, `${legLabel(prev)} arrives after ${legLabel(next)} leaves.`);
    }
    return out;
};

const outsideOf = (trip: Trip): Map<string, string> => {
    const start = trip.startDate, end = trip.endDate || trip.startDate;
    const out = new Map<string, string>();
    const off = (d?: string) => Boolean(d && start && (d < start || d > end));
    (trip.transports || []).forEach(t => { if (off(t.departureDate)) out.set(`leg:${t.id}`, legLabel(t)); });
    (trip.accommodations || []).forEach(a => { if (off(a.checkInDate) || off(a.checkOutDate)) out.set(`stay:${a.id}`, a.name); });
    (trip.activities || []).forEach(a => { if (off(a.date)) out.set(`activity:${a.id}`, a.title); });
    return out;
};

/**
 * WG-10: moving a trip (or, after the trip form moved its dates, everything on it) by whole days, as a proposal to
 * preview. Flexible items move; fixed ones (C-03) and approved leave stay unless the member ticks them. The checks
 * compare before and after and report only what the move makes worse.
 */
export const planShift = (input: ShiftInput): ShiftPreview => {
    const { trip, days, moveTripDates, choices = {}, keep = [] } = input;
    const ops: ProposalOperation[] = [];
    const items: ShiftItem[] = [];
    const conflicts: ProposalConflict[] = [];
    const decide = (key: string, fixed?: FixedReason) => (key in choices ? choices[key] : !fixed && !keep.includes(key));

    if (days && moveTripDates) {
        ops.push(...fieldOperations('trip', trip.id, [], { startDate: trip.startDate, endDate: trip.endDate }, { startDate: shiftDate(trip.startDate, days), endDate: trip.endDate ? shiftDate(trip.endDate, days) : trip.endDate }, 'Trip dates'));
    }
    const plan = days ? shiftTripPlan(trip, days) : { locations: trip.locations, plan: trip.plan, excludedDates: trip.excludedDates };
    let alongside = { days: 0, stops: 0 };
    if (days) {
        (trip.locations || []).forEach((l, i) => ops.push(...fieldOperations('trip', trip.id, ['locations', { id: l.id }], { startDate: l.startDate, endDate: l.endDate }, { startDate: plan.locations![i].startDate, endDate: plan.locations![i].endDate }, l.name || 'Stop')));
        (['days', 'stays', 'dayTrips'] as const).forEach(part => {
            (trip.plan?.[part] || []).forEach((row, i) => ops.push(...fieldOperations('trip', trip.id, ['plan', part, i], row as object, (plan.plan![part] as object[])[i], part === 'days' ? 'Planned day' : part === 'stays' ? 'Stay plan' : 'Day trip')));
        });
        if (trip.excludedDates?.length) ops.push({ record: 'trip', recordId: trip.id, path: ['excludedDates'], before: trip.excludedDates, after: plan.excludedDates, label: 'Days not counted' });
        alongside = { days: (trip.plan?.days || []).length + (trip.plan?.dayTrips || []).length, stops: (trip.locations || []).length };
    }

    const addItem = <T extends { id: string }>(kind: 'leg' | 'stay' | 'activity', list: 'transports' | 'accommodations' | 'activities', item: T, label: string, first: (x: T) => string | undefined, shifted: (x: T) => T) => {
        if (!first(item)) return;
        const key = `${kind}:${item.id}`;
        const fixed = fixedReason(kind, item as Dated);
        const move = Boolean(days) && decide(key, fixed);
        const after = move ? shifted(item) : item;
        items.push({ key, kind, label, from: first(item)!, to: first(after)!, ...(fixed ? { fixed } : {}), move });
        if (move) ops.push(...fieldOperations('trip', trip.id, [list, { id: item.id }], item, after, label));
        if (fixed && days) {
            conflicts.push(move
                ? { kind: 'fixed', severity: 'info', itemKey: key, message: `${label} moves although ${FIXED_TEXT[fixed]}. This changes WanderGrid only: change the booking with the provider too.` }
                : { kind: 'fixed', severity: 'warn', itemKey: key, message: `${label} keeps its date because ${FIXED_TEXT[fixed]}. Tick it to move it too once the booking itself has changed.` });
        }
    };
    (trip.transports || []).forEach(t => addItem('leg', 'transports', t, legLabel(t), x => x.departureDate, x => shiftTransport(x, days)));
    (trip.accommodations || []).forEach(a => addItem('stay', 'accommodations', a, a.name || 'Stay', x => x.checkInDate, x => shiftStay(x, days)));
    (trip.activities || []).forEach(a => addItem('activity', 'activities', a, a.title || 'Activity', x => x.date, x => shiftActivity(x, days)));

    // Leave linked to the trip. After the form moved the trip, leave that already took the trip's new dates stays.
    const end = trip.endDate || trip.startDate;
    input.leave.filter(e => e.tripId === trip.id).forEach(e => {
        if (!moveTripDates && e.startDate === trip.startDate && (e.endDate || e.startDate) === end) return;
        const key = `leave:${e.id}`;
        const user = input.users.find(u => u.id === e.memberId);
        const label = `Leave${user?.name ? ` (${user.name})` : ''}`;
        const fixed: FixedReason | undefined = e.state === 'approved' ? 'approved' : undefined;
        const move = Boolean(days) && decide(key, fixed);
        const after = move ? moveLeave(e, days, user) : e;
        items.push({ key, kind: 'leave', label, from: e.startDate, to: after.startDate, ...(fixed ? { fixed } : {}), move });
        if (move) ops.push(...fieldOperations('leave', e.id, [], e, after, label));
        if (!days) return;
        if (fixed && !move) conflicts.push({ kind: 'leave', severity: 'warn', itemKey: key, message: `${label} is approved and keeps its dates. Tick it to move it${user?.leaveApproval ? '; it is then asked again' : ''}.` });
        else if (move && after.state !== e.state) conflicts.push({ kind: 'leave', severity: 'info', itemKey: key, message: `${label} moves and is asked for approval again.` });
    });

    // The trip as it would be, for the checks.
    let after = trip;
    ops.filter(o => o.record === 'trip').forEach(o => { after = setAt(after, o.path, o.after); });

    if (days) {
        const outBefore = outsideOf(trip), outAfter = outsideOf(after);
        outAfter.forEach((label, key) => { if (!outBefore.has(key)) conflicts.push({ kind: 'outside', severity: 'warn', itemKey: key, message: `${label} falls outside the trip's dates.` }); });
        if ((trip.accommodations || []).length) {
            const b = stayCover(trip), a = stayCover(after);
            const gaps = [...a.gaps].filter(i => !b.gaps.has(i)).map(i => dayText(a.nights[i]));
            if (gaps.length) conflicts.push({ kind: 'gap', severity: 'warn', message: `No stay for the night${gaps.length > 1 ? 's' : ''} of ${gaps.slice(0, 6).join(', ')}${gaps.length > 6 ? ` and ${gaps.length - 6} more` : ''}.` });
            const doubles = [...a.doubles].filter(i => !b.doubles.has(i)).map(i => dayText(a.nights[i]));
            if (doubles.length) conflicts.push({ kind: 'overlap', severity: 'warn', message: `Two stays on the night${doubles.length > 1 ? 's' : ''} of ${doubles.slice(0, 6).join(', ')}.` });
        }
        const seqBefore = badSequence(trip);
        badSequence(after).forEach((message, key) => { if (!seqBefore.has(key)) conflicts.push({ kind: 'sequence', severity: 'warn', message }); });
        // Legs that swap order: one moved past another that stayed.
        const order = (trip.transports || []).filter(t => t.departureDate).sort((a, b) => stamp(a.departureDate, a.departureTime).localeCompare(stamp(b.departureDate, b.departureTime)));
        const leg = (id: string) => after.transports?.find(x => x.id === id);
        for (let i = 1; i < order.length; i++) {
            const a = order[i - 1], b = order[i], na = leg(a.id), nb = leg(b.id);
            if (later(na?.departureDate, na?.departureTime, nb?.departureDate, nb?.departureTime)) conflicts.push({ kind: 'sequence', severity: 'warn', message: `${legLabel(b)} would now leave before ${legLabel(a)}.` });
        }
        (after.transports || []).forEach(t => {
            const old = trip.transports?.find(o => o.id === t.id);
            if (!old || old.departureDate === t.departureDate) return;
            const was = legMinutes(old), now = legMinutes(t);
            if (was != null && now != null && was !== now) {
                conflicts.push({ kind: 'clock', severity: 'warn', itemKey: `leg:${t.id}`, message: `${legLabel(t)}: a clock change on the new date makes its local times ${Math.abs(now - was)} minutes ${now > was ? 'longer' : 'shorter'} apart. Check the times on the booking.` });
            }
        });
        const moved = items.filter(i => i.move);
        moved.filter(i => i.to < input.today && i.from >= input.today).forEach(i => conflicts.push({ kind: 'past', severity: 'warn', itemKey: i.key, message: `${i.label} would be in the past.` }));
        if (moved.some(i => i.kind === 'activity' || i.kind === 'stay') && days % 7 !== 0) {
            conflicts.push({ kind: 'weekday', severity: 'info', message: 'Moved items fall on other weekdays. Opening days and hours are not stored on trip items, so they are not checked: look again at places that close on some days.' });
        }
        const startFrom = trip.startDate, startTo = shiftDate(trip.startDate, days);
        if (startFrom && monthText(startFrom) !== monthText(startTo) && moved.length) {
            conflicts.push({ kind: 'season', severity: 'info', message: `The plan moves from ${monthText(startFrom)} to ${monthText(startTo)}: weather, daylight and seasonal openings may differ.` });
        }
    }

    const movedCount = items.filter(i => i.move).length;
    const stays = items.length - movedCount;
    const summary = !days
        ? 'Nothing to move'
        : `Moved ${moveTripDates ? 'the trip and ' : ''}${movedCount} item${movedCount === 1 ? '' : 's'} ${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ${days > 0 ? 'later' : 'earlier'}${stays ? `; ${stays} kept their dates` : ''}`;
    const proposal: Proposal = {
        id: input.id,
        source: 'shift',
        tripId: trip.id,
        ...(trip.version != null ? { baseVersion: trip.version } : {}),
        createdAt: new Date(input.now).toISOString(),
        expiresAt: new Date(input.now + PROPOSAL_TTL_MS).toISOString(),
        summary,
        reasons: days ? [`Dates shifted by ${days} day${Math.abs(days) === 1 ? '' : 's'}.`] : [],
        operations: ops,
        conflicts,
    };
    return { proposal, items, alongside, after };
};

/**
 * Items a trip form save added or re-dated: after the form moved the trip's dates, the Move dates preview leaves
 * them unticked, since they already have the date the member gave them.
 */
export const editedKeys = (before: Trip, after: Trip): string[] => {
    const out: string[] = [];
    const check = <T extends { id: string }>(kind: string, a: T[] | undefined, b: T[] | undefined, date: (x: T) => string | undefined) =>
        (b || []).forEach(x => { const old = a?.find(o => o.id === x.id); if (!old || date(old) !== date(x)) out.push(`${kind}:${x.id}`); });
    check('leg', before.transports, after.transports, x => x.departureDate);
    check('stay', before.accommodations, after.accommodations, x => x.checkInDate);
    check('activity', before.activities, after.activities, x => x.date);
    return out;
};

/** How the Move dates preview opens: from the trip page (choose a new start) or after the trip form moved the dates. */
export interface ShiftPreset {
    days?: number;
    moveTripDates: boolean;
    /** Items re-dated in the same form edit: they keep the date given there unless ticked. */
    keep?: string[];
}

/** After the trip form moved a trip's start: the preview for what is planned on it, if anything is. */
export const afterDateChange = (before: Trip, saved: Trip): ShiftPreset | null => {
    const days = daysBetween(before.startDate, saved.startDate);
    const n = datedItems(before);
    if (!days || !(n.legs + n.stays + n.activities + n.days + n.stops)) return null;
    return { days, moveTripDates: false, keep: editedKeys(before, saved) };
};
