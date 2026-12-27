import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useOverlayA11y } from '../../../hooks/useOverlayA11y';
import type { User } from '../../../types';
import { fetchAircraftTailPhoto, type AircraftTailPhoto } from '../../../services/aircraftPhotos';
import {
    buildAircraftReport,
    type AgedFlightRecord,
    type AircraftReportData,
} from '../../../utils/aircraftReportModel';
import {
    resolveAircraftVisual,
    resolveCarrierTailVisual,
} from '../../../utils/aircraftVisuals';
import { formatDistanceUnit } from '../../../utils/aviationPassportModel';
import type { FlightFilterState } from '../../../utils/flightFilters';
import type { AircraftBodyClass } from '../../../utils/flightLogbook';
import { formatDate } from '../../../utils/formatters';
import { formatMinutes, type JourneyRecord } from '../../../utils/journeysModel';
import { Airplane, ArrowLeft, CheckCircle, Export, Seat, X } from '../../ui/hugeicons';
import { InfoPopover, PrimaryButton, SegmentedControl, SelectMenu } from '../controls';
import { EditorialSectionHeader, RankedBarList, StickyYearBar, type RankedBarRow } from './AviationPrimitives';
import { cn } from '../../../utils/cn';

export const AircraftProfileSvg: React.FC<{ model?: string; className?: string }> = ({ model, className }) => {
    const vis = resolveAircraftVisual(model);
    return (
        <svg
            viewBox={vis.viewBox}
            role="img"
            aria-label={`${vis.label} (${vis.attribution})`}
            className={cn('w-full text-rp-ink', className)}
        >
            <path d={vis.tailPath} fill="currentColor" fillOpacity="0.88" />
            <path d={vis.fuselagePath} fill="currentColor" fillOpacity="0.95" />
            <path d={vis.wingPath} fill="currentColor" fillOpacity="0.55" />
            <path d={vis.enginesPath} fill="currentColor" stroke="currentColor" strokeWidth="1" fillOpacity="0.85" />
            <path d={vis.windowsPath} fill="currentColor" fillOpacity="0.25" />
        </svg>
    );
};

export const AircraftVisual: React.FC<{
    model?: string;
    size?: 'hero' | 'thumb';
    className?: string;
}> = ({ model, size = 'hero', className }) => {
    const vis = useMemo(() => resolveAircraftVisual(model), [model]);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        setFailed(false);
    }, [vis.renderUrl]);

    const showRender = Boolean(vis.renderUrl && !failed);
    if (size === 'thumb') {
        return (
            <span
                className={cn(
                    'relative flex aspect-[16/9] h-7 w-12 shrink-0 items-center justify-center overflow-hidden rounded-md',
                    showRender ? 'av-studio-thumb' : 'bg-rp-inset/60',
                    className,
                )}
            >
                {showRender ? (
                    <img
                        src={vis.renderUrl!}
                        alt={vis.renderLabel}
                        loading="lazy"
                        onError={() => setFailed(true)}
                        className="av-studio-img h-full w-full object-cover"
                    />
                ) : (
                    <AircraftProfileSvg model={model} className="h-5 w-9" />
                )}
            </span>
        );
    }

    if (!showRender) {
        return (
            <div
                className={cn(
                    'relative flex min-h-20 w-full items-center justify-center overflow-hidden rounded-rp-tile border border-rp-line/60 bg-rp-inset/50 p-3',
                    className,
                )}
            >
                <AircraftProfileSvg model={model} className="max-h-20" />
            </div>
        );
    }

    return (
        <div className={cn('flex w-full items-center justify-center', className)}>
            <div className="aspect-[16/9] w-full max-w-[360px] overflow-hidden">
                <img
                    src={vis.renderUrl!}
                    alt={`${vis.renderLabel} studio render`}
                    loading="lazy"
                    onError={() => setFailed(true)}
                    className="av-studio-img h-full w-full object-cover"
                />
            </div>
        </div>
    );
};

const TailRegistrationCard: React.FC<{
    registration: string;
    model: string;
    operators: string[];
    completedCount: number;
    registryFlag?: string;
    onSelect: () => void;
}> = ({ registration, model, operators, completedCount, registryFlag, onSelect }) => {
    const [photo, setPhoto] = useState<AircraftTailPhoto | null>(null);
    const [imgFailed, setImgFailed] = useState(false);

    useEffect(() => {
        let active = true;
        setImgFailed(false);
        void fetchAircraftTailPhoto(registration).then(hit => {
            if (active) setPhoto(hit);
        });
        return () => { active = false; };
    }, [registration]);

    const showPhoto = Boolean(photo && !imgFailed);
    return (
        <button
            type="button"
            onClick={onSelect}
            className="flex flex-col gap-2 overflow-hidden rounded-rp-card border border-rp-line bg-rp-surface p-2.5 text-left text-xs transition-colors hover:border-rp-navy"
        >
            {showPhoto ? (
                <div className="relative aspect-[16/9] w-full overflow-hidden rounded-rp-inset bg-rp-inset">
                    <img
                        src={photo!.thumbnailUrl}
                        alt={`${registration} (${model})`}
                        loading="lazy"
                        onError={() => setImgFailed(true)}
                        className="h-full w-full object-cover"
                    />
                    <span className="absolute right-1.5 bottom-1.5 rounded-full bg-black/55 px-2 py-0.5 text-2xs font-medium text-white backdrop-blur-sm">
                        Photo: {photo!.photographer}
                    </span>
                </div>
            ) : null}
            <div className="flex items-center justify-between gap-3 px-0.5">
                <div className="flex min-w-0 items-center gap-2.5">
                    {!showPhoto ? <TailFinSvg code={operators[0]?.slice(0, 2)} carrierName={operators[0]} /> : null}
                    <div className="min-w-0">
                        <p className="rp-tabular truncate font-bold text-rp-ink">
                            {registryFlag ? `${registryFlag} ` : ''}{registration}
                        </p>
                        <p className="truncate text-2xs text-rp-muted">{model} · {operators.join(', ')}</p>
                    </div>
                </div>
                <span className="rp-tabular shrink-0 font-bold text-rp-ink">{completedCount} flt</span>
            </div>
        </button>
    );
};

export const TailFinSvg: React.FC<{ code?: string; carrierName?: string; className?: string }> = ({ code, carrierName, className }) => {
    const tail = resolveCarrierTailVisual(code, carrierName);
    return (
        <svg
            viewBox="0 0 36 32"
            role="img"
            aria-label={`${tail.monogram} tailfin`}
            className={cn('size-8 shrink-0', className)}
        >
            <path d="M 8 30 L 14 4 L 30 4 L 27 30 Z" fill={tail.primaryHex} />
            <path d="M 13 10 L 29 10 L 28.2 15 L 12 15 Z" fill={tail.accentHex} />
            <text
                x="20"
                y="24"
                textAnchor="middle"
                fontSize="8"
                fontWeight="700"
                fill={tail.textHex}
            >
                {tail.monogram}
            </text>
        </svg>
    );
};

const AgeHighlightCard: React.FC<{
    heading: string;
    item: AgedFlightRecord | null;
    onOpenFlight: (flightId: string) => void;
}> = ({ heading, item, onOpenFlight }) => {
    if (!item) return null;
    return (
        <button
            type="button"
            onClick={() => onOpenFlight(item.flightId)}
            className="flex flex-col gap-1 rounded-rp-card border border-rp-line bg-rp-surface p-4 text-left transition-colors hover:border-rp-navy"
        >
            <span className="text-2xs font-bold uppercase tracking-wider text-rp-muted">{heading}</span>
            <p className="rp-tabular text-2xl font-bold text-rp-ink">{item.ageYears} yrs</p>
            <p className="text-xs font-semibold text-rp-ink">{item.model} · {item.tailNumber}</p>
            <p className="text-2xs text-rp-muted">
                Flown {formatDate(item.flightDate, 'short-with-year')} ({item.originCode} → {item.destCode}) · Ref {item.referenceDateLabel} ({item.precision} precision)
            </p>
        </button>
    );
};

type ModelSortMetric = 'flights' | 'time' | 'distance';

export const AircraftReport: React.FC<{
    open: boolean;
    onClose: () => void;
    records: JourneyRecord[];
    users: User[];
    selectedYear: string;
    onYearChange: (year: string) => void;
    travelerId: string | 'all';
    onTravelerChange: (id: string | 'all') => void;
    unit?: 'km' | 'mi';
    onFilterLog: (patch: Partial<FlightFilterState>) => void;
    onOpenFlight: (rec: JourneyRecord) => void;
    onOpenShare?: (data: AircraftReportData) => void;
    now?: number;
}> = ({
    open,
    onClose,
    records,
    users,
    selectedYear,
    onYearChange,
    travelerId,
    onTravelerChange,
    unit = 'km',
    onFilterLog,
    onOpenFlight,
    onOpenShare,
    now,
}) => {
    const [metric, setMetric] = useState<ModelSortMetric>('flights');
    const [bodyFilter, setBodyFilter] = useState<AircraftBodyClass | 'all'>('all');
    const [mfgFilter, setMfgFilter] = useState<string>('all');

    const report = useMemo(
        () => open ? buildAircraftReport(records, { year: selectedYear, travelerId, unit, now }) : null,
        [open, records, selectedYear, travelerId, unit, now],
    );

    const dialogRef = useRef<HTMLDivElement>(null);
    useOverlayA11y(open, dialogRef, onClose);

    const filteredModels = useMemo(() => {
        return (report?.models ?? [])
            .filter(m => (bodyFilter === 'all' ? true : m.bodyClass === bodyFilter))
            .filter(m => (mfgFilter === 'all' ? true : m.manufacturer === mfgFilter))
            .slice()
            .sort((a, b) => {
                if (metric === 'distance') return b.km - a.km || b.completedCount - a.completedCount;
                if (metric === 'time') return b.minutes - a.minutes || b.completedCount - a.completedCount;
                return b.completedCount - a.completedCount || b.km - a.km;
            });
    }, [report?.models, bodyFilter, mfgFilter, metric]);

    const modelRows: RankedBarRow[] = useMemo(() => filteredModels.map(m => ({
        id: m.key,
        label: m.model,
        leading: <AircraftVisual model={m.model} size="thumb" />,
        value: metric === 'distance' ? m.km : metric === 'time' ? m.minutes : m.completedCount,
        formattedValue: metric === 'distance'
            ? formatDistanceUnit(m.km, unit)
            : metric === 'time'
                ? formatMinutes(m.minutes)
                : `${m.completedCount}`,
    })), [filteredModels, metric, unit]);

    if (!report) return null;

    const recordMap = new Map(records.map(r => [r.flight.id, r]));
    const openById = (id: string) => {
        const hit = recordMap.get(id);
        if (hit) {
            onClose();
            onOpenFlight(hit);
        }
    };

    const topModel = report.models[0];
    const maxDecade = Math.max(1, ...report.ages.byDecade.map(d => d.segments));

    return (
        <div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Aircraft Report"
            data-testid="aircraft-report-fullscreen"
            className="fixed inset-0 z-modal overflow-y-auto bg-rp-canvas"
        >
            <header className="sticky top-0 z-sticky flex flex-wrap items-center justify-between gap-3 border-b border-rp-line bg-rp-surface/95 px-4 py-3 backdrop-blur-sm sm:px-6">
                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        onClick={onClose}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-rp-inset px-3 text-xs font-semibold text-rp-ink hover:bg-rp-line"
                    >
                        <ArrowLeft size={14} aria-hidden /> Back
                    </button>
                    <span className="text-sm font-bold text-rp-ink">Aircraft Report</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {users.length > 1 ? (
                        <SelectMenu<string>
                            size="sm"
                            label="Filter aircraft report by traveler"
                            value={travelerId}
                            onChange={onTravelerChange}
                            options={[
                                { value: 'all', label: 'All travelers' },
                                ...users.map(u => ({ value: u.id, label: u.name })),
                            ]}
                        />
                    ) : null}

                    {onOpenShare ? (
                        <PrimaryButton icon={Export} onClick={() => onOpenShare(report)}>
                            Share
                        </PrimaryButton>
                    ) : null}

                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close Aircraft Report"
                        className="inline-flex size-11 items-center justify-center rounded-full border border-rp-line bg-rp-surface text-rp-ink hover:bg-rp-inset md:size-10"
                    >
                        <X size={16} />
                    </button>
                </div>
            </header>

            <StickyYearBar
                years={report.scoped.yearsAvailable}
                value={selectedYear}
                onChange={onYearChange}
                variant="sky"
                className="px-4 sm:px-6"
            />

            <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 py-6 sm:px-6">
                {/* Sky-Blue / Silver Cover */}
                <section className="av-aircraft-cover flex flex-col gap-5 rounded-rp-card border border-rp-line p-6 rp-shadow-float sm:p-8">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                            <p className="text-xs font-bold uppercase tracking-[0.2em] text-rp-navy">
                                Fleet & Cabin Intelligence · {selectedYear === 'all' ? 'All Time' : selectedYear}
                            </p>
                            <h1 className="mt-1 text-3xl font-bold tracking-tight text-rp-ink sm:text-4xl">
                                {report.distinctModelsCount} Aircraft Types
                            </h1>
                            <p className="mt-1 text-xs text-rp-muted">
                                {report.distinctAirframesCount} distinct tail registrations recorded across {report.completedTotal} completed flights
                            </p>
                        </div>
                        <span className="inline-flex items-center gap-1.5 rounded-full bg-rp-surface px-3 py-1 text-xs font-semibold text-rp-ink rp-shadow-soft">
                            <Airplane size={14} className="text-rp-navy" aria-hidden />
                            {report.withAircraftTypeCount}/{report.completedTotal} identified
                        </span>
                    </div>

                    {topModel ? (
                        <div className="av-most-flown-card grid items-center gap-4 overflow-hidden rounded-rp-card border border-rp-line p-5 sm:grid-cols-[1.15fr_1fr] sm:px-6">
                            <div>
                                <span className="text-2xs font-bold uppercase tracking-wider text-rp-muted">Most Flown Type</span>
                                <h2 className="mt-0.5 text-2xl font-bold text-rp-ink">{topModel.model}</h2>
                                <p className="mt-1 text-xs text-rp-muted">
                                    {topModel.completedCount} flights · {formatMinutes(topModel.minutes)} · {formatDistanceUnit(topModel.km, unit)}
                                </p>
                            </div>
                            <AircraftVisual model={topModel.model} size="hero" />
                        </div>
                    ) : (
                        <div className="rounded-rp-card border border-dashed border-rp-line p-6 text-center text-sm text-rp-muted" data-testid="aircraft-empty-state">
                            No aircraft models recorded for {selectedYear === 'all' ? 'this scope' : selectedYear}.
                        </div>
                    )}
                </section>

                {report.completedTotal > 0 ? (
                    <>
                        {/* Manufacturer & Body-Class Share */}
                        <section aria-label="Manufacturer and body class breakdown" className="grid gap-6 border-b border-rp-line pb-8 sm:grid-cols-2">
                            <div className="flex flex-col gap-3">
                                <EditorialSectionHeader
                                    title="Manufacturers"
                                    subtitle={`Share among ${report.withAircraftTypeCount} segments with recorded aircraft model`}
                                />
                                {report.manufacturers.map(m => (
                                    <div key={m.label} className="flex items-center gap-3 text-xs">
                                        <span className="w-28 truncate font-semibold text-rp-ink">{m.label}</span>
                                        <div className="h-4 flex-1 overflow-hidden rounded-full bg-rp-inset">
                                            <div className="h-full rounded-full bg-av-aircraft-bar" style={{ width: `${Math.max(4, m.pct)}%` }} />
                                        </div>
                                        <span className="rp-tabular w-16 text-right font-semibold text-rp-ink">{m.count} ({m.pct}%)</span>
                                    </div>
                                ))}
                            </div>

                            <div className="flex flex-col gap-3">
                                <EditorialSectionHeader
                                    title="Body Classes"
                                    subtitle="Wide-body twin-aisle vs narrow-body single-aisle & regional"
                                />
                                {report.bodyClasses.map(b => (
                                    <div key={b.bodyClass} className="flex items-center gap-3 text-xs">
                                        <span className="w-28 truncate font-semibold text-rp-ink">{b.label}</span>
                                        <div className="h-4 flex-1 overflow-hidden rounded-full bg-rp-inset">
                                            <div className="h-full rounded-full bg-rp-navy" style={{ width: `${Math.max(4, b.pct)}%` }} />
                                        </div>
                                        <span className="rp-tabular w-16 text-right font-semibold text-rp-ink">{b.count} ({b.pct}%)</span>
                                    </div>
                                ))}
                            </div>
                        </section>

                        {/* Aircraft Type Rankings (`FUI-041`) */}
                        <section aria-label="Aircraft type rankings" className="flex flex-col gap-4 border-b border-rp-line pb-8">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div>
                                    <h2 className="text-lg font-semibold tracking-tight text-rp-ink sm:text-xl">Aircraft type rankings</h2>
                                    <p className="mt-0.5 text-xs text-rp-muted">Select a row to view matching flights</p>
                                </div>
                                <SegmentedControl<ModelSortMetric>
                                    compact
                                    label="Aircraft ranking metric"
                                    value={metric}
                                    onChange={setMetric}
                                    options={[
                                        { value: 'flights', label: 'Flights' },
                                        { value: 'time', label: 'Time' },
                                        { value: 'distance', label: 'Distance' },
                                    ]}
                                />
                            </div>

                            <div className="flex flex-wrap gap-2">
                                <SelectMenu<string>
                                    size="sm"
                                    label="Filter by manufacturer"
                                    value={mfgFilter}
                                    onChange={setMfgFilter}
                                    options={[
                                        { value: 'all', label: 'All manufacturers' },
                                        ...report.manufacturers.map(m => ({ value: m.label, label: m.label })),
                                    ]}
                                />
                                <SelectMenu<AircraftBodyClass | 'all'>
                                    size="sm"
                                    label="Filter by body class"
                                    value={bodyFilter}
                                    onChange={setBodyFilter}
                                    options={[
                                        { value: 'all', label: 'All body classes' },
                                        { value: 'wide-body', label: 'Wide-body' },
                                        { value: 'narrow-body', label: 'Narrow-body' },
                                        { value: 'regional', label: 'Regional / Prop' },
                                    ]}
                                />
                            </div>

                            <RankedBarList
                                rows={modelRows}
                                barColorClass="bg-av-aircraft-bar"
                                caption={`Aircraft types ranked by ${metric}`}
                                onSelectRow={row => {
                                    onClose();
                                    onFilterLog({ query: row.label });
                                }}
                            />
                        </section>

                        {/* Blueprint Motif: Registrations & Cabin/Seat Analytics (`FUI-042`, `FUI-043`, `A24`) */}
                        <section aria-label="Blueprint seating and registrations" className="flex flex-col gap-5 border-b border-rp-line pb-8">
                            <div className="av-blueprint-grid rounded-rp-card p-5 rp-shadow-raised">
                                <div className="flex flex-wrap items-start justify-between gap-3">
                                    <div>
                                        <span className="text-2xs font-bold uppercase tracking-[0.16em] text-white/75">
                                            Illustrative Schematic · Cabin & Seats
                                        </span>
                                        <h3 className="mt-1 text-xl font-bold text-white">Cabin Class & Explicit Seat Preferences</h3>
                                    </div>
                                    <span className="inline-flex items-center gap-1 rounded-full bg-white/15 px-3 py-1 text-2xs font-semibold text-white">
                                        <Seat size={13} aria-hidden />
                                        {report.seatPositions.explicitCount}/{report.completedTotal} explicit seat positions
                                    </span>
                                </div>

                                <div className="mt-4 grid gap-4 sm:grid-cols-2">
                                    <div className="rounded-rp-card bg-white/10 p-3.5 text-xs text-white">
                                        <p className="font-semibold uppercase tracking-wider text-white/75">Cabin Breakdown</p>
                                        <ul className="mt-2 space-y-1.5">
                                            {report.cabins.map(c => (
                                                <li key={c.label} className="flex justify-between">
                                                    <span>{c.label}</span>
                                                    <span className="rp-tabular font-bold">{c.count} ({c.pct}%)</span>
                                                </li>
                                            ))}
                                        </ul>
                                    </div>

                                    <div className="rounded-rp-card bg-white/10 p-3.5 text-xs text-white" data-testid="seat-position-breakdown">
                                        <p className="font-semibold uppercase tracking-wider text-white/75">Seat Position (explicitly logged only)</p>
                                        <ul className="mt-2 space-y-1.5">
                                            <li className="flex justify-between"><span>Window</span><strong className="rp-tabular">{report.seatPositions.window}</strong></li>
                                            <li className="flex justify-between"><span>Aisle</span><strong className="rp-tabular">{report.seatPositions.aisle}</strong></li>
                                            <li className="flex justify-between"><span>Middle</span><strong className="rp-tabular">{report.seatPositions.middle}</strong></li>
                                            <li className="flex justify-between text-white/75"><span>Unknown / unset</span><span className="rp-tabular">{report.seatPositions.unknown}</span></li>
                                        </ul>
                                        {report.topSeats.length > 0 ? (
                                            <p className="mt-2 border-t border-white/15 pt-2 text-2xs text-white/85">
                                                Favorite seats: {report.topSeats.slice(0, 4).map(s => `${s.seat} (${s.count})`).join(' · ')}
                                            </p>
                                        ) : null}
                                    </div>
                                </div>
                            </div>

                            {report.airframes.length > 0 ? (
                                <div className="flex flex-col gap-3">
                                    <h3 className="text-sm font-bold text-rp-ink">Frequent Tail Registrations ({report.airframes.length})</h3>
                                    <div className="grid gap-2 sm:grid-cols-2">
                                        {report.airframes.slice(0, 8).map(af => (
                                            <TailRegistrationCard
                                                key={af.registration}
                                                registration={af.registration}
                                                model={af.model}
                                                operators={af.operators}
                                                completedCount={af.completedCount}
                                                registryFlag={af.registryCountry?.flag}
                                                onSelect={() => { onClose(); onFilterLog({ query: af.registration }); }}
                                            />
                                        ))}
                                    </div>
                                </div>
                            ) : null}
                        </section>

                        {/* Historical Aircraft Age at Flight Date (`FUI-044`, `FUI-045`, `A22`) */}
                        <section aria-label="Aircraft Age at Historical Flight Date" className="flex flex-col gap-4 pb-8" data-testid="aircraft-age-section">
                            <div className="flex items-center gap-1">
                                <h2 className="text-lg font-semibold tracking-tight text-rp-ink sm:text-xl">Aircraft age when flown</h2>
                                <InfoPopover label="About aircraft age" title="How age is calculated">
                                    <p>Calculated on the date of each flight rather than today, using verified delivery or manufacture dates only.</p>
                                    <p>{report.ages.knownCount} of {report.completedTotal} flights include a verified date.</p>
                                </InfoPopover>
                            </div>
                            {report.ages.knownCount === 0 ? (
                                <p className="rounded-rp-card border border-dashed border-rp-line p-4 text-xs text-rp-muted">
                                    No flights in this scope include a verified delivery or manufacture date. WanderGrid never estimates airframe age from model launch years.
                                </p>
                            ) : (
                                <>
                                    <div className="grid gap-3 sm:grid-cols-3">
                                        <div className="rounded-rp-card border border-rp-line bg-rp-surface p-4">
                                            <span className="text-2xs font-bold uppercase tracking-wider text-rp-muted">Median Age Flown</span>
                                            <p className="rp-tabular text-2xl font-bold text-rp-ink">{report.ages.medianAgeYears} yrs</p>
                                            <p className="text-2xs text-rp-muted">
                                                {report.ages.mixedPrecision ? 'Mixed day/year ref dates' : 'Comparable reference basis'}
                                            </p>
                                        </div>
                                        <AgeHighlightCard heading="Newest Aircraft Flown" item={report.ages.newest} onOpenFlight={openById} />
                                        <AgeHighlightCard heading="Oldest Aircraft Flown" item={report.ages.oldest} onOpenFlight={openById} />
                                    </div>

                                    <div className="flex items-end gap-2 rounded-rp-card border border-rp-line bg-rp-surface p-4">
                                        {report.ages.byDecade.map(d => (
                                            <div key={d.decade} className="flex flex-1 flex-col items-center gap-1">
                                                <span className="rp-tabular text-2xs font-bold text-rp-ink">{d.segments}</span>
                                                <div className="flex h-20 w-full items-end rounded-xl bg-rp-inset/40">
                                                    <div className="w-full rounded-xl bg-av-aircraft-bar" style={{ height: `${Math.max(10, Math.round((d.segments / maxDecade) * 100))}%` }} />
                                                </div>
                                                <span className="rp-tabular text-2xs text-rp-muted">{d.decade}</span>
                                            </div>
                                        ))}
                                    </div>
                                </>
                            )}
                        </section>
                    </>
                ) : null}

                <footer className="flex items-center gap-2 rounded-rp-card border border-rp-line bg-rp-surface px-4 py-3 text-xs text-rp-muted">
                    <CheckCircle size={14} className="text-rp-green" aria-hidden />
                    <span>Studio aircraft renders bundled offline; tail registration photos loaded via Planespotters.net when available.</span>
                </footer>
            </div>
        </div>
    );
};
