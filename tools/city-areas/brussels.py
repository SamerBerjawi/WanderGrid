#!/usr/bin/env python3
"""Brussels survey data for a city area: UrbIS LoD2 buildings with real roofs, street surfaces, street trees.

Writes <cache>/<name>/local.json in the area's Belgian Lambert 72 frame (x east, z south, y up, metres around
the centre). It is not served: merge.py combines it with the worldwide build (world.py) into the area the
3D city map loads. Inputs, all public and by area only:

  * UrbIS 3D LoD2 buildings per commune (GeoPackage, cached under <cache>/urbis/)
  * UrbIS street surfaces (WFS), MobiGIS street trees (WFS), UrbIS 2024 near-infrared
    orthophoto (WMS) for vegetation, and raw OpenStreetMap (Overpass), cached under <cache>/<name>/
  * OpenFreeMap vector tiles and Terrarium elevation tiles (cached under <cache>/tiles/)

Run with --fetch once to download what is missing, then it rebuilds offline from the caches.
Python stdlib only. Only public places: never an area named after or centred on someone's home.
"""

from __future__ import annotations

import argparse
import base64
import json
import sqlite3
import struct
import sys
import urllib.parse
import urllib.request
import zipfile
from pathlib import Path

import sources as t3  # tools/city-areas/sources.py
from sources import (
    MOBIGIS_WFS,
    URBIS_GRID_WMS,
    URBIS_VEC_WFS,
    classify_tree_style,
    decode_png_rgb,
    http_get,
    lambert72_to_wgs84,
    parse_gpkg_wkb_polygons,
    triangulate_3d_polygon,
    wgs84_to_lambert72,
)

DATA_URBIS = Path(".cache") / "city-areas" / "urbis"  # set from --cache in main()
URBIS_3D_URL = (
    "https://urbisdownload.datastore.brussels/UrbIS/Vector/M8/UrbIS-Buildings3D/GPKG/"
    "UrbISBuildings3D_31370_GPKG_{nis}_20261107.zip"
)

AREAS = {
    "palace": {
        "label": "Royal Palace",
        "lat": 50.8418,
        "lon": 4.3622,
        "half": 700.0,
        "communes": ["21004", "21009"],  # City of Brussels, Ixelles
        "camera": [-260, 260, 420, 0, 0, 0],
    },
}

# The 19 communes of the Brussels-Capital Region (NIS codes) with their Lambert 72 bounding boxes (from Overture
# division areas, release 2026-11-18), so a square downloads only the communes it touches, and a box around the region.
COMMUNE_BOX = {
    "21001": (141190, 166291, 147983, 171110),  # Anderlecht
    "21002": (151792, 164366, 158004, 168518),  # Auderghem
    "21003": (143694, 171661, 146150, 173884),  # Berchem-Sainte-Agathe
    "21004": (146124, 165100, 154816, 178178),  # Bruxelles
    "21005": (150721, 168004, 153061, 170475),  # Etterbeek
    "21006": (151306, 171294, 154076, 175066),  # Evere
    "21007": (145296, 165228, 148933, 168905),  # Forest
    "21008": (144564, 172746, 147002, 174640),  # Ganshoren
    "21009": (148487, 165589, 152447, 170025),  # Ixelles
    "21010": (144721, 172685, 148014, 175977),  # Jette
    "21011": (145646, 171821, 147816, 173025),  # Koekelberg
    "21012": (143968, 170396, 148567, 173447),  # Molenbeek-Saint-Jean
    "21013": (146981, 167789, 149281, 169981),  # Saint-Gilles
    "21014": (149049, 170746, 151077, 172214),  # Saint-Josse-ten-Noode
    "21015": (149185, 170333, 153118, 174523),  # Schaerbeek
    "21016": (145982, 161465, 153095, 167390),  # Uccle
    "21017": (151658, 162426, 157161, 167182),  # Watermael-Boitsfort
    "21018": (152204, 169263, 156553, 172521),  # Woluwe-Saint-Lambert
    "21019": (152508, 167555, 157609, 170955),  # Woluwe-Saint-Pierre
}
ALL_COMMUNES = list(COMMUNE_BOX)
REGION_LL = (4.24, 50.76, 4.49, 50.92)  # west, south, east, north


def in_region(lat: float, lon: float) -> bool:
    w, s_, e, n = REGION_LL
    return w <= lon <= e and s_ <= lat <= n


def gpkg_bounds(path: Path) -> tuple[float, float, float, float] | None:
    """Lambert 72 bounds of a commune's UrbIS 3D buildings, from the GeoPackage's own table of contents."""
    try:
        with sqlite3.connect(f"file:{path}?mode=ro", uri=True) as db:
            row = db.execute("SELECT min(min_x), min(min_y), max(max_x), max(max_y) FROM gpkg_contents WHERE table_name = 'BuildingFaces'").fetchone()
    except sqlite3.Error:
        return None
    return tuple(row) if row and None not in row else None


def communes_for(frame: "Frame", fetch: bool) -> list[Path]:
    """The communes' GeoPackages whose buildings reach into the area (each commune is downloaded once)."""
    x0, y0, x1, y1 = frame.X0 - frame.half, frame.Y0 - frame.half, frame.X0 + frame.half, frame.Y0 + frame.half
    out = []
    for nis, (bx0, by0, bx1, by1) in COMMUNE_BOX.items():
        if not (bx0 - 300 < x1 and bx1 + 300 > x0 and by0 - 300 < y1 and by1 + 300 > y0):
            continue
        p = DATA_URBIS / f"UrbISBuildings3D_{nis}.gpkg"
        if not p.is_file() and fetch:
            p = fetch_urbis_3d(nis) or p
        b = gpkg_bounds(p) if p.is_file() else None
        if b and b[0] < x1 and b[2] > x0 and b[1] < y1 and b[3] > y0:
            out.append(p)
    return out


ROAD_WIDTH = {
    "motorway": 16, "trunk": 14, "primary": 12, "secondary": 10, "tertiary": 8,
    "minor": 6.5, "service": 4, "track": 3, "raceway": 6, "busway": 6, "bus_guideway": 6,
}
PATH_WIDTH = {"footway": 2.0, "cycleway": 2.2, "path": 1.6, "pedestrian": 5.0, "steps": 2.2, "bridleway": 2.0, "corridor": 1.6, "platform": 3.0}
FURNITURE = {"bench", "waste_basket", "bicycle_parking", "bollard", "recycling", "bicycle_rental", "drinking_water", "fountain"}
SCALE = 0.05  # metres per Int16 step in the packed building arrays


class Frame:
    """Area frame: Lambert 72 offsets from the centre, with a local affine to Web Mercator."""

    def __init__(self, lat: float, lon: float, half: float):
        self.lat, self.lon, self.half = lat, lon, half
        self.X0, self.Y0 = wgs84_to_lambert72(lon, lat)
        # Affine local(x, z) -> mercator(mx, my) from three corners (error < 0.5 m at 1.5 km).
        pts = [(-half, -half), (half, -half), (-half, half)]
        merc = [t3.ll_to_merc(*reversed(self.local_to_ll(x, z))) for x, z in pts]
        (x0, z0), (x1, _), (_, z2) = pts
        (m0x, m0y), (m1x, m1y), (m2x, m2y) = merc
        self.ax, self.ay = (m1x - m0x) / (x1 - x0), (m1y - m0y) / (x1 - x0)
        self.bx, self.by = (m2x - m0x) / (z2 - z0), (m2y - m0y) / (z2 - z0)
        self.cx = m0x - self.ax * x0 - self.bx * z0
        self.cy = m0y - self.ay * x0 - self.by * z0
        det = self.ax * self.by - self.ay * self.bx
        self.inv = (self.by / det, -self.bx / det, -self.ay / det, self.ax / det)

    def local_to_ll(self, x: float, z: float) -> tuple[float, float]:
        lon, lat = lambert72_to_wgs84(self.X0 + x, self.Y0 - z, self.lon, self.lat)
        return lon, lat

    def local_to_merc(self, x: float, z: float) -> tuple[float, float]:
        return self.cx + self.ax * x + self.bx * z, self.cy + self.ay * x + self.by * z

    def merc_to_local(self, mx: float, my: float) -> tuple[float, float]:
        dx, dy = mx - self.cx, my - self.cy
        a, b, c, d = self.inv
        return a * dx + b * dy, c * dx + d * dy

    def lambert_to_local(self, X: float, Y: float) -> tuple[float, float]:
        return X - self.X0, -(Y - self.Y0)

    def tiles(self) -> list[tuple[int, int]]:
        corners = [self.local_to_ll(x, z) for x in (-self.half, self.half) for z in (-self.half, self.half)]
        txs, tys = zip(*(t3.ll_to_tile(lat, lon) for lon, lat in corners))
        return [(tx, ty) for tx in range(min(txs), max(txs) + 1) for ty in range(min(tys), max(tys) + 1)]

    def inside(self, x: float, z: float, pad: float = 0.0) -> bool:
        return -self.half - pad <= x <= self.half + pad and -self.half - pad <= z <= self.half + pad


def r1(v: float) -> float:
    return round(v, 1)


# --------------------------------------------------------------------------- terrain
def build_terrain(frame: Frame, offline: bool, step: float = 10.0):
    dem: dict[tuple[int, int], tuple[int, int, list[float]]] = {}

    def elev(x: float, z: float) -> float:
        mx, my = frame.local_to_merc(x, z)
        lon, lat = t3.merc_to_ll(mx, my)
        tx, ty = t3.ll_to_tile(lat, lon)
        if (tx, ty) not in dem:
            dem[(tx, ty)] = t3.decode_terrarium_elevs(t3.ensure_dem_tile(tx, ty, offline=offline))
        w, h, e = dem[(tx, ty)]
        mx_l, my_t, span, _ = t3.tile_merc_bounds(tx, ty)
        return t3.sample_elev_grid(w, h, e, (mx - mx_l) / span, (my_t - my) / span)

    n = int(round(2 * frame.half / step)) + 1
    base = elev(0.0, 0.0)
    heights = [round(elev(-frame.half + i * step, -frame.half + j * step) - base, 2) for j in range(n) for i in range(n)]
    terrain = {"x_min": -frame.half, "z_min": -frame.half, "step": step, "cols": n, "rows": n, "heights": heights}

    def sample(x: float, z: float) -> float:
        fx = min(n - 1.0001, max(0.0, (x + frame.half) / step))
        fz = min(n - 1.0001, max(0.0, (z + frame.half) / step))
        ix, iz = int(fx), int(fz)
        tx, tz = fx - ix, fz - iz
        i = iz * n + ix
        a = heights[i] * (1 - tx) + heights[i + 1] * tx
        b = heights[i + n] * (1 - tx) + heights[i + n + 1] * tx
        return a * (1 - tz) + b * tz

    return terrain, sample


# --------------------------------------------------------------------------- vector tiles
def vector_features(frame: Frame, offline: bool) -> dict:
    tpl = t3.get_openfreemap_template(offline=offline)
    out = {k: [] for k in ("lawns", "parks", "woods", "water", "plazas", "pitches", "roads", "paths", "steps", "trams", "streams", "furniture", "landmarks")}
    seen_names: set[str] = set()
    for tx, ty in frame.tiles():
        try:
            mvt = t3.decode_mvt(t3.ensure_mvt_tile(tx, ty, tpl, offline=offline).read_bytes())
        except Exception as exc:  # noqa: BLE001
            print(f"[area] vector tile {tx},{ty} missing ({exc}); skipped")
            continue
        mx_l, my_t, span, _ = t3.tile_merc_bounds(tx, ty)

        def to_local(u: float, v: float) -> list[float]:
            x, z = frame.merc_to_local(mx_l + u * span, my_t - v * span)
            return [r1(x), r1(z)]

        def polys(parts):
            for poly in t3._split_mvt_polygons(parts):
                rings = [[to_local(u, v) for u, v in ring] for ring in poly]
                if rings and len(rings[0]) >= 3 and any(frame.inside(x, z, 50) for x, z in rings[0]):
                    yield rings

        def lines(parts):
            for part in parts:
                pts = [to_local(u, v) for u, v in part]
                if len(pts) >= 2 and any(frame.inside(x, z, 30) for x, z in pts):
                    yield pts

        for gtype, props, parts in mvt.get("landcover", []):
            cls = props.get("class")
            key = "woods" if cls == "wood" else "lawns" if cls in ("grass", "farmland", "wetland") else None
            if key and gtype == 3:
                out[key].extend(polys(parts))
        for gtype, props, parts in mvt.get("landuse", []):
            cls = props.get("class")
            if gtype != 3:
                continue
            if cls in ("pitch", "stadium", "playground"):
                out["pitches"].extend({"rings": r} for r in polys(parts))
            elif cls in ("cemetery", "grass", "recreation_ground", "village_green", "meadow"):
                out["lawns"].extend(polys(parts))
        for gtype, props, parts in mvt.get("park", []):
            if gtype == 3:
                rings = list(polys(parts))
                out["parks"].extend(rings)  # drawn like lawns, but trees may grow there
                name = props.get("name")
                if name and rings and name not in seen_names:
                    seen_names.add(name)
                    ring = max(rings, key=lambda r: len(r[0]))[0]
                    out["landmarks"].append({"name": name, "x": r1(sum(p[0] for p in ring) / len(ring)), "z": r1(sum(p[1] for p in ring) / len(ring))})
        for gtype, props, parts in mvt.get("water", []):
            if gtype == 3 and props.get("class") != "swimming_pool":
                out["water"].extend(polys(parts))
        for gtype, props, parts in mvt.get("waterway", []):
            if gtype == 2:
                out["streams"].extend({"points": p, "width": 2.5} for p in lines(parts))
        for gtype, props, parts in mvt.get("transportation", []):
            cls, sub = props.get("class"), props.get("subclass")
            if props.get("brunnel") == "tunnel":
                continue
            if gtype == 3 and cls == "path":
                out["plazas"].extend(polys(parts))
            elif gtype == 2 and cls in ROAD_WIDTH:
                out["roads"].extend({"points": p, "width": ROAD_WIDTH[cls], "cls": cls} for p in lines(parts))
            elif gtype == 2 and cls == "path":
                key = "steps" if sub == "steps" else "paths"
                out[key].extend({"points": p, "width": PATH_WIDTH.get(sub, 1.8), "material": props.get("surface") or ""} for p in lines(parts))
            elif gtype == 2 and (cls == "transit" and sub == "tram"):
                out["trams"].extend({"points": p} for p in lines(parts))
        for gtype, props, parts in mvt.get("poi", []):
            kind = props.get("subclass") or props.get("class")
            if gtype == 1 and kind in FURNITURE:
                for part in parts:
                    for u, v in part:
                        x, z = to_local(u, v)
                        if frame.inside(x, z):
                            out["furniture"].append({"point": [x, z], "kind": kind, "angle": 0})
    return out


# --------------------------------------------------------------------------- downloads
def fetch_urbis_3d(nis: str) -> Path | None:
    gpkg = DATA_URBIS / f"UrbISBuildings3D_{nis}.gpkg"
    with t3.locked(gpkg):  # another build may be downloading the same commune
        return _fetch_urbis_3d(nis, gpkg)


def _fetch_urbis_3d(nis: str, gpkg: Path) -> Path | None:
    if gpkg.is_file() and gpkg.stat().st_size > 1_000_000:
        return gpkg
    url = URBIS_3D_URL.format(nis=nis)
    print(f"[area] downloading UrbIS 3D for commune {nis} ...")
    try:
        raw = http_get(url, timeout=300)
    except Exception as exc:  # noqa: BLE001
        print(f"[area] could not download {url}: {exc}")
        return None
    zpath = DATA_URBIS / f"UrbISBuildings3D_{nis}.zip"
    zpath.write_bytes(raw)
    with zipfile.ZipFile(zpath) as zf:
        member = next((n for n in zf.namelist() if n.lower().endswith(".gpkg")), None)
        if not member:
            print("[area] no .gpkg in the zip")
            return None
        part = gpkg.with_name(gpkg.name + ".part")
        part.write_bytes(zf.read(member))
        part.replace(gpkg)
    zpath.unlink(missing_ok=True)
    print(f"[area] cached {gpkg.name} ({gpkg.stat().st_size / 1e6:.0f} MB)")
    return gpkg


def lambert_bbox(frame: Frame, pad: float = 20.0) -> tuple[float, float, float, float]:
    h = frame.half + pad
    return frame.X0 - h, frame.Y0 - h, frame.X0 + h, frame.Y0 + h


def fetch_wfs(url: str, type_name: str, frame: Frame, cache: Path, count: int = 10000) -> dict | None:
    if cache.is_file():
        return json.loads(cache.read_text(encoding="utf-8"))
    x0, y0, x1, y1 = lambert_bbox(frame)
    params = {
        "service": "WFS", "version": "2.0.0", "request": "GetFeature", "typeNames": type_name,
        "outputFormat": "application/json", "srsName": "EPSG:31370",
        "bbox": f"{x0:.1f},{y0:.1f},{x1:.1f},{y1:.1f},EPSG:31370", "count": str(count),
    }
    try:
        raw = http_get(f"{url}?{urllib.parse.urlencode(params)}", timeout=120)
        fc = json.loads(raw.decode("utf-8"))
    except Exception as exc:  # noqa: BLE001
        print(f"[area] {type_name}: {exc}")
        return None
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_bytes(raw)
    print(f"[area] {type_name}: {len(fc.get('features', []))} features")
    return fc


def fetch_nir(frame: Frame, cache: Path, mpp: float = 1.0) -> Path | None:
    if cache.is_file():
        return cache
    x0, y0, x1, y1 = lambert_bbox(frame, 0)
    size = int(round((x1 - x0) / mpp))
    params = {
        "SERVICE": "WMS", "VERSION": "1.1.1", "REQUEST": "GetMap", "LAYERS": "Ortho2024NirEo", "STYLES": "",
        "SRS": "EPSG:31370", "BBOX": f"{x0:.2f},{y0:.2f},{x1:.2f},{y1:.2f}", "WIDTH": str(size), "HEIGHT": str(size), "FORMAT": "image/png",
    }
    try:
        raw = http_get(f"{URBIS_GRID_WMS}?{urllib.parse.urlencode(params)}", timeout=120)
    except Exception as exc:  # noqa: BLE001
        print(f"[area] near-infrared orthophoto: {exc}")
        return None
    if not raw.startswith(b"\x89PNG"):
        print("[area] near-infrared orthophoto: not a PNG")
        return None
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_bytes(raw)
    return cache


OVERPASS_URLS = [
    "https://overpass-api.de/api/interpreter",
    "https://overpass.private.coffee/api/interpreter",
    "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
    "https://overpass.kumi.systems/api/interpreter",
]


def overpass(query: str) -> dict | None:
    """POST a query to the first Overpass mirror that answers with JSON (two rounds)."""
    import time

    body = urllib.parse.urlencode({"data": query}).encode()
    for attempt in range(2):
        for url in OVERPASS_URLS:
            try:
                req = urllib.request.Request(url, data=body, headers={"User-Agent": t3.USER_AGENT})
                with urllib.request.urlopen(req, timeout=300) as resp:
                    return json.loads(resp.read().decode("utf-8"))
            except Exception as exc:  # noqa: BLE001
                print(f"[area]   {url.split('/')[2]}: {str(exc)[:80]}")
        time.sleep(10 * (attempt + 1))
    return None


def fetch_osm(frame: Frame, cache: Path) -> Path | None:
    """Raw OpenStreetMap streets and point features with all their tags (Overpass, by bbox).

    The street-detail pass needs tags that the vector tiles and Overture drop: one-way,
    parking lanes, cycle pictograms, crossing markings, kerbs, traffic calming.
    Fetched as 2 x 2 tiles so each request stays small.
    """
    if cache.is_file():
        return cache
    corners = [frame.local_to_ll(x, z) for x in (-frame.half, frame.half) for z in (-frame.half, frame.half)]
    w, e = min(c[0] for c in corners), max(c[0] for c in corners)
    s_, n = min(c[1] for c in corners), max(c[1] for c in corners)
    # First choice: a Geofabrik extract kept in the cache (cache = <cache root>/<area>/osm.json).
    try:
        import osm_local  # noqa: PLC0415

        if osm_local.osm_for_bbox((w, s_, e, n), cache.parent.parent, cache):
            return cache
    except Exception as exc:  # noqa: BLE001
        print(f"[area] warning: local OpenStreetMap extract failed ({exc}); asking Overpass")
    elements: dict[tuple[str, int], dict] = {}
    for i in range(2):
        for j in range(2):
            bbox = f"{s_ + (n - s_) * j / 2:.6f},{w + (e - w) * i / 2:.6f},{s_ + (n - s_) * (j + 1) / 2:.6f},{w + (e - w) * (i + 1) / 2:.6f}"
            query = (
                f"[out:json][timeout:180];(way[highway]({bbox});way[barrier]({bbox});"
                f"node[highway]({bbox});node[amenity]({bbox});node[barrier]({bbox});node[natural=tree]({bbox});"
                f"node[tourism]({bbox});node[traffic_calming]({bbox});node[railway]({bbox});node[kerb]({bbox}););"
                "out body;>;out skel qt;"
            )
            print(f"[area] OpenStreetMap tile {i * 2 + j + 1}/4 ...")
            data = overpass(query)
            if data is None:
                print("[area] OpenStreetMap: no mirror answered; try again later")
                return None
            for el in data.get("elements", []):
                key = (el["type"], el["id"])
                if key not in elements or "tags" in el:
                    elements[key] = el
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps({"elements": list(elements.values())}), encoding="utf-8")
    print(f"[area] OpenStreetMap: {len(elements)} elements -> {cache}")
    return cache


# --------------------------------------------------------------------------- layers
def street_surfaces(fc: dict | None, frame: Frame) -> list[dict]:
    kinds = {"S": "asphalt", "I": "asphalt", "SW": "paving", "M": "island"}
    out = []
    for feat in (fc or {}).get("features", []):
        props = feat.get("properties") or {}
        geom = feat.get("geometry") or {}
        kind = kinds.get(props.get("TYPE"))
        if not kind or props.get("LVL") != 0 or geom.get("type") not in ("Polygon", "MultiPolygon"):
            continue
        for poly in [geom["coordinates"]] if geom["type"] == "Polygon" else geom["coordinates"]:
            rings = [[[r1(p[0] - frame.X0), r1(-(p[1] - frame.Y0))] for p in ring] for ring in poly]
            if len(rings[0]) >= 3:
                out.append({"kind": kind, "rings": rings})
    return out


def street_trees(fc: dict | None, frame: Frame) -> list[list[float]]:
    out = []
    seen = set()
    for feat in (fc or {}).get("features", []):
        props = feat.get("properties") or {}
        geom = feat.get("geometry") or {}
        if geom.get("type") != "Point" or props.get("status") not in (None, "en vie"):
            continue
        X, Y = geom["coordinates"][:2]
        x, z = frame.lambert_to_local(X, Y)
        key = (round(x), round(z))
        if not frame.inside(x, z) or key in seen:
            continue
        seen.add(key)
        h = float(props.get("hauteur") or 10)
        try:
            crown = float(props.get("crown_diam") or 0) / 2
        except ValueError:
            crown = 0
        r = crown if crown > 0.5 else max(1.5, h * 0.28)
        out.append([r1(x), r1(z), round(h, 1), round(r, 1), classify_tree_style(props.get("essence"), None, h)])
    return out


def cached_mobigis(frame: Frame) -> dict:
    feats = []
    for tx, ty in frame.tiles():
        p = t3.RAW_DIR / f"mobigis_{t3.ZOOM_CHUNK}_{tx}_{ty}.geojson"
        if p.is_file():
            try:
                feats.extend(json.loads(p.read_text(encoding="utf-8")).get("features", []))
            except Exception:  # noqa: BLE001
                pass
    return {"features": feats}


def ndvi_grid(frame: Frame, nir_png: Path | None, mpp: float = 2.0) -> dict | None:
    """NDVI on a regular local grid, packed as bytes (0..255 = -0.2..0.8)."""
    n = int(round(2 * frame.half / mpp))
    vals = bytearray(n * n)
    if nir_png:  # one image in Lambert, top = north
        w, h, rgb = decode_png_rgb(nir_png)
        span = 2 * frame.half

        def sample(x: float, z: float):
            px = int((x + frame.half) / span * w)
            py = int((z + frame.half) / span * h)
            if 0 <= px < w and 0 <= py < h:
                o = (py * w + px) * 3
                return rgb[o], rgb[o + 1]
            return None
    else:  # z14 tiles from the Tier-3 cache, in Web Mercator
        cache: dict[tuple[int, int], tuple[int, int, bytearray] | None] = {}

        def sample(x: float, z: float):
            mx, my = frame.local_to_merc(x, z)
            lon, lat = t3.merc_to_ll(mx, my)
            tx, ty = t3.ll_to_tile(lat, lon)
            if (tx, ty) not in cache:
                p = t3.RAW_DIR / f"nir_{t3.ZOOM_CHUNK}_{tx}_{ty}.png"
                cache[(tx, ty)] = decode_png_rgb(p) if p.is_file() else None
            img = cache[(tx, ty)]
            if not img:
                return None
            w, h, rgb = img
            mx_l, my_t, span, _ = t3.tile_merc_bounds(tx, ty)
            px = min(w - 1, int((mx - mx_l) / span * w))
            py = min(h - 1, int((my_t - my) / span * h))
            o = (py * w + px) * 3
            return rgb[o], rgb[o + 1]

    hits = 0
    for j in range(n):
        for i in range(n):
            s = sample(-frame.half + (i + 0.5) * mpp, -frame.half + (j + 0.5) * mpp)
            if s is None:
                continue
            nir, red = s
            v = (nir - red) / (nir + red + 1e-6)
            vals[j * n + i] = max(0, min(255, int(round((v + 0.2) / 1.0 * 255))))
            hits += 1
    if hits < n * n * 0.2:
        return None
    return {"w": n, "h": n, "b64": base64.b64encode(bytes(vals)).decode("ascii")}


def buildings(frame: Frame, gpkgs: list[Path], ground) -> tuple[dict | None, int]:
    x0, y0, x1, y1 = lambert_bbox(frame, 0)
    solids: dict[str, list[tuple[str, list]]] = {}
    for gpkg in gpkgs:
        con = sqlite3.connect(str(gpkg))
        rows = con.execute(
            """SELECT bf.BUSOLID_ID, bf.TYPE, bf.geom FROM BuildingFaces bf
               JOIN rtree_BuildingFaces_geom rt ON bf.id = rt.id
               WHERE rt.maxx >= ? AND rt.minx <= ? AND rt.maxy >= ? AND rt.miny <= ?""",
            (x0, x1, y0, y1),
        ).fetchall()
        con.close()
        for sid, ftype, blob in rows:
            solids.setdefault(f"{gpkg.stem}_{sid}", []).append((ftype, parse_gpkg_wkb_polygons(blob)))
    roof: list[int] = []
    wall: list[int] = []
    # Which solid (building) each triangle belongs to, and each solid's ground outline, so
    # merges can treat a building as a whole (e.g. hand a named one to a host map's landmark).
    roof_solid: list[int] = []
    wall_solid: list[int] = []
    outlines: list[list] = []
    kept = 0
    for faces in solids.values():
        pts = [p for _, polys in faces for poly in polys for ring in poly for p in ring]
        if not pts:
            continue
        cx = sum(p[0] for p in pts) / len(pts)
        cy = sum(p[1] for p in pts) / len(pts)
        lx, lz = frame.lambert_to_local(cx, cy)
        if not frame.inside(lx, lz):
            continue
        grounds = [p[2] for ft, polys in faces if ft == "GROUNDSURFACE" for poly in polys for ring in poly for p in ring]
        zmin = min(grounds) if grounds else min(p[2] for p in pts)
        lift = ground(lx, lz) - zmin
        idx = kept
        kept += 1
        outline = []
        for ft, polys in faces:
            if ft == "GROUNDSURFACE":
                for poly in polys:
                    if poly and len(poly[0]) >= 3:
                        outline.append([[r1(c) for c in frame.lambert_to_local(X, Y)] for X, Y, _ in poly[0]])
        outlines.append(outline)
        for ftype, polys in faces:
            if ftype == "GROUNDSURFACE":
                continue
            target = roof if ftype == "ROOFSURFACE" else wall
            owner = roof_solid if target is roof else wall_solid
            for poly in polys:
                for tri in triangulate_3d_polygon(poly):
                    owner.append(idx)
                    for X, Y, Z in tri:
                        x, z = frame.lambert_to_local(X, Y)
                        y = Z + lift - (0.6 if target is wall and Z <= zmin + 0.15 else 0.0)
                        target.extend((round(x / SCALE), round(y / SCALE), round(z / SCALE)))
    if not kept:
        return None, 0
    pack = lambda arr: base64.b64encode(struct.pack(f"<{len(arr)}h", *arr)).decode("ascii")  # noqa: E731
    pack32 = lambda arr: base64.b64encode(struct.pack(f"<{len(arr)}i", *arr)).decode("ascii")  # noqa: E731
    return {
        "scale": SCALE, "roof": pack(roof), "wall": pack(wall), "solids": kept, "triangles": (len(roof) + len(wall)) // 9,
        "roofSolid": pack32(roof_solid), "wallSolid": pack32(wall_solid), "outlines": outlines,
    }, kept


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("area", help=f"a known area ({', '.join(sorted(AREAS))}) or any id with --lat/--lon")
    ap.add_argument("--lat", type=float)
    ap.add_argument("--lon", type=float)
    ap.add_argument("--half", type=float, default=650.0)
    ap.add_argument("--label")
    ap.add_argument("--no-osm", action="store_true", help="skip raw OpenStreetMap (street_detail.cjs needs Node)")
    ap.add_argument("--fetch", action="store_true", help="download missing UrbIS/MobiGIS/orthophoto/OSM/tile data")
    ap.add_argument("--cache", type=Path, default=Path(".cache") / "city-areas", help="downloads and intermediate files")
    args = ap.parse_args()
    global DATA_URBIS
    DATA_URBIS = args.cache / "urbis"
    DATA_URBIS.mkdir(parents=True, exist_ok=True)
    t3.set_cache(args.cache)
    if args.lat is not None and args.lon is not None:
        if not in_region(args.lat, args.lon):
            print("[area] outside the Brussels-Capital Region: no UrbIS data here")
            return 3
        cfg = {"lat": args.lat, "lon": args.lon, "half": args.half, "label": args.label or args.area, "communes": None, "camera": [-260, 260, 420, 0, 0, 0]}
    elif args.area in AREAS:
        cfg = AREAS[args.area]
    else:
        ap.error("unknown area: give --lat and --lon")
    frame = Frame(cfg["lat"], cfg["lon"], cfg["half"])
    cache = args.cache / args.area
    offline = not args.fetch

    terrain, ground = build_terrain(frame, offline)
    feats = vector_features(frame, offline)

    gpkgs = []
    for nis in cfg["communes"] or []:
        p = DATA_URBIS / f"UrbISBuildings3D_{nis}.gpkg"
        if not p.is_file() and args.fetch:
            p = fetch_urbis_3d(nis) or p
        if p.is_file():
            gpkgs.append(p)
    if cfg["communes"] is None:
        gpkgs = communes_for(frame, args.fetch)
    surf_fc = fetch_wfs(URBIS_VEC_WFS, "urbisvector:StreetSurfaces", frame, cache / "street_surfaces.geojson") if args.fetch or (cache / "street_surfaces.geojson").is_file() else None
    tree_fc = fetch_wfs(MOBIGIS_WFS, "bm_public_space:trees", frame, cache / "trees.geojson") if args.fetch or (cache / "trees.geojson").is_file() else None
    nir = fetch_nir(frame, cache / "nir_2024.png") if args.fetch or (cache / "nir_2024.png").is_file() else None
    if args.fetch and not args.no_osm:
        fetch_osm(frame, cache / "osm.json")

    bld, solids = buildings(frame, gpkgs, ground) if gpkgs else (None, 0)
    surfaces = street_surfaces(surf_fc, frame)
    trees = street_trees(tree_fc if tree_fc else cached_mobigis(frame), frame)
    veg = ndvi_grid(frame, nir)

    payload = {
        "name": args.area,
        "label": cfg["label"],
        "bounds": [-frame.half, frame.half, -frame.half, frame.half],
        "camera": cfg["camera"],
        "terrain": terrain,
        "buildings": bld,
        "surfaces": surfaces,
        "trees": trees,
        "vegetation": veg,
        "sources": {"urbis3d": [p.name for p in gpkgs], "street_surfaces": bool(surfaces), "nir": "area" if nir else "tiles" if veg else None},
        **feats,
    }
    out = cache / "local.json"
    cache.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    print(
        f"[area] {cfg['label']}: {solids} buildings, {len(surfaces)} street surfaces, {len(feats['roads'])} road lines, "
        f"{len(trees)} street trees, vegetation={'yes' if veg else 'no'} -> {out} ({out.stat().st_size / 1e6:.1f} MB)"
    )
    if not gpkgs:
        print("[area] no UrbIS 3D buildings yet: run again with --fetch on a normal internet connection")
        return 3
    return 0


if __name__ == "__main__":
    sys.exit(main())
