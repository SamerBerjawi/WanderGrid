# City areas for the 3D city map

Hike, Bike, Run's 3D city map is Mapbox Standard (live, never stored). Inside a *city area* it will also draw our
own open-data 3D: buildings, trees, ground and street detail. These tools build those areas offline. The server
lists and serves them to signed-in members (`GET /api/map/areas`, `GET /api/map/areas/:id`, `backend_files/mapAreas.js`)
from the folder `MAP_AREAS_DIR` (with docker compose: `MAP_AREAS_HOST_DIR`, default `./areas`, mounted read-only).

With Portainer or any compose file, mount the folder holding the area files and point the server at it:

```yaml
    environment:
      - MAP_AREAS_DIR=/app/areas
    volumes:
      - /path/on/the/nas/wandergrid:/app/areas:ro
```

Each area is `<id>.json` (positions in metres around its centre `origin` [lat, lon]: x east, z south, y up;
building sets are base64 Int16 triangle soups) plus a row in `index.json`, which the tools keep up to date.

**Built areas stay on your server.** The area list is visible to every member and the files say where they are, so
anyone who can sign in can see which places were built (with the builder below, that includes the admin's explored
places). Never commit an area file or a place list to this repository.

## Anywhere: worldwide open data

```bash
pip install -r tools/city-areas/requirements.txt
python3 tools/city-areas/world.py eiffel --lat 48.8584 --lon 2.2945 --half 600 --label "Eiffel Tower" --out /path/to/areas
```

Overture Maps buildings, roads, land use and street furniture (S3, by bounding box), Meta/WRI 1 m canopy height for
trees, Terrarium elevation. Overture has real heights for only some buildings; the rest are estimated. Downloads are
kept in `--cache` (default `.cache/city-areas`) so a rebuild is offline.

## Brussels: survey data merged with world data

```bash
python3 tools/city-areas/world.py palace_world --to-cache
python3 tools/city-areas/brussels.py palace --fetch          # UrbIS LoD2 buildings, street surfaces, trees, OSM
python3 tools/city-areas/merge.py palace palace_world palace --out-dir /path/to/areas
```

`brussels.py` knows the areas in its `AREAS` table (Royal Palace so far). `merge.py` keeps UrbIS buildings with real
roofs, street surfaces, the city tree register and OpenStreetMap street detail (via `street_detail.cjs`, needs Node),
and fills the rest from the world build.

Buildings that Mapbox draws as landmark models are put in a set flagged `named`, which the map leaves out so the
Mapbox model shows instead. A whole building (one UrbIS solid) goes there when its outline overlaps a named Overture
footprint by 30% or more, or when it contains a point in `HOST_LANDMARKS` (`merge.py`): landmarks Mapbox models that
the open data leaves unnamed, such as the BNP Paribas Fortis headquarters. When a building and a Mapbox landmark
overlap on the map, add its point there and rebuild.

## On the server: the area builder

`builder.py` builds areas with `world.py` when an admin asks, into the folder the app reads. On the 3D city map an
admin's browser asks for:

- **ahead of time**, the 1.2 km grid squares with the most explored hexes (busiest first), then the admin's visited
  cities, at most 300 (each square sent once a day from that browser);
- **where the map stops** at street level (zoom 14 and closer) outside a built area, first in the queue.

The map's caption shows the progress and the new area appears when it is built (a few minutes each, one at a time).
Squares are named `c<lat>_<lon>` (grid indices, `m` for minus) by `areaCellFor` in `backend_files/mapAreas.js`
and `utils/cityMapStyle.ts`. Failed squares are retried after an hour.

With docker compose: `docker compose --profile city-areas up -d`, and in `.env` set
`CITY_AREAS_BUILDER_URL=http://city-areas-builder:8095` and a random `CITY_AREAS_BUILDER_TOKEN`. With Portainer, add
a second service to the stack (the areas folder is read-write here):

```yaml
  city-areas-builder:
    build:
      context: https://github.com/SamerBerjawi/WanderGrid.git#main:tools/city-areas
    restart: unless-stopped
    environment:
      - BUILDER_TOKEN=<a random string>
    volumes:
      - /path/on/the/nas/wandergrid/areas:/areas
      - /path/on/the/nas/wandergrid/areas-cache:/cache
```

and give the app `CITY_AREAS_BUILDER_URL=http://city-areas-builder:8095` and `CITY_AREAS_BUILDER_TOKEN=<the same
string>`. The builder needs outbound HTTPS to Overture's S3 bucket, Meta's canopy tiles and AWS terrain tiles.

Squares in the Brussels-Capital Region are built with "all data" like the Royal Palace: `world.py --to-cache`,
`brussels.py --fetch` (UrbIS 3D buildings with real roofs, street surfaces, MobiGIS street trees, near-infrared
vegetation and raw OpenStreetMap) and `merge.py`. Each commune's UrbIS GeoPackage (70 to 340 MB) is downloaded once
into the cache. `merge.py` runs `street_detail.cjs` for kerbs, markings and furniture when Node is installed (the
Dockerfile installs it). If a Brussels source fails, the square is built from world data only and the log says why.
Outside Brussels, small houses without a mapped roof shape get a guessed pitched roof.

Raw OpenStreetMap comes from a Geofabrik extract kept in the cache (`<cache>/osm/`): the smallest extract that
contains the square (Belgium, or a region of a larger country) is downloaded once, refreshed after
`OSM_EXTRACT_MAX_AGE_DAYS` (30), and each square is cut out of it with osmium-tool. Without osmium-tool or pyosmium,
or when that fails, the public Overpass servers are asked instead. `BUILDER_WORKERS` (default 2) squares are built
at the same time; they share the index, the UrbIS and the Geofabrik downloads under file locks.
Squares outside Brussels get the same OpenStreetMap street detail (kerbs, crossings, give-way and cycle marks,
parking bays, furniture) when Node and the extract are available: `world.py` runs `street_detail.cjs` over its own
street surfaces. Street lamps come from the same data: every mapped `highway=street_lamp`, then one about every 28 m
along residential streets (unless tagged `lit=no`) and other roads and paths tagged `lit=yes`, just off the carriageway.

## Tests

```bash
python3 -m unittest discover -s tools/city-areas -p 'test_*.py'
```

## Attribution

OpenStreetMap contributors (ODbL); Overture Maps Foundation (CDLA Permissive 2.0, ODbL for OSM-derived themes);
UrbIS, Brussels Region (paradigm.brussels); Meta and World Resources Institute, Global Canopy Height (CC BY 4.0);
Terrain Tiles on AWS (Mapzen sources). Check each licence's wording before publishing an area.

Adapted from the Traquets stylised-map scripts.
