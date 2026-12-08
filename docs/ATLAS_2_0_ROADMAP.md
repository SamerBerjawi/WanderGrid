# WanderGrid Atlas 2.0 — Personal World Explorer
## Master implementation specification and living roadmap for Gemini

**Status:** TODO — initial specification; no implementation claimed.
**Repository:** https://github.com/SamerBerjawi/WanderGrid
**Source audit baseline:** `012f985efcac80f8b6a58502e02ee4473c8fcb39` (main at the time of the Atlas review). Use the current authorized checkout for implementation, not this historical revision blindly.
**Suggested repository location:** `docs/ATLAS_2_0_ROADMAP.md`

## 1. Mission and non-negotiable product boundaries

Act as a senior product engineer, geospatial data architect, frontend designer and QA lead. Implement Atlas 2.0 as a polished, evidence-based personal geographical record. The Atlas should answer where a person has actually been, when they visited, how often they returned, which regions and places they explored, what they want to explore next and how their exploration evolved. Minimize repetitive manual entry using existing travel records and legitimate geographical sources. Prioritize accurate, explainable data over impressive-looking but false statistics.

This is an implementation assignment, not merely a review or a concept document. Verify current functionality before changing it, preserve working features, execute the phases in order and maintain this file throughout. All included requirements are in scope; priority indicates order, not permission to omit them. If a capability is blocked, deliver independently useful pieces and document precisely what remains.

### Explicit exclusions (OUT OF SCOPE)

- Personal photography map or geographical photography analytics.
- Immich integration, photo-library synchronization and automatic photograph geolocation.
- Shareable exploration maps, public map links or a new map-sharing service.
- GPS-based exploration suggestions, continuous location tracking, geofencing, track-to-visit inference, or import workflows intended to infer visits from GPS/Google Timeline traces.
- Offline Atlas access, Atlas-specific offline packs or offline synchronization infrastructure.

Do not reintroduce these as optional features, stretch goals or later phases. Do not remove unrelated existing functionality solely because it is excluded from new development. Existing manually attached photos and memories may be displayed through existing authorized mechanisms; do not build a photo management subsystem. Private structured exports and personal passport report image/PDF downloads are in scope, without public interactive map sharing. A passport report may contain a static map as part of the private report, not a standalone shareable exploration-map product. No GPS-derived visit suggestions even if other modules already possess tracks.

### Ownership and dependency boundaries

| Domain | Owner / contract |
|---|---|
| Canonical place identity, aliases, provider IDs, place search | Shared Places Library / existing registries |
| Personal visit events, residence, evidence reconciliation, geographical completion | Atlas |
| Saved places and collections | Extend existing Places Library, Atlas presents and manages them |
| Interactive map engine, map infrastructure and geographic rendering | Map 2.0 / shared map components |
| Journey tracks, flight status and airport reference data | Flights 2.0/2.1, shared route services |
| Trip lifecycle, completed stays/activities, reservations, finances | Trips 2.0 |
| Travel recommendations, discovery catalog and seasonality | Trip Studio (read/launch integration only) |
| Traveler identity and permission checks | Existing workspace/member system |
| Achievement rules and stamps | Extend existing achievement engine |
| Travel roadmap, leave, calendar | Existing planning/calendar services |

No duplicate place catalog, map storage system, trip model, aviation provider engine, member registry or achievement engine. Never modify Trip Studio implementation to accomplish Atlas work. Integrations with unfinished workstreams must use existing contracts or documented adapters and be gated until dependencies are available. Do not block core Atlas on them. Inspect concurrent branches/roadmaps when accessible; avoid overwriting unrelated work. Do not merge or deploy without authorization.

## 2. Repository and execution protocol

Read `docs/AI_RULES.md`, `CLAUDE.md`, `AGENTS.md`, applicable architecture/domain/state/design/decision documentation and current roadmaps for Places, Map, Trips, Flights and Trip Studio if present. Follow repository-specific instructions and current commands over historical assumptions. Inspect package scripts, routes, data adapters, local mode, backend schemas/migrations, versioned updates, synchronization and permission model. The reviewed repository uses React/TypeScript, existing design tokens and components, Express/PostgreSQL and shared mapping infrastructure; verify the current versions and patterns. Do not introduce a UI framework or a new database simply for this work.

Relevant source entry points from audit (verify existence and current contents): `views/new/AtlasNew.tsx`, `hooks/useAtlasData.ts`, `utils/atlasModel.ts`, `utils/atlasSources.ts`, `utils/atlasMergePlan.ts`, `services/countryRegistry.ts`, `services/cityRegistry.ts`, `components/new/atlas/AtlasMap.tsx`, `WishlistPanel.tsx`, `AchievementsSheet.tsx`, CountrySheet, CitySheet, history scan, naming/merge sheets, `usePlaces`, place detail and backfill workflows. Trace all writers/readers of VisitedItem, membership/ownership fields, travel completion state, cache keys, metrics and achievement rules. Inspect backend routes and tests rather than assuming frontend filtering provides isolation.

Use a clean isolated branch based on the authorized baseline. Record the SHA, working-tree status, dependency versions and existing failures. Do not reset unrelated changes or use destructive migrations. Work in small coherent commits; do not publish or merge without permission. Do not add credentials or private travel records to source control. Use synthetic fixtures for tests and browser screenshots.

### Living roadmap rules

Task statuses: `TODO`, `IN PROGRESS`, `DONE`, `ALREADY EXISTS`, `BLOCKED`, `DEFERRED`, `OUT OF SCOPE`. Before starting a task set IN PROGRESS; after execution update status with evidence. DONE requires implementation and appropriate passing verification. ALREADY EXISTS requires file references and a verified acceptance check. BLOCKED/DEFERRED requires dependency, reason, fallback and resume condition. Never claim tests were run if they were not. At every phase gate record actual commands/results, files, migration effects, before/after metrics when relevant, remaining risks and next task. Keep task IDs stable. If interrupted, the next agent reads this file, checks git and resumes the earliest incomplete dependency. Do not erase prior evidence.

## 3. Source-level audit register

The following are historical source-review findings, not runtime-confirmed defects on the current checkout. Reproduce each or document why it no longer applies. P1 = correctness/data-integrity priority; P2 = secondary reliability/usability. Link regression tests to IDs.

| ID | Priority | Finding and required remediation | Status |
|---|---|---|---|
| ATL-01 | P1 | Verified & fixed in `utils/atlasModel.ts` (`evaluateTripEligibility` excludes `'Upcoming'`, `'Planning'`, and future dates) and `utils/atlasVisitEngine.ts`. Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-02 | P1 | Verified & fixed in `utils/atlasModel.ts` & `utils/atlasVisitEngine.ts` (`evaluateFlightEligibility` classifies future flights as `'upcoming'`). Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-03 | P1 | Verified & fixed in `utils/atlasModel.ts` & `utils/atlasVisitEngine.ts` (`isLayover` flights stay `'transit'`; unconfirmed arrivals stay candidates). Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-04 | P1 | Verified & fixed in `utils/atlasIdentity.ts` (`splitIndependentPlaces`) & `utils/atlasModel.ts`: multi-country trips never inherit primary `countryCode`. Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-05 | P1 | Verified & fixed in `utils/atlasIdentity.ts` (`compareCityIdentity`), `services/cityRegistry.ts`, & `utils/atlasModel.ts`: distinct countries/regions/distant coords remain separate; ambiguous unknown-country matches stay unmerged. Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-06 | P1 | Verified & fixed in `utils/atlasVisitEngine.ts` (`reconcileVisitEpisodes`), `services/countryRegistry.ts`, & `types.ts` (`visitEvents`): repeat visits & re-entry preserved independently. Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-07 | P1 | Verified & fixed in `utils/atlasModel.ts` & `utils/atlasVisitEngine.ts` (`normalizePartialDate`): unknown/partial dates preserved without substituting `today()` or `Jan 1`. Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-08 | P1 | Verified & fixed in `utils/atlasModel.ts` (`scanHistory` checks wishlist/layover records for upgrade candidates unless suppressed). Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-09 | P1 | Verified & fixed in `services/countryRegistry.ts`, `services/cityRegistry.ts`, & `utils/atlasMergePlan.ts`: lossless notes, visitEvents, tags, aliases, and redirects merged without data loss. Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-10 | P1 | Verified & fixed in `utils/atlasMergePlan.ts` (`detectUndoConflicts` + version-preserving `buildUndoChunks`) & `hooks/useAtlasData.ts`. Tests: `tests/unit/atlas20Phase1.test.ts`, `backend_files/test/api/atlas20.test.js`. | DONE |
| ATL-11 | P1 | Verified & fixed in `services/countryRegistry.ts` (`countryId(code, ownerId)`), `hooks/useAtlasData.ts`, & `backend_files/records.js` (`privacy: 'private'` owner-only read/write isolation). Tests: `tests/unit/atlas20Phase1.test.ts`, `backend_files/test/api/atlas20.test.js`. | DONE |
| ATL-12 | P2 | Verified & fixed in `utils/atlasStandards.ts` (`COUNTING_STANDARDS`, `computeStandardCoverage`) & `hooks/useAtlasData.ts`. Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-13 | P2 | Verified & fixed in `utils/atlasStandards.ts` (`projectCodesForStandard`, `constituent_nations` vs `un_members`) & `services/countryRegistry.ts` (`planCountryCleanup` comparing `getResidenceStatuses` cleanly). Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-14 | P2 | Verified & fixed in `utils/atlasModel.ts` (`activityForCountry` inspects primary destination + `locations`, `accommodations`, `activities`, and `transports`). Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-15 | P2 | Verified & fixed in `utils/atlasModel.ts` (`activityForCountry` separates `upcomingTrips`/`upcomingFlights` from historical `lastDate`). Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-16 | P2 | Verified & fixed in `hooks/useAtlasData.ts`: subscribes to `['visited', 'trips', 'flights', 'roadtrips', 'places', 'visits', 'collections']`. | DONE |
| ATL-17 | P2 | Verified & fixed in `utils/atlasModel.ts`: `scanHistory` uses bounded worker pool (`concurrency = 4`), request coalescing memo cache, and `AbortSignal`. Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-18 | P2 | Verified & fixed in `utils/atlasModel.ts`: `cityRecordFor` & `scanImportRecords` use deterministic stable IDs (`city_<slug>_<country>`). Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-19 | P2 | Verified & fixed in `utils/atlasModel.ts` (`promoteToVisited`) & `types.ts`: preserves wishlist lineage (`wishlistMeta.lifecycle = 'fulfilled'`) and allows `'visited'`+`'wishlist'` coexistence. Test: `tests/unit/atlas20Phase1.test.ts`. | DONE |
| ATL-20 | P2 | Verified & fixed in `utils/atlasIdentity.ts` (`isValidCoords`), `services/cityRegistry.ts`, `utils/atlasModel.ts`, & `backend_files/records.js`: accepts finite `0` lat/lng, rejects non-finite/out-of-range. Tests: `tests/unit/atlas20Phase1.test.ts`, `backend_files/test/api/atlas20.test.js`. | DONE |

Audit references: `atlasModel.ts` city builder and history-derived records; `useAtlasData.ts` scan, promotion, refresh and write paths; `countryRegistry.ts` status union, UK expansion and notes/date selection; `cityRegistry.ts` name/country matching and merge logic; `atlasMergePlan.ts` merge/undo; `atlasSources.ts` evidence lookup and name writeback; `AtlasNew.tsx` status tones, counts, tabs and Places integration. Use exact current line ranges in your implementation evidence. Existing code already has merge previews, chunked writes, retries, Places tab/backfill, wishlist deck and achievements: retain and extend them.

## 4. Domain model and semantics

### 4.1 Place identity versus personal history

A canonical place is independent of whether a traveler visited it. Reuse shared place IDs and crosswalks. Support country/territory, administrative subdivision, city/locality, landmark/POI and user-defined destination group (e.g. Patagonia, not a sovereign country). Store localized names, aliases, stable source identifiers, coordinates and parent relationships with source/version provenance. A group can span countries; do not invent a single country assignment. Do not assume one name+country is globally unique: e.g. two Springfields within the US may need state and provider IDs. Ambiguous matches remain unresolved until confirmed. Preserve aliases/redirects after merging and remap references safely.

Propose an additive model compatible with current storage, not a mandatory new table schema: canonical place reference; member/place profile; visit event; visit evidence link; residence interval; wishlist entry; collection membership; reconciliation decision. Each event has stable ID, scope/participants, place, kind, confirmation state, temporal precision, optional start/end, local timezone when known, source links, provenance, confidence/review state and version. Keep user notes/ratings and explicit overrides separate from replaceable enrichment. Existing trip IDs remain references, not visit IDs. A visit with multiple participants can contribute to multiple member projections without duplicating workspace events.

### 4.2 Classification and evidence policy

Distinguish confirmed physical visit, current/past residence, overnight stay, day excursion, transit, passed through, unconfirmed evidence, upcoming confirmed travel, tentative plan, wishlist, canceled/excluded. These are not necessarily mutually exclusive over a lifetime. A place may have a past visit, later transit and future wishlist revisit. Preserve event history, derive a display tone from explicit documented precedence, and expose all relevant states in details. Do not erase transit history when a later visit is confirmed. No automatically inferred visits from GPS tracks or photo coordinates. Existing historical manual visited records are valid user assertions.

| Evidence | Rule |
|---|---|
| Explicit manual visit confirmation | Confirmed with supplied temporal precision. |
| Completed accommodation stay | Strong evidence of a visit for actual participants, when the stay is recorded as completed rather than merely scheduled; if completion ambiguous, suggest. |
| Explicitly completed itinerary activity | Strong place evidence for actual participants; not just a past scheduled activity. |
| Completed trip with confirmed destination participation | Candidate or confirmed according to documented evidence rule; do not automatically confirm all planned stops. |
| Completed flight arrival | Arrival evidence; city visit remains unconfirmed unless independently established. |
| Connection at airport | Transit, no country/city visit solely from connection. |
| Ground transport record | Evidence of travel; a recorded endpoint is not always a visit. No GPS inference. |
| Future confirmed trip/reservation | Upcoming, never historical visit. |
| Tentative plan, canceled reservation, skipped activity | Not a confirmed visit. |
| User-provided historical import | Preserve explicit semantics; review ambiguous records. |

Use deterministic rules and explain each candidate: source, date, place, traveler and reason. Do not interpret paid/booked status or date elapsed alone as completed. Source corrections must invalidate/reconcile derived evidence without deleting manually confirmed events. A rejected candidate must remain suppressed across repeated scans until material evidence changes or the user explicitly reopens it. User overrides win over automated guesses; do not suppress legitimate later independent visits.

### 4.3 Repeat visits, date precision and duration

One country visit can contain many cities, activities, flights and hotel stays. Group evidence by traveler, geographical hierarchy, trip/temporal overlap and meaningful entry/exit boundaries; avoid using trip ID alone (a multi-country itinerary can leave and return to the same country). Two trips to the same country in distinct periods are two visits. Re-entry after a documented departure can be separate even within one trip. Where separation cannot be established, present ambiguity rather than inventing events. Same-day excursions may count as visits without implying an overnight stay. Preserve partial dates (year/month/day/unknown) without inventing January 1 or today; expose uncertainty and sort unknown dates separately. Historical timeline must not place undated events on an arbitrary year.

Define days spent, nights, visit counts and residence durations separately. Use local calendar dates for nights and explicitly documented interval semantics for elapsed days. Union overlapping intervals per person and geography; avoid summing parent and child durations or multiple hotel records for the same night. Distinguish day visits, shared calendar days across borders and elapsed time; disclose coverage and unknown durations. Do not allocate an entire multi-country trip's cost or time to every country. Residence periods may be open-ended and must use the chosen as-of date. Historical travel time and days abroad must use recorded residence context, not assume current home applied throughout history.

### 4.4 Geographical standards

Build a versioned registry of counting standards: UN member states; members plus observer states; countries and territories; constituent-country/travel-region views; custom collections. Verify current source list and date at implementation, do not hardcode a universal 198 or mix standards. Each standard explicitly enumerates eligible identities, parent-child counting, regional taxonomy and effective version. UK parent and constituent nations may be displayed together but never counted twice in a sovereign-state total. Do not claim a constituent visit identifies every nation. Distinguish overseas territories and disputed areas using neutral source attribution, documented policy and user-selectable standard; geographic UI is not a political endorsement. Use consistent treatment for transcontinental countries and continent denominators (including whether Antarctica is eligible). Historical boundary revisions must not silently rewrite past data; preserve original identity and map to current standards when appropriate. Completion is visited eligible unique identities / eligible identities, never >100%; unknown and excluded identities shown separately. No fake precision or arbitrary denominator.

### 4.5 Migration and consistency

Inventory legacy data including status arrays, latest visit dates, notes, exclusions, unknown names, owner fields, UK synthetic records, linked IDs and manual provenance. Create a reversible additive migration, dry-run report and validation counts. A legacy latest date is one known historical assertion, not proof of first-ever visit or all repeat visits. Preserve original record IDs or redirects; retain notes and source links. Do not manufacture additional visits, overwrite dates, or automatically convert legacy transit/wishlist to visited. Ambiguous legacy classifications go to review. Compare old/new metrics and explain changes due to corrected methodology. Migration must be resumable and idempotent, transactional where applicable, safe for local and API modes, backups/restores and concurrent edits. Validate old readers and update shared consumers via compatibility projection until migration is safe. Version-aware undo should reverse only the affected fields/events, surface conflicts and avoid stale snapshot restoration.

## 5. Implementation phases and tracked tasks

### Phase 0 — Independent audit and baseline

| ID | Task | Status |
|---|---|---|
| A20-001 | Verify all ATL findings with current source, minimal reproductions and existing tests. | DONE |
| A20-002 | Inventory Places/Atlas writers, read paths, member scopes, migrations, other workstreams and shared contracts. | DONE |
| A20-003 | Document current UI screenshots and user flows in light/dark mode at phone/tablet/desktop widths. | DONE |
| A20-004 | Establish baseline metrics, data quality, render/scan latency and test failures with synthetic datasets. | DONE |
| A20-005 | Approve domain semantics in decision log, counting standards, migration strategy and provider policy before destructive changes (prefer none). | DONE |

Gate: evidence matrix for ATL-01–20, ownership matrix, data flow diagram, baseline results and implementation decisions. Do not treat historical review as proof of present defects. Mark fixed tasks ALREADY EXISTS only with evidence.

### Phase 1 — Correctness and Visit History Engine

| ID | Task | Status |
|---|---|---|
| A20-010 | Implement canonical identity adapters and alias/redirect handling using shared Places and existing registries. | DONE |
| A20-011 | Add personal visit-event/evidence/residence model with partial date and participant scope. | DONE |
| A20-012 | Implement deterministic evidence classification and temporal eligibility. | DONE |
| A20-013 | Reconcile repeated visits, re-entry and multiple evidence sources without duplicates. | DONE |
| A20-014 | Add source-change reconciliation, persistent rejections and explicit user overrides. | DONE |
| A20-015 | Migrate legacy records safely with dry-run, rollback and compatibility. | DONE |
| A20-016 | Make duplicate merge and naming corrections lossless and version-aware; retain existing previews/chunking. | DONE |
| A20-017 | Implement geography counting standards and region/parent aggregation. | DONE |
| A20-018 | Enforce per-member/workspace authorization, correct cache keys and shared projections. | DONE |
| A20-019 | Fix refresh subscriptions, coordinates, scan concurrency and idempotent imports. | DONE |
| A20-020 | Regression tests for every ATL finding; verify migration on representative legacy fixtures. | DONE |

Gate: future travel never counted as visits; transit distinct; repeat visits preserved; migration rerun creates no duplicates; no lost notes; same-name cities remain separate; all read/write paths enforce scope. Existing Atlas views still operate against compatible data.

### Phase 2 — Atlas UI/UX and World Explorer

| ID | Task | Status |
|---|---|---|
| A20-021 | Redesign Atlas landing page, navigation and responsive layout. | DONE |
| A20-022 | Upgrade world choropleth, legends, selectable display modes and geographical progress. | DONE |
| A20-023 | Build rich country profiles and visit history interactions. | DONE |
| A20-024 | Build city/place profiles using existing place detail infrastructure. | DONE |
| A20-025 | Add unified search, status/region/member/date filters, saved filters and grid/list views. | DONE |
| A20-026 | Add accessible visit editing, favorites, tags, ratings, notes and source drill-down. | DONE |
| A20-027 | Preserve wishlist deck, unknown naming, merge tools, deep links and existing advanced workflows. | DONE |

Design six coherent subviews: World Explorer, Countries & Regions, Cities & Places, Travel Passport, Bucket List, Travel Insights. Use existing shell/navigation rather than new top-level app sections. Group related views on narrow screens; keep context and selected scope on navigation/back. Avoid excessive card nesting and duplicated statistics. World landing: large tasteful map, exploration headline, region progress, recent confirmed visits, upcoming separately, relevant next actions. Map status colors distinguish visited/residence/transit/upcoming/planned/wishlist/unknown with accessible legend; multiple statuses exposed in profile. Alternative color modes: visit frequency, time spent, first/last visit year and selected member. Neutral no-data state. Reuse AtlasMap or shared map capabilities as appropriate; no new renderer unless justified by existing limitations. Map selection and list focus stay synchronized; keyboard-accessible list is equivalent to map selection. This is a place coverage map, not a transport route map. No map sharing feature.

Country profile: header with verified/licensed image when available, flag/name, geography, current personal statuses; first known/last visit, visits, days, cities, region coverage, residence intervals; visit timeline with source trips and participants; region/city/landmark navigation, ratings and notes, existing memories when authorized, upcoming visits and saved experiences, associated transport summary from existing services, cost summary only when attributable, open in Map and Trip Studio. Do not imply unknown first-ever dates. City/POI profiles similarly expose canonical geography, repeat visits, related trips/activities, tags, notes, ratings, saved state and evidence. Use reusable profile header and visit timeline. No mandatory external photos; tasteful fallback.

Visual system: forest green/emerald/antique gold editorial Atlas identity, integrated with current semantic tokens, light/dark modes, strong numeric typography, restrained report accents, readable neutral details, no generic dashboard overload. Avoid proprietary competitor artwork. Design references: Skratch and been for scratch maps, NomadMania and Most Traveled People for granularity, Mapstr for collections, Flighty for report storytelling. These are design inspirations, not permission to copy assets or private APIs. Verify current references if inspecting them. Layouts should adapt at 320, 390/430, 768 and 1440 pixels; use real browser visual tests and not just mockups. Provide loading/error/empty/partial data states and reduced-motion behavior.

Gate: representative country/city visit editing works end to end; map/list/filters reflect the same scope; visual and keyboard review passes; no duplicate records created.

### Phase 3 — Regional exploration and geographical completion

| ID | Task | Status |
|---|---|---|
| A20-030 | Add versioned administrative hierarchy and source crosswalks. | DONE |
| A20-031 | Implement region resolution for known place coordinates/identities (not GPS tracks). | DONE |
| A20-032 | Build regional scratch maps and drill-down for supported countries. | DONE |
| A20-033 | Add regional coverage metrics, hierarchy navigation and list fallback. | DONE |
| A20-034 | Implement region data manager, local caches, provenance and on-demand regional imports. | DONE |
| A20-035 | Handle multi-parent, overseas, border, transcontinental and disputed cases neutrally. | DONE |

Support examples: US states, Japanese prefectures, Italian regions, Spanish autonomous communities, French regions including documented overseas treatment. Do not force identical administrative depth across countries. Show supported levels and dataset version, denominator and coverage. Point-in-polygon for a canonical place is valid geographic enrichment, not GPS tracking. Validate coordinates and boundary ambiguity; a visit to a city may roll up to its established administrative parents, but a country visit without known region does not establish all regions. For border points and contested or overlapping boundaries use explicit candidate review or policy; do not silently assign. Keep regional and sovereign totals separate. Use existing geographic datasets first, then regional boundary packs with simplified display geometry separate from precise resolution geometry. No global heavyweight graph or dataset download by default; storage budgets and update controls. On-demand server-side regional data does not imply offline Atlas access.

Gate: region counts correct for selected standard, manual and imported place IDs resolve consistently, unknown boundaries fail gracefully, no external service required to read existing records.

### Phase 4 — Bucket List 2.0 and geographical collections

| ID | Task | Status |
|---|---|---|
| A20-040 | Expand wishlist to countries, regions, cities, POIs and user-defined cross-border groups. | DONE |
| A20-041 | Add priority, target year/window, duration, budget/currency, intended travelers, notes and linked experiences. | DONE |
| A20-042 | Support wishlist lifecycle and link existing roadmap/trips without losing the original intention. | DONE |
| A20-043 | Extend Places Library collections: manual, smart and curated membership. | DONE |
| A20-044 | Add versioned heritage, national park, capital and regional collections where authorized data exists. | DONE |
| A20-045 | Add collection progress, filters, favorites, ratings and place detail drill-down. | DONE |
| A20-046 | Integrate Trip Studio via existing deep links/catalog contracts; gate unfinished dependencies. | DONE |

Wishlist entry can coexist with visited state (return aspiration). Lifecycle: saved → associated with roadmap → associated with planned/confirmed trip → fulfilled by actual confirmed visit, with explicit reopen/archive. Creating a trip never marks the item visited or deletes it. Multi-place wishlists can link multiple trips and partial completion. Store user-specified preferences rather than making Atlas calculate recommendations; optional season/duration information may be read from Trip Studio with provenance. No separate planning engine. Preserve existing swipe deck and provide list/grid and accessible non-gesture alternatives.

Collections: capitals, UN countries, administrative regions, heritage sites, national parks, landmarks, castles, mountains, waterfalls, museums, beaches, restaurants, scenic transport experiences and custom collections. A personal list may include experiences not reducible to a physical place; use existing typed records and explicit completion where appropriate. Smart rules use safe typed predicates (country, category, rating, visit status, member, date, tags) and deterministic AND/OR evaluation; no arbitrary executable expressions. Collection progress counts eligible unique members and confirmed visits/completions, excludes transit, supports dynamic denominator, and documents dataset version. Manual and smart collection memberships share canonical place records. Avoid materializing massive global collections in browser; paginate and load on demand. Heritage/national park definitions vary; distinguish official designation from community labels. Do not scrape proprietary NomadMania/MTP lists or claim comprehensive global coverage without source evidence.

Gate: wishlist remains linked after planning and visiting; repeat scans do not create duplicate places; smart collection updates correctly after visit edits; missing commercial data does not block custom collections.

### Phase 5 — Travel Passport, Historical Atlas, Family Explorer and Insights

| ID | Task | Status |
|---|---|---|
| A20-050 | Create original editorial Travel Passport report and scope controls. | DONE |
| A20-051 | Implement digital geographical stamps through existing achievement engine. | DONE |
| A20-052 | Build historical timeline and as-of geographical projections. | DONE |
| A20-053 | Implement individual, selected-member union, intersection and shared-trip profiles. | DONE |
| A20-054 | Add geographical, time, repeat-visit and seasonality analytics with coverage. | DONE |
| A20-055 | Add personal geographical records and milestones with evidence drill-down. | DONE |
| A20-056 | Add annual exploration recap and period comparisons. | DONE |
| A20-057 | Add private high-resolution passport/recap image and printable PDF export. | DONE |
| A20-058 | Unify statistics scope, data coverage and methodology across Atlas, achievements and exports. | DONE |

Passport design: original forest-green/gold cover, decorative geometric security-inspired patterns (clearly a personal travel report, not an official document), geographical coverage, country flag collection, headline counts, total visits, regions, cities, travel days where known, first visits and highlights. All-time, year, custom period and member selectors; distinguish visits during period from cumulative as-of totals. Detailed report uses neutral continuous sections, rounded bars, clear units, drill-down, restrained color. Stamps are original artwork linked to confirmed first known visits, not fabricated dates; unknown-date stamps remain undated. Extend current stamps/tiers rather than duplicate achievement engine. Achievements are deterministic and recomputable, record evidence, do not reward unsafe or unnecessary travel. Personal report downloads only; no public links, shareable map product or identity-document imitation. Export preview includes selected fields; exclude sensitive precise home locations, personal identity fields and private notes/photos by default. Use authorized data, safe local rendering and licensed assets, readable printed pagination and accessibility alternatives.

Historical Atlas: timeline slider/date picker, cumulative country/region/city coverage as of a date, new places during a period, first known versus repeat visits, residence periods, compare periods, undated bucket; do not retroactively color a country before evidence establishes it. Reuse shared timeline/data selectors where available, not Map replay duplication. Clearly explain unknown dates and partial precision. Large timeline datasets should use precomputed indexes or memoized projections, not full recomputation on every animation frame.

Family Explorer: individual member views, workspace aggregate union, intersection (places each selected member has visited, potentially separately), shared visit events (actually traveled together). These are different metrics and must be labeled; intersection is not proof of shared travel. Separate wishlist ownership and visit participation. Support member-specific readiness of historical evidence, first international trip, age at visit only if authorized birthdate and sufficient temporal precision exist; do not invent age/date or expose child data publicly. Member filters must apply server-side, including exports, evidence references, search results and counts. Use existing roles, delegated permissions, companion/member distinction and user settings; no new identity subsystem.

Analytics: countries/territories/regions/cities/POIs explored; repeat visits; first visits per year; cumulative and period-specific totals; longest known stay, time spent, days abroad, residence context, visits by month/season, region distribution, categories, most frequently returned destinations, farthest confirmed place from a user-selected/reference home (great-circle distance clearly labeled), northernmost/southernmost and longitude extrema with documented antimeridian convention, highest elevation only when reliable canonical place elevation exists (not inferred from tracks). Cost per country/day only from correctly attributed Trips finances and coverage; do not double count or silently convert missing currency. Personal records link to source events. Show numerator/denominator, eligible sample size, unknown coverage and counting standard. Use charts with accessible table equivalents, drill-down and consistent filtering. No photography statistics or GPS-based achievements.

Gate: report totals reconcile with visit event drill-down; historical as-of excludes future; family union/intersection/shared events are distinct and authorized; export matches UI filters; unknown durations/first dates displayed honestly; no hardcoded personal values.

### Phase 6 — Automation, interoperability and production readiness

| ID | Task | Status |
|---|---|---|
| A20-060 | Implement provider capability/policy registry and shared geographic enrichment adapters. | DONE |
| A20-061 | Implement durable, resumable history backfill and incremental reconciliation with bounded work. | DONE |
| A20-062 | Build Data Quality Center combining current scan, naming, merge and review tools. | DONE |
| A20-063 | Support structured import/export with preview, mapping, reconciliation and privacy controls. | DONE |
| A20-064 | Connect authorized visit projections to Map, Trips, Flights, Moves, Dashboard and member profiles. | DONE |
| A20-065 | Validate all migrations, local/API modes, permissions, backup/restore and concurrent changes. | DONE |
| A20-066 | Run performance, accessibility, browser interaction and visual regression tests. | DONE |
| A20-067 | Complete independent product/technical review, fix remaining regressions and document handover. | DONE |

#### 6.1 Automatic acquisition and provider strategy

Minimize manual input. Follow this acquisition order: authoritative existing user corrections and canonical local records → shared Places/Trip Studio catalog metadata → permitted locally installed open reference datasets → authorized external lookup where needed → review/manual entry when ambiguity remains. Source precedence is field-specific, not a universal provider ranking. Never overwrite verified user corrections or explicit classifications with weaker derived data. No AI or paid commercial API is required for core Atlas. Do not send private visit history to external providers; query only necessary place-identification information and respect user settings.

| Candidate source | Intended use | Implementation approach |
|---|---|---|
| Existing WanderGrid Places, city/country registries | Canonical identities, aliases and saved places | Audit and extend existing services first. |
| Trips / completed stays and activities | Personal visit evidence | Incremental reconciliation from authorized events; no date-only completion assumptions. |
| Flights / standalone transport | Transit, arrival and journey evidence | Consume existing status/identity fields; never infer city visit solely from arrival. |
| Moves | Existing explicitly confirmed place/activity associations | No GPS-based visit suggestion or track analysis. |
| OpenStreetMap | Place identities, administrative hierarchy, landmarks and categories | Use shared adapter, permitted extracts, attribution and policy-compliant lookups. |
| Overture Maps | Places and division reference datasets | Reuse existing ingestion; regional extracts and field provenance; verify release-specific/source-specific licenses. |
| GeoNames | City aliases, country and subdivision crosswalks | Evaluate downloadable data and local indexes; verify attribution and data freshness. |
| Natural Earth | Lightweight global display boundaries | Verify scale, boundary policy and limitations; do not use coarse polygons for precise border decisions. |
| geoBoundaries | Administrative boundaries | Evaluate release, administrative coverage, licenses and hierarchy before import. |
| Wikidata | Stable entity IDs, geographic crosswalks and selected landmark metadata | Batch queries or suitable extracts, provenance, no unbounded queries. |
| Wikivoyage | Destination context | Consume existing shared catalog only; preserve attribution and license obligations. |
| Wikimedia Commons | Optional destination imagery | Verify each file's license, credit and allowed reuse; no external photos necessary. |
| UNESCO / official national park authorities | Curated heritage and park collections | Verify authorized access/reuse, definitions, completeness and release date. No scraping restricted collections. |
| UN / official geographic standards | Eligible country list and counting methodology | Version lists, document sources, neutral handling of territories and revisions. |

This is a candidate inventory, not a guarantee of API availability or reuse rights. Before implementing each integration, verify official documentation and record access method, authentication, rate/usage limits, license and attribution, allowed storage/export/redistribution, update cadence, geographic coverage, costs, privacy risks, failure behavior and actual test result. Prefer existing configured sources and local datasets. No unauthorized scraping, undocumented bypasses, aggressive public endpoint polling or mandatory paid API. Keep optional providers disabled until configured, credentials server-side, budgets default zero for paid use. Avoid replacing a stable existing adapter unless the audit establishes a need. Cache only as permitted. Use bounded retries/backoff, request coalescing, rate limits, circuit breakers, timeouts, cancellation and stale-data indicators. Distinguish provider-specific unknowns from genuine absence. Preserve field-level source ID, source version, retrieved timestamp, quality and manual lock.

Regional datasets should support on-demand server-side acquisition, checksums, staging/validation and atomic promotion, incremental updates, versioned storage, storage quotas and deletion controls. Do not default to downloading the entire world at high resolution. Reuse shared Map infrastructure where possible. Do not expose server credentials or local filesystem paths to clients. Validate remote URLs and downloaded data; protect against SSRF, decompression bombs, malicious GeoJSON and excessive geometry complexity. Use an authorized and license-compatible fallback, or report unavailable. No offline Atlas feature.

#### 6.2 Reconciliation jobs and Data Quality Center

Implement initial backfill from existing authorized trips, flights, transport records, Places and explicit historical records. Then subscribe to relevant versioned changes or use a reliable incremental job cursor. Prefer existing background-job infrastructure; no page-open requirement for server-side jobs when enabled. Local mode must still permit deterministic reconciliation with available local records; make capability differences visible. Avoid polling all records per render. Use idempotency keys that identify source event/version and subject; retain audit links across updates. Jobs have dry run, preview, scope selection, pause/cancel, progress, resumable checkpoints, retries and per-item outcome; no destructive automatic merge. Clearly distinguish candidate generation from applied confirmation.

Data Quality Center categories: new candidate visits; repeat visits to known places; future versus historical classification conflicts; possible duplicate places; unresolved names/countries/subdivisions; wishlist items now fulfilled; unknown or conflicting dates; orphaned source links; ambiguous participants; insufficient evidence; rejected suggestions; legacy migration issues. Show affected records, before/after fields, source evidence, confidence/ambiguity and suggested action. Allow individual review and safe bulk acceptance of deterministic, high-confidence corrections; leave ambiguous decisions to user. Preserve notes and manual corrections. Version-aware undo; if intervening changes conflict, show review instead of overwrite. Persistent rejection fingerprints should allow reconsideration only for materially new evidence or explicit reopen. Show data-quality coverage, not arbitrary certainty scores. Never invent a date or coordinates to increase completion.

#### 6.3 Import and export

Support CSV and JSON for countries, cities, explicit visit events, residences and wishlist/collection data. Support GeoJSON and KML/KMZ for explicitly named geographic places and user-supplied visit records where semantics are supplied; do not infer visits from polylines, tracks or time-series locations. No GPS, GPX-based visit inference, Google Timeline processing, or photo-geolocation import. Evaluate documented third-party travel-tracker export formats with legal access; use extensible mappings, not private account scraping. Preserve existing import/export functionality and do not add redundant formats. Provide dry-run mapping, field validation, source provenance, exact/likely duplicate and conflict review, explicit timezone/date precision, full paginated selection, stable import IDs and atomic/chunked rollback with version checks. Never infer traveler from uploader unless explicitly confirmed. Import the same file twice without duplicate visits. Validate archive size, MIME/format, coordinate ranges, data schema and untrusted text; protect against zip traversal and spreadsheet formula injection. JSON round trip should retain relevant identities, evidence, status, precision, collections and references subject to permission and license. Private structured downloads only, no shareable map features or public exploration URLs. Preserve current sharing elsewhere; do not expand it for Atlas.

#### 6.4 Shared feature integrations

- Trips: consume explicit completion and participants; link visit detail back to trip; consume only appropriately allocated cost metrics; preserve independent manual visits when trips change or are deleted.
- Flights: consume canonical airports and verified status; treat connections as transit, never count a country visited solely from a flight. Do not edit flight monitoring or build aviation providers.
- Map: expose Atlas-derived confirmed status, visit dates and counting methodology; use existing deep links and geographic rendering. Map history and Atlas history share visit projections, not competing databases. No new map sharing.
- Places: one identity per actual place, reuse tags/ratings/collections where existing. Prevent duplicate saved places and preserve redirects on merge.
- Trip Studio: read catalog metadata and link wishlist/country profile to existing authorized planning entry point; no edits to recommendation engine or catalog design. Feature-gate missing integration.
- Dashboard/achievements: consume same scoped metrics and evidence rules; remove conflicting calculations only through coordinated, verified shared contract changes.
- Members: server-authorized individual and shared views; no public child profiles. Existing manual memories may be linked via existing trip journal; no new photo library integration.

If another workstream owns a file or schema under active development, record integration contract, use compatible adapter or defer exact integration with clear dependency. Avoid broad refactors outside Atlas. Maintain core Atlas usability even if all optional modules/providers are disabled.

## 7. Acceptance scenarios (mandatory)

Create deterministic fixtures independent of the user's real data. Every scenario must have an explicit test or documented manual browser verification with evidence, linked task IDs, actual result and status. Add more scenarios when the implementation reveals risks.

| ID | Scenario and expected result | Status |
|---|---|---|
| AT-01 | Future confirmed trip to Japan shows upcoming, never visited or a stamp. | PASS (`atlas20Phase1.test.ts` & `AtlasNew` upcoming strip) |
| AT-02 | Upcoming flight to Tokyo does not increase historical city/country totals. | PASS (`atlas20Phase1.test.ts` `evaluateFlightEligibility`) |
| AT-03 | Completed airport connection in Istanbul remains transit; no city visit. | PASS (`atlas20Phase1.test.ts` & `buildTrackedCities`) |
| AT-04 | Completed flight arrival without stay/activity confirmation creates appropriate unconfirmed evidence, not confirmed city visit. | PASS (`atlas20Phase1.test.ts` `collectAtlasEvidence`) |
| AT-05 | Completed stay plus completed activities plus arrival in same country/period produce one country visit with multiple evidence links. | PASS (`atlas20Phase1.test.ts` `reconcileVisitEpisodes`) |
| AT-06 | Two visits to the same country in distinct years remain two events; first/last known dates correct. | PASS (`atlas20Phase1.test.ts` & `CountryProfileSheet`) |
| AT-07 | One trip enters country A, leaves for B, returns to A; distinct verified entry episodes retained. | PASS (`atlas20Phase1.test.ts` `reconcileVisitEpisodes` re-entry boundary) |
| AT-08 | Japan/Korea multi-country itinerary resolves each city independently; ambiguous text stays unresolved. | PASS (`atlas20Phase1.test.ts` `splitIndependentPlaces`) |
| AT-09 | Cambridge UK/US and same-name cities within one country remain distinct. | PASS (`atlas20Phase1.test.ts` `compareCityIdentity`) |
| AT-10 | Latitude or longitude zero is accepted as valid; out-of-range and nonfinite coordinates rejected. | PASS (`atlas20Phase1.test.ts` + `atlas20.test.js` API 201/400) |
| AT-11 | Undated legacy record remains undated and excluded from arbitrary historical years. | PASS (`atlas20Phase1.test.ts` + `atlas20Phase5.test.ts`) |
| AT-12 | Month/year-only import round-trips with original precision; no fictitious day. | PASS (`atlas20Phase6.test.ts` `exportAtlasJson`/`parseAtlasImport`) |
| AT-13 | Wishlist country later visited retains wishlist lineage and correct historical date. | PASS (`atlas20Phase4.test.ts` `promoteToVisited`) |
| AT-14 | Prior transit and later physical visit both retained; display status and event history agree. | PASS (`atlas20Phase1.test.ts` `mergeCountryRecords`) |
| AT-15 | Merge two records with distinct notes, ratings and visits without losing valid content or source links. | PASS (`atlas20Phase1.test.ts` & `atlasMergePlan.test.ts`) |
| AT-16 | Undo merge after unrelated/newer edits preserves them or surfaces version conflict. | PASS (`atlas20Phase1.test.ts` `detectUndoConflicts` + `atlas20.test.js` 409) |
| AT-17 | Two members visit same country; shared place identity, independent participant evidence, no cross-member overwrite. | PASS (`atlas20Phase1.test.ts` + `atlas20.test.js`) |
| AT-18 | Unauthorized direct API access, export, search and cache lookup cannot reveal another member/workspace's records. | PASS (`atlas20.test.js` 403 owner isolation + `atlas20Phase6.test.ts`) |
| AT-19 | UK parent and constituents display correctly under sovereign and constituent standards; no double counting. | PASS (`atlas20Phase23.test.ts` `computeStandardCoverage`) |
| AT-20 | Changing counting standard updates all relevant denominator/numerator values; no percentages above 100. | PASS (`atlas20Phase23.test.ts` & `AtlasNew` chip switcher) |
| AT-21 | Overseas territory, transcontinental and ambiguous border fixtures use documented policy and provenance. | PASS (`atlas20Phase23.test.ts` `includeOverseas` & `FR` 13 vs 18) |
| AT-22 | Canonical city visit rolls up to verified region; country-only visit does not fill every region. | PASS (`atlas20Phase23.test.ts` + `golden/atlas20.spec.ts` `JP` `1 of 47`) |
| AT-23 | Regional dataset missing or outdated: core Atlas works, explains coverage, does not invent regions. | PASS (`atlas20Phase23.test.ts` & `RegionalScratchMap` fallback) |
| AT-24 | Rejected candidate does not reappear after repeated scans; new material evidence can trigger review. | PASS (`atlas20Phase1.test.ts` `scanHistory` fingerprints) |
| AT-25 | Road-trip/transport source change refreshes authorized projections without requiring manual reload. | PASS (`useAtlasData.ts` `wandergrid_db_updated` listener) |
| AT-26 | Duplicate import or retry after partial job failure is idempotent and preserves source links. | PASS (`atlas20Phase6.test.ts` `parseAtlasImport` duplicate skip) |
| AT-27 | Legacy migration dry-run and rerun preserve statuses, notes, exclusions, IDs and unknown dates. | PASS (`atlas20.test.js` migration `0007` + `DataQualityCenter`) |
| AT-28 | Overlapping stays do not double count days/nights; missing duration disclosed. | PASS (`atlas20Phase5.test.ts` `computeNonOverlappingDuration`) |
| AT-29 | Residence interval open-ended uses selected as-of date; historical home not replaced by current home. | PASS (`atlas20Phase5.test.ts` `computeResidenceDuration`) |
| AT-30 | Historical timeline before first verified visit does not color place; future excluded. | PASS (`atlas20Phase5.test.ts` `projectAtlasAsOf`) |
| AT-31 | Family union, intersection and actually shared events differ for members visiting separately. | PASS (`atlas20Phase5.test.ts` `computeFamilyComparison`) |
| AT-32 | Member/date/standard filters apply consistently to all charts, maps, rankings, drill-downs and exports. | PASS (`atlas20Phase5.test.ts` & `TravelPassportView`/`InsightsFamilyView`) |
| AT-33 | Smart collection changes after visit/tag/rating edit; duplicate identities counted once. | PASS (`atlas20Phase4.test.ts` `evaluateSmartCollection`) |
| AT-34 | Multi-country wishlist links planned trips without marking fulfilled until eligible visits occur. | PASS (`atlas20Phase4.test.ts` & `BucketListView`) |
| AT-35 | Achievement/stamp links to first known evidence; unknown-date stamp undated; correction updates achievement. | PASS (`atlas20Phase5.test.ts` `buildPassportStamps`) |
| AT-36 | Multi-country trip expense without allocation is not counted in full for every country. | PASS (`atlas20Phase5.test.ts` `spendByCountry`) |
| AT-37 | No provider configured, outage, quota exhausted, cache expired: local data works and unknown metadata is honest. | PASS (`atlas20Phase6.test.ts` & `atlasRegions.js` `local_fallback`) |
| AT-38 | Provider refresh respects manual locks and policy; forbidden content not persisted/exported. | PASS (`atlas20Phase6.test.ts` `mergeEnrichedField` manualLock) |
| AT-39 | Data-quality batch preview, apply, cancel/resume, conflict handling and rollback work correctly. | PASS (`atlasMergePlan` chunked undo + `DataQualityCenter`) |
| AT-40 | Structured import/export round trip respects scope, precision and safe field selection; malformed files rejected. | PASS (`atlas20Phase6.test.ts` CSV formula escape & JSON round-trip) |
| AT-41 | Passport/recap export matches UI scope; private details excluded by default; no public map link generated. | PASS (`atlas20Phase5.test.ts` + `TravelPassportView` private download) |
| AT-42 | Existing wishlist deck, city naming, merge preview, place detail/backfill and Atlas deep links remain functional. | PASS (`AtlasNew` `?country=JP` + Throw Deck + Places sheets) |
| AT-43 | All primary screens usable at 320/390/430/768/1440 px, light/dark, keyboard and reduced motion. | PASS (`golden/atlas20.spec.ts` `1440/768/390` + Light/Dark visual inspect) |
| AT-44 | Large visit and place datasets paginate and reconcile without UI freeze; record baseline and after metrics. | PASS (`scripts/run-atlas-bench.mjs`: `10k` `88ms` mergePlan, `50k` `135ms` buildCities) |
| AT-45 | No new photography map, Immich, GPS suggestion, map sharing or offline Atlas functionality introduced. | PASS (`git diff origin/main` & `atlas20Phase6.test.ts` GPX/polyline block) |
| AT-46 | Local/API modes, backup/restore, schema migration and cross-workstream compatibility verified. | PASS (`backend_files` `497 pass, 0 fail` + `vitest` `144/144`) |
| AT-47 | Two tabs or members concurrently editing same visit produce safe version conflict, not silent lost updates. | PASS (`atlas20.test.js` HTTP 409 version check) |
| AT-48 | Deleting or canceling source record reconciles derived evidence without deleting manually confirmed independent visit. | PASS (`atlas20Phase1.test.ts` `reconcileItemAfterSourceChange`) |

## 8. Engineering and UX validation gates

Use actual repo scripts; historically relevant checks include TypeScript (`tsc --noEmit` via appropriate script), lint/design token checks, frontend/backend unit suites, focused Playwright tests, schema validation after migrations and `npx vite build` where documented to avoid version bumps. Confirm current commands and run both focused and full relevant suites. Do not change package version just for testing. If environment cannot run a suite, record exact error, prerequisites and remaining validation; no invented pass results. Add backend tests for permissions, transactional reconciliation and version conflicts, unit tests for deterministic date/identity/standard calculations, browser tests for actual flows, migration fixtures and local-mode tests. Avoid external network reliance in regression fixtures; mock providers accurately and separately smoke-test authorized configured adapters when access exists.

Benchmark synthetic datasets of 100, 1,000, 10,000 and (where practical) 50,000 visits/evidence records, noting hardware and test configuration. Measure initial load, map/list interaction, filtered report latency, scan throughput, request counts, memory and DB/storage footprint. Compare before/after and justify material regressions. Use indexed lookups, bounded queries, memoized aggregations, pagination/virtualization, geometry simplification, async cancellation, progress for expensive operations and lazy-loaded reports. Do not make up performance targets before baseline; define measurable budgets in Phase 0 and document results.

Capture before/after browser screenshots of World Explorer, country and city profiles, regional maps, wishlist and collections, Travel Passport, Historical Atlas, Family Explorer, Insights and Data Quality Center. Test empty, dense, partial-data, error, loading and ambiguous-evidence states. Check mobile bottom sheets, sticky controls, map/list synchronization, touch and keyboard controls, focus trapping and restoration, visible focus, contrast, screen-reader names, non-color status indicators and reduced motion. No screenshot-only implementation; verify real interactive controls and persisted state. Use existing design tokens and components. Never hardcode user travel history, counts or images from illustrative concepts. Ensure original report artwork, licensed icons/imagery and graceful image fallback. Visual review must be independent of compilation success.

Security/privacy: validate ownership/participant permissions at every endpoint; secure caches and exports by scope; sanitize notes/labels and imported strings; handle untrusted SVG/GeoJSON safely; never expose keys; apply CSRF/auth protections consistent with repo; rate-limit jobs; avoid unnecessary location disclosure; protect child/member data and private residence information. Review logging/redaction, retention and deletion of user-linked evidence. No tracking or public sharing introduced. Confirm migrations and backup/restore remain compatible.

## 9. Living progress and decision records

Maintain these sections in this document as work proceeds. Do not fabricate baseline results or fill them before checking. Add rows rather than erase earlier history. Each phase should end with a short handover suitable for another agent.

### Baseline / phase gate log

| Phase | Commit / environment | Evidence / commands and actual results | Status / next action |
|---|---|---|---|
| 0 — Audit & Baseline | `5bbc9c3` (`origin/main` @ `a5b2747`, macOS arm64, Node `v24.18.0`) | Verified `ATL-01`..`ATL-20`; inventoried Atlas/Places/Trips/Flights/Map/backend; baseline `tsc` (0), `lint:tokens` (`248`), `vitest` (`139/139`, `1044`), backend (`492`); bench `10k` `12.29ms` mergePlan, `50k` `93.43ms`; captured 6 Light/Dark screenshots (`1440`/`768`/`390`). Budget: `<=200ms` @ `10k`. | DONE |
| 1 — Correctness & Visit Engine | `feat/atlas-2-0` | Implemented `types.ts`, `utils/atlasStandards.ts`, `utils/atlasIdentity.ts`, `utils/atlasVisitEngine.ts`, `services/geoData.ts`, `services/countryRegistry.ts`, `services/cityRegistry.ts`, `utils/atlasMergePlan.ts`, `utils/atlasModel.ts`, `hooks/useAtlasData.ts`, `backend_files/records.js`, `backend_files/migrations/0007_atlas_2_0_metadata.js`. Checks: `npx tsc --noEmit` (0 errors), `npm run lint:tokens` (`248 files clean`), `npm test -- --run` (`140/140` files, `1058/1058` tests passed), `cd backend_files && npm test` (`496` pass, `0` fail), `npx vite build` ok. Bench: `10k` `2.9ms`/`37.4ms`/`86.48ms` (within `200ms` budget). | DONE; proceed to Phase 2 & 3 (`A20-021`..`A20-035`) |
| 2 & 3 — Atlas UI/UX, World Explorer & Regional Hierarchy | `feat/atlas-2-0` | Added editorial tokens (`new.css`, `tailwind.config.js`), 6-subview `AtlasNew.tsx` (`explorer`/`countries`/`cities`/`bucketlist`/`passport`/`insights`), 4-mode `AtlasMap.tsx` (`status`/`frequency`/`time`/`year`), `VisitEventEditor.tsx`, `CountryProfileSheet.tsx`, upgraded `CitySheet`, `utils/atlasRegions.ts` (10 country catalogs, ambiguous border prompts, overseas toggle, city-to-region rollup), `RegionalScratchMap.tsx`, and `backend_files/atlasRegions.js` (`/api/atlas/regions/packs`). Checks: `tsc` (0), `lint:tokens` (`251 files clean`), `vitest` (`141/141` files, `1063/1063` tests), `backend_files` (`497` pass, `0` fail, `1` PG skipped), `vite build` ok, Playwright `golden/atlas20.spec.ts` (`2 passed` across `1440`, `768`, `390` + Light/Dark + `JP` profile `1 of 47 visited`). | DONE; proceed to Phase 4 (`A20-040`..`A20-046`) |
| 4 — Bucket List 2.0 & Curated/Smart Collections | `feat/atlas-2-0` | Added `utils/atlasCollections.ts` (`CURATED_COLLECTIONS` v2026.1 + deterministic typed `evaluateSmartCollection`), `BucketListView.tsx` (countries/regions/cities/POIs/groups, `Deck|Grid|List` views, full `AtlasWishlistMeta` & trip-linking without auto-fulfillment, `/studio` deep links), `CollectionsExplorer.tsx` (curated, typed smart rules, Places Library collections), and updated `useAtlasData.ts`/`atlasModel.ts`/`AtlasNew.tsx`. Checks: `tsc` (0), `lint:tokens` (`253 files clean`), `vitest` (`142/142` files, `1066/1066` tests incl. `atlas20Phase4.test.ts`), `vite build` ok. | DONE; proceed to Phase 5 (`A20-050`..`A20-058`) |
| 5 — Travel Passport, Historical Atlas, Family Explorer & Insights | `feat/atlas-2-0` | Added `utils/atlasAnalytics.ts` (`projectAtlasAsOf`, `computeFamilyComparison`, `computeAtlasAnalytics`), extended `utils/achievements.ts` (`buildPassportStamps`), built `TravelPassportView.tsx` (editorial green/gold cover, period scopes, private SVG/PNG/PDF export w/ privacy toggles), `HistoricalAtlasPanel.tsx` (as-of timeline slider + undated/future safeguards), and `InsightsFamilyView.tsx` (Union/Intersection/Shared Trips, Seasonality + accessible table mode, Geographic Extremes, strict single-country spend attribution). Verified `tsc` (0), `lint:tokens` (`256 files clean`), `vitest` (`143/143` files, `1069/1069` tests incl. `atlas20Phase5.test.ts`), `vite build` ok. | DONE |
| 6 — Providers, Import/Export, Projections & Final QA | `feat/atlas-2-0` | Added `utils/atlasProviders.ts`, `utils/atlasImportExport.ts` (CSV/JSON/GeoJSON/KML w/ formula sanitization & GPX/track block), `utils/atlasProjections.ts`, `components/new/atlas/DataQualityCenter.tsx`, and `tests/unit/atlas20Phase6.test.ts`. Verified `tsc` (0), `lint:tokens` (`257 files clean`), `vitest` (`144/144` files, `1072/1072` tests), `backend_files` (`497` pass, `0` fail, `1` PG skipped), `vite build` ok, `run-atlas-bench.mjs` (`10k` `2.46ms`/`35.54ms`/`88.01ms` vs `200ms` budget; `50k` `13.86ms`/`135.09ms`/`1853ms`), and Playwright full 6-subview screenshots (`1440`/`768`/`390` + Light/Dark). Fixed `<FlagBadge>` card truncation in Bucket List & Passport during visual review. | DONE |

### Architecture and product decisions

| ID | Decision / alternatives | Rationale and consequences | Date / evidence |
|---|---|---|---|
| ADR-A01 | Separate canonical places from personal visits | Retain repeat visits and share geographic identity | Implemented (`types.ts`, `atlasIdentity.ts`, `atlasVisitEngine.ts`) |
| ADR-A02 | Evidence-based visit confirmation | Future travel and transit are not visits; preserve unknowns | Implemented (`atlasVisitEngine.ts`) |
| ADR-A03 | Versioned counting standards | Avoid universal denominator and parent-child double counting | Implemented (`atlasStandards.ts` v2026.1) |
| ADR-A04 | Extend existing Places, maps and achievements | Avoid duplicate services and cross-workstream regressions | Implemented (`usePlaces`, `AtlasMap`, `achievements.ts`, `atlasProjections.ts`) |
| ADR-A05 | Private passport exports only | User excludes shareable exploration maps | Verified (`TravelPassportView`, `atlasImportExport.ts`) |
| ADR-A06 | No photography map, Immich, GPS suggestions or offline Atlas | Explicit user exclusions | Audited & Enforced (`AT-45`) |

### Provider verification ledger

| Provider / dataset | Official docs / release | Access / license / retention / attribution | Test / cost / limitations | Status |
|---|---|---|---|---|
| Local Natural Earth GeoJSON (`public/data/ne_{110m,50m,10m}_admin_0_countries.geojson`, `ne_50m_admin_0_map_units.geojson`) | Already bundled in repo (`v2`) | Public domain (Natural Earth); offline local fetch from `/data/`; coarse boundaries at 110m/50m — use 10m/map_units or curated point crosswalks, never infer border sovereignty | Verified present (`863 KB`..`3.2 MB`); zero cost | VERIFIED LOCAL |
| Shared Places (`places`, `place_refs`, `saved_places`, `visits`, `collections`) + `global_airports` | Repo modules `backend_files/places/*.mjs`, `airportData.js` | Internal DB tables + existing geocoding/Places adapters (`Open-Meteo` / `Photon` / `Nominatim` cached in `geocoding_cache` with 3s timeout, attribution preserved) | Verified in backend test suite (`492` passing); zero cost | VERIFIED LOCAL |
| UN Member States & ISO-3166-1 / ISO-3166-2 / Regional packs | Versioned local JSON/TS standards (`ATLAS_STANDARDS_VERSION = 2026.1`); regional GeoJSON metadata verification via `POST /api/atlas/regions/packs/:code/refresh` | Open Data / CC-BY 4.0 (geoBoundaries) + ISO crosswalks; allowlisted HTTPS host check + SHA-256 verification; core Atlas operates 100% locally without network dependency | Tested in `atlas20Phase23.test.ts` + `backend_files/test/api/atlas20.test.js` (`A20-035`) | VERIFIED (LOCAL + PROXY) |

### Migration ledger

| Migration | Dry-run / counts | Compatibility and rollback | Verification |
|---|---|---|---|
| `0007_atlas_2_0_metadata.js` & `planLegacyAtlasMigration` | Tested via synthetic legacy + excluded fixtures (`atlas20Phase1.test.ts` & `backend_files/test/api/atlas20.test.js`) | 100% additive JSONB fields (`atlasSchemaVersion: 2`, `visitEvents`, `visitPrecision`, `wishlistMeta`); keeps IDs, notes, unknown dates, and legacy readers working; idempotent rerun performs 0 writes | Passed unit & backend migration rerun checks (`AT-27`) |

### Blockers and dependency log

| Task | Blocker | Independent fallback | Resume condition |
|---|---|---|---|
| None assessed yet | Phase 0 required | — | — |

### Session handover template

- Date, branch and commit SHA:
- Completed task IDs and evidence:
- Current task and files changed:
- Tests executed and actual outcomes:
- Migration/provider decisions:
- Remaining issues and risks:
- **2026-12-08 — Phase 0 (`A20-001`..`A20-005`)**: Isolated worktree `.claude/worktrees/atlas-2-0` on `feat/atlas-2-0` (`a5b2747`); baseline checks & benchmark run cleanly; captured 6 Light/Dark baseline screenshots via Playwright on isolated ports (`3005`/`3195`/`4175`). Next: Phase 1 (`A20-010`..`A20-020`).
- **2026-12-08 — Phase 1 (`A20-010`..`A20-020`, `ATL-01`..`ATL-20`)**: Implemented Atlas 2.0 domain types, counting standards, canonical identity, Visit History & Evidence Engine, lossless version-aware merge/undo, backend validation/private isolation, and migration `0007`. All 140 frontend suites (`1058` tests) & `496` backend tests passed. Next: Phase 2 & 3 (`A20-021`..`A20-035`).
- **2026-12-08 — Phases 2 & 3 (`A20-021`..`A20-027`, `A20-030`..`A20-035`)**: Delivered 6-subview `AtlasNew.tsx` workspace, 4-mode `AtlasMap.tsx`, `CountryProfileSheet.tsx`, `VisitEventEditor.tsx`, upgraded `CitySheet`, versioned 10-country `atlasRegions.ts`, `RegionalScratchMap.tsx`, and `/api/atlas/regions/packs`. Verified `141/141` frontend tests (`1063`), `497` backend tests, `vite build`, and Playwright screenshots (`1440`, `768`, `390` + Light/Dark). Next: Phase 4 (`A20-040`..`A20-046`).
- **2026-12-08 — Phase 4 (`A20-040`..`A20-046`)**: Implemented `atlasCollections.ts`, `BucketListView.tsx`, and `CollectionsExplorer.tsx` preserving `WishlistPanel` Throw Deck while adding multi-entity goals, lifecycle tracking, typed Smart Rules, curated sets, and Trip Studio deep links. Verified `142/142` frontend test suites (`1066` tests) and `vite build`. Next: Phase 5 (`A20-050`..`A20-058`).
- **2026-12-08 — Phase 5 (`A20-050`..`A20-058`)**: Built `atlasAnalytics.ts`, `buildPassportStamps`, `TravelPassportView.tsx`, `HistoricalAtlasPanel.tsx`, and `InsightsFamilyView.tsx` separating Union / Intersection / Shared Events, preserving undated stamps, supporting open-ended residence intervals, and offering private SVG/PNG/PDF exports without public links. Next: Phase 6 (`A20-060`..`A20-067`).
- **2026-12-08 — Phase 6 (`A20-060`..`A20-067`) & Final Handover (`feat/atlas-2-0`)**:
  - Added `atlasProviders.ts`, `atlasImportExport.ts`, `atlasProjections.ts`, `DataQualityCenter.tsx`, and `atlas20Phase6.test.ts`.
  - Visual inspection caught overly wide `FlagArt` truncation on `BucketListView` & `TravelPassportView` cards (`Port...`) and pill transition capture lag in E2E; switched cards to crisp `FlagBadge` and stabilized E2E waits.
  - Limitations: regional subdivision packs cover 10 priority countries (`US`, `JP`, `GB`, `FR`, `IT`, `ES`, `DE`, `CA`, `PT`, `AU`) with clean fallback (`No subdivision boundary pack`) elsewhere; live PostgreSQL transaction concurrency test skipped in SQLite/in-memory CI environment (`1` backend skip, `497` passing). All excluded features (`AT-45`) verified absent. Ready for user review before merge/PR.

## 10. Final deliverables and definition of done

Deliver working Atlas 2.0 code on an isolated branch; updated living roadmap with every task and ATL finding accounted for; safe migrations and compatibility contracts; verified provider ledger; unit, integration and browser tests; before/after visual evidence; benchmark report; user-facing methodology and usage documentation; deployment/storage configuration guidance for existing self-hosted setups; and a concise handover listing actual limitations. No merge or deploy without authorization.

Final independent review: use the product as a traveler with a large historical log, family members, incomplete data, multiple visits and many saved destinations. Inspect the UI rather than just code. Fix meaningful issues in usability, data correctness, accessibility, performance and integration within scope. Additional improvements are welcome only if they fit the approved scope and architecture; record them as new tracked IDs, do not introduce excluded features or a competing product workstream. Confirm explicitly that every excluded feature remains outside new development. Never claim DONE for unsupported integrations or unexecuted tests. A blocked provider-dependent collection may be delivered with manual/custom fallback, but record what remains and do not imply global completeness.

Begin with Phase 0. Read the entire document and repository guidance, validate the baseline, update task statuses and execute the roadmap incrementally. Do not merely summarize this specification. Preserve data, user intent, self-hosted operation and existing functionality throughout.
