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

export type ShareCardKind = 'passport' | 'delay' | 'aircraft' | 'overview' | 'trip';
export type ShareCardLayout = 'story' | 'feed' | 'desktop';

export interface ShareCardOverviewData {
    countries: number;
    cities: number;
    worldShare: number;
    km: number;
    flights: number;
    nights: number;
    trips: number;
}

export interface ShareCardTripData {
    name: string;
    location?: string;
    startDate?: string;
    endDate?: string;
    stopsCount: number;
    flightsCount: number;
    daysCount: number;
    statusLabel: string;
}

export interface ShareCardRequest {
    kind: ShareCardKind;
    layout: ShareCardLayout;
    periodLabel: string;
    includeTravelerLabel?: boolean;
    travelerLabel?: string;
    passport?: AviationPassportReportData;
    delay?: DelayReportData;
    aircraft?: AircraftReportData;
    overview?: ShareCardOverviewData;
    trip?: ShareCardTripData;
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
    if (layout === 'story') return { width: 1080, height: 1920 };
    if (layout === 'feed') return { width: 1080, height: 1350 };
    return { width: 1200, height: 800 };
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
            : req.kind === 'overview'
                ? { bg1: '#3A268E', bg2: '#180B48', accent: '#F5C64C', label: 'TRAVEL PASSPORT', subInk: '#DDD6FE' }
                : req.kind === 'trip'
                    ? { bg1: '#2B354B', bg2: '#131D2E', accent: '#E07648', label: 'JOURNEY POSTER', subInk: '#CBD5E1' }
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
    } else if (req.kind === 'overview' && req.overview) {
        const o = req.overview;
        const laps = Math.round((o.km / 40075) * 10) / 10;
        headline = `${o.countries} Countries`;
        subheadline = laps >= 0.1
            ? `${Math.round(o.km).toLocaleString()} km flown · ${laps}× around the Earth`
            : `${o.cities} cities · ${o.worldShare}% of the world`;
        kpis.push(
            { label: 'Cities', value: String(o.cities) },
            { label: 'Flights', value: String(o.flights) },
            { label: 'Nights', value: String(o.nights) },
            { label: 'Trips', value: String(o.trips) },
        );
    } else if (req.kind === 'trip' && req.trip) {
        const t = req.trip;
        const dates = t.startDate
            ? (t.endDate && t.endDate !== t.startDate ? `${t.startDate} – ${t.endDate}` : t.startDate)
            : 'Dates TBD';
        headline = t.name;
        subheadline = [t.location, dates].filter(Boolean).join(' · ');
        kpis.push(
            { label: 'Days', value: String(t.daysCount) },
            { label: 'Stops', value: String(t.stopsCount) },
            { label: 'Flights', value: String(t.flightsCount) },
            { label: 'Status', value: t.statusLabel.slice(0, 12) },
        );
    }

    const isVertical = req.layout !== 'desktop';
    const padX = req.layout === 'story' ? 88 : req.layout === 'feed' ? 80 : 76;
    const headY = req.layout === 'story' ? 240 : req.layout === 'feed' ? 190 : 140;
    const tileStartY = req.layout === 'story' ? 760 : req.layout === 'feed' ? 600 : 420;
    const cols = 2;
    const colGap = 28;
    const tileW = Math.floor((width - padX * 2 - colGap) / cols);
    const tileH = req.layout === 'story' ? 230 : req.layout === 'feed' ? 190 : 132;

    const kpiBlocks = kpis.slice(0, 4).map((k, idx) => {
        const col = idx % cols;
        const row = Math.floor(idx / cols);
        const x = padX + col * (tileW + colGap);
        const y = tileStartY + row * (tileH + colGap);
        return `
      <rect x="${x}" y="${y}" width="${tileW}" height="${tileH}" rx="28" fill="rgba(255,255,255,0.10)" stroke="rgba(255,255,255,0.16)" stroke-width="2" />
      <text x="${x + 32}" y="${y + (isVertical ? 64 : 46)}" fill="${theme.subInk}" font-size="${isVertical ? 26 : 20}" font-weight="600" font-family="system-ui, -apple-system, sans-serif">${escapeXml(k.label.toUpperCase())}</text>
      <text x="${x + 32}" y="${y + (isVertical ? 148 : 98)}" fill="#FFFFFF" font-size="${isVertical ? 60 : 44}" font-weight="700" font-family="system-ui, -apple-system, sans-serif">${escapeXml(k.value)}</text>`;
    }).join('');

    return [
        `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`,
        '  <defs>',
        `    <linearGradient id="wgBg" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0%" stop-color="${theme.bg1}"/><stop offset="100%" stop-color="${theme.bg2}"/></linearGradient>`,
        '  </defs>',
        `  <rect width="${width}" height="${height}" fill="url(#wgBg)" />`,
        `  <circle cx="${width - 120}" cy="180" r="260" fill="${theme.accent}" fill-opacity="0.10" />`,
        `  <text x="${padX}" y="${headY}" fill="${theme.accent}" font-size="${isVertical ? 30 : 22}" font-weight="800" letter-spacing="4" font-family="system-ui, -apple-system, sans-serif">${theme.label} · ${period}${travelerBadge}</text>`,
        `  <text x="${padX}" y="${headY + (isVertical ? 132 : 96)}" fill="#FFFFFF" font-size="${isVertical ? 90 : 74}" font-weight="800" font-family="system-ui, -apple-system, sans-serif">${escapeXml(headline)}</text>`,
        `  <text x="${padX}" y="${headY + (isVertical ? 210 : 152)}" fill="${theme.subInk}" font-size="${isVertical ? 34 : 26}" font-weight="500" font-family="system-ui, -apple-system, sans-serif">${escapeXml(subheadline)}</text>`,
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
