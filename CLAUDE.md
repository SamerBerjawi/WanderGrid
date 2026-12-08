# CLAUDE.md

WanderGrid is a self-hosted travel planner, flight log and leave manager. It has a React SPA at the repo root and an Express + PostgreSQL backend in `backend_files/`.
**Read [docs/AI_RULES.md](docs/AI_RULES.md) first, then [AGENTS.md](AGENTS.md) §1–6 (performance and backend rules) and, for UI work, [UI_UX_DESIGN_REFERENCE.md](UI_UX_DESIGN_REFERENCE.md).** [docs/archive/Design.md](docs/archive/Design.md) and AGENTS.md §7–11 describe the removed glass interface and are NOT binding. How the system fits together is in `docs/` (ARCHITECTURE, DOMAIN_RULES, STATE_MACHINE, DESIGN_SYSTEM, DECISIONS). This file is the orientation layer and does not repeat them.

## Stack (versions from package.json ranges)

### Frontend (root `package.json`, ESM)

- React 19.2 / react-dom 19.2, TypeScript ~5.8, Vite 6.2 with `@vitejs/plugin-react` 5, `vite-plugin-pwa` 1.3 (Workbox generateSW)
- Tailwind CSS 3.4 + PostCSS/autoprefixer (single compiled config; no CDN); `clsx`, `tailwind-merge`; global CSS in `styles.css`. Classes built at runtime must be safelisted in `tailwind.config.js`
- UI: `@hugeicons/react` + `@hugeicons/core-free-icons` (stroke-rounded; app imports go through `components/ui/hugeicons.tsx`, an adapter keeping the `size`/`weight`/`className` API), `motion` 12 (`motion/react`), `@number-flow/react`, `@dnd-kit/*`
- Maps/geo: `maplibre-gl` 6.4, `deck.gl` 9.4 (with luma.gl ~9.4.2; keep the `@luma.gl/*` pins and overrides in `package.json` on one line, or the map crashes with a shadertools assertion), `pmtiles` 4.5, `d3` 7, `searoute-js`, `@mapbox/mapbox-gl-rtl-text`. `mapbox-gl` 3.36.1 (pinned; Mapbox terms, not open source) only for the 3D city map on Hike, Bike, Run, which runs in its own page `city-map.html` inside an iframe (MapLibre and Mapbox GL break each other in one window; a second Vite input). Inside a city area (`tools/city-areas`) the frame also draws our open-data 3D with `three` 0.170.0 (pinned) as a Mapbox custom layer (`components/new/activities/city3d/`, plain JS ported from Traquets, watercolour theme)
- Charts: `@visx/*`. Data I/O: `xlsx`
- `.npmrc` sets `legacy-peer-deps=true`. Peer conflicts are expected.

### Backend (`backend_files/package.json`, CommonJS)

- Node 20 (Dockerfile `node:20-alpine`), Express 4.19, `pg` 8.12, `jsonwebtoken` 9, `helmet` 7, `express-rate-limit` 8, `compression`, `cors`
- Tests use the built-in `node:test` runner. There is no test framework dependency.
- Postgres 15 (`postgres:15-alpine` in docker-compose)

## Commands (verified 2026-10-10 on Node 24 / npm 11 unless noted)

```bash
npm install                      # root/frontend deps (legacy-peer-deps via .npmrc)
npm run dev                      # Vite on localhost:3000 (VITE_DEV_HOST=0.0.0.0 for LAN); proxies /api -> http://localhost:3001
npx tsc --noEmit                 # type check; currently 0 errors
npm run lint:tokens              # design-token check: z-index scale, no arbitrary hex, valid shades (also in CI)
npx vite build                   # production build to dist/ (works, ~8s)
npm run build                    # = bump-version + vite build. SIDE EFFECT: rewrites version.ts and package.json "version"
npm run preview                  # serve dist/

cd backend_files && npm install
npm test                         # unit tests + API integration tests (test/api/, real server.js on in-memory pg-mem)
TEST_DATABASE_URL=postgres://user:pw@localhost:5432/db npm test   # the same tests on a real PostgreSQL (one schema per test process); CI does this with postgres:15
PORT=3001 DATABASE_URL=postgres://wandergrid:wandergrid_password@localhost:5432/wandergrid node server.js
docker compose up -d --build     # full stack (app :4921 -> 3000, db). Needs JWT_SECRET in .env (copy .env.example)
```

- **Real mode without Postgres:** `cd backend_files && node test/helpers/devServer.js` runs the real `server.js` on :3001 against in-memory pg-mem (same routes, auth, versioned writes and batch transactions; data is lost on exit), and `VITE_LOCAL_MODE=false npx vite --port 3114` runs the app against it. Register with `POST /api/auth/register`, then put the token and user in `localStorage` (`wandergrid_session_token`, `wandergrid_session_user`). The Flights page was checked this way (import, create, edit, delete, create-trip and undo); a real Postgres server has still not been run.
- `npm start` is in the README but **does not exist**. Use `npm run dev`.
- The backend defaults to `PORT=3000`, and that clashes with Vite. Set `PORT=3001` locally so the Vite proxy reaches it. I verified that it boots and that `/api/health` responds. Running it against a live Postgres was **not verified** because no Postgres or Docker was available.
- `npm run dev` runs in local mode by default (`.env.development` sets `VITE_LOCAL_MODE=true`): the data layer uses localStorage only and shows a "Local mode" badge, so no backend or Postgres is needed. To develop against the API, put `VITE_LOCAL_MODE=false` in `.env.development.local` (git-ignored) and run the backend on `PORT=3001`.
- **There is no seed script.** The schema is created at startup by `initDb()` in `server.js` (`CREATE TABLE IF NOT EXISTS`, retried 10×/3s). `backend_files/schema.sql` mirrors it but nothing executes it. The global airport and carrier tables are populated automatically from external datasets. To get sample data, register a user in the UI or restore a backup JSON in Settings.
- Frontend unit tests (`npm test`, Vitest + jsdom, `tests/unit/`): the pure logic of the routes, the Flights page (journey grouping, status and progress, alerts, import column mapping, lookup helpers). End-to-end: `cd tests/e2e && npm install && npx playwright test` (production build + real server on pg-mem, desktop and mobile projects; `auth/routes.spec.ts` covers routing and `golden/pages.spec.ts` the data pages (52 tests across both projects)). CI runs tsc, the token check, the frontend unit tests and backend tests on every push and PR before building the image; the full e2e suite runs on every PR, for `v*` tags and on manual runs (Actions tab → Run workflow).
- A git `pre-commit` hook runs `scripts/bump-version.cjs`, so every commit also bumps `version.ts`/`package.json`.

## Directory map

| Path | Responsibility |
| --- | --- |
| `index.tsx`, `App.tsx` | Entry point. There is no router library: `utils/routes.ts` (`resolveRoute`, pure and unit-tested) maps a URL to a page (`dashboard`, `trips`, `trip`, `flights`, `roadtrips`, `map`, `atlas`, `activities`, `studio`, `calendar`, `member`, `settings`, `notfound`) and `App` keeps it in state; all pages render inside `components/new/ShellNew.tsx`. Paths: `/`, `/trips` (`/planner`), `/trip/:id`, `/flights`, `/roadtrips`, `/map`, `/atlas`, `/activities` (Moves, formerly Hike, Bike, Run; `/moves` redirects there), `/studio` and `/studio/:draftId` (Trip Studio), `/calendar`, `/user/:id`, `/settings`. Old `-new`, `-2` and `/classic/...` URLs redirect to the clean path. Pages are `React.lazy`-loaded |
| `views/new/` | The pages: `DashboardNew`, `TripsNew`, `TripNew`, `FlightsNew`, `RoadTripsNew`, `MapNew`, `AtlasNew`, `ActivitiesNew`, `StudioNew`, `CalendarNew`, `MemberNew`, `SettingsNew`, `AuthNew` (the `New` suffix is historical) |
| `components/new/` | The parts of those pages and the shell (`ShellNew`, `RpDialog`, `ui.tsx` primitives, per-page folders). Design rules are in `UI_UX_DESIGN_REFERENCE.md`, not `docs/archive/Design.md` |
| `components/` | `AppErrorBoundary`, `ErrorBoundary`, `Toaster`, `ConfirmHost`, `PWAInstallBanner`, plus `bklit/` and `kokonutui/` (vendored chart and UI components the New pages use), `skeletons/` and `ui/hugeicons.tsx` |
| `components/ui/` | Icon wrapper, date pickers, bento grid, virtual list item |
| `services/` | Client-side domain logic. `dataService.ts` is the data service (`dataService`); `mockDb.ts` only re-exports it for old imports. The rest cover geocoding, routing (road/rail/maritime), flight tracking, import/export, map styles, and the solar terminator |
| `hooks/` | `useWanderSync` (SWR cache), `usePWA`, `useExistingTripSuggestions` |
| `utils/` | `formatters.ts` (date/currency; mandatory), `brandfetch.ts`, `flightData.ts`, static aviation and sticker data |
| `types.ts`, `types/` | Shared TS types. Path alias `@/*` points at the repo root |
| `backend_files/` | Express server (`server.js` ~1k lines of wiring, plus `records.js`, `recordRoutes.js`, `auth.js`, `settings.js`, `jobs.js`, `proxy.js`, `dbSchema.js`, `migrations/`, `tripKind.js`), upstream helpers (`upstream.js`, `geocodingChain.js`, `routeProxy.js`, `aviationStack.js`, `carrierMapping.js`, `integrationsTester.js`), the `test/` folder, and the Dockerfile |
| `public/` | PWA icons, `manifest.json`, GeoJSON (`data/`), map styles, `airport-overlay.pmtiles` (gitignored and must be present locally) |
| `docs/` | `logo-concepts/` (logo sources and generator scripts) |
| `tools/city-areas/` | Offline Python builders of the 3D city map's open-data areas (Overture worldwide, UrbIS in Brussels); output is served from `MAP_AREAS_DIR` by `backend_files/mapAreas.js` (`GET /api/map/areas[/:id]`). `builder.py` (own Dockerfile, compose profile `city-areas`) builds them on request: admins' 3D maps ask for their explored squares and visited cities ahead and the square where the map stops (`POST /api/map/areas/build`, `GET /api/map/areas/queue`). See its README |
| `backend_files/tripStudio/`, `tools/trip-studio/` | Trip Studio (D-13, `docs/TRIP_STUDIO.md`): `packCore.mjs` (+ `.d.mts`) is the shared catalog core (pack validation, search, filters, season windows) used by the server, the app and local mode; `planCore.mjs` (+ `.d.mts`) is the deterministic planner (stays, day trips, day plans, months, date windows) behind `POST /api/studio/plan` and local mode; `routes.js` serves `/api/studio/*` (packs install as jobs into `catalog_packs`/`catalog_entities`; drafts are the owner-only `studio_drafts` collection at `/api/studio/drafts`); `packs/<id>.json` are the bundled packs (`jp` Japan, `lb` Lebanon), built offline by `tools/trip-studio/build_pack.mjs <country>` from the committed snapshot in `tools/trip-studio/<country>/` (nothing in the builder is country-specific: `pack.json` `build` names the country code, time zone and local-name column). The page is `views/new/StudioNew.tsx` with `components/new/studio/`; the client is `services/tripStudio.ts` (local mode: `services/tripStudioLocal.ts`) |
| `scripts/bump-version.cjs` | Writes `v1.1-YYMMDD.N` to `version.ts` and `package.json` (the release line is the `RELEASE_LINE` constant at the top of the script) |
| `dist/`, `scratch/` | Build output and an empty scratch dir. Both are untracked/ignored |

## Architecture

### Data flow

- Every collection is a Postgres table of shape `(id TEXT PK, data JSONB)`: users, trips, leave, events, entitlements, configs, flights and visited. `settings` is a key/JSONB table. Generic `getResources/createResource/updateResource/deleteResource` handlers in `server.js` serve `/api/<collection>`, plus `/bulk` upserts for trips, flights, visited and leave. Leave entries (`/api/leave`) are one per member, optionally linked to a trip by `tripId`; everyone reads them, only the member or an admin writes them (migration 0004 moved leave off trips).
- Client: components call `dataService` (in `services/dataService.ts`). It calls `fetch('/api…')` with a Bearer token, a 10s timeout and exponential retry on network errors and 5xx responses (never for POST, which is not idempotent). After a successful POST/PUT/DELETE it dispatches the `wandergrid_db_updated` window event. `useWanderSync` (5s TTL in-memory cache) listens for that event and refetches.
- **Dev vs prod persistence:** `dataService` uses the API unless the dev-only `VITE_LOCAL_MODE=true` is set (the default under `npm run dev`, via `.env.development`), in which case it uses localStorage for the whole session. Production builds always use the API. It never switches mid-session; API failures surface as errors.
- Heavy jobs (backup, refresh, global data refresh) return 202 + `jobId`. Clients poll `/api/jobs/status/:jobId` (AGENTS.md §3).
- Airports and carriers are served from in-memory maps loaded from the `global_airports` and `global_carriers` tables. A weekly `setInterval` refreshes them (`GLOBAL_DATA_REFRESH_MS`). Do not fetch them live per request (AGENTS.md §1).
- **Airport data is live, not hardcoded.** `backend_files/airportData.js` joins dlubom names, OurAirports positions/country/UK nation and mwgg timezones into `global_airports`; after each refresh `airportRepair.js` fixes saved flight positions that are missing or >100 km off and clears "no route" traces. The browser keeps a copy of `GET /api/airports/index` in IndexedDB (`services/airportIndex.ts`); `getAirport()` / `airportRow()` are the lookups. Do not add airport tables to the frontend. Unit tests load `tests/fixtures/airports.json`.
- **Airline data is live too.** `backend_files/carrierData.js` joins IATA's register (dlubom) with OpenFlights ICAO codes and active flags into `global_carriers` (one row per code; the ~50 curated brand names live there as `BRAND_NAMES`). The browser keeps `GET /api/carriers/index` in IndexedDB (`services/carrierIndex.ts`); `getCarrierName`, `getCarriersByQueryLocally` and `carrierIataForIcao` read it. Do not add airline tables or GitHub downloads to the frontend.
- Production: the Dockerfile builds the SPA, copies it to `client_build/`, and Express serves it statically along with the `*` SPA fallback. CI (`.github/workflows/build-and-publish.yml`) pushes the image to GHCR on main, master and `v*` tags.

### Auth

- JWT (24h by default, `SESSION_TTL`; revoked by logout, password or role change via `tokenVersion`), signed with `JWT_SECRET`. In production the server refuses to start with the default dev secret. Passwords use PBKDF2-SHA512 with a salt (`hashPassword`).
- `authenticateToken` is applied to all of `/api`. The public paths are `/api/health`, `/api/auth/login`, `/api/auth/register`, `/api/auth/setup-status`, `/api/auth/demo` (empty workspace only), `/api/auth/reset-password`, `/api/calendar/:token/feed.ics` (secret per-user token), `/api/public/trips/:token`, and Strava's `/api/strava/callback` (one-time state) and `/api/strava/webhook` (our verify token / subscription id). Token and user are stored in localStorage (`wandergrid_session_token`, `wandergrid_session_user`).
- A 401 or 403 from the API dispatches `wandergrid-unauthorized` / `wandergrid:unauthorized` window events. `role` is carried in the token.
- Rate limits: a general limiter on `/api`, a stricter one on login, register, demo and reset-password only, and a per-account backoff after 10 wrong passwords. Set `TRUST_PROXY=1` behind Cloudflare Tunnel or any reverse proxy, or every visitor shares one address. Public sign-up is closed once the first admin exists (`ALLOW_SIGNUP=true` or the Settings switch opens it).

**External services.** All of them go through backend proxies under `/api/proxy/*` with timeouts. `vite.config.ts` runs the backend's `routeProxy.js` handlers as dev middleware for road and rail,.

- Geocoding: Open-Meteo, then Photon, then Nominatim (`geocodingChain.js`). Results are cached in the `geocoding_cache` table, the timeout is 3s, and the fallback on failure is `[]`.
- Routing: FOSSGIS OSRM, then project-osrm, then Valhalla for road. OpenRailRouting for rail (tries the `all_tracks`, `non_tgv`, `tgv_all`, `all_tracks_1435` profiles in turn). `searoute-js` for maritime. Road and rail legs are resolved by `backend_files/routeStore.js` behind `POST /api/proxy/routes/resolve` (batched, requires the session token) and persisted in `cached_routes`, including definitive "no route" answers; the client (`services/multiModalRouting.ts`) polls only for pending legs.
- Public holidays (calendar > Holidays > Add a country calendar): Nager.Date, then OpenHolidays, behind `GET /api/proxy/holidays/countries` and `/:year/:countryCode` (`backend_files/holidays.js`, one-day cache). In local mode the browser calls Nager.Date directly.
- Flights: AviationStack, AeroDataBox (RapidAPI), adsbdb, adsb.lol and OpenSky. Map tiles: OpenFreeMap, OSM, Esri, NASA GIBS, AWS Terrarium and OpenAIP (keyed); Mapbox Standard for the 3D city map (the workspace's public `pk.` token from Settings or `INTEGRATIONS_MAPBOX_TOKEN`, handed out by `GET /api/map/config`; Mapbox data is never stored or proxied). Logos: Brandfetch. Holidays: Nager.Date. Weather radar: RainViewer. Activities: the Strava API (`backend_files/strava.js`, D-10): each member's own OAuth connection, a sync-from day, then new activities by webhook (`/api/strava/webhook`, public, needs https) or polling; tokens stay in the `settings` table (`strava_link:<userId>`), out of backups. Trip Studio live details (D-14, `backend_files/tripStudio/providers.js`): Tripadvisor Content API and Google Places API (New) with server-held keys, and Wikipedia summaries, fetched only when a member asks on a place; only each source's id is stored (`catalog_links`). Trip Studio open sources (D-15, `backend_files/tripStudio/openSources.js`, no keys, memory cache only): Wikivoyage, Open-Meteo forecast, FCDO and US State travel advice, OpenStreetMap via Overpass, Wikimedia Commons photos and Transitous public transport; Read more links are site searches, never fetched.
- There is no AI feature. The Gemini API (the trip AI guide, AI packing list and flight analysis, `/api/ai/generate`) and the CARTO basemap key were removed in 1.1; stored `googleGeminiApiKey` and `cartoApiKey` values in old settings and backups are ignored and dropped on the next save.
- Most third-party API keys are stored in workspace settings and sent by the client as headers, for example `X-AeroDataBox-Key` and `X-OpenAIP-Key`. A key can also be set through env vars (`INTEGRATIONS_*`).

**Env vars** (see `.env.example`): `DATABASE_URL`, `JWT_SECRET`, `PORT`, `NODE_ENV`, `STRUCTURED_LOGGING`, `ALLOW_SIGNUP`, `TRUST_PROXY`, `SESSION_TTL`, `DB_POOL_SIZE`, `DB_CONNECTION_TIMEOUT_MS`, `DB_STATEMENT_TIMEOUT_MS`, `API_CACHE_TTL_MS`, `FLIGHT_FETCH_TIMEOUT_MS`, `GLOBAL_DATA_REFRESH_MS`, `GEOCODE_CACHE_TTL_MS`, `EXTERNAL_FETCH_TIMEOUT_MS`, `INTEGRATIONS_*` (including `INTEGRATIONS_MAPBOX_TOKEN`), `MAP_AREAS_DIR` (3D city map areas; compose mounts `MAP_AREAS_HOST_DIR`), `CITY_AREAS_BUILDER_URL` and `CITY_AREAS_BUILDER_TOKEN` (optional area builder), `FLIGHT_LOOKUP_FLIGHTSTATS` (`off` disables the keyless FlightStats source of the flight lookup), `INTEGRATIONS_STRAVA_CLIENT_ID` / `INTEGRATIONS_STRAVA_CLIENT_SECRET` and `STRAVA_POLL_MINUTES` (Strava sync, D-10), `INTEGRATIONS_TRIPADVISOR_KEY` and `INTEGRATIONS_GOOGLE_PLACES_KEY` (Trip Studio live details, D-14), `PUBLIC_URL`. The frontend has no build-time settings.

## Conventions

- **Naming:** PascalCase `.tsx` files for components and views, with named exports (e.g. `export const Flights`). camelCase `.ts` files for services and utils. Hooks are named `useX`. Backend files use camelCase CommonJS.
- **State:** there is no global store (no Redux or Zustand). Each view keeps local `useState` and reads through `dataService` and `useWanderSync`. Settings are loaded via `dataService.getWorkspaceSettings()`.
- **Styling:** Tailwind utility classes with design tokens from `tailwind.config.js`, such as `light-text`/`dark-text`, `primary-*`, the `z-modal`/`z-popover`/… scale and `text-2xs`. The New pages use the `rp-*` tokens and `components/new/new.css`. Use the Hugeicons adapter icons. Dark mode is class-based.
- **Formatting:** always use `formatDate`, `formatDateRange` and `formatCurrency` from `utils/formatters.ts`. Never call `toLocaleDateString` directly.
- **UI rules to enforce:** follow `UI_UX_DESIGN_REFERENCE.md` (it supersedes the glass rules in AGENTS.md §7–11, which described the removed interface). `npm run lint:tokens` must stay clean: no arbitrary `z-[…]` values, no arbitrary hex colours, valid palette shades. 44px touch targets, with `aria-label` on icon-only buttons.
- **Error handling:**
  - Server responses go through `sendError(res, err, status, msg)`, which sanitizes messages in production. Logs are structured JSON when `NODE_ENV=production` or `STRUCTURED_LOGGING=true`.
  - On the client, `ErrorBoundary` wraps the root (`index.tsx`) and `AppErrorBoundary` wraps views.
  - External calls fail fast and return empty results rather than throwing to the UI.
- **Feature work:** there are no feature flags. A feature is finished, tested and on when it merges; unfinished work stays on a branch. The only switches are the admin's optional modules (Moves, Trip Studio, Map; `backend_files/platform/apiCore.mjs` `MODULES`, D-20): a new optional part joins that registry instead of adding a flag.
- **External API:** token-reachable routes and their scopes are listed once in `apiCore.mjs` `SCOPE_RULES`; a new one also needs an entry in `platform/openapi.js` (the API test fails otherwise). See `docs/API.md`.

## Fragile, legacy, or out of scope

- **The original interface is gone.** It was deleted (decisions 225–236 in `UI_UX_DESIGN_REFERENCE.md`); the git tag `classic-final` is the last commit that has it (`git show classic-final:views/Flights.tsx`). `/classic/...` URLs redirect to the New page. Do not reintroduce `ViewState`, the Golden Hour / Departure Board themes or `components/glass`. A stored `wandergrid_ui_theme` value is ignored.
- **Retired "v2" views:** `Flights2`, `RoadTrips2` and `TripDetail2` were deleted; their legacy URLs (`/flights-2`, `/roadtrips-2`, `/trip-2/:id`) resolve to the main pages. `VacationPlanner` ("Planner-2") was removed as redundant; `/planner-2` and `/planner2` open the Planner.
- **`services/dataService.ts`** (~1.5k lines, formerly `mockDb.ts`) is the real production data client. It contains the API client, the localStorage fallback, backup/restore and trip↔flight sync. Edit it carefully. Restore assigns the password `password` to users that have none.
- **`verifyPassword`** accepts plaintext stored passwords (legacy, no `:` salt separator). This is a legacy compatibility path, so do not extend it.
- **`backend_files/server.js`** is still a ~1k-line wiring file (the routes live in the modules, see `docs/ARCHITECTURE.md`), and `initDb()` (in `dbSchema.js`) is the real schema. A change to stored data shape is a numbered migration in `backend_files/migrations/`, never an edit to a shipped one. `schema.sql` is generated: run `npm run schema` in `backend_files/` after touching tables (a test fails otherwise).
- **Content-Security-Policy:** defined in `backend_files/server.js` (`CSP_DIRECTIVES`) and mirrored in `vite.config.ts` `preview.headers` for the e2e suite; keep them in sync. No inline scripts, `eval`, or third-party script hosts.
- **Dev proxy:** the Vite dev server runs the backend's own `routeProxy.js`, `flightLookup.js` and `integrationsTester.js`; there is no copy to keep in sync.
- **PWA/service worker:** the app auto-reloads on `controllerchange` and on `vite:preloadError`. Stale caches can mask changes, so hard-reload or unregister the SW when testing builds.
- **Version bumps:** `npm run build` bumps the version and creates a diff in `version.ts` and `package.json`.
- **README is partly stale:** it mentions `npm start`, React Globe GL and Nager-only geocoding.
- **Missing local assets:** `public/airport-overlay.pmtiles` is gitignored, so fresh clones lack the airport overlay.
- **Out of scope unless asked:** `dist/`, `node_modules/`, `scratch/`, `.agents/`, GHCR/CI workflow, `metadata.json` (AI Studio manifest), and vendored files in `public/vendor/`.
