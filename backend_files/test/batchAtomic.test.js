const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const registerRecordRoutes = require('../recordRoutes');

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * Unit tests for /api/batch atomic transaction behavior, idempotencyKey replay,
 * rollback on mid-batch error, and guardDeleteEmptyTripIds safety check (FLT-08 / FLT-09).
 */

function createHarness({ initialTrips = new Map(), initialFlights = new Map(), failOnStep = null } = {}) {
  const trips = new Map(initialTrips);
  const flights = new Map(initialFlights);
  const routes = {};

  const app = {
    get: (p, ...h) => { routes[`GET ${p}`] = h[h.length - 1]; },
    post: (p, ...h) => { routes[`POST ${p}`] = h[h.length - 1]; },
    put: (p, ...h) => { routes[`PUT ${p}`] = h[h.length - 1]; },
    delete: (p, ...h) => { routes[`DELETE ${p}`] = h[h.length - 1]; },
  };

  let txDepth = 0;
  let versionSeq = 2;

  const store = {
    HttpError,
    OWNERSHIP: { trips: { canWrite: () => true } },
    withTransaction: async (fn) => {
      const snapTrips = new Map(JSON.parse(JSON.stringify([...trips])));
      const snapFlights = new Map(JSON.parse(JSON.stringify([...flights])));
      txDepth += 1;
      const client = {
        query: async (sql, params) => {
          const table = sql.includes('FROM trips') ? trips : sql.includes('FROM flights') ? flights : null;
          if (!table) return { rows: [] };
          const row = table.get(params[0]);
          return { rows: row ? [{ id: row.id, data: row }] : [] };
        },
      };
      try {
        return await fn(client);
      } catch (err) {
        // Simulate transaction ROLLBACK
        trips.clear();
        snapTrips.forEach((v, k) => trips.set(k, v));
        flights.clear();
        snapFlights.forEach((v, k) => flights.set(k, v));
        throw err;
      } finally {
        txDepth -= 1;
      }
    },
    guardedBulkUpsert: async (_client, collection, items) => {
      if (failOnStep === `upsert:${collection}`) throw new HttpError(500, 'Injected write failure');
      const table = collection === 'trips' ? trips : flights;
      return items.map((item) => {
        const next = { ...item, version: versionSeq++ };
        table.set(next.id, next);
        return next;
      });
    },
    guardedDelete: async (_client, collection, id) => {
      if (failOnStep === `delete:${collection}`) throw new HttpError(500, 'Injected delete failure');
      const table = collection === 'trips' ? trips : flights;
      table.delete(id);
    },
    versionMap: (saved) => Object.fromEntries(saved.map((s) => [s.id, s.version])),
    getResources: () => (_req, res) => res.json([]),
    createResource: () => (_req, res) => res.json({}),
    updateResource: () => (_req, res) => res.json({}),
    deleteResource: () => (_req, res) => res.json({}),
  };

  const sharedTrip = { createHandlers: () => ({ publicTrip: () => {}, status: () => {}, create: () => {}, revoke: () => {} }) };
  registerRecordRoutes(app, {
    store,
    requireAdmin: (_req, _res, next) => next(),
    sharedTrip,
    sendError: (res, err, status, msg) => res.status(status).json({ error: err?.message || msg }),
    pool: {},
    HttpError,
  });

  const invokeBatch = async (body, userId = 'u-1') => {
    let statusCode = 200;
    let payload = null;
    const res = {
      status: (code) => { statusCode = code; return res; },
      json: (obj) => { payload = obj; return res; },
    };
    await routes['POST /api/batch']({ body, user: { id: userId } }, res);
    return { status: statusCode, body: payload };
  };

  return { trips, flights, invokeBatch };
}

describe('/api/batch atomic transactions, idempotency, and undo safety (FLT-08 / FLT-09)', () => {
  test('rolls back trip creation cleanly if flight deletion fails mid-transaction', async () => {
    const { trips, flights, invokeBatch } = createHarness({
      initialFlights: new Map([['f-1', { id: 'f-1', origin: 'AMS', destination: 'JFK' }]]),
      failOnStep: 'delete:flights',
    });

    const res = await invokeBatch({
      upsertTrips: [{ id: 'trip-new', name: 'New York', transports: [{ id: 'f-1' }] }],
      deleteFlights: ['f-1'],
    });

    assert.equal(res.status, 500);
    assert.equal(trips.has('trip-new'), false);
    assert.equal(flights.has('f-1'), true);
  });

  test('deduplicates repeated requests sharing the same idempotencyKey', async () => {
    const { trips, invokeBatch } = createHarness();
    const body = { idempotencyKey: 'key-123', upsertTrips: [{ id: 't-1', name: 'Tokyo', transports: [] }] };

    const first = await invokeBatch(body);
    assert.equal(first.status, 200);
    assert.equal(first.body.success, true);
    assert.equal(first.body.idempotent, undefined);
    assert.equal(trips.get('t-1').version, 2);

    const second = await invokeBatch(body);
    assert.equal(second.status, 200);
    assert.equal(second.body.idempotent, true);
    // Should not bump version a second time!
    assert.equal(trips.get('t-1').version, 2);
  });

  test('guardDeleteEmptyTripIds refuses to delete a trip that gained accommodations or notes before undo', async () => {
    const { trips, invokeBatch } = createHarness({
      initialTrips: new Map([[
        't-created',
        { id: 't-created', name: 'Tokyo', transports: [{ id: 'f-1' }], accommodations: [{ id: 'h-1', name: 'Park Hyatt' }] },
      ]]),
    });

    const res = await invokeBatch({
      deleteTrips: ['t-created'],
      guardDeleteEmptyTripIds: ['t-created'],
      upsertFlights: [{ id: 'f-1', origin: 'AMS', destination: 'HND' }],
    });

    assert.equal(res.status, 409);
    assert.match(res.body.error, /other items or notes/i);
    assert.equal(trips.has('t-created'), true);
  });
});
