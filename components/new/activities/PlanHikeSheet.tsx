import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { SportActivityMapItem, Trip } from '../../../types';
import { RpSection, RpSheet, RpToggle } from '../ui';
import { RP_FIELD } from '../fields';
import ParticleButton from '../../kokonutui/particle-button';
import { AreaChart } from '../../bklit/area-chart';
import { ArrowCounterClockwise, DownloadSimple, Info, Trash, UploadSimple, Warning } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';
import { errorMessage, toast } from '../../../services/toast';
import { withApiAuth } from '../../../services/mapStyle';
import { getEffectiveBasemap } from '../../../types/mapAppearance';
import { initMapLibre } from '../map/mapEngineInit';
import { styleFor, token, useIsDark } from './activityMapStyle';
import { decodePolyline } from '../../../utils/activityTrack';
import { parseGpxBytes, stripActivityExtension } from '../../../utils/activityFiles';
import { resolveRoutes } from '../../../services/discovery';
import { plannedRoutes, type PlannedRouteRecord } from '../../../services/plannedRoutes';
import { plannedRouteGpx, routeMetrics, routeProfile, thinPoints, trackMatch, type RoutePoint } from '../../../backend_files/outdoor/plannedRouteCore.mjs';
import { formatDate } from '../../../utils/formatters';

interface Props {
    open: boolean;
    route: PlannedRouteRecord | null;
    trips: Trip[];
    activities: SportActivityMapItem[];
    onClose: () => void;
    onSaved: (r: PlannedRouteRecord) => void;
    onDeleted: (id: string) => void;
}

const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const SELECT = cn(RP_FIELD, 'min-h-11');
const ELEVATION_LOOKUP_MAX = 1000;
const LEVEL_WORD = { easy: 'Easy', moderate: 'Moderate', hard: 'Hard' } as const;
const hm = (min: number) => `${Math.floor(min / 60)} h ${String(Math.round(min % 60)).padStart(2, '0')}`;
const newId = () => `route-${crypto.randomUUID()}`;

/** A clicked point and the line from the previous one (straight, or routed along paths). */
interface Leg { anchor: [number, number]; line: Array<[number, number]>; routed: boolean; attribution?: string | null }

/* ------------------------------------------------------------ the drawing map ------------------------------------------------------------ */

const DrawMap: React.FC<{ line: RoutePoint[]; anchors: Array<[number, number]>; drawing: boolean; onAdd: (lat: number, lon: number) => void }> = ({ line, anchors, drawing, onAdd }) => {
    const ref = useRef<HTMLDivElement>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const isDark = useIsDark();
    const [ready, setReady] = useState(0);
    const cb = useRef({ onAdd, drawing });
    cb.current = { onAdd, drawing };
    useEffect(() => {
        if (!ref.current) return;
        initMapLibre();
        const canvas = token(ref.current, '--rp-canvas', [235, 232, 225]);
        const map = new maplibregl.Map({ container: ref.current, center: [7, 46], zoom: 3, attributionControl: false, transformRequest: withApiAuth as any, dragRotate: false, pitchWithRotate: false, style: styleFor(getEffectiveBasemap('default', isDark), false, canvas) as any });
        map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
        map.on('style.load', () => setReady(v => v + 1));
        map.on('click', (ev: any) => { if (cb.current.drawing) cb.current.onAdd(ev.lngLat.lat, ev.lngLat.lng); });
        mapRef.current = map;
        const ro = new ResizeObserver(() => map.resize());
        ro.observe(ref.current);
        return () => { ro.disconnect(); map.remove(); mapRef.current = null; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);
    useEffect(() => { if (mapRef.current) mapRef.current.getCanvas().style.cursor = drawing ? 'crosshair' : ''; }, [drawing]);
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !ready) return;
        const el = ref.current!;
        const rgb = (c: number[]) => `rgb(${c.join(',')})`;
        const lineData: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: line.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: line.map(p => [p[1], p[0]]) } }] : [] };
        const pts: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: anchors.map(a => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [a[1], a[0]] } })) };
        const src = (id: string) => map.getSource(id) as maplibregl.GeoJSONSource | undefined;
        if (src('hike-line') && src('hike-points')) { src('hike-line')!.setData(lineData); src('hike-points')!.setData(pts); }
        else {
            map.addSource('hike-line', { type: 'geojson', data: lineData });
            map.addSource('hike-points', { type: 'geojson', data: pts });
            map.addLayer({ id: 'hike-line', type: 'line', source: 'hike-line', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': rgb(token(el, '--rp-green', [44, 93, 79])), 'line-width': 4 } });
            map.addLayer({ id: 'hike-points', type: 'circle', source: 'hike-points', paint: { 'circle-radius': 5, 'circle-color': rgb(token(el, '--rp-surface', [246, 244, 239])), 'circle-stroke-color': rgb(token(el, '--rp-green', [44, 93, 79])), 'circle-stroke-width': 2 } });
        }
    }, [ready, line, anchors]);
    // Frame an imported or opened route once.
    const framed = useRef('');
    useEffect(() => {
        const map = mapRef.current;
        if (!map || line.length < 2) return;
        const key = `${line[0].join(',')}|${line.length > 50 ? line.length : ''}`;
        if (framed.current === key || anchors.length > 1) return;
        framed.current = key;
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const p of line) { w = Math.min(w, p[1]); e = Math.max(e, p[1]); s = Math.min(s, p[0]); n = Math.max(n, p[0]); }
        map.fitBounds([[w, s], [e, n]], { padding: 40, maxZoom: 15, duration: 0 });
    }, [line, anchors.length, ready]);
    return (
        <div className="relative h-72 overflow-hidden rounded-rp-tile bg-rp-inset sm:h-80">
            <div ref={ref} className="h-full w-full" role="img" aria-label="Map of the planned hike" />
            {drawing ? <p className="pointer-events-none absolute inset-x-3 top-3 rounded-rp-tile bg-rp-surface/95 px-3 py-2 text-sm text-rp-ink rp-shadow-float">Click the map to add points along the way.</p> : null}
        </div>
    );
};

/* ------------------------------------------------------------ the sheet ------------------------------------------------------------ */

/**
 * Plan a hike (WG-12, D-27; UI decision 371): draw a route (straight or along paths) or import a GPX file as a plan,
 * look up elevation on request, read the figures with where each comes from, link it to a trip day and later to the
 * recorded workout. A planned route never becomes an activity.
 */
export const PlanHikeSheet: React.FC<Props> = ({ open, route, trips, activities, onClose, onSaved, onDeleted }) => {
    const [name, setName] = useState('');
    const [legs, setLegs] = useState<Leg[]>([]);
    const [imported, setImported] = useState<RoutePoint[] | null>(null);
    const [elev, setElev] = useState<RoutePoint[] | null>(null);
    const [elevSource, setElevSource] = useState<PlannedRouteRecord['elevationSource']>('none');
    const [follow, setFollow] = useState(true);
    const [drawing, setDrawing] = useState(true);
    const [tripId, setTripId] = useState('');
    const [date, setDate] = useState('');
    const [activityId, setActivityId] = useState('');
    const [notes, setNotes] = useState('');
    const [busy, setBusy] = useState('');
    const [attribution, setAttribution] = useState('');
    const fileRef = useRef<HTMLInputElement>(null);

    useEffect(() => {
        if (!open) return;
        setName(route?.name || ''); setNotes(route?.notes || '');
        setTripId(route?.tripId || ''); setDate(route?.date || ''); setActivityId(route?.activityId || '');
        setLegs([]); setImported(route ? route.points : null); setElev(null);
        setElevSource(route?.elevationSource || 'none'); setFollow(route?.followsPaths ?? true); setDrawing(!route); setAttribution('');
    }, [open, route]);

    const drawn: RoutePoint[] = useMemo(() => legs.flatMap((l, i) => (i ? l.line.slice(1) : l.line)).map(p => [p[0], p[1]] as RoutePoint), [legs]);
    const points: RoutePoint[] = elev || imported || drawn;
    const source: PlannedRouteRecord['source'] = route?.source === 'gpx' || (imported && !route) ? 'gpx' : 'drawn';
    const metrics = useMemo(() => (points.length > 1 ? routeMetrics(points) : null), [points]);
    const reverse = useMemo(() => (metrics && metrics.ascentM != null ? routeMetrics([...points].reverse()) : null), [points, metrics]);
    const profile = useMemo(() => {
        if (!metrics || metrics.ascentM == null) return null;
        const p = routeProfile(points);
        let last = p.ele.find(e => e != null) as number;
        return { d: p.d, ele: p.ele.map(e => { if (e != null) last = e; return last; }) };
    }, [points, metrics]);
    const routedLegs = legs.filter(l => l.routed).length;

    const addPoint = async (lat: number, lon: number) => {
        setElev(null); setElevSource(imported ? elevSource : 'none');
        if (imported && !route) return;
        const prev = legs[legs.length - 1]?.anchor;
        const straight: Leg = { anchor: [lat, lon], line: prev ? [prev, [lat, lon]] : [[lat, lon]], routed: false };
        setLegs(l => [...l, straight]);
        if (!prev || !follow) return;
        try {
            const res = await resolveRoutes([{ id: 'leg', mode: 'road', profile: 'foot', coords: [[prev[1], prev[0]], [lon, lat]] }]);
            const r = res.leg;
            if (r?.status === 'ok' && typeof r.geometry === 'string') {
                const line = decodePolyline(r.geometry, 6) as Array<[number, number]>;
                setLegs(l => l.map(x => (x === straight ? { ...x, line, routed: true, attribution: r.attribution } : x)));
                if (r.attribution) setAttribution(r.attribution);
            }
        } catch { /* stays straight */ }
    };

    const importGpx = async (file: File) => {
        try {
            const parsed = parseGpxBytes(new Uint8Array(await file.arrayBuffer()));
            if (parsed.points.length < 2) throw new Error('That file has no route or track to plan with.');
            const pts = thinPoints(parsed.points.map(p => [p.lat, p.lon, p.ele ?? null] as RoutePoint));
            const withEle = pts.filter(p => p[2] != null).length / pts.length;
            setImported(pts); setLegs([]); setElev(null); setDrawing(false);
            setElevSource(withEle >= 0.9 ? 'gpx' : 'none');
            if (!name.trim()) setName(parsed.name || stripActivityExtension(file.name));
            toast.info(`Imported ${pts.length} points as a plan. It is not added to your activities.`);
        } catch (e) { toast.error(errorMessage(e, "That file couldn't be read as GPX.")); }
    };

    const lookUpElevation = async () => {
        setBusy('elevation');
        try {
            const pts = thinPoints(points, ELEVATION_LOOKUP_MAX);
            const res = await plannedRoutes.elevation(pts.map(p => [p[0], p[1]]));
            const next = pts.map((p, i) => [p[0], p[1], res.elevations[i] ?? null] as RoutePoint);
            if (res.status !== 'ok' && res.elevations.every(e => e == null)) throw new Error(res.status === 'quota' ? 'The elevation lookup reached its daily limit. Try again tomorrow.' : 'The elevation service did not answer. Try again later.');
            setElev(next); setElevSource('open-meteo');
        } catch (e) { toast.error(errorMessage(e, 'Elevation could not be looked up.')); }
        finally { setBusy(''); }
    };

    const suggestions = useMemo(() => {
        if (points.length < 2) return [];
        return activities
            .filter(a => a.mapTrack && /hike|walk|trail|run/i.test(a.sport))
            .map(a => ({ a, match: trackMatch(points, decodePolyline(a.mapTrack!) as Array<[number, number]>) }))
            .filter(x => x.match >= 0.3)
            .sort((x, y) => y.match - x.match)
            .slice(0, 5);
    }, [activities, points]);
    const hikes = useMemo(() => activities.filter(a => /hike|walk/i.test(a.sport)).slice(0, 200), [activities]);
    const trip = trips.find(t => t.id === tripId);
    const tripDates = useMemo(() => {
        if (!trip?.startDate) return [];
        const out: string[] = [];
        const end = trip.endDate || trip.startDate;
        for (let d = trip.startDate; d <= end && out.length < 60; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) out.push(d);
        return out;
    }, [trip]);

    const save = async () => {
        if (!name.trim()) { toast.error('Give the hike a name.'); throw new Error('name'); }
        if (points.length < 2) { toast.error('Draw or import a route first.'); throw new Error('points'); }
        const rec: PlannedRouteRecord = {
            ...(route || {}),
            id: route?.id || newId(), name: name.trim(), sport: 'hike', source,
            points: thinPoints(points), elevationSource: elevSource || 'none', followsPaths: source === 'drawn' ? follow : undefined,
            tripId: tripId || null, date: tripId && date ? date : null, activityId: activityId || null, notes: notes.trim() || null,
            updatedAt: new Date().toISOString(), ...(route ? {} : { createdAt: new Date().toISOString() }),
        };
        try {
            const saved = route ? await plannedRoutes.save(rec) : await plannedRoutes.create(rec);
            onSaved(saved);
            onClose();
        } catch (e) { toast.error(errorMessage(e, "The hike wasn't saved.")); throw e; }
    };

    const download = () => {
        const blob = new Blob([plannedRouteGpx({ name: name.trim() || 'Planned hike', points })], { type: 'application/gpx+xml' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url; a.download = `${(name.trim() || 'planned-hike').toLowerCase().replace(/[^a-z0-9]+/g, '-')}.gpx`;
        document.body.appendChild(a); a.click(); a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    };

    const remove = async () => {
        if (!route) return;
        try { await plannedRoutes.remove(route.id); onDeleted(route.id); onClose(); }
        catch (e) { toast.error(errorMessage(e, "The hike wasn't deleted.")); }
    };

    const lineSource = source === 'gpx' ? 'from the GPX file' : routedLegs ? `drawn, ${routedLegs} of ${Math.max(0, legs.length - 1)} stretches along paths${attribution ? ` (${attribution})` : ''}` : route ? (route.followsPaths ? 'drawn along paths' : 'drawn on the map') : 'drawn on the map, straight between your points';
    const eleSource = elevSource === 'gpx' ? 'from the GPX file' : elevSource === 'open-meteo' ? 'Open-Meteo, Copernicus DEM (about 90 m cells)' : 'unknown';

    return (
        <RpSheet open={open} onClose={onClose} title={route ? 'Planned hike' : 'Plan a hike'} subtitle={route ? route.name : 'Draw it or import a GPX file'} width={480}
            footer={
                <>
                    {route ? <button type="button" onClick={() => void remove()} aria-label="Delete this plan" className={cn(PILL, 'bg-rp-inset text-rp-rust hover:bg-rp-line')}><Trash size={16} aria-hidden /></button> : null}
                    <button type="button" onClick={download} disabled={points.length < 2} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}><DownloadSimple size={16} aria-hidden /> GPX</button>
                    <ParticleButton onClick={save} pendingLabel="Saving" successLabel="Saved" errorLabel="Couldn't save">{route ? 'Save' : 'Save plan'}</ParticleButton>
                </>
            }>
            <div className="flex flex-col gap-4" data-testid="hike-sheet">
                <label className="flex flex-col gap-1 text-sm text-rp-ink">Name
                    <input className={cn(RP_FIELD, 'min-h-11')} value={name} onChange={e => setName(e.target.value)} placeholder="Ridge loop" maxLength={200} />
                </label>
                <DrawMap line={points} anchors={imported ? [] : legs.map(l => l.anchor)} drawing={drawing && !imported} onAdd={(lat, lon) => void addPoint(lat, lon)} />
                <div className="flex flex-wrap gap-2">
                    {!imported ? (
                        <>
                            <button type="button" onClick={() => setDrawing(d => !d)} aria-pressed={drawing} className={cn(PILL, drawing ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>{drawing ? 'Drawing' : 'Draw'}</button>
                            <button type="button" onClick={() => { setLegs(l => l.slice(0, -1)); setElev(null); }} disabled={!legs.length} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}><ArrowCounterClockwise size={16} aria-hidden /> Undo point</button>
                            <button type="button" onClick={() => legs[0] && void addPoint(legs[0].anchor[0], legs[0].anchor[1])} disabled={legs.length < 3} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Back to the start</button>
                        </>
                    ) : (
                        <button type="button" onClick={() => { setImported(null); setElev(null); setElevSource('none'); setDrawing(true); }} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Draw instead</button>
                    )}
                    <button type="button" onClick={() => { if (fileRef.current) { fileRef.current.value = ''; fileRef.current.click(); } }} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}><UploadSimple size={16} aria-hidden /> Import GPX</button>
                    <input ref={fileRef} type="file" className="sr-only" aria-label="GPX file" onChange={e => { const f = e.target.files?.[0]; if (f) void importGpx(f); }} />
                </div>
                {!imported ? <RpToggle label="Follow paths" hint="New stretches follow walking paths where the router knows one; otherwise they stay straight." checked={follow} onChange={setFollow} /> : null}

                {metrics ? (
                    <RpSection title="The hike">
                        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="hike-metrics">
                            {[
                                ['Distance', `${metrics.distanceKm.toFixed(1)} km`],
                                ['Climb', metrics.ascentM != null ? `${metrics.ascentM} m up · ${metrics.descentM} m down` : 'Unknown'],
                                ['Height', metrics.minEleM != null ? `${metrics.minEleM}–${metrics.maxEleM} m` : 'Unknown'],
                                ['Steepest 200 m', metrics.maxGradePct != null ? `${metrics.maxGradePct} %` : 'Unknown'],
                                ['Time (estimate)', `${hm(metrics.durationMin)}${metrics.ascentM == null ? ' on the flat' : ''}`],
                                ['Difficulty (estimate)', LEVEL_WORD[metrics.difficulty.level]],
                            ].map(([k, v]) => (
                                <div key={k} className="rounded-rp-inset bg-rp-inset px-3 py-2"><dt className="text-xs text-rp-muted">{k}</dt><dd className="rp-tabular text-sm font-medium text-rp-ink">{v}</dd></div>
                            ))}
                        </dl>
                        {profile ? (
                            <div className="rounded-rp-tile bg-rp-inset px-3 pt-1 pb-2">
                                <AreaChart x={profile.d} y={profile.ele} color="green" formatY={v => `${Math.round(v)} m`} formatX={v => `${v.toFixed(1)} km`} label="Elevation profile" className="h-32" />
                            </div>
                        ) : null}
                        {metrics.ascentM == null ? (
                            <button type="button" onClick={() => void lookUpElevation()} disabled={busy === 'elevation'} className={cn(PILL, 'self-start bg-rp-inset text-rp-ink hover:bg-rp-line')}>{busy === 'elevation' ? 'Looking up…' : 'Look up elevation'}</button>
                        ) : null}
                        {reverse && reverse.durationMin !== metrics.durationMin ? (
                            <p className="text-sm text-rp-muted">The other way round: {hm(reverse.durationMin)} ({reverse.ascentM} m up).{metrics.loop ? '' : ' Out and back doubles the distance.'}</p>
                        ) : null}
                        <ul className="flex flex-col gap-1 text-xs text-rp-muted">
                            <li>Line: {lineSource}. Distance is measured along it.</li>
                            <li>Elevation: {eleSource}.{metrics.ascentM != null ? ' Climbs under 5 m are not counted.' : ''}</li>
                            <li>Time: DIN 33466 (4 km/h, 300 m/h up, 500 m/h down), without breaks. Difficulty from distance, climb and steepness only{metrics.difficulty.reasons.length ? `: ${metrics.difficulty.reasons.join(', ')}` : ''}.</li>
                        </ul>
                        <p className="flex items-start gap-2 rounded-rp-inset bg-rp-mustard/25 px-3 py-2 text-sm text-rp-ink"><Warning size={16} className="mt-0.5 shrink-0 text-rp-ochre" aria-hidden />Map and elevation data can be wrong or out of date. Trail surface, conditions, closures and access are not known here: this is a plan, not a safety check.</p>
                    </RpSection>
                ) : (
                    <p className="flex items-start gap-2 text-sm text-rp-muted"><Info size={16} className="mt-0.5 shrink-0" aria-hidden />Click the map to start, or import a GPX file of a route.</p>
                )}

                <RpSection title="Plan it on a trip">
                    <div className="grid grid-cols-2 gap-3">
                        <label className="flex flex-col gap-1 text-sm text-rp-ink">Trip
                            <select className={SELECT} value={tripId} onChange={e => { setTripId(e.target.value); setDate(''); }}>
                                <option value="">No trip</option>
                                {trips.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                        </label>
                        <label className="flex flex-col gap-1 text-sm text-rp-ink">Day
                            <select className={SELECT} value={date} disabled={!tripId} onChange={e => setDate(e.target.value)}>
                                <option value="">Any day</option>
                                {tripDates.map(d => <option key={d} value={d}>{formatDate(d, 'short')}</option>)}
                            </select>
                        </label>
                    </div>
                </RpSection>

                <RpSection title="Recorded hike">
                    {suggestions.length ? (
                        <ul className="flex flex-col gap-1" aria-label="Recorded hikes that follow this route">
                            {suggestions.map(({ a, match }) => (
                                <li key={a.id}>
                                    <button type="button" aria-pressed={activityId === a.id} onClick={() => setActivityId(activityId === a.id ? '' : a.id)} className={cn('flex min-h-11 w-full items-center justify-between gap-2 rounded-rp-inset px-3 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-rp-muted', activityId === a.id ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>
                                        <span className="min-w-0 truncate">{a.name || a.sport} · {formatDate(a.startTime.slice(0, 10), 'short')}</span>
                                        <span className="rp-tabular shrink-0 text-xs opacity-80">{Math.round(match * 100)} % on the route</span>
                                    </button>
                                </li>
                            ))}
                        </ul>
                    ) : null}
                    <label className="flex flex-col gap-1 text-sm text-rp-ink">Link a recorded hike
                        <select className={SELECT} value={activityId} onChange={e => setActivityId(e.target.value)}>
                            <option value="">None</option>
                            {hikes.map(a => <option key={a.id} value={a.id}>{`${a.name || a.sport} · ${formatDate(a.startTime.slice(0, 10), 'short')}`}</option>)}
                        </select>
                    </label>
                    <p className="text-xs text-rp-muted">Linking points the plan at a workout you already have. It never adds or changes an activity.</p>
                </RpSection>

                <label className="flex flex-col gap-1 text-sm text-rp-ink">Notes
                    <textarea className={cn(RP_FIELD, 'min-h-20 py-2')} value={notes} onChange={e => setNotes(e.target.value)} maxLength={4000} />
                </label>
            </div>
        </RpSheet>
    );
};

export default PlanHikeSheet;
