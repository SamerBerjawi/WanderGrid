import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { acceptFor, attachments, attachmentsAvailable, checkFile, formatBytes, shareBlob, showBlob, type Attachment, type AttachmentKind, type AttachmentStatus } from '../../services/attachments';
import { confirmDialog } from '../../services/confirm';
import { errorMessage, toast } from '../../services/toast';
import { DownloadSimple, Eye, FileText, ImageSquare, Lock, Paperclip, Trash, UploadSimple } from '../ui/hugeicons';
import { cn } from '../../utils/cn';

const TicketViewerSheet = lazy(() => import('./TicketViewerSheet'));
const PREVIEWABLE = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/gif']);

/**
 * Files kept with a trip, a workout or a journal entry (WG-30, C-06, UI decision 380): a list with open, save and
 * delete, and an Add button. Private to the member who added them; the list says so. Renders nothing in local demo
 * mode, and a short note when the server has no storage folder.
 */

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const ICON_BTN = 'inline-flex size-11 shrink-0 items-center justify-center rounded-full text-rp-ink outline-none transition-colors duration-150 hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted';

export interface AttachmentListProps {
    kind: AttachmentKind;
    entityId: string;
    /** Only the files for this trip item (and new ones are added to it). */
    itemId?: string;
    title?: string;
    /** Shown when there are no files yet. */
    emptyText?: string;
    /** May the member add files here (write access to the trip; their own workout or entry). */
    canAdd?: boolean;
    /** Images show as thumbnails (journal photos). */
    thumbnails?: boolean;
    /** Called after the list changes (added or deleted). */
    onChange?: (list: Attachment[]) => void;
    className?: string;
}

const iconFor = (a: Attachment) => (a.mediaType.startsWith('image/') ? ImageSquare : FileText);

const Thumb: React.FC<{ a: Attachment }> = ({ a }) => {
    const [url, setUrl] = useState<string | null>(null);
    useEffect(() => {
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(a.mediaType)) return;
        let live = true; let made: string | null = null;
        attachments.blob(a.id).then(b => { if (!live) return; made = URL.createObjectURL(b); setUrl(made); }).catch(() => { /* the row still names it */ });
        return () => { live = false; if (made) URL.revokeObjectURL(made); };
    }, [a.id, a.mediaType]);
    if (!url) return <span className="flex size-11 shrink-0 items-center justify-center rounded-rp-inset bg-rp-line/60 text-rp-muted"><ImageSquare size={18} aria-hidden /></span>;
    return <img src={url} alt="" className="size-11 shrink-0 rounded-rp-inset object-cover" />;
};

export const AttachmentList: React.FC<AttachmentListProps> = ({ kind, entityId, itemId, title = 'Files', emptyText, canAdd = true, thumbnails = false, onChange, className }) => {
    const input = useRef<HTMLInputElement>(null);
    const [status, setStatus] = useState<AttachmentStatus | null>(null);
    const [list, setList] = useState<Attachment[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [viewing, setViewing] = useState<{ attachment: Attachment; blob: Blob } | null>(null);

    const load = useCallback(async () => {
        const st = await attachments.status();
        setStatus(st);
        if (!st.configured) { setList([]); return; }
        try {
            const all = await attachments.list(kind, entityId);
            setList(itemId ? all.filter(a => a.itemId === itemId) : all);
            setError(null);
        } catch (e) { setError(errorMessage(e, "Couldn't load the files.")); setList([]); }
    }, [kind, entityId, itemId]);
    useEffect(() => { if (attachmentsAvailable()) void load(); }, [load]);

    if (!attachmentsAvailable()) return null;

    const add = async (files: File[]) => {
        setBusy(true);
        const added: Attachment[] = [];
        try {
            for (const f of files) {
                const problem = await checkFile(kind, f);
                if (problem) { toast.error(problem); continue; }
                try { added.push(await attachments.upload(kind, entityId, f, { item: itemId })); }
                catch (e) { toast.error(errorMessage(e, `${f.name} wasn't kept.`)); }
            }
        } finally {
            setBusy(false);
        }
        if (added.length) {
            const next = [...(list || []), ...added];
            setList(next);
            onChange?.(next);
            toast.success(added.length === 1 ? `${added[0].name} kept` : `${added.length} files kept`);
        }
    };
    const open = async (a: Attachment, download = false) => {
        try {
            const blob = await attachments.blob(a.id);
            if (!download && PREVIEWABLE.has(a.mediaType)) {
                setViewing({ attachment: a, blob });
                return;
            }
            if (!download && a.mediaType === 'application/vnd.apple.pkpass') {
                await shareBlob(blob, a);
                return;
            }
            showBlob(blob, a, download);
        } catch (e) { toast.error(errorMessage(e, "Couldn't open the file.")); }
    };
    const remove = async (a: Attachment) => {
        if (!(await confirmDialog({ title: 'Delete this file?', message: `${a.name} is removed from the server. This cannot be undone.`, confirmLabel: 'Delete', danger: true }))) return;
        try {
            await attachments.remove(a.id);
            const next = (list || []).filter(x => x.id !== a.id);
            setList(next);
            onChange?.(next);
        } catch (e) { toast.error(errorMessage(e, "The file wasn't deleted.")); }
    };

    const ready = status?.enabled;
    return (
        <section className={cn('flex flex-col gap-2', className)} aria-label={title} data-testid={`attachments-${kind}`}>
            <div className="flex min-h-6 items-center justify-between gap-2 px-1">
                <h3 className="flex items-center gap-1.5 text-xs font-medium text-rp-muted"><Paperclip size={14} aria-hidden />{title}</h3>
                {canAdd && ready ? (
                    <>
                        <button type="button" disabled={busy} onClick={() => input.current?.click()} className={cn(PILL, 'min-h-9 bg-rp-inset px-3 text-rp-ink hover:bg-rp-line')}>
                            <UploadSimple size={16} aria-hidden />{busy ? 'Adding' : 'Add'}
                        </button>
                        <input ref={input} type="file" multiple accept={acceptFor(kind)} className="sr-only" tabIndex={-1} aria-label={`Add to ${title.toLowerCase()}`}
                            onChange={e => { const f = Array.from(e.target.files || []); e.target.value = ''; if (f.length) void add(f); }} />
                    </>
                ) : null}
            </div>
            <div className="flex flex-col gap-1 rounded-rp-inset bg-rp-inset/60 px-3 py-2">
                {status && !status.configured ? (
                    <p className="py-2 text-xs text-rp-muted">Files are not set up on this server. An admin mounts a folder for them (see Operations in the docs).</p>
                ) : status && !status.writable ? (
                    <p className="py-2 text-xs text-rp-muted">The server's file folder can't be written to. An admin gives the app write access to it.</p>
                ) : error ? (
                    <p role="alert" className="py-2 text-xs text-rp-rust">{error}</p>
                ) : list === null ? (
                    <p role="status" className="py-2 text-xs text-rp-muted">Loading files</p>
                ) : !list.length ? (
                    <p className="py-2 text-xs text-rp-muted">{emptyText || 'No files yet.'}</p>
                ) : (
                    <ul className="flex flex-col" aria-label={title}>
                        {list.map(a => {
                            const Icon = iconFor(a);
                            return (
                                <li key={a.id} className="flex min-h-11 items-center gap-2">
                                    {thumbnails && a.mediaType.startsWith('image/') ? <Thumb a={a} /> : <Icon size={18} className="shrink-0 text-rp-muted" aria-hidden />}
                                    <span className="flex min-w-0 flex-1 flex-col">
                                        <span className="truncate text-sm text-rp-ink">{a.label || a.name}</span>
                                        <span className="rp-tabular truncate text-xs text-rp-muted">{a.typeLabel} · {formatBytes(a.bytes)}{a.label ? ` · ${a.name}` : ''}</span>
                                    </span>
                                    {['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(a.mediaType)
                                        ? <button type="button" onClick={() => void open(a)} aria-label={`Open ${a.name}`} className={ICON_BTN}><Eye size={18} aria-hidden /></button>
                                        : null}
                                    <button type="button" onClick={() => void open(a, true)} aria-label={`Save ${a.name}`} className={ICON_BTN}><DownloadSimple size={18} aria-hidden /></button>
                                    <button type="button" onClick={() => void remove(a)} aria-label={`Delete ${a.name}`} className={cn(ICON_BTN, 'text-rp-rust')}><Trash size={18} aria-hidden /></button>
                                </li>
                            );
                        })}
                    </ul>
                )}
                {status?.enabled ? <p className="flex items-center gap-1.5 pt-1 text-xs text-rp-muted"><Lock size={12} aria-hidden />Only you see files you add.</p> : null}
            </div>
            {viewing ? (
                <Suspense fallback={null}>
                    <TicketViewerSheet open attachment={viewing.attachment} blob={viewing.blob} onClose={() => setViewing(null)} />
                </Suspense>
            ) : null}
        </section>
    );
};

export default AttachmentList;
