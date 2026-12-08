import React, { useCallback, useEffect, useState } from 'react';
import { Broadcast, Pause, Play, ArrowsClockwise } from '../../ui/hugeicons';
import { RpChip, RpSection, RpSheet } from '../ui';
import { cn } from '../../../utils/cn';

/**
 * Aviation Provider Control Center & Background Monitor Dashboard (`DATA-08`):
 * Exposes live adapter state, licensing/restrictions, daily & monthly quota usage, paid-provider
 * toggles (default OFF), and active PostgreSQL flight monitors under Settings > Integrations.
 */

interface ProviderStatus {
    id: string;
    name: string;
    tier: string;
    isPaid: boolean;
    enabled: boolean;
    state: 'available' | 'degraded' | 'exhausted' | 'blocked' | 'disabled' | 'unconfigured';
    reason?: string;
    license: string;
    maxDaily: number | null;
    maxMonthly: number | null;
    dayUsed: number;
    monthUsed: number;
    estimatedMonthCostUnits: number;
}

interface MonitorRow {
    instance_id: string;
    flight_number: string;
    departure_date: string;
    origin?: string;
    destination?: string;
    status: string;
    next_check_at?: string;
    last_provider?: string;
    paused: boolean;
}

const STATE_TONE: Record<ProviderStatus['state'], string> = {
    available: 'bg-rp-green/15 text-rp-green',
    degraded: 'bg-rp-mustard/25 text-rp-on-mustard',
    exhausted: 'bg-rp-rust/15 text-rp-rust',
    blocked: 'bg-rp-rust/15 text-rp-rust',
    disabled: 'bg-rp-inset text-rp-muted',
    unconfigured: 'bg-rp-inset text-rp-muted',
};

const getHeaders = (json = false): Record<string, string> => {
    const headers: Record<string, string> = {};
    if (json) headers['Content-Type'] = 'application/json';
    try {
        const tok = localStorage.getItem('wandergrid_session_token');
        if (tok) headers.Authorization = `Bearer ${tok}`;
    } catch { /* ignore */ }
    return headers;
};

export const AviationProvidersSheet: React.FC<{
    open: boolean;
    isAdmin: boolean;
    onClose: () => void;
}> = ({ open, isAdmin, onClose }) => {
    const [providers, setProviders] = useState<ProviderStatus[]>([]);
    const [monitors, setMonitors] = useState<MonitorRow[]>([]);
    const [loading, setLoading] = useState(false);

    const loadAll = useCallback(async () => {
        if (!open) return;
        setLoading(true);
        try {
            const [pRes, mRes] = await Promise.all([
                fetch('/api/aviation/providers', { headers: getHeaders() }),
                fetch('/api/aviation/monitors', { headers: getHeaders() }),
            ]);
            if (pRes.ok) {
                const body = await pRes.json() as { providers?: ProviderStatus[] };
                setProviders(body.providers || []);
            }
            if (mRes.ok) {
                const body = await mRes.json() as { monitors?: MonitorRow[] };
                setMonitors(body.monitors || []);
            }
        } finally {
            setLoading(false);
        }
    }, [open]);

    useEffect(() => { void loadAll(); }, [loadAll]);

    const toggleProvider = async (p: ProviderStatus) => {
        if (!isAdmin) return;
        const res = await fetch(`/api/aviation/providers/${encodeURIComponent(p.id)}`, {
            method: 'PATCH',
            headers: getHeaders(true),
            body: JSON.stringify({ enabled: !p.enabled }),
        });
        if (res.ok) await loadAll();
    };

    const toggleMonitorPause = async (m: MonitorRow) => {
        const res = await fetch(`/api/aviation/monitors/${encodeURIComponent(m.instance_id)}`, {
            method: 'PATCH',
            headers: getHeaders(true),
            body: JSON.stringify({ paused: !m.paused }),
        });
        if (res.ok) await loadAll();
    };

    const triggerCheck = async (m: MonitorRow) => {
        const res = await fetch(`/api/aviation/monitors/${encodeURIComponent(m.instance_id)}/check`, {
            method: 'POST',
            headers: getHeaders(),
        });
        if (res.ok) await loadAll();
    };

    return (
        <RpSheet open={open} onClose={onClose} title="Aviation Intelligence & Monitors" subtitle="Source policies, quotas, and durable background checks">
            <div className="flex flex-col gap-5">
                <RpSection title={`Sources (${providers.length})`} icon={Broadcast}>
                    {loading && providers.length === 0 ? (
                        <p className="py-3 text-xs text-rp-muted">Loading provider registry…</p>
                    ) : (
                        <ul className="flex flex-col divide-y divide-rp-line">
                            {providers.map(p => (
                                <li key={p.id} className="flex flex-col gap-1.5 py-3 text-xs">
                                    <div className="flex items-center justify-between gap-2">
                                        <span className="font-semibold text-rp-ink">{p.name}</span>
                                        <span className="flex items-center gap-2">
                                            <span className={cn('rounded-full px-2 py-0.5 text-2xs font-semibold capitalize', STATE_TONE[p.state])}>
                                                {p.state}
                                            </span>
                                            {isAdmin ? (
                                                <RpChip selected={p.enabled} onClick={() => void toggleProvider(p)}>
                                                    {p.enabled ? 'Enabled' : 'Disabled'}
                                                </RpChip>
                                            ) : null}
                                        </span>
                                    </div>
                                    <p className="text-rp-muted">{p.license}</p>
                                    <p className="rp-tabular text-2xs text-rp-muted">
                                        Today: {p.dayUsed}{p.maxDaily != null ? `/${p.maxDaily}` : ''} calls · Month: {p.monthUsed}{p.maxMonthly != null ? `/${p.maxMonthly}` : ''} · Cost units: {p.estimatedMonthCostUnits}
                                        {p.reason ? ` · ${p.reason}` : ''}
                                    </p>
                                </li>
                            ))}
                        </ul>
                    )}
                </RpSection>

                <RpSection title={`Active background monitors (${monitors.length})`} icon={ArrowsClockwise}>
                    {monitors.length === 0 ? (
                        <p className="py-2 text-xs text-rp-muted">No active background flight monitors scheduled yet.</p>
                    ) : (
                        <ul className="flex flex-col divide-y divide-rp-line">
                            {monitors.slice(0, 25).map(m => (
                                <li key={m.instance_id} className="flex items-center justify-between gap-2 py-2.5 text-xs">
                                    <div className="min-w-0">
                                        <p className="rp-tabular truncate font-semibold text-rp-ink">
                                            {m.flight_number} · {m.origin || '—'} → {m.destination || '—'} ({m.departure_date})
                                        </p>
                                        <p className="rp-tabular text-2xs text-rp-muted">
                                            {m.paused ? 'Paused' : m.status}{m.last_provider ? ` · via ${m.last_provider}` : ''}{m.next_check_at ? ` · next ${m.next_check_at.slice(0, 16).replace('T', ' ')}Z` : ''}
                                        </p>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                        <button type="button" onClick={() => void toggleMonitorPause(m)} aria-label={m.paused ? 'Resume monitor' : 'Pause monitor'} className="inline-flex size-9 items-center justify-center rounded-full bg-rp-inset text-rp-ink hover:bg-rp-line">
                                            {m.paused ? <Play size={14} /> : <Pause size={14} />}
                                        </button>
                                        <button type="button" onClick={() => void triggerCheck(m)} aria-label="Check flight now" className="inline-flex size-9 items-center justify-center rounded-full bg-rp-inset text-rp-ink hover:bg-rp-line">
                                            <ArrowsClockwise size={14} />
                                        </button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    )}
                </RpSection>
            </div>
        </RpSheet>
    );
};
