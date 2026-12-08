const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startTestServer } = require('../helpers/testServer');
const migration0007 = require('../../migrations/0007_atlas_2_0_metadata');

let srv, ann, bob, pool;

before(async () => {
  srv = await startTestServer();
});
after(async () => {
  await srv.close();
});
beforeEach(async () => {
  await srv.reset();
  ann = (await srv.api('POST', '/api/auth/register', { body: { name: 'Ann', email: 'ann@test.dev', password: 'ann-pass-123' } })).json;
  bob = (await srv.api('POST', '/api/auth/register', { body: { name: 'Bob', email: 'bob@test.dev', password: 'bob-pass-123' } })).json;
});

test('AT-10: visited validation accepts equator 0,0 coordinates and rejects out-of-range coordinates', async () => {
  const okRes = await srv.api('POST', '/api/visited', {
    token: ann.token,
    body: { id: 'city_null_island', type: 'city', code: 'Origin', name: 'Origin', countryCode: 'EC', lat: 0, lng: 0 },
  });
  assert.equal(okRes.status, 201);
  assert.equal(okRes.json.lat, 0);
  assert.equal(okRes.json.lng, 0);

  const badRes = await srv.api('POST', '/api/visited', {
    token: ann.token,
    body: { id: 'city_bad', type: 'city', code: 'Bad', name: 'Bad', lat: 95, lng: 0 },
  });
  assert.equal(badRes.status, 400);
});

test('AT-17 / AT-18: private visited records are strictly owner-isolated across members and admins', async () => {
  const annPriv = await srv.api('POST', '/api/visited', {
    token: ann.token,
    body: { id: 'priv_fr__ann', type: 'country', code: 'FR', name: 'France', privacy: 'private', residenceStatus: 'visited' },
  });
  assert.equal(annPriv.status, 201);

  const annShared = await srv.api('POST', '/api/visited', {
    token: ann.token,
    body: { id: 'country_JP', type: 'country', code: 'JP', name: 'Japan', residenceStatus: 'visited' },
  });
  assert.equal(annShared.status, 201);

  // Partner Bob cannot see Ann's private record via list
  const bobList = await srv.api('GET', '/api/visited', { token: bob.token });
  assert.equal(bobList.status, 200);
  assert.ok(!bobList.json.some(r => r.id === 'priv_fr__ann'));
  assert.ok(bobList.json.some(r => r.id === 'country_JP'));

  // Bob cannot overwrite or delete Ann's private record
  const bobPut = await srv.api('PUT', '/api/visited/priv_fr__ann', {
    token: bob.token,
    body: { id: 'priv_fr__ann', type: 'country', code: 'FR', name: 'France', notes: 'tamper' },
  });
  assert.equal(bobPut.status, 403);

  const bobDel = await srv.api('DELETE', '/api/visited/priv_fr__ann', { token: bob.token });
  assert.equal(bobDel.status, 403);

  // Partner Bob can maintain his own private FR without colliding
  const bobPriv = await srv.api('POST', '/api/visited', {
    token: bob.token,
    body: { id: 'priv_fr__bob', type: 'country', code: 'FR', name: 'France', privacy: 'private', residenceStatus: 'wishlist' },
  });
  assert.equal(bobPriv.status, 201);

  // Even Admin Ann cannot read Bob's private record via API listing
  const annList = await srv.api('GET', '/api/visited', { token: ann.token });
  assert.ok(!annList.json.some(r => r.id === 'priv_fr__bob'));
});

test('AT-47 / AT-16: concurrent stale version update returns 409 conflict without losing newer changes', async () => {
  const created = await srv.api('POST', '/api/visited', {
    token: ann.token,
    body: { id: 'country_ES', type: 'country', code: 'ES', name: 'Spain', residenceStatus: 'visited' },
  });
  assert.equal(created.status, 201);
  assert.equal(created.json.version, 1);

  const firstUpdate = await srv.api('PUT', '/api/visited/country_ES', {
    token: ann.token,
    body: { ...created.json, notes: 'Seville spring' },
  });
  assert.equal(firstUpdate.status, 200);
  assert.equal(firstUpdate.json.version, 2);

  // Stale writer still holding version 1 gets 409
  const staleUpdate = await srv.api('PUT', '/api/visited/country_ES', {
    token: ann.token,
    body: { ...created.json, notes: 'Stale overwrite' },
  });
  assert.equal(staleUpdate.status, 409);

  const current = await srv.api('GET', '/api/visited', { token: ann.token });
  const es = current.json.find(r => r.id === 'country_ES');
  assert.equal(es.notes, 'Seville spring');
});

test('AT-27: migration 0007_atlas_2_0_metadata upgrades legacy rows cleanly and is idempotent on rerun', async () => {
  const queries = [];
  const fakeRows = [
    { id: 'country_IT', data: { id: 'country_IT', type: 'country', code: 'IT', name: 'Italy', residenceStatus: 'visited', notes: 'Keep me' } },
    { id: 'country_DE', data: { id: 'country_DE', type: 'country', code: 'DE', name: 'Germany', excluded: true } },
  ];
  const fakeClient = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.startsWith('SELECT id FROM visited')) return { rows: fakeRows };
      if (sql.startsWith('SELECT id, data FROM visited')) return { rows: fakeRows };
      if (sql.startsWith('UPDATE visited SET data')) {
        const idx = fakeRows.findIndex(r => r.id === params[0]);
        fakeRows[idx].data = JSON.parse(params[1]);
      }
      return { rows: [] };
    },
  };

  await migration0007.up(fakeClient);
  assert.equal(fakeRows[0].data.atlasSchemaVersion, 2);
  assert.equal(fakeRows[0].data.notes, 'Keep me');
  assert.equal(fakeRows[0].data.visitPrecision, 'unknown');
  assert.equal(fakeRows[0].data.visitEvents.length, 1);
  assert.equal(fakeRows[1].data.excluded, true);
  assert.equal(fakeRows[1].data.visitEvents.length, 0);

  // Rerun should perform zero updates
  const countBeforeRerun = queries.filter(q => q.sql.startsWith('UPDATE')).length;
  await migration0007.up(fakeClient);
  const countAfterRerun = queries.filter(q => q.sql.startsWith('UPDATE')).length;
  assert.equal(countAfterRerun, countBeforeRerun);
});

test('A20-035: region packs API lists built-in packs, requires admin to refresh, and verifies upstream checksum', async () => {
  const listRes = await srv.api('GET', '/api/atlas/regions/packs', { token: bob.token });
  assert.equal(listRes.status, 200);
  assert.ok(Array.isArray(listRes.json.packs));
  assert.ok(listRes.json.packs.some(p => p.countryCode === 'US' && p.subdivisionCount === 51));
  assert.ok(listRes.json.packs.some(p => p.countryCode === 'JP' && p.subdivisionCount === 47));

  // Partner Bob (non-Admin) cannot trigger admin refresh
  const forbidden = await srv.api('POST', '/api/atlas/regions/packs/US/refresh', { token: bob.token });
  assert.equal(forbidden.status, 403);

  // Admin Ann gets 400 on invalid code, 404 on unsupported country
  const badCode = await srv.api('POST', '/api/atlas/regions/packs/123/refresh', { token: ann.token });
  assert.equal(badCode.status, 400);
  const missingCode = await srv.api('POST', '/api/atlas/regions/packs/AQ/refresh', { token: ann.token });
  assert.equal(missingCode.status, 404);

  // Inject mocked fetcher verifying checksum & allowlisted URL
  srv.app.locals.regionPackFetcher = async () => ({
    boundaryID: 'USA-ADM1-TEST',
    boundaryYearRepresented: '2025',
    simplifiedGeometryGeoJSON: 'https://www.geoboundaries.org/test/usa.geojson',
  });
  const okRefresh = await srv.api('POST', '/api/atlas/regions/packs/US/refresh', { token: ann.token });
  assert.equal(okRefresh.status, 200);
  assert.equal(okRefresh.json.status, 'verified');
  assert.ok(okRefresh.json.pack.checksumSha256);
  assert.equal(okRefresh.json.pack.boundaryYear, '2025');

  // Rejects non-allowlisted geometry URL from compromised upstream payload
  srv.app.locals.regionPackFetcher = async () => ({
    boundaryID: 'BAD',
    simplifiedGeometryGeoJSON: 'http://169.254.169.254/latest/meta-data/',
  });
  const blocked = await srv.api('POST', '/api/atlas/regions/packs/JP/refresh', { token: ann.token });
  assert.equal(blocked.status, 400);
  delete srv.app.locals.regionPackFetcher;
});
