import React, { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOverlayA11y } from '../../hooks/useOverlayA11y';
import { canShareBlob, formatBytes, shareBlob, type Attachment } from '../../services/attachments';
import { downloadBlob } from '../../utils/downloadBlob';
import { toast } from '../../services/toast';
import { ArrowLeft, ArrowRight, DownloadSimple, Export, Minus, Plus, X } from '../ui/hugeicons';
import { cn } from '../../utils/cn';
import './new.css';

export interface TicketViewerSheetProps {
    open: boolean;
    attachment: Attachment | null;
    blob: Blob | null;
    onClose: () => void;
}

const PDF_TYPES = new Set(['application/pdf']);
const IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/gif']);

const PdfViewer: React.FC<{ blob: Blob; zoom: number }> = ({ blob, zoom }) => {
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const [doc, setDoc] = useState<any>(null);
    const [page, setPage] = useState(1);
    const [numPages, setNumPages] = useState(0);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        let active = true;
        let loaded: any = null;
        setLoading(true);
        setError(null);
        setPage(1);
        setNumPages(0);

        (async () => {
            try {
                const pdfjs = await import('pdfjs-dist');
                const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
                pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
                const data = new Uint8Array(await blob.arrayBuffer());
                loaded = await pdfjs.getDocument({ data }).promise;
                if (!active) {
                    void loaded.destroy();
                    return;
                }
                setDoc(loaded);
                setNumPages(loaded.numPages);
            } catch {
                if (active) setError("Couldn't render this PDF inside the app. Use Save or Share to open it.");
            } finally {
                if (active) setLoading(false);
            }
        })();

        return () => {
            active = false;
            if (loaded) void loaded.destroy();
        };
    }, [blob]);

    useEffect(() => {
        if (!doc || !canvasRef.current) return;
        let cancelled = false;
        let renderTask: any = null;

        (async () => {
            try {
                const pdfPage = await doc.getPage(page);
                if (cancelled || !canvasRef.current) return;
                const baseViewport = pdfPage.getViewport({ scale: 1 });
                const containerWidth = canvasRef.current.parentElement?.clientWidth || window.innerWidth - 32;
                const fitScale = Math.max(0.5, Math.min(2.5, (containerWidth - 16) / baseViewport.width));
                const dpr = Math.min(window.devicePixelRatio || 1, 2);
                const viewport = pdfPage.getViewport({ scale: fitScale * zoom });
                const canvas = canvasRef.current;
                canvas.width = Math.floor(viewport.width * dpr);
                canvas.height = Math.floor(viewport.height * dpr);
                canvas.style.width = `${Math.floor(viewport.width)}px`;
                canvas.style.height = `${Math.floor(viewport.height)}px`;
                const ctx = canvas.getContext('2d');
                if (!ctx) return;
                ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
                renderTask = pdfPage.render({ canvasContext: ctx, viewport });
                await renderTask.promise;
            } catch (err: any) {
                if (err?.name !== 'RenderingCancelledException' && !cancelled) {
                    setError("Couldn't draw this page.");
                }
            }
        })();

        return () => {
            cancelled = true;
            if (renderTask?.cancel) renderTask.cancel();
        };
    }, [doc, page, zoom]);

    if (loading) {
        return <p role="status" className="p-8 text-center text-sm text-rp-muted">Loading PDF…</p>;
    }
    if (error) {
        return <p role="alert" className="p-8 text-center text-sm text-rp-rust">{error}</p>;
    }

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="custom-scrollbar flex min-h-0 flex-1 items-start justify-center overflow-auto px-2 py-4">
                <canvas ref={canvasRef} className="rounded-xl bg-white rp-shadow-rest" />
            </div>
            {numPages > 1 ? (
                <div className="flex shrink-0 items-center justify-center gap-3 py-2">
                    <button
                        type="button"
                        disabled={page <= 1}
                        onClick={() => setPage(p => Math.max(1, p - 1))}
                        aria-label="Previous page"
                        className="inline-flex size-11 items-center justify-center rounded-full bg-rp-inset text-rp-ink disabled:opacity-40"
                    >
                        <ArrowLeft size={18} aria-hidden />
                    </button>
                    <span className="rp-tabular text-sm font-medium text-rp-ink">
                        Page {page} of {numPages}
                    </span>
                    <button
                        type="button"
                        disabled={page >= numPages}
                        onClick={() => setPage(p => Math.min(numPages, p + 1))}
                        aria-label="Next page"
                        className="inline-flex size-11 items-center justify-center rounded-full bg-rp-inset text-rp-ink disabled:opacity-40"
                    >
                        <ArrowRight size={18} aria-hidden />
                    </button>
                </div>
            ) : null}
        </div>
    );
};

const ImageViewer: React.FC<{ blob: Blob; alt: string; zoom: number }> = ({ blob, alt, zoom }) => {
    const [url, setUrl] = useState<string | null>(null);
    useEffect(() => {
        const next = URL.createObjectURL(blob);
        setUrl(next);
        return () => URL.revokeObjectURL(next);
    }, [blob]);

    if (!url) return null;
    return (
        <div className="custom-scrollbar flex min-h-0 flex-1 items-center justify-center overflow-auto p-3">
            <img
                src={url}
                alt={alt}
                className="max-h-full rounded-xl object-contain transition-transform duration-150 rp-shadow-rest"
                style={{ transform: zoom === 1 ? undefined : `scale(${zoom})`, transformOrigin: 'center center' }}
            />
        </div>
    );
};

/**
 * In-app viewer for PDFs and ticket images (works completely offline in iOS/iPadOS standalone PWAs,
 * where `window.open(blobUrl)` often shows a blank screen). Also provides native Share (`navigator.share({ files })`).
 */
export const TicketViewerSheet: React.FC<TicketViewerSheetProps> = ({ open, attachment, blob, onClose }) => {
    const panelRef = useRef<HTMLDivElement>(null);
    const [zoom, setZoom] = useState(1);
    const [sharing, setSharing] = useState(false);

    useOverlayA11y(open && Boolean(attachment && blob), panelRef, onClose);

    useEffect(() => {
        if (open) setZoom(1);
    }, [open, attachment?.id]);

    if (!open || !attachment || !blob) return null;

    const isPdf = PDF_TYPES.has(attachment.mediaType);
    const isImage = IMAGE_TYPES.has(attachment.mediaType);
    const shareable = canShareBlob(blob, attachment);

    const handleShare = async () => {
        if (sharing) return;
        setSharing(true);
        try {
            const res = await shareBlob(blob, attachment);
            if (res === 'downloaded') toast.info('Saved to downloads.');
        } finally {
            setSharing(false);
        }
    };

    const handleDownload = () => {
        downloadBlob(blob.type ? blob : new Blob([blob], { type: attachment.mediaType }), attachment.name);
    };

    return createPortal(
        <div className="rp-root fixed inset-0 z-modal flex flex-col bg-rp-canvas/95 backdrop-blur-xl font-rp text-rp-ink" role="dialog" aria-modal="true" aria-label={attachment.label || attachment.name}>
            <div ref={panelRef} tabIndex={-1} className="flex h-full min-h-0 flex-col outline-none">
                <header className="flex shrink-0 items-center justify-between gap-3 border-b border-rp-line bg-rp-surface/90 pt-[calc(10px+env(safe-area-inset-top,0px))] pb-2.5 pl-[calc(12px+env(safe-area-inset-left,0px))] pr-[calc(12px+env(safe-area-inset-right,0px))]">
                    <div className="min-w-0">
                        <h2 className="truncate text-base font-semibold text-rp-ink">{attachment.label || attachment.name}</h2>
                        <p className="rp-tabular truncate text-xs text-rp-muted">{attachment.typeLabel} · {formatBytes(attachment.bytes)}</p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close viewer"
                        className="inline-flex size-11 shrink-0 items-center justify-center rounded-full bg-rp-inset text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <X size={20} aria-hidden />
                    </button>
                </header>

                {isPdf ? (
                    <PdfViewer blob={blob} zoom={zoom} />
                ) : isImage ? (
                    <ImageViewer blob={blob} alt={attachment.label || attachment.name} zoom={zoom} />
                ) : (
                    <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
                        <p className="text-sm text-rp-muted">Preview isn't available for this file type. Use Share or Save to open it.</p>
                    </div>
                )}

                <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-rp-line bg-rp-surface/90 pt-2.5 pb-[calc(12px+env(safe-area-inset-bottom,0px))] pl-[calc(12px+env(safe-area-inset-left,0px))] pr-[calc(12px+env(safe-area-inset-right,0px))]">
                    <div className="flex items-center gap-1.5">
                        {(isPdf || isImage) ? (
                            <>
                                <button
                                    type="button"
                                    disabled={zoom <= 0.75}
                                    onClick={() => setZoom(z => Math.max(0.75, Math.round((z - 0.25) * 100) / 100))}
                                    aria-label="Zoom out"
                                    className="inline-flex size-11 items-center justify-center rounded-full bg-rp-inset text-rp-ink disabled:opacity-40"
                                >
                                    <Minus size={18} aria-hidden />
                                </button>
                                <span className="rp-tabular w-12 text-center text-xs font-medium text-rp-muted">{Math.round(zoom * 100)}%</span>
                                <button
                                    type="button"
                                    disabled={zoom >= 2.5}
                                    onClick={() => setZoom(z => Math.min(2.5, Math.round((z + 0.25) * 100) / 100))}
                                    aria-label="Zoom in"
                                    className="inline-flex size-11 items-center justify-center rounded-full bg-rp-inset text-rp-ink disabled:opacity-40"
                                >
                                    <Plus size={18} aria-hidden />
                                </button>
                            </>
                        ) : null}
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={handleDownload}
                            className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-inset px-4 text-sm font-medium text-rp-ink hover:bg-rp-line"
                        >
                            <DownloadSimple size={16} aria-hidden /> Save
                        </button>
                        <button
                            type="button"
                            disabled={sharing}
                            onClick={() => void handleShare()}
                            className={cn(
                                'inline-flex min-h-11 items-center gap-2 rounded-full px-4 text-sm font-medium',
                                shareable ? 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90' : 'bg-rp-inset text-rp-ink hover:bg-rp-line',
                            )}
                        >
                            <Export size={16} aria-hidden /> {attachment.mediaType === 'application/vnd.apple.pkpass' ? 'Open Wallet' : 'Share'}
                        </button>
                    </div>
                </footer>
            </div>
        </div>,
        document.body,
    );
};

export default TicketViewerSheet;
