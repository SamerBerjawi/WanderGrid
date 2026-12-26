import React, { useRef, useState } from 'react';
import UndoButton from '../../kokonutui/undo-button';
import { SegmentedControl } from '../controls';
import {
    DEFAULT_MAP_APPEARANCE, ALL_AIRPORT_CATEGORIES,
    type AirportCategory, type MapAppearanceSettings,
} from '../../../types/mapAppearance';
import {
    Airplane, AirplaneTilt, Airport, ArrowCounterClockwise, Boat, BookmarkSimple, Buildings, Car, ChartBar, Check, CheckCircle,
    CloudRain, Copy, Cpu, Database, EditRoad, Eye, Globe, HardDrives, Heart, Hiking, House, Lightning, Maping, MapPin, MapTrifold, Moon, Mountains, Palette, Path,
    PencilSimple, Plus, RoadHorizon, SlidersHorizontal, Sparkle, SquaresUnite, Stack, Sun, SunHorizon, Train, Trash, TrendUp,
} from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';
import { RpChip, RpRow, RpSection, RpSheet, RpSlider, RpToggle, useIsMobile } from '../ui';
import { ALL_LAND_SEA_MODES, type LandSeaSubMode, type MapWorkspaceMode } from '../../../utils/mapModes';
import { BUILT_IN_PRESETS, type MapPreset } from '../../../utils/mapPresets';
import {
    formatBytes, offlineCapabilitiesNotice, type LocalMapLibraryReport, type MapCacheSummary,
} from '../../../utils/mapResilience';
import type { MapAnnotation } from '../../../utils/mapAnnotations';

/** Segmented choice built on the shared neutral SegmentedControl. */
export function RpSegmented<T extends string>({ value, options, onChange, label }: {
    value: T;
    options: { value: T; label: string }[];
    onChange: (v: T) => void;
    label: string;
}) {
    const mobile = useIsMobile();
    return (
        <SegmentedControl<T>
            compact={!mobile}
            stretch={mobile}
            label={label}
            value={value}
            onChange={onChange}
            options={options}
        />
    );
}

const SIZES = [
    { value: 'off', label: 'Off' },
    { value: 'small', label: 'Small' },
    { value: 'medium', label: 'Medium' },
    { value: 'large', label: 'Large' },
] as const;

type BasemapTone = 'light' | 'dark';

export const BASEMAPS: { value: MapAppearanceSettings['basemap']; label: string; tone: BasemapTone; preview: string; filter?: string }[] = [
    { value: 'liberty', label: 'Streets', tone: 'light', preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Street_Map/MapServer/tile/2/1/2' },
    { value: 'bright', label: 'Bright', tone: 'light', preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/2/1/2' },
    { value: 'positron', label: 'Light grey', tone: 'light', preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/2/1/2' },
    { value: 'dark', label: 'Dark', tone: 'dark', preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/2/1/2' },
    { value: 'fiord', label: 'Dark blue', tone: 'dark', preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/2/1/2', filter: 'sepia(0.6) saturate(4) hue-rotate(180deg) brightness(0.85)' },
    { value: 'citylights', label: 'Night lights', tone: 'dark', preview: 'https://gibs-a.earthdata.nasa.gov/wmts/epsg3857/best/VIIRS_Black_Marble/default/default/GoogleMapsCompatible_Level8/2/1/2.png' },
    { value: 'satellite', label: 'Satellite', tone: 'dark', preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/2/1/2' },
    { value: 'ocean', label: 'Ocean', tone: 'dark', preview: 'https://server.arcgisonline.com/ArcGIS/rest/services/Ocean/World_Ocean_Base/MapServer/tile/2/1/2' },
];

export const basemapTone = (value: MapAppearanceSettings['basemap']): BasemapTone | null =>
    BASEMAPS.find(b => b.value === value)?.tone ?? null;

export const BasemapCard: React.FC<{ label: string; hint?: string; selected: boolean; onClick: () => void; children: React.ReactNode }> = ({ label, hint, selected, onClick, children }) => (
    <button
        type="button"
        aria-pressed={selected}
        aria-label={hint ? `${label}, ${hint}` : label}
        onClick={onClick}
        className={cn(
            'group relative block aspect-[4/3] w-full overflow-hidden rounded-[16px] bg-rp-line text-left outline-none',
            'transition-shadow duration-200 focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-inset',
            selected ? 'ring-2 ring-rp-ink ring-offset-2 ring-offset-rp-inset' : 'ring-1 ring-rp-line'
        )}
    >
        <span className="absolute inset-0 transition-transform duration-500 ease-out group-hover:scale-110 motion-reduce:group-hover:scale-100">{children}</span>
        <span className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/70 via-black/30 to-transparent px-2.5 pt-6 pb-2">
            <span className="block truncate text-xs font-semibold text-white">{label}</span>
            {hint ? <span className="block truncate text-2xs text-white/75">{hint}</span> : null}
        </span>
        {selected ? (
            <span className="absolute top-1.5 right-1.5 flex size-6 items-center justify-center rounded-full bg-rp-mustard text-rp-on-mustard rp-shadow-soft" aria-hidden>
                <Check size={14} />
            </span>
        ) : null}
    </button>
);

const AIP_GROUPS: { value: NonNullable<MapAppearanceSettings['openAipGroups']>[number]; label: string }[] = [
    { value: 'airspaces', label: 'Airspaces' },
    { value: 'airports', label: 'Airports' },
    { value: 'navaids', label: 'Navaids' },
    { value: 'reportingPoints', label: 'Reporting points' },
];

const CATEGORY_LABELS: Record<AirportCategory, string> = {
    international: 'International',
    regional: 'Regional',
    cargo: 'Cargo',
    military: 'Military',
    local: 'Local',
};

const LAND_SEA_LABELS: { value: LandSeaSubMode; label: string; icon: any }[] = [
    { value: 'road', label: 'Road', icon: Car },
    { value: 'rail', label: 'Rail', icon: Train },
    { value: 'sea', label: 'Sea', icon: Boat },
];

const pct = (v: number) => `${Math.round(v * 100)}%`;
const toggleIn = <T,>(list: T[] | undefined, item: T) => (list || []).includes(item) ? (list || []).filter(i => i !== item) : [...(list || []), item];

export interface CameraBookmarkItem {
    id: string;
    name: string;
    zoom: number;
}

export interface MapSettingsSheetProps {
    open: boolean;
    onClose: () => void;
    mode?: MapWorkspaceMode;
    appearance: MapAppearanceSettings;
    onChange: (patch: Partial<MapAppearanceSettings>) => void;
    onReplace: (next: MapAppearanceSettings) => void;
    groupAirports: boolean;
    onGroupAirports: (v: boolean) => void;
    isDark: boolean;
    openAipAvailable: boolean;
    topOffset: number;
    /** Called when a basemap's tone differs from the current theme. */
    onThemeChange?: (theme: 'light' | 'dark') => void;
    userPresets?: MapPreset[];
    activePresetId?: string | null;
    onApplyPreset?: (preset: MapPreset) => void;
    onSavePreset?: (name: string) => void;
    onRenamePreset?: (id: string, name: string) => void;
    onDuplicatePreset?: (preset: MapPreset) => void;
    onDeletePreset?: (id: string) => void;
    bookmarks?: CameraBookmarkItem[];
    onSaveBookmark?: (name: string) => void;
    onApplyBookmark?: (id: string) => void;
    onDeleteBookmark?: (id: string) => void;
    annotations?: MapAnnotation[];
    onFocusAnnotation?: (ann: MapAnnotation) => void;
    onDeleteAnnotation?: (id: string) => void;
    cacheSummary?: MapCacheSummary | null;
    onClearMapCaches?: () => void;
    libraryReport?: LocalMapLibraryReport | null;
}

export const MapSettingsSheet: React.FC<MapSettingsSheetProps> = ({
    open, onClose, mode = 'all', appearance: a, onChange, onReplace, groupAirports, onGroupAirports, isDark, openAipAvailable, topOffset, onThemeChange,
    userPresets = [], activePresetId, onApplyPreset, onSavePreset, onRenamePreset, onDuplicatePreset, onDeletePreset,
    bookmarks = [], onSaveBookmark, onApplyBookmark, onDeleteBookmark,
    annotations = [], onFocusAnnotation, onDeleteAnnotation,
    cacheSummary, onClearMapCaches, libraryReport,
}) => {
    const chooseBasemap = (value: MapAppearanceSettings['basemap'], tone: BasemapTone) => {
        onChange({ basemap: value });
        if ((tone === 'dark') !== isDark) onThemeChange?.(tone);
    };
    const beforeReset = useRef<MapAppearanceSettings | null>(null);
    const mobile = useIsMobile();
    const [section, setSection] = useState('layers');
    const [newPresetName, setNewPresetName] = useState('');
    const [editingPresetId, setEditingPresetId] = useState<string | null>(null);
    const [editingPresetName, setEditingPresetName] = useState('');
    const [newBookmarkName, setNewBookmarkName] = useState('');

    const activeLandSea = a.landSeaModes ?? [...ALL_LAND_SEA_MODES];
    const airportsOnly = Boolean(a.airportsOnly);

    const layersTab = (
        <div className="flex flex-col gap-5 pt-2">
            <RpSection icon={MapPin} title="Travel data">
                <RpToggle
                    icon={Airport}
                    label="Airports only"
                    hint="Show airports only (hides routes and cities)"
                    checked={airportsOnly}
                    onChange={v => onChange({ airportsOnly: v })}
                />
                <RpToggle
                    icon={Path}
                    label="Use recorded tracks"
                    hint="Use GPS or radar tracks when available"
                    checked={a.preferRecordedTracks !== false}
                    disabled={airportsOnly}
                    onChange={v => onChange({ preferRecordedTracks: v })}
                />
                <RpToggle
                    icon={Hiking}
                    label="Activities overlay"
                    hint="Show Hike, Bike & Run routes from Moves"
                    checked={Boolean(a.showActivitiesOverlay)}
                    disabled={airportsOnly}
                    onChange={v => onChange({ showActivitiesOverlay: v })}
                />
                {a.showActivitiesOverlay && !airportsOnly ? (
                    <div className="flex flex-wrap gap-2 py-1">
                        {(['hike', 'bike', 'run', 'other'] as const).map(sp => (
                            <RpChip
                                key={sp}
                                selected={(a.activitySports ?? ['hike', 'bike', 'run', 'other']).includes(sp)}
                                onClick={() => onChange({ activitySports: toggleIn(a.activitySports ?? ['hike', 'bike', 'run', 'other'], sp) })}
                            >
                                {sp === 'hike' ? 'Hike' : sp === 'bike' ? 'Bike' : sp === 'run' ? 'Run' : 'Other'}
                            </RpChip>
                        ))}
                    </div>
                ) : null}
                <div className="flex flex-col gap-2 py-2">
                    <span className="text-xs font-medium text-rp-muted">
                        Land &amp; Sea layers {mode !== 'land_sea' ? '(used in Land & Sea mode)' : ''}
                    </span>
                    <div className="flex flex-wrap gap-2">
                        {LAND_SEA_LABELS.map(item => (
                            <RpChip
                                key={item.value}
                                selected={activeLandSea.includes(item.value)}
                                onClick={() => onChange({ landSeaModes: toggleIn(activeLandSea, item.value) })}
                            >
                                <item.icon size={15} aria-hidden />
                                {item.label}
                            </RpChip>
                        ))}
                    </div>
                </div>
            </RpSection>

            <RpSection icon={Maping} title="Travel Atlas">
                <RpToggle icon={CheckCircle} label="Visited countries" checked={a.showVisitedCountries !== false} onChange={v => onChange({ showVisitedCountries: v })} />
                <RpToggle icon={House} label="Lived in" checked={a.showLivedCountries !== false} onChange={v => onChange({ showLivedCountries: v })} />
                <RpToggle icon={AirplaneTilt} label="Layovers" checked={a.showLayoverCountries !== false} onChange={v => onChange({ showLayoverCountries: v })} />
                <RpToggle icon={Heart} label="Wishlist" checked={a.showWishlistCountries !== false} onChange={v => onChange({ showWishlistCountries: v })} />
                <div className="flex flex-col gap-2 pt-2">
                    <span className="text-xs font-medium text-rp-muted">Routes shown in Travel Atlas mode</span>
                    <div className="flex flex-wrap gap-2">
                        {([['flight', Airplane, 'Flights'], ['land', Train, 'Land'], ['sea', Boat, 'Sea']] as const).map(([kind, IconComp, label]) => (
                            <RpChip
                                key={kind}
                                selected={(a.scratchRoutes || []).includes(kind)}
                                onClick={() => onChange({ scratchRoutes: toggleIn(a.scratchRoutes, kind) })}
                            >
                                <IconComp size={15} aria-hidden />
                                {label}
                            </RpChip>
                        ))}
                    </div>
                </div>
            </RpSection>

            <RpSection icon={CloudRain} title="Environment">
                <RpToggle icon={SunHorizon} label="Day and night" disabled={airportsOnly} hint={airportsOnly ? 'Disabled in Airports only' : undefined} checked={a.timeOfDay} onChange={v => onChange({ timeOfDay: v })} />
                <RpToggle icon={CloudRain} label="Rain radar" disabled={airportsOnly} hint={airportsOnly ? 'Disabled in Airports only' : undefined} checked={a.rainRadar} onChange={v => onChange({ rainRadar: v })} />
                {a.rainRadar && !airportsOnly ? <RpSlider label="Opacity" value={a.rainRadarOpacity ?? 0.85} min={0.2} max={1} step={0.05} format={pct} onChange={v => onChange({ rainRadarOpacity: v })} /> : null}
                <RpToggle icon={Mountains} label="Relief shading" checked={Boolean(a.terrainHillshade)} onChange={v => onChange({ terrainHillshade: v })} />
                {a.terrainHillshade ? <RpSlider label="Strength" value={a.terrainHillshadeOpacity ?? 0.8} min={0.1} max={1} step={0.05} format={pct} onChange={v => onChange({ terrainHillshadeOpacity: v })} /> : null}
            </RpSection>

            <RpSection icon={Train} title="Infrastructure">
                <RpRow icon={EditRoad} label="Runway detail">
                    <RpSegmented label="Runway detail" value={a.airportDetail} onChange={v => onChange({ airportDetail: v })} options={[{ value: 'none', label: 'None' }, { value: 'simple', label: 'Simple' }, { value: 'detailed', label: 'Detailed' }]} />
                </RpRow>
                <RpToggle icon={Train} label="Rail lines" disabled={airportsOnly} checked={Boolean(a.transitOverlay)} onChange={v => onChange({ transitOverlay: v })} />
                {a.transitOverlay && !airportsOnly ? <RpSlider label="Opacity" value={a.transitOverlayOpacity ?? 0.4} min={0.1} max={1} step={0.05} format={pct} onChange={v => onChange({ transitOverlayOpacity: v })} /> : null}
                <RpToggle
                    icon={AirplaneTilt}
                    label="Aviation charts"
                    hint={!openAipAvailable ? 'Add your OpenAIP key in Settings › Integrations' : airportsOnly ? 'Disabled in Airports only' : undefined}
                    checked={Boolean(a.openAipOverlay) && openAipAvailable}
                    disabled={!openAipAvailable || airportsOnly}
                    onChange={v => onChange({ openAipOverlay: v })}
                />
                {a.openAipOverlay && openAipAvailable && !airportsOnly ? (
                    <>
                        <div className="flex flex-wrap gap-2 py-2">
                            {AIP_GROUPS.map(g => (
                                <RpChip key={g.value} selected={(a.openAipGroups || []).includes(g.value)} onClick={() => onChange({ openAipGroups: toggleIn(a.openAipGroups, g.value) })}>{g.label}</RpChip>
                            ))}
                        </div>
                        {(a.openAipGroups || []).includes('airports') ? (
                            <div className="flex flex-wrap gap-2 pb-2">
                                {ALL_AIRPORT_CATEGORIES.map(c => (
                                    <RpChip key={c} selected={(a.openAipAirportCategories || ALL_AIRPORT_CATEGORIES).includes(c)} onClick={() => onChange({ openAipAirportCategories: toggleIn(a.openAipAirportCategories || ALL_AIRPORT_CATEGORIES, c) })}>{CATEGORY_LABELS[c]}</RpChip>
                                ))}
                            </div>
                        ) : null}
                        <RpSlider label="Opacity" value={a.openAipOpacity ?? 0.85} min={0.1} max={1} step={0.05} format={pct} onChange={v => onChange({ openAipOpacity: v })} />
                    </>
                ) : null}
            </RpSection>
        </div>
    );

    const appearanceTab = (
        <div className="flex flex-col gap-5 pt-2">
            <RpSection icon={Eye} title="View">
                <RpRow icon={Globe} label="Projection">
                    <RpSegmented label="Projection" value={a.projection} onChange={v => onChange({ projection: v })} options={[{ value: 'flat', label: 'Flat' }, { value: 'globe', label: 'Globe' }]} />
                </RpRow>
                <RpRow icon={Cpu} label="Render quality">
                    <RpSegmented
                        label="Render quality"
                        value={a.renderProfile ?? 'auto'}
                        onChange={v => onChange({ renderProfile: v })}
                        options={[
                            { value: 'auto', label: 'Auto' },
                            { value: 'low', label: 'Low' },
                            { value: 'balanced', label: 'Med' },
                            { value: 'high', label: 'High' },
                        ]}
                    />
                </RpRow>
                <RpToggle icon={Sparkle} label="Atmosphere" hint="Globe only" checked={a.atmosphere !== false} disabled={a.projection !== 'globe'} onChange={v => onChange({ atmosphere: v })} />
            </RpSection>

            <RpSection icon={MapTrifold} title="Basemap">
                <div className="flex flex-col gap-4 py-3">
                    <div className="grid grid-cols-2 gap-2.5">
                        <BasemapCard label="Auto" hint="Follows the theme" selected={a.basemap === 'default'} onClick={() => onChange({ basemap: 'default' })}>
                            <img src={BASEMAPS[0].preview} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover [clip-path:polygon(0_0,100%_0,0_100%)]" />
                            <img src={BASEMAPS[3].preview} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover [clip-path:polygon(100%_0,100%_100%,0_100%)]" />
                        </BasemapCard>
                    </div>
                    {(['light', 'dark'] as BasemapTone[]).map(tone => (
                        <div key={tone} className="flex flex-col gap-2">
                            <p className="flex items-center gap-1.5 px-0.5 text-xs font-medium text-rp-muted">
                                {tone === 'light' ? <Sun size={14} className="text-rp-ochre" /> : <Moon size={14} />}
                                {tone === 'light' ? 'Light' : 'Dark'}
                            </p>
                            <div className="grid grid-cols-3 gap-2.5">
                                {BASEMAPS.filter(b => b.tone === tone).map(b => (
                                    <BasemapCard key={b.value} label={b.label} selected={a.basemap === b.value} onClick={() => chooseBasemap(b.value, b.tone)}>
                                        <img src={b.preview} alt="" loading="lazy" className="absolute inset-0 h-full w-full object-cover" style={b.filter ? { filter: b.filter } : undefined} />
                                    </BasemapCard>
                                ))}
                            </div>
                        </div>
                    ))}
                    <p className="px-1 text-xs text-rp-muted">Light and dark basemaps switch the app theme to match.</p>
                </div>
            </RpSection>

            <RpSection icon={Path} title="Routes">
                <RpRow icon={Palette} label="Colour">
                    <RpSegmented label="Route colour" value={a.routeColorMode === 'frequency' || a.routeColorMode === 'static' ? a.routeColorMode : 'gradient'} onChange={v => onChange({ routeColorMode: v })} options={[{ value: 'static', label: 'Static' }, { value: 'gradient', label: 'Gradient' }, { value: 'frequency', label: 'Frequency' }]} />
                </RpRow>
                <RpRow icon={SlidersHorizontal} label="Thickness">
                    <RpSegmented label="Route thickness" value={a.routeScale} onChange={v => onChange({ routeScale: v })} options={[{ value: 'thin', label: 'Thin' }, { value: 'normal', label: 'Medium' }, { value: 'thick', label: 'Thick' }]} />
                </RpRow>
                <RpToggle icon={TrendUp} label="Width by frequency" checked={a.routeWidthMode === 'frequency'} onChange={v => onChange({ routeWidthMode: v ? 'frequency' : 'uniform' })} />
                <RpToggle icon={Lightning} label="Animate routes" checked={Boolean(a.animateRoutes)} onChange={v => onChange({ animateRoutes: v })} />
                <RpToggle icon={RoadHorizon} label="Follow roads and rails" checked={a.routeTracing !== false} onChange={v => onChange({ routeTracing: v })} />
                <RpToggle icon={Path} label="Direction arrows" hint="Shown on single-direction routes" checked={Boolean(a.showDirectionArrows)} onChange={v => onChange({ showDirectionArrows: v })} />
            </RpSection>

            <RpSection icon={Buildings} title="Markers">
                <RpRow icon={Airplane} label="Airports">
                    <RpSegmented label="Airport markers" value={a.airportSize} onChange={v => onChange({ airportSize: v })} options={SIZES as any} />
                </RpRow>
                <RpToggle icon={ChartBar} label="Size airports by traffic" checked={a.airportMode !== 'uniform'} onChange={v => onChange({ airportMode: v ? 'frequency' : 'uniform' })} />
                <RpToggle icon={SquaresUnite} label="Group nearby airports" checked={groupAirports} onChange={onGroupAirports} />
                <RpRow icon={Buildings} label="Cities">
                    <RpSegmented label="City markers" value={a.citySize || 'medium'} onChange={v => onChange({ citySize: v })} options={SIZES as any} />
                </RpRow>
                <RpRow icon={MapPin} label="Atlas pins">
                    <RpSegmented label="Atlas city pins" value={a.scratchCitySize || 'medium'} onChange={v => onChange({ scratchCitySize: v })} options={SIZES as any} />
                </RpRow>
            </RpSection>
        </div>
    );

    const presetsTab = (
        <div className="flex flex-col gap-5 pt-2">
            {onSavePreset ? (
                <RpSection icon={BookmarkSimple} title="Save current view as preset">
                    <form
                        onSubmit={e => {
                            e.preventDefault();
                            if (!newPresetName.trim()) return;
                            onSavePreset(newPresetName.trim());
                            setNewPresetName('');
                        }}
                        className="flex items-center gap-2 py-2"
                    >
                        <input
                            type="text"
                            value={newPresetName}
                            onChange={e => setNewPresetName(e.target.value)}
                            placeholder="Preset name"
                            aria-label="Preset name"
                            className="min-h-11 min-w-0 flex-1 rounded-full border border-rp-line bg-rp-surface px-4 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                        />
                        <button
                            type="submit"
                            disabled={!newPresetName.trim()}
                            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-rp-line bg-rp-surface px-4 text-xs font-medium text-rp-ink hover:bg-rp-inset disabled:opacity-40"
                        >
                            <Plus size={14} aria-hidden />
                            Save
                        </button>
                    </form>
                </RpSection>
            ) : null}

            {userPresets.length > 0 ? (
                <RpSection icon={BookmarkSimple} title="Your presets">
                    <ul className="flex flex-col gap-2 py-2">
                        {userPresets.map(p => (
                            <li key={p.id} className="rounded-rp-inset bg-rp-surface p-3">
                                {editingPresetId === p.id ? (
                                    <form
                                        onSubmit={e => {
                                            e.preventDefault();
                                            onRenamePreset?.(p.id, editingPresetName);
                                            setEditingPresetId(null);
                                        }}
                                        className="flex items-center gap-2"
                                    >
                                        <input
                                            type="text"
                                            value={editingPresetName}
                                            onChange={e => setEditingPresetName(e.target.value)}
                                            aria-label="Rename preset"
                                            className="min-h-11 min-w-0 flex-1 rounded-full border border-rp-line bg-rp-canvas px-3 text-sm text-rp-ink outline-none"
                                            autoFocus
                                        />
                                        <button type="submit" className="min-h-11 rounded-full border border-rp-line bg-rp-surface px-3.5 text-xs font-medium text-rp-ink hover:bg-rp-inset">Save</button>
                                        <button type="button" onClick={() => setEditingPresetId(null)} className="min-h-11 rounded-full px-3 text-xs text-rp-muted">Cancel</button>
                                    </form>
                                ) : (
                                    <div className="flex items-center justify-between gap-2">
                                        <button
                                            type="button"
                                            onClick={() => onApplyPreset?.(p)}
                                            className="min-h-11 min-w-0 flex-1 text-left"
                                        >
                                            <span className="block truncate text-sm font-medium text-rp-ink">{p.name}</span>
                                            {activePresetId === p.id ? <span className="text-2xs font-medium text-rp-ochre">Active</span> : null}
                                        </button>
                                        <div className="flex shrink-0 items-center gap-1">
                                            <button
                                                type="button"
                                                aria-label={`Rename ${p.name}`}
                                                onClick={() => { setEditingPresetId(p.id); setEditingPresetName(p.name); }}
                                                className="inline-flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                                            >
                                                <PencilSimple size={15} aria-hidden />
                                            </button>
                                            <button
                                                type="button"
                                                aria-label={`Duplicate ${p.name}`}
                                                onClick={() => onDuplicatePreset?.(p)}
                                                className="inline-flex size-11 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                                            >
                                                <Copy size={15} aria-hidden />
                                            </button>
                                            <button
                                                type="button"
                                                aria-label={`Delete ${p.name}`}
                                                onClick={() => onDeletePreset?.(p.id)}
                                                className="inline-flex size-11 items-center justify-center rounded-full text-rp-rust hover:bg-rp-inset"
                                            >
                                                <Trash size={15} aria-hidden />
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </li>
                        ))}
                    </ul>
                </RpSection>
            ) : null}

            <RpSection icon={Sparkle} title="Curated presets">
                <ul className="flex flex-col gap-2 py-2">
                    {BUILT_IN_PRESETS.map(p => (
                        <li key={p.id}>
                            <button
                                type="button"
                                onClick={() => onApplyPreset?.(p)}
                                className={cn(
                                    'flex min-h-11 w-full items-center justify-between gap-3 rounded-rp-inset border px-3.5 py-2.5 text-left transition-colors',
                                    activePresetId === p.id ? 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink' : 'border-transparent bg-rp-surface text-rp-ink hover:bg-rp-inset'
                                )}
                            >
                                <span className="min-w-0 flex-1">
                                    <span className="block truncate text-sm font-medium">{p.name}</span>
                                    {p.description ? (
                                        <span className="block truncate text-xs text-rp-muted">
                                            {p.description}
                                        </span>
                                    ) : null}
                                </span>
                                {activePresetId === p.id ? <Check size={16} className="shrink-0 text-rp-ink" aria-hidden /> : null}
                            </button>
                        </li>
                    ))}
                </ul>
            </RpSection>

            {onSaveBookmark ? (
                <RpSection icon={MapPin} title="Camera bookmarks">
                    <form
                        onSubmit={e => {
                            e.preventDefault();
                            if (!newBookmarkName.trim()) return;
                            onSaveBookmark(newBookmarkName.trim());
                            setNewBookmarkName('');
                        }}
                        className="flex items-center gap-2 py-2"
                    >
                        <input
                            type="text"
                            value={newBookmarkName}
                            onChange={e => setNewBookmarkName(e.target.value)}
                            placeholder="Save current camera view"
                            aria-label="Camera bookmark name"
                            className="min-h-11 min-w-0 flex-1 rounded-full border border-rp-line bg-rp-surface px-4 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                        />
                        <button
                            type="submit"
                            disabled={!newBookmarkName.trim()}
                            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-rp-line bg-rp-surface px-4 text-xs font-medium text-rp-ink hover:bg-rp-inset disabled:opacity-40"
                        >
                            <Plus size={14} aria-hidden />
                            Save
                        </button>
                    </form>
                    {bookmarks.length > 0 ? (
                        <ul className="flex flex-col gap-1.5 pb-2">
                            {bookmarks.map(b => (
                                <li key={b.id} className="flex items-center justify-between gap-2 rounded-rp-inset bg-rp-surface px-3 py-1">
                                    <button
                                        type="button"
                                        onClick={() => onApplyBookmark?.(b.id)}
                                        className="min-h-11 min-w-0 flex-1 text-left text-sm font-medium text-rp-ink"
                                    >
                                        <span className="block truncate">{b.name}</span>
                                        <span className="text-2xs text-rp-muted">Zoom {b.zoom.toFixed(1)}</span>
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={`Delete bookmark ${b.name}`}
                                        onClick={() => onDeleteBookmark?.(b.id)}
                                        className="inline-flex size-11 items-center justify-center rounded-full text-rp-rust hover:bg-rp-inset"
                                    >
                                        <Trash size={15} aria-hidden />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : null}
                </RpSection>
            ) : null}

            {(onFocusAnnotation || annotations.length > 0) ? (
                <RpSection icon={BookmarkSimple} title="Saved notes & areas">
                    {annotations.length === 0 ? (
                        <p className="py-2 text-xs text-rp-muted">
                            Use the Measure tool to drop points, draw paths, or enclose areas and save personal map notes.
                        </p>
                    ) : (
                        <ul className="flex flex-col gap-1.5 py-2">
                            {annotations.map(item => (
                                <li key={item.id} className="flex items-center justify-between gap-2 rounded-rp-inset bg-rp-surface px-3 py-1">
                                    <button
                                        type="button"
                                        onClick={() => onFocusAnnotation?.(item)}
                                        className="min-h-11 min-w-0 flex-1 text-left text-sm font-medium text-rp-ink"
                                    >
                                        <span className="block truncate">{item.name}</span>
                                        <span className="text-2xs capitalize text-rp-muted">
                                            {item.kind} · {item.coordinates.length} {item.coordinates.length === 1 ? 'point' : 'points'}
                                        </span>
                                    </button>
                                    {onDeleteAnnotation ? (
                                        <button
                                            type="button"
                                            aria-label={`Delete annotation ${item.name}`}
                                            onClick={() => onDeleteAnnotation(item.id)}
                                            className="inline-flex size-11 items-center justify-center rounded-full text-rp-rust hover:bg-rp-inset"
                                        >
                                            <Trash size={15} aria-hidden />
                                        </button>
                                    ) : null}
                                </li>
                            ))}
                        </ul>
                    )}
                </RpSection>
            ) : null}

            {cacheSummary || libraryReport ? (
                <RpSection icon={HardDrives} title="Offline & map storage">
                    {cacheSummary ? (
                        <div className="space-y-2 py-2">
                            <div className="grid grid-cols-3 gap-2 text-center">
                                <div className="rounded-rp-inset bg-rp-surface px-2.5 py-2">
                                    <span className="rp-tabular block text-sm font-semibold text-rp-ink">{cacheSummary.coordCacheEntries}</span>
                                    <span className="text-2xs text-rp-muted">Coords</span>
                                </div>
                                <div className="rounded-rp-inset bg-rp-surface px-2.5 py-2">
                                    <span className="rp-tabular block text-sm font-semibold text-rp-ink">{cacheSummary.overlandRoutesCount}</span>
                                    <span className="text-2xs text-rp-muted">Overland paths</span>
                                </div>
                                <div className="rounded-rp-inset bg-rp-surface px-2.5 py-2">
                                    <span className="rp-tabular block text-sm font-semibold text-rp-ink">{cacheSummary.offlineTripPacksCount}</span>
                                    <span className="text-2xs text-rp-muted">Offline packs</span>
                                </div>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-xs text-rp-muted">
                                <span>Local browser cache: {formatBytes(cacheSummary.approxBytes)}</span>
                                {onClearMapCaches ? (
                                    <button
                                        type="button"
                                        disabled={cacheSummary.approxBytes === 0 && cacheSummary.overlandRoutesCount === 0 && cacheSummary.offlineTripPacksCount === 0}
                                        onClick={onClearMapCaches}
                                        className="min-h-11 rounded-full bg-rp-surface px-4 text-xs font-medium text-rp-rust ring-1 ring-rp-line hover:bg-rp-inset disabled:opacity-40"
                                    >
                                        Clear local cache
                                    </button>
                                ) : null}
                            </div>
                            <p className="rounded-rp-inset bg-rp-surface px-3 py-2 text-2xs leading-relaxed text-rp-muted">
                                {offlineCapabilitiesNotice()}
                            </p>
                        </div>
                    ) : null}

                    {libraryReport ? (
                        <div className="space-y-2 border-t border-rp-line/60 pt-3 pb-2">
                            <div className="flex items-center justify-between gap-2 text-xs">
                                <span className="inline-flex items-center gap-1.5 font-medium text-rp-ink">
                                    <Database size={14} aria-hidden />
                                    Local PMTiles library
                                </span>
                                <span className="rp-tabular text-2xs text-rp-muted">
                                    {libraryReport.packs.length} {libraryReport.packs.length === 1 ? 'pack' : 'packs'} · {formatBytes(libraryReport.totalBytes)}
                                    {libraryReport.quotaBytes ? ` / ${formatBytes(libraryReport.quotaBytes)}` : ''}
                                </span>
                            </div>
                            {libraryReport.packs.length === 0 ? (
                                <p className="rounded-rp-inset bg-rp-surface px-3 py-2 text-2xs text-rp-muted">
                                    No local .pmtiles packs installed on server. See docs/LOCAL_MAP_LIBRARY.md for optional setup.
                                </p>
                            ) : (
                                <ul className="space-y-1">
                                    {libraryReport.packs.map(pack => (
                                        <li key={pack.id} className="flex items-center justify-between gap-2 rounded-rp-inset bg-rp-surface px-3 py-2 text-xs">
                                            <div className="min-w-0">
                                                <p className="truncate font-medium text-rp-ink">{pack.title}</p>
                                                <p className="text-2xs text-rp-muted">
                                                    Zoom {pack.zoomRange} · {formatBytes(pack.sizeBytes)}
                                                </p>
                                            </div>
                                            <span className="shrink-0 rounded-full bg-rp-green/15 px-2.5 py-0.5 text-2xs font-semibold text-rp-green">
                                                Ready
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                        </div>
                    ) : null}
                </RpSection>
            ) : null}
        </div>
    );

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title="Map settings"
            topOffset={topOffset}
            width={440}
            footer={
                <UndoButton
                    label="Reset settings"
                    doneLabel="Settings reset"
                    icon={ArrowCounterClockwise as any}
                    duration={5000}
                    onAction={() => { beforeReset.current = a; onReplace({ ...DEFAULT_MAP_APPEARANCE }); }}
                    onUndo={() => { if (beforeReset.current) onReplace(beforeReset.current); }}
                />
            }
        >
            <div className="flex flex-col gap-3">
                <SegmentedControl<'layers' | 'appearance' | 'presets'>
                    stretch
                    compact
                    label="Map settings sections"
                    value={section as 'layers' | 'appearance' | 'presets'}
                    onChange={setSection}
                    options={[
                        { value: 'layers', label: 'Layers', icon: Stack },
                        { value: 'appearance', label: 'Appearance', icon: Palette },
                        { value: 'presets', label: 'Presets', icon: BookmarkSimple },
                    ]}
                />
                {section === 'layers' ? layersTab : section === 'appearance' ? appearanceTab : presetsTab}
            </div>
        </RpSheet>
    );
};
