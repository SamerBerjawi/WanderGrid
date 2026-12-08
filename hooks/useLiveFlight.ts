import { useCallback, useEffect, useRef, useState } from 'react';
import type { FlightStatusResponse, Transport } from '../types';
import { candidateToStatus, lookupFlight, whyNotFound, type FlightCandidate } from '../services/flightLookup';
import { matchFlightCandidates, type FlightMatchState } from '../utils/flightIdentity';
import { errorMessage } from '../services/toast';

/**
 * Follows one operational flight (FLT-02 + FLT-18):
 * - Matches provider candidates strictly by flight number, canonical route, and local departure date.
 * - Uses per-request AbortController + monotonic generation IDs so rapid A->B flight switches never
 *   cancel or get overwritten by stale out-of-order responses, and no global `busy` lock suppresses
 *   a new flight lookup.
 * - Keeps the last verified readout marked `stale: true` on transient polling failures.
 * - Stops auto-polling once terminal state + verified actuals are reached.
 */

const flightIdentityKey = (f: Transport | null) =>
    f ? [f.id, f.identifier || '', f.departureDate || '', f.origin || '', f.destination || ''].join('|') : '';

const isTerminalWithActuals = (c: FlightCandidate | null): boolean => {
    if (!c) return false;
    if (c.status === 'cancelled') return true;
    return c.status === 'landed' && Boolean(c.departure.actualUtc || c.departure.actualLocal) && Boolean(c.arrival.actualUtc || c.arrival.actualLocal);
};

export const useLiveFlight = (flight: Transport | null, auto: boolean, intervalMs = 60_000) => {
    const [data, setData] = useState<FlightStatusResponse | null>(null);
    const [candidate, setCandidate] = useState<FlightCandidate | null>(null);
    const [source, setSource] = useState('');
    const [error, setError] = useState('');
    const [loading, setLoading] = useState(false);
    const [stale, setStale] = useState(false);
    const [matchState, setMatchState] = useState<FlightMatchState>('unmatched');
    const [matchReason, setMatchReason] = useState('');
    const [ambiguousCandidates, setAmbiguousCandidates] = useState<FlightCandidate[]>([]);
    const [updatedAt, setUpdatedAt] = useState<number | null>(null);

    const identity = flightIdentityKey(flight);
    const flightRef = useRef(flight);
    flightRef.current = flight;
    const identityRef = useRef(identity);
    identityRef.current = identity;
    const candidateRef = useRef(candidate);
    candidateRef.current = candidate;

    const abortRef = useRef<AbortController | null>(null);
    const reqGenRef = useRef(0);

    const applyCandidate = useCallback((c: FlightCandidate, state: FlightMatchState = 'matched', reason = '') => {
        setData(candidateToStatus(c));
        setCandidate(c);
        setSource(c.alsoFrom?.length ? `${c.sourceLabel} + ${c.alsoFrom.join(', ')}` : c.sourceLabel);
        setMatchState(state);
        setMatchReason(reason);
        setAmbiguousCandidates([]);
        setStale(false);
        setError('');
        setUpdatedAt(Date.now());
    }, []);

    const selectCandidate = useCallback((c: FlightCandidate) => {
        applyCandidate(c, 'matched', 'Selected by user');
    }, [applyCandidate]);

    const refresh = useCallback(async () => {
        const f = flightRef.current;
        if (!f) return;

        // Abort any earlier request cleanly so fast switches never race
        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;
        const myGen = ++reqGenRef.current;
        const myIdentity = identityRef.current;

        setLoading(true);
        setError('');

        try {
            const ident = `${f.identifier || ''}`.replace(/\s/g, '');
            if (!ident) throw new Error('Add the flight number first.');
            if (!f.departureDate) throw new Error('Add the departure date before checking live status.');

            // A number typed without its carrier ("215") takes the airline's code.
            const number = /^\d/.test(ident) && f.providerCode ? `${f.providerCode}${ident}` : ident;
            const r = await lookupFlight(number, f.departureDate, controller.signal);

            // Discard if aborted or superseded by a newer request / flight selection
            if (controller.signal.aborted || myGen !== reqGenRef.current || myIdentity !== identityRef.current) return;

            const matched = matchFlightCandidates(f, r.candidates);
            setMatchState(matched.state);
            setMatchReason(matched.reason);

            if (matched.state === 'ambiguous') {
                setAmbiguousCandidates(matched.candidates);
                setError(matched.reason);
                return;
            }
            if (matched.state === 'route_only') {
                setAmbiguousCandidates([]);
                throw new Error('Only route information is available; dated live status is unavailable.');
            }
            if (!matched.match) {
                setAmbiguousCandidates([]);
                throw new Error(r.candidates.length ? matched.reason : whyNotFound(r, f.departureDate));
            }

            applyCandidate(matched.match, matched.state, matched.reason);
        } catch (e) {
            if ((e as Error)?.name === 'AbortError') return;
            if (myGen !== reqGenRef.current || myIdentity !== identityRef.current) return;

            // Keep previously verified data marked stale instead of blanking out during transient outages
            if (candidateRef.current) {
                setStale(true);
            } else {
                setData(null);
                setCandidate(null);
            }
            setError(errorMessage(e, "Couldn't reach the flight data. Try again."));
            throw e;
        } finally {
            if (myGen === reqGenRef.current && myIdentity === identityRef.current) {
                setLoading(false);
            }
        }
    }, [applyCandidate]);

    // Reset state & abort in-flight requests whenever the flight identity changes.
    useEffect(() => {
        abortRef.current?.abort();
        reqGenRef.current += 1;
        setData(null);
        setCandidate(null);
        setSource('');
        setError('');
        setLoading(false);
        setStale(false);
        setMatchState('unmatched');
        setMatchReason('');
        setAmbiguousCandidates([]);
        setUpdatedAt(null);
        return () => {
            abortRef.current?.abort();
        };
    }, [identity]);

    // Follow automatically while enabled and visible, until terminal actuals are locked in.
    useEffect(() => {
        if (!auto || !identity) return;
        const run = () => {
            if (document.visibilityState !== 'visible') return;
            if (isTerminalWithActuals(candidateRef.current)) return;
            void refresh().catch(() => undefined);
        };
        run();
        const timer = window.setInterval(run, intervalMs);
        document.addEventListener('visibilitychange', run);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', run);
        };
    }, [auto, identity, intervalMs, refresh]);

    return {
        data,
        candidate,
        source,
        error,
        loading,
        stale,
        matchState,
        matchReason,
        ambiguousCandidates,
        updatedAt,
        refresh,
        selectCandidate,
    };
};
