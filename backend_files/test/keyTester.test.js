const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const { SERVICE_KEYS, testKey } = require('../keyTester.js');

const reply = (status, body = {}) => async () => ({ status, ok: status >= 200 && status < 300, json: async () => body });

describe('API key tester', () => {
  test('covers the keyed services', () => {
    assert.deepEqual([...SERVICE_KEYS].sort(), ['aerodatabox', 'aviationstack', 'brandfetch', 'gemini', 'geoapify', 'google', 'openaip', 'ticketmaster', 'tripadvisor']);
  });

  test('Google answers an unknown key with 400, and that reads as rejected', async () => {
    const r = await testKey('google', 'bad', {}, reply(400));
    assert.equal(r.success, false);
    assert.match(r.message, /rejected/i);
  });

  test('Tripadvisor sends the referer when the server knows its address', async () => {
    let seen;
    const r = await testKey('tripadvisor', 'k', { referer: 'https://trips.example.test/' }, async (url, init) => { seen = { url, init }; return { status: 200, ok: true, json: async () => ({ data: [] }) }; });
    assert.equal(r.success, true);
    assert.equal(seen.init.headers.Referer, 'https://trips.example.test/');
    assert.match(seen.url, /location\/search/);
  });

  test('accepts a key the provider accepts, and says so without the key', async () => {
    const r = await testKey('openaip', 'secret-key', {}, reply(200));
    assert.equal(r.success, true);
    assert.ok(!JSON.stringify(r).includes('secret-key'));
  });

  test('Tier-2 key testers validate Geoapify, Ticketmaster faults, and Gemini 400 rejections', async () => {
    assert.equal((await testKey('geoapify', 'geo-k', {}, reply(200, { features: [] }))).success, true);
    const tmFault = await testKey('ticketmaster', 'bad-tm', {}, reply(200, { fault: { faultstring: 'Invalid ApiKey' } }));
    assert.equal(tmFault.success, false);
    assert.match(tmFault.message, /Invalid ApiKey/);
    const gemBad = await testKey('gemini', 'bad-gem', {}, reply(400, {}));
    assert.equal(gemBad.success, false);
    assert.match(gemBad.message, /rejected/i);
  });

  test('reports a rejected key', async () => {
    const r = await testKey('openaip', 'bad', {}, reply(401));
    assert.equal(r.success, false);
    assert.match(r.message, /rejected/i);
  });

  test('OpenAIP treats an empty tile (204) as a good key', async () => {
    assert.equal((await testKey('openaip', 'k', {}, reply(204))).success, true);
  });

  test('AviationStack error objects fail even on HTTP 200', async () => {
    const r = await testKey('aviationstack', 'k', {}, reply(200, { error: { code: 'invalid_access_key', message: 'Bad key' } }));
    assert.equal(r.success, false);
    assert.equal(r.message, 'Bad key');
  });

  test('a network failure is reported, not thrown', async () => {
    const r = await testKey('brandfetch', 'k', {}, async () => { throw new Error('offline'); });
    assert.equal(r.success, false);
    assert.match(r.message, /could not be reached/);
  });

  test('no key means no request', async () => {
    let called = false;
    const r = await testKey('openaip', '', {}, async () => { called = true; return { status: 200 }; });
    assert.equal(r.success, false);
    assert.equal(called, false);
  });

  test('AeroDataBox uses the endpoint config it is given', async () => {
    let seen;
    await testKey('aerodatabox', 'k', { baseUrl: 'https://api.aerodatabox.com', authHeader: 'X-Api-Key', host: '' }, async (url, init) => { seen = { url, init }; return { status: 200, ok: true, json: async () => ({}) }; });
    assert.match(seen.url, /^https:\/\/api\.aerodatabox\.com\/airports\/iata\/LHR/);
    assert.equal(seen.init.headers['X-Api-Key'], 'k');
  });
});
