import { beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetRainViewerCacheForTest, fetchRainRadarStatus } from '../../services/rainViewer';

describe('rainViewer (MAP-08)', () => {
    beforeEach(() => {
        __resetRainViewerCacheForTest();
        vi.restoreAllMocks();
    });

    it('fetches latest radar frame, caches within TTL, and supports forced refresh', async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    version: '2.0',
                    generated: 1700000000,
                    host: 'https://tilecache.rainviewer.com',
                    radar: { past: [{ time: 1700000000, path: '/v2/radar/1700000000' }] },
                }),
            })
            .mockResolvedValueOnce({
                ok: true,
                json: async () => ({
                    version: '2.0',
                    generated: 1700000600,
                    host: 'https://tilecache.rainviewer.com',
                    radar: { past: [{ time: 1700000600, path: '/v2/radar/1700000600' }] },
                }),
            });
        vi.stubGlobal('fetch', fetchMock);

        const first = await fetchRainRadarStatus(2);
        expect(first.unavailable).toBe(false);
        expect(first.stale).toBe(false);
        expect(first.metadata?.tileUrl).toContain('/v2/radar/1700000000/256/{z}/{x}/{y}/2/1_1.png');

        // Cached within TTL
        const cached = await fetchRainRadarStatus(4);
        expect(cached.metadata?.tileUrl).toContain('/2/1_1.png'.replace('/2/', '/4/'));
        expect(fetchMock).toHaveBeenCalledTimes(1);

        // Forced refresh fetches newer frame
        const forced = await fetchRainRadarStatus(2, { force: true });
        expect(forced.metadata?.timestamp).toBe(1700000600);
        expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('returns stale cached frame on network failure and unavailable when empty', async () => {
        const fetchMock = vi.fn()
            .mockResolvedValueOnce({
                ok: false,
                status: 503,
            });
        vi.stubGlobal('fetch', fetchMock);

        const emptyFail = await fetchRainRadarStatus(2);
        expect(emptyFail).toEqual({ metadata: null, stale: false, unavailable: true });

        fetchMock.mockResolvedValueOnce({
            ok: true,
            json: async () => ({
                version: '2.0',
                generated: 1700000000,
                host: 'https://tilecache.rainviewer.com',
                radar: { past: [{ time: 1700000000, path: '/v2/radar/1700000000' }] },
            }),
        });
        await fetchRainRadarStatus(2);

        fetchMock.mockRejectedValueOnce(new Error('network down'));
        const staleRes = await fetchRainRadarStatus(2, { force: true });
        expect(staleRes.stale).toBe(true);
        expect(staleRes.unavailable).toBe(false);
        expect(staleRes.metadata?.timestamp).toBe(1700000000);
    });

    it('aborts cleanly when signal is already aborted', async () => {
        const controller = new AbortController();
        controller.abort();
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);

        const res = await fetchRainRadarStatus(2, { signal: controller.signal });
        expect(fetchMock).not.toHaveBeenCalled();
        expect(res.unavailable).toBe(true);
    });
});
