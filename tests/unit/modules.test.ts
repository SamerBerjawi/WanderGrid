// Optional modules in the app (WG-01): workspace switches, personal menu preference, and phone tabs.
import { beforeEach, describe, expect, it } from 'vitest';
import { hiddenNavPaths, mobileTabs, moduleOfPage, readHiddenModules, workspaceDisabled, writeHiddenModules } from '../../utils/modules';

describe('modules', () => {
    beforeEach(() => localStorage.clear());

    it('reads the workspace switches, ignoring unknown ids', () => {
        expect(workspaceDisabled({ modules: { disabled: ['studio', 'trips'] } })).toEqual(['studio']);
        expect(workspaceDisabled({})).toEqual([]);
        expect(workspaceDisabled(null)).toEqual([]);
    });

    it('keeps the personal menu choice per member', () => {
        writeHiddenModules('u1', ['map']);
        expect(readHiddenModules('u1')).toEqual(['map']);
        expect(readHiddenModules('u2')).toEqual([]);
        expect(readHiddenModules(undefined)).toEqual([]);
        localStorage.setItem('wandergrid_hidden_modules:u3', '{bad json');
        expect(readHiddenModules('u3')).toEqual([]);
    });

    it('hides menu entries that are off or hidden', () => {
        expect(hiddenNavPaths(['studio'], ['map'])).toEqual(['/studio', '/map']);
        expect(hiddenNavPaths([], [])).toEqual([]);
    });

    it('fills the phone tab bar from the menu that is left', () => {
        const all = ['/dashboard', '/trips', '/flights', '/calendar', '/atlas', '/activities', '/map'];
        expect(mobileTabs(all)).toEqual(['/dashboard', '/map', '/trips', '/flights']);
        expect(mobileTabs(all.filter(p => p !== '/map'))).toEqual(['/dashboard', '/trips', '/flights', '/atlas']);
    });

    it('knows which pages belong to a module', () => {
        expect(moduleOfPage('activities')).toBe('activities');
        expect(moduleOfPage('studio')).toBe('studio');
        expect(moduleOfPage('map')).toBe('map');
        expect(moduleOfPage('trips')).toBeNull();
    });
});
