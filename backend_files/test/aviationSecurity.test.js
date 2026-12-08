'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const registerAviationRoutes = require('../aviationRoutes.js');
const { evaluateProviderState } = require('../aviationProviders.js');
const { diffSnapshotToEvents } = require('../flightMonitor.js');

function createMockApp() {
  const routes = [];
  const register = (method) => (path, ...handlers) => {
    routes.push({ method, path, handlers });
  };
  return {
    get: register('GET'),
    post: register('POST'),
    patch: register('PATCH'),
    find(method, path) {
      return routes.find(r => r.method === method && r.path === path);
    },
  };
}

function invokeRoute(route, { params = {}, query = {}, body = {}, user = { id: 'u1', role: 'Admin' } } = {}) {
  return new Promise((resolve, reject) => {
    const resHeaders = {};
    const res = {
      statusCode: 200,
      headers: resHeaders,
      body: null,
      set(k, v) { resHeaders[k] = v; },
      status(code) { this.statusCode = code; return this; },
      json(payload) { this.body = payload; resolve(this); return this; },
    };
    const req = { params, query, body, user };
    const handlers = [...route.handlers];
    const next = (err) => {
      if (err) return reject(err);
      const h = handlers.shift();
      if (!h) return resolve(res);
      try {
        const ret = h(req, res, next);
        if (ret && typeof ret.then === 'function') ret.catch(reject);
      } catch (e) {
        reject(e);
      }
    };
    next();
  });
}

describe('QA-03: Aviation API security, cooldowns, validation & redaction', () => {
  it('enforces per-instance 30s manual check cooldown with 429 and rejects invalid codes or oversized instanceIds', async () => {
    const app = createMockApp();
    const monitorRow = {
      instance_id: 'KL1234-20261208-AMS-JFK',
      flight_number: 'KL1234',
      departure_date: '2026-12-08',
      origin: 'AMS',
      destination: 'JFK',
      status: 'active',
      subscriber_refs: [{ userIds: ['u1'] }],
      snapshot: {},
    };
    const pool = {
      async query(sql, args) {
        if (/SELECT \* FROM flight_monitors WHERE instance_id/i.test(sql)) {
          return { rows: args[0] === monitorRow.instance_id ? [monitorRow] : [] };
        }
        return { rows: [] };
      },
    };

    registerAviationRoutes(app, {
      pool,
      requireAdmin: (_req, _res, next) => next(),
      sendError: (res, err, status) => res.status(status).json({ error: err.message }),
      readWorkspaceSettings: async () => ({ aviationPolicy: {} }),
      withTransaction: async (fn) => fn(pool),
      invalidateSecretsCache: () => {},
      workspaceSecret: async () => '',
      memoryAirports: new Map(),
      checkCooldownMs: 30_000,
    });

    const weatherRoute = app.find('GET', '/api/aviation/weather/:code');
    const badWeather = await invokeRoute(weatherRoute, { params: { code: '../../etc/passwd' } });
    assert.equal(badWeather.statusCode, 400);
    assert.equal(badWeather.body.error, 'invalid_airport_code');

    const checkRoute = app.find('POST', '/api/aviation/monitors/:instanceId/check');
    const oversized = await invokeRoute(checkRoute, { params: { instanceId: 'X'.repeat(161) } });
    assert.equal(oversized.statusCode, 400);

    const first = await invokeRoute(checkRoute, { params: { instanceId: monitorRow.instance_id } });
    assert.equal(first.statusCode, 200);

    const second = await invokeRoute(checkRoute, { params: { instanceId: monitorRow.instance_id } });
    assert.equal(second.statusCode, 429);
    assert.ok(Number(second.body.retryAfterSeconds) >= 1);
    const outsider = await invokeRoute(checkRoute, {
      params: { instanceId: monitorRow.instance_id },
      user: { id: 'outside', role: 'Partner' },
    });
    assert.equal(outsider.statusCode, 403);
  });

  it('defaults flightstats_legacy and paid providers OFF unless explicitly enabled and authorized', () => {
    const fsDefault = evaluateProviderState('flightstats_legacy', { settings: {}, usage: { dayCalls: 0, monthCalls: 0 }, health: {}, env: {} });
    assert.equal(fsDefault.enabled, false);
    assert.equal(fsDefault.state, 'disabled');

    const adbNoKey = evaluateProviderState('aerodatabox', { settings: { aviationPolicy: { providers: { aerodatabox: { enabled: true } } } }, usage: { dayCalls: 0, monthCalls: 0 }, health: {}, env: {} });
    assert.equal(adbNoKey.configured, false);
    assert.equal(adbNoKey.state, 'unconfigured');

    const adbOverQuota = evaluateProviderState('aerodatabox', {
      settings: { aeroDataBoxApiKey: 'demo-key', aviationPolicy: { providers: { aerodatabox: { enabled: true, maxDaily: 5 } } } },
      usage: { dayCalls: 5, monthCalls: 5 },
      health: {},
      env: {},
    });
    assert.equal(adbOverQuota.state, 'exhausted');
  });

  it('redacts PNR/ticket numbers from durable flight event summaries and payloads', () => {
    const prev = { status: 'scheduled', depGate: 'A1', confirmationCode: 'PNR999' };
    const next = { status: 'scheduled', depGate: 'B4', confirmationCode: 'PNR999', eTicketNumber: '074-1234567890' };
    const events = diffSnapshotToEvents(prev, next, { instanceId: 'KL100-20261208-AMS-LHR' });
    assert.equal(events.length, 1);
    const serialized = JSON.stringify(events);
    assert.doesNotMatch(serialized, /PNR999/);
    assert.doesNotMatch(serialized, /074-1234567890/);
  });
});
