# WanderGrid Local Map Library (Optional NAS Assets)

WanderGrid works out of the box with zero mandatory tile servers or heavy downloads. For self-hosted NAS deployments with spotty upstream connectivity, admins can optionally build or supply local `.pmtiles` archives.

## Configured Directories & Environment Variables

| Variable | Default | Purpose |
|---|---|---|
| `MAP_LIBRARY_DIR` | `backend_files/map_library` | Optional directory scanned by `GET /api/map/library` for admin-supplied `.pmtiles` files |
| `MAP_LIBRARY_QUOTA_BYTES` | `8589937459` (8 GiB) | Soft disk quota reported in the library inventory |
| `public/airport-overlay.pmtiles` | bundled/optional (208 MB) | Aerodrome surface detail (runways, taxiways, terminals, zoom 0–16) |

## What Overview Packs Do (and Do Not Do)

The repository script `scripts/map-data/build-and-publish.sh` builds three planet overview datasets:

| File | Zoom Range | License / Attribution | Scope |
|---|---|---|---|
| `map-roads.pmtiles` | `0–10` | Protomaps BSD-3-Clause / OpenStreetMap (ODbL) | Overview road, rail, and ferry geometry only |
| `map-landuse.pmtiles` | `0–10` | Protomaps BSD-3-Clause / OpenStreetMap (ODbL) | Earth, water, landcover at overview zooms |
| `map-places.pmtiles` | `0–10` | Protomaps BSD-3-Clause / OpenStreetMap (ODbL) | Major labels & borders at overview zooms |

> [!NOTE]
> Zoom `0–10` overview packs are designed for rapid global overview maps without terabyte storage. They are **not** complete street-level offline basemaps.

## Provider & Licensing Boundaries

- **Permitted local sources:** OpenStreetMap extracts (ODbL), Protomaps/Planetiler builds, and Natural Earth datasets with attribution preserved.
- **Prohibited caching:** Do not scrape bulk tiles from public `tile.openstreetmap.org` servers, and do not redistribute, mirror, or cache commercial Mapbox tiles contrary to Mapbox Terms of Service.
- **No automatic planet builds:** Opening `/map` never triggers a Planetiler build or bulk remote download.

## Two Offline Situations

1. **Browser on LAN -> NAS:** The NAS serves local `.pmtiles` archives (`airport-overlay.pmtiles` and any `MAP_LIBRARY_DIR` packs) even if the NAS loses internet.
2. **Phone / laptop disconnected from the NAS:** Only offline trip snapshots (`services/offlinePack.ts`), already-cached coordinates/routes in `localStorage`, and previously cached PWA runtime tiles are available read-only; uncached remote tiles and live geocoding require connectivity.
