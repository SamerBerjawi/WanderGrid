import { useEffect, useState } from 'react';
import { dataService } from '../services/dataService';
import { MODULE_PREF_EVENT, readHiddenModules, workspaceDisabled, type ModuleId } from '../utils/modules';

/**
 * Which optional modules are off for the workspace and which this member hid from their menu (WG-01). Follows
 * settings saves in this tab and preference changes, so the menu updates at once.
 */
export function useModules(userId: string | undefined): { disabled: ModuleId[]; hidden: ModuleId[] } {
    const [disabled, setDisabled] = useState<ModuleId[]>([]);
    const [hidden, setHidden] = useState<ModuleId[]>(() => readHiddenModules(userId));

    useEffect(() => {
        let live = true;
        dataService.getWorkspaceSettings().then(s => { if (live) setDisabled(workspaceDisabled(s)); }).catch(() => { /* keep everything on */ });
        const onSettings = (e: Event) => {
            const detail = (e as CustomEvent).detail;
            if (detail) setDisabled(workspaceDisabled(detail));
        };
        window.addEventListener('wandergrid_settings_updated', onSettings);
        return () => { live = false; window.removeEventListener('wandergrid_settings_updated', onSettings); };
    }, []);

    useEffect(() => {
        setHidden(readHiddenModules(userId));
        const onPref = () => setHidden(readHiddenModules(userId));
        window.addEventListener(MODULE_PREF_EVENT, onPref);
        window.addEventListener('storage', onPref);
        return () => { window.removeEventListener(MODULE_PREF_EVENT, onPref); window.removeEventListener('storage', onPref); };
    }, [userId]);

    return { disabled, hidden };
}
