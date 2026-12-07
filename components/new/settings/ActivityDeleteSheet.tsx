import React, { useEffect, useState } from 'react';
import { RpSheet } from '../ui';
import { dataService } from '../../../services/dataService';
import { confirmDialog } from '../../../services/confirm';
import { errorMessage } from '../../../services/toast';
import type { SportActivitySummary } from '../../../types';
import { deleteChoices, idsToDelete, type DeleteScope } from '../../../utils/activitySources';
import { cn } from '../../../utils/cn';
import { Trash } from '../../ui/hugeicons';
import { CANCEL_BTN } from './SettingsParts';

const myId = (): string | undefined => {
    try { return JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.id; } catch { return undefined; }
};
const plural = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'activity' : 'activities'}`;

/**
 * Hike, Bike, Run: deletes the member's own activities from one source (the Strava export, the Strava sync, Apple
 * Health, files, added by hand) or all of them, for instance to import again from scratch. Nothing changes on Strava
 * or in Apple Health. Others' shared activities are never offered.
 */
export const ActivityDeleteSheet: React.FC<{ open: boolean; onClose: () => void }> = ({ open, onClose }) => {
    const [acts, setActs] = useState<SportActivitySummary[] | null>(null);
    const [scope, setScope] = useState<DeleteScope | null>(null);
    const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
    const [result, setResult] = useState('');
    const [error, setError] = useState('');
    const me = myId();

    const load = () => dataService.getActivities({ summary: true })
        .then(list => setActs(list as SportActivitySummary[]))
        .catch(e => setError(errorMessage(e, "Couldn't load your activities.")));
    useEffect(() => { if (open) { setScope(null); setProgress(null); setResult(''); setError(''); void load(); } }, [open]);

    const choices = acts ? deleteChoices(acts, me) : [];
    const chosen = choices.find(c => c.scope === scope);
    const busy = progress !== null && !result && !error;

    const run = async () => {
        if (!acts || !chosen) return;
        const ids = idsToDelete(acts, chosen.scope, me);
        const gone = ids.length - chosen.kept;
        const ok = await confirmDialog({
            title: chosen.scope === 'all' ? `Delete ${plural(ids.length)}?` : `Remove ${chosen.label} from ${plural(ids.length)}?`,
            message: chosen.scope === 'all'
                ? 'Every activity of yours goes, with its route, charts and explored hexes. This can’t be undone, but you can import them again.'
                : `${gone ? `${plural(gone)} only ${chosen.label} recorded ${gone === 1 ? 'goes' : 'go'}, with routes, charts and explored hexes. ` : ''}${chosen.kept ? `${plural(chosen.kept)} another source also recorded ${chosen.kept === 1 ? 'stays' : 'stay'}, with that source’s figures. ` : ''}This can’t be undone, but you can import them again.`,
            confirmLabel: chosen.scope === 'all' ? 'Delete' : 'Remove',
            danger: true,
        });
        if (!ok) return;
        setError(''); setResult('');
        setProgress({ done: 0, total: ids.length });
        try {
            const r = await dataService.deleteActivities(ids, done => setProgress({ done, total: ids.length }), chosen.scope === 'all' ? undefined : chosen.scope);
            setResult(r.kept ? `Deleted ${plural(r.deleted)}; ${plural(r.kept)} kept with ${r.kept === 1 ? 'its' : 'their'} other source.` : `Deleted ${plural(r.deleted)}.`);
            setScope(null);
            void load();
        } catch (e) {
            setError(errorMessage(e, 'The delete didn’t finish. Activities deleted before the error stay deleted.'));
            void load();
        }
    };

    return (
        <RpSheet
            open={open}
            onClose={busy ? () => undefined : onClose}
            title="Delete activities"
            subtitle="Remove what you imported or synced, for instance to import it again. Nothing changes on Strava or in Apple Health. A workout two sources recorded stays with the other one."
            footer={(
                <div className="flex flex-wrap justify-end gap-2">
                    <button type="button" onClick={onClose} disabled={busy} className={CANCEL_BTN}>{result ? 'Done' : 'Close'}</button>
                    <button
                        type="button"
                        onClick={() => void run()}
                        disabled={!chosen || busy}
                        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-rust px-5 text-sm font-medium text-rp-paper outline-none hover:bg-rp-rust/90 focus-visible:ring-2 focus-visible:ring-rp-rust disabled:opacity-50"
                    >
                        <Trash size={16} aria-hidden /> {chosen ? `${chosen.scope === 'all' ? 'Delete' : 'Remove from'} ${plural(chosen.count)}` : 'Delete'}
                    </button>
                </div>
            )}
        >
            <div className="flex flex-col gap-3">
                {acts === null && !error ? <p role="status" className="text-sm text-rp-muted">Loading your activities</p> : null}
                {acts && !choices.length ? <p className="text-sm text-rp-muted">You have no activities to delete.</p> : null}
                {choices.length ? (
                    <fieldset className="flex flex-col gap-2" disabled={busy}>
                        <legend className="sr-only">Which activities</legend>
                        {choices.map(c => (
                            <label key={c.scope} className={cn('flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-4 py-2.5 text-sm text-rp-ink', scope === c.scope ? 'bg-rp-line' : 'bg-rp-inset')}>
                                <input type="radio" name="delete-scope" value={c.scope} checked={scope === c.scope} onChange={() => setScope(c.scope)} className="size-4 accent-rp-rust" />
                                <span className="flex flex-1 flex-col">
                                    <span className="font-medium">{c.label}</span>
                                    {c.kept ? <span className="text-xs text-rp-muted">{c.kept.toLocaleString('en-US')} also from another source, kept</span> : null}
                                </span>
                                <span className="rp-tabular text-rp-muted">{c.count.toLocaleString('en-US')}</span>
                            </label>
                        ))}
                    </fieldset>
                ) : null}
                {scope === 'strava' ? <p className="text-xs text-rp-muted">The Strava sync won’t bring these back by itself; move its sync-from day earlier to fetch them again.</p> : null}
                {busy && progress ? (
                    <div role="progressbar" aria-label="Deleting" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done} className="h-2 overflow-hidden rounded-full bg-rp-inset">
                        <div className="h-full rounded-full bg-rp-rust transition-[width] duration-300" style={{ width: `${Math.max(4, (progress.done / Math.max(1, progress.total)) * 100)}%` }} />
                    </div>
                ) : null}
                {result ? <p role="status" className="text-sm text-rp-green">{result}</p> : null}
                {error ? <p role="alert" className="text-sm break-words text-rp-rust">{error}</p> : null}
            </div>
        </RpSheet>
    );
};

export default ActivityDeleteSheet;
