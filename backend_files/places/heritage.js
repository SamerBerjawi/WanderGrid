'use strict';
// Heritage designations (WG-30): POST /api/places/heritage { ids } reads Wikidata's "heritage designation" (P1435)
// for those places that carry a Wikidata id and stores what it says on the place, with the day it was read. Only on a
// member's request (the Achievements sheet asks for the places they went to); only Wikidata ids leave the server.
// Places read in the last 30 days are skipped unless `force` is set. Rules: heritageCore.mjs.
const core = import('./heritageCore.mjs');

const WIKIDATA_API = 'https://www.wikidata.org/w/api.php';
const MAX_IDS = 100;
const TIMEOUT_MS = 10000;
const USER_AGENT = 'WanderGrid/1.x (self-hosted travel planner; https://github.com/SamerBerjawi/WanderGrid)';

/** Swapped by tests for a fake network and clock. */
const state = { fetch: (...a) => globalThis.fetch(...a), now: () => Date.now() };

const chunk = (list, n) => { const out = []; for (let i = 0; i < list.length; i += n) out.push(list.slice(i, i + n)); return out; };

module.exports = function registerHeritageRoutes(app, { pool, sendError, withTransaction, HttpError }) {
    const getEntities = async (ids, props) => {
        const url = `${WIKIDATA_API}?action=wbgetentities&format=json&props=${props}&languages=en&ids=${ids.join('|')}`;
        const res = await state.fetch(url, { headers: { accept: 'application/json', 'User-Agent': USER_AGENT }, signal: AbortSignal.timeout(TIMEOUT_MS) });
        if (!res.ok) throw new HttpError(502, `Wikidata answered ${res.status}`);
        const body = await res.json();
        return body?.entities || {};
    };

    app.post('/api/places/heritage', async (req, res) => {
        const c = await core;
        const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.filter(id => typeof id === 'string'))] : null;
        if (!ids || !ids.length || ids.length > MAX_IDS) return res.status(400).json({ error: `Give 1 to ${MAX_IDS} place ids` });
        const force = req.body?.force === true;
        try {
            const params = [];
            const { rows } = await pool.query(`SELECT data FROM places WHERE id IN (${ids.map(id => { params.push(id); return `$${params.length}`; }).join(', ')})`, params);
            const today = new Date(state.now()).toISOString().slice(0, 10);
            const due = rows.map(r => r.data).filter(p => !p.mergedInto && c.wikidataOf(p) && (force || c.needsRead(p, today)));
            const byQid = new Map();
            for (const p of due) byQid.set(c.wikidataOf(p), [...(byQid.get(c.wikidataOf(p)) || []), p.id]);
            const found = {};
            for (const part of chunk([...byQid.keys()], 50)) Object.assign(found, await getEntities(part, 'claims'));
            const designationIds = new Map();
            const allIds = new Set();
            for (const qid of byQid.keys()) {
                const list = c.readDesignationIds(found[qid]);
                designationIds.set(qid, list);
                list.forEach(d => allIds.add(d));
            }
            const labels = {};
            for (const part of chunk([...allIds], 50)) {
                const ents = await getEntities(part, 'labels');
                for (const [id, e] of Object.entries(ents)) if (e?.labels?.en?.value) labels[id] = e.labels.en.value;
            }
            let updated = 0;
            await withTransaction(async (client) => {
                for (const [qid, placeIds] of byQid) {
                    // A Wikidata id that is missing there is left alone: the answer says nothing about the place.
                    if (!found[qid] || found[qid].missing !== undefined) continue;
                    const designations = c.toDesignations(designationIds.get(qid), labels, today);
                    for (const id of placeIds) {
                        const { rows: cur } = await client.query('SELECT data FROM places WHERE id = $1 FOR UPDATE', [id]);
                        const place = cur[0]?.data;
                        if (!place || c.wikidataOf(place) !== qid) continue;
                        const next = { ...place, designations, designationsRead: today, version: (Number(place.version) || 0) + 1, updatedAt: new Date(state.now()).toISOString() };
                        if (!designations.length) delete next.designations;
                        await client.query('UPDATE places SET data = $2 WHERE id = $1', [id, JSON.stringify(next)]);
                        updated++;
                    }
                }
            });
            const { rows: after } = await pool.query(`SELECT data FROM places WHERE id IN (${ids.map((_, i) => `$${i + 1}`).join(', ')})`, ids);
            res.json({ read: updated, skipped: rows.length - due.length, places: after.map(r => r.data) });
        } catch (err) {
            if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
            if (err?.name === 'TimeoutError' || err?.name === 'TypeError') return res.status(502).json({ error: 'Wikidata could not be reached' });
            sendError(res, err, 500, 'Failed to read heritage designations');
        }
    });
};
module.exports.state = state;
