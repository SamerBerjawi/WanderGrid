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

export function attachHybrid({
  map, mapboxgl, areas, loadBundle, minZoom = 14, useHostLandmarks = true, theme = "watercolour", lightPreset = "day",
  layers = { ground: true, buildings: true, trees: true, street: true }, onCoverage, onStats, onError,
  beforeId, // our layer goes under this map layer (for example the activities) when it exists
}) {
  const visible = { ...layers };
  const built = new Map(); // area id -> { handle, layerId }
  let current = null;
  let enabled = true;
  let modPromise = null;
  let pending = null;

  const layerModule = () => (modPromise ||= import("./cityHybrid.js"));

  // An area that was built again (new `built` time in the list) gets a fresh bundle, not the one loaded before.
  const keyOf = (area) => `${area.id}@${area.built || ""}`;

  async function show(area) {
    const key = keyOf(area);
    let entry = built.get(key);
    if (!entry) {
      const token = (pending = key);
      let bundle = null;
      let mod = null;
      try {
        [bundle, mod] = await Promise.all([loadBundle(area), layerModule()]);
      } catch (err) {
        bundle = null;
        onError?.(`Could not load ${area.id}: ${err?.message || err}`);
      }
      if (pending !== token) return;
      pending = null;
      if (!bundle || !mod) {
        if (bundle === null) onError?.(`No bundle for ${area.id}`);
        // Forget the area so the next camera move tries again (a file being rebuilt, a dropped connection).
        if (current?.id === area.id) current = null;
        return;
      }
      for (const [k, e] of built) {
        if (k.startsWith(`${area.id}@`)) {
          if (map.getLayer(e.layerId)) map.removeLayer(e.layerId);
          built.delete(k);
        }
      }
      const handle = mod.createHybridLayer({
        mapboxgl, area: bundle, theme, useHostLandmarks, lightPreset, id: `hybrid-${area.id}`,
        onStats: (st) => onStats?.(area, st),
      });
      entry = { handle, layerId: handle.layer.id };
      built.set(key, entry);
    }
    if (current?.id !== area.id || !enabled) return;
    if (!map.getLayer(entry.layerId)) map.addLayer(entry.handle.layer, beforeId && map.getLayer(beforeId) ? beforeId : undefined);
    for (const [k, on] of Object.entries(visible)) entry.handle.setVisible(k, on);
  }

  function hideAllExcept(id) {
    for (const [k, e] of built) {
      if (!k.startsWith(`${id}@`) && map.getLayer(e.layerId)) map.removeLayer(e.layerId);
    }
  }

  function update(force = false) {
    const c = map.getCenter();
    const next = enabled ? pickArea(areas, c.lng, c.lat, map.getZoom(), minZoom) : null;
    if (!force && (next?.id ?? null) === (current?.id ?? null)) return;
    current = next;
    hideAllExcept(next?.id);
    onCoverage?.(next);
    if (next) show(next);
  }

  const onMove = () => update();
  map.on("moveend", onMove);
  // Call after the map's "style.load"; imports may still be loading, so also re-check once idle.
  update(true);
  if (!map.isStyleLoaded()) map.once("idle", () => update(true));

  return {
    get area() {
      return current;
    },
    setEnabled(on) {
      enabled = on;
      update(true);
    },
    // Follow Mapbox Standard's lightPreset (day, dawn, dusk, night).
    setLightPreset(name) {
      lightPreset = name;
      for (const e of built.values()) e.handle.setLightPreset(name);
    },
    setVisible(key, on) {
      visible[key] = on;
      const e = current && built.get(keyOf(current));
      e?.handle.setVisible(key, on);
    },
    refresh: () => update(true),
    destroy() {
      map.off("moveend", onMove);
      hideAllExcept(null);
      built.clear();
    },
  };
}
