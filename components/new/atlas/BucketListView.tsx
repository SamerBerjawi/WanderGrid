import React, { useEffect, useMemo, useState } from 'react';
import {
    ArrowUpRight, Calendar, Carousel, Check, Compass, CurrencyDollar,
    Globe, List, MapPin, PencilSimple, Plus, Sparkle, SquaresFour, Suitcase, Users,
} from '../../ui/hugeicons';
import {
    type AtlasPlaceKind,
    type AtlasWishlistLifecycle,
    type AtlasWishlistMeta,
    type VisitedItem,
    getResidenceStatuses,
} from '../../../types';
import { canonicalCountryName, normalizeCountryCode } from '../../../services/countryRegistry';
import type { AtlasData } from '../../../hooks/useAtlasData';
import { RpChip, RpEmpty, RpSheet } from '../ui';
import { WishlistPanel } from './WishlistPanel';
import { FlagBadge } from './AtlasParts';
import { cn } from '../../../utils/cn';

export type DeckViewMode = 'deck' | 'grid' | 'list';

export const KIND_LABELS: Record<AtlasPlaceKind, string> = {
    country: 'Country',
    region: 'Region',
    city: 'City',
    poi: 'Point of Interest',
    group: 'Cross-border Group',
};

export const LIFECYCLE_LABELS: Record<AtlasWishlistLifecycle, string> = {
    saved: 'Saved',
    roadmap: 'On Roadmap',
    planned: 'Trip Linked',
    fulfilled: 'Fulfilled',
    archived: 'Archived',
};

const PRIORITY_BADGE: Record<'high' | 'medium' | 'low', string> = {
    high: 'bg-rp-terra/15 text-rp-terra border-rp-terra/30',
    medium: 'bg-at-gold-soft text-at-gold border-at-gold/30',
    low: 'bg-rp-inset text-rp-muted border-rp-line',
};

export interface BucketListViewProps {
    data: AtlasData;
    query: string;
    onOpenCountry: (item: VisitedItem) => void;
    onAddCountryWishlist: () => void;
    onTripClick?: (tripId: string) => void;
    onNavigate?: (path: string) => void;
    viewMode?: DeckViewMode;
    onViewModeChange?: (m: DeckViewMode) => void;
    kindFilter?: 'all' | AtlasPlaceKind;
    onKindFilterChange?: (k: 'all' | AtlasPlaceKind) => void;
    lifecycleFilter?: 'all' | AtlasWishlistLifecycle;
    onLifecycleFilterChange?: (l: 'all' | AtlasWishlistLifecycle) => void;
    /** When true, viewMode/kind/lifecycle and create actions are driven by the parent toolbar. */
    hideControls?: boolean;
    /** Increment to open the non-country goal editor from the parent header/menu. */
    createSignal?: number;
}

export const BucketListView: React.FC<BucketListViewProps> = ({
    data,
    query,
    onOpenCountry,
    onAddCountryWishlist,
    onTripClick,
    onNavigate,
    viewMode: viewModeProp,
    onViewModeChange,
    kindFilter: kindFilterProp,
    onKindFilterChange,
    lifecycleFilter: lifecycleFilterProp,
    onLifecycleFilterChange,
    hideControls = false,
    createSignal = 0,
}) => {
    const [innerViewMode, setInnerViewMode] = useState<DeckViewMode>('grid');
    const [innerKindFilter, setInnerKindFilter] = useState<'all' | AtlasPlaceKind>('all');
    const [innerLifecycleFilter, setInnerLifecycleFilter] = useState<'all' | AtlasWishlistLifecycle>('all');
    const viewMode = viewModeProp ?? innerViewMode;
    const setViewMode = (m: DeckViewMode) => { setInnerViewMode(m); onViewModeChange?.(m); };
    const kindFilter = kindFilterProp ?? innerKindFilter;
    const setKindFilter = (k: 'all' | AtlasPlaceKind) => { setInnerKindFilter(k); onKindFilterChange?.(k); };
    const lifecycleFilter = lifecycleFilterProp ?? innerLifecycleFilter;
    const setLifecycleFilter = (l: 'all' | AtlasWishlistLifecycle) => { setInnerLifecycleFilter(l); onLifecycleFilterChange?.(l); };
    const [editingItem, setEditingItem] = useState<VisitedItem | null>(null);
    const [creatingNew, setCreatingNew] = useState(false);

    useEffect(() => {
        if (createSignal > 0) openEditor(null);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [createSignal]);

    // Editor form state for WishlistMeta / non-country Bucket entries
    const [draftKind, setDraftKind] = useState<AtlasPlaceKind>('city');
    const [draftName, setDraftName] = useState('');
    const [draftCountryCode, setDraftCountryCode] = useState('');
    const [draftPriority, setDraftPriority] = useState<'high' | 'medium' | 'low'>('medium');
    const [draftYear, setDraftYear] = useState('');
    const [draftWindow, setDraftWindow] = useState('');
    const [draftDuration, setDraftDuration] = useState('');
    const [draftBudget, setDraftBudget] = useState('');
    const [draftCurrency, setDraftCurrency] = useState('USD');
    const [draftLifecycle, setDraftLifecycle] = useState<AtlasWishlistLifecycle>('saved');
    const [draftTravelers, setDraftTravelers] = useState<string[]>([]);
    const [draftTripIds, setDraftTripIds] = useState<string[]>([]);
    const [draftExperiences, setDraftExperiences] = useState('');
    const [draftNotes, setDraftNotes] = useState('');
    const [saving, setSaving] = useState(false);

    const openEditor = (item: VisitedItem | null) => {
        setEditingItem(item);
        setCreatingNew(item === null);
        const meta: AtlasWishlistMeta = item?.wishlistMeta || { lifecycle: 'saved' };
        setDraftKind(item?.entityKind || (item?.type === 'country' ? 'country' : 'city'));
        setDraftName(item?.name || '');
        setDraftCountryCode(item?.type === 'country' ? item.code : (item?.countryCode || ''));
        setDraftPriority(meta.priority || 'medium');
        setDraftYear(meta.targetYear ? String(meta.targetYear) : '');
        setDraftWindow(meta.targetWindow || '');
        setDraftDuration(meta.durationDays ? String(meta.durationDays) : '');
        setDraftBudget(meta.budgetAmount !== undefined ? String(meta.budgetAmount) : '');
        setDraftCurrency(meta.budgetCurrency || 'USD');
        setDraftLifecycle(meta.lifecycle || 'saved');
        setDraftTravelers(meta.intendedTravelers || []);
        setDraftTripIds(meta.linkedTripIds || []);
        setDraftExperiences((meta.linkedExperiences || []).join(', '));
        setDraftNotes(meta.notes || item?.notes || '');
    };

    const items = useMemo(() => {
        const needle = query.trim().toLowerCase();
        return data.bucketItems.filter(item => {
            const k: AtlasPlaceKind = item.entityKind || (item.type === 'country' ? 'country' : 'city');
            if (kindFilter !== 'all' && k !== kindFilter) return false;
            const lc: AtlasWishlistLifecycle = item.wishlistMeta?.lifecycle || 'saved';
            if (lifecycleFilter !== 'all' && lc !== lifecycleFilter) return false;
            if (!needle) return true;
            return (
                item.name.toLowerCase().includes(needle)
                || (item.code || '').toLowerCase().includes(needle)
                || (item.countryName || '').toLowerCase().includes(needle)
                || (item.wishlistMeta?.notes || '').toLowerCase().includes(needle)
            );
        });
    }, [data.bucketItems, kindFilter, lifecycleFilter, query]);

    const saveMeta = async () => {
        const name = draftName.trim();
        if (!name && !editingItem) return;
        setSaving(true);
        try {
            const meta: AtlasWishlistMeta = {
                ...(editingItem?.wishlistMeta || {}),
                priority: draftPriority,
                ...(draftYear ? { targetYear: Number(draftYear) } : { targetYear: undefined }),
                ...(draftWindow.trim() ? { targetWindow: draftWindow.trim() } : { targetWindow: undefined }),
                ...(draftDuration ? { durationDays: Number(draftDuration) } : { durationDays: undefined }),
                ...(draftBudget ? { budgetAmount: Number(draftBudget), budgetCurrency: draftCurrency || 'USD' } : { budgetAmount: undefined }),
                intendedTravelers: draftTravelers,
                linkedTripIds: draftTripIds,
                linkedExperiences: draftExperiences.split(',').map(s => s.trim()).filter(Boolean),
                lifecycle: draftTripIds.length > 0 && (draftLifecycle === 'saved' || draftLifecycle === 'roadmap')
                    ? 'planned'
                    : draftLifecycle,
                notes: draftNotes.trim() || undefined,
                revisitIntent: editingItem ? getResidenceStatuses(editingItem).some(s => s === 'visited' || s.startsWith('lived_')) : false,
                createdAt: editingItem?.wishlistMeta?.createdAt || new Date().toISOString().slice(0, 10),
            };

            if (editingItem) {
                const updated: VisitedItem = {
                    ...editingItem,
                    entityKind: editingItem.entityKind || (editingItem.type === 'country' ? 'country' : draftKind),
                    notes: draftNotes.trim() || editingItem.notes,
                    wishlistMeta: meta,
                };
                await data.saveRawItem(updated, true);
            } else {
                const cc = normalizeCountryCode(draftCountryCode || '');
                const cleanKind = draftKind;
                const isCountry = cleanKind === 'country' && cc && cc !== 'XX';
                const id = isCountry
                    ? `country_${cc}`
                    : `wish_${cleanKind}_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 32)}_${Date.now().toString(36)}`;
                const record: VisitedItem = {
                    id,
                    type: isCountry ? 'country' : 'city',
                    entityKind: cleanKind,
                    code: isCountry ? cc : name,
                    name: isCountry ? canonicalCountryName(cc, name) : name,
                    ...(cc && cc !== 'XX' ? { countryCode: cc, countryName: canonicalCountryName(cc) } : {}),
                    residenceStatus: 'wishlist',
                    residenceStatuses: ['wishlist'],
                    isManual: true,
                    notes: draftNotes.trim() || undefined,
                    wishlistMeta: meta,
                };
                await data.saveRawItem(record, false);
            }
            setEditingItem(null);
            setCreatingNew(false);
        } finally {
            setSaving(false);
        }
    };

    const toggleTripLink = (tripId: string) => {
        setDraftTripIds(cur => cur.includes(tripId) ? cur.filter(x => x !== tripId) : [...cur, tripId]);
    };

    const toggleTraveler = (id: string) => {
        setDraftTravelers(cur => cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id]);
    };

    return (
        <div className="space-y-4">
            {!hideControls ? (
                <>
                    {/* Toolbar: View modes & Quick Adds */}
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex flex-wrap items-center gap-1.5">
                            {([
                                ['grid', 'Grid', SquaresFour],
                                ['list', 'List', List],
                                ['deck', 'Card deck', Carousel],
                            ] as const).map(([m, label, IconC]) => (
                                <RpChip key={m} selected={viewMode === m} onClick={() => setViewMode(m)}>
                                    <IconC size={13} className="inline mr-1" />{label}
                                </RpChip>
                            ))}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                            <button
                                type="button"
                                onClick={onAddCountryWishlist}
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-rp-line bg-rp-surface px-3.5 text-xs font-medium text-rp-ink hover:bg-rp-inset"
                            >
                                <Globe size={14} /> Add country
                            </button>
                            <button
                                type="button"
                                onClick={() => openEditor(null)}
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-rp-ink px-4 text-xs font-semibold text-rp-on-ink hover:bg-rp-ink/90"
                            >
                                <Plus size={14} /> Add city / region / group
                            </button>
                        </div>
                    </div>

                    {/* Kind & Lifecycle Filters */}
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-surface/60 px-3 py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by place type">
                            <RpChip selected={kindFilter === 'all'} onClick={() => setKindFilter('all')}>All kinds</RpChip>
                            {(['country', 'region', 'city', 'poi', 'group'] as AtlasPlaceKind[]).map(k => (
                                <RpChip key={k} selected={kindFilter === k} onClick={() => setKindFilter(k)}>
                                    {KIND_LABELS[k]}
                                </RpChip>
                            ))}
                        </div>
                        <select
                            aria-label="Filter by lifecycle stage"
                            value={lifecycleFilter}
                            onChange={e => setLifecycleFilter(e.target.value as 'all' | AtlasWishlistLifecycle)}
                            className="h-9 rounded-full border border-rp-line bg-rp-surface px-3 text-xs font-medium text-rp-ink"
                        >
                            <option value="all">All lifecycle stages</option>
                            {(Object.keys(LIFECYCLE_LABELS) as AtlasWishlistLifecycle[]).map(s => (
                                <option key={s} value={s}>{LIFECYCLE_LABELS[s]}</option>
                            ))}
                        </select>
                    </div>
                </>
            ) : null}

            {items.length === 0 ? (
                <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">
                    <RpEmpty
                        title={query ? 'Nothing on your bucket list matches' : 'No bucket list entries yet'}
                        action={!query ? (
                            <button
                                type="button"
                                onClick={() => openEditor(null)}
                                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-rp-ink px-4 text-xs font-semibold text-rp-on-ink"
                            >
                                <Plus size={14} /> Add first aspiration
                            </button>
                        ) : undefined}
                    >
                        Track countries, regions, cities, landmarks, or multi-country journeys with target windows, budgets, and linked trips.
                    </RpEmpty>
                </div>
            ) : viewMode === 'deck' ? (
                <WishlistPanel
                    items={items.filter(i => i.type === 'country')}
                    onOpen={onOpenCountry}
                    onPromote={item => void data.promote(item)}
                />
            ) : viewMode === 'list' ? (
                <div className="rounded-rp-card bg-rp-surface rp-shadow-rest divide-y divide-rp-line overflow-hidden">
                    {items.map(item => {
                        const meta = item.wishlistMeta;
                        const kind: AtlasPlaceKind = item.entityKind || (item.type === 'country' ? 'country' : 'city');
                        const isAlsoVisited = getResidenceStatuses(item).some(s => s === 'visited' || s.startsWith('lived_'));
                        return (
                            <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-rp-inset/40">
                                <div className="flex items-center gap-3 min-w-0">
                                    {item.type === 'country'
                                        ? <FlagBadge code={item.code} />
                                        : <span className="size-10 rounded-xl bg-rp-inset flex items-center justify-center text-rp-muted shrink-0"><MapPin size={16} /></span>}
                                    <div className="min-w-0">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="font-semibold text-sm text-rp-ink truncate">{item.name}</span>
                                            <span className="rounded-full bg-rp-inset px-2 py-0.5 text-xs text-rp-muted">{KIND_LABELS[kind]}</span>
                                            {isAlsoVisited ? (
                                                <span className="rounded-full bg-at-emerald/15 px-2 py-0.5 text-xs font-medium text-at-emerald">Return aspiration</span>
                                            ) : null}
                                            {meta?.priority ? (
                                                <span className={cn('rounded-full border px-2 py-0.5 text-xs font-medium capitalize', PRIORITY_BADGE[meta.priority])}>
                                                    {meta.priority}
                                                </span>
                                            ) : null}
                                        </div>
                                        <p className="text-xs text-rp-muted truncate">
                                            {[
                                                meta?.lifecycle && meta.lifecycle !== 'saved' ? LIFECYCLE_LABELS[meta.lifecycle] : null,
                                                meta?.targetYear ? `Target ${meta.targetYear}` : null,
                                                meta?.targetWindow ? `(${meta.targetWindow})` : null,
                                                meta?.linkedTripIds?.length ? `${meta.linkedTripIds.length} linked trip(s)` : null,
                                            ].filter(Boolean).join(' · ') || 'No target date'}
                                        </p>
                                    </div>
                                </div>
                                <div className="flex items-center gap-1.5 shrink-0">
                                    <button type="button" onClick={() => openEditor(item)} className="rounded-full border border-rp-line bg-rp-surface px-3 py-1.5 text-xs font-medium text-rp-ink hover:bg-rp-inset">
                                        Plan &amp; details
                                    </button>
                                    {!isAlsoVisited ? (
                                        <button type="button" onClick={() => void data.promote(item)} className="rounded-full bg-at-emerald/15 px-3 py-1.5 text-xs font-semibold text-at-emerald hover:bg-at-emerald/25">
                                            Mark visited
                                        </button>
                                    ) : null}
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {items.map(item => {
                        const meta = item.wishlistMeta;
                        const kind: AtlasPlaceKind = item.entityKind || (item.type === 'country' ? 'country' : 'city');
                        const isAlsoVisited = getResidenceStatuses(item).some(s => s === 'visited' || s.startsWith('lived_'));
                        return (
                            <article key={item.id} className="rounded-rp-card bg-rp-surface p-4 rp-shadow-rest flex flex-col justify-between gap-3">
                                <div className="space-y-2.5">
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="flex items-center gap-2.5 min-w-0">
                                            {item.type === 'country'
                                                ? <FlagBadge code={item.code} />
                                                : <span className="size-10 rounded-xl bg-rp-inset flex items-center justify-center text-rp-ink shrink-0"><Compass size={16} /></span>}
                                            <div className="min-w-0">
                                                <button
                                                    type="button"
                                                    onClick={() => item.type === 'country' ? onOpenCountry(item) : openEditor(item)}
                                                    className="font-semibold text-sm text-rp-ink hover:underline truncate block max-w-full text-left"
                                                >
                                                    {item.name}
                                                </button>
                                                <p className="text-xs text-rp-muted">{KIND_LABELS[kind]}{item.countryName && item.type !== 'country' ? ` · ${item.countryName}` : ''}</p>
                                            </div>
                                        </div>
                                        {meta?.priority ? (
                                            <span className={cn('rounded-full border px-2 py-0.5 text-xs font-medium capitalize shrink-0', PRIORITY_BADGE[meta.priority])}>
                                                {meta.priority}
                                            </span>
                                        ) : null}
                                    </div>

                                    <div className="flex flex-wrap gap-1.5 text-xs">
                                        {meta?.lifecycle && meta.lifecycle !== 'saved' ? (
                                            <span className="rounded-full bg-rp-inset px-2.5 py-0.5 font-medium text-rp-ink">
                                                {LIFECYCLE_LABELS[meta.lifecycle]}
                                            </span>
                                        ) : null}
                                        {isAlsoVisited ? (
                                            <span className="rounded-full bg-at-emerald/15 px-2.5 py-0.5 font-medium text-at-emerald">
                                                Visited + Return
                                            </span>
                                        ) : null}
                                        {meta?.targetYear || meta?.targetWindow ? (
                                            <span className="inline-flex items-center gap-1 rounded-full bg-rp-inset px-2.5 py-0.5 text-rp-muted rp-tabular">
                                                <Calendar size={11} />
                                                {[meta.targetWindow, meta.targetYear].filter(Boolean).join(' ')}
                                            </span>
                                        ) : null}
                                        {meta?.durationDays ? (
                                            <span className="rounded-full bg-rp-inset px-2.5 py-0.5 text-rp-muted rp-tabular">
                                                {meta.durationDays}d
                                            </span>
                                        ) : null}
                                        {meta?.budgetAmount ? (
                                            <span className="inline-flex items-center gap-0.5 rounded-full bg-rp-inset px-2.5 py-0.5 text-rp-muted rp-tabular">
                                                <CurrencyDollar size={11} />
                                                {meta.budgetAmount} {meta.budgetCurrency || 'USD'}
                                            </span>
                                        ) : null}
                                    </div>

                                    {meta?.notes || item.notes ? (
                                        <p className="text-xs text-rp-muted line-clamp-2">{meta?.notes || item.notes}</p>
                                    ) : null}

                                    {meta?.linkedTripIds && meta.linkedTripIds.length > 0 ? (
                                        <div className="flex flex-wrap gap-1">
                                            {meta.linkedTripIds.map(tid => {
                                                const trip = data.trips.find(t => t.id === tid);
                                                return (
                                                    <button
                                                        key={tid}
                                                        type="button"
                                                        onClick={() => onTripClick?.(tid)}
                                                        className="inline-flex items-center gap-1 rounded-full bg-at-upcoming/15 px-2.5 py-0.5 text-xs font-medium text-at-upcoming hover:underline"
                                                    >
                                                        <Suitcase size={11} />
                                                        {trip?.name || 'Linked trip'}
                                                    </button>
                                                );
                                            })}
                                        </div>
                                    ) : null}
                                </div>

                                <div className="flex items-center justify-between gap-2 pt-2 border-t border-rp-line">
                                    <button
                                        type="button"
                                        onClick={() => openEditor(item)}
                                        className="inline-flex items-center gap-1 text-xs font-medium text-rp-ink hover:underline"
                                    >
                                        <PencilSimple size={13} /> Edit goal
                                    </button>
                                    <div className="flex items-center gap-1.5">
                                        <button
                                            type="button"
                                            onClick={() => onNavigate ? onNavigate(`/studio?q=${encodeURIComponent(item.name)}`) : window.location.assign(`/studio?q=${encodeURIComponent(item.name)}`)}
                                            className="inline-flex items-center gap-1 rounded-full border border-rp-line px-2.5 py-1 text-xs text-rp-muted hover:text-rp-ink"
                                            title="Open read-only inspiration in Trip Studio"
                                        >
                                            Studio <ArrowUpRight size={11} />
                                        </button>
                                        {!isAlsoVisited ? (
                                            <button
                                                type="button"
                                                onClick={() => void data.promote(item)}
                                                className="inline-flex items-center gap-1 rounded-full bg-at-emerald/15 px-2.5 py-1 text-xs font-semibold text-at-emerald hover:bg-at-emerald/25"
                                            >
                                                <Check size={12} /> Visited
                                            </button>
                                        ) : null}
                                    </div>
                                </div>
                            </article>
                        );
                    })}
                </div>
            )}

            {/* Bucket Item / WishlistMeta Editor Sheet */}
            <RpSheet
                open={creatingNew || editingItem !== null}
                onClose={() => { setCreatingNew(false); setEditingItem(null); }}
                title={editingItem ? `Bucket Goal: ${editingItem.name}` : 'New Bucket List Goal'}
                subtitle={editingItem ? KIND_LABELS[editingItem.entityKind || (editingItem.type === 'country' ? 'country' : 'city')] : 'Countries, regions, cities, POIs or cross-border groups'}
                width={520}
                footer={
                    <div className="flex items-center justify-between w-full">
                        <button
                            type="button"
                            onClick={() => { setCreatingNew(false); setEditingItem(null); }}
                            className="rounded-full px-4 py-2 text-xs font-medium text-rp-muted hover:text-rp-ink"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            disabled={saving || (!editingItem && !draftName.trim())}
                            onClick={saveMeta}
                            className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-at-emerald px-5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-40"
                        >
                            <Check size={14} /> {saving ? 'Saving...' : 'Save bucket goal'}
                        </button>
                    </div>
                }
            >
                <div className="space-y-4">
                    {creatingNew ? (
                        <>
                            <div>
                                <label className="block text-xs font-medium text-rp-muted mb-1">Place or group kind</label>
                                <div className="flex flex-wrap gap-1.5">
                                    {(['region', 'city', 'poi', 'group', 'country'] as AtlasPlaceKind[]).map(k => (
                                        <RpChip key={k} selected={draftKind === k} onClick={() => setDraftKind(k)}>
                                            {KIND_LABELS[k]}
                                        </RpChip>
                                    ))}
                                </div>
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                                <div className="sm:col-span-2">
                                    <label className="block text-xs font-medium text-rp-muted mb-1">Name</label>
                                    <input
                                        type="text"
                                        value={draftName}
                                        onChange={e => setDraftName(e.target.value)}
                                        placeholder={draftKind === 'group' ? 'e.g. Trans-Siberian or Benelux Loop' : 'e.g. Hokkaido or Oaxaca'}
                                        className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-medium text-rp-muted mb-1">Country code (ISO)</label>
                                    <input
                                        type="text"
                                        value={draftCountryCode}
                                        onChange={e => setDraftCountryCode(e.target.value.toUpperCase())}
                                        placeholder="JP / XX"
                                        maxLength={8}
                                        className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink uppercase"
                                    />
                                </div>
                            </div>
                        </>
                    ) : null}

                    <div className="grid grid-cols-2 gap-2.5">
                        <div>
                            <label className="block text-xs font-medium text-rp-muted mb-1">Priority</label>
                            <select value={draftPriority} onChange={e => setDraftPriority(e.target.value as any)} className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink">
                                <option value="high">High priority</option>
                                <option value="medium">Medium priority</option>
                                <option value="low">Someday / Low</option>
                            </select>
                        </div>
                        <div>
                            <label className="block text-xs font-medium text-rp-muted mb-1">Lifecycle status</label>
                            <select value={draftLifecycle} onChange={e => setDraftLifecycle(e.target.value as AtlasWishlistLifecycle)} className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink">
                                {(Object.keys(LIFECYCLE_LABELS) as AtlasWishlistLifecycle[]).map(s => (
                                    <option key={s} value={s}>{LIFECYCLE_LABELS[s]}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                        <div>
                            <label className="block text-xs font-medium text-rp-muted mb-1">Target year</label>
                            <input type="number" min={2024} max={2100} placeholder="2027" value={draftYear} onChange={e => setDraftYear(e.target.value)} className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink" />
                        </div>
                        <div>
                            <label className="block text-xs font-medium text-rp-muted mb-1">Season / window</label>
                            <input type="text" placeholder="Autumn" value={draftWindow} onChange={e => setDraftWindow(e.target.value)} className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink" />
                        </div>
                        <div>
                            <label className="block text-xs font-medium text-rp-muted mb-1">Ideal days</label>
                            <input type="number" min={1} max={365} placeholder="10" value={draftDuration} onChange={e => setDraftDuration(e.target.value)} className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink" />
                        </div>
                    </div>

                    <div className="grid grid-cols-3 gap-2.5">
                        <div className="col-span-2">
                            <label className="block text-xs font-medium text-rp-muted mb-1">Estimated budget</label>
                            <input type="number" min={0} placeholder="2500" value={draftBudget} onChange={e => setDraftBudget(e.target.value)} className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink" />
                        </div>
                        <div>
                            <label className="block text-xs font-medium text-rp-muted mb-1">Currency</label>
                            <input type="text" value={draftCurrency} onChange={e => setDraftCurrency(e.target.value.toUpperCase())} maxLength={6} className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink uppercase" />
                        </div>
                    </div>

                    {data.members.length > 0 ? (
                        <div>
                            <label className="block text-xs font-medium text-rp-muted mb-1 flex items-center gap-1">
                                <Users size={12} /> Intended travelers
                            </label>
                            <div className="flex flex-wrap gap-1.5">
                                {data.members.map(m => (
                                    <RpChip key={m.id} selected={draftTravelers.includes(m.id)} onClick={() => toggleTraveler(m.id)}>
                                        {m.name}
                                    </RpChip>
                                ))}
                            </div>
                        </div>
                    ) : null}

                    {data.trips.length > 0 ? (
                        <div>
                            <label className="block text-xs font-medium text-rp-muted mb-1 flex items-center gap-1">
                                <Suitcase size={12} /> Link planned or roadmap trips (keeps goal until visited)
                            </label>
                            <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                                {data.trips.map(t => (
                                    <RpChip key={t.id} selected={draftTripIds.includes(t.id)} onClick={() => toggleTripLink(t.id)}>
                                        {t.name || t.location}
                                    </RpChip>
                                ))}
                            </div>
                        </div>
                    ) : null}

                    <div>
                        <label className="block text-xs font-medium text-rp-muted mb-1 flex items-center gap-1">
                            <Sparkle size={12} /> Linked experiences (comma separated)
                        </label>
                        <input
                            type="text"
                            value={draftExperiences}
                            onChange={e => setDraftExperiences(e.target.value)}
                            placeholder="Cherry blossom trail, Overnight sleeper train"
                            className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink"
                        />
                    </div>

                    <div>
                        <label className="block text-xs font-medium text-rp-muted mb-1">Motivation &amp; notes</label>
                        <textarea
                            rows={3}
                            value={draftNotes}
                            onChange={e => setDraftNotes(e.target.value)}
                            placeholder="Why this place is on your list..."
                            className="w-full rounded-rp-inset border border-rp-line bg-rp-surface p-3 text-sm text-rp-ink"
                        />
                    </div>
                </div>
            </RpSheet>
        </div>
    );
};
