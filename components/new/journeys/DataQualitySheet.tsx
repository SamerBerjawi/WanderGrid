import React, { useMemo, useState } from 'react';
import type { Transport } from '../../../types';
import { dataService } from '../../../services/mockDb';
import { computeDataQualityCounts, type FlightFilterState } from '../../../utils/flightFilters';
import { journeyKm, journeyMinutes, partitionFlightUpdates, type JourneyRecord } from '../../../utils/journeysModel';
import { Check, Sparkle, UploadSimple, Warning } from '../../ui/hugeicons';
import { RpChip, RpSection, RpSheet } from '../ui';
import { toast } from '../../../services/toast';

/**
 * Historical Flight Recovery & Data Quality Center (`DATA-05`):
 * Summarizes missing/unverified operational coverage, offers 1-click drill-down into incomplete
 * records, computes deterministic dry-run previews for local geometry/duration recovery or US DOT BTS
 * CSV partitions, and applies non-conflicting updates atomically with user-lock protection.
 */

interface ProposedEnrichment {
    rec: JourneyRecord;
    patch: Partial<Transport>;
    summary: string;
}

function parseBtsCsvClient(csvText: string): Array<{
    carrier: string;
    num: string;
    date: string;
    origin: string;
    destination: string;
    tail: string;
    schedDep: string;
    schedArr: string;
    actDep: string;
    actArr: string;
    cancelled: boolean;
    diverted: boolean;
    airMin?: number;
    distKm?: number;
}> {
    const lines = csvText.split(/\r?\n/).filter(l => l.trim());
    if (lines.length < 2) return [];
    const split = (l: string) => {
        const cols: string[] = [];
        let cur = '', q = false;
        for (let i = 0; i < l.length; i++) {
            const c = l[i];
            if (c === '"') { if (q && l[i + 1] === '"') { cur += '"'; i++; } else q = !q; }
            else if (c === ',' && !q) { cols.push(cur.trim()); cur = ''; }
            else cur += c;
        }
        cols.push(cur.trim());
        return cols;
    };
    const hdr = split(lines[0]).map(h => h.replace(/^"|"$/g, '').toUpperCase());
    const idx = Object.fromEntries(hdr.map((h, i) => [h, i]));
    const val = (c: string[], k: string) => (idx[k] !== undefined ? (c[idx[k]] || '').replace(/^"|"$/g, '').trim() : '');
    const clk = (raw: string) => {
        const d = raw.replace(/\D/g, '').padStart(4, '0');
        if (!/^\d{4}$/.test(d)) return '';
        if (d === '2400') return '23:59';
        return `${d.slice(0, 2)}:${d.slice(2, 4)}`;
    };

    const rows: Array<{
        carrier: string;
        num: string;
        date: string;
        origin: string;
        destination: string;
        tail: string;
        schedDep: string;
        schedArr: string;
        actDep: string;
        actArr: string;
        cancelled: boolean;
        diverted: boolean;
        airMin?: number;
        distKm?: number;
    }> = [];
    for (let i = 1; i < lines.length; i++) {
        const cols = split(lines[i]);
        const date = val(cols, 'FL_DATE').slice(0, 10);
        const carrier = (val(cols, 'OP_UNIQUE_CARRIER') || val(cols, 'MKT_UNIQUE_CARRIER')).toUpperCase();
        const num = (val(cols, 'OP_CARRIER_FL_NUM') || val(cols, 'MKT_CARRIER_FL_NUM')).replace(/^0+/, '');
        const origin = val(cols, 'ORIGIN').toUpperCase();
        const destination = val(cols, 'DEST').toUpperCase();
        if (!date || !carrier || !num || !origin || !destination) continue;
        const air = Number(val(cols, 'AIR_TIME'));
        const dist = Number(val(cols, 'DISTANCE'));
        rows.push({
            carrier,
            num,
            date,
            origin,
            destination,
            tail: val(cols, 'TAIL_NUM').toUpperCase(),
            schedDep: clk(val(cols, 'CRS_DEP_TIME')),
            schedArr: clk(val(cols, 'CRS_ARR_TIME')),
            actDep: clk(val(cols, 'DEP_TIME')),
            actArr: clk(val(cols, 'ARR_TIME')),
            cancelled: Number(val(cols, 'CANCELLED') || 0) === 1,
            diverted: Number(val(cols, 'DIVERTED') || 0) === 1,
            airMin: Number.isFinite(air) && air > 0 ? air : undefined,
            distKm: Number.isFinite(dist) && dist > 0 ? Math.round(dist * 1.60934) : undefined,
        });
    }
    return rows;
}

export const DataQualitySheet: React.FC<{
    open: boolean;
    records: JourneyRecord[];
    onClose: () => void;
    onFilterLog: (patch: Partial<FlightFilterState>) => void;
    onApplied: () => Promise<void> | void;
}> = ({ open, records, onClose, onFilterLog, onApplied }) => {
    const counts = useMemo(() => computeDataQualityCounts(records), [records]);
    const [dryRun, setDryRun] = useState(true);
    const [proposals, setProposals] = useState<ProposedEnrichment[]>([]);
    const [running, setRunning] = useState(false);

    const previewLocalBackfill = () => {
        const next: ProposedEnrichment[] = [];
        for (const r of records) {
            const f = r.flight;
            const locked = (k: string) => Boolean(f.fieldProvenance?.[k]?.locked);
            const patch: Partial<Transport> = {};
            const changes: string[] = [];

            if (!f.distance && !locked('distance')) {
                const km = journeyKm(f);
                if (km > 0) { patch.distance = Math.round(km); changes.push(`${patch.distance} km`); }
            }
            if (!f.duration && !locked('duration')) {
                const min = journeyMinutes(f);
                if (min > 0) { patch.duration = min; changes.push(`${min} min`); }
            }
            if (Object.keys(patch).length > 0) {
                next.push({ rec: r, patch, summary: `${f.identifier || f.origin} (${changes.join(', ')})` });
            }
        }
        setProposals(next);
        if (next.length === 0) toast.info('All logged flights already have calculated distance and duration.');
    };

    const handleBtsUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        const text = await file.text();
        const btsRows = parseBtsCsvClient(text);
        if (btsRows.length === 0) {
            toast.error('No valid US DOT BTS On-Time CSV rows found in that file.');
            return;
        }
        const index = new Map<string, (typeof btsRows)[number]>();
        for (const row of btsRows) {
            index.set(`${row.carrier}${row.num}|${row.date}|${row.origin}|${row.destination}`, row);
        }

        const next: ProposedEnrichment[] = [];
        for (const r of records) {
            const f = r.flight;
            const normId = (f.identifier || '').replace(/[\s-]+/g, '').toUpperCase();
            const key = `${normId}|${(f.departureDate || '').slice(0, 10)}|${f.origin.toUpperCase()}|${f.destination.toUpperCase()}`;
            const hit = index.get(key);
            if (!hit) continue;

            const locked = (k: string) => Boolean(f.fieldProvenance?.[k]?.locked);
            const patch: Partial<Transport> = {};
            const labels: string[] = [];
            if (hit.tail && !f.tailNumber && !locked('tailNumber')) { patch.tailNumber = hit.tail; labels.push(`Tail ${hit.tail}`); }
            if (hit.actDep && !f.actualDepartureTime && !locked('actualDepartureTime')) { patch.actualDepartureTime = hit.actDep; labels.push(`Out ${hit.actDep}`); }
            if (hit.actArr && !f.actualArrivalTime && !locked('actualArrivalTime')) { patch.actualArrivalTime = hit.actArr; labels.push(`In ${hit.actArr}`); }
            if (hit.airMin && !f.airborneMinutes && !locked('airborneMinutes')) { patch.airborneMinutes = hit.airMin; labels.push(`Air ${hit.airMin}m`); }
            if (hit.distKm && !f.distance && !locked('distance')) { patch.distance = hit.distKm; labels.push(`${hit.distKm} km`); }
            if (hit.cancelled && f.operationalStatus !== 'cancelled' && !locked('operationalStatus')) { patch.operationalStatus = 'cancelled'; labels.push('Cancelled'); }
            else if (hit.diverted && f.operationalStatus !== 'diverted' && !locked('operationalStatus')) { patch.operationalStatus = 'diverted'; labels.push('Diverted'); }
            if (Object.keys(patch).length > 0) {
                patch.liveDataSource = 'us_bts_ontime';
                next.push({ rec: r, patch, summary: `${normId} (${labels.join(', ')})` });
            }
        }
        setProposals(next);
        if (next.length === 0) toast.info(`Scanned ${btsRows.length} BTS rows — no unmatched gaps found for logged flights.`);
    };

    const applyProposals = async () => {
        if (proposals.length === 0 || dryRun) return;
        setRunning(true);
        try {
            const { upsertTrips, upsertFlights } = partitionFlightUpdates(
                proposals.map(p => ({ rec: p.rec, nextFlight: { ...p.rec.flight, ...p.patch } })),
            );
            await dataService.applyBatch({
                ...(upsertTrips.length ? { upsertTrips } : {}),
                ...(upsertFlights.length ? { upsertFlights } : {}),
                idempotencyKey: `dq-enrich-${Date.now().toString(36)}`,
            });
            await onApplied();
            toast.success(`Updated ${proposals.length} ${proposals.length === 1 ? 'flight' : 'flights'} safely`);
            setProposals([]);
        } catch (err) {
            toast.error(err instanceof Error ? err.message : 'Enrichment failed');
        } finally {
            setRunning(false);
        }
    };

    const noTrackCount = useMemo(() => records.filter(r => !r.flight.track || r.flight.track.length < 2).length, [records]);
    const conflictCount = useMemo(() => records.filter(r => Array.isArray((r.flight as Transport & { dataConflicts?: unknown[] }).dataConflicts) && (r.flight as Transport & { dataConflicts?: unknown[] }).dataConflicts!.length > 0).length, [records]);

    return (
        <RpSheet open={open} onClose={onClose} title="Flight Data Quality & Recovery" subtitle={`${counts.total} logged segments`}>
            <div className="flex flex-col gap-4">
                <RpSection title="Coverage summary" icon={Warning}>
                    <div className="grid grid-cols-2 gap-2 py-1 text-xs">
                        <button type="button" onClick={() => { onClose(); onFilterLog({ missingDataOnly: true }); }} className="flex min-h-11 flex-col justify-between rounded-rp-inset bg-rp-inset/60 p-3 text-left hover:bg-rp-inset">
                            <span className="text-rp-muted">Missing date / time / aircraft</span>
                            <span className="rp-tabular text-base font-semibold text-rp-ink">{counts.needsAttention}</span>
                        </button>
                        <button type="button" onClick={() => { onClose(); onFilterLog({ tripScope: 'independent' }); }} className="flex min-h-11 flex-col justify-between rounded-rp-inset bg-rp-inset/60 p-3 text-left hover:bg-rp-inset">
                            <span className="text-rp-muted">Unassigned trip</span>
                            <span className="rp-tabular text-base font-semibold text-rp-ink">{counts.unassignedTrip}</span>
                        </button>
                        <div className="flex min-h-11 flex-col justify-between rounded-rp-inset bg-rp-inset/60 p-3">
                            <span className="text-rp-muted">Missing track</span>
                            <span className="rp-tabular text-base font-semibold text-rp-ink">{noTrackCount}</span>
                        </div>
                        <div className="flex min-h-11 flex-col justify-between rounded-rp-inset bg-rp-inset/60 p-3">
                            <span className="text-rp-muted">Data conflicts</span>
                            <span className="rp-tabular text-base font-semibold text-rp-ink">{conflictCount}</span>
                        </div>
                    </div>
                </RpSection>

                <RpSection title="Safe recovery actions (zero paid spend)" icon={Sparkle}>
                    <div className="flex flex-col gap-3 py-1">
                        <RpChip selected={dryRun} onClick={() => setDryRun(d => !d)} className="self-start">
                            {dryRun ? 'Dry-run preview mode ON' : 'Ready to commit changes'}
                        </RpChip>
                        <div className="flex flex-wrap gap-2">
                            <button type="button" onClick={previewLocalBackfill} className="inline-flex min-h-11 items-center gap-1.5 rounded-full bg-rp-inset px-4 text-xs font-medium text-rp-ink hover:bg-rp-line">
                                <Sparkle size={14} aria-hidden /> Compute local geometry & duration
                            </button>
                            <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full bg-rp-inset px-4 text-xs font-medium text-rp-ink hover:bg-rp-line">
                                <UploadSimple size={14} aria-hidden /> Match US DOT BTS CSV
                                <input type="file" accept=".csv" onChange={e => void handleBtsUpload(e)} className="sr-only" />
                            </label>
                        </div>

                        {proposals.length > 0 ? (
                            <div className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-3 text-xs">
                                <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-rp-ink">{proposals.length} proposed updates (honoring locks & private fields)</span>
                                    {!dryRun ? (
                                        <button
                                            type="button"
                                            disabled={running}
                                            onClick={() => void applyProposals()}
                                            className="inline-flex min-h-9 items-center gap-1 rounded-full bg-rp-ink px-3 font-medium text-rp-on-ink hover:bg-rp-ink/90"
                                        >
                                            <Check size={13} aria-hidden /> {running ? 'Saving…' : 'Apply updates'}
                                        </button>
                                    ) : (
                                        <span className="text-rp-muted">Turn off Dry-run above to commit</span>
                                    )}
                                </div>
                                <ul className="max-h-40 space-y-1 overflow-y-auto text-rp-muted">
                                    {proposals.slice(0, 25).map(p => <li key={p.rec.flight.id}>· {p.summary}</li>)}
                                </ul>
                            </div>
                        ) : null}
                    </div>
                </RpSection>
            </div>
        </RpSheet>
    );
};
