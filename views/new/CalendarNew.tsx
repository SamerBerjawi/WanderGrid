import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { motion } from 'motion/react';
import type { CustomEvent, LeaveEntry, SavedConfig, User } from '../../types';
import { useCalendarData } from '../../hooks/useCalendarData';
import { buildConfig, calendarKey, followedKeys, missingYears, withCustomHoliday, withoutHoliday } from '../../utils/holidayCalendar';
import { fetchHolidays } from '../../services/holidayCalendars';
import {
    ALL_LAYERS, balancesFor, addDaysISO, weekOf, buildItems, calendarYears, combinedMemberHolidays, configsFor, daysBetween, exactLeaveSpan, holidayDays, itemsOn, leaveTitle, leaveYearOf, memberAvailability, memberHolidays, memberWorkingDays, leaveContext, monthOf, MONTH_NAMES,
    nextLeave, summarise, workingDaysOf, yearStartOf, type CalendarItem, type CalendarLayer, type LeaveColor, type LeaveContext, type WeekStart,
} from '../../utils/calendarModel';
import { formatDate, formatDateRange } from '../../utils/formatters';
import { readWeekStart, WEEK_START_KEY } from '../../utils/datePicker';
import { errorMessage, toast } from '../../services/toast';
import { RpEmpty, RpIconButton, useIsMobile } from '../../components/new/ui';
import {
    ActiveFilterChips,
    FilterControl,
    FilterSection,
    OverflowMenu,
    PrimaryButton,
    SelectMenu,
    type ActiveFilterChip,
    type OverflowMenuItem,
} from '../../components/new/controls';
import { MobileNavBar } from '../../components/new/mobile/MobileNavBar';
import { useUndoToast } from '../../components/new/UndoToast';
import { Avatar } from '../../components/new/member/Avatar';
import { MonthGrid } from '../../components/new/calendar/MonthGrid';
import { YearGrid } from '../../components/new/calendar/YearGrid';
import { AgendaList } from '../../components/new/calendar/AgendaList';
import { CalendarTile } from '../../components/new/calendar/CalendarTiles';
import { TravelWindowSheet } from '../../components/new/calendar/TravelWindowSheet';
import { LeaveBalances } from '../../components/new/calendar/LeaveBalances';
import { DayPanel } from '../../components/new/calendar/DayPanel';
import { LeaveSheet, type LeaveTarget } from '../../components/new/calendar/LeaveSheet';
import { HolidaysSheet } from '../../components/new/calendar/HolidaysSheet';
import { OptionsSheet, type ColourBy } from '../../components/new/calendar/OptionsSheet';
import { EventSheet } from '../../components/new/calendar/EventSheet';
import { BREAK_LENGTHS, OptimizerSheet, type PlanPrefs } from '../../components/new/calendar/OptimizerSheet';
import { TINT } from '../../components/new/calendar/calendarStyles';
import { breakSentence, planYear, suggestBreaks, type PlannedBreak } from '../../utils/leaveOptimizer';
import { newLeaveId } from '../../utils/leaveEntry';
import { dataService } from '../../services/mockDb';
import { tripsNeedingAttention } from '../../utils/tripLeave';
import { LeaveAttention } from '../../components/new/calendar/LeaveAttention';
import { LeaveReminders } from '../../components/new/calendar/LeaveReminders';
import { WeekGrid } from '../../components/new/calendar/WeekGrid';
import { moveLeave } from '../../utils/leaveEntry';
import { leaveReminders } from '../../utils/leaveInsights';
import { CalendarBlank, CalendarCheck, CaretLeft, CaretRight, Clock, Columns, Flag, Gear, List, MagnifyingGlass, Plus, Sparkle, SquaresFour, Star, SunHorizon, Suitcase, Users, X } from '../../components/ui/hugeicons';
import { cn } from '../../utils/cn';

/**
 * CalendarNew (UI_UX_DESIGN_REFERENCE.md §5.0): the redesigned vacation calendar at /calendar-new. Features
 * come from the data layer (useCalendarData: trips, members, leave types, saved holiday calendars, events);
 * the layout is new: three filled tiles, a month card with Month / Year / Schedule tabs, the Spending Ring
 * for leave by type, and a day sheet (a Smooth Drawer on phones) to read or change a day's leave.
 */

interface CalendarNewProps {
    /** Opens a trip's New page. */
    onTripClick?: (tripId: string) => void;
    /** Opens a member's New page. */
    onMemberClick?: (memberId: string) => void;
    /** Opens another page (a new trip for leave that has none). */
    onNavigate?: (path: string) => void;
}

type Tab = 'week' | 'month' | 'year' | 'schedule';
const TAB_KEY = 'wandergrid_calendar_new_tab';
const COLOUR_KEY = 'wandergrid_calendar_new_colour_by';
const LAYERS_KEY = 'wandergrid_calendar_new_layers';
const TABS: { id: Tab; title: string; icon: typeof CalendarBlank; pill: { bg: string; text: string }; iconClassName: string }[] = [
    { id: 'week', title: 'Week', icon: Columns, pill: { bg: 'bg-rp-navy', text: 'text-rp-paper' }, iconClassName: 'text-rp-navy' },
    { id: 'month', title: 'Month', icon: CalendarBlank, pill: { bg: 'bg-rp-ink', text: 'text-rp-on-ink' }, iconClassName: 'text-rp-ink' },
    { id: 'year', title: 'Year', icon: SquaresFour, pill: { bg: 'bg-rp-green', text: 'text-rp-paper' }, iconClassName: 'text-rp-green' },
    { id: 'schedule', title: 'Schedule', icon: List, pill: { bg: 'bg-rp-mustard', text: 'text-rp-on-mustard' }, iconClassName: 'text-rp-ochre' },
];

const readTab = (): Tab => {
    try {
        const v = localStorage.getItem(TAB_KEY);
        return v === 'week' || v === 'year' || v === 'schedule' ? v : 'month';
    } catch { return 'month'; }
};
/** The saved first day of the week, else the locale's, else Monday. */

const readColourBy = (): ColourBy => {
    try { return localStorage.getItem(COLOUR_KEY) === 'type' ? 'type' : 'status'; } catch { return 'status'; }
};
const readLayers = (): Record<CalendarLayer, boolean> => {
    try {
        const v = JSON.parse(localStorage.getItem(LAYERS_KEY) || 'null');
        if (v && typeof v === 'object') return { trip: v.trip !== false, leave: v.leave !== false, holiday: v.holiday !== false, event: v.event !== false };
    } catch { /* storage unavailable or not JSON */ }
    return { ...ALL_LAYERS };
};

const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-surface active:scale-[0.97]';
const card = 'rounded-rp-card bg-rp-surface rp-shadow-rest';

export const CalendarNew: React.FC<CalendarNewProps> = ({ onTripClick, onMemberClick, onNavigate }) => {
    const data = useCalendarData();
    const mobile = useIsMobile();
    const undo = useUndoToast();
    const wantFocus = useRef(false);
    const latest = useRef(data);
    latest.current = data;

    const today = data.today;
    const thisYear = Number(today.slice(0, 4));
    const [tab, setTab] = useState<Tab>(readTab);
    const [cursor, setCursor] = useState(() => monthOf(today));
    const [focusISO, setFocusISO] = useState(today);
    const [weekStart, setWeekStart] = useState<WeekStart>(readWeekStart);
    const [memberIds, setMemberIds] = useState<string[]>([]);
    const [leaveOnly, setLeaveOnly] = useState(false);
    const [searchOpen, setSearchOpen] = useState(false);
    const [query, setQuery] = useState('');
    const [day, setDay] = useState<string | null>(null);
    const [leaveTarget, setLeaveTarget] = useState<LeaveTarget | null>(null);
    const [holidaysOpen, setHolidaysOpen] = useState(false);
    const [optionsOpen, setOptionsOpen] = useState(false);
    const [windowsOpen, setWindowsOpen] = useState(false);
    const [selectedBalanceYear, setBalanceYear] = useState<number>();
    const [colourBy, setColourBy] = useState<ColourBy>(readColourBy);
    const [layers, setLayers] = useState<Record<CalendarLayer, boolean>>(readLayers);
    const [eventOpen, setEventOpen] = useState<{ date?: string } | null>(null);
    const [optimizerOpen, setOptimizerOpen] = useState(false);
    const [optimizerMonths, setOptimizerMonths] = useState<3 | 6 | 12>(12);
    const [planPrefs, setPlanPrefs] = useState<PlanPrefs>({ budget: 10, months: [], length: 'any' });

    const changeTab = (next: Tab) => {
        // The week view opens on the month being looked at: today when it is in it, else its first day.
        if (next === 'week') {
            const m = monthOf(focusISO);
            if (m.year !== cursor.year || m.month0 !== cursor.month0) {
                const first = `${cursor.year}-${String(cursor.month0 + 1).padStart(2, '0')}-01`;
                setFocusISO(monthOf(today).year === cursor.year && monthOf(today).month0 === cursor.month0 ? today : first);
            }
        }
        setTab(next);
        try { localStorage.setItem(TAB_KEY, next); } catch { /* storage unavailable */ }
    };
    const changeColourBy = (next: ColourBy) => {
        setColourBy(next);
        try { localStorage.setItem(COLOUR_KEY, next); } catch { /* storage unavailable */ }
    };
    const toggleLayer = (layer: CalendarLayer) => setLayers(prev => {
        const next = { ...prev, [layer]: !prev[layer] };
        try { localStorage.setItem(LAYERS_KEY, JSON.stringify(next)); } catch { /* storage unavailable */ }
        return next;
    });
    const disabledLayerCount = (['leave', 'trip', 'holiday', 'event'] as CalendarLayer[]).filter(l => !layers[l]).length;
    const activeFilterCount = (memberIds.length > 0 ? 1 : 0) + (leaveOnly ? 1 : 0) + disabledLayerCount;
    const resetFilters = () => {
        setMemberIds([]);
        setLeaveOnly(false);
        setQuery('');
        setSearchOpen(false);
        setLayers({ ...ALL_LAYERS });
        try { localStorage.setItem(LAYERS_KEY, JSON.stringify(ALL_LAYERS)); } catch { /* storage unavailable */ }
    };
    const changeWeekStart = (next: WeekStart) => {
        setWeekStart(next);
        try { localStorage.setItem(WEEK_START_KEY, String(next)); } catch { /* storage unavailable */ }
    };

    const { users, trips, leave, entitlements, configs: savedConfigs, events, settings, me, isAdmin } = data;

    // Followed calendars cover every year: a year the workspace has no saved calendar for yet (this year, next year, the
    // year in view) is fetched once. An admin saves it for everyone; for anyone else it is used for this visit only.
    const [fetched, setFetched] = useState<SavedConfig[]>([]);
    const [holidayFailures, setHolidayFailures] = useState<string[]>([]);
    const [holidayRetry, setHolidayRetry] = useState(0);
    const tried = useRef(new Set<string>());
    const configs = useMemo(() => [...savedConfigs, ...fetched.filter(f => !savedConfigs.some(c => c.id === f.id))], [savedConfigs, fetched]);
    useEffect(() => {
        if (data.loading) return;
        const keys = [...new Set(savedConfigs.map(calendarKey))];
        const wanted = [...new Set([thisYear - 1, thisYear, thisYear + 1, cursor.year - 1, cursor.year])];
        missingYears(keys, configs, wanted).forEach(m => {
            const id = `${m.key}-${m.year}`;
            if (tried.current.has(id)) return;
            tried.current.add(id);
            fetchHolidays(m.countryCode, m.year, m.region)
                .then(async answer => {
                    const config = buildConfig(answer, m.countryName, new Date(), m.regionName);
                    if (isAdmin) await latest.current.addCalendar(config);
                    else setFetched(prev => [...prev.filter(c => c.id !== config.id), config]);
                })
                .catch(() => setHolidayFailures(previous => previous.includes(id) ? previous : [...previous, id]));
        });
        // configs is derived from savedConfigs and fetched, both listed.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [data.loading, savedConfigs, fetched, thisYear, cursor.year, isAdmin, holidayRetry]);
    const retryHolidays = () => {
        for (const id of holidayFailures) tried.current.delete(id);
        setHolidayFailures([]);
        setHolidayRetry(retry => retry + 1);
    };
    const workingDays = useMemo(() => workingDaysOf(settings), [settings]);
    const windowInput = useMemo(() => ({ today, members: users, trips, leave, configs, events, entitlements, workingDays }),
        [today, users, trips, leave, configs, events, entitlements, workingDays]);

    // Whose balances: the one member in view, else you.
    const subject: User | undefined = useMemo(() => {
        if (memberIds.length === 1) return users.find(u => u.id === memberIds[0]);
        return me ?? users[0];
    }, [memberIds, users, me]);
    const inView = useMemo(() => (memberIds.length > 0 ? users.filter(u => memberIds.includes(u.id)) : users), [memberIds, users]);

    const holidaysByMember = useMemo(() => new Map(
        users.map(user => [user.id, memberHolidays(user, configs, workingDays)]),
    ), [users, configs, workingDays]);

    // Counting rules per member: their followed holiday calendars and weekend rule.
    const contexts = useMemo(() => {
        const map = new Map<string, LeaveContext>();
        users.forEach(u => {
            const week = memberWorkingDays(u, workingDays);
            map.set(u.id, leaveContext(week, holidaysByMember.get(u.id) ?? [], events));
        });
        return map;
    }, [users, holidaysByMember, workingDays, events]);
    const contextFor = useCallback((id: string) => contexts.get(id) ?? leaveContext(workingDays, []), [contexts, workingDays]);

    // With one member in view the grid shows their own working week; otherwise the workspace's.
    const viewWeek = useMemo(() => (memberIds.length === 1 ? memberWorkingDays(subject, workingDays) : workingDays), [memberIds, subject, workingDays]);
    const holidays = useMemo(() => inView.length
        ? combinedMemberHolidays(new Map(inView.map(user => [user.id, holidaysByMember.get(user.id) ?? []])))
        : holidayDays(configs, undefined, viewWeek),
    [configs, inView, holidaysByMember, viewWeek]);
    const leaveColors = useMemo(
        () => (colourBy === 'type' ? Object.fromEntries(entitlements.map(e => [e.id, e.color])) as Record<string, LeaveColor> : undefined),
        [colourBy, entitlements],
    );
    const typeName = useCallback((id: string) => entitlements.find(e => e.id === id)?.name, [entitlements]);
    const items = useMemo(
        () => buildItems({ trips, leave, holidays, events, typeName }, { memberIds, leaveOnly, query, layers }, today, leaveColors),
        [trips, leave, holidays, events, typeName, memberIds, leaveOnly, query, layers, today, leaveColors],
    );

    const annualType = entitlements.find(type => type.category === 'Annual');
    const currentBalanceYear = annualType ? leaveYearOf(today, yearStartOf(annualType)) : thisYear;
    const balanceYear = selectedBalanceYear ?? currentBalanceYear;
    const balances = useMemo(
        () => (subject ? balancesFor({ user: subject, leave, entitlements, today, ctx: contextFor(subject.id) }, balanceYear) : []),
        [subject, leave, entitlements, today, contextFor, balanceYear],
    );
    const summary = useMemo(() => (subject ? summarise(balances, subject, balanceYear) : null), [balances, subject, balanceYear]);
    const hasFiniteBalance = balances.some(b => b.total !== null && !b.unlimited);
    const optimizerDaysLeft = useMemo(() => {
        if (!optimizerOpen || !subject) return null;
        const current = balancesFor({ user: subject, leave, entitlements, today, ctx: contextFor(subject.id) }, currentBalanceYear);
        return current.some(b => b.total !== null && !b.unlimited) ? summarise(current, subject, currentBalanceYear).left : null;
    }, [optimizerOpen, subject, leave, entitlements, today, contextFor, currentBalanceYear]);
    const years = useMemo(() => calendarYears(users, leave, currentBalanceYear), [users, leave, currentBalanceYear]);
    const next = useMemo(() => nextLeave(leave, subject ? [subject.id] : [], today), [leave, subject, today]);
    const nextName = next ? leaveTitle(next, typeName) : '';

    // The subject's trips whose leave needs a look (working days without leave, refused leave, ...).
    const attention = useMemo(
        () => (subject && entitlements.length > 0 ? tripsNeedingAttention(trips, subject, leave, contextFor(subject.id), today) : []),
        [subject, entitlements.length, trips, leave, contextFor, today],
    );
    // The signed-in member's own reminders, when the calendar shows them (the trips card above covers trip issues).
    const reminders = useMemo(
        () => (subject && me && subject.id === me.id && entitlements.length > 0
            ? leaveReminders(subject, leave, entitlements, contextFor(subject.id), today, { name: e => leaveTitle(e, typeName) })
            : []),
        [subject, me, leave, entitlements, contextFor, today, typeName],
    );
    const upcomingHolidays = useMemo(() => holidays.filter(h => h.counted && h.observed >= today).slice(0, 3), [holidays, today]);
    const optimizerInput = useMemo(() => {
        if (!optimizerOpen || !subject) return null;
        const ctx = contextFor(subject.id);
        const to = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 + optimizerMonths, +today.slice(8, 10))).toISOString().slice(0, 10);
        const holidays = holidaysByMember.get(subject.id) ?? [];
        const booked = new Set<string>();
        const unavailable = new Set<string>();
        const projection = memberAvailability(subject, leave, ctx, today, { startDate: addDaysISO(today, -10), endDate: addDaysISO(to, 10) });
        for (const day of projection) {
            if (day.working === 0) continue;
            if (day.confirmed === 1) booked.add(day.iso);
            // The current editor accepts whole-day optimizer selections. A partial or pending day needs review.
            else if (day.conditional > 0 || day.confirmed > 0) unavailable.add(day.iso);
        }
        return { from: today, to, workingDays: ctx.workingDays, holidays, offDays: ctx.offDays, workDays: ctx.workDays, booked, unavailable };
    }, [optimizerOpen, subject, contextFor, leave, today, optimizerMonths, holidaysByMember]);
    const optimizer = useMemo(() => optimizerInput ? suggestBreaks(optimizerInput) : [], [optimizerInput]);
    const myTrips = useMemo(() => items.filter(i => i.kind === 'trip').map(i => i.trip!), [items]);

    const yearPlan = useMemo(() => {
        if (!optimizerInput) return null;
        const len = BREAK_LENGTHS[planPrefs.length];
        return planYear({
            ...optimizerInput, from: addDaysISO(today, 1),
            budget: planPrefs.budget, months: planPrefs.months, minDays: len.min, maxDays: len.max,
        });
    }, [optimizerInput, today, planPrefs]);
    // Opening the optimizer starts from what is left this year.
    const openedFor = useRef<string | null>(null);
    useEffect(() => {
        if (!optimizerOpen) { openedFor.current = null; return; }
        if (!subject || openedFor.current === subject.id) return;
        openedFor.current = subject.id;
        setPlanPrefs(p => ({ ...p, budget: Math.max(0, Math.floor(optimizerDaysLeft ?? 0)) }));
        // Only when the sheet opens (or the member changes): later edits to leave must not reset the budget being set.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [optimizerOpen, subject?.id]);

    const canEditLeave = useCallback((memberId: string) => isAdmin || Boolean(me && memberId === me.id), [isAdmin, me]);

    /* ------------------------------ actions ------------------------------ */

    const attempt = async (run: () => Promise<void>, fallback = "That didn't save. Try again.") => {
        try { await run(); } catch (e) { toast.error(errorMessage(e, fallback)); }
    };

    const shiftMonth = useCallback((by: number) => {
        setCursor(c => {
            const d = new Date(Date.UTC(c.year, c.month0 + by, 1));
            return { year: d.getUTCFullYear(), month0: d.getUTCMonth() };
        });
    }, []);
    const goToday = () => { setCursor(monthOf(today)); setFocusISO(today); };
    const step = (by: number) => {
        if (tab === 'year') setCursor(c => ({ ...c, year: c.year + by }));
        else if (tab === 'week') setFocusISO(f => addDaysISO(f, 7 * by));
        else shiftMonth(by);
    };
    // The week view follows the focused day; the month (and the balances' year) follow it there.
    useEffect(() => {
        if (tab !== 'week') return;
        const m = monthOf(focusISO);
        setCursor(c => (c.year === m.year && c.month0 === m.month0 ? c : m));
    }, [tab, focusISO]);

    const openDay = (iso: string) => { setFocusISO(iso); setDay(iso); };
    const startLeave = (iso?: string) => {
        setDay(null);
        setLeaveTarget({ kind: 'new', date: iso, memberId: subject?.id });
    };

    const revertSavedLeave = useCallback(async (saved: LeaveEntry, before?: LeaveEntry) => {
        if (!saved.version) throw new Error('The saved version is unavailable. Review the leave on the calendar.');
        if (before) {
            await dataService.applyBatch({ upsertLeave: [{ ...before, version: saved.version }] }, { strictLeaveVersions: true });
        } else {
            await dataService.applyBatch({ deleteLeave: [{ id: saved.id, version: saved.version }] });
        }
    }, []);

    const saveEntry = async (entry: LeaveEntry, before?: LeaveEntry) => {
        const saved = await data.saveLeave(entry);
        undo.show(before ? 'Leave saved' : 'Leave added', () => attempt(() => revertSavedLeave(saved, before)));
    };
    // Dragging on the grid (leave Phase 2c): days picked open new leave for them; a leave bar dragged moves the leave.
    const pickDays = useCallback((start: string, end: string) => {
        setDay(null);
        setLeaveTarget({ kind: 'new', date: start, endDate: end, memberId: subject?.id });
    }, [subject]);
    const movable = useCallback((key: string) => {
        const entry = items.find(i => i.key === key)?.entry;
        return entry && (isAdmin || entry.memberId === me?.id) ? entry : undefined;
    }, [items, isAdmin, me]);
    const dragLeave = useCallback((entry: LeaveEntry, by: number) => {
        const moved = moveLeave(entry, by, users.find(u => u.id === entry.memberId));
        void attempt(async () => {
            const saved = await latest.current.saveLeave(moved);
            undo.show(`Moved to ${formatDateRange(moved.startDate, moved.endDate)}${moved.state !== entry.state ? ', to be asked again' : ''}`, () => attempt(() => revertSavedLeave(saved, entry)));
        }, "Couldn't move the leave.");
    }, [users, undo, revertSavedLeave]);
    const removeLeave = async (entry: LeaveEntry) => {
        await attempt(async () => {
            await data.deleteLeave(entry);
            undo.show('Leave removed', () => attempt(async () => {
                await dataService.applyBatch({ upsertLeave: [{ ...entry, version: 0 }] }, { strictLeaveVersions: true });
            }));
        }, "Couldn't remove the leave.");
        setLeaveTarget(null);
    };

    const toggleHolidayDay = (configId: string, holidayId: string, name: string, included: boolean) => {
        const config = latest.current.configs.find(c => c.id === configId);
        if (!config) return;
        void attempt(async () => {
            await data.setHolidayIncluded(config, holidayId, included);
            undo.show(`${name} is ${included ? 'a day off' : 'not a day off'}`, () => attempt(async () => {
                const current = latest.current.configs.find(c => c.id === configId);
                if (current) await latest.current.setHolidayIncluded(current, holidayId, !included);
            }));
        });
    };
    const followCalendar = (member: User, key: string, name: string, linked: boolean) => {
        void attempt(async () => {
            await data.setMemberCalendar(member, key, linked);
            undo.show(`${linked ? 'Following' : 'Stopped following'} ${name}`, () => attempt(async () => {
                const current = latest.current.users.find(u => u.id === member.id);
                if (current) await latest.current.setMemberCalendar(current, key, !linked);
            }));
        });
    };
    const addHolidayDay = (config: SavedConfig, date: string, name: string) => {
        void attempt(async () => {
            const next = withCustomHoliday(config, date, name);
            await data.saveCalendar(next);
            undo.show(`Added ${name || 'a holiday'}`, () => attempt(() => latest.current.saveCalendar(config)));
        });
    };
    const removeHolidayDay = (config: SavedConfig, holidayId: string) => {
        void attempt(async () => {
            const name = config.holidays.find(h => h.id === holidayId)?.name ?? 'Holiday';
            await data.saveCalendar(withoutHoliday(config, holidayId));
            undo.show(`Removed ${name}`, () => attempt(() => latest.current.saveCalendar(config)));
        });
    };

    const saveEvent = async (event: CustomEvent) => {
        await data.addEvent(event);
        undo.show(`Added ${event.name}`, () => attempt(() => latest.current.deleteEvent(event.id)));
    };
    const removeEvent = (event: CustomEvent) => {
        void attempt(async () => {
            await data.deleteEvent(event.id);
            undo.show(`Removed ${event.name}`, () => attempt(async () => { await latest.current.addEvent(event); }));
        }, "Couldn't remove the event.");
    };
    const addCalendar = async (config: SavedConfig, regionalSkipped: number) => {
        const existed = latest.current.configs.some(c => c.id === config.id);
        await data.addCalendar(config);
        // A member who already follows calendars follows the new one too; with none followed every calendar shows anyway.
        const who = subject;
        if (!existed && who && followedKeys(who).length > 0 && !followedKeys(who).includes(calendarKey(config)) && (isAdmin || who.id === me?.id)) await data.setMemberCalendar(who, calendarKey(config), true);
        toast.success(`${config.regionName ? `${config.countryName}, ${config.regionName}` : config.countryName} ${config.year}: ${config.holidays.length} ${config.holidays.length === 1 ? 'holiday' : 'holidays'} ${existed ? 'refreshed' : 'added'}${regionalSkipped > 0 ? ` (${regionalSkipped} regional left out)` : ''}`);
        setCursor(c => (c.year === config.year ? c : { ...c, year: config.year }));
    };
    const removeCalendar = async (config: SavedConfig) => {
        await attempt(async () => { await data.removeCalendar(config); toast.success(`${config.countryName} ${config.year} removed`); }, "Couldn't remove the calendar.");
    };
    /** Adds every planned break as an idea (a draft: on the calendar, counting nothing until planned or confirmed). */
    const planAll = async (breaks: PlannedBreak[]) => {
        if (!subject || breaks.length === 0) return;
        const type = entitlements.find(e => e.category === 'Annual') ?? entitlements.find(e => e.category !== 'Sick' && e.category !== 'Unpaid');
        const ideas: LeaveEntry[] = breaks.filter(b => b.leaveDates.length > 0).map(b => ({
            id: newLeaveId(), version: 0, memberId: subject.id, name: `Break: ${breakSentence(b).toLowerCase()}`, ...exactLeaveSpan(b.leaveDates),
            state: 'draft', ...(type ? { entitlementId: type.id } : {}), note: `Suggested by the optimizer: ${formatDateRange(b.start, b.end)} off${b.holidays.length ? ` around ${b.holidays.join(', ')}` : ''}.`,
        }));
        if (ideas.length === 0) return;
        const versions = await dataService.applyBatch({ upsertLeave: ideas });
        const saved = ideas.map(({ id }) => ({ id, version: versions.leave?.[id] }));
        await data.reload();
        setOptimizerOpen(false);
        undo.show(`${ideas.length} ${ideas.length === 1 ? 'idea' : 'ideas'} added`, () => attempt(async () => {
            const deleteLeave = saved.flatMap(({ id, version }) => version === undefined ? [] : [{ id, version }]);
            if (deleteLeave.length !== saved.length) throw new Error('Saved versions are unavailable. Review the ideas on the calendar.');
            await dataService.applyBatch({ deleteLeave });
            await latest.current.reload();
        }));
    };
    const planBreak = (s: { leaveDates: string[] }) => {
        if (s.leaveDates.length === 0) return;
        setOptimizerOpen(false);
        const { startDate, endDate, excludedDates } = exactLeaveSpan(s.leaveDates);
        setLeaveTarget({ kind: 'new', date: startDate, endDate, excludedDates, memberId: subject?.id });
    };

    const toggleMember = (id: string) => setMemberIds(ids => (ids.includes(id) ? ids.filter(i => i !== id) : [...ids, id]));

    const calendarOverflowItems: OverflowMenuItem[] = [
        ...(isAdmin ? [{ id: 'event', label: 'Add an event', icon: Star, onSelect: () => setEventOpen({}) }] : []),
        { id: 'holidays', label: 'Holidays', icon: Flag, onSelect: () => setHolidaysOpen(true), separated: isAdmin },
        { id: 'optimizer', label: 'Leave optimizer', icon: Sparkle, onSelect: () => setOptimizerOpen(true) },
        { id: 'options', label: 'Calendar options', icon: Gear, onSelect: () => setOptionsOpen(true) },
    ];

    const calendarFilterChips: ActiveFilterChip[] = [];
    if (memberIds.length > 0) {
        const names = memberIds
            .map(id => users.find(u => u.id === id)?.name.split(' ')[0])
            .filter(Boolean)
            .join(', ');
        calendarFilterChips.push({ id: 'members', label: names || `${memberIds.length} members`, onRemove: () => setMemberIds([]) });
    }
    if (leaveOnly) calendarFilterChips.push({ id: 'leaveOnly', label: 'Leave only', onRemove: () => setLeaveOnly(false) });
    (['leave', 'trip', 'holiday', 'event'] as CalendarLayer[]).forEach(layer => {
        if (!layers[layer]) {
            const label = layer === 'leave' ? 'Leave' : layer === 'trip' ? 'Trips' : layer === 'holiday' ? 'Holidays' : 'Events';
            calendarFilterChips.push({ id: `hide-${layer}`, label: `Hide ${label}`, onRemove: () => toggleLayer(layer) });
        }
    });
    if (query.trim()) calendarFilterChips.push({ id: 'query', label: `"${query.trim()}"`, onRemove: () => { setQuery(''); setSearchOpen(false); } });

    /* ------------------------------ states ------------------------------- */

    if (data.loading) {
        return (
            <div className="px-3 pt-2 sm:px-6" aria-busy="true">
                <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4">
                    <div className="h-12 w-48 animate-pulse rounded-full bg-rp-surface/70" />
                    <div className="h-20 animate-pulse rounded-rp-card bg-rp-surface/70" />
                    <div className="h-[34rem] animate-pulse rounded-rp-card bg-rp-surface/70" />
                </div>
            </div>
        );
    }

    const monthStart = `${cursor.year}-${String(cursor.month0 + 1).padStart(2, '0')}-01`;
    const monthEnd = `${cursor.year}-${String(cursor.month0 + 1).padStart(2, '0')}-${String(new Date(Date.UTC(cursor.year, cursor.month0 + 1, 0)).getUTCDate()).padStart(2, '0')}`;
    const monthItems = items.filter(i => i.end >= monthStart && i.start <= monthEnd);
    const scheduleItems = items.filter(i => i.end >= today);
    const shownWeek = weekOf(focusISO, weekStart);
    const heading = tab === 'year' ? String(cursor.year) : tab === 'week' ? formatDateRange(shownWeek[0], shownWeek[6]) : `${MONTH_NAMES[cursor.month0]} ${cursor.year}`;

    const openItem = (item: CalendarItem, iso: string) => openDay(iso);
    const daysToNext = next ? daysBetween(today, next.startDate) : null;

    return (
        <div className="custom-scrollbar h-full overflow-y-auto px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16">
            <div className="mx-auto flex w-full max-w-[1180px] flex-col gap-4 lg:gap-6">
                <MobileNavBar
                    variant="root"
                    title="Calendar"
                    trailing={
                        <div className="flex items-center gap-1.5">
                            <button
                                type="button"
                                aria-label="Search the calendar"
                                aria-pressed={searchOpen}
                                onClick={() => setSearchOpen(o => !o)}
                                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                <MagnifyingGlass size={18} aria-hidden />
                            </button>
                            <OverflowMenu label="More calendar actions" items={calendarOverflowItems} />
                            <PrimaryButton iconOnly icon={Plus} label="Add leave" onClick={() => startLeave()} />
                        </div>
                    }
                />
                <div className="hidden items-center justify-between gap-3 md:flex">
                    <h1 className="text-[2rem] font-semibold leading-[1.04] tracking-[-0.025em] text-rp-ink sm:text-[2.34rem]">Calendar</h1>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            aria-label="Search the calendar"
                            aria-pressed={searchOpen}
                            onClick={() => setSearchOpen(o => !o)}
                            className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                        >
                            <MagnifyingGlass size={18} aria-hidden />
                        </button>
                        <OverflowMenu label="More calendar actions" items={calendarOverflowItems} />
                        <PrimaryButton icon={Plus} onClick={() => startLeave()}>Add leave</PrimaryButton>
                    </div>
                </div>

                {searchOpen || query ? (
                    <div className="flex min-h-11 items-center gap-2 rounded-full border border-rp-line bg-rp-surface px-4 rp-shadow-soft">
                        <MagnifyingGlass size={16} className="shrink-0 text-rp-muted" aria-hidden />
                        <input
                            type="search"
                            value={query}
                            onChange={e => setQuery(e.target.value)}
                            placeholder="Search trips and holidays"
                            aria-label="Search the calendar"
                            autoFocus={searchOpen && !query}
                            className="min-w-0 flex-1 bg-transparent text-base text-rp-ink outline-none placeholder:text-rp-muted md:text-sm"
                        />
                        <button
                            type="button"
                            aria-label="Close search"
                            onClick={() => { setQuery(''); setSearchOpen(false); }}
                            className="inline-flex size-8 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                        >
                            <X size={15} aria-hidden />
                        </button>
                    </div>
                ) : null}

                {data.error ? (
                    <div className={card}>
                        <RpEmpty title="Couldn't load the calendar" action={<button type="button" className={cn(PILL, 'bg-rp-ink text-rp-on-ink')} onClick={() => void data.reload()}>Try again</button>}>
                            {data.error}
                        </RpEmpty>
                    </div>
                ) : null}

                {holidayFailures.length > 0 ? (
                    <div role="status" className={cn(card, 'flex flex-wrap items-center justify-between gap-2 p-3 text-sm text-rp-ink')}>
                        <span>Holiday data is incomplete. Leave estimates may change.</span>
                        <button type="button" className={cn(PILL, 'bg-rp-inset text-rp-ink')} onClick={retryHolidays}>Retry holidays</button>
                    </div>
                ) : null}

                {summary ? (
                    <>
                        <div className="grid grid-cols-3 divide-x divide-rp-line/60 rounded-rp-tile bg-rp-surface py-3 text-center rp-shadow-rest md:hidden">
                            <div className="flex min-w-0 flex-col items-center gap-0.5 px-2">
                                <span className="rp-tabular text-lg font-semibold leading-tight text-rp-ink">{summary.used}</span>
                                <span className="text-2xs font-medium text-rp-muted">Days taken</span>
                            </div>
                            <div className="flex min-w-0 flex-col items-center gap-0.5 px-2">
                                <span className="rp-tabular text-lg font-semibold leading-tight text-rp-ink">{hasFiniteBalance ? summary.left : '—'}</span>
                                <span className="text-2xs font-medium text-rp-muted">Days left</span>
                            </div>
                            <div className="flex min-w-0 flex-col items-center gap-0.5 px-2">
                                <span className="rp-tabular text-lg font-semibold leading-tight text-rp-ink">
                                    {next && daysToNext !== null ? (daysToNext <= 0 ? 'Now' : `${daysToNext}d`) : 'None'}
                                </span>
                                <span className="text-2xs font-medium text-rp-muted">Next leave</span>
                            </div>
                        </div>
                        <div className="hidden grid-cols-3 items-start gap-2 sm:gap-3 md:grid lg:gap-4">
                            <CalendarTile tone="ink" icon={CalendarCheck} value={summary.used} unit={summary.used === 1 ? 'day taken' : 'days taken'} sub={`${summary.planned} planned · leave year ${balanceYear}`} />
                            <CalendarTile tone="green" icon={SunHorizon} value={hasFiniteBalance ? summary.left : '—'} unit="days left" sub={!hasFiniteBalance ? 'No tracked allowance' : summary.total > 0 ? `of ${summary.total} · leave year ${balanceYear}` : `Leave year ${balanceYear}`} />
                            {next && daysToNext !== null ? (
                                daysToNext <= 0
                                    ? <CalendarTile tone="mustard" icon={Clock} value="Now" unit="on leave" sub={nextName} />
                                    : <CalendarTile tone="mustard" icon={Clock} value={daysToNext} unit={daysToNext === 1 ? 'day to leave' : 'days to leave'} sub={`${nextName} · ${formatDate(next.startDate, 'short')}`} />
                            ) : (
                                <CalendarTile tone="mustard" icon={Clock} value="None" unit="coming" sub="No leave planned" />
                            )}
                        </div>
                    </>
                ) : null}

                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="md:hidden min-w-0 flex-1">
                        <SelectMenu<Tab>
                            label="Calendar view"
                            value={tab}
                            onChange={changeTab}
                            className="w-full justify-between"
                            options={TABS.map(t => ({ value: t.id, label: t.title, icon: t.icon }))}
                        />
                    </div>
                    <div role="tablist" aria-label="Calendar view" className="hidden w-fit items-center gap-0.5 rounded-full border border-rp-line/60 bg-rp-inset p-1 md:inline-flex">
                        {TABS.map(t => {
                            const IconC = t.icon;
                            const selected = tab === t.id;
                            return (
                                <button
                                    key={t.id}
                                    type="button"
                                    role="tab"
                                    aria-selected={selected}
                                    onClick={() => changeTab(t.id)}
                                    className={cn(
                                        'inline-flex min-h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium whitespace-nowrap outline-none transition-all duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted',
                                        selected ? 'bg-rp-surface dark:bg-rp-line text-rp-ink rp-shadow-rest' : 'text-rp-muted hover:text-rp-ink'
                                    )}
                                >
                                    <IconC size={15} aria-hidden />
                                    <span>{t.title}</span>
                                </button>
                            );
                        })}
                    </div>
                    <FilterControl
                        activeCount={activeFilterCount + (query.trim() ? 1 : 0)}
                        title="Calendar filters"
                        onReset={resetFilters}
                    >
                        {users.length > 1 ? (
                            <FilterSection title="Members">
                                <div className="flex flex-wrap gap-1.5">
                                    <button
                                        type="button"
                                        aria-pressed={memberIds.length === 0}
                                        onClick={() => setMemberIds([])}
                                        className={cn(
                                            'inline-flex min-h-10 items-center gap-1.5 rounded-full border px-3 text-xs font-medium transition-colors',
                                            memberIds.length === 0 ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink' : 'border-rp-line/70 bg-rp-inset/45 text-rp-muted hover:text-rp-ink'
                                        )}
                                    >
                                        <Users size={14} aria-hidden /> Everyone
                                    </button>
                                    {users.map(u => {
                                        const active = memberIds.includes(u.id);
                                        return (
                                            <button
                                                key={u.id}
                                                type="button"
                                                aria-pressed={active}
                                                onClick={() => toggleMember(u.id)}
                                                className={cn(
                                                    'inline-flex min-h-10 items-center gap-1.5 rounded-full border py-1 pr-3 pl-1.5 text-xs font-medium transition-colors',
                                                    active ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink' : 'border-rp-line/70 bg-rp-inset/45 text-rp-muted hover:text-rp-ink'
                                                )}
                                            >
                                                <Avatar user={u} size={24} />
                                                {u.name.split(' ')[0]}
                                            </button>
                                        );
                                    })}
                                </div>
                            </FilterSection>
                        ) : null}
                        <FilterSection title="Mode">
                            <button
                                type="button"
                                aria-pressed={leaveOnly}
                                onClick={() => setLeaveOnly(v => !v)}
                                className={cn(
                                    'flex min-h-10 w-full items-center gap-2 rounded-rp-inset border px-3 text-left text-xs font-medium transition-colors',
                                    leaveOnly ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink' : 'border-rp-line/70 bg-rp-inset/45 text-rp-muted hover:text-rp-ink'
                                )}
                            >
                                <SunHorizon size={15} aria-hidden /> Leave only
                            </button>
                        </FilterSection>
                        <FilterSection title="Layers">
                            <div className="grid grid-cols-2 gap-1.5">
                                {([
                                    ['leave', 'Leave', SunHorizon],
                                    ['trip', 'Trips', Suitcase],
                                    ['holiday', 'Holidays', Flag],
                                    ['event', 'Events', Star],
                                ] as const).map(([layer, label, IconC]) => {
                                    const active = layers[layer];
                                    return (
                                        <button
                                            key={layer}
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => toggleLayer(layer)}
                                            className={cn(
                                                'flex min-h-10 items-center gap-2 rounded-rp-inset border px-3 text-xs font-medium transition-colors',
                                                active ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink' : 'border-rp-line/70 bg-rp-inset/45 text-rp-muted hover:text-rp-ink'
                                            )}
                                        >
                                            <IconC size={14} aria-hidden /> {label}
                                        </button>
                                    );
                                })}
                            </div>
                        </FilterSection>
                    </FilterControl>
                </div>

                <ActiveFilterChips chips={calendarFilterChips} onClearAll={resetFilters} />

                <div className={cn('grid items-start gap-4 lg:gap-6', tab !== 'year' && 'lg:grid-cols-[minmax(0,1fr)_21rem]')}>
                    <section aria-label="Calendar" className={cn(card, 'min-w-0 p-3 sm:p-5')}>
                        {tab !== 'schedule' ? (
                            <div className="mb-3 flex items-center justify-between gap-1">
                                <RpIconButton label={tab === 'year' ? 'Previous year' : tab === 'week' ? 'Previous week' : 'Previous month'} tone="ghost" onClick={() => step(-1)}><CaretLeft size={20} /></RpIconButton>
                                <h2 aria-live="polite" className="rp-tabular min-w-0 flex-1 text-center text-base font-medium text-rp-ink sm:text-lg">{heading}</h2>
                                <RpIconButton label={tab === 'year' ? 'Next year' : tab === 'week' ? 'Next week' : 'Next month'} tone="ghost" onClick={() => step(1)}><CaretRight size={20} /></RpIconButton>
                                <button type="button" onClick={goToday} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Today</button>
                            </div>
                        ) : null}

                        {/* A short fade in when the view or month changes; no exit, so a key press lands on the new month at once. */}
                        <motion.div
                            key={tab === 'month' ? `m-${cursor.year}-${cursor.month0}` : tab === 'year' ? `y-${cursor.year}` : tab === 'week' ? `w-${shownWeek[0]}` : 's'}
                            initial={{ opacity: 0 }}
                            animate={{ opacity: 1 }}
                            transition={{ duration: 0.15 }}
                        >
                                {tab === 'month' ? (
                                    <>
                                        <MonthGrid
                                            year={cursor.year}
                                            month0={cursor.month0}
                                            weekStart={weekStart}
                                            items={items}
                                            workingDays={viewWeek}
                                            today={today}
                                            selected={day}
                                            focusISO={focusISO}
                                            compact={mobile}
                                            onFocusISO={setFocusISO}
                                            onOpen={openDay}
                                            onShiftMonth={shiftMonth}
                                            wantFocus={wantFocus}
                                            onSelectRange={pickDays}
                                            onMoveLeave={dragLeave}
                                            movable={movable}
                                        />
                                        <Legend colourBy={colourBy} types={entitlements} />
                                        {mobile ? (
                                            <div className="mt-4">
                                                <h3 className="px-2 pb-1 text-sm font-medium text-rp-ink">{MONTH_NAMES[cursor.month0]}</h3>
                                                <AgendaList items={monthItems} from={monthStart} empty="Nothing this month" onOpen={openItem} today={today} />
                                            </div>
                                        ) : null}
                                    </>
                                ) : null}
                                {tab === 'week' ? (
                                    <>
                                        <WeekGrid
                                            weekStart={weekStart}
                                            items={items}
                                            workingDays={viewWeek}
                                            today={today}
                                            selected={day}
                                            focusISO={focusISO}
                                            compact={mobile}
                                            onFocusISO={setFocusISO}
                                            onOpen={openDay}
                                            wantFocus={wantFocus}
                                            onSelectRange={pickDays}
                                            onMoveLeave={dragLeave}
                                            movable={movable}
                                        />
                                        <Legend colourBy={colourBy} types={entitlements} />
                                    </>
                                ) : null}
                                {tab === 'year' ? (
                                    <YearGrid
                                        year={cursor.year}
                                        weekStart={weekStart}
                                        items={items}
                                        workingDays={viewWeek}
                                        today={today}
                                        onOpenDay={openDay}
                                        onOpenMonth={m => { setCursor({ year: cursor.year, month0: m }); changeTab('month'); }}
                                    />
                                ) : null}
                                {tab === 'schedule' ? (
                                    <AgendaList items={scheduleItems} grouped cap empty="Nothing coming up" onOpen={openItem} today={today} />
                                ) : null}
                        </motion.div>
                    </section>

                    <aside className={cn('flex min-w-0 flex-col gap-4 lg:gap-6', tab === 'year' && 'lg:grid lg:grid-cols-2 lg:items-start')}>
                        <LeaveBalances
                            member={subject}
                            year={balanceYear}
                            years={years}
                            onYear={setBalanceYear}
                            balances={balances}
                            summary={summary ?? { year: balanceYear, used: 0, planned: 0, pending: 0, left: 0, total: 0 }}
                            onMember={onMemberClick}
                        />
                        {users.length > 0 ? (
                            <button type="button" onClick={() => setWindowsOpen(true)} className={cn(PILL, card, 'justify-start text-rp-ink')}>
                                <Users size={18} aria-hidden /> Find a travel window
                            </button>
                        ) : null}
                        <LeaveAttention items={attention} onOpenTrip={id => onTripClick?.(id)} />
                        <LeaveReminders
                            reminders={reminders}
                            onOpenEntry={id => { const entry = leave.find(e => e.id === id); if (entry) setLeaveTarget({ kind: 'edit', entry }); }}
                            onSettings={onNavigate ? () => {
                                try { localStorage.setItem('wandergrid_settings_new_tab', 'leave'); } catch { /* storage unavailable */ }
                                onNavigate('/settings');
                            } : undefined}
                        />
                        <section aria-label="Public holidays" className={cn(card, 'flex flex-col gap-2 p-4 sm:p-5')}>
                            <div className="flex items-center justify-between gap-2">
                                <h2 className="text-base font-medium text-rp-ink">Public holidays</h2>
                                <button type="button" onClick={() => setHolidaysOpen(true)} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}><Flag size={16} aria-hidden /> Manage</button>
                            </div>
                            {upcomingHolidays.length === 0 ? (
                                <p className="text-sm text-rp-muted">{configs.length === 0 ? 'No holiday calendars yet.' : 'No more holidays this year.'}</p>
                            ) : (
                                <ul className="flex flex-col">
                                    {upcomingHolidays.map(h => (
                                        <li key={`${h.configId}-${h.id}`}>
                                            <button type="button" onClick={() => { setCursor(monthOf(h.observed)); openDay(h.observed); }} className="flex min-h-11 w-full items-center gap-3 rounded-rp-inset px-2 text-left outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted">
                                                <Flag size={16} className="shrink-0 text-rp-ochre" aria-hidden />
                                                <span className="min-w-0 flex-1 truncate text-sm font-medium text-rp-ink">{h.name}</span>
                                                <span className="rp-tabular shrink-0 text-xs text-rp-muted">{formatDate(h.observed, 'weekday-short')}</span>
                                            </button>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </section>
                    </aside>
                </div>
            </div>

            <DayPanel
                iso={day}
                mobile={mobile}
                onClose={() => setDay(null)}
                items={day ? itemsOn(items, day) : []}
                users={users}
                entitlements={entitlements}
                contextFor={contextFor}
                canEditLeave={canEditLeave}
                onEditLeave={entry => { setDay(null); setLeaveTarget({ kind: 'edit', entry }); }}
                onPlanTrip={onNavigate ? entry => {
                    setDay(null);
                    const q = new URLSearchParams({ new: '1', start: entry.startDate, end: entry.endDate || entry.startDate, leave: entry.id, ...(entry.name ? { to: entry.name } : {}) });
                    onNavigate(`/trips?${q.toString()}`);
                } : undefined}
                onLeaveForTrip={trip => { setDay(null); setLeaveTarget({ kind: 'new', tripId: trip.id, memberId: (me && trip.participants?.includes(me.id) ? me.id : trip.participants?.[0]) ?? subject?.id }); }}
                onOpenTrip={id => { setDay(null); onTripClick?.(id); }}
                onAddLeave={startLeave}
                onManageHolidays={() => { setDay(null); setHolidaysOpen(true); }}
                canManageEvents={isAdmin}
                onRemoveEvent={removeEvent}
            />
            <LeaveSheet
                target={leaveTarget}
                users={users}
                trips={trips}
                leave={leave}
                entitlements={entitlements}
                contextFor={contextFor}
                meId={me?.id}
                isAdmin={isAdmin}
                today={today}
                onClose={() => setLeaveTarget(null)}
                onSave={saveEntry}
                onRemove={removeLeave}
                onOpenTrip={id => { setLeaveTarget(null); onTripClick?.(id); }}
            />
            <HolidaysSheet
                open={holidaysOpen}
                onClose={() => setHolidaysOpen(false)}
                configs={configs}
                member={subject}
                canLink={isAdmin || Boolean(subject && me && subject.id === me.id)}
                canEditDays={isAdmin}
                initialYear={cursor.year}
                onLink={(member, config, linked) => followCalendar(member, calendarKey(config), config.regionName ? `${config.countryName}, ${config.regionName}` : config.countryName, linked)}
                onAddDay={addHolidayDay}
                onRemoveDay={removeHolidayDay}
                onToggleDay={(config, holidayId, included) => toggleHolidayDay(config.id, holidayId, config.holidays.find(h => h.id === holidayId)?.name ?? 'Holiday', included)}
                thisYear={thisYear}
                onAddCalendar={addCalendar}
                onRemoveCalendar={removeCalendar}
            />
            {windowsOpen ? (
                <TravelWindowSheet input={windowInput} initialMembers={memberIds.length ? memberIds : me ? [me.id] : []} onClose={() => setWindowsOpen(false)} />
            ) : null}
            <OptionsSheet
                open={optionsOpen} onClose={() => setOptionsOpen(false)}
                weekStart={weekStart} onWeekStart={changeWeekStart} colourBy={colourBy} onColourBy={changeColourBy}
                trips={myTrips} leave={leave.filter(e => e.memberId === me?.id)} typeName={typeName}
                holidayCalendars={me && followedKeys(me).length ? configsFor(savedConfigs, [me]) : []}
                holidayWorkingDays={memberWorkingDays(me, workingDays)} holidayWeekendRule={me?.holidayWeekendRule}
            />
            <EventSheet open={eventOpen !== null} date={eventOpen?.date} today={today} onClose={() => setEventOpen(null)} onSave={saveEvent} />
            <OptimizerSheet
                open={optimizerOpen}
                onClose={() => setOptimizerOpen(false)}
                suggestions={optimizer}
                plan={yearPlan}
                prefs={planPrefs}
                onPrefs={setPlanPrefs}
                onPlanAll={planAll}
                today={today}
                memberName={subject?.name}
                daysLeft={optimizerDaysLeft}
                window={optimizerMonths}
                onWindow={setOptimizerMonths}
                hasHolidays={holidays.length > 0}
                canPlan={Boolean(subject && (isAdmin || subject.id === me?.id))}
                onPlan={planBreak}
                onOpenHolidays={() => { setOptimizerOpen(false); setHolidaysOpen(true); }}
            />
            {undo.host}
        </div>
    );
};

/** What the colours mean, each with its icon (colour is never the only signal). */
const Legend: React.FC<{ colourBy: ColourBy; types: { id: string; name: string; color: LeaveColor }[] }> = ({ colourBy, types }) => (
    <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 px-1 text-xs text-rp-muted" aria-label="Legend">
        {colourBy === 'type' ? types.map(t => <li key={t.id} className="flex items-center gap-1.5"><span className={cn('size-3 rounded-full', TINT[t.color]?.swatch ?? 'bg-rp-muted')} aria-hidden /> {t.name}</li>) : null}
        <li className="flex items-center gap-1.5"><span className="size-3 rounded-full bg-rp-mustard" aria-hidden /> Planned</li>
        <li className="flex items-center gap-1.5"><span className="size-3 rounded-full bg-rp-green" aria-hidden /> Confirmed</li>
        <li className="flex items-center gap-1.5"><span className="size-3 rounded-full bg-rp-ink" aria-hidden /> Travelling now</li>
        <li className="flex items-center gap-1.5"><span className="size-3 rounded-full bg-rp-line" aria-hidden /> Past</li>
        <li className="flex items-center gap-1.5"><Flag size={12} className="text-rp-ochre" aria-hidden /> Public holiday</li>
        <li className="flex items-center gap-1.5"><SunHorizon size={12} aria-hidden /> Leave</li>
    </ul>
);

export default CalendarNew;
