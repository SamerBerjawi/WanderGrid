import React, { useEffect, useState } from 'react';
import type { StravaAppInfo, WorkspaceSettings } from '../../../types';
import { dataService } from '../../../services/dataService';
import { errorMessage } from '../../../services/toast';
import ParticleButton from '../../kokonutui/particle-button';
import { RpSheet, RpToggle } from '../ui';
import { RpField } from '../fields';
import { ArrowSquareOut, Key, Lightning, Plugs } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';
import { CANCEL_BTN, FIELD, StatusChip } from './SettingsParts';

/** Whether the workspace has a Strava app: the client id, and the secret (held by the server, or from the host). */
export const stravaAppState = (s: WorkspaceSettings) => {
    const secret = s.keySources?.stravaClientSecret ? s.keySources.stravaClientSecret !== 'none' : Boolean(s.configuredKeys?.stravaClientSecret || s.stravaClientSecret);
    return { id: String(s.stravaClientId || '').trim(), secret, ready: Boolean(String(s.stravaClientId || '').trim() && secret) };
};

/**
 * Hike, Bike, Run (D-10), admins: the workspace's own Strava API app (strava.com/settings/api), which every member
 * connects through, and real-time updates (Strava's webhook) when this instance is reachable from the internet.
 */
export const StravaAppSheet: React.FC<{
    open: boolean;
    settings: WorkspaceSettings;
    onClose: () => void;
    onSave: (changes: Partial<WorkspaceSettings>) => Promise<void>;
}> = ({ open, settings, onClose, onSave }) => {
    const state = stravaAppState(settings);
    const [clientId, setClientId] = useState(state.id);
    const [secret, setSecret] = useState('');
    const [info, setInfo] = useState<StravaAppInfo | null>(null);
    const [error, setError] = useState('');

    const loadInfo = () => dataService.getStravaApp().then(setInfo).catch(() => setInfo(null));
    useEffect(() => {
        if (!open) return;
        setClientId(stravaAppState(settings).id); setSecret(''); setError('');
        void loadInfo();
        // Reset when the sheet opens.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    const save = async () => {
        const changes: Partial<WorkspaceSettings> = {};
        if (clientId.trim() !== state.id) changes.stravaClientId = clientId.trim();
        if (secret.trim()) changes.stravaClientSecret = secret.trim();
        if (Object.keys(changes).length === 0) { setError('Nothing changed.'); throw new Error('Nothing to save'); }
        if (changes.stravaClientId && !/^\d{1,12}$/.test(changes.stravaClientId)) { setError('The client id is a number.'); throw new Error('Bad id'); }
        setError('');
        try { await onSave(changes); setSecret(''); void loadInfo(); } catch (e) { setError(errorMessage(e, "That didn't save. Try again.")); throw e; }
    };

    const setRealtime = async (on: boolean) => {
        setError('');
        try { await dataService.setStravaRealtime(on); await loadInfo(); } catch (e) { setError(errorMessage(e, on ? "Real-time updates couldn't be turned on." : "Real-time updates couldn't be turned off.")); }
    };

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Strava"
            subtitle="The workspace's Strava app. Each member then connects their own Strava account on Hike, Bike, Run."
            footer={
                <>
                    <button type="button" onClick={onClose} className={CANCEL_BTN}>Close</button>
                    <ParticleButton onClick={save} successDuration={700} onError={() => undefined} className="!min-h-11">Save</ParticleButton>
                </>
            }
        >
            <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-2">
                    {state.ready ? <StatusChip tone="green" icon={Plugs}>Set up</StatusChip> : <StatusChip tone="muted">Not set up</StatusChip>}
                    <a href="https://www.strava.com/settings/api" target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-sm font-medium text-rp-muted outline-none hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted">
                        Create or open your app <ArrowSquareOut size={14} aria-hidden />
                    </a>
                </div>
                <p className="text-xs text-rp-muted">
                    On Strava, set the Authorization Callback Domain to <span className="font-mono text-rp-ink">{info?.callbackDomain || window.location.hostname}</span>, then copy the Client ID and Client Secret here.
                </p>
                <RpField label="Client ID" icon={Key}>
                    {id => <input id={id} value={clientId} onChange={e => setClientId(e.target.value)} inputMode="numeric" autoComplete="off" spellCheck={false} placeholder="e.g. 123456" className={cn(FIELD, 'font-mono')} />}
                </RpField>
                <RpField label={state.secret ? 'Replace client secret' : 'Client secret'} icon={Key}>
                    {id => <input id={id} type="password" value={secret} onChange={e => setSecret(e.target.value)} autoComplete="off" spellCheck={false} placeholder={state.secret ? 'Leave empty to keep the saved secret' : 'Paste the client secret'} className={cn(FIELD, 'font-mono')} />}
                </RpField>
                <p className="text-xs text-rp-muted">The secret stays on the server and is left out of backups.</p>

                {state.ready && info ? (
                    <div className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-3">
                        <RpToggle checked={info.realtime} onChange={v => void setRealtime(v)} label="Real-time updates" />
                        <p className="flex gap-1.5 text-xs text-rp-muted">
                            <Lightning size={14} className="shrink-0" aria-hidden />
                            <span>
                                {info.realtime
                                    ? `Strava tells WanderGrid about new activities at ${info.subscribedUrl}.`
                                    : `Needs WanderGrid reachable from the internet over https (Strava calls ${info.webhookUrl}). Without it, WanderGrid checks every ${info.pollMinutes} minutes.`}
                            </span>
                        </p>
                    </div>
                ) : null}
                {error ? <p role="alert" className="text-sm break-words text-rp-rust">{error}</p> : null}
            </div>
        </RpSheet>
    );
};

export default StravaAppSheet;
