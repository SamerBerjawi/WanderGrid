import React, { useCallback, useEffect, useState } from 'react';
import { Airplane, Bell, Check, X } from '../../ui/hugeicons';
import { RpCarrierLogo } from '../CarrierLogos';
import { formatDate } from '../../../utils/formatters';
import { cn } from '../../../utils/cn';

/**
 * Durable Flight Event Center (`LIVE-01`):
 * Displays persistent backend flight event history (delays, gate/terminal/baggage shifts,
 * aircraft swaps, cancellations, final actuals) synchronized across devices without duplicates,
 * with per-user read & dismiss controls.
 */

export interface BackendFlightEvent {
    id: string;
    instance_id: string;
    flight_id?: string | null;
    trip_id?: string | null;
    event_type: string;
    severity: 'info' | 'warn' | 'bad';
    title: string;
    detail?: string | null;
    source?: string | null;
    read_at?: string | null;
    dismissed_at?: string | null;
    created_at: string;
}

const getHeaders = (): Record<string, string> => {
    const headers: Record<string, string> = {};
    try {
        const tok = localStorage.getItem('wandergrid_session_token');
        if (tok) headers.Authorization = `Bearer ${tok}`;
    } catch { /* ignore */ }
    return headers;
};

export const FlightEventCenter: React.FC<{
    onSelectFlightId?: (flightId: string) => void;
}> = ({ onSelectFlightId }) => {
    const [events, setEvents] = useState<BackendFlightEvent[]>([]);
    const [loading, setLoading] = useState(true);
    const [unavailable, setUnavailable] = useState(false);

    const load = useCallback(async () => {
        try {
            const res = await fetch('/api/aviation/events', { headers: getHeaders() });
            if (!res.ok) {
                setUnavailable(true);
                setLoading(false);
                return;
            }
            const body = await res.json() as { events?: BackendFlightEvent[] };
            setEvents((body.events || []).filter(e => !e.dismissed_at));
            setUnavailable(false);
        } catch {
            setUnavailable(true);
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const markAllRead = async () => {
        try {
            await fetch('/api/aviation/events/read-all', { method: 'POST', headers: getHeaders() });
            const iso = new Date().toISOString();
            setEvents(prev => prev.map(e => ({ ...e, read_at: e.read_at || iso })));
        } catch { /* ignore */ }
    };

    const dismissOne = async (id: string) => {
        setEvents(prev => prev.filter(e => e.id !== id));
        try {
            await fetch(`/api/aviation/events/${encodeURIComponent(id)}/dismiss`, { method: 'POST', headers: getHeaders() });
        } catch { /* ignore */ }
    };

    if (loading || unavailable || events.length === 0) return null;
    const unreadCount = events.filter(e => !e.read_at).length;

    return (
        <section aria-label="Flight event history" className="flex flex-col gap-3 rounded-rp-card bg-rp-surface p-4 rp-shadow-rest sm:p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                    <Bell size={16} className="text-rp-ochre" aria-hidden />
                    <h2 className="text-sm font-semibold text-rp-ink">Recent flight events</h2>
                    {unreadCount > 0 ? (
                        <span className="rp-tabular rounded-full bg-rp-ink px-2 py-0.5 text-2xs font-semibold text-rp-on-ink">{unreadCount} new</span>
                    ) : null}
                </div>
                {unreadCount > 0 ? (
                    <button
                        type="button"
                        onClick={() => void markAllRead()}
                        className="inline-flex min-h-9 items-center gap-1 rounded-full bg-rp-inset px-3 text-xs font-medium text-rp-ink hover:bg-rp-line"
                    >
                        <Check size={13} aria-hidden /> Mark all read
                    </button>
                ) : null}
            </div>
            <ul className="flex flex-col divide-y divide-rp-line">
                {events.slice(0, 12).map(ev => {
                    const flightCode = (ev.instance_id?.split('|')[0] || ev.title.match(/^([A-Z0-9]{2,3}\d{1,4})\b/i)?.[1] || '').trim() || undefined;
                    return (
                        <li key={ev.id} className="flex items-start justify-between gap-3 py-2.5 text-xs">
                            <div className="flex min-w-0 flex-1 items-start gap-2.5">
                                <RpCarrierLogo identifier={flightCode} fallback={Airplane} iconClassName="text-rp-ochre" size="sm" className="mt-0.5 size-6 shrink-0 rounded-md" />
                                <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-center gap-2">
                                        <span className={cn(
                                            'size-2 shrink-0 rounded-full',
                                            ev.severity === 'bad' ? 'bg-rp-rust' : ev.severity === 'warn' ? 'bg-rp-mustard' : 'bg-rp-green'
                                        )} aria-hidden />
                                        {ev.flight_id && onSelectFlightId ? (
                                            <button
                                                type="button"
                                                onClick={() => onSelectFlightId(ev.flight_id!)}
                                                className={cn('text-left font-medium text-rp-ink hover:underline', !ev.read_at && 'font-semibold')}
                                            >
                                                {ev.title}
                                            </button>
                                ) : (
                                    <span className={cn('text-rp-ink', !ev.read_at && 'font-semibold')}>{ev.title}</span>
                                )}
                                <span className="rp-tabular text-2xs text-rp-muted">{formatDate(ev.created_at.slice(0, 10), 'short')} · {ev.created_at.slice(11, 16)} UTC</span>
                                {ev.source ? <span className="rounded-full bg-rp-inset px-2 py-0.5 text-2xs text-rp-muted">{ev.source}</span> : null}
                            </div>
                            {ev.detail ? <p className="mt-0.5 pl-4 text-rp-muted">{ev.detail}</p> : null}
                            </div>
                        </div>
                        <button
                            type="button"
                            aria-label={`Dismiss ${ev.title}`}
                            onClick={() => void dismissOne(ev.id)}
                            className="inline-flex size-9 shrink-0 items-center justify-center rounded-full text-rp-muted hover:bg-rp-inset hover:text-rp-ink"
                        >
                            <X size={14} />
                        </button>
                    </li>
                    );
                })}
            </ul>
        </section>
    );
};
