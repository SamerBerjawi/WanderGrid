import React, { useEffect, useMemo, useState } from 'react';
import { COUNTING_STANDARDS } from '../../utils/atlasStandards';
import { computeNonOverlappingDuration } from '../../utils/atlasVisitEngine';
import { AtlasCountingStandardId, AtlasPlaceKind, AtlasWishlistLifecycle, VisitedItem, getResidenceStatuses } from '../../types';
import { useAtlasData } from '../../hooks/useAtlasData';
import { groupByRegion, regionOf, resolveCityText } from '../../utils/atlasModel';
import { normalizeCountryCode } from '../../services/countryRegistry';
import { toast } from '../../services/toast';
import { formatDate, formatDateRange } from '../../utils/formatters';
import ScrollIndex from '../../components/kokonutui/scroll-index';
import MomentumRail, { type RailItem } from '../../components/kokonutui/momentum-rail';
import {
    ActiveFilterChips,
    DismissibleNotice,
    FilterControl,
    FilterOptionGroup,
    FilterSection,
    InfoPopover,
    OverflowMenu,
    PrimaryButton,
    SegmentedControl,
    SelectMenu,
    type ActiveFilterChip,
    type OverflowMenuItem,
} from '../../components/new/controls';
import { CityQuickAddSheet } from '../../components/new/atlas/AtlasSheets';
import { FindNamesSheet } from '../../components/new/atlas/NamePlaceSheets';
import { RpEmpty } from '../../components/new/ui';
import { MobileNavBar } from '../../components/new/mobile/MobileNavBar';
import { AtlasMap, type AtlasMapMode, type CountryMapMetric } from '../../components/new/atlas/AtlasMap';
import { CityTile, CountryTile, FlagArt, RegionHeading, RpChipLabel, RpKpi } from '../../components/new/atlas/AtlasParts';
import { AddCountrySheet, CitySheet, ScanSheet, type CountryTarget } from '../../components/new/atlas/AtlasSheets';
import { CountryProfileSheet } from '../../components/new/atlas/CountryProfileSheet';
import { BucketListView, KIND_LABELS, LIFECYCLE_LABELS, type DeckViewMode } from '../../components/new/atlas/BucketListView';
import { CollectionsExplorer } from '../../components/new/atlas/CollectionsExplorer';
import { TravelPassportView } from '../../components/new/atlas/TravelPassportView';
import { HistoricalAtlasPanel } from '../../components/new/atlas/HistoricalAtlasPanel';
import { InsightsFamilyView } from '../../components/new/atlas/InsightsFamilyView';
import { DataQualityCenter } from '../../components/new/atlas/DataQualityCenter';
import { AchievementsSheet } from '../../components/new/atlas/AchievementsSheet';
import { useAchievements } from '../../hooks/useAchievements';
import { MergeDrawer } from '../../components/new/atlas/MergeDrawer';
import { usePlaces } from '../../hooks/usePlaces';
import { PlacesPanel } from '../../components/new/places/PlacesPanel';
import { PlaceSheet } from '../../components/new/places/PlaceSheet';
import { PlacePickerSheet } from '../../components/new/places/PlacePickerSheet';
import { BackfillSheet } from '../../components/new/places/BackfillSheet';
import { CaptureSheet, type CaptureSeed } from '../../components/new/places/CaptureSheet';
import { DiscoverSheet, type DiscoverCenter } from '../../components/new/places/DiscoverSheet';
import { sharedText } from '../../utils/placeCapture';
import { TONE_LABEL, toneOf, type AtlasTone } from '../../components/new/atlas/atlasStatus';
import { openPage } from '../../utils/appNavigation';
import {
    Airplane, ArrowUpRight, BookmarkSimple, Buildings, Calendar, ChartBar, Compass, Globe,
    Heart, MagnifyingGlass, MapPin, Plus, Sparkle, Stack, Trophy, X,
} from '../../components/ui/hugeicons';
import { cn } from '../../utils/cn';

/**
 * AtlasNew (UI_UX_DESIGN_REFERENCE.md §5.0): the redesigned Atlas at /atlas-new. Features come from
 * the data layer (useAtlasData: visited records, derived cities, the history scan); the layout is new:
 * KPIs, a BklitUI world map, a recently visited rail, Swipe Tabs for the lists, a Throw Deck for the
 * wishlist, and sheets for every edit.
 */

interface AtlasNewProps {
    /** Kept for migration: same props as the original Atlas. */
    onTripClick?: (tripId: string) => void;
}

type Tab = 'explorer' | 'countries' | 'cities' | 'places' | 'bucketlist' | 'passport' | 'insights';
type CountryStatusFilter = 'visited' | 'lived' | 'layover' | 'all';
type ListView = 'grid' | 'rail';

interface SavedFilterPreset {
    id: string;
    label: string;
    status: CountryStatusFilter;
    continent: string;
    query: string;
}

const TAB_KEY = 'wandergrid_atlas_new_tab';
const VIEW_KEY = 'wandergrid_atlas_new_view';
const MAP_CITIES_KEY = 'wandergrid_atlas_new_map_cities';
const PRESETS_KEY = 'wandergrid_atlas_filter_presets';
const SCANNED_KEY = 'wandergrid_atlas_new_autoscan';

const readView = (): ListView => {
    try { return localStorage.getItem(VIEW_KEY) === 'rail' ? 'rail' : 'grid'; } catch { return 'grid'; }
};

const readInitialWorkspace = (): { tab: Tab; countryFilter: CountryStatusFilter } => {
    let raw = '';
    try {
        const params = new URLSearchParams(window.location.search);
        raw = params.get('tab') || localStorage.getItem(TAB_KEY) || '';
    } catch { raw = ''; }
    if (raw === 'wishlist' || raw === 'bucketlist') return { tab: 'bucketlist', countryFilter: 'visited' };
    if (raw === 'places') return { tab: 'places', countryFilter: 'visited' };
    if (raw === 'layovers') return { tab: 'countries', countryFilter: 'layover' };
    if (raw === 'countries') return { tab: 'countries', countryFilter: 'visited' };
    if (raw === 'cities') return { tab: 'cities', countryFilter: 'visited' };
    if (raw === 'passport' || raw === 'insights' || raw === 'explorer') return { tab: raw, countryFilter: 'visited' };
    return { tab: 'explorer', countryFilter: 'visited' };
};

const readPresets = (): SavedFilterPreset[] => {
    try {
        const parsed = JSON.parse(localStorage.getItem(PRESETS_KEY) || '[]');
        return Array.isArray(parsed) ? parsed.slice(0, 8) : [];
    } catch { return []; }
};

const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted focus-visible:ring-offset-2 focus-visible:ring-offset-rp-canvas active:scale-[0.97]';

const DEFAULT_STANDARD_ID: AtlasCountingStandardId = 'countries_territories';

const matches = (q: string, ...parts: (string | undefined)[]) => {
    if (!q) return true;
    const needle = q.toLowerCase();
    return parts.some(p => p?.toLowerCase().includes(needle));
};

export const AtlasNew: React.FC<AtlasNewProps> = ({ onTripClick }) => {
    const data = useAtlasData();
    const initial = useMemo(() => readInitialWorkspace(), []);
    const [tab, setTab] = useState<Tab>(initial.tab);
    const [countryFilter, setCountryFilter] = useState<CountryStatusFilter>(initial.countryFilter);
    const [continentFilter, setContinentFilter] = useState<string>('ALL');
    const [bucketMode, setBucketMode] = useState<'bucket' | 'collections'>('bucket');
    const [bucketViewMode, setBucketViewMode] = useState<DeckViewMode>('grid');
    const [bucketKindFilter, setBucketKindFilter] = useState<'all' | AtlasPlaceKind>('all');
    const [bucketLifecycleFilter, setBucketLifecycleFilter] = useState<'all' | AtlasWishlistLifecycle>('all');
    const [bucketCreateSignal, setBucketCreateSignal] = useState(0);
    const [mapMode, setMapMode] = useState<AtlasMapMode>('status');
    const [presets, setPresets] = useState<SavedFilterPreset[]>(readPresets);
    const [view, setView] = useState<ListView>(readView);
    // Cities on the world map: on by default, remembered.
    const [showCities, setShowCities] = useState(() => {
        try { return localStorage.getItem(MAP_CITIES_KEY) !== 'off'; } catch { return true; }
    });
    const toggleCities = () => {
        setShowCities(v => {
            try { localStorage.setItem(MAP_CITIES_KEY, v ? 'off' : 'on'); } catch { /* storage unavailable */ }
            return !v;
        });
    };
    const changeView = (next: ListView) => {
        setView(next);
        try { localStorage.setItem(VIEW_KEY, next); } catch { /* storage unavailable */ }
    };
    const [query, setQuery] = useState('');
    const [countryTarget, setCountryTarget] = useState<CountryTarget | null>(null);
    const [city, setCity] = useState<VisitedItem | null>(null);
    const [adding, setAdding] = useState<'visited' | 'wishlist' | null>(null);
    const [scanOpen, setScanOpen] = useState(false);
    const [achievementsOpen, setAchievementsOpen] = useState(false);
    const achievements = useAchievements(achievementsOpen || tab === 'passport', data.visitedCountries.map(c => c.code));
    const [mergeOpen, setMergeOpen] = useState(false);
    const [qualityOpen, setQualityOpen] = useState(false);
    const [searchOpen, setSearchOpen] = useState(false);
    const [addingCity, setAddingCity] = useState(false);
    const [findingNames, setFindingNames] = useState(false);
    // Places (WG-03): loaded when the Places tab is first opened.
    const [placesWanted, setPlacesWanted] = useState(() => initial.tab === 'places');
    const places = usePlaces(placesWanted);
    const [placeId, setPlaceId] = useState<string | null>(null);
    const [savingPlace, setSavingPlace] = useState(false);
    const [backfillOpen, setBackfillOpen] = useState(false);
    // Add places from links, coordinates, lists and files (WG-05).
    const [captureOpen, setCaptureOpen] = useState(false);
    const [captureSeed, setCaptureSeed] = useState<CaptureSeed | null>(null);
    // Discover nearby (WG-06): around a saved place, or a place the member searches for (center null).
    const [discover, setDiscover] = useState<{ center: DiscoverCenter | null } | null>(null);

    const changeTab = (next: Tab) => {
        setTab(next);
        if (next === 'places') setPlacesWanted(true);
        try { localStorage.setItem(TAB_KEY, next); } catch { /* storage unavailable */ }
    };

    // Shared from another app to the installed app (manifest share_target, WG-05c): open Add places with what came,
    // then drop it from the address so a reload doesn't ask again.
    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        const text = sharedText(params);
        if (!text) return;
        window.history.replaceState(window.history.state, '', window.location.pathname);
        changeTab('places');
        setCaptureSeed({ text });
        setCaptureOpen(true);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Honor deep link `?country=JP` (`AT-42`)
    const deepLinkHandled = React.useRef(false);
    useEffect(() => {
        if (deepLinkHandled.current || data.loading) return;
        const params = new URLSearchParams(window.location.search);
        const rawCode = params.get('country');
        if (!rawCode) { deepLinkHandled.current = true; return; }
        deepLinkHandled.current = true;
        const norm = normalizeCountryCode(rawCode);
        const match = data.countries.find(c => normalizeCountryCode(c.code) === norm);
        setCountryTarget(match ? { item: match, code: match.code, name: match.name } : { code: norm, name: norm });
    }, [data.loading, data.countries]);

    // An empty atlas with travel history: offer the scan once per session.
    useEffect(() => {
        if (data.loading || data.visited.length > 0 || !data.hasHistory) return;
        try {
            if (sessionStorage.getItem(SCANNED_KEY)) return;
            sessionStorage.setItem(SCANNED_KEY, '1');
        } catch { /* storage unavailable */ }
        setScanOpen(true);
    }, [data.loading, data.visited.length, data.hasHistory]);

    const tones = useMemo(() => {
        const out: Record<string, AtlasTone> = {};
        data.countries.forEach(c => { out[normalizeCountryCode(c.code)] = toneOf(c); });
        return out;
    }, [data.countries]);
    const toneCounts = useMemo(() => {
        const out: Record<AtlasTone, number> = { visited: 0, lived: 0, wishlist: 0, layover: 0 };
        Object.values(tones).forEach(t => { out[t] += 1; });
        return out;
    }, [tones]);

    const countryMetrics = useMemo(() => {
        const out: Record<string, CountryMapMetric> = {};
        for (const c of data.countries) {
            const code = normalizeCountryCode(c.code);
            const events = (c.visitEvents || []).filter(e => !e.id.startsWith('reg_'));
            const act = data.activityFor(code);
            const dur = computeNonOverlappingDuration(events.map(e => ({ startDate: e.startDate, endDate: e.endDate, precision: e.precision })));
            const years: number[] = [];
            const pushYear = (d?: string) => {
                const m = /^(\d{4})/.exec(d || '');
                if (m) years.push(Number(m[1]));
            };
            pushYear(c.visitDate);
            events.forEach(e => { pushYear(e.startDate); pushYear(e.endDate); });
            act.trips.forEach(t => pushYear(t.startDate));
            out[code] = {
                visitCount: Math.max(events.length, act.trips.length + act.roadTrips.length, 1),
                days: dur.knownDays,
                firstYear: years.length ? Math.min(...years) : undefined,
                lastYear: years.length ? Math.max(...years) : undefined,
                hasUpcoming: (act.upcomingTrips.length + act.upcomingFlights.length + act.upcomingRoadTrips.length) > 0,
            };
        }
        // Flag upcoming-only countries that have no Atlas record yet (`AT-01`)
        for (const ev of data.derivedEvidence) {
            if (ev.classification !== 'upcoming') continue;
            const code = normalizeCountryCode(ev.countryCode);
            if (!code || code === 'XX') continue;
            out[code] = { ...(out[code] || {}), hasUpcoming: true };
        }
        return out;
    }, [data.countries, data.derivedEvidence, data.activityFor]);

    const upcomingItems = useMemo(() => {
        const seen = new Set<string>();
        return data.derivedEvidence
            .filter(ev => ev.classification === 'upcoming')
            .filter(ev => {
                if (seen.has(ev.evidence.fingerprint)) return false;
                seen.add(ev.evidence.fingerprint);
                return true;
            })
            .slice(0, 6);
    }, [data.derivedEvidence]);

    // Cities with coordinates (places from trips often have none, and can't be pinned).
    const mapCities = useMemo(
        () => data.cities
            .filter(c => Number.isFinite(c.lat) && Number.isFinite(c.lng))
            .map(c => ({ id: c.id, lat: c.lat as number, lng: c.lng as number, name: c.name })),
        [data.cities]
    );
    const placePins = useMemo(() => places.places.map(p => ({ id: p.id, lat: p.lat, lng: p.lon, name: p.name })), [places.places]);
    const known = useMemo(() => new Set(data.countries.map(c => normalizeCountryCode(c.code))), [data.countries]);

    const recent = useMemo(
        () => [...data.visitedCountries]
            .filter(c => c.visitDate)
            .sort((a, b) => (b.visitDate || '').localeCompare(a.visitDate || ''))
            .slice(0, 12),
        [data.visitedCountries]
    );

    const openCountry = (code: string, name: string, initialStatuses?: CountryTarget['initialStatuses']) => {
        const norm = normalizeCountryCode(code);
        const item = data.countries.find(c => normalizeCountryCode(c.code) === norm)
            // The map has one UK shape; open the first UK nation on record.
            || (norm === 'GB' ? data.countries.find(c => normalizeCountryCode(c.code).startsWith('GB-')) : undefined);
        setCountryTarget(item ? { item, code: item.code, name: item.name } : { code: norm, name, initialStatuses });
    };
    const openItem = (item: VisitedItem) => setCountryTarget({ item, code: item.code, name: item.name });

    const livedCountries = useMemo(
        () => data.countries.filter(c => getResidenceStatuses(c).some(s => s.startsWith('lived_'))),
        [data.countries]
    );

    const baseCountriesByFilter = useMemo(() => {
        if (countryFilter === 'visited') return data.visitedCountries;
        if (countryFilter === 'lived') return livedCountries;
        if (countryFilter === 'layover') return data.layovers;
        return data.countries;
    }, [countryFilter, data.visitedCountries, livedCountries, data.layovers, data.countries]);

    const continentOptions = useMemo(() => {
        const set = new Set<string>();
        baseCountriesByFilter.forEach(c => set.add(regionOf(c.code)));
        return Array.from(set).sort();
    }, [baseCountriesByFilter]);

    const visibleCountries = useMemo(
        () => baseCountriesByFilter
            .filter(c => continentFilter === 'ALL' || regionOf(c.code) === continentFilter)
            .filter(c => matches(query, c.name, c.code, regionOf(c.code))),
        [baseCountriesByFilter, continentFilter, query]
    );

    const visibleCities = useMemo(
        () => data.cities.filter(c => matches(query, c.name, c.countryName, c.countryCode)),
        [data.cities, query]
    );

    const savePreset = () => {
        const label = [
            countryFilter === 'all' ? 'All' : countryFilter,
            continentFilter !== 'ALL' ? continentFilter : '',
            query.trim() ? `"${query.trim()}"` : '',
        ].filter(Boolean).join(' · ') || 'Custom filter';
        const next: SavedFilterPreset = {
            id: `preset_${Date.now().toString(36)}`,
            label,
            status: countryFilter,
            continent: continentFilter,
            query: query.trim(),
        };
        setPresets(cur => {
            const updated = [next, ...cur.filter(p => p.label !== label)].slice(0, 6);
            try { localStorage.setItem(PRESETS_KEY, JSON.stringify(updated)); } catch { /* ignore */ }
            return updated;
        });
        toast.success(`Saved filter "${label}"`);
    };

    const deletePreset = (id: string) => {
        setPresets(cur => {
            const updated = cur.filter(p => p.id !== id);
            try { localStorage.setItem(PRESETS_KEY, JSON.stringify(updated)); } catch { /* ignore */ }
            return updated;
        });
    };

    const viewOptions = [
        { value: 'explorer' as Tab, label: 'Explorer', icon: Compass, iconClassName: 'text-at-emerald' },
        { value: 'countries' as Tab, label: 'Countries', icon: Globe, iconClassName: 'text-rp-green', count: data.visitedCountries.length },
        { value: 'cities' as Tab, label: 'Cities', icon: Buildings, count: data.cities.length },
        { value: 'places' as Tab, label: 'Places', icon: MapPin, count: placesWanted && !places.loading ? placePins.length : undefined },
        { value: 'bucketlist' as Tab, label: 'Bucket List', icon: Heart, iconClassName: 'text-rp-ochre', count: data.bucketItems.length },
        { value: 'passport' as Tab, label: 'Passport', icon: Trophy, iconClassName: 'text-at-gold' },
        { value: 'insights' as Tab, label: 'Insights', icon: ChartBar, iconClassName: 'text-rp-sea' },
    ];

    const primaryAction = (() => {
        if (tab === 'cities') return { label: 'Add city', run: () => setAddingCity(true) };
        if (tab === 'places') return { label: 'Save place', run: () => setSavingPlace(true) };
        if (tab === 'bucketlist') return { label: 'Add country', run: () => setAdding('wishlist') };
        return { label: 'Add country', run: () => setAdding('visited') };
    })();

    const standardOptions = Object.values(COUNTING_STANDARDS)
        .filter(s => s.id !== 'custom_collection')
        .map(std => ({ value: std.id as AtlasCountingStandardId, label: std.shortLabel }));

    const activeChips: ActiveFilterChip[] = [];
    if (data.scope === 'mine') {
        activeChips.push({ id: 'scope', label: 'Mine', onRemove: () => data.setScope('everyone') });
    }
    if (data.standardId !== DEFAULT_STANDARD_ID) {
        activeChips.push({
            id: 'standard',
            label: COUNTING_STANDARDS[data.standardId].shortLabel,
            onRemove: () => data.setStandardId(DEFAULT_STANDARD_ID),
        });
    }
    if (tab === 'countries') {
        if (countryFilter !== 'visited') {
            const label = countryFilter === 'lived' ? 'Lived' : countryFilter === 'layover' ? 'Transit' : 'All statuses';
            activeChips.push({ id: 'status', label, onRemove: () => setCountryFilter('visited') });
        }
        if (continentFilter !== 'ALL') {
            activeChips.push({ id: 'continent', label: continentFilter, onRemove: () => setContinentFilter('ALL') });
        }
    }
    if (tab === 'bucketlist' && bucketMode === 'bucket') {
        if (bucketKindFilter !== 'all') {
            activeChips.push({ id: 'kind', label: KIND_LABELS[bucketKindFilter], onRemove: () => setBucketKindFilter('all') });
        }
        if (bucketLifecycleFilter !== 'all') {
            activeChips.push({ id: 'stage', label: LIFECYCLE_LABELS[bucketLifecycleFilter], onRemove: () => setBucketLifecycleFilter('all') });
        }
    }
    if (query.trim()) {
        activeChips.push({ id: 'query', label: `"${query.trim()}"`, onRemove: () => { setQuery(''); setSearchOpen(false); } });
    }

    const resetFilters = () => {
        data.setScope('everyone');
        data.setStandardId(DEFAULT_STANDARD_ID);
        setCountryFilter('visited');
        setContinentFilter('ALL');
        setBucketKindFilter('all');
        setBucketLifecycleFilter('all');
        setQuery('');
        setSearchOpen(false);
    };

    const overflowItems: OverflowMenuItem[] = [
        ...(tab === 'bucketlist'
            ? [{ id: 'add-goal', label: 'Add city, region or group', icon: Plus, onSelect: () => setBucketCreateSignal(n => n + 1) }]
            : []),
        { id: 'achievements', label: 'Achievements & stamps', icon: Trophy, onSelect: () => setAchievementsOpen(true) },
        {
            id: 'scan',
            label: 'Find places in trips',
            icon: Sparkle,
            onSelect: () => { if (tab === 'places') setBackfillOpen(true); else if (data.hasHistory) setScanOpen(true); else toast.info('Log a trip or flight first.'); },
        },
        { id: 'quality', label: 'Data Quality Center', icon: Stack, onSelect: () => setQualityOpen(true) },
        ...(data.cleanup.count > 0
            ? [{ id: 'merge', label: `Review duplicates (${data.cleanup.count})`, icon: Stack, onSelect: () => setMergeOpen(true), separated: true }]
            : []),
        ...(data.unknownCities.length > 0
            ? [{ id: 'names', label: `Find unnamed cities (${data.unknownCities.length})`, icon: MagnifyingGlass, onSelect: () => setFindingNames(true) }]
            : []),
    ];

    const filterResultCount = tab === 'countries' ? visibleCountries.length : tab === 'cities' ? visibleCities.length : undefined;
    const filterResultNoun = tab === 'cities' ? { one: 'city', many: 'cities' } : { one: 'country', many: 'countries' };

    // Shown inside the Add city sheet, where the user is looking.
    const [cityError, setCityError] = useState<string | null>(null);
    const addCity = async (text: string) => {
        setCityError(null);
        const draft = await resolveCityText(text);
        if (!draft) {
            setCityError(`Couldn't find "${text}". Try "Porto, Portugal".`);
            throw new Error('not found');
        }
        await data.saveCity(draft);
    };

    return (
        <div className="h-full">
            <ScrollIndex
                scroller="self"
                selector="[data-atlas-index]"
                className="h-full rounded-none border-0 bg-transparent"
                contentClassName={cn('px-3 pt-0 pb-32 sm:px-6 md:pt-2 md:pb-16', (tab === 'countries' || tab === 'cities') && 'lg:pr-20')}
                railClassName={tab === 'countries' || tab === 'cities' ? 'hidden lg:flex' : 'hidden'}
            >
                <div className="mx-auto flex w-full max-w-[1180px] min-w-0 flex-col gap-4">
                    {/* Row 1: Title + Search + Overflow + Sole Primary CTA */}
                    <MobileNavBar
                        variant="root"
                        title="Travel Atlas"
                        trailing={
                            <div className="flex items-center gap-1.5">
                                <button
                                    type="button"
                                    aria-label="Search places"
                                    aria-pressed={searchOpen}
                                    onClick={() => setSearchOpen(o => !o)}
                                    className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    <MagnifyingGlass size={18} aria-hidden />
                                </button>
                                <OverflowMenu label="More Atlas actions" items={overflowItems} />
                                <PrimaryButton iconOnly icon={Plus} label={primaryAction.label} onClick={primaryAction.run} />
                            </div>
                        }
                    />
                    <div className="hidden md:flex items-center justify-between gap-3">
                        <h1 className="text-[2rem] font-semibold leading-[1.04] tracking-[-0.025em] text-rp-ink sm:text-[2.34rem]">Travel Atlas</h1>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                aria-label="Search places"
                                aria-pressed={searchOpen}
                                onClick={() => setSearchOpen(o => !o)}
                                className="inline-flex size-11 shrink-0 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink rp-shadow-soft outline-none transition-colors hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted"
                            >
                                <MagnifyingGlass size={18} aria-hidden />
                            </button>
                            <OverflowMenu label="More Atlas actions" items={overflowItems} />
                            <PrimaryButton icon={Plus} onClick={primaryAction.run}>{primaryAction.label}</PrimaryButton>
                        </div>
                    </div>

                    {/* Row 2: One View SelectMenu + One Filter Button */}
                    <div className="flex items-center justify-between gap-2">
                        <SelectMenu
                            label="Atlas view"
                            value={tab}
                            options={viewOptions}
                            onChange={changeTab}
                        />
                        <FilterControl
                            activeCount={activeChips.length}
                            title="Filter Atlas"
                            onReset={resetFilters}
                            resultCount={filterResultCount}
                            resultNoun={filterResultNoun}
                        >
                            <FilterSection title="Traveler">
                                <FilterOptionGroup
                                    label="Traveler scope"
                                    value={data.scope}
                                    onChange={data.setScope}
                                    options={[
                                        { value: 'everyone', label: 'Everyone' },
                                        { value: 'mine', label: 'Mine' },
                                    ]}
                                />
                            </FilterSection>
                            <FilterSection title="Country set">
                                <FilterOptionGroup
                                    label="Counting standard"
                                    value={data.standardId}
                                    onChange={id => data.setStandardId(id as AtlasCountingStandardId)}
                                    options={standardOptions}
                                />
                            </FilterSection>
                            {tab === 'countries' ? (
                                <>
                                    <FilterSection title="Status">
                                        <FilterOptionGroup<CountryStatusFilter>
                                            label="Country status"
                                            value={countryFilter}
                                            onChange={setCountryFilter}
                                            options={[
                                                { value: 'visited', label: 'Visited', count: data.visitedCountries.length },
                                                { value: 'lived', label: 'Lived', count: livedCountries.length },
                                                { value: 'layover', label: 'Transit', count: data.layovers.length },
                                                { value: 'all', label: 'All', count: data.countries.length },
                                            ]}
                                        />
                                    </FilterSection>
                                    <FilterSection title="Continent">
                                        <SelectMenu
                                            label="Continent"
                                            value={continentFilter}
                                            onChange={setContinentFilter}
                                            className="w-full justify-between"
                                            options={[
                                                { value: 'ALL', label: 'All continents' },
                                                ...continentOptions.map(c => ({ value: c, label: c })),
                                            ]}
                                        />
                                    </FilterSection>
                                    <FilterSection title="Layout">
                                        <FilterOptionGroup
                                            label="List layout"
                                            value={view}
                                            onChange={changeView}
                                            options={[
                                                { value: 'grid', label: 'Grid' },
                                                { value: 'rail', label: 'Rail' },
                                            ]}
                                        />
                                    </FilterSection>
                                    <FilterSection title="Saved views">
                                        {presets.length > 0 ? (
                                            <div className="flex flex-wrap gap-1.5">
                                                {presets.map(p => (
                                                    <span key={p.id} className="inline-flex items-center rounded-full border border-rp-line bg-rp-inset/60 pl-3 pr-1 text-xs">
                                                        <button
                                                            type="button"
                                                            onClick={() => { setCountryFilter(p.status); setContinentFilter(p.continent); setQuery(p.query); }}
                                                            className="inline-flex min-h-9 items-center font-medium text-rp-ink hover:underline"
                                                        >
                                                            {p.label}
                                                        </button>
                                                        <button
                                                            type="button"
                                                            aria-label={`Remove preset ${p.label}`}
                                                            onClick={() => deletePreset(p.id)}
                                                            className="inline-flex size-8 items-center justify-center rounded-full text-rp-muted hover:text-rp-rust"
                                                        >
                                                            <X size={12} aria-hidden />
                                                        </button>
                                                    </span>
                                                ))}
                                            </div>
                                        ) : null}
                                        <button
                                            type="button"
                                            onClick={savePreset}
                                            className="inline-flex min-h-10 w-full items-center justify-center gap-1.5 rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-xs font-medium text-rp-ink hover:bg-rp-inset"
                                        >
                                            <BookmarkSimple size={14} aria-hidden /> Save current filter
                                        </button>
                                    </FilterSection>
                                </>
                            ) : null}
                            {tab === 'cities' ? (
                                <FilterSection title="Layout">
                                    <FilterOptionGroup
                                        label="City layout"
                                        value={view}
                                        onChange={changeView}
                                        options={[
                                            { value: 'grid', label: 'Grid' },
                                            { value: 'rail', label: 'Rail' },
                                        ]}
                                    />
                                </FilterSection>
                            ) : null}
                            {tab === 'bucketlist' && bucketMode === 'bucket' ? (
                                <>
                                    <FilterSection title="Place type">
                                        <SelectMenu
                                            label="Place type"
                                            value={bucketKindFilter}
                                            onChange={v => setBucketKindFilter(v as 'all' | AtlasPlaceKind)}
                                            className="w-full justify-between"
                                            options={[
                                                { value: 'all', label: 'All types' },
                                                ...(Object.keys(KIND_LABELS) as AtlasPlaceKind[]).map(k => ({ value: k, label: KIND_LABELS[k] })),
                                            ]}
                                        />
                                    </FilterSection>
                                    <FilterSection title="Stage">
                                        <SelectMenu
                                            label="Bucket list stage"
                                            value={bucketLifecycleFilter}
                                            onChange={v => setBucketLifecycleFilter(v as 'all' | AtlasWishlistLifecycle)}
                                            className="w-full justify-between"
                                            options={[
                                                { value: 'all', label: 'All stages' },
                                                ...(Object.keys(LIFECYCLE_LABELS) as AtlasWishlistLifecycle[]).map(s => ({ value: s, label: LIFECYCLE_LABELS[s] })),
                                            ]}
                                        />
                                    </FilterSection>
                                    <FilterSection title="Layout">
                                        <FilterOptionGroup<DeckViewMode>
                                            label="Bucket list layout"
                                            value={bucketViewMode}
                                            onChange={setBucketViewMode}
                                            options={[
                                                { value: 'grid', label: 'Grid' },
                                                { value: 'list', label: 'List' },
                                                { value: 'deck', label: 'Card deck' },
                                            ]}
                                        />
                                    </FilterSection>
                                </>
                            ) : null}
                        </FilterControl>
                    </div>

                    {searchOpen || query ? (
                        <div className="flex min-h-11 items-center gap-2 rounded-full border border-rp-line bg-rp-surface px-4 rp-shadow-soft">
                            <MagnifyingGlass size={16} className="shrink-0 text-rp-muted" aria-hidden />
                            <input
                                type="search"
                                value={query}
                                onChange={e => setQuery(e.target.value)}
                                placeholder="Search countries, cities, or places"
                                aria-label="Search places"
                                autoFocus={searchOpen && !query}
                                className="min-w-0 flex-1 bg-transparent text-base text-rp-ink outline-none placeholder:text-rp-muted md:text-sm"
                            />
                            <button
                                type="button"
                                aria-label="Close search"
                                onClick={() => { setQuery(''); setSearchOpen(false); }}
                                className="inline-flex size-8 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                            >
                                <X size={15} aria-hidden />
                            </button>
                        </div>
                    ) : null}

                    <ActiveFilterChips chips={activeChips} onClearAll={resetFilters} />

                    {data.error ? (
                        <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">
                            <RpEmpty title="Couldn't load your atlas" action={<PrimaryButton onClick={() => void data.reload()}>Try again</PrimaryButton>}>
                                {data.error}
                            </RpEmpty>
                        </div>
                    ) : null}

                    {data.cleanup.count > 0 ? (
                        <DismissibleNotice
                            storageKey="atlas_dup_notice_dismissed"
                            icon={Stack}
                            message={data.cleanup.duplicates > 0
                                ? `${data.cleanup.duplicates} duplicate ${data.cleanup.duplicates === 1 ? 'record' : 'records'} found`
                                : `${data.cleanup.count} ${data.cleanup.count === 1 ? 'record' : 'records'} to tidy up`}
                            actionLabel="Review & merge"
                            onAction={() => setMergeOpen(true)}
                        />
                    ) : null}

                    {/* Main Workspace Content */}
                    {tab === 'explorer' ? (
                        <>
                            {/* Map-first layout on mobile & desktop */}
                            <div className="grid min-w-0 gap-4 lg:grid-cols-12 lg:gap-6">
                                <section aria-labelledby="atlas-world" className="min-w-0 overflow-x-clip rounded-rp-card bg-rp-surface p-4 rp-shadow-rest sm:p-5 lg:col-span-8">
                                    <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                                        <div className="min-w-0">
                                            <h2 id="atlas-world" className="text-base font-medium text-rp-ink">World Explorer</h2>
                                            <p className="text-xs text-rp-muted">Tap a country for its profile, regions, and visit log.</p>
                                        </div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <SelectMenu<AtlasMapMode>
                                                size="sm"
                                                prefix="Color by"
                                                label="Map coloring"
                                                value={mapMode}
                                                onChange={setMapMode}
                                                options={[
                                                    { value: 'status', label: 'Status' },
                                                    { value: 'frequency', label: 'Visits' },
                                                    { value: 'time', label: 'Days' },
                                                    { value: 'year', label: 'Year' },
                                                ]}
                                            />
                                            {mapCities.length > 0 ? (
                                                <button
                                                    type="button"
                                                    aria-pressed={showCities}
                                                    onClick={toggleCities}
                                                    className={cn(
                                                        'inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-xs font-medium outline-none transition-colors md:min-h-9 md:px-3',
                                                        showCities
                                                            ? 'border-rp-rust/45 bg-rp-rust/10 text-rp-ink'
                                                            : 'border-rp-line bg-rp-surface text-rp-muted hover:text-rp-ink'
                                                    )}
                                                >
                                                    <Buildings size={14} className={showCities ? 'text-rp-rust' : 'text-rp-muted'} aria-hidden /> Cities
                                                </button>
                                            ) : null}
                                            <button
                                                type="button"
                                                onClick={() => openPage('/map')}
                                                className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-rp-muted hover:bg-rp-inset hover:text-rp-ink md:min-h-9"
                                            >
                                                <span className="hidden sm:inline">Open in map</span><span className="sm:hidden">Map</span> <ArrowUpRight size={14} aria-hidden />
                                            </button>
                                        </div>
                                    </div>
                                    <AtlasMap
                                        tones={tones}
                                        counts={toneCounts}
                                        mode={mapMode}
                                        countryMetrics={countryMetrics}
                                        selectedCode={countryTarget?.code}
                                        standardLabel={`${data.coverage.standardLabel} (${data.coverage.eligibleCount})`}
                                        onCountryClick={(code, name) => openCountry(code, name)}
                                        cities={showCities ? mapCities : undefined}
                                        pinsLabel="Cities"
                                        onCityClick={id => { const c = data.cities.find(x => x.id === id); if (c) setCity(c); }}
                                    />
                                </section>
                                <div className="grid min-w-0 grid-cols-2 gap-3 lg:col-span-4 lg:grid-cols-2 lg:gap-3">
                                    <StatTile>
                                        <RpKpi
                                            stacked
                                            accent="green"
                                            icon={Globe}
                                            value={data.coverage.visitedCount}
                                            label={`of ${data.coverage.eligibleCount} countries`}
                                            chip={<RpChipLabel>{data.coverage.percentage}%</RpChipLabel>}
                                        />
                                    </StatTile>
                                    <StatTile>
                                        <RpKpi stacked accent="ink" icon={Buildings} value={data.cities.length} label={data.cityCountryCount > 0 ? `Across ${data.cityCountryCount} ${data.cityCountryCount === 1 ? 'country' : 'countries'}` : 'Cities'} />
                                    </StatTile>
                                    <StatTile>
                                        <RpKpi stacked accent="mustard" icon={Heart} value={data.wishlist.length} label="Bucket list" />
                                    </StatTile>
                                    <StatTile>
                                        <RpKpi stacked accent="rust" icon={Airplane} value={data.layovers.length} label="Transit only" />
                                    </StatTile>
                                    <div className="col-span-2 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest space-y-2.5">
                                        <div className="flex items-center justify-between">
                                            <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">Continent Progress</p>
                                            <InfoPopover label="About counting standard" title={data.coverage.standardLabel}>
                                                <p>Counts {data.coverage.eligibleCount} eligible countries and territories.</p>
                                                <p>Standard version {COUNTING_STANDARDS[data.standardId].version}. Change it in Filter.</p>
                                            </InfoPopover>
                                        </div>
                                        <div className="space-y-2">
                                            {data.coverage.byContinent.map(row => (
                                                <button
                                                    key={row.key}
                                                    type="button"
                                                    onClick={() => { setContinentFilter(row.key); setCountryFilter('visited'); changeTab('countries'); }}
                                                    className="flex min-h-11 w-full flex-col justify-center text-left group md:min-h-0"
                                                >
                                                    <div className="flex items-center justify-between text-xs mb-1">
                                                        <span className="font-medium text-rp-ink group-hover:underline">{row.key}</span>
                                                        <span className="text-rp-muted rp-tabular">{row.visited}/{row.eligible} · {row.percentage}%</span>
                                                    </div>
                                                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-rp-inset">
                                                        <div className="h-full rounded-full bg-at-emerald transition-all duration-300" style={{ width: `${row.percentage}%` }} />
                                                    </div>
                                                </button>
                                            ))}
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Recent Confirmed Visits Rail */}
                            {recent.length >= 2 ? (
                                <section className="rounded-rp-card bg-rp-surface py-3 rp-shadow-rest">
                                    <MomentumRail
                                        title="Recent confirmed visits"
                                        items={recent.map(c => ({
                                            id: c.id,
                                            title: c.name,
                                            location: regionOf(c.code),
                                            meta: c.visitDate ? formatDate(c.visitDate, 'month-year') : undefined,
                                            art: <FlagArt code={c.code} tone={toneOf(c)} />,
                                        }))}
                                        onSelect={railItem => { const item = data.countries.find(c => c.id === railItem.id); if (item) openItem(item); }}
                                    />
                                </section>
                            ) : null}

                            {/* Explicitly Separated Upcoming Travel (`AT-01`, `AT-02`) */}
                            {upcomingItems.length > 0 ? (
                                <section className="rounded-rp-card border border-at-upcoming/30 bg-rp-surface p-4 rp-shadow-rest space-y-2.5">
                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                        <div className="flex items-center gap-2">
                                            <Calendar size={16} className="text-at-upcoming" />
                                            <h3 className="text-sm font-semibold text-rp-ink">Upcoming Scheduled Travel</h3>
                                        </div>
                                        <span className="text-xs text-rp-muted">Future trips never count toward visited totals until completed</span>
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                                        {upcomingItems.map(ev => (
                                            <button
                                                key={ev.evidence.fingerprint}
                                                type="button"
                                                onClick={() => ev.countryCode && ev.countryCode !== 'XX' && openCountry(ev.countryCode, ev.placeName || ev.countryCode)}
                                                className="flex min-h-11 items-center justify-between gap-2 rounded-rp-inset border border-at-upcoming/25 bg-at-upcoming/10 px-3 py-2.5 text-left text-xs hover:border-at-upcoming"
                                            >
                                                <div className="min-w-0">
                                                    <p className="font-medium text-rp-ink truncate">{ev.evidence.label}</p>
                                                    <p className="text-rp-muted truncate">{ev.placeName || ev.countryCode || 'Upcoming'}</p>
                                                </div>
                                                <span className="shrink-0 font-semibold text-at-upcoming rp-tabular">{ev.evidence.date ? formatDateRange(ev.evidence.date, ev.evidence.endDate) : 'Scheduled'}</span>
                                            </button>
                                        ))}
                                    </div>
                                </section>
                            ) : null}
                        </>
                    ) : null}

                    {tab === 'countries' ? (
                        <section aria-label="Countries and Regions" className="flex flex-col gap-4">
                            {data.loading ? (
                                <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-busy="true">
                                    {Array.from({ length: 6 }, (_, i) => <div key={i} className="h-16 animate-pulse rounded-rp-tile bg-rp-surface/70" />)}
                                </div>
                            ) : (
                                <CountryGroups
                                    view={view}
                                    items={visibleCountries}
                                    hideTone={countryFilter !== 'all'}
                                    onOpen={openItem}
                                    empty={query || continentFilter !== 'ALL'
                                        ? <RpEmpty title="No countries match this filter">Clear the search or continent filter to view all places.</RpEmpty>
                                        : <RpEmpty title="No countries yet" action={<EmptyActions hasHistory={data.hasHistory} onScan={() => setScanOpen(true)} onAdd={() => setAdding('visited')} />}>Add the countries you&apos;ve been to, or find them in your trips.</RpEmpty>}
                                />
                            )}
                        </section>
                    ) : null}

                    {tab === 'cities' ? (
                        <section aria-label="Cities" className="flex flex-col gap-4">
                            <span className="text-xs font-medium text-rp-muted rp-tabular px-1">
                                {visibleCities.length} {visibleCities.length === 1 ? 'city' : 'cities'}
                            </span>
                            {data.unknownCities.length > 0 ? (
                                <DismissibleNotice
                                    storageKey="atlas_unknown_cities_dismissed"
                                    icon={MagnifyingGlass}
                                    message={`${data.unknownCities.length} ${data.unknownCities.length === 1 ? 'place has' : 'places have'} no name yet`}
                                    actionLabel="Find names"
                                    onAction={() => setFindingNames(true)}
                                />
                            ) : null}
                            <CityGroups
                                view={view}
                                items={visibleCities}
                                storedIds={data.storedIds}
                                onOpen={setCity}
                                empty={<RpEmpty title={query ? 'No cities match' : 'No cities yet'}>{query ? 'Try another name.' : 'Cities from your trips and flights appear here, and you can add your own.'}</RpEmpty>}
                            />
                        </section>
                    ) : null}

                    {tab === 'places' ? (
                        <PlacesPanel
                            data={places}
                            query={query}
                            onOpen={p => setPlaceId(p.id)}
                            onAdd={() => setSavingPlace(true)}
                            onFind={() => setBackfillOpen(true)}
                            onCapture={() => setCaptureOpen(true)}
                            onDiscover={() => setDiscover({ center: null })}
                        />
                    ) : null}

                    {tab === 'bucketlist' ? (
                        <section aria-label="Bucket list and collections" className="flex flex-col gap-4">
                            <div>
                                <SegmentedControl
                                    label="Bucket list view"
                                    value={bucketMode}
                                    onChange={next => {
                                        setBucketMode(next);
                                        if (next === 'collections') setPlacesWanted(true);
                                    }}
                                    options={[
                                        { value: 'bucket', label: 'Bucket List', count: data.bucketItems.length },
                                        { value: 'collections', label: 'Collections' },
                                    ]}
                                />
                            </div>
                            {bucketMode === 'collections' ? (
                                <CollectionsExplorer
                                    data={data}
                                    places={places}
                                    query={query}
                                    onOpenCountryCode={(code, name) => openCountry(code, name)}
                                    onOpenCity={setCity}
                                    onOpenPlaceId={id => setPlaceId(id)}
                                />
                            ) : (
                                <BucketListView
                                    data={data}
                                    query={query}
                                    onOpenCountry={openItem}
                                    onAddCountryWishlist={() => setAdding('wishlist')}
                                    onTripClick={onTripClick}
                                    onNavigate={openPage}
                                    hideControls
                                    viewMode={bucketViewMode}
                                    onViewModeChange={setBucketViewMode}
                                    kindFilter={bucketKindFilter}
                                    onKindFilterChange={setBucketKindFilter}
                                    lifecycleFilter={bucketLifecycleFilter}
                                    onLifecycleFilterChange={setBucketLifecycleFilter}
                                    createSignal={bucketCreateSignal}
                                />
                            )}
                        </section>
                    ) : null}

                    {tab === 'passport' ? (
                        <section aria-label="Travel Passport and Historical Atlas" className="space-y-6">
                            <TravelPassportView
                                data={data}
                                stamps={achievements.stamps}
                                onOpenCountry={openItem}
                                onOpenAchievements={() => setAchievementsOpen(true)}
                            />
                            <HistoricalAtlasPanel
                                data={data}
                                onOpenCountryCode={(code, name) => openCountry(code, name)}
                            />
                        </section>
                    ) : null}

                    {tab === 'insights' ? (
                        <section aria-label="Insights, Family Explorer and Data Quality" className="space-y-6">
                            <InsightsFamilyView
                                data={data}
                                onOpenCountryCode={(code, name) => openCountry(code, name)}
                                onOpenQualityCenter={() => setQualityOpen(true)}
                            />
                            <div className="grid gap-4 md:grid-cols-2">
                                <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-3">
                                    <h3 className="text-base font-semibold text-rp-ink">Data Quality</h3>
                                    <p className="text-sm text-rp-muted">
                                        Check your trips, merge duplicate places, and import or export your Atlas data.
                                    </p>
                                    <div className="flex items-center gap-2 pt-1">
                                        <button
                                            type="button"
                                            onClick={() => setQualityOpen(true)}
                                            className={cn(PILL, 'border border-rp-line bg-rp-surface text-rp-ink hover:bg-rp-inset')}
                                        >
                                            Open Data Quality Center
                                        </button>
                                        <OverflowMenu
                                            label="Data quality tools"
                                            items={[
                                                { id: 'dq-scan', label: 'Scan travel history', icon: Sparkle, onSelect: () => setScanOpen(true) },
                                                { id: 'dq-merge', label: `Review duplicates (${data.cleanup.count})`, icon: Stack, onSelect: () => setMergeOpen(true) },
                                                { id: 'dq-names', label: `Find unnamed cities (${data.unknownCities.length})`, icon: MagnifyingGlass, onSelect: () => setFindingNames(true) },
                                                { id: 'dq-backfill', label: 'Find places from trips', icon: MapPin, onSelect: () => { setPlacesWanted(true); setBackfillOpen(true); } },
                                            ]}
                                        />
                                    </div>
                                </div>
                                <div className="rounded-rp-card bg-rp-surface p-5 rp-shadow-rest space-y-2">
                                    <h3 className="text-base font-semibold text-rp-ink">Travel Record Summary</h3>
                                    <p className="text-sm text-rp-muted">
                                        {data.derivedEvidence.filter(e => e.classification === 'confirmed_visit').length} confirmed visits from trips and transport ·{' '}
                                        {data.derivedEvidence.filter(e => e.classification === 'transit').length} transit stops ·{' '}
                                        {upcomingItems.length} upcoming trips (not counted yet).
                                    </p>
                                </div>
                            </div>
                        </section>
                    ) : null}
                </div>
            </ScrollIndex>

            <CountryProfileSheet
                target={countryTarget}
                onClose={() => setCountryTarget(null)}
                data={data}
                onTripClick={onTripClick}
                onOpenCity={setCity}
                onNavigate={openPage}
            />
            <CitySheet city={city} onClose={() => setCity(null)} data={data} />
            <AddCountrySheet
                open={adding !== null}
                onClose={() => setAdding(null)}
                known={known}
                onPick={(code, name) => {
                    const statuses = adding === 'wishlist' ? (['wishlist'] as const) : (['visited'] as const);
                    setAdding(null);
                    openCountry(code, name, [...statuses]);
                }}
            />
            <CityQuickAddSheet open={addingCity} onClose={() => { setAddingCity(false); setCityError(null); }} onAdd={addCity} error={cityError} />
            <DataQualityCenter
                open={qualityOpen}
                onClose={() => setQualityOpen(false)}
                data={data}
                onOpenScan={() => setScanOpen(true)}
                onOpenMerge={() => setMergeOpen(true)}
                onOpenFindNames={() => setFindingNames(true)}
                onOpenBackfill={() => { setPlacesWanted(true); setBackfillOpen(true); }}
            />
            <FindNamesSheet open={findingNames} onClose={() => setFindingNames(false)} data={data} />
            <ScanSheet open={scanOpen} onClose={() => setScanOpen(false)} data={data} />
            <AchievementsSheet open={achievementsOpen} onClose={() => setAchievementsOpen(false)} stamps={achievements.stamps} loading={achievements.loading} failed={achievements.failed} heritage={achievements.heritage} />
            <PlaceSheet place={placeId ? places.byId.get(placeId) || null : null} onClose={() => setPlaceId(null)} data={places}
                onDiscover={p => { setPlaceId(null); setDiscover({ center: { lat: p.lat, lon: p.lon, label: p.name, placeId: p.id } }); }} />
            <DiscoverSheet open={discover !== null} onClose={() => setDiscover(null)} data={places} center={discover?.center ?? null} />
            <PlacePickerSheet open={savingPlace} onClose={() => setSavingPlace(false)} data={places} seed={savingPlace ? { name: '' } : null} mode="save" onPicked={p => setPlaceId(p.id)} />
            <BackfillSheet open={backfillOpen} onClose={() => setBackfillOpen(false)} data={places} />
            <CaptureSheet open={captureOpen} onClose={() => { setCaptureOpen(false); setCaptureSeed(null); }} data={places} seed={captureSeed} />
            <MergeDrawer open={mergeOpen} onOpenChange={setMergeOpen} review={data.cleanup.review} merge={data.merge} />
        </div>
    );
};

const StatTile: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="flex min-w-0 flex-col justify-center rounded-rp-card bg-rp-surface p-3 rp-shadow-rest sm:p-4 lg:justify-between lg:p-5">{children}</div>
);

const EmptyCard: React.FC<{ children: React.ReactNode }> = ({ children }) => (
    <div className="rounded-rp-card bg-rp-surface rp-shadow-rest">{children}</div>
);

const EmptyActions: React.FC<{ hasHistory: boolean; onScan: () => void; onAdd: () => void }> = ({ hasHistory, onScan, onAdd }) => (
    <div className="flex flex-wrap justify-center gap-2">
        {hasHistory ? <button type="button" onClick={onScan} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}><Sparkle size={16} aria-hidden /> Find in trips</button> : null}
        <button type="button" onClick={onAdd} className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}><Plus size={16} aria-hidden /> Add country</button>
    </div>
);

/** The Rail view of countries and cities: one Momentum Rail, ordered by region then name. */
const PlacesRail: React.FC<{ title: string; groups: { region: string; items: VisitedItem[] }[]; toItem: (item: VisitedItem, region: string) => RailItem; onSelect: (id: string) => void }> = ({ title, groups, toItem, onSelect }) => {
    const items = groups.flatMap(g => g.items.map(item => toItem(item, g.region)));
    return (
        <section className="rounded-rp-card bg-rp-surface py-3 rp-shadow-rest">
            <MomentumRail
                title={title}
                eyebrow={`${items.length} ${items.length === 1 ? 'place' : 'places'} · ${groups.length} ${groups.length === 1 ? 'region' : 'regions'}`}
                items={items}
                onSelect={railItem => onSelect(railItem.id)}
            />
        </section>
    );
};

const CountryGroups: React.FC<{ view: ListView; items: VisitedItem[]; hideTone?: boolean; onOpen: (item: VisitedItem) => void; empty: React.ReactNode }> = ({ view, items, hideTone = false, onOpen, empty }) => {
    const groups = useMemo(() => groupByRegion(items, i => i.code), [items]);
    if (items.length === 0) return <EmptyCard>{empty}</EmptyCard>;
    if (view === 'rail') {
        const byId = new Map(items.map(i => [i.id, i]));
        return (
            <PlacesRail
                title="Countries"
                groups={groups}
                onSelect={id => { const item = byId.get(id); if (item) onOpen(item); }}
                toItem={(c, region) => ({
                    id: c.id,
                    title: c.name,
                    location: hideTone ? region : `${region} · ${TONE_LABEL[toneOf(c)]}`,
                    meta: c.visitDate ? formatDate(c.visitDate, 'month-year') : undefined,
                    art: <FlagArt code={c.code} tone={toneOf(c)} />,
                })}
            />
        );
    }
    return (
        <div>
            {groups.map(group => (
                <section key={group.region} className="mt-7 first:mt-0">
                    <RegionHeading region={group.region} count={group.items.length} />
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                        {group.items.map(item => <CountryTile key={item.id} item={item} hideTone={hideTone} onClick={() => onOpen(item)} />)}
                    </div>
                </section>
            ))}
        </div>
    );
};

const CityGroups: React.FC<{
    view: ListView;
    items: VisitedItem[];
    storedIds: Set<string>;
    onOpen: (item: VisitedItem) => void;
    empty: React.ReactNode;
}> = ({ view, items, storedIds, onOpen, empty }) => {
    const groups = useMemo(() => groupByRegion(items, i => i.countryCode), [items]);
    if (items.length === 0) return <EmptyCard>{empty}</EmptyCard>;
    if (view === 'rail') {
        const byId = new Map(items.map(i => [i.id, i]));
        return (
            <PlacesRail
                title="Cities"
                groups={groups}
                // Places that come from trips can't be edited here, so only stored cities open.
                onSelect={id => { const item = byId.get(id); if (item) onOpen(item); }}
                toItem={(c, region) => ({
                    id: c.id,
                    title: c.name,
                    location: c.countryName || region,
                    meta: [c.visitDate ? formatDate(c.visitDate, 'month-year') : null, storedIds.has(c.id) ? null : 'From trips'].filter(Boolean).join(' · ') || undefined,
                    art: <FlagArt code={c.countryCode} tone="visited" />,
                })}
            />
        );
    }
    return (
        <div>
            {groups.map(group => (
                <section key={group.region} className="mt-7 first:mt-0">
                    <RegionHeading region={group.region} count={group.items.length} />
                    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
                        {group.items.map(item => {
                            const stored = storedIds.has(item.id);
                            return <CityTile key={item.id} item={item} derived={!stored} onClick={() => onOpen(item)} />;
                        })}
                    </div>
                </section>
            ))}
        </div>
    );
};

export default AtlasNew;
