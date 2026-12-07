# WanderGrid Map 2.0 — Gemini implementation prompt and living roadmap

**Project:** WanderGrid (`https://github.com/SamerBerjawi/WanderGrid`)
**Target:** the global `/map` page, its shared map services and carefully scoped integrations
**Role:** Gemini CLI / coding agent acting as senior full-stack engineer, geospatial engineer, product designer and QA lead
**Status:** IN PROGRESS — Phase 0 & Phase 1 DONE on `feat/map-2-0` (from `main` @ `8822e99e`); ready for Phase 2
**Baseline audit:** `main` at `8822e99e` (4 commits ahead of `abe3cfe66dfe8c689deb173ff0080478504584eb`, reconciled against actual checkout)

## 0. Mission and non-negotiable requirements

Evolve the existing global Map into a Travel Intelligence Map: a fast, reliable, beautiful, interactive geographical view of where users have been, how they travel, where they intend to go, and what they can discover. Preserve the existing map-first experience and aviation/globe strengths. This is an implementation assignment, not merely an audit or a speculative design exercise.

The global map should answer four different questions: where have I traveled, how have I traveled, what patterns can I learn from my history, and where might I go next? It is the geographical backbone connecting the Dashboard, Trips, Atlas, Activities/Moves and Trip Studio. Do not turn it into a duplicate of those pages.

- Preserve all working features, user records, navigation and compatibility with the current design system. Reuse existing code before introducing abstractions or dependencies.
- Keep MapLibre GL + deck.gl as the core map stack. Preserve the existing non-interleaved overlay integration unless verified upstream compatibility and a measurable improvement justify changing it. Do not embed the separate Mapbox city-map renderer into the same window.
- The map must work without any AI provider, mandatory paid API, new subscription, or mandatory external service beyond the existing deployment architecture. Optional provider integrations must fail gracefully. Do not use generative AI for basic map functions.
- Optimize for a self-hosted Docker/PostgreSQL deployment on a NAS, plus the existing local development mode. Never silently fall back from production to localStorage on API failure.
- **Trip Studio is a separate workstream and may be changing concurrently. Do not edit its internals or build a parallel travel catalog, POI engine, recommendation engine, or planner. Defer Trip Studio integration until Phase 6, after its implementation is stable.** If it is not ready, document the contract and mark the phase BLOCKED; do not fabricate APIs or mark it complete.
- Preserve authorization boundaries for private trips, member data, activity tracks, home locations, and costs. Do not expose inaccessible records in aggregated metrics, search, URLs, exports, tile caches or analytics.
- Prefer incremental, reversible changes with focused tests. No unrelated refactors, broad redesign of other pages, force pushes, deployment to the NAS, or merging into main without user authorization.
- Respect provider terms, attribution, rate limits, privacy and allowed caching. Do not scrape restricted content or assume that a publicly reachable endpoint permits bulk download or redistribution.

## 1. Execution protocol and persistent progress

Before implementation, read this entire file and the repository's current `docs/AI_RULES.md`, `CLAUDE.md`, `AGENTS.md`, `UI_UX_DESIGN_REFERENCE.md`, relevant architecture/domain/state/design/decision documentation, and any scoped agent instructions. Check actual precedence in the repository; older design references may be archived. Inspect Git status, current branch, active work and recent changes. Preserve uncommitted changes. Work on an isolated branch/worktree based on an agreed current baseline; if an existing branch is appropriate, use it rather than duplicating active work. Never discard changes to obtain a clean tree.

1. First produce a concise evidence-based audit and implementation plan: which listed issues are reproducible, already fixed, changed, ambiguous or blocked; current data model/permissions; affected files; tests; migration risks; dependency ordering; estimated complexity rather than an invented timeline.
2. Record the plan and initial baseline in this Markdown file (suggested repository location `docs/MAP_2_0_ROADMAP.md`; retain one canonical copy). If supplied outside the repository, copy it into the repository once without losing content. Update the roadmap throughout the work, not only at the end.
3. Begin Phase 1 after the audit. Proceed sequentially through independently safe phases with test gates. Stop for explicit user decisions only on genuinely consequential choices: paid services, major schema/architecture changes, privacy/sharing policy changes, destructive migrations, broad new dependencies, or unresolved product trade-offs. Do not stop for every small implementation detail. If the user asks for plan-only mode, honor it.
4. Use the statuses `TODO`, `IN PROGRESS`, `DONE`, `BLOCKED`, `ALREADY EXISTS`, `DEFERRED`. Mark a task IN PROGRESS before editing it. DONE requires implementation, verification, and evidence. ALREADY EXISTS requires file/test evidence and an assessment of whether it meets the acceptance criteria. BLOCKED/DEFERRED requires a reason and a concrete next step. Do not mark an untested stub, mock UI or unreachable control DONE.
5. At every phase boundary report changed files, behavior, migration impact, test results (commands and actual outcomes), performance evidence if relevant, unresolved risks and any decisions. Keep changes reviewable; follow repository commit/version conventions; do not push or open a PR unless requested or explicitly authorized.
6. On subsequent sessions read this file, inspect git diff/log, reconcile status and resume at the next incomplete task. Do not repeat completed work. If the baseline changes, record the new commit and explain any conflicts or reprioritization.

### Progress tracker (maintain in place)

| Phase | Scope | Status | Evidence / notes |
|---|---|---|---|
| 0 | Re-audit and baseline | DONE | `feat/map-2-0`, `docs/MAP_2_0_ROADMAP.md`, `tests/fixtures/mapFixtures.ts`, `scripts/bench-map-model.ts` |
| 1 | Correctness and stability | DONE | `MAP-01`..`MAP-12` fixed & verified (`tsc` 0 errors, `lint:tokens` clean, 96 Vitest files 858/858, backend unit 170/170, `vite build` ok) |
| 2 | UX, navigation, layers, filters, search and details | DONE | `UX-01`..`UX-06` implemented & verified (`tsc` 0 errors, `lint:tokens` 213 clean, 101 Vitest files 874/874, backend unit 170/170, `vite build` ok) |
| 3 | Travel intelligence, history and analytics | DONE | `INT-01`..`INT-05` implemented & verified (`tsc` 0 errors, `lint:tokens` 215 clean, 105 Vitest files 883/883, backend unit 170/170, `vite build` ok) |
| 4 | Map infrastructure, local data and performance | DONE | `INF-01`..`INF-05` implemented & verified (`tsc` 0 errors, `lint:tokens` 215 clean, 108 Vitest files 889/889, backend unit 172/172, `vite build` 12.54s) |
| 5 | Replay, storytelling, exports and sharing | DONE | `STORY-01`..`STORY-04` DONE, `STORY-05` DEFERRED (`tsc` 0 errors, `lint:tokens` 218 clean, 111 Vitest files 897/897, backend unit 174/174, `vite build` 12.00s) |
| 6 | Trip Studio integration | DONE | `STUDIO-01`..`STUDIO-04` implemented & verified via existing Trip Studio contracts (`tsc` 0 errors, `lint:tokens` 219 clean, `npm test` 112 files 900/900, backend 174/174, `vite build` 12.05s) |
| 7 | End-to-end hardening and handover | DONE | `QA-01`..`QA-04` completed & verified (`tsc` 0 errors, `lint:tokens` 219 clean, `npm test` 113 files 904/904, backend 175/175, `vite build` 12.20s) |

### Task ledger

| ID | Phase | Status | Files | Tests / Evidence |
|---|---|---|---|---|
| BASE-01 | 0 | DONE | `docs/MAP_2_0_ROADMAP.md` | Reconciled audit against `8822e99e`; baseline checks verified |
| BASE-02 | 0 | DONE | `tests/fixtures/mapFixtures.ts` | Baseline suites run (`npm test`: 831/831; backend unit: 170/170) |
| BASE-03 | 0 | DONE | `tests/fixtures/mapFixtures.ts` | 13 synthetic correctness cases encoded |
| BASE-04 | 0 | DONE | `scripts/bench-map-model.ts`, `scripts/run-map-bench.mjs` | Baseline 100/1k/10k/50k benchmark captured |
| MAP-01 | 1 | DONE | `utils/mapReplay.ts`, `ReplayBar.tsx`, `ReplayCaption.tsx`, `MapNew.tsx` | `mapReplay.test.ts` (9/9) |
| MAP-02 | 1 | DONE | `utils/mapFilters.ts`, `useExpeditionMapData.ts`, `MapFilterSheet.tsx`, `MapNew.tsx` | `mapFilters.test.ts` (9/9) |
| MAP-03 | 1 | DONE | `utils/mapLinks.ts`, `RpMapCanvas.tsx`, `MapNew.tsx` | `mapLinks.test.ts` (4/4) |
| MAP-04 | 1 | DONE | `utils/mapBounds.ts`, `mapModel.ts`, `mapReplay.ts`, `MapNew.tsx`, `RpMapCanvas.tsx` | `mapBounds.test.ts` (6/6), `mapPoints.test.ts` (17/17), `mapReplay.test.ts` (12/12) |
| MAP-05 | 1 | DONE | `utils/mapPoints.ts`, `mapModel.ts` | `mapModel.test.ts`, `mapPoints.test.ts`, `airportGeocoding.test.ts` |
| MAP-06 | 1 | DONE | `mapModel.ts`, `RpMapCanvas.tsx`, `MapDetailSheet.tsx`, `App.tsx` | `mapModel.test.ts` (8/8) |
| MAP-07 | 1 | DONE | `hooks/useExpeditionMapData.ts`, `MapNew.tsx`, `RpMapCanvas.tsx` | `mapLifecycle.test.ts` (2/2), WebGL/error/empty states |
| MAP-08 | 1 | DONE | `services/rainViewer.ts`, `RpMapCanvas.tsx`, `MapNew.tsx` | `rainViewer.test.ts` (3/3) |
| MAP-09 | 1 | DONE | `mapModel.ts`, `placeFlows.ts`, `PlaceFlowChart.tsx`, `RpMapCanvas.tsx`, `MapDetailSheet.tsx`, `MapNew.tsx` | `mapModel.test.ts`, `placeFlows.test.ts` (12/12) |
| MAP-10 | 1 | DONE | `useExpeditionMapData.ts`, `RpMapCanvas.tsx`, `MapDetailSheet.tsx`, `MapNew.tsx` | `mapScratch.test.ts` (19/19) |
| MAP-11 | 1 | DONE | `utils/mapMetrics.ts`, `mapModel.ts`, `useExpeditionMapData.ts`, `MapNew.tsx` | `mapMetrics.test.ts` (2/2), `mapScratch.test.ts` (19/19) |
| MAP-12 | 1 | DONE | `hooks/useExpeditionMapData.ts` | `mapLifecycle.test.ts` (2/2), debounced sync & bounded queue |
| UX-01 | 2 | DONE | `utils/mapModes.ts`, `types/mapAppearance.ts`, `mapModel.ts`, `MapNew.tsx` | `mapModes.test.ts` (2/2) |
| UX-02 | 2 | DONE | `utils/mapPresets.ts`, `MapSettingsSheet.tsx`, `MapLegend.tsx`, `MapNew.tsx` | `mapPresets.test.ts` (3/3) |
| UX-03 | 2 | DONE | `utils/mapSearch.ts`, `MapNew.tsx`, `RpMapCanvas.tsx` | `mapSearch.test.ts` (4/4) |
| UX-04 | 2 | DONE | `utils/mapFilters.ts`, `useExpeditionMapData.ts`, `MapFilterSheet.tsx`, `MapNew.tsx` | `mapFilters.test.ts` (10/10) |
| UX-05 | 2 | DONE | `utils/mapDetails.ts`, `MapDetailSheet.tsx`, `MapNew.tsx` | `mapDetails.test.ts` (2/2) |
| UX-06 | 2 | DONE | `utils/mapCamera.ts`, `RpMapCanvas.tsx`, `MapSettingsSheet.tsx`, `MapNew.tsx` | `mapCamera.test.ts` (4/4) |
| INT-01 | 3 | DONE | `utils/mapTimeline.ts`, `MapTimelineBar.tsx`, `useExpeditionMapData.ts`, `MapNew.tsx` | `mapTimeline.test.ts` (2/2) |
| INT-02 | 3 | DONE | `utils/mapTravelers.ts`, `RpMapCanvas.tsx`, `MapAnalyticsSheet.tsx` | `mapTravelers.test.ts` (2/2) |
| INT-03 | 3 | DONE | `types.ts`, `mapModes.ts`, `mapAnalytics.ts`, `MapAnalyticsSheet.tsx`, `RpMapCanvas.tsx`, `MapNew.tsx` | `mapAnalytics.test.ts` (2/2) |
| INT-04 | 3 | DONE | `mapAppearance.ts`, `mapModel.ts`, `mapDetails.ts`, `MapSettingsSheet.tsx`, `MapLegend.tsx`, `MapDetailSheet.tsx` | `mapModel.test.ts` (9/9) |
| INT-05 | 3 | DONE | `utils/mapActivities.ts`, `RpMapCanvas.tsx`, `MapDetailSheet.tsx`, `MapNew.tsx`, `App.tsx` | `mapActivities.test.ts` (2/2) |
| INF-01 | 4 | DONE | `utils/mapPerformance.ts`, `docs/MAP_2_0_ROADMAP.md` §12 | Phase 3/4 synthetic benchmark (`node scripts/run-map-bench.mjs`) |
| INF-02 | 4 | DONE | `types/mapAppearance.ts`, `utils/mapPerformance.ts`, `RpMapCanvas.tsx`, `MapSettingsSheet.tsx` | `mapPerformance.test.ts` (2/2), pure routePaths, O(1) picking, rAF hover throttle |
| INF-03 | 4 | DONE | `backend_files/mapLibrary.js`, `backend_files/server.js`, `backend_files/test/mapLibrary.test.js`, `docs/LOCAL_MAP_LIBRARY.md` | `mapLibrary.test.js` (2/2) |
| INF-04 | 4 | DONE | `utils/mapResilience.ts`, `MapSettingsSheet.tsx`, `MapNew.tsx`, `tests/unit/mapResilience.test.ts` | `mapResilience.test.ts` (2/2); per-user cache stats/clear, offline status pill, local library status |
| INF-05 | 4 | DONE | `utils/mapAnnotations.ts`, `RpMapCanvas.tsx`, `MapSettingsSheet.tsx`, `MapNew.tsx`, `tests/unit/mapAnnotations.test.ts` | `mapAnnotations.test.ts` (2/2); distance/area geodesic tool & persistent per-user annotations |
| STORY-01 | 5 | DONE | `utils/mapReplay.ts`, `hooks/useMapReplay.ts`, `ReplayBar.tsx`, `MapNew.tsx`, `tests/unit/mapReplay.test.ts` | `mapReplay.test.ts` (10/10); trip-by-trip, year-in-review, prev/next step controls |
| STORY-02 | 5 | DONE | `utils/mapRecap.ts`, `components/new/map/MapRecapSheet.tsx`, `tests/unit/mapRecap.test.ts` | `mapRecap.test.ts` (2/2); deterministic travel recaps, inclusion filters & privacy redaction |
| STORY-03 | 5 | DONE | `utils/mapExports.ts`, `utils/mapSnapshot.ts`, `RpMapCanvas.tsx`, `tests/unit/mapExports.test.ts` | `mapExports.test.ts` (3/3); GeoJSON/KML/GPX with XML escaping, redaction & on-demand PNG snapshot |
| STORY-04 | 5 | DONE | `backend_files/sharedMap.js`, `utils/sharedMap.ts`, `views/new/SharedMapPage.tsx`, `index.tsx`, `MapExportSheet.tsx`, `backend_files/test/sharedMap.test.js`, `tests/unit/sharedMap.test.ts` | `sharedMap.test.js` (2/2), `sharedMap.test.ts` (2/2), `schemaSql.test.js` (1/1); opt-in snapshot tokens with expiry & revocation |
| STORY-05 | 5 | DEFERRED | `docs/MAP_VIDEO_EXPORT_FEASIBILITY.md`, `components/new/map/MapExportSheet.tsx` | Documented dual-canvas WebGL/WebCodecs design & CORS constraints; deferred cleanly |
| STUDIO-01 | 6 | DONE | `utils/mapDiscovery.ts`, `MapDiscoverySheet.tsx`, `RpMapCanvas.tsx`, `MapNew.tsx`, `tests/unit/mapDiscovery.test.ts` | `mapDiscovery.test.ts` (3/3); pack status, filters, viewport query & pagination via `studio.*` |
| STUDIO-02 | 6 | DONE | `utils/mapDiscovery.ts`, `MapDiscoverySheet.tsx`, `MapNew.tsx`, `App.tsx` | Save to Trip Studio draft, preview & candidate add to trip (deduped), `onOpenStudio` cross-nav |
| STUDIO-03 | 6 | DONE | `utils/mapDiscovery.ts`, `MapDiscoverySheet.tsx` | Straight-line geodesic radius (`5/25/150 km`) & route corridor discovery without fake ETAs |
| STUDIO-04 | 6 | DONE | `utils/mapDiscovery.ts`, `MapDiscoverySheet.tsx` | Deterministic seasonal/heritage contextual recommendations & indoor alternatives trigger |
| QA-01 | 7 | DONE | `tests/unit/mapAcceptanceMatrix.test.ts` | `mapAcceptanceMatrix.test.ts` (4/4); full suite 113 files (904/904), backend unit (175/175), `tsc` 0 errors, `vite build` 12.20s |
| QA-02 | 7 | DONE | `backend_files/sharedMap.js`, `backend_files/test/sharedMap.test.js`, `docs/MAP_2_0_HANDOVER.md` | Enforced 50-share cap (429), 192-bit tokens, `noindex`, XML escaping & scoped caches |
| QA-03 | 7 | DONE | `views/new/MapNew.tsx` | Esc closes replay/timeline/sheets, mutual sheet exclusion & mobile offline pill |
| QA-04 | 7 | DONE | `docs/MAP_2_0_HANDOVER.md`, `docs/MAP_2_0_ROADMAP.md` | Final operations guide, known limits & host/NAS QA commands documented |

For every task ID below add status, relevant files/tests and result to a task ledger here (or update each task heading in place). Record baseline commit, current branch, decisions and known limitations in the final section. Do not delete requirements to make progress look better.

## 2. Architecture orientation and existing capabilities

The December 7 source audit inspected the following. They are pointers, not guarantees that the present branch is identical. Verify before implementation.

| Area | Existing files / behavior |
|---|---|
| Page and navigation | `views/new/MapNew.tsx`, `App.tsx`, `utils/routes.ts`, `components/new/ShellNew.tsx` |
| Map rendering | `components/new/map/RpMapCanvas.tsx`, `mapEngineInit.ts`, `RpGlobeCullExtension.ts`, `mapPalette.ts`, `mapGeoColor.ts`, `basemapLabels.ts`, `services/mapStyle.ts` |
| Domain model | `components/new/map/mapModel.ts`, `hooks/useExpeditionMapData.ts`, `utils/mapPoints.ts`, `utils/mapFilters.ts`, `utils/mapLinks.ts` |
| UI | `MapSettingsSheet.tsx`, `MapFilterSheet.tsx`, `MapDetailSheet.tsx`, `PlaceFlowChart.tsx`, `types/mapAppearance.ts` |
| Replay | `utils/mapReplay.ts`, `hooks/useMapReplay.ts`, `hooks/useReplaySettings.ts`, `ReplayBar.tsx`, `ReplayCaption.tsx` |
| Atlas | `views/new/AtlasNew.tsx`, `components/new/atlas/`, `hooks/useAtlasData.ts`, `utils/atlasModel.ts`, `utils/atlasSources.ts`, `mapScratch.ts` |
| Routes | `services/multiModalRouting.ts`, `services/routeCorridor.ts`, `backend_files/routeStore.js`, `routeProxy.js`, `mapTrack.js` |
| Shared records | `services/dataService.ts` (mockDb is a compatibility export), `hooks/useWanderSync.ts`, `types.ts`, backend records/schema/migrations/auth |
| Local map assets | `scripts/map-data/`, existing airport PMTiles tooling, `tools/city-areas/`, `backend_files/mapAreas.js` |
| Trip Studio | `components/new/studio/StudioMap.tsx`, `backend_files/tripStudio/` were present at audit; inspect only to understand boundaries until Phase 6 |
| Tests | `tests/unit/mapFilters.test.ts`, `mapPoints.test.ts`, `mapReplay.test.ts`, `mapRouteColor.test.ts`, `mapScratch.test.ts`, route/atlas tests; backend API tests; Playwright e2e |

Stack at audit: React 19, TypeScript, Vite, Tailwind, MapLibre GL, deck.gl, PMTiles, Express/Node 20, PostgreSQL 15. Use repo-native styling, icon adapter, `rp-*` design tokens, shared sheets, data service, formatters, jobs, migration framework and existing auth. Avoid extra global state stores or map instances. Inspect current commands; known checks include `npx tsc --noEmit`, `npm run lint:tokens`, `npm test`, `cd backend_files && npm test`, `npx vite build`, and Playwright under `tests/e2e`. `npm run build` has historically bumped version files, so use the documented non-mutating build where appropriate. If schema changes, add a numbered migration and regenerate the mirrored schema with the repository's command. Test against real PostgreSQL where available, not only in-memory substitutes.

Already present: full-bleed map, floating dock, modes All/Flights/Land & Sea/Scratch, flat/globe, multiple basemaps, day/night, weather radar, rail/hillshade/OpenAIP overlays, airport detail, frequency/gradient/static color strategies, route tracing, marker sizing, grouping, filters, search, route/place/country sheets, replay camera modes/speed/captions/milestones, route links and local map-data builders. Preserve and improve these; do not count them as brand-new deliverables.

## 3. Phase 0 — Baseline and reproduction

- **BASE-01:** Inventory current UI, data pipeline, map sources/layers, state ownership, record identity, travel status semantics, permission scope, routing providers, caches, data-change events and test coverage. Compare with the baseline audit.
- **BASE-02:** Establish fixtures and run relevant existing tests before edits. Capture desktop/mobile and light/dark screenshots if browser tooling is available. Record unavailable tools honestly. Use demo or synthetic data, not private personal records for snapshots.
- **BASE-03:** Create reproducible correctness cases: repeated routes; mixed-status trip; trip spanning New Year; missing/invalid coordinates; equator/prime meridian; same-name places; road waypoints; antimeridian; grouped airports; upcoming trip deep link; atlas-only city; standalone flight and road trip; member access restrictions. Reconcile current behavior with intended product semantics.
- **BASE-04:** Establish rendering benchmark methodology and baseline for 100/1,000/10,000/50,000 transport legs (synthetic), distinct vs repeated corridors, mobile viewport, flat/globe, filters and replay. Capture time-to-first-useful-map, frame/interaction responsiveness, network counts, JS heap where measurable, GeoJSON sizes and route jobs. Do not claim performance improvements without comparison.

## 4. Phase 1 — Correctness and stability

These findings came from source inspection. Confirm with a failing regression test where possible before fixing. If a finding is already fixed, provide evidence. P1 issues first; P2 next. Avoid treating product semantics as bugs until documented.

### MAP-01 (P1) — Replay counts, chronology and truthfulness

`utils/mapReplay.ts` builds steps from the first dated past leg of each corridor. `revealRoutes` and `replayFacts` sum representative corridor distances rather than individual leg distances; `model.totals.routes` means different things in normal map and replay; final repeat journeys may never appear if no new corridor opens. Marker counts and route statuses may reflect full history rather than cutoff. Tests explicitly encode parts of the old semantics; update them intentionally rather than simply changing assertions to pass.

Introduce chronological event-based replay: every eligible dated completed leg is represented (group same-day events if useful), stable ordering and IDs, cutoff-safe aggregates, distinct counts of legs/journeys/corridors/trips, accumulated leg distance, direction, per-place arrivals/departures, historical status, first/last records and milestone calculation. Keep first-discovered-corridor replay as an explicit alternate mode with appropriately labeled stats. Treat airport transit as an endpoint, not proof of visiting a country. Handle undated and partially known dates with clear exclusion/unknown counts. Example: four 3,150 km legs on the same corridor must yield four journeys and 12,600 km in chronological replay, one unique corridor, and no future records in past stats. Verify final replay totals reconcile with the same filtered completed history outside replay.

### MAP-02 (P1) — Filter semantics

`utils/mapFilters.ts`: country filters trim legs but departure/arrival filters merely test the trip; a departure can match one leg and arrival a different one. Trip dates are treated as fully contained rather than overlapping. Implement an explicit scope: **Matching journeys** (default for route exploration) vs **Entire matching trips** (opt-in). All journey predicates must match the same leg, unless a clearly named origin/destination trip filter says otherwise. Use actual leg dates/status when recorded, trip overlap for trip filters, and well-defined fallbacks for missing dates. Normalize IDs, preserve transport mode, country endpoint vs country traversed distinction, and define AND/OR rules (OR within a facet, AND across facets by default). Date-only values are calendar dates, not UTC timestamps; use app conventions and test timezone/overnight/year boundaries. Do not infer traversed countries from arcs. Scratch map filters must either apply to a supported dated/participant history or be explicitly labeled as independent/global; never silently ignore a filter.

### MAP-03 (P1) — Deep links, selection and filter consistency

`MapNew.tsx` resolves route/trip links from a filtered model, while the initial status filter is Past; a link to an upcoming trip can fail. `utils/mapLinks.ts` midpoint hyphen splitting is ambiguous. Resolve against authorized unfiltered records; use stable IDs or separately encoded endpoints + mode; preserve backward-compatible legacy links where unambiguous. Update filters temporarily with a clear focus banner/reset or offer explicit resolution. Use real load/readiness events rather than arbitrary timeouts; validate coordinates/range/zoom and handle unknown or inaccessible targets without revealing existence. Selection should reference current IDs rather than stale copied objects; reconcile after filter or data changes. Test direct navigation, browser history, reload, malformed/ambiguous links, search selection and hidden upcoming routes. Private links remain authenticated; a URL is not permission.

### MAP-04 (P1) — Antimeridian and map camera

Raw min/max longitude in `mapModel.ts`, `MapNew.tsx` and replay helpers can fit the long way around for Pacific routes. Introduce a shared shortest circular longitude span / unwrapped bounds utility with deterministic handling of near-global datasets, single-point and empty cases. Respect projection and padding. Use geometry-aware bounds where appropriate, including relevant route paths/waypoints, not only endpoints. Preserve globe and flat behavior; handle seam rendering, world copies, polar clamps and map style transitions. Apply to Fit All, trip focus, route focus, search, replay and saved views. Regression examples: 179E/179W should frame a narrow region; Tokyo–Honolulu should not zoom to the entire world unnecessarily; a global history may intentionally need world view.

### MAP-05 (P1) — Canonical place identity and coordinate integrity

`mapModel.ts` uses uppercase display names as endpoint keys and unscoped offline lookups can override trip-biased coordinates. Use existing canonical place/airport identity where available; separate display names, normalized aliases, provider IDs, locality/country and coordinates. Avoid merging two cities with the same name or assuming arbitrary 3-letter places are airports. Preserve explicit user-verified coordinates unless a trusted repair rule is documented; surface questionable records rather than silently relocating them. Validate zeros correctly, finite values and ranges; handle missing, reversed, ambiguous and null coordinates. Do not write repaired values back to user records without the existing approved workflow. Add backwards-compatible migration only if required; prevent breaking links and historical IDs.

### MAP-06 (P1) — Separate transport legs from corridors and geometry

`mapModel.ts` aggregates by endpoint names and mode; representative route uses first leg geometry, distance and waypoints. Different roads, rail lines, ferry paths and reverse journeys can collapse into a misleading path. Design explicit `JourneyLeg`, `Corridor` and geometry representation (names illustrative, reuse existing types). Preserve every authorized leg, actual direction, timestamps, mode, geometry reference and distance provenance. Aggregate by canonical endpoint identities plus mode; group visually without discarding distinct path variants. Offer individual-journey and corridor views. Keep corridor representative distance separate from sum of distances; select a representative path only when labeled or based on documented rule. Do not conflate actual, calculated or geodesic routes. Dedupe based on stable record identity/linkage between Trips and Flights/Road Trips; don't remove legitimate repeats just because attributes match. Test two distinct routes between the same endpoints, reversed direction, multiple operators, mixed status and linked standalone records.

### MAP-07 (P1) — Loading, errors and empty states

`useExpeditionMapData.ts` discards loading state; `MapNew.tsx` uses a fixed 1.8 s settled timer. Expose actual initial load, progressive enrichment, partial success, refresh, empty and error states. Distinguish no authorized records, no matching filters, missing coordinates, offline provider, map render/style failure and permission errors. Provide useful retry actions, preserve last valid data with a stale indication where appropriate, avoid a false empty state during enrichment, and cancel or invalidate old async requests. Map remains interactive during noncritical enrichment. Handle fullscreen rejection, map initialization failures and WebGL limitations with accessible messages. No raw internal errors/secrets in UI.

### MAP-08 (P2) — Rain radar freshness

`RpMapCanvas.tsx` fetches latest radar URL on toggle/scheme changes only. Check current provider terms and refresh guidance. While enabled and visible, refresh at a permitted interval; show imagery timestamp, stale/unavailable status and attribution. Cancel timers and fetches on disable/unmount; pause or reduce background activity in hidden tabs; no hardcoded unsupported endpoints. Fail without breaking basemap.

### MAP-09 (P2) — Airport grouping and hit testing

Grouping currently moves endpoint coordinates to a cluster head but keeps original IDs, so selected groups may hide member connections. Preserve immutable physical airport IDs/coordinates; cluster display records have membership and stable IDs, with summed counts and correct connection rollups. Selecting a cluster reveals all members and connected routes, allows drilldown, and doesn't rewrite source legs. Verify native and deck picking, feature-state IDs (airport features are prefixed with `a:` while hover code used bare IDs), duplicate gradient segment IDs, overlapping route/airport targets and mobile hit tolerances. Use deterministic priority or disambiguation UI.

### MAP-10 (P2) — Scratch city pin interactions

`RpMapCanvas.tsx` returns a `pin` hover type but click handling omits it. Make pins selectable and keyboard-accessible through a matching list/search path. Use stable IDs rather than array indexes or display names. Show city details, trips, status and Atlas link where supported; no invented visit dates. Handle co-located pins and missing metadata.

### MAP-11 (P2) — One authoritative metrics model

Tab badge counts and map totals are calculated in different places and can diverge due to deduplication, cancellation, missing coordinates and mode semantics. Define and document eligible legs, drawable legs, unique corridors, distinct trips, endpoint movements vs actual visits, total distance and unknown distances. Generate summaries, badges, legends, detail sheets and replay from a common model, with intentional labels where metrics differ. Scratch count includes visible wishlist/layover/lived statuses and should not be labeled as visited countries. Display missing-geometry counts when useful. Verify counts after filters, changing modes, grouping and data changes.

### MAP-12 (P2) — Data synchronization and asynchronous lifecycle

`useExpeditionMapData.ts` route/trip load depends on refresh trigger; its database-update listener recomputes scratch information but may leave captured trips/flights stale. Subscribe to relevant collection changes using shared sync conventions, debounce bursts and cancel stale enrichment. Include road trips where appropriate; avoid event loops. Replace nested uncontrolled concurrency with a bounded queue and deduplication; respect server rate limits. Prevent stale result overwrites on refresh or unmount. Validate no data leaks when switching users/workspaces. Prefer stable cache keys including country/coordinates/provider when needed. Test edit/delete/import while map remains open and rapid filter changes.

**Phase 1 gate:** all reproducible P1 defects fixed or explicitly blocked with user-visible limitation; all P2 addressed or documented; existing modes/overlays/replay remain functional; targeted tests pass; baseline regressions added and test results recorded.

## 5. Phase 2 — UX, navigation, layers, filters and details

### UX-01 — Map workspace and modes

Keep the full-bleed map and recognizable floating dock. Separate the purpose of the map (mode), visible data (layers/filters), visual styling (appearance) and temporary interaction tools (search, measurement, replay). Design with actual screenshots and existing UI primitives; do not make a generic admin dashboard or a large fixed panel that covers the geography.

Target modes, introduced only when functional:

| Mode | Purpose | Scope |
|---|---|---|
| Overview | Trips, destinations, and all transport | Enhance All |
| Aviation | Flight corridors, airports, airlines and aviation overlays | Enhance Flights |
| Land & Sea | Road, rail, ferry and cruise journeys | Enhance existing mode; granular switches |
| Travel Atlas | Visited/lived/wishlist/layover, cities and geographical history | Enhance Scratch; do not duplicate the separate Atlas page |
| Analytics | Heatmaps, hub analysis, comparisons and geographical stats | Phase 3 |
| Discovery | Places, saved experiences and prospective trips | Phase 6 only |

Use a single map instance with declarative mode-specific layer configuration. Preserve old mode IDs and saved appearance through migration or aliases. Prefer progressive disclosure: always-visible essential tools, secondary advanced settings. On mobile, use compact mode switcher and bottom sheets that don't hide attribution or essential controls. Verify keyboard interaction, focus restoration, safe area and rotation. Do not expose placeholder modes prior to their implementation.

### UX-02 — Layers, appearance, presets and legend

Reorganize the settings sheet into Layers, Appearance and Presets. Layers control actual visibility, with logical groups for travel data, environment and infrastructure. Appearance contains projection, basemap, route coloring/size, markers, clustering, animation and theme. Preserve current options including OpenAIP availability and airport detail; hide or disable irrelevant controls with a reason rather than deleting them. Keep route status and color encodings consistent with design tokens, accessibility and provider attribution. No unnecessary automatic app-theme change; preserve current behavior or document changes.

Presets: Everywhere I've been, Aviation enthusiast, Upcoming adventures, Family travel, Minimalist globe, and Photography (only use supported layers); let users create/rename/duplicate/delete personal presets, reset to defaults, preview and apply. Store a validated versioned representation (layer visibility, mode, filters, appearance and optionally camera) per authorized user, not globally in a shared browser. Store identifiers only when authorized; never put API keys or personal record payloads into a preset. Handle old/unknown preset keys gracefully.

Add a compact contextual legend reflecting active mode, status, route color strategy, route width/frequency, marker size, visited/lived/layover/wishlist, and provenance (recorded/calculated/estimated). The legend must derive from the same rendering configuration so it cannot contradict the map. Show relevant timestamps and attribution for external overlays. Use icons/dashes/labels in addition to colors. Keep controls accessible on small screens.

### UX-03 — Unified search and visible area exploration

Enhance existing search palette across authorized trips (including trips without transport), flights, airports, cities, countries, regions, road/rail/sea journeys, Atlas records, wishlist and activities. Add catalog places only in Phase 6. Search local records first; lazy, debounced provider geocoding when relevant; cancel stale queries and use result provenance. Avoid the existing arbitrary first-200 trip limitation; paginate or rank before capping. Support diacritics, aliases, IATA codes and multilingual labels. Group result types, provide recents and optional search-in-visible-area. On selection, fly to or fit target, open relevant details and reveal filtered targets explicitly. Maintain keyboard command palette behavior. Exclude unauthorized records from autocomplete counts and results, including cached results.

### UX-04 — Advanced filtering

Implement progressive filters: time range/year/month/season, status, transport (flight/car/bus/train/ferry/cruise), members (any/all/shared where records support participants), continent/country/region/city, origin/destination, airline/aircraft/cabin class, trip type, distance range, route provenance, Atlas status and costs where data supports meaningful interpretation. Do not invent missing fields or assign a trip-level cost to every route. Explicitly label unknown values and units/currencies; use app's canonical cost normalization if available. Start with high-value supported facets, hide unsupported fields or document blockers. Include filter scope from MAP-02, quick chips, active count, Clear All, visible vs eligible counts, and saved filter presets. Update facet values consistently without making selected filters disappear. Allow date filters to apply to analytics and timeline semantics. Test combined filters, filter resets, deep links, mobile and persisted preferences.

### UX-05 — Country, city, airport and route intelligence sheets

Use existing `MapDetailSheet`, `PlaceFlowChart`, Atlas and Trips components. Enrich rather than replace them with duplicate domain logic.

- Country: current status and editing, first/last supported visit, recorded trips and travelers, cities/regions, upcoming trips, wishlist, residence history and travel days when derivable; distinguish visited from transit and planned. Link to Atlas and trip records. Show country information only from verified data, and catalog seasons only after Phase 6.
- City/place: canonical location, visit history, associated trips/stays/activities, saved status, weather, connections, first/last visits and links; support local annotations and photos if available. City visit counts are not airport movements. Allow user to inspect nearby saved locations when supported.
- Airport: IATA/ICAO where known, city/country, arrivals/departures, distinct journeys, carriers, first/last use, frequent corridors, airport cluster members and route drilldown. Link to flight details and airport infrastructure. Preserve existing flow chart; make inbound/outbound direction accurate.
- Route: switch between corridor summary and individual journeys; distinguish directions, mode, operators, first/last, leg count vs distinct trips, representative vs total distance, path variants, recorded/calculated/estimated state, source/date, per-leg linked records. Standalone flights and road trips should navigate to their actual entity, not a nonexistent synthetic trip. Add focus and fit actions, meaningful back navigation and copy link. Keep carrier logos optional with graceful fallback.

Design all sheets with skeletons/empty/error states, keyboard focus, readable charts and small-screen layouts. No invented photos, counts, visit dates, or provider data. Use lazy loading for expensive charts or details. Reuse shared formatting and domain selectors.

### UX-06 — Camera tools and quality-of-life

Add camera persistence per user/mode (center, zoom, bearing, pitch, projection), explicit fit/reset and optionally named bookmarks. Avoid overriding a deep-link camera on initial load. Add compass/reset bearing and scale bar in appropriate projections, with accessibility labels. Preserve fullscreen, shortcuts and zoom; add presentation mode hiding nonessential controls while retaining an accessible exit and attribution. Add basic point-to-point measurement (geodesic distance, units, not driving distance) with touch/keyboard support, cancel and clear. Add route direction arrows at appropriate zoom/density; avoid implying direction for undirected aggregates. Introduce lightweight personal map bookmarks and annotations if existing record/permissions support them; more complex drawing/area editing can follow in Phase 4/5. Ensure mobile and desktop interactions are discoverable and no controls are inert.

**Phase 2 gate:** useful UI on desktop and phone, light and dark; existing controls still work; no overlapping critical map controls or inaccessible essential actions; supported facets accurate; meaningful details and links; no new duplicate data store or catalog.

## 6. Phase 3 — Travel Intelligence, historical maps and analytics

### INT-01 — Historical timeline and temporal Atlas

Build a timeline separate from animation: date cutoff / range, year/month shortcuts, playback optional, cumulative vs period-only mode, first-visit highlights, compare years, and clear current-history mode. Derive geography from recorded events and dated visit/residence records, not present-day country status projected backward. Keep undated manual statuses as unknown-date data and explicitly explain how they are handled. Do not treat airport layovers or inferred route endpoints as confirmed visits; distinguish evidence types and permit documented manual corrections via Atlas workflows. Show visited/lived/wishlist/layover status separately. For country boundaries and political geography use the existing country registry and documented approach rather than adding a second competing taxonomy.

Expose timeline summaries (countries actually visited, distinct places with evidence, transport legs, unique trips and distance) using the common metrics model. Timeline at final date must reconcile with comparable current-history metrics; an earlier date must not reveal future counts or marker frequency. Provide timeline keyboard support and responsive layout, maintain camera unless explicitly requested, and avoid recalculating the entire map every slider tick.

### INT-02 — Traveler maps and comparison

Use current participant/membership semantics and server-side authorization. Provide workspace aggregate, individual member, any/all selected members, and shared family/group trips. Distinguish shared trips vs individually attributed legs or visits, and unknown participant records. Never attribute all standalone flights/road trips or all Atlas entries to a person without evidence. If underlying per-person visit data is unavailable, clearly document the limitation and implement only meaningful filters; do not silently migrate or infer history. Show intersections/differences using colors and symbols, and compare selected travelers' accessible travel history. Child and private records receive the same access protections; no public export defaults.

### INT-03 — Analytics mode and interactive layers

Implement a small, meaningful collection first, then extend after accuracy/performance validation:

| Layer | Definition and expected interaction |
|---|---|
| Visit density | Heatmap or clusters of confirmed/eligible visit events; distinguish counts vs days vs transport movements; zoom and select |
| Country/region choropleth | Count visits, trips, or days with explicit metric and legend; null differs from zero |
| Hub analysis | Airport/city inbound and outbound counts, frequent connections, directional drilldown |
| Corridor frequency | Width/color by individual legs, distinguish mode and direction; click corridor details |
| Time spent | Recorded stays/visit intervals with overlap deduplication and unknowns, no invented dates |
| Distance from origin | Geodesic circles/bands, clear units, user-selected origin, no automatic home disclosure |
| Period comparison | Compare two date ranges or travelers, normalized metrics and shared legend |
| Travel patterns | Season/year, most frequent/farthest/longest destinations, continent distribution |
| Costs | Trip-level or geographically allocated costs only when supported; avoid double counting, label unknown currency |
| CO2 | Use existing emissions model if present, with estimates and assumptions; no fabricated per-leg values |

Each layer should have a metric definition, aggregation scope, data completeness indicator, legend, clear state, and accessible text/list equivalent. Integrate with map selection and filters; use existing charts only where helpful. Avoid rendering an analytical dashboard over the entire map. Use the same model for summary values and drilldown; test representative calculations. Implement additional analytics only if supported by actual source data; unsupported metrics should be documented rather than rendered as zeros.

### INT-04 — Route provenance and actual tracks

Separate recorded (actual flight path / GPS / GPX where supported), provider-calculated routing, great-circle estimate and unavailable geometry. Preserve source, time, accuracy, geometry version, and estimated vs measured distance. Inspect existing flight tracks, activities/Moves track data and route caches. Reuse their authorized records/services; do not fetch historical tracks from unapproved sources or manufacture tracks. Show provenance in map legend, route details, filters and exports. For incomplete tracks, label partial, and avoid silently filling missing segments as actual. Offer toggle between actual and calculated when available. Ensure geometry storage, simplification and distance calculations are correct (WGS84, units, antimeridian). If introducing GPX/KML/GeoJSON imports, reuse existing parsers and validate size, coordinate ranges, XML safety and explicit user confirmation before attaching records. Do not store sensitive tracks in global shared caches.

### INT-05 — Activities and personal exploration

Add an optional overlay for authorized recorded activities (hike/run/bike and other supported types), with date/type filters and details linking to existing Moves. At world view cluster or summarize; at local view draw simplified tracks. Respect private locations and per-member permissions. Consider personal geographic exploration cells or distance density only when supported by real track data and after a storage/privacy review. Do not assert an unrecorded area was unexplored or claim a percentage of the Earth visited using sparse data. No tracking user location by default.

**Phase 3 gate:** analytical metrics reconcile with source records, timeline has no future leakage, members cannot access other members' private data, unknowns are explicit, and the map remains usable with no analytics/activities data.

## 7. Phase 4 — Map infrastructure, local data and performance

### INF-01 — Profile before optimizing

Use the Phase 0 benchmark and actual browser devtools when available. Investigate time-to-first-map, map idle time, style switching, first and repeated route resolution, panning/zooming, tooltip handling, replay and memory growth. Capture desktop and a constrained/mobile scenario. Set realistic baseline-relative targets and report measurements; do not claim a fixed frame rate on hardware you haven't measured. Identify the largest cost centers and address them incrementally. Prevent regression for small datasets while supporting large ones.

### INF-02 — Rendering and route resolution

Move asynchronous fetching out of `useMemo` into controlled effects/jobs or existing services with deduplication, cancellation, bounded concurrency and error/backoff semantics. Keep render computation pure. Avoid rebuilding every route when one cache result arrives; batch changes or update affected subsets. Use stable IDs and indexes for hit testing, throttle pointer work to animation frames, avoid repeated feature-state updates, avoid linear scans on every mouse move. Consider zoom-dependent clustering, simplification, viewport culling, vector tiles or workers only after profiling demonstrates a need. Preserve geographic fidelity and clickability. Separate static layers from frequently animated ones; pause nonessential work in hidden tabs and respect reduced-motion preferences. Verify no timers, listeners, workers or maps leak when switching modes/styles/unmounting. Add WebGL context lost/recovered handling and a usable fallback/list view where supported. Add rendering profile (low/balanced/high) if useful, default adaptive and user-overridable; no mandatory high graphics load on mobile.

### INF-03 — Local Map Library and NAS deployment

Audit `scripts/map-data/`, airport overlays, existing PMTiles protocol, tile sources and `tools/city-areas/` before adding new infrastructure. Existing builders create global overview PMTiles datasets at limited zoom, not necessarily a complete offline basemap. Do not present them as such. Prefer existing assets and regional extracts over worldwide high-resolution downloads or heavy sidecars.

Design an optional local map library managed by admins: inventory, version, geographic coverage, zoom range, source/license, size, last refresh, disk usage, configurable quota, status, installation/update/cancel/remove, validation/checksum and recovery. Suggested packs: global overview, airport infrastructure, regional vector basemap, terrain/DEM where permitted, and compatible styles/fonts/sprites needed to render offline. Support administrator-provided local PMTiles where appropriate. Use a configured persistent volume and authenticated management endpoints, safe path handling, bounded downloads, disk checks, resumable downloads where practical, atomic activation/rollback and safe deletion. Keep last good version. Use existing job system with observable progress; avoid triggering downloads on routine map opens. Never run a planet build automatically. Do not commit generated large datasets to git or embed them in normal backups.

Use provider-approved storage only. OSM/Overture and other open datasets have distinct licenses and attribution; verify source-by-source. Public OSM tile servers are not a bulk offline tile source. Mapbox commercial tiles/imagery and other third-party content must not be cached, exported, mirrored or redistributed contrary to terms. Use compatible local/open tiles instead, and retain online options with proper attribution. Require explicit admin approval for paid or high-storage providers and large downloads. No unrestricted server-side URL downloader; validate hosts/paths and defend against SSRF, decompression bombs and resource exhaustion.

### INF-04 — Caches, connectivity and offline resilience

Inspect existing PostgreSQL `cached_routes` and geocoding caches first. Introduce geometry versioning, provider/source, route parameters/waypoints, TTL or refresh where allowed, negative cache handling, access scope and storage bounds without duplicating working caches. Shared public calculated routes must be separated from private recorded tracks. Avoid network requests when cache already contains a valid result. Add status for unavailable or stale provider data, online/local fallback, retry with backoff and transparent provenance.

Distinguish two deployment situations: (a) NAS app can access locally stored tiles without internet, (b) phone/browser disconnected from NAS. The latter requires explicit browser/PWA storage, service worker behavior and privacy controls; do not claim full offline access simply because assets live on the NAS. Define supported offline behavior, storage quotas, logout/cache clearing, access scope and safe synchronization. Do not cache authenticated private responses indiscriminately. If full offline trip editing is not safe with the existing data architecture, support read-only authorized local/offline snapshots or defer editing with a documented reason. Test unavailable upstream, interrupted downloads, NAS restart, invalid pack, insufficient disk, cache expiration and offline mode.

### INF-05 — Advanced geography tools (after core performance)

Support personal bookmarks and annotations, point/line/polygon drawing with edit/delete and explicit save, area measurements if useful, and search within viewport/selection. Store WGS84 geometry with validated limits, clear ownership and optional trip associations. Reuse existing map primitives and serialization, and provide keyboard/list alternatives for essential actions. Add region packs linked to selected areas only through admin-approved local library workflow. Avoid creating a parallel personal Places database ahead of Phase 6; temporary annotations are distinct from canonical POIs.

**Phase 4 gate:** measured results recorded against baseline; regression tests for lifecycle/cache failures; local-map setup documented and optional; no unauthorized caching; no mandatory heavy infrastructure; verified behavior when third-party tiles or routing fail. Defer unsupported offline/export capabilities honestly.

## 8. Phase 5 — Replay, storytelling, exports and sharing

### STORY-01 — Replay 2.0

Build on corrected MAP-01 chronological events and INT-01 temporal model. Preserve existing speed controls, camera modes, route-discovery animation, captions and milestones. Add modes: every journey, trip by trip, first-discovered corridors, year in review, selected period, selected authorized traveler. Allow pause/scrub/step, adjustable speed, camera follow/world/close, optional cinematic transitions, skip/reduce motion, and a user-controlled start/end. Prevent replay from modifying underlying travel records or permanently overriding saved map preferences. Handle repeated routes, dates with multiple journeys, unknown dates, canceled/planned trips, missing geometry and empty periods. Keep counts accurate at every step. Integrate photos only from existing authorized user media or licensed assets, never retrieve random stock imagery and present it as personal travel. Add milestones with clearly defined metrics and no fictional narrative.

### STORY-02 — Annual recaps and travel stories

Generate deterministic recap summaries (first visits, most visited places, journeys, days where supported, cumulative distance, top modes, longest recorded journey, geographic spread). Add a recap layout connected to replay, using existing design system and data. Avoid duplicate logic with dashboard/Atlas/other existing recap features. Provide a share preview and manual inclusion/exclusion of trips, people, dates, locations and photos. Missing data should be omitted or labeled. Consider templates for annual travel story, trip story, family history, aviation log and minimalist scratch map. No AI required.

### STORY-03 — Export map and data

Implement PNG map snapshot first if technically and legally viable. Include legend/attribution, support theme, aspect ratio and optional title/date; inspect MapLibre/deck.gl compositing and cross-origin canvas tainting. Do not enable costly preserveDrawingBuffer globally without measuring or bypass cross-origin restrictions. When a provider prevents export, offer a compatible open basemap or explicit unsupported message. Export GeoJSON, KML and GPX only for authorized data and suitable geometry types: distinguish route lines, place points, annotations and tracks, preserve provenance and timestamps where applicable. Use existing export conventions, validate files and ensure round-trip compatibility where import exists. Provide user preview of what will be exported. Exclude API credentials, internal private URLs, restricted provider content and sensitive metadata. Support optional redaction of precise home/child locations, dates and identifiers. Clearly distinguish private export from public sharing.

### STORY-04 — Privacy-aware shareable maps and recaps

Default private. Existing authenticated map links are not public share links. Reuse existing public-trip token patterns only if appropriate and reviewed. If implementing public shares, require explicit opt-in, scoped immutable snapshot or a clearly explained live scope, server-side authorization checks, revocation, expiry where practical, unguessable tokens, minimal data, no search indexing where appropriate, and no leakage of workspace IDs, private routes or other records. A shared map must never expose unrelated data through an API query. Require user preview/redaction; default exclude sensitive home locations, minors, precise tracks, dates/costs and private notes. Verify access after revocation, owner permission changes, private record changes and deletion. If access policy requires product approval, stop before enabling external/public sharing; private export remains useful.

### STORY-05 — Video export feasibility

Investigate browser recording or offline rendering of map replay, including native + deck canvas composition, licenses, privacy, memory and CPU costs, font/sprite/imagery loading, progress and cancellation. Implement only if validated with realistic workloads and supported browsers; otherwise provide a concrete feasible design and mark DEFERRED. No compulsory cloud rendering, no uploading private map data to external encoding services, no false success on missing frames or tainted canvas. User must be able to choose duration, resolution, title, permitted basemap and content scope. A PNG or recap feature is not equivalent to video export.

**Phase 5 gate:** replay metrics and camera correct; exports validated and include attribution where required; sharing cannot leak inaccessible data; expensive exports cancellable; limitations documented.

## 9. Phase 6 — Trip Studio integration (last feature phase)

### Dependency and coordination gate

Before changing code, inspect the finished Trip Studio implementation, canonical Places/Travel Catalog model, provider policies, destination pack lifecycle, search/POI endpoints, recommendation engine, draft itinerary workflows and tests. Read its implementation roadmap/specification if present. Coordinate active branches and avoid changing Trip Studio independently. If the necessary API or data contracts are absent, implement only a documented integration proposal, mark affected tasks BLOCKED, and do not invent placeholder discovery data or a competing provider layer. A stable subset may be integrated if clearly isolated and tested. If an API change is required, propose it and obtain agreement where it affects the other workstream.

### STUDIO-01 — Discovery mode

Add map-based discovery using the existing catalog: saved places, wishlist, popular attractions, hidden gems, experiences, museums/culture/heritage, nature/hiking, food, accommodation areas and seasonal highlights where supported. Use catalog-provided taxonomy and confidence/provenance; do not mislabel arbitrary OSM places as hidden gems or imply bookable inventory. Apply date, traveler, interests, difficulty/accessibility, category and budget filters through Trip Studio's actual capabilities. Show licensed images and attribution only when available; support no-image state. Use viewport queries, pagination, clustering and regional pack states (not installed/loading/stale/ready). No loading entire world of POIs into browser. Respect provider-specific quotas, storage and AI restrictions. Commercial/AI providers remain optional and off by default; core discovery works without them wherever catalog coverage exists.

### STUDIO-02 — Save, plan and cross-navigation

From the global map, open a place detail, save/unsave in canonical collections/wishlist, add to an authorized existing trip/draft, select several locations and create a draft via Trip Studio, or jump to existing itinerary/Atlas. Preview changes and use existing create/update flows with permissions, optimistic concurrency/undo where supported. Maintain source IDs, provenance, coordinates and user notes; prevent duplicate POIs/activities. Never create a confirmed booking or overwrite a trip from a click. Show upcoming trip route, stays, activities and saved candidates as distinct layers. Preserve return navigation and camera state across screens. Use one canonical trip model and one place library.

### STUDIO-03 — Nearby, corridor and travel-time exploration

Implement distance-based radius first (explicit geodesic distance). Then, if supported by routing providers, expose reachable places within walking/driving/cycling/train travel time, nearby hotel/activity, and route corridor suggestions. Use authorized and cached routing matrices/isochrones where available, cap candidate count, show source/mode/departure time and uncertainty, and support no-routing fallback as distance-only with clear label. Rail time requires schedules or a suitable transit routing source; route track length is not a timetable. Flight reachability requires actual schedules/route data, not a straight-line speed conversion. Examples: activities within 30 minutes of accommodation, day trips within 150 km, reachable destinations within two hours by train, possible three-hour flights. Do not claim exact travel time or real-time availability without data. Distinguish stopover suggestions from booked activities and use Trip Studio's seasonality and traveler suitability.

### STUDIO-04 — Optional contextual intelligence

If Trip Studio already exposes a deterministic recommendation engine, show why a place is recommended, relevant seasonal caveats and alternative indoor/outdoor experiences. If optional AI is available, only use its existing user-configured workflow and consent; no new AI dependency, no sending private map data or restricted provider content automatically. Validate suggestions before applying. Do not turn the global map into a separate chatbot or itinerary optimizer.

**Phase 6 gate:** no parallel catalog or planner; discovery uses stable Trip Studio contracts, links and writes are authorized, no mandatory key or AI, unsupported region and provider failure states handled. Explicitly mark blocked if dependent functionality is unfinished.

## 10. Phase 7 — Final hardening and handover

### QA-01 — Test matrix and release acceptance

Use current repository scripts and existing test conventions. Add focused pure unit tests, backend API/integration tests when adding storage or access, and Playwright component/page scenarios. Run tests after each phase and at the end. Use real PostgreSQL for migration/concurrency coverage when possible. A passing build alone is insufficient. Verify local/demo mode and API-backed mode; local mode must show only genuinely supported behavior rather than pretend to persist server-only packs or public shares.

| Area | Mandatory scenario |
|---|---|
| Replay | Repeated same corridor, opposite directions, mixed statuses, last repeated journey, dates missing, correct per-leg sum, final reconciliation |
| Filtering | Origin and destination same leg; scope toggle; trips crossing year/date range; country endpoint vs traversed; no stale results |
| Links | Upcoming trip hidden by default; route IDs with hyphens; malformed links; inaccessible targets; reload/back/forward |
| Geography | 179E/179W, Pacific arc, polar and near-global bounds; missing/zero coords; same-name cities; alias and airport grouping |
| Geometry | Different waypoints same endpoints; actual vs calculated vs estimate; direction and distance provenance |
| Metrics | Drawable vs eligible, dedupe, canceled records, distinct trips vs legs, unknown distances, legend and counts agree |
| History | Cutoff excludes later visits and counts; undated status; layovers not visits; traveler filters and unknown participant attribution |
| Live updates | Edit/import/delete, network failure/retry, out-of-order async results, unmount, account/workspace switching |
| Map UI | Flat/globe, light/dark, existing basemaps and overlays, loading/empty/error, desktop/mobile, keyboard, reduced motion |
| Performance | 100/1k/10k/50k synthetic legs, repeated corridors, filter changes, animation, rapid panning, style swap, memory/lifecycle |
| Infrastructure | Local pack validation/quota/checksum, interrupted job, no internet, missing tiles, route cache lifecycle, NAS restart where available |
| Sharing/export | Authorization, restricted provider content, attribution, private data redaction, revoke/expire, malformed input, valid output files |
| Trip Studio | Existing catalog/draft integration, no-key/no-AI behavior, no duplicate records, unavailable pack/provider, permissions |

Run `npx tsc --noEmit`, lint tokens, relevant frontend unit tests and full suite, backend tests, non-mutating production build, relevant Playwright e2e; record exact commands, counts and failures. Do not disable existing tests or relax assertions to hide failures. If pre-existing failures are identified, document baseline evidence and distinguish from new failures. If browser or Docker unavailable, do not claim runtime validation; supply commands for the user to verify. Add accessibility checks for dialogs, labels, focus, contrast and keyboard navigation. Capture before/after screenshots in safe fixture data where possible.

### QA-02 — Security, data and operations audit

Review schema migrations/backwards compatibility, import/export/backup restore, settings versioning, API auth and role boundaries, member filters, external requests/SSRF, stored XSS via labels/annotations/provider data, unsafe HTML/XML parsing, rate limits, secrets, cache scoping and retention. Use safe structured serialization and validation; no unsanitized provider HTML. Verify server logs do not include sensitive route history or credentials. Public sharing requires separate review and explicit opt-in. Confirm upstream terms, license/attribution and network/storage requirements. Preserve existing deployments and document configuration, optional volumes and rollback. Ensure failed migrations/jobs recover safely, never delete existing user data to fix issues.

### QA-03 — Independent improvement pass

After the planned features work, use the app as a real traveler with synthetic sample data. Find overlooked UX issues, inconsistent navigation, redundant settings, missing edge cases and high-impact feature opportunities. Consider inspiration (not scraping or cloning) from Google Earth, Flighty, Flightradar24, Polarsteps, Fog of World, Strava, Wanderlog, Mapstr, Komoot, Felt, AdventureLog and Everycitymap. Verify current capabilities before making competitor claims. Propose a short prioritized list with value, complexity, dependencies and privacy/data constraints; implement low-risk improvements in scope and obtain agreement before materially expanding architecture or scope. Do not use this as a reason to endlessly extend the project.

### QA-04 — Final report and documentation

Update README/user guide, changelog, architecture/decision records, operations documentation and roadmap as appropriate. Explain every added feature, what was already present, fixes, tradeoffs, migration and storage requirements, configuration steps, tests, observed performance, provider restrictions, known limitations, and next recommended work. Provide manual QA instructions for the user's NAS installation but do not deploy it. Ensure one canonical roadmap has final statuses. A task may be DONE only if its acceptance criteria are met; explicitly identify remaining blockers and deferred enhancements.

## 11. Product prioritization and decision rules

P1 = correctness/security/reliability or critical workflow; P2 = high-value UX/analytics; P3 = optional advanced capabilities. Do not confuse these priorities with execution phases. Use this sequence: correctness before visual redesign; stable identity/metrics before timeline/analytics; performance before heavy new layers; privacy before sharing; Trip Studio integration last. If Phase 0 finds architectural dependencies that justify reordering smaller tasks, record why and keep these dependency gates.

Required core outcome: corrected map model and filters, accurate event replay and metrics, usable presets/layers/search/details, meaningful historical timeline and member maps where data permits, route provenance, analytics, responsive performance and graceful failures. Local maps, exports, advanced travel-time exploration and video require demonstrated feasibility and relevant permissions/licenses. Do not substitute nonfunctional UI for a blocked capability. Prefer fully working features over quantity.

## 12. Living decision and evidence log (complete during execution)

- Baseline commit / branch: `main` @ `8822e99e` ("Add proposed WanderGrid master roadmap"); working branch `feat/map-2-0`.
- Repository instructions read: `docs/AI_RULES.md`, `CLAUDE.md`, `AGENTS.md` §1–6, `docs/DESIGN_SYSTEM.md`, `docs/ARCHITECTURE.md`, `docs/DOMAIN_RULES.md`, `docs/STATE_MACHINE.md`. Precedence: `docs/AI_RULES.md` + `UI_UX_DESIGN_REFERENCE.md` supersede `AGENTS.md` §7–11 and `docs/archive/Design.md`.
- Existing features verified / findings already fixed:
  - Baseline checks before edits: `npx tsc --noEmit` (0 errors), `npm run lint:tokens` (212 files clean), `npm test` (90 files, 831/831 tests pass), `cd backend_files && node --test test/*.test.js` (170/170 pure unit tests pass; `test/api/*.test.js` fails in sandbox with `EPERM` on `127.0.0.1` loopback connect).
  - Already working: full-bleed `MapNew.tsx` + `RpMapCanvas.tsx` (MapLibre 6.4 + non-interleaved deck.gl 9.4 `MapboxOverlay`), floating ink dock (`Toolbar`), mode tabs (`All`, `Flights`, `Land & sea`, `Scratch`), flat/globe projection, 8 basemaps + `Auto`, day/night terminator, RainViewer radar, Terrarium hillshade, Natural Earth rail, local PMTiles airport detail, OpenAIP overlay, frequency/gradient/static route colors, route tracing via `/api/proxy/routes/resolve` + `cached_routes`, marker sizing, airport grouping, filter/settings/detail sheets, Sankey `PlaceFlowChart`, replay bar/captions/milestones, and `mapLink`/`readMapLink`.
  - All 12 Phase 1 issues (`MAP-01`..`MAP-12`) independently verified reproducible in current source. Additional defects found during Phase 0 audit:
    1. `App.tsx:257` routes `independent-road-trip-*` to `/trip/independent-road-trip-*` instead of `/roadtrips` (only `independent-flight-*` was handled).
    2. `hooks/useExpeditionMapData.ts` (lines 100, 183, 190, 391, 401, 789) uses truthy `lat && lng` checks, which drop valid coordinates on the Equator (`lat === 0`) or Prime Meridian (`lng === 0`).
- Architecture decisions and alternatives:
  - Enriched `MapLeg`/`MapRoute`/`MapPlace` interfaces with optional fields populated by `buildMapModel` so existing unit tests and consumers stay backward-compatible while preserving path variants, physical vs cluster coordinates, and provenance.
  - Replaced quadratic `routes.some(...)` place filtering in `revealRoutes` with an `O(legs)` place-count accumulator, eliminating the 12s bottleneck at 50k distinct legs.
  - Preserved `resolveLegEnd` 150 km self-healing for flight IATA codes while introducing `resolveNonFlightLegEnd` to preserve explicit user/trip-biased ground/sea coordinates.
  - Scoped `coordCache` in `useExpeditionMapData` by active session user ID to prevent cross-account cache bleed without requiring a schema change.
- Approved schema changes / migrations: None in Phase 0/1.
- Provider and license decisions: RainViewer refresh interval set to 10 minutes while tab is visible, aborted on disable/unmount, with attribution and stale/unavailable status pill.
- Privacy and sharing decisions: Private deep links continue to resolve only against already-authorized client records (`data.trips`) and return neutral non-leaking messages when absent.
- Benchmarks before / after and environment:
  - Environment: macOS (`darwin arm64`, 12 CPUs), Node `v24.18.0`, synthetic pure-model benchmark (`node scripts/run-map-bench.mjs`; headless browser FPS/WebGL telemetry deferred until browser verification).
  - Phase 0 baseline (`8822e99e`, before Phase 1 edits):
    - 100 legs (repeated / distinct): build 1.92 ms / 6.93 ms, filter 0.07 ms / 0.01 ms, replay 0.24 ms / 0.25 ms, GeoJSON 2.3 KB / 19.0 KB.
    - 1,000 legs (repeated / distinct): build 1.63 ms / 63.40 ms, filter 0.02 ms / 0.02 ms, replay 0.16 ms / 5.87 ms, GeoJSON 2.4 KB / 193.5 KB.
    - 10,000 legs (repeated / distinct): build 8.50 ms / 573.79 ms, filter 0.11 ms / 0.05 ms, replay 1.54 ms / 447.11 ms, GeoJSON 2.4 KB / 1.97 MB.
    - 50,000 legs (repeated / distinct): build 48.07 ms / 2,788.25 ms, filter 0.33 ms / 0.40 ms, replay 9.48 ms / 12,057.25 ms, GeoJSON 2.4 KB / 9.96 MB.
  - Post-Phase-1 (`feat/map-2-0`):
    - 100 legs (repeated / distinct): build 2.30 ms / 3.22 ms, filter 0.21 ms / 0.03 ms, replay 0.71 ms / 0.19 ms.
    - 1,000 legs (repeated / distinct): build 2.86 ms / 30.03 ms, filter 0.18 ms / 0.09 ms, replay 1.71 ms / 1.71 ms.
    - 10,000 legs (repeated / distinct): build 22.01 ms / 267.15 ms, filter 1.20 ms / 0.74 ms, replay 16.66 ms / 14.97 ms (`30x` faster distinct replay).
    - 50,000 legs (repeated / distinct): build 77.46 ms / 1,388.80 ms (`2x` faster distinct build), filter 4.90 ms / 3.98 ms, replay 113.21 ms / 94.20 ms (`128x` faster distinct replay).
  - Post-Phase-4 (`feat/map-2-0`):
    - 100 legs (repeated / distinct): build 2.38 ms / 3.16 ms, filter 0.30 ms / 0.06 ms, replay 0.58 ms / 0.20 ms.
    - 1,000 legs (repeated / distinct): build 2.74 ms / 30.36 ms, filter 0.23 ms / 0.17 ms, replay 1.54 ms / 1.82 ms.
    - 10,000 legs (repeated / distinct): build 17.03 ms / 260.55 ms, filter 3.04 ms / 1.30 ms, replay 19.70 ms / 15.54 ms.
    - 50,000 legs (repeated / distinct): build 87.72 ms / 1,329.73 ms, filter 4.99 ms / 6.70 ms, replay 123.72 ms / 104.84 ms, GeoJSON 9.96 MB, heapDelta 182.1 MB.
  - Post-Phase-7 Final (`feat/map-2-0`):
    - 100 legs (repeated / distinct): build 4.07 ms / 3.23 ms, filter 0.27 ms / 0.06 ms, replay 0.76 ms / 0.17 ms.
    - 1,000 legs (repeated / distinct): build 3.63 ms / 28.94 ms, filter 0.25 ms / 0.18 ms, replay 4.21 ms / 2.51 ms.
    - 10,000 legs (repeated / distinct): build 16.85 ms / 252.48 ms, filter 1.22 ms / 1.25 ms, replay 21.29 ms / 16.21 ms.
    - 50,000 legs (repeated / distinct): build 101.59 ms / 1,317.75 ms, filter 4.88 ms / 11.07 ms, replay 115.84 ms / 92.51 ms, GeoJSON 9.96 MB, heapDelta 145.53 MB.
- Phase-by-phase changed files / tests / outcomes:
  - Phase 0 (`BASE-01`..`BASE-04`): Moved specification to `docs/MAP_2_0_ROADMAP.md`, created `feat/map-2-0`, added `tests/fixtures/mapFixtures.ts` and `scripts/bench-map-model.ts` + `scripts/run-map-bench.mjs`, verified baseline suites and captured benchmark baseline.
  - Phase 1 (`MAP-01`..`MAP-12`): Added `utils/mapBounds.ts`, `utils/mapMetrics.ts`, `tests/unit/{mapBounds,mapModel,mapMetrics,mapLinks,mapLifecycle,rainViewer}.test.ts`; updated `utils/{mapPoints,mapFilters,mapReplay,mapLinks}.ts`, `services/rainViewer.ts`, `hooks/useExpeditionMapData.ts`, `components/new/map/{mapModel,placeFlows,PlaceFlowChart,MapDetailSheet,MapFilterSheet,ReplayBar,ReplayCaption,RpMapCanvas}.tsx`, `views/new/MapNew.tsx`, `App.tsx`, and `tests/unit/{mapReplay,mapFilters,mapScratch}.test.ts`. Verified: `npx tsc --noEmit` (0 errors), `npm run lint:tokens` (212 files clean), `npm test` (96 files, 858/858 tests pass), `cd backend_files && node --test test/*.test.js` (170/170 pass), `npx vite build` (built in 12.49s).
  - Phase 2 (`UX-01`..`UX-06`): Added `utils/{mapModes,mapPresets,mapSearch,mapDetails,mapCamera}.ts`, `components/new/map/MapLegend.tsx`, `tests/unit/{mapModes,mapPresets,mapSearch,mapDetails,mapCamera}.test.ts`; updated `types/mapAppearance.ts`, `hooks/useExpeditionMapData.ts`, `utils/mapFilters.ts`, `components/new/map/{mapModel,MapSettingsSheet,MapFilterSheet,MapDetailSheet,RpMapCanvas}.tsx`, `views/new/MapNew.tsx`, and `tests/unit/mapFilters.test.ts`. Verified: `npx tsc --noEmit` (0 errors), `npm run lint:tokens` (213 files clean), `npm test` (101 files, 874/874 tests pass), `cd backend_files && node --test test/*.test.js` (170/170 pass), `npx vite build` (built in 11.76s).
  - Phase 3 (`INT-01`..`INT-05`): Added `utils/{mapTimeline,mapTravelers,mapAnalytics,mapActivities}.ts`, `components/new/map/{MapTimelineBar,MapAnalyticsSheet}.tsx`, `tests/unit/{mapTimeline,mapTravelers,mapAnalytics,mapActivities}.test.ts`; updated `types.ts`, `types/mapAppearance.ts`, `utils/{mapModes,mapDetails}.ts`, `hooks/useExpeditionMapData.ts`, `components/new/map/{mapModel,MapSettingsSheet,MapLegend,MapDetailSheet,RpMapCanvas}.tsx`, `views/new/MapNew.tsx`, `App.tsx`, and `tests/unit/{mapModel,mapModes}.test.ts`. Verified: `npx tsc --noEmit` (0 errors), `npm run lint:tokens` (215 files clean), `npm test` (105 files, 883/883 tests pass), `cd backend_files && node --test test/*.test.js` (170/170 pass), `npx vite build` (built in 11.64s).
  - Phase 4 (`INF-01`..`INF-05`): Added `utils/{mapPerformance,mapResilience,mapAnnotations}.ts`, `backend_files/mapLibrary.js`, `docs/LOCAL_MAP_LIBRARY.md`, `backend_files/test/mapLibrary.test.js`, `tests/unit/{mapPerformance,mapResilience,mapAnnotations}.test.ts`; updated `types/mapAppearance.ts`, `backend_files/server.js`, `components/new/map/{RpMapCanvas,MapSettingsSheet}.tsx`, and `views/new/MapNew.tsx`. Verified: `npx tsc --noEmit` (0 errors), `npm run lint:tokens` (215 files clean), `npm test` (108 files, 889/889 tests pass), `cd backend_files && node --test test/*.test.js` (172/172 pass), `npx vite build` (built in 12.54s).
  - Phase 5 (`STORY-01`..`STORY-05`): Added `utils/{mapRecap,mapExports,mapSnapshot,sharedMap}.ts`, `components/new/map/{MapRecapSheet,MapExportSheet}.tsx`, `views/new/SharedMapPage.tsx`, `backend_files/sharedMap.js`, `docs/MAP_VIDEO_EXPORT_FEASIBILITY.md`, `backend_files/test/sharedMap.test.js`, `tests/unit/{mapRecap,mapExports,sharedMap}.test.ts`; updated `utils/mapReplay.ts`, `hooks/useMapReplay.ts`, `components/new/map/{ReplayBar,RpMapCanvas}.tsx`, `views/new/MapNew.tsx`, `index.tsx`, `backend_files/{schema.sql,dbSchema.js,jobs.js,server.js}`, `backend_files/test/helpers/testServer.js`, and `tests/unit/mapReplay.test.ts`. Verified: `npx tsc --noEmit` (0 errors), `npm run lint:tokens` (218 files clean), `npm test` (111 files, 897/897 tests pass), `cd backend_files && node --test test/*.test.js` (174/174 pass), `npx vite build` (built in 12.00s). `STORY-05` video export formally marked `DEFERRED` with `docs/MAP_VIDEO_EXPORT_FEASIBILITY.md`.
  - Phase 6 (`STUDIO-01`..`STUDIO-04`): Verified Trip Studio contracts untouched (`git status --short backend_files/tripStudio components/new/studio views/new/StudioNew.tsx` clean). Added `utils/mapDiscovery.ts`, `components/new/map/MapDiscoverySheet.tsx`, and `tests/unit/mapDiscovery.test.ts`; updated `components/new/map/RpMapCanvas.tsx`, `views/new/MapNew.tsx`, and `App.tsx`. Verified: `npx tsc --noEmit` (0 errors), `npm run lint:tokens` (219 files clean), `npm test` (112 files, 900/900 tests pass), `cd backend_files && node --test test/*.test.js` (174/174 pass), `npx vite build` (built in 12.05s).
  - Phase 7 (`QA-01`..`QA-04`): Added `tests/unit/mapAcceptanceMatrix.test.ts` and `docs/MAP_2_0_HANDOVER.md`; updated `backend_files/sharedMap.js` (50 active share limit per user), `backend_files/test/sharedMap.test.js`, `views/new/MapNew.tsx` (Esc handling for replay/timeline/sheets, mutual sheet exclusion, mobile offline status pill), and `docs/MAP_2_0_ROADMAP.md`. Final Verification Gate: `npx tsc --noEmit` (0 errors), `npm run lint:tokens` (219 files clean), `npm test` (113 files, 904/904 tests pass), `cd backend_files && node --test test/*.test.js` (175/175 pass), `npx vite build` (built in 12.20s), `node scripts/run-map-bench.mjs` (50k distinct replay `92.51 ms` vs `12,057.25 ms` baseline). Trip Studio, `version.ts`, and `package.json` verified untouched.
- Known limitations, blockers and next steps:
  - Backend API integration tests (`backend_files/test/api/*.test.js`) and Playwright Chromium tests (`tests/e2e`) require unsandboxed loopback sockets / browser launch on the host or NAS runner (documented in `docs/MAP_2_0_HANDOVER.md`).
  - Manual Atlas country records (`VisitedItem`) do not carry per-traveler attribution, so traveler comparison (`INT-02`) intentionally limits comparison to explicitly attributed trip and transport-leg records with an explicit UI notice.
  - `public/airport-overlay.pmtiles` is verified present locally (208 MB, gitignored).
  - Animated video replay export (`STORY-05`) formally deferred post-v2.0 per `docs/MAP_VIDEO_EXPORT_FEASIBILITY.md`.
- Final verification / release readiness: READY FOR HOST/NAS MANUAL & E2E SMOKE VERIFICATION (All Phases 0–7 unit, schema, lint, TypeScript, benchmark, and production build gates passed; `STORY-05` documented & deferred; see `docs/MAP_2_0_HANDOVER.md`).

**Start now with Phase 0. Read the actual repository, establish the baseline, reconcile this specification, update the tracker, then implement Phase 1. Continue according to the execution protocol. Do not simply summarize this prompt back to the user.**
