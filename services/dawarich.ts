// Dawarich location history (WG-20, D-31): the member's own connection and per-trip recorded tracks. Server only.
import type { RecordedTrack, Stop } from '../backend_files/dawarich/locationCore.mjs';
import { dataService } from './dataService';

export const dawarichAvailable = () => import.meta.env.PROD || dataService.isDatabaseMode();

export interface DawarichLink { connected: boolean; url?: string; zones?: Array<{ lat: number; lon: number; radiusM: number }>; stopRadiusM?: number; stopMinutes?: number; connectedAt?: string; allowedHosts: string[] }
export interface TripTrack extends RecordedTrack { id: string; tripId: string; instance: string; syncedAt: string; truncated: boolean; rejected: string[]; stops: Stop[]; settings: { stopRadiusM: number; stopMinutes: number; zones: number } }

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
const json = (method: string, body?: unknown): RequestInit => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });
const trip = (id: string) => `/dawarich/trips/${encodeURIComponent(id)}`;

export const dawarich = {
    link: () => api<DawarichLink>('/dawarich/link'),
    connect: (body: { url: string; apiKey?: string; zonesText?: string; stopRadiusM?: number; stopMinutes?: number }) => api<DawarichLink>('/dawarich/link', json('PUT', body)),
    disconnect: () => api<{ connected: false; deletedTracks: number }>('/dawarich/link', json('DELETE')),
    track: (tripId: string) => api<{ track: TripTrack | null }>(trip(tripId)),
    sync: (tripId: string) => api<{ track: TripTrack }>(`${trip(tripId)}/sync`, json('POST', {})),
    reject: (tripId: string, stopKey: string) => api<{ track: TripTrack }>(`${trip(tripId)}/reject`, json('POST', { stopKey })),
    remove: (tripId: string) => api<{ deleted: boolean }>(trip(tripId), json('DELETE')),
    /** Admins: allow an instance for the workspace (adds its host to `dawarichHosts`). */
    allowHost: async (host: string, current: string[]) => api('/settings', json('PATCH', { dawarichHosts: [...new Set([...current, host.toLowerCase()])] })),
};
