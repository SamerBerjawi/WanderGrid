import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { dataService } from '../../services/mockDb';

/** Promise.withResolvers for Node 20, which CI runs (it arrived in Node 22). */
const withResolvers = <T,>() => { let resolve!: (v: T) => void, reject!: (e: unknown) => void; const promise = new Promise<T>((a, b) => { resolve = a; reject = b; }); return { promise, resolve, reject }; };

// Reads of one collection that overlap share a single request (audit F-08).
const api = dataService as any;

describe('dataService reads', () => {
  let calls: string[];
  beforeEach(() => {
    calls = [];
    api._useApi = true;
    api.inflightReads.clear();
    vi.stubGlobal('fetch', undefined);
    window.fetch = vi.fn(async (url: any, init?: any) => {
      calls.push(`${init?.method || 'GET'} ${url}`);
      await Promise.resolve();
      return new Response(JSON.stringify([{ id: 't1' }]), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as any;
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it('sends one request for overlapping reads and gives each caller its own copy', async () => {
    const [a, b] = await Promise.all([api.fetch('/visited'), api.fetch('/visited')]);
    expect(calls.filter(c => c === 'GET /api/visited')).toHaveLength(1);
    a.push({ id: 'extra' });
    expect(b).toHaveLength(1);
  });

  it('reads again once the first read has finished', async () => {
    await api.fetch('/visited');
    await api.fetch('/visited');
    expect(calls.filter(c => c === 'GET /api/visited')).toHaveLength(2);
  });

  it('does not reuse a read that started before a write', async () => {
    const first = api.fetch('/visited');
    const write = api.fetch('/visited', { method: 'PUT', body: '{}' });
    const second = api.fetch('/visited');
    await Promise.all([first, write, second]);
    expect(calls.filter(c => c === 'GET /api/visited')).toHaveLength(2);
  });
});

describe('shared trip collection reads', () => {
  afterEach(() => {
    localStorage.removeItem('wandergrid_session_token');
    api.tripRead = null;
    api.inflightReads.clear();
  });

  it('shares recent reads across pages and isolates a different session', async () => {
    api._useApi = true;
    localStorage.setItem('wandergrid_session_token', 'alice-token');
    const read = vi.spyOn(api, 'fetchOnce').mockResolvedValue([{ id: 'alice-trip' }]);
    expect(await api.fetch('/trips')).toEqual([{ id: 'alice-trip' }]);
    expect(await api.fetch('/trips')).toEqual([{ id: 'alice-trip' }]);
    expect(read).toHaveBeenCalledTimes(1);

    localStorage.setItem('wandergrid_session_token', 'bob-token');
    read.mockResolvedValue([{ id: 'bob-trip' }]);
    expect(await api.fetch('/trips')).toEqual([{ id: 'bob-trip' }]);
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('does not repopulate the cache with a response that started before a write', async () => {
    api._useApi = true;
    localStorage.setItem('wandergrid_session_token', 'member-token');
    const late = withResolvers<unknown>();
    const read = vi.spyOn(api, 'fetchOnce')
        .mockReturnValueOnce(late.promise)
        .mockResolvedValueOnce({})
        .mockResolvedValueOnce([{ id: 'updated' }]);
    const old = api.fetch('/trips');
    await api.fetch('/trips/updated', { method: 'PUT' });
    expect(await api.fetch('/trips')).toEqual([{ id: 'updated' }]);
    late.resolve([{ id: 'outdated' }]);
    await old;
    expect(await api.fetch('/trips')).toEqual([{ id: 'updated' }]);
    expect(read).toHaveBeenCalledTimes(3);
  });
});
