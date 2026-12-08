import { useCallback } from 'react';
import type { CustomEvent as CalendarEvent, LeaveEntry, SavedConfig, User } from '../types';
import { dataService } from '../services/mockDb';
import { useWanderSync } from './useWanderSync';
import { readSessionUser } from './useMemberData';
import { todayISO } from '../utils/tripsModel';
import { followedKeys } from '../utils/holidayCalendar';

const COLLECTIONS = ['users', 'trips', 'leave', 'entitlements', 'configs', 'events', 'settings'];

/** Refresh the inputs together so a balance never combines newer leave with older rules. */
async function calendarSnapshot() {
    const [users, trips, leave, entitlements, configs, events, settings] = await Promise.all([
        dataService.getUsers(), dataService.getTrips(), dataService.getLeave(),
        dataService.getEntitlementTypes(), dataService.getSavedConfigs(),
        dataService.getCustomEvents(), dataService.getWorkspaceSettings(),
    ]);
    return { users, trips, leave, entitlements, configs, events, settings };
}

export const useCalendarData = () => {
    const session = readSessionUser();
    const { data, loading, error, refetch } = useWanderSync(
        `calendar:${session?.id ?? ''}`, calendarSnapshot, [], { collections: COLLECTIONS },
    );
    const users = data?.users ?? [];
    const leave = data?.leave ?? [];
    const configs = data?.configs ?? [];
    const me = users.find(user => user.id === session?.id);
    const isAdmin = (me?.role ?? session?.role) === 'Admin';
    const today = todayISO();
    const reload = useCallback(async () => {
        try {
            await refetch();
        } catch {
            // The shared query keeps the last successful snapshot and exposes the refresh failure.
        }
    }, [refetch]);

    const saveLeave = (entry: LeaveEntry): Promise<LeaveEntry> =>
        entry.version != null || leave.some(e => e.id === entry.id) ? dataService.updateLeave(entry) : dataService.addLeave(entry);

    const deleteLeave = async ({ id, version }: LeaveEntry): Promise<void> => {
        if (version && version > 0) await dataService.applyBatch({ deleteLeave: [{ id, version }] });
        else await dataService.deleteLeave(id);
    };

    /** Switches a public holiday on or off as a day off in its saved calendar. */
    const setHolidayIncluded = async (config: SavedConfig, holidayId: string, included: boolean): Promise<void> => {
        const next: SavedConfig = {
            ...config,
            holidays: config.holidays.map(h => (h.id === holidayId ? { ...h, isIncluded: included } : h)),
            updatedAt: new Date().toISOString(),
        };
        await dataService.saveConfig(next);
    };

    /** Adds a one-day event (admins). */
    const addEvent = async (event: CalendarEvent): Promise<CalendarEvent> => {
        await dataService.addCustomEvent(event);
        return event;
    };

    /** Removes an event (admins). */
    const deleteEvent = async (id: string): Promise<void> => {
        await dataService.deleteCustomEvent(id);
    };

    /** Saves a country calendar fetched from the holiday service (or refreshes one already saved: your day-off switches are kept). */
    const addCalendar = async (config: SavedConfig): Promise<SavedConfig> => {
        const existing = configs.find(c => c.id === config.id);
        const merged: SavedConfig = existing
            ? { ...config, holidays: config.holidays.map(h => { const old = existing.holidays.find(o => o.date === h.date && o.name === h.name); return old ? { ...h, isIncluded: old.isIncluded } : h; }) }
            : config;
        await dataService.saveConfig(merged);
        return merged;
    };

    /** Deletes a saved country calendar (admins only; members following it simply stop seeing it). */
    const removeCalendar = async (config: SavedConfig): Promise<void> => {
        await dataService.deleteConfig(config.id);
    };

    /** Follows or stops following a holiday calendar (a country or a region, every year) for a member. */
    const setMemberCalendar = async (member: User, key: string, follow: boolean): Promise<void> => {
        const keys = followedKeys(member);
        const next = follow ? Array.from(new Set([...keys, key.toUpperCase()])) : keys.filter(k => k !== key.toUpperCase());
        const updated = { ...member, holidayCalendars: next };
        await dataService.updateUser(updated);
        await reload();
    };

    /** Saves a holiday calendar as it is (a day added or removed by hand). */
    const saveCalendar = async (config: SavedConfig): Promise<void> => {
        await dataService.saveConfig(config);
    };

    return {
        users, leave, configs,
        trips: data?.trips ?? [], entitlements: data?.entitlements ?? [],
        events: data?.events ?? [], settings: data?.settings ?? null,
        loading: loading && !data,
        error: error ? data ? "Showing the last loaded data. Check your connection and try again." : "Check your connection and try again." : null,
        today, me, isAdmin, session,
        reload, saveLeave, deleteLeave, setHolidayIncluded, setMemberCalendar, saveCalendar, addCalendar, removeCalendar, addEvent, deleteEvent,
    };
};

export type CalendarData = ReturnType<typeof useCalendarData>;
