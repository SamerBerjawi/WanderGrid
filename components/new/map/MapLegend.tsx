import React, { useMemo, useState } from 'react';
import { Info, X } from '../../ui/hugeicons';
import type { MapAppearanceSettings } from '../../../types/mapAppearance';
import type { MapWorkspaceMode } from '../../../utils/mapModes';
import { type RGB } from './mapPalette';
import { STATIC_STATUS_ON_DARK, STATIC_STATUS_ON_LIGHT } from './mapGeoColor';
import { scratchToggles } from './mapScratch';
import type { RainRadarStatus } from './RpMapCanvas';

/**
 * Contextual map legend (UX-02): derives swatches, line styles, Atlas statuses, and overlay
 * attributions from the exact rendering configuration so it can never contradict the map.
 */

export interface LegendSwatch {
    label: string;
    color: string;
    dashed?: boolean;
    hint?: string;
}

export interface LegendModel {
    title: string;
    routeItems: LegendSwatch[];
    atlasItems: LegendSwatch[];
    provenanceNotes: string[];
    overlays: string[];
}

const rgbCss = (rgb: RGB) => `rgb(${rgb[0]} ${rgb[1]} ${rgb[2]})`;

export const buildLegendModel = (
    mode: MapWorkspaceMode,
    appearance: MapAppearanceSettings,
    lightBasemap: boolean,
    radarStatus?: RainRadarStatus | null,
): LegendModel => {
    const routeItems: LegendSwatch[] = [];
    const atlasItems: LegendSwatch[] = [];
    const provenanceNotes: string[] = [];
    const overlays: string[] = [];

    const airportsOnly = Boolean(appearance.airportsOnly);
    const scratchRoutesOn = mode === 'scratch' && (appearance.scratchRoutes?.length ?? 0) > 0;
    const routesVisible = !airportsOnly && (mode !== 'scratch' || scratchRoutesOn);

    if (routesVisible) {
        if (appearance.routeColorMode === 'static') {
            const palette = lightBasemap ? STATIC_STATUS_ON_LIGHT : STATIC_STATUS_ON_DARK;
            routeItems.push(
                { label: 'Past', color: rgbCss(palette.past) },
                { label: 'Upcoming', color: rgbCss(palette.upcoming) },
                { label: 'Planning', color: rgbCss(palette.planning) },
            );
        } else if (appearance.routeColorMode === 'frequency') {
            routeItems.push(
                { label: 'Occasional corridor', color: 'rgb(217 167 48)' },
                { label: 'Frequent corridor', color: 'rgb(184 62 40)' },
            );
        } else {
            routeItems.push({ label: 'Origin → destination gradient', color: 'rgb(44 93 79)', hint: 'Blends regional colors' });
        }

        if (mode !== 'flights') {
            routeItems.push({ label: 'Sea / ferry', color: 'rgb(44 93 79)', dashed: true });
        }

        if (appearance.routeWidthMode === 'frequency') {
            provenanceNotes.push('Line thickness scales with leg frequency.');
        }
        provenanceNotes.push(
            appearance.preferRecordedTracks === false
                ? 'Calculated / great-circle mode active (recorded tracks hidden).'
                : 'Solid: recorded or routed · Faded: great-circle estimate · Partial tracks stay unpadded.'
        );
    }

    if (mode === 'scratch' && !airportsOnly) {
        const toggles = scratchToggles(appearance);
        if (toggles.showLived) atlasItems.push({ label: 'Lived in', color: 'rgb(44 93 79)' });
        if (toggles.showVisited) atlasItems.push({ label: 'Visited', color: 'rgb(184 62 40)' });
        if (toggles.showLayover) atlasItems.push({ label: 'Airport layover only', color: 'rgb(217 167 48)' });
        if (toggles.showWishlist) atlasItems.push({ label: 'Wishlist', color: 'rgb(184 62 40 / 0.45)' });
    }

    if (appearance.timeOfDay && !airportsOnly) overlays.push('Solar day/night terminator');
    if (appearance.terrainHillshade) overlays.push('Relief shading (AWS / Mapzen Terrarium)');
    if (appearance.transitOverlay && !airportsOnly) overlays.push('Railways (Natural Earth)');
    if (appearance.openAipOverlay && !airportsOnly) overlays.push('Aviation charts (OpenAIP)');
    if (appearance.showActivitiesOverlay && !airportsOnly) overlays.push('Personal Moves / Activities');
    if (appearance.rainRadar && !airportsOnly) {
        if (radarStatus?.unavailable) overlays.push('Rain radar unavailable (RainViewer)');
        else if (radarStatus?.formattedTime) {
            overlays.push(`Rain radar ${radarStatus.formattedTime}${radarStatus.stale ? ' (stale)' : ''} · RainViewer`);
        } else {
            overlays.push('Rain radar (RainViewer)');
        }
    }

    return {
        title: mode === 'flights' ? 'Aviation legend' : mode === 'land_sea' ? 'Land & Sea legend' : mode === 'scratch' ? 'Travel Atlas legend' : 'Map legend',
        routeItems,
        atlasItems,
        provenanceNotes,
        overlays,
    };
};

export interface MapLegendProps {
    mode: MapWorkspaceMode;
    appearance: MapAppearanceSettings;
    lightBasemap: boolean;
    radarStatus?: RainRadarStatus | null;
    mobile?: boolean;
}

export const MapLegend: React.FC<MapLegendProps> = ({ mode, appearance, lightBasemap, radarStatus, mobile }) => {
    const [open, setOpen] = useState(false);
    const legend = useMemo(
        () => buildLegendModel(mode, appearance, lightBasemap, radarStatus),
        [mode, appearance, lightBasemap, radarStatus]
    );

    const hasContent = legend.routeItems.length > 0 || legend.atlasItems.length > 0 || legend.overlays.length > 0;
    if (!hasContent) return null;

    if (!open) {
        return (
            <button
                type="button"
                aria-expanded={false}
                onClick={() => setOpen(true)}
                className="pointer-events-auto inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-surface/95 px-3.5 text-xs font-medium text-rp-ink rp-shadow-soft outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
            >
                <Info size={15} className="text-rp-muted" aria-hidden />
                <span>Legend</span>
            </button>
        );
    }

    return (
        <aside
            aria-label={legend.title}
            className="pointer-events-auto w-64 max-w-[calc(100vw-2rem)] rounded-rp-card bg-rp-surface/95 p-3.5 text-xs text-rp-ink rp-shadow-float"
        >
            <div className="flex items-center justify-between gap-2 pb-2 border-b border-rp-line">
                <span className="font-semibold text-rp-ink">{legend.title}</span>
                <button
                    type="button"
                    aria-label="Close legend"
                    onClick={() => setOpen(false)}
                    className="inline-flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted"
                >
                    <X size={14} aria-hidden />
                </button>
            </div>

            <div className="mt-2.5 flex flex-col gap-2.5">
                {legend.routeItems.length > 0 ? (
                    <ul className="flex flex-col gap-1.5">
                        {legend.routeItems.map(item => (
                            <li key={item.label} className="flex items-center gap-2">
                                {item.dashed ? (
                                    <span className="inline-block w-5 border-t-2 border-dashed" style={{ borderColor: item.color }} aria-hidden />
                                ) : (
                                    <span className="inline-block h-1 w-5 rounded-full" style={{ backgroundColor: item.color }} aria-hidden />
                                )}
                                <span className="min-w-0 flex-1 text-rp-ink">{item.label}</span>
                            </li>
                        ))}
                    </ul>
                ) : null}

                {legend.atlasItems.length > 0 ? (
                    <ul className="flex flex-col gap-1.5">
                        {legend.atlasItems.map(item => (
                            <li key={item.label} className="flex items-center gap-2">
                                <span className="inline-block size-3 rounded-sm" style={{ backgroundColor: item.color }} aria-hidden />
                                <span className="text-rp-ink">{item.label}</span>
                            </li>
                        ))}
                    </ul>
                ) : null}

                {!mobile && legend.provenanceNotes.map(note => (
                    <p key={note} className="text-2xs text-rp-muted leading-snug">{note}</p>
                ))}

                {legend.overlays.length > 0 ? (
                    <div className="border-t border-rp-line pt-2 text-2xs text-rp-muted">
                        <p className="font-medium text-rp-ink">Active overlays</p>
                        {legend.overlays.map(o => <p key={o}>{o}</p>)}
                    </div>
                ) : null}
            </div>
        </aside>
    );
};
