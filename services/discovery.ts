// Discover nearby (WG-06, D-21): the app side of GET /api/discover. Server only (local mode has no catalog or live
// sources); the sheet says so.
import type { DiscoveryAreaInput, DiscoveryResponse } from '../backend_files/discovery/discoveryCore.mjs';
import { dataService } from './dataService';

export type { DiscoveryResponse };
export const discoveryAvailable = () => import.meta.env.PROD || dataService.isDatabaseMode();

export async function discover(q: { lat: number; lon: number; r: number; cats?: string[]; live?: string[]; lang?: string }): Promise<DiscoveryResponse> {
    const params = new URLSearchParams({ lat: String(q.lat), lon: String(q.lon), r: String(q.r) });
    if (q.cats?.length) params.set('cats', q.cats.join(','));
    if (q.live?.length) params.set('live', q.live.join(','));
    if (q.lang) params.set('lang', q.lang);
    const token = localStorage.getItem('wandergrid_session_token');
    const res = await window.fetch(`/api/discover?${params}`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
    if (res.status === 401) window.dispatchEvent(new CustomEvent('wandergrid:unauthorized'));
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
    return body as DiscoveryResponse;
}

/** WG-07: a map view, a route or a point with routed answers (POST /api/discover/area). Repeat while `pending`. */
export async function discoverArea(q: { area: DiscoveryAreaInput; cats?: string[]; live?: string[]; lang?: string }): Promise<DiscoveryResponse> {
    const token = localStorage.getItem('wandergrid_session_token');
    const res = await window.fetch('/api/discover/area', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify(q),
    });
    if (res.status === 401) window.dispatchEvent(new CustomEvent('wandergrid:unauthorized'));
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
    return body as DiscoveryResponse;
}

/** WG-11: pedestrian legs from the route store (POST /api/proxy/routes/resolve); misses come back `pending`. */
export async function resolveRoutes(routes: Array<{ id: string; mode: 'road'; profile: string; coords: number[][] }>): Promise<Record<string, any>> {
    const token = localStorage.getItem('wandergrid_session_token');
    const res = await window.fetch('/api/proxy/routes/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: JSON.stringify({ routes }),
    });
    if (!res.ok) throw new Error(`Routes unavailable (${res.status})`);
    return (await res.json())?.results || {};
}
