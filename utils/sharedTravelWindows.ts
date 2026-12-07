import type { CustomEvent, EntitlementType, LeaveEntry, SavedConfig, Trip, User } from '../types';
import { addDaysISO, configsFor, holidayDays, isRestDay, leaveContext, memberWorkingDays } from './calendarModel';
import { coveredDays } from './leavePlan';
import { isMyTrip } from './scope';
import { overlapsTrip, travelLeaveAssessment } from './whereNext';

interface WindowInput {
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

export type WindowBlocker = { kind: 'unknown' } | { kind: 'trip' | 'leave'; days: number };

interface TravelerWindow {
    id: string;
    name: string;
    leaveDays: number;
    blocker?: WindowBlocker;
}

export interface SharedTravelWindow {
    start: string;
    end: string;
    days: number;
    travelers: TravelerWindow[];
}

const totalLeave = (window: SharedTravelWindow) => window.travelers.reduce((sum, member) => sum + member.leaveDays, 0);
const overlap = (a: SharedTravelWindow, b: SharedTravelWindow) => a.start <= b.end && b.start <= a.end;

export function sharedTravelWindows(input: WindowInput): { windows: SharedTravelWindow[]; nearMiss?: SharedTravelWindow } {
    if (!input.members.length) return { windows: [] };
    const dates = Array.from({ length: input.horizon ?? 120 }, (_, day) => addDaysISO(input.today, day + 1));
    const calendars = input.members.map(user => {
        const workingDays = memberWorkingDays(user, input.workingDays);
        const holidays = holidayDays(configsFor(input.configs, [user]), user.holidayWeekendRule, workingDays);
        const ctx = leaveContext(workingDays, holidays, input.events);
        // Requested days reserve allowance but do not make someone free to travel.
        const existing = coveredDays(new Set(), user, input.leave.filter(e => e.state !== 'requested' && (!user.leaveApproval || e.state === 'approved')), ctx, input.today);
        const trips = input.trips.filter(trip => isMyTrip(trip, user));
        return {
            user,
            checkLeave: travelLeaveAssessment({ user, leave: input.leave, entitlements: input.entitlements, today: input.today, ctx }),
            dates: dates.map(date => ({
                date,
                days: isRestDay(date, ctx) || ctx.offDays.has(date) ? 0 : Math.max(0, 1 - (existing.get(date)?.weight ?? 0)),
                busy: overlapsTrip({ start: date, end: date }, trips),
            })),
        };
    });
    const feasible: SharedTravelWindow[] = [];
    const missed: SharedTravelWindow[] = [];

    for (let start = 0; start < dates.length; start++) {
        for (let length = 2; length <= 5 && start + length <= dates.length; length++) {
            const travelers = calendars.map(({ user, checkLeave, dates: memberDays }): TravelerWindow => {
                const slice = memberDays.slice(start, start + length);
                const need = slice.filter(day => day.days > 0);
                const leaveDays = need.reduce((sum, day) => sum + day.days, 0);
                const result = { id: user.id, name: user.name, leaveDays };
                const busyDays = slice.filter(day => day.busy).length;
                if (busyDays) return { ...result, blocker: { kind: 'trip', days: busyDays } };
                const shortfall = checkLeave(need);
                if (shortfall === null) return { ...result, blocker: { kind: 'unknown' } };
                return shortfall > 0 ? { ...result, blocker: { kind: 'leave', days: shortfall } } : result;
            });
            // Look for short breaks built around existing days off and needing at most two leave days each.
            if (travelers.every(member => member.leaveDays >= length) || travelers.some(member => member.leaveDays > 2)) continue;
            const window = { start: dates[start], end: dates[start + length - 1], days: length, travelers };
            const blockers = travelers.filter(member => member.blocker);
            if (!blockers.length) feasible.push(window);
            else if (blockers.length === 1) missed.push(window);
        }
    }

    const order = (a: SharedTravelWindow, b: SharedTravelWindow) =>
        totalLeave(a) / a.days - totalLeave(b) / b.days || b.days - a.days || a.start.localeCompare(b.start);
    const windows: SharedTravelWindow[] = [];
    const ranked = feasible.sort(order);
    const add = (window: SharedTravelWindow) => {
        if (!windows.some(existing => overlap(existing, window))) windows.push(window);
    };
    const free = ranked.find(window => totalLeave(window) === 0);
    if (free) add(free);
    const extended = ranked.find(window => totalLeave(window) > 0 && window.days > (free?.days ?? 1) &&
        !windows.some(existing => overlap(existing, window)));
    if (extended) add(extended);
    for (const window of ranked) {
        add(window);
        if (windows.length === 4) break;
    }
    windows.sort(order);
    const nearMiss = missed.sort((a, b) => missCost(a) - missCost(b) || order(a, b))[0];
    return { windows, nearMiss };
}

function missCost(window: SharedTravelWindow) {
    const blocker = window.travelers.find(member => member.blocker)?.blocker;
    return blocker?.kind === 'leave' ? blocker.days : blocker?.kind === 'trip' ? 2 + blocker.days : 4;
}
