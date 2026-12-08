// Travel journal (WG-18, D-30): the app side of /api/journal (owner-only). Server only, like planned routes: local
// demo mode has no store for it, and the trip page leaves the tab out there.
import type { JournalEntry } from '../backend_files/journal/journalCore.mjs';
import { dataService } from './dataService';

export type { JournalEntry };
export const journalAvailable = () => import.meta.env.PROD || dataService.isDatabaseMode();
export const newJournalId = () => `journal-${crypto.randomUUID()}`;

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

export const journal = {
    list: () => api<JournalEntry[]>('/journal'),
    create: (e: JournalEntry) => api<JournalEntry>('/journal', { method: 'POST', body: JSON.stringify(e) }),
    save: (e: JournalEntry) => api<JournalEntry>(`/journal/${encodeURIComponent(e.id)}`, { method: 'PUT', body: JSON.stringify(e) }),
    remove: (id: string) => api<unknown>(`/journal/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

/** Travel mode asks the trip page to open a new entry for a day (WG-14 → WG-18 quick entry). */
const QUICK_KEY = 'wandergrid_journal_new';
export const requestQuickEntry = (tripId: string, date: string) => { try { sessionStorage.setItem(QUICK_KEY, `${tripId}|${date}`); } catch { /* no session storage */ } };
export const takeQuickEntry = (tripId: string): string | null => {
    try {
        const v = sessionStorage.getItem(QUICK_KEY);
        if (!v || !v.startsWith(`${tripId}|`)) return null;
        sessionStorage.removeItem(QUICK_KEY);
        return v.slice(tripId.length + 1);
    } catch { return null; }
};
