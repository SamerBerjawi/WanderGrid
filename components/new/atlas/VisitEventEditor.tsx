import React, { useState } from 'react';
import { Calendar, Clock, House, Lock, Plus, Star, Trash } from '../../ui/hugeicons';
import type {
    AtlasDatePrecision,
    AtlasPlaceKind,
    AtlasResidenceInterval,
    AtlasVisitEvent,
    AtlasVisitKind,
} from '../../../types';
import { computeNonOverlappingDuration, computeResidenceDuration, formatPartialVisitDate } from '../../../utils/atlasVisitEngine';
import { RpDatePicker } from '../DateFields';
import { SelectMenu } from '../controls';
import { RpChip } from '../ui';
import { cn } from '../../../utils/cn';

const KIND_OPTIONS: Array<{ value: AtlasVisitKind; label: string }> = [
    { value: 'visit', label: 'Visit' },
    { value: 'overnight', label: 'Overnight stay' },
    { value: 'day_trip', label: 'Day trip' },
    { value: 'residence', label: 'Residence' },
    { value: 'transit', label: 'Transit' },
];

const PRECISION_OPTIONS: Array<{ value: AtlasDatePrecision; label: string }> = [
    { value: 'day', label: 'Exact day' },
    { value: 'month', label: 'Month only' },
    { value: 'year', label: 'Year only' },
    { value: 'unknown', label: 'Date unknown' },
];

export interface VisitEventEditorProps {
    placeKey: string;
    placeKind: AtlasPlaceKind;
    events: AtlasVisitEvent[];
    residences?: AtlasResidenceInterval[];
    onEventsChange: (next: AtlasVisitEvent[]) => void;
    onResidencesChange?: (next: AtlasResidenceInterval[]) => void;
}

const makeId = (prefix: string) =>
    `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

export const VisitEventEditor: React.FC<VisitEventEditorProps> = ({
    placeKey,
    placeKind,
    events,
    residences = [],
    onEventsChange,
    onResidencesChange,
}) => {
    const [showNewVisit, setShowNewVisit] = useState(false);
    const [kind, setKind] = useState<AtlasVisitKind>('visit');
    const [precision, setPrecision] = useState<AtlasDatePrecision>('day');
    const [startDate, setStartDate] = useState('');
    const [endDate, setEndDate] = useState('');
    const [note, setNote] = useState('');
    const [rating, setRating] = useState<number | undefined>(undefined);

    const [showNewRes, setShowNewRes] = useState(false);
    const [resPrecision, setResPrecision] = useState<AtlasDatePrecision>('month');
    const [resStart, setResStart] = useState('');
    const [resEnd, setResEnd] = useState('');
    const [resOpenEnded, setResOpenEnded] = useState(false);
    const [resNote, setResNote] = useState('');

    // Separate user/episode events from manual region scratch events (`reg_*`)
    const episodeEvents = events.filter(e => !e.id.startsWith('reg_'));
    const stayDaysSummary = computeNonOverlappingDuration(
        episodeEvents.map(e => ({ startDate: e.startDate, endDate: e.endDate, precision: e.precision })),
    );
    const residenceSummary = computeResidenceDuration(residences);

    const addVisit = () => {
        const cleanedStart = precision === 'unknown' ? undefined : startDate.trim() || undefined;
        const cleanedEnd = precision === 'unknown' || precision === 'year' ? undefined : endDate.trim() || undefined;
        const id = makeId('visit');
        const nextEv: AtlasVisitEvent = {
            id,
            placeKey,
            placeKind,
            kind,
            confirmation: 'confirmed',
            precision,
            ...(cleanedStart ? { startDate: cleanedStart } : {}),
            ...(cleanedEnd ? { endDate: cleanedEnd } : {}),
            evidence: [{
                id: `ev_${id}`,
                sourceKind: 'manual',
                sourceId: id,
                label: 'Manual visit entry',
                ...(cleanedStart ? { date: cleanedStart } : {}),
                ...(cleanedEnd ? { endDate: cleanedEnd } : {}),
                precision,
                fingerprint: `manual:${placeKey}:${id}`,
                reason: 'Entered in Visit History editor',
            }],
            provenance: 'manual',
            manualLock: true,
            ...(note.trim() ? { note: note.trim() } : {}),
            ...(rating ? { rating } : {}),
        };
        onEventsChange([...events, nextEv]);
        setShowNewVisit(false);
        setStartDate('');
        setEndDate('');
        setNote('');
        setRating(undefined);
    };

    const removeEvent = (id: string) => {
        onEventsChange(events.filter(e => e.id !== id));
    };

    const toggleLock = (id: string) => {
        onEventsChange(events.map(e => (e.id === id ? { ...e, manualLock: !e.manualLock } : e)));
    };

    const addResidence = () => {
        if (!onResidencesChange) return;
        const nextRes: AtlasResidenceInterval = {
            id: makeId('res'),
            placeKey,
            precision: resPrecision,
            ...(resPrecision !== 'unknown' && resStart.trim() ? { startDate: resStart.trim() } : {}),
            ...(!resOpenEnded && resPrecision !== 'unknown' && resEnd.trim() ? { endDate: resEnd.trim() } : {}),
            openEnded: resOpenEnded,
            ...(resNote.trim() ? { note: resNote.trim() } : {}),
        };
        onResidencesChange([...residences, nextRes]);
        setShowNewRes(false);
        setResStart('');
        setResEnd('');
        setResOpenEnded(false);
        setResNote('');
    };

    return (
        <div className="space-y-5">
            {/* Repeat Visits Section */}
            <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                        <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted">
                            Recorded visits ({episodeEvents.length})
                        </p>
                        <p className="text-xs text-rp-muted">
                            {stayDaysSummary.knownDays > 0
                                ? `${stayDaysSummary.knownDays} days tracked`
                                : 'Add dates to count days spent'}
                            {stayDaysSummary.unknownDurationCount > 0
                                ? ` · ${stayDaysSummary.unknownDurationCount} undated`
                                : ''}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => setShowNewVisit(v => !v)}
                        className="inline-flex min-h-11 items-center gap-1.5 rounded-full border border-rp-line bg-rp-surface px-3.5 text-xs font-medium text-rp-ink hover:bg-rp-inset md:min-h-9"
                    >
                        <Plus size={14} />
                        Add visit
                    </button>
                </div>

                {showNewVisit ? (
                    <div className="rounded-rp-inset border border-rp-line bg-rp-inset p-3.5 space-y-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                            <div>
                                <p className="block text-xs font-medium text-rp-muted mb-1">Visit type</p>
                                <SelectMenu<AtlasVisitKind>
                                    size="sm"
                                    label="Visit type"
                                    value={kind}
                                    onChange={setKind}
                                    className="w-full justify-between"
                                    options={KIND_OPTIONS}
                                />
                            </div>
                            <div>
                                <p className="block text-xs font-medium text-rp-muted mb-1">Date precision</p>
                                <SelectMenu<AtlasDatePrecision>
                                    size="sm"
                                    label="Date precision"
                                    value={precision}
                                    onChange={nextP => {
                                        setPrecision(nextP);
                                        setStartDate('');
                                        setEndDate('');
                                    }}
                                    className="w-full justify-between"
                                    options={PRECISION_OPTIONS}
                                />
                            </div>
                        </div>

                        {precision === 'day' ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div>
                                    <label className="block text-xs font-medium text-rp-muted mb-1">Arrival / start</label>
                                    <RpDatePicker label="Visit start date" value={startDate} onChange={setStartDate} clearable />
                                </div>
                                <div>
                                    <label className="block text-xs font-medium text-rp-muted mb-1">Departure / end</label>
                                    <RpDatePicker label="Visit end date" value={endDate} min={startDate || undefined} onChange={setEndDate} clearable />
                                </div>
                            </div>
                        ) : precision === 'month' ? (
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                <div>
                                    <label className="block text-xs font-medium text-rp-muted mb-1">Start month (YYYY-MM)</label>
                                    <input
                                        type="month"
                                        value={startDate}
                                        onChange={e => setStartDate(e.target.value)}
                                        className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink"
                                    />
                                </div>
                                <div>
                                    <label className="block text-xs font-medium text-rp-muted mb-1">End month (optional)</label>
                                    <input
                                        type="month"
                                        value={endDate}
                                        onChange={e => setEndDate(e.target.value)}
                                        className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink"
                                    />
                                </div>
                            </div>
                        ) : precision === 'year' ? (
                            <div>
                                <label className="block text-xs font-medium text-rp-muted mb-1">Year (YYYY)</label>
                                <input
                                    type="number"
                                    min={1900}
                                    max={2100}
                                    placeholder="e.g. 2019"
                                    value={startDate}
                                    onChange={e => setStartDate(e.target.value.slice(0, 4))}
                                    className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink"
                                />
                            </div>
                        ) : (
                            <p className="text-xs text-rp-muted">
                                Stored as date unknown — never backfilled with today&apos;s date or excluded as invalid.
                            </p>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-1" role="group" aria-label="Visit rating">
                                <span className="text-xs text-rp-muted mr-1">Rating:</span>
                                {[1, 2, 3, 4, 5].map(n => (
                                    <button
                                        key={n}
                                        type="button"
                                        aria-label={`Rate ${n} star${n > 1 ? 's' : ''}`}
                                        onClick={() => setRating(r => (r === n ? undefined : n))}
                                        className={cn(
                                            'p-1.5 rounded-lg transition-colors',
                                            (rating || 0) >= n ? 'text-at-gold' : 'text-rp-muted/40 hover:text-rp-ink',
                                        )}
                                    >
                                        <Star size={14} weight={(rating || 0) >= n ? 'fill' : 'regular'} />
                                    </button>
                                ))}
                            </div>
                        </div>

                        <input
                            type="text"
                            value={note}
                            onChange={e => setNote(e.target.value)}
                            placeholder="Optional memories or context for this visit"
                            className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink outline-none focus:border-rp-ink"
                        />

                        <div className="flex items-center justify-end gap-2">
                            <button
                                type="button"
                                onClick={() => setShowNewVisit(false)}
                                className="min-h-10 rounded-full px-3.5 text-xs font-medium text-rp-muted hover:text-rp-ink"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={addVisit}
                                className="min-h-10 rounded-full border border-rp-line bg-rp-surface px-4 text-xs font-semibold text-rp-ink hover:bg-rp-inset"
                            >
                                Save visit
                            </button>
                        </div>
                    </div>
                ) : null}

                {episodeEvents.length === 0 ? (
                    <p className="rounded-rp-inset border border-dashed border-rp-line px-3 py-3 text-xs text-rp-muted">
                        No visits logged yet. Add a visit to track return trips separately.
                    </p>
                ) : (
                    <ul className="space-y-2">
                        {episodeEvents.map(ev => {
                            const formattedStart = formatPartialVisitDate(ev.startDate, ev.precision);
                            const formattedEnd = ev.endDate ? formatPartialVisitDate(ev.endDate, ev.precision) : null;
                            const dateStr = formattedEnd && formattedEnd !== formattedStart
                                ? `${formattedStart} – ${formattedEnd}`
                                : formattedStart;
                            return (
                                <li
                                    key={ev.id}
                                    className="flex items-start justify-between gap-2.5 rounded-rp-inset border border-rp-line bg-rp-surface px-3 py-2.5"
                                >
                                    <div className="min-w-0 space-y-0.5">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="rounded-full bg-rp-inset px-2 py-0.5 text-xs font-medium capitalize text-rp-ink">
                                                {ev.kind.replace('_', ' ')}
                                            </span>
                                            <span className="inline-flex items-center gap-1 text-xs font-medium text-rp-ink rp-tabular">
                                                <Calendar size={12} className="text-rp-muted" />
                                                {dateStr}
                                            </span>
                                            <span className="text-xs text-rp-muted">
                                                ({ev.precision})
                                            </span>
                                            {ev.rating ? (
                                                <span className="inline-flex items-center gap-0.5 text-xs text-at-gold">
                                                    <Star size={11} weight="fill" /> {ev.rating}
                                                </span>
                                            ) : null}
                                        </div>
                                        {ev.note ? <p className="text-xs text-rp-muted">{ev.note}</p> : null}
                                    </div>
                                    <div className="flex items-center gap-1 shrink-0">
                                        <button
                                            type="button"
                                            title={ev.manualLock ? 'Locked against automatic edits' : 'Lock against automatic updates'}
                                            aria-label={ev.manualLock ? 'Unlock episode' : 'Lock episode'}
                                            aria-pressed={!!ev.manualLock}
                                            onClick={() => toggleLock(ev.id)}
                                            className={cn(
                                                'p-2 rounded-full transition-colors',
                                                ev.manualLock ? 'text-at-gold bg-at-gold-soft/50' : 'text-rp-muted hover:text-rp-ink',
                                            )}
                                        >
                                            <Lock size={14} />
                                        </button>
                                        <button
                                            type="button"
                                            aria-label="Remove visit episode"
                                            onClick={() => removeEvent(ev.id)}
                                            className="p-2 rounded-full text-rp-muted hover:text-rp-terra"
                                        >
                                            <Trash size={14} />
                                        </button>
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </div>

            {/* Residence Spells Section */}
            {onResidencesChange ? (
                <div className="space-y-2.5 border-t border-rp-line pt-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                            <p className="text-xs font-semibold uppercase tracking-wider text-rp-muted flex items-center gap-1.5">
                                <House size={13} />
                                Residences ({residences.length})
                            </p>
                            <p className="text-xs text-rp-muted">
                                {residenceSummary.days > 0
                                    ? `${residenceSummary.days} days recorded${residenceSummary.activeAsOfDate ? ' (incl. current)' : ''}`
                                    : 'Track past and current places you lived'}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowNewRes(v => !v)}
                            className="inline-flex min-h-11 items-center gap-1 rounded-full border border-rp-line bg-rp-surface px-3 text-xs font-medium text-rp-ink hover:bg-rp-inset md:min-h-9"
                        >
                            <Plus size={13} />
                            Add residence
                        </button>
                    </div>

                    {showNewRes ? (
                        <div className="rounded-rp-inset border border-rp-line bg-rp-inset p-3.5 space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <select
                                    value={resPrecision}
                                    onChange={e => {
                                        setResPrecision(e.target.value as AtlasDatePrecision);
                                        setResStart('');
                                        setResEnd('');
                                    }}
                                    className="h-9 rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-xs text-rp-ink"
                                >
                                    {PRECISION_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                                </select>
                                <RpChip selected={resOpenEnded} onClick={() => setResOpenEnded(v => !v)}>
                                    Currently live here (open-ended)
                                </RpChip>
                            </div>
                            {resPrecision !== 'unknown' ? (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                    <div>
                                        <label className="block text-xs text-rp-muted mb-1">From</label>
                                        <input
                                            type={resPrecision === 'month' ? 'month' : resPrecision === 'year' ? 'number' : 'date'}
                                            value={resStart}
                                            onChange={e => setResStart(e.target.value)}
                                            placeholder={resPrecision === 'year' ? '2021' : ''}
                                            className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink"
                                        />
                                    </div>
                                    {!resOpenEnded && resPrecision !== 'year' ? (
                                        <div>
                                            <label className="block text-xs text-rp-muted mb-1">Until</label>
                                            <input
                                                type={resPrecision === 'month' ? 'month' : 'date'}
                                                value={resEnd}
                                                onChange={e => setResEnd(e.target.value)}
                                                className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-2.5 text-sm text-rp-ink"
                                            />
                                        </div>
                                    ) : null}
                                </div>
                            ) : null}
                            <input
                                type="text"
                                value={resNote}
                                onChange={e => setResNote(e.target.value)}
                                placeholder="City or neighborhood context (e.g. Tokyo study year)"
                                className="h-10 w-full rounded-rp-inset border border-rp-line bg-rp-surface px-3 text-sm text-rp-ink"
                            />
                            <div className="flex justify-end gap-2">
                                <button type="button" onClick={() => setShowNewRes(false)} className="px-3 py-1.5 text-xs text-rp-muted">Cancel</button>
                                <button type="button" onClick={addResidence} className="rounded-full border border-rp-line bg-rp-surface px-3.5 py-1.5 text-xs font-semibold text-rp-ink hover:bg-rp-inset">Save residence</button>
                            </div>
                        </div>
                    ) : null}

                    {residences.length > 0 ? (
                        <ul className="space-y-1.5">
                            {residences.map(r => (
                                <li key={r.id} className="flex items-center justify-between gap-2 rounded-rp-inset border border-rp-line bg-rp-surface px-3 py-2 text-xs">
                                    <div className="min-w-0">
                                        <span className="font-medium text-rp-ink rp-tabular inline-flex items-center gap-1">
                                            <Clock size={12} className="text-rp-muted" />
                                            {formatPartialVisitDate(r.startDate, r.precision)} – {r.openEnded ? 'Present' : formatPartialVisitDate(r.endDate, r.precision)}
                                        </span>
                                        {r.note ? <p className="text-rp-muted truncate">{r.note}</p> : null}
                                    </div>
                                    <button
                                        type="button"
                                        aria-label="Remove residence interval"
                                        onClick={() => onResidencesChange(residences.filter(x => x.id !== r.id))}
                                        className="p-1.5 rounded-full text-rp-muted hover:text-rp-terra"
                                    >
                                        <Trash size={14} />
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : null}
                </div>
            ) : null}
        </div>
    );
};
