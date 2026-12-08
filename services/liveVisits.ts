// The member's answers ("went", "skipped") for one trip, kept on this device so Travel mode can show them with no
// connection (WG-14, D-28). This is the read interface the offline bundle (WG-15) takes over: today it is a small
// localStorage copy next to the trip pack, written whenever the visits are loaded or answered online. Answering
// itself needs the server (offline editing, WG-16, is skipped).
import { dataService } from './mockDb';
import type { VisitRecord } from '../backend_files/places/visitCore.mjs';

const key = (memberId: string, tripId: string) =>
    `wandergrid_live_visits_v1:${dataService.isDatabaseMode() ? 'server' : 'local'}:${encodeURIComponent(memberId)}:${tripId}`;

const sessionMember = () => {
    try { return JSON.parse(localStorage.getItem('wandergrid_session_user') || 'null')?.id ?? null; } catch { return null; }
};

export interface LiveVisitStore {
    read(memberId: string, tripId: string): VisitRecord[];
    write(memberId: string, tripId: string, visits: VisitRecord[]): void;
}

export const liveVisits: LiveVisitStore = {
    read(memberId, tripId) {
        // Another account's copy is never read (account isolation, as for trip packs).
        if (!memberId || sessionMember() !== memberId) return [];
        try {
            const v = JSON.parse(localStorage.getItem(key(memberId, tripId)) || '[]');
            return Array.isArray(v) ? v.filter((x: VisitRecord) => x?.tripId === tripId) : [];
        } catch { return []; }
    },
    write(memberId, tripId, visits) {
        if (!memberId || sessionMember() !== memberId) return;
        try { localStorage.setItem(key(memberId, tripId), JSON.stringify(visits.filter(v => v.tripId === tripId))); } catch { /* full storage: the copy is a bonus */ }
    },
};
