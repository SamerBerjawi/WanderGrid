// Optional modules in the app (WG-01, D-20). The workspace decides what exists (settings `modules.disabled`, set by
// an admin and enforced by the server); each member may also hide a module from their own menu, a preference kept
// in this browser like the theme. A hidden module still works and its links elsewhere stay.
import { MODULES, disabledModules, type ModuleId, type ModuleInfo } from '../backend_files/platform/apiCore.mjs';

export { MODULES };
export type { ModuleId, ModuleInfo };

const PREF_KEY = (userId: string) => `wandergrid_hidden_modules:${userId}`;
export const MODULE_PREF_EVENT = 'wandergrid_modules_pref';

export const workspaceDisabled = (settings: { modules?: { disabled?: unknown } } | null | undefined): ModuleId[] => disabledModules(settings);

export function readHiddenModules(userId: string | null | undefined): ModuleId[] {
    if (!userId) return [];
    try {
        const raw = JSON.parse(localStorage.getItem(PREF_KEY(userId)) || '[]');
        return Array.isArray(raw) ? MODULES.map(m => m.id).filter(id => raw.includes(id)) : [];
    } catch { return []; }
}

export function writeHiddenModules(userId: string, ids: ModuleId[]): void {
    try { localStorage.setItem(PREF_KEY(userId), JSON.stringify(ids)); } catch { /* storage unavailable: the choice lasts this visit */ }
    try { window.dispatchEvent(new CustomEvent(MODULE_PREF_EVENT, { detail: { userId, ids } })); } catch { /* no window */ }
}

/** Menu paths to leave out: modules off for the workspace, then the ones this member hid. */
export const hiddenNavPaths = (disabled: readonly ModuleId[], hidden: readonly ModuleId[]): string[] =>
    MODULES.filter(m => disabled.includes(m.id) || hidden.includes(m.id)).map(m => m.path);

/** The module that owns a page, if any. */
export const moduleOfPage = (page: string): ModuleId | null =>
    page === 'activities' ? 'activities' : page === 'studio' ? 'studio' : page === 'map' ? 'map' : null;

/** Bottom tabs on phones: the first four of this order that are in the menu. */
const MOBILE_ORDER = ['/dashboard', '/map', '/trips', '/flights', '/atlas', '/calendar', '/activities'];
export const mobileTabs = (menuPaths: readonly string[]): string[] => MOBILE_ORDER.filter(p => menuPaths.includes(p)).slice(0, 4);
