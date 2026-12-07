import { afterEach, expect, it, vi } from 'vitest';
import { clearMemoryCache, dataService } from '../../services/mockDb';
import type { LeaveEntry } from '../../types';

afterEach(() => {
    clearMemoryCache();
    localStorage.clear();
});

it('round-trips leave through a browser-local JSON backup when Calendar is selected', async () => {
    const client = dataService as unknown as { _useApi: boolean };
    const mode = client._useApi;
    client._useApi = false;
    const entry = {
        id: 'leave-1', memberId: 'member', entitlementId: 'annual',
        startDate: '2026-12-24', endDate: '2026-12-24', status: 'Approved',
    } as LeaveEntry;
    try {
        localStorage.setItem('wandergrid_leave', JSON.stringify([entry]));
        const backup = await dataService.exportFullState();
        expect(JSON.parse(backup).leave).toEqual([entry]);
        expect(JSON.parse(await dataService.exportFullState({ calendar: false })).leave).toBeUndefined();
        localStorage.removeItem('wandergrid_leave');
        clearMemoryCache();
        await dataService.importFullState(backup);
        expect(await dataService.getLeave()).toEqual([entry]);
    } finally {
        client._useApi = mode;
        vi.restoreAllMocks();
    }
});
