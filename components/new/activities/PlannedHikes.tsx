import React, { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SportActivityMapItem, Trip } from '../../../types';
import { plannedRoutes, plannedRoutesAvailable, type PlannedRouteRecord } from '../../../services/plannedRoutes';
import { dataService } from '../../../services/dataService';
import { routeMetrics } from '../../../backend_files/outdoor/plannedRouteCore.mjs';
import { formatDate } from '../../../utils/formatters';
import { cn } from '../../../utils/cn';

// The planner (map, drawing, GPX) loads only when it is opened.
const PlanHikeSheet = lazy(() => import('./PlanHikeSheet'));

const CARD = 'rounded-rp-card bg-rp-surface p-4 rp-shadow-rest sm:p-5';
const hm = (min: number) => `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, '0')}`;

/** "Planned hikes" on the Moves page (WG-12): saved routes, and the button that opens the planner. Owner-only. */
export const PlannedHikes: React.FC<{ tracks: Map<string, SportActivityMapItem> | null; openPlanner: number }> = ({ tracks, openPlanner }) => {
    const available = plannedRoutesAvailable();
    const [routes, setRoutes] = useState<PlannedRouteRecord[] | null>(null);
    const [trips, setTrips] = useState<Trip[]>([]);
    const [error, setError] = useState<string | null>(null);
    const [editing, setEditing] = useState<{ route: PlannedRouteRecord | null } | null>(null);

    const load = useCallback(() => {
        if (!available) return;
        plannedRoutes.list().then(list => { setRoutes(list); setError(null); }).catch(e => setError(e instanceof Error ? e.message : String(e)));
    }, [available]);
    useEffect(() => { load(); }, [load]);
    useEffect(() => { if (available) dataService.getTrips().then(setTrips).catch(() => setTrips([])); }, [available]);
    // The page's "Plan a hike" button bumps this counter; a remount (the page leaving its empty state) does not reopen.
    const seen = useRef(openPlanner);
    useEffect(() => { if (openPlanner !== seen.current) { seen.current = openPlanner; setEditing({ route: null }); } }, [openPlanner]);

    const activities = useMemo(() => tracks ? [...tracks.values()] : [], [tracks]);
    const tripName = (id?: string | null) => trips.find(t => t.id === id)?.name;
    const sorted = useMemo(() => (routes || []).slice().sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || '')), [routes]);

    if (!available) return null;
    return (
        <section aria-labelledby="hbr-planned" className={CARD} data-testid="planned-hikes">
            <h2 id="hbr-planned" className="text-base font-medium text-rp-ink">Planned hikes {routes?.length ? <span className="rp-tabular text-sm font-normal text-rp-muted">{routes.length}</span> : null}</h2>
            <p className="text-xs text-rp-muted">Routes you drew or imported. A planned hike is not an activity: it never counts in your totals.</p>
            {error ? (
                <p role="alert" className="mt-3 text-sm text-rp-rust">Couldn't load planned hikes: {error}</p>
            ) : routes === null ? (
                <p role="status" className="mt-3 text-sm text-rp-muted">Loading planned hikes</p>
            ) : sorted.length === 0 ? (
                <p className="mt-3 text-sm text-rp-muted">No planned hikes yet. Use Plan a hike to draw a route or import a GPX file.</p>
            ) : (
                <ul className="mt-3 flex flex-col divide-y divide-rp-line">
                    {sorted.map(r => {
                        const m = routeMetrics(r.points);
                        const trip = tripName(r.tripId);
                        return (
                            <li key={r.id}>
                                <button type="button" onClick={() => setEditing({ route: r })} className="flex min-h-11 w-full flex-wrap items-baseline justify-between gap-x-4 gap-y-1 rounded-xl px-2 py-2 text-left outline-none hover:bg-rp-inset focus-visible:ring-2 focus-visible:ring-rp-muted">
                                    <span className="min-w-0 font-medium text-rp-ink">{r.name}</span>
                                    <span className="rp-tabular text-sm text-rp-muted">
                                        {m.distanceKm.toLocaleString('en-US', { maximumFractionDigits: 1 })} km
                                        {m.ascentM !== null ? ` · ${m.ascentM.toLocaleString('en-US')} m up` : ''}
                                        {` · about ${hm(m.durationMin)}`}
                                    </span>
                                    <span className={cn('w-full text-xs', trip || r.activityId ? 'text-rp-ink' : 'text-rp-muted')}>
                                        {trip ? `Trip: ${trip}${r.date ? `, ${formatDate(r.date, 'short')}` : ''}` : 'Not on a trip'}
                                        {r.activityId ? ' · Done, linked to a recorded hike' : ''}
                                    </span>
                                </button>
                            </li>
                        );
                    })}
                </ul>
            )}
            {editing ? (
                <Suspense fallback={null}>
                    <PlanHikeSheet
                        open
                        route={editing.route}
                        trips={trips}
                        activities={activities}
                        onClose={() => setEditing(null)}
                        onSaved={saved => { setRoutes(list => [saved, ...(list || []).filter(x => x.id !== saved.id)]); }}
                        onDeleted={id => setRoutes(list => (list || []).filter(x => x.id !== id))}
                    />
                </Suspense>
            ) : null}
        </section>
    );
};

export default PlannedHikes;
