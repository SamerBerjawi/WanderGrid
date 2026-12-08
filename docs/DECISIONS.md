# Decisions

> Architecture and product decisions with real alternatives. UI decisions stay in
> `UI_UX_DESIGN_REFERENCE.md` §7. The October 2026 remediation decisions are in `audit/plan.md` §2 (C-1…C-13).
>
> Format: context → options → recommendation → status. A decision is **Open** until the owner picks an option;
> record the pick, the date and the reason, then move it to *Decided*.

## Open

_Nothing open._

## Decided

### D-35 Closing the roadmap gaps: heritage from Wikidata, files in a mounted folder (C-06)
- **Context:** WG-30 (added 2026-12-08 at the owner's request, "let's close the remaining gaps for now"). Open gaps:
  no heritage data for the heritage stamp (WG-24) and no attachment storage (C-06, R-D06, B-02) for booking files
  (WG-09), ticket files (WG-14/15), journal photos (WG-18) and workout originals (WG-21).
- **Heritage decision (under the standing authorization):** a place with a Wikidata id gets the designations Wikidata
  lists for it (P1435, not deprecated, no end time), with the day they were read, only when a member asks (the
  Achievements sheet asks for the places they went to; only Wikidata ids are sent). World Heritage is Q9259. Nothing is
  inferred from names or pack text. Stamps: Heritage hunter and World Heritage, counted from "went" visits.
- **Storage decision (2026-12-08, the owner, decision card):** files are stored in a folder on the server (a mounted
  volume), outside the database and outside backups unless chosen, as C-06 says.
- **Storage, as built (PR 2):** `ATTACHMENTS_DIR` names the folder; files are stored by a key the server makes
  (`aa/bb/att-<uuid>`), never by the member's file name; the type comes from the file's bytes, and each kind takes
  its own (trip: PDF, images, Wallet pass, e-mail; workout: FIT, GPX, TCX, gzipped; journal: images); 25 MB a file,
  40 per item, 2 GB per member; SHA-256 checked on every download; private to the member who added them (fellow
  travellers and admins included); swept when their trip, workout, journal entry or owner is gone. Not in the JSON
  backup or the database dump: the folder is backed up on its own. Not reachable with personal API tokens.
- **Use (PR 3):** booking import keeps its original files with the trip; trips, workouts and journal entries list
  their files (UI decision 380); Travel mode shows ticket files, and an offline copy keeps a trip's PDFs, images and
  Wallet passes (up to 60 MB) on the device in a cache of the account's own, removed with the copy and on sign-out.

### D-34 Destination packs can be built in the app from open sources, by written rules the admin reviews
- **Context:** WG-29 (added 2026-12-08 at the owner's request). Packs were built offline from a hand-written
  `curated.json` and snapshots fetched by hand; the owner wants the app to build them itself, including region packs
  across several countries (Basque Country, New York, Lapland).
- **Options:** A) live recommendations only, like AdventureLog (Google Places topped up with Overpass, scored per
  request); B) a server job that builds a draft pack from Wikivoyage, Wikidata, Commons, OpenStreetMap and Open-Meteo
  by written rules, reviewed and published by an admin; C) keep hand-built packs only.
- **Decision (2026-12-08, the owner):** B, with A's useful parts added to Discover (notability score, Overpass mirror
  cooldown). Summaries are Wikidata's description (CC0), rewritable by the admin. Region packs are in scope: a
  destination carries its own country and time zone. Every rule-made value says `basis: "rule"` with the rule's id
  and credits the `wandergrid-rules` source; facts no source gives stay empty. One builder core
  (`tripStudio/packBuildCore.mjs`) serves the command line and the server; the bundled packs must rebuild
  byte-identical through it. Five PRs, merged one by one under the standing authorization.
- **Discover (PR 5):** an OpenStreetMap result gains points for what mappers recorded (Wikidata link 8, Wikipedia
  link 6, website 4, opening hours 3, photo 3, at most 18, so a pack editor's rating of a hidden gem or better still
  counts for more) and says which in `why` ("OpenStreetMap has a Wikidata link, a website and opening hours"). A
  failing Overpass mirror rests for two minutes (`backend_files/overpassMirrors.js`, used by Discover and the Studio
  open sources; the pack builder has the same rule); with every mirror resting OSM is reported as `resting` and not
  asked, and no daily quota is spent.

### D-33 New achievement stamps count only actual evidence the member owns
- **Context:** WG-24 (M08), re-scoped without WG-23. New stamps were asked for heritage, nature, outdoor milestones,
  repeat visits and family travel; they must reflect real evidence and recount deterministically.
- **Options:** A) count planned trip items as well; B) count confirmed visits, trips that name the member with
  another traveller, and the member's own workouts; C) store awarded stamps.
- **Decision (2026-12-08, under the owner's standing authorization):** B, computed each time like the existing
  stamps (nothing stored). Been there, Into the wild (places marked Nature), Old favourites (same place, another
  date) count the member's "went" visits up to today, through place merges; Better together counts past trips
  naming the member and another traveller or a travelling companion; Trail miles and Summit seeker count the
  member's own workouts only when Moves is on for them. Each says what it is counted from. Heritage/UNESCO and
  national parks wait for a designation field; no sustainability stamp.

### D-32 A recorded workout links to a trip by the member's choice; original files wait for the attachment contract
- **Context:** WG-21 (M05). Workouts recorded on a trip should be tied to it (day, places, the planned route) and
  their route retrievable, without fabricating visits and without losing the link when sources are re-imported,
  merged or removed. Keeping original files needs the attachment contract (R-D06), still open.
- **Options:** A) automatic linking by date; B) suggestions the member confirms, stored as a `trip` field on the
  activity; C) a separate link table.
- **Decision (2026-12-08, under the owner's standing authorization):** B. Trips whose dates hold the workout day are
  offered, with that day's place-linked items the route passed within 150 m; the member picks the trip and any
  places, stored as `{tripId, day, placeIds (max 20), linkedAt}`; no visit is written. A planned route covered at
  least 60% is offered and linked through WG-12's existing `activityId`. The link is kept by re-imports (which never
  overwrite), merges and source removal (app and server). The route downloads as a GPX of WanderGrid's own copy,
  labelled as not the original. Original files are not kept until R-D06 is decided.

### D-31 Dawarich history is read per member, on request, cleaned and kept owner-only
- **Context:** WG-20 (M03). Members who record their own location with Dawarich want to compare where they went with
  the plan and turn real stops into visits, without WanderGrid tracking anyone or exposing raw history.
- **Options:** A) a background sync of all history; B) read on request for one trip's dates, keep a cleaned track and
  its stops; C) only draw the history live, keep nothing.
- **Decision (2026-12-08, under the owner's standing authorization):** B. Each member connects their own instance
  and key; the server talks only to hosts an admin allow-listed. A sync reads the trip's dates plus a day either side
  (at most 60 pages of 1 000 points), drops poor fixes (over 150 m), repeats, spikes (over 250 km/h) and points in
  the member's hidden areas, splits at gaps (30 min) and jumps (50 km), and keeps a thinned track (4 000 points),
  stops (100 m / 10 min, adjustable) and counts in the owner-only table `location_tracks`, which is left out of
  backups, exports and shares. Stops near the trip's items are suggestions only: "I was there" writes a WG-04 visit,
  "Not there" hides the stop. Disconnecting deletes the key and every track. C would need the key in the browser.

### D-30 The travel journal is a private table of daily entries that point at places and visits
- **Context:** WG-18 (M01). Travellers want a daily memory linked to what they actually did, without exposing it
  through trip sharing and without turning the journal into a second trip database. Trip notes are shared text.
- **Options:** A) extend trip notes with per-day sections; B) an owner-only `journal_entries` table (like visits and
  planned routes) that references the trip, its day, places, items and visits; C) store entries inside the trip.
- **Decision (2026-12-08, under the owner's standing authorization):** B. An entry has a trip, a trip-local day and
  zone, optional title, body (20 000 characters), mood (great, good, okay, tired, rough), up to five highlights,
  place, visit and trip item ids, and media references (`{kind, ref, caption}`, no upload). Owner-only for reading
  and writing, admins and fellow travellers included; the public trip link serves the trip snapshot only. Trip notes
  are untouched. The trip page has a Journal tab (day timeline, entry sheet, Markdown export); Travel mode opens a
  new entry for the day. Backups carry the table and restore it with trips. Sharing, media files (C-06) and
  offline writing (WG-16, skipped) are left out.

### D-29 Offline trips are versioned, checksummed bundles in per-trip localStorage records
- **Context:** WG-15 (L02). Saved trips were bare snapshots: no format version, no integrity check, no places or
  answers, no record of what the map covered, and nothing removed on sign-out.
- **Options:** A) move to IndexedDB now; B) keep one localStorage record per trip and account (one `setItem` is
  atomic, reads are synchronous for the offline first paint) and make it a versioned bundle; C) the service worker
  cache for everything.
- **Decision (2026-12-08, under the owner's standing authorization):** B. Format 3 holds the trip, its places (linked
  from its items, plus the member's saved places in its area), the member's answers for the trip, the map coverage
  (box, zooms, tiles wanted and kept, tile template) and what could not be fetched, with an FNV-1a checksum over the
  content. Format 2 copies migrate on first read; a copy that fails its checksum is listed as damaged and never
  opened. Each save step writes the whole bundle at once and only for the same save and account, so a failed or
  interrupted refresh leaves the previous copy; "Finish map" resumes tiles. "Check offline" reads the copy back and
  looks its tiles up in the service worker's `openfreemap-tiles` cache. The first save asks for persistent storage;
  the sheet shows the answer, usage and quota. Explicit sign-out removes the account's bundles and Travel mode
  answers (an expired session keeps them for the same account). IndexedDB comes with ticket files (C-06).

### D-28 Live trip mode is Travel mode on the trip-local day, with answers as WG-04 visits
- **Context:** WG-14 (L01, L05). Travellers need today's items, the next commitment and their tickets fast, and a way
  to say what they did without the clock deciding for them or the trip's bookings changing.
- **Options:** A) a new Today page with its own day state stored on the trip; B) extend Travel mode and record
  answers as WG-04 visits (owner-only, linked to the trip item and its place); C) mark items done inside the trip.
- **Decision (2026-12-08, under the owner's standing authorization):** B. `utils/liveDay.ts` works out "today" in the
  trip's zone (the stay over that night, else the stop covering the date, else the device's date), the state of each
  item for the member (Coming up, Not confirmed once its time has passed, Went, Skipped, Cancelled for a cancelled or
  refunded leg, No time set) and why it is fixed (C-03 `fixedReason`) or that it is flexible. Nothing is confirmed by
  the clock. Went and Skipped create a visit (`source: 'trip'`, the trip zone as `timezone`) for activities and stays
  linked to a place; "Change answer" deletes it. The trip itself is never written. Tickets are read from the trip's
  own legs, stays and booked activities (no second booking store). The dashboard lists the member's trips under way
  with "Open today". `services/liveVisits.ts` keeps a per-account device copy of the trip's answers so they read
  offline; it is the interface WG-15's bundle takes over. Answering needs a connection. Ticket files wait for the
  attachment contract (C-06).

### D-27 Planned hikes are their own owner-only records, with elevation from the file or Open-Meteo on request
- **Context:** WG-12 (T05). A hike plan needs a route, honest figures (distance, climb, time, difficulty) and links to
  a trip day and to the workout that later followed it, without becoming a recorded activity.
- **Options:** A) store plans as activities with a "planned" flag; B) a separate `planned_routes` table, owner-only,
  with a shared pure core for the figures; C) keep plans only as trip activities. Elevation: Open-Meteo Elevation
  (Copernicus DEM GLO-90, CC BY 4.0, no key), OpenTopoData (public 1/s, 1000/day) or Google Elevation (key, paid).
- **Decision (2026-12-08, under the owner's standing authorization):** B with Open-Meteo. `planned_routes` rows
  (`route-…` ids, points as `[lat, lon, ele?]`, at most 5000; `source` drawn or gpx; `elevationSource` gpx,
  open-meteo or none; optional `tripId` + `date` (a date needs a trip), `placeId`, `activityId`, notes) are owned like
  Studio drafts: only the owner reads or writes them, admins included. They are in backup, restore and reset, and
  under the Moves module switch. `backend_files/outdoor/plannedRouteCore.mjs` (shared by server and app) measures
  distance along the line, ascent/descent with a 5 m threshold (only with heights on at least 90 % of points,
  otherwise unknown), the steepest 200 m, DIN 33466 walking time (4 km/h, 300 m/h up, 500 m/h down, without breaks)
  and a difficulty estimate from distance, climb and steepness only; it writes GPX as a `<rte>`. Heights come from the
  GPX file when it has them, else from `POST /api/outdoor/elevation` only when the member asks (chunks of 100,
  memory cache, 500 lookups a day per server). Drawing follows paths through the existing route store's `foot`
  profile where it answers, straight otherwise. A recorded hike is suggested when it passes within 100 m of at least
  30 % of the route; linking stores its id only and never creates or changes an activity. No API-token scopes and
  no offline copy yet. Surface, trail grade, closures and access are not known and the sheet says so.

### D-26 City walks are built in the app from discovery results and saved as ordinary activities
- **Context:** WG-11 (T04). A themed walk needs candidate places, a walking order, honest times and a way into the
  itinerary without a second trip model.
- **Options:** A) a server walk planner with its own endpoint; B) a pure app module over WG-06 discovery results and
  the existing route store (`/api/proxy/routes/resolve`, road mode, `foot` profile); C) a stored "planned walk"
  record type.
- **Decision (2026-12-08, under the owner's standing authorization):** B, no C for now. `utils/cityWalk.ts`: six themes
  (historic architecture, photography, street food, hidden gems, gardens, family) as discovery categories plus the OSM
  tags that fit best; places closed on the walk's day (OSM `opening_hours`, read by the Studio planner's
  `readOpeningHours`/`openOnDate`) or marked `wheelchair=no` with "step-free only" are left out and listed; kept
  ("locked") stops always stay, and are reported when they cannot fit. Stops are chosen greedily by theme fit per
  added minute within the time and distance budgets (walking + visits + 15-minute breaks every 2 h), then ordered by
  2-opt between a fixed start and end. Leg figures are estimates (straight line × 1.3 at 4.5 km/h) until the route
  store answers per leg; a routed leg uses the router's distance at the walker's pace. Visit minutes come from the
  source (Trip Studio packs) or are typical values marked "assumed". Alternatives: different stops (best unlocked
  half left out) and shorter (60 % of time and distance). GPX 1.1 export (stops as waypoints, routed lines where
  known). Adding saves each stop to the places library (as discovery does) and puts it on the day as an activity
  with a tentative time, `bookingStatus: 'unbooked'` and `order`, so it is flexible for WG-10 shifts. No backend or
  schema change. Street food is thin on OpenStreetMap through discovery (markets and food courts only), and
  pedestrian routing depends on the public router being reachable from the server.

### D-25 Date shifting as a previewed proposal; one proposal contract (C-03, C-04)
- **Context:** WG-10 (T03). PR #164 made the trip form move every dated item with a start-date change, booked legs,
  stays and approved leave included, with no preview, no conflict list and no undo (R-D16). The roadmap wants one
  reusable proposal contract for this and for later replanning (R-D08).
- **Options:** A) keep the form's shifter and add locks to it; B) take shifting out of the form and make it a
  previewed proposal (`utils/proposal.ts`) applied in one version-checked batch; C) a server-side proposal service.
- **Decision (2026-12-08, under the owner's standing authorization):** B. A proposal is `{ id, source, tripId,
  baseVersion, createdAt, expiresAt (30 min), summary, reasons, operations, conflicts }`; an operation is one field of
  the trip or of a leave entry (`record`, `recordId`, a path of field names, list positions and `{ id }` steps,
  `before`, `after`, `label`). Applying refuses an expired proposal, a blocking conflict, a missing item, or any field
  no longer equal to its `before` (a newer trip version alone is fine); it saves trip + leave in one `/api/batch` call
  that the server version-checks, and appends a `ChangeRecord` to `trip.plan.history` (10 newest: the audit history).
  Undo reverts only fields still equal to the applied value; fields edited since keep their newer value and are
  counted. Fixed (C-03): `plan.locked` (new optional field), booked/paid, a booking reference, a service number, or a
  clock time, unless the plan marks the item unbooked/candidate or its time tentative/unscheduled; approved leave is
  fixed. The trip form now changes only the trip's own dates (non-approved leave over the old dates still follows, as
  before #164) and the Trips and trip pages then open the Move dates preview; the trip page menu has Move dates.
  Checks report only what the move makes worse: items outside the dates, nights with no stay or two stays, legs out of
  order or arriving after the next leaves, a clock change (time-zone offsets) on a moved leg, items in the past,
  other weekdays (opening hours are not stored on trip items, so not checked), another month (season). No server or
  schema change: everything is in the trip's JSONB. Bookings with providers are never changed; the sheet says so.

### D-24 Reservation extraction: measure, extend the parser, KItinerary not adopted (for now)
- **Context:** WG-09 (T02). The rule-based parser (`utils/bookingParser.ts`: schema.org markup, then text) had no
  measured accuracy, dropped cancelled schema bookings silently, imported cancellation emails as bookings, read only
  English month names, and had no way in for Wallet passes or boarding-pass barcodes. The roadmap asked to compare
  KDE KItinerary (R-D09).
- **Options:** A) keep the TypeScript parser, add a made-up corpus with expected results and extend the parser where
  it misses; B) run KItinerary's extractor as a sidecar (`kitinerary-extractor`, LGPL-2.0-or-later, C++/Qt/KF6,
  packaged by Linux distributions and as a nightly Flatpak) and map its JSON-LD output; C) both, with KItinerary
  optional.
- **Decision (2026-12-08, under the owner's standing authorization):** A now; B stays open as an optional adapter.
  Corpus `tests/fixtures/bookings/corpus.ts` (16 cases: schema email for flight, hotel, train, ferry, car hire, event,
  cancelled; text flights in English, French and German; hotels in English and Spanish; PDF-style train; a
  cancellation email; a mixed flight + hotel email; an IATA BCBP barcode). Baseline 9/16 cases exact (10/16 bookings,
  4 wrong extras); after this package 16/16 (16/16, 0 extras). Added: French, German, Spanish, Dutch and Italian
  month names and "14." / "15 de mayo de" dates; check-in/out labels in those languages; trains written as
  "station time" lines; IATA BCBP (Resolution 792) boarding-pass text, passenger name not kept; Apple Wallet `.pkpass`
  (pass.json: boarding passes by barcode then fields, event tickets; voided = cancelled); cancellations counted
  (`ParseResult.cancelled`) and never imported, with the sheet saying so. KItinerary was not run here (its hosts are
  not reachable from the build container and it needs a Qt runtime); adopting it needs a measured run on this corpus
  and a sidecar image, which is a deployment change for the owner. Attachment retention waits for the shared
  attachment contract (R-D06). Image barcodes (photos of QR/Aztec codes) are not decoded.

### D-23 Map-first planning inside the trip page
- **Context:** WG-08 (T01). Planning a day from the map meant switching between the Itinerary, the Canvas, the
  Route planner and the Map page, none of which let you put a place on a day from a map. The roadmap forbids a
  second itinerary model.
- **Options:** A) a new **Map** tab on the trip page: the day's own records (stays, legs, activities) beside an
  interactive MapLibre map, with two-way selection, and every change written as an ordinary trip activity through the
  page's existing save and undo; B) make the Map page (all trips) editable; C) extend the Route planner.
- **Decision (2026-12-08, under the owner's standing authorization):** A. `utils/tripPlanMap.ts` derives days and
  items from `buildDays` (no new data); `components/new/trip/TripPlanMap.tsx` draws numbered pins in the day's order,
  a dashed line through the day, legs as lines, and lists the same items. Changes: move an activity to another day
  (a select per row, the keyboard way to drag), pin a place on the map (or at its middle) as an idea, put a saved place
  within 50 km of the trip on the day (linked by `placeId`), or discover around the selected item (D-21/D-22 sheet,
  starting on this trip and day). Booked or paid items never move here (WG-10 owns changes to bookings); edits use the
  trip page's patch and undo, so Itinerary, Canvas, Route and Bookings show them at once. Not taken: B (cross-trip
  editing, unclear target trip), C (the Route planner edits legs, not days).

### D-22 Discovery in a map view and along a route, with routed detours
- **Context:** WG-07 (P06). Members want places near a hotel, inside the map they are looking at and along a road
  route, with the real cost of the detour rather than a straight line, and the find should land on a trip day.
  Map 2.0's discovery sheet already filtered pack places by view, radius and corridor in the browser, with planar
  distance in degrees (wrong near 180° and far north) and no detours.
- **Options:** A) extend D-21's server route to areas (point, box, route line with a buffer), shortlist by spherical
  distance and route only the first few results through the existing route store (cached, queued, upstream fair use);
  B) route every candidate (cost grows with results, hits public routers hard); C) a client-only corridor over packs.
- **Decision (2026-12-08, under the owner's standing authorization):** A. `POST /api/discover/area` (scope
  `places:read`) takes `{ kind: 'point' | 'box' | 'route' }`; lines in GeoJSON order, at most 3,000 km and 2,000 points
  (thinned), buffer 100 m to 25 km (2 km default), boxes at most 300 km across and may cross 180°. Library and pack rows
  are narrowed by lat/lon boxes along the line, then decided by `geoCore` great-circle distance. Live sources: a map view
  up to 10 km across asks around its centre; a route up to 300 km asks Overpass with a linestring `around` (buffer ≤ 2 km,
  ≤ 100 points), and Wikipedia is not asked along routes; skipped sources say why. With a profile (`car` for road legs,
  `foot` for "Walking times" near a point), the first 8 results get a routed answer from `routeStore.resolveMany`:
  detour = route(a → place → b) − route(a → b), where a and b are points on the route max(5 km, 3 × offset) before and
  after the place; misses come back `pending` and the app asks again every 3 s (at most 10 times). No route, an
  upstream failure or "not in the first 8" stay distinct from a real number; nothing is estimated. Rail, sea and
  flight legs get straight-line distance only. Adding a result to a trip saves the place first and adds a candidate
  activity with its `placeId` on the chosen day (once per trip). Not taken: B (cost and fair use), C (no live sources,
  no detours).

### D-21 Discover nearby: several sources, merged, never invented
- **Context:** WG-06 (P05). Members want places worth seeing around a point from more than the installed packs,
  without a paid API, without AI, and without the app inventing popularity, ratings or hours. Studio already has two
  registries of outside sources (D-14 keyed, D-15 open) used on a single pack place.
- **Options:** A) one server route that asks the places library and packs always, and OpenStreetMap (Overpass) and
  Wikipedia (geosearch) on request, merges by ids and the place matcher, and stores nothing from them until a member
  saves a result; B) import regional OSM/Overture extracts into the database; C) Geoapify/OpenTripMap (keys, terms).
- **Decision (2026-12-08, under the owner's standing authorization):** A. `backend_files/discovery/discoveryCore.mjs`
  holds the source registry (licence, credit, what a saved place keeps, cache hours, daily quota), the requests and
  readers, and the merge: two results are one place when they share a Wikidata/OSM/pack id or the WG-03 matcher calls
  them the same; each result lists every source, its facts as that source's, and `why` in words. A tier (iconic,
  highlight, hidden gem, listed) comes only from a pack's editors; nothing else is rated. Live answers live in memory
  for 24 h; quotas 500/day (Overpass) and 2,000/day (Wikipedia); a failing source is reported and the rest shown.
  Saving makes a library place with name, position, category, ids (OSM, Wikidata, pack) and `capture.kind =
  'discovery'`, after asking the matcher; the OSM credit is shown wherever OSM results are. Packs are unchanged and
  keep working with no network. Options not taken: B (benchmark first, D-16 triggers; a later step), C (keys and
  terms not agreed). Live radius ≤ 5 km (Wikipedia ≤ 10 km by its API), library/packs ≤ 50 km.

### D-20 API platform: personal scoped tokens and optional modules
- **Context:** WG-01 (A01, A09). Scripts and later integrations (Dawarich, WG-20) need to call WanderGrid without a
  browser session, and the owner wants optional parts of the app to be switchable without losing data. The only
  existing credentials were the calendar feed token and public share links.
- **Options (credentials):** A) personal tokens bound to a member, hashed, scoped to an allowlist of routes;
  B) workspace-wide service keys; C) OAuth clients. **(modules):** A) a small registry in code plus a workspace
  setting, enforced on the server for changes only; B) per-member feature flags; C) a plugin system.
- **Decision (2026-12-08, under the owner's standing authorization to build the remaining packages):** credentials A,
  modules A. Tokens `wgt_` + 32 random bytes, SHA-256 at rest (`api_tokens`), shown once, 7–365 days, revocable,
  last use recorded at most once a minute, never in backups. A token passes the normal session checks as its member
  (current role, record policies) and then `SCOPE_RULES`: an explicit list of routes per scope; everything else 403,
  admin or not. `/api/v1` is the documented prefix (rewritten to `/api`); OpenAPI 3.1 is generated from the same list.
  Modules: Moves, Trip Studio, Map in `MODULES`; `settings.modules.disabled` (admin); changes to an off module's
  routes are refused for everyone, reads stay, nothing is deleted; members may hide modules from their own menu in
  their browser. Options not taken: workspace keys (not bound to anyone's permissions), OAuth (no third-party clients
  yet), feature flags or plugins (out of scope; CLAUDE.md keeps "no feature flags"). See [API.md](API.md).

### D-19 Place capture: read only what is shared, expand short links on the server
- **Context:** roadmap WG-05. Members want to add places from a shared map link, coordinates, Plus Codes, a list of
  names or a file (CSV, KML/KMZ). Short links (maps.app.goo.gl, maps.apple) hold nothing until they are followed,
  and the page CSP stops the browser from fetching other sites.
- **Options:** A) a server route that only follows a short link's redirects (allowlisted hosts per hop, public
  addresses only, hop and time limits) and returns the final URL, which the app reads like a pasted link; B) accept
  only links that already hold a position or name; C) fetch and read map pages (scraping).
- **Recommendation:** A. Short links are what phones share; the route reads no page content, so it is not scraping
  (C is out: terms, fragility), and the allowlist, the address check inside the connection's own DNS lookup and the
  limits keep it from being used to reach anything else. B fails the most common case.
- **Decision (2026-12-08):** A, approved by the owner with the WG-05 plan ("Approve all four recommendations": also
  a `capture` provenance field on places, names pre-chosen only when one search result clearly fits, slices built
  continuously). Implementation: `backend_files/places/captureCore.mjs` (pure parsers shared by server and app; Plus
  Codes written from the published spec and checked against its test data), `places/linkResolver.js`
  (`POST /api/places/resolve-link`, members only, 20 a minute each; HTTPS, default port, no credentials, at most 5
  redirects, 5 s, no cookies or body), `capture: { kind, at, file? }` validated in `placeProblem`. Only a Google
  `place_id` from the URL itself is kept as a provider id (D-14). Files are read in the browser within size limits;
  a KML with a DOCTYPE or entities is refused. Imports save row by row (failed rows stay listed for a retry) and
  match against saved places first, so repeating an import adds nothing.

### D-18 Visits and collections: store what happened, work out the rest
- **Context:** roadmap WG-04. Trips say what was planned; nothing said what a member actually did at a place, and
  lists of places existed only as Studio draft trays and the country/city wishlist.
- **Options:** A) owner-only visit records only for what happened (visited, skipped, canceled), with "planned" and
  "Did you go?" worked out from trip items linked to a place; B) also store unconfirmed visits created when a trip
  date passes; C) mark trip items done in the trip itself.
- **Recommendation:** A. A date passing is not evidence, so nothing is written without the member's answer (R-D05);
  B fills the store with guesses that need cleaning, C puts personal facts into a shared trip.
- **Decision (2026-12-07):** A, approved by the owner with the WG-04 plan ("approve for visits and collections").
  Implementation (slice 4a): `visits` owner-only collection (`backend_files/places/visitCore.mjs`: outcome, date with
  day/month/year precision, optional time and IANA timezone, optional trip item link, per-visit rating, source); at
  most one visit per member per trip item (409 names the existing one). `collections` owner-only
  (`collectionCore.mjs`): manual ordered lists, or smart collections holding a versioned rule (`v: 1`, fields
  category, tag, country, state, month, rating, near) worked out when read over the member's own places, so they
  never hold a place twice and follow merges. Collections are personal for now (sharing is a later package).

### D-17 Places: one shared identity, personal saved places
- **Context:** roadmap WG-03. Trip items, Studio places, Atlas entries and map pins each kept their own name and
  coordinates, so one real place appeared many times with nothing joining them.
- **Options:** A) a household-wide place identity with provider ids, and each member's notes, tags and rating in a
  separate owner-only record; B) personal places only (no sharing); C) the Studio catalog as the place store.
- **Recommendation:** A. Places are facts about the world that the household shares; what someone thinks of a place
  is theirs (like activities, D-09). C mixes curated pack data with household data and is replaced on reinstall.
- **Decision (2026-12-07):** A, approved by the owner with the WG-03 plan ("approve WG-03. yes to all").
  Implementation (slice 3a): `places` table with real `lat`/`lon` columns and a B-tree (D-16), `place_refs` with one
  live place per provider id (only ids are stored, per D-14), `saved_places` owner-only collection (admins not
  exempt), optional `placeId` on trip accommodations, activities and locations (their own snapshot stays). Matching
  rules in `backend_files/places/placeCore.mjs`: an exact provider id is `same`; otherwise within 300 m, name and
  alias similarity, category and locality decide `same` / `maybe` / `different`. Nothing merges on its own; a merge
  is explicit, keeps the merged place (`mergedInto`) so links resolve, and is undone with unmerge.

### D-16 Spatial queries: plain PostgreSQL or PostGIS
- **Context:** roadmap WG-02. Places, discovery, route corridors and the regional Atlas will need location queries
  on the server; there are none today. Measured in [SPATIAL_EVALUATION.md](SPATIAL_EVALUATION.md) with
  `tools/spatial-bench` (10k–1M synthetic places, every answer checked against a brute-force reference).
- **Options:** A) plain PostgreSQL: `lat`/`lon` columns, a B-tree `(lat, lon)` index and one shared spherical module;
  B) H3 cell columns; C) `cube` + `earthdistance`; D) PostGIS now; E) PostGIS only for boundaries.
- **Recommendation:** A now, with PostGIS deferred until a trigger: a corridor search over 300 ms at p95 on the NAS,
  a places table past 100k rows, or boundaries needing more than ~100 MB of server memory. A was the fastest for
  every point query (PostGIS adds ~2 ms of planning per query) and needs no image change; PostGIS was 10–25 times
  faster for route corridors, which stay fast enough with A at household scale (8–18 ms at 10k places). H3 and
  earthdistance were never the best choice. D would change the database image of every install and stop the API
  tests from running on pg-mem.
- **Decision (2026-12-07):** A, chosen by the owner. Places use plain columns and a B-tree; PostGIS gets its own
  migration sub-plan only when a trigger above is met. The owner waived a NAS repeat of the benchmark.


### D-02 What is a member allowed to see?
- **Context:** the server treats flights and atlas entries as a shared household log (everyone reads all), trips
  as participant-only, and users/entitlements/events/configs as readable by all. Pages then mix "mine" and
  "everyone's": the Dashboard headline stats and Flights page include an Admin's view of other members' private
  trips, while leave and some widgets filter to "mine".
- **Options:** A) household model, made explicit: every page shows "mine" by default with an "everyone" switch;
  B) private by default: rows readable by owner, trip co-participants and Admins only; C) per-record visibility.
- **Recommendation:** A for the family use case, after D-01 closes the door to strangers. Put the scoping rule in
  one helper used by every page.
- **Status:** Decided 2026-11-12: Option A. Implemented in `utils/scope.ts` (one rule, unit-tested), `hooks/useScope.ts` and the `ScopeSwitch` on Dashboard, Flights and Atlas (UI decision 330). The server rules are unchanged: they already match. Not yet scoped: Calendar, Trips and Member pages, which already filter by participant.

### D-03 Client IP behind a reverse proxy or tunnel
- **Context:** `trust proxy` is not set, so behind Cloudflare Tunnel every request has the tunnel's IP. The auth
  limiter (20 requests / 15 min) also counts `/api/auth/me` and `/api/auth/setup-status`. In testing, 19 page loads
  locked every member out of sign-in for 15 minutes.
- **Options:** A) `TRUST_PROXY` env (hop count or subnet list) and limit only credential endpoints;
  B) also key login attempts by account; C) both.
- **Recommendation:** C. Default `TRUST_PROXY` off, documented for Cloudflare Tunnel / Traefik / Caddy.
- **Status:** Decided 2026-11-12: Option C. Implemented in PR #76 (`TRUST_PROXY`, credential-only limiter, per-account backoff, tests in `login-backoff.test.js`) and documented in the README (Self-host with Docker) and `.env.example`.

### D-01 Who may create an account on an internet-reachable instance?
- **Context:** public sign-up is on by default (`allowSelfRegistration !== false`) and `POST /api/auth/demo` gives
  any anonymous caller a Partner session while sign-up is open. Instances run behind Cloudflare Tunnels and other
  people self-host the published image. A stranger's Partner account can read every flight (including
  confirmation codes and seats), every atlas entry and every member's email and leave balances (D-02).
- **Options:** A) sign-up closed by default after the first Admin, members added from Settings with a reset code;
  B) keep it open, but give self-registered accounts an empty, isolated view; C) an env var
  (`ALLOW_SIGNUP`, default off) so the host decides at deploy time.
- **Recommendation:** A, plus C as an override, and allow demo sign-in only on an empty workspace. Existing
  installs keep whatever their setting says; installs that never set it get "closed" on upgrade, with a release note.
- **Status:** Decided 2026-11-12: Option A plus C. Implemented in PR #76 (`ALLOW_SIGNUP`, the Settings switch, demo only on an empty workspace).

### D-05 Retire the documents that describe the removed interface
- **Context:** `CLAUDE.md` tells agents that `AGENTS.md` and `Design.md` are binding, but `Design.md` and
  `AGENTS.md` §7–11 mandate `GlassPanel`, `PlannerView` and liquid glass, which no longer exist, while `CLAUDE.md`
  says never to reintroduce them.
- **Options:** A) move both to `docs/archive/` and keep `AGENTS.md` §1–6 as `docs/BACKEND_RULES.md`;
  B) rewrite them in place; C) add a banner only.
- **Recommendation:** A, and update `CLAUDE.md` to point at `docs/AI_RULES.md`.
- **Status:** Decided 2026-11-12: Option A in spirit. `Design.md` and `AGENTS.md` carry a "Superseded" banner and `CLAUDE.md` points to `docs/AI_RULES.md`; a later tidy-up can move them to `docs/archive/`.

### D-06 Schema and data migrations
- **Context:** `initDb()` only creates missing tables and indexes. JSON shape changes (e.g. splitting
  `trip.status`) have no migration step, so every reader must tolerate every historical shape.
- **Options:** A) `schema_migrations` table plus numbered migration modules run at boot in a transaction;
  B) keep tolerant readers only.
- **Recommendation:** A, starting with the next shape change.
- **Status:** Decided 2026-11-12: Option A. `backend_files/migrations/` (runner in `index.js`, numbered files, one transaction each, recorded in `schema_migrations`, tests in `test/migrations.test.js`). The first migration is 0001, which stamps trips with `kind` (D-04). Rule: a stored-shape change is a migration, and a shipped migration is never edited.

### D-04 The Trip entity is overloaded
- **Context:** a Trip is also a leave request, a flight bundle and a "Time off" entry; legs live in
  `trip.transports[]` or in the `flights` table (which holds every mode).
- **Options:** A) add a `kind` discriminator (`trip | timeoff | bundle`) and keep one table; B) split leave into
  its own collection; C) leave as is and document.
- **Recommendation:** A now (cheap, makes readers explicit), revisit B only if leave grows.
- **Status:** Decided 2026-11-12: Option A. `Trip.kind` (`trip | timeoff | bundle`), read through `tripKind()` / `isRealTrip()` (`utils/tripKind.ts`, server copy `backend_files/tripKind.js`) which still understands records saved before it existed. New records write `kind` next to the legacy `isBundleOnly` / `hideInPlanner` flags so older readers and the calendar feed keep working. Migration 0001 stamps stored trips. Retiring the legacy flags is a later step.

### D-07 Splitting `server.js`
- **Context:** ~3.7k lines mixing auth, validation, ownership, CRUD, settings, jobs, restore, proxies and schema.
- **Options:** A) move code into modules by area with no behaviour change, one PR per area, protected by the
  existing API tests; B) leave it.
- **Recommendation:** A, auth and records first (they hold the security rules).
- **Status:** Decided 2026-11-12: Option A, done in PRs #79, #80, #81 and the schema PR. `server.js` went from 3.8k to about 1k lines: `records.js`, `recordRoutes.js`, `auth.js`, `settings.js`, `jobs.js`, `proxy.js` and `dbSchema.js` are pure moves with explicit dependencies and the original route order, checked by the API tests and a no-undef lint.

### D-08 Importing and exporting whole itineraries
- **Context:** a full travel plan (days, stops, proposed legs, hotel shortlists, hidden gems, a budget estimate)
  arrives as one JSON file. The trip model held bookings, not plans: no day headings, no shortlist, no notion of
  "not booked".
- **Options:** A) a separate itinerary collection; B) optional `plan` metadata on the trip and its items, written
  through the existing `/api/batch` transaction; C) import into notes only.
- **Decision (2026-11-23):** B. One trip record per import (atomic, versioned, permission-checked like any trip
  write), no migration: every new field is optional and old readers ignore it. Candidates stay in `trip.plan.stays`
  until booked; proposed legs stay out of the flight log. Re-imports match records by the file's ids and only change
  fields nobody edited (a per-record fingerprint); everything else is a conflict the user settles. Validation uses
  `zod` (already installed through loaders.gl), loaded only with the import sheet. Contract: `docs/TRIP_INTERCHANGE.md`.

### D-09 Hike, Bike, Run: personal sport activities
- **Context:** Hike, Bike, Run brings recorded activities (from a Strava bulk export, FIT/GPX/TCX files and later the
  Strava API) into WanderGrid, with stats and an exploration map. A route traces where someone lives, works and
  moves, which is more sensitive than anything stored so far. The flight log and atlas are shared household logs.
- **Options:** A) follow the flights rule (everyone reads, owner writes); B) owner-only, with a per-activity `shared`
  switch; C) store activities inside the user record.
- **Decision (2026-12-04):** B. A new `activities` collection (`/api/activities`, `/bulk` capped at 500 per request,
  `?fields=summary` for list views without tracks and cells, `after`/`before`/`sort` on `startTime`). Admins are not
  exempt from the read rule; backups and restores still carry the table. Tracks are encoded polylines (max 600k
  characters), exploration cells are H3 ids (max 40k per activity), records may be up to 2 MB. Parsing files and
  computing cells happen in the browser (later PRs), so the server only validates and stores. Rules: `docs/DOMAIN_RULES.md` 15a.
- **Import (2026-12-04):** Settings → Data → Import activities reads a Strava bulk export (.zip) or single FIT, GPX
  and TCX files (optionally .gz) in the browser (`utils/activityFiles.ts`, `utils/stravaExport.ts`,
  `services/activityImport.ts`, fflate for unzip). Ids are `strava-<id>` for the export and `file-<start ms>-<sport>`
  for files, and an import skips ids already stored, so importing again adds only what is new and never overwrites
  edits. The device's own totals (FIT session, TCX laps, Strava's CSV) win over what the track gives; tracks are
  simplified only as much as needed to stay under 120k encoded characters.
- **Exploration and stats (2026-12-05):** an activity visits every H3 resolution-10 cell its route crosses
  (`utils/activityCells.ts`, about 76 m edge, the size of the Traquets hexes; sampled every 25 m, GPS gaps over 5 km
  are not filled). Cells are computed in the browser on import, and `fillMissingCells` adds them to the caller's own
  activities imported earlier. `summarizeExploration` gives unique cells, area, new cells per year, fully surrounded
  ("interior") cells and the largest cluster of them. `utils/activityStats.ts` has totals, monthly totals, streaks,
  the Eddington number and records. `h3-js` (already installed through deck.gl) is now a direct dependency.
- **Page (2026-12-05):** `/activities` (`views/new/ActivitiesNew.tsx`, alias `/hike-bike-run`), a tab titled
  "Hike, Bike, Run" ("Activities" in the desktop bar below 1280px, where the full name does not fit; the WanderGrid
  wordmark is hidden from 768 to 1279px for the same reason). It reads `GET /api/activities?fields=cells` (no tracks)
  and fills missing cells once in the background. For a Strava export, Strava's own totals win over track maths.
- **Map (2026-12-05):** the page's Map card (`components/new/activities/ActivityMap.tsx`, lazy-loaded) draws the
  routes of the activities shown (same sport and year filters) over the member's basemap or Streets, Light, Dark or
  Satellite, coloured by sport group, with the explored hexes as an optional shade (on by default; the choices are
  kept per browser). Routes come from `GET /api/activities?fields=map`: summaries plus `mapTrack`, each track
  simplified on the server to at most 3,000 encoded characters (`backend_files/mapTrack.js`, cached by id and
  version), so hundreds of routes load in about a megabyte. The hexes are merged into one MultiPolygon
  (`h3-js` `cellsToMultiPolygon`) and drawn by MapLibre under the labels; deck.gl draws the routes. A hex is a pixel
  or two when a whole region is in view, so the shade matters once zoomed in. The 3D (Traquets) basemap comes later.
- **3D city map (2026-12-05):** a "3D city" basemap on the Map card, offered when the workspace has a Mapbox token.
  It is Mapbox Standard in Mapbox GL JS v3 (`mapbox-gl` pinned to 3.36.1, in its own same-origin frame `city-map.html`, since MapLibre and Mapbox GL in one window break Mapbox's worker messages), because Standard's
  3D buildings, facades and landmark models render only there, not in MapLibre; so it is a separate map
  (`components/new/activities/ActivityCityMap.tsx`) with the routes and explored hexes as its own layers, and the
  light is Day, Dawn, Dusk or Night (Standard's `lightPreset`). The token is public (`pk.`; `sk.` is refused when
  saved and never handed out), set by an admin in Settings > Integrations or by the host as
  `INTEGRATIONS_MAPBOX_TOKEN`, and read by members from `GET /api/map/config`. Mapbox bills per map load, so the map
  is created once while the option is on. Mapbox tiles and models are not stored, proxied or cached by the service
  worker. Next steps from the Traquets handoff: open-data area bundles served by the server, then the stylised
  (watercolour) buildings, trees and street detail as a custom layer inside this map.

### D-10 Hike, Bike, Run: syncing activities from the Strava API
- **Context:** members imported their history from the Strava export (D-09) and want new activities to arrive by
  themselves, plus the few recorded since their export. WanderGrid is self-hosted, often on a home server, and each
  workspace brings its own Strava API app, whose default limits (100 read requests per 15 minutes and 1,000 a day,
  for every athlete together) are small.
- **Options:** A) sync in the browser while the page is open; B) the server polls Strava; C) Strava's webhook, which
  needs an https address reachable from the internet; D) B and C together.
- **Decision (2026-12-06):** D (`backend_files/strava.js`, pure parts in `backend_files/stravaActivity.js`). An admin
  saves the workspace's Strava app in Settings → Integrations (`stravaClientId` readable, `stravaClientSecret` held
  like the other server keys and left out of backups; or `INTEGRATIONS_STRAVA_CLIENT_ID` / `_SECRET`). Each member
  connects their own account (OAuth, scope `read,activity:read_all`, a one-time `state` that names the member,
  callback `/api/strava/callback`) and picks a day to sync from. The first sync lists everything since that day and
  adds what is not stored yet; ids are `strava-<id>` like the export, so exported activities are skipped and never
  overwritten. After that a sync lists from a week before the newest activity it saw (late uploads), and fetches the
  full route only for new activities with GPS. Tokens live in the `settings` table under `strava_link:<userId>`,
  never reach a browser and are not in backups; one Strava account feeds one member. Polling runs every
  `STRAVA_POLL_MINUTES` (default 15). An admin can turn on real-time updates: a Strava push subscription to
  `/api/strava/webhook` (needs https; `PUBLIC_URL` or the address the admin opened). Then polling drops to every six
  hours as a safety net, a new activity costs one request, a renamed one none, and a delete is applied only to
  activities the API added and only once Strava confirms it is gone (events are unsigned; they must also name our
  subscription id). The sync reads Strava's rate-limit headers and pauses until the window resets when they are
  nearly used, keeping what it saved; a backfill takes at most 60 detailed activities per run. Disconnecting
  deauthorizes at Strava and deletes the tokens; synced activities stay. Exploration cells are filled in by the page,
  as for older imports.
- **Terms:** Strava's API agreement limits how long API data may be cached (seven days in its 2026 policy). The data
  here is the member's own, stored on their own server and shown only to them, but the agreement is written for
  developers serving other athletes; whoever runs the instance accepts Strava's terms with their own app.

### D-11 Hike, Bike, Run: streams for an activity's charts and splits
- **Context:** an activity's detail view needs what happened along the way (elevation, pace, heart rate, splits),
  but only totals and a route were stored. Imported FIT, GPX and TCX files hold that data point by point; the Strava
  API holds it too, but as extra requests per activity (and API access now needs a Strava subscription).
- **Options:** A) store the full recording (a few hundred kB to MBs each); B) store it resampled; C) work it out from
  the files again each time (they are not kept).
- **Decision (2026-12-06):** B. `streams` on the activity (`utils/activityStreams.ts`): at most 1,000 samples evenly
  spaced by distance, each with distance, elapsed and moving time, and the averages of elevation, heart rate,
  cadence and power over its stretch, plus the samples' positions as an encoded polyline (about 30 to 50 kB).
  Splits, pace, heart rate zones and best efforts are worked out from it in the browser. Lists never carry streams
  (`?fields=` summaries say `hasStreams`); `GET /api/activities/:id` returns one whole activity, and answers 404 for
  one the caller may not read. Re-importing an export or file adds streams to activities imported before this and
  changes nothing else on them. Strava API activities have none for now: fetching streams would cost one request
  each, and is left for when the sync is in use.

### D-12 Hike, Bike, Run: importing an Apple Health export, and one activity per workout across sources
- **Context:** members want the workouts their iPhone and Apple Watch recorded (walks, gym, yoga, as well as runs and
  rides), with the watch's heart rate. Apple has no API for a server; the Health app's "Export All Health Data" gives
  a zip with `export.xml` (every sample ever recorded, often several gigabytes) and one GPX file per workout route.
  The same workout often also reaches WanderGrid from Strava (the watch syncs it there, or the Strava app writes it
  to Health), and must not count twice.
- **Options (reading):** A) unzip and parse in the browser like the Strava export; B) upload the archive to the
  server and parse it there. **(duplicates):** A) match by id only; B) match by time overlap and sport.
- **Decision (2026-12-06):** reading A, but never holding the archive: `services/zipReader.ts` reads the zip's table of
  contents from its end (`utils/zipEntries.ts`, Zip64 included) and then single entries, `export.xml` inflated a piece
  at a time into a streaming reader (`utils/healthExport.ts` `HealthXmlReader`) that keeps only workouts and
  heart-rate samples (about 260 MB of XML a second; memory stays flat). Every workout type comes in, mapped to Strava's
  sport names (`appleSport`; unknown ones keep their own name and fall under Other). Heart rate comes from the
  workout's statistics, or from the samples taken during it, preferring the workout's own device; route points get
  the nearest sample, so the charts have a heart-rate line. Ids are `apple-<start seconds>-<sport>` (`source: 'apple'`).
  Duplicates B (`utils/activityMatch.ts`): two activities of one member are the same when at least half of the shorter
  overlaps the other, their sports agree (same group, or one is a generic Workout) and their distances are within
  50%. A workout that matches an activity already stored, or one already taken from the same export, is not added
  and is counted as "already here from another source".
- **Merging (2026-12-06):** the activity stored first stays the one shown (its id, name and the member's edits), and
  the other source's workout is merged into it (`utils/activityMerge.ts`): a short copy of its figures goes in
  `alsoFrom` (id, source, sport, start, totals, whether it had a route or streams, the device; at most 8), and the
  stored activity takes only what it lacks: a missing total, the route (with its cells), the streams, or, when its
  streams have no heart rate, the other recording's heart-rate line laid on its samples by clock time. `filledFrom`
  names the source of each thing taken. An activity is also found under the ids in `alsoFrom`, so re-importing either
  source changes nothing. Every importer does this (Strava export, files, Apple Health), and so does the Strava API
  sync on the server (`backend_files/activityMatch.js`, the same rules; a unit test checks both copies agree), which
  matches a new activity from its list summary first and asks Strava for nothing more about one it already merged.
  Options not taken: keeping both records and hiding one (lists, stats and the map would all need to skip it), or
  replacing the stored one with the "better" source (it would undo edits and change ids).
- **Removing one source (2026-12-06):** deleting a source (the activity card's "Remove <source>", or Delete
  activities for one source) must not take a workout another source also recorded. `withoutSource` (both copies)
  drops that source: from `alsoFrom` with whatever it filled in, or, when it is the source shown, the next source's
  copy becomes the activity (its id, name, sport, start and totals; the owner, sharing and time zone stay) and keeps
  only what the other remaining sources filled in. The removed source's route, streams and heart-rate line go with it,
  since a copy keeps totals only. An activity is deleted only when no source is left. `POST /api/activities/delete`
  takes an optional `source` for this and answers how many were deleted and kept; "Delete completely" still removes
  everything.

### D-13 Trip Studio: destination packs, a shared catalog core and personal drafts
- **Context:** the owner asked for an integrated travel advisor and itinerary builder ("Trip Studio") that works without
  an AI account, a paid API or a live upstream, never invents prices, hours, crowds or availability, and reuses the
  existing trip format instead of adding a second trip system. The design contract is [TRIP_STUDIO.md](TRIP_STUDIO.md).
- **Options (data):** A) query public services live while planning; B) versioned destination packs installed on the
  server; C) a hand-typed list in the app. **(storage):** A) generic `(id, data)` collections; B) catalog tables with
  indexed columns.
- **Decision (2026-12-06):** data B, storage B. A pack is one JSON document (`wandergrid-destination-pack`, schema 1.x)
  built offline by `tools/trip-studio/build_pack.mjs` from a committed snapshot (Wikidata, Commons, JMA, Open-Meteo,
  official sites, an editorial overlay), validated in full by `backend_files/tripStudio/packCore.mjs` and installed
  into `catalog_packs` + `catalog_entities` in one transaction (a failed install keeps the last good version). The
  Japan pack ships in the image, so installing needs no network. The core is one dependency-free ES module used by
  the server, the app and local mode (like `icsFeed.mjs`); it has no clock or randomness. Unknown is a value (null,
  never false); every record lists its sources per field group; images are Commons files shown with their credit,
  linked rather than copied. Drafts (`studio_drafts`) are owner-only like activities (D-09), versioned and backed up;
  they hold ids and name copies, so removing a pack never breaks a draft or a trip. Members read the catalog; only
  admins install, upload (≤ 8 MB) or remove packs. Options not taken: live queries (rate limits and terms make them
  unreliable for a self-hosted app, and they leak what members plan), and C (no provenance).

### D-14 Trip Studio: live place details from outside sources
- **Context:** phase 4 of Trip Studio. The owner asked for Tripadvisor (key to follow) and other sources, not Viator
  for now. The paid sources' terms allow storing their ids, not their content, and Tripadvisor's forbid mixing its
  ratings with others or ranking by them.
- **Decision (2026-12-07):** a registry of sources in `backend_files/tripStudio/providersCore.mjs` (Tripadvisor,
  Google Maps, Wikipedia), fetched by the server only when a member asks on a place, each shown on its own with its
  credit and link back. Only each source's id for a pack place is stored (`catalog_links`); Wikipedia's openly
  licensed summary is kept in memory for a week. Keys are server-held settings (or `INTEGRATIONS_*`). Live details
  never feed the planner, which still plans from packs only (D-13). Options not taken: prefetching or caching
  content (against the terms and billed per call), combining ratings into one score, Foursquare (paid after 500
  calls). See [TRIP_STUDIO.md](TRIP_STUDIO.md) section 11.

### D-15 Trip Studio: open sources, Read more and Editor's picks
- **Context:** the owner asked for sources that need no key (Wikivoyage, Open-Meteo forecast, FCDO and US State
  advice, Nager.Date holidays, OSM live, Commons photos, Transitous), links to popular travel sites and blogs
  (General and Blogs only), and hand-picked articles in the packs.
- **Decision (2026-12-07):** a second registry, `backend_files/tripStudio/openSourcesCore.mjs`, read by the server
  when a page shows it and kept in memory only (3 hours to 7 days by source), each shown with its credit and link.
  Holidays and public transport are shown beside the plan and never change it (D-13 stays). Travel sites are linked
  as site searches, not fetched or quoted. Editor's picks are optional `picks` links in the pack, checked by hand
  when added. Options not taken: scraping or quoting travel sites and blogs, storing any of these answers in the
  database, letting holidays or timetables move plan days. See [TRIP_STUDIO.md](TRIP_STUDIO.md) section 12.

_See `UI_UX_DESIGN_REFERENCE.md` §7 and `audit/plan.md` §2 for earlier decisions._
