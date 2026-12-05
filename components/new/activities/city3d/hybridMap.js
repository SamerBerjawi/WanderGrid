// Hike, Bike, Run 3D city map: the controller for our open-data city areas (tools/city-areas, served by
// GET /api/map/areas) inside the Mapbox GL JS v3 map running the Standard style. No page globals.
// Ported from Traquets (dashboard/hybrid_map.js).
//
//   const hybrid = attachHybrid({ map, mapboxgl, areas: HYBRID_AREA_INDEX, loadBundle, onCoverage });
//   onCoverage(area|null): inside one of our areas, hide Mapbox's show3dBuildings/Facades/Trees
//   (our survey buildings, trees and street detail replace them, Mapbox landmarks stay);
//   outside, Mapbox's own buildings come back.
//
// Mapbox content is only rendered, never read back, stored or proxied.

const R_EARTH = 6378137;

// Geographic box [west, south, east, north] of an area from its origin and local bounds
// ([xmin, xmax, zmin, zmax] metres, x east, z south, Web Mercator scaled by cos(lat0)).
export function areaLngLatBounds(area) {
  const [lat0, lon0] = area.origin;
  const [xmin, xmax, zmin, zmax] = area.bounds;
  const k = Math.cos((lat0 * Math.PI) / 180);
  const my0 = R_EARTH * Math.log(Math.tan(Math.PI / 4 + (lat0 * Math.PI) / 360));
  const lon = (x) => lon0 + (x / (R_EARTH * k)) * (180 / Math.PI);
  const lat = (z) => (2 * Math.atan(Math.exp((my0 - z / k) / R_EARTH)) - Math.PI / 2) * (180 / Math.PI);
  return [lon(xmin), lat(zmax), lon(xmax), lat(zmin)];
}

// The area whose box contains (lng, lat), if the map is zoomed in enough to show 3D.
export function pickArea(areas, lng, lat, zoom, minZoom = 14) {
  if (zoom < minZoom) return null;
  for (const a of areas) {
    const [w, s, e, n] = a.lngLatBounds || areaLngLatBounds(a);
    if (lng >= w && lng <= e && lat >= s && lat <= n) return a;
  }
  return null;
}

const GRID_ID = /^c(m?\d+)_(m?\d+)$/;
const CELL_M = 1200; // utils/cityMapStyle.ts AREA_CELL_M
const M_PER_DEG = 111320;

// The grid square [west, south, east, north] a grid area was built for (its origin is the square's centre), or null
// for a hand-made area. Neighbouring squares are drawn clipped to their own square, so they meet without seams.
export function areaCellBounds(area) {
  const m = GRID_ID.exec(String(area.id));
  if (!m) return null;
  // From the id's grid indices, as areaCellFor makes them (the origin is rounded to 6 decimals).
  const idx = (t) => (t[0] === "m" ? -Number(t.slice(1)) : Number(t));
  const iLat = idx(m[1]);
  const iLon = idx(m[2]);
  const cLat = ((iLat + 0.5) * CELL_M) / M_PER_DEG;
  const dLon = CELL_M / (M_PER_DEG * Math.cos((cLat * Math.PI) / 180));
  return [iLon * dLon, (iLat * CELL_M) / M_PER_DEG, (iLon + 1) * dLon, ((iLat + 1) * CELL_M) / M_PER_DEG];
}

// The areas that reach into the view [west, south, east, north], nearest to (lng, lat) first, at most `max`.
// A grid square whose centre lies inside a hand-made area that is shown is left out (the two would overlap).
export function pickAreas(areas, view, lng, lat, zoom, minZoom = 14, max = 9) {
  if (zoom < minZoom) return [];
  const [vw, vs, ve, vn] = view;
  const k = Math.cos((lat * Math.PI) / 180);
  const hits = [];
  for (const a of areas) {
    const [w, s, e, n] = areaCellBounds(a) || a.lngLatBounds || areaLngLatBounds(a);
    if (e < vw || w > ve || n < vs || s > vn) continue;
    const dx = Math.max(w - lng, 0, lng - e) * k;
    const dy = Math.max(s - lat, 0, lat - n);
    hits.push({ a, d: dx * dx + dy * dy, grid: GRID_ID.test(String(a.id)) });
  }
  hits.sort((p, q) => p.d - q.d);
  const out = [];
  for (const h of hits) {
    if (out.length >= max) break;
    if (h.grid) {
      const [lat0, lon0] = h.a.origin;
      const inside = out.some((o) => !GRID_ID.test(String(o.id)) && (() => {
        const [w, s, e, n] = o.lngLatBounds || areaLngLatBounds(o);
        return lon0 >= w && lon0 <= e && lat0 >= s && lat0 <= n;
      })());
      if (inside) continue;
    }
    out.push(h.a);
  }
  return out;
}

export function attachHybrid({
  map, mapboxgl, areas, loadBundle, minZoom = 14, useHostLandmarks = true, theme = "watercolour", lightPreset = "day",
  layers = { ground: true, buildings: true, trees: true, street: true }, onCoverage, onStats, onError,
  beforeId, // our layers go under this map layer (for example the activities) when it exists
  maxAreas = 9, // squares drawn at once: everything on screen at street level
  keepAreas = 16, // loaded squares kept in memory for panning back
}) {
  const visible = { ...layers };
  const built = new Map(); // area key -> { area, handle, layerId, used }
  const loading = new Set();
  let shown = []; // areas drawn now, nearest to the centre first
  let current = null; // the area under the centre (caption), else the nearest drawn one
  let enabled = true;
  let modPromise = null;
  let failedAt = new Map(); // area key -> time of the last failed load (retry on a later move)

  const layerModule = () => (modPromise ||= import("./cityHybrid.js"));
  // An area that was built again (new `built` time in the list) gets a fresh bundle, not the one loaded before.
  const keyOf = (area) => `${area.id}@${area.built || ""}`;
  const layerIdOf = (area) => `hybrid-${area.id}`;

  function attach(entry) {
    if (!enabled || !shown.some((a) => keyOf(a) === keyOf(entry.area))) return;
    if (!map.getLayer(entry.layerId)) map.addLayer(entry.handle.layer, beforeId && map.getLayer(beforeId) ? beforeId : undefined);
    for (const [k, on] of Object.entries(visible)) entry.handle.setVisible(k, on);
  }

  async function load(area) {
    const key = keyOf(area);
    if (loading.has(key) || Date.now() - (failedAt.get(key) || 0) < 15000) return;
    loading.add(key);
    let bundle = null;
    let mod = null;
    try {
      [bundle, mod] = await Promise.all([loadBundle(area), layerModule()]);
    } catch (err) {
      onError?.(`Could not load ${area.id}: ${err?.message || err}`);
    }
    loading.delete(key);
    if (!bundle || !mod) {
      if (bundle === null) onError?.(`No bundle for ${area.id}`);
      failedAt.set(key, Date.now());
      return;
    }
    failedAt.delete(key);
    // Drop an older build of the same square.
    for (const [k, e] of built) {
      if (k !== key && e.area.id === area.id) {
        if (map.getLayer(e.layerId)) map.removeLayer(e.layerId);
        built.delete(k);
      }
    }
    const handle = mod.createHybridLayer({
      mapboxgl, area: bundle, theme, useHostLandmarks, lightPreset, id: layerIdOf(area), clip: areaCellBounds(area),
      onStats: (st) => onStats?.(area, st),
    });
    const entry = { area, handle, layerId: handle.layer.id, used: Date.now() };
    built.set(key, entry);
    attach(entry);
    trim();
  }

  // Keep at most keepAreas loaded; the least recently drawn ones go first.
  function trim() {
    if (built.size <= keepAreas) return;
    const drawn = new Set(shown.map(keyOf));
    const old = [...built.entries()].filter(([k]) => !drawn.has(k)).sort((p, q) => p[1].used - q[1].used);
    for (const [k, e] of old.slice(0, built.size - keepAreas)) {
      if (map.getLayer(e.layerId)) map.removeLayer(e.layerId);
      built.delete(k);
    }
  }

  function update() {
    const c = map.getCenter();
    const b = map.getBounds();
    const view = b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : [c.lng, c.lat, c.lng, c.lat];
    shown = enabled ? pickAreas(areas, view, c.lng, c.lat, map.getZoom(), minZoom, maxAreas) : [];
    const drawn = new Set(shown.map(keyOf));
    for (const [k, e] of built) {
      if (!drawn.has(k) && map.getLayer(e.layerId)) map.removeLayer(e.layerId);
    }
    const next = pickArea(shown, c.lng, c.lat, map.getZoom(), minZoom) || shown[0] || null;
    if ((next?.id ?? null) !== (current?.id ?? null) || (next && !current) || (!next && current)) {
      current = next;
      onCoverage?.(next);
    }
    for (const a of shown) {
      const e = built.get(keyOf(a));
      if (e) {
        e.used = Date.now();
        attach(e);
      } else {
        load(a);
      }
    }
  }

  const onMove = () => update();
  map.on("moveend", onMove);
  // Call after the map's "style.load"; imports may still be loading, so also re-check once idle.
  update();
  if (!map.isStyleLoaded()) map.once("idle", () => update());

  return {
    get area() {
      return current;
    },
    get areas() {
      return shown;
    },
    setEnabled(on) {
      enabled = on;
      update();
    },
    // Follow Mapbox Standard's lightPreset (day, dawn, dusk, night).
    setLightPreset(name) {
      lightPreset = name;
      for (const e of built.values()) e.handle.setLightPreset(name);
    },
    setVisible(key, on) {
      visible[key] = on;
      for (const e of built.values()) e.handle.setVisible(key, on);
    },
    refresh: () => {
      failedAt = new Map();
      update();
    },
    destroy() {
      map.off("moveend", onMove);
      for (const e of built.values()) if (map.getLayer(e.layerId)) map.removeLayer(e.layerId);
      built.clear();
    },
  };
}
