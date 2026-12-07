import { afterEach, expect, it, vi } from 'vitest';
import { dataService } from '../../services/mockDb';

const api = dataService as unknown as { _useApi: boolean; fetch: (path: string) => Promise<unknown> };
const original = api._useApi;
afterEach(() => {
    api._useApi = original;
    vi.useRealTimers();
});

it('resumes the same export job when one poll fails', async () => {
    api._useApi = true;
    vi.useFakeTimers();
    const fetch = vi.spyOn(api, 'fetch')
        .mockResolvedValueOnce({ jobId: 'running' })
        .mockRejectedValueOnce(new Error('Lost polling response'))
        .mockResolvedValueOnce({ status: 'Completed', result: { trips: [{ id: 'trip' }] } });
    const check = expect(dataService.exportFullState()).resolves.toContain('"id": "trip"');
    await vi.runAllTimersAsync();
    await check;
    expect(fetch.mock.calls.map(([path]) => path)).toEqual([
        '/jobs/backup', '/jobs/status/running', '/jobs/status/running',
    ]);
});

it('uses the legacy route only if starting the background job returns 404', async () => {
    api._useApi = true;
    const missing = Object.assign(new Error('Missing endpoint'), { status: 404 });
    const fetch = vi.spyOn(api, 'fetch').mockRejectedValueOnce(missing).mockResolvedValueOnce({});
    await dataService.exportFullState();
    expect(fetch.mock.calls.map(([path]) => path)).toEqual(['/jobs/backup', '/backup']);
    fetch.mockClear().mockResolvedValueOnce({ jobId: 'started' }).mockRejectedValueOnce(missing);
    await expect(dataService.exportFullState()).rejects.toThrow('Missing endpoint');
    expect(fetch.mock.calls.map(([path]) => path)).toEqual(['/jobs/backup', '/jobs/status/started']);
});
