# WanderGrid Flights 2.0 — Aviation Intelligence Release Handover

> Branch: `feat/flights-2-0` (branched from `main` @ `af6dd02`)
> Specification & Living Ledger: [`docs/FLIGHTS_2_0_ROADMAP.md`](./FLIGHTS_2_0_ROADMAP.md)
> Design System: [`docs/DESIGN_SYSTEM.md`](./DESIGN_SYSTEM.md) & `UI_UX_DESIGN_REFERENCE.md`

---

## 1. Executive Summary (Phases 0–7)

WanderGrid Flights 2.0 replaces browser-only polling, naive timezone arithmetic, O(N²) grouping, and fragmented views with an institutional-grade aviation workspace adhering strictly to WanderGrid's self-hosted, privacy-first principles:

- **Phase 0–1 (Audit, Identity, Time, Grouping, Metrics, Atomic Integrity):** Canonical flight identity & candidate matcher (`utils/flightIdentity.ts`), DST- & midnight-rollover-safe timezone parsing (`utils/flightTime.ts`), airport-indexed journey grouping (`utils/journeysModel.ts`), atomic batch mutations & delta undo (`backend_files/recordRoutes.js`, `hooks/useFlightLog.ts`), strict flown/proposed/cancelled separation (`utils/flightMetrics.ts`), and 50/page full import reconciliation (`utils/flightReconcile.ts`).
- **Phase 2 (Modern Flights Workspace UX):** Five URL-addressable workspace views (`Overview`, `Flight Log`, `Live & Upcoming`, `Statistics`, `Logbook`) in `views/new/FlightsNew.tsx`, compact/detailed/cards density presets, tokenized faceted search & saved views (`utils/flightFilters.ts`), and PNR-safe deep links.
- **Phase 3 (Aviation Data Policy Engine, Durable Backend Monitoring & Live Intelligence):** Policy/quota governor (`backend_files/aviationProviders.js`), multi-source resolver respecting user field locks & private field boundaries (`backend_files/aviationResolver.js`), durable PostgreSQL adaptive polling + post-flight reconciliation with `FOR UPDATE SKIP LOCKED` lease locking (`backend_files/flightMonitor.js`, `backend_files/aviationRoutes.js`), NOAA/NWS AWC METAR & US DOT BTS CSV backfill, transponder track validation/GPX/KML ingest (`utils/flightTrack.ts`), hub MCT connection risk engine with what-if delay simulation (`utils/flightConnections.ts`), disruption triage (`utils/flightDisruptions.ts`), Flight Event Center (`FlightEventCenter.tsx`), Data Quality Sweep (`DataQualitySheet.tsx`), and Provider Governance (`AviationProvidersSheet.tsx`).
- **Phase 4 (Logbook, Analytics & Member Profiles):** Aircraft & Airframes Collection, effective-date historical Airline Passport (alliance cutoffs preserved), Airport Passport (`FlightsLogbook.tsx`, `utils/flightLogbook.ts`), horizon-isolated Analytics, Actual Punctuality buckets, Member profiles, Achievements & Annual Recap CSV/JSON export (`utils/flightAnalytics.ts`, `FlightsAnalyticsPanel.tsx`).
- **Phase 5 (Documents, Preparation, Seat Maps, Loyalty & Private-by-Default Share):** Deterministic IATA Resolution 792 BCBP parser, ICS, Flighty CSV & myFlightradar24 CSV importers, track GeoJSON/GPX exports (`utils/flightDocuments.ts`, `JourneyTransfer.tsx`), travel-day timeline & contextual readiness checklist (`utils/flightPrep.ts`, `FlightPrepPanel.tsx`), aircraft-family cabin templates with explicit schematic labeling (`utils/seatLayouts.ts`, `SeatMap.tsx`), loyalty card masking & historical credit estimator (`utils/loyalty.ts`, `BoardingPass.tsx`), and redacted-by-default sharing (`utils/flightShare.ts`, `ShareMenu.tsx`).
- **Phase 6 (Platform Integrations):**
  - **Map 2.0 (`INTEG-01`):** Unified flight lifecycle status (`bookingStatus` / `operationalStatus`), `trackMetadata` verification gating, and bidirectional `/map?flightId=` & `/flights?view=logbook&airport=` links (`mapModel.ts`, `mapLinks.ts`, `MapDetailSheet.tsx`, `MapNew.tsx`, `FlightsNew.tsx`).
  - **Dashboard, ICS, Members & RoadTrips (`INTEG-02`):** Excluded inactive/cancelled/planned flights across Dashboard metrics & Member loyalty wallet, surfaced independent active today flights & disrupted counts (`dashboardModel.ts`, `useDashboardData.ts`, `DashboardWidgets.tsx`), added flight-level ICS `CANCELLED`/`TENTATIVE` status + `?redactPrivate=1` feed flag (`backend_files/icsFeed.mjs`), and preserved RoadTrips compatibility.
  - **Trip Studio Contracts (`INTEG-03`):** Exposed read-only gateway discovery (`GET /api/aviation/planning/gateways`) & open-jaw vs return itinerary comparison (`POST /api/aviation/planning/compare`, `utils/flightPlanning.ts`, `backend_files/aviationPlanning.js`) without mutating Trip Studio internals.
- **Phase 7 (Hardening, Independent Polish, 26-Row Matrix & Gate):** Added 30s per-instance monitor check cooldown (`429`) & input validation (`aviationRoutes.js`, `aviationSecurity.test.js`), CSV formula injection protection (`utils/flightAnalytics.ts`), global `/` search keyboard shortcut (`FlightsNew.tsx`), and deterministic 26-row acceptance suite (`tests/unit/flightsAcceptanceMatrix.test.ts`).

---

## 2. Performance Verification (`QA-02`: Phase 0 Baseline vs Phase 7)

Measured via `node scripts/run-flights-bench.mjs` (`Node v24.18.0`, `darwin arm64`, `12 CPUs`):

| Scale & Distribution | Metric | Phase 0 Baseline | Phase 7 Gate | Change |
|---|---|---:|---:|---|
| **100 segments** (repeated) | `totalsMs` | 8.70 ms | 9.58 ms | Steady |
| | `groupMs` | 0.83 ms | 1.59 ms | Steady |
| **1,000 segments** (repeated) | `totalsMs` | 63.64 ms | 62.75 ms | -1.4% |
| | `groupMs` | 8.59 ms | 4.77 ms | **1.8× faster** |
| **10,000 segments** (repeated) | `totalsMs` | 549.91 ms | 583.93 ms | Within 6% |
| | `groupMs` | 666.04 ms | 41.06 ms | **16.2× faster** |
| **50,000 segments** (diverse) | `totalsMs` | 2,715.71 ms | 2,884.80 ms | Within 6% |
| | `groupMs` | **18,341.55 ms** | **222.37 ms** | **82.5× faster** |
| | `dedupeIndexMs` | 7.83 ms | 7.79 ms | Consistent |

---

## 3. Aviation Provider Inventory, Licensing & Spending Controls

| Provider ID | Tier / Paid | Default Policy | License / Terms & Storage Constraints |
|---|---|---|---|
| `local_open_datasets` | Open (`$0`) | Enabled | OurAirports + OpenFlights + airport runways in PG & RAM; unrestricted local indexing |
| `awc_metar` | Open (`$0`) | Enabled | US NOAA/NWS Public Domain; 15m LRU cache; **informational only, never safety advice** |
| `us_bts_ontime` | Open (`$0`) | Enabled | US DOT BTS Public Domain CSV; monthly lag; US domestic carriers only |
| `wikidata` | Open (`$0`) | Disabled (`allowAutomatedBackground: false`) | CC0 metadata; manual/explicit lookup only |
| `adsbdb` | Keyless (`$0`) | Enabled | Route-only / callsign lookup; never promoted to dated operational actuals |
| `aerodatabox` | Commercial (`Paid`) | Disabled if unconfigured | Explicit workspace secret (`aeroDataBoxApiKey`) + configurable daily/monthly quotas |
| `aviationstack` | Commercial (`Paid`) | Disabled if unconfigured | Explicit workspace secret (`aviationStackApiKey`) + configurable daily/monthly quotas |
| `flightstats_legacy` | Restricted (`Legacy`) | **Disabled by default** | Governance-restricted undocumented tracker; requires explicit `FLIGHT_LOOKUP_FLIGHTSTATS=on` opt-in & admin override |

### Conditional / External-Dependency Items (Explicitly Scoped)
1. **Commercial API Feeds (AeroDataBox / AviationStack):** Adapters, quota enforcement (`429`/exhausted states), conflict resolution, and Settings > Integrations controls are complete. Live remote telemetry requires user-supplied credentials and explicit admin enablement.
2. **Apple Wallet `.pkpass` Cryptographic Signing (`DOC-01` / `SHARE-01`):** IATA BCBP parsing and safe share summaries are live; cryptographic `.pkpass` bundle signing requires an Apple Developer Pass Type ID certificate and team identifier and remains conditional outside core functionality.
3. **Trip Studio UI Consumption (`INTEG-03`):** Backend read-only gateway/comparison APIs (`/api/aviation/planning/*`) and typed contracts (`utils/flightPlanning.ts`) are tested and live; UI integration inside Trip Studio is deferred to the Trip Studio workstream so Trip Studio internals remain untouched.

---

## 4. Database Migrations & Self-Hosted / NAS Deployment Runbook

### PostgreSQL Schema (`backend_files/dbSchema.js` & `backend_files/schema.sql`)
Applied non-destructively via `initDb()` on startup (or verified offline via `cd backend_files && npm run schema`):
- `flight_monitors`: Durable monitor queue per canonical flight instance with adaptive `next_check_at`, `lease_until` (coordinated via `FOR UPDATE SKIP LOCKED`), `attempt_count`, `paused`, and `subscriber_refs`.
- `flight_events`: Persistent change timeline (`event_type`, gate/delay/status diffs, `occurrence_key` deduplication for A→B→A transitions, PNR-redacted, per-user `read_at`/`dismissed_at`).
- `aviation_provider_usage`: Per-provider daily (`YYYY-MM-DD`) and monthly (`YYYY-MM`) usage counters. Requests check usage before calling the provider and record the attempt afterward.
- `aviation_enrichment_jobs`: Background bulk backfill job state and progress tracking.

### Environment & Configuration Reference
| Variable / Setting | Default | Purpose |
|---|---|---|
| `FLIGHT_MONITOR_INTERVAL_MS` | `120000` (2 min) | Background monitor worker sweep interval (`0` disables background polling) |
| `FLIGHT_LOOKUP_FLIGHTSTATS` | `off` | Governance toggle; must be set to `on` (or admin policy override) to allow legacy FlightStats |
| `aeroDataBoxApiKey` | *(empty)* | Encrypted workspace secret configured via Settings > Integrations |
| `aviationStackApiKey` | *(empty)* | Encrypted workspace secret configured via Settings > Integrations |

### Operational Procedures
- **Pause/Resume Monitoring:** Individual flights can be paused/resumed from `Settings > Integrations > Aviation Providers & Monitors` (`PATCH /api/aviation/monitors/:instanceId`).
- **Quota Adjustment / Provider Disable:** Admins can set `maxDaily`, `maxMonthly`, or toggle `enabled` live via `PATCH /api/aviation/providers/:id`; active limits take effect on the next lookup/worker sweep with zero restart required.
- **Rate Limiting / Abuse Guard:** Manual force-checks (`POST /api/aviation/monitors/:instanceId/check`) enforce a 30-second per-instance cooldown (`HTTP 429` + `Retry-After`).
- **Backup & Restore:** Flights and trip metadata live in workspace JSON/PG tables compatible with standard `jobs.js` backup archives; derived monitor/usage state rebuilds automatically on restart (`reconcileMonitorsFromStore`).

---

## 5. Shared Platform Interface Contracts

- **Map 2.0 Deep Links (`utils/mapLinks.ts`):** `mapLink({ route, mode, flightId, airport, tripId, focus })` and `resolveMapLinkTarget` resolve flight routes even when hidden behind active map filters (`hidden_by_filters` restore banner).
- **Flights Deep Links (`utils/flightFilters.ts`, `views/new/FlightsNew.tsx`):** `/flights?flight=<id>` opens the flight's detail sheet directly; `/flights?view=logbook&airport=<IATA>` focuses the Airport Passport tab for that code.
- **Calendar ICS Privacy (`backend_files/icsFeed.mjs`):** Flight-level `STATUS:CANCELLED` / `TENTATIVE` reflects `bookingStatus`/`operationalStatus`; `?redactPrivate=1` strips PNR confirmation codes, seat numbers, tail numbers, and cost lines from calendar descriptions.
- **Trip Studio Planning APIs (`backend_files/aviationRoutes.js`, `utils/flightPlanning.ts`):**
  - `GET /api/aviation/planning/gateways?lat=<n>&lng=<n>&radiusKm=<n>&limit=<n>`
  - `POST /api/aviation/planning/compare` (`{ home, destinations, preferences }`) -> always returns `faresAvailable: false` without paid schedules and tags proposed legs `bookingStatus: 'planned'` / `monitorEligible: false`.

---

## 6. Release Gate Verification Results (`Phase 7`)

Executed cleanly after final edits on `2026-12-08`:
- `npx tsc --noEmit` — **0 errors**
- `npm run lint:tokens` — **231 files clean**
- `npm test -- --run` — **134 test files, 1,016/1,016 tests passed** (includes `flightsAcceptanceMatrix.test.ts` 26/26, `flightsMapIntegration.test.ts` 4/4, `flightsCrossFeatureIntegration.test.ts` 2/2, `flightPlanning.test.ts` 2/2)
- `cd backend_files && node --test test/*.test.js` — **35 suites, 219/219 tests passed, 0 failures** (includes `aviationSecurity.test.js` 3/3, `aviationPlanning.test.js` 3/3, `icsFeed.test.js` 20/20)
- `npx vite build` — **Built cleanly in 12.44s** (non-mutating production bundle + PWA precache)
- `node scripts/run-flights-bench.mjs` — **Completed cleanly** (50k `groupMs`: `222.37 ms`)


## 7. December 8 follow-up on the Flights 2.1 branch

- Manual checks claim the selected monitor through the normal lease path. A check respects a lease already held by a worker and preserves the user's paused setting.
- Monitor observations update locked, versioned records in a transaction with the event and monitor snapshot writes. The worker checks that each subscribed record still refers to the same flight instance. It prefers a matching instance ID and otherwise requires an unambiguous dated schedule on the same route.
- The number-and-date lookup and background worker now share provider policy. Disabling ADSBdb blocks its route fallback in that lookup. Usage is still checked before the request and counted afterward, so concurrent requests can exceed a limit. Direct provider proxies remain separate from this policy path. Treat strict spending caps as open until a shared pre-call reservation covers those routes.
- Workspace-wide flight events still share read and dismissed state. Per-user state applies to events addressed to an individual account. Live provider and real PostgreSQL concurrency behavior require separate verification.
