#!/usr/bin/env python3
"""Build a city area for the 3D city map from worldwide open data, for any place on Earth.

Writes <out>/<name>.json and lists it in <out>/index.json, which the WanderGrid server serves to the 3D city map
(see README.md). Positions are metres around the area's centre (x east, z south, y up).

Sources (all global, all fetched by bounding box only):
  * Overture Maps (buildings, building parts, roads and paths, land use, land, water,
    street furniture), which merges OpenStreetMap with machine-detected footprints.
  * Meta / WRI global canopy height map, 1 m (trees where OpenStreetMap has none).
  * Terrarium elevation tiles (AWS open data).

Buildings without a mapped height get an estimate from their floor count, type and
footprint size (Overture has real heights for only a small share of buildings), so
heights outside well-mapped cities are approximate.

Needs: pip install -r tools/city-areas/requirements.txt
Usage:  python3 tools/city-areas/world.py palace_world
        python3 tools/city-areas/world.py eiffel --lat 48.8584 --lon 2.2945 --half 600 --label "Eiffel Tower"
Only build public places: never an area named after or centred on someone's home.
"""

from __future__ import annotations

import argparse
import base64
import hashlib
import io
import json
import math
import os
import re
import shutil
import struct
import subprocess
import sys
import urllib.parse
import urllib.request
from pathlib import Path

import numpy as np
import pyarrow.compute as pc
import pyarrow.dataset as ds
import pyarrow.fs as pafs
import shapely
import shapely.ops
import shapely.prepared
from PIL import Image
from shapely import wkb
from shapely.geometry import LineString, MultiPolygon, Point, Polygon

import sources  # noqa: E402  (tools/city-areas/sources.py)

OVERTURE_BUCKET = "overturemaps-us-west-2"
OVERTURE_RELEASE = "2026-11-18.0"
CHM_URL = "https://dataforgood-fb-data.s3.amazonaws.com/forests/v1/alsgedi_global_v6_float/chm/{qk}.tif"
DEM_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"
R_EARTH = 6378137.0
SCALE = 0.05  # metres per Int16 step in the packed building arrays

PLACES = {
    "palace_world": {"label": "Royal Palace (world data)", "lat": 50.8418, "lon": 4.3622, "half": 700.0, "camera": [-260, 260, 420, 0, 0, 0]},
}

ROAD_WIDTH = {
    "motorway": 16, "trunk": 14, "primary": 12, "secondary": 10, "tertiary": 8, "residential": 6.5,
    "living_street": 5.5, "unclassified": 6, "unknown": 6, "service": 4, "track": 3,
}
PATH_WIDTH = {"footway": 2.0, "sidewalk": 2.0, "crosswalk": 2.0, "cycleway": 2.2, "path": 1.6, "pedestrian": 4.0, "bridleway": 2.0, "steps": 2.2}
# Overture infrastructure class (OpenStreetMap tags underneath) -> street furniture model in the 3D city map.
FURNITURE = {
    "bench": "bench", "waste_basket": "waste_basket", "bollard": "bollard", "bicycle_parking": "bicycle_parking",
    "recycling": "recycling", "bicycle_rental": "bicycle_rental", "drinking_water": "drinking_water",
    "artwork": "artwork", "information": "info_board", "gate": "gate", "vending_machine": "vending_machine",
    "fire_hydrant": "fire_hydrant", "post_box": "post_box", "toilets": "toilets", "charging_station": "charging_station",
    "fountain": "fountain", "planter": "planter", "block": "block", "lift_gate": "lift_gate", "picnic_table": "picnic_table",
    "telephone": "telephone", "advertising": "advertising_column", "bicycle_repair_station": "bicycle_repair_station",
}
# Signs and signals stand at the kerb, facing the traffic they control.
ROADSIDE = {"traffic_signals": "traffic_signals", "stop": "stop_sign"}
# Bumped when areas gain data the map draws: the builder rebuilds areas of an older format.
AREA_FORMAT = 7
# Carriageways that get a pavement band on both sides when OpenStreetMap maps no separate sidewalk.
URBAN_ROADS = {"residential", "living_street", "unclassified", "tertiary", "secondary", "primary", "trunk"}
SIDEWALK_BAND = 2.4

LANDMARK_SUBTYPES = {"civic", "religious", "entertainment", "education", "medical", "transportation"}
LANDMARK_CLASSES = {
    "church", "cathedral", "chapel", "mosque", "synagogue", "temple", "shrine", "monastery", "palace", "castle",
    "museum", "government", "public", "civic", "university", "college", "train_station", "transportation", "stadium",
    "grandstand", "hospital", "school", "fire_station", "library", "theatre", "townhall", "bell_tower", "tower",
}
LANDMARK_WORDS = re.compile(
    r"palais|palace|paleis|palazzo|palacio|museum|mus[eé]e|museo|[eé]glise|church|kerk|kirche|cathedral|cath[eé]drale|"
    r"kathedraal|basilica|basilique|castle|ch[aâ]teau|kasteel|schloss|th[eé][aâ]tre|theater|opera|town hall|"
    r"h[oô]tel de ville|stadhuis|rathaus|biblioth|library|academ|parliament|parlement|parlament|gare |station|"
    r"synagog|mosque|mosqu[eé]e|temple|chapel|chapelle|kapel|abbey|abbaye|monument|conservatoire|university|universit",
    re.I,
)
# Default heights (m) when a building has neither height nor floors.
CLASS_HEIGHT = {
    "house": 8, "detached": 8, "semidetached_house": 8, "terrace": 10, "bungalow": 4.5, "residential": 13, "apartments": 16,
    "garage": 3, "garages": 3, "shed": 2.6, "carport": 2.6, "hut": 3, "roof": 4, "kiosk": 3,
    "commercial": 14, "office": 18, "retail": 9, "industrial": 9, "warehouse": 9, "service": 4,
    "church": 20, "cathedral": 30, "chapel": 9, "mosque": 14, "synagogue": 16, "temple": 12,
    "school": 12, "university": 16, "college": 14, "hospital": 18, "public": 15, "civic": 15,
    "government": 18, "hotel": 20, "train_station": 15, "museum": 16, "palace": 20,
}
LANDMARK_HEIGHT = 18  # named landmark of unknown type


def is_landmark(r: dict) -> bool:
    name = (r.get("names") or {}).get("primary") or ""
    return (
        r.get("subtype") in LANDMARK_SUBTYPES
        or (r.get("class") or "") in LANDMARK_CLASSES
        or bool(name and LANDMARK_WORDS.search(name))
    )


def tags_of(r: dict) -> dict:
    """OpenStreetMap tags Overture keeps in source_tags (a map, or a list of pairs once cached)."""
    t = r.get("source_tags")
    if isinstance(t, dict):
        return t
    if isinstance(t, list):
        return {k: v for k, v in (p for p in t if isinstance(p, (list, tuple)) and len(p) == 2)}
    return {}


def road_width(r: dict) -> float:
    """Carriageway width: a mapped width when it is plausible, else a default per road class."""
    for w in r.get("width_rules") or []:
        v = w.get("value") if isinstance(w, dict) else None
        if isinstance(v, (int, float)) and 2.5 <= v <= 40 and not w.get("between"):
            return float(v)
    return float(ROAD_WIDTH.get(r.get("class"), 6))


# --------------------------------------------------------------------------- frame
class Frame:
    """Local metres around a centre (x east, z south), via Web Mercator scaled by cos(lat0)."""

    def __init__(self, lat: float, lon: float, half: float):
        self.lat, self.lon, self.half = lat, lon, half
        self.k = math.cos(math.radians(lat))
        self.mx0, self.my0 = self.ll_to_merc(lon, lat)

    @staticmethod
    def ll_to_merc(lon: float, lat: float) -> tuple[float, float]:
        return R_EARTH * math.radians(lon), R_EARTH * math.log(math.tan(math.pi / 4 + math.radians(lat) / 2))

    def merc_to_local(self, mx, my):
        return (mx - self.mx0) * self.k, -(my - self.my0) * self.k

    def local_to_merc(self, x, z):
        return self.mx0 + x / self.k, self.my0 - z / self.k

    def ll_to_local(self, lon, lat):
        mx = R_EARTH * np.radians(lon)
        my = R_EARTH * np.log(np.tan(np.pi / 4 + np.radians(lat) / 2))
        return self.merc_to_local(mx, my)

    def bbox_ll(self, pad: float = 30.0) -> tuple[float, float, float, float]:
        h = self.half + pad
        corners = [self.local_to_merc(sx * h, sz * h) for sx in (-1, 1) for sz in (-1, 1)]
        lons = [math.degrees(mx / R_EARTH) for mx, _ in corners]
        lats = [math.degrees(2 * math.atan(math.exp(my / R_EARTH)) - math.pi / 2) for _, my in corners]
        return min(lons), min(lats), max(lons), max(lats)

    def inside(self, x: float, z: float, pad: float = 0.0) -> bool:
        return -self.half - pad <= x <= self.half + pad and -self.half - pad <= z <= self.half + pad


def to_local_geom(frame: Frame, geom):
    """Transform a lon/lat shapely geometry into local metres."""

    def tf(coords):
        x, z = frame.ll_to_local(coords[:, 0], coords[:, 1])
        return np.column_stack([x, z])

    return shapely.transform(geom, tf)


def r1(v: float) -> float:
    return round(float(v), 1)


def ring_list(poly: Polygon) -> list:
    return [[[r1(x), r1(z)] for x, z in poly.exterior.coords[:-1]]] + [[[r1(x), r1(z)] for x, z in i.coords[:-1]] for i in poly.interiors]


def polygons(geom):
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, Polygon):
        return [geom]
    if isinstance(geom, MultiPolygon):
        return list(geom.geoms)
    return [g for g in getattr(geom, "geoms", []) if isinstance(g, Polygon)]


def lines(geom):
    if geom is None or geom.is_empty:
        return []
    if isinstance(geom, LineString):
        return [geom]
    return [g for g in getattr(geom, "geoms", []) if isinstance(g, LineString)]


def jitter(key: str, lo: float, hi: float) -> float:
    h = int(hashlib.md5(key.encode()).hexdigest()[:8], 16) / 0xFFFFFFFF
    return lo + (hi - lo) * h


# --------------------------------------------------------------------------- network
def proxy_parts():
    p = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    return urllib.parse.urlparse(p) if p else None


def http_get(url: str) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": sources.USER_AGENT})
    with urllib.request.urlopen(req, timeout=60) as r:
        return r.read()


def overture(frame: Frame, theme: str, typ: str, columns=None):
    p = proxy_parts()
    kw = {"proxy_options": {"scheme": p.scheme, "host": p.hostname, "port": p.port}} if p else {}
    s3 = pafs.S3FileSystem(anonymous=True, region="us-west-2", **kw)
    x0, y0, x1, y1 = frame.bbox_ll()
    flt = (pc.field("bbox", "xmax") > x0) & (pc.field("bbox", "xmin") < x1) & (pc.field("bbox", "ymax") > y0) & (pc.field("bbox", "ymin") < y1)
    d = ds.dataset(f"{OVERTURE_BUCKET}/release/{OVERTURE_RELEASE}/theme={theme}/type={typ}/", filesystem=s3, format="parquet")
    cols = [c for c in (columns or d.schema.names) if c in d.schema.names]
    rows = d.to_table(filter=flt, columns=cols).to_pylist()
    for r in rows:
        r["geom"] = to_local_geom(frame, wkb.loads(r.pop("geometry")))
    print(f"[world] overture {typ}: {len(rows)}", flush=True)
    return rows


def cached(cache: Path, name: str, fn):
    """Small pickle-free cache: rows are re-fetched unless a .wkb.json copy exists."""
    path = cache / f"{name}.json"
    if path.is_file():
        rows = json.loads(path.read_text())
        for r in rows:
            r["geom"] = wkb.loads(bytes.fromhex(r["geom"]))
        return rows
    rows = fn()
    cache.mkdir(parents=True, exist_ok=True)

    def enc(v):
        if isinstance(v, (bytes, bytearray)):
            return None
        return v

    out = []
    for r in rows:
        o = {k: enc(v) for k, v in r.items() if k not in ("geom", "sources", "bbox", "version")}
        o["geom"] = shapely.to_wkb(r["geom"], hex=True)
        out.append(o)
    path.write_text(json.dumps(out, default=str))
    return rows


# --------------------------------------------------------------------------- terrain
def build_terrain(frame: Frame, step: float = 10.0, z: int = 14):
    tiles: dict = {}

    def elev(x, zz):
        mx, my = frame.local_to_merc(x, zz)
        n = 2**z
        fx = (mx + math.pi * R_EARTH) / (2 * math.pi * R_EARTH) * n
        fy = (math.pi * R_EARTH - my) / (2 * math.pi * R_EARTH) * n
        tx, ty = int(fx), int(fy)
        if (tx, ty) not in tiles:
            img = np.asarray(Image.open(io.BytesIO(http_get(DEM_URL.format(z=z, x=tx, y=ty)))).convert("RGB"), dtype=np.float64)
            tiles[(tx, ty)] = img[..., 0] * 256 + img[..., 1] + img[..., 2] / 256 - 32768
        e = tiles[(tx, ty)]
        px, py = (fx - tx) * 255, (fy - ty) * 255
        i, j = int(px), int(py)
        i1, j1 = min(i + 1, 255), min(j + 1, 255)
        u, v = px - i, py - j
        return (e[j, i] * (1 - u) + e[j, i1] * u) * (1 - v) + (e[j1, i] * (1 - u) + e[j1, i1] * u) * v

    n = int(round(2 * frame.half / step)) + 1
    base = elev(0.0, 0.0)
    heights = [round(elev(-frame.half + i * step, -frame.half + j * step) - base, 2) for j in range(n) for i in range(n)]
    H = np.array(heights).reshape(n, n)

    def sample(x: float, zz: float) -> float:
        fx = min(n - 1.0001, max(0.0, (x + frame.half) / step))
        fz = min(n - 1.0001, max(0.0, (zz + frame.half) / step))
        ix, iz = int(fx), int(fz)
        tx, tz = fx - ix, fz - iz
        a = H[iz, ix] * (1 - tx) + H[iz, ix + 1] * tx
        b = H[iz + 1, ix] * (1 - tx) + H[iz + 1, ix + 1] * tx
        return float(a * (1 - tz) + b * tz)

    return {"x_min": -frame.half, "z_min": -frame.half, "step": step, "cols": n, "rows": n, "heights": heights}, sample


# --------------------------------------------------------------------------- buildings
class Mesh:
    def __init__(self):
        self.roof: list[int] = []
        self.wall: list[int] = []

    def tri(self, target, a, b, c):
        for x, y, z in (a, b, c):
            target.extend((round(x / SCALE), round(y / SCALE), round(z / SCALE)))

    def quad(self, target, a, b, c, d):
        self.tri(target, a, b, c)
        self.tri(target, a, c, d)


def estimate_height(r: dict, area: float) -> tuple[float, bool]:
    """Wall-top height above ground and whether it was measured."""
    h, floors = r.get("height"), r.get("num_floors")
    if h:
        return float(h), True
    if floors:
        return float(floors) * 3.2 + 0.8, True
    cls = r.get("class") or ""
    if cls in CLASS_HEIGHT:
        base = CLASS_HEIGHT[cls]
    elif r.get("_landmark"):
        base = LANDMARK_HEIGHT
    elif area < 25:
        base = 3
    elif area < 70:
        base = 6
    elif area < 250:
        base = 12
    else:
        base = 15
    return base * jitter(r.get("id", ""), 0.85, 1.15), False


def roof_height_for(r: dict, poly: Polygon, shape: str) -> float:
    if r.get("roof_height"):
        return float(r["roof_height"])
    if shape in ("flat", ""):
        return 0.0
    rect = poly.minimum_rotated_rectangle
    xs = list(rect.exterior.coords)
    w = min(math.dist(xs[0], xs[1]), math.dist(xs[1], xs[2]))
    if shape == "dome":
        return min(w * 0.45, 25)
    if shape == "mansard":
        return 3.0
    if shape == "onion":
        return min(w * 0.8, 20)
    if r.get("roof_shape"):
        return min(w * 0.35, 9)  # about 35 degrees on half the width
    return min(w * 0.3, 5.5)  # guessed: a modest pitch


def add_walls(mesh: Mesh, ring, y0: float, y1: float):
    pts = list(ring.coords)
    for (ax, az), (bx, bz) in zip(pts, pts[1:]):
        mesh.quad(mesh.wall, (ax, y0, az), (bx, y0, bz), (bx, y1, bz), (ax, y1, az))


def flat_cap(mesh: Mesh, poly: Polygon, y: float):
    for t in shapely.constrained_delaunay_triangles(poly).geoms:
        c = list(t.exterior.coords)[:3]
        a, b, d = ((p[0], y, p[1]) for p in c)
        # Wind counter-clockwise seen from above (normal up).
        cross = (b[0] - a[0]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[0] - a[0])
        mesh.tri(mesh.roof, a, d, b) if cross > 0 else mesh.tri(mesh.roof, a, b, d)


def scaled_roof(mesh: Mesh, poly: Polygon, y0: float, rh: float, shape: str):
    """Pyramidal, dome and onion roofs as rings shrunk towards the centroid."""
    c = poly.centroid
    ring = list(poly.exterior.coords)
    if shape == "pyramidal":
        prof = [(1.0, 0.0), (0.0, 1.0)]
    elif shape == "onion":
        prof = [(1.0, 0.0), (1.15, 0.25), (1.0, 0.45), (0.6, 0.7), (0.2, 0.9), (0.0, 1.0)]
    else:  # dome
        prof = [(math.cos(a), math.sin(a)) for a in np.linspace(0, math.pi / 2, 7)]
    for (s0, h0), (s1, h1) in zip(prof, prof[1:]):
        for (ax, az), (bx, bz) in zip(ring, ring[1:]):
            p = lambda x, z, s, h: (c.x + (x - c.x) * s, y0 + rh * h, c.y + (z - c.y) * s)  # noqa: E731
            a0, b0, a1, b1 = p(ax, az, s0, h0), p(bx, bz, s0, h0), p(ax, az, s1, h1), p(bx, bz, s1, h1)
            if s1 < 1e-6:
                mesh.tri(mesh.roof, a0, b0, a1)
            else:
                mesh.quad(mesh.roof, a0, b0, b1, a1)


def gabled_roof(mesh: Mesh, poly: Polygon, y0: float, rh: float, hipped: bool, direction=None):
    """Gabled or hipped roof over the footprint's minimum rotated rectangle."""
    rect = list(poly.minimum_rotated_rectangle.exterior.coords)[:4]
    e0 = (rect[1][0] - rect[0][0], rect[1][1] - rect[0][1])
    e1 = (rect[2][0] - rect[1][0], rect[2][1] - rect[1][1])
    long_e, short_e = (e0, e1) if math.hypot(*e0) >= math.hypot(*e1) else (e1, e0)
    L, W = math.hypot(*long_e), math.hypot(*short_e)
    ux, uz = long_e[0] / L, long_e[1] / L
    vx, vz = -uz, ux
    c = poly.minimum_rotated_rectangle.centroid
    inset = min(W / 2, L / 2 * 0.9) if hipped else 0.0

    def P(u, v, h):
        return (c.x + ux * u + vx * v, y0 + h, c.y + uz * u + vz * v)

    a, b = -L / 2, L / 2
    r0, r1_ = P(a + inset, 0, rh), P(b - inset, 0, rh)
    c00, c10, c11, c01 = P(a, -W / 2, 0), P(b, -W / 2, 0), P(b, W / 2, 0), P(a, W / 2, 0)
    mesh.quad(mesh.roof, c00, c10, r1_, r0)
    mesh.quad(mesh.roof, c11, c01, r0, r1_)
    if hipped:
        mesh.tri(mesh.roof, c10, c11, r1_)
        mesh.tri(mesh.roof, c01, c00, r0)
    else:  # gable end walls
        mesh.tri(mesh.wall, c10, c11, r1_)
        mesh.tri(mesh.wall, c01, c00, r0)


def mansard_roof(mesh: Mesh, poly: Polygon, y0: float, inset: float, rh: float):
    """Sloped band from the eaves to an inset flat top: a hipped/mansard look for any footprint."""
    inner = poly.buffer(-inset, join_style="mitre", mitre_limit=2.0)
    inner = max(polygons(inner), key=lambda p: p.area, default=None)
    if inner is None or inner.area < 4:
        scaled_roof(mesh, Polygon(poly.exterior), y0, rh, "pyramidal")
        return
    band = shapely.make_valid(poly.difference(inner))
    edge = inner.boundary
    for t in shapely.constrained_delaunay_triangles(band).geoms:
        c = list(t.exterior.coords)[:3]
        if not band.buffer(0.01).contains(t.centroid):
            continue
        vs = [(x, y0 + (rh if edge.distance(Point(x, z)) < 0.05 else 0.0), z) for x, z in c]
        a, b, d = vs
        cross = (b[0] - a[0]) * (d[2] - a[2]) - (b[2] - a[2]) * (d[0] - a[0])
        mesh.tri(mesh.roof, a, d, b) if cross > 0 else mesh.tri(mesh.roof, a, b, d)
    flat_cap(mesh, inner, y0 + rh)


def is_rectangular(poly: Polygon) -> bool:
    return poly.area / max(poly.minimum_rotated_rectangle.area, 1e-6) > 0.82


# Houses without a mapped roof get a pitched one (Samer's choice, 2026-12-05): outside Brussels the open data has
# roof shapes for very few buildings, and flat boxes read as offices. Only house-sized, low, unnamed buildings.
HOUSE_CLASSES = {"house", "detached", "semidetached_house", "terrace", "residential", "bungalow", "apartments", "farm", "cabin", "hut"}


def guess_roof(r: dict, poly: Polygon, wall_top: float) -> str | None:
    """A likely roof shape for a house whose roof is not mapped, or None to keep it flat."""
    cls = r.get("class") or ""
    if (r.get("names") or {}).get("primary") or r.get("_landmark") or r.get("is_underground"):
        return None
    if cls and cls not in HOUSE_CLASSES:
        return None
    if not (30 <= poly.area <= 400) or wall_top > 16:
        return None
    if not is_rectangular(poly):
        return "pyramidal" if poly.area <= 200 else None
    rect = list(poly.minimum_rotated_rectangle.exterior.coords)
    a, b = math.dist(rect[0], rect[1]), math.dist(rect[1], rect[2])
    # Square-ish footprints get hipped roofs, long ones gabled; which one is stable per building.
    if max(a, b) / max(1e-6, min(a, b)) < 1.35:
        return "hipped"
    return "gabled" if jitter(str(r.get("id")) + "roof", 0, 1) < 0.6 else "hipped"


def buildings(frame: Frame, rows: list, parts: list, ground) -> tuple[list, dict]:
    meshes: dict[str, Mesh] = {}
    stats = {"buildings": 0, "parts": 0, "measured": 0, "estimated": 0, "shaped_roofs": 0, "guessed_roofs": 0}
    with_parts = {p.get("building_id") for p in parts}
    by_id = {r.get("id"): r for r in rows}

    def emit(r: dict, is_part: bool, gz: float | None = None):
        # Plain extrusions only. Buildings with a name go to a separate "named" set so a
        # host map with its own landmark models (the Mapbox hybrid view) can drop them.
        owner = by_id.get(r.get("building_id")) if is_part else r
        r["_landmark"] = is_landmark(owner or r)
        named = bool(((owner or r).get("names") or {}).get("primary"))
        mesh = meshes.setdefault(named, Mesh())
        for poly in polygons(r["geom"]):
            poly = shapely.make_valid(poly.simplify(0.05))
            for poly in polygons(poly):
                if poly.area < 4:
                    continue
                c = poly.centroid
                if not frame.inside(c.x, c.y):
                    continue
                top, measured = estimate_height(r, poly.area)
                stats["measured" if measured else "estimated"] += 1
                shape = (r.get("roof_shape") or "").lower() or "flat"
                guessed = guess_roof(r, poly, top) if not r.get("roof_shape") else None
                if guessed:
                    shape = guessed
                    stats["guessed_roofs"] += 1
                rh = roof_height_for(r, poly, shape)
                if r.get("height"):
                    top -= rh  # Overture height includes the roof
                g = gz if gz is not None else min(ground(x, z) for x, z in poly.exterior.coords)
                y_min = g + float(r.get("min_height") or 0)
                y_top = g + max(top, float(r.get("min_height") or 0) + 0.5)
                ext = shapely.geometry.polygon.orient(poly, 1.0)
                add_walls(mesh, ext.exterior, y_min - (0.6 if not r.get("min_height") else 0), y_top)
                for hole in ext.interiors:
                    add_walls(mesh, hole, y_min - 0.6, y_top)
                if shape == "mansard":
                    w = min(math.dist(*list(ext.minimum_rotated_rectangle.exterior.coords)[0:2]), math.dist(*list(ext.minimum_rotated_rectangle.exterior.coords)[1:3]))
                    inset = max(1.2, min(4.0, w * 0.22))
                    mansard_roof(mesh, ext, y_top, inset, inset * 0.9)
                    stats["shaped_roofs"] += 1
                elif rh > 0.3 and shape in ("pyramidal", "dome", "onion"):
                    scaled_roof(mesh, Polygon(ext.exterior), y_top, rh, shape)
                    stats["shaped_roofs"] += 1
                elif rh > 0.3 and shape in ("gabled", "hipped", "half_hipped", "gambrel", "mansard", "skillion") and is_rectangular(ext):
                    gabled_roof(mesh, ext, y_top, rh, hipped=shape not in ("gabled", "skillion"))
                    stats["shaped_roofs"] += 1
                else:
                    flat_cap(mesh, ext, y_top)
                stats["parts" if is_part else "buildings"] += 1

    bases: dict[str, float] = {}
    for r in rows:
        if r.get("is_underground"):
            continue
        if r.get("id") in with_parts:
            g = r["geom"]
            if not g.is_empty:
                bases[r["id"]] = min(ground(x, z) for p in polygons(g) for x, z in p.exterior.coords)
            continue
        emit(r, False)
    for p in parts:
        if not p.get("is_underground"):
            emit(p, True, bases.get(p.get("building_id")))
    pack = lambda arr: base64.b64encode(struct.pack(f"<{len(arr)}h", *arr)).decode("ascii")  # noqa: E731
    sets = [
        {"kind": "plain", "scale": SCALE, "roof": pack(m.roof), "wall": pack(m.wall), "triangles": (len(m.roof) + len(m.wall)) // 9, **({"named": True} if named else {})}
        for named, m in meshes.items()
        if m.roof
    ]
    return sets, stats


# --------------------------------------------------------------------------- ground
def ground_features(frame: Frame, land_use, land, water, segments, infra):
    out = {k: [] for k in ("lawns", "parks", "woods", "water", "plazas", "pitches", "roads", "paths", "steps", "trams", "streams", "fences", "furniture", "lamps", "stops", "shelters", "crossings", "giveWays", "kerbs", "parkingBays", "landmarks")}

    def add_polys(key, geom, wrap=False):
        for p in polygons(geom):
            if p.intersects(Polygon([(-frame.half - 50, -frame.half - 50), (frame.half + 50, -frame.half - 50), (frame.half + 50, frame.half + 50), (-frame.half - 50, frame.half + 50)])):
                out[key].append({"rings": ring_list(p)} if wrap else ring_list(p))

    def pts(line):
        return [[r1(x), r1(z)] for x, z in line.coords]

    for r in land_use:
        sub, cls = r.get("subtype"), r.get("class")
        if sub == "park" or cls in ("park", "dog_park"):
            add_polys("parks", r["geom"])
            name = ((r.get("names") or {}).get("primary"))
            if name and polygons(r["geom"]):
                c = max(polygons(r["geom"]), key=lambda p: p.area).representative_point()
                if frame.inside(c.x, c.y):
                    out["landmarks"].append({"name": name, "x": r1(c.x), "z": r1(c.y)})
        elif cls in ("grass", "garden", "flowerbed", "cemetery", "meadow", "village_green", "recreation_ground", "golf_course"):
            add_polys("lawns", r["geom"])
        elif cls in ("pitch", "playground", "stadium", "track"):
            add_polys("pitches", r["geom"], wrap=True)
        elif sub == "pedestrian" or cls in ("plaza", "pedestrian"):
            add_polys("plazas", r["geom"])
        elif cls in ("forest", "wood"):
            add_polys("woods", r["geom"])
    for r in land:
        sub = r.get("subtype")
        if sub == "forest":
            add_polys("woods", r["geom"])
        elif sub in ("grass", "shrub", "wetland", "meadow"):
            add_polys("lawns", r["geom"])
    for r in water:
        if r.get("class") == "swimming_pool":
            continue
        add_polys("water", r["geom"])
        for ln in lines(r["geom"]):
            out["streams"].append({"points": pts(ln), "width": 2.5})
    road_lines = []
    for r in segments:
        sub, cls = r.get("subtype"), r.get("class")
        for ln in lines(r["geom"]):
            if not any(frame.inside(x, z, 30) for x, z in ln.coords):
                continue
            if sub == "rail":
                if cls == "tram":
                    out["trams"].append({"points": pts(ln)})
                continue
            if sub != "road":
                continue
            # Skip tunnels: Overture flags them per range in road_flags.
            flags = r.get("road_flags") or []
            if any("is_tunnel" in (f.get("values") or []) and not f.get("between") for f in flags):
                continue
            if cls in ROAD_WIDTH:
                w = road_width(r)
                out["roads"].append({"points": pts(ln), "width": w, "cls": cls})
                road_lines.append((ln, w))
            elif cls == "steps":
                out["steps"].append({"points": pts(ln), "width": 2.2, "material": ""})
            elif cls in PATH_WIDTH:
                out["paths"].append({"points": pts(ln), "width": PATH_WIDTH[cls], "material": ""})
    tree_idx = shapely.STRtree([ln for ln, _ in road_lines]) if road_lines else None

    def nearest_road(x, z):
        if tree_idx is None:
            return None
        i = tree_idx.nearest(Point(x, z))
        ln, w = road_lines[i]
        d = ln.project(Point(x, z))
        p0, p1 = ln.interpolate(max(0, d - 2)), ln.interpolate(min(ln.length, d + 2))
        ang = math.atan2(p1.y - p0.y, p1.x - p0.x)
        return ln, w, ang, ln.distance(Point(x, z))

    def roadside(x, z, near, side=1.0, extra=0.7):
        """A point at the kerb beside (x, z) on its road, to the right of travel (side=-1: left)."""
        _, w, ang, d = near
        nx, nz = -math.sin(ang), math.cos(ang)
        off = max(0.0, w / 2 + extra - d) * side
        return [r1(x + nx * off), r1(z + nz * off)]

    for r in infra:
        sub, cls = r.get("subtype"), r.get("class")
        g = r["geom"]
        tags = tags_of(r)
        if sub == "barrier" and cls in ("fence", "wall", "hedge", "retaining_wall", "city_wall"):
            for ln in lines(g) + [p.exterior for p in polygons(g)]:
                out["fences"].append({"points": pts(ln), "kind": cls, "height": {"hedge": 1.1, "wall": 1.8, "retaining_wall": 1.0, "city_wall": 4.0}.get(cls, 1.3)})
            continue
        if cls == "fountain" and polygons(g):
            add_polys("water", g)
            continue
        if cls == "parking_space":
            for poly in polygons(g):
                c = poly.centroid
                if not frame.inside(c.x, c.y):
                    continue
                rect = poly.minimum_rotated_rectangle
                xs = list(rect.exterior.coords)[:3] if isinstance(rect, Polygon) else []
                if len(xs) < 3:
                    continue
                e1 = math.hypot(xs[1][0] - xs[0][0], xs[1][1] - xs[0][1])
                e2 = math.hypot(xs[2][0] - xs[1][0], xs[2][1] - xs[1][1])
                (ax, az), (bx, bz) = (xs[0], xs[1]) if e1 >= e2 else (xs[1], xs[2])
                length, width = max(e1, e2), min(e1, e2)
                if 3.5 <= length <= 8 and 1.6 <= width <= 3.5:
                    out["parkingBays"].append({"point": [r1(c.x), r1(c.y)], "angle": round(math.atan2(bz - az, bx - ax), 3), "length": r1(length), "width": r1(width)})
            continue
        if not isinstance(g, Point) or not frame.inside(g.x, g.y):
            continue
        x, z = r1(g.x), r1(g.y)
        near = nearest_road(x, z)
        angle = round(near[2], 3) if near else 0
        if cls == "street_lamp":
            out["lamps"].append([x, z])
        elif cls == "bus_stop":
            out["stops"].append({"point": [x, z], "angle": angle})
            if tags.get("shelter") == "yes" and near:
                # The shelter stands behind the stop, on the side away from the road.
                q = near[0].interpolate(near[0].project(Point(x, z)))
                dx, dz = x - q.x, z - q.y
                d = math.hypot(dx, dz) or 1.0
                out["shelters"].append({"point": [r1(x + dx / d * 1.6), r1(z + dz / d * 1.6)], "angle": angle, "length": 4.0, "width": 1.4})
        elif cls == "crossing":
            kind = tags.get("crossing") or tags.get("crossing:markings") or ""
            if near and near[3] < 3 and kind not in ("unmarked", "no", "informal"):
                _, w, ang, _ = near
                nx, nz = -math.sin(ang), math.cos(ang)
                h = w / 2
                out["crossings"].append({"a": [r1(x - nx * h), r1(z - nz * h)], "b": [r1(x + nx * h), r1(z + nz * h)], "zebra": True})
        elif cls == "give_way":
            if near and near[3] < 4:
                _, w, ang, _ = near
                nx, nz = -math.sin(ang), math.cos(ang)
                s = w / 2 + 0.8
                out["giveWays"].append({"point": [x, z], "angle": round(ang, 3), "signPoint": [r1(x + nx * s), r1(z + nz * s)]})
        elif cls in ROADSIDE:
            if near and near[3] < 6:
                back = (tags.get("traffic_signals:direction") or tags.get("direction")) == "backward"
                face = near[2] + (0 if back else math.pi)
                out["furniture"].append({"point": roadside(x, z, near, -1.0 if back else 1.0), "kind": ROADSIDE[cls], "angle": round(face, 3)})
        elif cls == "kerb":
            kind = tags.get("kerb") or "unknown"
            if kind in ("lowered", "raised", "flush"):
                out["kerbs"].append({"point": [x, z], "kind": kind, "tactile": tags.get("tactile_paving") == "yes", "angle": angle})
        elif cls == "vending_machine":
            vend = tags.get("vending") or ""
            kind = "parking_meter" if "parking" in vend else "ticket_machine" if "ticket" in vend else "vending_machine"
            out["furniture"].append({"point": [x, z], "kind": kind, "angle": angle})
        elif cls == "artwork":
            art = tags.get("artwork_type") or ""
            if art in ("mural", "graffiti", "mosaic"):
                continue  # on a wall: nothing to stand on the street
            out["furniture"].append({"point": [x, z], "kind": "statue" if art in ("statue", "bust") else "artwork", "angle": angle})
        elif cls in FURNITURE or tags.get("advertising") == "column":
            kind = "advertising_column" if tags.get("advertising") == "column" else FURNITURE[cls]
            item = {"point": [x, z], "kind": kind, "angle": angle}
            if kind == "post_box" and tags.get("colour"):
                item["colour"] = str(tags["colour"])[:20]
            out["furniture"].append(item)
    return out


# --------------------------------------------------------------------------- street surfaces
def street_surfaces(frame: Frame, segments, footprints, water):
    """Carriageways and pavements as painted surfaces (what UrbIS gives in Brussels), from road centre lines.

    Asphalt: each drivable road buffered to its width. Paving: mapped sidewalks, plus a band along urban roads where
    OpenStreetMap has none, never over buildings or water. Returns (surfaces, asphalt geometry or None)."""
    clip = shapely.box(-frame.half - 20, -frame.half - 20, frame.half + 20, frame.half + 20)
    drive, urban, walk = [], [], []
    for r in segments:
        if r.get("subtype") != "road":
            continue
        flags = r.get("road_flags") or []
        if any("is_tunnel" in (f.get("values") or []) and not f.get("between") for f in flags):
            continue
        cls, sub = r.get("class"), r.get("subclass")
        for ln in lines(r["geom"]):
            if not ln.intersects(clip):
                continue
            if cls in ROAD_WIDTH and cls != "track":
                g = ln.buffer(road_width(r) / 2, quad_segs=3)
                drive.append(g)
                if cls in URBAN_ROADS:
                    urban.append(g)
            elif cls == "footway" and sub == "sidewalk":
                walk.append(ln.buffer(1.1, quad_segs=2))
    if not drive:
        return [], None
    asphalt = shapely.union_all(drive).intersection(clip)
    paving = shapely.union_all(walk) if walk else None
    if urban:
        band = shapely.union_all(urban).buffer(SIDEWALK_BAND, quad_segs=3)
        paving = band if paving is None else paving.union(band)
    if paving is not None:
        paving = paving.difference(asphalt)
        for g in (footprints, water):
            if g is not None:
                paving = paving.difference(g)
        paving = paving.intersection(clip)
    out = []
    for kind, geom in (("paving", paving), ("asphalt", asphalt)):
        if geom is None:
            continue
        for poly in polygons(geom.simplify(0.15)):
            if poly.area >= 1.0:
                out.append({"kind": kind, "rings": ring_list(poly)})
    return out, asphalt


def kerbside(furniture, asphalt, kinds=("traffic_signals", "stop_sign"), gap=0.6):
    """Move signals and signs that still stand on the carriageway to just past its nearest edge."""
    if asphalt is None:
        return
    prep = shapely.prepared.prep(asphalt)
    edge = asphalt.boundary
    for f in furniture:
        if f["kind"] not in kinds:
            continue
        p = Point(f["point"])
        if not prep.contains(p):
            continue
        q = shapely.ops.nearest_points(edge, p)[0]
        dx, dz = q.x - p.x, q.y - p.y
        d = math.hypot(dx, dz)
        if 0 < d < 12:
            f["point"] = [r1(q.x + dx / d * gap), r1(q.y + dz / d * gap)]


def snap_crossings(world_crossings, asphalt):
    """Stretch each crossing across the real carriageway (the asphalt surfaces) instead of a guessed width."""
    if asphalt is None:
        return world_crossings
    prep = shapely.prepared.prep(asphalt)
    out = []
    for c in world_crossings:
        (ax, az), (bx, bz) = c["a"], c["b"]
        mx, mz = (ax + bx) / 2, (az + bz) / 2
        L = math.hypot(bx - ax, bz - az) or 1
        ux, uz = (bx - ax) / L, (bz - az) / L
        if not prep.contains(Point(mx, mz)):
            out.append(c)
            continue
        ends = []
        for sgn in (-1, 1):
            d = 0.25
            while d < 14 and prep.contains(Point(mx + ux * d * sgn, mz + uz * d * sgn)):
                d += 0.25
            ends.append([round(mx + ux * (d - 0.2) * sgn, 2), round(mz + uz * (d - 0.2) * sgn, 2)])
        out.append({"a": ends[0], "b": ends[1], "zebra": True})
    return out


def road_paint(frame: Frame, segments, asphalt):
    """One-way arrows, bike contraflow and 30 zones from Overture segment rules."""
    if asphalt is None:
        return []
    prep = shapely.prepared.prep(asphalt)
    marks = []

    def near(kind, x, z, d):
        return any(m["kind"] == kind and (m["point"][0] - x) ** 2 + (m["point"][1] - z) ** 2 < d * d for m in marks)

    for r in segments:
        if r.get("subtype") != "road" or r.get("class") not in ("residential", "tertiary", "secondary", "primary", "living_street", "unclassified", "service"):
            continue
        rules = r.get("access_restrictions") or []
        oneway = any(
            a.get("access_type") == "denied" and (a.get("when") or {}).get("heading") == "backward"
            and not any((a.get("when") or {}).get(k) for k in ("mode", "vehicle", "using", "during", "recognized")) and not a.get("between")
            for a in rules
        )
        bike_back = any(
            a.get("access_type") == "allowed" and (a.get("when") or {}).get("heading") == "backward" and "bicycle" in ((a.get("when") or {}).get("mode") or [])
            for a in rules
        )
        zone30 = any(((s.get("max_speed") or {}).get("value") == 30) for s in (r.get("speed_limits") or []))
        for ln in lines(r["geom"]):
            L = ln.length
            if L < 12:
                continue
            for d in np.arange(8, L - 6, 22.0):
                p, q = ln.interpolate(d), ln.interpolate(min(L, d + 1))
                ang = math.atan2(q.y - p.y, q.x - p.x)
                if not frame.inside(p.x, p.y) or not prep.contains(p):
                    continue
                if oneway and not near("oneway_arrow", p.x, p.y, 12):
                    marks.append({"point": [round(p.x, 2), round(p.y, 2)], "angle": round(ang, 3), "kind": "oneway_arrow"})
                    if bike_back:
                        rx, rz = -math.sin(ang), math.cos(ang)
                        b = Point(p.x - rx * 1.25, p.y - rz * 1.25)
                        if prep.contains(b):
                            marks.append({"point": [round(b.x, 2), round(b.y, 2)], "angle": round(ang + math.pi, 3), "kind": "contraflow_bike"})
                if zone30 and not near("zone30", p.x, p.y, 40):
                    marks.append({"point": [round(p.x, 2), round(p.y, 2)], "angle": round(ang, 3), "kind": "zone30"})
    return marks


# --------------------------------------------------------------------------- trees
def quadkey(tx: int, ty: int, z: int) -> str:
    s = ""
    for i in range(z, 0, -1):
        m = 1 << (i - 1)
        s += str((1 if tx & m else 0) + (2 if ty & m else 0))
    return s


def canopy_height(frame: Frame, mpp: float = 1.0):
    """Meta/WRI canopy height (m) resampled on a local grid, or None if unavailable."""
    try:
        import rasterio
        import rasterio.windows as rw
    except ImportError as exc:
        print(f"[world] warning: rasterio missing, no canopy trees ({exc})", flush=True)
        return None
    p = proxy_parts()
    env = {"GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR"}
    # rasterio's wheels bundle GDAL with curl, which looks for CA certificates where Red Hat keeps them; on Debian
    # (python:*-slim) every HTTPS read then fails and the area gets no canopy trees.
    if not os.environ.get("CURL_CA_BUNDLE"):
        for ca in ("/etc/ssl/certs/ca-certificates.crt", "/etc/pki/tls/certs/ca-bundle.crt", "/etc/ssl/cert.pem"):
            if os.path.isfile(ca):
                env["CURL_CA_BUNDLE"] = ca
                break
    if p:
        env["GDAL_HTTP_PROXY"] = os.environ.get("HTTPS_PROXY") or os.environ.get("https_proxy")
    n = int(round(2 * frame.half / mpp))
    grid = np.zeros((n, n), dtype=np.float32)
    xs = -frame.half + (np.arange(n) + 0.5) * mpp
    X, Z = np.meshgrid(xs, xs)
    MX, MY = frame.local_to_merc(X, Z)
    z9 = 2**9
    TX = ((MX + math.pi * R_EARTH) / (2 * math.pi * R_EARTH) * z9).astype(int)
    TY = ((math.pi * R_EARTH - MY) / (2 * math.pi * R_EARTH) * z9).astype(int)
    with rasterio.Env(**env):
        for tx, ty in {(int(a), int(b)) for a, b in zip(TX.ravel(), TY.ravel())}:
            m = (TX == tx) & (TY == ty)
            try:
                with rasterio.open("/vsicurl/" + CHM_URL.format(qk=quadkey(tx, ty, 9))) as src:
                    l, b, r_, t = MX[m].min() - 5, MY[m].min() - 5, MX[m].max() + 5, MY[m].max() + 5
                    win = rw.from_bounds(l, b, r_, t, transform=src.transform).round_offsets().round_lengths()
                    a = src.read(1, window=win, boundless=True, fill_value=0).astype(np.float32)
                    wt = src.window_transform(win)
            except Exception as exc:  # noqa: BLE001
                print(f"[world] warning: canopy tile {tx},{ty} unavailable ({exc})", flush=True)
                continue
            col = ((MX[m] - wt.c) / wt.a).astype(int).clip(0, a.shape[1] - 1)
            row = ((MY[m] - wt.f) / wt.e).astype(int).clip(0, a.shape[0] - 1)
            grid[m] = a[row, col]
    return grid if grid.max() > 0 else None


def style_for(x, z, h):
    roll = jitter(f"s{x:.1f},{z:.1f}", 0, 1)
    return 3 if roll < 0.06 else 1 if roll < 0.4 else 2 if roll < 0.55 else 4 if roll < 0.6 else 0


def canopy_trees(frame: Frame, chm, existing, blocked_geom, mpp: float = 1.0, spacing: float = 5.0):
    """Crowns at local maxima of the canopy height grid (>= 2.5 m), spaced, off buildings."""
    n = chm.shape[0]
    k = 3
    pad = np.pad(chm, k, mode="edge")
    mx = np.zeros_like(chm)
    for dy in range(-k, k + 1):
        for dx in range(-k, k + 1):
            mx = np.maximum(mx, pad[k + dy : k + dy + n, k + dx : k + dx + n])
    peaks = np.argwhere((chm >= 2.5) & (chm >= mx - 1e-3))
    order = np.argsort(-chm[peaks[:, 0], peaks[:, 1]])
    taken = [(t[0], t[1]) for t in existing]
    cell = spacing
    buckets: dict = {}
    for x, z in taken:
        buckets.setdefault((int(x // cell), int(z // cell)), []).append((x, z))
    out = []
    blocked = shapely.prepared.prep(blocked_geom) if blocked_geom is not None else None
    for j, i in peaks[order]:
        x = -frame.half + (i + 0.5) * mpp
        z = -frame.half + (j + 0.5) * mpp
        h = float(chm[j, i])
        gx, gz = int(x // cell), int(z // cell)
        if any((x - a) ** 2 + (z - b) ** 2 < spacing**2 for dx in (-1, 0, 1) for dz in (-1, 0, 1) for a, b in buckets.get((gx + dx, gz + dz), [])):
            continue
        if blocked is not None and blocked.contains(Point(x, z)):
            continue
        buckets.setdefault((gx, gz), []).append((x, z))
        out.append([r1(x), r1(z), r1(h), r1(max(1.8, min(7, h * 0.3))), style_for(x, z, h)])
    return out


# Land use whose open ground is mostly lawn and planting: gardens of houses, allotments, grass.
GARDEN_LAND = {"residential", "garden", "allotments", "grass", "village_green", "meadow", "cemetery", "grave_yard"}


def garden_mask(frame: Frame, land_use, footprints, asphalt, n: int, mpp: float):
    """True where a grid cell is unbuilt, unpaved ground in gardens or grass (Overture land use minus buildings,
    carriageways and a pavement band). Approximates the greenness the near-infrared orthophoto gives in Brussels."""
    green = [p for r in land_use if r.get("subtype") in GARDEN_LAND or r.get("class") in GARDEN_LAND for p in polygons(r["geom"])]
    if not green:
        return None
    area = shapely.union_all(green)
    if footprints is not None:
        area = area.difference(footprints.buffer(0.8))
    if asphalt is not None:
        area = area.difference(asphalt.buffer(SIDEWALK_BAND))
    c = -frame.half + (np.arange(n) + 0.5) * mpp
    xx, zz = np.meshgrid(c, c)
    return shapely.contains_xy(area, xx, zz)


def vegetation_from_chm(chm, mpp: float, out_mpp: float = 2.0, gardens=None):
    """Greenness grid in the NDVI byte format the page already understands (0..255 = -0.2..0.8)."""
    f = int(round(out_mpp / mpp))
    n = chm.shape[0] // f
    c = chm[: n * f, : n * f].reshape(n, f, n, f).mean(axis=(1, 3))
    ndvi = np.where(c > 2.5, 0.62, np.where(c > 0.8, 0.4, 0.05))
    if gardens is not None and gardens.shape == ndvi.shape:
        ndvi = np.maximum(ndvi, np.where(gardens, 0.4, 0.05))
    b = np.clip(np.round((ndvi + 0.2) * 255), 0, 255).astype(np.uint8)
    return {"w": n, "h": n, "b64": base64.b64encode(b.tobytes()).decode("ascii")}


# --------------------------------------------------------------------------- OpenStreetMap street detail
STREET_DETAIL_KEYS = ("kerbs", "trafficCalming", "giveWays", "sharrows", "parkingBays")


def apply_street_detail(out: dict, S: dict, mp=lambda items: items) -> bool:
    """Put street_detail.cjs output (kerbs, markings, crossings, furniture from raw OpenStreetMap) into an area.

    `mp` maps the items' points into the area frame. World furniture that OpenStreetMap does not already place nearby
    is kept. Returns whether there was anything to apply."""
    if not S:
        return False
    out["crossings"] = mp(S.get("crossings", [])) or out.get("crossings", [])
    for key in STREET_DETAIL_KEYS:
        out[key] = mp(S.get(key, [])) or out.get(key, [])
    out["roadMarkings"] = mp(S.get("roadMarkings", [])) or out.get("roadMarkings", [])
    osm_lamps = [l["point"] for l in mp(S.get("lamps", []))]
    if osm_lamps:
        # OpenStreetMap lamps (mapped, or along lit roads); Overture lamps more than 8 m from any of them stay.
        far = lambda g: all((g[0] - p[0]) ** 2 + (g[1] - p[1]) ** 2 >= 64 for p in osm_lamps)  # noqa: E731
        out["lamps"] = osm_lamps + [g for g in out.get("lamps") or [] if far(g)]
    osm_furniture = mp(S.get("furniture", []))
    if osm_furniture:
        near = lambda f, g: f["kind"] == g["kind"] and (f["point"][0] - g["point"][0]) ** 2 + (f["point"][1] - g["point"][1]) ** 2 < 16  # noqa: E731
        out["furniture"] = osm_furniture + [g for g in out.get("furniture") or [] if not any(near(f, g) for f in osm_furniture)]
        out["stops"] = [{"point": f["point"], "angle": f.get("angle", 0)} for f in osm_furniture if f["kind"] in ("bus_stop", "tram_stop")] or out.get("stops", [])
    return True


def osm_street_detail(frame: Frame, cache_root: Path, cache: Path, surfaces: list) -> dict | None:
    """Street detail for a world area: raw OpenStreetMap cut from a Geofabrik extract (osm_local.py), run through
    street_detail.cjs over our street surfaces, all in the area's local frame. None when Node, the extract or the
    cut is unavailable (the area keeps the Overture-based detail)."""
    node = shutil.which("node")
    if not node or not any(sf["kind"] == "asphalt" for sf in surfaces):
        return None
    try:
        import osm_local  # noqa: PLC0415

        osm_path = cache / "osm.json"
        if not osm_path.is_file() and not osm_local.osm_for_bbox(frame.bbox_ll(30.0), cache_root, osm_path):
            return None
        data = json.loads(osm_path.read_text(encoding="utf-8"))
        # street_detail.cjs takes planar metres with y north and an origin: give it ours (x east, y = -z).
        for el in data.get("elements", []):
            if el.get("type") == "node" and "lon" in el:
                x, z = frame.ll_to_local(el["lon"], el["lat"])
                el["x"], el["y"] = x, -z
        projected = cache / "osm_local.json"
        projected.write_text(json.dumps(data), encoding="utf-8")
        kinds = {"asphalt": "S", "paving": "SW"}
        fc = {"type": "FeatureCollection", "features": [
            {"type": "Feature", "properties": {"TYPE": kinds[sf["kind"]], "LVL": 0},
             "geometry": {"type": "Polygon", "coordinates": [[[x, -z] for x, z in ring] for ring in sf["rings"]]}}
            for sf in surfaces if sf["kind"] in kinds
        ]}
        surf = cache / "surfaces_local.geojson"
        surf.write_text(json.dumps(fc), encoding="utf-8")
        out = cache / "street_detail.json"
        proc = subprocess.run(
            [node, str(Path(__file__).resolve().parent / "street_detail.cjs"), str(surf), str(projected), "0", "0", str(frame.half), str(out)],
            capture_output=True, text=True, timeout=600,
        )
        if proc.returncode != 0:
            print(f"[world] warning: street detail failed ({(proc.stderr or proc.stdout).strip()[-200:]})", flush=True)
            return None
        return json.loads(out.read_text(encoding="utf-8"))
    except Exception as exc:  # noqa: BLE001
        print(f"[world] warning: OpenStreetMap street detail skipped ({exc})", flush=True)
        return None


# --------------------------------------------------------------------------- main
def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("name")
    ap.add_argument("--lat", type=float)
    ap.add_argument("--lon", type=float)
    ap.add_argument("--half", type=float, default=600.0)
    ap.add_argument("--label")
    ap.add_argument("--out", type=Path, default=Path("areas"), help="folder the server reads (MAP_AREAS_DIR)")
    ap.add_argument("--cache", type=Path, default=Path(".cache") / "city-areas", help="downloads, reused by later builds")
    ap.add_argument("--to-cache", action="store_true", help="write <cache>/<name>/area.json for merge.py instead of publishing to --out")
    args = ap.parse_args()
    cfg = dict(PLACES.get(args.name, {}))
    if args.lat is not None:
        cfg.update(lat=args.lat, lon=args.lon, half=args.half, label=args.label or args.name, camera=[-260, 260, 420, 0, 0, 0])
    if "lat" not in cfg:
        ap.error("unknown place: give --lat and --lon")
    frame = Frame(cfg["lat"], cfg["lon"], cfg["half"])
    cache = args.cache / args.name

    terrain, ground = build_terrain(frame)
    get = lambda theme, typ: cached(cache, typ, lambda: overture(frame, theme, typ))  # noqa: E731
    b_rows, p_rows = get("buildings", "building"), get("buildings", "building_part")
    land_use, land, water = get("base", "land_use"), get("base", "land"), get("base", "water")
    segments, infra = get("transportation", "segment"), get("base", "infrastructure")

    bld, bstats = buildings(frame, b_rows, p_rows, ground)
    feats = ground_features(frame, land_use, land, water, segments, infra)
    footprints = shapely.union_all([p for r in b_rows for p in polygons(r["geom"])]) if b_rows else None
    water_geom = shapely.union_all([p for r in water if r.get("class") != "swimming_pool" for p in polygons(r["geom"])]) if water else None
    surfaces, asphalt = street_surfaces(frame, segments, footprints, water_geom)
    feats["crossings"] = snap_crossings(feats["crossings"], asphalt)
    kerbside(feats["furniture"], asphalt)
    feats["roadMarkings"] = road_paint(frame, segments, asphalt)
    # Kerbs, markings, crossings and furniture from raw OpenStreetMap (merge.py does this for Brussels squares).
    street_src = None
    if not args.to_cache and apply_street_detail(feats, osm_street_detail(frame, args.cache, cache, surfaces)):
        street_src = "openstreetmap"

    osm_trees = []
    for r in land:
        if r.get("subtype") != "tree":
            continue
        h = r.get("height") or None
        g = r["geom"]
        if isinstance(g, Point) and frame.inside(g.x, g.y):
            osm_trees.append((g.x, g.y, h))
        for ln in lines(g):  # tree rows: one tree every 8 m
            for d in np.arange(0, ln.length + 0.1, 8.0):
                p = ln.interpolate(d)
                if frame.inside(p.x, p.y):
                    osm_trees.append((p.x, p.y, h))
    trees = [[r1(x), r1(z), r1(h or jitter(f"{x:.1f}{z:.1f}", 8, 15)), 0, 0] for x, z, h in osm_trees]
    for t in trees:
        t[3] = r1(max(2.0, t[2] * 0.32))
        t[4] = style_for(t[0], t[1], t[2])

    chm_path = cache / "chm.npy"
    chm = np.load(chm_path) if chm_path.is_file() else canopy_height(frame)
    veg, n_canopy = None, 0
    if chm is not None:
        np.save(chm_path, chm)
        extra = canopy_trees(frame, chm, trees, footprints.buffer(1.0) if footprints is not None else None)
        n_canopy = len(extra)
        trees += extra
        n_veg = chm.shape[0] // 2
        veg = vegetation_from_chm(chm, 1.0, 2.0, garden_mask(frame, land_use, footprints, asphalt, n_veg, 2.0))

    payload = {
        "name": args.name,
        "label": cfg["label"],
        "bounds": [-frame.half, frame.half, -frame.half, frame.half],
        "origin": [cfg["lat"], cfg["lon"]],  # frame centre: Web Mercator scaled by cos(lat)
        "camera": cfg["camera"],
        "terrain": terrain,
        "buildingSets": bld,
        # Without OpenStreetMap street detail (no extract yet), one format behind: built again on a later request.
        "format": AREA_FORMAT if street_src or args.to_cache or not shutil.which("node") else AREA_FORMAT - 1,
        "surfaces": surfaces,
        "trees": trees,
        "vegetation": veg,
        "canopyPlanted": True,
        "canopyCount": n_canopy,
        "sources": {"overture": OVERTURE_RELEASE, "canopy": "meta-wri-chm-v1" if chm is not None else None, "buildings": bstats, "street": street_src},
        **feats,
    }
    if args.to_cache:
        out = cache / "area.json"
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    else:
        out = sources.write_area(args.out, args.name, payload)
    print(
        f"[world] {cfg['label']}: {bstats['buildings']} buildings + {bstats['parts']} parts "
        f"({bstats['measured']} measured heights, {bstats['estimated']} estimated, {bstats['shaped_roofs']} shaped roofs, {bstats['guessed_roofs']} guessed), "
        f"{len(feats['roads'])} roads, {len(trees)} trees ({n_canopy} from canopy), {len(feats['furniture'])} furniture, "
        f"{len(feats['lamps'])} lamps, {len(feats['crossings'])} crossings, {len(surfaces)} street surfaces, "
        f"{len(feats['roadMarkings'])} road markings, {len(feats['kerbs'])} kerbs -> {out} ({out.stat().st_size / 1e6:.1f} MB)"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
