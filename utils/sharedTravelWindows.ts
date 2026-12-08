import type { CustomEvent, EntitlementType, LeaveEntry, SavedConfig, Trip, User } from '../types';
import { addDaysISO, configsFor, daysBetween, leaveContext, memberAvailability, memberHolidays, memberWorkingDays, travelLeaveAssessment } from './calendarModel';
import { calendarKey, followedKeys } from './holidayCalendar';
import { hasLegacyInferredApproval } from './leaveEntry';
import { isMyTrip } from './scope';
import { overlapsTrip } from './tripsModel';

export interface TravelWindowSearch {
    from: string;
    to: string;
    minDays: number;
    maxDays: number;
    maxLeavePerTraveler: number;
    maxLeaveByMember?: Readonly<Record<string, number>>;
    reserveByMember?: Readonly<Record<string, number>>;
    avoid?: ReadonlyArray<{ start: string; end: string }>;
    allowConditional?: boolean;
}

export interface WindowInput {
    today: string;
    members: User[];
    trips: Trip[];
    leave: LeaveEntry[];
    entitlements: EntitlementType[];
    configs: SavedConfig[];
    events: CustomEvent[];
    workingDays: number[];
    horizon?: number;
}

export type WindowBlocker = { kind: 'unknown' | 'approval' | 'holiday-coverage' } | { kind: 'trip' | 'leave'; days: number };

interface TravelerWindow {
    id: string;
    name: string;
    leaveDays: number;
    additionalLeave: ReadonlyArray<{ date: string; days: number; portion?: 'am' | 'pm' }>;
    conditional?: 'approval' | 'holiday-coverage';
    blocker?: WindowBlocker;
}

export interface SharedTravelWindow {
    start: string;
    end: string;
    days: number;
    travelers: TravelerWindow[];
}

interface RankedWindow {
    start: number;
    days: number;
    totalLeave: number;
    conditional: boolean;
    blockers: number;
    shortfall: number;
}

const overlap = (a: RankedWindow, b: RankedWindow) => a.start < b.start + b.days && b.start < a.start + a.days;

/** The Dashboard's existing short-break preset uses the same service as explicit date-window searches. */
export function sharedTravelWindows(input: WindowInput): { windows: SharedTravelWindow[]; nearMiss?: SharedTravelWindow } {
    const horizon = Math.min(800, input.horizon ?? 120);
    if (horizon < 1) return { windows: [] };
    return searchWindows(input, {
        from: addDaysISO(input.today, 1), to: addDaysISO(input.today, horizon),
        minDays: 2, maxDays: 5, maxLeavePerTraveler: 2,
    }, true);
}

export function findTravelWindows(input: WindowInput, search: TravelWindowSearch): ReturnType<typeof searchWindows> {
    return searchWindows(input, search, false);
}

function searchWindows(input: WindowInput, search: TravelWindowSearch, aroundRest: boolean): { windows: SharedTravelWindow[]; nearMiss?: SharedTravelWindow } {
    if (!input.members.length) return { windows: [] };
    const { from, to, minDays, maxDays } = search;
    const validDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) && addDaysISO(date, 0) === date;
    if (!validDate(from) || !validDate(to) || !Number.isInteger(minDays) || !Number.isInteger(maxDays) ||
        minDays < 1 || maxDays > 90 || maxDays < minDays) return { windows: [] };
    const length = daysBetween(from, to) + 1;
    if (length < minDays || length > 800) return { windows: [] };
    const dates = Array.from({ length }, (_, day) => addDaysISO(from, day));
    const calendars = input.members.map(user => {
        const workingDays = memberWorkingDays(user, input.workingDays);
        const holidays = memberHolidays(user, input.configs, input.workingDays);
        const ctx = leaveContext(workingDays, holidays, input.events);
        const relevantConfigs = configsFor(input.configs, [user]);
        const follows = followedKeys(user);
        const followed = follows.length ? follows : [...new Set(relevantConfigs.map(calendarKey))];
        const covered = new Set(relevantConfigs.filter(c => !c.provider?.stale && c.provider?.coverage !== 'partial')
            .map(c => `${c.region || c.countryCode}:${c.year}`.toUpperCase()));
        const approved = input.leave.filter(e => (e.state === 'approved' && (!user.leaveApproval || !hasLegacyInferredApproval(e))) ||
            (!user.leaveApproval && e.state === 'planned'));
        const range = { startDate: from, endDate: to };
        const confirmed = memberAvailability(user, approved, ctx, input.today, range);
        const forecast = aroundRest ? null : memberAvailability(user, input.leave, ctx, input.today, range);
        const trips = input.trips.filter(trip => isMyTrip(trip, user));
        const reserve = search.reserveByMember?.[user.id] ?? 0;
        return {
            user,
            maxLeave: search.maxLeaveByMember?.[user.id] ?? search.maxLeavePerTraveler,
            checkLeave: travelLeaveAssessment({ user, leave: input.leave, entitlements: input.entitlements, today: input.today, ctx }, reserve),
            dates: confirmed.map((day, index) => {
                const remaining = 1 - day.confirmed - day.conditional;
                const potential = forecast?.[index];
                const afterApproval = potential ? 1 - potential.confirmed - potential.conditional : remaining;
                return {
                    date: day.iso,
                    days: afterApproval,
                    portion: afterApproval === 0.5 && day.confirmedPortion
                        ? day.confirmedPortion === 'am' ? 'pm' as const : 'am' as const
                        : undefined,
                    approval: afterApproval < remaining,
                    uncertain: !aroundRest && followed.some(key => !covered.has(`${key}:${day.iso.slice(0, 4)}`)),
                    busy: overlapsTrip({ start: day.iso, end: day.iso }, trips),
                };
            }),
        };
    });
    const assess = (start: number, days: number, details = false): TravelerWindow[] =>
        calendars.map(({ user, checkLeave, maxLeave, dates: memberDays }) => {
            const slice = memberDays.slice(start, start + days);
            const need = slice.filter(day => day.days > 0);
            const leaveDays = need.reduce((sum, day) => sum + day.days, 0);
            const result: TravelerWindow = {
                id: user.id, name: user.name, leaveDays,
                additionalLeave: details ? need.map(({ date, days, portion }) => ({ date, days, ...(portion ? { portion } : {}) })) : [],
            };
            const busyDays = slice.filter(day => day.busy).length;
            if (busyDays) return { ...result, blocker: { kind: 'trip', days: busyDays } };
            if (leaveDays > maxLeave) return { ...result, blocker: { kind: 'leave', days: leaveDays - maxLeave } };
            const shortfall = checkLeave(need);
            if (shortfall === null) return { ...result, blocker: { kind: 'unknown' } };
            if (shortfall > 0) return { ...result, blocker: { kind: 'leave', days: shortfall } };
            const conditional = slice.some(day => day.uncertain) ? 'holiday-coverage' : slice.some(day => day.approval) ? 'approval' : undefined;
            if (conditional && !search.allowConditional) return { ...result, blocker: { kind: conditional } };
            return { ...result, conditional };
        });

    const order = (a: RankedWindow, b: RankedWindow) =>
        Number(a.conditional) - Number(b.conditional) ||
        a.totalLeave / a.days - b.totalLeave / b.days || b.days - a.days || a.start - b.start;
    const feasible: RankedWindow[] = [];
    let nearMiss: RankedWindow | undefined;
    for (let start = 0; start < dates.length; start++) {
        for (let duration = minDays; duration <= maxDays && start + duration <= dates.length; duration++) {
            const end = dates[start + duration - 1];
            if (search.avoid?.some(range => dates[start] <= range.end && end >= range.start)) continue;
            const travelers = assess(start, duration);
            if (aroundRest && (travelers.every(member => member.leaveDays >= duration) ||
                travelers.some(member => member.leaveDays > search.maxLeavePerTraveler))) continue;
            const blocked = travelers.flatMap(member => member.blocker ? [member.blocker] : []);
            const window = {
                start, days: duration,
                totalLeave: travelers.reduce((sum, member) => sum + member.leaveDays, 0),
                conditional: travelers.some(member => member.conditional),
                blockers: blocked.length,
                shortfall: blocked.reduce((sum, blocker) => sum + missCost(blocker), 0),
            };
            if (!blocked.length) feasible.push(window);
            else if (!aroundRest || blocked.length === 1) {
                if (!nearMiss || (window.blockers - nearMiss.blockers || window.shortfall - nearMiss.shortfall || order(window, nearMiss)) < 0) {
                    nearMiss = window;
                }
            }
        }
    }

    const windows: RankedWindow[] = [];
    const ranked = feasible.sort(order);
    const add = (window: RankedWindow) => {
        if (!windows.some(existing => overlap(existing, window))) windows.push(window);
    };
    const free = ranked.find(window => window.totalLeave === 0);
    if (free) add(free);
    const extended = ranked.find(window => window.totalLeave > 0 && window.days > (free?.days ?? 1) &&
        !windows.some(existing => overlap(existing, window)));
    if (extended) add(extended);
    for (const window of ranked) {
        add(window);
        if (windows.length === 4) break;
    }
    const materialize = ({ start, days }: RankedWindow): SharedTravelWindow => ({
        start: dates[start], end: dates[start + days - 1], days, travelers: assess(start, days, true),
    });
    return { windows: windows.sort(order).map(materialize), nearMiss: nearMiss ? materialize(nearMiss) : undefined };
}

function missCost(blocker: WindowBlocker) {
    return blocker.kind === 'leave' ? blocker.days : blocker.kind === 'trip' ? 2 + blocker.days : 4;
}
