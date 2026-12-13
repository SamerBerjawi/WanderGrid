import { describe, expect, it } from 'vitest';
import type { WorkspaceSettings } from '../../types';
import { countKeys, keyInfo, maskKey } from '../../utils/settingsModel';

const base = { orgName: '', currency: 'USD', dateFormat: '', autoSync: false, theme: 'dark', workingDays: [] } as WorkspaceSettings;

describe('maskKey', () => {
    it('shows only the last four characters, never the whole key', () => {
        expect(maskKey('abcdefghijkl1234')).toBe('•••• 1234');
        expect(maskKey('abc')).toBe('••••');
        expect(maskKey('')).toBe('');
        expect(maskKey('••••••••')).toBe('');
    });
});

describe('keyInfo', () => {
    it('uses what the server says about where a held key comes from', () => {
        const s = { ...base, openAipApiKey: '••••••••', keySources: { aviationStackApiKey: 'workspace', aeroDataBoxApiKey: 'none', openAipApiKey: 'env' } } as WorkspaceSettings;
        expect(keyInfo(s, 'openAipApiKey')).toMatchObject({ has: true, source: 'env' });
        expect(keyInfo(s, 'aviationStackApiKey')).toMatchObject({ has: true, source: 'workspace' });
        expect(keyInfo(s, 'aeroDataBoxApiKey')).toMatchObject({ has: false, source: 'none' });
    });
    it('falls back to the stored value when the server says nothing (local mode)', () => {
        expect(keyInfo({ ...base, aviationStackApiKey: 'av1234567890' }, 'aviationStackApiKey')).toMatchObject({ has: true, tail: '•••• 7890' });
        expect(keyInfo(base, 'aviationStackApiKey').has).toBe(false);
    });
    it('reads public ids from the value and shows the end of them', () => {
        expect(keyInfo({ ...base, brandfetchApiKey: 'client-id-9999' }, 'brandfetchApiKey')).toMatchObject({ has: true, tail: '•••• 9999' });
        expect(keyInfo(base, 'brandfetchApiKey').has).toBe(false);
    });
});

describe('countKeys', () => {
    it('counts every key that is set, and those from the host', () => {
        const s = { ...base, brandfetchApiKey: 'abc', keySources: { aviationStackApiKey: 'workspace', aeroDataBoxApiKey: 'none', openAipApiKey: 'env' } } as WorkspaceSettings;
        expect(countKeys(s)).toEqual({ set: 3, fromHost: 1, total: 10 });
    });
});

import { refreshSummary } from '../../components/new/settings/DataPane';
describe('airport data refresh summary', () => {
    it('says what the refresh fixed', () => {
        expect(refreshSummary({})).toBe('Airports and carriers are up to date.');
        expect(refreshSummary({ repaired: { legs: 1 }, routes: 0 })).toBe('Airports and carriers are up to date. Fixed the airport position of 1 flight.');
        expect(refreshSummary({ repaired: { legs: 3 }, routes: 2 })).toBe('Airports and carriers are up to date. Fixed 3 airport positions on saved flights. 2 routes that could not be traced will be tried again.');
    });
});
