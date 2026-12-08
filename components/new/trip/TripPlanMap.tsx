import React, { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { Activity, Trip } from '../../../types';
import { withApiAuth } from '../../../services/mapStyle';
import { getEffectiveBasemap } from '../../../types/mapAppearance';
import { initMapLibre } from '../map/mapEngineInit';
import { styleFor, token, useIsDark, type RGB } from '../activities/activityMapStyle';
import { usePlaces } from '../../../hooks/usePlaces';
import { dayPath, moveActivityTo, pinnedActivity, planMapDays, planMapItems, savedPlacesNear, type PlanMapDay, type PlanMapItem } from '../../../utils/tripPlanMap';
import { addResultToTrip } from '../../../utils/discovery';
import { formatDate } from '../../../utils/formatters';
import { errorMessage, toast } from '../../../services/toast';
import { RpChip, RpEmpty, useIsMobile } from '../ui';
import { Airplane, Bed, Compass, Lock, MapPin, Path, PencilSimple, Plus, Star, Walking } from '../../ui/hugeicons';
import type { EditStep } from './TripPanels';
import { cn } from '../../../utils/cn';
import { dawarichAvailable } from '../../../services/dawarich';
import type { RecordedOverlay } from './TripRecorded';
const TripRecorded = lazy(() => import('./TripRecorded'));

const DiscoverSheet = lazy(() => import('../places/DiscoverSheet').then(m => ({ default: m.DiscoverSheet })));
const CityWalkSheet = lazy(() => import('./CityWalkSheet'));

/**
 * Map-first planning (WG-08, D-23; UI decision 367): the trip's own stays, legs and activities on a map, one day at a
 * time, beside the day's list. Selecting a row flies the map to it; clicking a pin selects its row. Pin a place on
 * the map, put a saved place on the day, or discover around the selected item; every change is an ordinary trip
 * activity, so Itinerary, Canvas, Route and Bookings show the same thing. Booked items never move here.
 * Desktop: list and map side by side. Phones: the map, then the list in a sheet-like panel under it.
 */

interface Props {
    trip: Trip;
    /** Saves the trip's activities (with an undo of `before`). */
    onSaveActivities: (next: Activity[], message: string, before: Activity[]) => Promise<void>;
    onEdit: (step: EditStep) => void;
    onOpenRoute: () => void;
}

const PILL = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';
const KIND_ICON = { activity: Star, stay: Bed, transport: Airplane } as const;
const EDIT_STEP: Record<PlanMapItem['kind'], EditStep> = { transport: 1, stay: 2, activity: 3 };
const metres = (m: number) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);
const collection = (features: GeoJSON.Feature[]): GeoJSON.FeatureCollection => ({ type: 'FeatureCollection', features });

/* ------------------------------------------------------------ the map ------------------------------------------------------------ */

interface MapProps {
    items: PlanMapItem[];
    path: Array<[number, number]>;
    selected: string | null;
    onSelect: (id: string) => void;
    pinning: boolean;
    onPin: (lat: number, lon: number) => void;
    centerRef: React.MutableRefObject<(() => { lat: number; lon: number } | null) | null>;
    label: string;
    /** A city walk being planned (WG-11): its line and numbered stops, drawn over the day. */
    walk?: { line: Array<[number, number]>; stops: Array<{ lat: number; lon: number }> } | null;
    /** WG-20: the route recorded by the member's own Dawarich, and its suggested stops. */
    recorded?: RecordedOverlay | null;
}

const PlanMap: React.FC<MapProps> = ({ items, path, selected, onSelect, pinning, onPin, centerRef, label, walk, recorded }) => {
    const containerRef = useRef<HTMLDivElement>(null);
    const mapRef = useRef<maplibregl.Map | null>(null);
    const isDark = useIsDark();
    const [failed, setFailed] = useState(false);
    const [styleVersion, setStyleVersion] = useState(0);
    const cb = useRef({ onSelect, onPin, pinning });
    cb.current = { onSelect, onPin, pinning };
    const effective = getEffectiveBasemap('default', isDark);
    const located = useMemo(() => items.filter(i => i.lat !== null && i.lon !== null), [items]);
    const frameKey = located.map(i => `${i.id}@${i.lat},${i.lon}`).join('|');

    const palette = useMemo(() => {
        const el = containerRef.current || document.documentElement;
        return {
            ink: token(el, '--rp-ink', [24, 26, 26]), green: token(el, '--rp-green', [44, 93, 79]), mustard: token(el, '--rp-mustard', [226, 180, 60]),
            sea: token(el, '--rp-sea', [40, 96, 140]), muted: token(el, '--rp-muted', [120, 120, 120]), surface: token(el, '--rp-surface', [246, 244, 239]),
            canvas: token(el, '--rp-canvas', [235, 232, 225]), rust: token(el, '--rp-rust', [176, 82, 52]),
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isDark, styleVersion]);

    const failedRef = useRef(failed);
    failedRef.current = failed;
    useEffect(() => {
        const container = containerRef.current;
        if (!container) return;
        initMapLibre();
        const coarse = window.matchMedia?.('(pointer: coarse)').matches ?? false;
        const map = new maplibregl.Map({
            container, center: [0, 20], zoom: 1, attributionControl: false, transformRequest: withApiAuth as any,
            dragRotate: false, pitchWithRotate: false, cooperativeGestures: coarse,
        });
        map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-right');
        map.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
        map.touchZoomRotate.disableRotation();
        mapRef.current = map;
        centerRef.current = () => { const c = map.getCenter(); return { lat: c.lat, lon: c.lng }; };
        let errors: number[] = [];
        map.on('error', (ev: any) => {
            if (failedRef.current) return;
            const styleFailed = !ev?.sourceId && !(map as any).style?._loaded;
            const now = Date.now();
            errors = [...errors.filter(t => now - t < 15000), now];
            if (styleFailed || errors.length >= 3) { errors = []; setFailed(true); }
        });
        map.on('style.load', () => setStyleVersion(v => v + 1));
        map.on('click', (ev: any) => {
            if (cb.current.pinning) { cb.current.onPin(ev.lngLat.lat, ev.lngLat.lng); return; }
            const hit = map.getLayer('plan-pins') ? map.queryRenderedFeatures(ev.point, { layers: ['plan-pins'] })[0] : null;
            const id = hit?.properties?.id;
            if (id) cb.current.onSelect(String(id));
        });
        map.on('mousemove', (ev: any) => {
            if (cb.current.pinning) { map.getCanvas().style.cursor = 'crosshair'; return; }
            const over = map.getLayer('plan-pins') && map.queryRenderedFeatures(ev.point, { layers: ['plan-pins'] }).length > 0;
            map.getCanvas().style.cursor = over ? 'pointer' : '';
        });
        const ro = new ResizeObserver(() => map.resize());
        ro.observe(container);
        return () => { ro.disconnect(); centerRef.current = null; mapRef.current = null; map.remove(); };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        mapRef.current?.setStyle(styleFor(effective, failed, palette.canvas) as any, { diff: false } as any);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [effective, failed]);

    // Frame the day whenever its set of places changes.
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !located.length) return;
        const pts: Array<[number, number]> = [...located.map(i => [i.lon!, i.lat!] as [number, number]), ...path];
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const [x, y] of pts) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
        map.fitBounds([[w - 0.01, s - 0.01], [e + 0.01, n + 0.01]], { padding: 48, maxZoom: 15, duration: 0 });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [frameKey]);

    const data = useMemo(() => ({
        path: collection(path.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: path } }] : []),
        legs: collection(located.filter(i => i.kind === 'transport' && i.to).map(i => ({ type: 'Feature', properties: { id: i.id }, geometry: { type: 'LineString', coordinates: [[i.lon!, i.lat!], [i.to!.lon, i.to!.lat]] } }))),
        pins: collection(located.map(i => ({
            type: 'Feature', properties: { id: i.id, kind: i.kind, n: i.order ? String(i.order) : '', proposed: i.proposed ? 1 : 0, selected: i.id === selected ? 1 : 0 },
            geometry: { type: 'Point', coordinates: [i.lon!, i.lat!] },
        }))),
        walkLine: collection(walk && walk.line.length > 1 ? [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: walk.line } }] : []),
        walkStops: collection((walk?.stops || []).map((p, i) => ({ type: 'Feature', properties: { n: String(i + 1) }, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }))),
        recLine: collection(recorded && recorded.lines.length ? [{ type: 'Feature', properties: {}, geometry: { type: 'MultiLineString', coordinates: recorded.lines } }] : []),
        recStops: collection((recorded?.stops || []).map(p => ({ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [p.lon, p.lat] } }))),
    }), [located, path, selected, walk, recorded]);

    // Frame a walk when one is drawn.
    const walkKey = walk ? walk.line.map(p => p.join(',')).join(';') : '';
    useEffect(() => {
        const map = mapRef.current;
        if (!map || !walk || walk.line.length < 2) return;
        let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
        for (const [x, y] of walk.line) { w = Math.min(w, x); e = Math.max(e, x); s = Math.min(s, y); n = Math.max(n, y); }
        map.fitBounds([[w, s], [e, n]], { padding: 64, maxZoom: 16, duration: 300 });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [walkKey]);

    useEffect(() => {
        const map = mapRef.current;
        if (!map || !styleVersion || !(map as any).style?._loaded) return;
        const rgb = (c: RGB) => `rgb(${c.join(',')})`;
        const src = (id: string) => map.getSource(id) as maplibregl.GeoJSONSource | undefined;
        if (src('plan-path') && src('plan-legs') && src('plan-pins') && src('plan-walk') && src('plan-walk-stops') && src('plan-recorded') && src('plan-recorded-stops')) {
            src('plan-path')!.setData(data.path); src('plan-legs')!.setData(data.legs); src('plan-pins')!.setData(data.pins);
            src('plan-walk')!.setData(data.walkLine); src('plan-walk-stops')!.setData(data.walkStops);
            src('plan-recorded')!.setData(data.recLine); src('plan-recorded-stops')!.setData(data.recStops);
            return;
        }
        map.addSource('plan-recorded', { type: 'geojson', data: data.recLine });
        map.addSource('plan-recorded-stops', { type: 'geojson', data: data.recStops });
        map.addLayer({ id: 'plan-recorded', type: 'line', source: 'plan-recorded', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': rgb(palette.rust), 'line-width': 3, 'line-opacity': 0.8 } });
        map.addLayer({ id: 'plan-recorded-stops', type: 'circle', source: 'plan-recorded-stops', paint: { 'circle-radius': 6, 'circle-color': rgb(palette.rust), 'circle-stroke-color': rgb(palette.surface), 'circle-stroke-width': 2 } });
        map.addSource('plan-walk', { type: 'geojson', data: data.walkLine });
        map.addSource('plan-walk-stops', { type: 'geojson', data: data.walkStops });
        map.addLayer({ id: 'plan-walk', type: 'line', source: 'plan-walk', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': rgb(palette.green), 'line-width': 4, 'line-opacity': 0.85 } });
        map.addLayer({ id: 'plan-walk-stops', type: 'circle', source: 'plan-walk-stops', paint: { 'circle-radius': 9, 'circle-color': rgb(palette.green), 'circle-stroke-color': rgb(palette.surface), 'circle-stroke-width': 2 } });
        if ((map.getStyle() as any)?.glyphs) {
            map.addLayer({ id: 'plan-walk-numbers', type: 'symbol', source: 'plan-walk-stops', layout: { 'text-field': ['get', 'n'], 'text-size': 11, 'text-font': ['Noto Sans Regular'], 'text-allow-overlap': true }, paint: { 'text-color': rgb(palette.surface) } });
        }
        map.addSource('plan-path', { type: 'geojson', data: data.path });
        map.addSource('plan-legs', { type: 'geojson', data: data.legs });
        map.addSource('plan-pins', { type: 'geojson', data: data.pins });
        map.addLayer({ id: 'plan-path', type: 'line', source: 'plan-path', paint: { 'line-color': rgb(palette.muted), 'line-width': 1.5, 'line-dasharray': [2, 2] } });
        map.addLayer({ id: 'plan-legs', type: 'line', source: 'plan-legs', paint: { 'line-color': rgb(palette.sea), 'line-width': 2.5 } });
        map.addLayer({ id: 'plan-pins', type: 'circle', source: 'plan-pins', paint: {
            'circle-radius': ['case', ['==', ['get', 'selected'], 1], 13, 10],
            'circle-color': ['match', ['get', 'kind'], 'stay', rgb(palette.green), 'transport', rgb(palette.sea), rgb(palette.mustard)],
            'circle-stroke-color': ['case', ['==', ['get', 'selected'], 1], rgb(palette.ink), rgb(palette.surface)],
            'circle-stroke-width': ['case', ['==', ['get', 'selected'], 1], 3, 2],
            'circle-opacity': ['case', ['==', ['get', 'proposed'], 1], 0.75, 1],
        } });
        if ((map.getStyle() as any)?.glyphs) {
            map.addLayer({ id: 'plan-numbers', type: 'symbol', source: 'plan-pins', layout: {
                'text-field': ['get', 'n'], 'text-size': 11, 'text-font': ['Noto Sans Regular'], 'text-allow-overlap': true,
            }, paint: { 'text-color': ['match', ['get', 'kind'], 'activity', rgb(palette.ink), rgb(palette.surface)] } });
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [styleVersion, data]);

    // Fly to the selected item.
    useEffect(() => {
        const map = mapRef.current;
        const it = located.find(i => i.id === selected);
        if (map && it) map.easeTo({ center: [it.lon!, it.lat!], zoom: Math.max(map.getZoom(), 13), duration: 400 });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selected]);

    return (
        <div className="relative h-full w-full overflow-hidden rounded-rp-tile bg-rp-inset">
            <div ref={containerRef} className="h-full w-full" role="img" aria-label={label} />
            {pinning ? (
                <p className="pointer-events-none absolute inset-x-3 top-3 rounded-rp-tile bg-rp-surface/95 px-4 py-2 text-sm text-rp-ink rp-shadow-float">Click the map where the place is.</p>
            ) : null}
            {!located.length ? (
                <p className="pointer-events-none absolute inset-x-3 bottom-3 rounded-rp-tile bg-rp-surface/95 px-4 py-3 text-sm text-rp-muted rp-shadow-float">Nothing on this day has a place yet. Pin one on the map, or add a saved place.</p>
            ) : null}
        </div>
    );
};

/* ------------------------------------------------------------ the panel ------------------------------------------------------------ */

const DaySelect: React.FC<{ id: string; label: string; days: { id: string; label: string; date?: string }[]; value: string; onChange: (v: string) => void; disabled?: boolean }> = ({ id, label, days, value, onChange, disabled }) => (
    <>
        <label className="sr-only" htmlFor={id}>{label}</label>
        <select id={id} value={value} disabled={disabled} onChange={e => onChange(e.target.value)}
            className="min-h-11 rounded-full bg-rp-surface px-3 text-sm text-rp-ink outline-none focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-60">
            {days.map(d => <option key={d.id} value={d.date || ''}>{d.date ? `${d.label} · ${formatDate(d.date, 'short')}` : d.label}</option>)}
        </select>
    </>
);

export const TripPlanMap: React.FC<Props> = ({ trip, onSaveActivities, onEdit, onOpenRoute }) => {
    const isMobile = useIsMobile();
    const days = useMemo(() => planMapDays(trip), [trip]);
    const [day, setDay] = useState<PlanMapDay>(() => days.find(d => d.date)?.id || 'all');
    useEffect(() => { if (!days.some(d => d.id === day)) setDay(days.find(d => d.date)?.id || 'all'); }, [days, day]);
    const items = useMemo(() => planMapItems(trip, day), [trip, day]);
    const path = useMemo(() => (day === 'all' || day === 'ideas' ? [] : dayPath(items)), [items, day]);
    const [selected, setSelected] = useState<string | null>(null);
    const [pinning, setPinning] = useState(false);
    const [pin, setPin] = useState<{ lat: number; lon: number } | null>(null);
    const [pinName, setPinName] = useState('');
    const [savedOpen, setSavedOpen] = useState(false);
    const [discover, setDiscover] = useState<{ lat: number; lon: number; label: string; placeId?: string } | null>(null);
    // WG-11: a city walk from the selected item, the day's stay or the map's middle, drawn on the map while planned.
    const [walkFrom, setWalkFrom] = useState<{ lat: number; lon: number; label: string } | null>(null);
    const [walkPreview, setWalkPreview] = useState<{ line: Array<[number, number]>; stops: Array<{ lat: number; lon: number }> } | null>(null);
    const [recorded, setRecorded] = useState<RecordedOverlay | null>(null);
    const centerRef = useRef<(() => { lat: number; lon: number } | null) | null>(null);
    const listRef = useRef<HTMLUListElement>(null);
    const places = usePlaces(true, { withTrips: true });
    const dayDate = day !== 'all' && day !== 'ideas' ? day : '';
    const tripDays = days.filter(d => d.date);
    const dayChoices = [...tripDays, { id: 'ideas', label: 'No day yet', date: '' }];

    const select = (id: string) => {
        setSelected(id);
        const row = listRef.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(id)}"]`);
        row?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    };

    const save = async (next: Activity[], message: string) => {
        try { await onSaveActivities(next, message, trip.activities || []); } catch (e) { toast.error(errorMessage(e, "That didn't save. Try again.")); }
    };

    const move = (id: string, date: string) => {
        const next = moveActivityTo(trip, id, date);
        const a = (trip.activities || []).find(x => x.id === id);
        if (next && a) void save(next, date ? `Moved ${a.title} to ${formatDate(date, 'short')}` : `${a.title} has no day now`);
    };

    const addPin = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!pin || !pinName.trim()) return;
        const act = pinnedActivity({ name: pinName, lat: pin.lat, lon: pin.lon, date: dayDate });
        await save([...(trip.activities || []), act], `Added ${act.title}${dayDate ? ` to ${formatDate(dayDate, 'short')}` : ''}`);
        setPin(null); setPinName(''); setSelected(act.id);
    };

    const near = useMemo(() => savedPlacesNear(places.places.filter(p => places.savedByPlace.has(p.id)), trip), [places.places, places.savedByPlace, trip]);
    const addSaved = async (p: { id: string; name: string; lat: number; lon: number }) => {
        const { trip: next, duplicate } = addResultToTrip(trip, { name: p.name, lat: p.lat, lon: p.lon, facts: {} }, p.id, dayDate);
        if (duplicate) { toast.info(`${p.name} is already on this trip`); return; }
        await save(next.activities || [], `Added ${p.name}${dayDate ? ` to ${formatDate(dayDate, 'short')}` : ''}`);
    };

    const sel = items.find(i => i.id === selected) || null;
    const discoverFrom = () => {
        if (sel && sel.lat !== null && sel.lon !== null) { setDiscover({ lat: sel.lat, lon: sel.lon, label: sel.title, placeId: sel.placeId }); return; }
        const c = centerRef.current?.();
        if (c) setDiscover({ ...c, label: 'the middle of the map' });
    };

    const located = items.filter(i => i.lat !== null && i.lon !== null);
    const walkEnds = located.map(i => ({ lat: i.lat!, lon: i.lon!, label: i.title }));
    const planWalk = () => {
        const from = (sel && sel.lat !== null ? sel : null) || located.find(i => i.kind === 'stay');
        if (from) { setWalkFrom({ lat: from.lat!, lon: from.lon!, label: from.title }); return; }
        const c = centerRef.current?.();
        if (c) setWalkFrom({ ...c, label: 'the middle of the map' });
    };

    const panel = (
        <div className="flex min-h-0 flex-col gap-3">
            <div role="group" aria-label="Day" className="-m-1 flex gap-2 overflow-x-auto p-1 [scrollbar-width:none] [&>*]:shrink-0 [&>*]:whitespace-nowrap">
                {days.map(d => <RpChip key={d.id} selected={day === d.id} onClick={() => { setDay(d.id); setSelected(null); }}>{d.label}</RpChip>)}
            </div>
            {dayDate ? <p className="text-sm text-rp-muted">{formatDate(dayDate, 'weekday-long')}</p> : null}
            <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => { setPinning(p => !p); setPin(null); }} aria-pressed={pinning} className={cn(PILL, pinning ? 'bg-rp-ink text-rp-on-ink' : 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>
                    <MapPin size={16} aria-hidden /> {pinning ? 'Cancel pinning' : 'Pin a place'}
                </button>
                <button type="button" onClick={() => setSavedOpen(o => !o)} aria-expanded={savedOpen} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>
                    <Plus size={16} aria-hidden /> Saved places
                </button>
                <button type="button" onClick={discoverFrom} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>
                    <Compass size={16} aria-hidden /> {sel && sel.lat !== null ? `Near ${sel.title}` : 'Discover here'}
                </button>
                <button type="button" onClick={planWalk} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>
                    <Walking size={16} aria-hidden /> Plan a walk
                </button>
            </div>
            {pinning && !pin ? (
                <div className="flex flex-col items-start gap-2 rounded-rp-inset bg-rp-inset/60 px-3 py-3 text-sm text-rp-muted">
                    Click the map where the place is, or use the middle of the map.
                    <button type="button" onClick={() => { const c = centerRef.current?.(); if (c) { setPin(c); setPinning(false); } }} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>Use the middle of the map</button>
                </div>
            ) : null}
            {pin ? (
                <form onSubmit={e => void addPin(e)} aria-label="New place on the map" className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 px-3 py-3">
                    <p className="text-xs text-rp-muted">Pinned at {pin.lat.toFixed(4)}, {pin.lon.toFixed(4)}{dayDate ? `, for ${formatDate(dayDate, 'short')}` : ', with no day yet'}. It is added as an idea.</p>
                    <label className="sr-only" htmlFor="plan-pin-name">Name</label>
                    <input id="plan-pin-name" autoFocus value={pinName} onChange={e => setPinName(e.target.value)} placeholder="What is here?" autoComplete="off"
                        className="min-h-11 rounded-full bg-rp-surface px-4 text-sm text-rp-ink outline-none placeholder:text-rp-muted focus-visible:ring-2 focus-visible:ring-rp-muted" />
                    <div className="flex gap-2">
                        <button type="submit" disabled={!pinName.trim()} className={cn(PILL, 'bg-rp-ink text-rp-on-ink')}>Add to the trip</button>
                        <button type="button" onClick={() => { setPin(null); setPinName(''); }} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}>Cancel</button>
                    </div>
                </form>
            ) : null}
            {savedOpen ? (
                <div className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset/60 px-3 py-3">
                    <p className="text-xs text-rp-muted">Your saved places within 50 km of this trip{dayDate ? `, added to ${formatDate(dayDate, 'short')}` : ', added with no day yet'}.</p>
                    {places.loading && !places.loaded ? <p className="text-sm text-rp-muted">Loading…</p>
                        : !near.length ? <p className="text-sm text-rp-muted">No saved places near this trip yet.</p> : (
                            <ul className="flex flex-col gap-1" aria-label="Saved places near this trip">
                                {near.slice(0, 20).map(({ place, distanceM }) => (
                                    <li key={place.id} className="flex items-center gap-2">
                                        <span className="min-w-0 flex-1 truncate text-sm text-rp-ink">{place.name} <span className="text-rp-muted">· {metres(distanceM)} from the trip</span></span>
                                        <button type="button" onClick={() => void addSaved(place)} aria-label={`Add ${place.name}`} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}><Plus size={16} aria-hidden /> Add</button>
                                    </li>
                                ))}
                            </ul>
                        )}
                </div>
            ) : null}
            {items.length ? (
                <ul ref={listRef} className="flex flex-col gap-2" aria-label={day === 'all' ? 'The whole trip' : day === 'ideas' ? 'Ideas with no day' : 'This day'}>
                    {items.map((it, i) => {
                        const Icon = KIND_ICON[it.kind];
                        const on = it.id === selected;
                        return (
                            <li key={`${it.id}-${i}`} data-item={it.id} className={cn('flex flex-col gap-2 rounded-rp-inset px-3 py-2', on ? 'bg-rp-inset ring-2 ring-rp-ink' : 'bg-rp-inset/60')}>
                                <div className="flex items-start gap-3">
                                    <button type="button" onClick={() => select(it.id)} aria-pressed={on} className="flex min-h-11 min-w-0 flex-1 items-start gap-3 rounded-rp-inset text-left outline-none focus-visible:ring-2 focus-visible:ring-rp-muted">
                                        <span className={cn('mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-medium',
                                            it.kind === 'stay' ? 'bg-rp-green text-rp-paper' : it.kind === 'transport' ? 'bg-rp-sea text-rp-paper' : 'bg-rp-mustard text-rp-on-mustard')}>
                                            {it.order ? it.order : <Icon size={14} aria-hidden />}
                                        </span>
                                        <span className="min-w-0 flex-1">
                                            <span className="block truncate text-sm font-medium text-rp-ink">{it.title}</span>
                                            <span className="block text-xs text-rp-muted">
                                                {day === 'all' && it.date ? `${formatDate(it.date, 'short')} · ` : ''}{it.detail}{it.lat === null ? ' · no place on the map yet' : ''}
                                                {it.proposed ? ' · idea, not booked' : ''}
                                            </span>
                                        </span>
                                    </button>
                                    <button type="button" onClick={() => onEdit(EDIT_STEP[it.kind])} aria-label={`Edit ${it.title}`} className="inline-flex size-11 shrink-0 items-center justify-center rounded-full text-rp-muted outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted">
                                        <PencilSimple size={16} aria-hidden />
                                    </button>
                                </div>
                                {it.kind === 'activity' ? (
                                    it.locked ? (
                                        <p className="flex items-center gap-1.5 pl-11 text-xs text-rp-muted"><Lock size={14} aria-hidden /> Booked: it stays on its day here. Change bookings in Bookings.</p>
                                    ) : (
                                        <div className="flex items-center gap-2 pl-11">
                                            <DaySelect id={`plan-day-${it.id}`} label={`Day for ${it.title}`} days={dayChoices} value={it.date} onChange={v => move(it.id, v)} />
                                        </div>
                                    )
                                ) : it.kind === 'transport' && on ? (
                                    <button type="button" onClick={onOpenRoute} className="ml-11 self-start text-sm text-rp-muted underline underline-offset-2 hover:text-rp-ink"><Path size={14} aria-hidden className="mr-1 inline" />Plan this route</button>
                                ) : null}
                            </li>
                        );
                    })}
                </ul>
            ) : (
                <RpEmpty title={day === 'ideas' ? 'No ideas waiting' : 'Nothing on this day yet'}>Pin a place on the map, add a saved place, or discover what is nearby.</RpEmpty>
            )}
        </div>
    );

    const map = (
        <PlanMap items={items} path={path} selected={selected} onSelect={select} pinning={pinning}
            onPin={(lat, lon) => { setPin({ lat, lon }); setPinning(false); }} centerRef={centerRef} walk={walkPreview} recorded={recorded} label={`Map of ${trip.name}${dayDate ? `, ${formatDate(dayDate, 'short')}` : ''}`} />
    );

    return (
        <section aria-label="Plan on the map" className="rounded-rp-card bg-rp-surface p-3 rp-shadow-rest sm:p-4">
            {isMobile ? (
                <div className="flex flex-col gap-3">
                    <div className="h-[50vh] min-h-72">{map}</div>
                    <div className="-mx-3 rounded-t-rp-card border-t border-rp-line bg-rp-surface px-3 pt-2">
                        <div aria-hidden className="mx-auto mb-3 h-1 w-10 rounded-full bg-rp-line" />
                        {panel}
                    </div>
                </div>
            ) : (
                <div className="grid h-[72vh] min-h-[520px] grid-cols-[minmax(320px,380px)_1fr] gap-4">
                    <div className="min-h-0 overflow-y-auto pr-1">{panel}</div>
                    {map}
                </div>
            )}
            {dawarichAvailable() ? (
                <Suspense fallback={null}>
                    <TripRecorded trip={trip} day={dayDate} onOverlay={setRecorded} />
                </Suspense>
            ) : null}
            {walkFrom ? (
                <Suspense fallback={null}>
                    <CityWalkSheet open onClose={() => { setWalkFrom(null); setWalkPreview(null); }} tripName={trip.name} start={walkFrom}
                        ends={walkEnds.filter(e => e.lat !== walkFrom.lat || e.lon !== walkFrom.lon)} date={dayDate} places={places}
                        onPreview={setWalkPreview}
                        onAdd={(acts, message) => onSaveActivities([...(trip.activities || []), ...acts], message, trip.activities || [])} />
                </Suspense>
            ) : null}
            {discover ? (
                <Suspense fallback={null}>
                    <DiscoverSheet open onClose={() => setDiscover(null)} data={places} center={discover}
                        addDefaults={{ tripId: trip.id, date: dayDate }}
                        onSaveTrip={async next => {
                            const have = new Set((trip.activities || []).map(a => a.id));
                            const added = (next.activities || []).filter(a => !have.has(a.id));
                            await onSaveActivities([...(trip.activities || []), ...added], added.length ? `Added ${added.map(a => a.title).join(', ')}` : 'Saved', trip.activities || []);
                        }} />
                </Suspense>
            ) : null}
        </section>
    );
};

export default TripPlanMap;
