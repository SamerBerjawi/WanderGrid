'use strict';
// Collections (WG-04): resolved membership of one of the member's collections. Records themselves go through the
// generic owner-only routes (/api/collections, /api/visits); this route only reads, with the same core the app uses,
// so the server and the Places tab agree on what a smart collection holds.
const coreModule = import('./collectionCore.mjs');

module.exports = function registerCollectionRoutes(app, { pool, sendError }) {
    app.get('/api/collections/:id/places', async (req, res) => {
        try {
            const user = req.user;
            if (!user) return res.status(401).json({ error: 'Sign in first' });
            const { rows } = await pool.query('SELECT data FROM collections WHERE id = $1', [String(req.params.id)]);
            const collection = rows[0]?.data;
            // Someone else's collection answers like a missing one: its existence is personal too.
            if (!collection || collection.ownerId !== user.id) return res.status(404).json({ error: 'Collection not found' });
            const [{ ruleContext, collectionPlaces }, places, saved, visits] = await Promise.all([
                coreModule,
                pool.query('SELECT data FROM places'),
                pool.query("SELECT data FROM saved_places WHERE data->>'ownerId' = $1", [user.id]),
                pool.query("SELECT data FROM visits WHERE data->>'ownerId' = $1", [user.id]),
            ]);
            const ctx = ruleContext({ places: places.rows.map(r => r.data), saved: saved.rows.map(r => r.data), visits: visits.rows.map(r => r.data) });
            res.json(collectionPlaces(collection, ctx));
        } catch (err) {
            sendError(res, err, 500, 'Failed to read collection');
        }
    });
};
