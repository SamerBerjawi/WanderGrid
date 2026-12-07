import { useEffect, useMemo, useState } from 'react';
import { dataService } from '../../services/mockDb';
import type { Accommodation, Trip } from '../../types';
import { getPack, savePack, syncPacks } from '../../services/offlinePack';
import { useOfflinePacks, useOnline } from '../../hooks/useOfflinePacks';
import { buildDays, type DayItem } from '../../utils/tripItinerary';
import { travelDay } from '../../utils/liveTravel';
import { todayISO } from '../../utils/tripsModel';
import { isProposed } from '../../utils/tripPlan';
import { formatDate } from '../../utils/formatters';
import { errorMessage } from '../../services/toast';
import { ArrowLeft, ArrowRight, ArrowUpRight, Bed, CalendarBlank, DownloadSimple, MapPin, Ticket } from '../../components/ui/hugeicons';
import { cn } from '../../utils/cn';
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
    const online = useOnline();
    const [live, setLive] = useState<Trip>();
    const [request, setRequest] = useState<'loading' | 'done' | 'failed'>('loading');
    const [error, setError] = useState('');
    const [saving, setSaving] = useState(false);
    const [pickedDay, setPickedDay] = useState<string>();
    const [now, setNow] = useState(() => new Date());
    const { has } = useOfflinePacks(memberId);
    const pack = has(tripId) ? getPack(memberId, tripId) : null;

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

    const usingPack = !online || request === 'failed';
    const trip = usingPack ? pack?.trip : live;
    const days = useMemo(() => trip ? buildDays(trip) : [], [trip]);
    const today = todayISO();
    const initial = days.find(day => day.date >= today)?.date ?? days.at(-1)?.date;
    const day = pickedDay && days.some(item => item.date === pickedDay) ? pickedDay : initial;
    const dayIndex = days.findIndex(item => item.date === day);
    const daily = trip && day ? travelDay(trip, days, day, today, now) : null;

    const save = async () => {
        if (!live || saving) return;
        setSaving(true);
        setError('');
        try { await savePack(memberId, live, { warm: false }); }
        catch (failure) { setError(errorMessage(failure, "Couldn't save the trip on this device.")); }
        finally { setSaving(false); }
    };

    return (
        <main className="rp-root min-h-dvh bg-rp-canvas px-3 pt-3 pb-10 safe-top safe-bottom text-rp-ink sm:px-6">
            <div className="mx-auto flex max-w-xl flex-col gap-3">
                <header className={cn(panel, 'flex flex-col items-start gap-3')}>
                    <button type="button" className={button} onClick={onBack}><ArrowLeft size={16} aria-hidden /> {online ? 'Back to trip' : 'Back to trips'}</button>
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
                            <p className="rp-tabular text-center text-sm font-semibold">
                                {day === today ? 'Today · ' : ''}{formatDate(day, 'short-with-year')}
                            </p>
                            <button type="button" aria-label="Next day" className={button} disabled={dayIndex + 1 >= days.length}
                                onClick={() => setPickedDay(days[dayIndex + 1].date)}><ArrowRight size={16} aria-hidden /></button>
                        </nav>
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
                            {daily.items.some(item => item.id !== daily.next?.item.id) ? (
                                <ul className="divide-y divide-rp-line">
                                    {daily.items.filter(item => item.id !== daily.next?.item.id).map(item => (
                                        <li key={item.id} className="py-3"><Commitment entry={item} online={online} /></li>
                                    ))}
                                </ul>
                            ) : <p className="text-sm text-rp-muted">{daily.items.length ? 'No other itinerary items.' : 'No itinerary items for this day.'}</p>}
                        </section>
                    </>
                )}
            </div>
        </main>
    );
}
