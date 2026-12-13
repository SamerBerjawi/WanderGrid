/**
 * Tests a workspace API key against its provider (Settings › Integrations). The key is read on the
 * server and never returned; the answer says only whether the provider accepted it.
 */

const TIMEOUT_MS = 6000;

const SERVICES = {
  aviationstack: {
    name: 'AviationStack',
    request: (key) => {
      const url = new URL('https://api.aviationstack.com/v1/airlines');
      url.searchParams.set('access_key', key);
      url.searchParams.set('limit', '1');
      return { url: url.toString(), headers: {} };
    },
    // AviationStack answers an invalid key with an error object, sometimes on a 200.
    rejects: (body) => (body && body.error ? String(body.error.message || body.error.code || 'Key rejected') : ''),
  },
  aerodatabox: {
    name: 'AeroDataBox',
    request: (key, ctx) => ({
      url: `${ctx.baseUrl}/airports/iata/LHR`,
      headers: { [ctx.authHeader]: key, ...(ctx.host ? { 'x-rapidapi-host': ctx.host } : {}) },
    }),
  },
  openaip: {
    name: 'OpenAIP',
    request: (key) => ({
      url: 'https://api.tiles.openaip.net/api/data/openaip/0/0/0.pbf',
      headers: { 'x-openaip-api-key': key, accept: 'application/x-protobuf' },
    }),
    okStatuses: [200, 204],
  },
  brandfetch: {
    name: 'Brandfetch',
    request: (key) => ({
      url: `https://cdn.brandfetch.io/google.com?c=${encodeURIComponent(key)}&type=icon&fallback=404&h=32&w=32`,
      headers: {},
    }),
  },
  // Trip Studio live place details (tripStudio/providersCore.mjs). One search call (Tripadvisor's 5,000 free calls a
  // month cover it); Google's ids-only place details is the cheapest call it has.
  tripadvisor: {
    name: 'Tripadvisor',
    request: (key, ctx) => {
      const url = new URL('https://api.content.tripadvisor.com/api/v1/location/search');
      url.searchParams.set('key', key);
      url.searchParams.set('searchQuery', 'Eiffel Tower');
      url.searchParams.set('language', 'en');
      return { url: url.toString(), headers: { accept: 'application/json', ...(ctx.referer ? { Referer: ctx.referer } : {}) } };
    },
    rejects: (body) => (body && body.error ? String(body.error.message || body.error.type || 'Key rejected') : ''),
  },
  google: {
    name: 'Google Places',
    request: (key) => ({
      url: 'https://places.googleapis.com/v1/places/ChIJj61dQgK6j4AR4GeTYWZsKWw',
      headers: { 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'id' },
    }),
    // Google answers a key it does not know with 400 (API_KEY_INVALID), not 401.
    deniedStatuses: [400],
  },
  // Trip Studio Tier-2 optional enrichers & grounded AI (phase 5).
  geoapify: {
    name: 'Geoapify Places',
    request: (key) => {
      const url = new URL('https://api.geoapify.com/v2/places');
      url.searchParams.set('categories', 'tourism.sights');
      url.searchParams.set('filter', 'circle:2.2945,48.8584,1000');
      url.searchParams.set('limit', '1');
      url.searchParams.set('apiKey', key);
      return { url: url.toString(), headers: { accept: 'application/json' } };
    },
  },
  ticketmaster: {
    name: 'Ticketmaster',
    request: (key) => {
      const url = new URL('https://app.ticketmaster.com/discovery/v2/events.json');
      url.searchParams.set('apikey', key);
      url.searchParams.set('size', '1');
      return { url: url.toString(), headers: { accept: 'application/json' } };
    },
    rejects: (body) => (body?.fault?.faultstring ? String(body.fault.faultstring) : ''),
  },
  gemini: {
    name: 'Gemini API',
    request: (key) => {
      const url = new URL('https://generativelanguage.googleapis.com/v1beta/models');
      url.searchParams.set('key', key);
      url.searchParams.set('pageSize', '1');
      return { url: url.toString(), headers: { accept: 'application/json' } };
    },
    deniedStatuses: [400, 403],
  },
};

const SERVICE_KEYS = Object.keys(SERVICES);

async function testKey(service, key, ctx = {}, fetchImpl = globalThis.fetch) {
  const config = SERVICES[service];
  if (!config) throw new Error(`Unknown service: ${service}`);
  if (!key) return { service, name: config.name, success: false, latencyMs: 0, message: 'No key is set.' };
  const { url, headers } = config.request(key, ctx);
  const started = Date.now();
  try {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    const latencyMs = Date.now() - started;
    const okStatuses = config.okStatuses || null;
    let ok = okStatuses ? okStatuses.includes(res.status) : res.ok;
    let problem = '';
    if (ok && config.rejects) {
      const body = await res.json().catch(() => null);
      problem = config.rejects(body);
      if (problem) ok = false;
    }
    if (ok) return { service, name: config.name, success: true, latencyMs, message: `${config.name} accepted the key` };
    const denied = res.status === 401 || res.status === 403 || (config.deniedStatuses || []).includes(res.status);
    return {
      service,
      name: config.name,
      success: false,
      latencyMs,
      message: problem || (denied ? `${config.name} rejected the key` : `${config.name} returned HTTP ${res.status}`),
    };
  } catch (err) {
    return { service, name: config.name, success: false, latencyMs: Date.now() - started, message: `${config.name} could not be reached` };
  }
}

module.exports = { SERVICE_KEYS, testKey };
