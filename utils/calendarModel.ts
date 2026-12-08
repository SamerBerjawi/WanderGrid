import type { CustomEvent, EntitlementType, LeaveEntry, LeaveSpan, PublicHoliday, SavedConfig, Trip, User, UserPolicy, WorkspaceSettings } from '../types';
import { countsAsLeave, hasLegacyInferredApproval } from './leaveEntry';
import { calendarKey, followedKeys } from './holidayCalendar';
import { isPastTrip, isTravelling } from './tripsModel';
import { tripKind } from './tripKind';
import { resolveHolidayDays } from '../backend_files/holidaySchedule.mjs';

/**
 * Pure logic for the New calendar (UI_UX_DESIGN_REFERENCE.md §5.2 row 8): month and year grids, what
 * sits on each day, how many leave days a trip really uses (weekends, holidays, days worked and half
 * days left out) and the balance of each leave type for a member and year, with carry-over.
 * Dates are ISO `YYYY-MM-DD` strings and all arithmetic is in UTC, so a time zone never shifts a day.
 */

export type WeekStart = 0 | 1 | 6;

const DAY_MS = 86_400_000;
const pad = (n: number) => String(n).padStart(2, '0');
const utc = (iso: string) => {
    const [y, m, d] = (iso || '').slice(0, 10).split('-').map(Number);
    return Date.UTC(y, (m || 1) - 1, d || 1);
};

export const isoOf = (year: number, month0: number, day: number): string => `${year}-${pad(month0 + 1)}-${pad(day)}`;
export const addDaysISO = (iso: string, n: number): string => {
    const d = new Date(utc(iso) + n * DAY_MS);
    return isoOf(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
};
/** 0 = Sunday … 6 = Saturday. */
export const weekdayOf = (iso: string): number => new Date(utc(iso)).getUTCDay();
export const daysBetween = (from: string, to: string): number => Math.round((utc(to) - utc(from)) / DAY_MS);
export const yearOfISO = (iso?: string): number => Number((iso || '').slice(0, 4));

/**
 * The leave year a date belongs to, for a leave year starting in `startMonth` (1–12): with a June start, 10 March 2027
 * is in leave year 2026 (June 2026 – May 2027). January starts make leave years calendar years.
 */
export const leaveYearOf = (iso: string, startMonth = 1): number => {
    const y = yearOfISO(iso);
    const m = Number((iso || '').slice(5, 7));
    return startMonth > 1 && m < startMonth ? y - 1 : y;
};

/** The first and last day of a leave year. */
export const leaveYearRange = (year: number, startMonth = 1): { from: string; to: string } => {
    const s = startMonth >= 1 && startMonth <= 12 ? startMonth : 1;
    const from = isoOf(year, s - 1, 1);
    const end = new Date(Date.UTC(year + 1, s - 1, 0));
    return { from, to: isoOf(end.getUTCFullYear(), end.getUTCMonth(), end.getUTCDate()) };
};

/** "2026", or "2026–27" when the leave year does not start in January. */
export const leaveYearLabel = (year: number, startMonth = 1): string =>
    startMonth > 1 ? `${year}–${String((year + 1) % 100).padStart(2, '0')}` : String(year);

/** The working week of a member: their own, else the workspace's. */
export const memberWorkingDays = (user: Pick<User, 'workingDays'> | undefined, workspaceDays: number[]): number[] =>
    user?.workingDays && user.workingDays.length > 0 ? user.workingDays : workspaceDays;

export const MONTH_NAMES = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'] as const;
export const WEEKDAY_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
export const WEEKDAY_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;

/** The weekdays of a row, starting on the chosen day. */
export const weekdayOrder = (weekStart: WeekStart): number[] => Array.from({ length: 7 }, (_, i) => (weekStart + i) % 7);

export interface GridDay { iso: string; inMonth: boolean }

/** The weeks of a month, each a row of seven days, padded with the neighbouring months' days. */
export const monthMatrix = (year: number, month0: number, weekStart: WeekStart): GridDay[][] => {
    const first = isoOf(year, month0, 1);
    const lead = (weekdayOf(first) - weekStart + 7) % 7;
    const length = new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
    const rows = Math.ceil((lead + length) / 7);
    const start = addDaysISO(first, -lead);
    return Array.from({ length: rows }, (_, r) =>
        Array.from({ length: 7 }, (_, c) => {
            const iso = addDaysISO(start, r * 7 + c);
            return { iso, inMonth: iso.slice(0, 7) === first.slice(0, 7) };
        }));
};

export const monthOf = (iso: string) => ({ year: yearOfISO(iso), month0: Number(iso.slice(5, 7)) - 1 });

export const DEFAULT_WORKING_DAYS = [1, 2, 3, 4, 5];
export const workingDaysOf = (settings?: Pick<WorkspaceSettings, 'workingDays'> | null): number[] =>
    settings?.workingDays && settings.workingDays.length > 0 ? settings.workingDays : DEFAULT_WORKING_DAYS;
export const isWeekend = (iso: string, workingDays: number[]): boolean => !workingDays.includes(weekdayOf(iso));

/* --------------------------------- holidays -------------------------------- */

export interface HolidayDay extends PublicHoliday {
    /** The day it is taken off: the date itself, or the next free working day under "Move to Monday". */
    observed: string;
    countryName: string;
    /** False when the holiday is switched off: shown, but not a day off. */
    counted: boolean;
    /** Members in the combined display who share this observance and inclusion. */
    memberIds?: string[];
    /** A weekend holiday under the "Day in lieu" rule: it stays on its date and earns a day to take later. */
    inLieu?: boolean;
}

export { observedDate } from '../backend_files/holidaySchedule.mjs';

/** The member's saved holiday definitions projected onto their observed dates. */
export const holidayDays = (configs: SavedConfig[], rule: User['holidayWeekendRule'] | undefined, workingDays: number[]): HolidayDay[] =>
    resolveHolidayDays(configs, rule, workingDays);

/**
 * The calendars shown for the members in view: the ones they follow (a country or a region, every year); when none of
 * them follows any, every saved calendar (so a fresh workspace still shows its holidays).
 */
export const configsFor = (configs: SavedConfig[], members: User[]): SavedConfig[] => {
    const keys = new Set(members.flatMap(m => followedKeys(m)));
    if (keys.size > 0) return configs.filter(c => keys.has(calendarKey(c)));
    return members.length > 0 && members.every(m => m.holidayCalendars !== undefined) ? [] : configs;
};

/** The observed and informational days of a member, using their own schedule and follows. */
export const memberHolidays = (user: User, configs: SavedConfig[], workspaceDays: number[]): HolidayDay[] =>
    holidayDays(configsFor(configs, [user]), user.holidayWeekendRule, memberWorkingDays(user, workspaceDays));

/** Display groups keep different observed dates and inclusion rules independently visible. */
export const combinedMemberHolidays = (calendars: ReadonlyMap<string, HolidayDay[]>): HolidayDay[] => {
    const days = new Map<string, HolidayDay>();
    for (const [memberId, holidays] of calendars) {
        for (const day of holidays) {
            const key = JSON.stringify([day.date, day.observed, day.countryCode, day.name, day.counted, Boolean(day.inLieu)]);
            const previous = days.get(key);
            if (previous) previous.memberIds?.push(memberId);
            else days.set(key, { ...day, memberIds: [memberId] });
        }
    }
    return [...days.values()].sort((a, b) => a.observed.localeCompare(b.observed) || a.name.localeCompare(b.name));
};

/* ------------------------------- counting leave ------------------------------ */

export interface LeaveContext {
    workingDays: number[];
    /** Dates that are public holidays (taken off) for the member. */
    offDays: Set<string>;
    /** Weekend holidays that earn a day in lieu (the member's "Day in lieu" rule), one per date. */
    lieuDates?: string[];
    /** Days off the working week says are working days anyway (a working Saturday, from the workspace's events). */
    workDays?: ReadonlySet<string>;
}

/**
 * The counting rules for a member: their working week, their public holidays that are a day off, and the workspace's
 * events: a company day that is not a working day is a day off for everyone; a working day on a weekend is worked.
 */
export const leaveContext = (workingDays: number[], holidays: HolidayDay[], events: Pick<CustomEvent, 'date' | 'isWorkingDay'>[] = []): LeaveContext => ({
    workingDays,
    offDays: new Set([...holidays.filter(h => h.counted).map(h => h.observed), ...events.filter(e => e.date && !e.isWorkingDay).map(e => e.date)]),
    lieuDates: [...new Set(holidays.filter(h => h.counted && h.inLieu).map(h => h.observed))].sort(),
    workDays: new Set(events.filter(e => e.date && e.isWorkingDay && isWeekend(e.date, workingDays)).map(e => e.date)),
});

/** A day the member does not work by their week (a weekend), unless the workspace made it a working day. */
export const isRestDay = (iso: string, ctx: Pick<LeaveContext, 'workingDays' | 'workDays'>): boolean =>
    isWeekend(iso, ctx.workingDays) && !ctx.workDays?.has(iso);

/** A leave entry (or, before leave Phase 1, a trip) with a leave type or a split of days across types. */
export const hasLeave = (x: Pick<LeaveEntry, 'entitlementId' | 'allocations'>): boolean => Boolean(x.entitlementId || (x.allocations && x.allocations.length > 0));

// A two-bit mask keeps overlapping claims on the same half from consuming the other half.
const AM = 1;
const PM = 2;
const FULL_DAY = AM | PM;
export const portionDays = (portions: number): number => portions === FULL_DAY ? 1 : portions ? 0.5 : 0;

const workingPortions = (iso: string, ctx: LeaveContext): number =>
    isRestDay(iso, ctx) || ctx.offDays.has(iso) ? 0 : FULL_DAY;

export const leavePortions = (span: LeaveSpan, iso: string, ctx: LeaveContext): number => {
    const start = span.startDate;
    const end = span.endDate || start;
    if (iso < start || iso > end || span.excludedDates?.includes(iso)) return 0;
    if (!workingPortions(iso, ctx)) return 0;

    switch (span.durationMode) {
        case 'all_am': return AM;
        case 'all_pm': return PM;
        case 'single_am': return iso === start ? AM : FULL_DAY;
        case 'single_pm': return iso === start ? PM : FULL_DAY;
        case 'custom':
            if (iso === start && span.startPortion === 'pm') return PM;
            if (iso === end && span.endPortion === 'am') return AM;
            return FULL_DAY;
        default: return FULL_DAY;
    }
};

/** Working-day cost of a span on a date, after exclusions and the schedule. */
export const dayWeight = (span: LeaveSpan, iso: string, ctx: LeaveContext): number =>
    portionDays(leavePortions(span, iso, ctx));

/** The longest span the model walks day by day (a mistyped year never freezes the page). */
const MAX_SPAN = 800;

export const tripDates = (span: Pick<LeaveSpan, 'startDate' | 'endDate'>): string[] => {
    const start = span.startDate;
    const end = span.endDate || span.startDate;
    if (!start || !end || end < start) return [];
    const n = Math.min(daysBetween(start, end), MAX_SPAN);
    return Array.from({ length: n + 1 }, (_, i) => addDaysISO(start, i));
};

/** An exact selection expressed in the existing range-and-exclusions format. */
export const exactLeaveSpan = (dates: string[]): Required<Pick<LeaveSpan, 'startDate' | 'endDate' | 'excludedDates'>> => {
    if (!dates.length) throw new RangeError('Select at least one leave date.');
    const ordered = [...new Set(dates)].sort();
    const startDate = ordered[0];
    const endDate = ordered[ordered.length - 1];
    const chosen = new Set(ordered);
    const excludedDates = tripDates({ startDate, endDate }).filter(date => !chosen.has(date));
    return { startDate, endDate, excludedDates };
};

/** Days a span counts against leave, in total or within one year. */
export const countedDays = (span: LeaveSpan, ctx: LeaveContext, year?: number): number =>
    tripDates(span).reduce((sum, iso) => (year && yearOfISO(iso) !== year ? sum : sum + dayWeight(span, iso, ctx)), 0);

/** Why a span's length is not all leave: the weekend days, holidays and worked days left out. */
export const skippedDays = (span: LeaveSpan, ctx: LeaveContext): { weekend: number; holiday: number; worked: number } => {
    const out = { weekend: 0, holiday: 0, worked: 0 };
    const excluded = new Set(span.excludedDates || []);
    tripDates(span).forEach(iso => {
        if (excluded.has(iso)) out.worked += 1;
        else if (isRestDay(iso, ctx)) out.weekend += 1;
        else if (ctx.offDays.has(iso)) out.holiday += 1;
    });
    return out;
};

/* ------------------------------ a member's leave ----------------------------- */

/** One piece of a member's leave: a dated day (or half day), or a split's days put on one date. */
export interface LeaveDay {
    iso: string;
    entitlementId: string;
    days: number;
    /** Dated AM/PM claim. Explicit allocation totals have no identifiable half. */
    portions?: number;
    /** The leave entry it comes from. */
    entryId: string;
    /** Taken already (before today); otherwise planned. */
    used: boolean;
    /** Service date for the taken/planned split, including when a split posts to another year. */
    serviceDate: string;
    /** Requested and not answered yet. */
    pending: boolean;
}

/**
 * Which entry owns a day when two overlap: booked leave (planned or approved) before a request still waiting for an
 * answer; then a split across types (its days are fixed); then the entry that starts first.
 */
const STATE_RANK: Record<string, number> = { approved: 0, planned: 0, requested: 1 };
const leaveOrder = (a: LeaveEntry, b: LeaveEntry): number =>
    (STATE_RANK[a.state || 'planned'] ?? 9) - (STATE_RANK[b.state || 'planned'] ?? 9)
    || Number(Boolean(b.allocations?.length)) - Number(Boolean(a.allocations?.length))
    || (a.startDate || '').localeCompare(b.startDate || '')
    || a.id.localeCompare(b.id);

/** The member's leave entries that count (planned, requested or approved), in the order they claim days. */
export const memberLeaveEntries = (user: Pick<User, 'id'>, entries: LeaveEntry[]): LeaveEntry[] =>
    entries.filter(e => e && e.memberId === user.id && countsAsLeave(e) && e.startDate).sort(leaveOrder);

/**
 * Every day of leave a member takes, each date counted once: when two entries cover the same working day, the day
 * costs at most one day in all, and the first entry in `leaveOrder` has it. Half days add up (a morning and an
 * afternoon make one day). A split across types keeps its own day counts and claims its dates. Entries with no
 * leave type claim their days too (they are time off) but put nothing on a balance.
 */
export const memberLeaveDays = (user: Pick<User, 'id'>, entries: LeaveEntry[], ctx: LeaveContext, today: string, startOf?: (entitlementId: string) => number): LeaveDay[] => {
    const claimed = new Map<string, number>();
    const out: LeaveDay[] = [];
    memberLeaveEntries(user, entries).forEach(e => {
        const pending = e.state === 'requested';
        const split = (e.allocations || []).filter(x => x.entitlementId && Number(x.days) > 0);
        if (split.length > 0) {
            const over = (e.endDate || e.startDate) < today;
            split.forEach(x => {
                // A split's days sit on the day it starts, or on the first day of the leave year they are put in.
                const s = startOf?.(x.entitlementId) ?? 1;
                const own = leaveYearOf(e.startDate, s);
                const y = x.targetYear ?? own;
                out.push({ iso: y === own ? e.startDate : `${y}-${pad(s)}-01`, entitlementId: x.entitlementId, days: Number(x.days), entryId: e.id, used: over, serviceDate: e.endDate || e.startDate, pending });
            });
            tripDates(e).forEach(iso => {
                const portions = leavePortions(e, iso, ctx);
                if (portions) claimed.set(iso, (claimed.get(iso) ?? 0) | portions);
            });
            return;
        }
        tripDates(e).forEach(iso => {
            const occupied = claimed.get(iso) ?? 0;
            const take = leavePortions(e, iso, ctx) & ~occupied;
            if (!take) return;
            claimed.set(iso, occupied | take);
            if (e.entitlementId) out.push({ iso, entitlementId: e.entitlementId, days: portionDays(take), portions: take, entryId: e.id, used: iso < today, serviceDate: iso, pending });
        });
    });
    return out;
};

/** What a single entry costs once the member's other leave has taken its share (the entry itself may be unsaved). */
export const entryCost = (entry: LeaveEntry, entries: LeaveEntry[], ctx: LeaveContext, today: string): number => {
    const withIt = [...entries.filter(e => e.id !== entry.id), { ...entry, state: entry.state && countsAsLeave(entry) ? entry.state : 'planned', entitlementId: entry.entitlementId || (entry.allocations?.length ? undefined : '__cost__') } as LeaveEntry];
    return memberLeaveDays({ id: entry.memberId }, withIt, ctx, today).filter(d => d.entryId === entry.id).reduce((n, d) => n + d.days, 0);
};

type AvailabilityState = 'approved' | 'planned' | 'requested' | 'draft';

export interface MemberAvailabilityDay {
    iso: string;
    memberId: string;
    working: number;
    approved: number;
    planned: number;
    requested: number;
    draft: number;
    /** Approved coverage dated before the reference date. */
    actual: number;
    confirmed: number;
    conditional: number;
    /** The confirmed half on a partially covered date, when identifiable. */
    confirmedPortion?: 'am' | 'pm';
}

/**
 * Project coverage independently of which overlapping entry is charged for it. Planned and
 * requested coverage is conditional even when it reserves a balance. Drafts never make time free.
 */
export const memberAvailability = (
    user: Pick<User, 'id' | 'leaveApproval'>, entries: LeaveEntry[], ctx: LeaveContext, today: string,
    range: Pick<LeaveSpan, 'startDate' | 'endDate'>,
): MemberAvailabilityDay[] => {
    const coverage = new Map<string, Partial<Record<AvailabilityState, number>>>();
    const end = range.endDate || range.startDate;
    for (const entry of entries) {
        if (entry.memberId !== user.id || entry.startDate > end || (entry.endDate || entry.startDate) < range.startDate) continue;
        const state = entry.state || 'planned';
        if (state === 'rejected' || state === 'cancelled') continue;
        for (const iso of tripDates(entry)) {
            if (iso < range.startDate || iso > end) continue;
            const portions = leavePortions(entry, iso, ctx);
            if (!portions) continue;
            const day = coverage.get(iso) ?? {};
            const projectionState = iso >= today && user.leaveApproval && hasLegacyInferredApproval(entry) ? 'planned' : state;
            day[projectionState] = (day[projectionState] ?? 0) | portions;
            coverage.set(iso, day);
        }
    }
    return tripDates(range).map(iso => {
        const working = workingPortions(iso, ctx);
        const { approved = 0, planned = 0, requested = 0, draft = 0 } = coverage.get(iso) ?? {};
        const confirmed = (FULL_DAY & ~working) | approved;
        const conditional = (planned | requested) & ~confirmed;
        return {
            iso, memberId: user.id, working: portionDays(working),
            approved: portionDays(approved), planned: portionDays(planned),
            requested: portionDays(requested), draft: portionDays(draft),
            actual: iso < today ? portionDays(approved) : 0,
            confirmed: portionDays(confirmed), conditional: portionDays(conditional),
            confirmedPortion: confirmed === AM ? 'am' : confirmed === PM ? 'pm' : undefined,
        };
    });
};

export interface LeaveOverlap {
    iso: string;
    /** The entries that cover the day, in the order they claim it. */
    entryIds: string[];
}

/**
 * Working dates with competing claims on the same half of the day.
 * Weekends, holidays and days worked cost nothing, so they never overlap.
 */
export const leaveOverlaps = (user: Pick<User, 'id'>, entries: LeaveEntry[], ctx: LeaveContext): LeaveOverlap[] => {
    const byDay = new Map<string, { portions: number; overlaps: boolean; ids: string[] }>();
    memberLeaveEntries(user, entries).forEach(e => tripDates(e).forEach(iso => {
        const portions = leavePortions(e, iso, ctx);
        if (!portions) return;
        const slot = byDay.get(iso) ?? { portions: 0, overlaps: false, ids: [] };
        if (slot.portions & portions) slot.overlaps = true;
        slot.portions |= portions;
        slot.ids.push(e.id);
        byDay.set(iso, slot);
    }));
    return [...byDay.entries()]
        .filter(([, v]) => v.overlaps)
        .map(([iso, v]) => ({ iso, entryIds: v.ids }))
        .sort((x, y) => x.iso.localeCompare(y.iso));
};

/* --------------------------------- balances -------------------------------- */

export interface CarryOverLot {
    sourceEntitlementId: string;
    days: number;
    used: number;
    expiresOn: string | null;
}

export interface TypeBalance {
    entitlement: EntitlementType;
    /** The leave year (it starts in `yearStart`). */
    year: number;
    /** The month (1–12) the type's leave year starts. */
    yearStart: number;
    /** Days the policy grants for the year (monthly accrual runs twelve times); null without a policy. */
    allowance: number | null;
    /** Days there when the year starts, from before WanderGrid counted (the policy's opening balance). */
    opening: number;
    /** Manual adjustments for the year, added up (+ given, − taken back). */
    adjusted: number;
    /** Days carried over from the year before. */
    carryOver: number;
    carryOverLots: CarryOverLot[];
    /** Carried-over days lost because they were not used by their expiry date (counted once that date is past). */
    expired: number;
    /** Carried-over days that will be lost on `on` unless more leave is booked before then (null when none). */
    expiring: { days: number; on: string } | null;
    /** Days in lieu earned this year by weekend holidays (the member's "Day in lieu" rule). */
    lieu: number;
    /** Allowance, opening balance, adjustments, carry-over and days in lieu; null when unlimited or without a policy. */
    total: number | null;
    /**
     * Earned by the reference date. Includes dated credits when they take effect.
     * Null when there is no tracked total.
     */
    accrued: number | null;
    /** Days taken (approved or planned, before today). */
    used: number;
    /** Days booked from today on (approved or planned). */
    planned: number;
    /** Days requested and not answered yet (any date). */
    pending: number;
    /** Total minus expired, used, planned and pending; negative when over; null when unlimited or without a policy. */
    remaining: number | null;
    unlimited: boolean;
}

const policyOf = (user: User, entitlementId: string, year: number) =>
    (user.policies || []).find(p => p.entitlementId === entitlementId && p.year === year && p.isActive);

const policyDays = (user: User, entitlementId: string, year: number): { days: number | null; unlimited: boolean; opening: number; monthly: number | null } => {
    const p = policyOf(user, entitlementId, year);
    if (!p) return { days: null, unlimited: false, opening: 0, monthly: null };
    const opening = Number(p.openingBalance) || 0;
    if (p.isUnlimited) return { days: null, unlimited: true, opening, monthly: null };
    const amount = Number(p.accrual?.amount) || 0;
    const monthly = p.accrual?.period === 'monthly';
    return { days: monthly ? amount * 12 : amount, unlimited: false, opening, monthly: monthly ? amount : null };
};

/** The month a type's leave year starts. */
export const yearStartOf = (entitlement: Pick<EntitlementType, 'yearStartMonth'> | undefined): number => {
    const m = Math.round(Number(entitlement?.yearStartMonth));
    return m >= 1 && m <= 12 ? m : 1;
};

/** The months of a leave year begun by `today` (0 before it starts, 12 once it is over). */
export const monthsBegun = (year: number, startMonth: number, today: string): number => {
    const { from, to } = leaveYearRange(year, startMonth);
    if (today < from) return 0;
    if (today > to) return 12;
    const months = (yearOfISO(today) - year) * 12 + Number(today.slice(5, 7)) - startMonth;
    return Math.min(12, Math.max(0, months + 1));
};

export interface BalanceInput {
    user: User;
    /** Every leave entry (the member's are picked out). */
    leave: LeaveEntry[];
    entitlements: EntitlementType[];
    today: string;
    ctx: LeaveContext;
}

const startFor = (input: BalanceInput, entitlementId: string): number => yearStartOf(input.entitlements.find(e => e.id === entitlementId));

/** The member's leave days, worked out once per input (balances read them for every type and year). */
const dayCache = new WeakMap<BalanceInput, LeaveDay[]>();
const daysOf = (input: BalanceInput): LeaveDay[] => {
    let days = dayCache.get(input);
    if (!days) {
        days = memberLeaveDays(input.user, input.leave, input.ctx, input.today, id => startFor(input, id));
        dayCache.set(input, days);
    }
    return days;
};

const usedAndPlanned = (input: BalanceInput, entitlementId: string, year: number, asOf = input.today) => {
    const start = startFor(input, entitlementId);
    let used = 0;
    let planned = 0;
    let pending = 0;
    daysOf(input).forEach(d => {
        if (d.entitlementId !== entitlementId || leaveYearOf(d.iso, start) !== year) return;
        if (d.pending) pending += d.days;
        else if (d.serviceDate < asOf) used += d.days;
        else planned += d.days;
    });
    return { used, planned, pending };
};

/** Days of a type booked in a leave year up to and including a date (taken or planned). */
const bookedThrough = (input: BalanceInput, entitlementId: string, year: number, through: string) => {
    const start = startFor(input, entitlementId);
    return daysOf(input).reduce((n, d) => (d.entitlementId === entitlementId && leaveYearOf(d.iso, start) === year && d.iso <= through ? n + d.days : n), 0);
};

/** Manual adjustments for a type and leave year. */
const adjustmentsFor = (user: User, entitlementId: string, year: number, through?: string): number =>
    (user.leaveAdjustments || []).reduce((n, a) =>
        a.entitlementId === entitlementId && a.year === year && (!through || !a.date || a.date <= through)
            ? n + (Number(a.days) || 0) : n, 0);

/**
 * The last day carried-over days can be used, from the policy they were carried from: `months` after the start of
 * the leave year (3 = to the end of its third month), or a fixed `MM-DD`, its first occurrence in the leave year.
 * Null when they never expire.
 */
export const carryOverExpiry = (carryOver: UserPolicy['carryOver'] | undefined, year: number, startMonth = 1): string | null => {
    if (!carryOver) return null;
    if (carryOver.expiryType === 'months') {
        const n = Math.round(Number(carryOver.expiryValue));
        if (!Number.isFinite(n) || n <= 0) return null;
        const d = new Date(Date.UTC(year, startMonth - 1 + n, 0));
        return isoOf(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
    }
    if (carryOver.expiryType === 'fixed_date') {
        const m = /^(\d{2})-(\d{2})$/.exec(String(carryOver.expiryValue || ''));
        if (!m) return null;
        const month = Number(m[1]), day = Number(m[2]);
        if (month < 1 || month > 12 || day < 1) return null;
        const y = month < startMonth ? year + 1 : year;
        const last = new Date(Date.UTC(y, month, 0)).getUTCDate();
        return isoOf(y, month - 1, Math.min(day, last));
    }
    return null;
};

interface CarryIn {
    days: number;
    lots: CarryOverLot[];
}

/** Carry-over retains each source policy's expiry and is allocated earliest expiry first. */
const carryIn = (input: BalanceInput, entitlementId: string, year: number, depth: number): CarryIn => {
    if (depth > 4) return { days: 0, lots: [] };
    const start = startFor(input, entitlementId);
    const lots: CarryOverLot[] = [];
    for (const p of input.user.policies || []) {
        if (p.year !== year - 1 || !p.isActive || !p.carryOver?.enabled || p.isUnlimited) continue;
        if ((p.carryOver.targetEntitlementId || p.entitlementId) !== entitlementId) continue;
        const left = leftAtYearEnd(input, p.entitlementId, year - 1, depth + 1);
        const days = Math.min(Math.max(0, left), Math.max(0, Number(p.carryOver.maxDays) || 0));
        if (days > 0) lots.push({ sourceEntitlementId: p.entitlementId, days, used: 0, expiresOn: carryOverExpiry(p.carryOver, year, start) });
    }
    lots.sort((a, b) => (a.expiresOn ?? '9999').localeCompare(b.expiresOn ?? '9999') ||
        a.sourceEntitlementId.localeCompare(b.sourceEntitlementId));
    let consumed = 0;
    const throughYear = leaveYearRange(year, start).to;
    for (const lot of lots) {
        const usable = Math.max(0, bookedThrough(input, entitlementId, year, lot.expiresOn ?? throughYear) - consumed);
        lot.used = Math.min(lot.days, usable);
        consumed += lot.used;
    }
    return { days: lots.reduce((n, lot) => n + lot.days, 0), lots };
};

/** Days in lieu a leave year earns for the type that takes them. */
const lieuFor = (input: BalanceInput, entitlementId: string, year: number, through?: string): number => {
    if (lieuTypeOf(input.entitlements)?.id !== entitlementId) return 0;
    const start = startFor(input, entitlementId);
    return (input.ctx.lieuDates || []).filter(d => leaveYearOf(d, start) === year && (!through || d <= through)).length;
};

/** The type days in lieu go to: a "Lieu" type if there is one, else the first annual type, else the first type. */
export const lieuTypeOf = (entitlements: EntitlementType[]): EntitlementType | undefined =>
    entitlements.find(e => e.category === 'Lieu') ?? entitlements.find(e => e.category === 'Annual') ?? entitlements[0];

/** What a type has left once the year is over, given what is booked now (expired carry-over taken off). */
const leftAtYearEnd = (input: BalanceInput, entitlementId: string, year: number, depth: number): number => {
    const grant = policyDays(input.user, entitlementId, year);
    const carried = carryIn(input, entitlementId, year, depth);
    const { used, planned, pending } = usedAndPlanned(input, entitlementId, year);
    const lost = carried.lots.reduce((sum, lot) => lot.expiresOn ? sum + lot.days - lot.used : sum, 0);
    return (grant.days ?? 0) + grant.opening + adjustmentsFor(input.user, entitlementId, year) + carried.days - lost
        + lieuFor(input, entitlementId, year) - used - planned - pending;
};

/** Days carried into a leave type for a year (before any expiry). */
export const carryOverInto = (input: BalanceInput, entitlementId: string, year: number, depth = 0): number =>
    carryIn(input, entitlementId, year, depth).days;

/** One row per leave type the member has a policy for or has leave on, in the workspace's order. */
export const balancesFor = (input: BalanceInput, year: number, asOf = input.today): TypeBalance[] =>
    input.entitlements
        .map(entitlement => {
            const yearStart = yearStartOf(entitlement);
            const grant = policyDays(input.user, entitlement.id, year);
            const { used, planned, pending } = usedAndPlanned(input, entitlement.id, year, asOf);
            const unlimited = grant.unlimited || Boolean(entitlement.isUnlimited && grant.days === null && used + planned + pending > 0);
            const carried = carryIn(input, entitlement.id, year, 0);
            const lieu = lieuFor(input, entitlement.id, year);
            const adjusted = adjustmentsFor(input.user, entitlement.id, year);
            const expired = carried.lots.reduce((sum, lot) => lot.expiresOn && lot.expiresOn < asOf ? sum + lot.days - lot.used : sum, 0);
            const nextExpiry = carried.lots.find(lot => lot.days > lot.used && lot.expiresOn && lot.expiresOn >= asOf)?.expiresOn;
            const expiring = nextExpiry ? {
                days: carried.lots.reduce((sum, lot) => lot.expiresOn === nextExpiry ? sum + lot.days - lot.used : sum, 0),
                on: nextExpiry,
            } : null;
            const hasGrant = grant.days !== null || grant.opening !== 0 || adjusted !== 0 || carried.days > 0 || lieu > 0;
            const total = unlimited || !hasGrant ? null : (grant.days ?? 0) + grant.opening + adjusted + carried.days + lieu;
            const months = monthsBegun(year, yearStart, asOf);
            const earnedGrant = grant.monthly !== null ? grant.monthly * months : grant.days ?? 0;
            const accrued = total === null ? null : months === 0 ? 0
                : earnedGrant + grant.opening + carried.days + adjustmentsFor(input.user, entitlement.id, year, asOf) + lieuFor(input, entitlement.id, year, asOf);
            const remaining = total === null ? null : total - expired - used - planned - pending;
            return {
                entitlement, year, yearStart, allowance: grant.days, opening: grant.opening, adjusted, carryOver: carried.days, carryOverLots: carried.lots, expired, expiring, lieu,
                total, accrued, used, planned, pending, remaining, unlimited,
            } satisfies TypeBalance;
        })
        .filter(b => b.allowance !== null || b.unlimited || b.opening !== 0 || b.adjusted !== 0 || b.carryOver > 0 || b.lieu > 0 || b.used + b.planned + b.pending > 0);

type LeaveNeed = { date: string; days: number };

/** How many additional leave days are missing for the best eligible type, or null when the allowance is unknown. */
export function travelLeaveAssessment(input: BalanceInput, reserve = 0) {
    const cache = new Map<string, ReturnType<typeof balancesFor>>();
    return (days: LeaveNeed[]): number | null => {
        if (!days.length) return 0;
        const eligible = input.entitlements.filter(type => type.category !== 'Sick' && type.category !== 'Unpaid');
        let best: number | null = null;
        for (const type of eligible) {
            const shortByYear = new Map<number, number>();
            let known = true;
            const used = new Map<number, number>();
            for (const { date, days: cost } of days) {
                const year = leaveYearOf(date, yearStartOf(type));
                const needed = (used.get(year) ?? 0) + cost;
                used.set(year, needed);
                const key = `${date}:${year}`;
                const balances = cache.get(key) ?? balancesFor(input, year, date);
                cache.set(key, balances);
                const balance = balances.find(row => row.entitlement.id === type.id);
                if (balance?.unlimited) continue;
                if (balance?.remaining == null || balance.total == null || balance.accrued == null) {
                    known = false;
                    break;
                }
                const available = balance.remaining - (balance.total - balance.accrued) - Math.max(0, reserve);
                shortByYear.set(year, Math.max(shortByYear.get(year) ?? 0, needed - available));
            }
            const shortfall = [...shortByYear.values()].reduce((sum, days) => sum + days, 0);
            if (known) best = best === null ? shortfall : Math.min(best, shortfall);
            if (best === 0) return 0;
        }
        return best;
    };
}

export interface LeaveSummary {
    year: number;
    used: number;
    planned: number;
    /** Days requested and not answered yet. */
    pending: number;
    /** Days left in the year across the leave types with an allowance. */
    left: number;
    /** What the year offers in all (the types' totals less expired carry-over). */
    total: number;
}

/** The headline numbers for a member and year (leave types with an allowance; unlimited ones add to used only). */
export const summarise = (balances: TypeBalance[], _user: User, year: number): LeaveSummary => {
    const used = balances.reduce((n, b) => n + b.used, 0);
    const planned = balances.reduce((n, b) => n + b.planned, 0);
    const pending = balances.reduce((n, b) => n + b.pending, 0);
    const limited = balances.filter(b => b.total !== null && !b.unlimited);
    const total = limited.reduce((n, b) => n + (b.total as number) - b.expired, 0);
    const taken = limited.reduce((n, b) => n + b.used + b.planned + b.pending, 0);
    return { year, used, planned, pending, left: Math.max(0, total - taken), total };
};

/** Years worth showing: this year and next, the members' tracked years and the years of their leave. */
export const calendarYears = (users: User[], leave: LeaveEntry[], thisYear: number): number[] => {
    const years = new Set<number>([thisYear, thisYear + 1]);
    users.forEach(u => (u.activeYears || []).forEach(y => years.add(y)));
    leave.forEach(e => {
        [yearOfISO(e.startDate), yearOfISO(e.endDate)].forEach(y => { if (y > 1900) years.add(y); });
    });
    return [...years].sort((a, b) => a - b);
};

/* ---------------------------------- the grid ------------------------------- */

export type ItemState = 'now' | 'confirmed' | 'planned' | 'past';

export interface CalendarItem {
    key: string;
    kind: 'trip' | 'leave' | 'holiday' | 'event';
    id: string;
    title: string;
    start: string;
    end: string;
    state: ItemState;
    /** A leave entry, or a trip that has leave linked to it. */
    leave: boolean;
    /** A holiday that is switched off, or any item that does not take a day off. */
    muted: boolean;
    /** A leave request still waiting for an answer. */
    pending?: boolean;
    /**
     * Leave linked to a trip that is on the calendar and falls within the trip's dates: the trip's bar already shows it
     * The day panel nests its leave details within the related trip when both appear together.
     */
    folded?: boolean;
    /** The leave type's colour, when the calendar colours leave by type (an entry's first type). */
    tint?: LeaveColor;
    trip?: Trip;
    entry?: LeaveEntry;
    holiday?: HolidayDay;
    event?: CustomEvent;
}

export const stateOf = (trip: Trip, today: string): ItemState => {
    if (isTravelling(trip, today)) return 'now';
    if (isPastTrip(trip, today)) return 'past';
    return trip.status === 'Upcoming' ? 'confirmed' : 'planned';
};

/** A leave entry on the grid: under way, over, approved (confirmed) or still planned or requested. */
export const leaveItemState = (e: LeaveEntry, today: string): ItemState => {
    const end = e.endDate || e.startDate;
    if (end < today) return 'past';
    if (e.startDate <= today) return 'now';
    return e.state === 'approved' ? 'confirmed' : 'planned';
};

export { LEAVE_ID_PREFIX } from './leaveEntry';

export type LeaveColor = EntitlementType['color'];
export type CalendarLayer = 'trip' | 'leave' | 'holiday' | 'event';
export const ALL_LAYERS: Record<CalendarLayer, boolean> = { trip: true, leave: true, holiday: true, event: true };

export interface ItemFilters {
    /** Member ids in view; empty means everyone. */
    memberIds: string[];
    /** Only leave (no trips, holidays or events). */
    leaveOnly: boolean;
    query: string;
    /** Which kinds of item are shown (default all). */
    layers?: Record<CalendarLayer, boolean>;
}

/** The colour of an entry's leave type (the first of a split), by leave-type id. */
export const tintOf = (x: Pick<LeaveEntry, 'entitlementId' | 'allocations'>, colors?: Record<string, LeaveColor>): LeaveColor | undefined => {
    if (!colors) return undefined;
    const id = x.entitlementId || x.allocations?.[0]?.entitlementId;
    return id ? colors[id] : undefined;
};

/** What a leave entry is called on the calendar: its own name, else its leave type's, else "Time off". */
export const leaveTitle = (e: LeaveEntry, typeName?: (id: string) => string | undefined): string => {
    const own = (e.name || '').trim();
    if (own && !/^time off$/i.test(own)) return own;
    const id = e.entitlementId || e.allocations?.[0]?.entitlementId;
    return (id && typeName?.(id)) || own || 'Time off';
};

export interface ItemSources {
    trips: Trip[];
    leave: LeaveEntry[];
    holidays: HolidayDay[];
    events: CustomEvent[];
    /** A leave type's name, for entries with no name of their own. */
    typeName?: (id: string) => string | undefined;
}

/**
 * Trips, leave, holidays and events as calendar items. Cancelled trips, flight bundles and leave that does not count
 * (an idea, a refusal, a cancellation) are left out, except that ideas show muted so they can be found again.
 */
export const buildItems = (
    { trips, leave, holidays, events, typeName }: ItemSources,
    filters: ItemFilters,
    today: string,
    leaveColors?: Record<string, LeaveColor>,
): CalendarItem[] => {
    const q = filters.query.trim().toLowerCase();
    const layers = filters.layers ?? ALL_LAYERS;
    const inView = (id: string) => filters.memberIds.length === 0 || filters.memberIds.includes(id);
    const items: CalendarItem[] = [];
    const linked = new Set(leave.filter(e => e.tripId && countsAsLeave(e) && inView(e.memberId)).map(e => e.tripId as string));
    if (layers.leave) leave.forEach(e => {
        if (!e.startDate || !inView(e.memberId)) return;
        if (!countsAsLeave(e) && e.state !== 'draft') return;
        const title = leaveTitle(e, typeName);
        if (q && !`${title} ${e.note || ''}`.toLowerCase().includes(q)) return;
        items.push({
            key: `leave:${e.id}`, kind: 'leave', id: e.id, title, start: e.startDate, end: e.endDate || e.startDate,
            state: leaveItemState(e, today), leave: true, muted: e.state === 'draft', pending: e.state === 'requested',
            tint: tintOf(e, leaveColors), entry: e,
        });
    });
    if (filters.leaveOnly) return items;
    if (layers.trip) trips.forEach(t => {
        if (t.status === 'Cancelled' || tripKind(t) !== 'trip' || !t.startDate) return;
        if (filters.memberIds.length > 0 && !(t.participants || []).some(p => filters.memberIds.includes(p))) return;
        if (q && !`${t.name} ${t.location || ''}`.toLowerCase().includes(q)) return;
        items.push({ key: `trip:${t.id}`, kind: 'trip', id: t.id, title: t.name, start: t.startDate, end: t.endDate || t.startDate, state: stateOf(t, today), leave: linked.has(t.id), muted: false, trip: t });
    });
    // Leave taken for a trip is drawn once, as the trip's bar, when it sits within the trip's dates.
    const shownTrips = new Map(items.filter(i => i.kind === 'trip').map(i => [i.id, i]));
    items.forEach(i => {
        const trip = i.kind === 'leave' && i.entry?.tripId ? shownTrips.get(i.entry.tripId) : undefined;
        if (trip && i.start >= trip.start && i.end <= trip.end) i.folded = true;
    });
    if (layers.holiday) holidays.forEach(h => {
        if (q && !h.name.toLowerCase().includes(q)) return;
        items.push({ key: `holiday:${h.configId}:${h.id}:${h.observed}:${h.counted}:${Boolean(h.inLieu)}`, kind: 'holiday', id: h.id, title: h.name, start: h.observed, end: h.observed, state: h.observed < today ? 'past' : 'planned', leave: false, muted: !h.counted, holiday: h });
    });
    if (layers.event) events.forEach(e => {
        if (!e.date || (q && !e.name.toLowerCase().includes(q))) return;
        items.push({ key: `event:${e.id}`, kind: 'event', id: e.id, title: e.name, start: e.date, end: e.date, state: e.date < today ? 'past' : 'planned', leave: false, muted: Boolean(e.isWorkingDay), event: e });
    });
    return items;
};

const KIND_ORDER = { trip: 0, leave: 1, holiday: 2, event: 3 } as const;

/** Orders items for a day or a lane: trips, then leave, then holidays and events; earlier and longer first, then by title. */
export const compareItems = (a: CalendarItem, b: CalendarItem): number =>
    KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.start.localeCompare(b.start) || b.end.localeCompare(a.end) || a.title.localeCompare(b.title);


export const itemsOn = (items: CalendarItem[], iso: string): CalendarItem[] =>
    items.filter(i => i.start <= iso && i.end >= iso).sort(compareItems);

export interface DaySlot { item: CalendarItem; /** First visible day of the item in this row. */ first: boolean; /** Last visible day of the item in this row. */ last: boolean }
export interface WeekDay { iso: string; slots: (DaySlot | null)[]; /** Items hidden below the visible lanes. */ more: number }

/** Lays a week out in lanes so a multi-day item keeps its row across the days, with `lanes` rows visible. */
export const layoutWeek = (items: CalendarItem[], days: string[], lanes: number): WeekDay[] => {
    const first = days[0];
    const last = days[days.length - 1];
    const inWeek = items.filter(i => i.start <= last && i.end >= first).sort(compareItems);
    const laneEnds: number[] = []; // index of the last column each lane is busy to
    const placed = inWeek.map(item => {
        const from = Math.max(0, daysBetween(first, item.start));
        const to = Math.min(days.length - 1, daysBetween(first, item.end));
        let lane = laneEnds.findIndex(end => end < from);
        if (lane === -1) { lane = laneEnds.length; laneEnds.push(to); } else laneEnds[lane] = to;
        return { item, lane, from, to };
    });
    return days.map((iso, col) => {
        const slots: (DaySlot | null)[] = Array.from({ length: lanes }, () => null);
        let more = 0;
        placed.forEach(p => {
            if (col < p.from || col > p.to) return;
            if (p.lane < lanes) slots[p.lane] = { item: p.item, first: col === p.from, last: col === p.to };
            else more += 1;
        });
        return { iso, slots, more };
    });
};

/** The next leave to start (or under way) on or after today, soonest first. */
export const nextLeave = (leave: LeaveEntry[], memberIds: string[], today: string): LeaveEntry | null => {
    const mine = leave
        .filter(e => countsAsLeave(e) && (e.endDate || e.startDate) >= today && (memberIds.length === 0 || memberIds.includes(e.memberId)))
        .sort((a, b) => a.startDate.localeCompare(b.startDate));
    return mine[0] ?? null;
};

/** The seven days of the week `iso` falls in, from the chosen first day (the Calendar's week view). */
export const weekOf = (iso: string, weekStart: WeekStart): string[] => {
    const first = addDaysISO(iso, -((weekdayOf(iso) - weekStart + 7) % 7));
    return Array.from({ length: 7 }, (_, i) => addDaysISO(first, i));
};

/** The days from `a` to `b` in date order, whichever was picked first (a range dragged across the grid). */
export const orderedRange = (a: string, b: string): [string, string] => (a <= b ? [a, b] : [b, a]);
