# Spatial benchmark (roadmap WG-02)

Measures how WanderGrid could answer location questions before any app code depends on one answer. It is a tool,
not part of the app: nothing here is imported by the app or the server, and it never connects to a WanderGrid
database. Method, results and the recommendation are in [docs/SPATIAL_EVALUATION.md](../../docs/SPATIAL_EVALUATION.md).

## What it compares

| Key | Approach | Needs |
|---|---|---|
| A | Plain Postgres: B-tree on `(lat, lon)`, latitude/longitude boxes, exact haversine | today's `postgres:15-alpine` |
| A2 | Plain Postgres: built-in `point` column with a GiST index | today's image |
| B | H3 cells at resolutions 9/7/5/3 in B-tree columns, cell disks, exact haversine | today's image, `h3-js` |
| C | `cube` + `earthdistance` contrib extensions with a GiST index (KNN by `<->`) | today's image (contrib ships with it) |
| D | PostGIS `geography` / `geometry` with GiST | `postgis/postgis:15-3.4-alpine` |
| D2 | PostGIS, routes cut into ~10 km pieces before the corridor search | PostGIS |
| D3 | PostGIS radius and nearest as named prepared statements | PostGIS |

Questions: Q1 radius (0.5, 2, 10, 25 km), Q2 viewport (including boxes across 180°), Q3 route corridor (1 and 5 km
around great-circle routes of 5–2,200 km, 2 km arcs), Q4 ten nearest, Q5 duplicate candidates (everything within
300 m of an existing place), Q6 admin-1 region of a point (BEL, FRA, JPN, USA). Sizes 10k, 100k, 1M places.

Every answer is compared with a brute-force reference computed in Node (`reference.mjs`), so an approach that is
fast but wrong shows its errors in the results. Distances are on a sphere of radius 6,371,008.8 m everywhere
(PostGIS with `use_spheroid = false`; `earth()` redefined to the same radius for earthdistance).

## Data

`generate.mjs` makes seeded synthetic places: 83% clustered around about 50 real city centres (public coordinates,
including Fiji at 180°, Longyearbyen, McMurdo and 0°/0°), 15% uniform over the sphere, 2% near-duplicates with the
same name within 600 m, plus fixed points at the poles and on 180°. Names are made up ("Place 1a2b"). No personal data.

Q6 uses geoBoundaries gbOpen ADM1 (CC BY 4.0, https://www.geoboundaries.org), downloaded at run time into `.cache/`
(git-ignored) and never committed.

## Running it

In a sandbox or on a Mac with Docker and Node 20+ (starts and removes two containers, 2 CPUs / 4 GB each, ports
55432/55433; also measures "cold" queries by restarting the databases):

```sh
sh tools/spatial-bench/local.sh --sizes 10000,100000,1000000 --env "describe the machine" --out results/mine.json
node tools/spatial-bench/summarize.mjs tools/spatial-bench/results/mine.json
```

On the NAS, or any Docker host, with nothing but Docker (no cold-start numbers, since the runner cannot restart the
databases):

```sh
git clone https://github.com/SamerBerjawi/WanderGrid && cd WanderGrid
BENCH_ENV="UGREEN DXP, <CPU>, <RAM>" docker compose -f tools/spatial-bench/compose.yml up --abort-on-container-exit
docker compose -f tools/spatial-bench/compose.yml down -v
```

The 1M run takes about 15 minutes in the sandbox, most of it computing the brute-force reference; use
`BENCH_SIZES=10000,100000` for a quick run. Results are written to `tools/spatial-bench/results/`.

Unit tests for the geometry helpers: `cd tools/spatial-bench && node --test geo.test.mjs`.
