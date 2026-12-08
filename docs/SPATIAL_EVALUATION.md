# Spatial evaluation (roadmap WG-02)

> Status: measured 2026-12-07 in the agent sandbox; the owner waived a NAS repeat. The owner chose the recommendation
> (decision D-16 in [DECISIONS.md](DECISIONS.md), 2026-12-07). Tool and method: [tools/spatial-bench](../tools/spatial-bench/README.md).

## Question

The roadmap's places, discovery, corridor and regional Atlas packages (WG-03, WG-05–07, WG-11, WG-13, WG-23) need
location queries on the server. Today there are none: Studio filters a pack's few hundred places in memory,
`catalog_entities` has plain `lat`/`lon` columns without a spatial index, and every other coordinate sits inside
JSONB. Should WanderGrid keep plain PostgreSQL, add an index scheme on it, or move to PostGIS?

## Method

- Seven approaches (A, A2, B, C on today's `postgres:15-alpine`; D, D2, D3 on `postgis/postgis:15-3.4-alpine`), six
  questions and three sizes; see the tool's README for the list. Each database ran in its own container limited to
  2 CPUs and 4 GB with default settings (`shared_buffers` 128 MB); the runner was on the same host.
- Synthetic places, seeded: 83% around ~50 real city centres (including Fiji on 180°, the Aleutians, Longyearbyen,
  McMurdo, 0°/0°), 15% uniform over the sphere, 2% near-duplicates, plus points at the poles and on ±180°. 200 query
  points, 50 viewports (3 across 180°), 20 great-circle routes of 29–2,156 km (Suva–Taveuni and Apia–Suva cross
  180°; Tromsø–Longyearbyen is at 70–78°N), 200 duplicate probes. Q6 uses geoBoundaries ADM1 (CC BY 4.0) for
  Belgium, France, Japan and the United States at full resolution: 119 regions, 4.3 million vertices.
- Every answer was compared with a brute-force reference in Node. Latencies are per query from the runner,
  including the round trip; "cold" is the first 20 queries after restarting both databases.
- Not measured: the NAS (repeat waived by the owner; `compose.yml` can still run it), a phone, concurrent users, real roads (routes are great-circle polylines; a
  road is longer and bends more, which favours none of the approaches in particular), spheroid distances (all
  distances are spherical; PostGIS's default spheroid would differ by up to ~0.5%).

## Correctness

Every approach returned exactly the reference answer on every query at every size: radius, viewport, corridor,
nearest and duplicate queries, including the 180° and polar cases. The JS and PostGIS region lookups agreed on all
10,000 points. One finding on the way: a first pass that used PostGIS's bare `&&` for viewports returned 1 point
outside the box at 100k and 10 at 1M, because the index compares single-precision boxes; `ST_Intersects` is exact
and is what the final run used. Any PostGIS code must not treat `&&` as a final answer.

## Results (agent sandbox, not the NAS)

Environment: Agent sandbox: Linux VM, 16 vCPU host, each database container limited to 2 CPUs / 4 GB, default Postgres settings, runner on the same host. 2026-12-07. PostgreSQL 15.20; PostGIS 3.4.3 0; shared_buffers 128MB; Node v22.23.5.

### 10,000 places: p50 / p95 ms (errors = missing + extra vs reference)

| Query | A | A2 | B | C | D | D2 | D3 |
|---|---|---|---|---|---|---|---|
| Q1 radius 0.5 km | 0.38 / 0.45 | 0.35 / 0.57 | 0.75 / 0.87 | 0.52 / 0.80 | 2.14 / 2.50 | — | 0.13 / 0.17 |
| Q1 radius 2 km | 0.48 / 0.68 | 0.30 / 0.60 | 1.95 / 2.68 | 0.54 / 0.82 | 2.07 / 2.22 | — | 0.14 / 0.27 |
| Q1 radius 10 km | 0.44 / 0.74 | 0.49 / 0.72 | 1.37 / 1.77 | 1.15 / 1.56 | 2.23 / 2.38 | — | 0.25 / 0.40 |
| Q1 radius 25 km | 0.55 / 0.75 | 0.42 / 0.88 | 2.67 / 3.94 | 1.52 / 2.11 | 2.34 / 2.48 | — | 0.39 / 0.50 |
| Q5 duplicates 300 m | 0.26 / 0.31 | 0.42 / 0.55 | 0.67 / 0.75 | 0.53 / 0.66 | 2.10 / 2.28 | — | 0.12 / 0.18 |
| Q2 viewport | 0.52 / 0.83 | 0.37 / 0.71 | — | — | 0.68 / 1.27 | — | — |
| Q3 corridor 1 km | 7.80 / 37.8 | 7.87 / 41.6 | 37.5 / 126 | 23.0 / 72.8 | 3.35 / 5.06 | 2.86 / 5.63 | — |
| Q3 corridor 5 km | 17.7 / 56.2 | 17.7 / 56.9 | 39.2 / 120 | 27.6 / 85.2 | 3.62 / 5.89 | 4.11 / 5.55 | — |
| Q4 nearest 10 | 1.05 / 3.43 | 1.22 / 3.07 | 5.96 / 25.5 | 0.79 / 1.00 | 0.34 / 0.56 | — | 0.25 / 0.37 |
| cold radius 2 km (first 20 after restart) | 0.55 / 0.81 | 0.38 / 0.98 | 2.82 / 3.42 | 0.71 / 1.31 | 2.50 / 3.24 | — | 0.27 / 2.78 |

Load: stock insert 57.9 ms (+ H3 cells computed in Node 66.9 ms), PostGIS insert 49.9 ms. Table: stock 1.1 MB (all candidate columns), PostGIS 1.1 MB.

| Index | Build ms | Size MB |
|---|---|---|
| places_latlon | 5.62 | 0.3 |
| places_point | 15.3 | 0.7 |
| places_h9 | 4.47 | 0.2 |
| places_h7 | 4.14 | 0.2 |
| places_h5 | 4.07 | 0.1 |
| places_h3 | 4.14 | 0.1 |
| places_earth | 206 | 1.0 |
| places_geog | 19.1 | 1.0 |
| places_geom | 15.2 | 0.4 |

### 100,000 places: p50 / p95 ms (errors = missing + extra vs reference)

| Query | A | A2 | B | C | D | D2 | D3 |
|---|---|---|---|---|---|---|---|
| Q1 radius 0.5 km | 0.39 / 0.60 | 0.55 / 0.75 | 0.64 / 1.09 | 0.76 / 1.31 | 2.15 / 2.75 | — | 1.79 / 2.01 |
| Q1 radius 2 km | 0.47 / 1.22 | 0.38 / 1.07 | 1.45 / 2.53 | 0.85 / 3.83 | 2.28 / 3.39 | — | 1.87 / 2.69 |
| Q1 radius 10 km | 1.07 / 1.81 | 1.23 / 2.29 | 2.19 / 2.90 | 6.37 / 12.8 | 3.23 / 5.78 | — | 2.99 / 4.38 |
| Q1 radius 25 km | 1.74 / 2.96 | 1.84 / 3.41 | 3.69 / 4.61 | 9.55 / 13.9 | 3.81 / 6.09 | — | 3.72 / 4.56 |
| Q5 duplicates 300 m | 0.33 / 0.48 | 0.25 / 0.47 | 0.50 / 0.69 | 0.67 / 1.37 | 2.01 / 2.60 | — | 1.88 / 2.10 |
| Q2 viewport | 1.53 / 3.86 | 1.51 / 5.10 | — | — | 2.61 / 12.3 | — | — |
| Q3 corridor 1 km | 73.2 / 293 | 76.1 / 283 | 246 / 831 | 138 / 504 | 8.02 / 16.5 | 10.9 / 18.5 | — |
| Q3 corridor 5 km | 179 / 544 | 151 / 529 | 264 / 1,020 | 196 / 709 | 13.1 / 25.1 | 23.9 / 26.8 | — |
| Q4 nearest 10 | 0.87 / 3.63 | 0.79 / 3.24 | 3.52 / 21.9 | 0.85 / 1.32 | 0.70 / 0.91 | — | 0.65 / 0.82 |
| cold radius 2 km (first 20 after restart) | 0.90 / 3.93 | 0.85 / 4.31 | 2.35 / 6.19 | 1.41 / 8.33 | 2.54 / 5.88 | — | 2.59 / 5.59 |

Load: stock insert 588 ms (+ H3 cells computed in Node 422 ms), PostGIS insert 496 ms. Table: stock 11.4 MB (all candidate columns), PostGIS 11.0 MB.

| Index | Build ms | Size MB |
|---|---|---|
| places_latlon | 42.8 | 3.2 |
| places_point | 143 | 6.8 |
| places_h9 | 35.7 | 2.1 |
| places_h7 | 33.8 | 1.2 |
| places_h5 | 31.2 | 1.0 |
| places_h3 | 29.7 | 1.0 |
| places_earth | 2,328 | 10.1 |
| places_geog | 282 | 8.6 |
| places_geom | 145 | 4.0 |

### 1,000,000 places: p50 / p95 ms (errors = missing + extra vs reference)

| Query | A | A2 | B | C | D | D2 | D3 |
|---|---|---|---|---|---|---|---|
| Q1 radius 0.5 km | 0.58 / 1.38 | 0.41 / 1.92 | 0.94 / 4.90 | 1.35 / 4.72 | 2.79 / 4.10 | — | 2.54 / 3.63 |
| Q1 radius 2 km | 1.13 / 6.95 | 1.03 / 7.10 | 3.13 / 15.4 | 3.60 / 37.4 | 3.54 / 12.1 | — | 3.39 / 11.1 |
| Q1 radius 10 km | 8.95 / 19.0 | 9.22 / 18.7 | 16.0 / 24.0 | 51.5 / 97.6 | 14.0 / 27.0 | — | 12.9 / 24.3 |
| Q1 radius 25 km | 16.3 / 21.9 | 16.9 / 23.6 | 18.7 / 24.7 | 92.9 / 111 | 23.2 / 30.2 | — | 23.1 / 33.5 |
| Q5 duplicates 300 m | 0.35 / 0.70 | 0.34 / 0.69 | 0.77 / 4.73 | 1.06 / 2.40 | 2.79 / 3.93 | — | 2.67 / 3.55 |
| Q2 viewport | 15.1 / 36.1 | 15.0 / 30.8 | — | — | 23.8 / 69.2 | — | — |
| Q3 corridor 1 km | 631 / 3,006 | 639 / 3,118 | 2,192 / 8,396 | 1,352 / 4,846 | 62.5 / 124 | 69.5 / 145 | — |
| Q3 corridor 5 km | 1,613 / 5,490 | 1,680 / 5,328 | 2,684 / 9,570 | 2,130 / 7,515 | 98.7 / 153 | 233 / 278 | — |
| Q4 nearest 10 | 0.81 / 4.26 | 0.86 / 4.78 | 2.89 / 15.1 | 1.80 / 2.47 | 3.18 / 4.78 | — | 3.13 / 4.58 |
| cold radius 2 km (first 20 after restart) | 2.47 / 22.6 | 1.87 / 16.3 | 4.14 / 23.3 | 4.91 / 38.8 | 5.08 / 22.5 | — | 5.06 / 22.5 |

Load: stock insert 5,903 ms (+ H3 cells computed in Node 4,202 ms), PostGIS insert 5,017 ms. Table: stock 116.7 MB (all candidate columns), PostGIS 109.3 MB.

| Index | Build ms | Size MB |
|---|---|---|
| places_latlon | 372 | 31.5 |
| places_point | 1,494 | 67.2 |
| places_h9 | 300 | 15.7 |
| places_h7 | 300 | 9.7 |
| places_h5 | 300 | 9.4 |
| places_h3 | 330 | 7.9 |
| places_earth | 24,489 | 95.9 |
| places_geog | 3,432 | 86.3 |
| places_geom | 1,842 | 41.3 |

### Q6 region lookup (admin-1, BEL/FRA/JPN/USA)

119 regions, 4,285,902 vertices, 10,000 points (7,637 inside a region). Agreement JS vs PostGIS: 10000/10000.

| | p50 ms | p95 ms | Load | Memory / storage |
|---|---|---|---|---|
| JS (bbox + ray casting, in memory) | 0.38 | 3.31 | parse 1,866 ms | ~310 MB heap |
| PostGIS ST_Covers + GiST | 0.75 | 4.06 | insert 7,915 ms, index 6.98 ms | 71.4 MB on disk; 0 invalid polygons |


## What the numbers say

1. **Plain PostgreSQL (A, A2) is the fastest for points.** Median radius, viewport, nearest and duplicate searches
   take 0.3–1.8 ms at 10k–100k places and 0.4–17 ms at 1M, with no extension and no change to the database image. A B-tree on
   `(lat, lon)` is as good as the built-in GiST point index and half its size.
2. **PostGIS costs about 2 ms per point query** at every size: planning its spatial functions dominates (EXPLAIN shows
   ~2.4 ms planning, 0.1 ms execution). Prepared statements remove it only when Postgres picks a generic plan, which
   it did at 10k (0.1 ms) but not at 100k or 1M. PostGIS's index is no faster than a B-tree for points at this scale.
3. **Corridors are where PostGIS wins**, by 10–25 times: 8–13 ms against 73–179 ms at 100k, 62–99 ms against
   0.6–1.6 s at 1M (p95 3–5.5 s for the long routes through dense areas). The plain approaches fetch every candidate
   in boxes along the route and filter them in Node; PostGIS filters inside the database. At 10k places the plain
   corridor is still 8–18 ms. Cutting the route into pieces (D2) did not help PostGIS.
4. **H3 cells (B) are never the best index for places**: slower than plain boxes everywhere and 3 times slower for
   corridors. They stay the right tool for what they do today (activity exploration hexagons), not for POI search.
5. **cube + earthdistance (C)** gives exact nearest-neighbour search without PostGIS, but its index takes 24 s to
   build at 1M (PostGIS 3.4 s, B-tree 0.4 s) and its radius search slows to 50–90 ms at 1M. No reason to choose it.
6. **Regions:** a full-resolution admin-1 set for four countries takes ~310 MB of Node heap (and 1.9 s to parse) in
   JS against 71 MB on disk in PostGIS; lookups are under 1 ms either way. Full-resolution world boundaries in
   server memory would not suit a NAS; simplified boundaries, or PostGIS, would.
7. **Scale check.** A household's own places will be hundreds to a few thousand; installed packs add a few hundred
   places per country (Japan 349 KB, Lebanon 186 KB). Even 50 country packs stay near the 10k–100k columns.

## Recommendation (D-16)

Keep plain PostgreSQL now and defer PostGIS until a measurable trigger:

- Places (WG-03 onward) get real `lat`/`lon` columns with a B-tree `(lat, lon)` index in their tables, and one
  shared, dependency-free spherical module (radius boxes across 180° and the poles, haversine, distance to a route)
  used by the server, the app and local mode, replacing the five copies of haversine over time. pg-mem tests keep
  working, the database image and backups stay as they are.
- Corridors (WG-07) start with the plain approach, bounded: candidate boxes along the route, exact filter in the
  shared module, routes capped in length, places limited to what is installed or saved.
- Regions (WG-23) start with simplified boundary files loaded per country on demand, not full-resolution world
  boundaries in memory.
- **Triggers for a PostGIS sub-plan** (fresh install, upgrade with data, backup/restore, rollback, test strategy
  since pg-mem cannot run PostGIS): a corridor search over 300 ms at p95 on the NAS in real use, a places table
  past 100k rows, or regional boundaries that need more than ~100 MB of server memory.

Alternatives: adopt PostGIS now (fastest corridors, but a database image change for every install, ~2 ms extra on
every point query, and API tests that can no longer run on pg-mem), or PostGIS only for boundaries (same image
change for one feature that has not been built yet).

## Reproducing

`sh tools/spatial-bench/local.sh` (sandbox or Mac) or `docker compose -f tools/spatial-bench/compose.yml up` (NAS);
then `node tools/spatial-bench/summarize.mjs <results file>`. Raw results: `tools/spatial-bench/results/`.
