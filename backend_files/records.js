'use strict';
// Record store: validation, ownership (SEC-001), optimistic concurrency (REL-005), transactions and the generic
// CRUD handlers behind /api/<collection>. Moved out of server.js unchanged (decision D-07).
const TRANSPORT_MODES = ['Flight', 'Train', 'Bus', 'Car Rental', 'Personal Car', 'Cruise', 'Ferry'];
const { LEAVE_STATES } = require('./leaveEntries');
const { cachedMapTrack } = require('./mapTrack');
// Hike, Bike, Run (D-09): where an activity came from, and the bounds a stored activity must stay inside.
const ACTIVITY_SOURCES = ['export', 'strava', 'file', 'apple', 'manual'];
const STUDIO_ITEM_STATES = ['saved', 'must', 'skip'];
const ACTIVITY_LIMITS = { trackChars: 600000, cells: 40000, streamSamples: 2000, streamPathChars: 40000, distanceM: 2e6, durationS: 30 * 86400, elevationM: 30000, heartRate: 300, calories: 100000 };
// An activity's streams (utils/activityStreams.ts): one number per sample in each channel, the same count in all.
const STREAM_CHANNELS = { d: false, t: false, m: false, e: true, hr: true, cad: true, pw: true };
function activityStreamsProblem(s) {
  const L = ACTIVITY_LIMITS;
  if (typeof s !== 'object' || Array.isArray(s) || s.v !== 1) return 'streams must be an object with v: 1';
  if (!Array.isArray(s.d) || s.d.length < 2 || s.d.length > L.streamSamples) return `streams.d must list 2 to ${L.streamSamples} distances`;
  for (const key of Object.keys(s)) {
    if (key === 'v') continue;
    if (key === 'p') {
      if (typeof s.p !== 'string' || s.p.length > L.streamPathChars) return `streams.p must be an encoded polyline (max ${L.streamPathChars} characters)`;
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(STREAM_CHANNELS, key)) return `streams.${key} is not a known channel`;
    const list = s[key];
    if (!Array.isArray(list) || list.length !== s.d.length) return `streams.${key} must have one value per sample`;
    const gaps = STREAM_CHANNELS[key];
    if (!list.every(v => (gaps && v === null) || (typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e7))) return `streams.${key} must be numbers`;
  }
  return null;
}

// D-12: another source's copy of an activity's workout (utils/activityMerge.ts), and what the activity took from it.
const ACTIVITY_FILLABLE = ['distanceM', 'movingTimeS', 'elapsedTimeS', 'elevationGainM', 'avgHeartRate', 'maxHeartRate', 'calories', 'track', 'streams', 'heartRateLine'];
const MAX_ACTIVITY_SOURCES = 8;
function activitySourcesProblem(r) {
  const L = ACTIVITY_LIMITS;
  const text = (v, max) => v === undefined || v === null || (typeof v === 'string' && v.length <= max);
  const inRange = (v, max) => v === undefined || v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= max);
  if (r.alsoFrom !== undefined && r.alsoFrom !== null) {
    if (!Array.isArray(r.alsoFrom) || r.alsoFrom.length > MAX_ACTIVITY_SOURCES) return `alsoFrom must be a list of at most ${MAX_ACTIVITY_SOURCES} sources`;
    for (const c of r.alsoFrom) {
      if (!c || typeof c !== 'object' || Array.isArray(c)) return 'alsoFrom entries must be objects';
      if (typeof c.id !== 'string' || !c.id || c.id.length > 200 || !ACTIVITY_SOURCES.includes(c.source)) return 'alsoFrom entries need an id and a known source';
      if (typeof c.sport !== 'string' || c.sport.length > 50 || typeof c.startTime !== 'string' || isNaN(new Date(c.startTime).getTime())) return 'alsoFrom entries need a sport and a start time';
      if (!text(c.name, 500) || !text(c.externalId, 200) || !text(c.device, 100)) return 'alsoFrom name/externalId/device must be text';
      if (!inRange(c.distanceM, L.distanceM) || !inRange(c.movingTimeS, L.durationS) || !inRange(c.elapsedTimeS, L.durationS) || !inRange(c.elevationGainM, L.elevationM)
          || !inRange(c.avgHeartRate, L.heartRate) || !inRange(c.maxHeartRate, L.heartRate) || !inRange(c.calories, L.calories)) return 'alsoFrom totals are out of range';
      for (const flag of ['hasTrack', 'hasStreams']) if (c[flag] !== undefined && typeof c[flag] !== 'boolean') return `alsoFrom ${flag} must be true or false`;
    }
  }
  if (r.filledFrom !== undefined && r.filledFrom !== null) {
    if (typeof r.filledFrom !== 'object' || Array.isArray(r.filledFrom)) return 'filledFrom must be an object';
    for (const [k, v] of Object.entries(r.filledFrom)) if (!ACTIVITY_FILLABLE.includes(k) || !ACTIVITY_SOURCES.includes(v)) return 'filledFrom must name known fields and sources';
  }
  return null;
}

// Places (WG-03): the shared validation for saved places, and the id shape a trip item may link to. placeCore is ESM,
// loaded once at startup; the server answers requests only after the database is ready, long after this resolves.
let placeCore = null;
const placeCoreLoading = import('./places/placeCore.mjs').then((m) => { placeCore = m; });
// Visits and collections (WG-04) have their own pure cores beside placeCore.
let visitCore = null;
let collectionCore = null;
let plannedRouteCore = null;
let journalCore = null;
const visitCoreLoading = Promise.all([
  import('./outdoor/plannedRouteCore.mjs').then((m) => { plannedRouteCore = m; }),
  import('./journal/journalCore.mjs').then((m) => { journalCore = m; }),
  import('./places/visitCore.mjs').then((m) => { visitCore = m; }),
  import('./places/collectionCore.mjs').then((m) => { collectionCore = m; }),
]);
const PLACE_LINK = /^place-[0-9a-z][0-9a-z-]{5,80}$/;

module.exports = function createRecordStore({ pool, sendError, HttpError, EMAIL_PATTERN }) {
  // --- Generic CRUD Handlers & Transactions ---

  async function withTransaction(callback) {
    const maxRetries = 3;
    let attempt = 0;
    while (attempt < maxRetries) {
      attempt++;
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const result = await callback(client);
        await client.query('COMMIT');
        return result;
      } catch (err) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackErr) {
          console.error('Error during rollback:', rollbackErr);
        }
        
        const isRetryable = err.code === '40001' || err.code === '40P01';
        if (isRetryable && attempt < maxRetries) {
          console.warn(`Database transaction retryable error ${err.code}, retrying attempt ${attempt}...`);
          await new Promise(resolve => setTimeout(resolve, 50 * attempt));
          continue;
        }
        throw err;
      } finally {
        client.release();
      }
    }
  }

  // --- Request validation (SEC-012, REL-011) ---
  // Every collection write is checked for shape before it is stored, so one malformed record can't
  // break readers (calendar feed, trip page) and clients can't smuggle oversized documents.
  const RECORD_ID_PATTERN = /^[^\s/\\?#]{1,200}$/;
  const ISO_DAY_OR_EMPTY = /^(\d{4}-\d{2}-\d{2}([T ].*)?)?$/;
  const MAX_RECORD_BYTES = { users: 2 * 1024 * 1024, activities: 2 * 1024 * 1024, default: 1024 * 1024 };
  const MAX_AVATAR_CHARS = Math.ceil((1024 * 1024 * 4) / 3) + 64; // ~1 MB decoded
  const AVATAR_PATTERN = /^(data:image\/(png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+|https:\/\/\S+)?$/;

  const isValidDayOrEmpty = (v) => v === undefined || v === null || (typeof v === 'string' && ISO_DAY_OR_EMPTY.test(v) && (v === '' || !isNaN(new Date(v.slice(0, 10)).getTime())));
  const isArrayOrMissing = (v) => v === undefined || v === null || Array.isArray(v);
  const isNumberInRange = (v, min, max) => v === undefined || v === null || (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max);
  const ISO_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?$/;
  const H3_CELL = /^[0-9a-f]{15}$/;
  const isStringOrMissing = (v, max = 2000) => v === undefined || v === null || (typeof v === 'string' && v.length <= max);

  // Keys that would change an object's prototype when a reader merges the record (an imported plan is the main source).
  const DANGEROUS_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
  const hasDangerousKey = (v, depth = 0) => {
      if (!v || typeof v !== 'object' || depth > 16) return false;
      return Object.keys(v).some(k => DANGEROUS_KEYS.has(k) || hasDangerousKey(v[k], depth + 1));
  };
  const isPlainObjectOrMissing = (v) => v === undefined || v === null || (typeof v === 'object' && !Array.isArray(v));

  const RECORD_RULES = {
      trips: (r) => {
          if (!isStringOrMissing(r.name, 500)) return 'name must be text (max 500 characters)';
          if (!isValidDayOrEmpty(r.startDate) || !isValidDayOrEmpty(r.endDate)) return 'startDate/endDate must be YYYY-MM-DD dates';
          for (const field of ['participants', 'companions', 'transports', 'accommodations', 'activities', 'locations', 'packingList', 'expenses']) {
              if (!isArrayOrMissing(r[field])) return `${field} must be a list`;
          }
          if (Array.isArray(r.participants) && !r.participants.every(p => typeof p === 'string')) return 'participants must be user ids';
          if (Array.isArray(r.companions) && !r.companions.every(c => c && typeof c === 'object' && typeof c.id === 'string' && typeof c.name === 'string')) return 'companions must have id and name';
          if (r.classification !== undefined && r.classification !== null && !['Personal', 'Business', 'Family', 'Bleisure', 'Other'].includes(r.classification)) return 'classification must be Personal, Business, Family, Bleisure or Other';
          if (r.excludeCostsFromAnalytics !== undefined && r.excludeCostsFromAnalytics !== null && typeof r.excludeCostsFromAnalytics !== 'boolean') return 'excludeCostsFromAnalytics must be true or false';
          if (r.privacy !== undefined && r.privacy !== null && !['Private', 'Public', 'Shared'].includes(r.privacy)) return 'privacy must be Private, Public or Shared';
          if (r.intent !== undefined && r.intent !== null && !['planned', 'confirmed', 'cancelled'].includes(r.intent)) return 'intent must be planned, confirmed or cancelled';
          // The plan beyond bookings (docs/TRIP_INTERCHANGE.md): an object of lists, and nothing that could pollute a prototype.
          if (!isPlainObjectOrMissing(r.plan)) return 'plan must be an object';
          if (r.plan) {
              for (const field of ['days', 'stays', 'dayTrips', 'hiddenGems', 'travellers']) if (!isArrayOrMissing(r.plan[field])) return `plan.${field} must be a list`;
              if (Array.isArray(r.plan.stays) && !r.plan.stays.every(s => s && typeof s === 'object' && Array.isArray(s.candidates))) return 'plan.stays must each have a candidates list';
              if (!isPlainObjectOrMissing(r.plan.budget) || (r.plan.budget && r.plan.budget.target != null && !(typeof r.plan.budget.target === 'number' && r.plan.budget.target >= 0))) return 'plan.budget.target must be a number of 0 or more';
          }
          // An item may link to a shared place (WG-03); its own name and coordinates stay as they were saved.
          for (const field of ['accommodations', 'activities', 'locations']) {
              if (Array.isArray(r[field]) && r[field].some(x => x && x.placeId !== undefined && x.placeId !== null && (typeof x.placeId !== 'string' || !PLACE_LINK.test(x.placeId)))) return `${field}[].placeId must be a place id`;
          }
          for (const field of ['transports', 'accommodations', 'activities', 'locations']) {
              if (Array.isArray(r[field]) && r[field].some(x => x && x.plan !== undefined && x.plan !== null && (typeof x.plan !== 'object' || Array.isArray(x.plan)))) return `${field}[].plan must be an object`;
          }
          if (hasDangerousKey(r)) return 'keys named __proto__, constructor or prototype are not allowed';
          return null;
      },
      flights: (r) => {
          if (!isValidDayOrEmpty(r.departureDate) || !isValidDayOrEmpty(r.arrivalDate)) return 'departureDate/arrivalDate must be YYYY-MM-DD dates';
          for (const field of ['origin', 'destination', 'provider', 'identifier', 'mode']) {
              if (!isStringOrMissing(r[field], 500)) return `${field} must be text`;
          }
          if (r.mode !== undefined && r.mode !== null && r.mode !== '' && !TRANSPORT_MODES.includes(r.mode)) return `mode must be one of ${TRANSPORT_MODES.join(', ')}`;
          return null;
      },
      visited: (r) => {
          if (!isStringOrMissing(r.type, 50) || !isStringOrMissing(r.code, 100)) return 'type/code must be text';
          if (r.type && !['country', 'city'].includes(r.type)) return 'type must be country or city';
          if (r.privacy !== undefined && r.privacy !== null && !['workspace', 'private'].includes(r.privacy)) return 'privacy must be workspace or private';
          if (r.entityKind !== undefined && r.entityKind !== null && !['country', 'region', 'city', 'poi', 'group'].includes(r.entityKind)) return 'entityKind is not valid';
          if (!isNumberInRange(r.lat, -90, 90) || !isNumberInRange(r.lng, -180, 180)) return 'lat/lng must be finite coordinates in [-90..90] and [-180..180]';
          if (!isStringOrMissing(r.name, 500) || !isStringOrMissing(r.countryCode, 50) || !isStringOrMissing(r.regionCode, 50) || !isStringOrMissing(r.notes, 20000)) return 'field exceeds text limit';
          if (!isArrayOrMissing(r.residenceStatuses) || !isArrayOrMissing(r.visitEvents) || !isArrayOrMissing(r.residenceIntervals) || !isArrayOrMissing(r.tags) || !isArrayOrMissing(r.aliases)) return 'list fields must be arrays';
          if (!isPlainObjectOrMissing(r.wishlistMeta) || !isPlainObjectOrMissing(r.rejectionFingerprints)) return 'wishlistMeta and rejectionFingerprints must be objects';
          if (r.rating !== undefined && r.rating !== null && !(Number.isFinite(r.rating) && r.rating >= 1 && r.rating <= 5)) return 'rating must be between 1 and 5';
          if (hasDangerousKey(r)) return 'keys named __proto__, constructor or prototype are not allowed';
          return null;
      },
      configs: (r) => (!isArrayOrMissing(r.holidays) ? 'holidays must be a list' : null),
      leave: (r) => {
          if (typeof r.memberId !== 'string' || !r.memberId) return 'memberId is required';
          if (typeof r.startDate !== 'string' || !r.startDate || !isValidDayOrEmpty(r.startDate)) return 'startDate must be a YYYY-MM-DD date';
          if (r.endDate !== undefined && r.endDate !== null && r.endDate !== '' && !isValidDayOrEmpty(r.endDate)) return 'endDate must be a YYYY-MM-DD date';
          if (r.endDate && String(r.endDate).slice(0, 10) < String(r.startDate).slice(0, 10)) return 'endDate must not be before startDate';
          if (r.state !== undefined && r.state !== null && !LEAVE_STATES.includes(r.state)) return `state must be one of ${LEAVE_STATES.join(', ')}`;
          for (const field of ['allocations', 'excludedDates']) if (!isArrayOrMissing(r[field])) return `${field} must be a list`;
          if (!isStringOrMissing(r.name, 500) || !isStringOrMissing(r.note, 5000)) return 'name/note must be text';
          if (!isStringOrMissing(r.tripId, 200) || !isStringOrMissing(r.entitlementId, 200)) return 'tripId/entitlementId must be text';
          return null;
      },
      // Hike, Bike, Run (D-09). The track is an encoded polyline; cells are the H3 cells the activity passed through.
      activities: (r) => {
          if (typeof r.sport !== 'string' || !r.sport || r.sport.length > 50) return 'sport is required (max 50 characters)';
          if (typeof r.startTime !== 'string' || !ISO_DATE_TIME.test(r.startTime) || isNaN(new Date(r.startTime).getTime())) return 'startTime must be an ISO date-time';
          if (!isStringOrMissing(r.name, 500) || !isStringOrMissing(r.externalId, 200) || !isStringOrMissing(r.timezone, 100)) return 'name/externalId/timezone must be text';
          if (r.source !== undefined && r.source !== null && !ACTIVITY_SOURCES.includes(r.source)) return `source must be one of ${ACTIVITY_SOURCES.join(', ')}`;
          const L = ACTIVITY_LIMITS;
          if (!isNumberInRange(r.distanceM, 0, L.distanceM)) return 'distanceM must be a number of metres';
          for (const field of ['movingTimeS', 'elapsedTimeS']) if (!isNumberInRange(r[field], 0, L.durationS)) return `${field} must be a number of seconds`;
          if (!isNumberInRange(r.elevationGainM, 0, L.elevationM)) return 'elevationGainM must be a number of metres';
          for (const field of ['avgHeartRate', 'maxHeartRate']) if (!isNumberInRange(r[field], 0, L.heartRate)) return `${field} must be beats per minute`;
          if (!isNumberInRange(r.calories, 0, L.calories)) return 'calories must be a number';
          if (!isStringOrMissing(r.track, L.trackChars)) return `track must be an encoded polyline (max ${L.trackChars} characters)`;
          if (r.bbox !== undefined && r.bbox !== null) {
              const b = r.bbox;
              if (!Array.isArray(b) || b.length !== 4 || !b.every(n => typeof n === 'number' && Number.isFinite(n))
                  || b[0] < -180 || b[2] > 180 || b[1] < -90 || b[3] > 90 || b[0] > b[2] || b[1] > b[3]) return 'bbox must be [west, south, east, north]';
          }
          if (r.cells !== undefined && r.cells !== null) {
              if (!Array.isArray(r.cells) || r.cells.length > L.cells || !r.cells.every(c => typeof c === 'string' && H3_CELL.test(c))) return `cells must be a list of H3 cell ids (max ${L.cells})`;
          }
          if (r.streams !== undefined && r.streams !== null) {
              const problem = activityStreamsProblem(r.streams);
              if (problem) return problem;
          }
          const sourcesProblem = activitySourcesProblem(r);
          if (sourcesProblem) return sourcesProblem;
          // WG-21 (D-32): the member's link to a trip; places are place ids they chose (at most 20).
          if (r.trip !== undefined && r.trip !== null) {
              const t = r.trip;
              if (typeof t !== 'object' || Array.isArray(t) || typeof t.tripId !== 'string' || !t.tripId || t.tripId.length > 200) return 'trip must have a tripId';
              if (typeof t.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(t.day)) return 'trip.day must be a YYYY-MM-DD date';
              if (t.placeIds !== undefined && (!Array.isArray(t.placeIds) || t.placeIds.length > 20 || !t.placeIds.every(id => typeof id === 'string' && id && id.length <= 200))) return 'trip.placeIds must be a list of place ids (max 20)';
              if (typeof t.linkedAt !== 'string' || !ISO_DATE_TIME.test(t.linkedAt)) return 'trip.linkedAt must be an ISO date-time';
              if (Object.keys(t).some(k => !['tripId', 'day', 'placeIds', 'linkedAt'].includes(k))) return 'trip has an unknown field';
          }
          if (r.shared !== undefined && r.shared !== null && typeof r.shared !== 'boolean') return 'shared must be true or false';
          if (hasDangerousKey(r)) return 'keys named __proto__, constructor or prototype are not allowed';
          return null;
      },
      // Trip Studio drafts (D-13): personal, owner-only plans that are not trips. Choices refer to catalog ids.
      studio_drafts: (r) => {
          if (!isStringOrMissing(r.name, 200)) return 'name must be text (max 200 characters)';
          if (!isStringOrMissing(r.packId, 40) || !isStringOrMissing(r.packVersion, 40)) return 'packId/packVersion must be text';
          if (!isPlainObjectOrMissing(r.brief)) return 'brief must be an object';
          if (!isArrayOrMissing(r.destinations) || (r.destinations || []).length > 200) return 'destinations must be a list (max 200)';
          if (!isArrayOrMissing(r.items) || (r.items || []).length > 2000) return 'items must be a list (max 2000)';
          for (const item of r.items || []) {
              if (!item || typeof item !== 'object' || typeof item.placeId !== 'string' || !item.placeId || item.placeId.length > 200) return 'each item needs a placeId';
              if (!STUDIO_ITEM_STATES.includes(item.state)) return `item state must be one of ${STUDIO_ITEM_STATES.join(', ')}`;
              if (!isStringOrMissing(item.note, 1000) || !isStringOrMissing(item.name, 200)) return 'item note/name must be text';
          }
          for (const d of r.destinations || []) {
              if (!d || typeof d !== 'object' || typeof d.id !== 'string' || !d.id || d.id.length > 200) return 'each destination needs an id';
              if (!isNumberInRange(d.nights, 0, 365)) return 'destination nights must be 0-365';
          }
          if (!isArrayOrMissing(r.custom) || (r.custom || []).length > 200) return 'custom must be a list (max 200)';
          if (!isArrayOrMissing(r.pins) || (r.pins || []).length > 500) return 'pins must be a list (max 500)';
          if (!isStringOrMissing(r.tripId, 200)) return 'tripId must be text';
          if (!isArrayOrMissing(r.transferTimes) || (r.transferTimes || []).length > 200) return 'transferTimes must be a list (max 200)';
          for (const t of r.transferTimes || []) {
              if (!t || typeof t !== 'object' || typeof t.from !== 'string' || typeof t.to !== 'string' || !isNumberInRange(t.hours, 0, 48)) return 'each transfer time needs from, to and hours (0-48)';
          }
          for (const p of r.pins || []) {
              if (!p || typeof p !== 'object' || typeof p.placeId !== 'string' || !p.placeId || p.placeId.length > 200) return 'each pin needs a placeId';
              if (typeof p.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(p.date)) return 'each pin needs a date (YYYY-MM-DD)';
          }
          if (hasDangerousKey(r)) return 'keys named __proto__, constructor or prototype are not allowed';
          return null;
      },
      // A member's own note, tags and rating on a shared place (WG-03, places/placeCore.mjs).
      saved_places: (r) => (placeCore ? placeCore.savedPlaceProblem(r) : 'the server is still starting'),
      // A member's own visits and collections (WG-04, places/visitCore.mjs and collectionCore.mjs).
      visits: (r) => (visitCore ? visitCore.visitProblem(r) : 'the server is still starting'),
      collections: (r) => (collectionCore ? collectionCore.collectionProblem(r) : 'the server is still starting'),
      // A member's own planned routes (WG-12, outdoor/plannedRouteCore.mjs).
      planned_routes: (r) => (plannedRouteCore ? plannedRouteCore.plannedRouteProblem(r) : 'the server is still starting'),
      // A member's own journal entries (WG-18, journal/journalCore.mjs).
      journal_entries: (r) => (journalCore ? journalCore.journalProblem(r) : 'the server is still starting'),
      users: (r) => {
          if (!isStringOrMissing(r.name, 200)) return 'name must be text (max 200 characters)';
          if (r.email !== undefined && r.email !== null && (typeof r.email !== 'string' || (r.email && !EMAIL_PATTERN.test(r.email.trim())))) return 'email is not valid';
          if (r.profilePicture !== undefined && r.profilePicture !== null) {
              if (typeof r.profilePicture !== 'string' || r.profilePicture.length > MAX_AVATAR_CHARS || !AVATAR_PATTERN.test(r.profilePicture)) {
                  return 'profilePicture must be a PNG, JPEG, WebP or GIF image under 1 MB';
              }
          }
          return null;
      },
  };

  function validateRecord(table, record) {
      if (!record || typeof record !== 'object' || Array.isArray(record)) return 'Record must be a JSON object';
      if (typeof record.id !== 'string' || !RECORD_ID_PATTERN.test(record.id)) return 'Record id must be 1–200 characters without spaces or slashes';
      const limit = MAX_RECORD_BYTES[table] || MAX_RECORD_BYTES.default;
      if (Buffer.byteLength(JSON.stringify(record)) > limit) return `Record is too large (max ${Math.round(limit / 1024)} KB)`;
      const rule = RECORD_RULES[table];
      return rule ? rule(record) : null;
  }

  const assertValidRecords = (table, records) => {
      for (const record of records) {
          const problem = validateRecord(table, record);
          if (problem) throw new HttpError(400, `Invalid ${table} record${record && typeof record.id === 'string' ? ` "${record.id.slice(0, 60)}"` : ''}: ${problem}`);
      }
  };

  // --- Record ownership (SEC-001) ---
  // Trips: readable by participants (or anyone when Public), writable by participants; admins see all.
  // Flights / land journeys / atlas records: a shared household log that everyone can read, but only
  // the record's owner (ownerId) or an admin may change; records without an owner are admin-managed.
  const normKey = (v) => String(v ?? '').toLowerCase().trim();
  const isAdminUser = (user) => user?.role === 'Admin';
  const isTripParticipant = (trip, user) => {
      const keys = new Set([user.id, user.email].filter(Boolean).map(normKey));
      return Array.isArray(trip?.participants) && trip.participants.some(p => keys.has(normKey(p)));
  };
  const OWNERSHIP = {
      trips: {
          canRead: (trip, user) => isAdminUser(user) || trip.privacy === 'Public' || isTripParticipant(trip, user),
          canWrite: (trip, user) => isAdminUser(user) || isTripParticipant(trip, user),
          // A new trip always includes its creator, so they can't lock themselves out of it.
          // The creator is recorded (F-18). A new trip also includes its creator, so they can't lock themselves out.
          prepareNew: (trip, user) => {
              const withCreator = { ...trip, createdBy: user.id };
              return (isAdminUser(user) || isTripParticipant(trip, user))
                  ? withCreator
                  : { ...withCreator, participants: [...(Array.isArray(trip.participants) ? trip.participants : []), user.id] };
          },
          // Any participant may edit a trip, but only its creator or an admin may change who is on it or its privacy.
          // Trips saved before createdBy existed have no creator, so every participant stays a co-owner of those.
          prepareUpdate: (incoming, existing, user) => {
              const next = existing.createdBy ? { ...incoming, createdBy: existing.createdBy } : incoming;
              if (existing.createdBy && user && !isAdminUser(user) && user.id !== existing.createdBy) {
                  const ids = (t) => (Array.isArray(t.participants) ? t.participants : []).map(normKey).sort().join('|');
                  if (ids(incoming) !== ids(existing) || (incoming.privacy || 'Private') !== (existing.privacy || 'Private')) {
                      throw new HttpError(403, 'Only the person who created this trip can change who is on it or its privacy');
                  }
              }
              return next;
          },
      },
      flights: {
          canRead: () => true,
          canWrite: (rec, user) => isAdminUser(user) || (!!rec.ownerId && rec.ownerId === user.id),
          // A leg without a mode is a flight (F-05); the mode is always stored so every reader agrees.
          prepareNew: (rec, user) => ({ ...rec, mode: rec.mode || 'Flight', ownerId: user.id }),
          prepareUpdate: (incoming, existing) => ({ ...incoming, mode: incoming.mode || 'Flight', ownerId: existing.ownerId }),
      },
  };
  // Atlas entries default to household-readable unless marked `privacy: 'private'`, in which case only their
  // owner may read or mutate them (`ATL-11`, `AT-18`).
  OWNERSHIP.visited = {
      ...OWNERSHIP.flights,
      canRead: (rec, user) => rec.privacy === 'private' ? (!!user && !!rec.ownerId && rec.ownerId === user.id) : true,
      canWrite: (rec, user) => rec.privacy === 'private'
          ? (!!user && !!rec.ownerId && rec.ownerId === user.id)
          : (isAdminUser(user) || (!!rec.ownerId && rec.ownerId === user.id)),
      prepareNew: (rec, user) => ({ ...rec, ownerId: user.id }),
      prepareUpdate: (incoming, existing) => ({ ...incoming, ownerId: existing.ownerId }),
  };

  // Leave (leave Phase 1): the household calendar shows everyone's time off, so every member reads every entry; only
  // the member it is for, or an admin, may add, change or remove it. A member cannot hand an entry to someone else.
  const leaveOwner = (rec, user) => isAdminUser(user) || (!!rec.memberId && normKey(rec.memberId) === normKey(user.id));
  OWNERSHIP.leave = {
      canRead: () => true,
      canWrite: leaveOwner,
      prepareNew: (rec, user) => {
          if (!leaveOwner(rec, user)) throw new HttpError(403, 'You can only add leave for yourself');
          return { ...rec, createdBy: user.id };
      },
      prepareUpdate: (incoming, existing, user) => {
          if (!isAdminUser(user) && normKey(incoming.memberId) !== normKey(existing.memberId)) throw new HttpError(403, 'Only an administrator can move leave to another member');
          return existing.createdBy ? { ...incoming, createdBy: existing.createdBy } : incoming;
      },
  };

  // Activities (D-09) are personal: only their owner reads them, unless the owner marks one shared. Admins are not
  // exempt, because a route traces where someone lives and moves. Only the owner changes or deletes an activity.
  const activityOwner = (rec, user) => !!user && !!rec.ownerId && rec.ownerId === user.id;
  OWNERSHIP.activities = {
      canRead: (rec, user) => activityOwner(rec, user) || rec.shared === true,
      canWrite: activityOwner,
      prepareNew: (rec, user) => ({ ...rec, ownerId: user.id }),
      prepareUpdate: (incoming, existing) => ({ ...incoming, ownerId: existing.ownerId }),
  };
  // Trip Studio drafts (D-13) are personal like activities, with no sharing: only the owner reads or writes one.
  OWNERSHIP.studio_drafts = {
      canRead: activityOwner,
      canWrite: activityOwner,
      prepareNew: (rec, user) => ({ ...rec, ownerId: user.id }),
      prepareUpdate: (incoming, existing) => ({ ...incoming, ownerId: existing.ownerId }),
  };
  // Saved places (WG-03) are personal too: what someone keeps, rates or notes about a place is theirs alone.
  OWNERSHIP.saved_places = OWNERSHIP.studio_drafts;
  // Visits and collections (WG-04) are personal in the same way (C-02).
  OWNERSHIP.visits = OWNERSHIP.studio_drafts;
  OWNERSHIP.collections = OWNERSHIP.studio_drafts;
  // Planned routes (WG-12) are personal like recorded activities.
  OWNERSHIP.planned_routes = OWNERSHIP.studio_drafts;
  // Journal entries (WG-18) are private: never shown through trip sharing.
  OWNERSHIP.journal_entries = OWNERSHIP.studio_drafts;
  // A list view needs the summary, not every track and cell list (an activity can be over a megabyte).
  const activitySummary = (rec) => {
      const { track, cells, streams, ...rest } = rec;
      return { ...rest, hasTrack: typeof track === 'string' && track.length > 0, cellCount: Array.isArray(cells) ? cells.length : 0, hasStreams: !!(streams && Array.isArray(streams.d) && streams.d.length > 1) };
  };

  const forbidden = () => new HttpError(403, 'You do not have permission to change this record');

  // --- Optimistic concurrency (REL-005) ---
  // Every stored record carries an integer `version`. A write that names a version must match the
  // stored one (otherwise someone else changed it: 409); every successful write increments it.
  // Writes without a version (older clients, imports) are accepted and still bump it.
  const conflict = (table, id) => new HttpError(409, `This ${table === 'trips' ? 'trip' : table === 'leave' ? 'leave' : 'record'} was changed by someone else. Reload to see the latest version, then try again.`);
  function withNextVersion(table, incoming, existing) {
      const current = Number(existing?.version) || 0;
      if (existing && incoming.version !== undefined && incoming.version !== null && Number(incoming.version) !== current) {
          throw conflict(table, incoming.id);
      }
      return { ...incoming, version: current + 1, updatedAt: new Date().toISOString() };
  }

  // Upserts records after checking the caller may change each existing one (new ones get an owner).
  async function guardedBulkUpsert(client, table, items, user) {
      if (!Array.isArray(items)) throw new HttpError(400, 'Body must be a list of records');
      assertValidRecords(table, items);
      const policy = OWNERSHIP[table];
      if (!policy) return bulkUpsert(client, table, items);
      const ids = items.filter(i => i && i.id).map(i => i.id);
      const existing = new Map();
      for (const id of ids) {
          const { rows } = await client.query(`SELECT data FROM ${table} WHERE id = $1`, [id]);
          if (rows.length > 0) existing.set(id, rows[0].data);
          else if (table === 'trips') await client.query('DELETE FROM trip_shares WHERE trip_id = $1', [id]); // never reuse a link left by an older trip with this id
      }
      const prepared = items.filter(i => i && i.id).map(item => {
          const prev = existing.get(item.id);
          if (!prev) {
              if (table === 'leave' && Number(item.version) > 0) throw conflict(table, item.id);
              return withNextVersion(table, policy.prepareNew(item, user), null);
          }
          if (!policy.canWrite(prev, user)) throw forbidden();
          return withNextVersion(table, policy.prepareUpdate(item, prev, user), prev);
      });
      await bulkUpsert(client, table, prepared);
      return prepared;
  }

  // { id: version } map so clients can continue editing without tripping their own version checks.
  const versionMap = (records) => Object.fromEntries((records || []).map(r => [r.id, r.version]));

  async function guardedDelete(client, table, id, user, expectedVersion) {
      const policy = OWNERSHIP[table];
      if (policy) {
          const lock = expectedVersion === undefined ? '' : ' FOR UPDATE';
          const { rows } = await client.query(`SELECT data FROM ${table} WHERE id = $1${lock}`, [id]);
          const existing = rows[0]?.data;
          if (existing && !policy.canWrite(existing, user)) throw forbidden();
          if (expectedVersion !== undefined && existing?.version !== expectedVersion) throw conflict(table, id);
      }
      if (table === 'trips') await client.query('DELETE FROM trip_shares WHERE trip_id = $1', [id]);
      await client.query(`DELETE FROM ${table} WHERE id = $1`, [id]);
  }

  const getResources = (table) => async (req, res) => {
    try {
      const { limit, offset, status, tripId, after, before, privacy, sort, fields } = req.query;
      const conditions = [];
      const params = [];

      if (status) {
        params.push(status);
        conditions.push(`(data->>'status') = $${params.length}`);
      }
      if (privacy) {
        params.push(privacy);
        conditions.push(`(data->>'privacy') = $${params.length}`);
      }
      if (tripId) {
        params.push(tripId);
        conditions.push(`(data->>'tripId') = $${params.length}`);
      }
      if (after) {
        params.push(after);
        if (table === 'flights') {
          conditions.push(`(data->>'departureDate') >= $${params.length}`);
        } else if (table === 'activities') {
          conditions.push(`(data->>'startTime') >= $${params.length}`);
        } else {
          conditions.push(`(data->>'startDate') >= $${params.length}`);
        }
      }
      if (before) {
        params.push(before);
        if (table === 'flights') {
          conditions.push(`(data->>'departureDate') <= $${params.length}`);
        } else if (table === 'activities') {
          conditions.push(`(data->>'startTime') <= $${params.length}`);
        } else {
          conditions.push(`(data->>'endDate') <= $${params.length}`);
        }
      }

      // Narrow what is read to what the caller could see (audit F-17): a member's request no longer pulls every trip
      // into memory. The SQL is deliberately a superset of canRead (a case-folded text match on the participants);
      // the exact check below still decides, so this can only drop rows that canRead would drop as well.
      if (table === 'trips' && req.user && !isAdminUser(req.user)) {
        const keys = [...new Set([req.user.id, req.user.email].filter(Boolean).map(normKey))];
        // LIKE wildcards inside an id or email are rare; then the prefilter is skipped and the exact check does all the work.
        if (keys.length > 0 && keys.every(k => !/[%_\\]/.test(k))) {
          const likes = keys.map(k => { params.push(`%${k}%`); return `lower(data->>'participants') LIKE $${params.length}`; });
          conditions.push(`((data->>'privacy') = 'Public' OR ${likes.join(' OR ')})`);
        }
      }

      // Activities: read only the caller's own and the shared ones; canRead below still decides.
      if (table === 'activities') {
        params.push(req.user ? req.user.id : '');
        conditions.push(`((data->>'ownerId') = $${params.length} OR (data->>'shared') = 'true')`);
      }

      if (table === 'studio_drafts' || table === 'saved_places' || table === 'visits' || table === 'collections' || table === 'planned_routes' || table === 'journal_entries') {
        params.push(req.user ? req.user.id : '');
        conditions.push(`(data->>'ownerId') = $${params.length}`);
      }
      if (table === 'visited') {
        params.push(req.user ? req.user.id : '');
        conditions.push(`((data->>'privacy') IS NULL OR (data->>'privacy') <> 'private' OR (data->>'ownerId') = $${params.length})`);
      }

      let query = `SELECT data FROM ${table}`;
      if (conditions.length > 0) {
        query += ` WHERE ${conditions.join(' AND ')}`;
      }

      if (sort === 'desc') {
        if (table === 'flights') {
          query += ` ORDER BY (data->>'departureDate') DESC`;
        } else if (table === 'activities') {
          query += ` ORDER BY (data->>'startTime') DESC`;
        } else if (table === 'trips' || table === 'events' || table === 'leave') {
          query += ` ORDER BY (data->>'startDate') DESC`;
        } else if (table === 'studio_drafts') {
          query += ` ORDER BY (data->>'updatedAt') DESC`;
        }
      } else if (sort === 'asc') {
        if (table === 'flights') {
          query += ` ORDER BY (data->>'departureDate') ASC`;
        } else if (table === 'activities') {
          query += ` ORDER BY (data->>'startTime') ASC`;
        } else if (table === 'trips' || table === 'events' || table === 'leave') {
          query += ` ORDER BY (data->>'startDate') ASC`;
        }
      }

      const parsedLimit = parseInt(limit, 10);
      const parsedOffset = parseInt(offset, 10);
      const hasLimit = !isNaN(parsedLimit) && parsedLimit > 0;
      const hasOffset = !isNaN(parsedOffset) && parsedOffset >= 0;
      const policy = OWNERSHIP[table];

      // With a read policy, who may see a record is decided in code, so the page is cut after
      // filtering. Cutting in SQL first returned short or shifted pages for non-admins.
      if (!policy) {
        if (hasLimit) { params.push(parsedLimit); query += ` LIMIT $${params.length}`; }
        if (hasOffset) { params.push(parsedOffset); query += ` OFFSET $${params.length}`; }
      }

      const { rows } = await pool.query(query, params);
      let records = rows.map(r => r.data);
      if (policy) {
        records = records.filter(r => policy.canRead(r, req.user));
        const start = hasOffset ? parsedOffset : 0;
        if (hasOffset || hasLimit) records = records.slice(start, hasLimit ? start + parsedLimit : undefined);
      }
      if (table === 'activities' && fields === 'summary') records = records.map(activitySummary);
      // The page's exploration stats need every cell but no track: tracks are most of the bytes.
      else if (table === 'activities' && fields === 'cells') records = records.map(r => ({ ...activitySummary(r), cells: Array.isArray(r.cells) ? r.cells : [] }));
      // The activity map: each route simplified to a few thousand characters, no cells.
      else if (table === 'activities' && fields === 'map') records = records.map(r => ({ ...activitySummary(r), mapTrack: cachedMapTrack(r) }));
      res.json(records);
    } catch (err) {
      sendError(res, err, 500, `Failed to retrieve ${table}`);
    }
  };

  /**
   * High-performance multi-row bulk upsert helper
   */
  async function bulkUpsert(client, table, items, chunkSize = 500) {
    if (!items || !Array.isArray(items) || items.length === 0) return 0;
    // Postgres rejects a multi-row upsert that touches the same id twice; the last copy wins.
    items = Array.from(new Map(items.filter(item => item && item.id).map(item => [item.id, item])).values());
    let count = 0;
    for (let i = 0; i < items.length; i += chunkSize) {
      const chunk = items.slice(i, i + chunkSize).filter(item => item && item.id);
      if (chunk.length === 0) continue;
      const values = [];
      const params = [];
      chunk.forEach((item, idx) => {
        values.push(`($${idx * 2 + 1}, $${idx * 2 + 2})`);
        params.push(item.id, JSON.stringify(item));
      });
      await client.query(`
        INSERT INTO ${table} (id, data)
        VALUES ${values.join(', ')}
        ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data
      `, params);
      count += chunk.length;
    }
    return count;
  }

  const createResource = (table) => async (req, res) => {
    const resource = req.body;
    if (!resource || typeof resource !== 'object' || !resource.id) return res.status(400).json({ error: 'ID is required' });
    let created = resource;
    const problem = validateRecord(table, resource);
    if (problem) return res.status(400).json({ error: `Invalid ${table} record: ${problem}` });
    
    try {
      await withTransaction(async (client) => {
        // Creating never overwrites an existing record; updates go through PUT /:id.
        const { rows } = await client.query(`SELECT 1 FROM ${table} WHERE id = $1`, [resource.id]);
        if (rows.length > 0) throw new HttpError(409, `A record with id ${resource.id} already exists`);
        // One visit per member per trip item (WG-04): answering "Did you go?" twice updates instead of adding a copy.
        if (table === 'visits' && resource.tripId && resource.itemId && req.user) await assertOneVisitPerItem(client, { ...resource, ownerId: req.user.id });
        if (table === 'trips') await client.query('DELETE FROM trip_shares WHERE trip_id = $1', [resource.id]);
        created = withNextVersion(table, OWNERSHIP[table] ? OWNERSHIP[table].prepareNew(resource, req.user) : resource, null);
        await client.query(`INSERT INTO ${table} (id, data) VALUES ($1, $2)`, [created.id, JSON.stringify(created)]);
      });
      res.status(201).json(created);
    } catch (err) {
      if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.visitId ? { visitId: err.visitId } : {}) });
      if (err.code === '23505') return res.status(409).json({ error: `A record with id ${resource.id} already exists` });
      sendError(res, err, 500, `Failed to create ${table}`);
    }
  };

  const updateResource = (table) => async (req, res) => {
    const { id } = req.params;
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Body must be a JSON object' });
    }
    // The URL decides which record is written; a different body id is ignored (REL-011).
    const resource = { ...req.body, id };
    
    try {
      const saved = await withTransaction(async (client) => {
        const [record] = await guardedBulkUpsertOne(client, table, resource, req.user);
        return record;
      });
      res.json(saved);
    } catch (err) {
      if (err instanceof HttpError) return res.status(err.status).json({ error: err.message, ...(err.visitId ? { visitId: err.visitId } : {}) });
      sendError(res, err, 500, `Failed to update ${table}`);
    }
  };

  // A member has at most one visit per trip item (WG-04); the 409 names the visit to update instead.
  async function assertOneVisitPerItem(client, visit) {
    const { rows } = await client.query(
      "SELECT id FROM visits WHERE data->>'ownerId' = $1 AND data->>'tripId' = $2 AND data->>'itemId' = $3 AND id <> $4",
      [String(visit.ownerId || ''), String(visit.tripId), String(visit.itemId), String(visit.id)],
    );
    if (rows.length > 0) throw Object.assign(new HttpError(409, 'This trip item already has a visit'), { visitId: rows[0].id });
  }

  // Single-record variant of guardedBulkUpsert that returns the stored record.
  async function guardedBulkUpsertOne(client, table, record, user) {
    assertValidRecords(table, [record]);
    const policy = OWNERSHIP[table];
    let prepared = record;
    const { rows } = await client.query(`SELECT data FROM ${table} WHERE id = $1`, [record.id]);
    const existing = rows[0]?.data || null;
    if (!existing && table === 'leave' && Number(record.version) > 0) throw conflict(table, record.id);
    if (!existing && table === 'trips') await client.query('DELETE FROM trip_shares WHERE trip_id = $1', [record.id]);
    if (policy) {
      if (!existing) prepared = policy.prepareNew(record, user);
      else if (!policy.canWrite(existing, user)) throw forbidden();
      else prepared = policy.prepareUpdate(record, existing, user);
    }
    if (table === 'visits' && prepared.tripId && prepared.itemId) await assertOneVisitPerItem(client, prepared);
    prepared = withNextVersion(table, prepared, existing);
    await client.query(
      `INSERT INTO ${table} (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = $2`,
      [prepared.id, JSON.stringify(prepared)]
    );
    return [prepared];
  }

  const deleteResource = (table) => async (req, res) => {
    const { id } = req.params;
    try {
      await withTransaction(async (client) => {
        await guardedDelete(client, table, id, req.user);
      });
      res.json({ success: true });
    } catch (err) {
      if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
      sendError(res, err, 500, `Failed to delete ${table}`);
    }
  };

  return { placeCoreLoading, withTransaction, validateRecord, isTripParticipant, OWNERSHIP, withNextVersion, guardedBulkUpsert, versionMap, guardedDelete, getResources, bulkUpsert, createResource, updateResource, deleteResource };
};
