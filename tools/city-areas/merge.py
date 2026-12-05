#!/usr/bin/env python3
"""Merge Brussels survey data (brussels.py) with a worldwide build (world.py) into one city area.

Local data wins where it exists, world data fills every gap:

  buildings   UrbIS LoD2 (real roofs); buildings Mapbox draws as landmark models are flagged "named"
  ground      UrbIS street surfaces over Overture/OSM roads, land use from both
  trees       city tree register (MobiGIS) + OSM trees + Meta canopy-height trees
  vegetation  UrbIS near-infrared 2024 (finer than the world canopy grid)
  street      raw OpenStreetMap street detail when present (road paint, kerbs,
              parking, calming), else Overture furniture, lamps, crossings, give-ways

Whole buildings (one UrbIS solid each) go to the "named" set, which the 3D city map leaves out so Mapbox's
landmark model shows instead, when their outline overlaps a named Overture footprint by 30% or more, or when
they contain a point listed in HOST_LANDMARKS (landmarks Mapbox models that the open data leaves unnamed).

Usage:
  python3 tools/city-areas/world.py palace_world --to-cache
  python3 tools/city-areas/brussels.py palace --fetch
  python3 tools/city-areas/merge.py palace palace_world palace     # -> areas/palace.json
"""

from __future__ import annotations

import argparse
import base64
import json
import math
import sys
from pathlib import Path

import numpy as np
import shapely
import shapely.prepared
from pyproj import Transformer
from shapely.geometry import Polygon

import sources  # noqa: E402  (tools/city-areas/sources.py)
import world as W  # noqa: E402

LAMBERT_72 = (
    "+proj=lcc +lat_1=51.16666723333333 +lat_2=49.8333339 +lat_0=90 +lon_0=4.367486666666666 "
    "+x_0=150000.01256 +y_0=5400088.4378 +ellps=intl "
    "+towgs84=-106.869,52.2978,-103.724,0.3366,-0.457,1.8422,-1.2747 +units=m +no_defs"
)


def unpack(b64: str, scale: float) -> np.ndarray:
    return np.frombuffer(base64.b64decode(b64), dtype="<i2").astype(np.float64) * scale


def pack(arr: np.ndarray, scale: float) -> str:
    return base64.b64encode(np.round(arr / scale).astype("<i2").tobytes()).decode("ascii")


class Affine:
    """Lambert-local (UrbIS bundle) -> world-local, fitted on three corners (sub-cm over 1.5 km)."""

    def __init__(self, lat: float, lon: float, half: float, frame: W.Frame):
        to_l = Transformer.from_crs("EPSG:4326", LAMBERT_72, always_xy=True)
        to_w = Transformer.from_crs(LAMBERT_72, "EPSG:4326", always_xy=True)
        self.X0, self.Y0 = to_l.transform(lon, lat)
        src = [(-half, -half), (half, -half), (-half, half)]
        dst = []
        for x, z in src:
            lo, la = to_w.transform(self.X0 + x, self.Y0 - z)
            wx, wz = frame.ll_to_local(np.array([lo]), np.array([la]))
            dst.append((float(wx[0]), float(wz[0])))
        A = np.array([[x, z, 1] for x, z in src])
        self.mx = np.linalg.solve(A, np.array([d[0] for d in dst]))
        self.mz = np.linalg.solve(A, np.array([d[1] for d in dst]))

    def xz(self, x, z):
        return self.mx[0] * x + self.mx[1] * z + self.mx[2], self.mz[0] * x + self.mz[1] * z + self.mz[2]

    def pt(self, p):
        x, z = self.xz(p[0], p[1])
        return [round(float(x), 2), round(float(z), 2)]

    def rings(self, rings):
        return [[self.pt(p) for p in ring] for ring in rings]


# Buildings a host map draws as landmark models although the world data gives them no name
# (found by looking at the Mapbox city view; public buildings, looked up by address).
# Per world area: (label, lat, lon) of a point inside the building.
HOST_LANDMARKS = {
    "palace_world": [
        ("BNP Paribas Fortis headquarters, Montagne du Parc 3", 50.84503, 4.36030),
    ],
}


def lambert_osm(data: dict) -> dict:
    """Raw OpenStreetMap JSON with each node's Belgian Lambert 72 position added (x, y), for street_detail.cjs."""
    to_l = Transformer.from_crs("EPSG:4326", LAMBERT_72, always_xy=True)
    for el in data.get("elements", []):
        if el.get("type") == "node" and "lon" in el:
            el["x"], el["y"] = to_l.transform(el["lon"], el["lat"])
    return data


def latlon_to_local(frame, lat: float, lon: float) -> tuple[float, float]:
    """World-frame metres (x east, z south) for a lat/lon, as in world.Frame."""
    R = 6378137.0
    k = math.cos(math.radians(frame.lat))
    merc = lambda la, lo: (R * math.radians(lo), R * math.log(math.tan(math.pi / 4 + math.radians(la) / 2)))  # noqa: E731
    mx0, my0 = merc(frame.lat, frame.lon)
    mx, my = merc(lat, lon)
    return (mx - mx0) * k, -(my - my0) * k


def named_solids(A: Affine, B: dict, named_geom, share: float = 0.3, points=()) -> set[int] | None:
    """Solids (UrbIS buildings) to hand to a host map's landmark model: those whose ground
    outline overlaps named world footprints by at least `share` of its area, whose centre
    falls in one, or that contain one of `points` (HOST_LANDMARKS). None when the bundle has
    no per-solid data (older bundles)."""
    if (named_geom is None and not points) or not B.get("outlines"):
        return None
    pts = [shapely.Point(x, z) for x, z in points]
    out = set()
    for i, rings in enumerate(B["outlines"]):
        polys = []
        for ring in A.rings(rings):
            if len(ring) >= 3:
                g = shapely.make_valid(shapely.Polygon(ring))
                if not g.is_empty:
                    polys.append(g)
        if not polys:
            continue
        fp = shapely.union_all(polys)
        if fp.area <= 0:
            continue
        if any(fp.contains(q) for q in pts):
            out.add(i)
        elif named_geom is not None and (fp.intersection(named_geom).area >= share * fp.area or named_geom.contains(fp.representative_point())):
            out.add(i)
    return out


def split_buildings(A: Affine, B: dict, named_geom=None, points=()) -> list:
    """UrbIS triangle soups, moved into the world frame.

    Buildings that match a named world footprint go to a separate set flagged "named": a host
    map with its own landmark models (the Mapbox hybrid view) can drop those and keep the rest.
    Whole buildings move together when the bundle carries per-solid data; otherwise each
    triangle is judged by its centre.
    """
    scale = B["scale"]
    solids = named_solids(A, B, named_geom, points=points)
    parts = {False: {"roof": [], "wall": []}, True: {"roof": [], "wall": []}}
    for part in ("roof", "wall"):
        v = unpack(B[part], scale).reshape(-1, 3, 3)
        x, z = A.xz(v[..., 0], v[..., 2])
        v[..., 0], v[..., 2] = x, z
        if solids is not None and B.get(f"{part}Solid"):
            owner = np.frombuffer(base64.b64decode(B[f"{part}Solid"]), dtype="<i4")
            named = np.isin(owner, np.fromiter(solids, dtype=np.int32)) if solids else np.zeros(len(v), dtype=bool)
        elif named_geom is not None:
            cx, cz = v[..., 0].mean(axis=1), v[..., 2].mean(axis=1)
            named = shapely.contains_xy(named_geom, cx, cz)
        else:
            named = np.zeros(len(v), dtype=bool)
        parts[False][part].append(v[~named])
        parts[True][part].append(v[named])
    out = []
    for is_named, pr in parts.items():
        roof = np.concatenate(pr["roof"]).ravel()
        wall = np.concatenate(pr["wall"]).ravel()
        if roof.size + wall.size:
            entry = {"kind": "plain", "scale": scale, "roof": pack(roof, scale), "wall": pack(wall, scale), "triangles": (roof.size + wall.size) // 9}
            if is_named:
                entry["named"] = True
            out.append(entry)
    return out


def surface_union(surfaces, kind="asphalt"):
    polys = []
    for s in surfaces:
        if s.get("kind") != kind:
            continue
        try:
            p = Polygon(s["rings"][0], s["rings"][1:])
            polys.append(p if p.is_valid else p.buffer(0))
        except Exception:  # noqa: BLE001
            continue
    return shapely.union_all(polys) if polys else None


def dedupe_trees(primary, extra, dist=3.0):
    cell = dist
    grid = {}
    for t in primary:
        grid.setdefault((int(t[0] // cell), int(t[1] // cell)), []).append(t)
    out = list(primary)
    for t in extra:
        gx, gz = int(t[0] // cell), int(t[1] // cell)
        if any((t[0] - o[0]) ** 2 + (t[1] - o[1]) ** 2 < dist * dist for dx in (-1, 0, 1) for dz in (-1, 0, 1) for o in grid.get((gx + dx, gz + dz), [])):
            continue
        grid.setdefault((gx, gz), []).append(t)
        out.append(t)
    return out


def main() -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("local", help="brussels.py area name (reads <cache>/<local>/local.json)")
    ap.add_argument("world", help="world.py area name (reads <cache>/<world>/area.json, else <out>/<world>.json)")
    ap.add_argument("out", help="id of the merged area (writes <out dir>/<id>.json)")
    ap.add_argument("--out-dir", type=Path, default=Path("areas"), help="folder the server reads (MAP_AREAS_DIR)")
    ap.add_argument("--cache", type=Path, default=Path(".cache") / "city-areas")
    ap.add_argument("--street", type=Path, help="street detail JSON from street_detail.cjs (Lambert-local)")
    ap.add_argument("--osm", type=Path, help="raw OpenStreetMap JSON for the area (brussels.py --fetch); builds --street")
    args = ap.parse_args()
    L = sources.load_area(args.cache / args.local / "local.json")
    world_path = args.cache / args.world / "area.json"
    G = sources.load_area(world_path if world_path.is_file() else args.out_dir / f"{args.world}.json")
    cfg = {"lat": G["origin"][0], "lon": G["origin"][1], "half": G["bounds"][1], "label": G.get("label") or args.out}
    frame = W.Frame(cfg["lat"], cfg["lon"], cfg["half"])
    A = Affine(cfg["lat"], cfg["lon"], L["bounds"][1], frame)

    # Named Overture footprints, slightly grown so the UrbIS triangles of the same building
    # (drawn a little differently) fall inside.
    rows = json.loads((args.cache / args.world / "building.json").read_text())
    named = []
    for r in rows:
        if (r.get("names") or {}).get("primary"):
            named.extend(p.buffer(1.0) for p in W.polygons(shapely.wkb.loads(bytes.fromhex(r["geom"]))))
    named_geom = shapely.union_all(named) if named else None
    host_points = [latlon_to_local(frame, la, lo) for _, la, lo in HOST_LANDMARKS.get(args.world, [])]
    sets = split_buildings(A, L["buildings"], named_geom, host_points) if L.get("buildings") else G.get("buildingSets")

    surfaces = [{**s, "rings": A.rings(s["rings"])} for s in L.get("surfaces", [])]
    asphalt = surface_union(surfaces or G.get("surfaces", []))
    segments = json.loads((args.cache / args.world / "segment.json").read_text())
    for r in segments:
        r["geom"] = shapely.wkb.loads(bytes.fromhex(r["geom"]))

    local_trees = [[*A.pt(t[:2]), *t[2:]] for t in L.get("trees", [])]
    trees = dedupe_trees(local_trees, G.get("trees", []), 4.0)

    out = dict(G)
    out.update(
        name=args.out,
        label=cfg["label"].replace("(world data)", "(all data)"),
        buildingSets=sets,
        # Without UrbIS street surfaces (the WFS was down), keep the world build's painted streets.
        surfaces=surfaces or G.get("surfaces", []),
        trees=trees,
        vegetation=L.get("vegetation") or G.get("vegetation"),
        canopyPlanted=True,
        canopyCount=len(trees) - len(local_trees),
    )
    for key in ("lawns", "parks", "woods", "water", "plazas"):
        out[key] = G.get(key, []) + [A.rings(r) for r in L.get(key, [])]
    out["pitches"] = G.get("pitches", []) + [{**p, "rings": A.rings(p["rings"])} for p in L.get("pitches", [])]
    out["crossings"] = W.snap_crossings(G.get("crossings", []), asphalt)
    out["roadMarkings"] = W.road_paint(frame, segments, asphalt)
    provenance = {"local": L.get("sources"), "world": G.get("sources"), "street": None}

    osm = args.osm or (args.cache / args.local / "osm.json")
    surf = args.cache / args.local / "street_surfaces.geojson"
    import shutil

    if not args.street and osm.is_file() and surf.is_file() and shutil.which("node"):
        import subprocess

        args.street = args.cache / args.local / "street_detail.json"
        projected = args.cache / args.local / "osm_lambert.json"
        projected.write_text(json.dumps(lambert_osm(json.loads(osm.read_text(encoding="utf-8")))), encoding="utf-8")
        subprocess.run(
            ["node", str(Path(__file__).resolve().parent / "street_detail.cjs"), str(surf), str(projected), f"{A.X0:.3f}", f"{A.Y0:.3f}", str(L["bounds"][1]), str(args.street)],
            check=True,
        )
    if args.street and args.street.is_file():
        S = json.loads(args.street.read_text())
        mp = lambda items, keys=("point", "signPoint", "a", "b"): [  # noqa: E731
            {**it, **{k: A.pt(it[k]) for k in keys if k in it and it[k]}} for it in items
        ]
        out["crossings"] = mp(S.get("crossings", [])) or out["crossings"]
        for key in ("kerbs", "trafficCalming", "giveWays", "sharrows", "parkingBays"):
            out[key] = mp(S.get(key, []))
        out["roadMarkings"] = mp(S.get("roadMarkings", [])) or out["roadMarkings"]
        osm_furniture = mp(S.get("furniture", []))
        if osm_furniture:
            # Raw OpenStreetMap is the better source; keep world (Overture) pieces it does not already place nearby.
            near = lambda f, g: f["kind"] == g["kind"] and (f["point"][0] - g["point"][0]) ** 2 + (f["point"][1] - g["point"][1]) ** 2 < 16  # noqa: E731
            out["furniture"] = osm_furniture + [g for g in out.get("furniture") or [] if not any(near(f, g) for f in osm_furniture)]
            out["stops"] = [{"point": f["point"], "angle": f.get("angle", 0)} for f in osm_furniture if f["kind"] in ("bus_stop", "tram_stop")]
        # S["lit"] marks lit road centre lines (night glow in the main viewer), not lamp posts.
        provenance["street"] = "openstreetmap"
    out["sources"] = provenance
    if provenance["street"] is None and shutil.which("node"):
        # No OpenStreetMap street detail (every Overpass mirror was busy): mark the area one format behind so the
        # builder tries again on its next start or the next time the map asks for this square.
        out["format"] = W.AREA_FORMAT - 1

    dest = sources.write_area(args.out_dir, args.out, out)
    counts = {k: len(out.get(k) or []) for k in ("surfaces", "trees", "furniture", "lamps", "crossings", "roadMarkings", "giveWays", "kerbs", "parkingBays", "sharrows")}
    print(f"[merge] {out['label']}: {[(s['kind'], s['triangles']) for s in sets]} {counts} -> {dest} ({dest.stat().st_size / 1e6:.1f} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
