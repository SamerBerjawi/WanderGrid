"""Shared helpers for the city area builders: HTTP, Web Mercator tiles, Mapbox Vector Tile and Terrarium decoding,
Belgian Lambert 72, UrbIS GeoPackage geometry and triangulation, and the area file writer.

Adapted from the Traquets scripts (build_hex_tier3, fetch_corridor_park, fetch_urbis_3d, fetch_brussels_extras),
keeping only what the area builders use. Python stdlib only.
"""

from __future__ import annotations

import contextlib
import gzip
import json
import math
import os
import struct
import threading
import urllib.request
import zlib
from datetime import datetime, timezone
from pathlib import Path
from typing import Any


# ---- adapted from Traquets scripts/build_hex_tier3.py

# Shared tile cache (OpenFreeMap vector tiles, Terrarium elevation). The CLIs point it at their --cache folder.
RAW_DIR = Path(".cache") / "city-areas" / "tiles"

TILEJSON_CACHE = RAW_DIR / "openfreemap_tilejson.json"


def set_cache(folder: Path) -> None:
    """Keep downloaded tiles under <folder>/tiles."""
    global RAW_DIR, TILEJSON_CACHE
    RAW_DIR = Path(folder) / "tiles"
    TILEJSON_CACHE = RAW_DIR / "openfreemap_tilejson.json"

DEFAULT_OPENFREEMAP_TPL = "https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf"

TERRARIUM_URL_TPL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"

EARTH_R = 6378137.0

ZOOM_CHUNK = 14

USER_AGENT = "WanderGrid-city-areas/1.0"

_FETCH_LOCK = threading.Lock()

def _atomic_write_bytes(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    tmp = path.with_name(f".{path.name}.{os.getpid()}.{threading.get_ident()}.tmp")
    tmp.write_bytes(data)
    os.replace(tmp, path)

def ll_to_merc(lat: float, lon: float) -> tuple[float, float]:
    clamped_lat = max(-85.05112878, min(85.05112878, lat))
    mx = EARTH_R * math.radians(lon)
    my = EARTH_R * math.log(math.tan(math.pi / 4.0 + math.radians(clamped_lat) / 2.0))
    return mx, my

def merc_to_ll(mx: float, my: float) -> tuple[float, float]:
    lon = math.degrees(mx / EARTH_R)
    lat = math.degrees(2.0 * math.atan(math.exp(my / EARTH_R)) - math.pi / 2.0)
    return lon, lat

def ll_to_tile(lat: float, lon: float, z: int = ZOOM_CHUNK) -> tuple[int, int]:
    n = 1 << z
    tx = max(0, min(n - 1, int((lon + 180.0) / 360.0 * n)))
    lat_r = math.radians(max(-85.05, min(85.05, lat)))
    ty = max(0, min(n - 1, int((1.0 - math.asinh(math.tan(lat_r)) / math.pi) / 2.0 * n)))
    return tx, ty

def tile_merc_bounds(tx: int, ty: int, z: int = ZOOM_CHUNK) -> tuple[float, float, float, float]:
    world = 2.0 * math.pi * EARTH_R
    span = world / float(1 << z)
    mx_left = -math.pi * EARTH_R + tx * span
    my_top = math.pi * EARTH_R - ty * span
    return mx_left, my_top, span, my_top - span

def http_get(url: str, timeout: int = 60) -> bytes:
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.read()

def get_openfreemap_template(offline: bool = False) -> str:
    if TILEJSON_CACHE.is_file():
        try:
            tj = json.loads(TILEJSON_CACHE.read_text(encoding="utf-8"))
            if tj.get("tiles"):
                return str(tj["tiles"][0])
        except Exception:
            pass
    if offline:
        return DEFAULT_OPENFREEMAP_TPL
    try:
        raw = http_get("https://tiles.openfreemap.org/planet", timeout=15)
        tj = json.loads(raw.decode("utf-8"))
        if tj.get("tiles"):
            RAW_DIR.mkdir(parents=True, exist_ok=True)
            TILEJSON_CACHE.write_text(json.dumps(tj), encoding="utf-8")
            return str(tj["tiles"][0])
    except Exception:
        pass
    return DEFAULT_OPENFREEMAP_TPL

def _read_varint(buf: bytes, i: int) -> tuple[int, int]:
    val = shift = 0
    while True:
        b = buf[i]
        i += 1
        val |= (b & 0x7F) << shift
        if not (b & 0x80):
            return val, i
        shift += 7

def _skip_field(buf: bytes, i: int, wire_type: int) -> int:
    if wire_type == 0:
        _, i = _read_varint(buf, i)
        return i
    if wire_type == 2:
        ln, i = _read_varint(buf, i)
        return i + ln
    if wire_type == 5:
        return i + 4
    if wire_type == 1:
        return i + 8
    return len(buf)

def decode_mvt(raw: bytes) -> dict[str, list[tuple[int, dict[str, Any], list[list[tuple[float, float]]]]]]:
    """Decode an uncompressed or gzip-compressed Mapbox Vector Tile (.pbf).

    Returns {layer_name: [(geom_type, properties_dict, [ring_or_line_uv, ...]), ...]}
    where u, v are normalized in [0..1] (u=West->East, v=North->South).
    """
    if raw[:2] == b"\x1f\x8b":
        raw = gzip.decompress(raw)

    layers: dict[str, list[tuple[int, dict[str, Any], list[list[tuple[float, float]]]]]] = {}
    i, n = 0, len(raw)

    while i < n:
        tag, i = _read_varint(raw, i)
        fn, wt = tag >> 3, tag & 7
        if fn != 3 or wt != 2:
            i = _skip_field(raw, i, wt)
            continue

        ln, i = _read_varint(raw, i)
        end = i + ln
        j = i
        lname = ""
        extent = 4096
        keys: list[str] = []
        vals: list[Any] = []
        raw_feats: list[bytes] = []

        while j < end:
            t2, j = _read_varint(raw, j)
            f2, w2 = t2 >> 3, t2 & 7
            if f2 == 1 and w2 == 2:
                l2, j = _read_varint(raw, j)
                lname = raw[j : j + l2].decode("utf-8", errors="ignore")
                j += l2
            elif f2 == 2 and w2 == 2:
                l2, j = _read_varint(raw, j)
                raw_feats.append(raw[j : j + l2])
                j += l2
            elif f2 == 3 and w2 == 2:
                l2, j = _read_varint(raw, j)
                keys.append(raw[j : j + l2].decode("utf-8", errors="ignore"))
                j += l2
            elif f2 == 4 and w2 == 2:
                l2, j = _read_varint(raw, j)
                ve = j + l2
                v: Any = None
                while j < ve:
                    t3, j = _read_varint(raw, j)
                    f3, w3 = t3 >> 3, t3 & 7
                    if f3 == 1 and w3 == 2:
                        l3, j = _read_varint(raw, j)
                        v = raw[j : j + l3].decode("utf-8", errors="ignore")
                        j += l3
                    elif f3 == 2 and w3 == 5:
                        v = struct.unpack_from("<f", raw, j)[0]
                        j += 4
                    elif f3 == 3 and w3 == 1:
                        v = struct.unpack_from("<d", raw, j)[0]
                        j += 8
                    elif f3 in (4, 5) and w3 == 0:
                        v, j = _read_varint(raw, j)
                    elif f3 == 6 and w3 == 0:
                        zv, j = _read_varint(raw, j)
                        v = (zv >> 1) ^ -(zv & 1)
                    elif f3 == 7 and w3 == 0:
                        bv, j = _read_varint(raw, j)
                        v = bool(bv)
                    else:
                        j = _skip_field(raw, j, w3)
                vals.append(v)
                j = ve
            elif f2 == 5 and w2 == 0:
                extent, j = _read_varint(raw, j)
            else:
                j = _skip_field(raw, j, w2)

        inv_ext = 1.0 / float(max(1, extent))
        feats: list[tuple[int, dict[str, Any], list[list[tuple[float, float]]]]] = []
        for fb in raw_feats:
            k, fn_len = 0, len(fb)
            ftags: list[int] = []
            gtype = 0
            gints: list[int] = []
            while k < fn_len:
                t3, k = _read_varint(fb, k)
                f3, w3 = t3 >> 3, t3 & 7
                if f3 == 2 and w3 == 2:
                    l3, k = _read_varint(fb, k)
                    ke = k + l3
                    while k < ke:
                        iv, k = _read_varint(fb, k)
                        ftags.append(iv)
                elif f3 == 3 and w3 == 0:
                    gtype, k = _read_varint(fb, k)
                elif f3 == 4 and w3 == 2:
                    l3, k = _read_varint(fb, k)
                    ke = k + l3
                    while k < ke:
                        iv, k = _read_varint(fb, k)
                        gints.append(iv)
                else:
                    k = _skip_field(fb, k, w3)

            props: dict[str, Any] = {}
            for p_idx in range(0, len(ftags) - 1, 2):
                ki, vi = ftags[p_idx], ftags[p_idx + 1]
                if ki < len(keys) and vi < len(vals):
                    props[keys[ki]] = vals[vi]

            parts: list[list[tuple[float, float]]] = []
            cur: list[tuple[float, float]] = []
            px = py = 0
            gi = 0
            while gi < len(gints):
                cmd_int = gints[gi]
                gi += 1
                cmd = cmd_int & 7
                cnt = cmd_int >> 3
                if cmd == 1:
                    for _ in range(cnt):
                        if cur:
                            parts.append(cur)
                            cur = []
                        dx, dy = gints[gi], gints[gi + 1]
                        gi += 2
                        px += (dx >> 1) ^ -(dx & 1)
                        py += (dy >> 1) ^ -(dy & 1)
                        cur = [(px * inv_ext, py * inv_ext)]
                elif cmd == 2:
                    for _ in range(cnt):
                        dx, dy = gints[gi], gints[gi + 1]
                        gi += 2
                        px += (dx >> 1) ^ -(dx & 1)
                        py += (dy >> 1) ^ -(dy & 1)
                        cur.append((px * inv_ext, py * inv_ext))
                elif cmd == 7:
                    if cur:
                        parts.append(cur)
                        cur = []
            if cur:
                parts.append(cur)
            feats.append((gtype, props, parts))

        layers[lname] = feats
        i = end

    return layers

def decode_terrarium_elevs(png_path: Path) -> tuple[int, int, list[float]]:
    """Decode an AWS Terrarium DEM PNG into (w, h, elev_meters_list)."""
    w, h, rgb = decode_png_rgb(png_path)
    total = w * h
    elevs = [0.0] * total
    for idx in range(total):
        o = idx * 3
        elevs[idx] = (rgb[o] * 256.0 + rgb[o + 1] + rgb[o + 2] / 256.0) - 32768.0
    return w, h, elevs

def sample_elev_grid(w: int, h: int, elevs: list[float], u: float, v: float) -> float:
    gx = max(0.0, min(float(w - 1), u * (w - 1)))
    gy = max(0.0, min(float(h - 1), v * (h - 1)))
    ix = min(w - 2, int(gx))
    iy = min(h - 2, int(gy))
    fx = gx - ix
    fy = gy - iy
    i0 = iy * w + ix
    h00 = elevs[i0]
    h10 = elevs[i0 + 1]
    h01 = elevs[i0 + w]
    h11 = elevs[i0 + w + 1]
    return (h00 * (1.0 - fx) + h10 * fx) * (1.0 - fy) + (h01 * (1.0 - fx) + h11 * fx) * fy

def ensure_dem_tile(tx: int, ty: int, offline: bool = False, force: bool = False) -> Path:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    out = RAW_DIR / f"dem_{ZOOM_CHUNK}_{tx}_{ty}.png"
    if out.is_file() and out.stat().st_size > 100 and not force:
        return out
    if offline:
        raise FileNotFoundError(f"Offline Terrarium DEM cache missing: {out.name}")
    with _FETCH_LOCK:
        if out.is_file() and out.stat().st_size > 100 and not force:
            return out
    url = TERRARIUM_URL_TPL.format(z=ZOOM_CHUNK, x=tx, y=ty)
    raw = http_get(url, timeout=30)
    if not raw.startswith(b"\x89PNG\r\n\x1a\n"):
        raise ValueError(f"Invalid PNG from Terrarium DEM {tx}/{ty}")
    _atomic_write_bytes(out, raw)
    return out

def ensure_mvt_tile(tx: int, ty: int, tpl: str, offline: bool = False, force: bool = False) -> Path:
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    out = RAW_DIR / f"vec_{ZOOM_CHUNK}_{tx}_{ty}.pbf"
    if out.is_file() and out.stat().st_size > 20 and not force:
        return out
    if offline:
        raise FileNotFoundError(f"Offline MVT vector cache missing: {out.name}")
    url = tpl.replace("{z}", str(ZOOM_CHUNK)).replace("{x}", str(tx)).replace("{y}", str(ty))
    raw = http_get(url, timeout=30)
    _atomic_write_bytes(out, raw)
    return out

def _poly_area_signed_2d(pts: list[tuple[float, float]]) -> float:
    a = 0.0
    n = len(pts)
    for i in range(n):
        x0, y0 = pts[i]
        x1, y1 = pts[(i + 1) % n]
        a += x0 * y1 - x1 * y0
    return a * 0.5

def _split_mvt_polygons(parts: list[list[tuple[float, float]]]) -> list[list[list[tuple[float, float]]]]:
    """Group MVT ring sequences (screen coords: +y down -> area > 0 is outer, < 0 is hole)."""
    polys: list[list[list[tuple[float, float]]]] = []
    for ring in parts:
        if len(ring) < 3:
            continue
        sa = _poly_area_signed_2d(ring)
        if sa > 0:
            polys.append([ring])
        elif sa < 0 and polys:
            polys[-1].append(ring)
    return polys


# ---- adapted from Traquets scripts/fetch_corridor_park.py

MOBIGIS_WFS = "https://data.mobility.brussels/geoserver/bm_public_space/ows"

def wgs84_to_lambert72(lon_deg: float, lat_deg: float) -> tuple[float, float]:
    """Convert WGS84 (lon, lat) degrees to EPSG:31370 Belgian Lambert 72 (X, Y)."""
    a_w, f_w = 6378137.0, 1.0 / 298.257223563
    e2_w = 2.0 * f_w - f_w * f_w
    phi, lam = math.radians(lat_deg), math.radians(lon_deg)
    nu = a_w / math.sqrt(1.0 - e2_w * math.sin(phi) ** 2)
    x_e = nu * math.cos(phi) * math.cos(lam)
    y_e = nu * math.cos(phi) * math.sin(lam)
    z_e = nu * (1.0 - e2_w) * math.sin(phi)

    arcsec = math.pi / (180.0 * 3600.0)
    dx, dy, dz = -106.869, 52.2978, -103.724
    rx, ry, rz = 0.3366 * arcsec, -0.457 * arcsec, 1.8422 * arcsec
    ds = -1.2747e-6
    px, py, pz = (x_e - dx) / (1.0 + ds), (y_e - dy) / (1.0 + ds), (z_e - dz) / (1.0 + ds)
    x_l = px + rz * py - ry * pz
    y_l = -rz * px + py + rx * pz
    z_l = ry * px - rx * py + pz

    a_i, f_i = 6378388.0, 1.0 / 297.0
    e2_i = 2.0 * f_i - f_i * f_i
    e_i = math.sqrt(e2_i)
    lam_i = math.atan2(y_l, x_l)
    p = math.hypot(x_l, y_l)
    phi_i = math.atan2(z_l, p * (1.0 - e2_i))
    for _ in range(6):
        nu_i = a_i / math.sqrt(1.0 - e2_i * math.sin(phi_i) ** 2)
        phi_i = math.atan2(z_l + e2_i * nu_i * math.sin(phi_i), p)

    phi1 = math.radians(51.16666723333333)
    phi2 = math.radians(49.8333339)
    lam0 = math.radians(4.367486666666666)
    x_f, y_f = 150000.01256, 5400088.4378

    def m_fn(ph: float) -> float:
        return math.cos(ph) / math.sqrt(1.0 - e2_i * math.sin(ph) ** 2)

    def t_fn(ph: float) -> float:
        s = e_i * math.sin(ph)
        return math.tan(math.pi / 4.0 - ph / 2.0) / (((1.0 - s) / (1.0 + s)) ** (e_i / 2.0))

    m1, m2 = m_fn(phi1), m_fn(phi2)
    t1, t2 = t_fn(phi1), t_fn(phi2)
    n = (math.log(m1) - math.log(m2)) / (math.log(t1) - math.log(t2))
    f_val = m1 / (n * (t1 ** n))
    r = a_i * f_val * (t_fn(phi_i) ** n)
    theta = n * (lam_i - lam0)
    return (x_f + r * math.sin(theta), y_f - r * math.cos(theta))

def lambert72_to_wgs84(
    x_31370: float,
    y_31370: float,
    ref_lon: float = 4.367486666666666,
    ref_lat: float = 50.8,
) -> tuple[float, float]:
    """Invert wgs84_to_lambert72 via 4-step numerical Jacobian (<1e-7 deg accuracy)."""
    lon, lat = ref_lon, ref_lat
    eps = 1e-5
    for _ in range(4):
        cx, cy = wgs84_to_lambert72(lon, lat)
        ex, ey = x_31370 - cx, y_31370 - cy
        if abs(ex) < 1e-3 and abs(ey) < 1e-3:
            break
        dx_dlon = (wgs84_to_lambert72(lon + eps, lat)[0] - cx) / eps
        dy_dlat = (wgs84_to_lambert72(lon, lat + eps)[1] - cy) / eps
        lon += ex / dx_dlon
        lat += ey / dy_dlat
    return lon, lat

def classify_tree_style(essence: str | None = None, leaf_type: str | None = None, height: float = 10.0) -> int:
    """Map species / leaf type / maturity into 6 visual foliage styles (0..5)."""
    low = (essence or "").lower()
    if any(k in low for k in ("atropunicea", "purpurea", "crimson", "royal red", "rubrifolia", "nigra", "cerasifera")):
        return 4  # Copper beech / purple ornamental
    if leaf_type == "needleleaved" or any(
        k in low for k in ("pinus", "picea", "abies", "taxus", "cedrus", "larix", "cupressus", "thuja", "pseudotsuga", "chamaecyparis", "sequoia", "tsuga", "ginkgo")
    ):
        return 3  # Conifer
    if any(k in low for k in ("betula", "populus", "salix", "robinia", "alnus", "sorbus", "gleditsia")):
        return 2  # Airy / pale foliage
    if any(k in low for k in ("tilia", "aesculus", "carpinus", "castanea", "corylus", "juglans")):
        return 1  # Warm dense park foliage
    if height >= 20.0:
        return 5  # Mature deep woodland canopy
    return 0


# ---- adapted from Traquets scripts/fetch_urbis_3d.py

def parse_gpkg_wkb_polygons(blob: bytes) -> list[list[list[tuple[float, float, float]]]]:
    """Parse a GeoPackage Geometry BLOB into list of Polygons -> list of Rings -> list of (X, Y, Z)."""
    if len(blob) < 8 or blob[:2] != b"GP":
        raise ValueError("Invalid GeoPackage geometry header")
    flags = blob[3]
    env_ind = (flags >> 1) & 0x07
    env_sizes = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}
    if env_ind not in env_sizes:
        raise ValueError(f"Unsupported GeoPackage envelope indicator: {env_ind}")
    off = 8 + env_sizes[env_ind]

    def read_geom(pos: int) -> tuple[list[list[list[tuple[float, float, float]]]], int]:
        bo = "<" if blob[pos] == 1 else ">"
        raw_type = struct.unpack_from(bo + "I", blob, pos + 1)[0]
        pos += 5
        if raw_type & 0x80000000:
            has_z = True
            has_m = bool(raw_type & 0x40000000)
            if raw_type & 0x20000000:
                pos += 4  # SRID in EWKB
            base = raw_type & 0xFF
        else:
            has_z = (raw_type // 1000) in (1, 3)
            has_m = (raw_type // 1000) in (2, 3)
            base = raw_type % 1000
        dims = 2 + (1 if has_z else 0) + (1 if has_m else 0)

        if base == 3:  # Polygon
            nrings = struct.unpack_from(bo + "I", blob, pos)[0]
            pos += 4
            rings: list[list[tuple[float, float, float]]] = []
            for _ in range(nrings):
                npts = struct.unpack_from(bo + "I", blob, pos)[0]
                pos += 4
                pts: list[tuple[float, float, float]] = []
                for _ in range(npts):
                    vals = struct.unpack_from(bo + "d" * dims, blob, pos)
                    pos += 8 * dims
                    pts.append((vals[0], vals[1], vals[2] if has_z else 0.0))
                rings.append(pts)
            return [rings], pos
        if base == 6:  # MultiPolygon
            ngeoms = struct.unpack_from(bo + "I", blob, pos)[0]
            pos += 4
            polys: list[list[list[tuple[float, float, float]]]] = []
            for _ in range(ngeoms):
                sub, pos = read_geom(pos)
                polys.extend(sub)
            return polys, pos
        raise ValueError(f"Unsupported WKB geometry type: {raw_type}")

    polys, _ = read_geom(off)
    return polys

def clean_ring_3d(ring: list[tuple[float, float, float]]) -> list[tuple[float, float, float]]:
    """Remove duplicate closing vertex and tiny consecutive duplicate edges."""
    if not ring:
        return []
    out: list[tuple[float, float, float]] = []
    for pt in ring:
        if not out or math.hypot(pt[0] - out[-1][0], pt[1] - out[-1][1]) + abs(pt[2] - out[-1][2]) > 1e-5:
            out.append(pt)
    if len(out) > 1 and (math.hypot(out[0][0] - out[-1][0], out[0][1] - out[-1][1]) + abs(out[0][2] - out[-1][2]) <= 1e-5):
        out.pop()
    return out

def newell_normal(pts: list[tuple[float, float, float]]) -> tuple[float, float, float]:
    """Compute polygon normal in source CRS using Newell's method."""
    nx = ny = nz = 0.0
    n = len(pts)
    for i in range(n):
        x1, y1, z1 = pts[i]
        x2, y2, z2 = pts[(i + 1) % n]
        nx += (y1 - y2) * (z1 + z2)
        ny += (z1 - z2) * (x1 + x2)
        nz += (x1 - x2) * (y1 + y2)
    length = math.sqrt(nx * nx + ny * ny + nz * nz)
    if length < 1e-8:
        return (0.0, 0.0, 0.0)
    return (nx / length, ny / length, nz / length)

def signed_area_2d(poly: list[tuple[float, float]]) -> float:
    a = 0.0
    n = len(poly)
    for i in range(n):
        x0, y0 = poly[i]
        x1, y1 = poly[(i + 1) % n]
        a += x0 * y1 - x1 * y0
    return 0.5 * a

def cross_2d(o: tuple[float, float], a: tuple[float, float], b: tuple[float, float]) -> float:
    return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

def segs_intersect_proper(
    a: tuple[float, float],
    b: tuple[float, float],
    c: tuple[float, float],
    d: tuple[float, float],
) -> bool:
    """Return True if closed/open segments AB and CD intersect away from shared endpoints."""
    def orient(p: tuple[float, float], q: tuple[float, float], r: tuple[float, float]) -> float:
        return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0])

    o1 = orient(a, b, c)
    o2 = orient(a, b, d)
    o3 = orient(c, d, a)
    o4 = orient(c, d, b)
    eps = 1e-9
    return (o1 * o2 < -eps) and (o3 * o4 < -eps)

def bridge_holes(
    outer_uv: list[tuple[float, float]],
    outer_3d: list[tuple[float, float, float]],
    holes_uv: list[list[tuple[float, float]]],
    holes_3d: list[list[tuple[float, float, float]]],
) -> tuple[list[tuple[float, float]], list[tuple[float, float, float]]]:
    """Merge CW inner holes into CCW outer ring via visible bridges (with graceful fallback)."""
    merged_uv = list(outer_uv)
    merged_3d = list(outer_3d)

    # Process holes sorted by rightmost vertex X descending
    hole_pairs = list(zip(holes_uv, holes_3d))
    hole_pairs.sort(key=lambda pair: max(p[0] for p in pair[0]), reverse=True)

    for h_uv, h_3d in hole_pairs:
        if len(h_uv) < 3:
            continue
        hi = max(range(len(h_uv)), key=lambda idx: (h_uv[idx][0], h_uv[idx][1]))
        hx, hy = h_uv[hi]

        # Find closest outer vertex with x >= hx that creates a non-intersecting bridge
        candidates = sorted(
            range(len(merged_uv)),
            key=lambda idx: (
                0 if merged_uv[idx][0] >= hx - 1e-6 else 1,
                math.hypot(merged_uv[idx][0] - hx, merged_uv[idx][1] - hy),
            ),
        )
        chosen = None
        for oi in candidates:
            ox, oy = merged_uv[oi]
            # Check bridge against existing outer + remaining hole edges
            blocked = False
            m = len(merged_uv)
            for k in range(m):
                p1, p2 = merged_uv[k], merged_uv[(k + 1) % m]
                if k == oi or (k + 1) % m == oi:
                    continue
                if segs_intersect_proper((hx, hy), (ox, oy), p1, p2):
                    blocked = True
                    break
            if not blocked:
                chosen = oi
                break

        if chosen is None:
            # Skip unbridgeable degenerate hole rather than corrupting the outer face
            continue

        # Reorder hole vertices starting from hi and wrap back to hi -> chosen
        rot_uv = h_uv[hi:] + h_uv[:hi] + [h_uv[hi]]
        rot_3d = h_3d[hi:] + h_3d[:hi] + [h_3d[hi]]
        oi = chosen
        merged_uv = merged_uv[: oi + 1] + rot_uv + [merged_uv[oi]] + merged_uv[oi + 1 :]
        merged_3d = merged_3d[: oi + 1] + rot_3d + [merged_3d[oi]] + merged_3d[oi + 1 :]

    return merged_uv, merged_3d

def point_in_triangle_2d(
    p: tuple[float, float],
    a: tuple[float, float],
    b: tuple[float, float],
    c: tuple[float, float],
) -> bool:
    eps = -1e-9
    return (
        cross_2d(a, b, p) >= eps
        and cross_2d(b, c, p) >= eps
        and cross_2d(c, a, p) >= eps
    )

def ear_clip_indices(poly_uv: list[tuple[float, float]]) -> list[tuple[int, int, int]]:
    """Ear-clipping triangulation returning index triples into poly_uv (assumed CCW)."""
    n = len(poly_uv)
    if n < 3:
        return []
    if n == 3:
        return [(0, 1, 2)]

    indices = list(range(n))
    tris: list[tuple[int, int, int]] = []
    max_iters = n * n * 2
    iters = 0
    cursor = 0

    while len(indices) > 3 and iters < max_iters:
        iters += 1
        m = len(indices)
        ear_found = False
        for step in range(m):
            pos = (cursor + step) % m
            prev_i = indices[(pos - 1) % m]
            curr_i = indices[pos]
            next_i = indices[(pos + 1) % m]

            a, b, c = poly_uv[prev_i], poly_uv[curr_i], poly_uv[next_i]
            if cross_2d(a, b, c) <= 1e-9:
                continue

            contains_other = False
            for test_pos in range(m):
                if test_pos in ((pos - 1) % m, pos, (pos + 1) % m):
                    continue
                ti = indices[test_pos]
                p = poly_uv[ti]
                # Skip identical duplicate bridge vertices
                if (
                    abs(p[0] - a[0]) < 1e-8 and abs(p[1] - a[1]) < 1e-8
                ) or (
                    abs(p[0] - b[0]) < 1e-8 and abs(p[1] - b[1]) < 1e-8
                ) or (
                    abs(p[0] - c[0]) < 1e-8 and abs(p[1] - c[1]) < 1e-8
                ):
                    continue
                if point_in_triangle_2d(p, a, b, c):
                    contains_other = True
                    break

            if not contains_other:
                tris.append((prev_i, curr_i, next_i))
                indices.pop(pos)
                cursor = pos % len(indices)
                ear_found = True
                break

        if not ear_found:
            break

    if len(indices) == 3:
        tris.append((indices[0], indices[1], indices[2]))
    elif len(indices) > 3:
        # Degenerate self-touching fallback fan on remaining convex/collinear verts
        for k in range(1, len(indices) - 1):
            a, b, c = poly_uv[indices[0]], poly_uv[indices[k]], poly_uv[indices[k + 1]]
            if abs(cross_2d(a, b, c)) > 1e-8:
                tris.append((indices[0], indices[k], indices[k + 1]))
    return tris

def triangulate_3d_polygon(
    rings_3d: list[list[tuple[float, float, float]]]
) -> list[tuple[tuple[float, float, float], tuple[float, float, float], tuple[float, float, float]]]:
    """Triangulate a 3D planar polygon with optional interior hole rings."""
    cleaned_rings = [clean_ring_3d(r) for r in rings_3d]
    cleaned_rings = [r for r in cleaned_rings if len(r) >= 3]
    if not cleaned_rings:
        return []

    outer = cleaned_rings[0]
    nvec = newell_normal(outer)
    if nvec == (0.0, 0.0, 0.0):
        return []

    # Build orthonormal basis (U, V) on face plane
    nx, ny, nz = nvec
    ref = (1.0, 0.0, 0.0) if abs(nx) < 0.8 else (0.0, 1.0, 0.0)
    # U = normalize(cross(ref, N))
    ux = ref[1] * nz - ref[2] * ny
    uy = ref[2] * nx - ref[0] * nz
    uz = ref[0] * ny - ref[1] * nx
    ulen = math.sqrt(ux * ux + uy * uy + uz * uz)
    if ulen < 1e-9:
        return []
    ux, uy, uz = ux / ulen, uy / ulen, uz / ulen
    # V = cross(N, U)
    vx = ny * uz - nz * uy
    vy = nz * ux - nx * uz
    vz = nx * uy - ny * ux

    ox, oy, oz = outer[0]

    def proj(pt: tuple[float, float, float]) -> tuple[float, float]:
        dx, dy, dz = pt[0] - ox, pt[1] - oy, pt[2] - oz
        return (dx * ux + dy * uy + dz * uz, dx * vx + dy * vy + dz * vz)

    outer_uv = [proj(p) for p in outer]
    outer_3d = list(outer)
    if signed_area_2d(outer_uv) < 0:
        outer_uv.reverse()
        outer_3d.reverse()

    holes_uv: list[list[tuple[float, float]]] = []
    holes_3d: list[list[tuple[float, float, float]]] = []
    for hr in cleaned_rings[1:]:
        h_uv = [proj(p) for p in hr]
        h_3d = list(hr)
        if signed_area_2d(h_uv) > 0:
            h_uv.reverse()
            h_3d.reverse()
        holes_uv.append(h_uv)
        holes_3d.append(h_3d)

    if holes_uv:
        merged_uv, merged_3d = bridge_holes(outer_uv, outer_3d, holes_uv, holes_3d)
    else:
        merged_uv, merged_3d = outer_uv, outer_3d

    tri_idx = ear_clip_indices(merged_uv)
    if not tri_idx and holes_uv:
        # Graceful fallback: triangulate outer ring alone so the roof/wall never disappears
        tri_idx = ear_clip_indices(outer_uv)
        merged_3d = outer_3d

    return [(merged_3d[i], merged_3d[j], merged_3d[k]) for i, j, k in tri_idx]


# ---- adapted from Traquets scripts/fetch_brussels_extras.py

URBIS_GRID_WMS = "https://geoservices-urbis.irisnet.be/geoserver/urbisgrid/ows"

URBIS_VEC_WFS = "https://geoservices-urbis.irisnet.be/geoserver/urbisvector/ows"

def decode_png_rgb(path: Path) -> tuple[int, int, bytearray]:
    """Decode an 8-bit non-interlaced RGB/RGBA PNG into (width, height, rgb_bytes)."""
    raw = path.read_bytes()
    if raw[:8] != b"\x89PNG\r\n\x1a\n":
        raise ValueError(f"Invalid PNG signature: {path}")

    pos = 8
    width = height = bit_depth = color_type = 0
    idat_chunks: list[bytes] = []
    while pos < len(raw):
        length, ctype = struct.unpack_from(">I4s", raw, pos)
        data = raw[pos + 8 : pos + 8 + length]
        pos += 12 + length
        if ctype == b"IHDR":
            width, height, bit_depth, color_type, comp, flt, inter = struct.unpack(">IIBBBBB", data)
            if bit_depth != 8 or color_type not in (2, 6) or inter != 0:
                raise ValueError(f"Unsupported PNG format in {path}: bd={bit_depth} ct={color_type} il={inter}")
        elif ctype == b"IDAT":
            idat_chunks.append(data)
        elif ctype == b"IEND":
            break

    bpp = 3 if color_type == 2 else 4
    stride = width * bpp
    decompressed = zlib.decompress(b"".join(idat_chunks))

    def paeth(a: int, b: int, c: int) -> int:
        p = a + b - c
        pa, pb, pc = abs(p - a), abs(p - b), abs(p - c)
        if pa <= pb and pa <= pc:
            return a
        return b if pb <= pc else c

    prev = bytearray(stride)
    rgb = bytearray(width * height * 3)
    in_off = 0
    out_off = 0
    for _ in range(height):
        ftype = decompressed[in_off]
        in_off += 1
        row = bytearray(decompressed[in_off : in_off + stride])
        in_off += stride
        if ftype == 1:
            for i in range(bpp, stride):
                row[i] = (row[i] + row[i - bpp]) & 0xFF
        elif ftype == 2:
            for i in range(stride):
                row[i] = (row[i] + prev[i]) & 0xFF
        elif ftype == 3:
            for i in range(stride):
                a = row[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + ((a + prev[i]) >> 1)) & 0xFF
        elif ftype == 4:
            for i in range(stride):
                a = row[i - bpp] if i >= bpp else 0
                b = prev[i]
                c = prev[i - bpp] if i >= bpp else 0
                row[i] = (row[i] + paeth(a, b, c)) & 0xFF
        elif ftype != 0:
            raise ValueError(f"Unknown PNG filter {ftype}")

        if bpp == 3:
            rgb[out_off : out_off + width * 3] = row
            out_off += width * 3
        else:
            for x in range(width):
                s = x * 4
                rgb[out_off] = row[s]
                rgb[out_off + 1] = row[s + 1]
                rgb[out_off + 2] = row[s + 2]
                out_off += 3
        prev = row

    return width, height, rgb


# ---- area files

AREA_ID_RE = r"^[a-z0-9][a-z0-9_-]{0,63}$"


@contextlib.contextmanager
def locked(path: Path):
    """Hold an exclusive lock on <path>.lock: builds run side by side and share the index and the downloads."""
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path.with_name(path.name + ".lock"), "w") as f:
        try:
            import fcntl  # noqa: PLC0415  (POSIX; the builder runs on Linux)

            fcntl.flock(f, fcntl.LOCK_EX)
        except ImportError:
            pass
        yield


def write_area(out_dir: Path, area_id: str, payload: dict) -> Path:
    """Write <out_dir>/<id>.json and add or replace its row in <out_dir>/index.json (what the server lists)."""
    import re

    if not re.match(AREA_ID_RE, area_id):
        raise SystemExit(f"area id {area_id!r}: use lowercase letters, digits, '-' and '_' (max 64)")
    out_dir.mkdir(parents=True, exist_ok=True)
    payload = {**payload, "name": area_id}
    dest = out_dir / f"{area_id}.json"
    tmp = dest.with_name(f".{dest.name}.tmp")
    tmp.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")
    os.replace(tmp, dest)
    index_path = out_dir / "index.json"
    with locked(index_path):
        _index_row(index_path, area_id, payload, dest)
    return dest


def _index_row(index_path: Path, area_id: str, payload: dict, dest: Path) -> None:
    try:
        index = json.loads(index_path.read_text(encoding="utf-8"))
    except (OSError, ValueError):
        index = {"version": 1, "areas": []}
    row = {
        "id": area_id,
        "label": payload.get("label") or area_id,
        "origin": payload["origin"],
        "bounds": payload["bounds"],
        "bytes": dest.stat().st_size,
        "format": payload.get("format", 1),
        "built": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }
    index["areas"] = sorted([a for a in index.get("areas", []) if a.get("id") != area_id] + [row], key=lambda a: a["id"])
    tmp = index_path.with_name(".index.json.tmp")
    tmp.write_text(json.dumps(index, indent=1), encoding="utf-8")
    os.replace(tmp, index_path)


def load_area(path: Path) -> dict:
    """Read an area file: WanderGrid JSON, or a Traquets `window.STYLISED_AREA = {...};` bundle."""
    text = path.read_text(encoding="utf-8")
    if not text.lstrip().startswith("{"):
        text = text[text.index("{"): text.rindex("}") + 1]
    return json.loads(text)
