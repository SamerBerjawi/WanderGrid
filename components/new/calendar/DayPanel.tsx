import React from 'react';
import type { CustomEvent, EntitlementType, LeaveEntry, LeaveSpan, Trip, User } from '../../../types';
import { dayWeight, isRestDay, type CalendarItem, type LeaveContext } from '../../../utils/calendarModel';
import { leaveStateLabel } from '../../../utils/leaveEntry';
import { formatDate, formatDateRange } from '../../../utils/formatters';
import SmoothDrawer from '../../kokonutui/smooth-drawer';
import { ArrowUpRight, Flag, PencilSimple, Plus, Star, Suitcase, SunHorizon, Trash } from '../../ui/hugeicons';
import { Avatar } from '../member/Avatar';
import { RpEmpty, RpSheet } from '../ui';
import { STATE_LABEL, tripChip } from './calendarStyles';
import { ItemIcon } from './ItemIcon';
import { cn } from '../../../utils/cn';

/**
 * One day's detail: its holidays and events, every leave entry that covers it with what the day counts for, and
 * every trip, with a way to change the leave, add leave for a trip, or open the trip. A right sheet on wider screens, a Smooth
 * Drawer on phones.
 */

const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-surface active:scale-[0.97]';

const weightWords = (span: LeaveSpan, iso: string, ctx: LeaveContext): string => {
    if ((span.excludedDates || []).includes(iso)) return 'A day you work: not counted';
    if (isRestDay(iso, ctx)) return 'Weekend: not counted';
    if (ctx.offDays.has(iso)) return 'Holiday or company day off: not counted';
    const w = dayWeight(span, iso, ctx);
    return w === 0.5 ? 'Counts as half a day' : 'Counts as a day';
};

/** A leave entry's facts for one day: who, its leave type and what the day counts for, and its note. */
const LeaveLines: React.FC<{
    item: CalendarItem;
    iso: string;
    users: User[];
    entitlements: EntitlementType[];
    contextFor: (memberId: string) => LeaveContext;
    /** Inside a trip's card: no indent, and the member only when the trip has several travellers. */
    nested?: boolean;
    showWho?: boolean;
}> = ({ item, iso, users, entitlements, contextFor, nested, showWho = true }) => {
    const e = item.entry!;
    const who = users.find(u => u.id === e.memberId);
    const split = (e.allocations || []).length > 1;
    const type = entitlements.find(t => t.id === (e.entitlementId || e.allocations?.[0]?.entitlementId));
    const pad = nested ? '' : 'pl-[3.25rem]';
    return (
        <>
            {who && showWho ? (
                <p className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-rp-muted', pad)}>
                    <Avatar user={who} size={22} className="ring-2 ring-rp-inset" />
                    <span className="truncate">{who.name.split(' ')[0]}</span>
                </p>
            ) : null}
            <p className={cn('text-xs text-rp-ink', pad)}>
                {nested ? null : <SunHorizon size={14} className="mr-1 inline text-rp-ochre" aria-hidden />}
                {split ? 'Split across leave types' : type?.name ?? 'Time off, no leave type'} · {weightWords(e, iso, contextFor(e.memberId))}
            </p>
            {e.note ? <p className={cn('text-xs text-rp-muted', pad)}>{e.note}</p> : null}
        </>
    );
};

const DayBody: React.FC<{
    iso: string;
    items: CalendarItem[];
    users: User[];
    entitlements: EntitlementType[];
    contextFor: (memberId: string) => LeaveContext;
    canEditLeave: (memberId: string) => boolean;
    onEditLeave: (entry: LeaveEntry) => void;
    onLeaveForTrip: (trip: Trip) => void;
    /** Starts a trip over leave that has none. */
    onPlanTrip?: (entry: LeaveEntry) => void;
    onOpenTrip: (id: string) => void;
    onAddLeave: () => void;
    onManageHolidays: () => void;
    canManageEvents: boolean;
    onRemoveEvent: (event: CustomEvent) => void;
}> = ({ iso, items, users, entitlements, contextFor, canEditLeave, onEditLeave, onLeaveForTrip, onPlanTrip, onOpenTrip, onAddLeave, onManageHolidays, canManageEvents, onRemoveEvent }) => {
    if (items.length === 0) {
        return (
            <RpEmpty title="Nothing on this day" action={<button type="button" onClick={onAddLeave} className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}><Plus size={16} aria-hidden /> Add leave</button>} />
        );
    }
    // Leave taken for a trip shows inside the trip's card, as one thing.
    const leaveOf = new Map<string, CalendarItem[]>();
    items.forEach(i => { if (i.folded && i.entry?.tripId) leaveOf.set(i.entry.tripId, [...(leaveOf.get(i.entry.tripId) || []), i]); });
    return (
        <ul className="flex flex-col gap-2">
            {items.filter(i => !i.folded).map(item => {
                if (item.kind === 'holiday' && item.holiday) {
                    const h = item.holiday;
                    const members = h.memberIds?.map(id => users.find(u => u.id === id)?.name).filter(Boolean).join(', ');
                    return (
                        <li key={item.key} className="flex items-start gap-3 rounded-rp-inset bg-rp-inset px-3 py-3">
                            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-rp-ochre/15 text-rp-ochre"><Flag size={18} aria-hidden /></span>
                            <span className="min-w-0 flex-1">
                                <span className="block text-sm font-medium text-rp-ink">{h.name}</span>
                                <span className="block text-xs text-rp-muted">
                                    {h.countryName} · {h.counted ? 'Day off' : 'Not a day off'}{members ? ` for ${members}` : ''}
                                    {h.observed !== h.date ? ` · Observed instead of ${formatDate(h.date, 'weekday-short')}` : ''}
                                </span>
                            </span>
                            <button type="button" onClick={onManageHolidays} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>Manage</button>
                        </li>
                    );
                }
                if (item.kind === 'event' && item.event) {
                    return (
                        <li key={item.key} className="flex items-start gap-3 rounded-rp-inset bg-rp-inset px-3 py-3">
                            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-rp-navy/15 text-rp-navy"><Star size={18} aria-hidden /></span>
                            <span className="min-w-0 flex-1">
                                <span className="block text-sm font-medium text-rp-ink">{item.title}</span>
                                <span className="block text-xs text-rp-muted">{item.event.isWorkingDay ? 'A working day' : 'Not a working day'}</span>
                            </span>
                            {canManageEvents ? (
                                <button type="button" aria-label={`Remove ${item.title}`} onClick={() => onRemoveEvent(item.event!)} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}><Trash size={16} aria-hidden /> Remove</button>
                            ) : null}
                        </li>
                    );
                }
                if (item.kind === 'leave' && item.entry) {
                    const e = item.entry;
                    return (
                        <li key={item.key} className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset px-3 py-3">
                            <div className="flex items-start gap-3">
                                <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-rp-surface text-rp-ink"><ItemIcon item={item} size={18} /></span>
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-medium text-rp-ink">{item.title}</span>
                                    <span className="rp-tabular block text-xs text-rp-muted">{formatDateRange(e.startDate, e.endDate || e.startDate)}</span>
                                </span>
                                <span className={cn('inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-medium', tripChip(item))}>{leaveStateLabel(e, users.find(u => u.id === e.memberId))}</span>
                            </div>
                            <LeaveLines item={item} iso={iso} users={users} entitlements={entitlements} contextFor={contextFor} />
                            <div className="flex flex-wrap gap-2 pl-[3.25rem]">
                                {canEditLeave(e.memberId) ? (
                                    <button type="button" onClick={() => onEditLeave(e)} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>
                                        <PencilSimple size={16} aria-hidden /> Edit leave
                                    </button>
                                ) : null}
                                {e.tripId ? (
                                    <button type="button" onClick={() => onOpenTrip(e.tripId as string)} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>
                                        Open trip <ArrowUpRight size={16} aria-hidden />
                                    </button>
                                ) : onPlanTrip && canEditLeave(e.memberId) && e.state !== 'rejected' && e.state !== 'cancelled' ? (
                                    <button type="button" onClick={() => onPlanTrip(e)} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>
                                        <Suitcase size={16} aria-hidden /> Plan a trip for these days
                                    </button>
                                ) : null}
                            </div>
                        </li>
                    );
                }
                const trip = item.trip!;
                const who = users.filter(u => (trip.participants || []).includes(u.id));
                return (
                    <li key={item.key} className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset px-3 py-3">
                        <div className="flex items-start gap-3">
                            <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-rp-surface text-rp-ink"><ItemIcon item={item} size={18} /></span>
                            <span className="min-w-0 flex-1">
                                <span className="block truncate text-sm font-medium text-rp-ink">{trip.name}</span>
                                <span className="rp-tabular block text-xs text-rp-muted">{formatDateRange(trip.startDate, trip.endDate || trip.startDate)}{item.leave ? ' · linked leave' : ''}</span>
                            </span>
                            <span className={cn('inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-medium', tripChip(item))}>{STATE_LABEL[item.state]}</span>
                        </div>
                        {who.length > 0 ? (
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 pl-[3.25rem] text-xs text-rp-muted">
                                <span className="flex -space-x-1.5">{who.slice(0, 4).map(u => <Avatar key={u.id} user={u} size={22} className="ring-2 ring-rp-inset" />)}</span>
                                <span className="truncate">{who.map(u => u.name.split(' ')[0]).join(', ')}</span>
                            </p>
                        ) : null}
                        {(leaveOf.get(trip.id) || []).map(l => {
                            const e = l.entry!;
                            return (
                                <div key={l.key} className="ml-[3.25rem] flex flex-col gap-2 rounded-rp-inset bg-rp-surface px-3 py-2.5">
                                    <div className="flex items-center gap-2">
                                        <SunHorizon size={16} className="shrink-0 text-rp-ochre" aria-hidden />
                                        <span className="min-w-0 flex-1 truncate text-sm font-medium text-rp-ink">{l.title === trip.name ? 'Leave' : l.title}</span>
                                        <span className={cn('inline-flex h-6 shrink-0 items-center rounded-full px-2.5 text-xs font-medium', tripChip(l))}>{leaveStateLabel(e, users.find(u => u.id === e.memberId))}</span>
                                    </div>
                                    <LeaveLines item={l} iso={iso} users={users} entitlements={entitlements} contextFor={contextFor} nested showWho={who.length > 1} />
                                    {canEditLeave(e.memberId) ? (
                                        <div>
                                            <button type="button" onClick={() => onEditLeave(e)} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>
                                                <PencilSimple size={16} aria-hidden /> Edit leave
                                            </button>
                                        </div>
                                    ) : null}
                                </div>
                            );
                        })}
                        <div className="flex flex-wrap gap-2 pl-[3.25rem]">
                            {!item.leave && who.some(u => canEditLeave(u.id)) ? (
                                <button type="button" onClick={() => onLeaveForTrip(trip)} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>
                                    <Plus size={16} aria-hidden /> Add leave for this trip
                                </button>
                            ) : null}
                            <button type="button" onClick={() => onOpenTrip(trip.id)} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>
                                Open trip <ArrowUpRight size={16} aria-hidden />
                            </button>
                        </div>
                    </li>
                );
            })}
        </ul>
    );
};

export const DayPanel: React.FC<{
    iso: string | null;
    mobile: boolean;
    onClose: () => void;
    items: CalendarItem[];
    users: User[];
    entitlements: EntitlementType[];
    contextFor: (memberId: string) => LeaveContext;
    canEditLeave: (memberId: string) => boolean;
    onEditLeave: (entry: LeaveEntry) => void;
    onLeaveForTrip: (trip: Trip) => void;
    onPlanTrip?: (entry: LeaveEntry) => void;
    onOpenTrip: (id: string) => void;
    onAddLeave: (iso: string) => void;
    onManageHolidays: () => void;
    canManageEvents: boolean;
    onRemoveEvent: (event: CustomEvent) => void;
}> = ({ iso, mobile, onClose, items, users, entitlements, contextFor, canEditLeave, onEditLeave, onLeaveForTrip, onPlanTrip, onOpenTrip, onAddLeave, onManageHolidays, canManageEvents, onRemoveEvent }) => {
    const day = iso ?? '';
    const title = iso ? formatDate(iso, 'weekday-long') : '';
    const shown = items.filter(i => !i.folded).length;
    const count = shown === 0 ? 'Nothing planned' : `${shown} ${shown === 1 ? 'thing' : 'things'}`;
    const body = iso ? (
        <DayBody
            iso={day}
            items={items}
            users={users}
            entitlements={entitlements}
            contextFor={contextFor}
            canEditLeave={canEditLeave}
            onEditLeave={onEditLeave}
            onLeaveForTrip={onLeaveForTrip}
            onPlanTrip={onPlanTrip}
            onOpenTrip={onOpenTrip}
            onAddLeave={() => onAddLeave(day)}
            onManageHolidays={onManageHolidays}
            canManageEvents={canManageEvents}
            onRemoveEvent={onRemoveEvent}
        />
    ) : null;
    const add = (
        <button type="button" onClick={() => iso && onAddLeave(iso)} className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}>
            <Plus size={16} aria-hidden /> Add leave
        </button>
    );

    if (mobile) {
        return (
            <SmoothDrawer
                open={Boolean(iso)}
                onOpenChange={o => { if (!o) onClose(); }}
                title={title || ' '}
                description={count}
                action={add}
                detailsLabel="Show the day"
                hideDetailsLabel="Hide details"
                defaultExpanded={items.length > 0}
                peekHeight={140}
            >
                {body}
            </SmoothDrawer>
        );
    }
    return (
        <RpSheet open={Boolean(iso)} onClose={onClose} title={title} subtitle={count} width={420} footer={<>{<span />}{add}</>}>
            {body}
        </RpSheet>
    );
};
