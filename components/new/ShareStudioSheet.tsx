import React, { useMemo, useState } from 'react';
import { DownloadSimple, Export } from '../ui/hugeicons';
import { RpSheet, RpToggle } from './ui';
import { SegmentedControl } from './controls';
import {
    buildReportShareSvg,
    getShareDimensions,
    renderSvgToPngBlob,
    type ShareCardKind,
    type ShareCardLayout,
    type ShareCardOverviewData,
    type ShareCardTripData,
} from '../../utils/reportShareCanvas';
import type { AircraftReportData } from '../../utils/aircraftReportModel';
import type { AviationPassportReportData } from '../../utils/aviationPassportModel';
import type { DelayReportData } from '../../utils/delayReportModel';
import { errorMessage, toast } from '../../services/toast';
import { cn } from '../../utils/cn';

export interface ShareStudioSheetProps {
    open: boolean;
    onClose: () => void;
    kind: ShareCardKind;
    title: string;
    periodLabel?: string;
    travelerName?: string;
    passport?: AviationPassportReportData;
    delay?: DelayReportData;
    aircraft?: AircraftReportData;
    overview?: ShareCardOverviewData;
    trip?: ShareCardTripData;
}

const LAYOUT_OPTIONS: Array<{ value: ShareCardLayout; label: string }> = [
    { value: 'story', label: 'Story 9:16' },
    { value: 'feed', label: 'Feed 4:5' },
    { value: 'desktop', label: 'Landscape' },
];

const ASPECT_CLASS: Record<ShareCardLayout, string> = {
    story: 'aspect-[9/16] max-h-[380px]',
    feed: 'aspect-[4/5] max-h-[380px]',
    desktop: 'aspect-[3/2] max-w-full',
};

const safeFilename = (raw: string) =>
    raw.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'wandergrid-card';

/**
 * Offline Share Studio sheet built on `RpSheet` (inherits interactive drag-to-dismiss).
 * Renders crisp, privacy-redacted SVG previews via safe data URLs and exports high-res PNGs
 * locally through an offscreen canvas with Web Share API support.
 */
export const ShareStudioSheet: React.FC<ShareStudioSheetProps> = ({
    open,
    onClose,
    kind,
    title,
    periodLabel = 'All Time',
    travelerName,
    passport,
    delay,
    aircraft,
    overview,
    trip,
}) => {
    const [layout, setLayout] = useState<ShareCardLayout>('story');
    const [includeName, setIncludeName] = useState(false);
    const [busy, setBusy] = useState(false);

    const svg = useMemo(() => buildReportShareSvg({
        kind,
        layout,
        periodLabel,
        includeTravelerLabel: includeName && Boolean(travelerName?.trim()),
        travelerLabel: travelerName,
        passport,
        delay,
        aircraft,
        overview,
        trip,
    }), [kind, layout, periodLabel, includeName, travelerName, passport, delay, aircraft, overview, trip]);

    const previewUrl = useMemo(
        () => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
        [svg]
    );

    const triggerDownload = (blob: Blob, filename: string) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const exportPng = async (preferShare: boolean) => {
        if (busy) return;
        setBusy(true);
        try {
            const { width, height } = getShareDimensions(layout);
            const blob = await renderSvgToPngBlob(svg, width, height);
            const filename = `wandergrid-${safeFilename(trip?.name || kind)}-${layout}.png`;
            if (preferShare && typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
                const file = new File([blob], filename, { type: 'image/png' });
                const canShareFiles = typeof navigator.canShare === 'function' ? navigator.canShare({ files: [file] }) : false;
                if (canShareFiles) {
                    await navigator.share({ files: [file], title });
                    return;
                }
            }
            triggerDownload(blob, filename);
            toast.success('PNG share card saved.');
        } catch (err) {
            if ((err as { name?: string })?.name === 'AbortError') return;
            toast.error(errorMessage(err, 'Could not export share card.'));
        } finally {
            setBusy(false);
        }
    };

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title={title}
            subtitle="Ready to save or share offline"
            modal
            width={460}
            footer={
                <>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => void exportPng(false)}
                        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-inset px-4 text-sm font-medium text-rp-ink outline-none transition-colors hover:bg-rp-line disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <DownloadSimple size={16} aria-hidden />
                        Download PNG
                    </button>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={() => void exportPng(true)}
                        className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-5 text-sm font-medium text-rp-on-ink outline-none transition-transform duration-100 active:scale-[0.98] disabled:opacity-50 focus-visible:ring-2 focus-visible:ring-rp-muted"
                    >
                        <Export size={16} aria-hidden />
                        {busy ? 'Exporting…' : 'Share'}
                    </button>
                </>
            }
        >
            <div className="flex flex-col gap-4 pb-2">
                <SegmentedControl<ShareCardLayout>
                    label="Card format"
                    value={layout}
                    onChange={setLayout}
                    options={LAYOUT_OPTIONS}
                    stretch
                />

                <div className="flex items-center justify-center rounded-rp-card bg-rp-inset/60 p-4">
                    <img
                        src={previewUrl}
                        alt={`${title} preview`}
                        className={cn('w-auto rounded-rp-inset rp-shadow-float object-contain', ASPECT_CLASS[layout])}
                    />
                </div>

                <div className="rounded-rp-inset bg-rp-inset/60 px-4 py-2">
                    <RpToggle
                        label="Include my name"
                        hint="Booking codes, seat numbers, and private notes are never included."
                        checked={includeName}
                        disabled={!travelerName?.trim()}
                        onChange={setIncludeName}
                    />
                </div>
            </div>
        </RpSheet>
    );
};
