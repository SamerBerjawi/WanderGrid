import type { AircraftReportData } from './aircraftReportModel';
import { formatDistanceUnit, type AviationPassportReportData } from './aviationPassportModel';
import type { DelayReportData } from './delayReportModel';
import { formatMinutes } from './journeysModel';

/**
 * Deterministic Offline High-Resolution Visual Share Generator (`FUI-053`, `FUI-054`, `A27`).
 * Produces self-contained SVG cards (`story` 1080x1920 or `desktop` 1200x800) with explicit
 * privacy redaction defaults (never includes PNR, loyalty numbers, seat, emails, or notes)
 * and rasterizes cleanly via an offscreen canvas into PNG without third-party APIs.
 */

export type ShareCardKind = 'passport' | 'delay' | 'aircraft';
export type ShareCardLayout = 'story' | 'desktop';

export interface ShareCardRequest {
    kind: ShareCardKind;
    layout: ShareCardLayout;
    periodLabel: string;
    includeTravelerLabel?: boolean;
    travelerLabel?: string;
    passport?: AviationPassportReportData;
    delay?: DelayReportData;
    aircraft?: AircraftReportData;
}

function escapeXml(raw: string): string {
    return String(raw || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function getShareDimensions(layout: ShareCardLayout): { width: number; height: number } {
    return layout === 'story' ? { width: 1080, height: 1920 } : { width: 1200, height: 800 };
}

export function buildReportShareSvg(req: ShareCardRequest): string {
    const { width, height } = getShareDimensions(req.layout);
    const period = escapeXml(req.periodLabel === 'all' ? 'All Time' : req.periodLabel);
    const travelerBadge = req.includeTravelerLabel && req.travelerLabel?.trim()
        ? ` · ${escapeXml(req.travelerLabel.trim())}`
        : '';

    const theme = req.kind === 'passport'
        ? { bg1: '#3A268E', bg2: '#22165C', accent: '#F5C64C', label: 'AVIATION PASSPORT', subInk: '#DDD6FE' }
        : req.kind === 'delay'
            ? { bg1: '#761816', bg2: '#420C0C', accent: '#F6C434', label: 'DELAY REPORT', subInk: '#FECACA' }
            : { bg1: '#1E3A5F', bg2: '#0F172A', accent: '#38BDF8', label: 'AIRCRAFT REPORT', subInk: '#BAE6FD' };

    let headline = '0 Flights';
    let subheadline = 'WanderGrid Flight Intelligence';
    const kpis: Array<{ label: string; value: string }> = [];

    if (req.kind === 'passport' && req.passport) {
        const p = req.passport;
        headline = `${p.headline.flightsCount.toLocaleString()} Flights`;
        subheadline = `${formatDistanceUnit(p.headline.distanceKm, p.unit)} · ${formatMinutes(p.headline.totalMinutes)} in the sky`;
        kpis.push(
            { label: 'Airports', value: String(p.headline.distinctAirports) },
            { label: 'Airlines', value: String(p.headline.distinctAirlines) },
            { label: 'Countries', value: String(p.headline.distinctCountries) },
            { label: 'Earth Laps', value: `${p.headline.earthLaps}x` },
        );
    } else if (req.kind === 'delay' && req.delay) {
        const d = req.delay;
        const hrs = Math.floor(d.summary.grossArrivalDelayMin / 60);
        const mins = d.summary.grossArrivalDelayMin % 60;
        headline = `${hrs}h ${String(mins).padStart(2, '0')}m`;
        subheadline = `Gross arrival delay across ${d.summary.verifiedArrivalCount} verified flights`;
        kpis.push(
            { label: 'Late (15m+)', value: d.summary.conventionalLatePct !== null ? `${d.summary.conventionalLatePct}%` : '—' },
            { label: 'Net Delta', value: `${d.summary.netArrivalDeltaMin >= 0 ? '+' : ''}${d.summary.netArrivalDeltaMin}m` },
            { label: 'Cancelled', value: String(d.summary.cancelledCount) },
            { label: 'Top Delayed', value: d.topCarriersByGrossDelay[0]?.name.slice(0, 12) || 'None' },
        );
    } else if (req.kind === 'aircraft' && req.aircraft) {
        const a = req.aircraft;
        headline = `${a.distinctModelsCount} Aircraft Types`;
        subheadline = `${a.models[0]?.model || 'No recorded type'} (${a.models[0]?.completedCount || 0} flights)`;
        kpis.push(
            { label: 'Flights', value: String(a.completedTotal) },
            { label: 'Tails', value: String(a.distinctAirframesCount) },
            { label: 'Median Age', value: a.ages.medianAgeYears !== null ? `${a.ages.medianAgeYears} yrs` : 'N/A' },
            { label: 'Top Class', value: a.cabins[0]?.label || 'Unknown' },
        );
    }

    const padX = req.layout === 'story' ? 88 : 76;
    const headY = req.layout === 'story' ? 240 : 140;
    const tileStartY = req.layout === 'story' ? 760 : 420;
    const cols = 2;
    const colGap = 28;
    const tileW = Math.floor((width - padX * 2 - colGap) / cols);
    const tileH = req.layout === 'story' ? 230 : 132;

    const kpiBlocks = kpis.slice(0, 4).map((k, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = padX + col * (tileW + colGap);
        const y = tileStartY + row * (tileH + colGap);
        return `
      <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="28" fill="rgba(255,255,255,0.10)" stroke="rgba(255,255,255,0.16)" stroke-width="2" />
      <text x="${x + 32}" y="${y + (req.layout === 'story' ? 72 : 46)}" fill="${theme.subInk}" font-size="${req.layout === 'story' ? 28 : 20}" font-weight="600" font-family="system-ui, -apple-system, sans-serif">${escapeXml(k.label.toUpperCase())}</text>
      <text x="${x + 32}" y="${y + (req.layout === 'story' ? 162 : 98)}" fill="#FFFFFF" font-size="${req.layout === 'story' ? 68 : 44}" font-weight="700" font-family="system-ui, -apple-system, sans-serif">${escapeXml(k.value)}</text>`;
    }).join('');

    return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
        '  <defs>',
        `    <linearGradient id="wgBg" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0%" stop-color="${theme.bg1}"/><stop offset="100%" stop-color="${theme.bg2}"/></linearGradient>`,
        '  </defs>',
        `  <rect width="${width}" height="${height}" fill="url(#wgBg)" />`,
        `  <circle cx="${width - 120}" cy="180" r="260" fill="${theme.accent}" fill-opacity="0.08" />`,
        `  <text x="${padX}" y="${headY}" fill="${theme.accent}" font-size="${req.layout === 'story' ? 32 : 22}" font-weight="800" letter-spacing="4" font-family="system-ui, -apple-system, sans-serif">${theme.label} · ${period}${travelerBadge}</text>`,
        `  <text x="${padX}" y="${headY + (req.layout === 'story' ? 140 : 96)}" fill="#FFFFFF" font-size="${req.layout === 'story' ? 104 : 74}" font-weight="800" font-family="system-ui, -apple-system, sans-serif">${escapeXml(headline)}</text>`,
        `  <text x="${padX}" y="${headY + (req.layout === 'story' ? 220 : 152)}" fill="${theme.subInk}" font-size="${req.layout === 'story' ? 38 : 26}" font-weight="500" font-family="system-ui, -apple-system, sans-serif">${escapeXml(subheadline)}</text>`,
        kpiBlocks,
        `  <text x="${padX}" y="${height - 64}" fill="rgba(255,255,255,0.65)" font-size="22" font-weight="500" font-family="system-ui, -apple-system, sans-serif">Generated locally by WanderGrid · Private booking codes redacted</text>`,
        '</svg>',
    ].join('\n');
}

export async function renderSvgToPngBlob(svg: string, width: number, height: number): Promise<Blob> {
    if (typeof document === 'undefined') {
        throw new Error('Canvas rasterization requires a browser environment');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
        throw new Error('Unable to acquire 2D canvas context');
    }

    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = () => reject(new Error('Failed to decode share SVG into image'));
        i.src = svgUrl;
    });

    ctx.drawImage(img, 0, 0, width, height);
    return await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(blob => {
            if (blob) resolve(blob);
            else reject(new Error('Canvas failed to export PNG blob'));
        }, 'image/png');
    });
}
