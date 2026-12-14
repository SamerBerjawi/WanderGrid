// Trip Studio in dev local mode (VITE_LOCAL_MODE=true): the bundled packs are read in the browser and answered with
// the same shapes and the same core functions as the server (backend_files/tripStudio/routes.js). Installs and drafts
// live in localStorage. Production builds never load this file (services/tripStudio.ts).
import * as core from '../backend_files/tripStudio/packCore.mjs';
import { planResponse } from '../backend_files/tripStudio/planCore.mjs';
import type { PlanResponse } from '../backend_files/tripStudio/planCore.mjs';
import type { PackDocument, Place, Season } from '../backend_files/tripStudio/packCore.mjs';
import type {
    StudioBrief, StudioDestinationDetail, StudioDestinationsResponse, StudioDraft, StudioPackRow, StudioPlaceDetail, StudioPlaceQuery, StudioPlacesResponse,
} from '../types/tripStudio';
import { briefQuery } from '../utils/studioDraft';

const INSTALLED_KEY = 'wandergrid_studio_packs';
const DRAFTS_KEY = 'wandergrid_studio_drafts';
const bundled = import.meta.glob<PackDocument>('../backend_files/tripStudio/packs/*.json', { import: 'default' });
const idOfPath = (p: string) => p.split('/').pop()!.replace(/\.json$/, '');

const readJson = <T,>(key: string, fallback: T): T => {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) as T : fallback; } catch { return fallback; }
};
const writeJson = (key: string, value: unknown) => localStorage.setItem(key, JSON.stringify(value));
const installed = () => readJson<Record<string, { version: string; installedAt: string }>>(INSTALLED_KEY, {});

const cache = new Map<string, PackDocument>();
const loadPack = async (id: string): Promise<PackDocument | null> => {
    if (cache.has(id)) return cache.get(id)!;
    const entry = Object.entries(bundled).find(([p]) => idOfPath(p) === id);
    if (!entry) return null;
    const doc = await entry[1]();
    cache.set(id, doc);
    return doc;
};
const installedPacks = async () => {
    const out: PackDocument[] = [];
    for (const id of Object.keys(installed())) { const d = await loadPack(id); if (d) out.push(d); }
    return out;
};
const thisYear = () => new Date().getFullYear();

export async function localPacks(): Promise<StudioPackRow[]> {
    const inst = installed();
    const rows: StudioPackRow[] = [];
    for (const path of Object.keys(bundled).sort()) {
        const id = idOfPath(path);
        const doc = await loadPack(id);
        const check = doc ? core.validatePack(doc) : null;
        const mine = inst[id];
        const stale = !!(mine && doc && doc.pack.version > mine.version);
        rows.push({
            id, bundled: true, bundledVersion: doc?.pack.version ?? null,
            status: mine ? (stale ? 'stale' : 'ready') : 'not-installed',
            installed: mine ? { version: mine.version, checksum: '', bytes: 0, origin: 'bundled', installedAt: mine.installedAt, installedBy: null } : null,
            error: null, warnings: check?.warnings.slice(0, 20) || [], manifest: check?.manifest || null,
        });
    }
    return rows;
}

export async function localInstall(id: string) {
    const doc = await loadPack(id);
    if (!doc) throw new Error('No bundled pack with that id');
    const check = core.validatePack(doc);
    if (!check.ok) throw new Error(`The pack is not valid: ${check.errors.slice(0, 3).join('; ')}`);
    writeJson(INSTALLED_KEY, { ...installed(), [id]: { version: doc.pack.version, installedAt: new Date().toISOString() } });
}

export async function localExport(id: string): Promise<PackDocument> {
    if (!installed()[id]) throw new Error('Pack not installed');
    const doc = await loadPack(id);
    if (!doc) throw new Error('No bundled pack with that id');
    return doc;
}

export async function localRemove(id: string) {
    const next = installed();
    delete next[id];
    writeJson(INSTALLED_KEY, next);
}

export async function localDestinations(brief?: StudioBrief, pack?: string): Promise<StudioDestinationsResponse> {
    const packs = (await installedPacks()).filter(p => !pack || p.pack.id === pack);
    const when = core.whenOf(briefQuery(brief), thisYear());
    const destinations = packs.flatMap(p => {
        const seasons = p.seasons || [];
        return core.filterDestinations(p.destinations).map(d => core.destinationCard(d, {
            climate: (p.climate || []).find(c => c.destinationId === d.id) || null,
            seasons,
            placeCount: p.places.filter(x => x.destinationId === d.id).length,
            when,
        }));
    });
    return { packs: packs.map(p => ({ id: p.pack.id, version: p.pack.version, title: p.pack.title, coverage: p.pack.coverage })), destinations };
}

const packOf = async (recordId: string) => {
    const id = recordId.split(':')[0];
    return installed()[id] ? loadPack(id) : null;
};

export async function localDestination(id: string, year: number): Promise<StudioDestinationDetail | null> {
    const p = await packOf(id);
    const d = p?.destinations.find(x => x.id === id);
    if (!p || !d) return null;
    const seasons = (p.seasons || []).filter(s => s.destinationIds.includes(id)).sort((a, b) => (a.id < b.id ? -1 : 1));
    return { destination: d, climate: (p.climate || []).find(c => c.destinationId === id) || null, seasons, seasonMonths: core.seasonMonths(seasons, year), year, sources: p.pack.sources };
}

export async function localPlaces(q: StudioPlaceQuery): Promise<StudioPlacesResponse> {
    const packs = (await installedPacks()).filter(p => !q.pack || p.pack.id === q.pack);
    const places: Place[] = packs.flatMap(p => p.places).filter(p => (!q.destination || p.destinationId === q.destination) && (!q.ids?.length || q.ids.includes(p.id)));
    const seasons = new Map<string, Season>(packs.flatMap(p => p.seasons || []).map(s => [s.id, s]));
    const filtered = core.filterPlaces(places, seasons, {
        q: q.q, categories: q.cats, setting: q.setting, maxMinutes: q.maxMinutes, priorities: q.priority, kinds: q.kinds,
        difficulties: q.difficulty,
        when: core.whenOf(briefQuery(q.brief), thisYear()), inSeasonOnly: q.inSeason, includeOutOfSeason: q.all || !!q.ids?.length,
    });
    const limit = Math.min(60, q.limit || 24);
    const offset = q.offset || 0;
    return { total: filtered.length, offset, limit, places: filtered.slice(offset, offset + limit).map(x => core.placeCard(x.place, x.fit)) };
}

export async function localPlace(id: string, brief?: StudioBrief): Promise<StudioPlaceDetail | null> {
    const p = await packOf(id);
    const place = p?.places.find(x => x.id === id);
    if (!p || !place) return null;
    const ids = new Set([...(place.seasons || []), ...(place.events || [])]);
    const seasons = (p.seasons || []).filter(s => ids.has(s.id));
    return {
        place,
        fit: core.placeSeasonFit(place, new Map(seasons.map(s => [s.id, s])), core.whenOf(briefQuery(brief), thisYear())),
        seasons,
        sources: core.sourcesUsedBy(place, seasons, p.pack.sources),
        pack: { id: p.pack.id, version: p.pack.version },
        countryCode: p.destinations.find(d => d.id === place.destinationId)?.countryCode ?? null,
    };
}

export async function localDrafts(): Promise<StudioDraft[]> {
    return readJson<StudioDraft[]>(DRAFTS_KEY, []).sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''));
}

export async function localSaveDraft(draft: StudioDraft, create: boolean): Promise<StudioDraft> {
    const list = readJson<StudioDraft[]>(DRAFTS_KEY, []);
    const existing = list.find(d => d.id === draft.id);
    if (create && existing) throw Object.assign(new Error('A draft with this id exists'), { status: 409 });
    if (!create && !existing) throw Object.assign(new Error('Draft not found'), { status: 404 });
    if (!create && existing && draft.version !== undefined && existing.version !== draft.version) throw Object.assign(new Error('This draft changed in another tab'), { status: 409 });
    const now = new Date().toISOString();
    const saved: StudioDraft = { ...draft, version: (existing?.version || 0) + 1, createdAt: existing?.createdAt || now, updatedAt: now };
    writeJson(DRAFTS_KEY, existing ? list.map(d => (d.id === draft.id ? saved : d)) : [...list, saved]);
    return saved;
}

export async function localDeleteDraft(id: string) {
    writeJson(DRAFTS_KEY, readJson<StudioDraft[]>(DRAFTS_KEY, []).filter(d => d.id !== id));
}

export async function localPlan(body: { packId: string }): Promise<PlanResponse> {
    if (!installed()[body.packId]) throw new Error('Pack not installed');
    const doc = await loadPack(body.packId);
    if (!doc) throw new Error('Pack not installed');
    return { ...planResponse(body, { destinations: doc.destinations, places: doc.places, seasons: doc.seasons || [], climate: doc.climate || [] }, { year: thisYear(), travelModes: doc.pack.travel }), pack: { id: doc.pack.id, version: doc.pack.version } };
}
