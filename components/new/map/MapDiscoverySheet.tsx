import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { SaveStudioPlace } from '../places/SaveStudioPlace';
import { RpChip, RpSection, RpSheet, RpToggle } from '../ui';
import {
    ArrowSquareOut, BookmarkSimple, Calendar, Check, Compass, Globe, MapPin, Path, Plus, Sparkle, WarningCircle, X,
} from '../../ui/hugeicons';
import type { Trip } from '../../../types';
import type {
    CategoryId, PlaceCard, Setting, StudioDraft, StudioPackRow, StudioPlaceDetail,
} from '../../../types/tripStudio';
import { studio, StudioApiError } from '../../../services/tripStudio';
import { MONTH_NAMES, itemState, newDraft, setItemState } from '../../../utils/studioDraft';
import { CommonsImage, categoryLabel } from '../studio/StudioParts';
import type { LngLat } from './mapModel';
import {
    appendCatalogPlaceToTrip,
    buildContextualRecommendation,
    filterPlacesByViewport,
    findCorridorCatalogPlaces,
    findNearbyCatalogPlaces,
} from '../../../utils/mapDiscovery';
import { isRealTrip } from '../../../utils/tripKind';

/**
 * Trip Studio Discovery & Contextual Recommendation sheet integrated with Map 2.0 (STUDIO-01..STUDIO-04).
 * Consumes Trip Studio's catalog & draft APIs cleanly without duplicating a parallel POI catalog or modifying Trip Studio.
 */

export interface MapDiscoverySheetProps {
    open: boolean;
    onClose: () => void;
    topOffset: number;
    trips: Trip[];
    viewportBounds: [LngLat, LngLat] | null;
    mapCenter: LngLat;
    selectedRoutePts?: LngLat[] | null;
    selectedPlace: PlaceCard | null;
    onPlacesChange: (places: PlaceCard[]) => void;
    onSelectPlace: (place: PlaceCard | null) => void;
    onFocusPlace: (place: PlaceCard) => void;
    onSavedIdsChange?: (ids: string[]) => void;
    onOpenStudio?: (draftId?: string) => void;
    onSaveTripActivity?: (nextTrip: Trip) => Promise<void>;
    /** WG-07: open the all-sources Discover sheet for the map view or the selected route (its label, when one is selected). */
    onDiscoverArea?: (kind: 'box' | 'route') => void;
    selectedRoute?: string | null;
}

const DISCOVERY_CATS: CategoryId[] = [
    'culture-history',
    'museums-art',
    'nature',
    'hiking-adventure',
    'food-markets',
    'parks-gardens',
    'religious',
    'events-festivals',
];

const RADIUS_OPTIONS = [5, 25, 150] as const;

export const MapDiscoverySheet: React.FC<MapDiscoverySheetProps> = ({
    open,
    onClose,
    topOffset,
    trips,
    viewportBounds,
    mapCenter,
    selectedRoutePts,
    selectedPlace,
    onPlacesChange,
    onSelectPlace,
    onFocusPlace,
    onSavedIdsChange,
    onOpenStudio,
    onSaveTripActivity,
    onDiscoverArea,
    selectedRoute = null,
}) => {
    const [packs, setPacks] = useState<StudioPackRow[]>([]);
    const [packId, setPackId] = useState<string>('');
    const [packLoading, setPackLoading] = useState(false);
    const [packError, setPackError] = useState<string | null>(null);

    const [query, setQuery] = useState('');
    const [catFilter, setCatFilter] = useState<CategoryId | null>(null);
    const [settingFilter, setSettingFilter] = useState<'all' | Setting>('all');
    const [monthFilter, setMonthFilter] = useState<number | null>(null);
    const [inSeasonOnly, setInSeasonOnly] = useState(false);
    const [viewportOnly, setViewportOnly] = useState(false);
    const [nearbyRadiusKm, setNearbyRadiusKm] = useState<number | null>(null);
    const [corridorMode, setCorridorMode] = useState(false);

    const [places, setPlaces] = useState<PlaceCard[]>([]);
    const [totalPlaces, setTotalPlaces] = useState(0);
    const [offset, setOffset] = useState(0);
    const [loadingPlaces, setLoadingPlaces] = useState(false);

    const [detail, setDetail] = useState<StudioPlaceDetail | null>(null);
    const [detailLoading, setDetailLoading] = useState(false);

    const [drafts, setDrafts] = useState<StudioDraft[]>([]);
    const [selectedDraftId, setSelectedDraftId] = useState<string>('');
    const [draftBusy, setDraftBusy] = useState(false);
    const [draftNotice, setDraftNotice] = useState<string | null>(null);

    const [targetTripId, setTargetTripId] = useState<string>('');
    const [tripPreviewOpen, setTripPreviewOpen] = useState(false);
    const [tripBusy, setTripBusy] = useState(false);
    const [tripNotice, setTripNotice] = useState<string | null>(null);

    const readyPacks = useMemo(() => packs.filter(p => p.installed), [packs]);
    const activePack = useMemo(() => readyPacks.find(p => p.id === packId) ?? readyPacks[0] ?? null, [readyPacks, packId]);
    const activeDraft = useMemo(() => drafts.find(d => d.id === selectedDraftId) ?? drafts[0] ?? null, [drafts, selectedDraftId]);
    const brief = useMemo(() => (monthFilter ? { month: monthFilter, year: new Date().getFullYear() } : undefined), [monthFilter]);

    const candidateTrips = useMemo(
        () => trips.filter(t => isRealTrip(t) && t.status !== 'Cancelled'),
        [trips],
    );

    useEffect(() => {
        if (!targetTripId && candidateTrips.length > 0) setTargetTripId(candidateTrips[0].id);
    }, [candidateTrips, targetTripId]);

    // Load installed packs + drafts when discovery opens
    useEffect(() => {
        if (!open) return;
        let alive = true;
        setPackLoading(true);
        setPackError(null);
        Promise.all([studio.packs(), studio.drafts().catch(() => [])])
            .then(([packRows, draftRows]) => {
                if (!alive) return;
                setPacks(packRows);
                const firstReady = packRows.find(p => p.installed);
                setPackId(prev => (prev && packRows.some(p => p.id === prev && p.installed)) ? prev : (firstReady?.id ?? ''));
                setDrafts(draftRows);
                if (draftRows.length > 0) {
                    setSelectedDraftId(prev => prev || draftRows[0].id);
                }
            })
            .catch(err => {
                if (!alive) return;
                setPackError(err instanceof StudioApiError ? err.message : 'Trip Studio catalog is currently unavailable.');
            })
            .finally(() => {
                if (alive) setPackLoading(false);
            });
        return () => { alive = false; };
    }, [open]);

    useEffect(() => {
        if (!onSavedIdsChange) return;
        const ids = drafts.flatMap(d => d.items.filter(i => i.state !== 'skip').map(i => i.placeId));
        onSavedIdsChange([...new Set(ids)]);
    }, [drafts, onSavedIdsChange]);

    // Fetch catalog places from Trip Studio API with pagination & filters
    const fetchCatalogPlaces = useCallback(async (nextOffset: number, append: boolean) => {
        if (!activePack) {
            setPlaces([]);
            setTotalPlaces(0);
            return;
        }
        setLoadingPlaces(true);
        try {
            const res = await studio.places({
                pack: activePack.id,
                q: query.trim() || undefined,
                cats: catFilter ? [catFilter] : undefined,
                setting: settingFilter !== 'all' ? settingFilter : undefined,
                inSeason: inSeasonOnly && Boolean(monthFilter),
                brief,
                all: !inSeasonOnly,
                limit: 40,
                offset: nextOffset,
            });
            setPlaces(prev => (append ? [...prev, ...res.places] : res.places));
            setTotalPlaces(res.total);
            setOffset(nextOffset + res.places.length);
        } catch {
            if (!append) setPlaces([]);
        } finally {
            setLoadingPlaces(false);
        }
    }, [activePack, query, catFilter, settingFilter, inSeasonOnly, monthFilter, brief]);

    useEffect(() => {
        if (!open) return;
        const timer = window.setTimeout(() => {
            void fetchCatalogPlaces(0, false);
        }, 160);
        return () => window.clearTimeout(timer);
    }, [open, fetchCatalogPlaces]);

    // Nearby / Corridor / Viewport client refinements cleanly layered on fetched catalog slice
    const displayedRows = useMemo(() => {
        const vpFiltered = viewportOnly ? filterPlacesByViewport(places, viewportBounds) : places;
        if (corridorMode && selectedRoutePts?.length) {
            return findCorridorCatalogPlaces(selectedRoutePts, vpFiltered, nearbyRadiusKm ?? 25, 40);
        }
        if (nearbyRadiusKm !== null) {
            return findNearbyCatalogPlaces(mapCenter, vpFiltered, nearbyRadiusKm, 40);
        }
        return vpFiltered.map(place => ({ place, distanceKm: 0, distanceLabel: '' }));
    }, [places, viewportOnly, viewportBounds, corridorMode, selectedRoutePts, nearbyRadiusKm, mapCenter]);

    useEffect(() => {
        onPlacesChange(open ? displayedRows.map(r => r.place) : []);
    }, [open, displayedRows, onPlacesChange]);

    // Fetch full place details + seasonal provenance when user picks a place
    useEffect(() => {
        if (!open || !selectedPlace) {
            setDetail(null);
            return;
        }
        let alive = true;
        setDetailLoading(true);
        setDraftNotice(null);
        setTripNotice(null);
        setTripPreviewOpen(false);
        studio.place(selectedPlace.id, brief)
            .then(res => { if (alive) setDetail(res); })
            .catch(() => { if (alive) setDetail(null); })
            .finally(() => { if (alive) setDetailLoading(false); });
        return () => { alive = false; };
    }, [open, selectedPlace, brief]);

    const recommendation = useMemo(
        () => (detail ? buildContextualRecommendation(detail) : null),
        [detail],
    );

    const handleToggleDraftState = async (state: 'saved' | 'must' | 'skip') => {
        if (!detail) return;
        setDraftBusy(true);
        setDraftNotice(null);
        try {
            let target = activeDraft;
            if (!target && activePack) {
                const created = newDraft(
                    `studio-${Date.now().toString(36)}`,
                    activePack.id,
                    activePack.installed?.version,
                    brief ?? {},
                    `${activePack.manifest?.title || 'Discovery'} Ideas`,
                );
                const updated = setItemState(created, detail.place, state);
                const saved = await studio.createDraft(updated);
                setDrafts(prev => [saved, ...prev]);
                setSelectedDraftId(saved.id);
                setDraftNotice(`Saved to "${saved.name}".`);
            } else if (target) {
                const updated = setItemState(target, detail.place, state);
                const saved = await studio.saveDraft(updated);
                setDrafts(prev => prev.map(d => (d.id === saved.id ? saved : d)));
                setDraftNotice(`Updated "${saved.name}".`);
            }
        } catch (err) {
            setDraftNotice(err instanceof StudioApiError && err.status === 409
                ? 'Draft changed in another tab — reopen Discovery to refresh.'
                : 'Could not update Trip Studio draft.');
        } finally {
            setDraftBusy(false);
        }
    };

    const handleConfirmAddToTrip = async () => {
        if (!detail || !onSaveTripActivity) return;
        const target = candidateTrips.find(t => t.id === targetTripId);
        if (!target) return;
        const { nextTrip, duplicate } = appendCatalogPlaceToTrip(target, detail.place);
        if (duplicate) {
            setTripNotice(`Already added to "${target.name}".`);
            setTripPreviewOpen(false);
            return;
        }
        setTripBusy(true);
        try {
            await onSaveTripActivity(nextTrip);
            setTripNotice(`Added candidate activity to "${target.name}".`);
            setTripPreviewOpen(false);
        } catch {
            setTripNotice('Could not update the trip.');
        } finally {
            setTripBusy(false);
        }
    };

    return (
        <RpSheet
            open={open}
            onClose={onClose}
            title={selectedPlace ? selectedPlace.name : 'Discover places'}
            subtitle={selectedPlace ? `${categoryLabel(selectedPlace.categories[0] || '')} · Trip Studio catalog` : 'Explore installed Trip Studio destination packs'}
            topOffset={topOffset}
            width={440}
            footer={
                onOpenStudio ? (
                    <button
                        type="button"
                        onClick={() => onOpenStudio(activeDraft?.id)}
                        className="inline-flex min-h-11 w-full items-center justify-center gap-2 rounded-full bg-rp-ink px-4 text-xs font-medium text-rp-on-ink hover:bg-rp-ink/90"
                    >
                        <ArrowSquareOut size={14} aria-hidden />
                        {activeDraft ? `Open "${activeDraft.name}" in Trip Studio` : 'Open Trip Studio'}
                    </button>
                ) : undefined
            }
        >
            <div className="flex flex-col gap-4 py-2">
                {onDiscoverArea && !selectedPlace ? (
                    /* WG-07: every source (your places, packs, OpenStreetMap, Wikipedia) in the view or along the route, with routed detours */
                    <div className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-3">
                        <p className="text-xs text-rp-muted">Search your places, packs, OpenStreetMap and Wikipedia{selectedRoute ? ', or along the selected route with real detours on roads' : ''}.</p>
                        <div className="flex flex-wrap gap-2">
                            <button type="button" onClick={() => onDiscoverArea('box')} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-ink px-4 text-sm font-medium text-rp-on-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted">
                                <Compass size={16} aria-hidden /> Discover in this map view
                            </button>
                            {selectedRoute ? (
                                <button type="button" onClick={() => onDiscoverArea('route')} className="inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-surface px-4 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">
                                    <Path size={16} aria-hidden /> Along {selectedRoute}
                                </button>
                            ) : null}
                        </div>
                    </div>
                ) : null}
                {/* Pack selector & status banner */}
                {packError ? (
                    <div className="flex items-start gap-2 rounded-rp-tile border border-rp-line bg-rp-inset p-3 text-xs text-rp-rust">
                        <WarningCircle size={15} className="mt-0.5 shrink-0" aria-hidden />
                        <span>{packError}</span>
                    </div>
                ) : packLoading ? (
                    <p className="text-xs text-rp-muted">Loading destination packs…</p>
                ) : readyPacks.length === 0 ? (
                    <div className="space-y-2 rounded-rp-tile border border-rp-line bg-rp-inset p-4 text-xs text-rp-muted">
                        <p className="font-medium text-rp-ink">No Trip Studio destination packs installed yet</p>
                        <p>
                            Discovery reads only verified offline Trip Studio packs and never fabricates placeholder POIs. Install a bundled destination pack in Trip Studio to explore places on the map.
                        </p>
                        {onOpenStudio ? (
                            <button
                                type="button"
                                onClick={() => onOpenStudio()}
                                className="min-h-11 rounded-full bg-rp-surface px-4 text-xs font-medium text-rp-ink ring-1 ring-rp-line hover:bg-rp-line"
                            >
                                Manage packs in Trip Studio
                            </button>
                        ) : null}
                    </div>
                ) : (
                    <>
                        <div className="flex flex-wrap items-center justify-between gap-2 rounded-rp-inset bg-rp-inset px-3 py-2 text-xs">
                            <span className="font-medium text-rp-ink">Pack:</span>
                            <div className="flex flex-wrap gap-1.5">
                                {readyPacks.map(p => (
                                    <RpChip key={p.id} selected={activePack?.id === p.id} onClick={() => { setPackId(p.id); onSelectPlace(null); }}>
                                        {p.manifest?.title || p.id}
                                    </RpChip>
                                ))}
                            </div>
                        </div>

                        {selectedPlace ? (
                            /* Place Detail, Contextual Intelligence & Save/Add workflows (STUDIO-02, STUDIO-04) */
                            <div className="space-y-4">
                                <button
                                    type="button"
                                    onClick={() => onSelectPlace(null)}
                                    className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-4 text-xs font-medium text-rp-ink hover:bg-rp-line"
                                >
                                    <X size={13} aria-hidden />
                                    Back to results ({displayedRows.length})
                                </button>

                                <CommonsImage
                                    image={detail?.place.image ?? selectedPlace.image}
                                    width={640}
                                    alt={selectedPlace.name}
                                    className="aspect-[16/9] w-full rounded-rp-tile"
                                    credit
                                />

                                <div className="space-y-2">
                                    <div className="flex flex-wrap gap-1.5 text-2xs">
                                        <span className="rounded-full bg-rp-inset px-2.5 py-0.5 capitalize text-rp-ink">{selectedPlace.priority.replace('-', ' ')}</span>
                                        {selectedPlace.setting ? <span className="rounded-full bg-rp-inset px-2.5 py-0.5 capitalize text-rp-muted">{selectedPlace.setting}</span> : null}
                                        {selectedPlace.duration ? <span className="rounded-full bg-rp-inset px-2.5 py-0.5 text-rp-muted">~{selectedPlace.duration.typical} min</span> : null}
                                    </div>
                                    <p className="text-sm text-rp-ink">{detail?.place.summary || selectedPlace.summary}</p>
                                </div>
                                {detail ? <SaveStudioPlace detail={detail} /> : null}

                                {detailLoading ? (
                                    <p className="text-xs text-rp-muted">Checking seasonal fit &amp; sources…</p>
                                ) : recommendation ? (
                                    <div className="space-y-2 rounded-rp-tile border border-rp-line bg-rp-inset p-3 text-xs">
                                        <p className="inline-flex items-center gap-1.5 font-semibold text-rp-ink">
                                            <Sparkle size={14} aria-hidden />
                                            Why &amp; seasonal context
                                        </p>
                                        {recommendation.reasons.map(r => (
                                            <p key={r} className="text-rp-ink">{r}</p>
                                        ))}
                                        {recommendation.caveats.map(c => (
                                            <p key={c} className="text-rp-rust">{c}</p>
                                        ))}
                                        {recommendation.suggestIndoorAlternatives ? (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setSettingFilter('indoor');
                                                    onSelectPlace(null);
                                                }}
                                                className="min-h-11 rounded-full bg-rp-surface px-4 text-xs font-medium text-rp-ink ring-1 ring-rp-line hover:bg-rp-line"
                                            >
                                                Show indoor alternatives
                                            </button>
                                        ) : null}
                                    </div>
                                ) : null}

                                {/* Save to Trip Studio draft */}
                                {detail ? (
                                    <RpSection icon={BookmarkSimple} title="Save to Trip Studio draft">
                                        {drafts.length > 0 ? (
                                            <select
                                                aria-label="Target Trip Studio draft"
                                                value={activeDraft?.id || ''}
                                                onChange={e => setSelectedDraftId(e.target.value)}
                                                className="min-h-11 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink"
                                            >
                                                {drafts.map(d => (
                                                    <option key={d.id} value={d.id}>{d.name}</option>
                                                ))}
                                            </select>
                                        ) : null}
                                        <div className="flex flex-wrap gap-1.5 pt-2">
                                            {(['saved', 'must', 'skip'] as const).map(st => {
                                                const active = itemState(activeDraft, detail.place.id) === st;
                                                return (
                                                    <RpChip key={st} selected={active} onClick={() => !draftBusy && handleToggleDraftState(st)}>
                                                        {st === 'saved' ? 'Save place' : st === 'must' ? 'Must do' : 'Skip'}
                                                    </RpChip>
                                                );
                                            })}
                                        </div>
                                        {draftNotice ? <p className="pt-1 text-2xs text-rp-muted">{draftNotice}</p> : null}
                                    </RpSection>
                                ) : null}

                                {/* Add as candidate to existing trip (STUDIO-02) */}
                                {detail && onSaveTripActivity && candidateTrips.length > 0 ? (
                                    <RpSection icon={Plus} title="Add to existing trip">
                                        <select
                                            aria-label="Choose trip"
                                            value={targetTripId}
                                            onChange={e => setTargetTripId(e.target.value)}
                                            className="min-h-11 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink"
                                        >
                                            {candidateTrips.map(t => (
                                                <option key={t.id} value={t.id}>{t.name}</option>
                                            ))}
                                        </select>
                                        {!tripPreviewOpen ? (
                                            <button
                                                type="button"
                                                onClick={() => setTripPreviewOpen(true)}
                                                className="mt-2 min-h-11 w-full rounded-full bg-rp-surface px-4 text-xs font-medium text-rp-ink ring-1 ring-rp-line hover:bg-rp-inset"
                                            >
                                                Preview addition to trip
                                            </button>
                                        ) : (
                                            <div className="mt-2 space-y-2 rounded-rp-inset bg-rp-inset p-3 text-xs">
                                                <p className="text-rp-ink">
                                                    Adds <strong>{detail.place.name}</strong> as an unbooked candidate activity with coordinates (existing bookings untouched).
                                                </p>
                                                <div className="flex items-center gap-2">
                                                    <button
                                                        type="button"
                                                        disabled={tripBusy}
                                                        onClick={handleConfirmAddToTrip}
                                                        className="inline-flex min-h-11 flex-1 items-center justify-center gap-1.5 rounded-full bg-rp-ink px-4 text-xs font-medium text-rp-on-ink"
                                                    >
                                                        <Check size={14} aria-hidden />
                                                        Confirm add
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => setTripPreviewOpen(false)}
                                                        className="min-h-11 rounded-full bg-rp-surface px-4 text-xs font-medium text-rp-ink ring-1 ring-rp-line"
                                                    >
                                                        Cancel
                                                    </button>
                                                </div>
                                            </div>
                                        )}
                                        {tripNotice ? <p className="pt-1 text-2xs text-rp-muted">{tripNotice}</p> : null}
                                    </RpSection>
                                ) : null}

                                {detail?.sources.length ? (
                                    <div className="text-2xs text-rp-muted">
                                        Sources: {detail.sources.map(s => s.name).join(' · ')}
                                    </div>
                                ) : null}
                            </div>
                        ) : (
                            /* Discovery search, nearby/corridor radius & catalog list (STUDIO-01, STUDIO-03) */
                            <div className="space-y-4">
                                <input
                                    type="search"
                                    value={query}
                                    onChange={e => setQuery(e.target.value)}
                                    placeholder="Search catalog sights, museums, food…"
                                    aria-label="Search Trip Studio places"
                                    className="min-h-11 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted"
                                />

                                <div className="flex flex-wrap gap-1.5">
                                    <RpChip selected={catFilter === null} onClick={() => setCatFilter(null)}>All topics</RpChip>
                                    {DISCOVERY_CATS.map(c => (
                                        <RpChip key={c} selected={catFilter === c} onClick={() => setCatFilter(prev => (prev === c ? null : c))}>
                                            {categoryLabel(c)}
                                        </RpChip>
                                    ))}
                                </div>

                                <div className="flex flex-wrap gap-1.5">
                                    {(['all', 'indoor', 'outdoor', 'mixed'] as const).map(st => (
                                        <RpChip key={st} selected={settingFilter === st} onClick={() => setSettingFilter(st)}>
                                            {st === 'all' ? 'All settings' : st[0].toUpperCase() + st.slice(1)}
                                        </RpChip>
                                    ))}
                                </div>

                                {/* Geodesic radius & corridor discovery (STUDIO-03) */}
                                <RpSection icon={Compass} title="Nearby & corridor range">
                                    <p className="py-1 text-2xs text-rp-muted">
                                        Uses straight-line (geodesic) distance from map center{selectedRoutePts?.length ? ' or selected corridor' : ''}. No synthetic drive-time estimates.
                                    </p>
                                    <div className="flex flex-wrap gap-1.5 py-1">
                                        <RpChip selected={nearbyRadiusKm === null && !corridorMode} onClick={() => { setNearbyRadiusKm(null); setCorridorMode(false); }}>
                                            Anywhere
                                        </RpChip>
                                        {RADIUS_OPTIONS.map(km => (
                                            <RpChip
                                                key={km}
                                                selected={nearbyRadiusKm === km && !corridorMode}
                                                onClick={() => { setCorridorMode(false); setNearbyRadiusKm(prev => (prev === km ? null : km)); }}
                                            >
                                                Within {km} km
                                            </RpChip>
                                        ))}
                                        {selectedRoutePts && selectedRoutePts.length >= 2 ? (
                                            <RpChip selected={corridorMode} onClick={() => setCorridorMode(c => !c)}>
                                                <Path size={12} aria-hidden />
                                                Along selected route
                                            </RpChip>
                                        ) : null}
                                    </div>
                                    <RpToggle
                                        icon={MapPin}
                                        label="Inside current map view"
                                        checked={viewportOnly}
                                        onChange={setViewportOnly}
                                    />
                                    <div className="flex flex-wrap items-center gap-1.5 py-1">
                                        <span className="inline-flex items-center gap-1 text-xs text-rp-muted">
                                            <Calendar size={13} aria-hidden /> Month:
                                        </span>
                                        <select
                                            aria-label="Travel month for seasonal fit"
                                            value={monthFilter ?? ''}
                                            onChange={e => setMonthFilter(e.target.value ? Number(e.target.value) : null)}
                                            className="min-h-11 rounded-full border border-rp-line bg-rp-surface px-3 text-xs text-rp-ink"
                                        >
                                            <option value="">Any time</option>
                                            {MONTH_NAMES.map((m, i) => (
                                                <option key={m} value={i + 1}>{m}</option>
                                            ))}
                                        </select>
                                        {monthFilter ? (
                                            <RpChip selected={inSeasonOnly} onClick={() => setInSeasonOnly(v => !v)}>In season only</RpChip>
                                        ) : null}
                                    </div>
                                </RpSection>

                                {loadingPlaces && displayedRows.length === 0 ? (
                                    <p className="text-xs text-rp-muted">Loading catalog places…</p>
                                ) : displayedRows.length === 0 ? (
                                    <p className="rounded-rp-tile bg-rp-inset p-4 text-xs text-rp-muted">
                                        No catalog places match these filters. Try clearing topic or expanding your map view.
                                    </p>
                                ) : (
                                    <ul className="space-y-2">
                                        {displayedRows.map(({ place, distanceLabel }) => (
                                            <li key={place.id}>
                                                <button
                                                    type="button"
                                                    onClick={() => { onSelectPlace(place); onFocusPlace(place); }}
                                                    className="flex min-h-11 w-full items-center gap-3 rounded-rp-inset border border-rp-line/60 bg-rp-surface p-2.5 text-left hover:bg-rp-inset"
                                                >
                                                    <CommonsImage image={place.image} width={160} alt={place.name} className="size-14 shrink-0 rounded-rp-inset" />
                                                    <div className="min-w-0 flex-1">
                                                        <p className="truncate text-sm font-medium text-rp-ink">{place.name}</p>
                                                        <p className="truncate text-2xs text-rp-muted">
                                                            {categoryLabel(place.categories[0] || '')}
                                                            {distanceLabel ? ` · ${distanceLabel}` : ''}
                                                            {place.fit?.label ? ` · ${place.fit.label}` : ''}
                                                        </p>
                                                    </div>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}

                                {places.length < totalPlaces ? (
                                    <button
                                        type="button"
                                        disabled={loadingPlaces}
                                        onClick={() => fetchCatalogPlaces(offset, true)}
                                        className="min-h-11 w-full rounded-full bg-rp-inset px-4 text-xs font-medium text-rp-ink hover:bg-rp-line disabled:opacity-40"
                                    >
                                        {loadingPlaces ? 'Loading more…' : `Load more (${places.length}/${totalPlaces})`}
                                    </button>
                                ) : null}
                            </div>
                        )}
                    </>
                )}
            </div>
        </RpSheet>
    );
};
