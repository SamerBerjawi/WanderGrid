import React, { useEffect, useMemo, useState } from 'react';
import { openPage } from '../../../utils/appNavigation';
import { PATHS } from '../../../utils/routes';
import type { SportActivity, Trip } from '../../../types';
import { dataService } from '../../../services/dataService';
import { plannedRoutes, plannedRoutesAvailable, type PlannedRouteRecord } from '../../../services/plannedRoutes';
import { placesAlong, plannedRoutesFollowed, tripLink, tripsForWorkout, workoutGpx, workoutLine } from '../../../utils/activityTrip';
import { formatDate } from '../../../utils/formatters';
import { errorMessage, toast } from '../../../services/toast';
import { DownloadSimple, Path, Suitcase, X } from '../../ui/hugeicons';
import { AttachmentList } from '../AttachmentList';
import { attachmentsAvailable } from '../../../services/attachments';
import { cn } from '../../../utils/cn';

/**
 * WG-21 (D-32): the workout's trip and route, on the activity card. Trips whose dates hold the workout are offered;
 * the member links one and picks which of that day's places the route passed, if any (that records nothing as a
 * visit). A planned route the workout covered is offered as "followed" (the WG-12 link). "Download GPX" gives
 * WanderGrid's own copy of the route; the original file is kept when the member adds it (WG-30, C-06).
 */

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full border px-4 text-sm font-medium outline-none transition-colors focus-visible:ring-2 focus-visible:ring-current disabled:opacity-50';

const me = (): string | undefined => {
    try { return JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.id; } catch { return undefined; }
};

const download = (name: string, text: string) => {
    const url = URL.createObjectURL(new Blob([text], { type: 'application/gpx+xml' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
};
const fileName = (a: SportActivity) => `${(a.name || a.sport).replace(/[^\p{L}\p{N} _-]+/gu, '').trim().replace(/\s+/g, '-').slice(0, 60) || 'activity'}-${a.startTime.slice(0, 10)}.gpx`;

export const ActivityTrip: React.FC<{
    activity: SportActivity;
    mine: boolean;
    skin: { panel: string; muted: string; ring: string };
    onChanged: (a: SportActivity) => void;
}> = ({ activity, mine, skin, onChanged }) => {
    const [trips, setTrips] = useState<Trip[] | null>(null);
    const [routes, setRoutes] = useState<PlannedRouteRecord[]>([]);
    const [choosing, setChoosing] = useState<string | null>(null);
    const [picked, setPicked] = useState<Set<string>>(new Set());
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        if (!mine) return;
        let live = true;
        dataService.getTrips().then(t => { if (live) setTrips(t || []); }).catch(() => { if (live) setTrips([]); });
        if (plannedRoutesAvailable()) plannedRoutes.list().then(r => { if (live) setRoutes(r); }).catch(() => undefined);
        return () => { live = false; };
    }, [mine, activity.id]);

    const line = useMemo(() => workoutLine(activity), [activity]);
    const gpx = useMemo(() => workoutGpx(activity), [activity]);
    const linked = activity.trip ? trips?.find(t => t.id === activity.trip!.tripId) ?? null : null;
    const offers = useMemo(() => (trips && !activity.trip ? tripsForWorkout(activity, trips, me()) : []), [trips, activity]);
    const followed = useMemo(() => routes.filter(r => r.activityId === activity.id), [routes, activity.id]);
    const routeOffers = useMemo(() => (followed.length ? [] : plannedRoutesFollowed(activity, line, routes)), [followed, activity, line, routes]);
    const choice = offers.find(o => o.trip.id === choosing) || null;
    const along = useMemo(() => (choice ? placesAlong(line, choice.trip, choice.day) : []), [choice, line]);
    const linkedPlaces = useMemo(() => {
        if (!linked || !activity.trip?.placeIds?.length) return [];
        const names = new Map(placesAlong(line, linked, activity.trip.day, Infinity).map(p => [p.placeId, p.name]));
        return activity.trip.placeIds.map(id => names.get(id)).filter(Boolean) as string[];
    }, [linked, activity.trip, line]);

    const save = async (next: SportActivity, message: string) => {
        setBusy(true);
        try { onChanged(await dataService.updateActivity(next)); toast.success(message); }
        catch (e) { toast.error(errorMessage(e, "That didn't save. Try again.")); }
        finally { setBusy(false); }
    };
    const linkRoute = async (r: PlannedRouteRecord, on: boolean) => {
        setBusy(true);
        try {
            const saved = await plannedRoutes.save({ ...r, activityId: on ? activity.id : null });
            setRoutes(list => list.map(x => (x.id === saved.id ? saved : x)));
            toast.success(on ? `Linked to the planned route ${r.name}.` : `Unlinked from ${r.name}.`);
        } catch (e) { toast.error(errorMessage(e, "That didn't save. Try again.")); }
        finally { setBusy(false); }
    };

    const hasTripPart = mine && (activity.trip || offers.length > 0);
    const hasRoutePart = mine && (followed.length > 0 || routeOffers.length > 0);

    return (
        <section className="flex flex-col gap-3" aria-labelledby="activity-trip-title" data-testid="activity-trip">
            <h3 id="activity-trip-title" className="flex items-center gap-2 text-sm font-semibold"><Suitcase size={16} aria-hidden /> Trip and route</h3>
            {hasTripPart ? (
                activity.trip ? (
                    <div className={cn('flex flex-col gap-2 rounded-rp-tile p-4 text-sm', skin.panel)}>
                        <p>
                            Part of {linked ? <a className="font-medium underline underline-offset-4" href={PATHS.trip(linked.id)} onClick={e => { e.preventDefault(); openPage(PATHS.trip(linked.id)); }}>{linked.name}</a> : <span className="font-medium">a trip that is no longer here</span>}, {formatDate(activity.trip.day, 'short')}.
                        </p>
                        {linkedPlaces.length ? <p className={skin.muted}>Passed: {linkedPlaces.join(', ')}</p> : null}
                        <button type="button" disabled={busy} onClick={() => { const { trip: _drop, ...rest } = activity; void save(rest as SportActivity, 'Unlinked from the trip.'); }} className={cn(PILL, 'self-start', skin.ring)}>
                            <X size={16} aria-hidden /> Unlink from the trip
                        </button>
                    </div>
                ) : (
                    <div className={cn('flex flex-col gap-3 rounded-rp-tile p-4 text-sm', skin.panel)}>
                        <p>{offers.length === 1 ? `This was during ${offers[0].trip.name}. Was it part of the trip?` : 'This was during more than one of your trips. Which one was it part of?'}</p>
                        <div className="flex flex-wrap gap-2" role="group" aria-label="Trips on that day">
                            {offers.map(o => (
                                <button key={o.trip.id} type="button" aria-pressed={choosing === o.trip.id} onClick={() => { setChoosing(choosing === o.trip.id ? null : o.trip.id); setPicked(new Set()); }}
                                    className={cn(PILL, choosing === o.trip.id ? 'border-transparent bg-rp-ink text-rp-on-ink' : skin.ring)}>
                                    {o.trip.name} · {formatDate(o.day, 'short')}
                                </button>
                            ))}
                        </div>
                        {choice ? (
                            <>
                                {along.length ? (
                                    <fieldset className="flex flex-col gap-1">
                                        <legend className={cn('mb-1 text-xs', skin.muted)}>The route passed near these places that day. Tick the ones you went to (optional; nothing is marked as visited).</legend>
                                        {along.map(p => (
                                            <label key={p.placeId} className="flex min-h-11 items-center gap-2">
                                                <input type="checkbox" className="size-4" checked={picked.has(p.placeId)} onChange={e => setPicked(s => { const n = new Set(s); if (e.target.checked) n.add(p.placeId); else n.delete(p.placeId); return n; })} />
                                                {p.name} <span className={cn('rp-tabular text-xs', skin.muted)}>{p.distanceM} m away</span>
                                            </label>
                                        ))}
                                    </fieldset>
                                ) : <p className={cn('text-xs', skin.muted)}>The route did not pass near any of that day's places.</p>}
                                <button type="button" disabled={busy} onClick={() => void save({ ...activity, trip: tripLink(choice.trip.id, choice.day, [...picked]) }, `Linked to ${choice.trip.name}.`)}
                                    className={cn(PILL, 'self-start border-transparent bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}>
                                    Link to {choice.trip.name}
                                </button>
                            </>
                        ) : null}
                    </div>
                )
            ) : null}
            {hasRoutePart ? (
                <div className={cn('flex flex-col gap-2 rounded-rp-tile p-4 text-sm', skin.panel)}>
                    {followed.map(r => (
                        <div key={r.id} className="flex flex-wrap items-center justify-between gap-2">
                            <p className="flex items-center gap-2"><Path size={16} aria-hidden /> Followed your planned route <span className="font-medium">{r.name}</span>.</p>
                            <button type="button" disabled={busy} onClick={() => void linkRoute(r, false)} className={cn(PILL, skin.ring)}>Unlink</button>
                        </div>
                    ))}
                    {routeOffers.slice(0, 3).map(({ route, share }) => (
                        <div key={route.id} className="flex flex-wrap items-center justify-between gap-2">
                            <p className="flex items-center gap-2"><Path size={16} aria-hidden /> Covers {Math.round(share * 100)}% of your planned route <span className="font-medium">{route.name}</span>.</p>
                            <button type="button" disabled={busy} onClick={() => void linkRoute(route, true)} className={cn(PILL, skin.ring)}>Mark as followed</button>
                        </div>
                    ))}
                </div>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
                {gpx ? (
                    <button type="button" onClick={() => download(fileName(activity), gpx)} className={cn(PILL, skin.ring)}>
                        <DownloadSimple size={16} aria-hidden /> Download GPX
                    </button>
                ) : null}
                <p className={cn('text-xs', skin.muted)}>
                    {gpx ? `WanderGrid's copy of the route${activity.streams ? ', with times, heights and heart rate where recorded' : ', without times'}. ` : ''}
                    {attachmentsAvailable() ? 'Add the original file below to keep it here.' : 'Original files are not kept here; your source (Strava, Apple Health or the device) still has them.'}
                </p>
            </div>
            {mine ? (
                <AttachmentList kind="activity" entityId={activity.id} title="Original files"
                    emptyText="No original kept. Add the FIT, GPX or TCX file this workout was recorded in." />
            ) : null}
        </section>
    );
};

export default ActivityTrip;
