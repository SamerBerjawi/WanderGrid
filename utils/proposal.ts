// The shared change proposal (roadmap C-04, decision D-25): an automated change to a trip (a date shift today; a replan
// or an AI suggestion later) is first a proposal: the exact fields it would change, with their values before and after,
// the trip version it was made from, why, what it could not do, and when it expires. Nothing is saved until the member
// confirms it. Applying checks every field still holds its `before` value; undo puts back only the fields that still
// hold the applied value, so an edit made since is never erased. Pure; no I/O.
import type { ChangePathStep, ChangeRecord, LeaveEntry, ProposalOperation, Trip } from '../types';

export type ConflictKind = 'fixed' | 'outside' | 'gap' | 'overlap' | 'sequence' | 'weekday' | 'season' | 'leave' | 'clock' | 'past';

/** Something the member should see before confirming. `block` stops the apply; `warn` and `info` are shown only. */
export interface ProposalConflict {
    kind: ConflictKind;
    severity: 'block' | 'warn' | 'info';
    message: string;
    /** The preview item it is about, when it is about one. */
    itemKey?: string;
}

export interface Proposal {
    id: string;
    source: 'shift' | string;
    tripId: string;
    /** The trip's server version the proposal was made from (undefined for a trip never saved to the server). */
    baseVersion?: number;
    createdAt: string;
    expiresAt: string;
    summary: string;
    reasons: string[];
    operations: ProposalOperation[];
    conflicts: ProposalConflict[];
}

export interface ProposalRecords {
    trip: Trip;
    leave: LeaveEntry[];
}

export interface ProposalProblem {
    kind: 'expired' | 'wrong-trip' | 'missing' | 'changed' | 'blocked';
    message: string;
    operation?: ProposalOperation;
}

/** How long a preview stays good: after that the member is asked to look again. */
export const PROPOSAL_TTL_MS = 30 * 60_000;
/** How many applied changes a trip keeps. */
export const HISTORY_LIMIT = 10;

/** True when two stored values are the same (dates, strings, small objects). */
export const sameValue = (a: unknown, b: unknown): boolean => {
    if (a === b) return true;
    if (a === undefined || b === undefined || a === null || b === null) return false;
    if (typeof a !== 'object' || typeof b !== 'object') return false;
    return JSON.stringify(a) === JSON.stringify(b);
};

const indexOf = (list: unknown[], step: number | { id: string }): number =>
    (typeof step === 'number' ? (step < list.length ? step : -1) : list.findIndex(x => (x as { id?: string } | null)?.id === step.id));

/** The value at `path`, or `missing` when a step does not exist (a list item gone, a parent absent). */
export const MISSING = Symbol('missing');
export const getAt = (root: unknown, path: ChangePathStep[]): unknown => {
    let cur: unknown = root;
    for (let i = 0; i < path.length; i++) {
        const step = path[i];
        const last = i === path.length - 1;
        if (typeof step === 'string') {
            if (cur === null || typeof cur !== 'object' || Array.isArray(cur)) return MISSING;
            const next = (cur as Record<string, unknown>)[step];
            if (next === undefined && !last) return MISSING;
            cur = next;
        } else {
            if (!Array.isArray(cur)) return MISSING;
            const at = indexOf(cur, step);
            if (at < 0) return MISSING;
            cur = cur[at];
        }
    }
    return cur;
};

/** A copy of `root` with `value` at `path` (undefined removes the field). Every step must exist, as getAt checks. */
export const setAt = <T,>(root: T, path: ChangePathStep[], value: unknown): T => {
    if (!path.length) return value as T;
    const [step, ...rest] = path;
    if (typeof step === 'string') {
        const obj = { ...(root as Record<string, unknown>) };
        if (rest.length) obj[step] = setAt(obj[step], rest, value);
        else if (value === undefined) delete obj[step];
        else obj[step] = value;
        return obj as T;
    }
    const list = [...(root as unknown[])];
    const at = indexOf(list, step);
    list[at] = setAt(list[at], rest, value);
    return list as T;
};

/**
 * One operation per top-level field that differs between `before` and `after` of one item, under `base` (the item's
 * path). Used to turn "this leg on its new dates" into the exact fields a proposal changes.
 */
export const fieldOperations = (record: ProposalOperation['record'], recordId: string, base: ChangePathStep[], before: object, after: object, label: string): ProposalOperation[] => {
    const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
    const out: ProposalOperation[] = [];
    keys.forEach(k => {
        const b = (before as Record<string, unknown>)[k], a = (after as Record<string, unknown>)[k];
        if (!sameValue(b, a)) out.push({ record, recordId, path: [...base, k], before: b, after: a, label });
    });
    return out;
};

const rootOf = (records: ProposalRecords, op: ProposalOperation): unknown =>
    (op.record === 'trip' ? (records.trip.id === op.recordId ? records.trip : MISSING) : records.leave.find(e => e.id === op.recordId) ?? MISSING);

/**
 * Whether a proposal can still be applied to the records as they are now: not expired, for this trip, no blocking
 * conflict, and every field it changes still holds its `before` value. A newer trip version alone is not a problem
 * (another field may have changed); a changed field is.
 */
export const validateProposal = (p: Proposal, records: ProposalRecords, now: number): ProposalProblem[] => {
    const problems: ProposalProblem[] = [];
    if (now > Date.parse(p.expiresAt)) problems.push({ kind: 'expired', message: 'This preview is out of date. Look at it again before applying it.' });
    if (records.trip.id !== p.tripId) problems.push({ kind: 'wrong-trip', message: 'This change is for another trip.' });
    p.conflicts.filter(c => c.severity === 'block').forEach(c => problems.push({ kind: 'blocked', message: c.message }));
    p.operations.forEach(op => {
        const root = rootOf(records, op);
        const value = root === MISSING ? MISSING : getAt(root, op.path);
        if (value === MISSING) problems.push({ kind: 'missing', message: `${op.label} is no longer on the trip.`, operation: op });
        else if (!sameValue(value, op.before)) problems.push({ kind: 'changed', message: `${op.label} changed since this preview.`, operation: op });
    });
    return problems;
};

/** Leave entries the operations touch, with the operations applied, and the trip likewise. */
const applyOps = (records: ProposalRecords, ops: ProposalOperation[], pick: (op: ProposalOperation) => unknown) => {
    let trip = records.trip;
    const leave = new Map<string, LeaveEntry>();
    ops.forEach(op => {
        if (op.record === 'trip') trip = setAt(trip, op.path, pick(op));
        else {
            const cur = leave.get(op.recordId) ?? records.leave.find(e => e.id === op.recordId);
            if (cur) leave.set(op.recordId, setAt(cur, op.path, pick(op)));
        }
    });
    return { trip, leave: [...leave.values()] };
};

const withHistory = (trip: Trip, record: ChangeRecord): Trip => {
    const history = [...(trip.plan?.history || []).filter(r => r.id !== record.id), record].slice(-HISTORY_LIMIT);
    return { ...trip, plan: { ...trip.plan, history } };
};

/**
 * The records with the proposal applied, plus the history entry the trip now carries. Throws with the first problem
 * when validateProposal finds any, so nothing half-applied can be saved.
 */
export const applyProposal = (p: Proposal, records: ProposalRecords, now: number, by?: string): { trip: Trip; leave: LeaveEntry[]; record: ChangeRecord } => {
    const problems = validateProposal(p, records, now);
    if (problems.length) throw Object.assign(new Error(problems[0].message), { problems });
    const out = applyOps(records, p.operations, op => op.after);
    const record: ChangeRecord = { id: p.id, source: p.source, summary: p.summary, appliedAt: new Date(now).toISOString(), ...(by ? { by } : {}), operations: p.operations };
    return { trip: withHistory(out.trip, record), leave: out.leave, record };
};

/**
 * Undo of an applied change: each field that still holds the value the change wrote goes back to its earlier value;
 * a field changed since (by the member or anyone else) keeps that later value and is listed in `kept`.
 */
export const undoChange = (recordId: string, records: ProposalRecords, now: number): { trip: Trip; leave: LeaveEntry[]; reverted: ProposalOperation[]; kept: ProposalOperation[] } => {
    const record = records.trip.plan?.history?.find(r => r.id === recordId);
    if (!record) throw new Error('That change is no longer in the trip\'s history.');
    if (record.undoneAt) throw new Error('That change was already undone.');
    const reverted: ProposalOperation[] = [], kept: ProposalOperation[] = [];
    record.operations.forEach(op => {
        const root = rootOf(records, op);
        const value = root === MISSING ? MISSING : getAt(root, op.path);
        (value !== MISSING && sameValue(value, op.after) ? reverted : kept).push(op);
    });
    const out = applyOps(records, reverted, op => op.before);
    const history = (out.trip.plan?.history || []).map(r => (r.id === recordId ? { ...r, undoneAt: new Date(now).toISOString() } : r));
    return { trip: { ...out.trip, plan: { ...out.trip.plan, history } }, leave: out.leave, reverted, kept };
};

/** The newest applied change that has not been undone, if any. */
export const lastUndoable = (trip: Trip): ChangeRecord | undefined =>
    [...(trip.plan?.history || [])].reverse().find(r => !r.undoneAt);
