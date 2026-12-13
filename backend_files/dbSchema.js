'use strict';
// Creates the tables and indexes that are missing (CREATE ... IF NOT EXISTS), then runs the numbered migrations
// (D-06). Retries while the database starts. Moved out of server.js unchanged (decision D-07).
const { runMigrations } = require('./migrations');

module.exports = function createInitDb({ pool, onReady }) {
  // Initialize Database Schema with automatic retry mechanism
  const initDb = async (retries = 10, delayMs = 3000) => {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        console.log(`Connecting to database (attempt ${attempt}/${retries})...`);
        const client = await pool.connect();
        try {
          // We use a generic structure where 'data' contains the JSON object
          // and 'id' is extracted for easier lookups.
          const tables = ['users', 'trips', 'events', 'entitlements', 'configs', 'flights', 'visited', 'leave', 'activities', 'studio_drafts', 'saved_places', 'visits', 'collections', 'planned_routes', 'journal_entries', 'location_tracks', 'studio_pack_drafts', 'attachments'];
          
          for (const table of tables) {
            await client.query(`
              CREATE TABLE IF NOT EXISTS ${table} (
                id TEXT PRIMARY KEY CHECK (id <> ''),
                data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
              );
            `);
          }

          // Settings is a singleton, key-value store
          await client.query(`
              CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY CHECK (key <> ''),
                data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
              );
          `);

          // Global airports database table
          await client.query(`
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
          `);
          // Installs from before the airport table carried positions (airportData.js) gain the columns here; the
          // table is reference data rebuilt by every refresh, so there is nothing to backfill.
          for (const col of ['icao TEXT', 'latitude DOUBLE PRECISION', 'longitude DOUBLE PRECISION', 'country_code TEXT', 'country TEXT', 'timezone TEXT', 'kind TEXT']) {
              await client.query(`ALTER TABLE global_airports ADD COLUMN IF NOT EXISTS ${col}`);
          }
          
          // Global carriers database table
          await client.query(`
              CREATE TABLE IF NOT EXISTS global_carriers (
                id SERIAL PRIMARY KEY,
                iata VARCHAR(10) CHECK (iata <> ''),
                company_name TEXT,
                country_or_territory TEXT,
                icao TEXT,
                active BOOLEAN
              );
          `);
          // Installs from before carriers carried ICAO codes (carrierData.js) gain the columns here; the table is
          // reference data rebuilt by every refresh, so there is nothing to backfill.
          for (const col of ['icao TEXT', 'active BOOLEAN']) {
              await client.query(`ALTER TABLE global_carriers ADD COLUMN IF NOT EXISTS ${col}`);
          }

          // Global geocoding cache table
          await client.query(`
              CREATE TABLE IF NOT EXISTS geocoding_cache (
                query TEXT PRIMARY KEY CHECK (query <> ''),
                results JSONB NOT NULL,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
              );
          `);

          // Global route-flights cache table
          await client.query(`
              CREATE TABLE IF NOT EXISTS cached_routes (
                id SERIAL PRIMARY KEY,
                route_key VARCHAR(255) UNIQUE CHECK (route_key <> ''),
                payload JSONB NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
              );
          `);

          // Public trip links: one row per trip that is shared; the token is the only key (sharedTrip.js)
          await client.query(`
              CREATE TABLE IF NOT EXISTS trip_shares (
                token TEXT PRIMARY KEY CHECK (token <> ''),
                trip_id TEXT NOT NULL UNIQUE,
                created_by TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
              );
          `);

          // Privacy-aware public map snapshot links (STORY-04): explicit opt-in immutable snapshots with expiry and revocation
          await client.query(`
              CREATE TABLE IF NOT EXISTS map_shares (
                token TEXT PRIMARY KEY CHECK (token <> ''),
                owner_id TEXT NOT NULL,
                title TEXT,
                snapshot JSONB NOT NULL,
                expires_at TIMESTAMP,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
              );
          `);

          // Personal API tokens (WG-01, D-20): only a SHA-256 hash of each secret is kept. Credentials, so never in
          // backups; deleting the user deletes them (auth.js).
          await client.query(`
              CREATE TABLE IF NOT EXISTS api_tokens (
                id TEXT PRIMARY KEY CHECK (id <> ''),
                user_id TEXT NOT NULL,
                token_hash TEXT NOT NULL UNIQUE,
                data JSONB NOT NULL
              );
          `);

          // Trip Studio catalog (D-13): installed destination packs and their records. Reference data, rebuilt by
          // installing a pack (tripStudio/routes.js); not in backups.
          await client.query(`
              CREATE TABLE IF NOT EXISTS catalog_packs (
                id TEXT PRIMARY KEY CHECK (id <> ''),
                data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
              );
          `);
          await client.query(`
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
          `);

          // Trip Studio phase 4: which record at an outside source (Tripadvisor, Google) is a pack place. Only the
          // source's id is kept (their terms allow ids, not content); external_id NULL = checked, no match.
          await client.query(`
              CREATE TABLE IF NOT EXISTS catalog_links (
                place_id TEXT NOT NULL,
                provider TEXT NOT NULL,
                external_id TEXT,
                checked_at TEXT NOT NULL,
                PRIMARY KEY (place_id, provider)
              );
          `);

          // Persistent warm cache for no-key open sources & daily Transitous quota counter.
          await client.query(`
              CREATE TABLE IF NOT EXISTS studio_open_cache (
                key TEXT PRIMARY KEY CHECK (key <> ''),
                value JSONB NOT NULL,
                expires_at TIMESTAMPTZ NOT NULL
              );
          `);

          // Flights 2.0 (Phase 3): durable canonical flight monitoring, event history, quota accounting & enrichment jobs.
          await client.query(`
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
          `);

          await client.query(`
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
          `);

          await client.query(`
              CREATE TABLE IF NOT EXISTS aviation_provider_usage (
                provider_id TEXT NOT NULL CHECK (provider_id <> ''),
                period_type TEXT NOT NULL CHECK (period_type IN ('day', 'month')),
                period_key TEXT NOT NULL CHECK (period_key <> ''),
                calls INTEGER NOT NULL DEFAULT 0,
                cost_units INTEGER NOT NULL DEFAULT 0,
                errors INTEGER NOT NULL DEFAULT 0,
                last_called_at TEXT,
                PRIMARY KEY (provider_id, period_type, period_key)
              );
          `);

          await client.query(`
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
            `);

          // Places (WG-03): shared place identities with real position columns under a B-tree (decision D-16), and the
          // provider-id index that keeps one Wikidata/OSM/Studio id on one live place. Saved places are a collection above.
          await client.query(`
              CREATE TABLE IF NOT EXISTS places (
                id TEXT PRIMARY KEY CHECK (id <> ''),
                lat DOUBLE PRECISION NOT NULL,
                lon DOUBLE PRECISION NOT NULL,
                merged_into TEXT,
                data JSONB NOT NULL CHECK (jsonb_typeof(data) = 'object')
              );
          `);
          await client.query(`
              CREATE TABLE IF NOT EXISTS place_refs (
                provider TEXT NOT NULL,
                external_id TEXT NOT NULL,
                place_id TEXT NOT NULL,
                PRIMARY KEY (provider, external_id)
              );
          `);

          // Whole-document GIN indexes were never used by any query but were rewritten on every save, and the
          // dataset tables had duplicate iata indexes; drop them on existing databases (PERF-012).
          console.log('Creating database indexes on core tables...');
          for (const unused of ['idx_trips_data', 'idx_users_data', 'idx_flights_data', 'idx_events_data', 'idx_configs_data', 'idx_airports_iata', 'idx_carriers_iata']) {
              await client.query(`DROP INDEX IF EXISTS ${unused}`);
          }
          
          // Strict Unique Functional User Email Index (Unique user email index)
          await client.query("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_unique ON users ((LOWER(data->>'email'))) WHERE (data->>'email' IS NOT NULL)");
          
          // The public calendar feed finds its user by the secret token in the URL (audit F-17).
          await client.query("CREATE INDEX IF NOT EXISTS idx_users_calendar_token ON users ((data->>'calendarToken')) WHERE (data->>'calendarToken' IS NOT NULL)");

          // Trip Field Performance Indexes
          await client.query("CREATE INDEX IF NOT EXISTS idx_trips_status ON trips ((data->>'status'))");
          await client.query("CREATE INDEX IF NOT EXISTS idx_trips_start_date ON trips ((data->>'startDate'))");
          await client.query("CREATE INDEX IF NOT EXISTS idx_leave_member ON leave ((data->>'memberId'))");
          await client.query("CREATE INDEX IF NOT EXISTS idx_trips_end_date ON trips ((data->>'endDate'))");
          await client.query("CREATE INDEX IF NOT EXISTS idx_trips_privacy ON trips ((data->>'privacy'))");
          await client.query("CREATE INDEX IF NOT EXISTS idx_studio_drafts_owner ON studio_drafts ((data->>'ownerId'))");
          await client.query("CREATE INDEX IF NOT EXISTS idx_places_lat_lon ON places (lat, lon)");
          await client.query("CREATE INDEX IF NOT EXISTS idx_place_refs_place ON place_refs (place_id)");
          await client.query("CREATE INDEX IF NOT EXISTS idx_saved_places_owner ON saved_places ((data->>'ownerId'))");
          await client.query("CREATE INDEX IF NOT EXISTS idx_visits_owner_place ON visits ((data->>'ownerId'), (data->>'placeId'))");
          await client.query("CREATE INDEX IF NOT EXISTS idx_collections_owner ON collections ((data->>'ownerId'))");
          await client.query("CREATE INDEX IF NOT EXISTS idx_catalog_entities_pack_kind ON catalog_entities (pack_id, kind)");
          await client.query("CREATE INDEX IF NOT EXISTS idx_catalog_entities_destination ON catalog_entities (destination_id)");
          await client.query("CREATE INDEX IF NOT EXISTS idx_activities_owner_start ON activities ((data->>'ownerId'), (data->>'startTime'))");

          // Flight Field Performance Indexes
          await client.query("CREATE INDEX IF NOT EXISTS idx_flights_departure_date ON flights ((data->>'departureDate'))");
          await client.query("CREATE INDEX IF NOT EXISTS idx_flights_provider_identifier ON flights ((data->>'provider'), (data->>'identifier'))");

          // Global Airport/Carrier Lookup Indexes
          await client.query("CREATE INDEX IF NOT EXISTS idx_global_airports_iata ON global_airports (iata)");
          await client.query("CREATE INDEX IF NOT EXISTS idx_global_carriers_iata ON global_carriers (iata)");

          // Geocode Cache Indexes
          await client.query("CREATE INDEX IF NOT EXISTS idx_geocoding_cache_created_at ON geocoding_cache (created_at)");

          // Route Cache Indexes
          await client.query("CREATE INDEX IF NOT EXISTS idx_cached_routes_route_key ON cached_routes (route_key)");

          // Flights 2.0 Monitor & Event Indexes
          await client.query("CREATE INDEX IF NOT EXISTS idx_flight_monitors_next_check ON flight_monitors (status, paused, next_check_at)");
          await client.query("CREATE INDEX IF NOT EXISTS idx_flight_events_user_created ON flight_events (user_id, created_at)");
          await client.query("CREATE INDEX IF NOT EXISTS idx_flight_events_instance ON flight_events (instance_id, occurrence_key)");
          await client.query("CREATE INDEX IF NOT EXISTS idx_api_tokens_user ON api_tokens (user_id)");
          
          console.log('Database schema initialized successfully!');

          // Shape changes to stored JSON (D-06). Runs after the tables exist and before the server reports ready.
          const appliedMigrations = await runMigrations(pool);
          if (appliedMigrations.length) console.log(`Applied ${appliedMigrations.length} migration(s): ${appliedMigrations.join(', ')}`);

          // Startup db confirmation
          console.log('Database initialization check completed: Users table ready for enrollment.');
          onReady();

          return; // Connection and schema setup succeeded
        } finally {
          client.release();
        }
      } catch (err) {
        console.error(`Database connection attempt ${attempt} failed:`, err.message);
        if (attempt === retries) {
          console.error('All database connection attempts exhausted. Starting server in fallback mode (or container will restart).');
          throw err; // Re-throw to allow process/container to restart if all retries fail
        }
        console.log(`Waiting ${delayMs / 1000}s before retrying database connection...`);
        await new Promise(resolve => setTimeout(resolve, delayMs));
      }
    }
  };

  return initDb;
};
