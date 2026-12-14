// Trip Studio client (docs/TRIP_STUDIO.md, D-13). With a server it reads /api/studio; in dev local mode it answers
// from the bundled pack in the browser (services/tripStudioLocal.ts) with the same shapes, so the page is the same.
import type {
    StudioDestinationDetail, StudioDestinationsResponse, StudioDraft, StudioPackRow, StudioPlaceDetail, StudioPlaceQuery, StudioPlacesResponse, StudioBrief,
    StudioLiveResult, StudioProvider, PackDraftSummary, PackDraftDetail, PackFocus, PackPublishResult, DraftEdits, StudioAdvice, StudioForecastDay, StudioGuide, StudioSourceCredit, StudioTransitLeg, StudioLiveEvent, WikidataSearchResult,
} from '../types/tripStudio';
import { dataService } from './dataService';
import { briefQuery } from '../utils/studioDraft';
import type { PlanResponse } from '../backend_files/tripStudio/planCore.mjs';
import type { PackDocument } from '../backend_files/tripStudio/packCore.mjs';

const useServer = () => import.meta.env.PROD || dataService.isDatabaseMode();
// Local mode is dev-only: production builds drop this branch (and the bundled pack chunk) entirely.
const local = () => (import.meta.env.PROD ? Promise.reject(new Error('Local mode is not available in production')) : import('./tripStudioLocal'));

class StudioApiError extends Error {
    status: number;
    details?: string[];
    constructor(message: string, status: number, details?: string[]) { super(message); this.status = status; this.details = details; }
}

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const token = localStorage.getItem('wandergrid_session_token');
    const headers: Record<string, string> = { ...(init.body && typeof init.body === 'string' && !(init.headers as Record<string, string> | undefined)?.['Content-Type'] ? { 'Content-Type': 'application/json' } : {}), ...(init.headers as Record<string, string> | undefined) };
    if (token) headers.Authorization = `Bearer ${token}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
        const res = await window.fetch(`/api${path}`, { ...init, headers, signal: controller.signal });
        if (res.status === 401) {
            window.dispatchEvent(new CustomEvent('wandergrid-unauthorized'));
            window.dispatchEvent(new CustomEvent('wandergrid:unauthorized'));
        }
        const text = await res.text();
        let body: any = null;
        try { body = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
        if (!res.ok) throw new StudioApiError(body?.error || `Request failed (${res.status})`, res.status, body?.details);
        return body as T;
    } finally {
        clearTimeout(timer);
    }
}

const qs = (params: Record<string, string | undefined>) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') sp.set(k, v);
    const s = sp.toString();
    return s ? `?${s}` : '';
};

const placeParams = (q: StudioPlaceQuery) => ({
    destination: q.destination,
    pack: q.pack,
    q: q.q?.trim() || undefined,
    cats: q.cats?.length ? q.cats.join(',') : undefined,
    setting: q.setting,
    maxMinutes: q.maxMinutes ? String(q.maxMinutes) : undefined,
    priority: q.priority?.length ? q.priority.join(',') : undefined,
    kinds: q.kinds?.length ? q.kinds.join(',') : undefined,
    difficulty: q.difficulty?.length ? q.difficulty.join(',') : undefined,
    ids: q.ids?.length ? q.ids.join(',') : undefined,
    inSeason: q.inSeason ? '1' : undefined,
    all: q.all ? '1' : undefined,
    limit: q.limit ? String(q.limit) : undefined,
    offset: q.offset ? String(q.offset) : undefined,
    ...briefQuery(q.brief),
});

const waitForJob = async (jobId: string, onProgress?: (p: number) => void) => {
    for (let i = 0; i < 600; i++) {
        const job = await api<{ status: string; progress?: number; error?: string; result?: any }>(`/jobs/status/${encodeURIComponent(jobId)}`);
        if (typeof job.progress === 'number') onProgress?.(job.progress);
        if (job.status === 'Completed') return job.result;
        if (job.status === 'Failed') throw new Error(job.error || 'The install failed');
        await new Promise(r => setTimeout(r, i < 10 ? 300 : 1000));
    }
    throw new Error('The install is taking too long. Check Settings later.');
};

export const studio = {
    isLocal: () => !useServer(),

    async packs(): Promise<StudioPackRow[]> {
        if (!useServer()) return (await local()).localPacks();
        return (await api<{ packs: StudioPackRow[] }>('/studio/packs')).packs;
    },
    /** Installs a bundled pack (admins). Resolves when the install job finishes. */
    async installPack(id: string, onProgress?: (p: number) => void): Promise<void> {
        if (!useServer()) { await (await local()).localInstall(id); return; }
        const started = await api<{ jobId: string }>(`/studio/packs/${encodeURIComponent(id)}/install`, { method: 'POST' });
        await waitForJob(started.jobId, onProgress);
    },
    /** Uploads a pack file built with tools/trip-studio (admins). */
    async uploadPack(file: File, onProgress?: (p: number) => void): Promise<void> {
        if (!useServer()) throw new Error('Uploading a pack needs the server.');
        const started = await api<{ jobId: string }>('/studio/packs/upload', { method: 'POST', body: await file.arrayBuffer(), headers: { 'Content-Type': 'application/octet-stream' } });
        await waitForJob(started.jobId, onProgress);
    },
    /** An installed pack as a pack file (admins), to download with its credits. */
    async exportPack(id: string): Promise<PackDocument> {
        if (!useServer()) return (await local()).localExport(id);
        return api<PackDocument>(`/studio/packs/${encodeURIComponent(id)}/export`);
    },
    async removePack(id: string): Promise<void> {
        if (!useServer()) { await (await local()).localRemove(id); return; }
        await api(`/studio/packs/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },

    // --- Pack builder (WG-29, D-34; admins, server only): drafts built from open sources, reviewed, then published.
    packDrafts: {
        async list(): Promise<PackDraftSummary[]> {
            return (await api<{ drafts: PackDraftSummary[] }>('/studio/pack-drafts')).drafts;
        },
        build(req: { countries: { code: string; timezone: string }[]; voyageTitle?: string | null; title?: string | null; focus?: PackFocus; includeTrails?: boolean; natureRadiusKm?: number }): Promise<PackDraftSummary> {
            return api('/studio/pack-drafts', { method: 'POST', body: JSON.stringify(req) });
        },
        get(id: string): Promise<PackDraftDetail> {
            return api(`/studio/pack-drafts/${encodeURIComponent(id)}`);
        },
        save(id: string, change: { edits?: DraftEdits; title?: string; scope?: { countries: { code: string; timezone: string }[]; voyageTitle?: string | null; title?: string | null; focus?: PackFocus; includeTrails?: boolean; natureRadiusKm?: number } }): Promise<PackDraftDetail> {
            return api(`/studio/pack-drafts/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(change) });
        },
        async searchPlace(q: string): Promise<WikidataSearchResult[]> {
            const res = await api<{ results: WikidataSearchResult[] }>(`/studio/pack-drafts/search-place${qs({ q: q.trim() })}`);
            return res.results;
        },
        addPlace(id: string, qid: string, dest: string): Promise<PackDraftDetail> {
            return api(`/studio/pack-drafts/${encodeURIComponent(id)}/places`, { method: 'POST', body: JSON.stringify({ qid, dest }) });
        },
        rebuild(id: string, opts?: { fresh?: boolean }): Promise<PackDraftSummary> {
            return api(`/studio/pack-drafts/${encodeURIComponent(id)}/rebuild`, { method: 'POST', ...(opts?.fresh ? { body: JSON.stringify({ fresh: true }) } : {}) });
        },
        aiEnrich(id: string): Promise<PackDraftDetail> {
            return api(`/studio/pack-drafts/${encodeURIComponent(id)}/ai-enrich`, { method: 'POST' });
        },
        async cancel(id: string): Promise<void> {
            await api(`/studio/pack-drafts/${encodeURIComponent(id)}/cancel`, { method: 'POST' });
        },
        publish(id: string): Promise<PackPublishResult> {
            return api(`/studio/pack-drafts/${encodeURIComponent(id)}/publish`, { method: 'POST' });
        },
        async remove(id: string): Promise<void> {
            await api(`/studio/pack-drafts/${encodeURIComponent(id)}`, { method: 'DELETE' });
        },
    },

    async destinations(brief?: StudioBrief, pack?: string): Promise<StudioDestinationsResponse> {
        if (!useServer()) return (await local()).localDestinations(brief, pack);
        return api(`/studio/destinations${qs({ pack, ...briefQuery(brief) })}`);
    },
    async destination(id: string, year: number): Promise<StudioDestinationDetail | null> {
        if (!useServer()) return (await local()).localDestination(id, year);
        try { return await api(`/studio/destinations/${encodeURIComponent(id)}${qs({ year: String(year) })}`); } catch (e) {
            if (e instanceof StudioApiError && e.status === 404) return null;
            throw e;
        }
    },
    async places(q: StudioPlaceQuery): Promise<StudioPlacesResponse> {
        if (!useServer()) return (await local()).localPlaces(q);
        return api(`/studio/places${qs(placeParams(q))}`);
    },
    /** No-key open sources: they need the server (it fetches and caches them); local mode answers null. */
    async guide(destinationId: string): Promise<{ guide: StudioGuide | null; status?: 'ok' | 'none' | 'unavailable'; source: StudioSourceCredit } | null> {
        if (!useServer()) return null;
        return api(`/studio/destinations/${encodeURIComponent(destinationId)}/guide`);
    },
    async advice(country: string): Promise<{ advice: StudioAdvice[]; sources: StudioSourceCredit[] } | null> {
        if (!useServer()) return null;
        return api(`/studio/advice/${encodeURIComponent(country)}`);
    },
    async forecast(destinationId: string): Promise<{ forecast: { timezone: string | null; days: StudioForecastDay[] } | null; status?: 'ok' | 'none' | 'unavailable'; source: StudioSourceCredit } | null> {
        if (!useServer()) return null;
        return api(`/studio/destinations/${encodeURIComponent(destinationId)}/forecast`);
    },
    async transit(legs: { id: string; from: { lat: number; lon: number }; to: { lat: number; lon: number }; date: string; timezone?: string }[]): Promise<{ legs: StudioTransitLeg[]; source: StudioSourceCredit } | null> {
        if (!useServer() || !legs.length) return null;
        return api('/studio/transit', { method: 'POST', body: JSON.stringify({ legs }) });
    },
    async events(params: { lat: number; lon: number; start: string; end: string }): Promise<{ configured: boolean; status?: 'ok' | 'none' | 'unavailable'; events: StudioLiveEvent[]; source: StudioSourceCredit | null } | null> {
        if (!useServer()) return null;
        return api(`/studio/events${qs({ lat: String(params.lat), lon: String(params.lon), start: params.start, end: params.end })}`);
    },
    /** Phase 4: the outside sources and whether each is set up. Needs the server. */
    async providers(): Promise<StudioProvider[]> {
        if (!useServer()) return [];
        return (await api<{ providers: StudioProvider[] }>('/studio/providers')).providers;
    },
    /** Live details for one place from each source, fetched now (paid sources bill per call: only on request). */
    async livePlace(id: string): Promise<StudioLiveResult[]> {
        if (!useServer()) throw new Error('Live details need the server.');
        return (await api<{ results: StudioLiveResult[] }>(`/studio/places/${encodeURIComponent(id)}/live`)).results;
    },
    async place(id: string, brief?: StudioBrief): Promise<StudioPlaceDetail | null> {
        if (!useServer()) return (await local()).localPlace(id, brief);
        try { return await api(`/studio/places/${encodeURIComponent(id)}${qs(briefQuery(brief))}`); } catch (e) {
            if (e instanceof StudioApiError && e.status === 404) return null;
            throw e;
        }
    },

    /** The planner (phase 2): the draft as shown, planned from the installed pack. */
    async plan(body: StudioPlanRequest): Promise<PlanResponse> {
        if (!useServer()) return (await local()).localPlan(body);
        return api('/studio/plan', { method: 'POST', body: JSON.stringify(body) });
    },

    async drafts(): Promise<StudioDraft[]> {
        if (!useServer()) return (await local()).localDrafts();
        return api('/studio/drafts');
    },
    async createDraft(draft: StudioDraft): Promise<StudioDraft> {
        if (!useServer()) return (await local()).localSaveDraft(draft, true);
        return api('/studio/drafts', { method: 'POST', body: JSON.stringify(draft) });
    },
    /** Saves with the version the draft was read at: a 409 means another tab changed it (reload, then retry). */
    async saveDraft(draft: StudioDraft): Promise<StudioDraft> {
        if (!useServer()) return (await local()).localSaveDraft(draft, false);
        return api(`/studio/drafts/${encodeURIComponent(draft.id)}`, { method: 'PUT', body: JSON.stringify(draft) });
    },
    async deleteDraft(id: string): Promise<void> {
        if (!useServer()) { await (await local()).localDeleteDraft(id); return; }
        await api(`/studio/drafts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    },
};

export interface StudioPlanRequest {
    packId: string;
    brief: StudioDraft['brief'];
    destinations: { id: string; nights: number }[];
    items: { placeId: string; state: string; name?: string }[];
    pins?: { placeId: string; date: string }[];
    transferTimes?: { from: string; to: string; hours: number }[];
    year?: number;
    windows?: { from: string; to: string; nights: number; freeDates?: string[]; limit?: number };
}

export { StudioApiError };
