import { expect, it, vi } from 'vitest';
import { searchPlaces } from '../../services/placeSearch';

it('does not send an unmatched autocomplete query to public Nominatim', async () => {
    const fetch = vi.fn(async () => Response.json({ results: [], features: [] }));
    vi.stubGlobal('fetch', fetch);
    try {
        expect(await searchPlaces('Zzxxyunmatchedplacename')).toEqual([]);
        expect(fetch).toHaveBeenCalled();
        expect(fetch.mock.calls.flat().map(String).some(url => url.includes('nominatim'))).toBe(false);
    } finally {
        vi.unstubAllGlobals();
    }
});
