import React, { useMemo, useRef, useState } from 'react';
import { useOverlayA11y } from '../../../hooks/useOverlayA11y';
import {
    buildReportShareSvg,
    getShareDimensions,
    renderSvgToPngBlob,
    type ShareCardLayout,
    type ShareCardRequest,
} from '../../../utils/reportShareCanvas';
import { DownloadSimple, Export, X } from '../../ui/hugeicons';
import { toast } from '../../../services/toast';
import { cn } from '../../../utils/cn';

/**
 * Interactive Visual Export & Privacy Redaction Preview Modal (`FUI-053`, `FUI-054`, `A27`).
 * Always omits PNR/loyalty/seat/private notes; renders crisp SVG data-URI preview safely.
 */
export const ReportShareModal: React.FC<{
    open: boolean;
    onClose: () => void;
    request: Omit<ShareCardRequest, 'layout' | 'includeTravelerLabel'> | null;
}> = ({ open, onClose, request }) => {
    const dialogRef = useRef<HTMLDivElement>(null);
    useOverlayA11y(open && Boolean(request), dialogRef, onClose);
    const [layout, setLayout] = useState<ShareCardLayout>('story');
    const [includeTraveler, setIncludeTraveler] = useState(false);
    const [busy, setBusy] = useState(false);

    const svg = useMemo(() => {
        if (!request) return '';
        return buildReportShareSvg({
            ...request,
            layout,
            includeTravelerLabel: includeTraveler,
        });
    }, [request, layout, includeTraveler]);

    if (!open || !request) return null;

    const { width, height } = getShareDimensions(layout);
    const previewUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

    const handleDownloadPng = async () => {
        setBusy(true);
        try {
            const blob = await renderSvgToPngBlob(svg, width, height);
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `wandergrid-${request.kind}-${request.periodLabel}-${layout}.png`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            toast.success('Downloaded high-resolution PNG card');
        } catch {
            // Clean SVG fallback if browser canvas PNG fails
            const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `wandergrid-${request.kind}-${request.periodLabel}-${layout}.svg`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            URL.revokeObjectURL(url);
            toast.info('Saved vector SVG fallback');
        } finally {
            setBusy(false);
        }
    };

    const handleNativeShare = async () => {
        if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
            await handleDownloadPng();
            return;
        }
        setBusy(true);
        try {
            const blob = await renderSvgToPngBlob(svg, width, height);
            const file = new File([blob], `wandergrid-${request.kind}-${request.periodLabel}.png`, { type: 'image/png' });
            await navigator.share({
                title: `WanderGrid ${request.kind} Report (${request.periodLabel})`,
                files: [file],
            });
        } catch (error) {
            if (!(error instanceof DOMException && error.name === 'AbortError')) await handleDownloadPng();
        } finally {
            setBusy(false);
        }
    };

    return (
        <div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Share Report Card"
            data-testid="report-share-modal"
            onClick={e => { if (e.target === e.currentTarget) onClose(); }}
            className="fixed inset-0 z-modal flex items-center justify-center bg-rp-ink/45 p-4 backdrop-blur-sm"
        >
            <div className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden rounded-rp-card border border-rp-line bg-rp-surface rp-shadow-float">
                <header className="flex items-center justify-between border-b border-rp-line px-5 py-3.5">
                    <div>
                        <h3 className="text-base font-bold text-rp-ink">Share Report Card</h3>
                        <p className="text-2xs text-rp-muted">Generated locally · Scope: {request.periodLabel === 'all' ? 'All Time' : request.periodLabel}</p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close share preview"
                        className="inline-flex size-9 items-center justify-center rounded-full bg-rp-inset text-rp-ink hover:bg-rp-line"
                    >
                        <X size={16} />
                    </button>
                </header>

                <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div role="tablist" aria-label="Card aspect ratio" className="inline-flex rounded-full bg-rp-inset p-1">
                            {([
                                ['story', 'Story (9:16)'],
                                ['desktop', 'Landscape (3:2)'],
                            ] as const).map(([id, label]) => (
                                <button
                                    key={id}
                                    role="tab"
                                    type="button"
                                    aria-selected={layout === id}
                                    onClick={() => setLayout(id)}
                                    className={cn(
                                        'rounded-full px-3 py-1 text-xs font-semibold',
                                        layout === id ? 'bg-rp-surface text-rp-ink rp-shadow-soft' : 'text-rp-muted'
                                    )}
                                >
                                    {label}
                                </button>
                            ))}
                        </div>

                        {request.travelerLabel ? (
                            <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-rp-ink">
                                <input
                                    type="checkbox"
                                    checked={includeTraveler}
                                    onChange={e => setIncludeTraveler(e.target.checked)}
                                />
                                Show traveler label
                            </label>
                        ) : null}
                    </div>

                    <div className="flex items-center justify-center rounded-rp-card bg-rp-inset/50 p-3">
                        <img
                            src={previewUrl}
                            alt={`Preview of ${request.kind} report card`}
                            className={cn('rounded-rp-card object-contain rp-shadow-raised', layout === 'story' ? 'max-h-80' : 'max-h-64 w-full')}
                        />
                    </div>

                    <p className="text-2xs text-rp-muted">
                        Privacy guarantee: confirmation codes, seat assignments, frequent-flyer numbers, personal diaries, and contact details are excluded automatically.
                    </p>
                </div>

                <footer className="flex items-center justify-end gap-2 border-t border-rp-line px-5 py-3">
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleDownloadPng()}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-rp-inset px-4 text-xs font-semibold text-rp-ink hover:bg-rp-line disabled:opacity-50"
                    >
                        <DownloadSimple size={14} aria-hidden /> Download PNG ({width}x{height})
                    </button>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleNativeShare()}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-rp-ink px-4 text-xs font-semibold text-rp-on-ink disabled:opacity-50"
                    >
                        <Export size={14} aria-hidden /> Share
                    </button>
                </footer>
            </div>
        </div>
    );
};
