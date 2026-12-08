import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import type { StudioPackRow } from '../../../types/tripStudio';
import { studio } from '../../../services/tripStudio';
import { errorMessage, toast } from '../../../services/toast';
import { formatDate } from '../../../utils/formatters';
import { RpSheet } from '../ui';
import { ArrowsClockwise, DownloadSimple, FileText, Stack, Trash, UploadSimple, WarningCircle } from '../../ui/hugeicons';
import { packCredits } from '../../../backend_files/tripStudio/packCore.mjs';
import { cn } from '../../../utils/cn';

const PackBuilderSheet = lazy(() => import('./PackBuilderSheet'));

/**
 * Trip Studio destination packs (docs/TRIP_STUDIO.md): what is installed, and for admins install, update, upload and
 * remove. Opened from Settings > Integrations and from the Studio page when nothing is installed.
 */

const saveFile = (name: string, text: string, type: string) => {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const BTN = 'inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';

const STATUS_LABEL: Record<StudioPackRow['status'], string> = {
    'not-installed': 'Not installed',
    importing: 'Installing…',
    ready: 'Installed',
    stale: 'Update available',
    failed: 'Install failed',
};

export const packSummary = (p: StudioPackRow) => {
    const c = p.manifest?.counts;
    return c ? `${c.destinations} destinations · ${c.places} places · ${c.seasons} seasons` : '';
};

export const StudioPacksSheet: React.FC<{ open: boolean; onClose: () => void; isAdmin: boolean; onChanged?: () => void }> = ({ open, onClose, isAdmin, onChanged }) => {
    const [packs, setPacks] = useState<StudioPackRow[] | null>(null);
    const [error, setError] = useState('');
    const [busy, setBusy] = useState<string | null>(null);
    const [progress, setProgress] = useState(0);
    const [builderOpen, setBuilderOpen] = useState(false);
    const fileRef = useRef<HTMLInputElement>(null);

    const load = useCallback(async () => {
        try { setPacks(await studio.packs()); setError(''); } catch (e) { setError(errorMessage(e, 'Could not read the packs.')); }
    }, []);
    useEffect(() => { if (open) void load(); }, [open, load]);

    const run = async (id: string, task: () => Promise<void>, done: string, changes = true) => {
        setBusy(id); setProgress(5);
        try {
            await task();
            toast.success(done);
            if (changes) onChanged?.();
        } catch (e) {
            toast.error(errorMessage(e, 'That did not work.'));
        } finally {
            setBusy(null);
            void load();
        }
    };

    // The installed pack as a file (re-installable with Upload), or its sources and image credits as text.
    const exportPack = (p: StudioPackRow, what: 'pack' | 'credits') => run(`${p.id}:${what}`, async () => {
        const doc = await studio.exportPack(p.id);
        if (what === 'pack') saveFile(`${doc.pack.id}-${doc.pack.version}.json`, JSON.stringify(doc, null, 2), 'application/json');
        else saveFile(`${doc.pack.id}-${doc.pack.version}-credits.txt`, packCredits(doc), 'text/plain');
    }, what === 'pack' ? `${p.manifest?.title || p.id} pack downloaded` : 'Credits downloaded', false);

    const onFile = (file: File | undefined) => {
        if (!file) return;
        void run('upload', () => studio.uploadPack(file, setProgress), `${file.name} installed`);
    };

    // The builder replaces this sheet while it is open, and comes back to it (reloaded) when closed.
    if (builderOpen) {
        return (
            <Suspense fallback={null}>
                <PackBuilderSheet open={open} onClose={() => { setBuilderOpen(false); void load(); }} onChanged={onChanged} />
            </Suspense>
        );
    }

    return (
        <RpSheet open={open} onClose={onClose} title="Destination packs" subtitle="Places, seasons and climate for Trip Studio, stored on this server" width={440}>
            <div className="flex flex-col gap-3">
                {error ? <p className="text-sm text-rp-rust">{error}</p> : null}
                {packs === null && !error ? <p className="text-sm text-rp-muted">Loading…</p> : null}
                {packs?.length === 0 ? <p className="text-sm text-rp-muted">No packs are bundled with this version.</p> : null}
                {packs?.map(p => (
                    <article key={p.id} className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-4">
                        <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0">
                                <h3 className="text-base font-medium text-rp-ink">{p.manifest?.title || p.id}</h3>
                                <p className="text-xs text-rp-muted">{packSummary(p)}</p>
                            </div>
                            <span className={cn('shrink-0 rounded-full px-2.5 py-1 text-xs font-medium',
                                p.status === 'ready' ? 'bg-rp-green text-rp-paper' : p.status === 'failed' ? 'bg-rp-rust text-rp-paper' : p.status === 'stale' ? 'bg-rp-mustard text-rp-on-mustard' : 'bg-rp-surface text-rp-muted')}>
                                {STATUS_LABEL[p.status]}
                            </span>
                        </div>
                        {p.manifest?.description ? <p className="text-sm text-rp-ink">{p.manifest.description}</p> : null}
                        <p className="rp-tabular text-xs text-rp-muted">
                            {p.installed ? `Version ${p.installed.version}, ${p.installed.origin === 'builder' ? 'built in the app' : 'installed'} ${formatDate(p.installed.installedAt)}` : p.bundledVersion ? `Version ${p.bundledVersion} ships with this app` : 'Uploaded pack'}
                            {p.status === 'stale' && p.bundledVersion ? ` · ${p.bundledVersion} ships with this app` : ''}
                            {p.manifest?.coverage === 'partial' ? ' · partial coverage' : ''}
                        </p>
                        {p.error ? <p className="flex items-start gap-1.5 text-sm text-rp-rust"><WarningCircle size={16} className="mt-0.5 shrink-0" aria-hidden />{p.error}</p> : null}
                        {p.manifest?.sources?.length ? (
                            <details className="text-xs text-rp-muted">
                                <summary className="cursor-pointer py-1">Sources ({p.manifest.sources.length})</summary>
                                <ul className="mt-1 flex flex-col gap-1">
                                    {p.manifest.sources.map(s => (
                                        <li key={s.id}><a href={s.url} target="_blank" rel="noopener noreferrer" className="underline decoration-rp-line underline-offset-2 hover:text-rp-ink">{s.name}</a> · {s.license}</li>
                                    ))}
                                </ul>
                            </details>
                        ) : null}
                        {isAdmin ? (
                            <div className="flex flex-wrap items-center gap-2 pt-1">
                                {p.bundled && (p.status === 'not-installed' || p.status === 'failed' || p.status === 'stale') ? (
                                    <button type="button" disabled={busy !== null} className={cn(BTN, 'bg-rp-ink text-rp-on-ink')} onClick={() => void run(p.id, () => studio.installPack(p.id, setProgress), `${p.manifest?.title || p.id} installed`)}>
                                        {p.status === 'stale' ? <ArrowsClockwise size={16} aria-hidden /> : <DownloadSimple size={16} aria-hidden />}
                                        {busy === p.id ? `Installing ${Math.round(progress)}%` : p.status === 'stale' ? 'Update' : 'Install'}
                                    </button>
                                ) : null}
                                {p.installed ? (
                                    <button type="button" disabled={busy !== null} className={cn(BTN, 'bg-rp-surface text-rp-ink hover:bg-rp-line')} onClick={() => void run(p.id, () => studio.removePack(p.id), `${p.manifest?.title || p.id} removed`)}>
                                        <Trash size={16} aria-hidden /> Remove
                                    </button>
                                ) : null}
                                {p.installed && p.status !== 'importing' ? (
                                    <>
                                        <button type="button" disabled={busy !== null} className={cn(BTN, 'bg-rp-surface text-rp-ink hover:bg-rp-line')} aria-label={`Download the ${p.manifest?.title || p.id} pack file`} onClick={() => void exportPack(p, 'pack')}>
                                            <DownloadSimple size={16} aria-hidden /> Pack file
                                        </button>
                                        <button type="button" disabled={busy !== null} className={cn(BTN, 'bg-rp-surface text-rp-ink hover:bg-rp-line')} aria-label={`Download the ${p.manifest?.title || p.id} sources and image credits`} onClick={() => void exportPack(p, 'credits')}>
                                            <FileText size={16} aria-hidden /> Credits
                                        </button>
                                    </>
                                ) : null}
                            </div>
                        ) : null}
                    </article>
                ))}
                {isAdmin && !studio.isLocal() ? (
                    <div className="flex flex-col gap-2 pt-2">
                        <input ref={fileRef} type="file" accept="application/json,.json" className="sr-only" aria-label="Pack file" onChange={e => { onFile(e.target.files?.[0]); e.target.value = ''; }} />
                        <button type="button" disabled={busy !== null} className={cn(BTN, 'self-start bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => fileRef.current?.click()}>
                            <UploadSimple size={16} aria-hidden /> {busy === 'upload' ? `Installing ${Math.round(progress)}%` : 'Upload a pack file'}
                        </button>
                        <button type="button" disabled={busy !== null} className={cn(BTN, 'self-start bg-rp-inset text-rp-ink hover:bg-rp-line')} onClick={() => setBuilderOpen(true)}>
                            <Stack size={16} aria-hidden /> Build a pack
                        </button>
                        <p className="text-xs text-rp-muted">Build a pack for any country or region from open sources and review it before publishing, or upload a pack file made with tools/trip-studio. Removing a pack keeps everyone's drafts and trips.</p>
                    </div>
                ) : null}
                {!isAdmin ? <p className="text-xs text-rp-muted">Only admins install or remove packs.</p> : null}
            </div>
        </RpSheet>
    );
};

export default StudioPacksSheet;
