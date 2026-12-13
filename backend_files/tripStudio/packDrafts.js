'use strict';
// Trip Studio pack drafts built in the app (WG-29, decision D-34; docs/TRIP_STUDIO.md section 13).
//
// An admin starts a build for a country or a Wikivoyage region; a background job reads the open sources
// (packSources.js), applies the rules (packRulesCore.mjs) and stores a draft. The admin reviews it, edits it (switch
// off, rename, rewrite a summary, change nights, durations or priority, add a place by its Wikidata id, add a season
// with its source), rebuilds it from fresh sources without losing those edits, and publishes it: the draft is built
// into a pack (packBuildCore.mjs) and installed through the same path as an uploaded pack. Drafts are admin-only,
// stored in `studio_pack_drafts`, and kept in backups. Members only ever see published packs.
const crypto = require('crypto');
const { createMirrors } = require('../overpassMirrors');
const { createPackSources, gatherDraft, SourceError, OVERPASS_MIRRORS, QLEVER_OSM } = require('./packSources');

const draftCore = import('./packDraftCore.mjs');
const buildCore = import('./packBuildCore.mjs');
const rulesCore = import('./packRulesCore.mjs');
const tier2Core = import('./tier2Core.mjs');

const DRAFT_ID = /^pd-[a-f0-9-]{36}$/;
const MAX_DRAFTS = 30;
/** Swapped by tests for a fake network and clock. */
const state = { fetch: (...a) => globalThis.fetch(...a), sleep: (ms) => new Promise(r => setTimeout(r, ms)), now: () => Date.now() };

const isTimeZone = (tz) => {
    if (typeof tz !== 'string' || !/^[A-Za-z_]+\/[A-Za-z_\-/]+$/.test(tz)) return false;
    try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; }
};
const today = () => new Date(state.now()).toISOString().slice(0, 10);

module.exports = function registerPackDraftRoutes(app, { pool, sendError, requireAdmin, HttpError, installPack, bundledIds, workspaceSecret = null, logger }) {
    const running = new Map(); // draftId -> AbortController
    const liveProgress = new Map(); // draftId -> { step, done, total }
    const overpassMirrors = createMirrors(OVERPASS_MIRRORS, { now: () => state.now() });
    const qleverMirrors = createMirrors([QLEVER_OSM], { now: () => state.now() });

    const readDraft = async (id) => (await pool.query('SELECT data FROM studio_pack_drafts WHERE id = $1', [id])).rows[0]?.data || null;
    const writeDraft = (draft) => pool.query(
        'INSERT INTO studio_pack_drafts (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = $2',
        [draft.id, JSON.stringify({ ...draft, updatedAt: new Date(state.now()).toISOString() })],
    );
    const listDrafts = async () => (await pool.query('SELECT data FROM studio_pack_drafts')).rows.map(r => r.data);

    /** What a draft builds into now: the pack document, its check, and the edits as applied. */
    const preview = async (draft, { version } = {}) => {
        if (!draft.gathered) return null;
        const dc = await draftCore;
        const bc = await buildCore;
        const { curated, seasons } = dc.applyEdits(draft.gathered.curated, draft.edits || {});
        const retrieved = draft.gathered.wikidata.retrieved;
        const packJson = dc.draftManifest(draft, { version: version || dc.nextVersion(today(), null), retrieved });
        const rows = [...draft.gathered.wikidata.rows, ...(draft.gathered.extraRows || []).filter(r => !draft.gathered.wikidata.rows.some(x => x[0] === r[0]))];
        try {
            const out = bc.buildPack({ packJson, curated, seasons, wikidata: { ...draft.gathered.wikidata, rows }, climate: draft.gathered.climate, hours: draft.gathered.hours });
            return { ...out, curated };
        } catch (err) {
            return { doc: null, json: null, result: { ok: false, errors: [String(err.message)], warnings: [], counts: null }, droppedImages: [], curated };
        }
    };

    /** The draft as the review screen reads it: its state, the rules' report, and what it would publish. */
    const present = async (draft, { full = false } = {}) => {
        const base = {
            id: draft.id, packId: draft.packId, title: draft.title, scope: draft.scope, status: draft.status,
            progress: draft.status === 'building' ? (liveProgress.get(draft.id) || draft.progress || null) : (draft.progress || null),
            error: draft.error || null, warnings: draft.warnings || [],
            climateMissing: draft.gathered?.climateMissing || [], createdAt: draft.createdAt, updatedAt: draft.updatedAt,
            builtAt: draft.builtAt || null, published: draft.published || null, changes: draft.changes || null,
        };
        if (!full) {
            return { ...base, counts: draft.gathered ? { destinations: draft.gathered.curated.destinations.length, places: draft.gathered.curated.activities.length } : null };
        }
        const p = await preview(draft);
        const aiAvailable = Boolean(workspaceSecret && await workspaceSecret('geminiApiKey').catch(() => ''));
        return {
            ...base,
            edits: draft.edits || {},
            aiAvailable,
            gathered: draft.gathered ? { curated: draft.gathered.curated, report: draft.gathered.report } : null,
            pack: p?.doc ? { destinations: p.doc.destinations, places: p.doc.places, seasons: p.doc.seasons, climate: p.doc.climate.map(c => c.destinationId) } : null,
            check: p ? { ok: p.result.ok, errors: p.result.errors.slice(0, 20), warnings: p.result.warnings.slice(0, 20), counts: p.result.counts, droppedImages: p.droppedImages } : null,
        };
    };

    /** What changed between two gathered sets (for "Rebuild"): places and destinations added and removed, hours changed. */
    const changesBetween = (before, after) => {
        if (!before) return null;
        const ids = (c, t) => new Set(c.curated[t].map(x => x.qid || x.id));
        const added = (t) => [...ids(after, t)].filter(q => !ids(before, t).has(q));
        const removed = (t) => [...ids(before, t)].filter(q => !ids(after, t).has(q));
        const hoursChanged = Object.keys({ ...before.hours.hours, ...after.hours.hours }).filter(q => before.hours.hours[q]?.osm !== after.hours.hours[q]?.osm);
        return { destinationsAdded: added('destinations'), destinationsRemoved: removed('destinations'), placesAdded: added('activities'), placesRemoved: removed('activities'), hoursChanged };
    };

    /** Runs the sources and rules for a draft in the background; the draft row carries step state and live progress stays in RAM. */
    const startBuild = (draft, { fresh = false } = {}) => {
        const ctrl = new AbortController();
        running.set(draft.id, ctrl);
        let lastPersistedStep = draft.progress?.step || null;
        let latestCheckpoint = fresh ? null : (draft.checkpoint || null);
        // Progress writes are not awaited by the build, so they are chained and the final write waits for them: on a
        // real database a late progress write would otherwise land after the result and leave the draft "building".
        let progressWrite = Promise.resolve();
        let finished = false;
        const settle = async () => { finished = true; await progressWrite; };
        (async () => {
            const previous = draft.gathered || null;
            const geoapifyKey = workspaceSecret ? await workspaceSecret('geoapifyApiKey').catch(() => '') : '';
            const src = createPackSources({
                fetchImpl: (...a) => state.fetch(...a),
                sleep: (ms) => state.sleep(ms),
                now: () => state.now(),
                overpassMirrors,
                qleverMirrors,
                geoapifyKey,
            });
            try {
                const g = await gatherDraft(src, draft.scope, {
                    signal: ctrl.signal,
                    climate: previous?.climateByQid || {},
                    checkpoint: latestCheckpoint,
                    onCheckpoint: (cp) => { latestCheckpoint = cp; },
                    onProgress: (step, done, total) => {
                        liveProgress.set(draft.id, { step, done, total });
                        if (step === lastPersistedStep) return;
                        lastPersistedStep = step;
                        const cpSnap = latestCheckpoint;
                        progressWrite = progressWrite.then(() => (finished ? null : writeDraft({ ...draft, status: 'building', progress: { step, done, total }, checkpoint: cpSnap }))).catch(() => {});
                    },
                });
                await settle();
                const gathered = { curated: g.curated, report: g.report, wikidata: g.wikidata, hours: g.hours, climate: g.climate, climateByQid: g.climateByQid, climateMissing: g.climateMissing, extraRows: previous?.extraRows || [] };
                const current = (await readDraft(draft.id)) || draft;
                await writeDraft({ ...current, scope: g.scope, status: 'ready', progress: null, checkpoint: null, error: null, warnings: g.warnings, gathered, builtAt: new Date(state.now()).toISOString(), changes: changesBetween(previous, gathered), requests: src.requests() });
            } catch (err) {
                await settle();
                const current = (await readDraft(draft.id)) || draft;
                const cancelled = ctrl.signal.aborted;
                await writeDraft({
                    ...current, progress: null,
                    checkpoint: latestCheckpoint,
                    status: cancelled ? 'cancelled' : 'failed',
                    // A rebuild that fails keeps the draft it had: only the error is new.
                    error: cancelled ? null : (err instanceof SourceError ? err.message : `The build stopped: ${String(err.message).slice(0, 200)}`),
                }).catch(() => {});
                if (!cancelled) {
                    const detail = {
                        draftId: draft.id,
                        packId: draft.packId,
                        step: liveProgress.get(draft.id)?.step || draft.progress?.step || null,
                        host: err?.host || null,
                        status: err?.status || null,
                        code: err?.code || null,
                        cause: err?.cause ? `${err.cause.name || 'Error'}: ${err.cause.message || err.cause}` : null,
                    };
                    if (logger?.error) logger.error(`Pack builder failed: ${err.message}`, err, detail);
                    else console.error('Pack builder failed:', err.message, detail);
                }
            } finally {
                liveProgress.delete(draft.id);
                running.delete(draft.id);
            }
        })();
    };

    // A build that was running when the server stopped will never finish.
    const recoverInterrupted = async () => {
        try {
            for (const d of await listDrafts()) {
                if (d.status === 'building' && !running.has(d.id)) await writeDraft({ ...d, status: 'failed', progress: null, error: 'The build was interrupted (the server restarted). Build again.' });
            }
        } catch (err) {
            if (!/studio_pack_drafts/.test(String(err.message))) console.error('Pack builder: could not check interrupted builds', err.message);
        }
    };

    const fail = (res, err, msg) => {
        if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
        return sendError(res, err, 500, msg);
    };
    const load = async (req) => {
        if (!DRAFT_ID.test(req.params.id)) throw new HttpError(404, 'Draft not found');
        const d = await readDraft(req.params.id);
        if (!d) throw new HttpError(404, 'Draft not found');
        return d;
    };

    app.get('/api/studio/pack-drafts', requireAdmin, async (req, res) => {
        try {
            const drafts = (await listDrafts()).sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
            res.json({ drafts: await Promise.all(drafts.map(d => present(d))) });
        } catch (err) { fail(res, err, 'Failed to list pack drafts'); }
    });

    app.post('/api/studio/pack-drafts', requireAdmin, async (req, res) => {
        try {
            const dc = await draftCore;
            const { scope, error } = dc.readBuildRequest(req.body, { isTimeZone });
            if (error) return res.status(400).json({ error });
            const drafts = await listDrafts();
            if (drafts.some(d => d.status === 'building')) return res.status(409).json({ error: 'A pack is already being built. Wait for it or cancel it.' });
            if (drafts.length >= MAX_DRAFTS) return res.status(409).json({ error: `There are ${MAX_DRAFTS} drafts. Delete one first.` });
            const { rows } = await pool.query('SELECT id FROM catalog_packs');
            const taken = [...bundledIds(), ...rows.map(r => r.id), ...drafts.map(d => d.packId)];
            const now = new Date(state.now()).toISOString();
            const draft = {
                id: `pd-${crypto.randomUUID()}`, packId: dc.packIdFor(scope, taken), title: scope.title || scope.voyageTitle || null, scope,
                status: 'building', progress: { step: 'countries', done: 0, total: 1 }, error: null, warnings: [],
                edits: {}, gathered: null, createdAt: now, createdBy: req.user?.id || null, published: null,
            };
            await writeDraft(draft);
            startBuild(draft);
            res.status(202).json(await present(draft));
        } catch (err) { fail(res, err, 'Failed to start the build'); }
    });

    app.get('/api/studio/pack-drafts/search-place', requireAdmin, async (req, res) => {
        try {
            const q = String(req.query.q || '').trim();
            if (q.length < 2) return res.json({ results: [] });
            const src = createPackSources({ fetchImpl: (...a) => state.fetch(...a), sleep: (ms) => state.sleep(ms), now: () => state.now() });
            const results = await src.searchEntities(q, { language: 'en', limit: 8 });
            res.json({ results });
        } catch (err) {
            if (err instanceof SourceError) return res.status(502).json({ error: err.message });
            fail(res, err, 'Failed to search Wikidata');
        }
    });

    app.get('/api/studio/pack-drafts/:id', requireAdmin, async (req, res) => {
        try { res.json(await present(await load(req), { full: true })); } catch (err) { fail(res, err, 'Failed to read the draft'); }
    });

    app.patch('/api/studio/pack-drafts/:id', requireAdmin, async (req, res) => {
        try {
            const d = await load(req);
            const dc = await draftCore;
            let next = { ...d };
            if (req.body?.scope !== undefined) {
                if (d.gathered || d.status === 'building') return res.status(409).json({ error: 'Scope can only be edited before a draft has been built' });
                const { scope, error } = dc.readBuildRequest(req.body.scope, { isTimeZone });
                if (error) return res.status(400).json({ error });
                next.scope = scope;
                next.title = scope.title || scope.voyageTitle || null;
                next.checkpoint = null;
                next.error = null;
            }
            if (req.body?.edits !== undefined || req.body?.scope === undefined) {
                const edits = req.body?.edits;
                const problem = dc.editsProblem(edits);
                if (problem) return res.status(400).json({ error: problem });
                // Added places are made by the server (POST .../places); a client may keep or drop them, not invent them.
                const known = new Map((d.edits?.added || []).map(a => [a.id, a]));
                if ((edits.added || []).some(a => !known.has(a.id) || known.get(a.id).qid !== a.qid)) return res.status(400).json({ error: 'added: add places through the add-place request' });
                next.edits = { ...edits, added: (edits.added || []).map(a => known.get(a.id)) };
            }
            if (req.body?.title !== undefined) {
                const t = String(req.body.title || '').trim();
                if (!t || t.length > 120 || /[<>]/.test(t)) return res.status(400).json({ error: 'The title is not valid' });
                next.title = t;
            }
            await writeDraft(next);
            res.json(await present(await readDraft(d.id), { full: true }));
        } catch (err) { fail(res, err, 'Failed to save the edits'); }
    });

    // Adds a place by its Wikidata id to one destination: read now from Wikidata/Wikipedia/Commons, with the same tables
    // as the rules where its class is known.
    app.post('/api/studio/pack-drafts/:id/places', requireAdmin, async (req, res) => {
        try {
            const d = await load(req);
            if (!d.gathered) return res.status(409).json({ error: 'The draft has not been built yet' });
            const qid = String(req.body?.qid || '').trim().toUpperCase();
            const dest = String(req.body?.dest || '');
            if (!/^Q[1-9]\d{0,11}$/.test(qid)) return res.status(400).json({ error: 'Give the place\'s Wikidata id (Q…)' });
            const destination = d.gathered.curated.destinations.find(x => x.id === dest);
            if (!destination) return res.status(400).json({ error: 'Unknown destination' });
            if (d.gathered.curated.activities.some(a => a.qid === qid) || (d.edits?.added || []).some(a => a.qid === qid)) return res.status(409).json({ error: 'That place is already in the draft' });
            const rules = await rulesCore;
            const src = createPackSources({ fetchImpl: (...a) => state.fetch(...a), sleep: (ms) => state.sleep(ms), now: () => state.now() });
            const languages = ['en', ...(d.scope.localLang ? [d.scope.localLang] : [])];
            const { entities } = await src.entities({ ids: [qid], languages });
            if (!entities[qid]) return res.status(404).json({ error: 'Wikidata has no item with that id' });
            const f = rules.entityFacts(entities[qid], d.scope.localLang || null);
            if (!f.en) return res.status(422).json({ error: 'That item has no English name on Wikidata' });
            const wpInfo = f.wikipedia && src.wikipediaEnrich ? await src.wikipediaEnrich([f.wikipedia]).catch(() => ({})) : {};
            const wp = f.wikipedia ? wpInfo[f.wikipedia] : null;
            const wpExt = wp?.extract && rules.cleanSummary ? rules.cleanSummary(wp.extract) : wp?.extract;
            const filesToFetch = [f.image, wp?.pageimage].filter(Boolean);
            const images = filesToFetch.length ? await src.images(filesToFetch).catch(() => ({})) : {};
            const usable = (file) => file && images[file] && !/[/\\]|\.\./.test(file) && /^(CC0|Public domain|CC BY(-SA)? \d\.\d( [a-z]{2})?)$/i.test(images[file].license || '') && (images[file].artist || /^(CC0|Public domain)$/i.test(images[file].license || ''));
            let resolvedFact = f;
            if (!usable(f.image)) {
                if (usable(wp?.pageimage)) {
                    resolvedFact = { ...f, image: wp.pageimage };
                } else if (f.commonsCat && src.commonsCategoryImage) {
                    const catImg = await src.commonsCategoryImage(f.commonsCat).catch(() => null);
                    if (catImg) {
                        resolvedFact = { ...f, image: catImg.file };
                        images[catImg.file] = { artist: catImg.artist, license: catImg.license, ratio: catImg.ratio };
                    }
                }
            }
            const existingHeritage = d.gathered.wikidata.heritageLabels || {};
            const missingHeritage = f.heritage.filter(h => !existingHeritage[h]);
            const extraHeritage = {};
            if (missingHeritage.length) {
                const { entities: hEnts } = await src.entities({ ids: missingHeritage }).catch(() => ({ entities: {} }));
                for (const he of Object.values(hEnts || {})) if (he?.labels?.en?.value) extraHeritage[he.id] = he.labels.en.value;
            }
            const heritageLabels = { ...existingHeritage, ...extraHeritage };
            const cls = f.classes.map(c => rules.PLACE_CLASSES[c]).find(Boolean);
            const id = `${String(f.en).normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'place'}-${qid.toLowerCase()}`;
            const rawDesc = f.desc ? f.desc.replace(/^(\p{Ll})/u, c => c.toUpperCase()) : null;
            const useWp = wpExt && (!rawDesc || wpExt.length > rawDesc.length);
            const entry = {
                cats: [cls?.cat || 'unique'], dur: cls ? [...rules.DURATIONS[cls.dur]] : [30, 60, 120], setting: cls?.setting || null, priority: 'standard',
                ...(useWp ? { summary: wpExt, summarySource: 'wikipedia' } : rawDesc ? { summary: rawDesc } : { summary: `A place added to ${destination.name}.`, summaryBy: 'rule' }),
                name: f.en, basis: 'rule', rules: { duration: cls ? `duration:${cls.dur}` : 'duration:default', priority: 'priority:added', pick: 'place:added-by-admin' },
            };
            const row = rules.snapshotRows([resolvedFact], { images, localLabel: 'local', retrieved: today(), heritageLabels }).rows[0];
            const next = {
                ...d,
                edits: { ...(d.edits || {}), added: [...(d.edits?.added || []), { id, qid, dest, entry }] },
                gathered: {
                    ...d.gathered,
                    wikidata: { ...d.gathered.wikidata, heritageLabels },
                    extraRows: [...(d.gathered.extraRows || []).filter(r => r[0] !== qid), row],
                },
            };
            await writeDraft(next);
            res.status(201).json(await present(await readDraft(d.id), { full: true }));
        } catch (err) {
            if (err instanceof SourceError) return res.status(502).json({ error: err.message });
            fail(res, err, 'Failed to add the place');
        }
    });

    app.post('/api/studio/pack-drafts/:id/rebuild', requireAdmin, async (req, res) => {
        try {
            const d = await load(req);
            if (d.status === 'building') return res.status(409).json({ error: 'This draft is being built' });
            if ((await listDrafts()).some(x => x.status === 'building')) return res.status(409).json({ error: 'A pack is already being built. Wait for it or cancel it.' });
            const fresh = Boolean(req.body?.fresh);
            const next = { ...d, status: 'building', progress: { step: 'countries', done: 0, total: 1 }, error: null, ...(fresh ? { checkpoint: null } : {}) };
            await writeDraft(next);
            startBuild(next, { fresh });
            res.status(202).json(await present(next));
        } catch (err) { fail(res, err, 'Failed to start the rebuild'); }
    });

    // Opt-in grounded Gemini editorial polish (Phase 5): rewrites short or rule-made summaries from gathered facts
    // only, validates with editsProblem + buildPack, and saves into edits without touching manual admin edits.
    app.post('/api/studio/pack-drafts/:id/ai-enrich', requireAdmin, async (req, res) => {
        try {
            const d = await load(req);
            if (d.status === 'building') return res.status(409).json({ error: 'Wait for the build to finish' });
            if (!d.gathered) return res.status(409).json({ error: 'The draft has not been built yet' });
            const key = workspaceSecret ? String(await workspaceSecret('geminiApiKey') || '').trim() : '';
            if (!key) return res.status(400).json({ error: 'Set a Gemini API key in Settings > Integrations first.' });

            const dc = await draftCore;
            const t2 = await tier2Core;
            const payload = t2.buildGeminiEnrichPayload(d.gathered.curated, d.edits || {});
            if (!payload.destinations.length && !payload.places.length) {
                return res.json({ ...(await present(d, { full: true })), aiUpdated: { destinations: 0, places: 0 } });
            }

            const upstream = await state.fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`,
                {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload.body),
                    signal: AbortSignal.timeout(30_000),
                },
            );
            if (!upstream.ok) return res.status(502).json({ error: `Gemini API returned HTTP ${upstream.status}` });
            const data = await upstream.json().catch(() => null);
            const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
            const allowedDest = new Set(payload.destinations.map(x => x.id));
            const allowedPlaces = new Set(payload.places.map(x => x.id));
            const parsed = t2.parseGeminiEnrichResponse(rawText, allowedDest, allowedPlaces);

            const edits = structuredClone(d.edits || {});
            if (Object.keys(parsed.destinations).length) {
                edits.destinations = { ...(edits.destinations || {}) };
                for (const [id, val] of Object.entries(parsed.destinations)) {
                    edits.destinations[id] = { ...(edits.destinations[id] || {}), summary: val.summary };
                }
            }
            if (Object.keys(parsed.places).length) {
                edits.places = { ...(edits.places || {}) };
                for (const [id, val] of Object.entries(parsed.places)) {
                    edits.places[id] = { ...(edits.places[id] || {}), summary: val.summary };
                }
            }
            const problem = dc.editsProblem(edits);
            if (problem) return res.status(422).json({ error: `AI output could not be validated: ${problem}` });
            const nextDraft = { ...d, edits };
            const p = await preview(nextDraft);
            if (!p?.result?.ok) return res.status(422).json({ error: 'AI output did not produce a valid pack' });
            await writeDraft(nextDraft);
            res.json({
                ...(await present(await readDraft(d.id), { full: true })),
                aiUpdated: { destinations: Object.keys(parsed.destinations).length, places: Object.keys(parsed.places).length },
            });
        } catch (err) {
            fail(res, err, 'Failed to polish summaries with Gemini');
        }
    });

    app.post('/api/studio/pack-drafts/:id/cancel', requireAdmin, async (req, res) => {
        try {
            const d = await load(req);
            const ctrl = running.get(d.id);
            if (!ctrl) return res.status(409).json({ error: 'This draft is not being built' });
            ctrl.abort();
            res.json({ success: true });
        } catch (err) { fail(res, err, 'Failed to cancel the build'); }
    });

    app.post('/api/studio/pack-drafts/:id/publish', requireAdmin, async (req, res) => {
        try {
            const d = await load(req);
            if (d.status === 'building') return res.status(409).json({ error: 'Wait for the build to finish' });
            if (!d.gathered) return res.status(409).json({ error: 'The draft has not been built yet' });
            const dc = await draftCore;
            const installed = (await pool.query('SELECT data FROM catalog_packs WHERE id = $1', [d.packId])).rows[0]?.data;
            if (installed?.status === 'importing') return res.status(409).json({ error: 'This pack is already being installed' });
            const version = dc.nextVersion(today(), installed?.installed?.version || d.published?.version || null);
            const p = await preview(d, { version });
            if (!p.result.ok) return res.status(422).json({ error: 'The draft does not make a valid pack yet', details: p.result.errors.slice(0, 20) });
            const buf = Buffer.from(p.json);
            const sha256 = crypto.createHash('sha256').update(buf).digest('hex');
            const result = await installPack(p.doc, { byteLength: buf.length, sha256, origin: 'builder', userId: req.user?.id });
            const published = { version, at: new Date(state.now()).toISOString(), by: req.user?.id || null, counts: p.result.counts };
            await writeDraft({ ...(await readDraft(d.id)), published });
            res.json({ success: true, packId: d.packId, version, counts: result.counts || p.result.counts, warnings: (result.warnings || []).slice(0, 20) });
        } catch (err) { fail(res, err, 'Failed to publish the draft'); }
    });

    app.delete('/api/studio/pack-drafts/:id', requireAdmin, async (req, res) => {
        try {
            const d = await load(req);
            running.get(d.id)?.abort();
            await pool.query('DELETE FROM studio_pack_drafts WHERE id = $1', [d.id]);
            res.json({ success: true });
        } catch (err) { fail(res, err, 'Failed to delete the draft'); }
    });

    return { recoverInterrupted, running };
};

module.exports.state = state;
module.exports.isTimeZone = isTimeZone;
