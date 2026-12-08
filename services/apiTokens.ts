// Personal API tokens (WG-01, D-20): list, make and revoke your own. Server only; local mode has no API.
import type { ApiScope, ApiTokenInfo } from '../backend_files/platform/apiCore.mjs';

export type { ApiScope, ApiTokenInfo };
export interface NewApiToken extends ApiTokenInfo { token: string }

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const session = localStorage.getItem('wandergrid_session_token');
    const headers: Record<string, string> = init.body ? { 'Content-Type': 'application/json' } : {};
    if (session) headers.Authorization = `Bearer ${session}`;
    const res = await window.fetch(`/api${path}`, { ...init, headers });
    if (res.status === 401) window.dispatchEvent(new CustomEvent('wandergrid:unauthorized'));
    const text = await res.text();
    let body: any = null;
    try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
    return body as T;
}

export const listApiTokens = () => call<ApiTokenInfo[]>('/api-tokens');
export const createApiToken = (name: string, scopes: ApiScope[], expiresInDays: number) =>
    call<NewApiToken>('/api-tokens', { method: 'POST', body: JSON.stringify({ name, scopes, expiresInDays }) });
export const revokeApiToken = (id: string) => call<ApiTokenInfo>(`/api-tokens/${encodeURIComponent(id)}`, { method: 'DELETE' });
/** The OpenAPI document, for saving as a file. */
export const fetchOpenApi = () => call<object>('/v1/openapi.json');
