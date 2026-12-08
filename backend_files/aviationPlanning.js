'use strict';

/**
 * INTEG-03: Read-only Backend Aviation Planning Engine
 * Exposes gateway airport discovery and deterministic itinerary pattern comparison
 * for Trip Studio & Flights without mutating trips or fabricating live fares/schedules.
 */

const { getAirportCoordsMap } = require('./airportCoords');

const EARTH_RADIUS_KM = 6371;
const CRUISE_KMH = 830;
const SECTOR_OVERHEAD_MIN = 35;

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function haversineKm(lat1, lng1, lat2, lng2) {
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function estimateSectorMinutes(km) {
  if (!Number.isFinite(km) || km <= 0) return 0;
  return Math.round((km / CRUISE_KMH) * 60 + SECTOR_OVERHEAD_MIN);
}

function isValidLatLng(lat, lng) {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180 &&
    !(lat === 0 && lng === 0)
  );
}

function resolveAirportCoords(iata, memoryAirports) {
  const code = String(iata || '').trim().toUpperCase();
  if (!code) return null;
  const mem = memoryAirports && memoryAirports.get ? memoryAirports.get(code) : null;
  if (mem) {
    const lat = Number(mem.lat ?? mem.latitude);
    const lng = Number(mem.lng ?? mem.lon ?? mem.longitude);
    if (isValidLatLng(lat, lng)) {
      return {
        iata: code,
        lat,
        lng,
        label: mem.city_name || mem.airport_name || code,
      };
    }
  }
  const coordsMap = getAirportCoordsMap();
  const rw = coordsMap.get(code);
  if (rw && isValidLatLng(rw.lat, rw.lng)) {
    return { iata: code, lat: rw.lat, lng: rw.lng, label: code };
  }
  return null;
}

function findDestinationGateways({ lat, lng, memoryAirports, radiusKm = 180, limit = 5 }) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    throw new Error('Invalid coordinates');
  }
  const maxR = Math.max(10, Math.min(500, Number(radiusKm) || 180));
  const maxN = Math.max(1, Math.min(15, Math.round(Number(limit) || 5)));

  const results = [];
  const seen = new Set();

  if (memoryAirports && typeof memoryAirports.values === 'function') {
    for (const ap of memoryAirports.values()) {
      const iata = String(ap.iata || '').trim().toUpperCase();
      if (!/^[A-Z]{3}$/.test(iata) || seen.has(iata)) continue;
      const aLat = Number(ap.lat ?? ap.latitude);
      const aLng = Number(ap.lng ?? ap.lon ?? ap.longitude);
      if (!isValidLatLng(aLat, aLng)) continue;
      const distanceKm = Math.round(haversineKm(lat, lng, aLat, aLng));
      if (distanceKm > maxR) continue;
      seen.add(iata);
      const tier = ap.type === 'large_airport' ? 'major' : ap.type === 'medium_airport' ? 'regional' : 'other';
      const penalty = tier === 'major' ? 0 : tier === 'regional' ? 35 : 90;
      results.push({
        iata,
        icao: ap.icao || '',
        name: ap.airport_name || ap.name || iata,
        city: ap.city_name || ap.city || '',
        countryCode: ap.country_code || '',
        lat: aLat,
        lng: aLng,
        distanceKm,
        estimatedGroundTransferMin: Math.max(15, Math.round(distanceKm * 1.15 + 15)),
        transferBasis: 'heuristic_distance_estimate',
        tier,
        _score: distanceKm + penalty,
      });
    }
  }

  // Fallback to ground-truth runway coordinates if memoryAirports had no entries in test/cold environments
  if (results.length === 0) {
    const coordsMap = getAirportCoordsMap();
    for (const [iata, pt] of coordsMap.entries()) {
      if (!isValidLatLng(pt.lat, pt.lng)) continue;
      const distanceKm = Math.round(haversineKm(lat, lng, pt.lat, pt.lng));
      if (distanceKm > maxR) continue;
      results.push({
        iata,
        icao: '',
        name: iata,
        city: '',
        countryCode: '',
        lat: pt.lat,
        lng: pt.lng,
        distanceKm,
        estimatedGroundTransferMin: Math.max(15, Math.round(distanceKm * 1.15 + 15)),
        transferBasis: 'heuristic_distance_estimate',
        tier: 'other',
        _score: distanceKm,
      });
    }
  }

  return results
    .sort((a, b) => a._score - b._score || a.distanceKm - b.distanceKm || a.iata.localeCompare(b.iata))
    .slice(0, maxN)
    .map(({ _score, ...clean }) => clean);
}

function compareItineraryPatterns({ home, destinations, preferences = {}, memoryAirports, scheduleCoverage = 'estimated_geometry' }) {
  if (!home || (!home.iata && (!Number.isFinite(home.lat) || !Number.isFinite(home.lng)))) {
    throw new Error('Home gateway is required');
  }
  if (!Array.isArray(destinations) || destinations.length === 0 || destinations.length > 12) {
    throw new Error('Destinations array must contain 1 to 12 items');
  }

  const homePt =
    Number.isFinite(home.lat) && Number.isFinite(home.lng)
      ? { iata: String(home.iata || 'HOME').toUpperCase(), lat: Number(home.lat), lng: Number(home.lng), label: home.label || home.iata }
      : resolveAirportCoords(home.iata, memoryAirports);
  if (!homePt) {
    throw new Error(`Unable to resolve home airport coordinates for ${home.iata}`);
  }

  const stops = [];
  for (const d of destinations) {
    if (d && Number.isFinite(d.lat) && Number.isFinite(d.lng)) {
      stops.push({
        iata: String(d.iata || d.label || 'STOP').slice(0, 4).toUpperCase(),
        lat: Number(d.lat),
        lng: Number(d.lng),
        label: d.label || d.iata || 'Stop',
      });
    } else if (d && d.iata) {
      const r = resolveAirportCoords(d.iata, memoryAirports);
      if (r) stops.push({ ...r, label: d.label || r.label });
    }
  }
  if (stops.length === 0) {
    throw new Error('At least one destination with coordinates or IATA code is required');
  }

  const makeLeg = (from, to) => {
    const estimatedKm = Math.round(haversineKm(from.lat, from.lng, to.lat, to.lng));
    const estimatedAirMinutes = estimateSectorMinutes(estimatedKm);
    return {
      fromIata: from.iata,
      toIata: to.iata,
      fromLabel: from.label,
      toLabel: to.label,
      estimatedKm,
      estimatedAirMinutes,
      isOvernightLikely: estimatedAirMinutes >= 390,
      scheduleCoverage,
      faresAvailable: false,
    };
  };

  const options = [];
  const first = stops[0];
  const last = stops[stops.length - 1];

  const retOut = makeLeg(homePt, first);
  const retBack = makeLeg(first, homePt);
  const backtrackingKm = stops.length >= 2 ? Math.round(haversineKm(last.lat, last.lng, first.lat, first.lng)) : 0;
  const childOrAccess =
    (Array.isArray(preferences.childAges) && preferences.childAges.some(a => Number(a) < 6)) ||
    Boolean(preferences.stroller) ||
    Boolean(preferences.wheelchair);

  options.push({
    pattern: 'return',
    label: `Return via ${first.iata}`,
    flightLegs: [retOut, retBack],
    orderedStops: stops.map(s => s.iata),
    totalFlightKm: retOut.estimatedKm + retBack.estimatedKm,
    totalAirMinutes: retOut.estimatedAirMinutes + retBack.estimatedAirMinutes,
    backtrackingKm,
    estimatedOvernightFlights: (retOut.isOvernightLikely ? 1 : 0) + (retBack.isOvernightLikely ? 1 : 0),
    complexityScore: Math.round(backtrackingKm / 150 + (childOrAccess && backtrackingKm > 0 ? 15 : 0) + 10),
    scheduleCoverage,
    faresAvailable: false,
    recommended: false,
  });

  if (stops.length >= 2) {
    const ojOut = makeLeg(homePt, first);
    const ojBack = makeLeg(last, homePt);
    options.push({
      pattern: 'open_jaw',
      label: `Open-jaw (${first.iata} in · ${last.iata} out)`,
      flightLegs: [ojOut, ojBack],
      orderedStops: stops.map(s => s.iata),
      totalFlightKm: ojOut.estimatedKm + ojBack.estimatedKm,
      totalAirMinutes: ojOut.estimatedAirMinutes + ojBack.estimatedAirMinutes,
      backtrackingKm: 0,
      estimatedOvernightFlights: (ojOut.isOvernightLikely ? 1 : 0) + (ojBack.isOvernightLikely ? 1 : 0),
      complexityScore: 5,
      scheduleCoverage,
      faresAvailable: false,
      recommended: false,
    });

    const revOut = makeLeg(homePt, last);
    const revBack = makeLeg(first, homePt);
    options.push({
      pattern: 'reverse_open_jaw',
      label: `Reverse open-jaw (${last.iata} in · ${first.iata} out)`,
      flightLegs: [revOut, revBack],
      orderedStops: [...stops].reverse().map(s => s.iata),
      totalFlightKm: revOut.estimatedKm + revBack.estimatedKm,
      totalAirMinutes: revOut.estimatedAirMinutes + revBack.estimatedAirMinutes,
      backtrackingKm: 0,
      estimatedOvernightFlights: (revOut.isOvernightLikely ? 1 : 0) + (revBack.isOvernightLikely ? 1 : 0),
      complexityScore: 6,
      scheduleCoverage,
      faresAvailable: false,
      recommended: false,
    });
  }

  let bestIdx = 0;
  for (let i = 1; i < options.length; i++) {
    const a = options[bestIdx];
    const b = options[i];
    if (b.backtrackingKm < a.backtrackingKm || (b.backtrackingKm === a.backtrackingKm && b.totalFlightKm < a.totalFlightKm)) {
      bestIdx = i;
    }
  }
  options[bestIdx].recommended = true;

  return {
    homeIata: homePt.iata,
    options,
    recommendedPattern: options[bestIdx].pattern,
    scheduleCoverage,
    faresAvailable: false,
  };
}

module.exports = {
  haversineKm,
  estimateSectorMinutes,
  findDestinationGateways,
  compareItineraryPatterns,
};
