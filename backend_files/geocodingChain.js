/**
 * Multi-Provider Geocoding Chain for WanderGrid (P-03)
 * 
 * Chains:
 * 1. Open-Meteo Geocoding (cities, native timezone)
 * 2. Photon / Komoot (POIs, landmarks, venues, proximity bias support)
 * 3. OpenStreetMap Nominatim (queued at <= 1 req/s with identifying User-Agent)
 * 
 * Includes:
 * - Toponym normalization (diacritics, query prefix ranking)
 * - Safe viewport extraction ([west, south, east, north])
 * - Coarse OSM place types classification
 * - Automatic timezone lookup via Open-Meteo forecast (timezone=auto)
 * - Honest answered vs. network error reporting
 */

const { fetchUpstream } = require('./upstream');

function normalizeToponym(str) {
  if (!str) return '';
  return str.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

function classifyOsmType(osmKey, osmValue) {
  if (osmKey === 'tourism' || osmKey === 'historic' || osmKey === 'amenity') return ['poi', osmValue || 'landmark'];
  if (osmKey === 'place') return ['place', osmValue || 'city'];
  if (osmKey === 'aeroway') return ['airport', osmValue || 'aerodrome'];
  if (osmKey === 'leisure') return ['park', osmValue || 'leisure'];
  if (osmKey === 'highway') return ['street', osmValue || 'road'];
  if (osmKey === 'natural') return ['natural', osmValue || 'feature'];
  return ['place', osmValue || osmKey || 'location'];
}

async function lookupTimezoneForCoord(lat, lon, timeoutMs = GEOCODE_TIMEOUT_MS) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || timeoutMs <= 0) return undefined;
  const key = `tz:${lat.toFixed(2)},${lon.toFixed(2)}`;
  const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&timezone=auto`;
  
  try {
    const res = await fetchUpstream({
      key,
      url,
      ttlMs: 30 * 24 * 3600 * 1000, // 30 days
      staleMs: 60 * 24 * 3600 * 1000,
      timeoutMs,
      maxBytes: 64 * 1024,
      hostGate: { minIntervalMs: 50 },
    });
    if (res.ok && res.data?.timezone) {
      return res.data.timezone;
    }
  } catch {}
  return undefined;
}


/**
 * Single-provider lookups used by the progressive autocomplete (/api/geocode/search?provider=...).
 * Each returns a flat array of normalised raw places (never throws, [] on failure/timeout) so the client can
 * query providers in parallel and merge/rank the results itself. All calls are cached by fetchUpstream and
 * obey the 3 s hard timeout required for geocoding providers.
 */
const GEOCODE_TIMEOUT_MS = 3000;

function splitQuery(query) {
  const parts = String(query || '').split(',').map(s => s.trim()).filter(Boolean);
  return { main: parts[0] || '', hint: parts.slice(1).join(', ') };
}

async function searchOpenMeteo(query) {
  const { main } = splitQuery(query);
  if (main.length < 2) return [];
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(main)}&count=10&language=en&format=json`;
  try {
    const res = await fetchUpstream({
      key: `geocode:meteo:v2:${normalizeToponym(main)}`,
      url,
      ttlMs: 7 * 24 * 3600 * 1000,
      staleMs: 30 * 24 * 3600 * 1000,
      timeoutMs: GEOCODE_TIMEOUT_MS,
      maxBytes: 512 * 1024,
      hostGate: { minIntervalMs: 50 },
    });
    if (!res.ok || !Array.isArray(res.data?.results)) return [];
    return res.data.results.map(item => ({
      name: item.name,
      latitude: item.latitude,
      longitude: item.longitude,
      country: item.country || '',
      country_code: (item.country_code || '').toUpperCase(),
      timezone: item.timezone || undefined,
      admin1: item.admin1 || '',
      population: item.population || 0,
      feature_code: item.feature_code || '',
      provider: 'open-meteo',
    }));
  } catch (err) {
    console.warn('[Geocoding] Open-Meteo provider error:', err.message);
    return [];
  }
}

async function searchPhoton(query, { lat, lon, tag } = {}) {
  const q = String(query || '').trim();
  if (q.length < 2) return [];
  const allowedTag = /^[a-z_]+:[a-z_]+$/.test(tag || '') ? tag : '';
  let url = `https://photon.komoot.io/api/?q=${encodeURIComponent(q)}&limit=8&lang=en`;
  if (Number.isFinite(lat) && Number.isFinite(lon)) url += `&lat=${lat}&lon=${lon}`;
  if (allowedTag) url += `&osm_tag=${encodeURIComponent(allowedTag)}`;
  try {
    const res = await fetchUpstream({
      key: `geocode:photon:v2:${normalizeToponym(q)}:${allowedTag}:${Number.isFinite(lat) ? `${lat.toFixed(1)},${lon.toFixed(1)}` : 'global'}`,
      url,
      ttlMs: 7 * 24 * 3600 * 1000,
      staleMs: 30 * 24 * 3600 * 1000,
      timeoutMs: GEOCODE_TIMEOUT_MS,
      maxBytes: 512 * 1024,
      hostGate: { minIntervalMs: 50 },
    });
    if (!res.ok || !Array.isArray(res.data?.features)) return [];
    return res.data.features.map(f => {
      const props = f.properties || {};
      const geom = f.geometry?.coordinates || [];
      let viewport;
      if (Array.isArray(props.extent) && props.extent.length === 4) {
        const [west, north, east, south] = props.extent;
        if (west <= east && south <= north) viewport = [west, south, east, north];
      }
      return {
        name: props.name || props.street || props.city || q,
        latitude: geom[1],
        longitude: geom[0],
        country: props.country || '',
        country_code: (props.countrycode || '').toUpperCase(),
        admin1: props.state || '',
        locality: props.city || props.town || props.village || props.municipality || props.district || props.county || '',
        street: props.street || '',
        housenumber: props.housenumber || '',
        osm_key: props.osm_key || '',
        osm_value: props.osm_value || '',
        ptype: props.type || '',
        provider: 'photon',
        viewport,
      };
    }).filter(r => Number.isFinite(r.latitude) && Number.isFinite(r.longitude));
  } catch (err) {
    console.warn('[Geocoding] Photon provider error:', err.message);
    return [];
  }
}

async function searchNominatim(query) {
  const q = String(query || '').trim();
  if (q.length < 2) return [];
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&q=${encodeURIComponent(q)}&addressdetails=1&limit=5&accept-language=en`;
  try {
    const res = await fetchUpstream({
      key: `geocode:nominatim:v2:${normalizeToponym(q)}`,
      url,
      ttlMs: 7 * 24 * 3600 * 1000,
      staleMs: 30 * 24 * 3600 * 1000,
      timeoutMs: GEOCODE_TIMEOUT_MS,
      maxBytes: 512 * 1024,
      hostGate: { minIntervalMs: 1000 },
    });
    if (!res.ok || !Array.isArray(res.data)) return [];
    return res.data.map(item => {
      const addr = item.address || {};
      let viewport;
      if (Array.isArray(item.boundingbox) && item.boundingbox.length === 4) {
        const [south, north, west, east] = item.boundingbox.map(Number);
        viewport = [west, south, east, north];
      }
      return {
        name: item.name || addr.city || addr.town || addr.village || String(item.display_name || '').split(',')[0],
        latitude: parseFloat(item.lat),
        longitude: parseFloat(item.lon),
        country: addr.country || '',
        country_code: (addr.country_code || '').toUpperCase(),
        admin1: addr.state || addr.province || '',
        locality: addr.city || addr.town || addr.village || '',
        osm_key: item.category || '',
        osm_value: item.type || '',
        ptype: item.addresstype || '',
        provider: 'nominatim',
        viewport,
      };
    }).filter(r => Number.isFinite(r.latitude) && Number.isFinite(r.longitude));
  } catch (err) {
    console.warn('[Geocoding] Nominatim provider error:', err.message);
    return [];
  }
}

/**
 * Reverse geocoding for the Atlas "Find the name" action: the place a coordinate is in. Photon first, Nominatim
 * as the fallback; both are cached by fetchUpstream (coordinates rounded to ~100 m so a repeated lookup is free),
 * time out after 3 s and never throw. Returns null when neither provider names the spot.
 */
async function reverseGeocode(lat, lon) {
  if (!Number.isFinite(lat) || !Number.isFinite(lon) || Math.abs(lat) > 90 || Math.abs(lon) > 180) return null;
  const la = lat.toFixed(3);
  const lo = lon.toFixed(3);
  const pick = (...vals) => vals.find(v => typeof v === 'string' && v.trim()) || '';

  try {
    const res = await fetchUpstream({
      key: `reverse:photon:v1:${la},${lo}`,
      url: `https://photon.komoot.io/reverse?lat=${la}&lon=${lo}&lang=en&limit=1`,
      ttlMs: 30 * 24 * 3600 * 1000,
      staleMs: 90 * 24 * 3600 * 1000,
      timeoutMs: GEOCODE_TIMEOUT_MS,
      maxBytes: 128 * 1024,
      hostGate: { minIntervalMs: 50 },
    });
    const props = res.ok ? res.data?.features?.[0]?.properties : null;
    if (props) {
      const name = pick(props.city, props.town, props.village, props.municipality, props.district, props.county, props.name);
      if (name) {
        return { name, country: props.country || '', country_code: (props.countrycode || '').toUpperCase(), admin1: props.state || '', provider: 'photon' };
      }
    }
  } catch (err) {
    console.warn('[Geocoding] Photon reverse error:', err.message);
  }

  try {
    const res = await fetchUpstream({
      key: `reverse:nominatim:v1:${la},${lo}`,
      url: `https://nominatim.openstreetmap.org/reverse?format=jsonv2&lat=${la}&lon=${lo}&zoom=10&addressdetails=1&accept-language=en`,
      ttlMs: 30 * 24 * 3600 * 1000,
      staleMs: 90 * 24 * 3600 * 1000,
      timeoutMs: GEOCODE_TIMEOUT_MS,
      maxBytes: 128 * 1024,
      hostGate: { minIntervalMs: 1000 },
    });
    const addr = res.ok ? res.data?.address : null;
    if (addr) {
      const name = pick(addr.city, addr.town, addr.village, addr.municipality, addr.suburb, addr.county, res.data?.name);
      if (name) {
        return { name, country: addr.country || '', country_code: (addr.country_code || '').toUpperCase(), admin1: addr.state || addr.province || '', provider: 'nominatim' };
      }
    }
  } catch (err) {
    console.warn('[Geocoding] Nominatim reverse error:', err.message);
  }
  return null;
}

async function searchGeocodingChain(query, { lat, lon } = {}) {
  const trimmed = query.trim();
  const normalizedQuery = normalizeToponym(trimmed);

  const deadline = Date.now() + GEOCODE_TIMEOUT_MS;
  const remaining = () => deadline - Date.now();
  let providerFailed = false;
  const search = async options => {
    const timeoutMs = remaining();
    if (timeoutMs <= 0) {
      providerFailed = true;
      return { ok: false };
    }
    const result = await fetchUpstream({ ...options, timeoutMs });
    if (!result.ok) providerFailed = true;
    return result;
  };

  // 1. Open-Meteo Search
  try {
    const meteoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(trimmed)}&count=5&language=en&format=json`;
    const meteoRes = await search({
      key: `geocode:meteo:${normalizedQuery}`,
      url: meteoUrl,
      ttlMs: 7 * 24 * 3600 * 1000, // 7 days
      staleMs: 30 * 24 * 3600 * 1000,
      maxBytes: 512 * 1024,
      hostGate: { minIntervalMs: 100 },
    });

    if (meteoRes.ok && Array.isArray(meteoRes.data?.results) && meteoRes.data.results.length > 0) {
      const results = meteoRes.data.results.map(item => ({
        name: item.name,
        latitude: item.latitude,
        longitude: item.longitude,
        country: item.country || '',
        country_code: (item.country_code || '').toUpperCase(),
        timezone: item.timezone || undefined,
        admin1: item.admin1 || '',
        provider: 'open-meteo',
        types: ['city'],
      }));

      return {
        ok: true,
        answered: true,
        provider: 'open-meteo',
        results,
      };
    }
  } catch (err) {
    providerFailed = true;
    console.warn('[Geocoding] Open-Meteo search error:', err.message);
  }

  // 2. Photon / Komoot Search (POIs, Landmarks, Addresses with soft proximity bias)
  try {
    let photonUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(trimmed)}&limit=5`;
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      photonUrl += `&lat=${lat}&lon=${lon}`;
    }

    const photonRes = await search({
      key: `geocode:photon:${normalizedQuery}:${Number.isFinite(lat) ? `${lat.toFixed(2)},${lon.toFixed(2)}` : 'global'}`,
      url: photonUrl,
      ttlMs: 7 * 24 * 3600 * 1000,
      staleMs: 30 * 24 * 3600 * 1000,
      maxBytes: 512 * 1024,
      hostGate: { minIntervalMs: 100 },
    });

    if (photonRes.ok && Array.isArray(photonRes.data?.features) && photonRes.data.features.length > 0) {
      const firstFeature = photonRes.data.features[0];
      const coords = firstFeature?.geometry?.coordinates;
      let sharedTz = undefined;
      if (Array.isArray(coords) && coords.length >= 2) {
        sharedTz = await lookupTimezoneForCoord(coords[1], coords[0], remaining());
      }

      const results = photonRes.data.features.map(f => {
        const props = f.properties || {};
        const geom = f.geometry?.coordinates || [];
        const fLon = geom[0];
        const fLat = geom[1];

        const types = classifyOsmType(props.osm_key, props.osm_value);
        let viewport = undefined;
        // properties.extent is [west, north, east, south]
        if (Array.isArray(props.extent) && props.extent.length === 4) {
          const [west, north, east, south] = props.extent;
          if (west <= east && south <= north) {
            viewport = [west, south, east, north];
          }
        }

        const name = props.name || props.street || props.city || trimmed;

        return {
          name,
          latitude: fLat,
          longitude: fLon,
          country: props.country || '',
          country_code: (props.countrycode || '').toUpperCase(),
          timezone: sharedTz,
          admin1: props.state || props.county || '',
          provider: 'photon',
          types,
          viewport,
        };
      });

      // Sort / rank: prefer items whose normalized name starts with query
      results.sort((a, b) => {
        const aNorm = normalizeToponym(a.name);
        const bNorm = normalizeToponym(b.name);
        const aStarts = aNorm.startsWith(normalizedQuery);
        const bStarts = bNorm.startsWith(normalizedQuery);
        if (aStarts && !bStarts) return -1;
        if (!aStarts && bStarts) return 1;
        return 0;
      });

      return {
        ok: true,
        answered: true,
        provider: 'photon',
        results,
      };
    }
  } catch (err) {
    providerFailed = true;
    console.warn('[Geocoding] Photon search error:', err.message);
  }

  // 3. OpenStreetMap Nominatim Fallback (Gated <= 1 req/s)
  try {
    const nominatimUrl = `https://nominatim.openstreetmap.org/search?format=json&q=${encodeURIComponent(trimmed)}&addressdetails=1&limit=5`;
    const nomRes = await search({
      key: `geocode:nominatim:${normalizedQuery}`,
      url: nominatimUrl,
      ttlMs: 7 * 24 * 3600 * 1000,
      staleMs: 30 * 24 * 3600 * 1000,
      maxBytes: 512 * 1024,
      hostGate: { minIntervalMs: 1000 }, // Strict 1 req/s rate-limit
    });

    if (nomRes.ok && Array.isArray(nomRes.data) && nomRes.data.length > 0) {
      const first = nomRes.data[0];
      const sharedTz = await lookupTimezoneForCoord(parseFloat(first.lat), parseFloat(first.lon), remaining());

      const results = nomRes.data.map(item => {
        const addr = item.address || {};
        const lat = parseFloat(item.lat);
        const lon = parseFloat(item.lon);
        const country = addr.country || '';
        const countryCode = (addr.country_code || '').toUpperCase();
        const city = addr.city || addr.town || addr.village || item.name || '';
        const admin1 = addr.state || addr.province || '';

        let viewport = undefined;
        if (Array.isArray(item.boundingbox) && item.boundingbox.length === 4) {
          const [south, north, west, east] = item.boundingbox.map(Number);
          viewport = [west, south, east, north];
        }

        return {
          name: city || item.display_name.split(',')[0],
          displayName: item.display_name,
          latitude: lat,
          longitude: lon,
          country,
          country_code: countryCode,
          timezone: sharedTz,
          admin1,
          provider: 'nominatim',
          types: [item.type || 'place'],
          viewport,
        };
      });

      return {
        ok: true,
        answered: true,
        provider: 'nominatim',
        results,
      };
    }
  } catch (err) {
    providerFailed = true;
    console.warn('[Geocoding] Nominatim search error:', err.message);
  }

  if (providerFailed) {
    return { ok: false, answered: false, results: [], error: 'Geocoding services did not answer' };
  }

  // Every provider answered with no match.
  return {
    ok: true,
    answered: true,
    results: [],
  };
}

module.exports = {
  searchOpenMeteo,
  searchPhoton,
  searchNominatim,
  normalizeToponym,
  classifyOsmType,
  lookupTimezoneForCoord,
  searchGeocodingChain,
  reverseGeocode,
};
