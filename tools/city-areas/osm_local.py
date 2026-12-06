"""Raw OpenStreetMap for one area from a downloaded Geofabrik extract, instead of the public Overpass servers.

The builder downloads the smallest Geofabrik extract that contains the area once (a country or a region of one,
refreshed after OSM_EXTRACT_MAX_AGE_DAYS), cuts the area out with osmium-tool (`osmium extract`, fast, little
memory) and reads the small cut with pyosmium into the same JSON the Overpass query gave: ways with highway or
barrier tags, the nodes they use, and tagged point features. Returns None (the caller falls back to Overpass) when
osmium-tool or pyosmium is missing, or a download or cut fails.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import time
import urllib.request
from pathlib import Path

GEOFABRIK_INDEX = "https://download.geofabrik.de/index-v1.json"
MAX_AGE_S = float(os.environ.get("OSM_EXTRACT_MAX_AGE_DAYS", "30")) * 86400
# Point features the street-detail pass draws (as the Overpass query: node[highway], node[amenity], ...).
NODE_KEYS = ("highway", "amenity", "barrier", "tourism", "traffic_calming", "railway", "kerb")
USER_AGENT = "WanderGrid city-areas builder (self-hosted)"


def _get(url: str, dest: Path, timeout: int = 120) -> None:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    tmp = dest.with_name(dest.name + ".part")
    with urllib.request.urlopen(req, timeout=timeout) as r, open(tmp, "wb") as f:
        shutil.copyfileobj(r, f, 1 << 20)
    os.replace(tmp, dest)


def _fresh(p: Path) -> bool:
    return p.is_file() and time.time() - p.stat().st_mtime < MAX_AGE_S


def pick_extract(index: dict, lat: float, lon: float) -> dict | None:
    """The smallest Geofabrik extract (by bounding-box area) whose outline contains (lat, lon)."""
    from shapely.geometry import Point, shape  # noqa: PLC0415

    pt = Point(lon, lat)
    best, best_area = None, None
    for f in index.get("features", []):
        props, geom = f.get("properties") or {}, f.get("geometry")
        pbf = (props.get("urls") or {}).get("pbf")
        if not geom or not pbf:
            continue
        g = shape(geom)
        if not g.contains(pt):
            continue
        w, s, e, n = g.bounds
        area = (e - w) * (n - s)
        if best_area is None or area < best_area:
            best, best_area = {"id": props.get("id"), "name": props.get("name"), "pbf": pbf}, area
    return best


def extract_for(lat: float, lon: float, cache: Path) -> Path | None:
    """The local .osm.pbf extract covering (lat, lon), downloaded once into <cache>/osm/."""
    d = cache / "osm"
    d.mkdir(parents=True, exist_ok=True)
    idx = d / "geofabrik-index.json"
    try:
        from sources import locked  # noqa: PLC0415

        with locked(idx):
            if not _fresh(idx):
                _get(GEOFABRIK_INDEX, idx)
        pick = pick_extract(json.loads(idx.read_text(encoding="utf-8")), lat, lon)
    except Exception as exc:  # noqa: BLE001
        print(f"[osm] warning: Geofabrik index unavailable ({exc})", flush=True)
        return None
    if not pick:
        print(f"[osm] no Geofabrik extract covers {lat:.3f}, {lon:.3f}", flush=True)
        return None
    pbf = d / f"{str(pick['id']).replace('/', '_')}.osm.pbf"
    from sources import locked  # noqa: PLC0415

    with locked(pbf):  # another build may be downloading the same extract
        return _download(pick, pbf)


def _download(pick: dict, pbf: Path) -> Path | None:
    if not _fresh(pbf):
        print(f"[osm] downloading the {pick['name']} extract from Geofabrik ...", flush=True)
        t0 = time.time()
        try:
            _get(pick["pbf"], pbf, timeout=300)
        except Exception as exc:  # noqa: BLE001
            print(f"[osm] warning: could not download {pick['pbf']} ({exc})", flush=True)
            return pbf if pbf.is_file() else None  # an older copy still beats Overpass
        print(f"[osm] {pbf.name}: {pbf.stat().st_size / 1e6:.0f} MB in {time.time() - t0:.0f} s", flush=True)
    return pbf


def overpass_json(pbf: Path) -> dict:
    """Overpass-shaped JSON (out body; >; out skel) from a small .osm.pbf cut."""
    import osmium  # noqa: PLC0415

    els: dict[tuple[str, int], dict] = {}
    for o in osmium.FileProcessor(str(pbf)).with_locations():
        if o.is_node():
            tags = {t.k: t.v for t in o.tags}
            if tags and (any(k in tags for k in NODE_KEYS) or tags.get("natural") == "tree") and o.location.valid():
                els[("node", o.id)] = {"type": "node", "id": o.id, "lat": o.location.lat, "lon": o.location.lon, "tags": tags}
        elif o.is_way():
            tags = {t.k: t.v for t in o.tags}
            if "highway" not in tags and "barrier" not in tags:
                continue
            refs = []
            for n in o.nodes:
                if not n.location.valid():
                    continue
                refs.append(n.ref)
                els.setdefault(("node", n.ref), {"type": "node", "id": n.ref, "lat": n.location.lat, "lon": n.location.lon})
            if len(refs) >= 2:
                els[("way", o.id)] = {"type": "way", "id": o.id, "nodes": refs, "tags": tags}
    return {"elements": list(els.values())}


def osm_for_bbox(bbox: tuple[float, float, float, float], cache: Path, out: Path) -> Path | None:
    """Write Overpass-shaped JSON for bbox (west, south, east, north) to `out` from a local extract, or None."""
    import importlib.util  # noqa: PLC0415

    osmium_cli = shutil.which("osmium") if importlib.util.find_spec("osmium") else None
    if not osmium_cli:
        return None
    w, s, e, n = bbox
    pbf = extract_for((s + n) / 2, (w + e) / 2, cache)
    if not pbf:
        return None
    cut = out.with_name("osm_cut.osm.pbf")
    t0 = time.time()
    proc = subprocess.run(
        [osmium_cli, "extract", "-b", f"{w:.6f},{s:.6f},{e:.6f},{n:.6f}", "-s", "complete_ways", "--overwrite", "-o", str(cut), str(pbf)],
        capture_output=True, text=True, timeout=900,
    )
    if proc.returncode != 0:
        print(f"[osm] warning: osmium extract failed ({(proc.stderr or proc.stdout).strip()[-200:]})", flush=True)
        return None
    data = overpass_json(cut)
    cut.unlink(missing_ok=True)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(data), encoding="utf-8")
    print(f"[osm] {len(data['elements'])} elements from {pbf.name} in {time.time() - t0:.0f} s -> {out}", flush=True)
    return out
