// Planned routes (WG-12, D-27): the app side of /api/planned-routes (owner-only) and /api/outdoor/elevation. Server
// only, like discovery: local mode has no store for them, and the sheet says so.
import type { PlannedRouteRecord } from '../backend_files/outdoor/plannedRouteCore.mjs';
import { dataService } from './dataService';

export type { PlannedRouteRecord };
export const plannedRoutesAvailable = () => import.meta.env.PROD || dataService.isDatabaseMode();

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = localStorage.getItem('wandergrid_session_token');
    const headers: Record<string, string> = init.body ? { 'Content-Type': 'application/json' } : {};
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await window.fetch(`/api${path}`, { ...init, headers });
    if (res.status === 401) window.dispatchEvent(new CustomEvent('wandergrid:unauthorized'));
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
    return body as T;
}

export const plannedRoutes = {
    list: () => api<PlannedRouteRecord[]>('/planned-routes'),
    create: (r: PlannedRouteRecord) => api<PlannedRouteRecord>('/planned-routes', { method: 'POST', body: JSON.stringify(r) }),
    save: (r: PlannedRouteRecord) => api<PlannedRouteRecord>(`/planned-routes/${encodeURIComponent(r.id)}`, { method: 'PUT', body: JSON.stringify(r) }),
    remove: (id: string) => api<unknown>(`/planned-routes/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    /** Heights for [lat, lon] points (at most 1000), with how the lookup went. */
    elevation: (points: Array<[number, number]>) => api<{ elevations: Array<number | null>; status: 'ok' | 'quota' | 'error'; attribution: string }>('/outdoor/elevation', { method: 'POST', body: JSON.stringify({ points }) }),
};
