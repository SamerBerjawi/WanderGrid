import React, { useMemo, useState } from 'react';
import type { LocationEntry, Transport, TransportMode, Trip } from '../../../types';
import {
    addDayTripStop, chainDayTrip, compileRoute, dayNumber, dayTripStops, dayTripTitle, estimateSegment, formatDuration, loadRoute, newDayTrip, nextSegment, setDayTripReturn,
    type RouteSector, type RouteSegment,
} from '../../../utils/tripRoute';
import { shiftDate } from '../../../utils/tripItinerary';
import { ArrowDown, ArrowUp, CalendarBlank, MapPin, Moon, Path, Plus, Trash } from '../../ui/hugeicons';
import { RpField } from '../fields';
import { PlaceField } from '../PlaceField';
import { RpEmpty } from '../ui';
import { WeatherChip } from '../WeatherChip';
import ParticleButton from '../../kokonutui/particle-button';
import { LEG_PLACES, legText, modeLook } from '../trips/transportModes';
import { cn } from '../../../utils/cn';
import { RpDatePicker } from '../DateFields';
import { errorMessage, toast } from '../../../services/toast';

/**
 * The route planner (UI_UX_DESIGN_REFERENCE.md decision 56): the main journey from place to place on
 * given days, and day trips from the places on the way. Each leg shows how far and how long it is and
 * the weather where it ends; saving turns it into transports and stops, so the whole journey is
 * on the map, the canvas and the itinerary.
 */

const CARD = 'rounded-rp-card bg-rp-surface p-4 rp-shadow-rest sm:p-6';
const GHOST = 'inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-inset px-4 text-sm font-medium text-rp-ink outline-none transition-colors duration-150 hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted';
const ICON_BTN = 'inline-flex size-11 shrink-0 items-center justify-center rounded-full text-rp-muted outline-none hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-30';
/** The modes a route is driven, taken or sailed in; flights live under Bookings. */
const ROUTE_MODES: TransportMode[] = ['Personal Car', 'Car Rental', 'Train', 'Bus', 'Ferry', 'Cruise'];

const nightsBetween = (a?: string, b?: string) => (a && b ? Math.max(0, Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000)) : 0);

const ModePicker: React.FC<{ value: TransportMode; onChange: (m: TransportMode) => void }> = ({ value, onChange }) => (
    <div role="group" aria-label="How" className="flex flex-wrap gap-1">
        {ROUTE_MODES.map(m => {
            const look = modeLook(m);
            const on = value === m;
            return (
                <button
                    key={m}
                    type="button"
                    aria-pressed={on}
                    aria-label={look.label}
                    title={look.label}
                    onClick={() => onChange(m)}
                    className={cn('inline-flex size-11 items-center justify-center rounded-full outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted', on ? look.fill : cn('bg-rp-inset hover:bg-rp-line', look.text))}
                >
                    <look.icon size={18} aria-hidden />
                </button>
            );
        })}
    </div>
);

/** One end of a leg, looked up the way its mode suggests (stations for trains, ports for ferries). */
const PlaceInput: React.FC<{ seg: RouteSegment; end: 'origin' | 'destination'; label: string; onChange: (p: Partial<RouteSegment>) => void }> = ({ seg, end, label, onChange }) => {
    const places = LEG_PLACES[seg.mode];
    const from = end === 'origin';
    return (
        <RpField label={label}>
            {id => (
                <PlaceField
                    id={id}
                    value={from ? seg.origin : seg.destination}
                    located={(from ? seg.originLat : seg.destLat) != null}
                    placeholder="City or place"
                    mode={places.mode === 'airport' ? 'auto' : places.mode}
                    prefer={places.prefer}
                    align={from ? undefined : 'end'}
                    bias={!from && seg.originLat != null && seg.originLng != null ? { lat: seg.originLat, lon: seg.originLng } : undefined}
                    format={legText(seg.mode)}
                    pillClassName={modeLook(seg.mode).tint}
                    onChange={text => onChange(from ? { origin: text, originLat: undefined, originLng: undefined } : { destination: text, destLat: undefined, destLng: undefined })}
                    onPick={(text, c) => onChange(from ? { origin: text, originLat: c.lat, originLng: c.lng } : { destination: text, destLat: c.lat, destLng: c.lng })}
                />
            )}
        </RpField>
    );
};

const Places: React.FC<{ seg: RouteSegment; onChange: (p: Partial<RouteSegment>) => void }> = ({ seg, onChange }) => (
    <div className="grid gap-x-3 sm:grid-cols-2">
        <PlaceInput seg={seg} end="origin" label="From" onChange={onChange} />
        <PlaceInput seg={seg} end="destination" label="To" onChange={onChange} />
    </div>
);

const Estimate: React.FC<{ seg: RouteSegment }> = ({ seg }) => {
    const est = estimateSegment(seg);
    if (!est) return <span className="text-xs text-rp-muted">Pick both places to see the distance and time.</span>;
    return <span className="rp-tabular text-xs font-medium text-rp-ink">≈ {est.km.toLocaleString()} km · {formatDuration(est.minutes)}</span>;
};

/* ------------------------------------------------------------------ */
/* Editor */
/* ------------------------------------------------------------------ */

const RouteEditor: React.FC<{ trip: Trip; initial: RouteSector[]; onSave: (transports: Transport[], locations: LocationEntry[]) => Promise<void>; onFocus?: (seg: RouteSegment) => void }> = ({ trip, initial, onSave, onFocus }) => {
    const [draft, setDraft] = useState<RouteSector[] | null>(null);
    const [saving, setSaving] = useState(false);
    const sectors = draft ?? initial;
    const dirty = draft !== null && JSON.stringify(draft) !== JSON.stringify(initial);
    const setSectors = (update: (list: RouteSector[]) => RouteSector[]) => {
        setDraft(previous => update(previous ?? initial));
    };
    const fallbackDate = trip.startDate || '';
    const journeys = sectors.filter(s => s.kind === 'journey');
    const dayTrips = sectors.filter(s => s.kind === 'daytrip');

    const setSector = (id: string, fn: (s: RouteSector) => RouteSector) => setSectors(list => list.map(s => (s.id === id ? fn(s) : s)));
    const patchSegment = (sectorId: string, segId: string, p: Partial<RouteSegment>) => setSector(sectorId, sector => {
        const idx = sector.segments.findIndex(s => s.id === segId);
        if (idx < 0) return sector;
        const old = sector.segments[idx];
        let segments = sector.segments.map(s => (s.id === segId ? { ...s, ...p } : s));
        // A journey stays joined up: the next leg starts where this one now ends.
        const next = segments[idx + 1];
        if (sector.kind === 'journey' && next && ('destination' in p || 'destLat' in p) && (next.origin === old.destination || !next.origin)) {
            segments = segments.map((s, i) => (i === idx + 1 ? { ...s, origin: segments[idx].destination, originLat: segments[idx].destLat, originLng: segments[idx].destLng } : s));
        }
        let out: RouteSector = { ...sector, segments };
        if (sector.kind === 'daytrip') out = retitle(sector, chainDayTrip(out));
        return out;
    });
    /** A day trip keeps a title it was given, and otherwise names where it goes. */
    const retitle = (before: RouteSector, after: RouteSector): RouteSector =>
        (!before.title || before.title === 'Day trip' || before.title === dayTripTitle(before) ? { ...after, title: dayTripTitle(after) } : after);
    const move = (sectorId: string, i: number, by: number) => setSector(sectorId, s => {
        const to = i + by;
        if (to < 0 || to >= s.segments.length) return s;
        const segments = [...s.segments];
        [segments[i], segments[to]] = [segments[to], segments[i]];
        return { ...s, segments };
    });
    const removeSegment = (sectorId: string, segId: string) => setSector(sectorId, s => ({ ...s, segments: s.segments.filter(x => x.id !== segId) }));
    const addLeg = (sectorId: string) => setSector(sectorId, s => ({ ...s, segments: [...s.segments, nextSegment(s, fallbackDate, trip.coordinates ? { name: trip.location, lat: trip.coordinates.lat, lng: trip.coordinates.lng } : { name: trip.location })] }));
    const addDayTrip = (base: { name: string; lat?: number; lng?: number }, date: string) => setSectors(list => [...list, newDayTrip(base, date)]);
    const removeSector = (id: string) => setSectors(list => list.filter(s => s.id !== id));
    const removeStop = (sectorId: string, segId: string) => setSector(sectorId, s => retitle(s, chainDayTrip({ ...s, segments: s.segments.filter(x => x.id !== segId) })));

    const save = async () => {
        setSaving(true);
        try {
            if (sectors.some(s => s.segments.some(seg => !seg.origin.trim() || !seg.destination.trim() || !seg.date))) {
                throw new Error('Fill in the date and both places for each leg, or remove the incomplete leg.');
            }
            const { transports, locations } = compileRoute(trip, sectors);
            await onSave(transports, locations);
            setDraft(null);
            toast.success('Route saved', { key: 'route-save' });
        } catch (e) {
            toast.error(errorMessage(e, "Couldn't save the route. Try again."), { key: 'route-save' });
            throw e;
        } finally {
            setSaving(false);
        }
    };

    const journey = journeys[0];

    return (
        <div className="flex flex-col gap-3 lg:gap-6">
            {/* The main journey */}
            <section className={CARD} inert={saving}>
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="flex items-center gap-2 text-base font-medium text-rp-ink"><Path size={18} className="text-rp-muted" aria-hidden /> Journey</h2>
                    <button type="button" onClick={() => (journey ? addLeg(journey.id) : setSectors(l => [{ id: 'journey', title: 'Journey', kind: 'journey', segments: [nextSegment({ id: 'journey', title: 'Journey', kind: 'journey', segments: [] }, fallbackDate)] }, ...l]))} className={GHOST}>
                        <Plus size={16} aria-hidden /> Add a leg
                    </button>
                </div>
                {!journey || journey.segments.length === 0 ? (
                    <RpEmpty title="Plan the route">Add the first leg, like Paris to Amsterdam on day 1, then keep adding where you go next.</RpEmpty>
                ) : (
                    <ol className="flex flex-col">
                        {journey.segments.map((seg, i) => {
                            const next = journey.segments[i + 1];
                            const nights = nightsBetween(seg.date, next ? next.date : trip.endDate);
                            const day = dayNumber(trip, seg.date);
                            return (
                                <li key={seg.id}>
                                    <div className="rounded-rp-inset bg-rp-inset p-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <span className="flex items-center gap-2 text-sm font-medium text-rp-ink">
                                                <span className="flex size-6 items-center justify-center rounded-full bg-rp-ink text-2xs font-semibold text-rp-on-ink">{i + 1}</span>
                                                {day > 0 ? `Day ${day}` : 'Leg'}
                                            </span>
                                            <div className="flex items-center">
                                                <button type="button" aria-label={`Move leg ${i + 1} up`} disabled={i === 0} onClick={() => move(journey.id, i, -1)} className={ICON_BTN}><ArrowUp size={16} aria-hidden /></button>
                                                <button type="button" aria-label={`Move leg ${i + 1} down`} disabled={i === journey.segments.length - 1} onClick={() => move(journey.id, i, 1)} className={ICON_BTN}><ArrowDown size={16} aria-hidden /></button>
                                                <button type="button" aria-label={`Remove leg ${i + 1}`} onClick={() => removeSegment(journey.id, seg.id)} className={cn(ICON_BTN, 'hover:text-rp-rust')}><Trash size={16} aria-hidden /></button>
                                            </div>
                                        </div>
                                        <div className="mt-1 flex flex-wrap items-end gap-x-3 gap-y-1">
                                            <div className="w-40"><RpField label="Date">{id => <RpDatePicker label="Date" id={id} value={seg.date} min={trip.startDate || undefined} onChange={v => patchSegment(journey.id, seg.id, { date: v })} clearable />}</RpField></div>
                                            <div className="pb-1.5"><ModePicker value={seg.mode} onChange={mode => patchSegment(journey.id, seg.id, { mode })} /></div>
                                        </div>
                                        <Places seg={seg} onChange={p => patchSegment(journey.id, seg.id, p)} />
                                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                                            <Estimate seg={seg} />
                                            {seg.originLat != null && seg.destLat != null && onFocus ? (
                                                <button type="button" onClick={() => onFocus(seg)} className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-rp-muted outline-none hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted"><MapPin size={14} aria-hidden /> Show on the map</button>
                                            ) : null}
                                        </div>
                                    </div>

                                    {/* The stop this leg reaches: how long you stay, the weather, and day trips from here */}
                                    {seg.destination.trim() ? (
                                        <div className="my-1 ml-3 flex flex-wrap items-center gap-x-3 gap-y-1 border-l-2 border-rp-line py-2 pl-4">
                                            <span className="flex items-center gap-2 text-sm font-medium text-rp-ink"><MapPin size={16} className="text-rp-green" aria-hidden /> {seg.destination}</span>
                                            <span className="flex items-center gap-1.5 text-xs text-rp-muted">
                                                <Moon size={14} aria-hidden />
                                                {nights > 0 ? `${nights} ${nights === 1 ? 'night' : 'nights'}` : next ? 'Passing through' : 'Last stop'}
                                            </span>
                                            <WeatherChip lat={seg.destLat} lng={seg.destLng} date={seg.date} />
                                            <button
                                                type="button"
                                                onClick={() => addDayTrip({ name: seg.destination, lat: seg.destLat, lng: seg.destLng }, nights > 0 ? shiftDate(seg.date, 1) : seg.date)}
                                                className="inline-flex min-h-11 items-center gap-1.5 rounded-full px-3 text-xs font-medium text-rp-muted outline-none hover:bg-rp-inset hover:text-rp-ink focus-visible:ring-2 focus-visible:ring-rp-muted"
                                            >
                                                <Plus size={14} aria-hidden /> Day trip from {seg.destination}
                                            </button>
                                        </div>
                                    ) : <div className="h-3" />}
                                </li>
                            );
                        })}
                    </ol>
                )}
                {journeys.slice(1).map(extra => (
                    <p key={extra.id} className="mt-3 text-xs text-rp-muted">{extra.title}: {extra.segments.length} {extra.segments.length === 1 ? 'leg' : 'legs'} from an earlier plan are kept as they are.</p>
                ))}
            </section>

            {/* Day trips */}
            <section className={CARD} inert={saving}>
                <div className="mb-1 flex flex-wrap items-center justify-between gap-3">
                    <h2 className="flex items-center gap-2 text-base font-medium text-rp-ink"><CalendarBlank size={18} className="text-rp-green" aria-hidden /> Day trips <span className="rp-tabular text-sm text-rp-muted">{dayTrips.length}</span></h2>
                    <button type="button" onClick={() => addDayTrip(trip.location ? { name: trip.location, lat: trip.coordinates?.lat, lng: trip.coordinates?.lng } : { name: '' }, fallbackDate)} className={GHOST}>
                        <Plus size={16} aria-hidden /> Add a day trip
                    </button>
                </div>
                <p className="mb-4 text-xs text-rp-muted">A day out and back, like San Sebastián to Zumaia, then Getaria, and back. Add one here or from a stop on the journey.</p>
                {dayTrips.length === 0 ? <RpEmpty title="No day trips yet">Add a day trip, or use "Day trip from …" under a stop.</RpEmpty> : (
                    <ul className="flex flex-col gap-3">
                        {dayTrips.map(sector => {
                            const stops = dayTripStops(sector);
                            const first = stops[0];
                            if (!first) return null;
                            const back = sector.returns ? sector.segments[sector.segments.length - 1] : null;
                            const estimates = sector.segments.map(estimateSegment);
                            const total = estimates.every(Boolean) ? estimates.reduce((sum, e) => sum + e!.km, 0) : null;
                            return (
                                <li key={sector.id} className="rounded-rp-inset bg-rp-inset p-3">
                                    <div className="flex items-center justify-between gap-2">
                                        <p className="flex min-w-0 items-center gap-2 text-sm font-medium text-rp-ink">
                                            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-rp-green text-rp-paper"><MapPin size={14} aria-hidden /></span>
                                            <span className="truncate">{sector.title}</span>
                                        </p>
                                        <button type="button" aria-label={`Remove ${sector.title}`} onClick={() => removeSector(sector.id)} className={cn(ICON_BTN, 'hover:text-rp-rust')}><Trash size={16} aria-hidden /></button>
                                    </div>
                                    <div className="mt-1 grid gap-x-3 sm:grid-cols-[10rem_1fr]">
                                        <RpField label="Date">{id => <RpDatePicker label="Date" id={id} value={first.date} min={trip.startDate || undefined} max={trip.endDate || undefined} onChange={v => patchSegment(sector.id, first.id, { date: v })} clearable />}</RpField>
                                        <PlaceInput seg={first} end="origin" label="Starting from" onChange={p => patchSegment(sector.id, first.id, p)} />
                                    </div>
                                    <ol className="flex flex-col gap-2">
                                        {stops.map((seg, i) => (
                                            <li key={seg.id} className="rounded-rp-inset bg-rp-surface p-3">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <span className="flex items-center gap-2 text-sm font-medium text-rp-ink">
                                                        <span className="flex size-6 items-center justify-center rounded-full bg-rp-ink text-2xs font-semibold text-rp-on-ink">{i + 1}</span>
                                                        Stop {i + 1}
                                                    </span>
                                                    <div className="flex items-center">
                                                        <ModePicker value={seg.mode} onChange={mode => patchSegment(sector.id, seg.id, { mode })} />
                                                        {stops.length > 1 ? <button type="button" aria-label={`Remove stop ${i + 1}`} onClick={() => removeStop(sector.id, seg.id)} className={cn(ICON_BTN, 'hover:text-rp-rust')}><Trash size={16} aria-hidden /></button> : null}
                                                    </div>
                                                </div>
                                                <PlaceInput seg={seg} end="destination" label={i === 0 ? 'Go to' : `Then on to (from ${seg.origin || 'the last stop'})`} onChange={p => patchSegment(sector.id, seg.id, p)} />
                                                <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                                                    <Estimate seg={seg} />
                                                    <WeatherChip lat={seg.destLat} lng={seg.destLng} date={seg.date} />
                                                </div>
                                            </li>
                                        ))}
                                    </ol>
                                    <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1">
                                        <button type="button" onClick={() => setSector(sector.id, addDayTripStop)} className={GHOST}><Plus size={16} aria-hidden /> Add a stop</button>
                                        <label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm text-rp-ink">
                                            <input type="checkbox" checked={Boolean(back)} onChange={e => setSector(sector.id, s => setDayTripReturn(s, e.target.checked))} className="size-5 accent-rp-ink" />
                                            Come back to {first.origin || 'the start'} the same day
                                        </label>
                                    </div>
                                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-xs text-rp-muted">
                                        {back && estimateSegment(back) ? <span>Back from {back.origin}: <Estimate seg={back} /></span> : null}
                                        {total != null && sector.segments.length > 1 ? <span className="rp-tabular">{total.toLocaleString()} km in all</span> : null}
                                    </div>
                                </li>
                            );
                        })}
                    </ul>
                )}
            </section>

            {dirty ? (
                <div className="sticky bottom-[calc(96px+env(safe-area-inset-bottom,0px))] z-raised flex items-center justify-between gap-3 rounded-full bg-rp-ink py-1.5 pr-1.5 pl-5 text-rp-on-ink rp-shadow-float md:bottom-4">
                    <span className="text-sm">Unsaved route changes</span>
                    <div className="flex items-center gap-2">
                        <button type="button" disabled={saving} onClick={() => setDraft(null)} className="inline-flex min-h-11 items-center rounded-full px-4 text-sm font-medium outline-none hover:bg-rp-on-ink/15 focus-visible:ring-2 focus-visible:ring-current disabled:opacity-50">Discard</button>
                        <ParticleButton onClick={save} pendingLabel="Saving" successLabel="Saved" errorLabel="Try again" variant="mustard">Save route</ParticleButton>
                    </div>
                </div>
            ) : null}
        </div>
    );
};

/** Loads the saved route. The editor keeps its draft across trip refreshes. */
export const RoutePlanner: React.FC<{ trip: Trip; onSave: (transports: Transport[], locations: LocationEntry[]) => Promise<void>; onFocus?: (seg: RouteSegment) => void }> = ({ trip, onSave, onFocus }) => {
    const initial = useMemo(() => loadRoute(trip), [trip.transports, trip.locations, trip.startDate]);
    return <RouteEditor key={trip.id} trip={trip} initial={initial} onSave={onSave} onFocus={onFocus} />;
};

export default RoutePlanner;
