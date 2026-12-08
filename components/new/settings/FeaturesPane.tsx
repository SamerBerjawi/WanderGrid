import React, { useEffect, useState } from 'react';
import type { SettingsData } from '../../../hooks/useSettingsData';
import { MODULES, readHiddenModules, workspaceDisabled, writeHiddenModules, type ModuleId } from '../../../utils/modules';
import { RpSection, RpToggle } from '../ui';
import { Compass, MapTrifold, RunningShoes, SquaresFour, type Icon } from '../../ui/hugeicons';
import { attempt, card, PaneHeader } from './SettingsParts';
import { cn } from '../../../utils/cn';

/**
 * Settings > Features (WG-01, D-20; UI decision 364). Admins choose which optional parts exist in the workspace;
 * turning one off refuses its changes on the server and keeps all its data. Everyone can hide a part from their own
 * menu in this browser. Trips, Flights, Calendar, Atlas and Settings are always there.
 */

const ICONS: Record<ModuleId, Icon> = { activities: RunningShoes, studio: Compass, map: MapTrifold };

export const FeaturesPane: React.FC<{ data: SettingsData }> = ({ data }) => {
    const { settings, isAdmin, sessionUserId } = data;
    const [hidden, setHidden] = useState<ModuleId[]>(() => readHiddenModules(sessionUserId));
    useEffect(() => setHidden(readHiddenModules(sessionUserId)), [sessionUserId]);
    if (!settings) return null;
    const disabled = workspaceDisabled(settings);

    const setWorkspace = (id: ModuleId, on: boolean) => {
        const next = on ? disabled.filter(x => x !== id) : [...disabled, id];
        void attempt(() => data.save({ modules: { ...(settings.modules ?? {}), disabled: next } }));
    };
    const setMenu = (id: ModuleId, show: boolean) => {
        if (!sessionUserId) return;
        const next = show ? hidden.filter(x => x !== id) : [...hidden, id];
        setHidden(next);
        writeHiddenModules(sessionUserId, next);
    };

    return (
        <div className={cn(card, 'flex flex-col gap-4 p-4 sm:p-5')}>
            <PaneHeader icon={SquaresFour} title="Features" accent="text-rp-green" />
            <p className="-mt-2 px-1 text-sm text-rp-muted">Trips, Flights, Calendar, Atlas and Settings are always on. The parts below are optional.</p>

            {isAdmin ? (
                <RpSection title="In this workspace">
                    {MODULES.map(m => (
                        <RpToggle
                            key={m.id}
                            icon={ICONS[m.id]}
                            label={m.label}
                            hint={disabled.includes(m.id) ? `Off for everyone. Its data is kept and comes back when you turn it on.` : m.description}
                            checked={!disabled.includes(m.id)}
                            onChange={on => setWorkspace(m.id, on)}
                        />
                    ))}
                </RpSection>
            ) : disabled.length ? (
                <p className="px-1 text-sm text-rp-muted">Turned off by an admin: {MODULES.filter(m => disabled.includes(m.id)).map(m => m.label).join(', ')}.</p>
            ) : null}

            <RpSection title="In my menu (this browser)">
                {MODULES.filter(m => !disabled.includes(m.id)).map(m => (
                    <RpToggle
                        key={m.id}
                        icon={ICONS[m.id]}
                        label={`Show ${m.label}`}
                        hint="Hiding only removes it from your menu; links to it still work."
                        checked={!hidden.includes(m.id)}
                        onChange={show => setMenu(m.id, show)}
                    />
                ))}
                {MODULES.every(m => disabled.includes(m.id)) ? <p className="py-2 text-sm text-rp-muted">Nothing to show or hide.</p> : null}
            </RpSection>
        </div>
    );
};
