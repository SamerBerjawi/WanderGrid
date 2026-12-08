'use strict';
// Routes for the record collections (trips, events, entitlements, configs, flights, visited, leave, activities) and /api/batch.
// Moved out of server.js unchanged (decision D-07). Registration order is the order of the original file.
const { withoutSource } = require('./activityMatch');
const ACTIVITY_SOURCES = ['export', 'strava', 'file', 'apple', 'manual'];

module.exports = function registerRecordRoutes(app, { store, requireAdmin, sharedTrip, sendError, pool, HttpError }) {
  const { withTransaction, OWNERSHIP, guardedBulkUpsert, versionMap, guardedDelete, getResources, createResource, updateResource, deleteResource } = store;

  // Trips
  // Applies a multi-record change (e.g. bundling flights into a trip, moving a flight) in ONE
  // transaction, so a failure part-way can never leave flights deleted but not re-saved.
  const BATCH_KEYS = { upsertTrips: 'trips', deleteTrips: 'trips', upsertFlights: 'flights', deleteFlights: 'flights', upsertLeave: 'leave', deleteLeave: 'leave' };
  const batchIdempotency = new Map();
  const BATCH_IDEM_TTL_MS = 5 * 60 * 1000;
  app.post('/api/batch', async (req, res) => {
      const body = req.body || {};
      const idempotencyKey = typeof body.idempotencyKey === 'string' && body.idempotencyKey.trim()
          ? `${req.user?.id || 'anon'}:${body.idempotencyKey.trim()}`
          : '';
      if (idempotencyKey) {
          const prev = batchIdempotency.get(idempotencyKey);
          if (prev && Date.now() - prev.ts < BATCH_IDEM_TTL_MS) {
              return res.json({ ...prev.response, idempotent: true });
          }
      }
      for (const key of Object.keys(BATCH_KEYS)) {
          const list = body[key];
          if (list === undefined) continue;
          const isDelete = key.startsWith('delete');
          const recordWithId = item => item && typeof item === 'object' && typeof item.id === 'string' && item.id;
          const valid = Array.isArray(list) && list.every(item => {
              if (!isDelete) return recordWithId(item);
              if (typeof item === 'string' && item) return true;
              return key === 'deleteLeave' && recordWithId(item) && Number.isSafeInteger(item.version) && item.version > 0;
          });
          if (!valid) {
              const entryType = key === 'deleteLeave' ? 'ids or records with an id and positive version'
                  : isDelete ? 'ids' : 'records with an id';
              return res.status(400).json({ error: `${key} must be an array of ${entryType}` });
          }
      }
      const guardDeleteEmptyTripIds = Array.isArray(body.guardDeleteEmptyTripIds)
          ? new Set(body.guardDeleteEmptyTripIds.filter(id => typeof id === 'string' && id))
          : new Set();
      const adoption = body.flightAdoption;
      if (adoption !== undefined && adoption !== 'create' && adoption !== 'edit') {
          return res.status(400).json({ error: 'Invalid flight adoption mode' });
      }
      const trip = body.upsertTrips?.[0];
      if (adoption && (body.upsertTrips?.length !== 1 || typeof trip.flightAdoptionId !== 'string' || !trip.flightAdoptionId ||
          !body.deleteFlights?.length || !Array.isArray(trip.transports) ||
          !body.deleteFlights.every(id => trip.transports.some(t => t?.id === id)))) {
          return res.status(400).json({ error: 'Adopted flights must be included on the saved trip' });
      }
      const movedOutIds = new Set(Array.isArray(body.upsertFlights) ? body.upsertFlights.map(f => f && f.id).filter(Boolean) : []);
      const versions = {};
      let savedTrip;
      try {
          await withTransaction(async (client) => {
              if (adoption) {
                  // Claim each source before changing its destination. A competing trip cannot adopt it twice.
                  for (const id of [...new Set(body.deleteFlights)].sort()) {
                      const { rows } = await client.query('SELECT data FROM flights WHERE id = $1 FOR UPDATE', [id]);
                      const source = rows[0]?.data;
                      const leg = trip.transports.find(t => t.id === id);
                      if (!source || (leg.version != null && leg.version !== source.version)) {
                          throw new HttpError(409, 'A selected flight changed or was already moved. Reload the flight log.');
                      }
                  }
                  const destination = await client.query('SELECT id FROM trips WHERE id = $1 FOR UPDATE', [trip.id]);
                  if ((adoption === 'create') === (destination.rows.length > 0)) {
                      throw new HttpError(409, 'This trip changed. Reload it before moving flights.');
                  }
              }
              for (const tid of guardDeleteEmptyTripIds) {
                  if (!(body.deleteTrips || []).includes(tid)) continue;
                  const { rows } = await client.query('SELECT data FROM trips WHERE id = $1 FOR UPDATE', [tid]);
                  const existingTrip = rows[0]?.data;
                  if (existingTrip) {
                      const remainingTransports = (existingTrip.transports || []).filter(t => t && !movedOutIds.has(t.id));
                      const hasStays = Array.isArray(existingTrip.accommodations) && existingTrip.accommodations.length > 0;
                      const hasActivities = Array.isArray(existingTrip.activities) && existingTrip.activities.length > 0;
                      const hasNotes = typeof existingTrip.notes === 'string' && existingTrip.notes.trim().length > 0;
                      if (remainingTransports.length > 0 || hasStays || hasActivities || hasNotes) {
                          throw new HttpError(409, 'This trip gained other items or notes; remove only its flights instead.');
                      }
                  }
              }
              if (body.upsertTrips) {
                  const saved = await guardedBulkUpsert(client, 'trips', body.upsertTrips, req.user);
                  versions.trips = versionMap(saved);
                  if (adoption) savedTrip = saved[0];
              }
              if (body.upsertFlights) versions.flights = versionMap(await guardedBulkUpsert(client, 'flights', body.upsertFlights, req.user));
              if (body.upsertLeave) versions.leave = versionMap(await guardedBulkUpsert(client, 'leave', body.upsertLeave, req.user));
              for (const id of body.deleteTrips || []) await guardedDelete(client, 'trips', id, req.user);
              for (const id of body.deleteFlights || []) await guardedDelete(client, 'flights', id, req.user);
              for (const item of body.deleteLeave || []) {
                  if (typeof item === 'string') await guardedDelete(client, 'leave', item, req.user);
                  else await guardedDelete(client, 'leave', item.id, req.user, item.version);
              }
          });
          const payload = { success: true, versions, savedTrip };
          if (idempotencyKey) {
              if (batchIdempotency.size >= 200) {
                  const firstKey = batchIdempotency.keys().next().value;
                  if (firstKey) batchIdempotency.delete(firstKey);
              }
              batchIdempotency.set(idempotencyKey, { ts: Date.now(), response: payload });
          }
          res.json(payload);
      } catch (err) {
          if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
          sendError(res, err, 500, 'Failed to apply changes');
      }
  });

  const shareHandlers = sharedTrip.createHandlers({ pool, canWrite: OWNERSHIP.trips.canWrite, sendError });
  app.get('/api/public/trips/:token', shareHandlers.publicTrip);
  app.get('/api/trips/:id/share', shareHandlers.status);
  app.post('/api/trips/:id/share', shareHandlers.create);
  app.delete('/api/trips/:id/share', shareHandlers.revoke);
  app.get('/api/trips', getResources('trips'));
  app.post('/api/trips', createResource('trips'));
  app.post('/api/trips/bulk', async (req, res) => {
      const list = req.body;
      if (!Array.isArray(list)) {
          return res.status(400).json({ error: 'Body must be an array of trips' });
      }
      try {
          let count = 0;
          let versions = {};
          await withTransaction(async (client) => {
              const saved = await guardedBulkUpsert(client, 'trips', list, req.user);
              count = saved.length;
              versions = versionMap(saved);
          });
          res.status(201).json({ success: true, count, versions });
      } catch (err) {
          if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
          sendError(res, err, 500, 'Failed to perform bulk trip upsert');
      }
  });
  app.put('/api/trips/:id', updateResource('trips'));
  app.delete('/api/trips/:id', deleteResource('trips'));

  // Leave entries (leave Phase 1): one per member, optionally linked to a trip by tripId.
  app.get('/api/leave', getResources('leave'));
  app.post('/api/leave', createResource('leave'));
  app.post('/api/leave/bulk', async (req, res) => {
      const list = req.body;
      if (!Array.isArray(list)) return res.status(400).json({ error: 'Body must be an array of leave entries' });
      try {
          let versions = {};
          await withTransaction(async (client) => { versions = versionMap(await guardedBulkUpsert(client, 'leave', list, req.user)); });
          res.status(201).json({ success: true, count: list.length, versions });
      } catch (err) {
          if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
          sendError(res, err, 500, 'Failed to save leave');
      }
  });
  app.put('/api/leave/:id', updateResource('leave'));
  app.delete('/api/leave/:id', deleteResource('leave'));

  // Events (Custom Events)
  app.get('/api/events', getResources('events'));
  app.post('/api/events', requireAdmin, createResource('events'));
  app.put('/api/events/:id', requireAdmin, updateResource('events'));
  app.delete('/api/events/:id', requireAdmin, deleteResource('events'));

  // Entitlements
  app.get('/api/entitlements', getResources('entitlements'));
  app.post('/api/entitlements', requireAdmin, createResource('entitlements'));
  app.put('/api/entitlements/:id', requireAdmin, updateResource('entitlements'));
  app.delete('/api/entitlements/:id', requireAdmin, deleteResource('entitlements'));

  // Configs (Saved Holiday Configs)
  app.get('/api/configs', getResources('configs'));
  app.post('/api/configs', requireAdmin, createResource('configs'));
  app.put('/api/configs/:id', requireAdmin, updateResource('configs'));
  app.delete('/api/configs/:id', requireAdmin, deleteResource('configs'));

  // Flights
  app.get('/api/flights', getResources('flights'));
  app.post('/api/flights', createResource('flights'));
  app.post('/api/flights/bulk', async (req, res) => {
      const list = req.body;
      if (!Array.isArray(list)) {
          return res.status(400).json({ error: 'Body must be an array of flights' });
      }
      try {
          let count = 0;
          let versions = {};
          await withTransaction(async (client) => {
              const saved = await guardedBulkUpsert(client, 'flights', list, req.user);
              count = saved.length;
              versions = versionMap(saved);
          });
          res.status(201).json({ success: true, count, versions });
      } catch (err) {
          if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
          sendError(res, err, 500, 'Failed to perform bulk flight upsert');
      }
  });
  app.put('/api/flights/:id', updateResource('flights'));
  app.delete('/api/flights/:id', deleteResource('flights'));

  // Visited Countries & Cities
  app.get('/api/visited', getResources('visited'));
  app.post('/api/visited', createResource('visited'));
  app.post('/api/visited/bulk', async (req, res) => {
      const list = req.body;
      if (!Array.isArray(list)) {
          return res.status(400).json({ error: 'Body must be an array of visited items' });
      }
      try {
          let count = 0;
          let versions = {};
          await withTransaction(async (client) => {
              const saved = await guardedBulkUpsert(client, 'visited', list, req.user);
              count = saved.length;
              versions = versionMap(saved);
          });
          res.status(201).json({ success: true, count, versions });
      } catch (err) {
          if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
          sendError(res, err, 500, 'Failed to perform bulk visited upsert');
      }
  });
  // One atlas merge step in a single transaction: write the surviving records, then remove the ones folded
  // into them. All or nothing, so a failed step leaves both the survivors and the duplicates as they were.
  const MAX_VISITED_MERGE = 500;
  app.post('/api/visited/merge', async (req, res) => {
      const { upserts = [], deleteIds = [] } = req.body || {};
      if (!Array.isArray(upserts) || !Array.isArray(deleteIds) || deleteIds.some(id => typeof id !== 'string')) {
          return res.status(400).json({ error: 'upserts and deleteIds must be lists' });
      }
      if (upserts.length + deleteIds.length > MAX_VISITED_MERGE) {
          return res.status(413).json({ error: `At most ${MAX_VISITED_MERGE} records per merge step` });
      }
      try {
          let versions = {};
          await withTransaction(async (client) => {
              const saved = upserts.length > 0 ? await guardedBulkUpsert(client, 'visited', upserts, req.user) : [];
              versions = versionMap(saved);
              const keep = new Set(upserts.map(u => u && u.id));
              for (const id of deleteIds) {
                  if (!keep.has(id)) await guardedDelete(client, 'visited', id, req.user);
              }
          });
          res.json({ success: true, upserted: upserts.length, deleted: deleteIds.length, versions });
      } catch (err) {
          if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
          sendError(res, err, 500, 'Failed to merge visited records');
      }
  });
  app.put('/api/visited/:id', updateResource('visited'));
  app.delete('/api/visited/:id', deleteResource('visited'));

  // Hike, Bike, Run (D-09): personal activities. Owner-only unless shared; see OWNERSHIP.activities.
  const MAX_ACTIVITY_BULK = 500;
  app.get('/api/activities', getResources('activities'));
  app.post('/api/activities', createResource('activities'));
  app.post('/api/activities/bulk', async (req, res) => {
      const list = req.body;
      if (!Array.isArray(list)) return res.status(400).json({ error: 'Body must be an array of activities' });
      if (list.length > MAX_ACTIVITY_BULK) return res.status(413).json({ error: `At most ${MAX_ACTIVITY_BULK} activities per request` });
      try {
          let versions = {};
          await withTransaction(async (client) => { versions = versionMap(await guardedBulkUpsert(client, 'activities', list, req.user)); });
          res.status(201).json({ success: true, count: Object.keys(versions).length, versions });
      } catch (err) {
          if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
          sendError(res, err, 500, 'Failed to save activities');
      }
  });
  // One whole activity (track and streams) for its detail view. A record the caller may not read is "not found",
  // so the answer does not tell whether someone else's private activity exists.
  app.get('/api/activities/:id', async (req, res) => {
      try {
          const { rows } = await pool.query('SELECT data FROM activities WHERE id = $1', [req.params.id]);
          const rec = rows[0] && rows[0].data;
          if (!rec || !OWNERSHIP.activities.canRead(rec, req.user)) return res.status(404).json({ error: 'Activity not found' });
          res.json(rec);
      } catch (err) {
          sendError(res, err, 500, 'Failed to retrieve the activity');
      }
  });
  app.put('/api/activities/:id', updateResource('activities'));
  app.delete('/api/activities/:id', deleteResource('activities'));
  // Deletes many of the caller's activities at once (Settings > Data > Delete activities), all or none: one that is
  // not theirs refuses the whole request. Ids that are already gone are skipped.
  // With `source`, only what that source recorded goes: a workout another source also recorded stays, under that
  // source (withoutSource in activityMatch.js), and is deleted only when no source is left. Without it, the whole
  // activity goes.
  app.post('/api/activities/delete', async (req, res) => {
      const ids = req.body && req.body.ids;
      const source = req.body && req.body.source;
      if (!Array.isArray(ids) || !ids.every(id => typeof id === 'string' && id && id.length <= 200)) return res.status(400).json({ error: 'ids must be a list of activity ids' });
      if (ids.length > MAX_ACTIVITY_BULK) return res.status(413).json({ error: `At most ${MAX_ACTIVITY_BULK} activities per request` });
      if (source !== undefined && !ACTIVITY_SOURCES.includes(source)) return res.status(400).json({ error: `source must be one of ${ACTIVITY_SOURCES.join(', ')}` });
      try {
          let deleted = 0, kept = 0;
          await withTransaction(async (client) => {
              for (const id of new Set(ids)) {
                  if (!source) { await guardedDelete(client, 'activities', id, req.user); deleted++; continue; }
                  const { rows } = await client.query('SELECT data FROM activities WHERE id = $1', [id]);
                  if (!rows.length) continue;
                  const next = withoutSource(rows[0].data, source);
                  if (next === rows[0].data) continue;
                  if (!next) { await guardedDelete(client, 'activities', id, req.user); deleted++; continue; }
                  const { version, updatedAt, ...record } = next;
                  if (record.id !== id) {
                      await guardedDelete(client, 'activities', id, req.user);
                      const taken = await client.query('SELECT 1 FROM activities WHERE id = $1', [record.id]);
                      if (taken.rows.length) { deleted++; continue; } // that source's workout is already stored on its own
                      await guardedBulkUpsert(client, 'activities', [record], req.user);
                  } else {
                      await guardedBulkUpsert(client, 'activities', [{ ...record, version }], req.user);
                  }
                  kept++;
              }
          });
          res.json({ success: true, count: deleted + kept, deleted, kept });
      } catch (err) {
          if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
          sendError(res, err, 500, 'Failed to delete activities');
      }
  });
};
