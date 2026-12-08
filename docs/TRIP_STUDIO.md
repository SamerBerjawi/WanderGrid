# Trip Studio: design and execution plan

> Status: phase 1 (foundation and first slice) on branch `feat/trip-studio`. Decision D-13 in [DECISIONS.md](DECISIONS.md).
> This document is the design contract for the later phases too; each phase updates its "Status" section.

Trip Studio is a planner inside WanderGrid: a traveller describes a trip, explores destinations and things to do from an
installed **destination pack**, collects them in a **draft**, and (phase 2+) gets a deterministic, explained itinerary that
is committed into an ordinary trip. Its recommendation engine (working name **WanderEngine**) needs no AI account, paid
API or live upstream once a pack is installed. Commercial providers and AI are optional later enrichments (phases 4 and 5)
and never prerequisites.

## 1. What exists and what Trip Studio reuses

| Area | Today | Trip Studio uses it as |
| --- | --- | --- |
| Trips | `trips` collection, `(id, data JSONB)`; `Trip` in `types.ts`; `locations[]` (Route planner stops), `activities[]`, `transports[]`, `accommodations[]`, `expenses[]`; status via `utils/tripsModel.ts` | The only trip format. A Studio draft is never a trip; commit (phase 3) writes a normal trip |
| Plans, not bookings | `trip.plan` and per-item `plan` metadata (D-08, DOMAIN_RULES 10a): `plan.days[]`, `plan.stays[]` with hotel candidates, `plan.budget`, `bookingStatus`, `timeStatus`, `priority`, `hiddenGem`, `estimatedCost` | Exactly the target of a Studio commit: proposed legs stay out of the flight log, candidate stays are not accommodations, budgets never create expenses |
| Itinerary interchange | `utils/tripInterchange.ts` + `tripInterchangeSchema.ts` (zod), import wizard with preview, conflicts, `/api/batch` transaction and undo; re-import matched by `trip.external_id` and per-record fingerprints | Phase 3 commit path: Studio builds an interchange document (`external_id` = draft id) and reuses the merge, diff, conflict and undo code, so "re-open in Studio" updates the same trip without duplicates. Also the manual "export a brief/plan for an AI chat" format (phase 5) |
| Writes | `dataService` → `/api/<collection>`, versioned (`version`, 409 on conflict), `/api/batch` for atomic multi-record writes, `OWNERSHIP` policies in `records.js` | Drafts are a new owner-only collection (`studio_drafts`), same versioning and batch rules |
| Shared pure modules | `backend_files/icsFeed.mjs` is ESM imported by the server (`import()`) and by the app (Vite) | The catalog core and the engine are written the same way: `backend_files/tripStudio/*.mjs` + `.d.mts` types, one implementation for server, browser and local mode |
| Jobs | `jobs.js` `runBackgroundJob` (in-process, polled at `/api/jobs/status/:id`, admin) | Pack installs run as jobs; the durable state lives in `catalog_packs`, so a restart marks an interrupted install as failed and keeps the last good version |
| Schema | `initDb()` in `dbSchema.js` creates missing tables/indexes; shape changes are numbered migrations (D-06); `npm run schema` regenerates `schema.sql` | New tables are additive `CREATE TABLE IF NOT EXISTS`; no change to existing rows, so no migration is needed |
| Backup / restore | `jobs.js` backs up the record tables; secrets are stripped | `studio_drafts` joins the backed-up tables. Catalog tables are re-installable reference data and are left out (their manifest says how to reinstall) |
| Weather | `services/weatherService.ts` (Open-Meteo forecast through the browser) | Not used for planning months ahead: packs carry **reference-period normals** (1991–2020), clearly labelled as such |
| Calendar / leave | `utils/calendarModel.ts`, `hooks/useLeaveRules.ts`, holiday configs, leave entries | Phase 2: date-window suggestions read the member's own holidays and leave rules; nothing is created automatically |
| Routing | `services/multiModalRouting.ts`, `routeStore.js` (`/api/proxy/routes/resolve`, persisted legs) | Phase 2: transfer estimates come from these services or from pack-supplied, sourced estimates; straight-line distance is used only for coarse clustering and is labelled |
| Atlas | `visited` collection | Phase 2: "previous visits" and repeat-visitor preferences |
| UI | `views/new/*`, `components/new/ui.tsx` (`RpSheet`, `RpChip`, `RpEmpty`, …), `rp-*` tokens, Hugeicons adapter, `RpPageToolbar` | The Studio page uses the same primitives; no new UI framework |
| Routes | `utils/routes.ts` (`/planner` already aliases Trips) | New page `studio` at **`/studio`** and **`/studio/:draftId`** |
| Integrations settings | `components/new/settings/IntegrationsPane.tsx` | A "Travel intelligence" section lists packs (status, version, install, remove); providers come in phase 4 |
| City-area tooling | `tools/city-areas/` (Overture extracts for the 3D map) | Not coupled. A later Overture Places adapter may reuse its download helpers, not its renderer |

The removed Gemini trip AI (`/api/ai/generate`) stays removed. Nothing here calls an AI provider.

## 2. Decisions (D-13)

1. **One implementation for every runtime.** The catalog core (pack validation, search, filters, season windows) and later
   the engine live in `backend_files/tripStudio/*.mjs` as dependency-free ES modules, like `icsFeed.mjs`. The server loads
   them with `import()`, the app imports them through Vite, local mode uses them on the bundled pack. Determinism: no clock
   or randomness inside; "today" and the year are arguments; ties break on stable ids.
2. **Packs are versioned files, installed into Postgres.** A pack is one JSON document (`format:
   "wandergrid-destination-pack"`, `schema_version` 1.x). Installing validates it fully, then replaces that pack's rows in
   one transaction (atomic promotion); a failed install leaves the previous version in place. The Japan pack ships inside
   the image (`backend_files/tripStudio/packs/jp.json`, and Lebanon's `lb.json`), so installing needs no network. Other packs can be uploaded by an
   admin (size-capped). Remote pack download is a later, opt-in feature.
3. **Tables, not collections, for the catalog.** `catalog_packs` (one row per pack: status, version, checksum, manifest,
   error, last good version) and `catalog_entities` (destinations, places, seasons and climate rows with indexed
   `pack_id`, `kind`, `destination_id`, `country_code`, `lat`, `lon` and a normalised `search` text; the record itself in
   `data`). The catalog is shared, read by every signed-in member, written only by admins through install/remove.
   No PostGIS: packs are small and geographic filters are bounded.
4. **Drafts are a personal collection.** `studio_drafts` follows the activities rule (D-09): only the owner reads and
   writes; admins are not exempt. Versioned like every record, backed up. A draft stores pack ids and versions, never
   copies of catalog records beyond a name snapshot, and never member birthdates or health details.
5. **Unknown is a value.** Every optional fact is `null`/absent = unknown, never `false`. Suitability flags are
   `yes | no | unknown` with a basis. Editorial estimates (stay lengths, visit durations, priorities, hidden gems) carry
   `basis: "editorial"` and are shown as estimates. Estimates made by the in-app pack builder's rules (WG-29, D-34)
   carry `basis: "rule"` and the rule's id (`"rule": "duration:museum"`), and are shown as "Estimated by rule".
6. **Provenance per field group.** Each record lists its sources (`sources: [{ id, fields[], ref, revision, retrieved }]`)
   pointing at the pack's source registry (name, URL, licence, attribution text). The pack's manifest carries the
   licence summary that an export must keep (CC BY-SA for Wikivoyage-derived text, CC BY for Commons images that require
   it, CC BY 4.0 for Open-Meteo, CC0 for Wikidata, JMA's terms for phenology normals).
7. **Images are referenced, not copied.** Records hold the Commons file name, author and licence; the browser loads the
   thumbnail from `upload.wikimedia.org` (already allowed by `img-src https:`; no CSP change), always with a visible
   credit. A size-capped server-side image cache is a phase 3 option for instances that must not contact Wikimedia.

## 3. Destination pack format (schema 1.0)

```jsonc
{
  "format": "wandergrid-destination-pack",
  "schema_version": "1.0.0",
  "pack": { "id": "jp", "version": "2026.12.06", "title": "Japan", "countries": ["JP"], "builtAt": "…",
            "coverage": "partial", "description": "…", "sources": [ { "id": "wikidata", "name": "Wikidata",
            "url": "https://www.wikidata.org/", "license": "CC0-1.0", "attribution": null, "retrieved": "2026-12-06" } ] },
  "destinations": [ { "id": "jp:kyoto", "name": "Kyoto", "localName": "京都市", "countryCode": "JP", "region": "Kansai",
                      "timezone": "Asia/Tokyo", "lat": 35.01, "lon": 135.77, "kind": "base | daytrip | both",
                      "stay": { "min": 2, "typical": 3, "max": 5, "unit": "nights", "basis": "editorial" },
                      "dayTripFrom": ["jp:osaka"], "tags": ["religious", …], "summary": "…", "image": { … },
                      "wikidata": "Q34600", "links": [ { "label": "Wikivoyage", "url": "…" } ], "sources": [ … ] } ],
  "places": [ { "id": "jp:kyoto:fushimi-inari", "destinationId": "jp:kyoto", "kind": "site | experience | variant | event",
                "parentId": null, "concept": false, "name": "…", "localName": "…", "categories": ["religious", …],
                "summary": "…", "lat": 34.97, "lon": 135.77, "duration": { "min": 60, "typical": 120, "max": 180,
                "basis": "editorial" }, "setting": "indoor | outdoor | mixed | null", "priority": "iconic | highlight |
                standard | hidden-gem", "hiddenGem": { "reason": "…", "basis": "editorial" } | null,
                "booking": "required | required-timed | required-dated | recommended | none | null",
                "openingHours": { "osm": "Mo-Su 09:00-17:00", "source": "osm", "retrieved": "…" } | null,
                "price": { "amount": 4000, "currency": "JPY", "per": "person", "asOf": "2026", "source": "…" } | null,
                "seasons": ["jp:sakura-kyoto"], "events": ["jp:gion-matsuri"],
                "suitability": { "stroller": "unknown", "wheelchair": "unknown", "minAge": null, "notes": ["…"] },
                "heritage": ["UNESCO World Heritage Site"], "website": "https://…", "image": { "file": "…",
                "author": "…", "license": "CC BY-SA 4.0", "ratio": 1.5 }, "wikidata": "Q714828", "sources": [ … ] } ],
  "seasons": [ { "id": "jp:sakura-kyoto", "kind": "phenology | event | operating", "label": "…",
                 "destinationIds": ["jp:kyoto"],
                 "window": { "type": "normal", "start": "03-26", "peak": "04-04", "end": "04-11", "spreadDays": 7,
                             "period": "1991-2020" }
                         | { "type": "annual", "ranges": [ { "start": "07-01", "end": "07-31" } ] }
                         | { "type": "dated", "ranges": [ { "start": "2026-07-01", "end": "2026-09-10" } ] }
                         | { "type": "monthly", "day": 21 }
                         | { "type": "nth-weekday", "month": 5, "weekday": 5, "nth": 3, "days": 3 }
                         | { "type": "varies", "months": [1, 5, 9], "note": "…" },
                 "confidence": "observed-normal | official | documented | approximate", "note": "…", "sources": [ … ] } ],
  "climate": [ { "destinationId": "jp:kyoto", "period": "1991-2020", "kind": "reanalysis-normal",
                 "months": [ { "tmax": 9.1, "tmin": 1.2, "precip": 50, "wetDays": 6.4, "daylightH": 10.2 }, … ],
                 "sources": [ … ] } ]
}
```

Validation (`validatePack` in `packCore.mjs`) refuses before anything is written: files over 8 MB, nesting deeper than
12, `__proto__`/`constructor`/`prototype` keys, an unknown `format` or major version, ids outside
`^[a-z0-9][a-z0-9:_-]{0,119}$` or not prefixed with the pack id, duplicate ids, broken references (`destinationId`,
`parentId`, `seasons`, `events`, source ids), impossible coordinates or dates, text containing markup (`<`, `>` are
refused in text fields; text is never rendered as HTML), URLs that are not `https:`/`http:` or that point at an IP
address or `localhost`, records without a source, images without a licence or with a licence outside the allowed list
(CC0, public domain, CC BY, CC BY-SA, by version), and season windows whose dates do not exist.
Warnings (install still possible): places without coordinates, destinations without a climate row, unknown categories.

Optional field `picks` on a destination or place (Editor's picks): up to 5 `{ "site", "title", "url" }` links to
articles elsewhere, `https:` only, no markup. Links only: nothing from the article is copied. The builder reads them
from `tools/trip-studio/<country>/picks.json` (by curated id); each link was opened and its title checked on the
file's `checked` date.

Optional manifest field `pack.travel` (added with the Lebanon pack): the ways of travel between stays the planner
offers, some of `["rail", "road"]`; absent means both. A pack with `["road"]` hides the train choice and plans every leg
by car whatever the draft's brief says (`planResponse` option `travelModes`).

## 4. Seasons: how dates become "in season"

`seasonStatus(season, date)` returns `in | edge | out | unknown` with a reason:

- **normal** (phenology normals): `in` between `start` and `end`; `edge` within `spreadDays` outside it (year-to-year
  variation); never "guaranteed". The Japan pack's cherry and maple windows come from the Japan Meteorological Agency's
  1991–2020 normals for the city's own observation station; places with no station nearby get **no** window (Takayama,
  Nikko town, Hakone, Kawaguchiko, Shirakawa-go): unknown, not borrowed from another city.
- **annual** fixed calendar dates, **dated** year-specific dates (outside the listed years the status is `unknown`), **monthly**
  (a day of every month), **nth-weekday** (e.g. the third weekend of May), **varies** (months known, days not: `edge` in those
  months, never `in`).
- A **variant** (e.g. "cherry blossom viewing at Ueno Park") is discoverable only near its season; its parent site stays
  discoverable all year. An **event** without a matching date is out of scope for that trip.

## 5. API

| Route | Who | What |
| --- | --- | --- |
| `GET /api/studio/packs` | member | Bundled and installed packs with status (`not-installed`, `importing`, `ready`, `stale`, `failed`), version, counts, sources, last error |
| `POST /api/studio/packs/:id/install` | admin | Installs the bundled pack as a background job (202 + `jobId`) |
| `POST /api/studio/packs/upload` | admin | Installs an uploaded pack file (JSON, ≤ 8 MB) as a job |
| `GET /api/studio/packs/:id/export` | admin | The installed pack as a pack file (attachment `<id>-<version>.json`), rebuilt from its rows and validated; re-installable by upload |
| `GET /api/studio/providers` | member | Phase 4: the outside sources, whether each is set up (never the key), what it offers, what is kept and its credit |
| `GET /api/studio/places/:id/live` | member | Phase 4: each source's live details for one place, side by side (`ok`, `no-match`, `not-configured`, `error`); 60 a member an hour; `no-store`, `noindex` |
| `GET /api/studio/destinations/:id/guide` | member | The destination's Wikivoyage lead and section headings (D-15); `guide: null` when there is none |
| `GET /api/studio/destinations/:id/forecast` | member | 16 days' forecast at the destination (Open-Meteo); `forecast: null` when unreachable |
| `GET /api/studio/advice/:country` | member | The UK (FCDO) and US (State Department) travel advice for an ISO country code |
| `POST /api/studio/transit` | member | Public transport for up to 12 legs `{ id, from, to, date }` (Transitous), each `ok`, `none`, `invalid`, `limit` or `error` |
| `DELETE /api/studio/packs/:id` | admin | Removes a pack's catalog rows. Trips and drafts keep working (they hold names and ids, not catalog rows) |
| `GET /api/studio/destinations?pack=&q=&tags=&kind=&month=` | member | Destination summaries with season fit for the month |
| `GET /api/studio/places?destination=&q=&cats=&setting=&maxMinutes=&priority=&month=&date=&inSeason=&limit=&offset=` | member | A page (≤ 60) of places with season status; full catalog never sent |
| `GET /api/studio/places/:id` | member | One place with its seasons and sources |
| `GET /api/studio/destinations/:id` | member | One destination with its climate normals and season windows |
| `GET/POST /api/studio/drafts`, `PUT/DELETE /api/studio/drafts/:id` | owner | Drafts (versioned, owner-only; admins see only their own) |
| `POST /api/studio/plan` | member | Phase 2: plans the draft sent in the body (`packId`, `brief`, `destinations`, `items`, `pins`, optional `windows`) from that installed pack: the plan, the three paces compared, twelve months and date windows. Reads nothing else; stores nothing |

Local mode answers the same calls from the bundled pack in the browser (`services/tripStudioLocal.ts`, loaded only in
local mode), through the same `packCore.mjs` functions.

## 6. Phases, gates and status

| Phase | Scope | Gate | Status |
| --- | --- | --- | --- |
| 1 Foundation | This document, tables, pack schema and validator, Japan pack builder and snapshot, install job, catalog API, Studio page (destination and activity explorer, filters, detail sheet, collection tray), drafts with autosave, Settings section, local mode, tests | Install Japan pack, explore sourced destinations and places, save choices in a draft, no AI | **Done** (PR 154, 2026-12-07) |
| 2 Planner | Travel brief, month heatmap and date windows (climate normals + seasons + own holidays/leave), traveller suitability, stay-length allocation, base/day-trip choice, transfer estimates (sourced or labelled), deterministic day scheduler with locks, alternatives (relaxed/balanced/intensive), explanations, map and timeline | Plan Japan offline from brief to validated itinerary; unknowns labelled; no destination-specific code in the engine | **Done** (section 9): planner (PR 155), routed transfers and Atlas visits |
| 3 Trip integration | Preview/diff, commit through the interchange merge (`/api/batch`, idempotent on draft id), re-open in Studio, backup/restore of drafts, catalog admin refresh/export with legal manifest, optional image cache, accessibility and performance pass | Committed trip shows correctly in Trip, Itinerary, Route, Bookings, Costs and Calendar; upgrade keeps data | **Done** (section 10): commit and re-open, made trips carry the pack's coordinates, pack export with credits, accessibility and speed pass. The optional image cache is deferred (images stay lazy links to Wikimedia) |
| 4 Live details from outside sources | Source registry (what each offers, its key, what its terms let us keep, its credit), Settings > Integrations keys, Tripadvisor and Google Maps with real keys, Wikipedia without one; ids-only storage, attribution, no mixing of ratings | Works with real keys or says clearly that a key is missing; contract tests on made-up answers | **Built** (section 11, D-14). Viator left out for now (Samer, 2026-12-07); the Tripadvisor key is a placeholder until it is issued |
| 5 Optional AI | OpenAI/Gemini/Anthropic adapters behind explicit opt-in, structured output validated against the catalog, deterministic validator after every AI edit | Core flows unchanged with no key | Not started |

### Phase 1 exit checklist

- [x] Design contract (this file), decision D-13
- [x] `catalog_packs`, `catalog_entities`, `studio_drafts` tables; `schema.sql` regenerated
- [x] `packCore.mjs`: validation, normalisation, search, filters, season status; unit tests incl. malicious input
- [x] Japan pack built from the snapshot with provenance and credits; builder reproducible offline from the snapshot
- [x] Install/remove/upload as jobs; last-good kept on failure; API tests (authorisation, idempotent reinstall, bad files)
- [x] Studio page: destinations, places, filters, detail sheet, collection tray, draft autosave and resume, deep links
- [x] Settings > Integrations > Travel intelligence
- [x] Local mode on the bundled pack
- [x] Checks: `npx tsc --noEmit`, `npm run lint:tokens`, `npm test`, backend `npm test`, `npx vite build`; screenshots

## 7. The bundled packs

### Japan

13 destinations (Tokyo, Kyoto, Osaka, Nara, Hiroshima, Miyajima, Kanazawa, Takayama, Shirakawa-go, Nikko,
Kawaguchiko, Hakone, Kamakura), about 100 sites, 13 seasonal variants, 8 experience concepts and the seasons and events
that gate them. Built by `tools/trip-studio/build_pack.mjs` from:

| Source | Used for | Licence / terms |
| --- | --- | --- |
| Wikidata (snapshot 2026-12-06, revision ids kept) | Identity, names, coordinates, official websites, heritage designations, Wikipedia/Wikivoyage links | CC0 |
| Wikimedia Commons | One image per record, with author and licence | Per file (CC0, PD, CC BY, CC BY-SA); credit shown |
| Japan Meteorological Agency, 生物季節観測 (sakura flowering and full-bloom normals, maple and ginkgo colouring normals, 1991–2020) | Cherry and autumn-colour windows for cities with a station | JMA website terms (government data, attribution) |
| Open-Meteo historical weather API (ERA5 reanalysis, 1991–2020) | Monthly climate normals per destination | CC BY 4.0, attribution "Weather data by Open-Meteo.com" |
| Official sites (fujisan-climb.jp for the 2026 Fuji climbing season and fee; JNTO national parks for Oku-Nikko autumn timing) | Specific dated facts, cited per record | Facts only, no copied text |
| WanderGrid editorial overlay (`tools/trip-studio/japan/curated.json`) | Original one-line descriptions, categories, visit-duration and stay-length estimates, hidden-gem reasons, concept explanations | Written for WanderGrid; marked `basis: "editorial"` |

| OpenStreetMap (`opening_hours` of the feature carrying the place's Wikidata tag, read once through the Overpass API on 2026-12-07, `snapshot/osm_hours.json`) | Opening hours of 57 sites, raw OSM syntax shown as written with "check before you go" | ODbL 1.0, "© OpenStreetMap contributors" |

All 13 destinations have climate normals (Kawaguchiko, Hakone and Kamakura were read on 2026-12-07, after Open-Meteo's
hourly limit cut the first snapshot short; each climate row carries its own date read). A site whose OSM feature has no
`opening_hours` tag, or only a partial one, keeps **Unknown** hours.

Not included yet, on purpose: prices other than the official Fuji fee, crowd levels, accessibility claims, and any
commercial listing.

### Lebanon

11 destinations (Beirut, Jounieh, Byblos, Batroun, Tripoli, Bsharri, Baalbek, Zahle, Deir el Qamar, Sidon, Tyre), 67
sites, 4 experiences (a mezze lunch, Souk el Tayeb, a Lebanon Mountain Trail section, the Shouf reserve) and the three
summer festivals (Baalbeck, Byblos, Beiteddine). Built from `tools/trip-studio/lebanon/` with the same sources and rules
as Japan: Wikidata and Commons (snapshot 2026-12-07, Arabic local names), Open-Meteo normals for all 11 destinations,
OpenStreetMap opening hours (read through the QLever OSM endpoint because Overpass was down; only 4 sites carry a
complete tag, the rest stay **Unknown**), festival windows from Wikipedia (Beiteddine is only "summer" there, so its
window is the whole summer, marked approximate), and an editorial overlay. There is no phenology source like JMA's, so
Lebanon has no nature seasons. Lebanon has no passenger railway, so its pack sets `travel: ["road"]` and the planner
plans by car. The pack description says that travel advice changes often and to check one's
government's advice; the pack makes no safety claims of its own. Images under licences the pack format does not accept
(GFDL, Free Art) are left out by the builder.

**Several packs.** With more than one pack installed, Trip Studio shows the countries as chips above the month row.
A draft belongs to one pack: choosing another country starts a new draft (the old one stays in Your drafts), and
opening a draft switches to its country.

**Adding a country.** Copy a country folder under `tools/trip-studio/`, set `pack.json` (id, title, sources, and
`build`: ISO country code, IANA time zone, the snapshot column with the local-language name, optional English suffix to
drop), write `curated.json` and `seasons.json`, read the snapshot files (see the builder README), then
`node tools/trip-studio/build_pack.mjs <folder>`. The server and local mode pick up every file in `packs/`.

**Maps.** The destination list shows a map of the country's destinations (dot size by number of places, green when in
the draft, dashed lines from a base to its day trips), and a destination shows a map of its places (coloured by draft
state: must do, saved, skipped) and its nearby destinations with the straight-line distance (`nearbyDestinations` in
`utils/studioDraft.ts`, 150 km, marked as not a travel time). Real transfer times come in phase 2.

## 8. Operations

- Footprint: the Japan pack is about 0.3 MB of JSON and a few hundred rows (Lebanon about 0.2 MB); installing takes well under a second.
- Nothing downloads on startup. Installing the bundled pack needs no network. Images load from Wikimedia only when a
  card is on screen (lazy).
- Backup: drafts are included; catalog rows are not (reinstall from the pack). Restoring a backup on an instance
  without the pack leaves drafts readable and shows "pack not installed".
- Removing a pack never touches trips or drafts.
- Export (admins, Destination packs sheet): **Pack file** downloads the installed pack rebuilt from its stored rows
  (`GET /api/studio/packs/:id/export`, `packFromCatalog`), validated before it leaves, records sorted by id; it installs
  again with **Upload a pack file** on any WanderGrid. **Credits** downloads a text file (`packCredits`) with each
  source, its licence, attribution and retrieval date, then every image with its author, licence and Commons page, so
  the attributions travel with the data. **Update** shows when the app ships a newer version of an installed pack.

## 9. Planner (phase 2)

The engine is `backend_files/tripStudio/planCore.mjs` (types in `planCore.d.mts`), plain and deterministic like the
catalog core: the server runs it in `POST /api/studio/plan`, local mode in the browser. It reads only the draft and the
installed pack, has no clock or randomness, and holds no destination-specific code. The page is **Plan the days**
(`/studio/<draft>?view=plan`, `components/new/studio/StudioPlanner.tsx`).

**Brief** (kept in `draft.brief`): start date, nights (else the draft's nights), pace (relaxed 5 h, balanced 7 h,
intensive 9 h of visits a day), order of stays (shortest route or the draft's order), stroller, wheelchair, children's
ages. No names, birthdates or health details.

**When to go.** Twelve months for the draft: each destination's climate against a stated comfort rule (highs of 15 to
27 °C, under 150 mm of rain) and how many chosen seasonal places (variants and events) are in season, may be on, or are
out. Months are ranked by Must do picks in season, then all picks, then comfort; the reason is shown, not a score.
**Date windows** for a month: every start day is tried for the trip's length and ranked by seasonal picks covered, then
leave days (working days that are not public holidays in the calendars the member follows, from `useLeaveRules`), then
weather; windows overlapping a better one by more than half are dropped.

**Stays.** A destination that is only a day trip, or a "both" destination with 0 nights, becomes a day trip from the
nearest chosen base it lists (else the nearest base within 150 km straight line); with no base near it becomes a stay.
Stays follow the shortest route from the first one (nearest next) unless the brief says to keep the order. Nights:
each stay asks for its draft nights (or the pack's typical stay), raised to what its places need at the pace; the total
is fitted to the trip by largest remainder, at least one night each. Every stay says why it got its nights.

**Transfers** between stays and to day trips, by train or by car (the brief's "Between stays"), each saying where
its time comes from: **your time** first (set on the leg, `draft.transferTimes`, either direction), then a **routed** leg
from the route store (`routeStore.resolveMany`, the same `cached_routes` the Route planner fills: rail is the length of
track from OpenRailRouting at the 120 km/h average plus 1 h, since its own times are for freight and local trains; road
is the routing engine's driving time plus 15 min), then the **straight-line estimate** (x 1.2 at 120 km/h plus 1 h, 45
min under 15 km). `POST /api/studio/plan` plans once on straight lines to learn the legs, looks them up (stored answers at
once, misses queued in the background), plans again with what is known and returns `routesPending`; the page asks again
a few times while legs are pending. Local mode has no route store and uses straight lines. Getting around within a day:
straight line x 1.4, on foot up to 2 km at 4.5 km/h, else 25 km/h, plus 10 minutes, summed per day.

**Visits.** A destination within 20 km of a city in the member's Atlas (`visited`, type city, not cleared) shows "Been
here" with the visit month when known (`visitsByDestination` in `utils/studioDraft.ts`), and the destination list can
show only places not visited yet. Nothing is sent anywhere; the Atlas is read in the browser.

**Days.** Arrival and departure days are half days; a transfer takes its hours off the day it happens; a day trip takes
a whole day at its base, minus the round trip. Places are placed most constrained first (pinned, then fewest possible
days, Must do before Save, then iconic, highlight, standard, hidden gem, then id). A place can only go on a day when its
season is not out (variants and events) and it is not closed: opening days come from the OSM `opening_hours` value
(weekday rules, month-limited rules counted as open in any month, dated closures such as New Year); anything this reader
does not follow is unknown and allowed with a note. Among the allowed days it takes the surest (season in, hours known),
then the best mix of closeness to that day's other places and how full the day is, then the earliest. A site chosen with
one of its seasonal variants is one visit. Within a day places are ordered nearest next. A visit's time is the pack's
editorial duration; a missing one is 2 h and says so.

**Pins** (`draft.pins`, `{ placeId, date }`) put a place on a day whatever the rules say; a pin outside the trip, on a
day at another base or on a closed day is a warning. **Left out** places are listed with the reason (out of season,
closed, no time at this pace); a Must do left out is a warning. Other warnings: booking required, stroller or wheelchair
"no" in the pack, a minimum age above a child's age, and one line when access is unknown.

**Alternatives.** The same draft at each pace (places, left out, free hours) to compare; choosing one sets the pace.

Not yet: opening times within a day (the plan has an order and hours, not clock times).

## 10. Plan into a trip (phase 3)

**Make a trip** on the planner writes the plan as an itinerary interchange file (`utils/studioTrip.ts`,
`planToInterchange`; docs/TRIP_INTERCHANGE.md) and opens the ordinary **Import itinerary** sheet with it already checked,
so the person sees the preview by day, stays, transport and hidden gems, picks a new or existing trip, settles conflicts
and saves in one atomic write (with undo on the trip pages). Nothing new stores trips.

- `trip.external_id` is `trip-studio-<draft id>`: making the trip again finds the same trip, updates what nobody edited,
  keeps what the person changed or booked (conflicts listed), and adds no copies. The draft keeps `tripId`; the planner
  then says **Update the trip** and offers **Open <trip>**, and the trip's menu offers **Open in Trip Studio**.
- Mapping: stays → route stops and unbooked stay plans (no hotel, so no accommodation); days → day plans titled by base
  or "Day trip to"; places → unscheduled activities in visit order, Must do as planned and Save as recommended, with the
  estimate, "Needs booking" and the planner's reasons in the description; hidden gems flagged; legs between stays →
  proposed Train (or Personal Car) legs with the time's source in the notes; day trips → a round-trip leg and a day-trip
  plan. The trip's notes name the pack and version and say that times are estimates.
- Nothing is booked, priced or timed: no costs, no clock times, no flights (the person adds those in the trip).
- Coordinates: the interchange file carries none, so the import sheet gets the plan's places (`planPlaces`) and the
  made trip takes the pack's coordinates for its stops, legs and activities (`withKnownPlaces`; anything that already
  has coordinates keeps them). The trip map, the Route tab and routed legs then work without geocoding.
- Checked on a made trip (2026-12-07): Trip (canvas and map), Itinerary, Route (routed legs), Bookings (legs Not booked,
  Stay shortlist), Costs (empty, nothing priced) and Calendar (trip bar).
- Accessibility and speed (2026-12-07, axe-core WCAG 2 AA on phone and desktop, keyboard walk): one main landmark per
  page, every control named (leg buttons say which leg, date windows say their dates), season strips read as one image
  with their months. A 90-place, 18-night plan renders on a phone in under 2 s with no task over 200 ms, after
  `formatDate` stopped building a new date formatter on every call (it had taken most of the render time).

## 11. Live details from outside sources (phase 4, D-14)

A place sheet has **Live details**: one button, **Check live details**, asks the server for what outside sources say
about that place now. Nothing is fetched until a member presses it (the paid sources bill per call), and nothing from
the paid sources is stored. Packs stay the planner's only facts: live details never change a plan, a season or a sort.

| Source | Key | What it shows | What is kept |
| --- | --- | --- | --- |
| Tripadvisor (Content API) | `tripadvisorApiKey` / `INTEGRATIONS_TRIPADVISOR_KEY` | Bubble rating (their image), review count, ranking with its month ("as of Dec 2026"), price level, hours, link to the listing | The Tripadvisor location id (their caching policy allows only that) |
| Google Maps (Places API New) | `googlePlacesApiKey` / `INTEGRATIONS_GOOGLE_PLACES_KEY` | Rating, review count, open now, temporarily or permanently closed, price level, weekly hours, website, link to Google Maps | The place id (Google allows storing it) |
| Wikipedia | none | The article's summary, for places whose pack record links an article | The summary, in server memory for 7 days (CC BY-SA 4.0, credited) |

- Code: `backend_files/tripStudio/providersCore.mjs` (pure: registry, requests, matching, reading answers),
  `providers.js` (fetching, `catalog_links`, routes), `components/new/studio/LiveDetails.tsx`.
- Matching: the source is searched once by the place's name near its coordinates; a candidate is taken only when the
  names share most words and it is close (same name within 5 km, most words within 1.5 km, some within 300 m).
  Otherwise "no match", never a guess. The id (or "no match") goes to `catalog_links (place_id, provider,
  external_id, checked_at)`; a match is reused for 90 days, a "no match" for 30.
- Display: each source in its own block, in the registry's order, with its name, credit line and link back.
  Ratings are never averaged, compared, merged or used to rank (Tripadvisor's terms forbid it, and they are on
  different bases). Tripadvisor's bubbles are their own image from the answer, on white. Google results are not put
  on the MapLibre map (Google allows its places only on a Google map).
- Keys are server-held like the flight keys: saved in Settings > Integrations (shown as a mask) or set in the
  environment; **Test** checks them (Tripadvisor: one search; Google: the free ids-only details call). Tripadvisor
  keys can be restricted by domain or IP: calls come from the server, which sends `PUBLIC_URL` as the referer when set.
- Sent to the sources: the place's name, coordinates and a language. Never a member, a draft or a trip.
- Left out: Viator (for now), Foursquare (500 free calls, then billed per call, and no caching), review texts and
  photos (extra billed calls and per-author credit rules). Local mode says "Needs the server".

## 12. Open sources, Read more and Editor's picks (D-15)

Sources that need no key, fetched by the server when a page shows them, kept in server memory only for the time in the
table, and shown each with its credit and a link. Sent to them: a destination's or place's name, coordinates, a
country code or a date; never a member, a draft or a trip. Code: `backend_files/tripStudio/openSourcesCore.mjs`
(pure: registry, requests, readers, Read more), `openSources.js` (fetching, memory cache, routes),
`components/new/studio/DestinationGuide.tsx`.

| Source | Where | Kept | Terms |
| --- | --- | --- | --- |
| Wikivoyage (TextExtracts) | Destination: lead and section headings, link to the full guide | 7 days | CC BY-SA 4.0, credited |
| Open-Meteo forecast | Destination: next 16 days, trip days outlined | 3 hours | CC BY 4.0, non-commercial free tier |
| UK FCDO (GOV.UK content API) and US State Department advisories | Destination: official advice for its country, with date and link | 6 hours | Open Government Licence v3.0; US public domain |
| Nager.Date | Planner: public holidays on plan days (the existing `/api/proxy/holidays`) | 1 day | MIT |
| OpenStreetMap (Overpass) | Live details: the place's OSM object by its Wikidata id (hours, fee, wheelchair access) | 1 day | ODbL, credited |
| Wikimedia Commons | Live details: up to 8 photos within 150 m, each with author and licence | 7 days | per file |
| Transitous | Planner: public transport between stays (duration, changes, modes) | 1 day | open source routing; identifying User-Agent, under 720 plans a day (we cap at 300), link to transitous.org/sources |

- Holidays and transit are hints next to the plan: they never change the planner's days or legs (D-13). A move more
  than 60 days away is asked for a weekday two weeks from now ("on a weekday soon"), since timetables are not
  published that far ahead.
- **Read more** (destination and place sheet): links to a site search (DuckDuckGo `site:`) for the name and country,
  in two groups. General: Lonely Planet, Rick Steves (European countries only), Atlas Obscura, Time Out, Culture Trip.
  Blogs: Nomadic Matt, Earth Trekkers, Wanderlust. No request is made until a member opens a link.
- **Editor's picks**: the pack's `picks` (section 3), shown above Read more.
- Local mode shows Read more and Editor's picks only; the fetched sources need the server.

### Several versions of one trip

A saved draft can be duplicated (`duplicateDraft` in `utils/studioDraft.ts`) to compare itineraries: the copy is a new
owner-only draft with the same pack, brief, destinations, choices, pins and own times, a new id and a "(copy)" name, and
no `tripId`, so **Make a trip** from it makes a new trip. Trips keep their own **Duplicate**; a copy drops
`plan.source.externalId`, so the original stays the one a re-import or a draft's re-commit updates.

## 13. Building packs in the app (WG-29, D-34)

An admin can build a draft pack from open sources instead of writing `curated.json` by hand. The rules live in
`backend_files/tripStudio/packRulesCore.mjs`, the fetchers in `packSources.js`, and the result goes through the same
`packBuildCore.mjs` as the bundled packs. Every rule-made value carries `basis: "rule"` and the rule id below.

| Step | Source | Rule (id) |
| --- | --- | --- |
| Destinations | The Wikivoyage country or region article, sections "Cities" and "Other destinations" | Linked articles in order, inside the pack's countries, with coordinates, at most 12 (`dest:voyage-cities`, `dest:voyage-other`). Fewer than three listed: the largest towns by population (`dest:voyage-population`) |
| Candidate places | The destination's Wikivoyage See and Do listings that carry a Wikidata id, then Wikidata items within 8 km with at least two sitelinks | A known class (museum, castle, church, park, viewpoint and so on, table `PLACE_CLASSES`), within 8 km, in at least two Wikipedias unless Wikivoyage lists it |
| Ranking | Wikidata, Wikivoyage, OpenStreetMap | Notability 0-100: Wikipedia editions (up to 50), Wikivoyage listing 15, heritage designation 10, website 8, opening hours 5, image 5, description 7. Top 10 per destination (`place:voyage-listing`, `place:wikidata-nearby`) |
| Priority | Ranking | First two in 20+ Wikipedias: iconic (`priority:top-2-well-known`); a heritage site in 6 or fewer Wikipedias: hidden gem, with that reason (`priority:heritage-few-links`); first six: highlight (`priority:top-6`); the rest standard |
| Category, setting, duration | Wikidata class | Fixed tables (`duration:museum` 60/90/180 min, `duration:monument` 15/30/60 min, and so on) |
| Nights | Number of places kept | One night per four places, 1 to 4 (`nights:places-per-night-4`); a day-trip-only stop 0/0/1 (`nights:day-trip`) |
| Day trips | Distance | A destination 20 to 90 km from up to three larger ones is a day trip from them; with four or more places it is also a base |
| Summary | Wikidata's English description (CC0) | Wikidata had none: a plain rule-made line, credited to the rules |
| Opening hours | OpenStreetMap (Overpass), by Wikidata tag | As in the bundled packs; a failing mirror is skipped for two minutes |
| Climate | Open-Meteo historical API, 1991-2020 | Monthly normals as in the bundled packs. Open-Meteo's hourly limit stops the step; the rest is read on the next build |
| Prices, crowds, festival dates | None | Left empty; the admin can add a season window with its source in review |

The fetchers pace requests per host (Wikidata 0.2 s, its query service 1 s, Overpass 2 s, Open-Meteo 15 s) and send a
User-Agent that names the app. Tests use a made-up country (`backend_files/test/fixtures/packWorld.js`).

### Drafts, review and publishing (API, admins only)

| Request | What it does |
| --- | --- |
| `POST /api/studio/pack-drafts` `{ countries: [{ code, timezone }], voyageTitle?, title? }` | Starts a build (one at a time). Several countries need the Wikivoyage region article. Answers 202 with the draft; poll it |
| `GET /api/studio/pack-drafts` | The drafts, newest first, with status and counts |
| `GET /api/studio/pack-drafts/:id` | One draft: status and progress, the rules' report (why each item is in or out), the admin's edits, and the pack it would publish with its check |
| `PATCH /api/studio/pack-drafts/:id` `{ edits, title? }` | Replaces the edits: switch a destination or place off, rename, rewrite a summary, change nights, durations or priority, add a season window with its source |
| `POST /api/studio/pack-drafts/:id/places` `{ qid, dest }` | Adds a place by its Wikidata id (read from Wikidata now) |
| `POST /api/studio/pack-drafts/:id/rebuild` | Reads the sources again and keeps the edits; the draft lists what changed. Climate already read is reused |
| `POST /api/studio/pack-drafts/:id/cancel` | Stops a running build |
| `POST /api/studio/pack-drafts/:id/publish` | Builds the pack (version YYYY.MM.DD, `.n` for a second one that day) and installs it like an uploaded pack |
| `DELETE /api/studio/pack-drafts/:id` | Deletes the draft (an installed pack stays) |

Drafts live in `studio_pack_drafts` (admin-only, in backups). An edited value is the admin's: the pack marks it
`basis: "editorial"` and credits "Edits by this WanderGrid's admin" instead of a rule. A season the admin adds must name
its source and link. A failed rebuild keeps the last good draft.

**Screens (PR 4, UI decision 378).** Admins open Trip Studio's Destination packs sheet (or Settings > Integrations >
Destination packs) and choose **Build a pack**: pick one or more countries (the time zone starts at the country's only
or main zone) and, for a region, its Wikivoyage article. The review lists each destination with its places, the rule
behind every value in words, what the rules left out and why, a map of the saved draft, the pack check, and the edits
above (switch off, rename, rewrite, nights, minutes, priority, hidden-gem reason, add a place by Wikidata id, add a
sourced season). Save, then Publish; Rebuild reads the sources again and keeps the edits. Helpers:
`utils/packDraftView.ts` (review model, edits that keep only real changes, rule words) and `utils/countryZones.ts`.

