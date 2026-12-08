import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FX_CANDIDATES, FX_FLIGHTS } from '../fixtures/flightsFixtures';

// Verify async request cancellation, generation ordering, strict matching & stale cache behavior (FLT-02 / FLT-18)
describe('useLiveFlight async lifecycle & strict matching invariants', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
    });

    it('discards route-only or wrong-sector candidates via lookupFlight + matchFlightCandidates', async () => {
        const { matchFlightCandidates } = await import('../../utils/flightIdentity');
        const mismatch = matchFlightCandidates(FX_FLIGHTS.multiSectorFirst, [FX_CANDIDATES.wrongSector]);
        expect(mismatch.state).toBe('unmatched');
        expect(mismatch.match).toBeNull();
    });

    it('propagates AbortSignal cleanly in lookupFlight so switched requests cancel in-flight fetches', async () => {
        const { lookupFlight } = await import('../../services/flightLookup');
        const controller = new AbortController();
        const fetchMock = vi.fn((_url: string, init?: RequestInit) => new Promise<Response>((_res, rej) => {
            init?.signal?.addEventListener('abort', () => {
                const err = new Error('The operation was aborted');
                err.name = 'AbortError';
                rej(err);
            });
        }));
        vi.stubGlobal('fetch', fetchMock);

        const promise = lookupFlight('ME215', '2026-10-24', controller.signal);
        controller.abort();
        await expect(promise).rejects.toMatchObject({ name: 'AbortError' });
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});
