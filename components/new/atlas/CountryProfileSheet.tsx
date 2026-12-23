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
import { RpChip, RpSheet, useIsMobile } from '../ui';
import SwipeTabs, { type SwipeTabItem } from '../../kokonutui/swipe-tabs';
import { RpDatePicker } from '../DateFields';
import HoldButton from '../../kokonutui/hold-button';
import ParticleButton from '../../kokonutui/particle-button';
import { STATUS_OPTIONS, toneOf } from './atlasStatus';
import { FlagBadge, ToneChip } from './AtlasParts';
import { RegionalScratchMap } from './RegionalScratchMap';
import { VisitEventEditor } from './VisitEventEditor';
import type { CountryTarget } from './AtlasSheets';
import { cn } from '../../../utils/cn';

type ProfileTab = 'overview' | 'history' | 'log' | 'links';

const MOBILE_STATUS_STYLE: Record<CountryResidenceStatus, { chip: string; icon: string }> = {
    visited: { chip: 'border-rp-green/60 bg-rp-green/15 text-rp-ink', icon: 'text-rp-green' },
    lived_past: { chip: 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink', icon: 'text-rp-ink' },
    lived_current: { chip: 'border-rp-ink/45 bg-rp-ink/10 text-rp-ink', icon: 'text-rp-ink' },
    wishlist: { chip: 'border-at-gold/60 bg-at-gold-soft text-rp-ink', icon: 'text-at-gold' },
    layover: { chip: 'border-rp-muted/60 bg-rp-line/70 text-rp-ink', icon: 'text-rp-muted' },
};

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
    const isMobile = useIsMobile();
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

    return (
        <RpSheet
            open={target !== null}
            onClose={onClose}
            title={title || 'Country'}
            subtitle={sub ? `${sub} · ${code}` : code}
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
                <div className="space-y-5">
                    {/* Editorial Profile Cover Strip */}
                    <div className="rounded-rp-tile border border-rp-line bg-at-passport-bg text-at-passport-ink p-4 space-y-3">
                        <div className="flex items-start justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                                <FlagBadge code={code} />
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-1.5">
                                        <span className="text-xs font-semibold uppercase tracking-widest text-at-gold">
                                            {code}
                                        </span>
                                        {sub ? (
                                            <span className="text-xs opacity-75">· {sub}</span>
                                        ) : null}
                                    </div>
                                    <p className="text-base font-semibold truncate">{title}</p>
                                </div>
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

                        {/* Status + Rating */}
                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-white/10">
                            <div className="flex items-center gap-1.5">
                                <ToneChip tone={previewTone} />
                                {statuses.includes('wishlist') && previewTone !== 'wishlist' ? (
                                    <span className="inline-flex items-center gap-1 rounded-full bg-at-gold/20 px-2.5 py-1 text-xs font-medium text-at-gold">
                                        <Sparkle size={11} /> Revisit wishlist
                                    </span>
                                ) : null}
                            </div>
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

                    {/* Profile KPI Strip */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset px-3 py-2">
                            <p className="text-xs text-rp-muted">First known</p>
                            <p className="text-sm font-semibold text-rp-ink rp-tabular truncate">
                                {episodeSummary.firstKnown ? formatPartialVisitDate(episodeSummary.firstKnown, episodeSummary.firstKnown.length === 4 ? 'year' : episodeSummary.firstKnown.length === 7 ? 'month' : 'day') : 'Unknown'}
                            </p>
                        </div>
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset px-3 py-2">
                            <p className="text-xs text-rp-muted">Last known</p>
                            <p className="text-sm font-semibold text-rp-ink rp-tabular truncate">
                                {episodeSummary.lastKnown ? formatPartialVisitDate(episodeSummary.lastKnown, episodeSummary.lastKnown.length === 4 ? 'year' : episodeSummary.lastKnown.length === 7 ? 'month' : 'day') : 'Unknown'}
                            </p>
                        </div>
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset px-3 py-2">
                            <p className="text-xs text-rp-muted">Visits / Days</p>
                            <p className="text-sm font-semibold text-rp-ink rp-tabular">
                                {episodeSummary.totalEpisodes} {episodeSummary.totalEpisodes === 1 ? 'visit' : 'visits'}
                                {episodeSummary.daysInfo.knownDays > 0 ? ` · ${episodeSummary.daysInfo.knownDays}d` : ''}
                            </p>
                        </div>
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset px-3 py-2">
                            <p className="text-xs text-rp-muted">Subdivisions</p>
                            <p className="text-sm font-semibold text-rp-ink rp-tabular">
                                {regionalSummary?.supported ? `${regionalSummary.visitedCount}/${regionalSummary.total}` : `${countryCities.length} cities`}
                            </p>
                        </div>
                    </div>

                    {/* Status Selector (`visited` can coexist with `wishlist`) */}
                    {(() => {
                        const manualVisitCount = visitEvents.filter(e => !e.id.startsWith('reg_')).length;
                        if (isMobile) {
                            const mobileProfileTabs: SwipeTabItem[] = [
                                { id: 'overview', title: 'Overview' },
                                { id: 'history', title: 'History', badge: manualVisitCount },
                                { id: 'log', title: 'Log' },
                                { id: 'links', title: 'Links' },
                            ];
                            return (
                                <>
                                    <div className="rounded-rp-inset border border-rp-line/70 bg-rp-inset/45 p-3 space-y-2.5">
                                        <div className="flex items-center justify-between gap-2">
                                            <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">Classification</p>
                                            <span className="text-xs text-rp-muted">Multi-select</span>
                                        </div>
                                        <div className="flex flex-wrap gap-2" role="group" aria-label="Classification">
                                            {STATUS_OPTIONS.map(opt => {
                                                const active = statuses.includes(opt.value);
                                                const tone = MOBILE_STATUS_STYLE[opt.value];
                                                return (
                                                    <button
                                                        key={opt.value}
                                                        type="button"
                                                        aria-pressed={active}
                                                        onClick={() => toggleStatus(opt.value)}
                                                        className={cn(
                                                            'inline-flex min-h-11 items-center gap-1.5 rounded-xl border px-3 text-xs font-medium transition-colors duration-150',
                                                            'outline-none focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-1 focus-visible:ring-offset-rp-surface',
                                                            active
                                                                ? tone.chip
                                                                : 'border-rp-line bg-rp-surface text-rp-muted hover:text-rp-ink',
                                                        )}
                                                    >
                                                        <opt.icon size={15} className={active ? tone.icon : 'text-rp-muted'} aria-hidden />
                                                        <span>{opt.label}</span>
                                                        {active ? <Check size={13} weight="bold" className={tone.icon} aria-hidden /> : null}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    </div>

                                    <div className="overflow-x-auto pb-0.5 [scrollbar-width:none]">
                                        <SwipeTabs
                                            items={mobileProfileTabs}
                                            value={tab}
                                            onChange={id => setTab(id as ProfileTab)}
                                            label="Country profile sections"
                                            panels={false}
                                            compact
                                            stretch
                                        />
                                    </div>
                                </>
                            );
                        }
                        return (
                            <>
                                <div className="space-y-1.5">
                                    <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">Classification</p>
                                    <div className="flex flex-wrap gap-1.5">
                                        {STATUS_OPTIONS.map(opt => (
                                            <RpChip
                                                key={opt.value}
                                                selected={statuses.includes(opt.value)}
                                                onClick={() => toggleStatus(opt.value)}
                                            >
                                                {opt.label}
                                            </RpChip>
                                        ))}
                                    </div>
                                </div>

                                {/* Segmented Profile Sections */}
                                <div className="flex flex-wrap gap-1.5 border-b border-rp-line pb-3" role="tablist" aria-label="Country profile sections">
                                    {([
                                        ['overview', 'Overview & Regions'],
                                        ['history', `Visit History (${manualVisitCount})`],
                                        ['log', 'Log & Upcoming'],
                                        ['links', 'Wishlist & Links'],
                                    ] as Array<[ProfileTab, string]>).map(([id, label]) => (
                                        <RpChip key={id} selected={tab === id} onClick={() => setTab(id)}>
                                            {label}
                                        </RpChip>
                                    ))}
                                </div>
                            </>
                        );
                    })()}

                    {tab === 'overview' ? (
                        <div className="space-y-5">
                            <RegionalScratchMap
                                countryCode={code}
                                countryRecord={draftItemProxy}
                                trackedCities={countryCities}
                                onToggleRegion={handleToggleRegion}
                                onAssignAmbiguous={handleAssignAmbiguous}
                            />

                            {/* Tracked Cities inside Country */}
                            <div className="space-y-2 border-t border-rp-line pt-4">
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
                                        Primary first-known date (optional)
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
                        </div>
                    ) : null}

                    {tab === 'history' ? (
                        <div className="space-y-5">
                            <VisitEventEditor
                                placeKey={code}
                                placeKind="country"
                                events={visitEvents}
                                residences={residences}
                                onEventsChange={setVisitEvents}
                                onResidencesChange={setResidences}
                            />

                            {/* Derived Evidence Attribution (`A20-016`, `AT-05`) */}
                            <div className="space-y-2 border-t border-rp-line pt-4">
                                <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">
                                    Evidence from Trips, Stays &amp; Transport ({countryEvidence.length})
                                </p>
                                {countryEvidence.length === 0 ? (
                                    <p className="text-xs text-rp-muted">
                                        No derived evidence links matched for {title}.
                                    </p>
                                ) : (
                                    <ul className="space-y-1.5">
                                        {countryEvidence.map((ev, i) => (
                                            <li
                                                key={`${ev.evidence.fingerprint}_${i}`}
                                                className="flex items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-inset px-3 py-2 text-xs"
                                            >
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5 font-medium text-rp-ink">
                                                        <span className="rounded bg-rp-surface px-1.5 py-0.5 text-xs capitalize border border-rp-line">
                                                            {ev.evidence.sourceKind.replace('_', ' ')}
                                                        </span>
                                                        <span className="truncate">{ev.evidence.label}</span>
                                                    </div>
                                                    <p className="mt-0.5 text-rp-muted truncate">
                                                        {ev.classification.replace('_', ' ')} · {ev.evidence.reason}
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
                                )}
                            </div>
                        </div>
                    ) : null}

                    {tab === 'log' ? (
                        <div className="space-y-5">
                            {/* Historical Activity */}
                            <div className="space-y-2">
                                <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">
                                    Past Trips, Flights &amp; Road Trips
                                </p>
                                {activity.trips.length + activity.flights.length + activity.roadTrips.length === 0 ? (
                                    <p className="text-xs text-rp-muted">No completed travel records match {title} yet.</p>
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

                            {/* Strictly Separated Upcoming Travel (`AT-01`, `AT-02`) */}
                            <div className="space-y-2 border-t border-rp-line pt-4">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-xs font-semibold uppercase tracking-wider text-at-upcoming flex items-center gap-1.5">
                                        <Calendar size={13} /> Upcoming Scheduled Travel ({episodeSummary.upcomingCount})
                                    </p>
                                    <span className="text-xs text-rp-muted">Not counted as visited</span>
                                </div>
                                {episodeSummary.upcomingCount === 0 ? (
                                    <p className="text-xs text-rp-muted">No upcoming trips or flights scheduled for {title}.</p>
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
                                                <span className="font-medium text-rp-ink truncate">Overland: {rt.name || rt.destination}</span>
                                                <span className="text-at-upcoming font-semibold rp-tabular">{rt.date}</span>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        </div>
                    ) : null}

                    {tab === 'links' ? (
                        <div className="space-y-4">
                            <div className="rounded-rp-inset border border-rp-line bg-rp-inset p-3.5 space-y-1.5">
                                <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">
                                    Wishlist &amp; Return Intent
                                </p>
                                <p className="text-sm text-rp-ink">
                                    {statuses.includes('wishlist')
                                        ? statuses.includes('visited')
                                            ? `${title} is marked both Visited and on your Return Wishlist.`
                                            : `${title} is saved to your Bucket List.`
                                        : `Toggle "Wishlist" above to add or keep ${title} as an aspiration or return trip.`}
                                </p>
                                {item?.wishlistMeta?.fulfilledAt ? (
                                    <p className="text-xs text-at-emerald">
                                        Original wishlist goal fulfilled on {item.wishlistMeta.fulfilledAt} (lineage preserved).
                                    </p>
                                ) : null}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <button
                                    type="button"
                                    onClick={() => {
                                        onClose();
                                        if (onNavigate) onNavigate(`/map?country=${encodeURIComponent(code)}`);
                                        else window.location.assign(`/map?country=${encodeURIComponent(code)}`);
                                    }}
                                    className="flex min-h-12 items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-surface px-4 py-3 text-left text-sm font-medium text-rp-ink hover:border-rp-ink"
                                >
                                    <span className="flex items-center gap-2">
                                        <MapTrifold size={16} className="text-at-emerald" />
                                        Open in Map
                                    </span>
                                    <ArrowUpRight size={15} className="text-rp-muted" />
                                </button>
                                <button
                                    type="button"
                                    onClick={() => {
                                        onClose();
                                        if (onNavigate) onNavigate(`/studio?q=${encodeURIComponent(title)}`);
                                        else window.location.assign(`/studio?q=${encodeURIComponent(title)}`);
                                    }}
                                    className="flex min-h-12 items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-surface px-4 py-3 text-left text-sm font-medium text-rp-ink hover:border-rp-ink"
                                >
                                    <span className="flex items-center gap-2">
                                        <Globe size={16} className="text-at-gold" />
                                        Explore in Trip Studio
                                    </span>
                                    <ArrowUpRight size={15} className="text-rp-muted" />
                                </button>
                            </div>
                        </div>
                    ) : null}
                </div>
            ) : null}
        </RpSheet>
    );
};
