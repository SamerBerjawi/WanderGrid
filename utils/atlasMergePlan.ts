import type { VisitedItem } from '../types';
import { planCountryCleanup, resolveCountryCode, type MergeOptions } from '../services/countryRegistry';
import { planCityCleanup, type CityMergeOptions } from '../services/cityRegistry';

/**
 * The Atlas merge as data. `buildMergePlan` runs once on the stored records and says which records survive,
 * which stored records fold into each, and which are removed; nothing else is computed while the merge is
 * applied, so a refetch in the middle of a merge can never change the plan. Pure and linear in the number of
 * records. `chunkMergePlan` cuts the plan into steps that each contain whole groups (a survivor together with
 * the records folded into it), `buildUndoChunks` turns a finished plan back into the steps that restore the
 * records as they were stored.
 */

export type MergeGroupKind = 'merge' | 'update' | 'remove';

export interface MergeGroup {
    id: string;
    kind: MergeGroupKind;
    /** The record that is written (or, for 'remove', the one that goes). */
    record: VisitedItem;
    /** The stored records behind it, the survivor first. */
    sources: VisitedItem[];
}

export interface MergePlan {
    upserts: VisitedItem[];
    deleteIds: string[];
    groups: MergeGroup[];
    /** Stored records before the merge: `before` of the plan, used for the summary and the undo. */
    storedCount: number;
    /** Records the atlas holds once the plan is applied. */
    afterCount: number;
    count: number;
}

export interface MergeChunk {
    groupIds: string[];
    upserts: VisitedItem[];
    deleteIds: string[];
}

export type MergePlanOptions = MergeOptions & CityMergeOptions;

const notesOf = (sources: VisitedItem[]) => {
    const seen = new Set<string>();
    const out: string[] = [];
    for (const s of sources) {
        const t = (s.notes || '').trim();
        if (!t) continue;
        for (const p of t.split(/\n---\n/)) {
            const clean = p.trim();
            const k = clean.toLowerCase();
            if (clean && !seen.has(k)) { seen.add(k); out.push(clean); }
        }
    }
    return out.length > 0 ? out.join('\n---\n') : undefined;
};

export const buildMergePlan = (visited: VisitedItem[] | null | undefined, options: MergePlanOptions = {}): MergePlan => {
    const stored = (visited || []).filter(v => v && v.id);
    const byId = new Map(stored.map(v => [v.id, v]));
    const countries = planCountryCleanup(stored, options);
    const cities = planCityCleanup(stored, options);

    const folds: Record<string, string[]> = { ...countries.folds, ...cities.folds };
    const deleteSet = new Set([...countries.deleteIds, ...cities.deleteIds]);
    const covered = new Set<string>();
    const groups: MergeGroup[] = [];

    const upserts = [...countries.upserts, ...cities.upserts].map(record => {
        if (record.type === 'city') {
            const foldedSources = [
                ...(byId.get(record.id) ? [byId.get(record.id)!] : []),
                ...(folds[record.id] || []).map(id => byId.get(id)).filter((s): s is VisitedItem => !!s),
            ];
            const notes = notesOf(foldedSources);
            if (notes && notes !== record.notes) return { ...record, notes };
        }
        return record;
    });

    upserts.forEach(record => {
        const sources: VisitedItem[] = [];
        const own = byId.get(record.id);
        if (own) sources.push(own);
        (folds[record.id] || []).forEach(id => { const s = byId.get(id); if (s && s !== own) sources.push(s); });
        // Records deleted without being listed as folded into this one (UK parents, renamed duplicates).
        sources.forEach(s => covered.add(s.id));
        groups.push({ id: record.id, kind: sources.length > 1 ? 'merge' : 'update', record, sources });
    });

    const upsertIds = new Set(upserts.map(u => u.id));
    const deleteIds = Array.from(deleteSet).filter(id => byId.has(id) && !upsertIds.has(id));
    deleteIds.filter(id => !covered.has(id)).forEach(id => {
        const s = byId.get(id)!;
        groups.push({ id: `remove_${id}`, kind: 'remove', record: s, sources: [s] });
    });

    const newCount = upserts.filter(u => !byId.has(u.id)).length;
    return {
        upserts, deleteIds, groups,
        storedCount: stored.length,
        afterCount: stored.length - deleteIds.length + newCount,
        count: upserts.length + deleteIds.length,
    };
};

/** Cuts a plan into steps of about `size` records. A group is never split, so a step is complete on its own. */
export const chunkMergePlan = (plan: MergePlan, size = 100): MergeChunk[] => {
    const upsertById = new Map(plan.upserts.map(u => [u.id, u]));
    const chunks: MergeChunk[] = [];
    let current: MergeChunk = { groupIds: [], upserts: [], deleteIds: [] };
    let weight = 0;
    const flush = () => {
        if (current.groupIds.length > 0) chunks.push(current);
        current = { groupIds: [], upserts: [], deleteIds: [] };
        weight = 0;
    };
    plan.groups.forEach(group => {
        const upsert = upsertById.get(group.id);
        const removes = group.kind === 'remove' ? [group.record.id] : group.sources.map(s => s.id).filter(id => id !== group.record.id && plan.deleteIds.includes(id));
        const w = (upsert ? 1 : 0) + removes.length;
        if (weight > 0 && weight + w > size) flush();
        current.groupIds.push(group.id);
        if (upsert) current.upserts.push(upsert);
        current.deleteIds.push(...removes);
        weight += w;
    });
    flush();
    return chunks;
};

export interface UndoConflict {
    recordId: string;
    name: string;
    expectedVersion?: number;
    actualVersion?: number;
    reason: string;
}

/**
 * Checks whether any surviving/merged record was modified after `buildMergePlan` ran,
 * so version-aware undo refuses silent snapshot overwrites (`ATL-10`, `AT-16`).
 */
export const detectUndoConflicts = (
    plan: MergePlan,
    done: MergeChunk[],
    currentRecords: VisitedItem[],
    expectedPostMergeVersions?: Map<string, number>,
): UndoConflict[] => {
    const currentById = new Map(currentRecords.map(r => [r.id, r]));
    const originalById = new Map<string, VisitedItem>();
    plan.groups.forEach(g => g.sources.forEach(s => originalById.set(s.id, s)));
    const mergedRecordById = new Map(plan.upserts.map(u => [u.id, u]));

    const conflicts: UndoConflict[] = [];
    for (const chunk of done) {
        for (const u of chunk.upserts) {
            const cur = currentById.get(u.id);
            const orig = originalById.get(u.id);
            if (!cur) {
                conflicts.push({ recordId: u.id, name: u.name, reason: 'Record was deleted after the merge' });
                continue;
            }
            const expectedV = expectedPostMergeVersions?.get(u.id)
                ?? (orig?.version !== undefined ? (Number(orig.version) || 0) + 1 : undefined);
            if (expectedV !== undefined && cur.version !== undefined && Number(cur.version) !== expectedV) {
                conflicts.push({
                    recordId: u.id,
                    name: cur.name || u.name,
                    expectedVersion: expectedV,
                    actualVersion: cur.version,
                    reason: `Record version changed from v${expectedV} to v${cur.version}`,
                });
                continue;
            }
            // Also detect unversioned local edits if notes/dates changed independently since the merge upsert
            const planned = mergedRecordById.get(u.id);
            if (planned && cur.updatedAt && planned.updatedAt && cur.updatedAt > planned.updatedAt) {
                conflicts.push({ recordId: u.id, name: cur.name, reason: 'Record was edited after the merge' });
            }
        }
    }
    return conflicts;
};

/**
 * Version-aware inverse merge steps:
 * - When `currentRecords` is supplied (runtime / optimistic-concurrency mode), preserves the live server `version`
 *   on surviving records so concurrent edits trigger HTTP 409 rather than silently clobbering newer changes (`ATL-10`).
 * - Deleted records restored anew omit stale versions so inserts succeed cleanly.
 */
export const buildUndoChunks = (
    plan: MergePlan,
    done: MergeChunk[],
    currentRecords?: VisitedItem[],
): MergeChunk[] => {
    const storedById = new Map<string, VisitedItem>();
    plan.groups.forEach(g => g.sources.forEach(s => storedById.set(s.id, s)));
    const currentById = currentRecords ? new Map(currentRecords.map(r => [r.id, r])) : null;

    return done.map(chunk => {
        const restore = new Map<string, VisitedItem>();
        const created: string[] = [];
        chunk.upserts.forEach(u => { if (!storedById.has(u.id)) created.push(u.id); });
        const ids = new Set<string>([...chunk.upserts.map(u => u.id), ...chunk.deleteIds]);
        ids.forEach(id => {
            const original = storedById.get(id);
            if (!original) return;
            const live = currentById?.get(id);
            if (live && live.version !== undefined) {
                restore.set(id, { ...original, version: live.version });
            } else {
                const { version: _v, ...rest } = original as VisitedItem & { version?: number };
                restore.set(id, rest as VisitedItem);
            }
        });
        return { groupIds: chunk.groupIds, upserts: Array.from(restore.values()), deleteIds: created };
    });
};

/** Review rows by country, so the drawer can show a handful of groups instead of hundreds of rows. */
export interface ReviewSection {
    key: string;
    label: string;
    code: string;
    type: 'country' | 'city';
    groups: MergeGroup[];
}

export const sectionMergeGroups = (groups: MergeGroup[], countryName: (code: string) => string): ReviewSection[] => {
    const sections = new Map<string, ReviewSection>();
    const add = (key: string, label: string, code: string, type: 'country' | 'city', g: MergeGroup) => {
        const section = sections.get(key);
        if (section) section.groups.push(g); else sections.set(key, { key, label, code, type, groups: [g] });
    };
    groups.forEach(g => {
        if (g.record.type === 'country') { add('countries', 'Countries', '', 'country', g); return; }
        const code = (g.record.countryCode || '').toUpperCase();
        const known = code && code !== 'XX' ? code : '';
        add(`city:${known || 'unknown'}`, known ? countryName(known) : 'Country not known', known, 'city', g);
    });
    const list = Array.from(sections.values());
    const rank = (s: ReviewSection) => (s.type === 'country' ? 0 : s.code ? 1 : 2);
    return list.sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label));
};

export { resolveCountryCode };
