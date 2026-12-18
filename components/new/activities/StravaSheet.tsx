import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { StravaStatus } from '../../../types';
import { dataService } from '../../../services/dataService';
import { errorMessage, toast } from '../../../services/toast';
import { formatDate } from '../../../utils/formatters';
import { defaultSyncFrom, stravaCadence, stravaStatusLine } from '../../../utils/stravaSync';
import ParticleButton from '../../kokonutui/particle-button';
import HoldButton from '../../kokonutui/hold-button';
import { RpSheet } from '../ui';
import { RpField } from '../fields';
import { RpDatePicker } from '../DateFields';
import { ArrowsClockwise, CalendarBlank, Plugs } from '../../ui/hugeicons';
import { CANCEL_BTN, StatusChip } from '../settings/SettingsParts';

const today = () => new Date().toISOString().slice(0, 10);
const activitiesChanged = () => window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: ['activities'] } }));
const isStandaloneMode = () =>
    typeof window !== 'undefined' &&
    (window.matchMedia('(display-mode: standalone)').matches || (window.navigator as { standalone?: boolean }).standalone === true);

/**
 * Hike, Bike, Run (D-10): the member's own Strava connection. They pick a day to sync from; the server adds every
 * activity from then on that isn't here yet (the export's are matched by Strava id) and after that only new ones.
 */
export const StravaSheet: React.FC<{ open: boolean; onClose: () => void; activities?: { startTime: string }[] }> = ({ open, onClose, activities = [] }) => {
    const [status, setStatus] = useState<StravaStatus | null | undefined>(undefined);
    const [syncFrom, setSyncFrom] = useState('');
    const [error, setError] = useState('');
    const [disconnecting, setDisconnecting] = useState(false);
    const [awaitingReturn, setAwaitingReturn] = useState(false);
    const wasSyncing = useRef(false);

    const load = useCallback(async () => {
        try {
            const s = await dataService.getStravaStatus();
            setStatus(s);
            if (wasSyncing.current && s && !s.syncing) activitiesChanged();
            wasSyncing.current = Boolean(s?.syncing);
            return s;
        } catch (e) {
            setError(errorMessage(e, "Couldn't read the Strava connection."));
            setStatus(null);
            return null;
        }
    }, []);

    useEffect(() => {
        if (!open) return;
        setError(''); setDisconnecting(false); setAwaitingReturn(false);
        void load().then(s => setSyncFrom(s?.syncFrom || defaultSyncFrom(activities, today())));
        // The list of activities only sets the first suggestion.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open, load]);

    // While waiting for Strava OAuth in a separate browser window (standalone PWA), re-check on return/focus.
    useEffect(() => {
        if (!open || !awaitingReturn) return;
        const check = () => {
            if (document.visibilityState !== 'visible') return;
            void load().then(s => {
                if (s?.connected) {
                    setAwaitingReturn(false);
                    activitiesChanged();
                    toast.success('Connected to Strava.');
                }
            });
        };
        document.addEventListener('visibilitychange', check);
        window.addEventListener('focus', check);
        const id = window.setInterval(check, 3000);
        return () => {
            document.removeEventListener('visibilitychange', check);
            window.removeEventListener('focus', check);
            window.clearInterval(id);
        };
    }, [open, awaitingReturn, load]);

    // While a sync runs on the server, look again every two seconds.
    useEffect(() => {
        if (!open || !status?.syncing) return;
        const id = window.setInterval(() => void load(), 2000);
        return () => window.clearInterval(id);
    }, [open, status?.syncing, load]);

    const connect = async () => {
        setError('');
        try {
            if (isStandaloneMode()) {
                const url = await dataService.connectStrava(syncFrom, { standalone: true });
                setAwaitingReturn(true);
                const opened = window.open(url, '_blank', 'noopener');
                if (!opened) window.location.assign(url);
                return;
            }
            window.location.assign(await dataService.connectStrava(syncFrom));
        } catch (e) { setAwaitingReturn(false); setError(errorMessage(e, "Strava couldn't be reached. Try again.")); throw e; }
    };
    const changeSyncFrom = async () => {
        setError('');
        try { setStatus(await dataService.setStravaSyncFrom(syncFrom)); wasSyncing.current = true; void load(); } catch (e) { setError(errorMessage(e, "The date didn't save.")); throw e; }
    };
    const syncNow = async () => {
        setError('');
        try { await dataService.syncStravaNow(); wasSyncing.current = true; await load(); } catch (e) { setError(errorMessage(e, "The sync didn't start.")); throw e; }
    };
    const disconnect = async () => {
        try { await dataService.disconnectStrava(); setDisconnecting(false); await load(); } catch (e) { setError(errorMessage(e, "Strava couldn't be disconnected.")); }
    };

    const connected = Boolean(status?.connected);
    const dateField = (
        <RpField label="Sync activities from" icon={CalendarBlank}>
            {id => <RpDatePicker id={id} label="Sync activities from" value={syncFrom} max={today()} min="2008-01-01" onChange={setSyncFrom} />}
        </RpField>
    );

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Strava"
            subtitle="Sync your activities from Strava automatically. They are saved privately: only you see them unless you share one."
            footer={<button type="button" onClick={onClose} className={CANCEL_BTN}>Close</button>}
        >
            <div className="flex flex-col gap-3">
                {status === undefined ? <p role="status" className="text-sm text-rp-muted">Loading</p>
                    : status === null ? <p className="text-sm text-rp-muted">Strava sync needs the WanderGrid server; it is off in local mode.</p>
                    : !status.available ? <p className="text-sm text-rp-muted">An admin needs to add the workspace's Strava app first, in Settings, Integrations.</p>
                    : !connected ? (
                        <>
                            {status.revoked ? <p className="text-sm text-rp-rust">Strava no longer gives WanderGrid access. Connect again to carry on.</p> : null}
                            {dateField}
                            <p className="text-xs text-rp-muted">
                                Every activity from this day on that isn't here yet is added. Ones you imported from your Strava export are recognised and skipped. After that, only new activities are synced.
                            </p>
                            <ParticleButton onClick={connect} successDuration={2000} onError={() => undefined} pendingLabel="Opening Strava" successLabel="Opening Strava" icon={<Plugs aria-hidden />} className="!min-h-11 self-start" disabled={!syncFrom}>
                                Connect with Strava
                            </ParticleButton>
                            {awaitingReturn ? (
                                <p role="status" className="text-xs text-rp-muted">Finish signing in with Strava in the browser window, then close it and return here.</p>
                            ) : null}
                        </>
                    ) : (
                        <>
                            <div className="flex flex-wrap items-center gap-2">
                                <StatusChip tone={status.lastError && !status.pendingMore ? 'rust' : 'green'} icon={Plugs}>{status.athleteName || 'Connected'}</StatusChip>
                                <span role="status" className="text-sm text-rp-muted">{stravaStatusLine(status, Date.now())}</span>
                            </div>
                            <p className="text-xs text-rp-muted">
                                Syncing activities from {formatDate(status.syncFrom)}. {stravaCadence(status)}
                            </p>
                            {status.lastError ? <p className="text-sm break-words text-rp-rust">{status.lastError}</p> : null}
                            <ParticleButton variant="inset" onClick={syncNow} successDuration={900} onError={() => undefined} pendingLabel="Starting" successLabel="Syncing" icon={<ArrowsClockwise aria-hidden />} className="!min-h-11 self-start" disabled={status.syncing}>
                                Sync now
                            </ParticleButton>
                            <div className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-3">
                                {dateField}
                                <p className="text-xs text-rp-muted">Pick an earlier day to fill in activities that are missing. Nothing is added twice.</p>
                                <ParticleButton variant="inset" onClick={changeSyncFrom} successDuration={900} onError={() => undefined} className="!min-h-11 self-start" disabled={!syncFrom || syncFrom === status.syncFrom}>
                                    Sync from this day
                                </ParticleButton>
                            </div>
                            {disconnecting ? (
                                <div className="flex flex-wrap items-center gap-3">
                                    <HoldButton resetAfter={0} onHoldComplete={() => void disconnect()}>Hold to disconnect</HoldButton>
                                    <button type="button" onClick={() => setDisconnecting(false)} className={CANCEL_BTN}>Keep</button>
                                </div>
                            ) : (
                                <div>
                                    <button type="button" onClick={() => setDisconnecting(true)} className="inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium text-rp-rust outline-none hover:bg-rp-rust/10 focus-visible:ring-2 focus-visible:ring-rp-muted">
                                        Disconnect Strava
                                    </button>
                                    <p className="px-4 text-xs text-rp-muted">Activities already synced stay here.</p>
                                </div>
                            )}
                        </>
                    )}
                {error ? <p role="alert" className="text-sm break-words text-rp-rust">{error}</p> : null}
            </div>
        </RpSheet>
    );
};

export default StravaSheet;
