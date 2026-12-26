import React, { useMemo, useRef, useState } from 'react';
import { useOverlayA11y } from '../../../hooks/useOverlayA11y';
import type { Carrier, User } from '../../../types';
import {
    buildAviationPassport,
    EARTH_CIRCUMFERENCE_KM,
    formatDistanceUnit,
    MOON_AVG_DISTANCE_KM,
    type AviationPassportReportData,
    type RankedFlightRecord,
} from '../../../utils/aviationPassportModel';
import type { FlightFilterState } from '../../../utils/flightFilters';
import type { CarrierAttribution } from '../../../utils/flightReportScope';
import { formatDate } from '../../../utils/formatters';
import { downloadText } from '../../../utils/downloadBlob';
import { formatMinutes, type JourneyRecord } from '../../../utils/journeysModel';
import {
    Airplane, ArrowLeft, ArrowsClockwise, CheckCircle, Clock, DownloadSimple, Export, Globe, MapTrifold, X,
} from '../../ui/hugeicons';
import { RpCarrierLogo } from '../CarrierLogos';
import { RpChip } from '../ui';
import { InfoPopover, OverflowMenu, PrimaryButton, SegmentedControl, SelectMenu } from '../controls';
import {
    EditorialSectionHeader,
    RankedBarList,
    StickyYearBar,
    type RankedBarRow,
} from './AviationPrimitives';
import { AircraftReport } from './AircraftReport';
import { DelayReport } from './DelayReport';
import { ReportShareModal } from './ReportShareModal';
import type { ShareCardRequest } from '../../../utils/reportShareCanvas';
import { RoutesMap } from './RoutesMap';
import { cn } from '../../../utils/cn';

type FrequencyTab = 'year' | 'month' | 'weekday';
type AirlineMetricTab = 'flights' | 'distance' | 'time';
type CorridorMode = 'directional' | 'combined';

function downloadPassportJson(data: AviationPassportReportData, periodLabel: string) {
    const payload = {
        exportedAt: new Date().toISOString(),
        period: periodLabel,
        attribution: data.carrierAttribution,
        airportVisitMode: data.airportVisitMode,
        headline: data.headline,
        classifications: data.classifications,
        airlines: data.airlines,
        airports: data.airports.map(a => ({
            code: a.code,
            name: a.name,
            countryCode: a.countryCode,
            visits: a.visits,
            departures: a.departures,
            arrivals: a.arrivals,
            connectionsDeduped: a.connectionsDeduped,
        })),
        countries: data.countries,
    };
    downloadText(JSON.stringify(payload, null, 2), `wandergrid-aviation-passport-${periodLabel}.json`, 'application/json');
}

const FlightRecordMiniList: React.FC<{
    title: string;
    rows: RankedFlightRecord[];
    metric: 'distance' | 'duration';
    unit: 'km' | 'mi';
    onOpen: (flightId: string) => void;
}> = ({ title, rows, metric, unit, onOpen }) => {
    const [showAll, setShowAll] = useState(false);
    const visible = showAll ? rows.slice(0, 10) : rows.slice(0, 3);
    if (rows.length === 0) return null;

    return (
        <div className="flex flex-col gap-2">
            <h4 className="text-xs font-semibold uppercase tracking-wide text-rp-muted">{title}</h4>
            <ul className="flex flex-col divide-y divide-rp-line rounded-rp-card border border-rp-line bg-rp-surface px-3">
                {visible.map((row, idx) => (
                    <li key={`${row.flightId}-${idx}`}>
                        <button
                            type="button"
                            onClick={() => onOpen(row.flightId)}
                            className="flex min-h-11 w-full items-center justify-between gap-3 py-2 text-left text-xs transition-colors hover:text-rp-navy"
                        >
                            <div className="min-w-0">
                                <p className="truncate font-semibold text-rp-ink">
                                    {row.originCode} → {row.destCode} · {row.airline} {row.flightNumber}
                                </p>
                                <p className="text-2xs text-rp-muted">
                                    {row.date ? formatDate(row.date, 'short-with-year') : 'Undated'} · {metric === 'distance' ? row.distanceBasis.replace('_', '-') : row.timeBasis}
                                </p>
                            </div>
                            <span className="rp-tabular shrink-0 font-bold text-rp-ink">
                                {metric === 'distance' ? formatDistanceUnit(row.km, unit) : formatMinutes(row.minutes)}
                            </span>
                        </button>
                    </li>
                ))}
            </ul>
            {rows.length > 3 ? (
                <button
                    type="button"
                    onClick={() => setShowAll(v => !v)}
                    className="self-start text-xs font-semibold text-rp-navy hover:underline"
                >
                    {showAll ? 'Show fewer records' : `Show ${Math.min(rows.length, 10)} records`}
                </button>
            ) : null}
        </div>
    );
};

export const AviationPassportReport: React.FC<{
    records: JourneyRecord[];
    users: User[];
    selectedYear: string;
    onYearChange: (year: string) => void;
    onFilterLog: (patch: Partial<FlightFilterState>) => void;
    onOpenFlight: (rec: JourneyRecord) => void;
    onOpenMap?: () => void;
    onOpenDelayReport?: () => void;
    onOpenAircraftReport?: () => void;
    unit?: 'km' | 'mi';
    brandfetchApiKey?: string;
    carriers?: Carrier[];
    now?: number;
}> = ({
    records,
    users,
    selectedYear,
    onYearChange,
    onFilterLog,
    onOpenFlight,
    onOpenMap,
    onOpenDelayReport,
    onOpenAircraftReport,
    unit: initialUnit = 'km',
    brandfetchApiKey,
    carriers,
    now,
}) => {
    const [passportOpen, setPassportOpen] = useState(false);
    const [delayOpen, setDelayOpen] = useState(false);
    const [aircraftOpen, setAircraftOpen] = useState(false);
    const [shareReq, setShareReq] = useState<Omit<ShareCardRequest, 'layout' | 'includeTravelerLabel'> | null>(null);
    const [travelerId, setTravelerId] = useState<string | 'all'>('all');
    const [unit, setUnit] = useState<'km' | 'mi'>(initialUnit);
    const [attribution, setAttribution] = useState<CarrierAttribution>('operating');
    const [dedup8h, setDedup8h] = useState(true);
    const [showCoverName, setShowCoverName] = useState(false);
    const [flagsExpanded, setFlagsExpanded] = useState(false);

    const [freqTab, setFreqTab] = useState<FrequencyTab>('month');
    const [airlineMetric, setAirlineMetric] = useState<AirlineMetricTab>('flights');
    const [corridorMode, setCorridorMode] = useState<CorridorMode>('directional');

    const [selectedAirportCode, setSelectedAirportCode] = useState<string | null>(null);
    const [selectedAirlineKey, setSelectedAirlineKey] = useState<string | null>(null);

    const report = useMemo(
        () => buildAviationPassport(records, {
            year: selectedYear,
            travelerId,
            dedup8h,
            carrierAttribution: attribution,
            unit,
            now,
        }),
        [records, selectedYear, travelerId, dedup8h, attribution, unit, now],
    );

    const dialogRef = useRef<HTMLDivElement>(null);
    useOverlayA11y(passportOpen, dialogRef, () => setPassportOpen(false));

    const recordMap = useMemo(() => new Map(records.map(r => [r.flight.id, r])), [records]);

    const openFlightById = (id: string) => {
        const rec = recordMap.get(id);
        if (rec) {
            setPassportOpen(false);
            onOpenFlight(rec);
        }
    };

    const topModel = report.aircraftCatalog.models[0];
    const delayedCount = report.punctuality.anyLateCount;
    const delayRatePct = report.punctuality.sampleSize > 0
        ? Math.round((delayedCount / report.punctuality.sampleSize) * 100)
        : 0;
    const grossDelayHours = Math.floor(report.punctuality.totalPositiveDelayMin / 60);
    const grossDelayMins = report.punctuality.totalPositiveDelayMin % 60;

    const selectedTravelerName = travelerId === 'all'
        ? 'All Travelers'
        : users.find(u => u.id === travelerId)?.name || 'Traveler';

    const activeFreqBins = freqTab === 'year'
        ? report.frequencies.byYear
        : freqTab === 'month'
            ? report.frequencies.byMonth
            : report.frequencies.byWeekday;
    const maxFreq = Math.max(1, ...activeFreqBins.map(b => b.flights));

    const sortedAirlines = useMemo(() => {
        const list = report.airlines.slice();
        if (airlineMetric === 'distance') list.sort((a, b) => b.km - a.km || b.flights - a.flights);
        else if (airlineMetric === 'time') list.sort((a, b) => b.minutes - a.minutes || b.flights - a.flights);
        else list.sort((a, b) => b.flights - a.flights || b.km - a.km);
        return list;
    }, [report.airlines, airlineMetric]);

    const airlineRankRows: RankedBarRow[] = useMemo(() => sortedAirlines.map(a => ({
        id: a.key,
        label: a.name,
        value: airlineMetric === 'distance' ? a.km : airlineMetric === 'time' ? a.minutes : a.flights,
        formattedValue: airlineMetric === 'distance'
            ? formatDistanceUnit(a.km, unit)
            : airlineMetric === 'time'
                ? formatMinutes(a.minutes)
                : `${a.flights}`,
        leading: (
            <RpCarrierLogo
                provider={a.name}
                identifier={a.code}
                brandfetchApiKey={brandfetchApiKey}
                carriers={carriers}
                fallback={Airplane}
                size="sm"
            />
        ),
    })), [sortedAirlines, airlineMetric, unit, brandfetchApiKey, carriers]);

    const airportRankRows: RankedBarRow[] = useMemo(() => report.airports.map(ap => ({
        id: ap.code,
        label: `${ap.code} · ${ap.city}`,
        value: ap.visits,
        formattedValue: `${ap.visits}`,
        leading: <span className="text-base leading-none" aria-hidden>{ap.flag}</span>,
    })), [report.airports]);

    const activeRoutes = corridorMode === 'combined' ? report.routesCombined : report.routesDirectional;
    const routeRankRows: RankedBarRow[] = useMemo(() => activeRoutes.map(r => ({
        id: r.key,
        label: r.label,
        value: r.flights,
        formattedValue: `${r.flights} · ${formatDistanceUnit(r.km, unit)}`,
    })), [activeRoutes, unit]);

    const selectedAirport = selectedAirportCode
        ? report.airports.find(a => a.code === selectedAirportCode) || null
        : null;
    const selectedAirline = selectedAirlineKey
        ? report.airlines.find(a => a.key === selectedAirlineKey) || null
        : null;

    const visibleFlags = flagsExpanded ? report.countries : report.countries.slice(0, 10);
    const hiddenFlagsCount = Math.max(0, report.countries.length - visibleFlags.length);

    return (
        <div className="flex flex-col gap-5" data-testid="aviation-passport-hub">
            {/* Editorial Report Hub: 3 Thematic Report Covers (FUI-023) */}
            <div className="grid gap-4 lg:grid-cols-3">
                {/* 1. Primary Aviation Passport Cover Card */}
                <article
                    data-testid="passport-teaser-card"
                    className="av-passport-cover flex flex-col justify-between gap-5 rounded-rp-tile p-5 rp-shadow-raised"
                >
                    <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0">
                            <p className="text-2xs font-semibold uppercase tracking-[0.14em] text-av-passport-gold">
                                Aviation Passport · {selectedYear === 'all' ? 'All Time' : selectedYear}
                            </p>
                            <h2 className="rp-tabular mt-1.5 text-2xl font-semibold leading-tight tracking-[-0.02em] text-white">
                                {report.headline.flightsCount.toLocaleString()} Completed Flights
                            </h2>
                            <p className="mt-1 text-xs leading-relaxed text-white/75">
                                {formatDistanceUnit(report.headline.distanceKm, unit)} · {formatMinutes(report.headline.totalMinutes)} in the sky
                            </p>
                        </div>
                        <span className="shrink-0 rounded-full bg-white/10 px-2.5 py-1 text-2xs font-medium text-white/95">
                            {report.headline.distinctCountries} {report.headline.distinctCountries === 1 ? 'country' : 'countries'}
                        </span>
                    </div>

                    <div className="flex flex-wrap items-baseline gap-x-5 gap-y-1.5 text-xs text-white/80">
                        <span className="inline-flex items-baseline gap-1.5">
                            <strong className="rp-tabular text-lg font-semibold leading-none text-white">{report.headline.distinctAirports}</strong>
                            <span>airports</span>
                        </span>
                        <span className="inline-flex items-baseline gap-1.5">
                            <strong className="rp-tabular text-lg font-semibold leading-none text-white">{report.headline.distinctAirlines}</strong>
                            <span>airlines</span>
                        </span>
                        <span className="inline-flex items-baseline gap-1.5">
                            <strong className="rp-tabular text-lg font-semibold leading-none text-white">{report.headline.earthLaps}×</strong>
                            <span>Earth</span>
                        </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-white/15 pt-3.5">
                        <div className="flex -space-x-1 overflow-hidden">
                            {report.countries.slice(0, 6).map(c => (
                                <span key={c.countryCode} title={c.name} className="inline-block text-base">{c.flag}</span>
                            ))}
                        </div>
                        <button
                            type="button"
                            onClick={() => setPassportOpen(true)}
                            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-white px-4 text-xs font-semibold text-av-passport transition-transform hover:scale-[1.02] md:min-h-10"
                        >
                            <Globe size={14} aria-hidden /> Open Passport
                        </button>
                    </div>
                </article>

                {/* 2. Delay Story Teaser Card */}
                <article
                    data-testid="delay-teaser-card"
                    className="av-delay-cover flex flex-col justify-between gap-5 rounded-rp-tile p-5 rp-shadow-raised"
                >
                    <div>
                        <p className="text-2xs font-semibold uppercase tracking-[0.14em] text-av-delay-amber">
                            Delay Report · {selectedYear === 'all' ? 'All Time' : selectedYear}
                        </p>
                        <div className="mt-2 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
                            {/* No verified arrivals means no delay figure, not a reassuring "0h 00m". */}
                            <span className="av-flap-cell rp-tabular rounded-lg px-2.5 py-1 text-2xl font-semibold leading-tight tracking-[-0.02em] text-white">
                                {report.punctuality.sampleSize > 0 ? `${grossDelayHours}h ${String(grossDelayMins).padStart(2, '0')}m` : '—'}
                            </span>
                            <span className="text-xs font-medium text-white/80">
                                {report.punctuality.sampleSize > 0 ? 'gross arrival delay' : 'no verified arrivals yet'}
                            </span>
                        </div>
                    </div>

                    <p className="text-sm leading-snug text-white/85">
                        {report.punctuality.sampleSize > 0
                            ? `${delayedCount} of ${report.punctuality.sampleSize} verified arrivals late (${delayRatePct}%)`
                            : `Delays count only flights with an actual arrival time (0 of ${report.punctuality.totalEvaluatedEligible}). Track a flight or add its actual times.`}
                    </p>

                    <div className="flex items-center justify-between gap-2 border-t border-white/15 pt-3.5">
                        <span className="text-xs text-white/70">Actual vs scheduled arrival</span>
                        <button
                            type="button"
                            onClick={() => {
                                if (onOpenDelayReport) onOpenDelayReport();
                                else setDelayOpen(true);
                            }}
                            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full bg-av-delay-amber px-4 text-xs font-semibold text-av-signage-ink transition-transform hover:scale-[1.02] md:min-h-10"
                        >
                            <Clock size={14} aria-hidden /> Delay Report
                        </button>
                    </div>
                </article>

                {/* 3. Aircraft Report Teaser Card */}
                <article
                    data-testid="aircraft-teaser-card"
                    className="av-aircraft-cover flex flex-col justify-between gap-5 rounded-rp-tile border border-rp-line p-5 rp-shadow-rest"
                >
                    <div>
                        <p className="text-2xs font-semibold uppercase tracking-[0.14em] text-rp-navy">
                            Fleet &amp; Aircraft · {selectedYear === 'all' ? 'All Time' : selectedYear}
                        </p>
                        <h3 className="mt-1.5 truncate text-2xl font-semibold leading-tight tracking-[-0.02em] text-rp-ink">
                            {topModel ? topModel.model : 'No Aircraft Recorded'}
                        </h3>
                        <p className="mt-1.5 text-sm leading-snug text-rp-muted">
                            {topModel
                                ? `${topModel.completedCount} flight${topModel.completedCount === 1 ? '' : 's'} · ${report.aircraftCatalog.models.length} distinct types · ${report.aircraftCatalog.airframes.length} tails`
                                : 'Add aircraft types or registrations to explore fleet history.'}
                        </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 border-t border-rp-line pt-3.5">
                        <span className="rp-tabular text-xs text-rp-muted">
                            {report.aircraftCatalog.coverage.withAircraftType} of {report.aircraftCatalog.coverage.completedTotal} with aircraft info
                        </span>
                        <button
                            type="button"
                            onClick={() => {
                                if (onOpenAircraftReport) onOpenAircraftReport();
                                else setAircraftOpen(true);
                            }}
                            className="inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border border-rp-line bg-rp-surface px-4 text-xs font-semibold text-rp-ink hover:bg-rp-inset md:min-h-10"
                        >
                            <Airplane size={14} aria-hidden /> Aircraft Report
                        </button>
                    </div>
                </article>
            </div>

            {/* Full-Screen Aviation Passport Dialog (`FUI-024`..`FUI-036`) */}
            {passportOpen ? (
                <div
                    ref={dialogRef}
                    tabIndex={-1}
                    role="dialog"
                    aria-modal="true"
                    aria-label="Aviation Passport Full Report"
                    data-testid="aviation-passport-fullscreen"
                    className="fixed inset-0 z-modal overflow-y-auto bg-rp-canvas"
                >
                    {/* Sticky header bar */}
                    <header className="sticky top-0 z-sticky flex flex-wrap items-center justify-between gap-3 border-b border-rp-line bg-rp-surface/95 px-4 py-3 backdrop-blur-sm sm:px-6">
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => setPassportOpen(false)}
                                className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-3 text-xs font-semibold text-rp-ink hover:bg-rp-line md:min-h-10"
                            >
                                <ArrowLeft size={14} aria-hidden /> Back
                            </button>
                            <span className="text-sm font-bold text-rp-ink">Aviation Passport</span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            {users.length > 1 ? (
                                <SelectMenu<string>
                                    size="sm"
                                    label="Filter report by traveler"
                                    value={travelerId}
                                    onChange={setTravelerId}
                                    options={[
                                        { value: 'all', label: 'All travelers' },
                                        ...users.map(u => ({ value: u.id, label: u.name })),
                                    ]}
                                />
                            ) : null}

                            <SegmentedControl<'km' | 'mi'>
                                compact
                                label="Distance units"
                                value={unit}
                                onChange={setUnit}
                                options={[
                                    { value: 'km', label: 'KM' },
                                    { value: 'mi', label: 'MI' },
                                ]}
                            />

                            <OverflowMenu
                                label="More passport options"
                                items={[
                                    {
                                        id: 'attribution',
                                        label: `Carrier: ${attribution === 'operating' ? 'Operating' : 'Marketing'} (switch)`,
                                        icon: ArrowsClockwise,
                                        onSelect: () => setAttribution(a => (a === 'operating' ? 'marketing' : 'operating')),
                                    },
                                    {
                                        id: 'export',
                                        label: 'Export report JSON',
                                        icon: DownloadSimple,
                                        separated: true,
                                        onSelect: () => downloadPassportJson(report, selectedYear),
                                    },
                                ]}
                            />

                            <PrimaryButton
                                icon={Export}
                                onClick={() => setShareReq({
                                    kind: 'passport',
                                    periodLabel: selectedYear,
                                    travelerLabel: selectedTravelerName !== 'All Travelers' ? selectedTravelerName : undefined,
                                    passport: report,
                                })}
                            >
                                Share
                            </PrimaryButton>

                            <button
                                type="button"
                                onClick={() => setPassportOpen(false)}
                                aria-label="Close Aviation Passport"
                                className="inline-flex size-11 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink hover:bg-rp-inset md:size-10"
                            >
                                <X size={16} />
                            </button>
                        </div>
                    </header>

                    {/* Sticky Year Selector */}
                    <StickyYearBar
                        years={report.scoped.yearsAvailable}
                        value={selectedYear}
                        onChange={onYearChange}
                        className="px-4 sm:px-6"
                    />

                    <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 py-6 sm:px-6">
                        {/* Full-screen Passport Cover */}
                        <section className="av-passport-cover flex flex-col gap-5 rounded-rp-card p-6 rp-shadow-float sm:p-8" aria-label="Passport Cover">
                            <div className="flex flex-wrap items-start justify-between gap-4">
                                <div>
                                    <p className="text-xs font-bold uppercase tracking-[0.2em] text-av-passport-gold">
                                        {selectedYear === 'all' ? 'Lifetime Flight Record' : `${selectedYear} Aviation Year`} · {selectedTravelerName}
                                    </p>
                                    <h1 className="mt-1 text-3xl font-bold tracking-tight text-white sm:text-4xl">
                                        {showCoverName && selectedTravelerName !== 'All Travelers' ? `${selectedTravelerName}’s Passport` : 'Aviation Passport'}
                                    </h1>
                                    <label className="mt-2 inline-flex cursor-pointer items-center gap-1.5 text-2xs text-white/75">
                                        <input
                                            type="checkbox"
                                            checked={showCoverName}
                                            onChange={e => setShowCoverName(e.target.checked)}
                                            className="rounded border-white/30"
                                        />
                                        Display traveler label on cover (no ID numbers shown)
                                    </label>
                                </div>

                                {onOpenMap ? (
                                    <button
                                        type="button"
                                        onClick={() => { setPassportOpen(false); onOpenMap(); }}
                                        className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-white/15 px-3.5 text-xs font-semibold text-white hover:bg-white/25"
                                    >
                                        <MapTrifold size={14} aria-hidden /> Explore Map 2.0
                                    </button>
                                ) : null}
                            </div>

                            {report.headline.flightsCount === 0 ? (
                                <div className="rounded-rp-card bg-white/10 p-6 text-center text-sm text-white/90" data-testid="passport-empty-state">
                                    No completed flights recorded for {selectedYear === 'all' ? 'this scope' : selectedYear}. Select another year or traveler above.
                                </div>
                            ) : (
                                <>
                                    <div className="overflow-hidden rounded-rp-card bg-white/5 p-3">
                                        <RoutesMap
                                            routes={report.worldRoutes}
                                            label="Personalized world route summary map"
                                            className="h-52 w-full sm:h-64"
                                        />
                                        <p className="mt-1 text-center text-2xs text-white/70">
                                            Geographic summary routes ({report.worldRoutes.length} corridors) · Actual tracks available inside individual flights
                                        </p>
                                    </div>

                                    {/* Country Flag Ribbon */}
                                    {report.countries.length > 0 ? (
                                        <div className="flex flex-col gap-2">
                                            <div className="flex flex-wrap items-center gap-2">
                                                {visibleFlags.map(c => (
                                                    <span
                                                        key={c.countryCode}
                                                        title={`${c.name} (${c.flights} sector endpoints)`}
                                                        aria-label={c.name}
                                                        className="inline-flex items-center gap-1.5 rounded-full bg-white/10 px-2.5 py-1 text-xs font-medium text-white"
                                                    >
                                                        <span>{c.flag}</span>
                                                        <span>{c.countryCode}</span>
                                                    </span>
                                                ))}
                                                {hiddenFlagsCount > 0 ? (
                                                    <button
                                                        type="button"
                                                        onClick={() => setFlagsExpanded(true)}
                                                        className="rounded-full bg-av-passport-gold px-2.5 py-1 text-2xs font-bold text-av-signage-ink"
                                                    >
                                                        +{hiddenFlagsCount} more
                                                    </button>
                                                ) : null}
                                            </div>
                                        </div>
                                    ) : null}

                                    {/* Cover KPIs */}
                                    <dl className="grid grid-cols-2 gap-4 border-t border-white/15 pt-4 sm:grid-cols-4">
                                        <div>
                                            <dt className="text-2xs uppercase tracking-wider text-white/70">Flights</dt>
                                            <dd className="rp-tabular mt-0.5 text-2xl font-bold text-white">{report.headline.flightsCount.toLocaleString()}</dd>
                                            <dd className="text-2xs text-white/75">{report.classifications.domestic} dom · {report.classifications.international} intl</dd>
                                        </div>
                                        <div>
                                            <dt className="text-2xs uppercase tracking-wider text-white/70">Distance</dt>
                                            <dd className="rp-tabular mt-0.5 text-2xl font-bold text-white">{formatDistanceUnit(report.headline.distanceKm, unit)}</dd>
                                            <dd className="text-2xs text-white/75">{report.headline.earthLaps}x Earth circumference</dd>
                                        </div>
                                        <div>
                                            <dt className="text-2xs uppercase tracking-wider text-white/70">Time in Sky</dt>
                                            <dd className="rp-tabular mt-0.5 text-2xl font-bold text-white">{formatMinutes(report.headline.totalMinutes)}</dd>
                                            <dd className="text-2xs text-white/75">{report.headline.timeEquivalents.days} days</dd>
                                        </div>
                                        <div>
                                            <dt className="text-2xs uppercase tracking-wider text-white/70">Network</dt>
                                            <dd className="rp-tabular mt-0.5 text-2xl font-bold text-white">
                                                {report.headline.distinctAirports} airports
                                            </dd>
                                            <dd className="text-2xs text-white/75">
                                                {report.headline.distinctAirlines} airlines · {report.classifications.longHaul} long-haul
                                            </dd>
                                        </div>
                                    </dl>
                                </>
                            )}
                        </section>

                        {report.headline.flightsCount > 0 ? (
                            <>
                                {/* Section 1: Flights & Distribution (`FUI-026`, `FUI-027`) */}
                                <section aria-label="Flights & Seasonality" className="flex flex-col gap-4 border-b border-rp-line pb-8">
                                    <div className="flex flex-wrap items-start justify-between gap-3">
                                        <div className="flex items-center gap-1.5">
                                            <div>
                                                <div className="flex items-center gap-1">
                                                    <h2 className="text-lg font-semibold tracking-tight text-rp-ink sm:text-xl">Flights &amp; classifications</h2>
                                                    <InfoPopover label="About flight counts" title="How flights are classified">
                                                        <p>Counts completed flight segments using departure-local dates ({report.headline.uniquePhysicalFlights} unique flights).</p>
                                                        <p>Long-haul is 4,000 km or more. Domestic vs international uses airport country codes.</p>
                                                    </InfoPopover>
                                                </div>
                                                <p className="mt-0.5 text-xs text-rp-muted">{report.headline.flightsCount} flights ({report.headline.uniquePhysicalFlights} unique)</p>
                                            </div>
                                        </div>
                                        <SegmentedControl<FrequencyTab>
                                            compact
                                            label="Frequency granularity"
                                            value={freqTab}
                                            onChange={setFreqTab}
                                            options={[
                                                { value: 'year', label: 'Year' },
                                                { value: 'month', label: 'Month' },
                                                { value: 'weekday', label: 'Weekday' },
                                            ]}
                                        />
                                    </div>

                                    {report.yoy ? (
                                        <p className="text-xs font-medium text-rp-navy" data-testid="passport-yoy">
                                            Year-on-year vs {report.yoy.priorPeriod}{report.yoy.elapsedComparable ? ' (same elapsed YTD window)' : ''}:{' '}
                                            <strong className="rp-tabular">
                                                {report.yoy.currentFlights - report.yoy.priorFlights >= 0 ? '+' : ''}
                                                {report.yoy.currentFlights - report.yoy.priorFlights} flights
                                            </strong>{' '}
                                            ({formatDistanceUnit(report.yoy.currentKm, unit)} vs {formatDistanceUnit(report.yoy.priorKm, unit)})
                                        </p>
                                    ) : null}

                                    <div className="grid grid-cols-3 gap-2 rounded-rp-card border border-rp-line bg-rp-surface p-3 text-xs sm:grid-cols-6">
                                        <div><span className="text-rp-muted block">Domestic</span><strong className="rp-tabular text-sm text-rp-ink">{report.classifications.domestic}</strong></div>
                                        <div><span className="text-rp-muted block">International</span><strong className="rp-tabular text-sm text-rp-ink">{report.classifications.international}</strong></div>
                                        <div><span className="text-rp-muted block">Unknown geo</span><strong className="rp-tabular text-sm text-rp-muted">{report.classifications.unknownGeography}</strong></div>
                                        <div><span className="text-rp-muted block">Short (&lt;1.5k)</span><strong className="rp-tabular text-sm text-rp-ink">{report.classifications.shortHaul}</strong></div>
                                        <div><span className="text-rp-muted block">Medium</span><strong className="rp-tabular text-sm text-rp-ink">{report.classifications.mediumHaul}</strong></div>
                                        <div><span className="text-rp-muted block">Long (&gt;=4k km)</span><strong className="rp-tabular text-sm text-rp-ink">{report.classifications.longHaul}</strong></div>
                                    </div>

                                    {/* Accessible Bar Chart (zero bins preserved) */}
                                    <div className="flex items-end gap-2 rounded-rp-card border border-rp-line bg-rp-surface p-4" style={{ minHeight: '150px' }}>
                                        {activeFreqBins.map(bin => {
                                            const pct = bin.flights > 0 ? Math.max(8, Math.round((bin.flights / maxFreq) * 100)) : 2;
                                            return (
                                                <button
                                                    key={bin.key}
                                                    type="button"
                                                    disabled={bin.flights === 0}
                                                    onClick={() => {
                                                        if (freqTab === 'year') {
                                                            onYearChange(bin.key);
                                                        } else {
                                                            setPassportOpen(false);
                                                            onFilterLog({ query: '' });
                                                        }
                                                    }}
                                                    className="flex min-w-0 flex-1 flex-col items-center gap-1 disabled:opacity-50"
                                                    title={`${bin.label}: ${bin.flights} flights`}
                                                >
                                                    <span className="rp-tabular text-2xs font-bold text-rp-ink">{bin.flights}</span>
                                                    <div className="flex h-24 w-full items-end rounded-xl bg-rp-inset/40">
                                                        <div
                                                            className="w-full rounded-xl bg-av-passport-accent transition-[height]"
                                                            style={{ height: `${pct}%` }}
                                                        />
                                                    </div>
                                                    <span className="truncate text-2xs text-rp-muted">{bin.label}</span>
                                                </button>
                                            );
                                        })}
                                    </div>

                                    <table className="sr-only">
                                        <caption>Flight frequency distribution</caption>
                                        <thead><tr><th>Bucket</th><th>Flights</th><th>Distance km</th></tr></thead>
                                        <tbody>
                                            {activeFreqBins.map(b => (
                                                <tr key={b.key}><td>{b.label}</td><td>{b.flights}</td><td>{b.km}</td></tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </section>

                                {/* Section 2: Distance (`FUI-028`) */}
                                <section aria-label="Distance Analytics" className="flex flex-col gap-4 border-b border-rp-line pb-8">
                                    <div className="flex items-center gap-1">
                                        <h2 className="text-lg font-semibold tracking-tight text-rp-ink sm:text-xl">Distance &amp; reach</h2>
                                        <InfoPopover label="About distance calculations" title="Distance sources">
                                            <p>Uses recorded GPS tracks when available ({report.headline.recordedDistanceCount}), great-circle estimates otherwise ({report.headline.greatCircleCount}); {report.headline.unknownDistanceCount} unknown omitted.</p>
                                            <p>Earth circumference: {EARTH_CIRCUMFERENCE_KM.toLocaleString()} km · Moon distance: {MOON_AVG_DISTANCE_KM.toLocaleString()} km.</p>
                                        </InfoPopover>
                                    </div>
                                    <div className="grid gap-3 sm:grid-cols-3">
                                        <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3.5">
                                            <span className="text-2xs text-rp-muted">Earth circumference</span>
                                            <p className="rp-tabular mt-0.5 text-xl font-bold text-rp-ink">{report.headline.earthLaps}x around</p>
                                        </div>
                                        <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3.5">
                                            <span className="text-2xs text-rp-muted">Distance to Moon</span>
                                            <p className="rp-tabular mt-0.5 text-xl font-bold text-rp-ink">{(report.headline.moonFraction * 100).toFixed(1)}%</p>
                                        </div>
                                        <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3.5">
                                            <span className="text-2xs text-rp-muted">Recorded vs great-circle (n={report.records.matchedTrackCompare.sampleSize})</span>
                                            <p className="rp-tabular mt-0.5 text-sm font-bold text-rp-ink">
                                                {report.records.matchedTrackCompare.sampleSize > 0
                                                    ? `${formatDistanceUnit(report.records.matchedTrackCompare.totalActualKm, unit)} vs ${formatDistanceUnit(report.records.matchedTrackCompare.totalGreatCircleKm, unit)}`
                                                    : 'No full recorded tracks'}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="grid gap-4 sm:grid-cols-2">
                                        <FlightRecordMiniList title="Longest flights by distance" rows={report.records.longestByDistance} metric="distance" unit={unit} onOpen={openFlightById} />
                                        <FlightRecordMiniList title="Shortest flights by distance" rows={report.records.shortestByDistance} metric="distance" unit={unit} onOpen={openFlightById} />
                                    </div>
                                </section>

                                {/* Section 3: Time (`FUI-029`) */}
                                <section aria-label="Flight Time" className="flex flex-col gap-4 border-b border-rp-line pb-8">
                                    <div className="flex items-center gap-1">
                                        <h2 className="text-lg font-semibold tracking-tight text-rp-ink sm:text-xl">Time in the air</h2>
                                        <InfoPopover label="About flight time calculations" title="Duration sources">
                                            <p>Uses {report.headline.actualTimeCount} actual block durations and {report.headline.scheduledFallbackCount} scheduled fallbacks ({report.headline.unknownTimeCount} unknown omitted).</p>
                                            <p>Months use 30.4375 days and years use 365.25 days.</p>
                                        </InfoPopover>
                                    </div>
                                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                        <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3"><span className="text-2xs text-rp-muted">Days</span><p className="rp-tabular text-lg font-bold text-rp-ink">{report.headline.timeEquivalents.days}</p></div>
                                        <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3"><span className="text-2xs text-rp-muted">Weeks</span><p className="rp-tabular text-lg font-bold text-rp-ink">{report.headline.timeEquivalents.weeks}</p></div>
                                        <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3"><span className="text-2xs text-rp-muted">Months</span><p className="rp-tabular text-lg font-bold text-rp-ink">{report.headline.timeEquivalents.months}</p></div>
                                        <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3"><span className="text-2xs text-rp-muted">Years</span><p className="rp-tabular text-lg font-bold text-rp-ink">{report.headline.timeEquivalents.years}</p></div>
                                    </div>
                                    {report.headline.matchedTimingSample.sampleCount > 0 ? (
                                        <p className="text-xs text-rp-muted">
                                            Matched OOOI sample (n={report.headline.matchedTimingSample.sampleCount}):{' '}
                                            <strong className="rp-tabular text-rp-ink">{formatMinutes(report.headline.matchedTimingSample.blockMinutes)}</strong> block ={' '}
                                            <strong className="rp-tabular text-rp-ink">{formatMinutes(report.headline.matchedTimingSample.airborneMinutes)}</strong> airborne +{' '}
                                            <strong className="rp-tabular text-rp-ink">{formatMinutes(report.headline.matchedTimingSample.taxiOutMinutes)}</strong> taxi-out +{' '}
                                            <strong className="rp-tabular text-rp-ink">{formatMinutes(report.headline.matchedTimingSample.taxiInMinutes)}</strong> taxi-in
                                        </p>
                                    ) : null}
                                    <div className="grid gap-4 sm:grid-cols-2">
                                        <FlightRecordMiniList title="Longest flights by duration" rows={report.records.longestByDuration} metric="duration" unit={unit} onOpen={openFlightById} />
                                        <FlightRecordMiniList title="Shortest flights by duration" rows={report.records.shortestByDuration} metric="duration" unit={unit} onOpen={openFlightById} />
                                    </div>
                                </section>

                                {/* Section 4: Airports & Inline Profile (`FUI-030`, `FUI-034`, `A19`) */}
                                <section aria-label="Airports & Visits" className="flex flex-col gap-4 border-b border-rp-line pb-8">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div className="flex items-center gap-1">
                                            <h2 className="text-lg font-semibold tracking-tight text-rp-ink sm:text-xl">Airports &amp; visits</h2>
                                            <InfoPopover label="About airport visit counting" title="How connections are counted">
                                                <p>When enabled, arrivals followed by a departure within 8 hours (480 minutes) for the same traveler count as one connection visit.</p>
                                                <p>Airport counts stay independent from your Atlas visited countries.</p>
                                            </InfoPopover>
                                        </div>
                                        <RpChip selected={dedup8h} onClick={() => setDedup8h(v => !v)} data-testid="airport-dedup-toggle">
                                            <ArrowsClockwise size={13} aria-hidden /> {dedup8h ? 'Merge 8h layovers' : 'Count every takeoff & landing'}
                                        </RpChip>
                                    </div>
                                    <RankedBarList
                                        rows={airportRankRows}
                                        caption="Ranked airports by visits"
                                        barColorClass="bg-av-passport-accent"
                                        onSelectRow={row => setSelectedAirportCode(prev => (prev === row.id ? null : row.id))}
                                    />
                                    {selectedAirport ? (
                                        <div className="rounded-rp-card border border-rp-line bg-rp-surface p-4" data-testid="airport-inline-profile">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div>
                                                    <h4 className="text-sm font-bold text-rp-ink">{selectedAirport.flag} {selectedAirport.code} — {selectedAirport.name}</h4>
                                                    <p className="text-xs text-rp-muted">
                                                        {selectedAirport.departures} departures · {selectedAirport.arrivals} arrivals · {selectedAirport.connectionsDeduped} connections deduped
                                                        {selectedAirport.passport ? ` · First ${selectedAirport.passport.firstVisitDate} · Last ${selectedAirport.passport.lastVisitDate}` : ''}
                                                    </p>
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => { setPassportOpen(false); onFilterLog({ airport: selectedAirport.code }); }}
                                                    className="inline-flex min-h-9 items-center rounded-full bg-rp-ink px-3 text-xs font-semibold text-rp-on-ink"
                                                >
                                                    View flights at {selectedAirport.code}
                                                </button>
                                            </div>
                                        </div>
                                    ) : null}
                                </section>

                                {/* Section 5: Airlines & Inline Profile (`FUI-031`, `FUI-034`) */}
                                <section aria-label="Airlines" className="flex flex-col gap-4 border-b border-rp-line pb-8">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div>
                                            <h2 className="text-lg font-semibold tracking-tight text-rp-ink sm:text-xl">Airline rankings</h2>
                                            <p className="mt-0.5 text-xs text-rp-muted">Grouped by {attribution === 'operating' ? 'operating' : 'marketing'} airline</p>
                                        </div>
                                        <SegmentedControl<AirlineMetricTab>
                                            compact
                                            label="Airline ranking metric"
                                            value={airlineMetric}
                                            onChange={setAirlineMetric}
                                            options={[
                                                { value: 'flights', label: 'Flights' },
                                                { value: 'distance', label: 'Distance' },
                                                { value: 'time', label: 'Time' },
                                            ]}
                                        />
                                    </div>
                                    <RankedBarList
                                        rows={airlineRankRows}
                                        caption={`Ranked airlines by ${airlineMetric}`}
                                        barColorClass="bg-rp-navy"
                                        onSelectRow={row => setSelectedAirlineKey(prev => (prev === row.id ? null : row.id))}
                                    />
                                    {selectedAirline ? (
                                        <div className="rounded-rp-card border border-rp-line bg-rp-surface p-4" data-testid="airline-inline-profile">
                                            <div className="flex flex-wrap items-center justify-between gap-2">
                                                <div>
                                                    <h4 className="text-sm font-bold text-rp-ink">{selectedAirline.name} {selectedAirline.code ? `(${selectedAirline.code})` : ''}</h4>
                                                    <p className="text-xs text-rp-muted">
                                                        {selectedAirline.flights} flights · {formatDistanceUnit(selectedAirline.km, unit)} · {formatMinutes(selectedAirline.minutes)}
                                                        {selectedAirline.alliances.length ? ` · ${selectedAirline.alliances.join(', ')}` : ''}
                                                        {selectedAirline.onTimePct !== null ? ` · ${selectedAirline.onTimePct}% on time (n=${selectedAirline.sampleSize})` : ''}
                                                    </p>
                                                    {selectedAirline.fleetTypes.length > 0 ? (
                                                        <p className="mt-1 text-2xs text-rp-muted">Fleet: {selectedAirline.fleetTypes.join(', ')}</p>
                                                    ) : null}
                                                </div>
                                                <button
                                                    type="button"
                                                    onClick={() => { setPassportOpen(false); onFilterLog({ airline: selectedAirline.name.toLowerCase() }); }}
                                                    className="inline-flex min-h-9 items-center rounded-full bg-rp-ink px-3 text-xs font-semibold text-rp-on-ink"
                                                >
                                                    Filter carrier
                                                </button>
                                            </div>
                                        </div>
                                    ) : null}
                                </section>

                                {/* Section 6: Routes (`FUI-032`) */}
                                <section aria-label="Routes" className="flex flex-col gap-4 border-b border-rp-line pb-8">
                                    <div className="flex flex-wrap items-center justify-between gap-3">
                                        <div className="flex items-center gap-1">
                                            <h2 className="text-lg font-semibold tracking-tight text-rp-ink sm:text-xl">Top air routes</h2>
                                            <InfoPopover label="About route grouping" title="Directional vs combined">
                                                <p>Directional keeps A → B separate from B → A. Combined groups outbound and return legs into a single corridor.</p>
                                            </InfoPopover>
                                        </div>
                                        <SegmentedControl<CorridorMode>
                                            compact
                                            label="Route aggregation"
                                            value={corridorMode}
                                            onChange={setCorridorMode}
                                            options={[
                                                { value: 'directional', label: 'Directional' },
                                                { value: 'combined', label: 'Combined' },
                                            ]}
                                        />
                                    </div>
                                    <RankedBarList
                                        rows={routeRankRows}
                                        caption="Ranked routes"
                                        barColorClass="bg-rp-sea"
                                        onSelectRow={row => {
                                            const hit = activeRoutes.find(r => r.key === row.id);
                                            if (hit) {
                                                setPassportOpen(false);
                                                onFilterLog({ originAirport: hit.originCode, destinationAirport: hit.destCode, airport: 'all' });
                                            }
                                        }}
                                    />
                                </section>

                                {/* Section 7: Countries & Atlas Distinction (`FUI-033`) */}
                                <section aria-label="Countries Reached by Aviation" className="flex flex-col gap-4 border-b border-rp-line pb-8">
                                    <EditorialSectionHeader
                                        title="Countries & Territories Reached by Aviation"
                                        subtitle="Counts countries via departure and arrival airport endpoints only. Transit-only stops do not mutate your confirmed Atlas visited countries."
                                    />
                                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                                        {report.countries.map(c => (
                                            <div key={c.countryCode} className="flex items-center justify-between gap-2 rounded-rp-card border border-rp-line bg-rp-surface px-3 py-2.5 text-xs">
                                                <div className="min-w-0">
                                                    <p className="truncate font-semibold text-rp-ink">
                                                        <span className="mr-1.5" aria-hidden>{c.flag}</span>{c.name}
                                                    </p>
                                                    <p className="text-2xs text-rp-muted">Airports: {c.airports.join(', ')}</p>
                                                </div>
                                                <span className="rp-tabular shrink-0 font-bold text-rp-ink">{c.flights} ops</span>
                                            </div>
                                        ))}
                                    </div>
                                </section>
                            </>
                        ) : null}

                        {/* Methodology & Exclusions Footer Disclosure (`A16`) */}
                        <footer className="flex flex-wrap items-center justify-between gap-2 rounded-rp-card border border-rp-line bg-rp-surface px-4 py-3 text-xs text-rp-muted">
                            <span className="inline-flex items-center gap-1.5">
                                <CheckCircle size={14} className="text-rp-green" aria-hidden />
                                Scope excludes {report.scoped.cancelledCount} cancelled, {report.scoped.proposedCount} proposed, and {report.scoped.upcomingCount} upcoming segments from flown totals
                                {report.scoped.divertedCount > 0 ? ` (${report.scoped.divertedCount} diverted flagged separately)` : ''}.
                            </span>
                            <span className="inline-flex items-center gap-1">
                                <CheckCircle size={13} aria-hidden /> Atlas stays unmodified
                            </span>
                        </footer>
                    </div>
                </div>
            ) : null}

            <DelayReport
                open={delayOpen}
                onClose={() => setDelayOpen(false)}
                records={records}
                users={users}
                selectedYear={selectedYear}
                onYearChange={onYearChange}
                travelerId={travelerId}
                onTravelerChange={setTravelerId}
                attribution={attribution}
                onOpenFlight={onOpenFlight}
                onOpenShare={delayData => setShareReq({
                    kind: 'delay',
                    periodLabel: selectedYear,
                    travelerLabel: selectedTravelerName !== 'All Travelers' ? selectedTravelerName : undefined,
                    delay: delayData,
                })}
                now={now}
            />

            <AircraftReport
                open={aircraftOpen}
                onClose={() => setAircraftOpen(false)}
                records={records}
                users={users}
                selectedYear={selectedYear}
                onYearChange={onYearChange}
                travelerId={travelerId}
                onTravelerChange={setTravelerId}
                unit={unit}
                onFilterLog={onFilterLog}
                onOpenFlight={onOpenFlight}
                onOpenShare={aircraftData => setShareReq({
                    kind: 'aircraft',
                    periodLabel: selectedYear,
                    travelerLabel: selectedTravelerName !== 'All Travelers' ? selectedTravelerName : undefined,
                    aircraft: aircraftData,
                })}
                now={now}
            />

            {shareReq ? <ReportShareModal open request={shareReq} onClose={() => setShareReq(null)} /> : null}
        </div>
    );
};
