import { describe, expect, it } from 'vitest';
import type { EntitlementType, LeaveEntry, SavedConfig, Trip, User } from '../../types';
import { findTravelWindows, sharedTravelWindows } from '../../utils/sharedTravelWindows';

const friday = '2027-03-05';
const saturday = '2027-03-06';
const annual: EntitlementType = {
    id: 'annual', name: 'Annual', category: 'Annual', color: 'blue',
    accrual: { period: 'yearly', amount: 1 }, carryOver: { enabled: false, maxDays: 0, expiryType: 'none' },
};
const alice: User = {
    id: 'alice', name: 'Alice', email: 'alice@example.test', role: 'Admin', leaveBalance: 0, takenLeave: 0, allowance: 0, workingDays: [1, 2, 3, 4, 5],
    policies: [{ entitlementId: annual.id, year: 2027, isActive: true, accrual: annual.accrual, carryOver: annual.carryOver }],
};
const bob: User = {
    id: 'bob', name: 'Bob', email: 'bob@example.test', role: 'Partner', leaveBalance: 0, takenLeave: 0, allowance: 0, workingDays: [0, 1, 2, 3, 4, 5], holidayCalendars: ['BE'],
};
const holidays: SavedConfig[] = [{
    id: 'BE-2027', countryCode: 'BE', countryName: 'Belgium', year: 2027, updatedAt: '',
    holidays: [{ id: 'holiday', date: friday, countryCode: 'BE', isIncluded: true, name: 'Fixture holiday' }],
}];
const half: LeaveEntry = {
    id: 'half', memberId: alice.id, entitlementId: annual.id, startDate: friday, endDate: friday, state: 'approved', durationMode: 'all_am',
};
const base = {
    today: '2027-03-04', horizon: 2, workingDays: [1, 2, 3, 4, 5], configs: [] as SavedConfig[],
    members: [alice, bob], trips: [] as Trip[], leave: [] as LeaveEntry[], entitlements: [annual], events: [],
};

describe('shared travel windows', () => {
    it('combines each traveler’s workweek, public holidays and approved half-day leave', () => {
        const input = {
            ...base, members: [{ ...alice, holidayCalendars: ['FR'] }, bob], configs: holidays, leave: [half],
        };
        expect(sharedTravelWindows(input).windows).toMatchObject([{
            start: friday, end: saturday, days: 2,
            travelers: [{ id: 'alice', leaveDays: 0.5 }, { id: 'bob', leaveDays: 0 }],
        }]);
    });

    it('shows the traveler and exact shortfall when available leave is exhausted', () => {
        const earlier: LeaveEntry = { ...half, id: 'used', startDate: '2027-03-01', endDate: '2027-03-01', durationMode: 'all_full' };
        const result = sharedTravelWindows({ ...base, members: [alice, { ...bob, workingDays: [1, 2, 3, 4] }], leave: [earlier] });
        expect(result.windows).toEqual([]);
        expect(result.nearMiss?.travelers[0]).toMatchObject({ name: 'Alice', leaveDays: 1, blocker: { kind: 'leave', days: 1 } });
    });

    it('checks visible trips for selected travelers even when stored by legacy email', () => {
        const trip: Trip = {
            id: 'busy', name: 'Existing trip', location: '', status: 'Planning', startDate: saturday, endDate: saturday,
            participants: ['bob@example.test'],
        };
        const input = { ...base, members: [alice, { ...bob, workingDays: [1, 2, 3, 4] }], trips: [trip] };
        expect(sharedTravelWindows(input).windows).toEqual([]);
        expect(sharedTravelWindows(input).nearMiss?.travelers[1]?.blocker).toEqual({ kind: 'trip', days: 1 });
        expect(sharedTravelWindows({ ...input, members: [alice] }).windows).toHaveLength(1);
    });

    it('keeps a longer break in the shortlist when two travelers can extend a weekend', () => {
        const second = { ...alice, id: bob.id, name: bob.name };
        const { windows } = sharedTravelWindows({ ...base, members: [alice, second], horizon: 21 });
        expect(windows.some(window => window.days >= 3 && window.travelers.every(member => member.leaveDays === 1))).toBe(true);
        expect(windows.some(window => window.travelers.every(member => member.leaveDays === 0))).toBe(true);
    });

    it('distinguishes an unknown allowance from no remaining leave', () => {
        const result = sharedTravelWindows(base);
        expect(result.nearMiss?.travelers[1]?.blocker?.kind).toBe('unknown');
    });
});

it('searches an explicit range for exact shared windows and preserves reserve', () => {
    const input = { ...base, members: [{ ...alice, holidayCalendars: [] }], leave: [half] };
    const search = { from: friday, to: saturday, minDays: 2, maxDays: 2, maxLeavePerTraveler: 1 };
    const { windows } = findTravelWindows(input, search);
    expect(windows[0].travelers[0].additionalLeave).toEqual([{ date: friday, days: 0.5, portion: 'pm' }]);
    expect(findTravelWindows(input, { ...search, reserveByMember: { alice: 1 } }).windows).toEqual([]);
    expect(findTravelWindows(input, { ...search, avoid: [{ start: saturday, end: saturday }] }).windows).toEqual([]);
});

it('shows missing holiday coverage and requests only as conditional windows', () => {
    const request = { ...half, state: 'requested' } as const;
    const search = { from: friday, to: saturday, minDays: 2, maxDays: 2, maxLeavePerTraveler: 1 };
    const input = { ...base, members: [{ ...alice, holidayCalendars: ['BE'] }], leave: [request] };
    expect(findTravelWindows(input, search).windows).toEqual([]);
    expect(findTravelWindows(input, { ...search, allowConditional: true }).windows[0].travelers[0].conditional).toBe('holiday-coverage');
    expect(findTravelWindows({ ...input, members: [{ ...alice, holidayCalendars: [] }] }, {
        ...search, allowConditional: true,
    }).windows[0].travelers[0].conditional).toBe('approval');
});
