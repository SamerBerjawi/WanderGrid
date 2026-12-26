import React, { useEffect, useMemo, useState } from 'react';
import {
    Airplane, ArrowUpRight, Buildings, Calendar, Car, Check, Eye,
    Globe, Heart, Lock, MapTrifold, Sparkle, Star, Suitcase, Tag,
} from '../../ui/hugeicons';
import {
    type AtlasPrivacyScope,
    type AtlasResidenceInterval,
    type AtlasVisitEvent,
    type CountryResidenceStatus,
    type VisitedItem,
    getResidenceStatuses,
    toggleCountryResidenceStatus,
} from '../../../types';
import { canonicalCountryName, normalizeCountryCode } from '../../../services/countryRegistry';
import { regionOf } from '../../../utils/atlasModel';
import { formatDateRange } from '../../../utils/formatters';
import { computeNonOverlappingDuration, formatPartialVisitDate, summarizePlaceEpisodes } from '../../../utils/atlasVisitEngine';
import { computeRegionalCoverage, toggleManualRegionEvent, type AdminSubdivision } from '../../../utils/atlasRegions';
import type { AtlasData } from '../../../hooks/useAtlasData';
import { RpSheet } from '../ui';
import { OverflowMenu, SegmentedControl, StatusRow, type OverflowMenuItem, type StatusRowItem } from '../controls';
import { RpDatePicker } from '../DateFields';
import HoldButton from '../../kokonutui/hold-button';
import ParticleButton from '../../kokonutui/particle-button';
import { STATUS_OPTIONS, toneOf } from './atlasStatus';
import { FlagBadge, ToneChip } from './AtlasParts';
import { RegionalScratchMap } from './RegionalScratchMap';
import { VisitEventEditor } from './VisitEventEditor';
import type { CountryTarget } from './AtlasSheets';
import { cn } from '../../../utils/cn';

type ProfileTab = 'overview' | 'regions' | 'visits';

const STATUS_ROW_ITEMS: StatusRowItem<CountryResidenceStatus>[] = STATUS_OPTIONS.map(opt => ({
    value: opt.value,
    label: opt.label,
    icon: opt.icon,
    tone: opt.value === 'visited' ? 'green'
        : opt.value === 'wishlist' ? 'gold'
        : opt.value === 'layover' ? 'muted'
        : 'ink',
}));

export interface CountryProfileSheetProps {
    target: CountryTarget | null;
    onClose: () => void;
    data: AtlasData;
    onTripClick?: (tripId: string) => void;
    onOpenCity?: (city: VisitedItem) => void;
    onNavigate?: (path: string) => void;
}

export const CountryProfileSheet: React.FC<CountryProfileSheetProps> = ({
    target,
    onClose,
    data,
    onTripClick,
    onOpenCity,
    onNavigate,
}) => {
    const item = target?.item;
    const [tab, setTab] = useState<ProfileTab>('overview');
    const [statuses, setStatuses] = useState<CountryResidenceStatus[]>(['visited']);
    const [visitDate, setVisitDate] = useState('');
    const [notes, setNotes] = useState('');
    const [visitEvents, setVisitEvents] = useState<AtlasVisitEvent[]>([]);
    const [residences, setResidences] = useState<AtlasResidenceInterval[]>([]);
    const [tags, setTags] = useState<string[]>([]);
    const [tagInput, setTagInput] = useState('');
    const [rating, setRating] = useState<number | undefined>(undefined);
    const [favorite, setFavorite] = useState(false);
    const [privacy, setPrivacy] = useState<AtlasPrivacyScope>('workspace');
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!target) return;
        setTab('overview');
        if (target.item) {
            const list = getResidenceStatuses(target.item);
            setStatuses(list.length > 0 ? list : ['visited']);
            setVisitDate(target.item.visitDate || '');
            setNotes(target.item.notes || '');
            setVisitEvents(target.item.visitEvents || []);
            setResidences(target.item.residenceIntervals || []);
            setTags(target.item.tags || []);
            setRating(target.item.rating);
            setFavorite(!!target.item.favorite);
            setPrivacy(target.item.privacy === 'private' ? 'private' : 'workspace');
        } else {
            setStatuses(target.initialStatuses && target.initialStatuses.length > 0 ? target.initialStatuses : ['visited']);
            setVisitDate('');
            setNotes('');
            setVisitEvents([]);
            setResidences([]);
            setTags([]);
            setRating(undefined);
            setFavorite(false);
            setPrivacy('workspace');
        }
        setTagInput('');
    }, [target]);

    const code = target ? normalizeCountryCode(target.code) : '';
    const title = target ? canonicalCountryName(code, target.name) : '';
    const sub = code ? regionOf(code) : '';

    const countryCities = useMemo(
        () => (code ? data.cities.filter(c => normalizeCountryCode(c.countryCode || '') === code) : []),
        [data.cities, code],
    );

    const activity = useMemo(
        () => (code ? data.activityFor(code) : { trips: [], flights: [], roadTrips: [], upcomingTrips: [], upcomingFlights: [], upcomingRoadTrips: [] }),
        [data, code],
    );

    const countryEvidence = useMemo(
        () => (code ? data.derivedEvidence.filter(e => e.countryCode === code) : []),
        [data.derivedEvidence, code],
    );

    const draftItemProxy: VisitedItem | null = useMemo(
        () => (target ? {
            ...(item || { id: `preview_${code}`, type: 'country', code, name: title }),
            visitEvents,
            residenceIntervals: residences,
            visitDate: visitDate || undefined,
        } : null),
        [target, item, code, title, visitEvents, residences, visitDate],
    );

    const regionalSummary = useMemo(
        () => (code ? computeRegionalCoverage(code, draftItemProxy, countryCities) : null),
        [code, draftItemProxy, countryCities],
    );

    const episodeSummary = useMemo(() => {
        const upcomingCount = activity.upcomingTrips.length + activity.upcomingFlights.length + activity.upcomingRoadTrips.length;
        const base = summarizePlaceEpisodes(visitEvents.filter(e => !e.id.startsWith('reg_')), upcomingCount);
        const daysInfo = computeNonOverlappingDuration(
            visitEvents
                .filter(e => !e.id.startsWith('reg_'))
                .map(e => ({ startDate: e.startDate, endDate: e.endDate, precision: e.precision })),
        );
        const earliestDerived = countryEvidence
            .filter(e => e.classification === 'confirmed_visit' && e.evidence.date)
            .map(e => e.evidence.date!)
            .sort()[0];
        const firstKnown = base.firstKnownDate || visitDate || earliestDerived;
        const lastKnown = base.lastKnownDate || visitDate || earliestDerived;
        const totalEpisodes = Math.max(
            base.confirmedVisitCount,
            activity.trips.length + activity.roadTrips.length > 0 ? activity.trips.length + activity.roadTrips.length : 0,
            statuses.includes('visited') || statuses.some(s => s.startsWith('lived_')) ? 1 : 0,
        );
        return { firstKnown, lastKnown, totalEpisodes, daysInfo, upcomingCount };
    }, [visitEvents, visitDate, countryEvidence, activity, statuses]);

    const toggleStatus = (status: CountryResidenceStatus) => {
        setStatuses(cur => toggleCountryResidenceStatus(cur, status));
    };

    const addTag = () => {
        const next = tagInput.trim();
        if (!next || tags.includes(next)) { setTagInput(''); return; }
        setTags(t => [...t, next]);
        setTagInput('');
    };

    const handleToggleRegion = (region: AdminSubdivision) => {
        setVisitEvents(prev => toggleManualRegionEvent(prev, region));
    };

    const handleAssignAmbiguous = async (place: VisitedItem, region: AdminSubdivision) => {
        await data.saveCity({
            name: place.name,
            countryCode: code,
            countryName: title,
            regionCode: region.code,
            regionName: region.name,
            lat: place.lat,
            lng: place.lng,
            visitDate: place.visitDate,
            notes: place.notes,
        }, place);
    };

    const handleSave = async () => {
        if (!target || saving) return;
        setSaving(true);
        try {
            await data.saveCountry({
                code,
                name: title,
                statuses,
                visitDate: visitDate || undefined,
                notes: notes.trim() || undefined,
                visitEvents,
                residenceIntervals: residences,
                tags,
                rating,
                favorite,
                privacy,
                ...(statuses.includes('wishlist') ? {
                    wishlistMeta: {
                        ...(item?.wishlistMeta || { lifecycle: 'saved' as const }),
                        revisitIntent: statuses.includes('visited') || statuses.some(s => s.startsWith('lived_')),
                    },
                } : {}),
            }, item);
            onClose();
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = async () => {
        if (!item) return;
        await data.remove(item);
        onClose();
    };

    const previewTone = toneOf({ residenceStatuses: statuses, residenceStatus: statuses[0] });
    const hasRegions = Boolean(regionalSummary?.supported);
    const manualVisitCount = visitEvents.filter(e => !e.id.startsWith('reg_')).length;
    const quickLinksMenu: OverflowMenuItem[] = [
        {
            id: 'open-map',
            label: 'Open in Map',
            icon: MapTrifold,
            onSelect: () => {
                onClose();
                if (onNavigate) onNavigate(`/map?country=${encodeURIComponent(code)}`);
                else window.location.assign(`/map?country=${encodeURIComponent(code)}`);
            },
        },
        {
            id: 'open-studio',
            label: 'Explore in Trip Studio',
            icon: Globe,
            onSelect: () => {
                onClose();
                if (onNavigate) onNavigate(`/studio?q=${encodeURIComponent(title)}`);
                else window.location.assign(`/studio?q=${encodeURIComponent(title)}`);
            },
        },
    ];

    const sectionTabs = hasRegions
        ? [
            { value: 'overview' as ProfileTab, label: 'Overview' },
            { value: 'regions' as ProfileTab, label: 'Regions', count: regionalSummary?.visitedCount },
            { value: 'visits' as ProfileTab, label: 'Visits & trips', count: manualVisitCount + activity.trips.length + episodeSummary.upcomingCount },
        ]
        : [
            { value: 'overview' as ProfileTab, label: 'Overview' },
            { value: 'visits' as ProfileTab, label: 'Visits & trips', count: manualVisitCount + activity.trips.length + episodeSummary.upcomingCount },
        ];

    return (
        <RpSheet
            open={target !== null}
            onClose={onClose}
            title={title || 'Country'}
            subtitle={sub ? `${sub} · ${code}` : code}
            headerAction={target ? <OverflowMenu label="Country actions" items={quickLinksMenu} /> : undefined}
            width={560}
            footer={target ? (
                <>
                    <div>
                        {item ? (
                            <HoldButton
                                variant="danger"
                                holdingLabel="Removing..."
                                completeLabel="Removed"
                                onHoldComplete={handleDelete}
                            >
                                Hold to remove
                            </HoldButton>
                        ) : <span className="text-xs text-rp-muted">New entry</span>}
                    </div>
                    <ParticleButton onClick={handleSave} disabled={saving}>
                        <Check size={16} />
                        {saving ? 'Saving...' : 'Save profile'}
                    </ParticleButton>
                </>
            ) : undefined}
        >
            {target ? (
                <div className="space-y-4">
                    {/* Compact Cover Row (no duplicated title/region) */}
                    <div className="rounded-rp-tile border border-rp-line bg-at-passport-bg text-at-passport-ink px-4 py-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2.5 min-w-0">
                                <FlagBadge code={code} />
                                <ToneChip tone={previewTone} />
                                {statuses.includes('wishlist') && previewTone !== 'wishlist' ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-at-gold/20 px-2.5 py-1 text-xs font-medium text-at-gold">
                                        <Sparkle size={11} /> Return
                                    </span>
                                ) : null}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                                <button
                                    type="button"
                                    aria-label={favorite ? 'Remove favorite' : 'Mark favorite'}
                                    aria-pressed={favorite}
                                    onClick={() => setFavorite(f => !f)}
                                    className={cn(
                                        'inline-flex size-11 items-center justify-center rounded-full transition-colors md:size-9',
                                        favorite ? 'bg-at-gold/25 text-at-gold' : 'opacity-70 hover:opacity-100',
                                    )}
                                >
                                    <Heart size={16} weight={favorite ? 'fill' : 'regular'} />
                                </button>
                                <button
                                    type="button"
                                    aria-label={privacy === 'private' ? 'Private to you' : 'Shared with workspace'}
                                    aria-pressed={privacy === 'private'}
                                    onClick={() => setPrivacy(p => (p === 'private' ? 'workspace' : 'private'))}
                                    title={privacy === 'private' ? 'Private (only visible to you)' : 'Workspace shared'}
                                    className={cn(
                                        'inline-flex min-h-11 items-center gap-1 rounded-full px-3 text-xs font-medium border border-current/25 transition-colors md:min-h-7 md:px-2.5 md:py-1',
                                        privacy === 'private' ? 'bg-at-gold/20 text-at-gold' : 'opacity-85 hover:opacity-100',
                                    )}
                                >
                                    {privacy === 'private' ? <Lock size={12} /> : <Eye size={12} />}
                                    {privacy === 'private' ? 'Private' : 'Shared'}
                                </button>
                            </div>
                        </div>

                        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/10">
                            <span className="text-xs opacity-70">Your rating</span>
                            <div className="flex items-center gap-0.5" role="group" aria-label="Country rating">
                                {[1, 2, 3, 4, 5].map(n => (
                                    <button
                                        key={n}
                                        type="button"
                                        aria-label={`Rate ${n} star${n > 1 ? 's' : ''}`}
                                        onClick={() => setRating(r => (r === n ? undefined : n))}
                                        className={cn(
                                            'inline-flex size-11 items-center justify-center rounded transition-colors md:size-auto md:p-1',
                                            (rating || 0) >= n ? 'text-at-gold' : 'opacity-35 hover:opacity-80',
                                        )}
                                    >
                                        <Star size={14} weight={(rating || 0) >= n ? 'fill' : 'regular'} />
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>

                    {/* Profile Summary Strip */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset/60 px-3 py-2">
                            <p className="text-xs text-rp-muted">First visit</p>
                            <p className="text-sm font-semibold text-rp-ink rp-tabular truncate">
                                {episodeSummary.firstKnown ? formatPartialVisitDate(episodeSummary.firstKnown, episodeSummary.firstKnown.length === 4 ? 'year' : episodeSummary.firstKnown.length === 7 ? 'month' : 'day') : 'Unknown'}
                            </p>
                        </div>
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset/60 px-3 py-2">
                            <p className="text-xs text-rp-muted">Last visit</p>
                            <p className="text-sm font-semibold text-rp-ink rp-tabular truncate">
                                {episodeSummary.lastKnown ? formatPartialVisitDate(episodeSummary.lastKnown, episodeSummary.lastKnown.length === 4 ? 'year' : episodeSummary.lastKnown.length === 7 ? 'month' : 'day') : 'Unknown'}
                            </p>
                        </div>
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset/60 px-3 py-2">
                            <p className="text-xs text-rp-muted">Visits</p>
                            <p className="text-sm font-semibold text-rp-ink rp-tabular">
                                {episodeSummary.totalEpisodes}
                                {episodeSummary.daysInfo.knownDays > 0 ? ` · ${episodeSummary.daysInfo.knownDays}d` : ''}
                            </p>
                        </div>
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset/60 px-3 py-2">
                            <p className="text-xs text-rp-muted">{hasRegions ? 'Regions' : 'Cities'}</p>
                            <p className="text-sm font-semibold text-rp-ink rp-tabular">
                                {regionalSummary?.supported ? `${regionalSummary.visitedCount}/${regionalSummary.total}` : `${countryCities.length}`}
                            </p>
                        </div>
                    </div>

                    {/* Unified Compact Status Row (both mobile & desktop) */}
                    <StatusRow
                        label="Status"
                        hint="Multi-select"
                        items={STATUS_ROW_ITEMS}
                        selected={statuses}
                        onToggle={toggleStatus}
                    />

                    {/* Single-Level Section Switcher */}
                    <SegmentedControl<ProfileTab>
                        stretch
                        compact
                        label="Country sections"
                        value={tab}
                        onChange={setTab}
                        options={sectionTabs}
                    />

                    {tab === 'overview' ? (
                        <div className="space-y-4">
                            {/* Tracked Cities inside Country */}
                            <div className="space-y-2">
                                <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">
                                    Cities in {title} ({countryCities.length})
                                </p>
                                {countryCities.length === 0 ? (
                                    <p className="text-xs text-rp-muted">No cities recorded in {title} yet.</p>
                                ) : (
                                    <div className="flex flex-wrap gap-1.5">
                                        {countryCities.map(c => (
                                            <button
                                                key={c.id}
                                                type="button"
                                                onClick={() => { if (onOpenCity) { onClose(); onOpenCity(c); } }}
                                                className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-rp-line bg-rp-inset px-3 py-1 text-xs font-medium text-rp-ink hover:border-rp-ink md:min-h-9"
                                            >
                                                <Buildings size={12} className="text-rp-muted" />
                                                {c.name}
                                            </button>
                                        ))}
                                    </div>
                                )}
                            </div>

                            {/* Quick Summary Fields: Known First Date, Tags, Notes */}
                            <div className="space-y-3 border-t border-rp-line pt-4">
                                <div>
                                    <label className="block text-xs font-medium text-rp-muted mb-1">
                                        First visit date (optional)
                                    </label>
                                    <RpDatePicker
                                        label="First known date"
                                        value={visitDate}
                                        onChange={setVisitDate}
                                        clearable
                                    />
                                </div>

                                <div>
                                    <label className="block text-xs font-medium text-rp-muted mb-1 flex items-center gap-1">
                                        <Tag size={12} /> Tags
                                    </label>
                                    {tags.length > 0 ? (
                                        <div className="flex flex-wrap items-center gap-1.5 mb-2">
                                            {tags.map(t => (
                                                <button
                                                    key={t}
                                                    type="button"
                                                    onClick={() => setTags(cur => cur.filter(x => x !== t))}
                                                    className="inline-flex min-h-11 items-center rounded-full bg-rp-inset border border-rp-line px-3 text-xs text-rp-ink hover:border-rp-terra md:min-h-0 md:px-2.5 md:py-0.5"
                                                >
                                                    {t} ×
                                                </button>
                                            ))}
                                        </div>
                                    ) : null}
                                    <div className="flex gap-2">
                                        <input
                                            type="text"
                                            value={tagInput}
                                            onChange={e => setTagInput(e.target.value)}
                                            onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTag(); } }}
                                            placeholder="Add tag (e.g. gastronomy, rail)"
                                            className="min-h-11 flex-1 rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink outline-none focus:border-rp-ink md:h-10 md:min-h-0"
                                        />
                                        <button
                                            type="button"
                                            onClick={addTag}
                                            className="min-h-11 rounded-full border border-rp-line bg-rp-surface px-4 text-xs font-medium text-rp-ink hover:bg-rp-inset md:min-h-0 md:px-3.5"
                                        >
                                            Add
                                        </button>
                                    </div>
                                </div>

                                <div>
                                    <label className="block text-xs font-medium text-rp-muted mb-1">Personal notes</label>
                                    <textarea
                                        rows={3}
                                        value={notes}
                                        onChange={e => setNotes(e.target.value)}
                                        placeholder="Private highlights, favorite areas, practical reminders..."
                                        className="w-full rounded-rp-inset border border-rp-line bg-rp-surface p-3 text-sm text-rp-ink outline-none focus:border-rp-ink"
                                    />
                                </div>
                            </div>

                            {item?.wishlistMeta?.fulfilledAt ? (
                                <p className="text-xs text-at-emerald">
                                    Bucket list goal completed on {item.wishlistMeta.fulfilledAt}.
                                </p>
                            ) : null}

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 border-t border-rp-line pt-4">
                                <button
                                    type="button"
                                    onClick={quickLinksMenu[0].onSelect}
                                    className="flex min-h-11 items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-surface px-3.5 text-left text-xs font-medium text-rp-ink hover:bg-rp-inset"
                                >
                                    <span className="flex items-center gap-2">
                                        <MapTrifold size={15} className="text-at-emerald" />
                                        Open in Map
                                    </span>
                                    <ArrowUpRight size={14} className="text-rp-muted" />
                                </button>
                                <button
                                    type="button"
                                    onClick={quickLinksMenu[1].onSelect}
                                    className="flex min-h-11 items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-surface px-3.5 text-left text-xs font-medium text-rp-ink hover:bg-rp-inset"
                                >
                                    <span className="flex items-center gap-2">
                                        <Globe size={15} className="text-at-gold" />
                                        Explore in Trip Studio
                                    </span>
                                    <ArrowUpRight size={14} className="text-rp-muted" />
                                </button>
                            </div>
                        </div>
                    ) : null}

                    {tab === 'regions' && hasRegions ? (
                        <RegionalScratchMap
                            countryCode={code}
                            countryRecord={draftItemProxy}
                            trackedCities={countryCities}
                            onToggleRegion={handleToggleRegion}
                            onAssignAmbiguous={handleAssignAmbiguous}
                        />
                    ) : null}

                    {tab === 'visits' ? (
                        <div className="space-y-5">
                            <VisitEventEditor
                                placeKey={code}
                                placeKind="country"
                                events={visitEvents}
                                residences={residences}
                                onEventsChange={setVisitEvents}
                                onResidencesChange={setResidences}
                            />

                            {/* Past Trips, Flights & Road Trips */}
                            <div className="space-y-2 border-t border-rp-line pt-4">
                                <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">
                                    Past trips, flights &amp; road trips
                                </p>
                                {activity.trips.length + activity.flights.length + activity.roadTrips.length === 0 ? (
                                    <p className="text-xs text-rp-muted">No completed trips or flights linked to {title} yet.</p>
                                ) : (
                                    <ul className="space-y-1.5">
                                        {activity.trips.map(t => (
                                            <li key={t.id} className="flex items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-surface px-3 py-2 text-xs">
                                                <span className="flex items-center gap-2 font-medium text-rp-ink min-w-0">
                                                    <Suitcase size={14} className="text-rp-green shrink-0" />
                                                    <span className="truncate">{t.name || t.location}</span>
                                                </span>
                                                <span className="text-rp-muted shrink-0 rp-tabular">{formatDateRange(t.startDate, t.endDate)}</span>
                                                {onTripClick ? (
                                                    <button type="button" onClick={() => onTripClick(t.id)} className="inline-flex min-h-11 items-center px-2 text-rp-ink hover:underline shrink-0 md:min-h-0 md:px-0">Open</button>
                                                ) : null}
                                            </li>
                                        ))}
                                        {activity.flights.map((f: any) => (
                                            <li key={f.id} className="flex items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-surface px-3 py-2 text-xs">
                                                <span className="flex items-center gap-2 font-medium text-rp-ink min-w-0">
                                                    <Airplane size={14} className="text-rp-sea shrink-0" />
                                                    <span className="truncate">{f.origin} → {f.destination}</span>
                                                </span>
                                                <span className="text-rp-muted shrink-0 rp-tabular">{f.departureDate || 'Undated'}</span>
                                            </li>
                                        ))}
                                        {activity.roadTrips.map((rt: any) => (
                                            <li key={rt.id} className="flex items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-surface px-3 py-2 text-xs">
                                                <span className="flex items-center gap-2 font-medium text-rp-ink min-w-0">
                                                    <Car size={14} className="text-rp-plum shrink-0" />
                                                    <span className="truncate">{rt.name || `${rt.origin} → ${rt.destination}`}</span>
                                                </span>
                                                <span className="text-rp-muted shrink-0 rp-tabular">{rt.date || 'Undated'}</span>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>

                            {/* Strictly Separated Upcoming Travel */}
                            <div className="space-y-2 border-t border-rp-line pt-4">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-xs font-semibold uppercase tracking-wider text-at-upcoming flex items-center gap-1.5">
                                        <Calendar size={13} /> Upcoming travel ({episodeSummary.upcomingCount})
                                    </p>
                                    <span className="text-xs text-rp-muted">Not counted yet</span>
                                </div>
                                {episodeSummary.upcomingCount === 0 ? (
                                    <p className="text-xs text-rp-muted">No upcoming trips scheduled for {title}.</p>
                                ) : (
                                    <ul className="space-y-1.5">
                                        {activity.upcomingTrips.map(t => (
                                            <li key={t.id} className="flex items-center justify-between gap-2 rounded-rp-inset border border-at-upcoming/30 bg-at-upcoming/10 px-3 py-2 text-xs">
                                                <span className="font-medium text-rp-ink truncate">{t.name || t.location}</span>
                                                <span className="rounded-full bg-at-upcoming/20 px-2 py-0.5 text-xs font-semibold text-at-upcoming">
                                                    {formatDateRange(t.startDate, t.endDate)}
                                                </span>
                                            </li>
                                        ))}
                                        {activity.upcomingFlights.map((f: any) => (
                                            <li key={f.id} className="flex items-center justify-between gap-2 rounded-rp-inset border border-at-upcoming/30 bg-at-upcoming/10 px-3 py-2 text-xs">
                                                <span className="font-medium text-rp-ink truncate">Flight: {f.origin} → {f.destination}</span>
                                                <span className="text-at-upcoming font-semibold rp-tabular">{f.departureDate}</span>
                                            </li>
                                        ))}
                                        {activity.upcomingRoadTrips.map((rt: any) => (
                                            <li key={rt.id} className="flex items-center justify-between gap-2 rounded-rp-inset border border-at-upcoming/30 bg-at-upcoming/10 px-3 py-2 text-xs">
                                                <span className="font-medium text-rp-ink truncate">Road trip: {rt.name || rt.destination}</span>
                                                <span className="text-at-upcoming font-semibold rp-tabular">{rt.date}</span>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>

                            {/* Linked records from trips/flights */}
                            {countryEvidence.length > 0 ? (
                                <div className="space-y-2 border-t border-rp-line pt-4">
                                    <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">
                                        Matched records ({countryEvidence.length})
                                    </p>
                                    <ul className="space-y-1.5">
                                        {countryEvidence.map((ev, i) => (
                                            <li
                                                key={`${ev.evidence.fingerprint}_${i}`}
                                                className="flex items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-inset/60 px-3 py-2 text-xs"
                                            >
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5 font-medium text-rp-ink">
                                                        <span className="rounded bg-rp-surface px-1.5 py-0.5 text-xs capitalize border border-rp-line">
                                                            {ev.evidence.sourceKind.replace('_', ' ')}
                                                        </span>
                                                        <span className="truncate">{ev.evidence.label}</span>
                                                    </div>
                                                    <p className="mt-0.5 text-rp-muted truncate">
                                                        {ev.classification === 'confirmed_visit' ? 'Confirmed visit' : ev.classification === 'upcoming' ? 'Upcoming' : 'Transit stop'}
                                                        {ev.evidence.date ? ` · ${ev.evidence.date}` : ' · Date unknown'}
                                                    </p>
                                                </div>
                                                {ev.evidence.tripId && onTripClick ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => onTripClick(ev.evidence.tripId!)}
                                                        className="shrink-0 inline-flex min-h-11 items-center gap-1 rounded-full bg-rp-surface border border-rp-line px-3 text-xs font-medium text-rp-ink hover:border-rp-ink md:min-h-0 md:px-2.5 md:py-1"
                                                    >
                                                        Open <ArrowUpRight size={12} />
                                                    </button>
                                                ) : null}
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            ) : null}
                        </div>
                    ) : null}
                </div>
            ) : null}
        </RpSheet>
    );
};
