import { describe, expect, it } from 'vitest';
import type { LeaveEntry, Trip } from '../../types';
import { afterDateChange, editedKeys, fixedReason, legMinutes, planShift, type ShiftInput } from '../../utils/tripShift';
import { applyProposal, getAt, lastUndoable, setAt, undoChange, validateProposal } from '../../utils/proposal';

// A made-up trip: a booked flight, a flexible train, a stay with a reference, a free activity and a timed one.
const trip: Trip = {
    id: 't1', name: 'Sample trip', location: 'Harbour Town', startDate: '2027-03-25', endDate: '2027-03-29', status: 'Planning', participants: ['u1'], version: 4,
    transports: [
        { id: 'l1', itineraryId: 'i1', type: 'One-Way', mode: 'Flight', provider: 'Sample Air', identifier: 'SA1', confirmationCode: 'ABC123', origin: 'AAA', destination: 'BBB', departureDate: '2027-03-25', departureTime: '22:30', arrivalDate: '2027-03-26', arrivalTime: '06:30', departureTimezone: 'Europe/Brussels', arrivalTimezone: 'Europe/Brussels' },
        { id: 'l2', itineraryId: 'i2', type: 'One-Way', mode: 'Train', provider: '', identifier: '', confirmationCode: '', origin: 'BBB', destination: 'CCC', departureDate: '2027-03-27', departureTime: '', arrivalDate: '2027-03-27', arrivalTime: '' },
    ],
    accommodations: [{ id: 's1', name: 'Sample Inn', type: 'Hotel', address: '', checkInDate: '2027-03-26', checkInTime: '', checkOutDate: '2027-03-29', checkOutTime: '', confirmationCode: 'HX9' }],
    activities: [
        { id: 'a1', title: 'Old town walk', date: '2027-03-27', time: '', type: 'Activity' },
        { id: 'a2', title: 'Concert', date: '2027-03-28', time: '20:00', type: 'Entertainment' },
        { id: 'a3', title: 'Maybe a museum', date: '2027-03-28', time: '10:00', type: 'Museum', plan: { timeStatus: 'tentative' } },
    ],
    locations: [{ id: 'p1', name: 'Harbour Town', startDate: '2027-03-25', endDate: '2027-03-29' }],
    plan: { days: [{ date: '2027-03-26', title: 'Arrive' } as any] },
};
const leave: LeaveEntry[] = [
    { id: 'e1', memberId: 'u1', startDate: '2027-03-25', endDate: '2027-03-29', state: 'planned', tripId: 't1' },
    { id: 'e2', memberId: 'u2', startDate: '2027-03-26', endDate: '2027-03-27', state: 'approved', tripId: 't1' },
];
const users = [{ id: 'u1', name: 'Ann' }, { id: 'u2', name: 'Bo', leaveApproval: true }];
const NOW = Date.parse('2027-01-10T09:00:00Z');
const input = (over: Partial<ShiftInput> = {}): ShiftInput => ({ trip, days: 7, moveTripDates: true, leave, users, today: '2027-01-10', now: NOW, id: 'p-1', ...over });
const itemOf = (p: ReturnType<typeof planShift>, key: string) => p.items.find(i => i.key === key)!;

describe('fixed items (C-03)', () => {
    it('reads booked, referenced, numbered and timed items as fixed, and explicit unbooked or tentative as flexible', () => {
        expect(fixedReason('leg', trip.transports![0])).toBe('reference');
        expect(fixedReason('leg', trip.transports![1])).toBeUndefined();
        expect(fixedReason('stay', trip.accommodations![0])).toBe('reference');
        expect(fixedReason('activity', trip.activities![0])).toBeUndefined();
        expect(fixedReason('activity', trip.activities![1])).toBe('time');
        expect(fixedReason('activity', trip.activities![2])).toBeUndefined();
        expect(fixedReason('activity', { ...trip.activities![0], plan: { locked: true } })).toBe('locked');
        expect(fixedReason('activity', { ...trip.activities![1], plan: { bookingStatus: 'unbooked' } })).toBeUndefined();
        expect(fixedReason('leg', { ...trip.transports![1], identifier: 'IC 512' })).toBe('number');
    });
});

describe('planShift', () => {
    it('changes nothing for a zero-day shift', () => {
        const p = planShift(input({ days: 0 }));
        expect(p.proposal.operations).toEqual([]);
        expect(p.proposal.summary).toBe('Nothing to move');
        expect(p.items.every(i => !i.move)).toBe(true);
    });

    it('moves the trip and flexible items forward, keeps fixed ones and approved leave', () => {
        const p = planShift(input());
        expect([p.after.startDate, p.after.endDate]).toEqual(['2027-04-01', '2027-04-05']);
        expect(itemOf(p, 'leg:l2')).toMatchObject({ move: true, to: '2027-04-03' });
        expect(itemOf(p, 'leg:l1')).toMatchObject({ move: false, fixed: 'reference' });
        expect(itemOf(p, 'stay:s1')).toMatchObject({ move: false, fixed: 'reference' });
        expect(itemOf(p, 'activity:a1')).toMatchObject({ move: true, to: '2027-04-03' });
        expect(itemOf(p, 'activity:a2')).toMatchObject({ move: false, fixed: 'time' });
        expect(itemOf(p, 'activity:a3').move).toBe(true);
        expect(itemOf(p, 'leave:e1')).toMatchObject({ move: true, to: '2027-04-01' });
        expect(itemOf(p, 'leave:e2')).toMatchObject({ move: false, fixed: 'approved' });
        expect(p.after.locations![0]).toMatchObject({ startDate: '2027-04-01', endDate: '2027-04-05' });
        expect(p.after.plan!.days![0].date).toBe('2027-04-02');
        const kinds = p.proposal.conflicts.map(c => c.kind);
        expect(kinds).toEqual(expect.arrayContaining(['fixed', 'leave', 'outside', 'gap']));
        expect(kinds).not.toContain('weekday'); // seven days keeps the weekdays
        expect(p.proposal.conflicts.find(c => c.kind === 'season')?.message).toContain('from March to April');
        expect(p.proposal).toMatchObject({ baseVersion: 4, tripId: 't1', source: 'shift' });
    });

    it('moves backwards, and a ticked fixed item moves with a note that the booking itself is unchanged', () => {
        const p = planShift(input({ days: -2, choices: { 'leg:l1': true, 'stay:s1': true, 'leave:e2': true } }));
        expect(itemOf(p, 'leg:l1')).toMatchObject({ move: true, to: '2027-03-23' });
        expect(p.after.transports![0]).toMatchObject({ departureDate: '2027-03-23', arrivalDate: '2027-03-24', departureTime: '22:30' });
        expect(p.proposal.conflicts.find(c => c.itemKey === 'leg:l1')?.message).toContain('change the booking with the provider');
        expect(p.proposal.conflicts.find(c => c.itemKey === 'leave:e2')?.message).toContain('asked for approval again');
        expect(p.proposal.conflicts.some(c => c.kind === 'weekday')).toBe(true);
        expect(p.proposal.conflicts.some(c => c.kind === 'gap')).toBe(false);
    });

    it('after the form moved the dates, moves only the items and leaves leave that already followed', () => {
        const moved = { ...trip, startDate: '2027-04-01', endDate: '2027-04-05' };
        const followed = [{ ...leave[0], startDate: '2027-04-01', endDate: '2027-04-05' }, leave[1]];
        const p = planShift(input({ trip: moved, moveTripDates: false, leave: followed, keep: ['activity:a1'] }));
        expect(p.proposal.operations.some(o => o.path[0] === 'startDate')).toBe(false);
        expect(p.items.some(i => i.key === 'leave:e1')).toBe(false);
        expect(itemOf(p, 'activity:a1').move).toBe(false);
        expect(itemOf(p, 'leg:l2').move).toBe(true);
        expect(p.proposal.conflicts.some(c => c.kind === 'outside' && c.itemKey === 'leg:l2')).toBe(false);
    });

    it('warns when legs end up out of order', () => {
        const p = planShift(input({ days: -1, moveTripDates: false }));
        const t = { ...trip, transports: [trip.transports![0], { ...trip.transports![1], departureDate: '2027-03-28', arrivalDate: '2027-03-28' }] };
        const q = planShift(input({ trip: t, days: -4, moveTripDates: false }));
        expect(q.proposal.conflicts.find(c => c.kind === 'sequence')?.message).toContain('would now leave before Flight SA1');
        expect(p.proposal.conflicts.filter(c => c.kind === 'sequence')).toHaveLength(0);
    });

    it('notices a clock change on an overnight leg moved across a DST switch', () => {
        // 27 to 28 March 2027 is the EU summer-time night: an overnight leg moved onto it is an hour shorter.
        expect(legMinutes(trip.transports![0])).toBe(480);
        const p = planShift(input({ days: 2, choices: { 'leg:l1': true } }));
        expect(legMinutes(p.after.transports![0])).toBe(420);
        expect(p.proposal.conflicts.find(c => c.kind === 'clock')?.message).toContain('60 minutes shorter');
        expect(legMinutes({ departureDate: '2027-01-01', departureTime: '10:00', arrivalDate: '2027-01-01', arrivalTime: '12:00' })).toBeUndefined();
    });

    it('handles leap days and year ends', () => {
        const leap = { ...trip, startDate: '2028-02-28', endDate: '2028-03-01', transports: [], accommodations: [], activities: [{ id: 'x', title: 'Leap walk', date: '2028-02-29', time: '', type: 'Activity' }], locations: [], plan: undefined };
        const p = planShift(input({ trip: leap, days: 1, leave: [] }));
        expect(itemOf(p, 'activity:x').to).toBe('2028-03-01');
        const q = planShift(input({ trip: { ...leap, startDate: '2027-12-30', endDate: '2027-12-31', activities: [{ id: 'y', title: 'NYE', date: '2027-12-31', time: '', type: 'Activity' }] }, days: 2, leave: [] }));
        expect(q.after.endDate).toBe('2028-01-02');
        expect(itemOf(q, 'activity:y').to).toBe('2028-01-02');
    });

    it('warns when a move lands items in the past', () => {
        const p = planShift(input({ days: -90, today: '2027-01-10' }));
        expect(p.proposal.conflicts.some(c => c.kind === 'past' && c.itemKey === 'activity:a1')).toBe(true);
    });
});

describe('the proposal contract (C-04)', () => {
    const records = () => ({ trip, leave });

    it('applies exactly the previewed fields, records history and moves leave', () => {
        const p = planShift(input()).proposal;
        const out = applyProposal(p, records(), NOW + 1000, 'u1');
        expect(out.trip.startDate).toBe('2027-04-01');
        expect(out.trip.transports![0].departureDate).toBe('2027-03-25');
        expect(out.trip.activities![0].date).toBe('2027-04-03');
        expect(out.leave.map(e => e.id)).toEqual(['e1']);
        expect(out.trip.plan!.history).toHaveLength(1);
        expect(out.record).toMatchObject({ id: 'p-1', source: 'shift', by: 'u1' });
        expect(trip.startDate).toBe('2027-03-25');
    });

    it('refuses an expired or stale proposal and changes nothing', () => {
        const p = planShift(input()).proposal;
        expect(validateProposal(p, records(), NOW + 31 * 60_000).map(x => x.kind)).toContain('expired');
        const edited = { trip: { ...trip, version: 5, activities: trip.activities!.map(a => (a.id === 'a1' ? { ...a, date: '2027-03-26' } : a)) }, leave };
        const problems = validateProposal(p, edited, NOW);
        expect(problems.map(x => x.kind)).toEqual(['changed']);
        expect(() => applyProposal(p, edited, NOW)).toThrow('changed since this preview');
        const gone = { trip: { ...trip, activities: trip.activities!.slice(1) }, leave };
        expect(validateProposal(p, gone, NOW).map(x => x.kind)).toEqual(['missing']);
        // Another field changing (a newer version) is not a problem by itself.
        expect(validateProposal(p, { trip: { ...trip, version: 6, notes: 'x' }, leave }, NOW)).toEqual([]);
    });

    it('undo reverts only fields still holding the applied value, so later edits survive', () => {
        const p = planShift(input()).proposal;
        const applied = applyProposal(p, records(), NOW);
        const leaveAfter = leave.map(e => applied.leave.find(x => x.id === e.id) || e);
        const later = { ...applied.trip, activities: applied.trip.activities!.map(a => (a.id === 'a1' ? { ...a, date: '2027-04-04' } : a)) };
        const out = undoChange(p.id, { trip: later, leave: leaveAfter }, NOW + 5000);
        expect(out.trip.startDate).toBe('2027-03-25');
        expect(out.trip.activities!.find(a => a.id === 'a1')!.date).toBe('2027-04-04');
        expect(out.kept.map(o => o.label)).toEqual(['Old town walk']);
        expect(out.leave.find(e => e.id === 'e1')!.startDate).toBe('2027-03-25');
        expect(out.trip.plan!.history![0].undoneAt).toBeTruthy();
        expect(lastUndoable(out.trip)).toBeUndefined();
        expect(() => undoChange(p.id, { trip: out.trip, leave }, NOW)).toThrow('already undone');
    });

    it('undo puts back what a shift dropped from a flown leg', () => {
        const t = { ...trip, transports: [{ ...trip.transports![1], actualDepartureTime: '09:12' }] };
        const p = planShift(input({ trip: t, leave: [] })).proposal;
        const applied = applyProposal(p, { trip: t, leave: [] }, NOW);
        expect(applied.trip.transports![0].actualDepartureTime).toBeUndefined();
        expect(undoChange(p.id, { trip: applied.trip, leave: [] }, NOW).trip.transports![0].actualDepartureTime).toBe('09:12');
    });

    it('reads and writes by id, position and field without touching the original', () => {
        expect(getAt(trip, ['activities', { id: 'a2' }, 'title'])).toBe('Concert');
        expect(getAt(trip, ['plan', 'days', 0, 'date'])).toBe('2027-03-26');
        expect(typeof getAt(trip, ['activities', { id: 'zz' }, 'title'])).toBe('symbol');
        const t = setAt(trip, ['activities', { id: 'a2' }, 'time'], undefined);
        expect('time' in t.activities![1]).toBe(false);
        expect(trip.activities![1].time).toBe('20:00');
    });

    it('keeps the ten newest changes', () => {
        let t = trip;
        for (let i = 0; i < 12; i++) t = applyProposal({ ...planShift(input({ trip: t, days: 1, leave: [] })).proposal, id: `p${i}` }, { trip: t, leave: [] }, NOW).trip;
        expect(t.plan!.history!.map(r => r.id)).toEqual(['p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8', 'p9', 'p10', 'p11']);
    });
});

describe('after a trip form save', () => {
    it('offers the preview only when the start moved, and keeps items edited in the same save', () => {
        const saved = { ...trip, startDate: '2027-03-27', endDate: '2027-03-31', activities: [...trip.activities!.slice(1), { ...trip.activities![0], date: '2027-03-30' }, { id: 'n1', title: 'New', date: '2027-03-30', time: '', type: 'Activity' }] };
        expect(editedKeys(trip, saved)).toEqual(['activity:a1', 'activity:n1']);
        expect(afterDateChange(trip, saved)).toEqual({ days: 2, moveTripDates: false, keep: ['activity:a1', 'activity:n1'] });
        expect(afterDateChange(trip, { ...trip, name: 'Renamed' })).toBeNull();
    });
});
