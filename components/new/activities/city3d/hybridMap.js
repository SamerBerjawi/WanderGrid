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

// The id of the grid square that contains (lat, lon), as areaCellFor in utils/cityMapStyle.ts makes it.
export function cellIdFor(lat, lon) {
  const part = (i) => (i < 0 ? `m${-i}` : `${i}`);
  const iLat = Math.floor((lat * M_PER_DEG) / CELL_M);
  const cLat = ((iLat + 0.5) * CELL_M) / M_PER_DEG;
  const iLon = Math.floor(lon / (CELL_M / (M_PER_DEG * Math.cos((cLat * Math.PI) / 180))));
  return `c${part(iLat)}_${part(iLon)}`;
}

// The areas that reach into the view [west, south, east, north], nearest to (lng, lat) first, at most `max`.
// A hand-made area is left out once the grid square at its centre is built (the grid squares replace it; drawn
// together, the two grounds would overlap and flicker). A grid square whose centre lies inside a hand-made area
// that is shown is left out.
export function pickAreas(areas, view, lng, lat, zoom, minZoom = 14, max = 9) {
  if (zoom < minZoom) return [];
  const [vw, vs, ve, vn] = view;
  const k = Math.cos((lat * Math.PI) / 180);
  const gridIds = new Set(areas.filter((a) => GRID_ID.test(String(a.id))).map((a) => String(a.id)));
  const hits = [];
  for (const a of areas) {
    if (!GRID_ID.test(String(a.id)) && gridIds.has(cellIdFor(a.origin[0], a.origin[1]))) continue;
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
  beforeId, // our layer goes under this map layer (for example the activities) when it exists
  maxAreas = 9, // squares drawn at once: everything on screen at street level
  keepAreas = 12, // built squares kept in memory for panning back
  layerId = "hybrid-city",
}) {
  const visible = { ...layers };
  const used = new Map(); // key of a square in the scene -> { area, used }
  const loading = new Set();
  let shown = []; // areas drawn now, nearest to the centre first
  let current = null; // the area under the centre (caption), else the nearest drawn one
  let enabled = true;
  let scene = null;
  let scenePromise = null;
  let failedAt = new Map(); // area key -> time of the last failed load (retry on a later move)

  // An area that was built again (new `built` time in the list) gets a fresh bundle, not the one loaded before.
  const keyOf = (area) => `${area.id}@${area.built || ""}`;

  // The one layer that draws every square (cityHybrid.js and three.js load on first use).
  const getScene = () =>
    (scenePromise ||= import("./cityHybrid.js").then((mod) => {
      scene = mod.createHybridScene({
        mapboxgl, id: layerId, theme, useHostLandmarks, lightPreset,
        onStats: (key, st) => {
          const e = used.get(key);
          if (e) onStats?.(e.area, st);
        },
      });
      for (const [k, on] of Object.entries(visible)) scene.setVisible(k, on);
      ensureLayer();
      return scene;
    }));

  function ensureLayer() {
    if (!scene || map.getLayer(layerId)) return;
    map.addLayer(scene.layer, beforeId && map.getLayer(beforeId) ? beforeId : undefined);
    // A new layer (after a style change) starts empty.
    used.clear();
  }

  async function load(area) {
    const key = keyOf(area);
    if (loading.has(key) || Date.now() - (failedAt.get(key) || 0) < 15000) return;
    loading.add(key);
    let bundle = null;
    let sc = null;
    try {
      [bundle, sc] = await Promise.all([loadBundle(area), getScene()]);
    } catch (err) {
      onError?.(`Could not load ${area.id}: ${err?.message || err}`);
    }
    loading.delete(key);
    if (!bundle || !sc) {
      if (bundle === null) onError?.(`No bundle for ${area.id}`);
      failedAt.set(key, Date.now());
      return;
    }
    failedAt.delete(key);
    ensureLayer();
    // Drop an older build of the same square.
    for (const [k, e] of used) {
      if (k !== key && e.area.id === area.id) {
        sc.remove(k);
        used.delete(k);
      }
    }
    sc.add(key, bundle, { origin: area.origin, clip: areaCellBounds(area) });
    used.set(key, { area, used: Date.now() });
    trim();
    sc.setDrawn(shown.map(keyOf));
  }

  // Keep at most keepAreas squares; the least recently drawn ones go first.
  function trim() {
    if (used.size <= keepAreas) return;
    const drawn = new Set(shown.map(keyOf));
    const old = [...used.entries()].filter(([k]) => !drawn.has(k)).sort((p, q) => p[1].used - q[1].used);
    for (const [k] of old.slice(0, used.size - keepAreas)) {
      scene?.remove(k);
      used.delete(k);
    }
  }

  function update() {
    const c = map.getCenter();
    const b = map.getBounds();
    const view = b ? [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()] : [c.lng, c.lat, c.lng, c.lat];
    shown = enabled ? pickAreas(areas, view, c.lng, c.lat, map.getZoom(), minZoom, maxAreas) : [];
    const next = pickArea(shown, c.lng, c.lat, map.getZoom(), minZoom) || shown[0] || null;
    if ((next?.id ?? null) !== (current?.id ?? null) || (next && !current) || (!next && current)) {
      current = next;
      onCoverage?.(next);
    }
    if (scene) ensureLayer();
    for (const a of shown) {
      const e = used.get(keyOf(a));
      if (e) e.used = Date.now();
      else load(a);
    }
    scene?.setDrawn(shown.map(keyOf));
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
      scene?.setLightPreset(name);
    },
    setVisible(key, on) {
      visible[key] = on;
      scene?.setVisible(key, on);
    },
    refresh: () => {
      failedAt = new Map();
      update();
    },
    destroy() {
      map.off("moveend", onMove);
      if (map.getLayer(layerId)) map.removeLayer(layerId);
      used.clear();
    },
  };
}
