import React, { useEffect, useMemo, useState } from 'react';
import type { FlightFieldProvenance, Transport } from '../../../types';
import { useLiveFlight } from '../../../hooks/useLiveFlight';
import ParticleButton from '../../kokonutui/particle-button';
import { Airport, BaggageClaim, Broadcast, Check, DoorOpen, UploadSimple, type Icon } from '../../ui/hugeicons';
import { RpSection } from '../ui';
import { fetchFlownTrack } from '../../../services/flightTrack';
import { parseManualTrackFile, validateAndSegmentTrack } from '../../../utils/flightTrack';
import { RoutesMap } from './RoutesMap';
import { FlightProgress } from './FlightProgress';
import { isLiveWindow, journeyEnds } from '../../../utils/journeysModel';
import { cn } from '../../../utils/cn';

/**
 * Live status of a flight (FLT-01, FLT-02, FLT-18):
 * - Separates Scheduled, Estimated, and Actual departure/arrival times and NEVER saves estimated
 *   times into `actualDepartureTime` / `actualArrivalTime`.
 * - Displays an explicit diff preview of fields that will be written to the flight log while
 *   honoring user-locked fields and recording field provenance.
 * - Handles ambiguous multi-sector matches and keeps last verified readout marked stale during outages.
 */

const clock = (iso?: string) => {
    const t = (iso || '').split('T')[1];
    return t ? t.slice(0, 5) : '';
};
const ymd = (iso?: string) => (iso && iso.length >= 10 ? iso.slice(0, 10) : '');
const at = (d: number | null) => (d ? new Date(d).toTimeString().slice(0, 5) : '');

const STATE: Record<string, { label: string; tone: string }> = {
    scheduled: { label: 'Scheduled', tone: 'bg-rp-green text-rp-paper' },
    active: { label: 'In the air', tone: 'bg-rp-ink text-rp-on-ink' },
    landed: { label: 'Landed', tone: 'bg-rp-inset text-rp-ink' },
    cancelled: { label: 'Cancelled', tone: 'bg-rp-rust text-rp-paper' },
    incident: { label: 'Incident', tone: 'bg-rp-rust text-rp-paper' },
    diverted: { label: 'Diverted', tone: 'bg-rp-mustard text-rp-on-mustard' },
};

const Row: React.FC<{ label: string; value?: React.ReactNode; icon?: Icon }> = ({ label, value, icon: IconC }) => (
    <div className="flex min-h-9 items-center justify-between gap-3 text-sm">
        <span className="flex items-center gap-1.5 text-rp-muted">{IconC ? <IconC size={14} className="text-rp-ochre" aria-hidden /> : null}{label}</span>
        <span className="rp-tabular text-right font-medium text-rp-ink">{value || '—'}</span>
    </div>
);

/** Terminal and gate on one line, each with its icon. */
const terminalGate = (terminal?: string, gate?: string): React.ReactNode => (terminal || gate ? (
    <span className="inline-flex items-center gap-3">
        {terminal ? <span className="inline-flex items-center gap-1"><Airport size={14} className="text-rp-ochre" aria-hidden /><span className="sr-only">Terminal </span>{terminal}</span> : null}
        {gate ? <span className="inline-flex items-center gap-1"><DoorOpen size={14} className="text-rp-ochre" aria-hidden /><span className="sr-only">Gate </span>{gate}</span> : null}
    </span>
) : undefined);

export const TrackPanel: React.FC<{
    flight: Transport;
    onSave?: (patch: Partial<Transport>) => Promise<void>;
}> = ({ flight, onSave }) => {
    const live = isLiveWindow(flight);
    const {
        data,
        candidate,
        source,
        error,
        loading,
        stale,
        matchState,
        ambiguousCandidates,
        updatedAt,
        refresh,
        selectCandidate,
    } = useLiveFlight(flight, live);
    const [saved, setSaved] = useState(false);
    const [fetched, setFetched] = useState<[number, number][]>([]);
    const [importedTrack, setImportedTrack] = useState<{
        points: [number, number][];
        isPartial: boolean;
        coverageRatio: number;
        gapCount: number;
        actualDistanceKm: number | null;
        segmentCount: number;
    } | null>(null);
    const [trackImportError, setTrackImportError] = useState<string | null>(null);
    useEffect(() => { setSaved(false); setImportedTrack(null); setTrackImportError(null); }, [flight.id]);

    const status = data ? STATE[data.flight_status || 'scheduled'] ?? STATE.scheduled : null;

    // Strictly separate verified actual times from estimated times (FLT-01)
    const depActual = clock(data?.departure.actual);
    const depActualDate = ymd(data?.departure.actual);
    const arrActual = clock(data?.arrival.actual);
    const arrActualDate = ymd(data?.arrival.actual);

    const depEstimated = clock(data?.departure.estimated);
    const depEstimatedDate = ymd(data?.departure.estimated);
    const arrEstimated = clock(data?.arrival.estimated);
    const arrEstimatedDate = ymd(data?.arrival.estimated);

    const position = data?.live && data.live.latitude != null ? { lat: data.live.latitude, lng: data.live.longitude } : undefined;
    const ends = useMemo(() => journeyEnds(flight), [flight]);
    const callsign = candidate ? `${candidate.airline.icao || ''}${(candidate.flightIata || '').replace(/^[A-Z0-9]{2}/, '')}` : '';

    useEffect(() => { setFetched([]); }, [flight.id]);
    useEffect(() => {
        if (!live || !callsign || !position) return;
        let on = true;
        void fetchFlownTrack(callsign).then(t => { if (on && t.points.length > 1) setFetched(t.points); }).catch(() => undefined);
        return () => { on = false; };
    }, [live, callsign, updatedAt]);
    const flown = importedTrack?.points.length ? importedTrack.points : fetched.length > 1 ? fetched : flight.track;
    const trackAnalysis = useMemo(() => {
        if (importedTrack) return importedTrack;
        if (!flown || flown.length < 2) return null;
        return validateAndSegmentTrack(
            flown.map(([lng, lat]) => ({ lng, lat })),
            ends ? ends.from : null,
            ends ? ends.to : null
        );
    }, [importedTrack, flown, ends]);

    const handleImportTrackFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file) return;
        setTrackImportError(null);
        const text = await file.text();
        const raw = parseManualTrackFile(text, file.name);
        if (raw.length < 2) {
            setTrackImportError('Could not find at least 2 valid track coordinates in that GPX/KML/GeoJSON file.');
            return;
        }
        const validated = validateAndSegmentTrack(raw, ends ? ends.from : null, ends ? ends.to : null);
        if (validated.pointCount < 2) {
            setTrackImportError('Track points failed coordinate bounds or speed sanity checks.');
            return;
        }
        setImportedTrack({
            points: validated.flatLonLat,
            isPartial: validated.isPartial,
            coverageRatio: validated.coverageRatio,
            gapCount: validated.gapCount,
            actualDistanceKm: validated.actualDistanceKm,
            segmentCount: validated.segments.length,
        });
    };

    // Build proposed patch while honoring locked user fields and separating actual vs estimated
    const proposed = useMemo(() => {
        if (!data || !candidate) return { patch: {} as Partial<Transport>, diff: [] as Array<{ field: string; label: string; value: string; kind: 'actual' | 'estimated' | 'info' }> };
        const locked = (key: string) => Boolean(flight.fieldProvenance?.[key]?.locked);
        const nowIso = new Date().toISOString();
        const provNext: Record<string, FlightFieldProvenance> = { ...(flight.fieldProvenance || {}) };
        const patch: Partial<Transport> = {};
        const diff: Array<{ field: string; label: string; value: string; kind: 'actual' | 'estimated' | 'info' }> = [];

        const recordField = <K extends keyof Transport>(
            key: K,
            label: string,
            val: Transport[K] | undefined,
            kind: 'actual' | 'estimated' | 'info',
            eventKind: FlightFieldProvenance['eventKind'],
            eventTimestamp?: string | null
        ) => {
            if (val === undefined || val === '' || locked(String(key))) return;
            if (flight[key] === val) return;
            patch[key] = val;
            provNext[String(key)] = {
                source: candidate.sourceLabel || candidate.source,
                fetchedAt: nowIso,
                observedAt: candidate.live?.updated || nowIso,
                eventTimestamp: eventTimestamp || undefined,
                eventKind,
                confidence: kind === 'actual' ? 'verified_observed' : 'provider_reported',
            };
            diff.push({ field: String(key), label, value: String(val), kind });
        };

        if (depActual) {
            recordField('actualDepartureTime', 'Actual departure', depActual, 'actual', 'gate_out', candidate.departure.actualUtc);
            if (depActualDate) patch.actualDepartureDate = depActualDate;
            if (candidate.departure.actualUtc) patch.actualDepartureUtc = candidate.departure.actualUtc;
        }
        if (arrActual) {
            recordField('actualArrivalTime', 'Actual arrival', arrActual, 'actual', 'gate_in', candidate.arrival.actualUtc);
            if (arrActualDate) patch.actualArrivalDate = arrActualDate;
            if (candidate.arrival.actualUtc) patch.actualArrivalUtc = candidate.arrival.actualUtc;
        }
        if (depEstimated && !depActual) {
            recordField('estimatedDepartureTime', 'Estimated departure', depEstimated, 'estimated', 'estimate', candidate.departure.estimatedUtc);
            if (depEstimatedDate) patch.estimatedDepartureDate = depEstimatedDate;
            if (candidate.departure.estimatedUtc) patch.estimatedDepartureUtc = candidate.departure.estimatedUtc;
        }
        if (arrEstimated && !arrActual) {
            recordField('estimatedArrivalTime', 'Estimated arrival', arrEstimated, 'estimated', 'estimate', candidate.arrival.estimatedUtc);
            if (arrEstimatedDate) patch.estimatedArrivalDate = arrEstimatedDate;
            if (candidate.arrival.estimatedUtc) patch.estimatedArrivalUtc = candidate.arrival.estimatedUtc;
        }

        recordField('departureTerminal', 'Departure terminal', data.departure.terminal || undefined, 'info', 'schedule');
        recordField('departureGate', 'Departure gate', data.departure.gate || undefined, 'info', 'schedule');
        recordField('arrivalTerminal', 'Arrival terminal', data.arrival.terminal || undefined, 'info', 'schedule');
        recordField('arrivalGate', 'Arrival gate', data.arrival.gate || undefined, 'info', 'schedule');
        recordField('arrivalBaggage', 'Baggage belt', data.arrival.baggage || undefined, 'info', 'schedule');
        recordField('tailNumber', 'Aircraft registration', data.aircraft?.registration || undefined, 'info', 'schedule');
        if (!flight.vehicleModel && data.aircraft?.model) {
            recordField('vehicleModel', 'Aircraft type', data.aircraft.model, 'info', 'schedule');
        }
        if (candidate.flightInstanceId && !flight.flightInstanceId) {
            patch.flightInstanceId = candidate.flightInstanceId;
        }
        const opStatus = candidate.status === 'active'
            ? 'en_route'
            : candidate.status === 'landed'
                ? 'landed'
                : candidate.status === 'cancelled'
                    ? 'cancelled'
                    : candidate.status === 'diverted'
                        ? 'diverted'
                        : undefined;
        if (opStatus && !locked('operationalStatus') && flight.operationalStatus !== opStatus) {
            patch.operationalStatus = opStatus;
            patch.statusObservedAt = nowIso;
            patch.statusFreshness = stale ? 'stale' : 'live';
        }
        if (candidate.status === 'diverted' && candidate.arrival.iata && candidate.arrival.iata !== flight.destination) {
            patch.divertedTo = candidate.arrival.iata;
        }
        if (importedTrack && importedTrack.points.length > 1) {
            patch.track = importedTrack.points;
            patch.trackMetadata = {
                source: 'manual_import',
                coverageRatio: importedTrack.coverageRatio,
                isPartial: importedTrack.isPartial,
                segmentCount: importedTrack.segmentCount,
                actualDistanceKm: importedTrack.actualDistanceKm,
                importedAt: nowIso,
            };
            diff.push({ field: 'track', label: 'Imported flight track', value: `${importedTrack.points.length} pts (${Math.round(importedTrack.coverageRatio * 100)}% coverage)`, kind: 'info' });
        } else if (fetched.length > 1) {
            patch.track = fetched;
            if (trackAnalysis) {
                patch.trackMetadata = {
                    source: 'opensky',
                    coverageRatio: trackAnalysis.coverageRatio,
                    isPartial: trackAnalysis.isPartial,
                    segmentCount: trackAnalysis.gapCount + 1,
                    actualDistanceKm: trackAnalysis.actualDistanceKm,
                    importedAt: nowIso,
                };
            }
            diff.push({ field: 'track', label: 'Flown transponder track', value: `${fetched.length} points`, kind: 'info' });
        }
        if (Object.keys(patch).length > 0) {
            patch.liveDataSource = candidate.source;
            patch.fieldProvenance = provNext;
        }

        return { patch, diff };
    }, [data, candidate, flight, depActual, depActualDate, arrActual, arrActualDate, depEstimated, depEstimatedDate, arrEstimated, arrEstimatedDate, fetched, importedTrack, trackAnalysis, stale]);

    const canSave = Boolean(onSave && proposed.diff.length > 0 && (data || importedTrack));

    const save = async () => {
        if (!onSave || proposed.diff.length === 0) return;
        await onSave(proposed.patch);
        setSaved(true);
    };

    return (
        <RpSection
            title={live ? 'Live' : 'Live status'}
            icon={Broadcast}
            action={
                <span className="flex items-center gap-2">
                    {live || stale ? (
                        <span className="flex items-center gap-1.5 text-2xs font-medium text-rp-muted">
                            <span className={cn('size-2 rounded-full', stale ? 'bg-rp-mustard' : 'bg-rp-green', loading && 'animate-pulse')} aria-hidden />
                            {stale ? `Stale · ${updatedAt ? at(updatedAt) : 'cached'}` : updatedAt ? `Updated ${at(updatedAt)}` : 'Following'}
                        </span>
                    ) : null}
                    {status ? <span className={cn('inline-flex min-h-6 items-center rounded-full px-2.5 text-2xs font-semibold', status.tone)}>{status.label}</span> : null}
                </span>
            }
        >
            <div className="flex flex-col gap-2 py-2">
                {live ? <FlightProgress flight={flight} candidate={candidate} /> : null}
                {(position || flown) && ends ? (
                    <RoutesMap className="h-40 rounded-rp-inset bg-rp-surface" routes={[{ ...ends, count: 1, label: `${flight.origin} to ${flight.destination}` }]} marker={position} track={flown} label={flown ? 'The route flown' : 'Where the aircraft is now'} />
                ) : null}
                {flown ? (
                    <div className="flex flex-wrap items-center justify-between gap-2 text-2xs text-rp-muted">
                        <span>
                            {importedTrack
                                ? 'Manual track loaded. Save to keep it.'
                                : fetched.length > 1
                                    ? 'Observed transponder track so far. Save to keep it.'
                                    : flight.trackMetadata?.source === 'manual_import'
                                        ? 'Imported flight track saved.'
                                        : 'Saved transponder track.'}
                        </span>
                        {trackAnalysis ? (
                            <span className="rp-tabular rounded-full bg-rp-inset px-2 py-0.5 font-medium text-rp-ink">
                                {trackAnalysis.isPartial ? `Partial · ${Math.round(trackAnalysis.coverageRatio * 100)}%` : 'Full track'}
                                {trackAnalysis.gapCount > 0 ? ` · ${trackAnalysis.gapCount} gap${trackAnalysis.gapCount === 1 ? '' : 's'}` : ''}
                                {trackAnalysis.actualDistanceKm ? ` · ${trackAnalysis.actualDistanceKm.toLocaleString('en-US')} km flown` : ''}
                            </span>
                        ) : null}
                    </div>
                ) : null}
                {trackImportError ? <p role="alert" className="text-xs text-rp-rust">{trackImportError}</p> : null}

                {matchState === 'ambiguous' && ambiguousCandidates.length > 1 ? (
                    <div className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 p-3">
                        <p className="text-xs font-medium text-rp-ink">Multiple flights matched {flight.identifier} on {flight.departureDate}. Choose yours:</p>
                        <div className="flex flex-wrap gap-2">
                            {ambiguousCandidates.map((c, idx) => (
                                <button
                                    key={`${c.flightIata}-${c.departure.scheduledLocal}-${idx}`}
                                    type="button"
                                    onClick={() => selectCandidate(c)}
                                    className="inline-flex min-h-11 items-center rounded-full bg-rp-surface px-3 text-xs font-medium text-rp-ink rp-shadow-rest hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted"
                                >
                                    {c.departure.iata} {clock(c.departure.scheduledLocal || undefined)} → {c.arrival.iata} {clock(c.arrival.scheduledLocal || undefined)}
                                </button>
                            ))}
                        </div>
                    </div>
                ) : null}

                {data ? (
                    <div className="flex flex-col divide-y divide-rp-line">
                        {data.live ? (
                            <div className="py-1">
                                <Row label="Altitude" value={data.live.is_ground ? 'On the ground' : data.live.altitude ? `${Math.round(data.live.altitude).toLocaleString('en-US')} ft` : undefined} />
                                <Row label="Speed" value={data.live.speed_horizontal ? `${Math.round(data.live.speed_horizontal)} km/h` : undefined} />
                            </div>
                        ) : null}
                        <div className="py-1">
                            <Row
                                label="Departs"
                                value={[
                                    clock(data.departure.scheduled) ? `Sched ${clock(data.departure.scheduled)}` : '',
                                    depEstimated ? `Est ${depEstimated}` : '',
                                    depActual ? `Actual ${depActual}` : '',
                                ].filter(Boolean).join(' · ')}
                            />
                            <Row label="Terminal and gate" icon={Airport} value={terminalGate(data.departure.terminal, data.departure.gate)} />
                        </div>
                        <div className="py-1">
                            <Row
                                label="Arrives"
                                value={[
                                    clock(data.arrival.scheduled) ? `Sched ${clock(data.arrival.scheduled)}` : '',
                                    arrEstimated ? `Est ${arrEstimated}` : '',
                                    arrActual ? `Actual ${arrActual}` : '',
                                ].filter(Boolean).join(' · ')}
                            />
                            <Row label="Terminal and gate" icon={Airport} value={terminalGate(data.arrival.terminal, data.arrival.gate)} />
                            {data.arrival.baggage ? <Row label="Baggage claim" icon={BaggageClaim} value={data.arrival.baggage} /> : null}
                        </div>
                        {data.aircraft?.registration || data.aircraft?.model ? (
                            <div className="py-1"><Row label="Aircraft" value={[data.aircraft.model, data.aircraft.registration].filter(Boolean).join(' · ')} /></div>
                        ) : null}
                    </div>
                ) : null}

                {proposed.diff.length > 0 ? (
                    <div className="flex flex-col gap-1 rounded-rp-inset bg-rp-inset/60 p-3">
                        <p className="text-2xs font-semibold uppercase tracking-wider text-rp-muted">Ready to update</p>
                        <ul className="flex flex-col gap-0.5 text-xs text-rp-ink">
                            {proposed.diff.map(d => (
                                <li key={d.field} className="flex items-center justify-between gap-2">
                                    <span className="text-rp-muted">{d.label}</span>
                                    <span className="rp-tabular font-medium">
                                        {d.value}
                                        {d.kind === 'estimated' ? <span className="ml-1 text-2xs text-rp-mustard">(est)</span> : d.kind === 'actual' ? <span className="ml-1 text-2xs text-rp-green">(actual)</span> : null}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </div>
                ) : null}

                {error ? <p role="alert" className="text-sm text-rp-rust">{error}</p> : null}
                {source && data ? <p className="text-2xs text-rp-muted">Source: {source}{stale ? ' (stale cache)' : ''}</p> : null}
                <div className="flex flex-wrap items-center gap-2">
                    <ParticleButton onClick={refresh} variant="inset" pendingLabel="Checking" successLabel="Updated" errorLabel="No result" icon={<Broadcast size={16} aria-hidden />}>
                        {data ? 'Check again' : 'Track flight'}
                    </ParticleButton>
                    {onSave ? (
                        <label className="inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-full bg-rp-inset px-3.5 text-sm font-medium text-rp-ink transition-colors hover:bg-rp-line">
                            <UploadSimple size={15} aria-hidden /> Import GPX/KML
                            <input type="file" accept=".gpx,.kml,.geojson,.json" onChange={e => void handleImportTrackFile(e)} className="sr-only" />
                        </label>
                    ) : null}
                    {canSave ? (
                        <ParticleButton onClick={save} variant="default" pendingLabel="Saving" successLabel="Saved" errorLabel="Couldn't save" icon={saved ? <Check size={16} aria-hidden /> : undefined}>
                            Save to this flight
                        </ParticleButton>
                    ) : null}
                </div>
            </div>
        </RpSection>
    );
};
