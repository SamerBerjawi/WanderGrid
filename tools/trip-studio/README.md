# Trip Studio pack builder

Builds a destination pack for Trip Studio (`docs/TRIP_STUDIO.md`, decision D-13) from a committed snapshot. It runs
offline: nothing here calls a network service.

```bash
node tools/trip-studio/build_pack.mjs japan          # writes backend_files/tripStudio/packs/jp.json
node tools/trip-studio/build_pack.mjs lebanon        # writes backend_files/tripStudio/packs/lb.json
node tools/trip-studio/build_pack.mjs japan --check  # validates only
```

Each country is one folder (`japan/`, `lebanon/`) with the same files. Nothing in the builder is country-specific:
`pack.json` carries a `build` block that is not copied into the pack:

| Key | Example | Meaning |
| --- | --- | --- |
| `countryCode` | `"LB"` | ISO 3166-1 alpha-2 code of every destination that does not name its own |
| `timezone` | `"Asia/Beirut"` | IANA time zone of every destination that does not name its own |
| `localLabel` | `"ar"` | Snapshot column holding the local-language name (leave out for none) |
| `dropNameSuffix` | `" Temple"` | Optional English suffix dropped from a Wikidata label when `curated.json` gives no `name` |

A region pack spans several countries: each destination in `curated.json` may carry its own `countryCode` and
`timezone`, and every country it names must be in `pack.json` `countries`.

The building itself is `backend_files/tripStudio/packBuildCore.mjs` (`buildPack`), shared with the in-app pack builder
(WG-29, D-34); this script only reads the folder and writes the result. An entry with `basis: "rule"` (made by the
in-app builder's rules) takes its summary from Wikidata, gets `basis: "rule"` and the rule id from its `rules` map on
its estimates, and credits the `wandergrid-rules` source instead of the editorial overlay.

Names that differ from Wikidata's English label go in `curated.json` (`name`), and so does a dated official price
(`price`, with its source id).

The output is validated with the same core the server uses (`backend_files/tripStudio/packCore.mjs`); the build stops
on any error. Warnings (places without coordinates, destinations without climate normals) are printed.

## Inputs (per country folder)

| File | What it holds | Where it came from |
| --- | --- | --- |
| `pack.json` | Pack id, version, title, coverage and the source registry (name, URL, licence, attribution) | Written by hand |
| `curated.json` | Destinations and places: Wikidata ids, categories, original one-line summaries, visit-duration and stay estimates (`basis: "editorial"`), hidden-gem reasons, seasonal variants, experiences, events | WanderGrid editorial overlay |
| `seasons.json` | Season and event windows with their sources and confidence | JMA phenology normals (1991–2020), official sites, Wikipedia for fixed festival dates |
| `snapshot/wikidata.json` | Names (English and the local label), coordinates, websites, heritage designations, links and one Commons image (author, licence) per item, with revision ids | Wikidata and Commons APIs (Japan 2026-12-06, Lebanon 2026-12-07) |
| `snapshot/climate.json` | Monthly normals (1991–2020): highs, lows, rain, wet days, daylight | Open-Meteo historical weather API (ERA5), read 2026-12-06 |

Rules the builder applies: an image whose licence needs a credit and has no author is dropped, and so is one under a licence the pack format does not accept (GFDL, Free Art); a price needs an
amount, currency, date and source; anything a source does not give stays absent (unknown), never filled in.

## Refreshing the snapshot

Re-read the Wikidata items and Commons files listed in `curated.json` (keep the revision ids), and the Open-Meteo
archive for each destination's coordinates (1991-01-01 to 2020-12-31, daily max/min temperature, precipitation and
daylight, averaged per month). Bump `pack.json` `version` (YYYY.MM.DD) so installed servers see an update. A climate row may carry
its own `retrieved` date when it was read later than the rest. Opening hours: `snapshot/osm_hours.json` holds the
`opening_hours` tag of the OSM feature that carries each site's Wikidata id (one Overpass query, keyed by QID, with the
`way/123` reference); leave out features whose tag is only partial (such as `Su off`). When Overpass is down, the QLever
OSM endpoint (`https://qlever.cs.uni-freiburg.de/api/osm-planet`, SPARQL on `osmkey:wikidata` and
`osmkey:opening_hours`) gives the same tags; Lebanon's were read that way.
