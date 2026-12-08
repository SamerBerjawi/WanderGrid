import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Trip } from '../../types';

// The places service is the network side of a bundle: stand in for it.
const placesMock = vi.hoisted(() => ({
    saved: vi.fn(async () => [{ id: 'saved-1', placeId: 'place-cafe', note: 'Ask for the terrace' }]),
    list: vi.fn(async (ids: string[]) => [
        { id: 'place-inn', name: 'Made-up Inn', lat: 38.71, lon: -9.13, category: 'stay' },
        { id: 'place-cafe', name: 'Made-up Cafe', lat: 38.72, lon: -9.14, category: 'food', locality: 'Old Town' },
        { id: 'place-far', name: 'Far Away', lat: 10, lon: 10 },
    ].filter(p => ids.includes(p.id))),
    visits: vi.fn(async () => [{ id: 'visit-1', placeId: 'place-inn', outcome: 'visited', date: '2027-03-22', tripId: 't', itemId: 's' }, { id: 'visit-2', placeId: 'x', outcome: 'visited', date: '2020', tripId: 'other' }]),
}));
vi.mock('../../services/places', () => ({ places: placesMock }));

import { dataService } from '../../services/mockDb';
import { checkReadiness, getPack, listPacks, purgeOffline, refreshPack, removePack, savePack } from '../../services/offlinePack';
import { PACK_VERSION, describeBytes, fnv1a, inBox, migratePack, packChecksum, packHealth, packIntact, type PackSnapshot } from '../../utils/offlinePack';

const trip = (over: Partial<Trip> = {}): Trip => ({
    id: 't', name: 'Lisbon', startDate: '2027-03-22', endDate: '2027-03-28', status: 'Upcoming', participants: [],
    transports: [],
    accommodations: [{ id: 's', name: 'Made-up Inn', address: 'Rua 1', type: 'Hotel', checkInDate: '2027-03-22', checkInTime: '15:00', checkOutDate: '2027-03-28', checkOutTime: '11:00', coordinates: { lat: 38.71, lng: -9.13 }, placeId: 'place-inn' }],
    activities: [],
    ...over,
} as Trip);

const signIn = (id: string) => localStorage.setItem('wandergrid_session_user', JSON.stringify({ id }));
const ws = () => (dataService.isDatabaseMode() ? 'server' : 'local');
const v3Key = (m: string, t: string) => `wandergrid_offline_v3:${ws()}:${m}:${t}`;
const v2Key = (m: string, t: string) => `wandergrid_offline_v2:${ws()}:${m}:${t}`;

describe('bundle format (WG-15)', () => {
    it('checksums what a bundle holds and notices a change', () => {
        const body = { trip: trip(), placesKept: [], visits: [] };
        const sum = packChecksum(body);
        expect(sum).toMatch(/^[0-9a-f]{8}$/);
        expect(fnv1a('a')).not.toBe(fnv1a('b'));
        const snap = { ...body, tripId: 't', name: 'Lisbon', startDate: '', endDate: '', savedAt: 1, tiles: 0, version: 3, checksum: sum } as PackSnapshot;
        expect(packIntact(snap)).toBe(true);
        expect(packIntact({ ...snap, trip: { ...snap.trip, name: 'Edited' } })).toBe(false);
        expect(packIntact({ ...snap, version: 2, checksum: undefined })).toBe(true);
    });

    it('migrates a v2 copy without losing anything', () => {
        const old = { tripId: 't', name: 'Lisbon', startDate: '2027-03-22', endDate: '2027-03-28', savedAt: 5, tiles: 120, trip: trip() } as PackSnapshot;
        const next = migratePack(old);
        expect(next).toMatchObject({ version: PACK_VERSION, tiles: 120, savedAt: 5, placesKept: [], visits: [], coverage: null, places: 0 });
        expect(next.trip).toEqual(old.trip);
        expect(packIntact(next)).toBe(true);
    });

    it('reports an unfinished map, a stale copy and sizes', () => {
        const box = { west: -10, south: 38, east: -9, north: 39 };
        const meta = { tripId: 't', name: 'x', startDate: '2027-03-22', endDate: '2027-03-28', savedAt: Date.parse('2027-03-01'), tiles: 10,
            coverage: { box, minZoom: 3, maxZoom: 11, wanted: 300, kept: 10, template: 't' } };
        expect(packHealth(meta, Date.parse('2027-03-20'), '2027-03-20')).toMatchObject({ mapComplete: false, stale: true });
        expect(packHealth({ ...meta, coverage: { ...meta.coverage, kept: 300 } }, Date.parse('2027-03-02'), '2027-03-02')).toMatchObject({ mapComplete: true, stale: false });
        expect(packHealth(meta, Date.parse('2027-04-20'), '2027-04-20').stale).toBe(false); // the trip is over
        expect(describeBytes(120_000)).toBe('120 KB');
        expect(describeBytes(6_800_000)).toBe('6.8 MB');
        expect(inBox({ west: 170, east: -170, south: 0, north: 10 }, 5, 179)).toBe(true);
        expect(inBox({ west: 170, east: -170, south: 0, north: 10 }, 5, 0)).toBe(false);
    });
});

describe('offline bundles on the device', () => {
    beforeEach(() => { localStorage.clear(); signIn('alice'); });
    afterEach(() => { localStorage.clear(); vi.restoreAllMocks(); });

    it('keeps the trip’s places, the saved places in its area and the trip’s answers', async () => {
        await savePack('alice', trip(), { warm: false });
        const pack = getPack('alice', 't')!;
        expect(pack.version).toBe(PACK_VERSION);
        expect(pack.placesKept!.map(p => p.id).sort()).toEqual(['place-cafe', 'place-inn']);
        expect(pack.placesKept!.find(p => p.id === 'place-cafe')).toMatchObject({ saved: true, note: 'Ask for the terrace', locality: 'Old Town' });
        expect(pack.visits!.map(v => v.id)).toEqual(['visit-1']);
        expect(pack.failures).toEqual([]);
        expect(listPacks('alice')[0]).toMatchObject({ tripId: 't', places: 2 });
        expect(listPacks('alice')[0].bytes).toBeGreaterThan(100);
    });

    it('records what could not be fetched and keeps the rest', async () => {
        placesMock.saved.mockRejectedValueOnce(new Error('offline'));
        await savePack('alice', trip(), { warm: false });
        expect(getPack('alice', 't')).toMatchObject({ failures: ['places'], placesKept: [] });
    });

    it('migrates a v2 copy on first read and removes the old one', () => {
        const old = { tripId: 't', name: 'Lisbon', startDate: '2027-03-22', endDate: '2027-03-28', savedAt: 5, tiles: 40, trip: trip() };
        localStorage.setItem(v2Key('alice', 't'), JSON.stringify(old));
        expect(listPacks('alice')).toHaveLength(1);
        expect(localStorage.getItem(v2Key('alice', 't'))).toBeNull();
        expect(JSON.parse(localStorage.getItem(v3Key('alice', 't'))!).version).toBe(3);
        expect(getPack('alice', 't')?.tiles).toBe(40);
    });

    it('lists a damaged copy as damaged and never opens it', async () => {
        await savePack('alice', trip(), { warm: false });
        const raw = JSON.parse(localStorage.getItem(v3Key('alice', 't'))!);
        raw.trip.name = 'Tampered';
        localStorage.setItem(v3Key('alice', 't'), JSON.stringify(raw));
        expect(getPack('alice', 't')).toBeNull();
        expect(listPacks('alice')[0]).toMatchObject({ tripId: 't', damaged: true });
        expect((await checkReadiness('alice', 't'))?.intact).toBe(false);
    });

    it('leaves the good copy in place when a refresh does not fit', async () => {
        await savePack('alice', trip(), { warm: false });
        const before = localStorage.getItem(v3Key('alice', 't'));
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new DOMException('full', 'QuotaExceededError'); });
        expect(() => refreshPack('alice', trip({ name: 'Renamed' }))).toThrow(/room/);
        vi.restoreAllMocks();
        expect(localStorage.getItem(v3Key('alice', 't'))).toBe(before);
        expect(getPack('alice', 't')?.name).toBe('Lisbon');
    });

    it('signing out removes this account’s copies and answers, not another account’s', async () => {
        await savePack('alice', trip(), { warm: false });
        localStorage.setItem(`wandergrid_live_visits_v1:${ws()}:alice:t`, '[]');
        localStorage.setItem(v2Key('alice', 'old'), '{}');
        signIn('bob');
        await savePack('bob', trip({ name: 'Bob’s' }), { warm: false });
        expect(purgeOffline('alice')).toBe(3);
        expect(listPacks('bob')).toHaveLength(1);
        signIn('alice');
        expect(listPacks('alice')).toEqual([]);
        removePack('alice', 't');
    });

    it('checks readiness: whole copy, places, answers and no map asked for', async () => {
        await savePack('alice', trip(), { warm: false });
        expect(await checkReadiness('alice', 't')).toEqual({ intact: true, tilesOnDevice: null, tilesWanted: 0, places: 2, answers: 1 });
        signIn('bob');
        expect(await checkReadiness('alice', 't')).toBeNull();
    });
});
