-- WanderGrid database schema.
-- GENERATED from dbSchema.js by `npm run schema` in backend_files/. Do not edit by hand: change dbSchema.js and
-- regenerate. The server creates all of this itself at startup; this file is for reading and for manual setups.
-- Changes to the shape of stored JSON are numbered migrations in migrations/ and are not part of this file.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS entitlements (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS configs (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS flights (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS visited (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS leave (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS activities (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS studio_drafts (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS saved_places (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS visits (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS planned_routes (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS journal_entries (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS location_tracks (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS studio_pack_drafts (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY CHECK (key <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS global_airports (
  id SERIAL PRIMARY KEY,
  iata VARCHAR(10) CHECK (iata <> ''),
  city_name TEXT,
  airport_name TEXT,
  icao TEXT,
  latitude DOUBLE PRECISION,
  longitude DOUBLE PRECISION,
  country_code TEXT,
  country TEXT,
  timezone TEXT,
  kind TEXT
);

CREATE TABLE IF NOT EXISTS global_carriers (
  id SERIAL PRIMARY KEY,
  iata VARCHAR(10) CHECK (iata <> ''),
  company_name TEXT,
  country_or_territory TEXT,
  icao TEXT,
  active BOOLEAN
);

CREATE TABLE IF NOT EXISTS geocoding_cache (
  query TEXT PRIMARY KEY CHECK (query <> ''),
  results JSONB NOT NULL,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS cached_routes (
  id SERIAL PRIMARY KEY,
  route_key VARCHAR(255) UNIQUE CHECK (route_key <> ''),
  payload JSONB NOT NULL,
  updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS trip_shares (
  token TEXT PRIMARY KEY CHECK (token <> ''),
  trip_id TEXT NOT NULL UNIQUE,
  created_by TEXT,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS map_shares (
  token TEXT PRIMARY KEY CHECK (token <> ''),
  owner_id TEXT NOT NULL,
  title TEXT,
  snapshot JSONB NOT NULL,
  expires_at TIMESTAMP,
  created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS api_tokens (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  user_id TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  data JSONB NOT NULL
);

CREATE TABLE IF NOT EXISTS catalog_packs (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS catalog_entities (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  pack_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  destination_id TEXT,
  country_code TEXT,
  lat DOUBLE PRECISION,
  lon DOUBLE PRECISION,
  search TEXT,
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS catalog_links (
  place_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  external_id TEXT,
  checked_at TEXT NOT NULL, PRIMARY KEY (place_id, provider)
);

CREATE TABLE IF NOT EXISTS studio_open_cache (
  key TEXT PRIMARY KEY CHECK (key <> ''),
  value JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE TABLE IF NOT EXISTS flight_monitors (
  instance_id TEXT PRIMARY KEY CHECK (instance_id <> ''),
  flight_number TEXT NOT NULL,
  departure_date TEXT NOT NULL,
  origin TEXT,
  destination TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  priority INTEGER NOT NULL DEFAULT 50,
  next_check_at TEXT,
  last_checked_at TEXT,
  last_success_at TEXT,
  lease_until TEXT,
  lease_owner TEXT,
  attempt_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  last_provider TEXT,
  last_snapshot JSONB,
  event_fingerprint TEXT,
  subscriber_refs JSONB NOT NULL DEFAULT '[]'::jsonb,
  paused BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS flight_events (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  instance_id TEXT NOT NULL,
  flight_id TEXT,
  trip_id TEXT,
  user_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  severity TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT,
  old_value JSONB,
  new_value JSONB,
  source TEXT,
  occurrence_key TEXT NOT NULL,
  read_at TEXT,
  dismissed_at TEXT,
  resolved_at TEXT,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS aviation_provider_usage (
  provider_id TEXT NOT NULL CHECK (provider_id <> ''),
  period_type TEXT NOT NULL CHECK (period_type IN ('day', 'month')),
  period_key TEXT NOT NULL CHECK (period_key <> ''),
  calls INTEGER NOT NULL DEFAULT 0,
  cost_units INTEGER NOT NULL DEFAULT 0,
  errors INTEGER NOT NULL DEFAULT 0,
  last_called_at TEXT, PRIMARY KEY (provider_id, period_type, period_key)
);

CREATE TABLE IF NOT EXISTS aviation_enrichment_jobs (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  status TEXT NOT NULL,
  dry_run BOOLEAN NOT NULL DEFAULT FALSE,
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  progress JSONB NOT NULL DEFAULT '{}'::jsonb,
  results JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS places (
  id TEXT PRIMARY KEY CHECK (id <> ''),
  lat DOUBLE PRECISION NOT NULL,
  lon DOUBLE PRECISION NOT NULL,
  merged_into TEXT,
  data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
);

CREATE TABLE IF NOT EXISTS place_refs (
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  place_id TEXT NOT NULL, PRIMARY KEY (provider, external_id)
);

-- Indexes
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users ((LOWER(data->>'email'))) WHERE (data->>'email' IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_users_calendar_token ON users ((data->>'calendarToken')) WHERE (data->>'calendarToken' IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_trips_status ON trips ((data->>'status'));
CREATE INDEX IF NOT EXISTS idx_trips_start_date ON trips ((data->>'startDate'));
CREATE INDEX IF NOT EXISTS idx_leave_member ON leave ((data->>'memberId'));
CREATE INDEX IF NOT EXISTS idx_trips_end_date ON trips ((data->>'endDate'));
CREATE INDEX IF NOT EXISTS idx_trips_privacy ON trips ((data->>'privacy'));
CREATE INDEX IF NOT EXISTS idx_studio_drafts_owner ON studio_drafts ((data->>'ownerId'));
CREATE INDEX IF NOT EXISTS idx_places_lat_lon ON places (lat, lon);
CREATE INDEX IF NOT EXISTS idx_place_refs_place ON place_refs (place_id);
CREATE INDEX IF NOT EXISTS idx_saved_places_owner ON saved_places ((data->>'ownerId'));
CREATE INDEX IF NOT EXISTS idx_visits_owner_place ON visits ((data->>'ownerId'), (data->>'placeId'));
CREATE INDEX IF NOT EXISTS idx_collections_owner ON collections ((data->>'ownerId'));
CREATE INDEX IF NOT EXISTS idx_catalog_entities_pack_kind ON catalog_entities (pack_id, kind);
CREATE INDEX IF NOT EXISTS idx_catalog_entities_destination ON catalog_entities (destination_id);
CREATE INDEX IF NOT EXISTS idx_activities_owner_start ON activities ((data->>'ownerId'), (data->>'startTime'));
CREATE INDEX IF NOT EXISTS idx_flights_departure_date ON flights ((data->>'departureDate'));
CREATE INDEX IF NOT EXISTS idx_flights_provider_identifier ON flights ((data->>'provider'), (data->>'identifier'));
CREATE INDEX IF NOT EXISTS idx_global_airports_iata ON global_airports (iata);
CREATE INDEX IF NOT EXISTS idx_global_carriers_iata ON global_carriers (iata);
CREATE INDEX IF NOT EXISTS idx_geocoding_cache_created_at ON geocoding_cache (created_at);
CREATE INDEX IF NOT EXISTS idx_cached_routes_route_key ON cached_routes (route_key);
CREATE INDEX IF NOT EXISTS idx_flight_monitors_next_check ON flight_monitors (status, paused, next_check_at);
CREATE INDEX IF NOT EXISTS idx_flight_events_user_created ON flight_events (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_flight_events_instance ON flight_events (instance_id, occurrence_key);
CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens (user_id);

-- Dropped on existing databases (never used by a query)
DROP INDEX IF EXISTS idx_trips_data;
DROP INDEX IF EXISTS idx_users_data;
DROP INDEX IF EXISTS idx_flights_data;
DROP INDEX IF EXISTS idx_events_data;
DROP INDEX IF EXISTS idx_configs_data;
DROP INDEX IF EXISTS idx_airports_iata;
DROP INDEX IF EXISTS idx_carriers_iata;
