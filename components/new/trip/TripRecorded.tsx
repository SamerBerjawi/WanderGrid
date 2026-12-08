import React, { useCallback, useEffect, useMemo, useState } from 'react';
import type { Trip } from '../../../types';
import { dawarich, type DawarichLink, type TripTrack } from '../../../services/dawarich';
import { places as placesApi, newVisitId } from '../../../services/places';
import { visitFromPrompt, type VisitRecord } from '../../../backend_files/places/visitCore.mjs';
import { localDate, matchStops, type Candidate } from '../../../backend_files/dawarich/locationCore.mjs';
import { tripZoneOn } from '../../../utils/liveDay';
import { describeAge } from '../../../utils/offlinePack';
import { formatDate } from '../../../utils/formatters';
import { errorMessage, toast } from '../../../services/toast';
import { confirmDialog } from '../../../services/confirm';
import { useScope } from '../../../hooks/useScope';
import { RpSheet } from '../ui';
import { RP_FIELD } from '../fields';
import ParticleButton from '../../kokonutui/particle-button';
import { ArrowsClockwise, Check, Lock, Path, Trash, X } from '../../ui/hugeicons';
import { cn } from '../../../utils/cn';

/**
 * Recorded vs planned (WG-20, D-31): the member's own Dawarich history for the trip's dates, on request. Shows the
 * recorded distance and how it was measured, what was dropped, and stops near the trip's places as suggestions:
 * "I was there" records a visit (WG-04), "Not there" hides the suggestion. Nothing is confirmed automatically.
 */

const PILL = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-4 text-sm font-medium outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-rp-muted disabled:opacity-50';

export interface RecordedOverlay { lines: Array<Array<[number, number]>>; stops: Array<{ lat: number; lon: number }> }

/** The track's lines and stops on one trip-local day (or all days). */
export const overlayFor = (track: TripTrack, trip: Trip, day: string): RecordedOverlay => {
    const onDay = (t: number) => !day || localDate(t, tripZoneOn(trip, day)) === day;
    const lines: Array<Array<[number, number]>> = [];
    for (const seg of track.segments) {
        let cur: Array<[number, number]> = [];
        for (const [lon, lat, t] of seg) {
            if (onDay(t)) cur.push([lon, lat]);
            else if (cur.length) { if (cur.length > 1) lines.push(cur); cur = []; }
        }
        if (cur.length > 1) lines.push(cur);
    }
    return { lines, stops: track.stops.filter(s => onDay(s.start)).map(s => ({ lat: s.lat, lon: s.lon })) };
};

const candidatesOf = (trip: Trip): Candidate[] => [
    ...(trip.activities || []).filter(a => a.coordinates && a.date).map(a => ({ itemId: a.id, kind: 'activity' as const, placeId: a.placeId || null, name: a.title || a.location || 'Activity', lat: a.coordinates!.lat, lon: a.coordinates!.lng, date: a.date })),
    ...(trip.accommodations || []).filter(s => s.coordinates).map(s => ({ itemId: s.id, kind: 'stay' as const, placeId: s.placeId || null, name: s.name, lat: s.coordinates!.lat, lon: s.coordinates!.lng, date: s.checkInDate, endDate: s.checkOutDate })),
    ...(trip.locations || []).filter(l => l.coordinates).map(l => ({ itemId: l.id, kind: 'stop' as const, placeId: l.placeId || null, name: l.name, lat: l.coordinates!.lat, lon: l.coordinates!.lng, date: l.startDate, endDate: l.endDate })),
];

const ConnectSheet: React.FC<{ link: DawarichLink; onClose: () => void; onDone: (l: DawarichLink) => void }> = ({ link, onClose, onDone }) => {
    const { user } = useScope();
    const admin = user?.role === 'Admin';
    const [url, setUrl] = useState(link.url || '');
    const [apiKey, setApiKey] = useState('');
    const [zonesText, setZonesText] = useState((link.zones || []).map(z => `${z.lat}, ${z.lon}, ${z.radiusM}`).join('\n'));
    const [radius, setRadius] = useState(String(link.stopRadiusM || 100));
    const [minutes, setMinutes] = useState(String(link.stopMinutes || 10));
    const [allow, setAllow] = useState(false);
    const host = (() => { try { return new URL(url.trim()).host; } catch { return ''; } })();
    const needsAllow = !!host && !link.allowedHosts.includes(host.toLowerCase());

    const save = async () => {
        try {
            if (needsAllow && admin && allow) await dawarich.allowHost(host, link.allowedHosts);
            const next = await dawarich.connect({ url, ...(apiKey ? { apiKey } : {}), zonesText, stopRadiusM: Number(radius), stopMinutes: Number(minutes) });
            onDone(next);
            onClose();
        } catch (e) { toast.error(errorMessage(e, "Dawarich wasn't connected.")); throw e; }
    };
    return (
        <RpSheet open onClose={onClose} title={link.connected ? 'Your Dawarich' : 'Connect your Dawarich'} subtitle="Your own location history, read only when you ask" width={460}
            footer={<ParticleButton onClick={save} pendingLabel="Checking" successLabel="Connected" errorLabel="Couldn't connect">{link.connected ? 'Save' : 'Connect'}</ParticleButton>}>
            <div className="flex flex-col gap-4" data-testid="dawarich-sheet">
                <label className="flex flex-col gap-1 text-sm text-rp-ink">Dawarich address
                    <input className={cn(RP_FIELD, 'min-h-11')} value={url} onChange={e => setUrl(e.target.value)} placeholder="https://dawarich.example.org" inputMode="url" />
                </label>
                <label className="flex flex-col gap-1 text-sm text-rp-ink">API key{link.connected ? ' (leave empty to keep it)' : ''}
                    <input className={cn(RP_FIELD, 'min-h-11')} value={apiKey} onChange={e => setApiKey(e.target.value)} type="password" autoComplete="off" />
                </label>
                {needsAllow ? (admin ? (
                    <label className="flex items-start gap-2 text-sm text-rp-ink"><input type="checkbox" className="mt-1 size-4" checked={allow} onChange={e => setAllow(e.target.checked)} />Allow {host} for this workspace (members can then connect their own accounts there).</label>
                ) : <p className="text-sm text-rp-rust">An admin has to allow {host} before you can connect to it.</p>) : null}
                <label className="flex flex-col gap-1 text-sm text-rp-ink">Hidden areas (one per line: latitude, longitude, radius in metres)
                    <textarea className={cn(RP_FIELD, 'min-h-20 py-2')} value={zonesText} onChange={e => setZonesText(e.target.value)} placeholder="50.8466, 4.3528, 300" />
                    <span className="text-xs text-rp-muted">Points inside are dropped before anything is kept, such as around your home.</span>
                </label>
                <div className="grid grid-cols-2 gap-3">
                    <label className="flex flex-col gap-1 text-sm text-rp-ink">A stop is within (m)
                        <input className={cn(RP_FIELD, 'min-h-11')} value={radius} onChange={e => setRadius(e.target.value)} inputMode="numeric" />
                    </label>
                    <label className="flex flex-col gap-1 text-sm text-rp-ink">For at least (min)
                        <input className={cn(RP_FIELD, 'min-h-11')} value={minutes} onChange={e => setMinutes(e.target.value)} inputMode="numeric" />
                    </label>
                </div>
                <p className="flex items-start gap-2 text-xs text-rp-muted"><Lock size={14} className="mt-0.5 shrink-0" aria-hidden />Only you see your recorded routes. They are not shared with the trip, not in backups, and you can delete them, or disconnect, at any time.</p>
            </div>
        </RpSheet>
    );
};

export const TripRecorded: React.FC<{ trip: Trip; day: string; onOverlay: (o: RecordedOverlay | null) => void }> = ({ trip, day, onOverlay }) => {
    const [link, setLink] = useState<DawarichLink | null>(null);
    const [track, setTrack] = useState<TripTrack | null>(null);
    const [visits, setVisits] = useState<VisitRecord[]>([]);
    const [busy, setBusy] = useState('');
    const [show, setShow] = useState(true);
    const [settings, setSettings] = useState(false);

    const load = useCallback(async () => {
        const l = await dawarich.link().catch(() => null);
        setLink(l);
        if (l?.connected) setTrack((await dawarich.track(trip.id).catch(() => ({ track: null }))).track);
        placesApi.visits().then(v => setVisits(v.filter(x => x.tripId === trip.id))).catch(() => undefined);
    }, [trip.id]);
    useEffect(() => { void load(); }, [load]);
    useEffect(() => { onOverlay(track && show ? overlayFor(track, trip, day) : null); }, [track, show, trip, day, onOverlay]);

    const answered = useMemo(() => new Set(visits.map(v => v.itemId)), [visits]);
    const suggestions = useMemo(() => {
        if (!track) return [];
        const seen = new Set<string>();
        return matchStops(track.stops, candidatesOf(trip), { zone: tripZoneOn(trip, trip.startDate), rejected: track.rejected })
            .filter(s => !answered.has(s.itemId) && !seen.has(s.itemId) && seen.add(s.itemId))
            .filter(s => !day || s.date === day);
    }, [track, trip, answered, day]);

    const run = async (what: string, fn: () => Promise<void>) => {
        setBusy(what);
        try { await fn(); } catch (e) { toast.error(errorMessage(e, 'That did not work.')); } finally { setBusy(''); }
    };
    const stopOf = (key: string) => track?.stops.find(s => s.key === key);
    const disconnect = async () => {
        const ok = await confirmDialog({
            title: 'Disconnect Dawarich?',
            message: 'WanderGrid forgets your Dawarich address and API key and deletes every recorded route it kept, on all your trips. Visits you confirmed stay. Dawarich keeps its own history.',
            confirmLabel: 'Disconnect',
            danger: true,
        });
        if (!ok) return;
        await run('disconnect', async () => {
            const r = await dawarich.disconnect();
            setTrack(null);
            setLink(l => ({ connected: false, allowedHosts: l?.allowedHosts || [] } as DawarichLink));
            toast.info(`Dawarich disconnected${r.deletedTracks ? `; ${r.deletedTracks} recorded ${r.deletedTracks === 1 ? 'route' : 'routes'} deleted` : ''}.`);
        });
    };

    if (!link) return null;
    return (
        <section aria-labelledby="trip-recorded" className="mt-4 flex flex-col gap-3 border-t border-rp-line pt-4" data-testid="trip-recorded">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                    <h3 id="trip-recorded" className="flex items-center gap-2 text-sm font-semibold text-rp-ink"><Path size={16} aria-hidden /> Where you actually went</h3>
                    <p className="text-xs text-rp-muted">{link.connected ? `From your Dawarich (${new URL(link.url!).host}). Only you see it.` : 'Compare the plan with your own Dawarich location history. Only you see it.'}</p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {link.connected ? (
                        <>
                            <button type="button" disabled={!!busy} onClick={() => void run('sync', async () => { setTrack((await dawarich.sync(trip.id)).track); })} className={cn(PILL, 'bg-rp-ink text-rp-on-ink hover:bg-rp-ink/90')}>
                                <ArrowsClockwise size={16} aria-hidden /> {busy === 'sync' ? 'Reading…' : track ? 'Read again' : 'Read recorded route'}
                            </button>
                            {track ? <button type="button" aria-pressed={show} onClick={() => setShow(s => !s)} className={cn(PILL, show ? 'bg-rp-rust text-rp-paper' : 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Show on map</button> : null}
                            <button type="button" onClick={() => setSettings(true)} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Settings</button>
                            <button type="button" disabled={!!busy} onClick={() => void disconnect()} className={cn(PILL, 'text-rp-rust hover:bg-rp-rust/10')}>{busy === 'disconnect' ? 'Disconnecting…' : 'Disconnect'}</button>
                        </>
                    ) : <button type="button" onClick={() => setSettings(true)} className={cn(PILL, 'bg-rp-inset text-rp-ink hover:bg-rp-line')}>Connect Dawarich</button>}
                </div>
            </div>
            {track ? (
                <>
                    <p className="rp-tabular text-sm text-rp-ink" data-testid="recorded-summary">
                        Recorded {track.distanceKm.toLocaleString('en-US', { maximumFractionDigits: 1 })} km · {track.points.toLocaleString('en-US')} points kept of {track.received.toLocaleString('en-US')}
                        {track.gaps ? ` · ${track.gaps} ${track.gaps === 1 ? 'gap' : 'gaps'}` : ''} · {track.stops.length} {track.stops.length === 1 ? 'stop' : 'stops'} · read {describeAge(Date.parse(track.syncedAt))}
                    </p>
                    <ul className="flex flex-col gap-0.5 text-xs text-rp-muted">
                        <li>Distance: {track.method}</li>
                        <li>Left out: {track.dropped.accuracy} imprecise, {track.dropped.spikes} jumps, {track.dropped.duplicates} repeated{track.dropped.masked ? `, ${track.dropped.masked} in your hidden areas` : ''}.{track.truncated ? ' Only the first 60,000 points were read.' : ''}</li>
                        <li>A stop is {track.settings.stopRadiusM} m for {track.settings.stopMinutes} minutes or more. GPS can be off by tens of metres and miss whole stretches.</li>
                    </ul>
                    {suggestions.length ? (
                        <ul className="flex flex-col gap-2" aria-label="Suggested visits">
                            {suggestions.map(s => {
                                const stop = stopOf(s.stopKey)!;
                                return (
                                    <li key={s.stopKey} className="flex flex-col gap-2 rounded-rp-inset bg-rp-inset px-3 py-2">
                                        <p className="text-sm text-rp-ink">You stopped {stop.minutes} min about {s.distanceM} m from <span className="font-medium">{s.name}</span> on {formatDate(s.date, 'short')}. Were you there?</p>
                                        <div className="flex flex-wrap gap-2">
                                            {s.placeId ? (
                                                <button type="button" disabled={!!busy} aria-label={`I was at ${s.name}`} className={cn(PILL, 'bg-rp-green text-rp-paper hover:bg-rp-green/90')}
                                                    onClick={() => void run('yes', async () => {
                                                        const item = { tripId: trip.id, tripName: trip.name, itemId: s.itemId, kind: s.kind, placeId: s.placeId!, name: s.name, date: s.date, endDate: s.date, time: null };
                                                        const v = await placesApi.createVisit(visitFromPrompt(item, 'visited', { id: newVisitId(), timezone: tripZoneOn(trip, s.date) }));
                                                        setVisits(list => [...list, v]);
                                                        toast.success(`Saved: you went to ${s.name}.`);
                                                    })}><Check size={16} aria-hidden /> I was there</button>
                                            ) : <span className="self-center text-xs text-rp-muted">Link it to a place on the trip to record the visit.</span>}
                                            <button type="button" disabled={!!busy} aria-label={`I was not at ${s.name}`} className={cn(PILL, 'bg-rp-surface text-rp-ink hover:bg-rp-line')}
                                                onClick={() => void run('no', async () => { setTrack((await dawarich.reject(trip.id, s.stopKey)).track); })}><X size={16} aria-hidden /> Not there</button>
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    ) : <p className="text-xs text-rp-muted">No stops near the trip's places{day ? ' on this day' : ''} to ask about.</p>}
                    <button type="button" disabled={!!busy} onClick={() => void run('delete', async () => { await dawarich.remove(trip.id); setTrack(null); toast.info('Recorded route deleted from WanderGrid. Dawarich keeps its own history.'); })} className={cn(PILL, 'self-start text-rp-rust hover:bg-rp-rust/10')}>
                        <Trash size={16} aria-hidden /> Delete the recorded route
                    </button>
                </>
            ) : null}
            {settings ? (
                <ConnectSheet link={link} onClose={() => setSettings(false)} onDone={l => { setLink(l); void load(); }} />
            ) : null}
        </section>
    );
};

export default TripRecorded;
