# WanderGrid Map 2.0 — Operations & Release Handover (`QA-04`)

**Roadmap Reference:** [`docs/MAP_2_0_ROADMAP.md`](./MAP_2_0_ROADMAP.md)  
**Local PMTiles Guide:** [`docs/LOCAL_MAP_LIBRARY.md`](./LOCAL_MAP_LIBRARY.md)  
**Video Export Feasibility:** [`docs/MAP_VIDEO_EXPORT_FEASIBILITY.md`](./MAP_VIDEO_EXPORT_FEASIBILITY.md)  

---

## 1. Delivered Capabilities Summary (Phases 0–7)

- **Core Integrity (`MAP-01`..`MAP-12`):** Every dated past leg preserved in chronological replay (including repeat trips & accurate per-leg totals), antimeridian-shortest bounds (`179°E`–`179°W`), valid Equator/Prime Meridian coordinate support, country layover separation, route/airport provenance, debounced background sync, and WebGL failure/recovery fallback.
- **Navigation, Search & Filtering (`UX-01`..`UX-06`):** Dedicated modes (`All`, `Flights`, `Land & Sea`, `Scratch`, `Analytics`), built-in + custom user presets (`MapPresets`), unified instant search + visible-area toggle + per-user recents, rich filters (season, provider, cabin, traveler, classification, distance, provenance), rich tabbed details with navigation history stack, scale bar, geodesic distance & WGS84 polygon area measurement (`M`), reset north, presentation mode (`P`), and camera bookmarks.
- **Travel Intelligence (`INT-01`..`INT-05`):** Interactive historical timeline (`T`) with cutoff snapshot & year compare, strict per-traveler attribution map (`MapTravelers`), full Analytics workspace mode (visit density, country choropleth, hubs, corridors, time spent, distance rings, seasonality), recorded track vs great-circle toggle (`>50 km` partial track notice), and Moves Sports activity overlay (`Hike`/`Bike`/`Run`).
- **Infrastructure & Resilience (`INF-01`..`INF-05`):** Adaptive render profiles (`auto` / `quality` / `performance`), batched non-blocking route tracing outside `useMemo`, `O(1)` picking, `rAF` hover throttling, optional server-hosted PMTiles inventory (`/api/map/library`), per-user browser cache inspection & clearing, offline capability status pill, and personal saved map notes/areas.
- **Storytelling, Exports & Opt-in Sharing (`STORY-01`..`STORY-05`):** Replay 2.0 (`All journeys`, `Trip by trip`, `First discovery`, `Year in review`, Prev/Next stepping), deterministic travel stories & annual recaps (`MapRecapSheet`), RFC 7946 GeoJSON / KML 2.2 / GPX 1.1 export with XML escaping and privacy redaction, on-demand CORS-safe PNG snapshots without global `preserveDrawingBuffer`, and opt-in read-only public snapshot links (`/m/:token`). Video replay export (`STORY-05`) is formally **DEFERRED** per [`docs/MAP_VIDEO_EXPORT_FEASIBILITY.md`](./MAP_VIDEO_EXPORT_FEASIBILITY.md).
- **Trip Studio Integration (`STUDIO-01`..`STUDIO-04`):** Consumes installed Trip Studio packs via existing APIs (`services/tripStudio.ts`) cleanly without modifying Trip Studio or duplicating its catalog: viewport POI discovery, geodesic radius (`5/25/150 km`) & route corridor filtering, seasonal/heritage contextual recommendations + indoor alternatives, Draft saving, and non-destructive candidate trip activity addition.

---

## 2. Database Schema & Operations Notes (`QA-02`)

- **New Table (`map_shares`):** Automatically created on server startup by `initDb()` (`backend_files/dbSchema.js`) and defined in `backend_files/schema.sql`. Stores opt-in public map snapshots keyed by 192-bit base64url tokens (`token`, `owner_id`, `title`, `snapshot JSONB`, `expires_at`, `created_at`). Zero existing trip/user/flight tables were altered.
- **Privacy & Access Boundaries:**
  - `GET /api/public/map/:token` reads **only** from `map_shares` (comparing expiry with the current UTC time), emits `X-Robots-Tag: noindex, nofollow` and `Cache-Control: no-store`, and never queries `trips`, `flights`, or `users`.
  - Creation enforces strict field whitelisting, `512 KB` snapshot limit, default coordinate rounding (`~11 km`), and a 50 active shares limit per user (`HTTP 429`).
  - The list endpoint returns the signed-in user’s own links. The owner or an admin can revoke a link.
  - Per-user browser caches (`coordCache`, recent searches, annotations, presets, camera bookmarks) are keyed by active user ID and exposed with one-click cleanup in `MapSettingsSheet`.
- **Rollback safety:** The share table is additive. A code rollback leaves existing travel records and snapshot rows in place.
- **Optional Local PMTiles Library:** Place curated `.pmtiles` archives inside `LOCAL_MAP_LIBRARY_DIR` (defaults to `<backend>/data/map-library`; see [`docs/LOCAL_MAP_LIBRARY.md`](./LOCAL_MAP_LIBRARY.md)). No container restart required for inventory refresh; signed-in users list packs via `GET /api/map/library`, and admins remove them via `DELETE /api/map/library/:filename` (with strict path-traversal rejection).

---

## 3. Provider Terms & Known Limitations

- **Basemap Attribution & Export Constraints:** OpenFreeMap vector styles (`liberty`, `bright`, `positron`, `dark`, `fiord`) support PNG snapshots and retain required OSM attribution. Cross-origin raster styles (`satellite`, `ocean`, `citylights`) restrict pixel readback via browser CORS; WanderGrid informs the user cleanly and offers a one-click switch to an open basemap rather than failing silently.
- **RainViewer Radar:** Refreshes every 10 minutes while visible, includes RainViewer attribution, and enters a visible stale/unavailable state on errors.
- **Manual Atlas Countries vs Traveler Comparison:** Legacy `VisitedItem` country pins do not carry per-traveler attribution; `MapTravelers` filters strictly by attributed trips/transport legs and states this limitation clearly.
- **Local/Demo Mode:** Local mode does not simulate backend-only features (`map_shares` public links or server-side `.pmtiles` packs); those controls remain disabled or report backend requirement honestly.

---

## 4. Verification & NAS Manual QA Checklist

### Automated Verification Commands (Local / CI)
```bash
npx tsc --noEmit
npm run lint:tokens
npm test
cd backend_files && node --test test/*.test.js
npx vite build
node scripts/run-map-bench.mjs
```

### Full DB Integration & Playwright Runtime Verification (Host / NAS)
*Note: Loopback socket integration tests and Chromium WebGL Playwright suites cannot bind local sockets inside restricted execution sandboxes and should be run on the host or CI/NAS runner:*
```bash
# Backend pg-mem / PostgreSQL integration tests (includes shared-trips, map routes, migrations)
cd backend_files && node --test test/api/*.test.js

# End-to-end Playwright suite against built preview/server
cd tests/e2e && npx playwright test
```

### NAS Deployment Manual Smoke Checklist
1. Pull & restart container cleanly against PostgreSQL; check startup logs confirm `initDb()` completed without errors.
2. Open `/map`: confirm modes (`All`, `Flights`, `Land & Sea`, `Scratch`, `Analytics`), Flat/Globe toggle, Measure (`Distance` / `Area` + Save note), Timeline (`T`), and Replay 2.0 (`Chronological`, `Trip by trip`, `First discovery`, `Year in review`) match dashboard/trip counts.
3. Open **Discover** (`Sparkle`): confirm Trip Studio pack status, geodesic nearby filter, contextual recommendation card, and Save-to-Draft / Add-to-Trip preview.
4. Open **Export & Share**: test PNG snapshot on Streets/Dark, download GeoJSON/KML/GPX, optionally create a 7-day redacted public share link, verify `/m/<token>` loads incognito with `noindex`, then click **Revoke** and confirm `/m/<token>` returns unavailable (`404`).


## 5. December 8 follow-up review

The original Map 2.0 [PR #166](https://github.com/SamerBerjawi/WanderGrid/pull/166) merged at `af6dd02`. This review used current `main` at `d4cfa09`, including the Flights 2.1 merge, and compared the current map with the repository’s Map screenshot.

| Area | Finding and fix |
|---|---|
| MAP-02, MAP-03 | Route resolution now gives an explicit flight ID priority over a corridor match. Mode filters are strict and ambiguous legacy links return an unavailable result. On phones, the route sheet exposes the filter restore action inside the drawer. Opening a hidden link can close the historical timeline or replay to show the linked route. |
| INT-01 | A historical cutoff excludes later stops, overnight legs that have yet to arrive, cancelled legs, and unconfirmed past plans. Layover classification retains adjacent journey context beyond the cutoff so an intermediate airport stays a layover. |
| STORY-03 | Route exports split at the antimeridian and label endpoint-only geometry as estimated. GPX retains a known departure date as a description and leaves point timestamps unspecified. GeoJSON size estimation runs only while the data export tab is open. |
| STORY-04 | The server strips place and route labels from redacted snapshots during creation and retrieval, including previously stored redacted snapshots. Share expiry comparisons use an explicit UTC timestamp parameter and share creation serializes each owner’s count and insert. The standalone public page applies the WanderGrid design tokens. |

Remaining verification covers live tile/satellite providers, provider attribution in generated PNGs, real PostgreSQL concurrency, and NAS-hosted PMTiles. Polygon annotation exports still need separate antimeridian clipping. Video replay export remains deferred. Existing links with precision redaction disabled keep their explicitly selected labels.

Verification on the review branch used Node 24.18.0 on macOS ARM64. `npx tsc --noEmit`, `npm run lint:tokens`, and the production build in the Playwright harness passed. `npm test` passed 1,116 frontend tests. The backend `npm test` passed 531 tests and skipped one case that requires real PostgreSQL isolation. The Playwright Map, Discover, and Trip Map specs passed ten desktop/mobile cases and captured synthetic screenshots. The Map spec covers restoring filters from a linked flight and creating, opening, and revoking a public snapshot. The model benchmark ran all sizes. At 50,000 distinct legs, build took 1.55 seconds and replay preparation took 138 ms in this local run.
