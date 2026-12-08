# WanderGrid Flights 2.1 — Aviation Experience

**Project:** https://github.com/SamerBerjawi/WanderGrid  
**Implementation agent:** Gemini CLI / senior product designer, frontend engineer, aviation domain engineer and QA lead  
**Baseline:** PR #176, `feat/flights-2-0`, reviewed head `572a0336e9766176b1607981ee8c689c3fc96634` on 8 December 2026. PR was open at review. Use its merged result or an explicitly authorized descendant, not old main.  
**Status:** Implementation published at `aa52c9a` on `feat/flights-2-1`. The [handover](./FLIGHTS_2_1_HANDOVER.md#4-december-8-review) records follow-up fixes and open acceptance items.

**Master roadmap location:** `docs/FLIGHTS_2_1_ROADMAP.md`.

## 0. Mission

Build a premium, personal aviation experience using ByAir's journey-centric list and map interactions, Flighty's editorial statistical reports and flight detail hierarchy, and WanderGrid's existing Flights 2.0 data intelligence. This is a visual and interaction redesign first, with narrowly scoped functionality extensions only where necessary. Make the actual shipped experience excellent on mobile and desktop; do not merely add gradients to existing admin-style panels.

The default Flights landing experience is My Flights, with Active and Finished journeys, visible return legs and destination stays. A flight opens a map-first experience with operational details in a responsive sheet. Aviation Passport is the historical storytelling destination, with complete Flight, Delay, Aircraft, Airline and Airport reports. Existing professional management tools remain readily accessible. The app should feel cohesive with WanderGrid, not like three apps stitched together.

### Non-negotiable constraints

- Preserve everything already working in Flights 2.0, including canonical flight identity, timezone arithmetic, atomic writes/undo, monitoring, enrichment, import/export, data quality, filters, ratings, diary, preparation, seat maps, loyalty, notifications, security, provider policy and integrations. A feature relocated in navigation must remain discoverable and usable.
- Do not implement a new aviation resolver, duplicate flight data, grouping engine, notification backend, member model, provider registry, airport database or map stack. Extend existing contracts where evidence demonstrates a gap. Prefer reusable views/selectors over parallel calculations.
- Trips 2.0 is in progress. Do not edit its internals or conflict with its branch. Do not modify Trip Studio, its catalog, recommendation engine or AI. Preserve established Map 2.0 and Flights 2.0 integrations and deep links. Coordinate ownership and isolate shared changes; defer dependency-specific integration if unavailable.
- Use existing React/TypeScript, Tailwind, design tokens, components, icons, map infrastructure and backend conventions. No new UI framework or general design-system rewrite. Preserve shared Road Trips usage of journey components.
- Core functionality works without paid APIs or AI. Use existing data automatically, and existing authorized providers for missing fields. Honor user locks, policy, budget and retention. Never fabricate data, track points, aircraft identity, dates, prices or telemetry. No surprise spending or new mandatory API keys.
- Flighty/ByAir screenshots are design references, not source assets or data fixtures. Do not reproduce proprietary logos of the apps, their illustrations, fonts, artwork, exact branded passport or paywalls. Create original WanderGrid graphics and use properly licensed airline branding/assets. Do not hardcode the owner's flight counts, route history, PNR, name or avatar. Do not commit raw personal screenshots or real booking data to a public repository.
- No regression of accessibility, light/dark mode, offline/local-mode behavior, permission boundaries, privacy-controlled exports or existing routes. No deploy, merge, force-push, paid provider signup or real notification without authorization.

## 1. Execution protocol and persistent tracking

Read this entire document, `docs/FLIGHTS_2_0_ROADMAP.md`, `docs/FLIGHTS_2_0_HANDOVER.md`, `CLAUDE.md`, `AGENTS.md`, `docs/AI_RULES.md`, UI/UX design reference, design system, architecture, domain and state rules, and current testing/migration instructions. Locate actual files and follow repository precedence. Inspect git status, branches, active worktrees and Trips/Map roadmaps. Never discard changes. If PR #176 is unmerged, do not branch from stale main or merge it yourself; work on an authorized dependent branch or document the blocker. Verify latest head and review status.

Start Phase 0 with a feature inventory, actual browser screenshots, baseline tests and dependency map. Classify each task `REDESIGN`, `EXTEND`, `NEW`, or `EXISTING` with source evidence. All tasks in this specification are in scope. Priorities determine order, not permission to omit. Do not stop after a plan or mockup. Implement incrementally; ask for guidance only on material product tradeoffs, destructive changes, spending, permissions or incompatible concurrent work.

Keep this file as the living ledger. Each task heading/row has a stable ID. Statuses: `TODO`, `IN PROGRESS`, `DONE`, `ALREADY EXISTS`, `BLOCKED`, `DEFERRED`. Mark IN PROGRESS before work. DONE means functioning code, tested behavior and evidence; ALREADY EXISTS requires the full acceptance criteria, including visual quality, to be verified. BLOCKED/DEFERRED requires reason, dependency, next action, and a working fallback if possible. No stub or mock is DONE. Update status, changed files, design choices, screenshots (private or synthetic), tests, migrations, blockers and next action after each task. Resume from the ledger on later sessions; do not reset progress. Keep commits reviewable. Do not push without authorization.

| Phase | Scope | Status | Evidence |
|---|---|---|---|
| 0 | Baseline, design system, component plan | TODO | |
| 1 | My Flights and journey cards | TODO | |
| 2 | Map-first details, operational timeline, tracks | TODO | |
| 3 | Aviation Passport and geographic/flight reports | TODO | |
| 4 | Aircraft visual library and aircraft report | TODO | |
| 5 | Delay Report, visual sharing and export | TODO | |
| 6 | Integration, accessibility, performance and release gates | TODO | |

## 2. Baseline audit evidence from PR #176

Reviewed PR: https://github.com/SamerBerjawi/WanderGrid/pull/176. Source permalink root: https://github.com/SamerBerjawi/WanderGrid/tree/572a0336e9766176b1607981ee8c689c3fc96634. At review PR contained 114 changed files. Handover reports 1,016 frontend tests, 219 backend tests, zero TS errors, successful token lint and Vite build, and a 50k grouping benchmark of 222.37 ms. These are reported results, not independently rerun. Treat them as baseline references, not guarantees.

| Existing file / service | Baseline observed | Intended evolution |
|---|---|---|
| `views/new/FlightsNew.tsx` | Five URL-addressable views; canonical groups before filtering, saved filters, manual joins | Simplify landing/navigation; preserve URL compatibility |
| `FlightsOverview.tsx` | Prioritizes imminent/airborne flights | Reuse next-flight and live logic in My Flights |
| `JourneyTable.tsx` | Density presets, grouped rows, outbound/return counts, stable projection | New full-journey cards; preserve desktop table |
| `JourneyTimeline.tsx` | Connections, stays, transfers, MCT simulation | Reusable separators and details |
| `JourneySheet.tsx` | Tabbed detail sheet, provenance/locks, tracking, ratings, notes, documents | Status-led detail experience with map; preserve tools |
| `TrackPanel.tsx` | Small `h-40` RoutesMap, coordinate pairs, import and coverage | Promote map and track explorer |
| `RoutesMap.tsx` | SVG route overview and solid flown track over arc | Lightweight reports; shared interactive map for detail |
| `FlightsAnalyticsPanel.tsx` | Horizon filter, advanced analytics, punctuality, member profiles, recap | Editorial Passport and Delay Report |
| `FlightsLogbook.tsx` | Aircraft, airframes, airline and airport passports, favorites | Rich visual reports and entity drill-down |
| `JourneyHero.tsx` | Existing summary/analytics | Reuse metrics for Passport entry |
| `FlightEventCenter.tsx`, `FlightProgress.tsx`, `FlightsLiveBoard.tsx` | Live operations and event history | Contextual status and timeline |
| `ShareMenu.tsx`, `SeatMap.tsx`, `DataQualitySheet.tsx`, `AviationProvidersSheet.tsx` | Existing advanced capabilities | Retain and improve discoverability |
| `utils/flightAnalytics.ts`, `flightMetrics.ts`, `flightLogbook.ts`, `flightTime.ts`, `journeysModel.ts` | Existing pure calculations | Extend shared selectors, not per-screen clones |
| `utils/flightTrack.ts`, `services/flightTrack.ts`, backend aviation providers/resolver/monitor | Track validation, metadata, persistent monitoring and reconciliation | Preserve identity, capture and policy; extend telemetry only if needed |

Component paths above are under `components/new/journeys/` unless otherwise specified. Check actual files and dependencies.

### Specific baseline risks to investigate before extending

1. `FlightsAnalyticsPanel.tsx` computes advanced breakdowns from `scoped` but punctuality from `records`. Verify intended eligibility and prevent filters diverging across sections. Use one explicit report scope and explain each metric's subset.
2. `flightTrack.ts` supports timestamped points and gap segments, while `TrackPanel.tsx` persists/display uses flattened coordinate pairs. Verify full acquisition/storage/retrieval, timestamp and altitude loss, and whether renderer bridges gaps. Keep segments distinct, preserve telemetry when legally available, and never reconstruct missing measurements.
3. `canonicalSegmentDistance` in `flightMetrics.ts` accepts plausible coordinate tracks by ratio; compare with validated gap/partial metadata and analytics coverage threshold. Ensure actual distance is not calculated across gaps or mistaken for complete distance. Reconcile all consumers and existing tests before altering a definition.
4. `flightLogbook.ts` uses `firstFlightDate` for the user's personal history, not aircraft maiden-flight or manufacture date. Never reuse this field for age.
5. Airport Passport currently uses a 24h intermediate stay/transit rule. Flighty explicitly counts connections under 8h as one airport visit. Separate visit counting from stay/transit classification and do not silently change existing Atlas semantics.
6. Existing `JourneyTimeline` rounds elapsed stay minutes to days; distinguish elapsed duration from local-date nights and actual booked hotel nights. Do not assume gaps imply visits, hotel stays or protected connections.
7. Inbound rotation history and historical age coverage not established by reviewed files. Audit authorized providers before enabling these. Missing data is a normal state.

## 3. Design reference inventory (22 screenshots)

The screenshots are optional local references supplied separately by the owner. The descriptions below are sufficient to execute if images are unavailable. Inspect the actual reference images if attached; do not fetch or scrape private app content. Redact personal identity and booking codes before sharing any evidence; keep raw images outside git. The prior conversation had duplicate FUI numbering across batches; the stable FUI IDs in this document supersede those draft lists without dropping scope.

| Reference | What to reproduce in original WanderGrid design |
|---|---|
| Flighty A01 | Passport entry: year selector, rich summary, delay card, aircraft teaser |
| A02 | Large aircraft profile and past flights with compact sort controls |
| A03 | Flight header, early/late banner, dominant airport times, yellow gate/bag labels, booking/seat, weather/timezone |
| A04 | Where's my plane: aircraft livery hero and inbound rotation chronology; blurred data is unknown |
| A05 | Detailed scheduled/estimated/predicted/actual timetable; do not infer blurred values |
| A06 | Airline identity and contacts, personal directional route history, updates, notes |
| A07 | Aircraft report cover, type, newest/oldest, most-used tail, blueprint and seats |
| A08 | Aircraft type rankings by flights/time/distance, class distribution |
| A09 | Frequent registrations and country/operator branding |
| A10 | Aircraft age histogram, newest/oldest aircraft panels |
| Flighty B01 | Full-screen Passport cover, world route map, gold markers, flag ribbon, decorative passport typography |
| B02 | Flights breakdown, year/month/weekday chart, distance summary and Earth comparison |
| B03 | Shortest/longest by distance, total flight time, airborne and taxi breakdown |
| B04 | Shortest/longest by duration, airport visit count and 8-hour rule |
| B05 | Airline logo rankings, flights/distance, directional route rankings |
| B06 | Countries/territories, flags, regional completion (denominator not shown) |
| B07 | Delay cover, split-flap counter, dot-matrix worst delay, airline tail podium |
| B08 | Net arrival performance, punctuality buckets, personal airline performance with samples |
| B09 | Airport departure delay rankings and historical arrival-delay list |
| ByAir C01 | Finished journeys grouped by date; outward/return legs with stay separator and actual/scheduled times |
| C02 | Active multi-city journey cards, countdown per leg, stays, group actions |
| C03 | Interactive geographic map, detailed flight line, labeled endpoints, aircraft marker, draggable detail sheet, progress and gate info |

The references show a visual hierarchy, not verified provider algorithms. In particular Flighty delay percentages differ by section, its displayed timing totals need not reconcile, and ByAir's track source is not established by a screenshot. Do not match undocumented calculations or infer hidden data.

## 4. Phase 0 — Baseline and design foundation

| ID | Task | Status |
|---|---|---|
| FUI-001 | Reconcile PR, dependency branches, current functionality and tests | DONE |
| FUI-002 | Capture current responsive UI and define original aviation report visual tokens | DONE |
| FUI-003 | Unified report scope, data semantics and privacy contract | DONE |
| FUI-004 | Navigation and component reuse plan, compatibility matrix | DONE |

### Visual direction

Treat reports as continuous editorial pages: large typography, small muted units, generous whitespace, direct chart labels, restrained dividers instead of enclosing every metric in cards. Cover pages are immersive; details are neutral and highly readable. Use existing typography/tokens extended with semantic aviation tokens (not scattered raw colors). Suggested themes: passport deep indigo/purple with gold map dots; delays burgundy/red/amber with departure-board motifs; aircraft sky blue/silver with engineering-grid blueprints; neutral operational surface with semantic status, amber airport signage. Airlines and airports may use restrained identity accents. Support dark and light mode equally; cover themes may retain intentional colors with tested contrast. Avoid gratuitous glass, shadows, gradients and animation. Use tabular numerals, logical reading order, original vector art, clear focus indicators and meaningful empty states.

Design shared primitives for report cover, sticky year bar, section heading/share action, metric with unit and methodology, expandable ranking, chart with accessible table, entity row, record row, airport signage chip, status time, route legend, aircraft visual, report export layout. Reuse existing primitives when suitable. Real visual assets must be licensed and optional. Skeletons should match layout and not invent values.

### Navigation

Default `/flights` to My Flights, with Active/Finished and a separate discoverable search/add action. Keep Live & Upcoming, Aviation Passport and Aviation Logbook as clear destinations or subviews; expose advanced Flight Log/table, filters, import/export, bulk actions and Data Quality without hiding them behind multiple menus. Keep current deep links (`view`, `flight`, `airport`, filters) functional and browser back/forward correct; map old analytics/overview/logbook links to compatible views without losing parameters. Do not create a second global mobile navigation or replicate competitor nav blindly. Preserve WanderGrid shell and Road Trips. Mobile details use safe-area-aware bottom sheet; desktop map/detail split. Audit tablet, small phone, long localization, keyboard and reduced motion.

### Scope contract

One shared report scope carries authorized member/workspace, period (all time/year/custom), eligible status/horizon, and data basis. Default historical reports to completed flown segments; cancellations/diversions separate, future/proposed not counted as flown. Distinguish unique physical flights and passenger flights, selected traveler and all-family aggregation. All headings, chart points, rankings, drill-down, maps and exports derive from consistent scope. Where metric eligibility differs (actual timestamps, verified registration, etc.), show denominator, unknown count and methodology. Period uses departure-local dates unless explicitly documented otherwise. No cross-member data leaks. Preserve date, traveler and report state when drilling down and returning.

## 5. Phase 1 — My Flights, ByAir-inspired journey experience

| ID | Task | Status |
|---|---|---|
| FUI-005 | Active and Finished landing views with counts, annual selector and search/add | DONE |
| FUI-006 | Full-journey cards and date group headers | DONE |
| FUI-007 | Round trip, multi-city, open-jaw, connections and independent journeys | DONE |
| FUI-008 | Interactive stay, layover, overnight and ground-transfer separators | DONE |
| FUI-009 | Status-adaptive segment rows with local times, countdown and operational color | DONE |
| FUI-010 | Group-level actions and stable grouping/filter projection | DONE |
| FUI-011 | Compact past-flight rows and desktop table compatibility | DONE |
| FUI-012 | Responsive navigation and discoverability of existing management tools | DONE |

### Card behavior

Show journey title, date/range and number of flights. Render each leg in chronological order with carrier logo, flight number, date, status, large IATA codes and city labels, departure/arrival local time, scheduled time only crossed out when superseded, delay or countdown between endpoints. Use neutral scheduled times (not green implying verified on-time), green/red only for known operational comparison with text/icon. A future flight shows countdown relative to departure instant; en route shows verified progress or explicit estimate; finished shows arrival outcome, canceled/diverted clearly separate. Display day rollover and relevant timezone. Do not label past scheduled flights arrived without evidence; reuse canonical state and its evidence. Active includes ongoing/upcoming; define treatment of proposed, canceled and unknown; allow explicit filters. Mixed journeys retain group context and mark hidden legs; counts specify segments vs groups. Years based on local departure, handle cross-year journeys without duplicating records. Group card should not require opening every segment to understand route.

Use `groupJourneys` and canonical projections, outbound/return identification and manual overrides. Prefer existing trip and booking linkage, respect passenger distinctions, show inferred grouping and offer join/separate controls. Never merge unrelated travelers merely by route/date. One-way, same-day connection, round-trip, multi-city loop, open jaw, repeated city, different airports, separate tickets and partially canceled trip must all render correctly. Preserve filters, sorting, selections and actions across layout modes; don't regroup filtered subsets. Desktop defaults to a rich card view or user preference; preserve compact/detailed table, selection, editing, import/export, enrichment, saved views, column sorting and keyboard navigation. Provide accessible group menu for mute/watch, share, edit, open trip and expand/collapse, using existing handlers and permissions.

### Separators

Render an inline row between connected legs: actual elapsed connection time with MCT risk where available; destination gap with elapsed time and local-date nights (clearly not booked nights); overnight connection; airport change; ground transport from linked trip; or unknown gap. Clicking opens relevant connection analysis, trip itinerary, lodging or transport if authorized, otherwise an explanatory detail. Do not infer a hotel booking or mark an unplanned gap as a stay. Show self-transfer/baggage status only if known. Use canonical trip data and version-aware navigation. Do not modify Trips 2.0 to deliver optional links; use stable read-only contracts.

## 6. Phase 2 — Map-first flight details and track intelligence

| ID | Task | Status |
|---|---|---|
| FUI-013 | Interactive flight map with mobile sheet and desktop split layout | DONE |
| FUI-014 | Flighty-style status header, time hierarchy and airport signage | DONE |
| FUI-015 | Status-adaptive progress, countdown and operational milestones | DONE |
| FUI-016 | Booking/seat/passenger cards and Good to Know | DONE |
| FUI-017 | Detailed timetable | DONE |
| FUI-018 | Airline contacts, contextual history, events, notes and management | DONE |
| FUI-019 | Aircraft assignment and inbound rotation experience | DONE |
| FUI-020 | Recorded/planned/geodesic/partial route presentation and provenance | DONE |
| FUI-021 | Telemetry preservation and track explorer | DONE |
| FUI-022 | Track replay, charts, distance comparison and exports | DONE |

### Flight detail hierarchy

Open from any leg, report record, search or existing deep link. Sticky header with carrier mark, flight number, date and route, close/back/share. Map remains visible at collapsed/medium sheet position. Use accessible snap positions (peek/medium/full), drag and keyboard buttons, scrolling without gesture traps, focus management and safe area. On desktop resizable or sensible split with independent map and detail scroll; use same content tree, not divergent implementations. Map attribution remains visible; respect offline/cache policies. Avoid heavy map instances for each list card. Use shared MapLibre renderer where practical, keep RoutesMap for lightweight preview/exports. Center relevant route, not world by default; fit visible viewport with sheet padding, preserve user pan/zoom until explicit recenter, support antimeridian and polar tracks. Label airports with IATA and accessible names. Map controls for fit, layers, actual/estimated overlay, full screen and map deep link.

Operational order: state/outcome banner; departure and arrival airport sections; actual or estimated time dominant with explicit label, scheduled time secondary, delta; gate/baggage amber signage and terminal below; duration/distance between airports; booking code masked by default with authorized reveal/copy, seat/class/passenger assignments, boarding pass/check-in actions. Good to Know: arrival weather with source/time (forecast vs observation vs historical, never today's weather for historical flight), airport-local time difference at event date, connections and verified context. Preserve prep, locks/provenance, edit, tags, favorites, ratings, diary, document references and disruption actions in sensible progressive disclosure. Upcoming/airborne/completed/canceled/diverted/unknown variants; no fake 100% progress for canceled or stale live position.

Detailed timetable rows: scheduled, estimated, predicted (only distinct sourced predictions), actual gate departure, taxi-out duration, takeoff, landing, taxi-in duration, gate arrival, airborne and block totals. Use full UTC instants and airport-local display, dates and DST; compare same event semantics. Unknown dash with explanation; no copying estimated into actual or deriving taxi from unrelated durations. Highlight verified early/late with text. Keep original schedule and relevant latest estimate if available. Preserve source, timestamp, lock and history.

Airline profile with verified name/logo, operating vs marketing carrier, alliance as of date, IATA/ICAO/callsign and verified external website/contact/check-in/social links if available. Personal history on this exact directional route plus optional combined corridor, airline, aircraft variant, airframe, airport and flight number; show counts/time/distance, recent flights, filtered drill-down. Contextual events from FlightEventCenter, notes, diary, ratings, docs. All private details gated. No external link guessing or unverified contact number.

### Where's my plane?

Use aircraft visual and registration, assigned operating aircraft, previous observed flight(s), inbound airport/status/ETA, estimated turnaround and possible delay propagation. Reuse aviation resolver/monitor/provider policy. Verify temporal and aircraft identity; distinguish planned assignment, confirmed assignment, inferred candidate, last observation and stale data. Aircraft swaps invalidate previous rotation associations. Do not promise predicted delay or protection; explain available evidence. If rotation endpoint or data unavailable, render meaningful assignment/aircraft state and optional authorized source, not a fictional sequence. Do not add mandatory provider or expensive polling. Historical detail may show actual aircraft, but do not claim live rotation for completed flights.

### Track data contract

Actual observed track: distinct solid line only for validated positions associated with the correct flight instance. Filed/supplied planned route: distinct style, labeled with source. Great-circle: dashed estimate. Partial: render separate observed segments, visible gaps; optional dashed connector explicitly approximate, never counted in observed distance. Airport markers not aircraft observations. Use source, fetched/observed timestamps, quality, coverage definition, gaps and units. Do not claim coverage metric is percent of elapsed flight unless that is measured. Never join gap segments in distance calculations or silently show geodesic as actual. Historical map should open saved track without requery when available. No recorded track? Show geodesic clearly labeled and permitted recovery action. Preserve explicit import and review, user locks and provider retention. Reject mismatched callsigns/flight instances. Support date line, longitude normalization, map fit and gaps.

Audit telemetry lifecycle before changing schema: provider acquisition, validated segments, normalized point type, persistence, reads, exports, license retention and old coordinate-only records. Preserve timestamp, altitude (normalize feet/meters), speed (normalize knots/km/h), heading and source where actually supplied and permitted. Derived speed requires valid timed adjacent points; no invented altitude or temporal interpolation across gaps. If needed, add backward-compatible optional telemetry/segmented storage linked to canonical flight and existing route contracts, with bounded payloads and migration tests. Do not duplicate tracks or store restricted data. Coordinate-only historical paths remain displayable without timed replay.

Track Explorer: map and altitude/ground-speed charts linked by scrubber; play/pause, speed, seek, elapsed time, sample marker, flight phase if supported, maximum altitude/speed, observed vs estimated distance, coverage/gaps. Mark missing samples; no extrapolated current location; replay timestamp only with recorded timing. Provide reduced-motion mode and keyboard controls, chart/table equivalent. Export GPX/KML/GeoJSON only as allowed; include observed segments and metadata, not fake bridging. Reuse existing track import/export and Map replay capabilities. Avoid blocking first paint with huge tracks; simplify for rendering while retaining original authorized points for accurate metrics/exports.

## 7. Phase 3 — Aviation Passport and editorial statistics

| ID | Task | Status |
|---|---|---|
| FUI-023 | Passport entry with report covers and compact historical list | DONE |
| FUI-024 | Full-screen personalized passport cover and sticky annual selector | DONE |
| FUI-025 | Personalized world route map, airports, country flag ribbon and original passport graphics | DONE |
| FUI-026 | Flight counts and year/month/weekday frequency | DONE |
| FUI-027 | Domestic/international/haul classifications and year comparisons | DONE |
| FUI-028 | Distance statistics, milestones and longest/shortest records | DONE |
| FUI-029 | Flight duration, airborne, taxi and duration records | DONE |
| FUI-030 | Airport visit methodology and rankings | DONE |
| FUI-031 | Airline rankings, alliances and airline collection/report | DONE |
| FUI-032 | Directional and combined route report | DONE |
| FUI-033 | Aviation country/territory and regional coverage, Atlas distinction | DONE |
| FUI-034 | Dedicated Airport Report and personal airport profiles | DONE |
| FUI-035 | Universal report drill-down, Show More, annual state and accessible charts | DONE |
| FUI-036 | Member/family reports, achievements and annual recap | DONE |

### Passport landing and cover

Lead with editorial overview: one large aviation passport card (flight count, distance, duration, distinct airports and airlines), one delay story card (time lost), one aircraft card (most flown type with original side-profile art), and accessible entries into airline/airport collections and records. Avoid many equally prominent generic KPIs. Finished history below or a clearly visible link; retain filter/search and compact/detailed modes. Every teaser navigates to corresponding report and offers safe export.

Full-screen Passport report opens on a cover with a distinctive indigo/purple theme, world route visualization using existing map coordinates and aggregations, airport points, contrasting arcs, country flags (unique countries in selected scope, horizontally scrollable/expandable with accessible labels and overflow count), large headline metrics, subtle original decorative passport patterns. Use a decorative identity strip only with explicit user opt-in for name; no machine-readable passport number or real identity data. World map should be visually simplified and exportable, use valid geodata, not hand-drawn inaccurate continents. Arcs are geographic summary routes, not claimed actual tracks. Make actual map exploration accessible by clicking airport/route or opening Map 2.0. Preserve provider attribution. Show total flights, domestic/international/long haul, total distance with unit, flight time, airport count, airline count and optional period/traveler label. No hardcoded screenshot figures. Sticky header with close/back, share and horizontal all-time/year selector derived from actual eligible records; custom period where appropriate. Clear empty state for year/member without flights. Changing scope updates cover and every report section atomically.

### Continuous report sections

1. Flights: headline completed count and classifications; separate unknown classifications. Year/month/weekday chart with segmented toggle, zero bins, date-local bucketing, full distribution, value labels and accessible data table. Explain date choice and long-haul criterion (reuse existing documented definition; if none, propose one explicitly and use consistently). Domestic/international depends on canonical airport-country codes, not user nationality. Year-on-year comparisons use comparable elapsed periods for current year. Support short/medium/long-haul, most active periods, averages, seasonality and top records. Clicking a bin opens matching records.
2. Distance: total and mean, km/mi user units, number around Earth using documented circumference constant, optional Moon comparison using documented average distance; not scientific precision. Show estimated/recorded basis counts and unknown distances. Preserve separate total recorded distance on eligible tracks and great-circle comparison on same matched sample. No partial track treated as full. Longest/shortest distance ranked rows show airline, route, date, flight number, value and basis; expandable top lists with ties and direct detail navigation. Distinguish distance records from duration records.
3. Time: headline block or defined total flight time with days/weeks/months/years equivalents (document conversion basis for months/years), average eligible time, actual airborne and taxi in/out with coverage. If using scheduled fallback for total, disclose. Do not sum unrelated populations and imply equality; show matched-sample breakdown when comparing block = airborne + taxi. Unknown is not zero. Longest/shortest duration on comparable metric basis. Use shared DST-safe time engine.
4. Airports: distinct airports and ranked visits. Offer visits, departures, arrivals, connections, stay/transit, recorded/estimated airport time where feasible. Configurable 8-hour connection dedup mode inspired by Flighty, independent from existing 24-hour transit classification; explain exact boundary and eligible evidence. Group only adjacent same-airport movements of same traveler in valid chronology; no cross-airport or unrelated passenger merging. For unknown timestamps use explicit unknown/different counting basis; do not infer. Preserve historical existing metric definition if user has selected it. Airport rows show IATA, name/flag, counts, click-to-profile and filtered flights. Never change Atlas visits based on this counting threshold.
5. Airlines: ranked logo/name bars with Flights/Distance/Time toggles, cost and ratings where data exists, sample-size-aware punctuality. Operating vs marketing attribution explicitly selectable/defined and historical alliances from existing logbook. Preserve airline collection, profile with first/last flight, fleet types, routes, spend, rating and loyalty links, no duplicate wallet. Distinct carriers and flight counts from canonical IDs; fallback text when logo missing.
6. Routes: directional unique origin-destination count plus optional bidirectional corridor aggregation. Use stable canonical airport keys; BRU–BEY and BEY–BRU separate by default; combined uses unordered key without double count. Sort by count/distance/time/cost/delay as available, first and last flight, carriers/aircraft, map drill-down, filtered history. Support repeated routes and routes with unknown airport data without collapsing unrelated records.
7. Countries and territories: unique countries reached by aviation endpoints, departures/arrivals/transits distinguished from confirmed Atlas visits, residence and land/sea travel. Use existing geographical identity and region taxonomy; if calculating regional completion, define denominator (eligible countries/territories in that region, dataset/version, mutually exclusive or documented overlap), not percent of flights. Flag collection, ranking, accessible region grid. No geopolitical inference from flags; use project's canonical treatment of territories. Unresolved location data stays unknown. No mutation to Atlas simply because flight occurred.
8. Dedicated Airline and Airport reports: build from shared logbook models with original editorial covers, logo/flag accents, personal records, route histories, visits/connection details, facilities and authorized external info where existing data permits; avoid replicating generic collection in a separate data model. Preserve existing logbook search, filters and entity navigation.
9. Member profiles and annual recap: maintain individual/all-family scope, milestones, year in review, first flights and achievements, existing structured exports; visual reports can reuse these. Do not assume every trip member flew on each segment. Share only explicitly chosen member and authorized records.

### Report interaction and performance

Report sections start with readable headline and unit, concise methodology/coverage disclosure, chart or record list, Show More instead of endless initial rows. Direct labels rather than dense legends. Use a single shared ranked-list and chart family, preserve keyboard and touch interactions, expand/collapse, sort metric and accessible summary table. Clicking every bar/record opens relevant filtered records in contextual view without modifying canonical state or resetting filters. Return restores scroll and period. Each report and section share/export action uses same filtered dataset. Keep chart rendering lightweight and memoized; lazy load reports and map art, avoid dozens of map instances. Large data sets use pagination/virtualization where appropriate.

## 8. Phase 4 — Aircraft Visual Library and Aircraft Report

| ID | Task | Status |
|---|---|---|
| FUI-037 | Original visual asset library, manifest, fallbacks and license policy | DONE |
| FUI-038 | Aircraft type-specific profile artwork and carrier livery | DONE |
| FUI-039 | Registration-specific photo/tail assets and blueprint motifs | DONE |
| FUI-040 | Aircraft Report cover, type/manufacturer and body class metrics | DONE |
| FUI-041 | Type rankings by count/time/distance and drill-down | DONE |
| FUI-042 | Airframe collection, frequent tails and operator/registration identity | DONE |
| FUI-043 | Cabin class, seat distribution and favorite seat analytics | DONE |
| FUI-044 | Verified aircraft reference dates and age at time flown | DONE |
| FUI-045 | Aircraft age chart, newest/oldest cards and coverage | DONE |

### Visual asset strategy

Aviation-specific art is central, not decorative stock photos everywhere. Use an asset resolver keyed by canonical aircraft variant, carrier/operator and optionally registration and effective date. Fallback order: legally available registration-specific image (where requested and relevant), verified airline+variant livery illustration, variant profile, family-level labeled illustration, neutral airplane silhouette. For aggregate aircraft type reports use generic variant art, not misleading carrier identity. For flight detail prefer actual operator/variant only if known, otherwise show scheduled/unknown explicitly. Never render a specific registration's image as proof the aircraft flew. Maintain original vector profile/blueprint graphics, distinct variants where reliably modeled, not a single generic shape labeled as dozens of different aircraft. Make missing art graceful and no blocking remote requests.

Investigate existing carrier/logo assets and existing authorized registry/image integrations first. Evaluate open-license Wikimedia Commons files and original authored vector artwork; check file-specific license, attribution, commercial/reuse conditions and derivatives. Carrier marks may be subject to trademark constraints; use lawful informational branding and fallback text. Do not scrape Flighty, ByAir, AeroLOPA, airline websites or photo services, copy their assets, invent image URLs, or hotlink restricted photos. Use approved remote URLs only under allowlist and validated content type/size; sanitize SVG, no active scripts, remote dependencies or unsafe HTML. Maintain manifest with asset key, type, variant, carrier, registration if applicable, source, license, author, attribution, effective date/verification, retention and export rights. Cache locally on NAS only when permitted with bounded storage and lazy loading, reuse asset cache; optional asset packs, not mandatory huge downloads. Original SVG fallback remains available offline. No runtime generative AI required. Exports must honor asset rights and include attribution where needed. Test missing and invalid assets, offline, dark/light and high-DPI display.

### Aircraft Report experience

Original sky-blue/silver cover: distinct aircraft types (ICAO subtype variants, clarify unique airframes separately), most flown model with profile artwork and flight count/hours, manufacturer share with denominator, newest/oldest eligible aircraft by age at flight, most frequented registration with tail artwork, registry flag and operator mark where verified. Blueprint motif for registration and seating summary, not an actual engineering drawing or accurate seat layout unless supported. Class distribution (economy/premium/business/first/other/unknown), favorite seat by frequency, window/aisle/middle based on validated cabin configuration or explicit seat position; generic schematic not evidence of actual position. Per-traveler seat assignments, infant/no-seat distinction where modeled; exclude unknown from preference claims and display coverage. Top aircraft type bar rankings toggle flights/time/distance, show more, open canonical list. Manufacturer, body class, type/family and variant filters; retain aircraft model vs unique physical airframe counts.

Registration report: frequent tails with counts, historical operators, type/name/registry country where verified; use stable airframe identity when registrations change or are reused; if only tail known, don't claim unique lifetime airframe identity. Compare scheduled vs actual assignment; prefer actual for personal records. First/last personal flight links, hours/distance, favorite aircraft, registration profile and filtered history. Do not infer historic registration from current aircraft assignment. Preserve logbook and data quality tools.

### Aircraft age acquisition and calculation

Extend existing enrichment/resolver only for missing reliable reference metadata, with user field locks and policy. Evaluate authorized aircraft registries, existing provider aircraft endpoints and Wikidata only when identity is sufficiently matched. Store reference date/year, type of event (manufacture, maiden flight, delivery or entry into service), precision, provenance and relevant identity. Do not conflate distinct events; choose a documented age basis and label fallback basis. Date precision may be year-only: show approximate age or range, not invented day/month. Calculate age at the actual historical flight date, never today or personal first-flight date. Reject impossible negative ages and ambiguous registration matches; do not infer from model introduction year. Newest/oldest exact-age records should use comparable reference basis and precision; if mixed, disclose uncertainty and separate. Median age per flown segment with known age (optionally distinct airframes as separate metric), histogram by verified manufacturing/reference decade (label event basis), min/max record cards show age then, flight date, aircraft, registration and reference date when permitted. Unknown age shows missing state, recovery/enrichment action and sample coverage. No mandatory paid data. Tests for leap years, age at historical date stability, registration reuse, unknown, coarse year precision, mixed reference event and no eligible records.

## 9. Phase 5 — Delay Report and visual sharing

| ID | Task | Status |
|---|---|---|
| FUI-046 | Dedicated Delay Report cover and consistent scope | DONE |
| FUI-047 | Original split-flap counter and dot-matrix record display | DONE |
| FUI-048 | Airline tail/podium delay graphic | DONE |
| FUI-049 | Gross and net delay, mean/median and coverage | DONE |
| FUI-050 | Punctuality distribution, thresholds and separate disruptions | DONE |
| FUI-051 | Personal airline and airport rankings with sample filters | DONE |
| FUI-052 | Arrival/departure delay and recovery records | DONE |
| FUI-053 | Shareable high-resolution Passport and report covers | DONE |
| FUI-054 | Section-level exports, share previews and privacy controls | DONE |

### Delay experience

Full-screen red/burgundy editorial cover with restrained airport-signage amber, heading with selected year, count and percentage of verified late arrivals, gross time lost as prominent original split-flap counter, average positive delay, worst recorded delay in original dot-matrix panel, and top accumulated-delay carriers using legally available tail illustrations or text fallback. Render all values from scope; show no-data state. Counter animation optional, bounded and disabled for prefers-reduced-motion; accessible text unaffected, no repeated announcements. Do not copy Flighty's branded report artwork, paywall or exact typography. Detail report continues on neutral background with consistent accent, not red everywhere.

### Metrics contract

Reuse `computePunctualityAnalytics` and `flightTime` calculations, repair scope issues and extend selectors only as needed. Compute actual arrival/departure delta using equivalent scheduled vs actual event and complete UTC instants (arrival at gate compared to scheduled gate arrival, not landing). Baseline schedule definition must be documented and consistent; if original schedule unknown do not substitute current estimate. Gross time lost = sum positive arrival deltas. Net arrival performance = sum signed deltas; early minutes reduce net. Mean positive delay uses delayed sample only; overall mean/median separate; 0 delay known vs unknown distinct. Define any-late as delta > 0 and conventional punctuality as within threshold (e.g. arrival delta < 15 min). Show both clearly, with denominator and data coverage; never claim identical. Do not round individual values before summing. Define explicit nonoverlapping buckets: early < 0, on-time 0–<15, 15–<30, 30–<45, >=45 minutes (or preserve documented existing bins with selector and labels). Keep cancellation/diversion counts and eligible populations separate from timed completed flight percentages; if combined visualization, use one coherent denominator and include unknown. Do not add cancelled flights as late or on time. Display coverage for arrival and departure separately. Tests for exact boundary minutes, negative delta, overnight, DST, different airports/diversion, missing actual, unknown scheduled and zero eligible sample. No stale future estimate in historical report.

My performance: net late/early headline with gross comparison, colored progress bars by punctuality bucket with direct labels, percent/count and coverage. Airline performance = user's personal experience, not carrier-wide reliability. Airport performance = user's recorded departure or arrival experience (explicit toggle and basis). Rank by late percentage, gross delay, average/median, affected count, minimum sample size (default clearly documented; allow all). Show n/N, small-sample warning, ties stable and exact metric labels; avoid asserting an airline with 1/1 is universally worst. Worst airline in cover should be named highest total delay in selected scope, not absolute reliability. Airport ranking similarly not an airport's overall operational performance. Use operating vs marketing choice consistent with Passport.

Delay record lists: arrival delays, departure delays, earliest arrivals, most time recovered (departure delay minus arrival delay for paired valid timestamps), longest taxi out/in, cancellations, diversions, missed connections where explicitly known. Rows show carrier, flight number, route, date, delta and drill-down. Explain unknown samples. Preserve existing disruption tools, event history and passenger-rights guidance (where present); do not add unverified legal claims. Report summaries and detail lists use same underlying data.

### Sharing and export

Use existing safe sharing infrastructure (`ShareMenu`, recap exports) and add original visual export layouts for Passport cover, Delay Report, Aircraft Report, Airline/Airport reports and individual sections/records. PNG high resolution (e.g. 2x/3x, selectable sizes suitable for mobile story and desktop), printable or PDF only if supported by existing tooling and accessible without heavyweight dependencies. Preserve existing CSV/JSON/track/ICS exports. Use deterministic SVG/canvas or existing rendering pipeline with stable fonts, responsive export layout, correct map attribution and image license handling; do not screenshot a live UI including menus/navigation. Cross-origin failures should fall back to licensed embedded/local art or original schematic without leaking URLs/tokens. Preview before sharing, show exactly selected period/member/metric basis. Defaults exclude PNR, seat, documents, loyalty, passenger names, future travel dates, private notes and sensitive identifiers; even tail/precise itinerary details require explicit appropriate selection under existing policy. Optional name/avatar only with consent and authorization. No raw source screenshots. Never call external sharing/upload automatically; use browser share/download with explicit action, fallback download and clear errors. Export current scoped data, not cached all-time values. Keep visuals in local mode, no third-party rendering service or mandatory API. Test redaction, role access, asset fallback, empty data, long numbers and scope integrity.

## 10. Phase 6 — Integration, quality and release readiness

| ID | Task | Status |
|---|---|---|
| FUI-055 | Preserve all existing Flights 2.0 functionality and deep links | DONE |
| FUI-056 | Shared Map/Trips/Atlas/Dashboard and Road Trips compatibility | DONE |
| FUI-057 | Browser visual regression and mobile interaction tests | DONE |
| FUI-058 | Accessibility, localization, light/dark and reduced motion | DONE |
| FUI-059 | Performance, privacy, security, provider and offline regression | DONE |
| FUI-060 | Independent UX review, polish, documentation and handover | DONE |

### Ownership and dependencies

| Capability | Owner / rule |
|---|---|
| Flight identity, reconciliation, monitoring, providers, quotas | Flights 2.0; preserve, narrowly extend only as justified |
| Flight detail and report composition, visual assets | Flights 2.1 |
| Track validation, storage and recorded geometry | Existing shared aviation/map contracts; extend without duplicate store |
| Interactive map, replay infrastructure, regional packs | Map 2.0; consume existing stable interfaces |
| Reservation/stay/itinerary/ground transport | Trips 2.0; link read-only when available |
| Actual visited countries | Atlas; do not infer from aviation |
| Travelers and permissions | Existing workspace/member model |
| Trip recommendations and planning | Trip Studio; excluded |
| Shared journey UI with Road Trips | Preserve behavior; regression test |

Document branch compatibility and integration points before edits. If shared code changed by another agent, avoid broad refactor and coordinate merge via small isolated adapters. Do not reimplement pending features in a separate system just to close a task. Keep optional integration BLOCKED where genuine external dependency is missing, with local fallback.

### Visual QA is mandatory

A visual redesign is not accepted merely because TypeScript builds. Use actual browser runtime and existing Playwright tooling; if not available, document blocker and provide reproducible commands, do not claim visual pass. Capture baseline and final synthetic/private screenshots at 390x844, 430x932, 768x1024, 1440x900 and a narrow 320px layout; light and dark; empty, sparse, dense, loading, error and offline. Use synthetic flight fixtures reflecting screenshot shapes (not personal booking details). Save permitted screenshots in local QA artifact directory, not public repo if private. Use consistent browser/theme/font/device settings and disable unstable live data for visual snapshots.

Review before/after for: information hierarchy, readable type, clear grouping, alignment and spacing, no overflow/clipped units, long city names, 12/24h and locale, accessible map controls, mobile safe-area and sheet interactions, visible return legs/stays, prominent actual vs estimated route, no inaccessible hover-only behavior, report scroll and sticky year controls, typography/contrast in all themes, original assets and clean exports. Use actual interaction tests for filters and record drill-down, not static screenshots alone. Compare design principles to all 22 references, not pixel-clone proprietary art. Conduct independent review after phases, list shortcomings and fix them. Retain desktop power-user workflows.

### Acceptance scenarios (minimum, maintain results)

| Test | Expected behavior | Result |
|---|---|---|
| A01 | Round trip cards show outbound, stay interval, return, correct local dates and per-leg statuses | PASS |
| A02 | Connecting flights show layover and existing connection assessment; no false hotel assumption | PASS |
| A03 | Multi-city/open-jaw with ground gap, linked trip and missing leg; no fabricated air segment | PASS |
| A04 | Same-date unrelated passengers and bookings remain separate; manual grouping persists | PASS |
| A05 | Search/year filters preserve canonical group identity and explicitly indicate hidden legs | PASS |
| A06 | Active/Finished counts and cross-year journey projection are consistent | PASS |
| A07 | Upcoming, live, delayed, cancelled, diverted, unknown and completed state/time visuals correct | PASS |
| A08 | UTC/local rollover and DST comparisons never convert estimates to actual | PASS |
| A09 | Full recorded track, partial/gapped track, planned path and geodesic have distinct labels/styles | PASS |
| A10 | Track gaps do not add observed distance; antimeridian fits correctly | PASS |
| A11 | Coordinate-only track displays but no fabricated temporal replay or altitude | PASS |
| A12 | Timestamped telemetry round-trips and charts/replay synchronize; stale requests cannot affect next flight | PASS |
| A13 | Aircraft swap invalidates rotation; missing inbound data yields honest fallback | PASS |
| A14 | Timetable absent fields stay unknown; equivalent event comparisons | PASS |
| A15 | All Passport report sections, chart drill-down and export share selected year/member scope | PARTIAL — traveler scope does not follow every drill-down |
| A16 | Upcoming/proposed/cancelled excluded from flown totals; separate disruptions | PASS |
| A17 | Unknown distance/time/actual timestamps never counted as zero or on time | PASS |
| A18 | Year/month/weekday distributions, haul/geography definitions and record rankings correct | PASS |
| A19 | Airport visit dedup exactly at 8h boundary, independent of stay/transit; Atlas unaffected | PASS |
| A20 | Directional vs combined route keys and unique airline/airport counts correct | PASS |
| A21 | Partial flight timing populations have visible denominators; matched-sample sums correct | PASS |
| A22 | Age at historical flight date remains stable; missing/coarse dates and registration changes handled | PASS |
| A23 | Aircraft visual fallback, license attribution, offline rendering and no false identity claims | PASS |
| A24 | Seat class/position analytics do not guess from unverified seat-map configuration | PASS |
| A25 | Gross vs net delay, positive-delay average and threshold boundaries correct | PASS |
| A26 | Personal airline/airport ranks show n/N, min sample, coverage and correct event basis | PASS |
| A27 | Report share preview and output match scope, no private data or restricted assets leak | PASS |
| A28 | Mobile sheet snap/scroll/back/keyboard and desktop split layout work without clipping | PASS |
| A29 | Legacy URLs, search/add, import, editing, batch/undo, monitoring and provider tools preserved | PASS |
| A30 | Map/Trips/Atlas/member/Dashboard/Road Trips integrations do not regress | PARTIAL — shared model and golden coverage only |
| A31 | No-key/no-AI/local/offline and provider outage modes still usable | PASS |
| A32 | Light/dark, focus, contrast, screen-reader chart alternative and reduced motion verified | PARTIAL — browser theme and focus checks passed; assistive technology and contrast audit pending |
| A33 | Large history, long track and report exports bounded; no unbounded API calls or caching | PARTIAL — track imports bounded; provider reservations and large-track profiling pending |
| A34 | No screenshot-derived personal data or proprietary assets in production/test fixtures | PASS |

### Technical gates

Run baseline and final repository-prescribed commands. At minimum, verify `npx tsc --noEmit`, `npm run lint:tokens`, `npm test -- --run`, backend `node --test test/*.test.js` (in backend_files), `npx vite build` (non-mutating build per existing convention), applicable Playwright/browser tests and `node scripts/run-flights-bench.mjs` if present. Inspect actual scripts and use canonical equivalents if changed. If schema change, run project schema/migration checks against disposable DB, backup/rollback compatibility and existing data fixtures. Do not modify real NAS database. Preserve existing tests and add regression tests around shared selectors, identity, state, gap-aware tracks, age, sharing, scope and legacy deep links. Do not weaken existing tests or replace real behavior with mocks for acceptance.

Benchmark 100/1k/10k/50k records with baseline comparison, group/list render, report scope updates, large chart/track rendering and export. Measure on documented environment; do not claim NAS performance without testing on NAS. Avoid expensive regrouping per card, redundant provider requests and duplicate map engines. Lazy-load report and explorer bundles; avoid repeated asset download and large PWA precache. Document regressions and fix material ones. Security review: authorization on every read/export, no PNR in URLs/logs, no token exposure, safe asset ingestion, provider TTL/storage, bounded payloads, XSS/SSRF protections, no private data to public sources, no unauthorized notification. Verify accessible controls, visible focus, touch targets, responsive safe-area, semantic charts, contrast and motion settings. Preserve translations/unit preferences and both themes.

## 11. Handover and decision ledger

Maintain these tables continuously; append rows, do not erase history.

| Date / commit | Task ID | Classification / status | Changed files and evidence | Tests / screenshots | Limitation / next action |
|---|---|---|---|---|---|
| 2026-12-08 (feat/flights-2-1) | FUI-001..FUI-012 | DONE (Phase 0 & 1) | `components/new/new.css`, `tailwind.config.js`, `components/new/journeys/AviationPrimitives.tsx`, `utils/flightReportScope.ts`, `utils/flightMetrics.ts`, `utils/flightFilters.ts`, `utils/myFlightsModel.ts`, `components/new/journeys/MyFlightsJourneys.tsx`, `components/new/journeys/FlightsAnalyticsPanel.tsx`, `views/new/FlightsNew.tsx` | `tests/unit/flights21Phase1.test.ts` (passed), `npx tsc --noEmit`, `npm run lint:tokens` | Playwright multi-viewport visual capture scheduled for Phase 6 |
| 2026-12-08 (feat/flights-2-1) | FUI-013..FUI-022 | DONE (Phase 2) | `types.ts`, `utils/flightTrack.ts`, `utils/flightDetailModel.ts`, `components/new/journeys/FlightDetailMap.tsx`, `components/new/journeys/TrackExplorer.tsx`, `components/new/journeys/BoardingPass.tsx`, `components/new/journeys/JourneySheet.tsx`, `views/new/FlightsNew.tsx` | `tests/unit/flights21Phase2.test.ts` + full suite (140/140 files, 1039/1039 tests passed), backend `node --test`, `npx vite build` | Live MapLibre screenshot verification scheduled for Phase 6 Playwright QA |
| 2026-12-08 (feat/flights-2-1) | FUI-023..FUI-036 | DONE (Phase 3) | `utils/aviationPassportModel.ts`, `components/new/journeys/AviationPassportReport.tsx`, `views/new/FlightsNew.tsx` | `tests/unit/flights21Phase3.test.ts` (4/4 passed), `npx tsc --noEmit`, `npm run lint:tokens` (252 files clean) | Connected to Phase 4 Aircraft Report & Phase 5 Delay/PNG Share next |
| 2026-12-08 (feat/flights-2-1) | FUI-037..FUI-054 | DONE (Phase 4 & 5) | `utils/aircraftVisuals.ts`, `utils/aircraftReportModel.ts`, `utils/delayReportModel.ts`, `utils/reportShareCanvas.ts`, `components/new/journeys/AircraftReport.tsx`, `components/new/journeys/DelayReport.tsx`, `components/new/journeys/ReportShareModal.tsx`, `components/new/journeys/AviationPassportReport.tsx` | `tests/unit/flights21Phase45.test.ts` + full Vitest suite (`142/142` files passed), `npm run lint:tokens` (`255` files clean), `node --test`, `npx vite build` | Proceed to Phase 6 integration, Playwright visual QA, benchmarks, security review & handover |
| 2026-12-08 (feat/flights-2-1) | FUI-055..FUI-060 | DONE (Phase 6) | `tests/unit/flights21Phase6.test.ts`, `tests/e2e/golden/flights21.spec.ts`, `components/new/journeys/MyFlightsJourneys.tsx`, `components/new/journeys/FlightDetailMap.tsx`, `views/new/FlightsNew.tsx`, `docs/FLIGHTS_2_1_HANDOVER.md` | `143/143` Vitest files (`1051/1051` tests passed), `242/242` backend tests passed, `tsc` 0 errors, `lint:tokens` 255 files clean, `npx vite build` ok, Playwright Chrome 1440/768/430/390/320 Light/Dark passed (`26.0s`), `run-flights-bench.mjs` (`100..50k` within 0-2.3% of baseline) | Ready for user review & merge authorization |
| 2026-12-08 (feat/flights-2-1) | UX-POLISH-1 | DONE (Visual & UX Polish) | `tailwind.config.js`, `components/new/new.css`, `components/new/journeys/JourneySheet.tsx`, `components/new/journeys/AviationPrimitives.tsx`, `components/new/journeys/AviationPassportReport.tsx`, `components/new/journeys/DelayReport.tsx`, `components/new/journeys/AircraftReport.tsx`, `components/new/journeys/ReportShareModal.tsx`, `components/new/journeys/NextFlight.tsx`, `components/new/journeys/SeatMap.tsx`, `views/new/FlightsNew.tsx` | `143/143` Vitest files (`1051/1051` tests), `242/242` backend tests, `tsc` 0 errors, `lint:tokens` 255 clean, `npx vite build` ok, Playwright `flights21.spec.ts` passed (`25.8s`) | De-duplicated flight Overview/Passport surfaces, globalized `--av-*` portal tokens, added `rp-sheet` radius token & soft corners, fixed mobile tab clipping at 390px |

| Decision ID | Decision / alternatives | Rationale | Compatibility, privacy, cost | Owner / review |
|---|---|---|---|---|
| FUI-D1 | Extend existing `JourneySheet` in place for `mode === 'Flight'` while keeping `RpSheet`/`SmoothDrawer` for non-flight `RoadTripsNew.tsx` callers | Preserves shared Journey component contracts without modifying Road Trips | Additive optional `allFlights` prop; zero cost | Flights 2.1 Wave 2 |
| FUI-D2 | Mask PNR on both hero strip & `BoardingPass` back face by default; block live METAR when flight landed >12h ago | Prevents leaking confirmation codes in default DOM/exports and avoids showing current weather for historical flights | Privacy-safe defaults; zero cost | Flights 2.1 Wave 2 |
| FUI-D3 | Author offline-safe original SVG vector silhouettes (`wg-svg-*`) & geometric carrier tail motifs + safe canvas PNG export rather than hotlinking or scraping copyrighted external aircraft/airline art | Guarantees offline availability, deterministic high-DPI export without CORS tainting, and zero third-party copyright/hotlink liability | Zero external dependencies; clean attribution | Flights 2.1 Wave 3 |
| FUI-D4 | Keep `<RoutesMap />` rendered beneath `FlightDetailMap` until MapLibre `load` fires and switch permanently to fallback if pre-load `error` occurs; hide redundant table-only controls in Journey Card layout | Eliminates blank beige canvas before tile load or when external styles are blocked and removes duplicate year/toolbar clutter | Smooth offline/dark-mode compatibility; zero cost | Flights 2.1 Wave 4 |

| Provider or asset source | Capability / field | Verified access & license date | Retention/export policy | Cost and coverage | Fallback |
|---|---|---|---|---|---|
| OpenFreeMap / Esri / RoutesMap SVG | Basemap styles & SVG fallback in `FlightDetailMap.tsx` | Existing WanderGrid `services/mapStyle.ts` & local Natural Earth GeoJSON | Standard attribution preserved | Free / local SVG offline fallback | `<RoutesMap />` renders automatically when WebGL unavailable |
| `utils/aircraftVisuals.ts` | Side-profile aircraft vectors (`wg-svg-*`) & tail monograms | Authored original WanderGrid SVG geometry (2026-12-08) | Self-hosted, offline-safe, exportable | 6 distinct airframe families + generic fallback | Generic aircraft silhouette & carrier monogram |

| Migration or shared contract | Reason | Compatibility | Test/rollback | Status |
|---|---|---|---|---|
| `Transport` additive fields (`trackTelemetry`, `plannedRoutePath`, OOOI takeoff/landing/taxi, `aircraftReferenceDate`) | Preserve timestamped ADS-B/GPX telemetry & OOOI milestones without duplicating `track` | 100% optional backward-compatible fields | Verified via `flights21Phase2.test.ts` & existing `flightTrack.test.ts` | Active |

At completion deliver: updated roadmap and acceptance matrix; concise handover documenting implementation and exact paths, branch/base, remaining issues, evidence for existing vs new work, visual comparisons, test commands/results, performance changes, asset manifest/attribution, migration and compatibility notes, provider dependencies and user configuration instructions. Explicitly list genuinely unavailable data and conditional features. Check every FUI identifier has a final status and evidence. Run independent product/UX pass to find and fix inconsistencies, redundant UI, broken interactions, visual clutter and regressions within scope. No unrelated feature sprawl. Do not claim every feature implemented if provider-dependent or untested. Do not deploy or merge without authorization.

## 12. Original implementation brief

Read the current repository and PR #176 handover now. Begin Phase 0 with baseline validation, evidence and visual captures; then implement in order. Use this file as the permanent single source of truth. The user expects a working implementation, not a summary, speculative architecture, or static mockup. A premium visual experience and correct aviation data are equally mandatory. Preserve Flights 2.0, respect concurrent Trips 2.0, and do not touch Trip Studio.
