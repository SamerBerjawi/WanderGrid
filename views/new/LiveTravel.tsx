import { useCallback, useEffect, useMemo, useState } from 'react';
import { dataService } from '../../services/mockDb';
import type { Accommodation, Trip } from '../../types';
import { getPack, savePack, syncPacks } from '../../services/offlinePack';
import { useOfflinePacks, useOnline } from '../../hooks/useOfflinePacks';
import { buildDays, type DayItem } from '../../utils/tripItinerary';
import { travelDay } from '../../utils/liveTravel';
import { LIVE_STATE_TEXT, liveItems, ticketsOf, transfersAhead, tripToday, type LiveItem } from '../../utils/liveDay';
import { getAirport } from '../../services/airportIndex';
import { places as placesApi, newVisitId } from '../../services/places';
import { liveVisits } from '../../services/liveVisits';
import { journalAvailable, requestQuickEntry } from '../../services/journal';
import { visitFromPrompt, type VisitOutcome, type VisitRecord } from '../../backend_files/places/visitCore.mjs';
import { isProposed } from '../../utils/tripPlan';
import { formatDate } from '../../utils/formatters';
import { errorMessage, toast } from '../../services/toast';
import { ArrowLeft, ArrowRight, ArrowUpRight, Bed, BookOpen, CalendarBlank, Check, Compass, DownloadSimple, MapPin, Receipt, Ticket, Train, X } from '../../components/ui/hugeicons';
import { cn } from '../../utils/cn';
import { WeatherChip } from '../../components/new/WeatherChip';
import { TravelTicketFiles } from '../../components/new/trip/TravelTicketFiles';
import { MobileNavBar, MobileNavButton } from '../../components/new/mobile/MobileNavBar';
import { RpEmpty, useIsMobile } from '../../components/new/ui';
import '../../components/new/new.css';

const button = 'inline-flex min-h-11 items-center gap-2 rounded-full bg-rp-inset px-4 text-sm font-medium text-rp-ink outline-none hover:bg-rp-line focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-40';
const panel = 'rounded-rp-card bg-rp-surface p-4 rp-shadow-rest sm:p-5';

function Directions({ place, online }: { place?: string; online: boolean }) {
    if (!place || !online) return null;
    const href = `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(place)}`;
    return <a className={button} href={href} target="_blank" rel="noreferrer"><MapPin size={16} aria-hidden /> Directions <ArrowUpRight size={14} aria-hidden /></a>;
}

function Details({ rows }: { rows: Record<string, string | undefined> }) {
    const values = Object.entries(rows).filter(([, value]) => value?.trim());
    if (!values.length) return null;
    return (
        <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            {values.map(([label, value]) => (
                <div key={label} className="flex min-w-0 flex-wrap gap-x-2 sm:contents">
                    <dt className="text-rp-muted">{label}</dt>
                    <dd className="break-words font-medium">{value}</dd>
                </div>
            ))}
        </dl>
    );
}

function Commitment({ entry, online }: { entry: DayItem; online: boolean }) {
    const { item } = entry;
    const time = entry.time?.slice(0, 5);
    const proposed = isProposed(item);
    let title: string;
    let place: string | undefined;
    let details: Record<string, string | undefined>;
    if (entry.kind === 'transport') {
        const leg = entry.item;
        const departing = entry.part === 'depart';
        title = `${leg.origin} → ${leg.destination}`;
        place = departing ? leg.pickupLocation || leg.origin : leg.dropoffLocation || leg.destination;
        details = {
            [departing ? 'Departure' : 'Arrival']: place,
            Transport: [leg.provider, leg.identifier].filter(Boolean).join(' ') || leg.mode,
            Terminal: departing ? leg.departureTerminal : leg.arrivalTerminal,
            Gate: departing ? leg.departureGate : leg.arrivalGate,
            Seat: leg.seatNumber, 'Booking reference': leg.confirmationCode,
        };
    } else if (entry.kind === 'stay') {
        const stay = entry.item;
        title = `${entry.part === 'in' ? 'Check in' : 'Check out'} · ${stay.name}`;
        place = stay.address;
        details = { Address: stay.address, 'Booking reference': stay.confirmationCode };
    } else {
        const activity = entry.item;
        title = activity.title;
        place = activity.location;
        details = { Location: activity.location };
    }
    return (
        <div className="flex flex-col items-start gap-2">
            <h3 className="text-base font-semibold">{title}</h3>
            <p className="rp-tabular text-sm text-rp-muted">
                {time && item.plan?.timeStatus !== 'unscheduled' ? time : 'Time unset'}{proposed ? ' · Proposed' : ''}
            </p>
            <Details rows={details} />
            <Directions place={place} online={online} />
        </div>
    );
}

const airportZone = (code: string) => getAirport(code)?.tz;

const STATE_TONE: Record<LiveItem['state'], string> = {
    cancelled: 'bg-rp-rust/15 text-rp-rust', done: 'bg-rp-green/15 text-rp-green', skipped: 'bg-rp-inset text-rp-muted',
    unconfirmed: 'bg-rp-mustard/25 text-rp-ink', upcoming: 'bg-rp-inset text-rp-ink', untimed: 'bg-rp-inset text-rp-muted',
};
const badge = 'inline-flex min-h-6 items-center rounded-full px-2.5 text-xs font-medium';

/** One of the day's items with its live state, fixed or flexible, and (for places) "Went" / "Skipped". */
function LiveRow({ live, online, busy, onAnswer, onUndo }: {
    live: LiveItem; online: boolean; busy: boolean;
    onAnswer: (live: LiveItem, outcome: VisitOutcome) => void; onUndo: (visit: VisitRecord) => void;
}) {
    const name = live.answer?.name;
    return (
        <div className="flex flex-col items-start gap-2">
            <Commitment entry={live.entry} online={online} />
            <div className="flex flex-wrap gap-1.5" aria-label="Status">
                <span className={cn(badge, STATE_TONE[live.state])}>{LIVE_STATE_TEXT[live.state]}</span>
                <span className={cn(badge, 'bg-rp-inset text-rp-muted')}>{live.fixed ? `Fixed · ${live.fixed}` : 'Flexible'}</span>
            </div>
            {live.state === 'cancelled' ? null : live.visit ? (
                <button type="button" className={button} disabled={!online || busy} onClick={() => onUndo(live.visit!)}
                    aria-label={`Change your answer for ${name}`}>Change answer</button>
            ) : live.answer ? (
                <div className="flex flex-wrap gap-2">
                    <button type="button" className={cn(button, 'bg-rp-green text-rp-paper hover:bg-rp-green/90')} disabled={!online || busy}
                        onClick={() => onAnswer(live, 'visited')} aria-label={`I went to ${name}`}><Check size={16} aria-hidden /> Went</button>
                    <button type="button" className={button} disabled={!online || busy}
                        onClick={() => onAnswer(live, 'skipped')} aria-label={`I skipped ${name}`}><X size={16} aria-hidden /> Skipped</button>
                </div>
            ) : live.entry.kind === 'activity' && live.state === 'unconfirmed' ? (
                <p className="text-xs text-rp-muted">Link it to a place on the trip page to record that you went.</p>
            ) : null}
            {!online && live.answer && !live.visit ? <p className="text-xs text-rp-muted">Connect to record an answer.</p> : null}
        </div>
    );
}

function Tonight({ stay, online }: { stay: Accommodation; online: boolean }) {
    return (
        <div className="flex flex-col items-start gap-2 border-t border-rp-line pt-3">
            <h3 className="font-semibold">{stay.name}</h3>
            <Details rows={{ Address: stay.address, 'Booking reference': stay.confirmationCode,
                'Check-out': [formatDate(stay.checkOutDate, 'short'), stay.checkOutTime].filter(Boolean).join(' · ') }} />
            <Directions place={stay.address} online={online} />
        </div>
    );
}

export function LiveTravel({ memberId, tripId, onBack }: { memberId: string; tripId: string; onBack: () => void }) {
    const openTripTab = (tab: 'plan' | 'costs' | 'journal') => {
        try { localStorage.setItem('wandergrid_trip_new_tab', tab); } catch { /* the trip opens on its last tab */ }
        onBack();
    };
    const online = useOnline();
    const [live, setLive] = useState<Trip>();
    const [request, setRequest] = useState<'loading' | 'done' | 'failed'>('loading');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [pickedDay, setPickedDay] = useState<string>();
    const [now, setNow] = useState(() => new Date());
    // The device copy of the answers, else the ones kept in the offline bundle (WG-15).
    const [visits, setVisits] = useState<VisitRecord[]>(() => {
        const kept = liveVisits.read(memberId, tripId);
        return kept.length ? kept : getPack(memberId, tripId)?.visits ?? [];
    });
    const [answering, setAnswering] = useState(false);
    const { has } = useOfflinePacks(memberId);
    const pack = has(tripId) ? getPack(memberId, tripId) : null;

    // IndexedDB offline packs hydrate asynchronously after first paint: pick up kept visits when they arrive.
    useEffect(() => {
        if (online || visits.length > 0 || !pack?.visits?.length) return;
        const kept = liveVisits.read(memberId, tripId);
        setVisits(kept.length ? kept : pack.visits);
    }, [online, visits.length, pack, memberId, tripId]);

    useEffect(() => {
        const timer = window.setInterval(() => setNow(new Date()), 30_000);
        return () => window.clearInterval(timer);
    }, []);

    useEffect(() => {
        if (!online) return;
        let active = true;
        setRequest('loading');
        dataService.getTrip(tripId).then(trip => {
            if (!active) return;
            setLive(trip);
            setRequest('done');
            if (trip) syncPacks(memberId, [trip]);
        }).catch((failure: { status?: number }) => {
            if (!active) return;
            setLive(undefined);
            setRequest(failure?.status === 401 || failure?.status === 403 ? 'done' : 'failed');
        });
        return () => { active = false; };
    }, [memberId, online, tripId]);

    // The member's answers for this trip; a device copy keeps them readable offline.
    const loadVisits = useCallback(async () => {
        const all = await placesApi.visits();
        const mine = all.filter(v => v.tripId === tripId);
        setVisits(mine);
        liveVisits.write(memberId, tripId, mine);
    }, [memberId, tripId]);
    useEffect(() => { if (online) loadVisits().catch(() => undefined); }, [online, loadVisits]);

    const usingPack = !online || request === 'failed';
    const trip = usingPack ? pack?.trip : live;
    const days = useMemo(() => trip ? buildDays(trip) : [], [trip]);
    const today = useMemo(() => trip ? tripToday(trip, now).date : '', [trip, now]);
    const initial = days.find(day => day.date >= today)?.date ?? days.at(-1)?.date;
    const day = pickedDay && days.some(item => item.date === pickedDay) ? pickedDay : initial;
    const dayIndex = days.findIndex(item => item.date === day);
    const daily = trip && day ? travelDay(trip, days, day, today, now) : null;
    const liveList = useMemo(() => trip && day ? liveItems(trip, days, day, visits, memberId, now, airportZone) : [], [trip, days, day, visits, memberId, now]);
    const tickets = useMemo(() => trip ? ticketsOf(trip, memberId, d => formatDate(d, 'short')) : [], [trip, memberId]);
    const ahead = useMemo(() => trip && day === today ? transfersAhead(trip, days, today, memberId, now, 48, airportZone) : [], [trip, days, day, today, memberId, now]);
    const shownTickets = tickets.filter(t => !day || t.date >= day || (t.kind === 'stay' && (trip?.accommodations || []).some(s => s.id === t.id && s.checkOutDate >= day)));

    const answer = async (item: LiveItem, outcome: VisitOutcome) => {
        if (!trip || !item.answer || answering) return;
        setAnswering(true);
        const stay = item.entry.kind === 'stay' ? item.entry.item : null;
        const date = stay ? stay.checkInDate : item.entry.kind === 'activity' ? item.entry.item.date : day!;
        try {
            const created = await placesApi.createVisit(visitFromPrompt({
                tripId: trip.id, tripName: trip.name, itemId: item.answer.itemId, kind: item.answer.kind, placeId: item.answer.placeId,
                name: item.answer.name, date, endDate: stay?.checkOutDate || date, time: item.entry.kind === 'activity' ? item.entry.item.time || null : null,
            }, outcome, { id: newVisitId(), timezone: tripToday(trip, now).zone }));
            const next = [...visits.filter(v => v.id !== created.id), created];
            setVisits(next);
            liveVisits.write(memberId, tripId, next);
            toast.success(outcome === 'visited' ? `Saved: you went to ${item.answer.name}.` : `Saved: you skipped ${item.answer.name}.`);
        } catch (failure) {
            if ((failure as { status?: number }).status === 409) await loadVisits().catch(() => undefined);
            else toast.error(errorMessage(failure, "Your answer wasn't saved."));
        } finally { setAnswering(false); }
    };
    const undo = async (visit: VisitRecord) => {
        if (answering) return;
        setAnswering(true);
        try {
            await placesApi.deleteVisit(visit.id);
            const next = visits.filter(v => v.id !== visit.id);
            setVisits(next);
            liveVisits.write(memberId, tripId, next);
        } catch (failure) { toast.error(errorMessage(failure, "Your answer wasn't changed.")); }
        finally { setAnswering(false); }
    };

    const save = async () => {
        if (!live || saving) return;
        setSaving(true);
        setError('');
        try { await savePack(memberId, live, { warm: false }); }
        catch (failure) { setError(errorMessage(failure, "Couldn't save the trip on this device.")); }
        finally { setSaving(false); }
    };

    const mobile = useIsMobile();
    const dayEmpty = Boolean(daily) && !daily!.next && daily!.stays.length === 0 && liveList.length === 0 && shownTickets.length === 0;

    return (
        <main className="rp-root min-h-dvh bg-rp-canvas pt-[env(safe-area-inset-top,0px)] pb-[calc(40px+env(safe-area-inset-bottom,0px))] pl-[calc(12px+env(safe-area-inset-left,0px))] pr-[calc(12px+env(safe-area-inset-right,0px))] text-rp-ink sm:pl-[calc(24px+env(safe-area-inset-left,0px))] sm:pr-[calc(24px+env(safe-area-inset-right,0px))] md:pt-[calc(12px+env(safe-area-inset-top,0px))]">
            <div className="mx-auto flex max-w-xl flex-col gap-3">
                <MobileNavBar
                    variant="pushed"
                    title={trip?.name ?? 'Travel mode'}
                    backLabel={online ? 'Trip' : 'Trips'}
                    onBack={onBack}
                    revealTitleOnScroll
                    bleedClassName="-mx-3 sm:-mx-6 px-2 sm:px-4"
                    trailing={online && live && !pack && !usingPack ? (
                        <MobileNavButton label="Save for offline" onClick={save} disabled={saving}>
                            <DownloadSimple size={20} aria-hidden />
                        </MobileNavButton>
                    ) : null}
                />
                <header className={cn(panel, 'flex flex-col items-start gap-3')}>
                    <button type="button" className={cn(button, 'hidden md:inline-flex')} onClick={onBack}><ArrowLeft size={16} aria-hidden /> {online ? 'Back to trip' : 'Back to trips'}</button>
                    <div>
                        <p className="text-sm font-medium text-rp-muted">Travel mode</p>
                        <h1 className="text-2xl font-semibold tracking-tight">{trip?.name ?? 'Your trip'}</h1>
                    </div>
                    {usingPack && pack && (
                        <p role="status" className="text-sm text-rp-muted">
                            Offline copy · Saved {formatDate(new Date(pack.savedAt), 'short-with-year')}
                        </p>
                    )}
                    {online && live && !pack && !usingPack && (
                        <button type="button" onClick={() => void save()} className={button} disabled={saving}>
                            <DownloadSimple size={16} aria-hidden /> {saving ? 'Saving…' : 'Save for offline'}
                        </button>
                    )}
                    {error && <p role="alert" className="text-sm text-rp-rust">{error}</p>}
                    {online && pack && !usingPack && live && <p role="status" className="text-sm text-rp-muted">Saved on this device.</p>}
                </header>

                {!trip ? (
                    <p className={panel} role="status">
                        {!usingPack && request === 'loading' ? 'Loading trip…'
                            : usingPack ? 'No offline copy is available. Connect and save the trip for offline use.'
                            : 'This trip is unavailable.'}
                    </p>
                ) : !daily || !day ? <p className={panel}>This trip has no dated itinerary.</p> : (
                    <>
                        <nav aria-label="Travel days" className={cn(panel, 'flex items-center justify-between gap-2')}>
                            <button type="button" aria-label="Previous day" className={button} disabled={dayIndex <= 0}
                                onClick={() => setPickedDay(days[dayIndex - 1].date)}><ArrowLeft size={16} aria-hidden /></button>
                            <div className="flex flex-col items-center gap-1">
                                <p className="rp-tabular text-center text-sm font-semibold">
                                    {day === today ? 'Today · ' : ''}{formatDate(day, 'short-with-year')}
                                </p>
                                {online && daily.stays[0]?.coordinates ? <WeatherChip lat={daily.stays[0].coordinates.lat} lng={daily.stays[0].coordinates.lng} date={day} /> : null}
                            </div>
                            <button type="button" aria-label="Next day" className={button} disabled={dayIndex + 1 >= days.length}
                                onClick={() => setPickedDay(days[dayIndex + 1].date)}><ArrowRight size={16} aria-hidden /></button>
                        </nav>
                        {mobile && dayEmpty ? (
                            <section aria-label="Empty day" className={panel}>
                                <RpEmpty title="Nothing scheduled for this day">
                                    No timed commitments, stays, itinerary items, or booking references for this day.
                                </RpEmpty>
                            </section>
                        ) : (
                        <>
                        <section aria-labelledby="travel-next" className={cn(panel, 'flex flex-col gap-3')}>
                            <h2 id="travel-next" className="flex items-center gap-2 font-semibold"><Ticket size={18} aria-hidden /> {day === today ? 'Next commitment' : 'First commitment'}</h2>
                            {daily.next ? (
                                <>
                                    {daily.next.date !== day && <p className="text-sm text-rp-muted">{formatDate(daily.next.date, 'short-with-year')}</p>}
                                    <Commitment entry={daily.next.item} online={online} />
                                </>
                            ) : <p className="text-sm text-rp-muted">{day === today ? 'No upcoming timed commitments.' : 'No timed commitments for this day.'}</p>}
                        </section>
                        <section aria-labelledby="travel-stay" className={cn(panel, 'flex flex-col gap-3')}>
                            <h2 id="travel-stay" className="flex items-center gap-2 font-semibold"><Bed size={18} aria-hidden /> {day === today ? 'Tonight’s stay' : 'Stay that night'}</h2>
                            {daily.stays.length ? daily.stays.map(stay => <Tonight key={stay.id} stay={stay} online={online} />)
                                : <p className="text-sm text-rp-muted">No stay saved for this night.</p>}
                        </section>
                        <section aria-labelledby="travel-itinerary" className={cn(panel, 'flex flex-col gap-3')}>
                            <h2 id="travel-itinerary" className="flex items-center gap-2 font-semibold"><CalendarBlank size={18} aria-hidden /> Day itinerary</h2>
                            {liveList.some(item => item.entry.id !== daily.next?.item.id) ? (
                                <ul className="divide-y divide-rp-line">
                                    {liveList.filter(item => item.entry.id !== daily.next?.item.id).map(item => (
                                        <li key={item.entry.id} className="py-3"><LiveRow live={item} online={online && !usingPack} busy={answering} onAnswer={(i, o) => void answer(i, o)} onUndo={v => void undo(v)} /></li>
                                    ))}
                                </ul>
                            ) : <p className="text-sm text-rp-muted">{liveList.length ? 'No other itinerary items.' : 'No itinerary items for this day.'}</p>}
                        </section>
                        {ahead.length ? (
                            <section aria-labelledby="travel-transfers" className={cn(panel, 'flex flex-col gap-3')}>
                                <h2 id="travel-transfers" className="flex items-center gap-2 font-semibold"><Train size={18} aria-hidden /> Transfers in the next 48 hours</h2>
                                <ul className="flex flex-col gap-2">
                                    {ahead.map(({ leg, date, cancelled }) => (
                                        <li key={leg.id} className="rp-tabular text-sm">
                                            <span className="font-medium">{formatDate(date, 'short')} {leg.departureTime?.slice(0, 5)}</span> · {leg.origin} → {leg.destination}
                                            {[leg.provider, leg.identifier].filter(Boolean).length ? ` · ${[leg.provider, leg.identifier].filter(Boolean).join(' ')}` : ''}
                                            {cancelled ? <span className={cn(badge, 'ml-2', STATE_TONE.cancelled)}>Cancelled</span> : null}
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        ) : null}
                        <section aria-labelledby="travel-tickets" className={cn(panel, 'flex flex-col gap-3')}>
                            <h2 id="travel-tickets" className="flex items-center gap-2 font-semibold"><Ticket size={18} aria-hidden /> Tickets and bookings</h2>
                            {shownTickets.length ? (
                                <ul className="divide-y divide-rp-line">
                                    {shownTickets.map(t => (
                                        <li key={`${t.kind}:${t.id}`} className="flex flex-col items-start gap-1.5 py-3">
                                            <h3 className="font-semibold">{t.title}{t.cancelled ? <span className={cn(badge, 'ml-2', STATE_TONE.cancelled)}>Cancelled</span> : null}</h3>
                                            <p className="rp-tabular text-sm text-rp-muted">{formatDate(t.date, 'short-with-year')}{t.time ? ` · ${t.time.slice(0, 5)}` : ''}</p>
                                            <Details rows={Object.fromEntries(t.rows)} />
                                            {t.website && online ? <a className={button} href={t.website} target="_blank" rel="noreferrer">Booking page <ArrowUpRight size={14} aria-hidden /></a> : null}
                                        </li>
                                    ))}
                                </ul>
                            ) : <p className="text-sm text-rp-muted">No booking references saved from this day on.</p>}
                            <p className="text-xs text-rp-muted">From the trip's own bookings.</p>
                            <TravelTicketFiles memberId={memberId} tripId={tripId} online={online} />
                        </section>
                        </>
                        )}
                        {pack?.placesKept?.length ? (
                            <section aria-labelledby="travel-places" className={cn(panel, 'flex flex-col gap-2')}>
                                <h2 id="travel-places" className="flex items-center gap-2 font-semibold"><MapPin size={18} aria-hidden /> Places kept for this trip</h2>
                                <ul className="divide-y divide-rp-line">
                                    {pack.placesKept.map(pl => (
                                        <li key={pl.id} className="flex flex-col py-2">
                                            <span className="font-medium">{pl.name}{pl.saved ? <span className={cn(badge, 'ml-2 bg-rp-inset text-rp-muted')}>Saved</span> : null}</span>
                                            <span className="text-sm text-rp-muted">{[pl.category, pl.locality].filter(Boolean).join(' · ')}</span>
                                            {pl.note ? <span className="text-sm">{pl.note}</span> : null}
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        ) : null}
                        <nav aria-label="More for this trip" className={cn(panel, 'flex flex-wrap gap-2')}>
                            <button type="button" className={button} disabled={!online} onClick={() => openTripTab('plan')}><Compass size={16} aria-hidden /> Nearby on the trip map</button>
                            <button type="button" className={button} disabled={!online} onClick={() => openTripTab('costs')}><Receipt size={16} aria-hidden /> Expenses</button>
                            {journalAvailable() ? <button type="button" className={button} disabled={!online} onClick={() => { requestQuickEntry(tripId, day); openTripTab('journal'); }}><BookOpen size={16} aria-hidden /> Write in your journal</button> : null}
                        </nav>
                    </>
                )}
            </div>
        </main>
    );
}
