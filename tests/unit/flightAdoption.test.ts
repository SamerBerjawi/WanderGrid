import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearMemoryCache, dataService, safeStorage } from '../../services/mockDb';
import { flight, tripOf } from './helpers';

const leg = flight('f1', 'BRU', 'BER', '2027-01-03', '11:00', '2027-01-03', '12:30', { confirmationCode: 'BOOKED' });
const target = { ...tripOf('trip1'), transports: [leg] };
const admin = { id: 'owner', role: 'Admin' };

describe('saving a trip with a logged flight', () => {
    beforeEach(() => {
        localStorage.clear();
        clearMemoryCache();
        localStorage.setItem('wandergrid_session_user', JSON.stringify(admin));
        vi.spyOn(dataService as any, 'processGeocoding').mockImplementation(async t => t);
    });
    afterEach(() => {
        vi.restoreAllMocks();
        clearMemoryCache();
        localStorage.clear();
    });

    it.each([true, false])('recovers interrupted local adoption after a reload (creating=%s)', async creating => {
        vi.spyOn(dataService, 'isDatabaseMode').mockReturnValue(false);
        localStorage.setItem('wandergrid_flights', JSON.stringify([leg]));
        if (!creating) localStorage.setItem('wandergrid_trips', JSON.stringify([tripOf(target.id)]));
        const write = safeStorage.setItem;
        const fail = vi.spyOn(safeStorage, 'setItem').mockImplementation((key, value) =>
            key === 'wandergrid_flights' ? false : write(key, value));
        await expect(dataService.adoptFlights(target, [leg.id], 'attempt', creating)).rejects.toThrow('on this device');
        clearMemoryCache();
        fail.mockRestore();
        // An ordinary read repairs a committed move even if the form was closed.
        expect(await (dataService as any).localFetch('/flights')).toEqual([]);
        const saved = await dataService.adoptFlights(target, [leg.id], 'attempt', creating);
        expect(saved.transports).toEqual([leg]);
        expect(JSON.parse(localStorage.getItem('wandergrid_trips')!)).toHaveLength(1);
        await expect(dataService.adoptFlights({ ...target, id: 'other' }, [leg.id], 'other-attempt', true)).rejects.toThrow('already moved');
    });

    it('keeps the original flight if the destination cannot be written', async () => {
        vi.spyOn(dataService, 'isDatabaseMode').mockReturnValue(false);
        localStorage.setItem('wandergrid_flights', JSON.stringify([leg]));
        const fail = vi.spyOn(safeStorage, 'setItem').mockReturnValue(false);
        await expect(dataService.adoptFlights(target, [leg.id], 'attempt', true)).rejects.toThrow();
        fail.mockRestore();
        expect(await (dataService as any).localFetch('/flights')).toEqual([leg]);
        expect(await (dataService as any).localFetch('/trips')).toEqual([]);
    });

    it('recognizes its committed trip after a lost response and preserves subsequent edits', async () => {
        vi.spyOn(dataService, 'isDatabaseMode').mockReturnValue(true);
        const send = vi.spyOn(dataService as any, 'fetch').mockRejectedValue(new Error('Lost response'));
        const committed = { ...target, flightAdoptionId: 'attempt', name: 'Updated after adoption', version: 3 };
        const read = vi.spyOn(dataService, 'getTrip').mockResolvedValue(committed);
        expect(await dataService.adoptFlights(target, [leg.id], 'attempt', true)).toEqual(committed);
        expect(send).toHaveBeenCalledTimes(1);
        read.mockResolvedValue({ ...committed, flightAdoptionId: 'another-attempt' });
        await expect(dataService.adoptFlights(target, [leg.id], 'attempt', true)).rejects.toThrow('Lost response');
    });
});
