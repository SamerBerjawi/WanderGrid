# WanderGrid — Master Development Roadmap

> **Status:** In execution. WG-00 DONE (2026-12-07); WG-02 DONE (2026-12-07). WG-03 IN_REVIEW (merged as #169–#171); WG-04 IN_REVIEW (merged as #172–#175 on 2026-12-08); both await sign-off. WG-13, 16, 17, 19, 22, 23, 25, 26, 27 and 28 SKIPPED by the user (2026-12-08). WG-05 IN_REVIEW (built 2026-12-08 on branches `feat/wg-05a-capture` → `feat/wg-05b-capture-ui` → `feat/wg-05c-share-target`, not merged; awaits review and sign-off)  
> **Prepared:** 2026-12-07  
> **Suggested repository path:** `docs/WANDERGRID_MASTER_ROADMAP.md`  
> **Baseline reviewed:** [`abe3cfe66dfe8c689deb173ff0080478504584eb`](https://github.com/SamerBerjawi/WanderGrid/tree/abe3cfe66dfe8c689deb173ff0080478504584eb)  
> **Scope:** 31 selected competitor-inspired features, organized into 29 development packages (including WG-00), across Phase 0 and eight delivery phases.  
> **Authority:** This document is the master roadmap, execution checklist, decision register and progress tracker for this program. It supplements, rather than replaces, existing project design contracts and domain rules.

## 1. Purpose and product direction

Evolve WanderGrid from a private trip planner, flight log, Atlas and leave manager into a complete, self-hosted travel platform spanning discovery, planning, preparation, active travel, memories and reflection. Preserve the existing strengths: flight management, multimodal routing, travel history, leave optimization, the customizable dashboard and Trip Studio's deterministic travel planning.

The program draws inspiration from [AdventureLog](https://adventurelog.app/), [TREK](https://github.com/liketrek/TREK), [TRIP](https://github.com/itskovacs/trip) and [Pocket Travel](https://github.com/abjelosevic88/pocket-homelab-travel). These are functional references, not source-code dependencies. The desired combination is TREK's breadth and offline capability, TRIP's simplicity and map-first interaction, AdventureLog's reusable places and personal memories, and Pocket Travel's interoperability.

### Product principles

- Self-hosted, privacy-first and suitable for a NAS and ordinary mobile devices.
- Essential features work without AI, paid API subscriptions or optional third-party services. Network-dependent discovery and routing should degrade honestly when offline; never promise universal offline upstream access.
- Prefer free/open data and independently replaceable providers. Commercial enrichment is optional and requires verified access, terms and explicit configuration.
- Reuse the existing React/TypeScript, Node/Express, PostgreSQL, MapLibre/deck.gl and PWA architecture unless an approved decision justifies changing it.
- Preserve existing records, user edits, permissions, backup/restore and working workflows. Avoid duplicate modules and competing sources of truth.
- One coherent trip lifecycle: discover → save → plan → prepare → experience → remember → reflect.
- Never conflate an estimated cost with an expense, a candidate with a reservation, or a planned stop with an actual visit.
- Maintain a clear, accessible interface; add optional modules without cluttering the core experience.

## 2. Execution protocol — mandatory for Claude and other coding agents

This section is operational, not merely advisory. The user owns all scope and architectural decisions. Read this entire file at the start of every execution session. Read the actual repository and applicable instructions before proposing or making changes.

### 2.1 Sources of truth and repository preflight

1. Verify the repository, current branch, HEAD, working tree, open work, and any relevant unfinished audits/Trip Studio changes. Never assume the baseline snapshot is still current. Do not discard or overwrite user changes or another agent's work.
2. Read `AGENTS.md`, `CLAUDE.md`, `UI_UX_DESIGN_REFERENCE.md`, `docs/DOMAIN_RULES.md`, `docs/DECISIONS.md`, `docs/TRIP_STUDIO.md`, `docs/TRIP_INTERCHANGE.md`, `docs/OPERATIONS.md`, `docs/AI_RULES.md` and applicable package instructions; inspect actual implementation/tests. If a file moved, locate its replacement. Check repository-defined commands instead of assuming they are unchanged.
3. Compare the selected package's stated baseline with the actual current implementation. If functionality already exists, do not rebuild it: identify what is complete, what remains, and what tests establish that conclusion. If a feature is fully complete, propose verification-only closure with evidence and obtain approval before marking it done.
4. Identify conflicts with existing contracts, branch work or security rules; propose a resolution and obtain approval for substantive changes. Never override higher-priority repository policies or user instructions. The roadmap is not a license to rewrite unrelated code.
5. The master tracker in §5 is the single source of truth for package status. Update it in this file, not in an independent competing tracker. Existing project decision/design documents must still be updated where required by repository conventions. The roadmap is a living record, not a substitute for them.

### 2.2 Package status lifecycle

Use exactly these package states in the master tracker:

| State | Meaning |
|---|---|
| `BACKLOG` | Not authorized or started. |
| `READY` | Dependencies verified and investigation/plan presented; awaiting explicit approval. |
| `APPROVED` | User approved this exact package plan or a specifically named batch. |
| `IN_PROGRESS` | Approved work is actively being implemented or verified. |
| `IN_REVIEW` | Implementation is complete enough for review; acceptance evidence is recorded, but final review/sign-off is outstanding. |
| `DONE` | All applicable acceptance criteria passed, dependencies satisfied, documentation updated and user sign-off received. |
| `BLOCKED` | Cannot proceed safely; blocker, next action and decision owner recorded. |
| `DEFERRED` | User explicitly postponed the package or approved a scope split. |
| `SKIPPED` | User decided not to build the package. Its plan text stays for reference; packages that depended on it are re-scoped when they are planned. |

Allowed normal transition: `BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW → DONE`. A blocked package may resume its appropriate previous state after resolution; record why. Never claim DONE from a plan, screenshot, generated code, passing lint alone, or a PR merely being opened. A user-approved verification-only package can follow the same lifecycle without application code changes. Reopen DONE only when a regression or incomplete criterion is documented.

### 2.3 Required workflow for each package

**Investigate and plan first.** Choose the earliest dependency-ready unfinished package (unless the user chooses another ready package). Read its detailed specification in §7. Present:

- Current implementation findings with file paths/symbols and status of existing features.
- Proposed implementation and alternatives, especially meaningful tradeoffs and changes to existing design decisions.
- Data model, migration, ownership/privacy, permissions, external provider policies and offline behavior as relevant.
- UI flows for desktop/mobile, accessibility, empty/loading/error states and reuse of existing design primitives.
- Dependencies, anticipated files/components, risks, test plan and explicit acceptance criteria.
- Anything already complete, unnecessary, blocked or outside scope; questions requiring a user decision.

Mark `READY` and add a dated plan entry to §10 if documentation editing is authorized. **Stop for explicit user approval before application code, schema, dependencies, configuration, CI, or deployment changes.** Merely approving this roadmap is not approval to implement all packages. Read-only inspection and roadmap tracking are permitted by the execution prompt; confirm any additional action not covered by the user's authorization.

**Implement only approved scope.** Record approval and mark `APPROVED`, then `IN_PROGRESS` before beginning work. Update package checklist items as each is actually completed. Use additive/backward-compatible migrations, existing conventions, and small reviewable changes. Do not start a later package without a separate approval or an explicitly approved named batch. If a new material decision or scope expansion is needed, stop, record it, and obtain approval; do not silently make the decision. Avoid opportunistic unrelated refactoring.

**Verify and hand off.** Run the relevant tests and repository-required checks. Record actual commands, outcomes, test coverage, unresolved limitations, migration/rollback notes, and references to changes/PRs. Check every acceptance criterion; mark `IN_REVIEW` and present a concise review summary and any blockers. On explicit user sign-off, mark `DONE`, record the date and evidence, update the tracker, and identify the next eligible package. Do not automatically start implementing it.

**Maintain continuity.** On restart, read §5, §9 and §10 before selecting work. Resume an `IN_PROGRESS` package rather than opening duplicate work; if approval evidence is absent or ambiguous, ask before writing code. Keep the master file on the same branch as its corresponding work when appropriate; do not claim changes are merged/deployed unless verified. After merges, reconcile progress in the authoritative roadmap on the agreed integration branch, avoiding overwrites of concurrent edits.

### 2.4 Execution and quality guardrails

- Do not use blanket approval, autonomous all-roadmap implementation, unrequested pushes/merges, production deployment, or destructive migrations. Follow user and repo branch/PR rules. Separate implementation completion from merge and deployment status.
- Each package should be a bounded change set; use smaller substeps if needed, recording them under that package. Do not create dozens of speculative branches or issues.
- Keep existing tests passing. For critical behavior add focused unit/integration tests and end-to-end coverage where appropriate. Baseline commands documented at the reviewed snapshot include `npx tsc --noEmit`, `npm run lint:tokens`, `npm test`, `cd backend_files && npm test`, and `npx vite build`; verify current equivalents. Use exact commands/results in the log; report environmental blockers rather than claiming success.
- For migrations test fresh install, upgrade with existing data, backup/restore and rollback or documented safe recovery. No destructive changes to production data. Protect user edits and stable IDs.
- Reuse project UI components, tokens, navigation, command palette, light/dark themes and responsive patterns. Test keyboard use, focus, touch, reduced motion and error recovery. Use real UI verification where available; state when not performed.
- External services need timeouts, rate limits, quotas, retry/backoff, capability checks, attribution, storage policies and safe failure. Never invent credentials or API access; test with fixtures if live credentials are unavailable and label that limitation.
- Keep secrets out of logs, exports, frontend bundles and the roadmap. Use server-side adapters, least privilege and per-member authorization; prevent SSRF in link resolution and integration URLs, account for private self-hosted endpoints through explicit admin-configured allowlists, and sanitize imported data.
- Preserve deterministic core logic shared between browser/local mode and backend where that is an existing design contract. AI suggestions are opt-in, structured, reviewable and never privileged direct database writes.
- Documentation, accessibility, performance and privacy are part of each package's definition of done, not cleanup postponed to the end.

## 3. Verified baseline and limitations

The December 7 review was static repository inspection, not a running-app audit. It did not execute tests, inspect the user's deployed NAS or all active branches, benchmark workloads, or independently test competitor workflows. The following is historical evidence; recheck it in WG-00 and before each package.

| Area | Reviewed implementation | Implication |
|---|---|---|
| Place search | `services/placeSearch.ts`, `backend_files/geocodingChain.js`: local index, parallel providers, proximity bias, scoring, normalized results; Open-Meteo, Photon, Nominatim | Extend the existing search; don't create another geocoder |
| Atlas | `utils/atlasModel.ts`, `utils/atlasSources.ts`, `utils/atlasMergePlan.ts`, `components/new/atlas/`: country/city status, wishlist, deduplication, trip/flight-derived history | Preserve existing history and merge rules; add POI identities and confirmed visits |
| Trip Studio | `docs/TRIP_STUDIO.md`, `backend_files/tripStudio/`, `components/new/studio/`: destination packs, field provenance, deterministic planning, locks, alternatives, commit/reopen on documented branch | Preserve WanderEngine and the ordinary trip target; integrate discovery/replanning with it |
| Trips | `views/new/TripNew.tsx`, `components/new/trip/TripCanvas.tsx`, `TripMapPanel.tsx`, `RoutePlanner.tsx`, `TripPanels.tsx` | Existing itinerary, map, draggable Canvas, routing, bookings, gear and notes are reusable |
| Booking import | `utils/bookingParser.ts`, `utils/bookingImport.ts`, `components/new/trips/BookingImportSheet.tsx`, `services/pdfText.ts` | Email, MIME, structured Schema.org, text and PDF input already exist; KItinerary is an enhancement candidate |
| Offline packs | `services/offlinePack.ts`, `utils/offlinePack.ts`, `hooks/useOfflinePacks.ts`, `vite.config.ts` | Trip snapshots in localStorage, map prefetch through service worker and refresh/staleness support; not full offline editing |
| State and writes | `hooks/useWanderSync.ts`, `backend_files/recordRoutes.js`, existing ownership and versioned writes | Reactive cache and atomic batch writes exist; not a persistent mutation queue. Batch coverage may need extension |
| Outdoor activities | `services/activityImport.ts`, `utils/activityMatch.ts`, `utils/activityMerge.ts`, `utils/activityStreams.ts`, `docs/DECISIONS.md` D-09–D-12 | Existing Hike/Bike/Run, GPX/FIT/TCX, Apple Health/Strava import, cross-source dedup, H3 cells and streams |
| Achievements | `utils/achievements.ts`, `hooks/useAchievements.ts`, `components/new/atlas/AchievementsSheet.tsx` | Deterministic stamps and levels already exist; extend them |
| Interchange | `docs/TRIP_INTERCHANGE.md`, `utils/tripInterchange.ts`, `utils/tripInterchangeSchema.ts`, `components/new/trips/TripImportSheet.tsx` | JSON interchange, preview, merge/conflicts, batch commit and undo; reuse for proposals and archives |
| API | Existing REST, JWT, ownership, private calendar feed token | Not equivalent to generic scoped API credentials or OpenAPI |
| Help/settings | Workspace/Integrations settings, `ItineraryAiGuide.tsx`, `IosInstallHelp.tsx`, project docs | Consolidate rather than duplicate |

**Repository references:** [README](https://github.com/SamerBerjawi/WanderGrid/blob/abe3cfe66dfe8c689deb173ff0080478504584eb/README.md), [Domain rules](https://github.com/SamerBerjawi/WanderGrid/blob/abe3cfe66dfe8c689deb173ff0080478504584eb/docs/DOMAIN_RULES.md), [Trip Studio](https://github.com/SamerBerjawi/WanderGrid/blob/abe3cfe66dfe8c689deb173ff0080478504584eb/docs/TRIP_STUDIO.md), [Interchange](https://github.com/SamerBerjawi/WanderGrid/blob/abe3cfe66dfe8c689deb173ff0080478504584eb/docs/TRIP_INTERCHANGE.md), [Decisions](https://github.com/SamerBerjawi/WanderGrid/blob/abe3cfe66dfe8c689deb173ff0080478504584eb/docs/DECISIONS.md).

### WG-00 re-verified baseline (2026-12-07)

Read-only check by Claude (Opus 5.5) on GitHub `main` at `06df290` (PR #164), 6 commits ahead of the drafting snapshot `8822e99`. Tests were run on a clean clone of that commit; the user's NAS deployment was not inspected.

| Area | Finding | Evidence |
|---|---|---|
| GitHub `main` | `06df290`. Since `abe3cfe`: local commits `0ba2a28` (Live Travel Mode), `9296c01` (shared travel dates), `8822e99` (this roadmap), then PRs #159–#164. No open PRs. CI on `main` green (test, backend-postgres, build-and-push) | `git log`, GitHub API |
| User's local checkout | Branch `feat/map-2-0` = `8822e99` plus ~2.6k lines of **uncommitted** Map 2.0 work (20 modified files, 9 new) and a second living plan `docs/MAP_2_0_ROADMAP.md` (Gemini; its Phase 0–1 DONE, Phase 2 IN PROGRESS). Local `main` is 6 commits behind GitHub. Two old stashes. Left untouched | `git status`, `git stash list` |
| Trip Studio | Phases 1–3 done, phase 4 built (D-14; Tripadvisor key still a placeholder, Viator left out), open sources/Read more/Editor's picks (D-15), draft duplicate; packs `jp` and `lb`; phase 5 (optional AI) not started; optional image cache deferred. Open product question in the Studio thread: which region pack next (Basque Country recommended) | `docs/TRIP_STUDIO.md` §6, D-13–D-15 |
| Existing audits | Principal-architect audit F-01–F-18 done (`docs/AUDIT_STATUS.md`); deliberate leaves only. `docs/SMOKE_TEST.md` (Docker/live upstream) still not run | `docs/AUDIT_STATUS.md` |
| Regression baseline | `npx tsc --noEmit` 0 errors (after `tests/e2e` deps installed); `npm run lint:tokens` 214 files clean; `npm test` 839/839; `cd backend_files && npm test` 388 pass, 1 skipped, 0 fail (pg-mem); `npx vite build` ok; Playwright e2e 70/70 (desktop + mobile, pg-mem). Run on Node 22 (CI uses 20); root `xlsx` installed as 0.18.5 because the sheetjs CDN is blocked in the agent sandbox. Not run: real PostgreSQL locally (CI covers it), Docker, NAS, live upstreams, NAS/phone performance | commands above |

**Interfaces inventory (summary).** Records are `(id TEXT, data JSONB)` collections behind generic versioned REST (`version`, 409 on stale) and `/api/batch`; access rules in `OWNERSHIP`/`requireRole`; additive schema via `initDb()` + numbered migrations (0001–0006). Identities today: trip `id`, `LocationEntry.id` (route stops, per trip), `Activity.id`, `Transport.id`, `Accommodation.id`, `VisitedItem.id` (country/city, `ownerId`), `SportActivity.id` (`strava-<id>`, `apple-…`), Studio `catalog_entities` ids (pack-scoped, stable across pack versions) and `catalog_links` (provider ids per pack place), `studio_drafts.id`, interchange `external_id` + per-record fingerprints. There is **no** cross-trip place identity: a stop or activity carries a name + `GeoCoordinates` snapshot only; Atlas cities and Studio places are separate registries. Visits exist only as Atlas country/city rows (no POI visit). Activities are owner-only (D-09). There is **no attachment or file storage** of any kind (booking imports and activity files are parsed and discarded). Offline packs are localStorage trip snapshots plus service-worker map prefetch. `useWanderSync` is a 5 s read cache, not a write queue. Undo exists per flow (import, booking import, Atlas merge, deletes), not as a shared contract. Duplicated status logic was consolidated by the audit (`utils/tripsModel.ts`).

### Trip Studio sequencing and overlap

The reviewed design contract described Studio Phase 1 (catalog/drafts) and Phase 2 (deterministic planner) as done, Phase 3 commit/reopen implemented on the documented branch with other Phase 3 items outstanding, Phase 4 commercial enrichment not started, and Phase 5 optional AI not started. Verify actual branch/deployment status. The README may lag the implementation.

Roadmap phase numbering is independent of Trip Studio's internal numbering. In WG-00, agree how to finish the existing audits and stabilize the Studio baseline, including remaining Phase 3 work. Do not require completion of commercial enrichment or optional AI as a prerequisite to this roadmap: WG-06 overlaps provider-policy work, WG-10/WG-17 establish proposal infrastructure, and WG-27 overlaps optional AI. Reconcile these in `docs/TRIP_STUDIO.md`; do not implement two versions of them. Preserve the existing pack-first, no-AI design and don't make catalog-wide PostGIS migration a prerequisite without evidence.

## 4. Selected feature inventory (31)

Baseline status describes implementation coverage, NOT package progress. `Existing` = substantial core already exists, enhancement remains. `Partial` = related implementation exists, target incomplete. `New` = no dedicated implementation identified. `Evaluate` = architectural decision required. Reclassify in WG-00 when evidence warrants it, retaining all original selected IDs.

| ID | Feature | Baseline | Package | Target / gap |
|---|---|---|---|---|
| P01 | Universal Places Library | Partial | WG-03 | Persistent canonical POIs, provider identities, dedup and cross-trip references |
| P02 | Smart collections | Partial | WG-04 | Named manual collections and dynamic rules beyond Atlas wishlist/Studio draft |
| P03 | Visit history | Partial | WG-04 | Confirmed member-specific POI visits, repeats, ratings and provenance |
| P04 | Universal place capture | Partial | WG-05 | Map links, coordinates, Plus Codes, CSV/KML/KMZ and batch imports |
| P05 | Multi-provider places engine | Partial | WG-06 | Extend existing geocoding/catalog with POI providers, enrichment and fallbacks |
| P06 | Nearby and route corridor discovery | New | WG-07 | Radius, map viewport and route buffer search with real detour estimates |
| T01 | Map-first planning workspace | Partial | WG-08 | Integrated map and editable itinerary, building on Canvas/Studio |
| T02 | Booking document extraction | Existing | WG-09 | Benchmark current email/PDF parser; wallet passes and optional KItinerary |
| T03 | Intelligent date shifting | Partial | WG-10 | Full-trip shift, reservation locks, preview and conflicts |
| T04 | City Walk Builder | New | WG-11 | Themed pedestrian routes with duration, hours and constraints |
| T05 | Hiking & outdoor planner | Partial | WG-12 | Planned routes, elevation, difficulty, GPX and alternatives |
| T06 | EV road trip planning | New | WG-13 | Vehicle energy model, charging-aware routes and alternatives |
| L01 | Live Trip Mode | Partial | WG-14 | Mobile Today view, navigation, booking and visit confirmation |
| L02 | Offline travel packs | Existing | WG-15 | Extend current snapshot/maps with documents, POIs and robust storage |
| L03 | Offline editing and synchronization | New | WG-16 | Persistent operation queue, idempotency and conflicts |
| L04 | Dynamic itinerary replanning | Partial | WG-17 | Replan remaining active-trip activities safely |
| L05 | Quick access to tickets | Partial | WG-14 | Unified actual ticket/document access and offline support |
| M01 | Travel journal | Partial | WG-18 | Daily entries, moods, stories and highlights beyond notes |
| M02 | Immich integration | New | WG-19 | Photo associations by date and location |
| M03 | Dawarich integration | New | WG-20 | Recorded GPS routes and suggested visits |
| M04 | Automatic daily recap | New | WG-22 | Deterministic synthesis of itinerary, visits, media, GPS and expenses |
| M05 | GPX/FIT activity imports | Existing | WG-21 | Opt-in original-file retention and trip/day/place associations |
| M07 | Regional Atlas | Partial | WG-23 | Subnational boundaries and regional visit coverage |
| M08 | Travel achievements | Existing | WG-24 | Extend existing stamps for heritage, nature, regional and family milestones |
| M09 | Travel Book and Field Guide | New | WG-26 | Printable guides, maps, bookings and memory books |
| A01 | Scoped API tokens and OpenAPI | Partial | WG-01 | Scoped, revocable API credentials and discoverable contract |
| A03 | AI approval and undo framework | Partial | WG-27 | Extend existing preview/undo; optional provider adapters and proposals |
| A07 | Portable trip archives | Partial | WG-25 | ZIP with structured data, referenced entities and authorized attachments/media |
| A09 | Modular feature settings | Partial | WG-01 | Module visibility, dependencies and consistent enforcement |
| A13 | PostGIS evaluation | Evaluate | WG-02 | Benchmark and document decision; adoption only if justified |
| A14 | Contextual help center | Partial | WG-28 | Searchable help, contextual links and onboarding |

### WG-00 reclassification (2026-12-07)

Original baseline column above is kept as drafted. Changes found by WG-00 (all other IDs: classification confirmed):

| ID | Was | Now | Evidence and remaining gap |
|---|---|---|---|
| T03 | Partial | Partial (larger) | PR #164 `utils/tripShift.ts` + `TripSheets.tsx`: "Move the plan N days too" shifts legs, stays, activities, stops, plan days and **linked leave** on a start-date change. Gap vs WG-10: booked/timed items and leave move without locks, preview, conflict list or undo (see R-D16; closed by WG-10, D-25) |
| L01 | Partial | Partial (larger) | `0ba2a28`: `views/new/LiveTravel.tsx`, `utils/liveTravel.ts` (trip-local next item by time zone, current stay), e2e `live-travel.spec.ts`. Gap: visit confirm/skip, tickets, essentials |
| L02 | Existing | Existing | `services/offlinePack.ts`, `utils/offlinePack.ts`: localStorage snapshots per member, refresh/staleness; Live Travel reads them. Gap as drafted (IndexedDB, documents, POIs) |
| P04 | Partial | Partial (small) | Only `normalizeGoogleMapsLocation` in `services/geocoding.ts` (name from `/place/` or `?q=`); no coordinates/DMS/Plus Code/CSV/KML parsing, short links not resolved |
| P05 | Partial | Partial (larger) | Beyond geocoding: Studio provider registry (Tripadvisor, Google Places, Wikipedia; D-14) and open-source registry (Wikivoyage, Open-Meteo, FCDO/US advisories, Nager.Date, OSM via Overpass, Commons, Transitous; D-15), server-side with credits and TTLs. WG-06 must extend these registries, not add a third |
| M05 | Existing | Existing | `services/activityImport.ts`, `services/zipReader.ts`, `utils/activityFiles.ts`, D-09–D-12. Original files are not retained (no storage exists) |
| M07 | Partial | New (for subnational) | Atlas "regions" are continents (`utils/atlasModel.ts` `regionOf`); ISO 3166-2 appears only in holiday calendars |
| A14 | Partial | Partial | `IosInstallHelp.tsx`, `ItineraryAiGuide.tsx`, `PWAInstallBanner.tsx`, Settings > Data hints; no help index or search |
| A01 | Partial | Partial | Only the calendar feed token and public trip share tokens; no OpenAPI, no scoped API credentials |
| A09 | Partial | New | No module registry or per-module visibility; CLAUDE.md states "there are no feature flags" (see R-D13) |
| A07 | Partial | Partial | JSON interchange only; `services/zipReader.ts` reads ZIPs (activity imports) but nothing writes them |

**Map 2.0 merged (PR #166, `af6dd02`, 2026-12-07, after WG-00).** 17k lines on `/map`, from the Gemini plan `docs/MAP_2_0_ROADMAP.md` (its phases 0–7; handover `docs/MAP_2_0_HANDOVER.md`). Effect on this roadmap's features:

| ID | Effect | Evidence |
|---|---|---|
| P06 | Partial (larger) | `utils/mapDiscovery.ts`, `MapDiscoverySheet.tsx`: Studio pack places by map viewport, radius (5/25/150 km) and route corridor, client-side, straight-line, "add to trip" as a candidate activity. Gaps vs WG-07: saved/own places, routed detours, server queries. Its corridor distance is planar in degrees, so it is inexact near 180° and at high latitude (WG-02's spherical module fixes that when WG-07 touches it) |
| P01 | Unchanged | `canonicalPlaceKey` in `utils/mapPoints.ts` is a map-only key (`name@lat,lng`), not a stored identity. Map notes/areas (`utils/mapAnnotations.ts`) are per-user localStorage bookmarks, not places |
| M04 | Unchanged (annual only) | `utils/mapRecap.ts`: deterministic yearly travel recaps on the map; no daily recap, visits or media |
| A07 | Partial (map only) | `utils/mapExports.ts`: map GeoJSON/KML/GPX export with redaction; not trip archives |
| Exclusion check | Recorded, not expanded | Opt-in public map snapshot links (`map_shares`, `/m/:token`, `backend_files/sharedMap.js`) already shipped; this roadmap excludes "public travel stories" and will not build on them |

R-D15 is resolved by the merge: B-01 closes (the local checkout is back on a clean `main`). Map 2.0 stays the owner of `/map`; places, visits and discovery from this roadmap feed it.

## 5. Master execution tracker (authoritative)

**Agent maintenance:** Update the row's status, date and evidence link/short reference on each transition; add detail to the execution log (§10). The detailed checkboxes in §7 track package substeps. Do not mark the checkbox next to a package acceptance criterion until actually verified. A `DONE` package must have evidence and user sign-off. Counts are derived from tracker rows; don't maintain a competing hand-written progress count. All initial statuses are BACKLOG; no code has been authorized by this document.

Dependencies below are hard delivery gates unless noted. WG-00 gates new implementation. An approved design contract or explicitly scoped partial deliverable may satisfy a dependency before its parent package is DONE, but only with a documented decision, compatibility tests and user approval. Package IDs are stable; do not renumber. Parallel execution is optional, not default, and overlapping files/schema require coordination.

| Package | Phase | Selected IDs | Title | Hard dependencies / gate | Effort | Status | Updated | Evidence |
|---|---:|---|---|---|---|---|---|---|
| WG-00 | 0 | — | Baseline audit & architecture review | None | M | DONE | 2026-12-07 | §3 re-verified baseline; signed off by the user on the decision card "Sign off WG-00 and pick which package I plan next?" (2026-12-07 20:02 UTC). R-D15–R-D17 remain open decisions |
| WG-01 | 1 | A01, A09 | API platform & module registry | WG-00 | L | IN_REVIEW | 2026-12-08 | Built under the standing authorization of 2026-12-08 10:53 UTC; D-20, UI decision 364, `docs/API.md`; merged as #182 `ec22fb7` after green CI; checks in §7 WG-01; awaiting sign-off |
| WG-02 | 1 | A13 | Geospatial architecture evaluation | WG-00 | M | DONE | 2026-12-07 | `docs/SPATIAL_EVALUATION.md`, `tools/spatial-bench/`, D-16 decided; branch `feat/wg-02-spatial-bench` (PR, not merged); signed off by the user 2026-12-07 21:07 UTC |
| WG-03 | 2 | P01 | Canonical Places Library | WG-00, WG-02 | XL | IN_REVIEW | 2026-12-07 | Approved 2026-12-07 21:13 UTC; merged as #169 (3a), #170 (3b), #171 (3c), `main` `8037f7a`; item 6 partly open (no UI load test); awaiting sign-off |
| WG-04 | 2 | P02, P03 | Visits & smart collections | WG-03 | L | IN_REVIEW | 2026-12-08 | Approved 2026-12-07 23:07 UTC; merged 2026-12-08 as #172 (roadmap) `85ab0aa`, #173 (4a) `800efcb`, #174 (4b) `7e5f7f8`, #175 (4c) `05fb158`; D-18, UI decisions 361–362; awaiting sign-off |
| WG-05 | 2 | P04 | Universal place capture | WG-03 | L | IN_REVIEW | 2026-12-08 | Approved 2026-12-08 09:57 UTC (all four recommendations, D-19); merged 2026-12-08 as #177 (roadmap) `c843bb1`, #178 (5a) `3ee91d9`, #179 (5b) `2daf11a`, #180 (5c) `a5b2747`; checks in §7 WG-05; awaiting sign-off |
| WG-06 | 3 | P05 | Multi-provider discovery engine | WG-03, WG-02, Studio baseline | XL | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-21, UI decision 365; merged as PR #183 (`f8a6392`); checks in §7 WG-06; regional extract import deferred (benchmark first); awaiting sign-off |
| WG-07 | 3 | P06 | Nearby & route corridor discovery | WG-06, existing routing | L | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-22, UI decision 366; merged as PR #184 (`8bcc62f`); checks in §7 WG-07; awaiting sign-off |
| WG-08 | 4 | T01 | Map-first planning workspace | WG-03, WG-07 | L | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-23, UI decision 367; merged as PR #185 (`d84d8ca`); checks in §7 WG-08; awaiting sign-off |
| WG-09 | 4 | T02 | Reservation extraction enhancement | WG-00, shared attachment contract | M–L | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-24, UI decision 368; merged as PR #186 (`10ad4e9`); corpus 9/16 → 16/16; attachment retention waits for R-D06; awaiting sign-off |
| WG-10 | 4 | T03 | Intelligent date shifting & proposal framework | WG-00, Studio/interchange baseline | L | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-25, UI decision 369; merged as PR #187 (`cde41f8`); R-D08 and R-D16 decided; awaiting sign-off |
| WG-11 | 4 | T04 | City Walk Builder | WG-06, WG-07, WG-10 | L | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-26, UI decision 370; merged #189 as c806115; awaiting sign-off |
| WG-12 | 4 | T05 | Hiking & outdoor planner | WG-07, existing activity/routing foundation | L–XL | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-27, UI decision 371; merged #190 as 46de681; awaiting sign-off |
| WG-13 | 4 | T06 | EV road trip planner | WG-07, existing road routing | XL | SKIPPED | 2026-12-08 | Skipped by the user (2026-12-08 10:39 UTC) |
| WG-14 | 5 | L01, L05 | Live Trip Mode & tickets | WG-04, WG-09, attachment contract | L | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-28, UI decision 372; merged #191 as f6f0665; awaiting sign-off |
| WG-15 | 5 | L02 | Offline packs enhancement | WG-03, WG-14, attachment contract | L | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-29, UI decision 373; merged #193 as 4a8103f; awaiting sign-off |
| WG-16 | 5 | L03 | Offline editing & synchronization | WG-04, WG-15, versioned write contract | XL | SKIPPED | 2026-12-08 | Skipped by the user (2026-12-08 10:39 UTC) |
| WG-17 | 5 | L04 | Dynamic itinerary replanning | WG-10, WG-14, Studio planner | L–XL | SKIPPED | 2026-12-08 | Skipped by the user (2026-12-08 10:39 UTC) |
| WG-18 | 6 | M01 | Travel journal | WG-04, WG-14 | L | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-30, UI decision 374; merged #195 as `9a862c4`; awaiting sign-off |
| WG-19 | 6 | M02 | Immich integration | WG-01, WG-18, attachment/media contract | L | SKIPPED | 2026-12-08 | Skipped by the user (2026-12-08 10:39 UTC) |
| WG-20 | 6 | M03 | Dawarich integration | WG-01, WG-04, WG-07 | L | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-31, UI decision 375; merged #196 as `a749ca4`; awaiting sign-off |
| WG-21 | 6 | M05 | Activity import enhancements | WG-03, attachment contract | M–L | IN_REVIEW | 2026-12-08 | Built under the standing authorization; D-32, UI decision 376; merged #197 as `0f8d488`; original files wait for R-D06; awaiting sign-off |
| WG-22 | 6 | M04 | Automatic daily recaps | WG-04, WG-18, integration interfaces from WG-19/20/21 | L | SKIPPED | 2026-12-08 | Skipped by the user (2026-12-08 10:39 UTC) |
| WG-23 | 7 | M07 | Regional Atlas | WG-02, WG-04 | L | SKIPPED | 2026-12-08 | Skipped by the user (2026-12-08 10:39 UTC) |
| WG-24 | 7 | M08 | Travel achievements enhancement | WG-04, WG-23 (skipped: re-scope without regional coverage when planned), existing achievements | M | IN_REVIEW | 2026-12-08 | Built under the standing authorization, re-scoped without WG-23; D-33, UI decision 377; merged #199 as `40772d0`; awaiting sign-off |
| WG-25 | 8 | A07 | Portable trip archives | WG-04, WG-09, WG-18, WG-21, stable media interfaces | L–XL | SKIPPED | 2026-12-08 | Skipped by the user (2026-12-08 10:39 UTC) |
| WG-26 | 8 | M09 | Travel Book & Field Guide | WG-04, WG-14, WG-18, WG-25 schemas | L | SKIPPED | 2026-12-08 | Skipped by the user (2026-12-08 10:39 UTC) |
| WG-27 | 8 | A03 | Optional AI approval & undo | WG-01, WG-10, WG-17, Studio AI contract | L–XL | SKIPPED | 2026-12-08 | Skipped by the user (2026-12-08 10:39 UTC) |
| WG-28 | 8 | A14 | Contextual help center | Stable released/approved features; docs throughout | M | SKIPPED | 2026-12-08 | Skipped by the user (2026-12-08 10:39 UTC) |
| WG-29 | 3 | — (added 2026-12-08) | Build Trip Studio packs in the app | Trip Studio phases 1-4 (merged), WG-06 Discover | L | IN_REVIEW | 2026-12-08 | Added and approved by the user (2026-12-08 20:46 UTC, "let's go with your recommendation"); D-34; plan: Claude Doc "Trip Studio: build a pack in the app (plan)"; five PRs: #203 `7326462`, #204 `5cdbb6e`, #205 `2a68250`, #206 `8773ef2`, #207 `5a6f4e1`; awaiting the user's sign-off (never DONE without it) |
| WG-30 | 6 | — (added 2026-12-08) | Close the remaining gaps: heritage data, attachment storage (C-06) | WG-24, WG-09, WG-14, WG-15, WG-18, WG-21 (merged) | L | IN_REVIEW | 2026-12-08 | Added at the user's request (2026-12-08 21:52 UTC, "let's close the remaining gaps for now"); D-35, UI decisions 379 and 380; storage = mounted folder (the user's card); three PRs: #208 `f9c854a`, #209 (storage), PR 3 (use it); awaiting the user's sign-off (never DONE without it) |

Effort is relative, not a time estimate: S = small, M = moderate, L = large, XL = major architectural/engineering work. Re-estimate after inspection. External integrations are optional at runtime; dependencies on their interfaces are not requirements to install those services or have live credentials.

## 6. Phases, dependency strategy and release milestones

| Phase | Goal | Packages | Selected IDs | Exit gate |
|---|---|---|---|---|
| 0 | Stabilization | WG-00 | 0 | Audits/Studio baseline, evidence, design decisions and regression plan agreed |
| 1 | Platform foundations | WG-01–02 | 3 | Scoped API/module contract; measured spatial decision |
| 2 | Places & Visits | WG-03–05 | 4 | Stable place identity across trips, repeat visits, collections, safe imports and migration |
| 3 | Discovery | WG-06–07 | 2 | Multiple sources, fallback, provenance, nearby/corridor queries; installed packs still work offline |
| 4 | Advanced planning | WG-08–13 | 6 | All tools use ordinary trip records; safe reservation handling; no mandatory AI |
| 5 | Live and offline travel | WG-14–17 | 5 | Download and access a trip; record changes offline; reconnect without duplicates or data loss; conflicts tested |
| 6 | Memories & integrations | WG-18–22 | 5 | Reconstruct an actual day with correctable associations and optional external inputs |
| 7 | Atlas & achievements | WG-23–24 | 2 | Accurate subnational coverage and reproducible milestones based on trustworthy data |
| 8 | Publishing & intelligence | WG-25–28 | 4 | Portable archives, usable printable guides, validated AI proposals and contextual help |

```mermaid
flowchart TD
  B[WG-00 Baseline] --> A[WG-01 API and modules]
  B --> S[WG-02 Spatial evaluation]
  S --> P[WG-03 Canonical Places]
  P --> V[WG-04 Visits and collections]
  P --> I[WG-05 Capture]
  P --> D[WG-06 Discovery]
  D --> C[WG-07 Nearby and corridors]
  C --> MAP[WG-08 Map workspace]
  B --> BK[WG-09 Booking enhancement]
  B --> PR[WG-10 Date shift and proposals]
  C --> OUT[WG-11/12/13 Walks, hiking, EV]
  PR --> OUT
  V --> L[WG-14 Live and tickets]
  BK --> L
  L --> OFF[WG-15 Offline packs]
  OFF --> SY[WG-16 Offline editing]
  L --> RP[WG-17 Replanning]
  PR --> RP
  V --> J[WG-18 Journal]
  L --> J
  A --> IM[WG-19/20 Immich and Dawarich]
  J --> IM
  P --> GP[WG-21 Activity import enhancement]
  J --> R[WG-22 Recaps]
  IM --> R
  GP --> R
  V --> REG[WG-23/24 Atlas and achievements]
  J --> AR[WG-25 Archives]
  AR --> PDF[WG-26 Books]
  A --> AI[WG-27 AI approvals]
  RP --> AI
  PDF --> H[WG-28 Help consolidation]
  AI --> H
```

This diagram is simplified; the tracker dependency column is authoritative. Phase numbers indicate the default delivery sequence, not a requirement to serialize all independent work. WG-09 and WG-10 can run early after WG-00; WG-21 can start once its data/attachment prerequisites exist; WG-23/24 can proceed once visits and boundaries are stable. A read-only Today view can be introduced early if approved and if it uses the eventual shared models. WG-16 can first support visits and expenses; journal queue operations are enabled once WG-18 exists. WG-17 may initially be online-only; do not require a fully offline routing engine. No provider or AI dependency is allowed to break the base planner.

### Provisional product releases

1. **WanderGrid Discover** (Phases 1–3): foundation, reusable places, collections, visits, capture, discovery.
2. **WanderGrid Explore** (Phase 4): map workspace, reservations, date shifting, city walks, hiking, EV routing.
3. **WanderGrid Live** (Phase 5): Today, tickets, offline resilience, dynamic replanning.
4. **WanderGrid Memories** (Phases 6–8): journals, connected media/location history, recap, Atlas, achievements, portable archives, books and optional AI.

Release names are placeholders, not approved branding or release dates. Ship smaller coherent slices when useful. Merge and deploy only with separate authorization consistent with the user's workflow.

## 7. Detailed development packages and acceptance checklists

Each package has a stable ID matching §5. Checkboxes track completion of the stated deliverables, not approval of the entire package. Refine them after the approved implementation plan, preserving the original intent and a record of any scope change. All acceptance items are initially unchecked. Applicable cross-cutting gates in §2 and §8 also apply. A documented, approved alternative can satisfy a criterion; do not silently delete a criterion or mark it complete without evidence.

### Phase 0 — Stabilization

#### WG-00 — Baseline audit & architecture review

**Goal:** Agree a verified starting point and shared design contracts. This is a review-first package, not permission to implement all subsequent features or fix every discovered issue.

- [x] Verify current HEAD, deployed version if supplied, active branches/PRs, ongoing audits and Trip Studio status; reclassify all 31 feature gaps with code/test references. _(2026-12-07: §3 re-verified baseline, §4 reclassification; deployed NAS version not supplied)_
- [x] Inventory trip, itinerary, place, Atlas, activity, leave, member, ownership, schema/migration, routing, media, storage and synchronization interfaces. Identify duplicated data models and risky coupling. _(2026-12-07: §3 interfaces inventory; risky overlap = Map 2.0 workstream, R-D15)_
- [x] Agree the minimum Studio baseline and resolve overlaps between existing Studio phases and this program; preserve pending audit scope and the deterministic planner. _(R-D01 accepted with the WG-00 sign-off, 2026-12-07)_
- [x] Establish regression baseline (fresh install/upgrade where feasible, core flows, tests, mobile/NAS performance) and record failures or unavailable environments honestly. _(Automated suites green at `06df290`, see §3. Not done, recorded as B-03: Docker fresh install/upgrade, `docs/SMOKE_TEST.md`, NAS/phone performance)_
- [x] _(C-01–C-07 below, accepted as the working contracts with the WG-00 sign-off 2026-12-07; each is refined and implemented only inside its approved package)_ Specify shared contracts for stable identities, member access, reservation locks, proposal/undo, versioned operations, attachment/media storage and provider provenance. Define attachment handling: IDs, owner, associated entity, type/size, checksum, storage and deletion, export permission, download authorization, backups; validate file types, safe paths and limits. Agree contracts now; implement only in approved packages.
- [x] Identify migration risks, package boundaries, parallel opportunities, and choices requiring user approval; update §3–5 and §9 with evidence. _(2026-12-07)_
- [x] Present a baseline review and proposed next package for explicit approval; no unrequested application changes. _(2026-12-07, project thread; no application files changed)_

**Acceptance:** User agrees the baseline and architectural direction, known blockers are documented, dependency gates are actionable. Any unresolved existing defects that block work are explicitly listed, not waved away.

**Proposed shared contracts (WG-00 draft, 2026-12-07; agree now, implement only inside approved packages):**

- **C-01 Identity.** Every new entity gets an opaque, never-reused string id (`<kind>-<uuid>`), never derived from a name. External identities are `{ provider, externalId, retrieved }` pairs held beside it (pattern of `catalog_links` and interchange `external_id`). Trip items keep their readable snapshot (name, coordinates) and gain an optional `placeId`; a missing or removed place never breaks the item.
- **C-02 Member access.** Reuse `OWNERSHIP` policies: personal data (visits, journal, saved places' notes, location history, attachments) is owner-only like activities (D-09), admins not exempt; trip-bound data follows trip participants; shared reference data (catalog, canonical place facts) is read by members and written by admins/jobs. No new rule outside `records.js`/`server.js`.
- **C-03 Reservation locks.** An item is fixed when `plan.bookingStatus` is `booked`/`paid`, or it has a booking reference, number or clock time, or the user locked it (`plan.locked`). Automated changes (shift, replan, AI) never move a fixed item or approved leave; they list it as a conflict for the user to resolve.
- **C-04 Proposal and undo.** One structured proposal shape `{ id, target ids + base versions, operations, before/after, reasons, conflicts, expiresAt }`, validated deterministically, applied through `/api/batch` with version checks, recorded so undo reverts only fields still equal to the applied value (later edits survive). Built in WG-10, reused by WG-17/WG-27.
- **C-05 Versioned operations.** Every queued or replayed write carries a client operation id; the server stores applied ids for a retention window so a retry is a no-op. Built in WG-16.
- **C-06 Attachments and media.** Table `attachments (id, owner_id, entity_kind, entity_id, media_type, bytes, sha256, storage_key, created_at)`; files stored under a configured volume path by `storage_key` (never a user-supplied path), size/type allow-lists, sniffed content type, download only through an authorized route, deleted with their entity or explicitly, excluded from backups and exports unless chosen (R-D06). First built by whichever of WG-09/WG-21 is approved first.
- **C-07 Provider provenance.** Every outside fact carries `{ source, sourceId, retrieved, licence, credit, persist: none|id-only|ttl|stored }`, extending the D-13/D-14/D-15 registries; unknown stays null.

### Phase 1 — Platform foundations

#### WG-01 — API platform & module registry (A01, A09)

**Reuse:** REST, JWT sessions, existing ownership checks, versioned writes, workspace/integration settings and calendar tokens. A calendar token is not a general API token.

- [x] Define a versioned API contract covering existing endpoints and new domains incrementally; preserve compatibility for current clients. _(`/api/v1` rewritten onto `/api`, header `WanderGrid-API-Version: 1`; the app keeps `/api`)_
- [x] Add scoped, user-bound API credentials with least privilege, one-time token display, hashed-at-rest secrets, expiration, revocation and last-used metadata. Example scopes: `trips:read/write`, `places:read/write`, `visits:read`, `activities:read`, `media:read`, `exports:read`; add scopes only when their resource exists. _(8 scopes; `media`/`exports` left out: no such resources yet)_
- [x] Enforce scopes AND existing workspace/member/record access rules on the server. Test denied cross-user, cross-workspace, disabled/expired/revoked and insufficient-scope requests; no secrets in logs or URLs. _(cross-workspace: one workspace per install, so N/A; "disabled" = deleted member, tokens deleted with them)_
- [x] Add an OpenAPI specification with documented auth/errors/pagination/versioning, and protected or explicitly enabled interactive docs; validate spec against actual responses. _(protected JSON, no interactive explorer on the server)_
- [x] Implement a small internal module registry for optional features, dependencies, availability, configuration and navigation visibility. Separate workspace-level availability from personal UI preference. Enforce disabled actions server-side where relevant; keep data readable/exportable under approved policy and never delete data on disable.
- [x] Add Settings UI, accessibility and management documentation. Preserve core Trips/Atlas/leave/flight navigation; no plugin marketplace or MCP in scope.

**Acceptance:** A scoped token cannot perform actions the issuing user cannot perform, revocation works, documentation matches reality, and toggling a module preserves its data and doesn't break dependent modules.

**Investigation and plan (2026-12-08, `main` `a5b2747`; approved under the user's standing authorization of 2026-12-08 10:53 UTC to plan, build, review, push and merge each remaining package without check-ins):**

*What existed.* Sessions are JWTs checked against the user row (`tokenVersion`); record access is decided by `OWNERSHIP` policies in `records.js` and per-route checks; the only other credentials are the calendar feed token and public share links. No API prefix or description, no switches (CLAUDE.md: "no feature flags"). Workspace settings are one JSON row, admin-written.

*Design (D-20).* **Tokens:** `wgt_` + 32 random bytes, SHA-256 in a new `api_tokens` table (`id`, `user_id`, `token_hash` unique, `data`), shown once; 7/30/90/365 days (90 default); revoke keeps the row 30 days; last use written at most once a minute; ≤ 20 active per member; deleted with the member; not in backups; wiped with the workspace. `authenticateToken` takes `wgt_` values, loads the member (current role), then a scope guard allows only routes listed in `SCOPE_RULES` (`backend_files/platform/apiCore.mjs`, shared with the app), each with its scope; anything else 403 even for admins, so admin routes, settings, backups, bulk imports, merges and token management are session-only. Record policies run unchanged after that. **Contract:** `/api/v1/*` rewritten to `/api/*` before anything else; OpenAPI 3.1 generated from `SCOPE_RULES` (`platform/openapi.js`) at `GET /api/v1/openapi.json`, for members and tokens only. **Modules:** `MODULES` = Moves (`/api/activities`, `/api/strava`), Trip Studio (`/api/studio`), Map (`/api/map/shares`), each with `requires` and allowed writes (disconnect Strava, Strava webhook acknowledgement, take a map link down); workspace `modules.disabled` (validated, dependency order enforced); a guard refuses writes to an off module for everyone; reads, exports and data stay; Strava polling pauses. Personal "show in my menu" per member in the browser. **UI:** Settings > Features and Settings > API (UI decision 364); off modules leave the menus and cross-links, and their page explains. **Docs:** `docs/API.md`, D-20, CLAUDE.md.

*Choices made under the standing authorization (would otherwise have been asked):* (1) personal tokens only, no workspace keys or OAuth; (2) token lifetime capped at one year, no "never expires"; (3) password change does not revoke tokens (as with most personal access tokens; said in the UI); (4) personal menu preference stays in the browser, like the theme; (5) no interactive API explorer on the server (no new dependency).

**Build (2026-12-08):** files `backend_files/platform/apiCore.mjs` (+ `.d.mts`), `platform/apiTokens.js`, `platform/modules.js`, `platform/openapi.js`; `server.js` (v1 rewrite, token branch, guards, routes), `dbSchema.js`/`schema.sql` (`api_tokens`), `settings.js` (modules validation), `auth.js` (tokens go with the member), `jobs.js` (wipe), `strava.js` (pause when Moves is off); app `utils/modules.ts`, `hooks/useModules.ts`, `services/apiTokens.ts`, `components/new/settings/FeaturesPane.tsx`, `ApiPane.tsx`, `components/new/ModuleOffNew.tsx`, `ShellNew.tsx` (`hiddenPaths`, phone tabs refill), `App.tsx`, `views/new/SettingsNew.tsx`, `types.ts`.

**Checks (2026-12-08, on `feat/wg-01-api-platform`):** `npx tsc --noEmit` clean; `npm run lint:tokens` 251 files clean; `npx vitest run` 140 files / 1,049 tests pass (new `tests/unit/modules.test.ts` 5); backend `npm test` 509 pass + 1 skipped on pg-mem, 510/510 on PostgreSQL 15 (new `test/apiCore.test.js` 5, `test/api/apiPlatform.test.js` 12: one-time display and hashing, validation, /api and /api/v1, scope denial, admin tokens refused off-list, cross-user writes refused, revoked/expired/unknown/malformed/deleted-member tokens, current role, last use throttled, 20-token cap, not in backups, OpenAPI = token routes with every operation exercised and every response validated against the document, modules off/on with data kept); e2e 98/98 (new `golden/api-platform.spec.ts`, desktop + mobile: Moves off and on, token made, used, revoked). axe (WCAG 2 A/AA) on Features, API, the new-token sheet and a turned-off page, light and dark, desktop and phone: no violations from these screens; the dark desktop top-tab contrast findings (6) are the same on `main` before this change.

**Acceptance status:** a token cannot exceed its member (record policies + current role, tested), revocation is immediate (tested), the document matches the responses (tested on every operation), and turning a module off keeps its data and refuses only its changes; no current module requires another, the dependency rule is tested with a test registry. Limitations: no interactive explorer; the personal menu choice does not follow the member to other browsers; rate limit is the app's shared one.

#### WG-02 — Geospatial architecture evaluation (A13)

**Reuse:** PostgreSQL, bounded Studio queries, existing H3 exploration and route tools. This is an evaluation, not automatic adoption of PostGIS.

- [x] Define expected datasets and representative workloads, including 10k, 100k and 1m synthetic or appropriately licensed POIs where practical. _(2026-12-07: Q1–Q6 at 10k/100k/1M, `tools/spatial-bench/generate.mjs`)_
- [x] Compare existing PostgreSQL/indexes and H3/bounding-box approaches against PostGIS geography/geometry indexes, using radius search, viewport search, polyline corridor, nearest-neighbor and administrative containment queries. _(A, A2, B, C vs D, D2, D3)_
- [x] Measure correctness, p50/p95 latency, storage, import cost, memory, CPU and deployment/backup implications on representative hardware. Label synthetic data and environment limits; do not fabricate measurements. _(Done in the agent sandbox, labelled; correctness exact everywhere. CPU per query not captured; NAS repeat waived by the user 2026-12-07: "I'm ok to skip it")_
- [x] Evaluate antimeridian, poles, coordinate ordering, geometry validity, distance units and large polygon handling. _(180° and polar queries exact in every approach; 0 invalid boundary polygons; spherical metres throughout; spheroid difference noted; PostGIS `&&` imprecision found and documented)_
- [x] Record an architectural decision: retain existing approach, introduce a bounded spatial extension, or defer migration until a measurable trigger. Preserve current pack design unless a justified change is approved. _(D-16 decided 2026-12-07: plain PostgreSQL, PostGIS deferred to triggers; user's choice on the decision card)_
- [x] If adoption is chosen, propose a separate explicit migration sub-plan with compatibility, fresh install, backup/restore and rollback tests; do not automatically migrate production. _(Not applicable: adoption not chosen; triggers for a later sub-plan are in D-16)_

**Acceptance:** Reproducible benchmark or documented blocker, clear recommendation and user-approved spatial contract for subsequent packages.

**Investigation and plan (2026-12-07; approved 2026-12-07 with decisions (1)–(3) all yes):**

*Current state.* Postgres 15 (`postgres:15-alpine` in `docker-compose.yml` and the CI `backend-postgres` job); API tests and the e2e suite run on pg-mem, which has no PostGIS. There is no server-side spatial query today: `catalog_entities` has plain `lat`/`lon` columns with no spatial index (indexes are `pack_id, kind` and `destination_id`), and Studio filters a pack's few hundred places in memory (`packs/jp.json` 349 KB, `lb.json` 186 KB). Trip stops, activities and Atlas rows keep coordinates inside JSONB. Activities store an encoded track, a `bbox` and up to 40,000 H3 res-10 cells (`records.js`), computed in the browser (`h3-js` is a frontend dependency only). Distance is computed by at least five separate haversine helpers (`services/placeSearch.ts` `distanceKm`, `utils/activityTrack.ts` `haversineM`, `backend_files/routeProxy.js` `haversineKm`, `services/maritimeRouting.ts`, `utils/journeysModel.ts`).

*Workloads* (from WG-03/05/06/07/11/13/23): Q1 radius search (places within 0.5–25 km of a hotel); Q2 viewport (map bounding box, including one crossing 180°); Q3 route corridor (places within 1–5 km of a 5–1,500 km road polyline); Q4 k-nearest (10 closest); Q5 duplicate candidates (same-name place within 300 m, WG-03 matching); Q6 containment (which admin-1 region holds a point, WG-23). Sizes: 10k, 100k, 1M places.

*Options compared.* A) plain Postgres: B-tree on `(lat, lon)` or a generated bounding-box filter, exact haversine in SQL; B) H3: indexed cell column (res 7 and 9), `gridDisk` for radius, polygon cover for corridors, exact distance after; C) the stock `cube` + `earthdistance` contrib extensions (ship with the current image, GiST); D) PostGIS `geography` with GiST (needs the `postgis/postgis:15` image, a deployment change). Q6 is compared only between JS point-in-polygon on bbox-filtered rows and PostGIS, since A–C have no polygons.

*Measures.* Correctness against a brute-force haversine reference (results must match exactly for exact methods; recall stated for approximations), p50/p95 latency warm and cold, index and table size, import time, memory, plus edge cases: antimeridian (Fiji), near-pole points, lon/lat order, invalid and multi-part polygons, distance units. Every figure is labelled with its environment; nothing is estimated.

*Data.* Synthetic places clustered around real city centres (made-up names, no personal data), generated by a seeded script. Admin-1 polygons for Belgium, Japan, France and the US from geoBoundaries (CC BY 4.0), downloaded at run time and never committed. Optional: a regional Overture Places extract as a realism check, also not committed.

*Environment.* The agent sandbox (16 cores, 15 GB RAM, Docker available) runs the full matrix; labelled as not representative. A one-command Docker run (`docker compose -f tools/spatial-bench/compose.yml up`) lets the user repeat it on the NAS in separate throwaway containers that never touch the WanderGrid database.

*Deliverables (files).* `tools/spatial-bench/` (seeded generator, query runner, compose file for postgres:15 and postgis:15, README); `docs/SPATIAL_EVALUATION.md` (method, raw results, recommendation); decision D-16 in `docs/DECISIONS.md` and R-D03 here. No change to the app, its schema, `package.json` dependencies, CI or deployment. The bench uses `pg` and `h3-js`, both already in the repository.

*Working hypothesis (to test, not a result).* At household scale A or C will be fast enough for Q1/Q2/Q4/Q5, H3 is attractive because activities already use it, and PostGIS earns its cost mainly for Q3 corridors over long routes and Q6 regions. Possible outcomes: keep plain Postgres (+ a shared distance helper), adopt H3/cube as a bounded index, PostGIS only for boundaries, or full PostGIS; any adoption gets its own migration sub-plan (fresh install, upgrade with data, backup/restore, rollback, pg-mem test impact).

*Decisions needed.* (1) Approve committing the bench tool under `tools/spatial-bench/` (recommended; the alternative keeps it outside the repo and only the results are committed). (2) Whether the user will run the NAS repeat (optional; results stand without it, labelled). (3) Synthetic data plus geoBoundaries only (recommended), or also a regional Overture extract.

*Acceptance for this package.* `node tools/spatial-bench/run.mjs` (or the compose command) reproduces the tables from a seed; exact methods match the reference on every query; results and limitations in `docs/SPATIAL_EVALUATION.md`; D-16/R-D03 recorded with the user's choice; existing checks still pass (`npx tsc --noEmit`, `npm run lint:tokens`, `npm test`, backend `npm test`).

### Phase 2 — Places and Visits Foundation

#### Shared domain model (proposed, to validate in WG-00/WG-03)

| Entity | Responsibility |
|---|---|
| `CatalogPlace` | Source-specific, versioned reference data in existing destination packs or provider caches; license and provenance remain attached. |
| `CanonicalPlace` | Stable geographic identity (name, aliases, coordinates, category, provider IDs, locality, source references). Not a personal visit. |
| `SavedPlace` | Member/workspace association, personal notes, tags, preference and visibility. Do not mix private metadata into globally shared catalog data. |
| `Collection` | Named manual lists or validated saved filter queries, with ownership and membership. |
| `ItineraryActivity` | Existing trip activity with optional place reference, scheduled day/time, status and booking metadata; retains a readable snapshot. |
| `Visit` | Separate actual occurrence with stable ID, member(s) as authorized, place, time/date, trip/day association, notes/rating, source and confirmation state. |

These are conceptual names, not mandatory table/class names. Reuse existing structures where possible. Catalog removal must never delete saved entities or orphan itineraries/history. Use stable IDs and external ID mappings; store only provider facts permitted to persist. Plan/booking/visit/recorded workout are separate. A saved place may be planned in multiple trips; a visit may be repeated or occur without a planned activity. Planned, skipped, canceled, unconfirmed, inferred and confirmed actual records must be distinguishable. Personal ratings and notes belong to the relevant personal association or visit, not to the global provider rating.

#### WG-03 — Canonical Places Library (P01)

**Reuse:** Atlas city registry, geocoder, merge tools, catalog packs and trip locations. Design the smallest compatible canonical identity layer; no replacement of the Atlas or WanderEngine.

- [x] Define canonical identity, provider IDs, aliases, coordinates, category, provenance, ownership, visibility and safe snapshot rules. Avoid identity collisions between same-name places and near-duplicate branches. *(3a: D-17; `placeCore.mjs`, `places/routes.js`; tests `placeCore.test.js`, `api/places.test.js`)*
- [x] Define match confidence using exact provider IDs, name/alias, geography, category and locality. Flag ambiguous candidates for review rather than merging silently. *(3a: `comparePlaces`/`findMatches`, `POST /api/places/match` is preview-only; merge is explicit and undoable)*
- [x] Create/add/link saved POIs from existing trip activities, stops and Studio results; provide list/map/search/filter/detail and merge/unmerge or safe merge recovery. *(3b: stays and activities link in the trip editor; route stops get the link with 3c; Studio and Map Discover save; Atlas Places tab; merge with Undo, Unmerge)*
- [x] Migrate existing records additively and idempotently; keep IDs, historical dates and readable snapshots; account for unresolved references and catalogs that are updated/uninstalled. *(3c: reviewed backfill only adds `placeId`, writes nothing before Save, never proposes linked items or saved Studio places again; snapshots untouched; pack removal leaves places (API test); a link to a missing or merged place shows "Linked place (merged or not found)")*
- [x] Update existing place picker and Atlas integration; retain current city/country workflows, duplicate handling, and user-cleared flags. *(Places tab added beside Countries/Cities/Layovers/Wishlist, which are unchanged (e2e 76 pass); the geocoder place field is reused inside the new picker; Atlas city records stay `visited` rows as planned)*
- [ ] Validate access control, reference deletion behavior, backups, import/export compatibility and performance for realistic POI counts.

**Acceptance:** One location can be referenced by multiple trips without duplication; same-name distinct POIs are not merged; updating/removing a pack or provider cannot erase user data; previous trips remain readable.

**Investigation and plan (2026-12-07; approved 2026-12-07 with decisions (1)–(4) as recommended: shared identity + personal saved layer, Places tab in Atlas, reviewed backfill in 3c, three slices with a check-in after each):**

*Where places live today (GitHub `main` `af6dd02`).* No place has an identity beyond one record. Trip route stops (`LocationEntry`: `id` per trip, name, `coordinates`), activities (`Activity`: `location` text + optional `coordinates`), stays (`Accommodation`: `name`, `address`, no coordinates) and legs (`Transport`: `origin`/`destination` text, optional coordinates) each hold their own name and coordinate snapshot. Atlas cities are `visited` rows keyed by `cityKey(name)` (`services/cityRegistry.ts`), with `utils/atlasSources.ts` tracing a city back to the trip fields it came from. Studio places are pack-scoped `catalog_entities` ids with provider ids in `catalog_links` (Tripadvisor, Google); drafts hold catalog ids plus name copies. Geocoder results carry a synthetic `lat:lng:label` id (`services/placeSearch.ts`). Map 2.0 uses `name@lat,lng` keys and localStorage notes. So the same museum saved from Studio into two trips is two unrelated activities.

*Proposed design (follows C-01, C-02, C-07 and D-16).*
- Tables (additive, `initDb()` + `schema.sql`; no change to existing rows): `places` (`id` `place-<uuid>`, `name`, `aliases` text[], `lat`/`lon` with a B-tree `(lat, lon)`, `category`, `country_code`, `locality`, `merged_into`, `created_by`, `version`, `data` JSONB for the rest); `place_refs` (`place_id`, `provider`, `external_id`, `retrieved`, unique on `(provider, external_id)`) for Studio catalog ids (`studio:<pack>:<id>`), Wikidata, OSM, Google and Tripadvisor ids (only ids, as their terms allow); `saved_places` (`id`, `owner_id`, `place_id`, `note`, `tags`, `rating`, `version`), owner-only like activities (D-09).
- Identity is shared across the household (one museum is one place for everyone); everything personal (notes, tags, ratings, "saved") is in `saved_places`, which only its owner reads. Members create places; the creator or an admin edits shared facts; nobody deletes a place another record points to (it can be merged).
- Trip items gain an optional `placeId` on `Activity`, `LocationEntry` and `Accommodation` (validated in `RECORD_RULES`). Their name and coordinates stay as the readable snapshot, so a trip still reads correctly if the place is merged, edited or its pack removed.
- Matching (pure, unit-tested, in a new shared core `backend_files/places/placeCore.mjs` + `.d.mts`, like `packCore`): an exact provider id wins; otherwise candidates within 300 m (the WG-02 Q5 query) scored on normalised name/aliases, category and locality → `same` / `maybe` / `different`. Only `same` links without asking, and only inside a user action; `maybe` is shown for review; nothing merges silently. Two same-name places 300 m apart with different categories stay two places.
- The spherical maths moves from `tools/spatial-bench/geo.mjs` into `backend_files/geo/geoCore.mjs` (+ `.d.mts`), used by the server, the app and local mode. Existing haversine copies are replaced only in files WG-03 touches.
- Merge keeps the merged row with `merged_into` so old references resolve; unmerge clears it. Both go through `/api/batch` with versions and undo (C-04 pattern, small).
- API: `GET/POST/PUT /api/places`, `GET /api/places/near?lat&lon&r`, `POST /api/places/match` (preview only), `POST /api/places/merge`; `GET/POST/PUT/DELETE /api/saved-places`. Local mode stores the same records in localStorage through the same core.
- Backup and restore include `places`, `place_refs` and `saved_places`; the interchange format is unchanged in WG-03 (a `placeId` is dropped on export, matched again on import later).
- UI: a **Places** tab on the Atlas page (list, map, search, filters, detail with "used in" trips and Studio drafts), "Save place" on a trip activity/stop/stay, on a Studio place sheet and on a Map 2.0 Discover result, and "Link to a saved place" in the trip item editor. Phone: the same tab with a list/map switch and a bottom sheet. Uses `RpSheet`, `RpChip`, `RpEmpty` and the Atlas map; no new navigation entry.

*Slices (each its own PR, each with tests and its own approval check-in).* **3a** schema, cores, API, backup, local mode, API tests (authorisation, idempotent save, merge/unmerge, pack removal keeps places). **3b** UI: Places tab, save/link flows from trip, Studio and Map, e2e on desktop and phone. **3c** backfill suggestions: scan the member's own trips and Studio drafts, propose places grouped by match confidence, the member accepts in bulk or one by one; nothing is written before they accept; re-running proposes nothing already linked.

*Out of scope here.* Visits, collections and ratings over time (WG-04), link/CSV/KML capture (WG-05), outside discovery providers (WG-06), changing Atlas cities (they stay `visited` rows; a city can be linked to a place later), Map 2.0 annotations (stay local notes).

*Risks.* A new identity layer touches many editors: mitigated by keeping snapshots authoritative for display and `placeId` optional. Household sharing of place facts: a member can see that a place exists, not who saved it or why (personal data stays in `saved_places`). Performance: fine at the WG-02 scale (≤ 100k places, B-tree).

*Tests and acceptance.* Unit: `placeCore` matching (same-name pairs, aliases, 180°, missing coordinates), merge/unmerge, `geoCore` (ported tests). API: ownership of `saved_places` (admins not exempt), shared `places` write rules, idempotent saves, merge with references, pack uninstall leaves places and trips intact, backup/restore round trip, pg-mem and real Postgres in CI. e2e: save from a trip and from Studio, see one place used by two trips, phone layout. Checks: `npx tsc --noEmit`, `npm run lint:tokens`, `npm test`, backend `npm test`, `npx vite build`, e2e.

*Decisions needed.* (1) Shared household identity with a personal saved layer (recommended) or a fully personal library per member. (2) UI as a Places tab in Atlas (recommended) or a new top-level page. (3) Backfill by reviewed suggestions in slice 3c (recommended) or only places saved from now on. (4) Build in slices 3a → 3b → 3c with a check-in after each (recommended) or one PR.

*Slice 3a progress (2026-12-07, branch `feat/wg-03a-places`, local, not pushed).* Built: `backend_files/geo/geoCore.mjs` (+ `.d.mts`), `backend_files/places/placeCore.mjs` (+ `.d.mts`), `backend_files/places/routes.js`; tables `places` (real `lat`/`lon`/`merged_into` columns, B-tree `(lat, lon)`, record in `data`), `place_refs` (primary key `(provider, external_id)`), `saved_places` collection (owner-only, admins not exempt); `placeId` on trip accommodations/activities/locations in `RECORD_RULES`; routes `GET /api/places[?ids=]`, `GET /api/places/:id`, `GET /api/places/near`, `POST /api/places/match`, `POST/PUT /api/places`, `POST /api/places/merge`, `POST /api/places/unmerge`, `GET/POST/PUT/DELETE /api/saved-places`; backup/restore/wipe (restore rebuilds the provider-id index, bad places rejected before the job starts); app client `services/places.ts` and dev local mode `services/placesLocal.ts` on the same core; D-17 logged.
Refinements against the plan (approved by the user 2026-12-07 21:39 UTC, "yes for all decisions"): (a) merge and unmerge are their own transactional endpoints with version checks instead of `/api/batch`; undo is unmerge; (b) `places` keeps name, aliases, category, country and locality in `data` (only position and `merged_into` are columns), `place_refs` has no `retrieved` column (nothing fetches yet), `saved_places` is a standard `(id, data)` collection; (c) only the creator or an admin may edit or merge a place. Not done in 3a: the dev local-mode backup file does not include places (it does not include Studio drafts either); no UI yet (3b); no backfill (3c).
Checks (2026-12-07): `npx tsc --noEmit` clean; `npm run lint:tokens` 221 files clean; `npm test` 115 files / 916 tests passed; `cd backend_files && npm test` 421 tests, 420 pass, 1 skipped (real-Postgres only), 0 fail on pg-mem, and 421/421 on a local `postgres:15-alpine` (`TEST_DATABASE_URL`); `npx vite build` OK. e2e not run (no UI change in 3a).

*Slice 3b progress (2026-12-07, local branch `feat/wg-03b-places-ui`, stacked on 3a, not pushed).* Built: Atlas **Places** tab (`components/new/places/PlacesPanel.tsx`, map pins via `AtlasMap` `pinsLabel`), place sheet (`PlaceSheet.tsx`: my rating/note/tags, trips that use it, shared details edit, duplicates with Merge + Undo toast, Unmerge), place picker (`PlacePickerSheet.tsx`: saved places by name and position with match badges, place search for new ones, duplicate check before saving, "Add to my places"), `PlaceLinkField.tsx` in the trip editor's Stays and Activities steps, `SaveStudioPlace.tsx` on the Studio place sheet and Map Discover (keeps the pack id and Wikidata id), `hooks/usePlaces.ts`; `placeId` on `Accommodation`, `Activity`, `LocationEntry` types; UI decision 359. Route stops (`LocationEntry`) are not linkable from the UI yet (their editor is the route planner): left for 3c with the backfill.
Checks (2026-12-07): `npx tsc --noEmit` clean; `npm run lint:tokens` 227 files clean; `npm test` 916 passed; backend 420 pass, 1 skipped; `npx vite build` OK; e2e `npx playwright test` 74 passed (new `golden/places.spec.ts`, desktop + phone); axe (wcag2a/aa) on the Places tab with the place sheet open: phone light/dark no violations, desktop only the existing top-nav link contrast findings (not from this slice). Screenshots checked on desktop and phone.

*Slice 3c progress (2026-12-07, local branch `feat/wg-03c-places-backfill`, stacked on 3b, not pushed).* Built: `utils/placeBackfill.ts` (pure: `backfillItems` collects the member's own trip activities and route stops with a position and their Studio draft places, skipping anything linked or already saved; `backfillProposals` groups the same place across trips/drafts and matches each group against saved places as link / review / new; `applyLinks` sets `placeId` only on chosen items); `components/new/places/BackfillSheet.tsx` (review sheet, UI decision 360); route stops keep their `placeId` when the route is edited (`compileRoute`); entry points on the Places tab. Stops are linked through the review (the route planner has no per-stop editor). Export to the trip interchange leaves `placeId` out (explicit field lists, checked in `exportTrip`); a re-import changes only `IMPORT_FIELDS`, so links survive it.
Checks (2026-12-07): `npx tsc --noEmit` clean; `npm run lint:tokens` 228 files clean; `npm test` 116 files / 921 tests passed (new `placeBackfill.test.ts`, route-stop link test); backend 420 pass, 1 skipped; `npx vite build` OK; e2e 76 passed (new backfill test, desktop + phone); axe on the open review sheet: phone none, desktop only the existing top-nav link contrast.
Remaining for WG-03 item 6: no load test of the screens with thousands of places (server queries use the D-16 B-tree; the Places tab renders the whole list without paging, fine at household scale, revisit past ~2,000 places).

#### WG-04 — Visits & smart collections (P02, P03)

**Reuse:** Atlas wishlist, visit dates, source tracking and Studio draft collection. Preserve existing inferred country/city history without promoting it to falsely confirmed POI visits.

- [x] Create member-scoped visit records with confirmed/unconfirmed distinction, date/time and timezone precision, optional itinerary/place links, ratings and notes. Support repeats and independent visits; distinguish actual from planned, skipped/canceled states. *(4a: `visitCore.mjs`, owner-only `visits`, D-18; unconfirmed and planned are derived from linked trip items, not stored)*
- [x] Provide quick confirm/edit/remove flows, visit timeline and per-place personal history; preserve attribution for historical/inferred data and manual overrides. *(4b: "Did you go?" on the Visits view, place sheet and trip page; Add/Edit visit with Undo on remove; `source` manual/trip on each visit; Atlas country/city history untouched)*
- [x] Add named manual collections and smart collections with versioned, validated filter criteria (categories, tags, country, visited state, season, distance and other available fields). Dynamic membership must not create duplicates. *(4a/4c: `collectionCore.mjs`, rule `v: 1`; "season" is the month(s) a place was visited, since places carry no season data; membership computed on read)*
- [x] Integrate save/collection actions into Studio, Atlas and itinerary; allow collections to supply candidate places to the planner, not become separate trip records. *(4c: Atlas Places tab and place sheet; trip item linking "From a collection"; Studio "Add from a collection" adds pack places to the draft as Saved)*
- [x] Test cross-member access, repeat visits, cancellations, deleted/merged places, import/migration and recalculation. Date passing alone cannot confirm a new POI visit. *(`visitCore.test.js`, `api/visits.test.js`, `visitsLocal.test.ts`, `collectionStudio.test.ts`, e2e `visits.spec.ts` + `collections.spec.ts`; places cannot be deleted (WG-03), merges followed both ways; backup/restore round trip; interchange format unchanged)*

**Acceptance:** A user can save one place, put it into manual/dynamic collections, visit twice on different trips, rate each visit, and retain correct results after edits or catalog updates.

**Investigation and plan (2026-12-07, GitHub `main` `8037f7a`; approved 2026-12-07 23:07 UTC with decisions (1)–(4) as recommended, slices built one after another without a check-in between them, each with its own tests):**

*What exists today.* No record says "I was at this place". Evidence of travel is spread over: Atlas `visited` rows (country/city level, one `visitDate`, inferred from trips or entered by hand, `excluded` flag for cleared countries); trip activities, stays and stops (planned items with a date and `plan.bookingStatus`, now optionally linked by `placeId` after WG-03, but no done/skipped state); `saved_places` (one personal note, tags and a single rating per place, WG-03); Studio drafts (a per-draft "collection tray" of pack places with states, and "Been here" by visited cities within 20 km); the Atlas wishlist, which is a country/city residence status, not a list of places. The Places tab filters only by category, "mine" and name.

*Proposed design (follows C-01, C-02, R-D05, D-16, D-17).*
- **Visits** (`visits`, a standard owner-only `(id, data)` collection like `saved_places`, admins not exempt): `id` `visit-<uuid>`, `placeId` (required), `outcome` `visited` | `skipped` | `canceled`, `date` with `precision` `day` | `month` | `year` (optional `time` and the place's IANA `timezone` when precision is a day), optional `tripId` + `itemId` (the linked activity/stop/stay), `rating` 1–5, `note`, `source` `manual` | `trip` (provenance). Several visits per place are normal (repeats); one per member per trip item (re-confirming updates it instead of adding a copy).
- **Planned and unconfirmed are derived, never stored.** A trip item linked to a place is "planned" before its date and "Did you go?" after it, computed when shown. Only the member's own action writes a visit, so a date passing can never confirm a POI visit, and Atlas country/city history stays as it is (it is not promoted to POI visits; it is shown as "inferred from trips" where useful).
- **Collections** (`collections`, owner-only): `id` `collection-<uuid>`, `name`, `kind` `manual` | `smart`. Manual: an ordered `placeIds` list (deduplicated on save). Smart: a versioned rule `{ v: 1, match: 'all' | 'any', conditions: [...] }` with fields category, my tags, country, my state (saved / visited / not visited yet / skipped), visited in month(s), my rating at least N, within N km of a place or point. Rules are validated (unknown field or version rejected) and evaluated by a pure shared core `backend_files/places/collectionCore.mjs` (+ `.d.mts`, server, app, local mode); membership is computed when read, never stored, so it cannot duplicate and follows edits, merges and catalog updates.
- **Merged places:** a visit or collection entry pointing at a merged place counts for the place it was merged into (via `mergedInto`); unmerge gives it back. Places still cannot be deleted (WG-03), so nothing dangles.
- **API:** generic collection routes for `visits` and `collections` (versioned writes, `RECORD_RULES` validation, `OWNERSHIP` owner-only), plus `GET /api/collections/:id/places` (resolved membership). Backup/restore/wipe include both; local mode stores them through the same cores. No change to existing tables or rows; no migration beyond adding the two collections.
- **UI:** place sheet gains "My visits" (add, edit, remove, rate each visit; "Did you go?" for past linked trip items with Yes / Skipped / Not this time). Places tab gains a **Visits** view (timeline by year, filter by outcome) and a **Collections** view (list, manual add/remove/reorder, smart rule editor with a live count). "Add to collection" on the place sheet and in the place picker. Trip page: on a past linked activity, a small "Did you go?" action. Studio: "Add from a collection" in the draft tray adds the collection's places that this pack knows (places with a `studio:<pack>:` provider id); others are listed as not in this pack. Collections never become trips. Phone: same views with sheets. Reuses `RpSheet`, `RpChip`, `RpEmpty`, the Atlas map.

*Slices (each its own PR with tests and a check-in).* **4a** cores (`visitCore` checks inside `placeCore` or its own file, `collectionCore`), collections in `RECORD_RULES`/`OWNERSHIP`, routes, backup/restore, local mode, unit + API tests. **4b** visits UI (place sheet history, "Did you go?", Visits timeline, trip page action), e2e desktop + phone. **4c** collections UI (manual and smart, rule editor, save-to-collection actions, Studio "Add from a collection"), e2e.

*Out of scope.* Sharing collections with the household or by link, automatic visit detection from GPS or Dawarich (WG-20), journal entries and photos on visits (WG-18), regional Atlas (WG-23), changing the Atlas wishlist (stays country/city), live-trip check-ins (WG-14).

*Risks.* Rule language growth: kept to a fixed, versioned field list. Two ratings (overall on the saved place, per visit): the place sheet shows both clearly; the overall one stays the member's choice, not an average. Timezones: day precision stores a local date plus the place's timezone, never a UTC timestamp.

*Tests and acceptance.* Unit: rule validation and evaluation (each field, all/any, distance across 180°, merged places, empty rule), visit checks, "Did you go?" derivation (past vs future, already answered, date alone never confirms). API: owner-only for visits and collections (another member and an admin get 404/403), repeat visits, one visit per trip item, canceled/skipped, merge/unmerge with visits and manual collections, backup round trip, pg-mem and real Postgres. e2e: save a place, add it to a manual and a smart collection, record two visits on two trips with different ratings, edit a place and see smart membership follow, phone layout. Checks as WG-03 (tsc, token lint, unit, backend, build, e2e, axe on new screens).

*Decisions needed.* (1) Store only what happened (visited/skipped/canceled) and derive "planned" and "Did you go?" from linked trip items (recommended), or also store unconfirmed visit records. (2) Collections personal to each member for now (recommended), or shareable with the household in this package. (3) Smart rule fields v1 as listed above (recommended), or a shorter list. (4) Build in slices 4a → 4b → 4c with a check-in after each (recommended), or one PR.

*Build (2026-12-07, approved 23:07 UTC; local stacked branches, not pushed).* **4a** `feat/wg-04a-visits` (`34b299e`): `backend_files/places/visitCore.mjs` and `collectionCore.mjs` (+ `.d.mts`), owner-only `visits` and `collections` collections (records.js rules and OWNERSHIP, one visit per member per trip item with a 409 that names the existing visit, also on edit), `GET /api/collections/:id/places`, schema/indexes, backup/restore/wipe, dev local mode, D-18. **4b** `feat/wg-04b-visits-ui` (`48bf1be`): `usePlaces` loads visits, collections and the merged places they point at; Visits view, `VisitSheet`, `VisitPrompt`, place sheet "My visits", `TripVisitPrompts` on the trip Itinerary tab; UI decision 361. **4c** `feat/wg-04c-collections-ui`: Collections view, `CollectionSheet` (list editor and rule editor with live count), place sheet "My collections", picker "From a collection", Studio `AddFromCollectionSheet` + `utils/collectionStudio.ts`; UI decision 362.
Refinements against the plan: none in scope. "Season" in the smart rules is the month a place was visited (places carry no season data); the place picker shows collections only when linking a trip item, not when saving a new place; Studio "Add from a collection" has unit tests but no e2e (the e2e suite installs no Studio pack).
Checks (2026-12-07, at 4c): `npx tsc --noEmit` clean; `npm run lint:tokens` 237 files clean; `npm test` 118 files / 925 passed; backend 435 tests, 434 pass, 1 skipped on pg-mem and 435/435 on a local `postgres:15-alpine`; `npx vite build` OK; e2e 86 passed (new `visits.spec.ts`, `collections.spec.ts`, desktop + phone); axe (wcag2a/aa) on the Visits view, place sheet, visit sheet, smart collection sheet and trip page, light and dark: phone none on the new screens (the trip page's existing header text contrast only), desktop only the existing top-nav link contrast.

#### WG-05 — Universal place capture (P04)

**Reuse:** Existing place search, route imports and structured import previews.

- [x] Support map share links (Google Maps and Apple Maps where feasible), decimal/DMS coordinates, Plus Codes with required locality, batch place names, CSV and KML/KMZ. Accept supported share URLs/coordinates without scraping protected content; unsupported links fail clearly.
- [x] Design safe server-side resolution: scheme/host allowlists, redirect limits, DNS/private-IP protections, file parsing limits and no credentials in requests. Do not confuse geographic coordinates or infer an unverified place.
- [x] Import with source provenance, preview, deduplication, user choices for ambiguous matches and transactional commit or documented partial result behavior.
- [x] Add mobile share-target or copy/paste entry when platform support permits, with clear fallback. Reuse existing place picker and import patterns.
- [x] Test malformed links, unsafe archive entries, invalid coordinates, empty rows, same-name places, repeated imports and partial upstream failure.

**Acceptance:** A supported shared map link or list of locations can be saved into the canonical library/collection with correct references; repeating the import cannot create duplicates.

**Investigation and plan (2026-12-08, GitHub `main` `012f985`, after Flights 2.0 #176; READY, awaiting approval):**

*What exists today.* Places are saved one at a time through the place picker (WG-03), from a geocoder search, a trip item's position or a Studio/Map result. `services/geocoding.ts` `normalizeGoogleMapsLocation` pulls a place *name* out of a Google Maps link for trip fields (no coordinates, no short links, no Apple Maps). No coordinate parser (decimal/DMS), no Plus Code support, no CSV/KML/KMZ place import (KML is only written, by `utils/mapExports.ts`). Zip reading exists (`utils/zipEntries.ts`, `services/zipReader.ts`, D-12) and `fflate` is a dependency. The page CSP stops the browser from fetching other sites, so short links (`maps.app.goo.gl`) can only be expanded on the server. `public/manifest.json` has no `share_target`. Collections (WG-04) can receive places.

*Proposed design (follows C-01, C-07, D-14, D-16, D-17).*
- **Shared core** `backend_files/places/captureCore.mjs` (+ `.d.mts`, pure, used by the server, the app and tests): `parseCoordinates` (decimal and DMS, N/S/E/W letters or signs, comma/space separated; always latitude first unless the letters say otherwise; out-of-range or ambiguous input is refused, never swapped); `decodePlusCode` / `recoverPlusCode` (full Open Location Codes decoded; a short code needs a locality, geocoded first, then recovered to the nearest match, per the published algorithm, written here, no new dependency); `parseMapLink` for Google Maps (`@lat,lng`, `!3d…!4d…`, `?q=lat,lng`, `?q=`/`/place/Name`, `query_place_id` → a `google` place id ref), Apple Maps (`ll=`, `q=`, `address=`, `coordinate=`), OpenStreetMap (`mlat/mlon`, `#map=`) and `geo:` URIs, each returning name, position and provider refs it can read from the URL itself; anything else is "not a supported link". `parsePlaceCsv` (RFC 4180 quotes, header detection for name, lat/lon, address, category, note, tags; ≤ 2,000 rows) and `parseKml` (Placemark name, description and Point only; a document with a DOCTYPE or entity is refused; ≤ 5 MB text).
- **KMZ** unzipped in the browser with the existing zip reader: only the first `.kml` entry is read, entries over 10 MB or archives over 20 MB or 1,000 entries are refused, nothing is written to disk.
- **Short links** through one server route `POST /api/places/resolve-link`: HTTPS only; start host on an allowlist (`maps.app.goo.gl`, `goo.gl`, `maps.apple.com`, `maps.apple`); `redirect: 'manual'`, at most 5 hops, each `Location` re-checked against the allowlist (adding `www.google.<tld>/maps`, `maps.google.<tld>`); the host's DNS answers must all be public (no loopback, private, link-local or metadata addresses); 5 s timeout, no cookies, no credentials, no request body; only the final URL is returned, never page content (no scraping). Members only, rate-limited.
- **Names** (a pasted list, or CSV rows without coordinates) go through the existing place search one by one (throttled, ≤ 200 per batch); the top candidate is shown with its confidence and other candidates to pick from; low-confidence rows start unchecked. Nothing is guessed silently.
- **Import preview** (one sheet for paste and file): each row with its parsed position or candidates, then WG-03 matching against saved places: `same` → link to it (no new place), `maybe` → the member decides, `new` → create. Optional target: a manual collection (existing or new). Save writes row by row; a row that fails stays listed with its error and can be retried, saved rows stay saved (documented partial result, like the WG-03 backfill). Repeating an import finds every saved row as `same` (provider id or position + name), so it adds nothing.
- **Provenance:** places gain an optional `capture` field `{ kind: 'link' | 'coordinates' | 'pluscode' | 'name' | 'csv' | 'kml', at, file? }` (validated in `placeProblem`; no new column); provider refs only as ids (D-14: a Google `place_id` may be stored, nothing else from Google).
- **Share target:** `manifest.json` `share_target` (GET `/atlas?tab=places&capture=1&url=&text=&title=`) opens the capture sheet prefilled where the platform supports it (Android Chrome, desktop Chrome/Edge installed app); elsewhere (iOS Safari) "Paste a link" with the clipboard button is the fallback, said in the sheet.
- **UI:** "Add places" on the Places tab (beside "Save a place") opens the capture sheet: Paste (link, coordinates, Plus Code, or one name per line) and File (CSV, KML, KMZ). Reuses `RpSheet`, the picker's row style and the backfill grouping.

*Slices.* **5a** core parsers + `resolve-link` route + `capture` field, unit and API tests (malformed links, redirect to a disallowed host, private-IP host, loop/too many hops, timeouts, DMS/decimal edge cases, Plus Code full/short, CSV quoting/empty rows, KML with DOCTYPE, oversized input). **5b** capture sheet: paste and file import, preview, matching, collection target, partial-failure retry; e2e desktop + phone (with a stubbed short-link resolver). **5c** share target in the manifest + prefilled sheet, docs; e2e for the prefilled route.

*Out of scope.* Scraping place pages, Google/Apple API lookups (WG-06), GPX/GeoJSON import (activities already import GPX), Takeout "Saved places" JSON (could follow as a small add-on), syncing lists from Google or Apple.

*Risks.* Map link formats change: parsing is tolerant and unknown forms fail clearly; tests pin the known forms. Google terms: only what the shared URL itself holds is read; a `place_id` is the only Google identifier stored (D-14). SSRF through the resolver: allowlist per hop, DNS check, no body read, timeouts (tested). Geocoder limits on long name lists: throttled and capped.

*Tests and acceptance.* As in the checklist: unit (core), API (resolver safety, `capture` validation, repeated import idempotence through the existing places API), e2e (paste a Google link with coordinates → saved into a collection; import a CSV twice → second run adds nothing; a malformed link fails clearly). Checks: tsc, token lint, unit, backend (pg-mem + Postgres), build, e2e, axe on the new sheet.

*Decisions needed.* (1) Expand short links on the server with the allowlisted resolver (recommended), or accept only links that already contain coordinates or a name. (2) Record capture provenance on the place (`capture` field, recommended), or not at all. (3) Name lists: top candidate pre-selected only when confident, otherwise the member picks (recommended), or always pick by hand. (4) Build 5a → 5b → 5c continuously with tests per slice like WG-04 (recommended), or with a check-in after each slice.

**Build (2026-12-08, approved 09:57 UTC: "Approve all four recommendations"; decision D-19; UI decision 363):**
- *5a* `backend_files/places/captureCore.mjs` (+ `.d.mts`): coordinates (decimal, letters, DMS/DM; contradictory or out-of-range input refused, never swapped), Plus Codes (encode, decode, recover nearest; checked against the Open Location Code project's published decoding, encoding, short-code and validity data: 464 vectors, 0 differences; a sample is in the unit tests), Google/Apple/OSM/`geo:` links (pin vs map-view positions, Google `place_id` only), pasted text, CSV (RFC 4180, delimiter and header detection, saved-list exports with URL columns), KML (points only, DOCTYPE/entities refused, folders become tags), batch dedupe, `captureProblem`. `places/linkResolver.js`: `POST /api/places/resolve-link` (members, 20/min each; HTTPS allowlist checked per hop, public-address check inside the connection's own DNS lookup, ≤ 5 redirects, 5 s, no cookies or body, returns only the final URL). `placeProblem` validates `capture`.
- *5b* `utils/placeCapture.ts` + `services/placeCapture.ts` + `CaptureSheet.tsx`: **Add places** on the Places tab (and the empty state): paste or file (CSV/TSV, KML, KMZ via the existing zip reader with 20 MB / 1,000 entries / 10 MB-entry limits, text lists); short links expanded on the server, short Plus Codes recovered near their geocoded town, names searched one at a time (300 ms apart, ≤ 200) and pre-chosen only when one result clearly fits; review grouped Needs you / Already saved / New places / Could not be read; optional "add to my places" (notes and tags from the file on the member's own record) and a manual collection (existing or new, one update at the end); row-by-row save with `capture` provenance, failed rows kept with their error and retried without duplicates.
- *5c* manifest `share_target` (GET `/atlas` with title/text/url) opens Places with the sheet already reading what was shared (after places load), then clears the address; iOS keeps paste + clipboard. Place details show "Added: From a CSV file (x.csv) · date".

**Checks (2026-12-08, on `feat/wg-05c-share-target`):** `npx tsc --noEmit` clean; `npm run lint:tokens` 248 files clean; `npx vitest run` 139 files / 1,044 tests pass (new: `tests/unit/placeCapture.test.ts` 15); backend `npm test` 492 pass + 1 skipped on pg-mem, 493/493 on PostgreSQL 15 (new: `test/captureCore.test.js` 18, `test/linkResolver.test.js` 8 with a fake network, `test/api/capture.test.js` 6); e2e full suite 93 of 94 passed on the first run, the one failure (`auth/routes.spec.ts` mobile "/flights-new is replaced by /flights", a route this package does not touch) passed when its file was run again (42/42); `golden/capture.spec.ts` 8/8 (desktop + phone: short link → place in a new collection, CSV imported twice adds nothing, foreign link and bad coordinates fail clearly, share target); production build passes (e2e build step). axe (WCAG 2 A/AA) on the review sheet: phone clean; desktop reports only the existing top-navigation contrast behind the sheet's overlay, nothing in the sheet.

**Acceptance status:** a supported shared map link or a list/file of places is saved into the library and, if chosen, a collection, with provenance; repeating an import links to the saved places instead of adding (unit, API and e2e tests). Gaps: real Google/Apple short links were not followed from here (the container cannot reach them; the resolver is tested with a fake network), so the first real share should be tried on the deployed app; geocoder results for name lists depend on the existing search chain.

### Phase 3 — Travel discovery engine

#### WG-06 — Multi-provider discovery engine (P05)

**Reuse:** `services/placeSearch.ts`, geocoding chain, WanderEngine, catalog packs and source registry. Keep installed packs as an offline, deterministic knowledge source. Do not build an independent competing planner.

- [x] Define normalized POI and enrichment interfaces, provider capability registry, query contexts, error/availability states, source-level IDs and per-field provenance (retrieved date, source, license, confidence, permitted persistence).
- [~] Reuse current Open-Meteo/Photon/Nominatim search as applicable; extend discovery and curated knowledge through Wikivoyage, Wikidata, OSM and regional Overture extracts first. Evaluate optional Geoapify/OpenTripMap and existing Studio commercial-provider plans under approved terms; don't register or purchase services without permission.
- [~] Choose providers on measurable coverage, relevance, latency, license, cost, cacheability and usefulness for hidden gems; use regionally diverse test cases. Hosted TREK API is not assumed to be available to third-party apps.
- [x] Implement backend-mediated queries, quotas, TTLs, caching where permitted, retry/backoff, fallback, partial results and attribution. Honor OSM/ODbL and other source-specific terms and separation where needed; no unlicensed content copying or prohibited bulk caching.
- [x] Match results against canonical identities; preserve editorial tags and explain ranking. Distinguish iconic/highlight/standard/hidden gem and actual experience concepts from ordinary POIs; unknown remains unknown. Do not manufacture popularity, opening hours, ratings or prices.
- [x] Connect search/enrichment to Studio and Places Library. External data enriches the existing catalog without modifying the deterministic pack contract or requiring live APIs for installed packs.
- [x] Test provider outages, quota exhaustion, duplicates, language/region ambiguity, attribution, stale data and pack-only mode. Benchmark before importing global-scale datasets; regional packs/on-demand extracts first.

**Acceptance:** A destination can produce useful multi-source results, save/merge them with canonical IDs, explain provenance and remain usable if one or all live providers fail. No mandatory paid API or AI.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08, on WG-01's branch; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* Three separate places of outside data: the app's geocoding chain (`services/placeSearch.ts`: Photon, Nominatim, Open-Meteo; names to positions, not discovery); Studio's keyed providers (D-14: Tripadvisor, Google, Wikipedia summary, live per pack place) and open sources (D-15: Wikivoyage, OSM tags by Wikidata id, Commons, …, per destination). Packs carry editorial priorities (iconic/highlight/standard/hidden gem with a reason). Map 2.0's discovery sheet filters pack places client-side. Nothing answered "what is worth seeing around here" across sources, and nothing joined outside results to the places library.

*Design (D-21).* One server route `GET /api/discover` (`backend_files/discovery/`): library places (WG-03 `placesNear`) and pack places (catalog bbox) always; OpenStreetMap via Overpass (named tourism/historic/leisure/natural POIs, places of worship only with a Wikidata id) and Wikipedia geosearch (titles, positions, Wikidata ids) only with `live=`. A registry states each source's licence, credit, what a saved place keeps, cache hours and daily quota. The merge groups by shared ids or the WG-03 matcher, lists every source, keeps facts as the source's own, and explains the rank in words; tiers only from pack editors. Saving asks the matcher, then makes a library place with ids and `capture.kind = 'discovery'`. Token scope `places:read`; OpenAPI entry. UI: Discover nearby sheet from the Places tab, a place, and a Studio destination.

*Choices made under the standing authorization:* (1) OSM and Wikipedia as the first live sources (free, open licences, no key); Geoapify/OpenTripMap/Overture not added (keys, terms, or a bulk import); (2) live only on a button press, like D-14; (3) no import of regional extracts in this package (benchmark first, D-16 triggers); (4) nothing from live sources stored until a member saves, and then only name, position, category and ids.

**Build (2026-12-08):** `backend_files/discovery/discoveryCore.mjs` (+ `.d.mts`), `discovery/discovery.js`; `places/routes.js` exports `placesNear`; `captureCore.mjs` capture kind `discovery`; `server.js` route; `platform/apiCore.mjs` + `openapi.js` (`GET /api/discover`, `places:read`); app `services/discovery.ts`, `utils/discovery.ts`, `components/new/places/DiscoverSheet.tsx`, `StudioDiscover.tsx`, `PlacesPanel.tsx`, `PlaceSheet.tsx`, `placeUi.ts`, `views/new/AtlasNew.tsx`, `views/new/StudioNew.tsx`.

**Checks:** see the execution log entry "WG-06 — planned, built, IN_REVIEW".

**Acceptance status:** multi-source results around any point (library + packs offline; OSM + Wikipedia on request), merged with canonical ids, provenance and reasons per result, usable when one or all live sources fail (tested with a fake network, and in e2e where outside hosts are blocked). Not done in this package: Wikivoyage/Wikidata as discovery sources (Wikivoyage stays the destination guide), regional Overture/OSM extracts and a provider benchmark on real regions (the container cannot reach the live services; first real answers will be seen on the NAS), Geoapify/OpenTripMap (need keys and agreed terms).

#### WG-07 — Nearby & route corridor discovery (P06)

**Reuse:** WG-06, spatial decision, existing road/rail/walking routing, map components. The existing flight corridor aggregation is not a tourist-POI corridor engine.

- [~] Support point/radius, current map viewport and route geometry/corridor queries; filter by category, tags, saved/visited state and practical suitability where data exists.
- [x] Use geographic distance or buffer to shortlist candidates; compute actual routed detour time/distance where supported, clearly distinguishing estimates and unavailable results. Cap expensive requests and cache appropriately.
- [~] Present results with place source, distance/detour, visit duration, confidence and one-action save/add-to-day. Consider opening hours/season only when verified or explicitly estimated.
- [~] Test long routes, antimeridian, dense cities, sparse destinations, duplicate results and missing routes. Ensure fair-use and rate limits.

**Acceptance:** Users can discover places near a hotel, inside a map area and along a road route; actual detours are distinguished from straight-line proximity, and additions reuse existing trip records.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* WG-06's `GET /api/discover` (point + radius, four sources). Map 2.0's discovery sheet (`MapDiscoverySheet.tsx`, `utils/mapDiscovery.ts`) filtered pack places in the browser by viewport, radius and "along selected route", with planar distance in degrees and no detours; its corridor used `collectRoutePoints`, an unordered point cloud meant for bounds. The route store (`routeStore.js`) resolves road/rail/sea legs once, stores them in `cached_routes`, queues misses and answers `pending`; Trip Studio's planner already reads it with `resolveMany`.

*Design (D-22).* `POST /api/discover/area` with point, box or route areas; spherical shortlist (geoCore); live OSM along short routes with a linestring `around`; routed detours for the first 8 results from the route store, `pending` polled by the app; the Discover sheet gains map-view and route modes, Walking times, Not visited yet, route order and "add to a trip day"; the Map page opens it for the view or the selected route. The old client corridor now measures on the sphere (`pointLineM`).

*Choices made under the standing authorization:* (1) detours only for the first 8 results and only for road legs (car), walking times only near a point (fair use of public routers; the store caches for 180 days); (2) detour measured on a local stretch of the route (max(5 km, 3 × offset) either side), not the whole trip, so one detour is one short pair of routes; (3) Wikipedia is not asked along routes (its API is point-only), OSM only for routes ≤ 300 km and buffers ≤ 2 km; (4) an addition is a candidate activity linked by `placeId`, never a booked item; (5) the Studio pack sheet stays as it is (its own filters), with the all-sources search added on top.

**Build (2026-12-08):** `backend_files/discovery/discoveryCore.mjs` (+ `.d.mts`: `readArea`, `lineBoxes`, `lineLocate`, `pointAlong`, `detourAnchors`, `readDetour`, `readRouted`, `overpassLineQuery`, `boxContains`, `AREA_LIMITS`), `discovery/discovery.js` (`discoverArea`, POST route; GET now runs through it), `server.js` (route store passed in), `platform/apiCore.mjs` + `openapi.js` (`POST /api/discover/area`, `DiscoveryAreaQuery`); app `services/discovery.ts` (`discoverArea`), `utils/discovery.ts` (`viewToBox`, `detourText`, `routedText`, `tripDays`, `addResultToTrip`), `components/new/places/DiscoverSheet.tsx`, `components/new/map/MapAreaDiscover.tsx`, `MapDiscoverySheet.tsx`, `utils/mapDiscovery.ts` (`routeLineOf`, `routeDetourProfile`, spherical corridor), `views/new/MapNew.tsx`.

**Checks:** see the execution log entry "WG-07 — planned, built, IN_REVIEW".

**Acceptance status:** places near a hotel (with routed walking times), inside a map view and along a road route, from library, packs and (on request, within limits) OpenStreetMap and Wikipedia; routed detours shown apart from straight-line distance, with "pending", "no route" and "not available" kept distinct; additions are linked candidate activities on an existing trip. Not done: tag and "practical suitability" filters beyond category and visited state (no such data in the sources yet); confidence per result beyond sources and reasons; opening hours are shown only as OSM's raw text (no season logic); dense-city and sparse-destination behaviour measured only with made-up data (the container cannot reach Overpass or the routers, so real answers will first be seen on the NAS); detours for rail and sea legs.

#### WG-29 — Build Trip Studio packs in the app (added 2026-12-08)

**Reuse:** Trip Studio pack format and installer (`packCore.mjs`, `/api/studio/packs`), `tools/trip-studio/build_pack.mjs`, `fetchUpstream` with host gates, `jobs.js`, WG-06 Discover sources and Overpass handling, StudioMap.

**Why:** packs were built offline from a hand-written `curated.json` and snapshots fetched by hand. The user asked for the app to build them itself from the sources it already uses, including region packs across several countries. Compared with AdventureLog (live Google Places topped up with Overpass, scored per request, nothing stored): WG-06 Discover already plays that role; packs add a stable, reviewed set with durations, nights, day trips, climate and seasons that the planner needs.

- [x] PR 1: one builder core (`tripStudio/packBuildCore.mjs`) for the command line and the server; destinations may carry their own country and time zone (region packs); estimates may carry `basis: "rule"` with a rule id; the bundled packs rebuild byte-identical.
- [x] PR 2: selection rules (`packRulesCore.mjs`: destinations from Wikivoyage "Cities"/"Other destinations" or Wikidata population, places from Wikivoyage See/Do listings with Wikidata ids plus nearby Wikidata items, ranked by language links and OSM notability; categories, durations, nights, priority, day trips by fixed tables) and source fetchers (`packSources.js`) tested on made-up recorded answers.
- [x] PR 3: build job (one at a time, progress, cancel, Open-Meteo spaced), admin-only `studio_pack_drafts` table (in backups), draft API (build, read, edit overlay, rebuild, publish through the existing installer, delete).
- [x] PR 4: admin screens: Build a pack (country or Wikivoyage region), review with map (switch off, add by Wikidata id, edit nights/durations/priority/summary, add a season window), publish, rebuild with a list of changes; "Estimated by rule" labels.
- [x] PR 5: Discover ranking with an OSM notability score (Wikidata/Wikipedia link, website, hours, photos, distance) and a 2-minute cooldown for a failing Overpass mirror.

**Acceptance:** an admin builds, reviews and publishes a pack for a country or a multi-country region without files or the command line; every pick and estimate names its rule or source; facts no source gives (prices, crowds, festival dates) stay empty unless the admin adds them with a source; edits survive a rebuild; the bundled packs still rebuild byte-identical; tests use made-up data only.

**Decisions (the user, 2026-12-08):** summaries from Wikidata's description, rewritable in review (A); tracked here as WG-29 (A); region packs in scope (B); five PRs merged one by one under the standing authorization (A, with the Discover PR added on the user's go).

#### WG-30 — Close the remaining gaps (added 2026-12-08)

**Why:** the user asked to close the gaps left open by the finished packages before testing: no heritage data for the heritage stamp (WG-24) and no file storage (C-06, R-D06, B-02).

- [x] PR 1: heritage designations on places from Wikidata P1435 (`places/heritageCore.mjs`, `POST /api/places/heritage`, read on request, only Wikidata ids sent, 30-day reuse, carried by merges), stamps Heritage hunter and World Heritage, "Check on Wikidata" in the Achievements sheet (UI decision 379).
- [x] PR 2: attachment storage (C-06): `attachments` table, files in `ATTACHMENTS_DIR` (a mounted folder) by `storage_key`, size and type allow-lists, sniffed type, checksum, owner-only download, deleted with their entity, not in backups unless chosen.
- [x] PR 3: use it: booking originals on import (WG-09), workout originals (WG-21), ticket files in Travel mode and offline copies (WG-14/15), journal photos (WG-18).

**Acceptance:** heritage stamps count only designations Wikidata lists for places the member went to; files are private to the member who added them (fellow travellers and admins included: each traveller keeps their own tickets, and a boarding pass names its passenger), bounded, checksum-backed, downloadable only through authorized routes, deleted with their entity, and kept out of backups unless chosen.

### Phase 4 — Advanced trip planning

#### WG-08 — Map-first planning workspace (T01)

**Reuse:** TripNew, TripMapPanel, TripCanvas, RoutePlanner, StudioMap and existing trip editor.

- [x] Compare existing map/itinerary interactions and select a coherent view within the current trip or Studio workflow; no competing itinerary data model.
- [~] Desktop: coordinated itinerary/day panel, map and discovery/detail panel, with responsive/resizable layout where useful. Mobile: map plus accessible bottom sheet, not a squeezed desktop grid.
- [~] Implement two-way selection, day filtering, visible routes, map-based place creation, contextual nearby/corridor discovery, drag/drop or keyboard alternatives, and add saved places to an itinerary day.
- [~] Display route estimates, locks, unscheduled items and proposal/conflict states through existing components. Reuse Canvas/Route Planner; navigation and edits remain consistent across views.
- [~] Test editing from both views, unsaved changes, mobile/touch, keyboard, large itineraries, map loading and provider failures.

**Acceptance:** Planning a day from the map requires no redundant re-entry; edits appear consistently in ordinary itinerary, Canvas, routes and bookings.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* The trip page has Itinerary (day list), Canvas (day grid with drag between days, D: decision §8), Route (RoutePlanner: legs and stops) and a still header map (TripHeroMap, not interactive). The Map page shows all trips and, since WG-07, discovery in a view or along a route, but cannot put a place on a trip day. Nothing let a member plan a day while looking at a map.

*Design (D-23).* A new trip tab **Map** (`TripPlanMap.tsx`): the day's items from `buildDays` beside a MapLibre map (the StudioMap pattern: app basemap, fallback style when tiles fail, cooperative gestures on touch). Two-way selection (row → map eases; pin → row selected and scrolled). Day chips incl. Ideas. Changes are trip activities through the page's `patch` + Undo: move to a day (select per row), pin a place (click or map middle), saved places near the trip, Discover around the selection (preset to this trip and day). Locks: booked/paid items cannot move here. Legs show stored duration/distance; "Plan this route" opens Route.

*Choices made under the standing authorization:* (1) inside the trip page, not the global Map page (one trip, no target ambiguity); (2) a day select per row as the keyboard alternative to dragging (drag stays on Canvas); (3) no resizable split (fixed list column) and a sheet-like panel on phones rather than a draggable bottom sheet (accessible, no gesture conflicts with the map); (4) pinned places get no reverse-geocoded name (the member names them; no outside call); (5) booked items are read-only here until WG-10's proposal framework.

**Build (2026-12-08):** `utils/tripPlanMap.ts`, `components/new/trip/TripPlanMap.tsx`, `views/new/TripNew.tsx` (tab), `components/new/places/DiscoverSheet.tsx` (`addDefaults`, `onSaveTrip`).

**Checks:** see the execution log entry "WG-08 — planned, built, IN_REVIEW".

**Acceptance status:** a day can be planned from the map without re-entry (pin, saved place, discovery result, move between days), and the changes are the trip's own activities, so Itinerary, Canvas, Route and Bookings show them (e2e checks the itinerary). Not done: dragging pins on the map, a resizable layout, conflict states beyond booked locks and "idea, not booked" (WG-10), routed estimates between activities of a day (legs show their stored estimates only), a performance check on very large itineraries, and Studio drafts (they keep StudioPlanner and StudioMap).

#### WG-09 — Reservation extraction enhancement (T02)

**Reuse:** Existing deterministic booking parser, `.eml`/HTML/text/PDF import, review, trip matching and undo. Do not replace working extraction by default.

- [x] Build an anonymized test corpus of flights, hotels, trains, ferries, car rentals, events and mixed confirmations, including ambiguous/canceled bookings and multiple languages as relevant.
- [~] Measure the current parser against known expected results; evaluate [KDE KItinerary](https://github.com/KDE/kitinerary) extraction coverage, accuracy, CLI/sidecar/container cost, licensing and security. Decide whether an optional adapter is justified.
- [~] Extend supported inputs to wallet passes and additional ticket formats/barcodes where technically feasible. Preserve existing `.eml`/PDF workflows; identify scanned PDFs or unsupported inputs honestly. No mailbox auto-access or AI requirement.
- [~] Normalize extracted reservations to existing trip entities; preserve unknown fields, review competing results and trip matches, deduplicate re-imports, and keep booked vs candidate distinction.
- [ ] Implement optional original attachment retention using the shared contract; private storage, size/type checks, safe parsing, scoped download, deletion and redacted logs.
- [~] Test false positives, malformed PDFs/archives, ambiguous dates, timezone, cancellation, duplicate imports and partial extraction.

**Acceptance:** An uploaded supported booking becomes a reviewed, correct trip item without duplicate entry; existing tests do not regress. KItinerary is adopted only if the comparison justifies it or an alternative is approved.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* `utils/bookingParser.ts` (schema.org JSON-LD and microdata first, then text readers for flights, trains and stays), `utils/bookingImport.ts` (trip matching, "already in this trip", adopting flights from the log), `BookingImportSheet.tsx` (paste, `.eml`/`.html`/`.txt`/`.mht`/`.pdf` via pdf.js, review, undo). Scanned PDFs already said "has no text to read". No corpus or accuracy figure; schema cancellations dropped silently; cancellation emails read as bookings; English month names only.

*Design (D-24).* A made-up corpus with expected results measured by `tests/unit/bookingCorpus.test.ts` (prints the table), then parser changes driven by its misses; IATA BCBP barcodes; Apple Wallet passes; cancellations counted and shown. KItinerary assessed on paper (licence, runtime, packaging) and left as an optional adapter.

*Choices made under the standing authorization:* (1) no KItinerary sidecar now (Qt runtime, a new container in the owner's deployment, not runnable here to measure); (2) passenger names in barcodes and passes are never kept; (3) a cancellation email never changes the trip by itself: it is reported and the member removes the item (an automatic delete is a destructive step); (4) no original-file retention until the shared attachment contract exists (R-D06); (5) no image barcode decoding (would need a decoder library; the text of a barcode, as scanner apps and Wallet give it, is read).

**Measurement (2026-12-08, `npx vitest run tests/unit/bookingCorpus.test.ts`):** before: 9/16 cases exact, 10/16 bookings found, 4 wrong extras (misses: schema cancellation not counted; German date read as 20 April from "April 2026"; Spanish hotel; train written as station/time lines; cancellation email imported; mixed email took the heading "Hotel" as the name and the previous flight's time; BCBP). After: 16/16 cases, 16/16 bookings, 0 extras; existing parser tests unchanged and passing.

**Build (2026-12-08):** `utils/bookingParser.ts` (months, dates, stay labels, station-line trains, `readBcbp`, `isCancellation`, `cancelled`, Wallet entry, `bookingKey` exported), `utils/walletPass.ts`, `components/new/trips/BookingImportSheet.tsx` (`.pkpass`, per-file parsing with de-duplication, cancellation messages), `tests/fixtures/bookings/corpus.ts`.

**Checks:** see the execution log entry "WG-09 — planned, built, IN_REVIEW".

**Acceptance status:** supported bookings (email, PDF text, Wallet pass, barcode text) become reviewed trip items; re-imports are still recognised as "already in this trip" (unchanged `planItems`); existing tests pass; KItinerary not adopted, with the reason recorded. Not done: original attachment retention (waits for R-D06), image barcode decoding, a measured KItinerary run, real anonymised samples from the owner's mailbox (the corpus is made up in the shapes real ones take), time zones beyond the local times the sources write.

#### WG-10 — Intelligent date shifting & proposal framework (T03)

**Reuse:** Canvas item dragging, `shiftDate`, trip leave rules, Studio locks and interchange diff/undo.

- [x] Define a shared structured change proposal (target IDs, base versions, actions, before/after, reason, conflicts, validation and expiry). Reuse existing preview, batch and undo where suitable; expand batch coverage only as needed.
- [x] Allow whole-trip shifting by relative dates; preserve durations and relative order for flexible items. Fixed/paid/timed reservations remain unchanged until the user resolves them. Do not imply external bookings were actually changed.
- [~] Preview shifted and unchanged items, outside-trip bookings, accommodation gaps, transport sequence, opening hours, season, leave implications and timezone/DST effects. Require explicit user confirmation.
- [x] Atomic version-checked commit, audit history and safe undo that cannot erase intervening edits. No automatic changes to approved leave or real bookings.
- [~] Test zero-day shift, forward/backward shifts, overnight legs, multi-timezone/DST/leap dates, fixed reservation conflicts, stale proposals, rollback and concurrent edits.

**Acceptance:** Flexible itinerary changes are previewed and applied safely, booked items stay protected, and undo is conflict-aware. The proposal contract is usable by WG-17 and WG-27.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* PR #164's `utils/tripShift.ts` (`shiftTrip`, `shiftTransport` dropping flown-day fields, `shiftStay`, `shiftActivity`, `shiftTripPlan`) called from the trip form's save (`hooks/useTripsData.ts` update) behind the toggle "Move the plan N days later too"; `leaveChangesFor` moved linked leave (approved leave re-asked). No locks, preview, conflicts or undo (R-D16). `/api/batch` already saves trips + leave atomically with per-record version checks (REL-005); the client's Undo toast exists; there was no per-trip change history.

*Design (D-25).* `utils/proposal.ts`: the C-04 contract (field-level operations with before/after on the trip or a leave entry, base version, expiry, reasons, conflicts), `validateProposal`, `applyProposal` (adds a `ChangeRecord` to `trip.plan.history`, newest 10), `undoChange` (version-aware: only fields still holding the applied value revert). `utils/tripShift.ts` `planShift`: C-03 `fixedReason`, items with move/keep, leave, and checks before vs after. `ShiftDatesSheet.tsx`: preview, per-item ticks, checks, recent changes with undo. The form no longer shifts; the Trips and trip pages open the preview after a start-date change; the trip page menu has Move dates. `useTripsData` `applyChange` / `undoTripChange` save through one `/api/batch` call.

*Choices made under the standing authorization:* (1) shifting left the form rather than getting locks inside it, so there is one shifter (R-D16); (2) C-03 applied as written, including clock times, with explicit unbooked/tentative plan marks winning, and every fixed row tickable; (3) history kept on the trip (`plan.history`, 10 newest) rather than a new audit table, so it commits atomically with the change and needs no migration; (4) opening hours not checked, since trip items carry none, and the sheet says so instead of guessing; (5) proposal expiry 30 minutes; a newer trip version alone does not block, a changed field does.

**Build (2026-12-08):** `utils/proposal.ts`, `utils/tripShift.ts` (`fixedReason`, `planShift`, `legMinutes`, `zoneOffset`, `editedKeys`, `afterDateChange`), `types.ts` (`ItemPlan.locked`, `TripPlan.history`, `ProposalOperation`, `ChangeRecord`), `hooks/useTripsData.ts` (form update no longer shifts; approved leave no longer follows the trip by itself; `applyChange`, `undoTripChange`), `components/new/trip/ShiftDatesSheet.tsx`, `components/new/trips/TripSheets.tsx` (note instead of toggle), `views/new/TripNew.tsx`, `views/new/TripsNew.tsx`.

**Checks:** see the execution log entry "WG-10 — planned, built, IN_REVIEW".

**Acceptance status:** flexible items are previewed and moved on confirmation; fixed items and approved leave stay unless ticked, with the note that bookings with providers are unchanged; apply is one version-checked batch, refused when a previewed field changed; undo keeps later edits; the contract has no shift-specific fields, so WG-17/WG-27 can produce proposals for it. Not done: opening-hours checks (no hours on trip items), a server-side proposal endpoint (proposals are built and validated in the app; the server checks versions), dragging items with the same contract on Canvas, multi-trip shifts, and e2e of the trip-form path (unit-tested).

#### WG-11 — City Walk Builder (T04)

**Reuse:** canonical POIs, provider discovery, walking route capability and deterministic planner.

- [x] Support themes (historic architecture, photography, street food, hidden gems, gardens, family walks), start/end, available time, walking distance, visit durations and optional locked stops.
- [~] Optimize walking order with actual pedestrian routing where supported; account for hours, seasonal availability, breaks, accessibility and uncertain facts. Never fabricate route metrics.
- [x] Offer route preview, per-stop reasoning, alternatives, total walking vs visit time, map and GPX export if supported.
- [~] Save as ordinary trip activities or a reusable planned walk, with stable place IDs and a review before committing.
- [~] Test too-short time budget, closed stops, disconnected pedestrian routes, inaccessible segments, locked stops and fallback behavior.

**Acceptance:** A user can build a feasible themed walk, inspect its route and time assumptions and add it to an ordinary itinerary without a second trip model.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* WG-06/07 discovery (`GET /api/discover`: library, packs, and on request OSM and Wikipedia, with categories, tiers, OSM tag, raw `opening_hours`, `wheelchair`, pack visit minutes), `saveResult` (link a result to the places library), the route store with a `foot` profile (`/api/proxy/routes/resolve`, cached, `pending` while queued), the Studio planner's opening-day reader, and the WG-08 trip Map tab.

*Design (D-26).* `utils/cityWalk.ts` (themes, fit, greedy selection + 2-opt, budgets with breaks, alternatives, routed legs, clock times, activities, GPX), `services/discovery.ts` `resolveRoutes`, `components/new/trip/CityWalkSheet.tsx`, and a walk overlay on the Map tab's map.

*Choices made under the standing authorization:* (1) no stored "planned walk" type: a walk becomes ordinary activities (the roadmap's either/or; avoids a second model); (2) order by straight-line estimate, then route each leg, rather than optimising on routed times (public router fair use; one request per leg, cached); (3) routed legs use the router's distance at the walker's 4.5 km/h, not the router's own time; (4) live OSM/Wikipedia only on the member's request, as in WG-06; (5) "seasonal availability" is covered only by OSM opening days on the walk's date (no other seasonal data exists in the sources).

**Build (2026-12-08):** `utils/cityWalk.ts`, `components/new/trip/CityWalkSheet.tsx`, `components/new/trip/TripPlanMap.tsx` ("Plan a walk", walk overlay), `services/discovery.ts` (`resolveRoutes`).

**Checks:** see the execution log entry "WG-11 — planned, built, IN_REVIEW".

**Acceptance status:** a themed walk within time and distance, with per-stop reasons, alternatives, walking vs visit time, estimates and assumptions labelled, a map preview and GPX, added to a day as ordinary unbooked activities linked to library places after the member reviews the list. Not done: optimising order on routed times; hour-level opening checks (day-level only); accessibility beyond OSM's `wheelchair` tag on places (no data on path segments, so inaccessible segments are not detected); disconnected pedestrian routes show as "no route" legs that stay estimates rather than being re-planned; a reusable stored walk; real-router results (the container cannot reach the routers, so only estimates were seen here).

#### WG-12 — Hiking & outdoor planner (T05)

**Reuse:** existing Hike/Bike/Run recorded activities, GPS maps, H3 exploration, elevation charts and import services. Keep planned route separate from completed workout.

- [x] Add a planned route model with optional place/trip/day reference and link to a completed activity; use shared route geometry and existing map controls.
- [~] Start with hiking: trail selection/creation, elevation profile, distance, ascent/descent, surface, grade/difficulty estimate, duration and alternatives. Label provenance, unknown conditions and route limitations; do not present map data as a safety guarantee.
- [~] Evaluate routing/elevation data providers, allowed offline storage and route availability; account for route type, closure/access uncertainty and elevation quality. Add running/cycling only through approved scope, not seven sports at once.
- [x] Support GPX import/export for planned routes; do not treat GPX tracks as completed activities without user intent. Link existing completed workouts where authorized.
- [~] Test missing elevation, unroutable trails, large tracks, route loops, privacy and offline read access.

**Acceptance:** Plan a hike, see sourced or explicitly estimated metrics, export a route and later link an existing recorded workout without creating a duplicate activity.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* Recorded activities (owner-only, H3 cells, streams, map tracks simplified for the Moves map), the GPX/FIT/TCX readers (`utils/activityFiles.ts`), the bklit area chart, the MapLibre basemaps of the Moves map, the route store with a `foot` profile (`/api/proxy/routes/resolve`), and the Moves module switch (WG-01).

*Provider evaluation.* Routing: the existing route store (OSRM/Valhalla-style public foot routing, fair use, cached) is enough for "follow paths"; it returns no surface or trail grade, so those stay unknown. Elevation: Open-Meteo Elevation API (Copernicus DEM GLO-90, about 90 m cells, CC BY 4.0, free without a key, no stated hard limit) chosen over OpenTopoData (1 call/s, 1000/day public) and Google Elevation (key and cost). GPX heights are used first when the file has them for at least 90% of points. Offline storage: planned routes are stored server-side like any record; no service-worker copy yet.

*Design (D-27).* New table `planned_routes` (owner-only like Studio drafts, in backup/restore/reset), shared pure core `backend_files/outdoor/plannedRouteCore.mjs` (validation, distance, DIN 33466 time, ascent with a 5 m threshold, steepest 200 m, difficulty, thinning, track matching, GPX `<rte>` writer), `POST /api/outdoor/elevation` (chunks of 100, memory cache, 500 lookups per day server-wide), `services/plannedRoutes.ts`, `PlanHikeSheet` and a "Planned hikes" card on the Moves page.

*Choices made under the standing authorization:* (1) hiking only (no running or cycling planning); (2) elevation from Open-Meteo only when the member presses "Look up elevation"; (3) no API-token scopes for planned routes yet (tokens get 403 there, as for every route not in the scope list); (4) linking a recorded workout stores only its id and never creates or changes an activity; (5) "alternatives" is the reverse direction (time and climb the other way round), not other trails; (6) no offline copy of planned routes yet; (7) planned routes sit under the Moves module switch (writes and elevation are refused when Moves is off).

**Build (2026-12-08):** `backend_files/outdoor/plannedRouteCore.mjs` (+ `.d.mts`), `backend_files/outdoor/elevation.js`, `planned_routes` in `dbSchema.js`/`schema.sql`/`records.js`/`jobs.js`, `/api/planned-routes` and `/api/outdoor` in the Moves module (`platform/apiCore.mjs`), `services/plannedRoutes.ts`, `components/new/activities/PlanHikeSheet.tsx`, `components/new/activities/PlannedHikes.tsx`, "Plan a hike" on `views/new/ActivitiesNew.tsx`.

**Checks:** see the execution log entry "WG-12 — planned, built, IN_REVIEW".

**Acceptance status:** a hike can be drawn (straight or along paths) or imported from GPX, shows distance, climb, height range, steepest stretch, DIN 33466 time and a difficulty estimate, each with its source or marked as an estimate, an elevation profile, the reverse direction, and a standing "not a safety check" note; it exports as a GPX route, goes on a trip day, and links a recorded hike (suggested when the workout follows at least 30% of the route) without creating or changing an activity. Not done: surface and trail grade (no source gives them), trail selection from a trail network (only drawing and following the router's paths), closure/access data, running and cycling, offline read access, and real-provider results (the container cannot reach Open-Meteo or the routers, so only test doubles were seen here).

#### WG-13 — EV road trip planner (T06)

> **SKIPPED** (the user, 2026-12-08): not to be built. Kept for reference only.

**Reuse:** existing road-trip routes and WG-07 corridor discovery. Candidate charging data: Open Charge Map and OSM; validate current terms, coverage and capabilities before adoption.

- [ ] Design configurable vehicle profiles: usable battery, initial/target/minimum SoC, consumption assumptions, charging curve/power limits, connector compatibility, optional elevation/speed/weather adjustments with uncertainty. Avoid binding to one manufacturer.
- [ ] Discover compatible stations along route; include power, network, access, source, detour and data age. Show live availability only from a reliable authorized source; otherwise unknown.
- [ ] Implement transparent energy/charge-stop optimization, alternative stops, estimated SoC and charge duration, travel time and failure/low-reserve warnings. Never guarantee arrival or charger availability.
- [ ] Allow adjustment of conservative range assumptions and manual locked charging stops; write approved stops into the existing road-trip itinerary.
- [ ] Test insufficient range, no chargers, incompatible connectors, unreliable data, different charging curves, reserve limits, large detours and manual override.

**Acceptance:** Produce a reproducible route with charging alternatives, realistic labeled estimates and reserve constraints; failure is explicit if no feasible plan exists. No automatic purchase or charging-session booking.

### Phase 5 — Live & offline travel

#### WG-14 — Live Trip Mode & quick tickets (L01, L05)

**Reuse:** current-trip detection, itinerary, next-flight cards, bookings and boarding-pass views. The new mode is a mobile-first view of ordinary trips.

- [~] Build a Today view based on trip-local dates and traveler context: next action, chronological items, local weather if available, flexible vs fixed, completed/skipped/unconfirmed states and navigation shortcuts.
- [x] Mark actual visits explicitly and associate them to planned activity/place/member. Support skip/cancel and manual corrections; do not confirm solely on elapsed dates.
- [~] Provide unified ticket/booking/document access by referencing existing reservation records and authorized attachments, including boarding passes and wallet/PDF files where supported. No second booking database.
- [~] Include essentials, accommodation/contact information, upcoming transfers, nearby discovery and links to journal/expenses when available; optional modules must not block core use.
- [~] Prepare storage interfaces for WG-15; test across time zones, overnight legs, multiple simultaneous trips, canceled items, permissions, poor connectivity and accessible mobile navigation.

**Acceptance:** A traveler can open the current day quickly, find the next activity and reservation, navigate, and confirm or skip visits without altering booked facts.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* Travel mode (`views/new/LiveTravel.tsx`, route `/travel/:id`, "Travel mode" on the trip page and in offline packs): day navigation, the next timed commitment (`utils/liveTravel.ts`, zone-aware), tonight's stay, the day's items with booking references, seats, gates and directions, and the offline trip pack. It used the device's date. WG-04 visits (`visited` / `skipped` / `canceled`, linked to a trip item and a place, owner-only) and the trip page's "Did you go?" prompts. WG-09 parses boarding passes and wallet passes into legs but no files are kept (attachment contract C-06 is still open).

*Design (D-28).* Travel mode becomes the Today view instead of a second page: `utils/liveDay.ts` (trip-local today, item states, fixed/flexible, next action, tickets, transfers ahead, trips under way), `services/liveVisits.ts` (device copy of the member's answers for a trip: the read interface WG-15 takes over), answers through the WG-04 visits API, and a "Trips under way" banner on the dashboard with "Open today".

*Choices made under the standing authorization:* (1) "today" is the date in the trip's zone (the stay over that night, else the stop), else the device's; (2) only items linked to a place (activities and stays) can be answered, because a visit belongs to a place; other past activities say how to link one; legs are never "visited"; (3) answering needs a connection (offline editing, WG-16, is skipped); answers are readable offline from the device copy; (4) tickets list the trip's own legs, stays and booked activities with references, seats and gates; no files, since none are stored yet; (5) "nearby discovery" and "expenses" link to the trip's Map and Costs tabs rather than repeating them; no journal link until WG-18; (6) weather is the existing forecast chip for tonight's stay, online only.

**Build (2026-12-08):** `utils/liveDay.ts`, `services/liveVisits.ts`, `views/new/LiveTravel.tsx` (trip-local today, state and fixed/flexible badges, Went / Skipped / Change answer, transfers in the next 48 hours, Tickets and bookings, links to the trip map and costs, weather), `views/new/DashboardNew.tsx` ("Trips under way").

**Checks:** see the execution log entry "WG-14 — planned, built, IN_REVIEW".

**Acceptance status:** the dashboard opens today's trip in one tap (several trips under way each get a row); Travel mode opens on the trip-local day with the next commitment, the stay, the day's items as Coming up / Not confirmed / Went / Skipped / Cancelled / No time set and Fixed (why) or Flexible, directions, transfers in the next 48 hours and the member's tickets; "Went" and "Skipped" write WG-04 visits for place-linked items and never change the trip; answers can be changed. Not done: ticket files (boarding pass images, wallet and PDF files: no attachment storage, C-06), accommodation phone or e-mail (the stay record has none; website and address are shown), a journal link (WG-18), answering offline, items without a place cannot be answered, and a screen-reader pass on a real phone.

#### WG-15 — Offline travel packs enhancement (L02)

**Reuse:** current localStorage snapshots, `services/offlinePack.ts`, map prefetch and service worker. Distinguish existing local/demo mode from actual offline use of a server-backed account.

- [x] Design a versioned offline bundle with IndexedDB or justified equivalent, migration from existing snapshots, account isolation, storage quota/eviction and integrity checks.
- [~] Include selected trip itinerary, bookings, approved ticket files, accommodations, saved POIs, cached routes, permitted map tiles and essential info. Separate optional sensitive attachments and allow selected download/remove.
- [x] Respect tile/provider storage licenses; show region/zoom limits, estimated size, progress, completeness, failures, last sync and stale status. Don't promise maps/navigation beyond downloaded coverage.
- [x] Support robust refresh and atomic replacement of a good snapshot; partial downloads cannot destroy the prior offline copy. Handle low space and interrupted downloads.
- [~] Provide offline readiness/test mode and clear login/logout/device storage policy; isolate accounts, purge sensitive data on logout where technically possible, document browser limitations.
- [~] Test installed PWA in airplane mode, server unavailable, refresh, browser storage pressure, account switching and interrupted downloads.

**Acceptance:** A downloaded trip and opted-in documents remain usable during loss of connectivity, with visible coverage/completeness and no unauthorized leakage between accounts.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* `services/offlinePack.ts` + `utils/offlinePack.ts`: one localStorage snapshot per trip, keyed by workspace (server or local demo) and account (format "v2"), written in one `setItem`; readable only by the signed-in owner; refreshed when the live trip changes; map tiles of the trip's box (zoom 3 up to 300 tiles) requested so the service worker's `openfreemap-tiles` cache keeps them; the "Saved for offline" sheet; Travel mode reads the copy offline (WG-14). Gaps: no format version or migration, no integrity check, no places or answers, tile results reduced to a count, no completeness/failure/coverage display, no resume, nothing removed on sign-out.

*Design (D-29).* Format 3 bundles in the same atomic per-trip records: trip, places (linked from the trip plus the member's saved places in its area), the member's answers for the trip, map coverage (box, zooms, wanted/kept, tile template), failures and an FNV-1a checksum. v2 copies migrate on first read. A damaged copy is listed, never opened. "Check offline" reads the copy back and looks the tiles up in the service worker cache. "Finish map" resumes an interrupted tile download. Signing out purges the account's bundles and Travel mode answers.

*Choices made under the standing authorization:* (1) localStorage instead of IndexedDB: bundles are small JSON, one `setItem` is atomic, reads are synchronous for the offline first paint; IndexedDB comes with ticket files (attachment contract C-06); (2) ticket files and "sensitive attachments" are not applicable yet, since no files are stored; (3) cached routes are not bundled (routes are drawn from the trip's own coordinates; routed geometry needs the server); (4) explicit sign-out removes this account's copies; an expired session keeps them, still readable only by the same account; map tiles are public and stay in the shared cache; (5) the app asks the browser for persistent storage on the first save and shows the answer; (6) "stale" = saved more than a week ago for a trip that is not over.

**Build (2026-12-08):** `utils/offlinePack.ts` (format 3, checksum, migration, health, bytes, linked places, box test), `services/offlinePack.ts` (bundle store, extras, coverage, resume, purge, readiness, storage summary), `components/new/trips/OfflinePacksSheet.tsx`, `views/new/TripsNew.tsx` (Update refreshes the whole bundle), `views/new/LiveTravel.tsx` (answers and places from the bundle), `App.tsx` (purge on sign-out).

**Checks:** see the execution log entry "WG-15 — planned, built, IN_REVIEW".

**Acceptance status:** a saved trip reads offline with its bookings, stays, places and answers; the sheet shows size, map zoom range and area, tiles kept of wanted, what was not fetched, age and staleness, persistence and quota, and a readiness check; a refresh replaces the whole copy or leaves the old one; an interrupted map download can be finished; another account never reads a copy and signing out removes them. Not done: ticket files and opt-in documents (C-06), cached routes, an automated installed-PWA airplane-mode run on a real phone (the existing e2e covers offline reading through the service worker in Chromium), and browser storage-pressure eviction tests (cannot be simulated in Playwright).

#### WG-16 — Offline editing & synchronization (L03)

> **SKIPPED** (the user, 2026-12-08): not to be built. Kept for reference only.

**Reuse:** existing versioned REST writes, batch API, reactive cache; `useWanderSync` is not a durable queue.

- [ ] Design persistent account-bound operation queue with stable idempotency IDs, target ID, base version, dependencies, retry/error state and local optimistic view. Define server-side replay/idempotency guarantees and retention.
- [ ] Start with confirmed visits and append-only expenses; add journal entries once WG-18 exists. Extend to more complex itinerary edits only after safe sync is proven and explicitly approved.
- [ ] Reconnect with ordered replay, deduplication, version checks, retries/backoff and clear pending/sync/conflict/error states. A timeout after commit must not lead to double application.
- [ ] Resolve conflicts without last-write-wins data loss; show differences and preserve user work. Handle revoked access, deleted records, changed permissions, missing dependencies and logout safely.
- [ ] Test reconnect after restart, network flapping, duplicate requests, two devices editing, partial failures, out-of-order events and rejected writes. Provide recovery/export of permitted pending changes where safe.

**Acceptance:** Offline actions survive refresh/restart and apply at most once after reconnect. Concurrent edits produce a reviewable conflict rather than silent data loss; unauthorized operations never replay successfully.

#### WG-17 — Dynamic itinerary replanning (L04)

> **SKIPPED** (the user, 2026-12-08): not to be built. Kept for reference only.

**Reuse:** deterministic Studio schedule, visit model, provider discovery and WG-10 proposal contract.

- [ ] Plan only the remaining active-trip interval using actual progress, current local time, user-selected pace, weather/closure data where available and nearby alternatives.
- [ ] Preserve completed/skipped history and all fixed reservations, check-in deadlines, flight/transport commitments and user locks; flag conflicts instead of silently rescheduling.
- [ ] Offer alternative feasible plans, explain tradeoffs (time, walking, transfers, missed highlights) and validate routes, durations, opening hours, seasonal fit and unknown data.
- [ ] Generate preview/diff and require user approval; commit with version checks and safe undo. Reuse ordinary trip entities, not a parallel live itinerary.
- [ ] Test delays, skipped activities, unavailable weather/provider, itinerary exhausted, no feasible alternative, multi-day spillover and offline limitations. Cached estimates may be used only with clear labels.

**Acceptance:** A delayed traveler can request a revised remaining day, inspect exact changes, approve a feasible alternative and undo safely; booked/actual history is unchanged.

### Phase 6 — Memories & external integrations

#### WG-18 — Travel journal (M01)

**Reuse:** trip notes, confirmed visits and existing member permissions. Journal is not a new trip database.

- [x] Add structured daily journal entries, title/body, optional mood, favorite highlights, place/visit/activity links, dates/timezones and authorship. Preserve existing notes; migration or linking requires clear user choice.
- [~] Add Journal/Memories view and quick entry from Today/place/visit; private by default, granular sharing only under existing approved permission rules.
- [~] Define attachment/media associations and accessible day/photo timeline; support editing, deletion and export. Do not silently duplicate media.
- [~] Connect journal operations to offline queue from WG-16 when available; test conflict handling, partial records and multiple member access.

**Acceptance:** A traveler can add, edit and export a private daily memory linked to actual visits and trip day without exposing it through ordinary trip sharing.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* Trip notes (one shared text per trip, Notes tab, mentions); WG-04 visits (owner-only, linked to place and trip item); WG-14 Travel mode with the trip-local day; owner-only record handling (`OWNERSHIP` in `records.js`, as for Studio drafts, visits and planned routes); the public trip link (`/api/public/trips/:token`) serves a sanitised trip snapshot only.

*Design (D-30).* New owner-only table `journal_entries` with a shared pure core `backend_files/journal/journalCore.mjs` (validation, ordering, grouping by day, Markdown export), `/api/journal`, `services/journal.ts`, a "Journal" tab on the trip page (`components/new/trip/TripJournal.tsx`, day timeline and entry sheet), and "Write in your journal" in Travel mode.

*Choices made under the standing authorization:* (1) entries are private to their author, admins and fellow travellers included; no sharing yet (no approved journal-sharing rule exists); (2) trip notes are left as they are, with no migration and no automatic link; (3) media are references only (`{kind, ref, caption}`), with no upload and no copy, until the attachment contract (C-06) says where files live; the UI says photos are not attached yet; (4) quick entry is from Travel mode (today); a place or visit entry point is left for later; (5) export is Markdown per trip (the backup also carries the table); (6) WG-16 is skipped, so there is no offline queue: writing needs a connection; (7) journal entries are restored with trips in a backup restore.

**Build (2026-12-08):** `backend_files/journal/journalCore.mjs` (+ `.d.mts`), `journal_entries` in `dbSchema.js`/`schema.sql`/`records.js`/`jobs.js` (backup, restore with trips, wipe), `/api/journal` in `server.js`, `services/journal.ts`, `components/new/trip/TripJournal.tsx`, `views/new/TripNew.tsx` (Journal tab), `views/new/LiveTravel.tsx` (quick entry).

**Checks:** see the execution log entry "WG-18 — planned, built, IN_REVIEW".

**Acceptance status:** a traveller writes an entry for a trip day (title, text, mood, up to five highlights, links to that day's place-linked items and their visits), sees the trip's entries as a day timeline, edits or deletes them and exports the journal as Markdown; entries are invisible to fellow travellers, admins and the public trip link. Not done: photos and other media (C-06), a Memories view across trips, quick entry from a place or a visit, sharing, offline writing and conflict handling (WG-16 skipped; saves use the record store's version check).

#### WG-19 — Immich integration (M02)

> **SKIPPED** (the user, 2026-12-08): not to be built. Kept for reference only.

**Reuse:** optional integration settings, scoped authorization, journal/media association. Immich remains the photo source of truth.

- [ ] Verify Immich API version, authorization scopes, supported asset/search capabilities and self-hosted connection security. Per-user opt-in; secrets server-side; mock fixtures if live instance absent.
- [ ] Suggest assets by capture date/timezone and GPS proximity to trip days/places; present uncertain matches for review and allow manual associations and cover selection.
- [ ] Reference original assets and permitted thumbnails; avoid unnecessary copies. Explicit permission for any media download, offline cache or export. Handle revoked credentials, deleted assets, albums, location-less images and permission changes.
- [ ] Add daily gallery/visit associations and sync/refresh controls without exposing private EXIF, exact location or photos to unrelated users. Support deletion of associations without deleting original Immich assets.

**Acceptance:** Authorized photos can be associated with the correct trip/day/visit; removing the association or disconnecting Immich does not destroy original media or leak it to unauthorized users.

#### WG-20 — Dawarich integration (M03)

**Reuse:** canonical geography, routing/map layers, visit confirmation and scoped permissions.

- [~] Verify available Dawarich API/auth, pagination, time window, permissions, rate limits and data-use terms. Member-specific opt-in, explicit instance configuration and restricted server connection.
- [x] Import/reference permitted time-bounded location history, preserve timestamps/timezones/source, deduplicate, handle GPS noise/gaps and identify potential stops based on configurable distance/dwell criteria.
- [x] Display recorded vs planned route layers, actual distance with method/limitations, and suggested place/visit matches. Suggestions must not auto-confirm visits or assume a member was at every place.
- [x] Support masking sensitive locations, retention/deletion controls, exclusion from sharing/exports by default, disconnect and clear separation between members.
- [~] Test overlapping trips, midnight/timezones, sparse GPS, inaccurate stops, revisits, deleted/withdrawn data, failures and repeat sync.

**Acceptance:** An opted-in member can compare recorded and planned travel, review suggested stops and confirm or reject them. No native continuous tracking app is required; raw history is not public by default.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* No Dawarich code. WG-04 visits (owner-only, confirmed by the member), the WG-08 trip Map tab with its MapLibre layers, the WG-14 trip-local day (`tripZoneOn`), per-member settings rows (as for the Strava link) and server-held integration secrets. Dawarich (self-hosted) serves `GET /api/v1/points` with `start_at`, `end_at`, `page`, `per_page` and `order`, an API key per user (sent as `Authorization: Bearer`, older versions as `api_key`), and `X-Total-Pages`; points carry `latitude`, `longitude`, `timestamp` (seconds) and sometimes `accuracy` or a WKT `lonlat`. This was read from Dawarich's public API documentation; the exact point serializer of every version was not checked against a live instance (none is reachable from here), so parsing accepts numbers, numeric strings and WKT. There is no published rate limit; WanderGrid reads at most 60 pages of 1 000 points, only when asked.

*Design (D-31).* A pure core `backend_files/dawarich/locationCore.mjs` (parsing, cleaning, segments, distance, stops, matching, masking) shared by server and app; `backend_files/dawarich/dawarich.js` (link, sync, reject, delete) with tracks in a new table `location_tracks`; `services/dawarich.ts`; `components/new/trip/TripRecorded.tsx` under the trip Map tab, which draws the recorded line and stops on the WG-08 map.

*Choices made under the standing authorization:* (1) each member connects their own instance with their own key; an admin allow-lists instance hosts first (workspace setting `dawarichHosts`, or `DAWARICH_ALLOWED_HOSTS`), so the server only talks to approved addresses; (2) history is read only on request ("Read recorded route"), for the trip's dates plus one day either side; nothing runs in the background and there is no continuous tracking; (3) only a cleaned, thinned track (at most 4 000 points), its stops and counts are kept, not the raw points; (4) points with accuracy worse than 150 m, repeats and jumps faster than 250 km/h are dropped and counted; gaps over 30 minutes or jumps over 50 km split the line and are not counted in the distance (straight lines between points, as the method line says); (5) a stop is 100 m for 10 minutes by default, both adjustable per member; a stop within 150 m of a trip item on that trip-local day is a suggestion; (6) suggestions never confirm anything: "I was there" writes a WG-04 visit (only for place-linked items), "Not there" hides that stop for good; (7) hidden areas (latitude, longitude, radius) drop points before anything is stored; (8) tracks are owner-only, not in backups, exports or trip shares; members can delete a trip's track, and disconnecting deletes all of their tracks and the key; the key is never sent back to the browser and travels in a header.

**Build (2026-12-08):** `backend_files/dawarich/locationCore.mjs` (+ `.d.mts`), `backend_files/dawarich/dawarich.js`, `location_tracks` in `dbSchema.js`/`schema.sql`/`jobs.js` (wipe only), routes in `server.js`, `services/dawarich.ts`, `components/new/trip/TripRecorded.tsx`, `components/new/trip/TripPlanMap.tsx` (recorded line and stops layers).

**Checks:** see the execution log entry "WG-20 — planned, built, IN_REVIEW".

**Acceptance status:** an opted-in member connects their own allow-listed Dawarich, reads the recorded route for a trip, sees it on the trip map with its distance, the measuring method and what was left out, and confirms or turns down suggested stops near the trip's places; nothing is confirmed automatically; hidden areas, deletion, disconnect and per-member separation work. Not done: a check against a live Dawarich instance (tested against a made-up server that follows the documented API), overlapping trips are read independently (no shared cache), a revisit of the same place on another day is suggested once per item, and there is no automatic retention period (tracks stay until the member deletes them or disconnects).

#### WG-21 — Activity import enhancements (M05)

**Reuse:** existing GPX/FIT/TCX/Strava/Apple Health import, activity merge/dedup, streams and H3 tracks. Do not rebuild existing parsers or add unselected Strava/Wanderer features.

- [ ] Add opt-in original-file preservation under the shared attachment contract, checksum, format/source metadata, storage limits and explicit deletion/export permissions. Original files may contain GPS and fitness data; preserve current privacy.
- [x] Associate a recorded workout with a trip/day/place and optionally a planned route (WG-12 when available). Match by date/time/geometry, offer review, never fabricate a visit or workout.
- [x] Preserve canonical activity ID, edited fields, source-copy/merge semantics and existing import compatibility; re-import remains idempotent across sources.
- [~] Provide source-file export where available and explain missing originals for older records; ensure removal of a source does not incorrectly remove other merged sources.
- [~] Test multiple sources of same workout, file limits, archive safety, large tracks, permissions, activity/source deletion and migration.

**Acceptance:** Existing imports continue to work; authorized originals and normalized tracks can be retrieved, linked to a trip and deduplicated without losing prior edits.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC):**

*What existed.* Imports of Strava exports, single FIT/GPX/TCX files and Apple Health exports run in the browser and send finished activities; a re-import skips activities already stored (by id, including the ids of merged sources) and only adds missing streams; duplicates across sources are merged into one activity (`alsoFrom`, `filledFrom`, D-12); removing one source promotes the next (`withoutSource`, app and server copies). The Strava sync also skips known ids. Activities have no user-edited fields today and no link to trips. WG-12 planned routes already carry `activityId` ("done, linked to a recorded hike"). No file storage exists (C-06, R-D06 OPEN).

*Design (D-32).* A member-set `trip` link on the activity (`{tripId, day, placeIds, linkedAt}`), validated by the server and carried through merges and source removal; `utils/activityTrip.ts` (trips holding the workout day, places the route passed, planned routes followed, GPX of the stored route); `components/new/activities/ActivityTrip.tsx` ("Trip and route" on the activity card).

*Choices made under the standing authorization:* (1) original files are not kept: R-D06 (attachment contract) is still open and keeping them needs a storage volume in the deployment, which this authorization does not cover; the card says so and points to the source; (2) "retrieved" is met by a GPX of WanderGrid's own copy (resampled streams with time, height and heart rate, else the simplified track), labelled as not the original; (3) trips are offered when the workout's day (its own zone, else the trip's zone, else UTC) falls within a trip the member takes part in; archived trips are not offered; overlapping trips are all offered and the member picks; (4) places are offered when the route passes within 150 m of that day's place-linked items; ticking them stores the place ids on the link and records no visit; (5) a planned route covering at least 60% is offered as "followed" and uses WG-12's existing `activityId` link (one source of truth); (6) the link is the only user-edited field, and it is kept by re-imports (which never overwrite), merges and source removal; (7) the trip page does not list linked workouts yet.

**Build (2026-12-08):** `types.ts` (`ActivityTripLink`), `backend_files/records.js` (validator), `backend_files/activityMatch.js` and `utils/activityMerge.ts` (link kept on promotion), `utils/activityTrip.ts`, `components/new/activities/ActivityTrip.tsx`, `components/new/activities/ActivityDetail.tsx`.

**Checks:** see the execution log entry "WG-21 — planned, built, IN_REVIEW".

**Acceptance status:** existing imports work unchanged; a recorded workout during a trip is offered on its card and the member links it to the trip and day, with the places the route passed that they tick, and marks the planned route it followed; nothing becomes a visit; the link survives re-imports, merges with other sources and removing a source; WanderGrid's copy of the route downloads as GPX. Not done: original-file preservation and download (waits for R-D06 / C-06 and a storage volume), a list of linked workouts on the trip page, archive-safety and file-limit tests beyond the existing import tests (no new parser or archive code was added).

#### WG-22 — Automatic daily recaps (M04)

> **SKIPPED** (the user, 2026-12-08): not to be built. Kept for reference only.

**Reuse:** journal, ordinary trip expenses, confirmed visits, recorded activity and optional external inputs. Crystal integration is explicitly excluded.

- [ ] Define deterministic recap generation per trip/day/member timezone: planned itinerary, actual confirmed visits, skipped/missed items, authorized media, recorded GPS routes, workouts and existing expenses.
- [ ] Use confidence-aware time/geographic matching and deduplication; differentiate actual route distance, workout distance and estimated route distance. Avoid double-counting activity or expenditure.
- [ ] Label unavailable inputs, suggested matches and uncertainty. Work with no Immich/Dawarich installed; provider outages cannot prevent core recap.
- [ ] Add review/edit/reject flow and save approved associations into the journal; respect ownership and source permissions, support recompute and corrections.
- [ ] Test travel across timezones, overlapping trips, gaps, duplicated photos/expenses/tracks, refunds, no GPS/media and disabled optional modules.

**Acceptance:** A day can be reconstructed from available records without generative AI, and the traveler can correct every uncertain association before saving it.

### Phase 7 — Atlas & achievements

#### WG-23 — Regional Atlas (M07)

> **SKIPPED** (the user, 2026-12-08): not to be built. Kept for reference only.

**Reuse:** country/city Atlas, existing region grouping and status inference, canonical places and spatial strategy. Do not confuse continents/subregions with administrative boundaries.

- [ ] Evaluate geoBoundaries, OSM and/or Overture administrative polygons for coverage, licensing, versioning, disputed territories and country-specific admin levels. Select stable IDs and appropriate denominators.
- [ ] Support subnational coverage (e.g. Belgian provinces, Japanese prefectures, US states, French regions) using reviewed boundaries and spatial containment. Distinguish point visit, transit, residence and ambiguous evidence.
- [ ] Preserve historical Atlas country/city records; derive regional history only from valid source records, with user correction and provenance. Do not count mere route crossings as confirmed visits without an approved rule.
- [ ] Add country detail map, visited/total regions, progress, regional filters and member scope. Display boundary coverage limitations and avoid implying complete geographic coverage when data is missing.
- [ ] Test points on borders, disputed regions, multipolygons, boundary version changes, deleted visits and performance on the NAS.

**Acceptance:** Confirmed visits produce traceable, accurate regional coverage and recalculation after correction, while existing Atlas behavior remains intact.

#### WG-24 — Travel achievements enhancement (M08)

**Reuse:** deterministic `utils/achievements.ts` stamps, levels, dashboards and member passports.

- [~] Inventory existing achievement rules and avoid duplicates. Add approved new categories for regional coverage, heritage/UNESCO, nature/national parks, outdoor milestones, repeat visits and family travel.
- [x] Define eligibility, source evidence, thresholds and denominator for each stamp. Preserve meaningful distinction between planned and actual; support member/family aggregation only with correct participation data.
- [x] Recompute from underlying records after edits/deletion; avoid permanent inaccurate awards or double counting. Keep sustainability achievements grounded in measurable behavior, not invented emissions.
- [~] Integrate with existing achievements view, dashboard and passport, test boundary cases, old records, optional module disabled and cross-member privacy.

**Acceptance:** New stamps appear consistently, reflect real evidence and can be recalculated deterministically; existing achievements continue to work.

_Legend: `[~]` = partly done; what is left is in "Acceptance status" below._

**Investigation and plan (2026-12-08; approved under the user's standing authorization of 2026-12-08 10:53 UTC; re-scoped without WG-23 as recorded on 2026-12-08):**

*What existed.* `utils/achievements.ts` builds 14 stamps (continents, countries, trips, nights, month streak, distance, longest flight, aircraft types, airlines, big hubs, rail km, sea crossings, equator crossings, polar places) from countries, trips, legs and flights, each with levels; nothing is stored, so every count is recomputed when the sheet opens. The Atlas shows them in the Achievements sheet (dock button) and the Passport tab; passport country stamps (`buildPassportStamps`) come from confirmed country visits. The dashboard does not show stamps. Places carry a category (`nature` among them) but no heritage or protected-area designation.

*Design (D-33).* `buildEvidenceStamps` in the same module, counted from the member's own WG-04 visits, their trips that name another traveller, and (only when Moves is on for them) their own workouts; the existing `useAchievements` hook loads those and the sheet shows what each new stamp is counted from.

*Choices made under the standing authorization:* (1) regional coverage is out (WG-23 skipped); (2) heritage/UNESCO is not built: no place carries a heritage designation and inferring one from names or pack text would invent evidence; it needs a designation field (for example from Wikidata P1435 at capture) first; (3) "nature" counts places the member went to that are marked Nature, not national parks specifically (no protected-area data); (4) new stamps count actual evidence only: visits marked "went" up to today (skipped, cancelled and future ones never count), places resolved through merges so one place counts once, a return is the same place on another date; (5) "travelling together" counts past, not cancelled trips whose participants list names the member and another traveller, or a travelling (not payer-only) companion; trips that name no participants are not counted (no participation data); (6) workout stamps (km hiked or walked, metres climbed) use only the member's own activities, and are left out when Moves is off for the workspace or hidden by the member; (7) when visits or workouts cannot be read the stamps from them are left out, not shown as zero; (8) no sustainability stamp (no measured behaviour to count); (9) the existing 14 stamps are unchanged.

**Build (2026-12-08):** `utils/achievements.ts` (`buildEvidenceStamps`, `basis`), `hooks/useAchievements.ts`, `components/new/atlas/AchievementsSheet.tsx`.

**Checks:** see the execution log entry "WG-24 — planned, built, IN_REVIEW".

**Acceptance status:** six new stamps (Been there, Into the wild, Old favourites, Better together, Trail miles, Summit seeker) appear in the Achievements sheet and the Passport tab beside the existing ones, say what they are counted from, and are recounted from the records each time (deleting a visit lowers them); existing stamps are unchanged. Not done: heritage/UNESCO and national-park stamps (no designation data), regional coverage (WG-23 skipped), stamps on the dashboard, and family aggregation across members (each member sees their own; visits and workouts are owner-only).

### Phase 8 — Publishing, portability & optional intelligence

#### WG-25 — Portable trip archives (A07)

> **SKIPPED** (the user, 2026-12-08): not to be built. Kept for reference only.

**Reuse:** existing `wandergrid-trip-interchange` JSON, import preview, merge/conflicts, batch commit and undo; do not replace backup/restore or introduce a conflicting importer.

- [ ] Design versioned ZIP container with manifest/checksums, `trip.json`, `places.json`, permitted `visits.json` and `journal.json`, selected `attachments/`, `media/`, `routes/`, `licenses.json` (conceptual filenames). Preserve existing JSON compatibility; separate private archive from shareable export.
- [ ] Export authorized referenced entities and optional files; exclude secrets/tokens, restricted source data, private GPS/media and sensitive booking references unless explicitly permitted. Show export contents/size/rights and missing media.
- [ ] Validate schema versions, checksums, safe archive paths, file count/size/decompression limits, content types, duplicate IDs and authorization. Never unpack arbitrary paths or execute content.
- [ ] Import with preview, canonical matching, conflict resolution, atomic/rollback behavior and idempotency. Handle staged media upload cleanup if a commit fails.
- [ ] Test round trip between instances, old JSON-only imports, duplicate archive re-import, malicious archive, missing media, interrupted import, access rules and partial export.

**Acceptance:** A selected trip can move between instances with its permitted records/attachments, no duplication, no hidden data leakage and no regression of existing interchange.

#### WG-26 — Travel Book & Field Guide (M09)

> **SKIPPED** (the user, 2026-12-08): not to be built. Kept for reference only.

**Reuse:** existing trip records, collections, journal/media and archive/export infrastructure. Start with template-driven PDFs, not a full photo-book editor.

- [ ] Implement a shared print/rendering system supporting Trip Book (itinerary, reservations, maps), Field Guide (collections, walks, local research), Memories (journal/photos/actual experiences), and Essentials (tickets, contacts, practical info). Deliver in approved slices if necessary.
- [ ] Add selectable sections, cover/typography/layout templates, date/locale/currency, map credits, source attribution and privacy/redaction controls. Distinguish private Essentials from shareable books.
- [ ] Respect tile/image/media licenses and data permissions; provide fallback for unavailable photos/maps. Ensure generated output requires no AI and handles long itineraries and pagination.
- [ ] Use existing background-job patterns for expensive rendering if justified; avoid blocking the NAS, limit media size, and handle failed jobs.
- [ ] Verify actual PDF outputs across short/long trips, missing data, special characters, readable page breaks, map labels, sensitive-data exclusion and portable viewing/printing.

**Acceptance:** Users can generate readable, attractive travel guides and memory documents from existing records, select private content, and export without AI or a full design studio.

#### WG-27 — Optional AI approval & undo (A03)

> **SKIPPED** (the user, 2026-12-08): not to be built. Kept for reference only.

**Reuse:** Studio Phase 5 contract, manual AI interchange, WG-10/17 deterministic proposal validation, scoped APIs and existing undo. MCP server not selected.

- [ ] Define approved provider capabilities and opt-in settings (e.g., OpenAI, Gemini, Anthropic, compatible local models only where verified); keys server-side, data minimization, explicit sharing/consent and provider-specific costs/terms.
- [ ] AI output is a constrained structured proposal referencing allowed IDs/actions, not executable code or arbitrary DB calls. Validate schema, ownership, source facts, booking locks, timing, conflicts, route feasibility and provenance deterministically.
- [ ] Present clear before/after diff, reason, warnings and exact data to be changed. Allow reject/edit/select/approve; no silent edits or external bookings.
- [ ] Commit atomically with base version checks, history and safe undo that preserves subsequent changes; protect against prompt injection from external travel content and unauthorized tool calls.
- [ ] Core planner must remain usable with no AI key or provider outage. Test malformed outputs, hallucinated IDs, locked reservations, stale proposals, malicious content, timeout, denied scope and cost controls.

**Acceptance:** AI can suggest a valid change, the user reviews and explicitly approves it, deterministic validation prevents unsafe or invented changes, and undo is conflict-aware. No mandatory AI; no MCP implementation.

#### WG-28 — Contextual help center (A14)

> **SKIPPED** (the user, 2026-12-08): not to be built. Kept for reference only.

**Reuse:** current help, installation hints, AI import guide, project documentation and existing design components. Maintain help during every package; consolidate here.

- [ ] Create searchable, version-aware in-app help with contextual entry points for major workflows, accessible navigation and onboarding. Hide or explain help for disabled modules.
- [ ] Include feature usage, supported formats, integrations, provider quotas/attribution, security/privacy, offline readiness, synchronization conflicts, backups, export and troubleshooting.
- [ ] Reuse existing documentation where possible and link to authoritative detail; avoid a competing manual. Ensure screenshots/examples represent real functionality and no secrets.
- [ ] Provide empty/error states with practical next actions and concise contextual tips, not intrusive tutorials. Test desktop/mobile, keyboard/screen reader and stale/broken links.

**Acceptance:** Users can discover how to use and troubleshoot each delivered feature from its context; help reflects actual capabilities and known limitations.

## 8. Cross-cutting architectural constraints and scope control

### 8.1 Invariants and acceptance gates

These apply to every package where relevant. WG-00 should turn them into precise contracts that complement existing domain rules.

| Invariant | Required behavior |
|---|---|
| Geographic identity | Stable canonical place references; no indiscriminate merging, no catalog deletion cascade into user history |
| Planned vs. actual | Proposals, confirmed reservations, estimated budgets, expenses, visits and recorded workouts remain semantically distinct |
| AI independence | Base functionality works without any AI or paid provider; unsupported facts are unknown, not invented |
| Provider independence | Replaceable adapters, per-source capability/storage policy, timeouts, quotas, fallback and licensing |
| Provenance | Track source IDs, retrieved dates, license/credit and confidence on imported facts; respect original source restrictions |
| Privacy | Member-scoped access; location history, journal, fitness, tickets and photographs private by default; opt-in sensitive downloads/exports |
| Authorization | API scopes and record permissions are both enforced server-side; optional modules never bypass ownership rules |
| Idempotency | Repeat imports, queued operations and sync must not create duplicates; preserve edits and stable IDs |
| Concurrency | Version checks, atomic writes where appropriate, visible conflicts, safe undo and recovery after partial failure |
| Compatibility | Fresh installs and upgrades work; no unapproved destructive migration; existing data remains readable |
| Offline resilience | Durable authorized local data and queue, explicit sync status and limitations; no silent loss or exposure across accounts |
| Modularity | Disabled optional features don't delete their data; graceful degradation when integrations are absent |
| UX | Existing design tokens, responsive navigation and accessibility; no unnecessary duplicate pages or excessive feature clutter |
| Performance | Bounded queries and imports, pagination, lazy loading, background jobs and cache management; NAS/mobile constraints |
| Portability | Versioned schemas and safe archive processing; omit restricted/sensitive data by default |
| Evidence | Actual test commands/results, known gaps, documentation updates and user sign-off before DONE |

### 8.2 External reference and feasibility register

References are candidates to investigate, not approved dependencies or assertions that current API terms allow any particular use. Verify official docs, actual versions, quotas, licenses and allowed storage/redistribution during the relevant package; record the result in §9. Do not copy GPL/AGPL project code without an explicit licensing review. Functional inspiration and independently implemented features are preferred. This roadmap does not authorize direct reuse of competitor code.

| Reference | Intended investigation | Package |
|---|---|---|
| [AdventureLog](https://github.com/seanmorley15/AdventureLog) | Places, visits, trip lifecycle, media and archives | WG-03/04/14/18/25/26 |
| [TREK](https://github.com/liketrek/TREK) | Search federation, offline architecture, walking/outdoor routing, booking extraction, proposals | WG-06/09/11/12/15/16/27 |
| [TRIP](https://github.com/itskovacs/trip) | Map-first workflows and place capture | WG-05/08 |
| [Pocket Travel](https://github.com/abjelosevic88/pocket-homelab-travel) | Integration design and actual trip history | WG-19/20/22 |
| [Overture Maps](https://overturemaps.org/) | Regional POI/boundary extracts, open dataset coverage and license | WG-02/06/23 |
| [OpenStreetMap / Overpass](https://wiki.openstreetmap.org/wiki/Overpass_API) | POI, facility, landmark and route data; public endpoint fair-use | WG-06/07/11/12/13/23 |
| [Wikivoyage](https://en.wikivoyage.org/) / [MediaWiki API](https://www.mediawiki.org/wiki/API:Main_page) | Editorial knowledge and attribution | WG-06 |
| [Wikidata](https://www.wikidata.org/) / [Commons](https://commons.wikimedia.org/) | Identity, heritage and appropriately licensed photos | WG-06/24/26 |
| [Geoapify](https://www.geoapify.com/) / [OpenTripMap](https://opentripmap.com/) | Optional discovery providers, cache/usage policies | WG-06 |
| [UNESCO](https://whc.unesco.org/) | Heritage enrichment and achievements, source terms | WG-06/24 |
| [KItinerary](https://github.com/KDE/kitinerary) | Local reservation extraction CLI/sidecar, accuracy comparison | WG-09 |
| [Open Charge Map](https://openchargemap.org/) | Charging-station dataset and access | WG-13 |
| [IndexedDB](https://developer.mozilla.org/en-US/docs/Web/API/IndexedDB_API) | Durable offline snapshots and operations | WG-15/16 |
| [Immich](https://immich.app/) | Authorized media association | WG-19 |
| [Dawarich](https://dawarich.app/) | Opt-in actual location history | WG-20 |
| [geoBoundaries](https://www.geoboundaries.org/) | Administrative polygons | WG-23 |
| [PostGIS](https://postgis.net/) | Optional spatial extension; benchmark before adoption | WG-02 |

### 8.3 Explicit exclusions

These are not selected and must not silently enter implementation plans. Existing functionality in any of these areas must be preserved, not removed.

- Crystal or other external finance synchronization, financial reconciliation/forecast integration, advanced expense splitting (use existing WanderGrid expenses for M04).
- New Strava/Wanderer/Endurain integration expansion (preserve existing Strava/Apple Health support; M05 enhances existing imports).
- MCP server, general third-party plugin marketplace/SDK, cross-app event bus or webhooks.
- Real-time collaboration expansion, voting/comments, public travel stories, itinerary cloning, competitor migration assistants.
- Full photo-book design studio, native mobile applications, native continuous GPS tracker, new photo-management platform.
- School holiday expansion, Transitous/public transport expansion beyond existing routing, packing overhaul, passkeys/OIDC/MFA expansion, saved-map-view module, independent practical-suitability module, and other non-selected competitor features. Existing suitability metadata may be reused within selected features.
- Mandatory commercial providers, mandatory AI, unlicensed scraping, global-scale POI import by default, unconditional PostGIS migration.

Any new feature or expansion must be proposed separately, user-approved and explicitly tracked. Do not silently reinterpret dependencies as authorization to build an excluded module.

## 9. Decision register & blockers

The following are proposed choices, not final approvals. WG-00 verifies them. For every material decision add date, status, options considered, chosen option, rationale, approval evidence and affected packages. Link to existing `docs/DECISIONS.md` entries where appropriate; do not overwrite project decision history.

| ID | Decision / question | Proposed direction | Status | Affected packages |
|---|---|---|---|---|
| R-D01 | Studio and audit baseline | Accepted 2026-12-07 (WG-00 sign-off). Verified 2026-12-07: Studio phases 1–3 done, 4 built, audits closed. Proposed baseline = `main` at `06df290`; no Studio work is a prerequisite. Studio phase 5 (AI) is folded into WG-27; new region packs (e.g. Basque Country) stay Studio work outside this roadmap; Studio's provider registries are WG-06's starting point | DECIDED 2026-12-07 | WG-00/06/10/17/27 |
| R-D02 | Canonical place storage and migration | Add stable reference layer, retain readable snapshots and existing Atlas history | PROPOSED | WG-03/04/05 |
| R-D03 | Spatial database | Measured 2026-12-07 (`docs/SPATIAL_EVALUATION.md`). Proposed: plain PostgreSQL (`lat`/`lon` + B-tree, one shared spherical module), PostGIS deferred until a trigger (corridor p95 > 300 ms on the NAS, > 100k places, or boundaries > ~100 MB of memory). See D-16 | DECIDED 2026-12-07 (D-16) | WG-02/03/06/07/23 |
| R-D04 | Provider licensing and caching | Open/free first, source-specific provenance and storage policies | PROPOSED | WG-06/07/11/12/13 |
| R-D05 | Reservations and actual visits | Locks by default for fixed bookings; confirmed visits explicit | PROPOSED | WG-04/10/14/17 |
| R-D06 | Attachment/media contract | Decided 2026-12-08 (D-35, the user's card): files in a mounted folder (`ATTACHMENTS_DIR`) by a server-made key, private to the member who added them, size- and type-bounded, typed by their bytes, checksum-checked on every download, deleted with their trip, workout or journal entry, not in the database backup (the folder is backed up on its own) | DECIDED 2026-12-08 (D-35) | WG-09/14/15/18/19/21/25/26 |
| R-D07 | Offline storage and replay | Durable account-isolated IndexedDB, idempotency and conflicts | PROPOSED | WG-15/16/18 |
| R-D08 | Proposal and undo | Single reusable contract, deterministic validator and version-aware undo (D-25, `utils/proposal.ts`) | DECIDED | WG-10/17/27 |
| R-D09 | KItinerary | Decided 2026-12-08 as D-24: not adopted now; the TypeScript parser is measured on a corpus (16/16) and extended; KItinerary stays an optional sidecar adapter, to be measured on the same corpus before any adoption | DECIDED | WG-09 |
| R-D10 | Integrations | Immich/Dawarich optional, opt-in and member-scoped | PROPOSED | WG-19/20/22 |
| R-D11 | External API | Decided 2026-12-08 as D-20: personal scoped hashed tokens on an explicit route list, plus the existing permission checks; `/api/v1`; OpenAPI generated from the same list | DECIDED | WG-01/19/20/27 |
| R-D12 | Archive/export | Extend existing interchange; privacy-aware media and PDF templates | PROPOSED | WG-25/26 |
| R-D13 | Module settings | Decided 2026-12-08 as D-20: `MODULES` registry (Moves, Trip Studio, Map), admin switch per workspace enforced on writes, personal menu preference; not a plugin system | DECIDED | WG-01 and later modules |
| R-D14 | Release scope | Provisional Discover/Explore/Live/Memories groupings | PROPOSED | All |
| R-D15 | Map 2.0 workstream overlap (resolved 2026-12-07: merged as #166, see §4) | A second living plan (`docs/MAP_2_0_ROADMAP.md`, Gemini, uncommitted on the local `feat/map-2-0`) changes `/map` and plans canonical place identity (MAP-05), search (UX-03), historical Atlas (INT-01) and Studio integration (its Phase 6). Proposed: Map 2.0 stays the owner of the `/map` page; anything that creates place identity, visits, regional boundaries or discovery uses this roadmap's packages (WG-03/04/06/23) and Map 2.0 consumes them; this roadmap's packages do not edit `/map` files while Map 2.0 is active. Its uncommitted work should be committed by its owner before WG-03 starts | OPEN | WG-02/03/04/06/07/08/23 |
| R-D16 | Whole-trip shift from PR #164 | Decided (D-25): the trip form no longer moves items; shifting is the WG-10 Move dates proposal with C-03 locks, preview and version-aware undo, one shifter | DECIDED | WG-10 |
| R-D17 | Where roadmap tracking lives | Tracking-only edits go in small docs PRs (first: branch `docs/wg-00-baseline`); package tracking travels on the package's own branch | DECIDED 2026-12-07 (user: "yes to all") | All |

### Blocker register

No implementation blockers have been verified at initial drafting; the static review cannot establish the state of active branches or installed services. Record actual blockers here as they are discovered.

| Blocker ID | Package | Description | Owner / required decision | Next action | Status |
|---|---|---|---|---|---|
| B-01 | WG-03 and later place/map work | Local checkout carried uncommitted Map 2.0 work on `feat/map-2-0` | User / Map 2.0 owner (R-D15) | Resolved 2026-12-07: merged as #166; local checkout on clean `main` | CLOSED |
| B-02 | WG-09, WG-14, WG-15, WG-18, WG-19, WG-21, WG-25, WG-26 | No attachment/file storage exists; these depend on C-06 | User agrees C-06 (R-D06) | Resolved 2026-12-08: storage built in WG-30 PR 2 and used by WG-09/14/15/18/21 in PR 3 (WG-19/25/26 skipped) | CLOSED |
| B-03 | WG-00 regression item | Docker fresh install/upgrade, `SMOKE_TEST.md` and NAS/phone performance not runnable from the agent sandbox | User (NAS access) | Run `SMOKE_TEST.md` on the NAS image when convenient, or accept CI + pg-mem baseline | OPEN |

## 10. Execution log and handoff

Append entries as work happens. Never backdate approval or manufacture test results. A status change must also update the authoritative row in §5. Record no private secrets, tokens, personal documents or raw GPS data here.

### Initial entry — 2026-12-07

- **Event:** Master roadmap drafted from the approved-for-planning feature selection and previous repository review.
- **Baseline:** Static inspection at `abe3cfe66dfe8c689deb173ff0080478504584eb`; actual current HEAD and deployed version not yet verified by the executing agent.
- **Scope:** All 31 selected IDs retained; 29 packages, WG-00 plus 28 delivery packages. Phase sequencing, decisions, estimates and proposed acceptance details require validation.
- **Status:** All packages BACKLOG. No implementation authorized by this document; no application code, schema, repository, PR or deployment changes made during drafting.
- **Next action:** Execute the read-only discovery portion of WG-00, present findings and obtain approval before application code changes or any implementation.

### 2026-12-07 — WG-00 — baseline review presented
- State: BACKLOG → READY
- Agent / branch / HEAD: Claude (Opus 5.5), project thread "Run the WanderGrid master roadmap"; read-only on GitHub `main` `06df290`; roadmap edit on `docs/wg-00-baseline` (not pushed)
- Approval evidence: user's execution prompt of 2026-12-07 authorises the read-only WG-00 investigation and roadmap updates; no implementation approval
- Dependencies verified: none required
- Current-state findings and existing functionality: §3 "WG-00 re-verified baseline", §4 "WG-00 reclassification"
- Decisions / scope changes: proposed R-D01 update, new R-D15–R-D17, contracts C-01–C-07; no scope change
- Completed checklist items: WG-00 items 1, 2, 6, 7
- Files/components changed: `docs/WANDERGRID_MASTER_ROADMAP.md` only
- Tests and actual results: `npx tsc --noEmit` 0 errors; `npm run lint:tokens` clean (214 files); `npm test` 839/839; backend `npm test` 388 pass / 1 skipped / 0 fail; `npx vite build` ok; `tests/e2e` Playwright 70/70. Node 22, pg-mem
- UI verification / migration / security evidence as applicable: none (read-only)
- Limitations or blockers: B-01–B-03; NAS deployment version not checked; local `main` 6 commits behind GitHub
- Review/PR/commit references: none pushed
- Next action and decision required: user signs off WG-00 (baseline, R-D01, R-D15–R-D17, C-01–C-07) and picks the next package to plan. Recommended: WG-02 (critical path to WG-03; benchmark/decision only, no app code)

### 2026-12-07 — WG-00 signed off; WG-02 planned
- State: WG-00 READY → DONE; WG-02 BACKLOG → READY
- Agent / branch / HEAD: Claude (Opus 5.5); GitHub `main` `06df290`; roadmap branch `docs/wg-00-baseline` (not pushed)
- Approval evidence: user tapped "WG-02 spatial evaluation" on the card "Sign off WG-00 and pick which package I plan next?" (2026-12-07 20:02 UTC). No implementation approval for WG-02 yet
- Dependencies verified: WG-00 DONE
- Current-state findings: §7 WG-02 "Investigation and plan"
- Decisions / scope changes: R-D01 decided; R-D15–R-D17 still open; WG-02 decisions (1)–(3) asked
- Files/components changed: roadmap only
- Tests: none new (read-only); baseline from the WG-00 entry stands
- Next action and decision required: user approves the WG-02 plan (and decisions 1–3) before any file outside the roadmap is added

### 2026-12-07 — WG-02 — approved
- State: READY → APPROVED → IN_PROGRESS
- Approval evidence: user in the project thread, 2026-12-07 20:15 UTC: "approve WG-02. yes to all" (answers the plan's decisions: (1) bench tool committed under `tools/spatial-bench/`, (2) the user will repeat the run on the NAS, (3) synthetic data plus geoBoundaries; and R-D17: push the roadmap branch as a docs PR)
- Scope: exactly the §7 WG-02 plan; no app, schema, dependency, CI or deployment change
- Next action: build the bench on branch `feat/wg-02-spatial-bench`, run the matrix, record results

### 2026-12-07 — WG-02 — results, IN_REVIEW
- State: IN_PROGRESS → IN_REVIEW
- Agent / branch / HEAD: Claude (Opus 5.5); branch `feat/wg-02-spatial-bench` from `docs/wg-00-baseline` (local, not pushed)
- Files changed: `tools/spatial-bench/` (new: `geo.mjs`, `generate.mjs`, `reference.mjs`, `approaches.mjs`, `regions.mjs`, `run.mjs`, `summarize.mjs`, `local.sh`, `compose.yml`, `geo.test.mjs`, `package.json`, `README.md`, `results/sandbox-2026-12-07.json`), `docs/SPATIAL_EVALUATION.md` (new), `docs/DECISIONS.md` (D-16 Open), this roadmap. No app, schema, app dependency, CI or deployment change
- Results: every approach exact on every query at 10k/100k/1M (including 180° and poles); plain Postgres fastest for point queries; PostGIS 10–25× faster for corridors; H3 and earthdistance never best; full-resolution boundaries ~310 MB heap in JS vs 71 MB in PostGIS. Details in `docs/SPATIAL_EVALUATION.md`
- Tests and actual results: `sh tools/spatial-bench/local.sh --sizes 10000,100000,1000000` completed (≈16 min); `docker compose -f tools/spatial-bench/compose.yml up` checked at 10k in the sandbox; `node --test geo.test.mjs` 9/9; repo checks unchanged: `npx tsc --noEmit` 0 errors, `npm run lint:tokens` clean, `npm test` 839/839, backend `npm test` 388 pass / 1 skipped
- Limitations: sandbox, not the NAS; synthetic data; great-circle routes instead of roads; CPU per query not captured; spherical distances only
- Next action and decision required: user decides D-16 (recommended A: plain Postgres, PostGIS deferred to triggers), runs the NAS repeat (README), and authorises pushing `feat/wg-02-spatial-bench` as a PR. DONE only after that sign-off

### 2026-12-07 — WG-02 — D-16 decided
- State: IN_REVIEW (unchanged)
- Approval evidence: user chose "Plain Postgres, PostGIS later" on the card "Decide how WanderGrid answers location queries (D-16)?" (2026-12-07 21:02 UTC)
- Spatial contract for later packages: `lat`/`lon` columns + B-tree `(lat, lon)`, one shared spherical module (server, app, local mode); PostGIS only via its own sub-plan when a D-16 trigger is met
- Remaining for DONE: NAS repeat (or the user's waiver), the user's go to push `feat/wg-02-spatial-bench` as a PR, and sign-off

### 2026-12-07 — WG-02 — NAS repeat waived
- Approval evidence: user, 2026-12-07 21:05 UTC: "I'm ok to skip it"
- All WG-02 checklist items now checked; acceptance met on sandbox evidence (labelled). Awaiting the user's sign-off for DONE and a go to push `feat/wg-02-spatial-bench` as a PR

### 2026-12-07 — WG-02 — DONE
- State: IN_REVIEW → DONE
- Approval evidence: user, 2026-12-07 21:07 UTC, "yes go ahead" to "push the benchmark branch, open its PR and mark WG-02 DONE?"
- Merge status: branch `feat/wg-02-spatial-bench` pushed as a PR to `main`, stacked on the docs PR #165; not merged
- Next eligible packages: WG-03 (needs WG-00 + WG-02, both DONE) and WG-01, WG-09, WG-10 (need WG-00). Recommended next: WG-03 Canonical Places Library; plan only, no implementation without approval

### 2026-12-07 — WG-03 — planned; Map 2.0 reconciled
- State: WG-03 BACKLOG → READY
- Agent / branch / HEAD: Claude (Opus 5.5); `docs/wg-03-plan` (stacked on #167, `main` `af6dd02` merged in)
- Findings: Map 2.0 merged as #166 after WG-00; reconciled in §4 (P06 larger, A07 map export, M04 annual recap only, public map links recorded as existing and excluded from expansion); B-01 closed
- Plan: §7 WG-03 "Investigation and plan"; decisions (1)–(4) asked
- Files changed: roadmap only
- Next action: user approves WG-03 (and decisions 1–4) before any code

### 2026-12-07 — WG-03 — approved
- State: READY → APPROVED → IN_PROGRESS
- Approval evidence: user in the project thread, 2026-12-07 21:13 UTC: "approve WG-03. yes to all"
- Scope: the §7 WG-03 plan, slice by slice; slice 3a (schema, cores, API, backup, local mode, tests) first on `feat/wg-03a-places`; check-in with the user before 3b
- Next action: implement slice 3a

### 2026-12-07 — WG-03 — slice 3a built (check-in)
- State: IN_PROGRESS (slice 3a complete locally; 3b not started)
- Agent / branch / HEAD: Claude / `feat/wg-03a-places` (local, not pushed)
- Approval evidence: "approve WG-03. yes to all" (2026-12-07 21:13 UTC)
- Decisions / scope changes: D-17 recorded; refinements (a)–(c) in §7 WG-03 "Slice 3a progress" for the user to confirm
- Completed checklist items: WG-03 items 1 and 2
- Files/components changed: backend_files/geo/*, backend_files/places/*, dbSchema.js, schema.sql, records.js, server.js, jobs.js, test helpers and tests; services/places.ts, services/placesLocal.ts, tests/unit/placesLocal.test.ts; docs/DECISIONS.md
- Tests and actual results: see §7 WG-03 "Checks"
- Limitations or blockers: local-mode backup lacks places (pre-existing pattern); no UI until 3b
- Review/PR/commit references: local commit only; push and PR need the user's go
- Next action and decision required: user reviews 3a and the refinements, allows push/PR, then 3b (UI)

### 2026-12-07 — WG-03 — 3a refinements approved, branch pushed
- Approval evidence: user, 2026-12-07 21:39 UTC: "yes for all decisions" (refinements (a)–(c), push + PR for 3a, then 3b)
- Review/PR/commit references: `feat/wg-03a-places` pushed; PR opened (stacked on #168, base `main`); not merged
- Next action: slice 3b (Places tab, save/link flows); merging #165/#167/#168 only on the user's explicit go

### 2026-12-07 — WG-03 — slice 3b built (check-in)
- State: IN_PROGRESS (3a PR #169 open; 3b local on `feat/wg-03b-places-ui`, stacked, not pushed)
- Merges: #165, #167, #168 squash-merged on the user's card choice (2026-12-07 21:41 UTC, "Merge 165, 167, 168 now")
- Completed checklist items: WG-03 item 3
- Tests: see §7 WG-03 "Slice 3b progress"
- Next action: user reviews 3b and allows push + PR, then 3c (reviewed backfill suggestions + stop linking)
- 2026-12-07 22:11 UTC: user "yes and continue with 3c": 3b pushed and PR opened; 3c started

### 2026-12-07 — WG-03 — slice 3c built (check-in)
- State: IN_PROGRESS (3a PR #169, 3b PR #170 open; 3c local on `feat/wg-03c-places-backfill`, not pushed)
- Approval evidence: user, 2026-12-07 22:11 UTC: "yes and continue with 3c"
- Completed checklist items: WG-03 items 4 and 5 (items 1-5 done; item 6 partly: access, backups, import/export verified, no UI load test)
- Tests: see §7 WG-03 "Slice 3c progress"
- Next action: user allows push + PR for 3c; then WG-03 can move to IN_REVIEW for sign-off
- 2026-12-07 22:47 UTC: user "yes": 3c pushed and PR opened

### 2026-12-07 — WG-03 — merged, IN_REVIEW
- State: IN_PROGRESS → IN_REVIEW
- Approval evidence: user, 2026-12-07, "merge them and proceed" (merge #169, #170, #171)
- Review/PR/commit references: squash-merged in order: #169 → `1bb00be`, #170 → `d255040`, #171 → `8037f7a`; each branch brought up to date with `main` first and its tree checked identical to the CI-tested head (CI green on all three before merge)
- Completed checklist items: 1–5; item 6 partly (access control, reference behaviour, backups and import/export verified by tests; no load test of the screens with thousands of places)
- Next action and decision required: user signs off WG-03 as DONE (accepting the item 6 gap, recorded as a follow-up), or asks for the load test first

### 2026-12-07 — WG-04 — planned
- State: BACKLOG → READY
- Agent / branch / HEAD: Claude (Opus 5.5); roadmap branch `docs/wg-04-plan` from `main` `8037f7a`
- Dependencies verified: WG-03 merged (IN_REVIEW, awaiting sign-off)
- Findings and plan: §7 WG-04 "Investigation and plan"; decisions (1)–(4) asked
- Files changed: roadmap only
- Next action: user approves WG-04 (and decisions 1–4) before any code

### 2026-12-07 — WG-04 — approved
- State: READY → APPROVED → IN_PROGRESS
- Approval evidence: user in the project thread, 2026-12-07 23:07 UTC: "approve for visits and collections, for the build proceed with all automatically while maintaining their own tests" (decisions (1)–(4) as recommended; the user waived the check-in between slices)
- Scope: the §7 WG-04 plan; slices 4a, 4b, 4c, each on its own branch with its own tests; pushing and merging still need the user's go
- Next action: implement 4a

### 2026-12-07 — WG-04 — slices 4a–4c built, IN_REVIEW
- State: IN_PROGRESS → IN_REVIEW
- Agent / branch / HEAD: Claude (Opus 5.5); `feat/wg-04a-visits` → `feat/wg-04b-visits-ui` → `feat/wg-04c-collections-ui` (stacked on `docs/wg-04-plan`, all local, not pushed; bundles in project files `wg-04/`)
- Approval evidence: "approve for visits and collections, for the build proceed with all automatically while maintaining their own tests" (2026-12-07 23:07 UTC)
- Decisions: D-18 recorded; UI decisions 361, 362
- Completed checklist items: WG-04 items 1–5
- Tests and actual results: §7 WG-04 "Checks"
- Limitations: Studio "Add from a collection" has no e2e; collections are personal only (sharing deferred by decision 2)
- Next action and decision required: user allows pushing the four branches and opening their PRs (roadmap docs, 4a, 4b, 4c), then signs off WG-04 (and WG-03, still IN_REVIEW)

### 2026-12-08 — WG-04 merged; Flights 2.0 merged; WG-05 planned
- WG-04: merged on the user's "yes merge them" (2026-12-08 09:09 UTC): #172 `85ab0aa`, #173 `800efcb`, #174 `7e5f7f8`, #175 `05fb158`; `main` tree identical to the tested `ec878b0`. Stays IN_REVIEW until the user signs off (WG-03 likewise)
- The user's Flights 2.0 PR #176 (outside this roadmap): main merged into it keeping both sides (tables in `dbSchema.js`/`schema.sql`), an e2e test changed to look at the visible flight row; merged 2026-12-08 on the user's "merge" (`012f985`)
- WG-05: BACKLOG → READY; plan in §7 WG-05; decisions (1)–(4) asked; roadmap only (branch `docs/wg-05-plan`)
- Next action: user approves WG-05 before any code

### 2026-12-08 — WG-05 — approved, built, IN_REVIEW
- State: READY → APPROVED → IN_PROGRESS → IN_REVIEW
- Approval evidence: decision card answer "Approve all four recommendations" (2026-12-08 09:57 UTC): server short-link resolver, `capture` provenance, confident-only pre-choice for names, slices built continuously with tests
- Decisions: D-19 recorded; UI decision 363
- Completed checklist items: WG-05 items 1–5
- Files: `backend_files/places/captureCore.mjs`/`.d.mts`, `places/linkResolver.js`, `placeCore.mjs` (capture), `server.js` (route), `utils/placeCapture.ts`, `services/placeCapture.ts`, `services/places.ts` (resolveLink), `components/new/places/CaptureSheet.tsx`, `PlacesPanel.tsx`, `PlaceSheet.tsx`, `placeUi.ts`, `hooks/usePlaces.ts` (loaded), `views/new/AtlasNew.tsx`, `public/manifest.json` (share_target), tests, docs
- Tests and actual results: §7 WG-05 "Checks"
- Review/PR/commit references: pushed branches `feat/wg-05a-capture` (`3aa432a`), `feat/wg-05b-capture-ui` (`5d008fc`), `feat/wg-05c-share-target` (this roadmap commit on top); no PRs yet
- Limitations: short links not followed against the real Google/Apple hosts from here; share target only where the platform offers it (not iOS Safari)
- Next action and decision required: user allows opening the PRs (5a, 5b, 5c stacked) and later merging; then sign-off for WG-03, WG-04 and WG-05

### 2026-12-08 — Scope: ten packages skipped
- The user, after reviewing the roadmap (2026-12-08 10:39 UTC): "I want to Skip WG13, 16, 17, 19, 22, 23, 25, 26, 27 and 28"
- WG-13 EV road trips, WG-16 offline editing and sync, WG-17 dynamic replanning, WG-19 Immich, WG-22 daily recaps, WG-23 Regional Atlas, WG-25 trip archives, WG-26 Travel Book, WG-27 AI approval and undo, WG-28 help center: BACKLOG → SKIPPED (new status in §2). Plan texts kept for reference
- Knock-on: WG-24 (achievements) depended on WG-23; it will be re-scoped without regional coverage when it is planned. WG-18 (journal) only mentioned WG-16 as optional. No other remaining package depends on a skipped one
- WG-05 PRs opened on the user's "yes do that": #178 (5a), #179 (5b), #180 (5c), stacked on #177 (roadmap)

### 2026-12-08 — WG-01 — planned, built, IN_REVIEW
- State: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW
- Approval evidence: the user's standing authorization (2026-12-08 10:53 UTC): "yes merge them, and then proceed with the next WGs. I will be away from my PC, so I want you to work continuously, build each WG, review it, commit and push, merge once ready, and move to the next one." No deploy, no destructive migration (the change only adds a table)
- Decisions: D-20 (R-D11, R-D13 decided); UI decision 364; five choices listed in §7 WG-01 "Choices made under the standing authorization"
- Completed checklist items: WG-01 items 1–6
- Tests and actual results: §7 WG-01 "Checks"
- Review/PR/commit references: branch `feat/wg-01-api-platform`, one PR into `main`
- Next action: merge once CI is green; then WG-06; WG-01 sign-off by the user

### 2026-12-08 — WG-01 merged; WG-06 — planned, built, IN_REVIEW
- WG-01: CI green on PR #182 (test, backend-postgres, e2e, build-and-push); squash-merged as `ec22fb7` under the standing authorization
- WG-06 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-21; UI decision 365; four choices listed in §7 WG-06
- Completed checklist items: WG-06 items 1, 4, 5, 6, 7; items 2 and 3 partly (see §7)
- Tests and actual results: `npx tsc --noEmit` clean; `npm run lint:tokens` clean; vitest (new `tests/unit/discovery.test.ts` 4); backend (new `test/discoveryCore.test.js` 6, `test/api/discovery.test.js` 5: offline answer with no network, OSM merged with a pack place, Wikipedia outage reported, saved places marked, cache and daily quota, query checks, token scope; `apiPlatform` OpenAPI test covers `/discover`); e2e new `golden/discover.spec.ts` (desktop + mobile); axe on the sheet light/dark, desktop/phone: no new findings. Full-suite figures are in the PR description
- Review/PR/commit references: branch `feat/wg-06-discovery`
- Next action: merge once CI is green; then WG-07 (nearby and route corridors), which builds on this route

### 2026-12-08 — WG-06 merged; WG-07 — planned, built, IN_REVIEW
- WG-06: CI green on PR #183 (test, backend-postgres, e2e, build-and-push); squash-merged as `f8a6392` under the standing authorization
- WG-07 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-22; UI decision 366; five choices listed in §7 WG-07
- Completed checklist items: WG-07 item 2; items 1, 3, 4 partly (see §7)
- Tests and actual results: `npx tsc --noEmit` clean; `npm run lint:tokens` clean; vitest (`tests/unit/discovery.test.ts` +3, `tests/unit/mapDiscovery.test.ts` +2: map view to box over 180°, detour and walking texts, trip days, linked candidate added once, spherical corridor over 180°, route line); backend (`test/discoveryCore.test.js` +4: area checks, line locate/boxes over 180° and at 78° N, detour anchors and unknown detours, Overpass linestring; `test/api/discovery.test.js` +5: map view inside/outside and live sources waiting for a small view, route buffer with OSM along the line and an answer outside dropped, long route places-and-packs only and over-limit refused, route over 180°, routed detours pending/ok/none and walking routes via a stub route store, no route store = unavailable; `apiPlatform` OpenAPI test covers `POST /discover/area`); e2e `golden/discover.spec.ts` +2 (add to a trip day once, desktop + mobile; map page world view asks to zoom in). Full-suite figures are in the PR description
- Review/PR/commit references: branch `feat/wg-07-corridors`
- Next action: merge once CI is green; then WG-08 (map-first planning workspace)

### 2026-12-08 — WG-07 merged; WG-08 — planned, built, IN_REVIEW
- WG-07: CI green on PR #184 (test, backend-postgres, e2e, build-and-push); squash-merged as `8bcc62f` under the standing authorization
- WG-08 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-23; UI decision 367; five choices listed in §7 WG-08
- Completed checklist items: WG-08 item 1; items 2 to 5 partly (see §7)
- Tests and actual results: `npx tsc --noEmit` clean; `npm run lint:tokens` clean; vitest new `tests/unit/tripPlanMap.test.ts` 4 (days incl. ideas, day order and pin numbers, leg estimates, booked items locked, pin as idea, saved places near the trip); e2e new `golden/plan-map.spec.ts` (desktop + mobile: select, booked stays, move by select, pin at map middle, saved place linked, shows in Itinerary). Full-suite figures are in the PR description
- Review/PR/commit references: branch `feat/wg-08-plan-map`, PR #185, merged as `d84d8ca`
- Next action: merge once CI is green; then WG-09 (reservation extraction)

### 2026-12-08 — WG-08 merged; WG-09 — planned, built, IN_REVIEW
- WG-08: CI green on PR #185; squash-merged as `d84d8ca` under the standing authorization
- WG-09 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-24 (R-D09 decided); UI decision 368; five choices listed in §7 WG-09
- Completed checklist items: WG-09 item 1; items 2, 3, 4 and 6 partly; item 5 not started (R-D06)
- Tests and actual results: corpus 9/16 → 16/16 (see §7 WG-09); vitest new `tests/unit/bookingCorpus.test.ts` (17), `tests/unit/walletPass.test.ts` (9: BCBP two legs, year roll-over, no passenger name, Wallet flight by barcode, train by fields, event, voided, store card, cancellation vs policy, broken pass); existing `bookingParser`, `bookingText`, `bookingImport` tests pass unchanged; e2e new `golden/wallet-pass.spec.ts` (desktop + mobile: .pkpass upload adds the flight; cancellation email adds nothing). Full-suite figures are in the PR description
- Review/PR/commit references: branch `feat/wg-09-bookings`, PR #186, merged as `10ad4e9`
- Next action: merge once CI is green; then WG-10 (date shifting and proposals)

### 2026-12-08 — WG-09 merged; WG-10 — planned, built, IN_REVIEW
- WG-09: CI green on PR #186 (test, backend-postgres, e2e, build-and-push); squash-merged as `10ad4e9` under the standing authorization
- WG-10 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-25 (R-D08 and R-D16 decided); UI decision 369; five choices listed in §7 WG-10
- Completed checklist items: WG-10 items 1, 2 and 4; items 3 and 5 partly (opening hours not checked; trip-form path not in e2e)
- Tests and actual results: vitest new `tests/unit/tripShiftPlan.test.ts` (16: C-03 reasons, zero-day, forward with fixed/approved kept and outside/gap/season checks, backward with ticked fixed items and re-asked leave, items-only after a form save, legs out of order, DST clock change on an overnight leg (EU 28 Mar 2027), leap day and year end, past, apply with history and leave, expired/changed/missing refused, undo keeps a later edit, undo restores dropped flown-day fields, path read/write, history cap, form-save preset); `tests/unit/leaveEntry.test.ts` (approved leave no longer follows the form); e2e new `golden/move-dates.spec.ts` (desktop + mobile: preview, booked stay unticked, gap check, nothing saved before confirm, move, Undo restores). Full-suite figures are in the PR description
- Review/PR/commit references: branch `feat/wg-10-date-shift`, PR #187, merged as `cde41f8`
- Next action: merge once CI is green; then WG-11 (City Walk Builder)

### 2026-12-08 — WG-10 merged; WG-11 — planned, built, IN_REVIEW
- WG-10: CI green on PR #187 (test, backend-postgres, e2e, build-and-push); squash-merged as `cde41f8` under the standing authorization
- WG-11 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-26; UI decision 370; five choices listed in §7 WG-11
- Completed checklist items: WG-11 items 1 and 3; items 2, 4 and 5 partly (see §7)
- Tests and actual results: vitest new `tests/unit/cityWalk.test.ts` (9: theme fit and budget, closed-that-day left out, assumed vs sourced visit times, step-free, gardens and hidden gems, too-short budget, locked stop that cannot fit, locked closed stop kept, 2-opt order, routed legs at the walker's pace with pending legs kept as estimates and over-budget note, alternatives, tentative unbooked activities with times and place links, GPX escaping, search radius); e2e new `golden/city-walk.spec.ts` (desktop + mobile: walk from the stay, theme filter, estimate and assumed labels, take a stop out, add to the day with place links and tentative times). Full-suite figures are in the PR description
- Review/PR/commit references: branch `feat/wg-11-city-walk`
- Next action: merge once CI is green; then WG-12 (hiking and outdoor planner)

### 2026-12-08 — WG-11 merged; WG-12 — planned, built, IN_REVIEW
- WG-11: CI green on PR #189 (test, backend-postgres, e2e); squash-merged as `c806115` under the standing authorization
- WG-12 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-27; UI decision 371; seven choices listed in §7 WG-12 (provider evaluation there too)
- Completed checklist items: WG-12 items 1 and 4; items 2, 3 and 5 partly (see §7)
- Migration: new table `planned_routes` (additive, `CREATE TABLE IF NOT EXISTS`); no change to existing tables
- Tests and actual results: backend new `test/plannedRouteCore.test.js` (distance, unknown vs measured climb, 5 m threshold, DIN time, difficulty, loops, thinning of large tracks, track matching incl. simplified tracks, GPX route escaping, validation) and `test/api/plannedRoutes.test.js` (owner-only incl. admins, linking creates no activity, validation, Moves switch refuses writes and elevation, backup includes the table, elevation chunking, cache, missing heights, provider error, limits); e2e new `golden/plan-hike.spec.ts` (desktop + mobile: GPX with heights, figures, trip day, suggested recorded hike, saved plan, activities unchanged). Local full runs: tsc clean, lint:tokens clean, vitest 1166/1166, backend 544/544 (pg-mem), e2e 120/120
- Limitations: Open-Meteo and the routers are not reachable from the build container, so real elevation and path following were only seen through test doubles
- Review/PR/commit references: branch `feat/wg-12-hike-planner`
- Next action: merge once CI is green; then WG-14

### 2026-12-08 — WG-12 merged; WG-14 — planned, built, IN_REVIEW
- WG-12: CI green on PR #190 (test, backend-postgres, e2e, build-and-push); squash-merged as `46de681` under the standing authorization
- WG-14 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-28; UI decision 372; six choices listed in §7 WG-14
- Completed checklist items: WG-14 item 2; items 1, 3, 4 and 5 partly (see §7)
- Migration: none (answers are WG-04 visits; the device copy is localStorage)
- Tests and actual results: vitest new `tests/unit/liveDay.test.ts` (6: trip-local date across the date line and without a zone, no confirmation by the clock, skipped and visited answers, items without a place, fixed vs flexible, cancelled legs, other travellers' legs, overnight leg arrival, next action skipping plans, tickets and transfers, several trips under way, cancelled trips); e2e new `golden/live-today.spec.ts` (desktop + mobile: dashboard "Open today" at a Tokyo morning from a Brussels evening, Not confirmed, Fixed · Booked, tickets, Went writes a visit with the trip zone and leaves the paid activity unchanged, Change answer, Skipped); `golden/live-travel.spec.ts` (offline) still passes. Local full runs: tsc clean, lint:tokens clean, vitest 1172/1172, e2e 122/122 (backend unchanged)
- Limitations: no ticket files (C-06); answering needs a connection
- Review/PR/commit references: branch `feat/wg-14-live-trip`
- Next action: merge once CI is green; then WG-15 (offline packs)

### 2026-12-08 — WG-14 merged; WG-15 — planned, built, IN_REVIEW
- WG-14: CI green on PR #191 (test, backend-postgres, e2e, build-and-push); squash-merged as `f6f0665` under the standing authorization
- WG-15 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-29; UI decision 373; six choices listed in §7 WG-15
- Completed checklist items: WG-15 items 1, 3 and 4; items 2, 5 and 6 partly (see §7)
- Migration: device-side only (v2 localStorage copies become v3 on first read); no server change
- Tests and actual results: vitest new `tests/unit/offlineBundle.test.ts` (10: checksum and tamper detection, v2 migration, map completeness and staleness, sizes, date-line box, places and answers kept, failures recorded, damaged copy listed and never opened, a refresh that does not fit leaves the good copy, sign-out purge per account, readiness); existing `offlinePack.test.ts` (account isolation, workspaces, delayed tile download) unchanged and passing; e2e new `golden/offline-bundle.spec.ts` (desktop + mobile: save writes v3 with place and answer, v2 copy migrated, readiness check, policy text; desktop: sign-out removes every copy); `live-travel.spec.ts` (service worker offline) passing. Local full runs: tsc clean, lint:tokens clean, vitest 1182/1182, e2e 124/124 (backend unchanged)
- Review/PR/commit references: branch `feat/wg-15-offline-bundles`
- Next action: merge once CI is green; then WG-18 (travel journal)

### 2026-12-08 — WG-15 merged; WG-18 — planned, built, IN_REVIEW
- WG-15: CI green on PR #193 (test, backend-postgres, e2e); squash-merged as `4a8103f` under the standing authorization
- WG-18 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-30; UI decision 374; seven choices listed in §7 WG-18
- Completed checklist items: WG-18 item 1; items 2, 3 and 4 partly (see §7)
- Migration: new table `journal_entries` (additive, `CREATE TABLE IF NOT EXISTS`); no change to existing tables
- Tests and actual results: backend new `test/journalCore.test.js` (validation incl. empty entries, moods, highlight and link limits, media references, dangerous keys; ordering, grouping, Markdown export with escaping and unknown places left out) and `test/api/journal.test.js` (owner-only for fellow traveller and admin, public trip link never carries an entry, edit and delete, validation, backup); e2e new `golden/journal.spec.ts` (desktop + mobile: quick entry from Travel mode on the trip-local day, mood, highlights, linked visited place, edit, Markdown export file, fellow traveller sees nothing). Local full runs: tsc clean, lint:tokens clean, vitest 1182/1182, backend 548/548 (pg-mem), e2e 126/126
- Review/PR/commit references: branch `feat/wg-18-journal`
- Next action: merge once CI is green; then WG-20 (Dawarich integration)

### 2026-12-08 — WG-18 merged; WG-20 — planned, built, IN_REVIEW
- WG-18: CI green on PR #195 (test, backend-postgres, e2e); squash-merged as `9a862c4` under the standing authorization
- WG-20 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-31; UI decision 375; eight choices listed in §7 WG-20
- Completed checklist items: WG-20 items 2, 3 and 4; items 1 and 5 partly (see §7)
- Migration: new table `location_tracks` (additive, `CREATE TABLE IF NOT EXISTS`); no change to existing tables
- Tests and actual results: backend new `test/locationCore.test.js` (parsing of numbers, strings, WKT and milliseconds; duplicates, poor fixes, spikes and hidden areas dropped and counted; gaps and flights split the line and stay out of the distance; stops, suggestions on the trip-local day, rejected stops never suggested; hidden areas typed as lines) and `test/api/dawarich.test.js` (admin allow-list, file and other hosts refused, wrong key refused, key never returned or put in an address; sync window and masking, per-member separation, reject, delete, disconnect removes tracks); e2e new `golden/recorded-route.spec.ts` (desktop + mobile, against a made-up Dawarich server on the test machine: admin allows the host while connecting, read the route, summary counts, confirm one suggestion as a visit, turn one down, key not returned, delete). Local full runs: tsc clean, lint:tokens clean, vitest 1182/1182, backend 555/555 (pg-mem), e2e 128/128
- Review/PR/commit references: branch `feat/wg-20-dawarich`
- Next action: merge once CI is green; then WG-21 (activity import enhancements)

### 2026-12-08 — WG-20 merged; WG-21 — planned, built, IN_REVIEW
- WG-20: CI green on PR #196 (test, backend-postgres, e2e); squash-merged as `a749ca4` under the standing authorization
- WG-21 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC)
- Decisions: D-32; UI decision 376; seven choices listed in §7 WG-21; R-D06 stays OPEN (original files not kept)
- Completed checklist items: WG-21 items 2 and 3; items 4 and 5 partly; item 1 not started (R-D06)
- Migration: none; `trip` is a new optional field on activity records
- Tests and actual results: vitest new `tests/unit/activityTrip.test.ts` (workout day by zone, trips offered incl. overlapping and not others' or archived, places along the route, link limits, planned routes followed and not ones linked elsewhere, GPX with and without streams, escaping); `activityMerge.test.ts` (link kept through merge and source removal, app and server copies); `activityImport.test.ts` (re-import of a linked workout adds streams and keeps the link); backend `test/api/activities.test.js` (link validation, kept in the summary list, moves to the remaining source on removal); e2e new `golden/workout-trip.spec.ts` (desktop + mobile: offer, link with a place, no visit created, planned route marked as followed, GPX download name). Local full runs: tsc clean, lint:tokens clean, vitest 1192/1192, backend 556/556 (pg-mem), e2e 130/130
- Review/PR/commit references: branch `feat/wg-21-activity-trips`
- Next action: merge once CI is green; then WG-24 (achievements, re-scoped without WG-23)

### 2026-12-08 — WG-21 merged; WG-24 — planned, built, IN_REVIEW
- WG-21: CI green on PR #197 (test, backend-postgres, e2e); squash-merged as `0f8d488` under the standing authorization
- WG-24 state: BACKLOG → READY → APPROVED → IN_PROGRESS → IN_REVIEW (standing authorization, 2026-12-08 10:53 UTC), re-scoped without WG-23
- Decisions: D-33; UI decision 377; nine choices listed in §7 WG-24
- Completed checklist items: WG-24 items 2 and 3; items 1 and 4 partly (see §7)
- Migration: none (stamps are computed, nothing is stored)
- Tests and actual results: vitest new `tests/unit/achievementsEvidence.test.ts` (places once each through merges; skipped, cancelled and future visits left out; same-day repeats are not returns; recount after a deleted visit; travelling together with members or companions, payer-only, unknown participants, cancelled and future trips; workouts only when Moves is on and only the member's own; existing 14 stamp ids unchanged); `achievements.test.ts` and `atlas20Phase5.test.ts` unchanged and passing; e2e new `golden/achievements-evidence.spec.ts` (desktop + mobile: nature visit and hike shown with what they count from; deleting the visit takes the stamp down). Local full runs: tsc clean, lint:tokens clean, vitest 1197/1197, e2e 132/132 (backend unchanged)
- Review/PR/commit references: branch `feat/wg-24-achievements`
- Next action: merge once CI is green; every remaining non-skipped package is then IN_REVIEW and waits for the user's sign-off

### 2026-12-08 — WG-29 — added, planned, approved; PR 1 built

- New package at the user's request ("plan that build a pack in the app feature"); plan in the Claude Doc "Trip Studio: build a pack in the app (plan)"; the user's decisions A, A, B, A and "let's go with your recommendation" (2026-12-08 20:46 UTC) after comparing AdventureLog's approach
- WG-29 state: (new) → APPROVED → IN_PROGRESS; D-34
- Also: Samer's PRs #200, #192 and #198 merged at his request after merging main and bumping versions; #198's e2e build ran out of memory, fixed by giving the e2e production build a 4 GB heap
- PR 1 (`feat/wg-29-pack-core`): `packBuildCore.mjs` (`buildPack`), `build_pack.mjs` now a wrapper, per-destination country and time zone, `basis: "rule"` + `rule` id in the validator, "Estimated by rule" in the place sheet; Japan and Lebanon rebuild byte-identical (test)
- PR 2 (`feat/wg-29-pack-rules`, contains PR 1): `packRulesCore.mjs` (Wikivoyage parsing, Wikidata facts, class tables, notability score, `applyRules`, `snapshotRows`, `climateNormals`) and `packSources.js` (paced fetchers for Wikivoyage, Wikidata, the query service, Commons, Overpass with mirror cooldown, Open-Meteo; `gatherDraft`); a made-up country builds into a valid pack; TRIP_STUDIO.md §13 lists every rule
- PR 3 (`feat/wg-29-pack-drafts`, contains PRs 1-2): `packDraftCore.mjs` (edits check and overlay, manifest and sources, versions, pack ids, build request) and `packDrafts.js` (build job with progress, cancel and restart recovery; one build at a time; draft review, edits, add a place by Wikidata id, rebuild keeping edits with a list of changes, publish through the pack installer, delete); table `studio_pack_drafts` (admin-only, in backups; a draft restored mid-build is marked failed); the builder credits admin edits to the editorial source
- PRs 1 and 2 merged (#203 `7326462`, #204 `5cdbb6e`); PR 3's backend-postgres run found a race (an un-awaited progress write could land after the build's result on a real database, leaving the draft "building"); fixed by chaining progress writes, 8/8 runs green on Postgres 15
- PR 4 (`feat/wg-29-pack-ui`, contains PR 3): `PackBuilderSheet.tsx` (drafts, new build, review with map, edits, seasons, left-out list, check, save/publish/rebuild), "Build a pack" in the packs sheet, `utils/packDraftView.ts`, `utils/countryZones.ts`, client `studio.packDrafts`, UI decision 378; unit tests (7) and e2e `pack-builder.spec.ts` (desktop and phone; the e2e harness serves the made-up Fakeland in place of the sources); axe 0 findings
- PR 3 merged (#205 `2a68250`); PR 4 is #206
- PR 5 (`feat/wg-29-discover-score`, contains PR 4): `osmNotability` in `discoveryCore.mjs` (Wikidata 8, Wikipedia 6, website 4, hours 3, photo 3, cap 18) added to the score with its reason in words; `overpassMirrors.js` (two-minute rest for a failing mirror) in Discover and the Studio open sources; Discover status `resting` (no request, no quota spent); D-34 note; tests in `discoveryCore.test.js`, `api/discovery.test.js`, `tripStudioOpenSources.test.js`
- WG-29 state: IN_PROGRESS → IN_REVIEW (all five PRs built and merged under the standing authorization; acceptance criteria met in tests with made-up data; not yet checked against the live sources from the user's server)
- Next action: the user's review and sign-off; a first real build (for example Basque Country) on the user's server

### 2026-12-08 — WG-30 — added; PR 1 built

- New package at the user's request ("let's close the remaining gaps for now"); storage chosen on a decision card: a mounted folder on the server (C-06 as written); D-35
- WG-30 state: (new) → IN_PROGRESS
- PR 1 (`feat/wg-30-heritage`): `heritageCore.mjs` (P1435 reader: not deprecated, no end time; designation check in `placeProblem`; merges carry designations), `places/heritage.js` (`POST /api/places/heritage`, token scope places:write, OpenAPI), `heritageToCheck` and two stamps in `utils/achievements.ts`, "Check on Wikidata" in the Achievements sheet; tests: `api/heritage.test.js` (3), unit (2 more), OpenAPI route exercised
- Next action: PR 2 (attachment storage)

### 2026-12-08 — WG-30 — PR 2 built

- PR 2 (`feat/wg-30-attachments`): `attachments/attachmentCore.mjs` (kinds trip/activity/journal, type read from the bytes: PDF, JPEG, PNG, WebP, HEIC, Wallet pass, e-mail, FIT, GPX, TCX, gzipped tracks; each kind takes its own types; 25 MB a file, 40 per item, 2 GB per member; safe names; key `aa/bb/<id>`) and `attachments/attachments.js` (`/api/attachments`: status, list, upload as the raw body, download with its checksum checked, label, delete; `.tmp` then rename, mode 600; sweep at start and every ten minutes for files whose item or owner is gone and stray files); table `attachments` (wiped with the rest, not in the JSON backup); `ATTACHMENTS_DIR` plus a volume in `docker-compose.yml`; not reachable with personal API tokens; R-D06 decided; tests `api/attachments.test.js` (8)
- Choices made under the standing authorization: (1) files are private to the member who added them, fellow travellers and admins included (a boarding pass names its passenger; each traveller keeps their own); adding one to a trip needs write access to the trip; (2) "not in backups unless chosen": the database backups never carry files; the folder is backed up on its own (`docs/OPERATIONS.md`); (3) files are not reachable with personal API tokens (no approved scope)
- Next action: PR 3 (use the storage in bookings, workouts, Travel mode, offline copies and the journal)

### 2026-12-08 — WG-30 — PR 3 built; IN_REVIEW

- PR 3 (`feat/wg-30-use-attachments`): `services/attachments.ts` (client, same byte rules before sending), `components/new/AttachmentList.tsx` (UI decision 380) on the trip Bookings tab, the workout card (original files, WG-21), an opened journal entry (photos, WG-18) and Travel mode (ticket files, WG-14); booking import keeps the original files with the trip (WG-09, on by default, summary names what was not kept); `services/offlineFiles.ts` keeps a trip's PDFs, images and Wallet passes (up to 60 MB) in a Cache Storage cache of the account's own with the offline copy, opened offline in Travel mode, removed with the copy and on sign-out (WG-15)
- Choices made under the standing authorization: (1) workout originals are added on the card, not copied by the bulk importers (a Strava export holds hundreds of files; the member keeps the ones they care about); (2) booking files are kept per trip, not per item (a confirmation often covers several items); (3) a journal entry takes photos once saved (the server checks the entry exists); (4) offline copies skip e-mails (not openable on a phone) and anything past 60 MB per trip
- Tests: `e2e/golden/attachments.spec.ts` (3 tests, desktop and phone: pass import keeps its file, journal photo with a refused PDF, Travel mode ticket opened offline), `workout-trip.spec.ts` adds an original GPX; axe 0 findings light and dark on the file lists
- B-02 closed. WG-30 state: IN_PROGRESS → IN_REVIEW
- Next action: the user's review and sign-off; the storage volume on the server (`ATTACHMENTS_HOST_DIR`, writable by uid 1000)

### Entry template (copy for each transition or material checkpoint)

```markdown
### YYYY-MM-DD — WG-XX — short event title
- State: BACKLOG → READY (or relevant transition)
- Agent / branch / HEAD:
- Approval evidence: user message or other agreed reference; pending if none
- Dependencies verified:
- Current-state findings and existing functionality:
- Decisions / scope changes: decision IDs; none if not applicable
- Completed checklist items:
- Files/components changed: none for read-only inspection
- Tests and actual results: commands, pass/fail, skipped reasons
- UI verification / migration / security evidence as applicable:
- Limitations or blockers:
- Review/PR/commit references: distinguish local, merged and deployed status
- Next action and decision required:
```

### Session handoff template

At the end of each Claude/Codex/Gemini session, provide a compact handoff in the conversation and append the substantive details here:

```markdown
- Current package and status:
- What is already done (evidence):
- Remaining checklist items:
- Pending decisions/blockers:
- Tests executed and actual outcomes:
- Branch / commits / PR / deployment status:
- Next eligible package or next action:
- Explicit approval needed: yes/no and for what
```

## 11. Reusable Claude execution prompt

Copy the prompt below into Claude Code from the WanderGrid project root after placing this document at `docs/WANDERGRID_MASTER_ROADMAP.md` (or substitute its actual path). Use the same prompt for a new session; the roadmap and its log determine what is next. The prompt does not authorize repository writes outside the agreed tracking document or implementation of any unapproved package.

```text
You are the lead engineering agent for WanderGrid. Work from the repository root.

Read docs/WANDERGRID_MASTER_ROADMAP.md IN FULL before doing anything else. It is the authoritative roadmap, package tracker, acceptance checklist, decision register and execution log for this program. Follow its execution protocol exactly. Also read AGENTS.md, CLAUDE.md and the relevant project design, domain, UI, security and testing documentation. Inspect the actual repository; do not assume the documented baseline is still current.

Your task is to execute this roadmap incrementally with me, not implement all 31 features in a single run. Use the existing architecture and extend existing features rather than duplicating them. Keep Trip Studio deterministic, the core self-hosted and usable without mandatory AI or paid services, and preserve existing data, permissions, UX and working functionality.

1. Check current branch, HEAD, working tree, active work and the master tracker. Identify the earliest dependency-ready unfinished package, or resume the active one. If this is the first run, start WG-00 with read-only investigation. Do not modify or discard existing user/agent work.
2. Investigate current implementation and compare it with the package specification. Identify existing functionality, missing pieces, overlaps, dependencies, alternatives, risks, proposed changes, migrations, privacy/security considerations, testing and acceptance criteria. Present an actionable plan and decisions requiring my input. If already implemented, propose verification-only closure. Update the roadmap tracker to READY and record findings/plan if appropriate. STOP and obtain my explicit approval before application code, schema, configuration, dependency, CI or deployment changes.
3. After I explicitly approve the package plan, record that approval, mark APPROVED then IN_PROGRESS in the roadmap before implementation. Execute only approved work, in reviewable increments. Tick detailed acceptance checkboxes only when verified. Update the same file at every meaningful checkpoint, recording decisions, blockers, actual progress and evidence. Stop for my approval if scope or architecture materially changes.
4. Run relevant project tests and required checks, record exact commands/results and limitations, and verify all acceptance criteria. Mark IN_REVIEW and present a summary of changes, files, tests, remaining issues and rollback/migration notes. Mark DONE only after I explicitly sign off and the acceptance gate is satisfied. Do not claim code is merged or deployed unless verified; do not push, merge, deploy or perform destructive migrations without separate authorization.
5. Keep the master file as the sole program progress tracker. At each handoff, record the current status, actual completed work, remaining work, decisions, blockers and next action. Identify the next eligible package but do not implement it until approved. When resuming in a new session, read the tracker and log and continue from the actual current state instead of repeating completed work.

Do not create a second roadmap, speculative implementation prompts, unrelated issues or parallel feature branches. Do not implement unselected features. If the roadmap conflicts with current repository conventions or an approved design contract, report the conflict and propose a resolution instead of guessing. You may update the roadmap document for tracking, but that is not permission to change application code.

Begin now: inspect the repository and the roadmap, report the current package, what already exists, remaining work, blockers and the proposed plan. If this is the first run, perform WG-00's read-only baseline assessment. Wait for my approval before making application changes.
```
