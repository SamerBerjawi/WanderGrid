import React, { useEffect, useRef, useState } from 'react';
import { RpSheet } from '../ui';
import { errorMessage } from '../../../services/toast';
import { Trash, UploadSimple } from '../../ui/hugeicons';
import type { ImportProgress, ImportReport } from '../../../services/activityImport';
import { CANCEL_BTN } from './SettingsParts';

const PHASE: Record<ImportProgress['phase'], string> = { reading: 'Opening the archive', parsing: 'Reading activities', saving: 'Saving' };
const UNIT_PHASE: Partial<Record<ImportProgress['phase'], string>> = { reading: 'Reading the export' };

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const importSummary = (r: ImportReport): string => {
    const parts = [`Added ${plural(r.added, 'activity', 'activities')}.`];
    if (r.alreadyThere) parts.push(`${plural(r.alreadyThere, 'was', 'were')} already here.`);
    if (r.matched) parts.push(`${plural(r.matched, 'was', 'were')} already here from another source: kept once, with what ${r.matched === 1 ? 'it adds' : 'they add'} (heart rate, route, calories) merged in.`);
    if (r.enriched) parts.push(`${plural(r.enriched, 'of those now has', 'of those now have')} charts and splits.`);
    if (r.withoutRoute) parts.push(`${plural(r.withoutRoute, 'has', 'have')} no route (indoor or entered by hand).`);
    if (r.failed.length) parts.push(`${plural(r.failed.length, 'file', 'files')} couldn't be read.`);
    return parts.join(' ');
};

/**
 * Hike, Bike, Run (D-09, D-12): imports a Strava bulk export, an Apple Health export or single FIT, GPX and TCX files. Files are read in this
 * browser; only the finished activities are saved, privately, to this workspace.
 */
export const ActivityImportSheet: React.FC<{ open: boolean; onClose: () => void; /** Opens Delete activities instead of this sheet. */ onDelete?: () => void }> = ({ open, onClose, onDelete }) => {
    const zipRef = useRef<HTMLInputElement>(null);
    const appleRef = useRef<HTMLInputElement>(null);
    const filesRef = useRef<HTMLInputElement>(null);
    const [progress, setProgress] = useState<ImportProgress | null>(null);
    const [report, setReport] = useState<ImportReport | null>(null);
    const [error, setError] = useState('');
    const busy = progress !== null && report === null && !error;
    useEffect(() => { if (open) { setProgress(null); setReport(null); setError(''); } }, [open]);

    const run = async (work: (mod: typeof import('../../../services/activityImport')) => Promise<ImportReport>) => {
        setReport(null); setError(''); setProgress({ phase: 'reading', done: 0, total: 1 });
        try {
            // The readers (fflate and the file parsers) load only when an import starts.
            const mod = await import('../../../services/activityImport');
            setReport(await work(mod));
        } catch (e) {
            setError(errorMessage(e, "The import didn't finish. Activities saved before the error were kept."));
        }
    };
    const pickZip = (file?: File) => { if (file) void run(m => m.importStravaExport(file, setProgress)); };
    const pickApple = (file?: File) => { if (file) void run(m => m.importAppleHealth(file, setProgress)); };
    // Copy the list now: resetting the input right after empties the live FileList.
    const pickFiles = (list: FileList | null) => { const files = Array.from(list || []); if (files.length) void run(m => m.importActivityFiles(files, setProgress)); };

    const percent = progress ? (progress.total ? (progress.done / progress.total) * 100 : 0) : 0;
    return (
        <RpSheet
            open={open}
            onClose={busy ? () => undefined : onClose}
            title="Import activities"
            subtitle="Hikes, rides, runs, walks and other workouts from a Strava or Apple Health export, or from FIT, GPX and TCX files. They are read in this browser and saved privately: only you see them unless you share one."
            footer={(
                <div className="flex flex-wrap items-center justify-between gap-2">
                    {onDelete ? <button type="button" onClick={onDelete} disabled={busy} className="inline-flex min-h-11 items-center gap-2 rounded-full px-2 text-sm font-medium text-rp-rust outline-none hover:underline focus-visible:ring-2 focus-visible:ring-rp-rust disabled:opacity-50"><Trash size={16} aria-hidden /> Delete activities</button> : <span />}
                    <button type="button" onClick={onClose} disabled={busy} className={CANCEL_BTN}>{report ? 'Done' : 'Close'}</button>
                </div>
            )}
        >
            <div className="flex flex-col gap-3">
                <button type="button" disabled={busy} onClick={() => { if (zipRef.current) { zipRef.current.value = ''; zipRef.current.click(); } }} className="flex min-h-11 items-center gap-3 rounded-xl bg-rp-inset px-4 py-3 text-left text-sm font-medium text-rp-ink disabled:opacity-50">
                    <UploadSimple aria-hidden size={20} />
                    <span className="flex flex-col">
                        <span>Strava export (.zip)</span>
                        <span className="text-xs font-normal text-rp-muted">On strava.com: Settings, My Account, Download or Delete Your Account, then Request Your Archive.</span>
                    </span>
                </button>
                <button type="button" disabled={busy} onClick={() => { if (appleRef.current) { appleRef.current.value = ''; appleRef.current.click(); } }} className="flex min-h-11 items-center gap-3 rounded-xl bg-rp-inset px-4 py-3 text-left text-sm font-medium text-rp-ink disabled:opacity-50">
                    <UploadSimple aria-hidden size={20} />
                    <span className="flex flex-col">
                        <span>Apple Health export (.zip)</span>
                        <span className="text-xs font-normal text-rp-muted">In the Health app on iPhone: your picture, then Export All Health Data. Every workout comes in, with its route and heart rate. A workout already here from Strava isn't added twice.</span>
                    </span>
                </button>
                <button type="button" disabled={busy} onClick={() => { if (filesRef.current) { filesRef.current.value = ''; filesRef.current.click(); } }} className="flex min-h-11 items-center gap-3 rounded-xl bg-rp-inset px-4 py-3 text-left text-sm font-medium text-rp-ink disabled:opacity-50">
                    <UploadSimple aria-hidden size={20} />
                    <span className="flex flex-col">
                        <span>Activity files</span>
                        <span className="text-xs font-normal text-rp-muted">FIT, GPX or TCX from a watch, bike computer or app. Several at once is fine.</span>
                    </span>
                </button>
                {busy && progress ? (
                    <div role="progressbar" aria-label={PHASE[progress.phase]} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(percent)} className="flex flex-col gap-1.5">
                        <div className="h-2 overflow-hidden rounded-full bg-rp-inset">
                            <div className="h-full rounded-full bg-rp-green transition-[width] duration-300" style={{ width: `${Math.max(4, Math.min(100, percent))}%` }} />
                        </div>
                        <span className="rp-tabular text-xs text-rp-muted">{(progress.unit && UNIT_PHASE[progress.phase]) || PHASE[progress.phase]}{progress.total > 1 ? ` · ${progress.done.toLocaleString()} of ${progress.total.toLocaleString()}${progress.unit ? ` ${progress.unit}` : ''}` : ''}</span>
                    </div>
                ) : null}
                {report ? <p role="status" className="text-sm break-words text-rp-green">{importSummary(report)}</p> : null}
                {report?.failed.length ? (
                    <ul className="flex flex-col gap-1 text-xs text-rp-muted">
                        {report.failed.slice(0, 8).map((f, i) => <li key={i} className="break-words">{f.name}: {f.reason}</li>)}
                        {report.failed.length > 8 ? <li>And {report.failed.length - 8} more.</li> : null}
                    </ul>
                ) : null}
                {error ? <p role="alert" className="text-sm break-words text-rp-rust">{error}</p> : null}
            </div>
            <input ref={zipRef} type="file" accept=".zip,application/zip" className="sr-only" tabIndex={-1} aria-label="Strava export archive" onChange={e => { pickZip(e.target.files?.[0]); }} />
            <input ref={appleRef} type="file" accept=".zip,application/zip" className="sr-only" tabIndex={-1} aria-label="Apple Health export archive" onChange={e => { pickApple(e.target.files?.[0]); }} />
            <input ref={filesRef} type="file" multiple className="sr-only" tabIndex={-1} aria-label="Activity files" onChange={e => { pickFiles(e.target.files); }} />
        </RpSheet>
    );
};

export default ActivityImportSheet;
