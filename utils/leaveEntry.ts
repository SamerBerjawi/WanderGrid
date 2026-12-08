import type { LeaveEntry, LeaveState, Trip, User } from '../types';

/**
 * Leave entries (leave Phase 1): states, labels and the conversion from leave stored on trips. The server copy of
 * `leaveFromTrip` is backend_files/leaveEntries.js; keep the two in step.
 */

export const LEAVE_STATES: LeaveState[] = ['draft', 'planned', 'requested', 'approved', 'rejected', 'cancelled'];

/** States that count against a balance (requested as pending). */
export const COUNTING_STATES: ReadonlySet<LeaveState> = new Set<LeaveState>(['planned', 'requested', 'approved']);
export const countsAsLeave = (e: Pick<LeaveEntry, 'state'>): boolean => COUNTING_STATES.has(e.state || 'planned');

export const STATE_LABEL: Record<LeaveState, string> = {
    draft: 'Idea',
    planned: 'Planned',
    requested: 'Requested',
    approved: 'Approved',
    rejected: 'Rejected',
    cancelled: 'Cancelled',
};

/** The words for a state for this member: without approval tracking, approved reads as Confirmed. */
export const stateLabel = (state: LeaveState, user?: Pick<User, 'leaveApproval'>): string =>
    state === 'approved' && !user?.leaveApproval ? 'Confirmed' : STATE_LABEL[state];

/** Older unedited migrated rows have a deterministic ID but no explicit evidence field. */
export const hasLegacyInferredApproval = (entry: LeaveEntry): boolean =>
    entry.state === 'approved' && (entry.approvalSource === 'legacy-trip' ||
        Boolean(entry.version === 1 && entry.tripId && entry.id === `leave:${entry.tripId}:${entry.memberId}`));

export const leaveStateLabel = (entry: LeaveEntry, user?: Pick<User, 'leaveApproval'>): string =>
    hasLegacyInferredApproval(entry) ? 'Inferred approval' : stateLabel(entry.state, user);

/** The states offered when adding or editing leave: a light set by default, the request flow when the member tracks approval. */
export const statesFor = (user?: Pick<User, 'leaveApproval'>): LeaveState[] =>
    user?.leaveApproval ? ['draft', 'requested', 'approved', 'rejected', 'cancelled'] : ['draft', 'planned', 'approved', 'cancelled'];

/** The state a new entry starts in. */
export const defaultState = (user?: Pick<User, 'leaveApproval'>): LeaveState => (user?.leaveApproval ? 'requested' : 'planned');

export const LEAVE_ID_PREFIX = 'leave-';
export const newLeaveId = (): string => `${LEAVE_ID_PREFIX}${typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2)}`;

/** A leave type is set (one type, or a split). An entry without one is time off that uses no balance. */
export const hasLeaveType = (e: Pick<LeaveEntry, 'entitlementId' | 'allocations'>): boolean =>
    Boolean(e.entitlementId || (e.allocations || []).some(a => a.entitlementId && Number(a.days) > 0));

/** The leave types an entry uses, first first. */
export const typesOf = (e: Pick<LeaveEntry, 'entitlementId' | 'allocations'>): string[] => {
    const split = (e.allocations || []).filter(a => a.entitlementId && Number(a.days) > 0).map(a => a.entitlementId);
    return split.length ? [...new Set(split)] : e.entitlementId ? [e.entitlementId] : [];
};

/* --------------------------- leave stored on trips -------------------------- */

const LEAVE_FIELDS = ['entitlementId', 'allocations', 'durationMode', 'startPortion', 'endPortion', 'excludedDates'] as const;

/** A trip that still carries leave (saved before leave had its own records). */
export const tripCarriesLeave = (t: Trip): boolean => Boolean(t.entitlementId || (t.allocations || []).some(a => a && a.entitlementId));
const isHiddenTimeOff = (t: Trip): boolean => t.id.startsWith(LEAVE_ID_PREFIX) || t.kind === 'timeoff';

const stateOfTrip = (t: Trip): LeaveState => {
    if (t.status === 'Cancelled' || t.intent === 'cancelled') return 'cancelled';
    if (t.status === 'Upcoming' || t.status === 'Past' || t.intent === 'confirmed') return 'approved';
    return 'planned';
};

const clean = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0))) as T;

/** The leave entries a trip carried: one per member on it. Hidden time off keeps its id. */
export const leaveFromTrip = (trip: Trip): LeaveEntry[] => {
    if (!trip || !trip.startDate) return [];
    const standalone = isHiddenTimeOff(trip);
    if (!standalone && !tripCarriesLeave(trip)) return [];
    const members = [...new Set((trip.participants || []).filter(p => typeof p === 'string' && p))];
    if (members.length === 0 && trip.createdBy) members.push(trip.createdBy);
    const state = stateOfTrip(trip);
    return members.map(memberId => clean<LeaveEntry>({
        id: standalone && members.length === 1 ? trip.id : `leave:${trip.id}:${memberId}`,
        memberId,
        name: trip.name || (standalone ? 'Time off' : undefined),
        startDate: trip.startDate.slice(0, 10),
        endDate: (trip.endDate || trip.startDate).slice(0, 10),
        entitlementId: trip.entitlementId,
        allocations: (trip.allocations || []).filter(a => a && a.entitlementId),
        durationMode: trip.durationMode,
        startPortion: trip.startPortion,
        endPortion: trip.endPortion,
        excludedDates: trip.excludedDates,
        state,
        approvalSource: state === 'approved' ? 'legacy-trip' : undefined,
        tripId: standalone ? undefined : trip.id,
        note: standalone ? (trip.notes || trip.description) : undefined,
        createdBy: trip.createdBy,
        version: 1,
        updatedAt: (trip as Trip & { updatedAt?: string }).updatedAt,
    }));
};

/** The trip without its leave fields. */
export const tripWithoutLeave = (trip: Trip): Trip => {
    const next = { ...trip } as Record<string, unknown>;
    LEAVE_FIELDS.forEach(f => { delete next[f]; });
    return next as unknown as Trip;
};

/**
 * Moves leave off trips (local mode and restores in the browser): the entries to add (skipping ids already present),
 * the trips to save without their leave, and the hidden time-off trips to delete.
 */
export const convertTripLeave = (trips: Trip[], existing: LeaveEntry[]): { add: LeaveEntry[]; save: Trip[]; remove: string[] } => {
    const have = new Set(existing.map(e => e.id));
    const add: LeaveEntry[] = [];
    const save: Trip[] = [];
    const remove: string[] = [];
    trips.forEach(t => {
        if (!t || !t.id) return;
        const standalone = isHiddenTimeOff(t);
        if (!standalone && !tripCarriesLeave(t)) return;
        leaveFromTrip(t).forEach(e => { if (!have.has(e.id)) { add.push(e); have.add(e.id); } });
        if (standalone) remove.push(t.id); else save.push(tripWithoutLeave(t));
    });
    return { add, save, remove };
};

const shiftISO = (iso: string, by: number): string => {
    const d = new Date(Date.parse(`${iso}T00:00:00Z`) + by * 86_400_000);
    return d.toISOString().slice(0, 10);
};

/**
 * Leave dragged to other dates on the calendar (leave Phase 2c): every date moves by `by` days (days marked as worked
 * too), and a split across years follows the move. Approved or refused leave of a member who tracks approvals goes back
 * to Requested, because the answer was for other dates.
 */
export const moveLeave = (e: LeaveEntry, by: number, user?: Pick<User, 'leaveApproval'>): LeaveEntry => {
    if (!by) return e;
    const startDate = shiftISO(e.startDate, by);
    const years = Number(startDate.slice(0, 4)) - Number(e.startDate.slice(0, 4));
    const reanswer = Boolean(user?.leaveApproval) && (e.state === 'approved' || e.state === 'rejected');
    return {
        ...e,
        startDate,
        endDate: shiftISO(e.endDate || e.startDate, by),
        ...(e.excludedDates?.length ? { excludedDates: e.excludedDates.map(d => shiftISO(d, by)) } : {}),
        ...(e.allocations?.length && years ? { allocations: e.allocations.map(a => (a.targetYear ? { ...a, targetYear: a.targetYear + years } : a)) } : {}),
        ...(reanswer ? { state: 'requested' as LeaveState } : {}),
    };
};
