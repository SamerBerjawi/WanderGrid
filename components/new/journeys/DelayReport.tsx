import React, { useMemo, useRef, useState } from 'react';
import { useOverlayA11y } from '../../../hooks/useOverlayA11y';
import type { User } from '../../../types';
import {
    buildDelayReport,
    type DelayBucketKey,
    type DelayFlightRow,
    type DelayReportData,
} from '../../../utils/delayReportModel';
import type { CarrierAttribution } from '../../../utils/flightReportScope';
import { formatDate } from '../../../utils/formatters';
import type { JourneyRecord } from '../../../utils/journeysModel';
import { ArrowLeft, CheckCircle, Clock, Export, X } from '../../ui/hugeicons';
import { EditorialSectionHeader, StickyYearBar } from './AviationPrimitives';
import { TailFinSvg } from './AircraftReport';
import { cn } from '../../../utils/cn';

const BUCKET_META: Array<{ key: DelayBucketKey; label: string; toneClass: string }> = [
    { key: 'early', label: 'Early (< 0m)', toneClass: 'bg-av-early' },
    { key: 'onTime', label: 'On time (0–14m)', toneClass: 'bg-rp-green' },
    { key: 'delay15to29', label: 'Minor (15–29m)', toneClass: 'bg-rp-mustard' },
    { key: 'delay30to44', label: 'Moderate (30–44m)', toneClass: 'bg-rp-ochre' },
    { key: 'delay45plus', label: 'Severe (>= 45m)', toneClass: 'bg-av-late' },
];

const DelayRecordsCard: React.FC<{
    title: string;
    rows: DelayFlightRow[];
    valueRenderer: (r: DelayFlightRow) => string;
    onOpen: (flightId: string) => void;
}> = ({ title, rows, valueRenderer, onOpen }) => {
    if (rows.length === 0) return null;
    return (
        <div className="flex flex-col gap-2">
            <h4 className="text-xs font-bold uppercase tracking-wide text-rp-muted">{title}</h4>
            <ul className="flex flex-col divide-y divide-rp-line rounded-rp-card border border-rp-line bg-rp-surface px-3">
                {rows.slice(0, 5).map(r => (
                    <li key={r.flightId}>
                        <button
                            type="button"
                            onClick={() => onOpen(r.flightId)}
                            className="flex min-h-11 w-full items-center justify-between gap-2 py-2 text-left text-xs hover:text-rp-rust"
                        >
                            <span className="min-w-0 truncate font-medium text-rp-ink">
                                {r.originCode} → {r.destCode} · {r.airline} {r.flightNumber} ({r.date ? formatDate(r.date, 'short-with-year') : 'Undated'})
                            </span>
                            <span className="rp-tabular shrink-0 font-bold text-rp-ink">{valueRenderer(r)}</span>
                        </button>
                    </li>
                ))}
            </ul>
        </div>
    );
};

export const DelayReport: React.FC<{
    open: boolean;
    onClose: () => void;
    records: JourneyRecord[];
    users: User[];
    selectedYear: string;
    onYearChange: (year: string) => void;
    travelerId: string | 'all';
    onTravelerChange: (id: string | 'all') => void;
    attribution?: CarrierAttribution;
    onOpenFlight: (rec: JourneyRecord) => void;
    onOpenShare?: (data: DelayReportData) => void;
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
    attribution: initialAttribution = 'operating',
    onOpenFlight,
    onOpenShare,
    now,
}) => {
    const [airportBasis, setAirportBasis] = useState<'arrival' | 'departure'>('arrival');
    const [minSample, setMinSample] = useState<number>(1);
    const [attribution, setAttribution] = useState<CarrierAttribution>(initialAttribution);

    const report = useMemo(
        () => open ? buildDelayReport(records, {
            year: selectedYear,
            travelerId,
            attribution,
            airportBasis,
            minSample,
            now,
        }) : null,
        [open, records, selectedYear, travelerId, attribution, airportBasis, minSample, now],
    );

    const dialogRef = useRef<HTMLDivElement>(null);
    useOverlayA11y(open, dialogRef, onClose);

    if (!report) return null;

    const recordMap = new Map(records.map(r => [r.flight.id, r]));
    const openById = (id: string) => {
        const hit = recordMap.get(id);
        if (hit) {
            onClose();
            onOpenFlight(hit);
        }
    };

    const grossHours = String(Math.floor(report.summary.grossArrivalDelayMin / 60)).padStart(2, '0');
    const grossMins = String(report.summary.grossArrivalDelayMin % 60).padStart(2, '0');
    const worstDelay = report.records.worstArrivalDelays[0];

    return (
        <div
            ref={dialogRef}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Delay Report"
            data-testid="delay-report-fullscreen"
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
                    <span className="text-sm font-bold text-rp-ink">Delay Report</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {users.length > 1 ? (
                        <select
                            aria-label="Filter delay report by traveler"
                            value={travelerId}
                            onChange={e => onTravelerChange(e.target.value)}
                            className="min-h-9 rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink outline-none"
                        >
                            <option value="all">All travelers</option>
                            {users.map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
                        </select>
                    ) : null}

                    <button
                        type="button"
                        onClick={() => setAttribution(a => (a === 'operating' ? 'marketing' : 'operating'))}
                        className="inline-flex min-h-9 items-center rounded-full bg-rp-inset px-3 text-2xs font-semibold text-rp-ink"
                    >
                        Carrier: {attribution === 'operating' ? 'Operating' : 'Marketing'}
                    </button>

                    {onOpenShare ? (
                        <button
                            type="button"
                            onClick={() => onOpenShare(report)}
                            className="inline-flex min-h-9 items-center gap-1 rounded-full bg-rp-ink px-3.5 text-xs font-semibold text-rp-on-ink"
                        >
                            <Export size={14} aria-hidden /> Share Card
                        </button>
                    ) : null}

                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close Delay Report"
                        className="inline-flex size-9 items-center justify-center rounded-full bg-rp-inset text-rp-ink hover:bg-rp-line"
                    >
                        <X size={16} />
                    </button>
                </div>
            </header>

            <StickyYearBar
                years={report.scoped.yearsAvailable}
                value={selectedYear}
                onChange={onYearChange}
                variant="crimson"
                className="px-4 sm:px-6"
            />

            <div className="mx-auto flex w-full max-w-5xl flex-col gap-10 px-4 py-6 sm:px-6">
                {/* Crimson Editorial Cover + Split-Flap & Dot-Matrix + Tail Podium */}
                <section className="av-delay-cover flex flex-col gap-6 rounded-rp-card p-6 rp-shadow-float sm:p-8">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                            <p className="text-xs font-bold uppercase tracking-[0.2em] text-av-delay-amber">
                                Personal Delay Intelligence · {selectedYear === 'all' ? 'All Time' : selectedYear}
                            </p>
                            <h1 className="mt-1 text-3xl font-bold tracking-tight text-white sm:text-4xl">
                                Time Lost in Delays
                            </h1>
                            <p className="mt-1 text-xs text-white/80">
                                Verified arrival sample: {report.summary.verifiedArrivalCount}/{report.summary.completedTotal} completed flights
                                {report.summary.unverifiedArrivalCount > 0 ? ` (${report.summary.unverifiedArrivalCount} missing actuals omitted)` : ''}
                            </p>
                        </div>

                        {/* Split-Flap Gross Delay Counter (`FUI-047`) */}
                        <div className="flex items-center gap-2" aria-label={`Total gross arrival delay ${grossHours} hours ${grossMins} minutes`}>
                            <span className="av-flap-cell rp-tabular rounded-xl px-3.5 py-2 text-3xl font-bold text-white">{grossHours}h</span>
                            <span className="av-flap-cell rp-tabular rounded-xl px-3.5 py-2 text-3xl font-bold text-white">{grossMins}m</span>
                        </div>
                    </div>

                    {report.summary.verifiedArrivalCount === 0 ? (
                        <div className="rounded-rp-card bg-white/10 p-6 text-center text-sm text-white/90" data-testid="delay-empty-state">
                            No verified gate arrival timestamps recorded for {selectedYear === 'all' ? 'this scope' : selectedYear}.
                        </div>
                    ) : (
                        <div className="grid gap-4 lg:grid-cols-2">
                            {/* Dot-Matrix Worst Delay Readout (`FUI-047`) */}
                            <div className="av-dot-matrix flex flex-col justify-between gap-3 rounded-rp-card p-4 text-white">
                                <div className="flex items-center justify-between text-2xs uppercase text-av-delay-amber">
                                    <span>Worst Recorded Delay</span>
                                    <span>
                                        {report.summary.anyLateCount}/{report.summary.verifiedArrivalCount} late ({report.summary.anyLatePct}%) · {report.summary.conventionalLatePct}% &gt;=15m
                                    </span>
                                </div>
                                {worstDelay ? (
                                    <div>
                                        <p className="text-2xl font-bold text-white">+{Math.round(worstDelay.arrivalDeltaMin ?? 0)} MIN</p>
                                        <p className="mt-1 text-xs text-white/80">
                                            {worstDelay.airline} {worstDelay.flightNumber} ({worstDelay.originCode} → {worstDelay.destCode}) · {worstDelay.date}
                                        </p>
                                    </div>
                                ) : (
                                    <p className="text-lg font-bold text-av-early">ZERO LATE ARRIVALS RECORDED</p>
                                )}
                            </div>

                            {/* Airline Tail Podium (`FUI-048`) */}
                            <div className="rounded-rp-card bg-white/10 p-4 text-white">
                                <p className="text-2xs font-bold uppercase tracking-wider text-av-delay-amber">
                                    Highest Accumulated Delay in Your Scope
                                </p>
                                {report.topCarriersByGrossDelay.length > 0 ? (
                                    <ul className="mt-3 grid grid-cols-3 gap-2">
                                        {report.topCarriersByGrossDelay.map((c, idx) => (
                                            <li key={c.key} className="flex flex-col items-center gap-1 rounded-rp-inset bg-white/10 p-2 text-center">
                                                <span className="text-2xs font-bold text-av-delay-amber">#{idx + 1}</span>
                                                <TailFinSvg code={c.code} carrierName={c.name} />
                                                <span className="max-w-full truncate text-xs font-semibold">{c.name}</span>
                                                <span className="rp-tabular text-2xs text-white/80">+{Math.round(c.grossDelayMin ?? 0)}m ({c.sampleCount})</span>
                                            </li>
                                        ))}
                                    </ul>
                                ) : (
                                    <p className="mt-3 text-xs text-white/80">No accumulated airline delays in this scope.</p>
                                )}
                            </div>
                        </div>
                    )}
                </section>

                {report.summary.verifiedArrivalCount > 0 ? (
                    <>
                        {/* Gross vs Net & Punctuality Distribution (`FUI-049`, `FUI-050`) */}
                        <section aria-label="Punctuality performance and buckets" className="flex flex-col gap-4 border-b border-rp-line pb-8">
                            <EditorialSectionHeader
                                title="Net vs Gross Arrival Performance"
                                subtitle={`Actual gate arrival vs scheduled gate arrival. Gross sums positive delays (>0m); Net credits early arrivals (<0m). ${report.summary.cancelledCount} cancelled and ${report.summary.divertedCount} diverted tracked separately.`}
                            />
                            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                                <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3.5"><span className="text-2xs text-rp-muted">Gross Delay Lost</span><p className="rp-tabular text-xl font-bold text-av-late">+{report.summary.grossArrivalDelayMin}m</p></div>
                                <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3.5"><span className="text-2xs text-rp-muted">Net Signed Delta</span><p className="rp-tabular text-xl font-bold text-rp-ink">{report.summary.netArrivalDeltaMin >= 0 ? `+${report.summary.netArrivalDeltaMin}` : report.summary.netArrivalDeltaMin}m</p></div>
                                <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3.5"><span className="text-2xs text-rp-muted">Mean Delayed Flight</span><p className="rp-tabular text-xl font-bold text-rp-ink">{report.summary.meanPositiveDelayMin !== null ? `+${report.summary.meanPositiveDelayMin}m` : '—'}</p></div>
                                <div className="rounded-rp-card border border-rp-line bg-rp-surface p-3.5"><span className="text-2xs text-rp-muted">On-Time (&lt;15m)</span><p className="rp-tabular text-xl font-bold text-av-early">{report.summary.onTimeWithin15Pct ?? '—'}%</p></div>
                            </div>

                            <div className="flex flex-col gap-2 rounded-rp-card border border-rp-line bg-rp-surface p-4" data-testid="delay-buckets-panel">
                                {BUCKET_META.map(b => {
                                    const count = report.buckets[b.key];
                                    const pct = Math.round((count / report.summary.verifiedArrivalCount) * 100);
                                    return (
                                        <div key={b.key} className="flex items-center gap-3 text-xs">
                                            <span className="w-32 shrink-0 font-semibold text-rp-ink">{b.label}</span>
                                            <div className="h-5 flex-1 overflow-hidden rounded-full bg-rp-inset">
                                                <div className={cn('h-full rounded-full', b.toneClass)} style={{ width: `${count > 0 ? Math.max(4, pct) : 0}%` }} />
                                            </div>
                                            <span className="rp-tabular w-20 text-right font-bold text-rp-ink">{count} ({pct}%)</span>
                                        </div>
                                    );
                                })}
                            </div>
                        </section>

                        {/* Personal Airline & Airport Performance Rankings (`FUI-051`) */}
                        <section aria-label="Personal carrier and airport delay performance" className="flex flex-col gap-5 border-b border-rp-line pb-8">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div>
                                    <h3 className="text-lg font-bold text-rp-ink">Your Airline & Airport Experience</h3>
                                    <p className="text-xs text-rp-muted">Reflects your logged flights only, not global carrier/airport reliability.</p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    <button
                                        type="button"
                                        onClick={() => setMinSample(s => (s === 1 ? 2 : 1))}
                                        className="min-h-9 rounded-full bg-rp-inset px-3 text-xs font-semibold text-rp-ink"
                                    >
                                        {minSample >= 2 ? 'Filter: >=2 verified flights' : 'Showing all samples (>=1)'}
                                    </button>
                                    <div role="tablist" aria-label="Airport delay basis" className="inline-flex rounded-full bg-rp-inset p-1">
                                        {(['arrival', 'departure'] as const).map(basis => (
                                            <button
                                                key={basis}
                                                role="tab"
                                                type="button"
                                                aria-selected={airportBasis === basis}
                                                onClick={() => setAirportBasis(basis)}
                                                className={cn(
                                                    'rounded-full px-3 py-1 text-xs font-semibold capitalize',
                                                    airportBasis === basis ? 'bg-rp-surface text-rp-ink rp-shadow-soft' : 'text-rp-muted'
                                                )}
                                            >
                                                {basis} delays
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            </div>

                            <div className="grid gap-5 lg:grid-cols-2">
                                <div className="rounded-rp-card border border-rp-line bg-rp-surface p-4">
                                    <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-rp-muted">Personal Airline Punctuality</h4>
                                    <ul className="flex flex-col divide-y divide-rp-line text-xs">
                                        {report.airlineRankings.map(a => (
                                            <li key={a.key} className="flex min-h-11 items-center justify-between gap-2 py-2">
                                                <div>
                                                    <p className="font-semibold text-rp-ink">{a.name}</p>
                                                    <p className="text-2xs text-rp-muted">
                                                        {a.conventionalLateCount}/{a.sampleCount} late &gt;=15m
                                                        {a.smallSample ? ' · Small sample' : ''}
                                                    </p>
                                                </div>
                                                <span className="rp-tabular font-bold text-rp-ink">{a.late15Pct}% (+{Math.round(a.grossDelayMin ?? 0)}m)</span>
                                            </li>
                                        ))}
                                    </ul>
                                </div>

                                <div className="rounded-rp-card border border-rp-line bg-rp-surface p-4">
                                    <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-rp-muted">
                                        Personal Airport Performance ({airportBasis})
                                    </h4>
                                    <ul className="flex flex-col divide-y divide-rp-line text-xs">
                                        {report.airportRankings.map(ap => (
                                            <li key={ap.code} className="flex min-h-11 items-center justify-between gap-2 py-2">
                                                <div>
                                                    <p className="font-semibold text-rp-ink">{ap.code} · {ap.city}</p>
                                                    <p className="text-2xs text-rp-muted">
                                                        {ap.conventionalLateCount}/{ap.sampleCount} late &gt;=15m
                                                        {ap.smallSample ? ' · Small sample' : ''}
                                                    </p>
                                                </div>
                                                <span className="rp-tabular font-bold text-rp-ink">{ap.late15Pct}% (+{Math.round(ap.grossDelayMin ?? 0)}m)</span>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            </div>
                        </section>

                        {/* Delay & Recovery Record Lists (`FUI-052`) */}
                        <section aria-label="Delay records and time recovered" className="grid gap-5 pb-8 sm:grid-cols-2">
                            <DelayRecordsCard
                                title="Worst Arrival Delays"
                                rows={report.records.worstArrivalDelays}
                                valueRenderer={r => `+${Math.round(r.arrivalDeltaMin ?? 0)}m`}
                                onOpen={openById}
                            />
                            <DelayRecordsCard
                                title="Most Time Recovered in Flight"
                                rows={report.records.mostTimeRecovered}
                                valueRenderer={r => `${Math.round(r.recoveredMin ?? 0)}m recovered`}
                                onOpen={openById}
                            />
                            <DelayRecordsCard
                                title="Worst Departure Delays"
                                rows={report.records.worstDepartureDelays}
                                valueRenderer={r => `+${Math.round(r.departureDeltaMin ?? 0)}m`}
                                onOpen={openById}
                            />
                            <DelayRecordsCard
                                title="Earliest Arrivals"
                                rows={report.records.earliestArrivals}
                                valueRenderer={r => `${Math.round(r.arrivalDeltaMin ?? 0)}m`}
                                onOpen={openById}
                            />
                        </section>
                    </>
                ) : null}

                <footer className="flex items-center gap-2 rounded-rp-card border border-rp-line bg-rp-surface px-4 py-3 text-xs text-rp-muted">
                    <Clock size={14} className="text-rp-ochre" aria-hidden />
                    <span>
                        <CheckCircle size={13} className="mr-1 inline text-rp-green" aria-hidden />
                        Scope exclusions: {report.scoped.cancelledCount} cancelled and {report.scoped.proposedCount} proposed flights kept separate from punctuality denominators.
                    </span>
                </footer>
            </div>
        </div>
    );
};
