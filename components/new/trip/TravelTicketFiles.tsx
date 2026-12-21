import React, { Suspense, lazy, useEffect, useState } from 'react';
import { attachmentsAvailable, formatBytes, shareBlob, type Attachment } from '../../../services/attachments';
import { offlineFileBlob, offlineTripFiles } from '../../../services/offlineFiles';
import { AttachmentList } from '../AttachmentList';
import { errorMessage, toast } from '../../../services/toast';
import { Export, Eye, FileText, ImageSquare } from '../../ui/hugeicons';

const TicketViewerSheet = lazy(() => import('../TicketViewerSheet'));

const PREVIEWABLE = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/gif']);

/**
 * Ticket files in Travel mode (WG-30 with WG-14/15): online, the trip's files (open, save, add a boarding pass);
 * offline, the copies kept on this device with the trip's offline copy, opened in the in-app viewer or shared via
 * the native share sheet (`navigator.share({ files })`).
 */
export const TravelTicketFiles: React.FC<{ memberId: string; tripId: string; online: boolean }> = ({ memberId, tripId, online }) => {
    const [kept, setKept] = useState<Attachment[] | null>(null);
    const [viewing, setViewing] = useState<{ attachment: Attachment; blob: Blob } | null>(null);
    useEffect(() => {
        if (online) return;
        let live = true;
        offlineTripFiles(memberId, tripId).then(list => { if (live) setKept(list); }).catch(() => { if (live) setKept([]); });
        return () => { live = false; };
    }, [memberId, tripId, online]);

    if (!attachmentsAvailable()) return null;
    if (online) return <AttachmentList kind="trip" entityId={tripId} title="Ticket files" emptyText="No files yet. Add a boarding pass or a booking PDF to have it here, also offline once the trip is saved for offline." />;

    const open = async (a: Attachment) => {
        try {
            const blob = await offlineFileBlob(memberId, a.id);
            if (!blob) { toast.error('That file is not on this device.'); return; }
            if (PREVIEWABLE.has(a.mediaType)) {
                setViewing({ attachment: a, blob });
                return;
            }
            await shareBlob(blob, a);
        } catch (e) { toast.error(errorMessage(e, "Couldn't open the file.")); }
    };
    const share = async (a: Attachment) => {
        try {
            const blob = await offlineFileBlob(memberId, a.id);
            if (!blob) { toast.error('That file is not on this device.'); return; }
            await shareBlob(blob, a);
        } catch (e) { toast.error(errorMessage(e, "Couldn't share the file.")); }
    };
    return (
        <section className="flex flex-col gap-2" aria-label="Ticket files on this device" data-testid="travel-offline-files">
            <h3 className="px-1 text-xs font-medium text-rp-muted">Ticket files on this device</h3>
            {kept === null ? <p role="status" className="text-xs text-rp-muted">Looking for kept files</p>
                : !kept.length ? <p className="text-xs text-rp-muted">No ticket files were kept with the offline copy.</p>
                : (
                    <ul className="flex flex-col rounded-rp-inset bg-rp-inset/60 px-3 py-1">
                        {kept.map(a => {
                            const Icon = a.mediaType.startsWith('image/') ? ImageSquare : FileText;
                            return (
                                <li key={a.id} className="flex min-h-11 items-center gap-1">
                                    <Icon size={18} className="mr-1 shrink-0 text-rp-muted" aria-hidden />
                                    <span className="flex min-w-0 flex-1 flex-col">
                                        <span className="truncate text-sm text-rp-ink">{a.label || a.name}</span>
                                        <span className="rp-tabular text-xs text-rp-muted">{a.typeLabel} · {formatBytes(a.bytes)}</span>
                                    </span>
                                    <button type="button" onClick={() => void share(a)} aria-label={`Share ${a.name}`} className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"><Export size={18} aria-hidden /></button>
                                    <button type="button" onClick={() => void open(a)} aria-label={`Open ${a.name}`} className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"><Eye size={18} aria-hidden /></button>
                                </li>
                            );
                        })}
                    </ul>
                )}
            {viewing ? (
                <Suspense fallback={null}>
                    <TicketViewerSheet open attachment={viewing.attachment} blob={viewing.blob} onClose={() => setViewing(null)} />
                </Suspense>
            ) : null}
        </section>
    );
};

export default TravelTicketFiles;
