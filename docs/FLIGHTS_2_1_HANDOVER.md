# WanderGrid Flights 2.1 — Aviation Experience Handover

**Branch:** `feat/flights-2-1` (branched cleanly from `origin/main` @ `012f985`, Flights 2.0 PR #176 baseline)  
**Roadmap & Spec:** [docs/FLIGHTS_2_1_ROADMAP.md](./FLIGHTS_2_1_ROADMAP.md) (see the updated acceptance matrix)

**Isolation Guarantees:** Trips 2.0 work preserved untouched on separate local branch `feat/trips-2-0` (`f965d8a`); Trip Studio (`backend_files/tripStudio/*`, `views/new/StudioNew.tsx`, `components/new/studio/*`) untouched. The original implementation is on GitHub at `aa52c9a`. The review fixes were made in the local checkout.

---

## 1. Summary of Implemented Architecture

Flights 2.1 elevates WanderGrid Flights on top of the Flights 2.0 intelligence, reconciliation, deep-link, and provider stack without duplicating grouping engines or mutating Atlas/Trips state:

### Phase 0 — Design Tokens, Primitives & Atomic Scope (`FUI-001`–`FUI-004`)
- **Semantic Aviation Tokens**: [components/new/new.css](../components/new/new.css), [tailwind.config.js](../tailwind.config.js) (`av-passport*`, `av-delay*`, `av-aircraft*`, `av-signage`, `av-early`, `av-late`, `.av-passport-cover`, `.av-delay-cover`, `.av-aircraft-cover`, `.av-blueprint-grid`, `.av-flap-cell`, `.av-dot-matrix`).
- **Reusable Primitives**: [components/new/journeys/AviationPrimitives.tsx](../components/new/journeys/AviationPrimitives.tsx) (`AirportSignageChip`, `StatusTimeReadout`, `EditorialSectionHeader`, `StickyYearBar`, `RankedBarList`, `RouteLegendChip`).
- **Unified Atomic Scope**: [utils/flightReportScope.ts](../utils/flightReportScope.ts) (`filterRecordsByScope`, strict `< 480 min` 8-hour connection deduplication in `countAirportVisits` that never touches Atlas visited states and keeps missing-timestamp movements separate, `resolveCarrierKey`).
- **Baseline Safety Fixes**:
  - `components/new/journeys/FlightsAnalyticsPanel.tsx` fixed punctuality call to `computePunctualityAnalytics(scoped, 15, now)`.
  - `utils/flightMetrics.ts` fixed `canonicalSegmentDistance` to reject partial/gapped tracks (`trackMetadata?.isPartial === true` or multi-segment gaps) from full observed distance totals.

### Phase 1 — My Flights & ByAir-Inspired Journey Experience (`FUI-005`–`FUI-012`)
- **Journey Presentation Model**: [utils/myFlightsModel.ts](../utils/myFlightsModel.ts) (`partitionMyFlights`, `classifyLegSeparator`, `buildLegVisualTiming`, `groupCardsByDateHeader`) layered cleanly atop canonical `groupJourneys()`.
- **Landing UI**: [components/new/journeys/MyFlightsJourneys.tsx](../components/new/journeys/MyFlightsJourneys.tsx) wired as default My Flights experience in [views/new/FlightsNew.tsx](../views/new/FlightsNew.tsx) with Active/Finished tabs, Journeys / Compact / Table layout persistence, interactive stay/connection/airport-change/ground-gap separators, live countdowns, date rollover badges, and full preservation of desktop table, bulk operations, saved views, filters, import/export, and Data Quality tools.

### Phase 2 — Map-First Flight Details & Track Telemetry (`FUI-013`–`FUI-022`)
- **Additive Schema**: [types.ts](../types.ts) adds optional backward-compatible fields on `Transport`: `trackTelemetry`, `plannedRoutePath`, `scheduledTakeoffTime`, `actualTakeoffTime`, `scheduledLandingTime`, `actualLandingTime`, `taxiOutMinutes`, `taxiInMinutes`, and `aircraftReferenceDate`.
- **Track Telemetry & Discrete Exports**: [utils/flightTrack.ts](../utils/flightTrack.ts) (`buildTrackChartSeries`, `deriveTelemetryStats`, discrete-segment non-bridged `exportObservedTrack` for GPX/KML/GeoJSON, `classifyRoutePresentation`). Coordinate-only tracks report `isCoordinateOnly: true` and never fabricate altitude, speed, or timed replay.
- **Detail Model**: [utils/flightDetailModel.ts](../utils/flightDetailModel.ts) (`isHistoricalWeatherInapplicable` >12h post-arrival METAR suppression, strict OOOI `buildDetailedTimetable` separating scheduled/estimated/actual, tail-verified `buildInboundRotationState`, `buildRoutePersonalHistory`, `buildAirlineCardInfo`).
- **Interactive UI**:
  - [components/new/journeys/FlightDetailMap.tsx](../components/new/journeys/FlightDetailMap.tsx): MapLibre interactive view with street/dark/satellite switcher, antimeridian-safe arcs, discrete observed vs dashed planned/geodesic lines, instant `<RoutesMap />` base/fallback layer for offline or pre-load frames, and synced scrubber marker.
  - [components/new/journeys/TrackExplorer.tsx](../components/new/journeys/TrackExplorer.tsx): interactive altitude/speed SVG charts + `sr-only` data tables, scrubber/play-pause respecting `prefers-reduced-motion`, discrete GPX/KML/GeoJSON export, and GPX/KML/GeoJSON upload persistence.
  - [components/new/journeys/JourneySheet.tsx](../components/new/journeys/JourneySheet.tsx) & [components/new/journeys/BoardingPass.tsx](../components/new/journeys/BoardingPass.tsx): desktop split modal and mobile 3-snap (`peek`/`medium`/`full`) draggable/keyboard bottom sheet for flights, masked confirmation code by default on both hero strip & flip card back face, while preserving standard `RpSheet`/`SmoothDrawer` for non-flight `RoadTripsNew.tsx` callers.

### Phase 3 — Aviation Passport & Editorial Statistics (`FUI-023`–`FUI-036`)
- **Passport Model**: [utils/aviationPassportModel.ts](../utils/aviationPassportModel.ts) (`buildAviationPassport`, Earth `40,075 km` / Moon `384,400 km`, Short `<1500 km` / Medium / Long `>=4000 km`, ISO country code Domestic/International, zero-filled Year/Month/Weekday frequency bins, YoY comparable elapsed window, matched OOOI airborne+taxi sample sums, 8h dedup airport rankings, operating/marketing airlines with historical alliances, directional vs combined corridors).
- **Editorial Report & Hub**: [components/new/journeys/AviationPassportReport.tsx](../components/new/journeys/AviationPassportReport.tsx) integrated at the top of `Passport` (`?view=stats`) with 3 teaser covers (Passport, Delay, Aircraft), full-screen interactive Passport overlay, world route `<RoutesMap />`, expandable Country Flag Ribbon, inline Airline & Airport profile cards, JSON export, and drill-down into filtered logs & individual flights.

### Phase 4 & 5 — Aircraft Visual Library, Aircraft Report, Delay Report & Visual PNG Sharing (`FUI-037`–`FUI-054`)
- **Original Offline Aircraft Asset Library**: [utils/aircraftVisuals.ts](../utils/aircraftVisuals.ts) — original WanderGrid SVG silhouettes (`wg-svg-a380`, `wg-svg-b747`, `wg-svg-widebody`, `wg-svg-narrowbody`, `wg-svg-regional`, `wg-svg-turboprop`, `wg-svg-generic`), geometric tail monograms, strict non-ambiguous ITU/ICAO civil registration prefixes (`resolveRegistrationCountry`), and `AIRCRAFT_ASSET_MANIFEST` (zero third-party scraped/hotlinked art).
- **Aircraft Report**: [utils/aircraftReportModel.ts](../utils/aircraftReportModel.ts) & [components/new/journeys/AircraftReport.tsx](../components/new/journeys/AircraftReport.tsx) — historical age at flight date (`YYYY-MM-DD`, `YYYY-MM`, `YYYY` precision, rejecting negative age & never guessing from model launch year), median age, decade histogram, newest/oldest records, manufacturer/body-class breakdowns, and strict explicit-`seatType` seat position accounting.
- **Delay Report**: [utils/delayReportModel.ts](../utils/delayReportModel.ts) & [components/new/journeys/DelayReport.tsx](../components/new/journeys/DelayReport.tsx) — crimson cover with split-flap gross delay counter, dot-matrix worst delay readout, tail podium (`Highest Accumulated Delay in Your Scope`), gross vs signed net delta, non-overlapping buckets (`<0`, `0–14`, `15–29`, `30–44`, `>=45m`), separate cancelled/diverted denominators, `mostTimeRecovered`, and personal airline/airport rankings with sample filters and `arrival`/`departure` basis toggle.
- **High-Resolution Offline PNG Share**: [utils/reportShareCanvas.ts](../utils/reportShareCanvas.ts) & [components/new/journeys/ReportShareModal.tsx](../components/new/journeys/ReportShareModal.tsx) — XSS-escaped SVG-to-Canvas PNG export (`1080x1920` Story & `1200x800` Landscape) redacting PNRs, loyalty numbers, seats, emails, and diaries by default with optional opt-in traveler label.

---

## 2. Original implementation verification

The original handover recorded these results for `feat/flights-2-1`:

- **TypeScript (`npx tsc --noEmit`):** 0 errors
- **Design Token Lint (`npm run lint:tokens`):** `check-tokens: 255 files clean`
- **Frontend Unit & Component Suite (`npm test -- --run`):** **143/143 files passed**, **1051/1051 tests passed** (`15.26s`), including:
  - [tests/unit/flights21Phase1.test.ts](../tests/unit/flights21Phase1.test.ts)
  - [tests/unit/flights21Phase2.test.ts](../tests/unit/flights21Phase2.test.ts)
  - [tests/unit/flights21Phase3.test.ts](../tests/unit/flights21Phase3.test.ts)
  - [tests/unit/flights21Phase45.test.ts](../tests/unit/flights21Phase45.test.ts)
  - [tests/unit/flights21Phase6.test.ts](../tests/unit/flights21Phase6.test.ts)
- **Backend Test Suite (`cd backend_files && node --test test/*.test.js`):** **242/242 tests passed**, `0 fail`
- **Non-mutating Production Build (`npx vite build`):** succeeded (`dist/` built in `13.51s`, PWA precache generated)
- **Playwright Browser E2E & Responsive Visual QA (`cd tests/e2e && npx playwright test golden/flights21.spec.ts --project=desktop`):**
  - Passed (`25.8s`) across `1440x900`, `768x1024`, `430x932`, `390x844`, and `320x568` in Light and Dark themes, asserting zero page errors and document overflow in the covered views, masked PNR, desktop split view, mobile bottom sheet, Track Explorer, Passport, Delay Report, Aircraft Report, and Share Modal.
  - Visual polish pass resolved:
    - Registered `'rp-sheet': '28px'` in `tailwind.config.js` and updated modal/sheet/report shells (`JourneySheet`, `AviationPassportReport`, `DelayReport`, `AircraftReport`, `ReportShareModal`, `AirportSignageChip`, `NextFlight`, `SeatMap`) to eliminate 90-degree corners.
    - Broadened `--av-*` semantic aviation tokens in `components/new/new.css` to `:root, .rp-root` and `:root.dark, :root.dark .rp-root` so modal portals render outcome banners, early/late times, seat badges, and dotted route arcs in full contrast in Light and Dark modes.
    - De-duplicated Flight `JourneySheet` Overview (removed redundant `BoardingPass` card and duplicate header route/status pills; compacted empty `Airline & frequent flyer` and `Takeoff/Landing` OOOI rows; widened mobile tab pill fit at `390px` so all 6 tabs fit cleanly on one line).
    - De-duplicated `FlightsNew.tsx` (`Upcoming`/`Past` filter pills hidden in Journey Card/Compact layouts; redundant `JourneyHero` removed below `AviationPassportReport` in Passport hub).
- **Performance Benchmark (`node scripts/run-flights-bench.mjs`):**
  - `100` segments: `groupMs: 1.13ms`, `totalsMs: 9.18ms` (Phase 0 baseline: `1.13ms` / `9.16ms`)
  - `1,000` segments: `groupMs: 4.59ms`, `totalsMs: 65.48ms` (Phase 0 baseline: `4.55ms` / `61.07ms`)
  - `10,000` segments: `groupMs: 40.48ms`, `totalsMs: 594.73ms` (Phase 0 baseline: `43.06ms` / `583.82ms`)
  - `50,000` segments: `groupMs: 216.93ms`, `totalsMs: 2931.79ms` (Phase 0 baseline: `214.44ms` / `2864.77ms`)
  - Combined `partitionMyFlights` + `buildAviationPassport` + `buildDelayReport` + `buildAircraftReport` on `1,000` segments runs in `~184ms` (`flights21Phase6.test.ts`).

---

## 3. Conditional / Provider-Dependent Capabilities

- **Live Telemetry & Airframe Reference Dates**: Automatic live ADS-B telemetry and historical aircraft reference dates (`aircraftReferenceDate`) depend on external aviation data providers/manual GPX/KML/GeoJSON imports. When absent, WanderGrid displays honest missing-data disclosures rather than inferring from model launch years or fabricating coordinates/speed/altitude.
- **Basemaps**: MapLibre consumes OpenFreeMap/Esri tile configs per `services/mapStyle.ts`; when offline or blocked (`E2E_BLOCK_EXTERNAL=1`), `FlightDetailMap` falls back seamlessly to `<RoutesMap />` offline SVG vectors.
- **Airline Contact Links & Tail Registration Countries**: Airline detail cards avoid guessing unverified phone numbers or external management links; registration flags omit ambiguous prefixes such as shared `B-`.


## 4. December 8 review

GitHub shows Flights 2.0 merged in [PR #176](https://github.com/SamerBerjawi/WanderGrid/pull/176). The [Flights 2.1 branch comparison](https://github.com/SamerBerjawi/WanderGrid/compare/main...feat/flights-2-1) showed four newer commits on `main` when reviewed. Verification used the Flights 2.1 checkout.

- All 22 private references were reviewed against synthetic captures. The phone filter toolbar was wrapping into a tall column that pushed the journey list below the first screen. Filters now stay in a horizontal strip, the journey rows show a readable carrier name, and the map sheet keeps its close and size controls in the header.
- Track imports retain explicit gaps across save and reload. The offline flight map, Track Explorer, and bulk GPX/GeoJSON export draw separate recorded lines. The main Map uses an estimated route when its single-line renderer cannot show a gapped track. Older tracks with known but unrecoverable gaps require the original file to recover the geometry.
- Gate times with UTC-only observations display at the airport's local time where a zone is known. Airborne duration uses the actual block and both taxi intervals when supplied or derivable. Punctuality requires actual and scheduled gate times, excludes diversions from the arrival sample, and calculates thresholds before rounding totals.
- Passport respects the page filters, historical log links open on Finished, and Back and Forward restore flight detail links. Report dialogs restore focus and Escape closes the top report overlay. Traveler name sharing requires a fresh opt-in for each preview. Default copied summaries omit seats as well as booking codes.

The richer standalone airline/airport and section-sharing flows, traveler and report-state restoration on every drill-down, and a full accessibility audit remain open. Provider-controlled live rotations and paid telemetry were outside the synthetic browser verification. The Flights 2.0 handover tracks the remaining quota and monitor verification limits.

Verification used Node 24.18.0 on macOS ARM64. `npx tsc --noEmit` and `npm run lint:tokens` passed. `npm test` passed 1,054 frontend tests. The backend `npm test` passed 462 tests and skipped the backup isolation case that requires real PostgreSQL. `npx playwright test golden/flights21.spec.ts golden/pages.spec.ts --project=desktop` in `tests/e2e` passed seven cases and built the production bundle. The Flights spec saved synthetic captures in Playwright's test results and verified gap-preserving import, browser history, share opt-in, focus restoration, and five viewport sizes.

`node scripts/run-flights-bench.mjs` completed all four sizes. The 50,000-segment sample grouped in 238 ms and calculated totals in 3.03 s on this machine. This is a local model run and leaves large-track rendering and NAS performance unverified.
