import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Transport } from '../types';
import { lookupFlight, type FlightCandidate } from '../services/flightLookup';
import { connectionAlert, diffAlerts, type FlightAlert, type FlightSnapshot } from '../utils/flightAlerts';
import { matchFlightCandidates } from '../utils/flightIdentity';
import { getFlightArrivalUtcMs, getFlightDepartureUtcMs, getFlightEstimatedDepartureUtcMs } from '../utils/flightTime';
import { hasPassengerOverlap } from '../utils/flightScope';
import { groupJourneys, isLiveWindow, type JourneyRecord } from '../utils/journeysModel';
import { compareDepartureMs } from '../utils/flightTime';
import { isFlightLeg } from '../utils/legMode';

/**
 * Browser-only flight alert monitor (FLT-13 / FLT-15):
 * Polls flights departing within 12 hours or currently airborne while this tab stays visible.
 * Note: background server monitoring + push delivery when browser tabs are closed is scheduled in Phase 3 (DATA-06).
 */

const SNAP_KEY = 'wandergrid_flight_snapshots';
const SEEN_KEY = 'wandergrid_flight_alerts_dismissed';
const NOTIFY_KEY = 'wandergrid_flight_notify';
const EVERY_MS = 3 * 60_000;
const MAX_WATCHED = 6;

const read = <T,>(key: string, fallback: T): T => { try { const v = localStorage.getItem(key); return v ? JSON.parse(v) as T : fallback; } catch { return fallback; } };
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* storage unavailable */ } };

const snapshotOf = (c: FlightCandidate): FlightSnapshot => ({
    status: c.status,
    depDelay: c.departure.delay || 0,
    arrDelay: c.arrival.delay || 0,
    depGate: c.departure.gate || '',
    depTerminal: c.departure.terminal || '',
    arrGate: c.arrival.gate || '',
    arrTerminal: c.arrival.terminal || '',
    baggage: c.arrival.baggage || '',
});

export const useFlightAlerts = (records: JourneyRecord[]) => {
    const [alerts, setAlerts] = useState<FlightAlert[]>([]);
    const [dismissed, setDismissed] = useState<string[]>(() => read<string[]>(SEEN_KEY, []));
    const [notify, setNotify] = useState<boolean>(() => read<string>(NOTIFY_KEY, '') === '1');
    const [checkedAt, setCheckedAt] = useState<number | null>(null);
    const snaps = useRef<Record<string, FlightSnapshot>>(read(SNAP_KEY, {}));
    const raised = useRef(new Set<string>());
    const latest = useRef({ records, notify });
    latest.current = { records, notify };
    const abortRef = useRef<AbortController | null>(null);

    const canNotify = typeof window !== 'undefined' && 'Notification' in window;

    const watched = useMemo(() => records
        .filter(r => isFlightLeg(r.flight) && r.flight.identifier && r.flight.departureDate && isLiveWindow(r.flight, 12))
        .sort((a, b) => compareDepartureMs(getFlightDepartureUtcMs(a.flight), getFlightDepartureUtcMs(b.flight), true))
        .slice(0, MAX_WATCHED), [records]);
    const watchKey = watched.map(r => r.flight.id).join(',');

    const check = useCallback(async () => {
        const { records: all, notify: notifyOn } = latest.current;
        const now = Date.now();
        const list = all
            .filter(r => isFlightLeg(r.flight) && r.flight.identifier && r.flight.departureDate && isLiveWindow(r.flight, 12, now))
            .slice(0, MAX_WATCHED);
        if (list.length === 0) return;

        abortRef.current?.abort();
        const controller = new AbortController();
        abortRef.current = controller;

        const units = groupJourneys(all);
        const found: FlightAlert[] = [];
        for (const rec of list) {
            if (controller.signal.aborted) return;
            const f = rec.flight;
            try {
                const r = await lookupFlight(f.identifier.replace(/\s/g, ''), f.departureDate, controller.signal);
                const matched = matchFlightCandidates(f, r.candidates);
                const c = matched.state === 'matched' ? matched.match : null;
                if (!c) continue;
                const next = snapshotOf(c);
                found.push(...diffAlerts(f, snaps.current[f.id], next, now));
                snaps.current[f.id] = next;

                // Evaluate genuine connection risk against the next leg of the same journey
                const unit = units.find(u => u.kind === 'journey' && u.group.legs.some(l => l.flight.id === f.id));
                if (unit && unit.kind === 'journey') {
                    const i = unit.group.legs.findIndex(l => l.flight.id === f.id);
                    const afterRec = unit.group.legs[i + 1];
                    const after = afterRec?.flight;
                    const eta = c.arrival.actualUtc || c.arrival.estimatedUtc || c.arrival.scheduledUtc;
                    if (
                        after
                        && hasPassengerOverlap(rec, afterRec)
                        && after.origin.trim().toUpperCase() === f.destination.trim().toUpperCase()
                    ) {
                        const schedFirstArr = getFlightArrivalUtcMs(f);
                        const onwardDep = getFlightEstimatedDepartureUtcMs(after) ?? getFlightDepartureUtcMs(after);
                        // Require genuine positive scheduled connection <= 24h
                        if (
                            eta
                            && onwardDep != null
                            && schedFirstArr != null
                            && onwardDep >= schedFirstArr
                            && onwardDep - schedFirstArr <= 24 * 3_600_000
                            && onwardDep - now < 36 * 3_600_000
                        ) {
                            const a = connectionAlert(f, after, Date.parse(eta), onwardDep, now, undefined, { basis: 'heuristic', dataSource: c.sourceLabel });
                            if (a) found.push(a);
                        }
                    }
                }
            } catch { /* one flight failing must not stop the rest */ }
        }
        if (controller.signal.aborted) return;

        // Drop expired connection alerts whose onward leg has already departed
        write(SNAP_KEY, snaps.current);
        setCheckedAt(Date.now());
        setAlerts(prev => {
            const byId = new Map<string, FlightAlert>();
            for (const a of prev) {
                if (a.kind === 'connection') {
                    const target = all.find(r => r.flight.id === a.flightId);
                    const targetDep = target ? getFlightDepartureUtcMs(target.flight) : null;
                    if (targetDep != null && targetDep + 15 * 60_000 < now) continue;
                }
                byId.set(a.id, a);
            }
            found.forEach(a => byId.set(a.id, a));
            return [...byId.values()].sort((a, b) => b.at - a.at).slice(0, 20);
        });
        if (notifyOn && canNotify && Notification.permission === 'granted') {
            found.filter(a => !raised.current.has(a.id) && a.severity !== 'info').forEach(a => {
                raised.current.add(a.id);
                try { new Notification(a.title, { body: a.detail, tag: a.id }); } catch { /* not allowed */ }
            });
        } else {
            found.forEach(a => raised.current.add(a.id));
        }
    }, [canNotify]);

    useEffect(() => {
        if (!watchKey) return;
        const run = () => { if (document.visibilityState === 'visible') void check(); };
        run();
        const timer = window.setInterval(run, EVERY_MS);
        document.addEventListener('visibilitychange', run);
        return () => {
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', run);
            abortRef.current?.abort();
        };
    }, [watchKey, check]);

    const dismiss = useCallback((id: string) => {
        setDismissed(d => { const next = [...new Set([...d, id])].slice(-100); write(SEEN_KEY, next); return next; });
    }, []);

    const toggleNotify = useCallback(async () => {
        if (!canNotify) return;
        if (notify) { setNotify(false); write(NOTIFY_KEY, ''); return; }
        const perm = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission();
        if (perm === 'granted') { setNotify(true); write(NOTIFY_KEY, '1'); }
    }, [canNotify, notify]);

    const visible = alerts.filter(a => !dismissed.includes(a.id));
    return { alerts: visible, dismiss, notify, canNotify, toggleNotify, watching: watched.length, checkedAt, browserOnly: true as const };
};
