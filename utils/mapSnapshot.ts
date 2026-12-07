/**
 * On-demand MapLibre + deck.gl PNG snapshot composer (STORY-03).
 * Never requires preserveDrawingBuffer globally; captures during an explicit repaint
 * callback and fails cleanly if third-party tiles taint any underlying WebGL canvas.
 */

export type SnapshotAspect = 'current' | '16:9' | '4:3' | '1:1';

export interface SnapshotCaptureOptions {
    title?: string;
    subtitle?: string;
    aspect?: SnapshotAspect;
    includeLegend?: boolean;
    attribution: string;
    isDark: boolean;
}

export type SnapshotCaptureResult =
    | { ok: true; dataUrl: string; width: number; height: number }
    | { ok: false; reason: 'tainted' | 'unavailable'; message: string };

const targetAspectRatio = (aspect: SnapshotAspect | undefined, srcW: number, srcH: number): number => {
    if (aspect === '16:9') return 16 / 9;
    if (aspect === '4:3') return 4 / 3;
    if (aspect === '1:1') return 1;
    return srcH > 0 ? srcW / srcH : 16 / 9;
};

export const compositeCanvasesToPng = (
    canvases: HTMLCanvasElement[],
    opts: SnapshotCaptureOptions,
): SnapshotCaptureResult => {
    const primary = canvases[0];
    if (!primary || !primary.width || !primary.height) {
        return { ok: false, reason: 'unavailable', message: 'Map canvas is not ready yet.' };
    }

    const srcW = primary.width;
    const srcH = primary.height;
    const wantedRatio = targetAspectRatio(opts.aspect, srcW, srcH);
    const srcRatio = srcW / srcH;

    let cropW = srcW;
    let cropH = srcH;
    let cropX = 0;
    let cropY = 0;

    if (Math.abs(wantedRatio - srcRatio) > 0.01) {
        if (wantedRatio > srcRatio) {
            cropH = Math.max(1, Math.round(srcW / wantedRatio));
            cropY = Math.round((srcH - cropH) / 2);
        } else {
            cropW = Math.max(1, Math.round(srcH * wantedRatio));
            cropX = Math.round((srcW - cropW) / 2);
        }
    }

    const out = document.createElement('canvas');
    out.width = cropW;
    out.height = cropH;
    const ctx = out.getContext('2d');
    if (!ctx) {
        return { ok: false, reason: 'unavailable', message: '2D compositing canvas unavailable in this browser.' };
    }

    try {
        for (const c of canvases) {
            if (!c || !c.width || !c.height) continue;
            ctx.drawImage(c, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
        }

        const scale = Math.max(1, cropW / 960);
        const pad = Math.round(18 * scale);

        if (opts.title?.trim()) {
            const boxH = Math.round((opts.subtitle ? 64 : 44) * scale);
            ctx.fillStyle = opts.isDark ? 'rgba(20, 22, 27, 0.82)' : 'rgba(255, 255, 255, 0.88)';
            ctx.fillRect(0, 0, cropW, boxH);
            ctx.fillStyle = opts.isDark ? '#F4F5F6' : '#181A1F';
            ctx.font = `600 ${Math.round(18 * scale)}px sans-serif`;
            ctx.fillText(opts.title.trim(), pad, Math.round(26 * scale));
            if (opts.subtitle?.trim()) {
                ctx.fillStyle = opts.isDark ? '#A5AAB4' : '#585F6B';
                ctx.font = `400 ${Math.round(12 * scale)}px sans-serif`;
                ctx.fillText(opts.subtitle.trim(), pad, Math.round(48 * scale));
            }
        }

        if (opts.includeLegend !== false && opts.attribution.trim()) {
            const barH = Math.round(28 * scale);
            ctx.fillStyle = opts.isDark ? 'rgba(20, 22, 27, 0.78)' : 'rgba(255, 255, 255, 0.86)';
            ctx.fillRect(0, cropH - barH, cropW, barH);
            ctx.fillStyle = opts.isDark ? '#D0D4DC' : '#404550';
            ctx.font = `500 ${Math.round(11 * scale)}px sans-serif`;
            ctx.fillText(opts.attribution.trim(), pad, cropH - Math.round(10 * scale));
        }

        const dataUrl = out.toDataURL('image/png');
        return { ok: true, dataUrl, width: cropW, height: cropH };
    } catch {
        return {
            ok: false,
            reason: 'tainted',
            message: 'Browser security blocked PNG capture because the current basemap uses cross-origin tiles. Switch to Streets or Dark and try again.',
        };
    }
};
