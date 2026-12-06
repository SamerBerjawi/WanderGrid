// Hike, Bike, Run 3D city map: our stylised 3D (stylisedMap.js) drawn inside the Mapbox GL JS map as one custom layer,
// sharing its WebGL context and depth buffer. Every built square is drawn by this one layer and one three.js
// renderer, so shaders are compiled once and a square shown again is not rebuilt. Mapbox data is only rendered,
// never read back or stored: this layer draws our own open-data bundles on top.
import * as THREE from "three";
import { createStylisedMap, createStylisedLighting, THEMES } from "./stylisedMap.js";
import { areaData, flattenAreaData, withoutNamedBuildings, makeLatLonToLocal } from "./stylisedArea.js";

// Model matrix from our local frame (x east, y up, z south, metres at `origin`) to Mapbox
// mercator units. Our x/z are Web Mercator scaled by cos(lat0), i.e. true metres at the
// origin, so one uniform scale is exact.
export function localToMercatorMatrix(mapboxgl, origin) {
  const [lat0, lon0] = origin;
  const mc = mapboxgl.MercatorCoordinate.fromLngLat([lon0, lat0], 0);
  const s = mc.meterInMercatorCoordinateUnits();
  return new THREE.Matrix4()
    .makeTranslation(mc.x, mc.y, mc.z)
    .scale(new THREE.Vector3(s, -s, s))
    .multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));
}

// Inverse of makeLatLonToLocal for the ground-refine target.
export function lngLatToLocal(origin) {
  const toLocal = makeLatLonToLocal(origin[0], origin[1]);
  return (lng, lat) => toLocal(lat, lng);
}

// Atlas only: warmer walls and roofs so our buildings sit next to Mapbox's landmark models
// (Watercolour is warm already).
export const HYBRID_PALETTE = { plainWall: "#eee8e3", plainRoof: "#e4d9d2" };

// Our lights for Mapbox Standard's lightPreset values, so our layer matches the host's look.
export const LIGHT_PRESETS = {
  day: { sky: "#ffffff", ground: "#dfe3e2", fill: 2.0, sun: "#fff8ef", sunI: 1.55, elevation: 42 },
  dawn: { sky: "#e9cfd2", ground: "#8f88aa", fill: 1.0, sun: "#ffb48c", sunI: 0.9, elevation: 12 },
  dusk: { sky: "#a99bb8", ground: "#4e4a72", fill: 0.8, sun: "#ff9a6a", sunI: 0.55, elevation: 8 },
  night: { sky: "#6f80b8", ground: "#2c3350", fill: 0.42, sun: "#a9bcff", sunI: 0.18, elevation: 55 },
};

// Ground detail: base resolution everywhere, sharper near the centre of the view. At most HI tiles at hi px/m within
// hiRadius metres, then MID tiles at mid px/m within midRadius, across all squares together.
export const GROUND_DETAIL = { base: 2, mid: 4.5, midTiles: 12, midRadius: 700, hi: 9, hiTiles: 4, hiRadius: 260 };

// What each tile should be painted at. entries: [{ d (metres from the view centre, Infinity when not drawn) }].
// Returns the px/m for each entry, in the same order.
export function planGroundDetail(entries, detail = GROUND_DETAIL) {
  const order = entries.map((e, i) => i).sort((a, b) => entries[a].d - entries[b].d);
  const want = entries.map(() => detail.base);
  let hi = 0, mid = 0;
  for (const i of order) {
    const d = entries[i].d;
    if (hi < detail.hiTiles && d <= detail.hiRadius) { want[i] = detail.hi; hi++; }
    else if (mid < detail.midTiles && d <= detail.midRadius) { want[i] = detail.mid; mid++; }
  }
  return want;
}

// The detail for the current view: near the centre, about one ground texel per screen pixel (Mapbox's 512 px tiles,
// device pixels), between the base plan's hi and 18 px/m. Very sharp tiles are large (up to 3900 px), so only two.
export function groundDetailFor(zoom, lat, pixelRatio = 1, plan = GROUND_DETAIL) {
  const metresPerPx = (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** zoom) / Math.max(1, pixelRatio);
  const hi = Math.round(Math.min(18, Math.max(plan.hi, 1 / metresPerPx)) * 2) / 2;
  return hi === plan.hi ? plan : { ...plan, hi, hiTiles: hi > 12 ? 2 : plan.hiTiles, hiRadius: hi > 12 ? 180 : plan.hiRadius };
}

// Squares whose cell lies within this distance of the view centre draw full trees; farther ones plain crowns.
export const TREE_DETAIL_M = 450;

// The whole layer. Squares are added once (add) and then shown or hidden (setDrawn) as the map moves.
//   const scene = createHybridScene({ mapboxgl, id: "hybrid-city" });
//   map.addLayer(scene.layer, beforeId);
//   scene.add(key, bundle, { clip: [w, s, e, n] }); scene.setDrawn([key, ...]); scene.remove(key);
export function createHybridScene({ mapboxgl, id = "hybrid-city", theme = "watercolour", useHostLandmarks = true, lightPreset = "day", detail = GROUND_DETAIL, onStats }) {
  const base = (THEMES[theme] || THEMES.watercolour).palette;
  const pal = theme === "atlas" ? { ...base, ...HYBRID_PALETTE } : base;
  let renderer = null, camera = null, map = null;
  const squares = new Map(); // key -> square
  let drawn = []; // keys, nearest first
  const layers = { ground: true, buildings: true, trees: true, street: true };
  let light = LIGHT_PRESETS[lightPreset] || LIGHT_PRESETS.day;
  const target = new THREE.Vector3();
  const proj = new THREE.Matrix4();
  const host = new THREE.Matrix4();

  const applyLight = (sq) => {
    sq.lighting.hemi.color.set(light.sky);
    sq.lighting.hemi.groundColor.set(light.ground);
    sq.lighting.hemi.intensity = light.fill;
    sq.lighting.sun.color.set(light.sun);
    sq.lighting.sun.intensity = light.sunI;
  };
  const applyVisibility = (sq) => {
    const st = sq.stylised;
    st.ground.visible = layers.ground;
    st.buildings.visible = layers.buildings;
    st.trees.visible = layers.trees;
    st.streetObjects.visible = layers.street;
  };

  function build(sq) {
    const t0 = performance.now();
    let data = flattenAreaData(areaData(sq.bundle, pal));
    // Named buildings (palace, hôtels de maître, churches...) are left to Mapbox's landmark models.
    if (useHostLandmarks) data = withoutNamedBuildings(data);
    sq.bundle = null;
    sq.stylised = createStylisedMap(THREE, data, {
      palette: pal, anisotropy: renderer.capabilities.getMaxAnisotropy(), pxPerMetre: detail.base, freeCanvas: true,
      ...(sq.clip ? { edgeFade: 0 } : {}),
    });
    // Lift our ground a hair over Mapbox's so the two don't fight.
    sq.stylised.ground.position.y = 0.05;
    sq.scene.add(sq.stylised.root);
    applyVisibility(sq);
    if (sq.clipBox) {
      const [cx0, cx1, cz0, cz1] = sq.clipBox;
      for (const t of sq.stylised.groundTiles) t.hidden = t.view.x1 <= cx0 || t.view.x0 >= cx1 || t.view.z1 <= cz0 || t.view.z0 >= cz1;
    }
    onStats?.(sq.key, { ...sq.stylised.stats, buildMs: Math.round(performance.now() - t0) });
  }

  function addSquare(key, bundle, { origin, clip = null } = {}) {
    removeSquare(key);
    const o = origin || bundle.origin;
    const sq = { key, bundle, clip, model: localToMercatorMatrix(mapboxgl, o), toLocal: lngLatToLocal(o), scene: new THREE.Scene(), stylised: null, planes: [], clipBox: null };
    sq.lighting = createStylisedLighting(THREE, pal);
    sq.lighting.sun.castShadow = false;
    sq.scene.add(sq.lighting.group);
    applyLight(sq);
    if (clip) {
      // Scene units are the area's local metres (x east, z south) and the camera's view matrix is identity,
      // so world-space planes clip in those metres.
      const [w, so, e, n] = clip;
      const [x0, z0] = sq.toLocal(w, n);
      const [x1, z1] = sq.toLocal(e, so);
      sq.clipBox = [Math.min(x0, x1), Math.max(x0, x1), Math.min(z0, z1), Math.max(z0, z1)];
      sq.planes = [
        new THREE.Plane(new THREE.Vector3(1, 0, 0), -sq.clipBox[0]),
        new THREE.Plane(new THREE.Vector3(-1, 0, 0), sq.clipBox[1]),
        new THREE.Plane(new THREE.Vector3(0, 0, 1), -sq.clipBox[2]),
        new THREE.Plane(new THREE.Vector3(0, 0, -1), sq.clipBox[3]),
      ];
    }
    squares.set(key, sq);
    map?.triggerRepaint();
  }

  function removeSquare(key) {
    const sq = squares.get(key);
    if (!sq) return;
    squares.delete(key);
    sq.stylised?.dispose();
  }

  // One square built per frame at most (each takes 0.1-0.3 s), nearest first, so panning stays smooth.
  function buildNext() {
    for (const k of drawn) {
      const sq = squares.get(k);
      if (sq && !sq.stylised) {
        build(sq);
        return true;
      }
    }
    return false;
  }

  // Sharpen (or soften) one ground tile per frame while the map is still.
  function refineStep(lng, lat) {
    const entries = [];
    const shown = new Set(drawn);
    for (const sq of squares.values()) {
      if (!sq.stylised) continue;
      const on = layers.ground && shown.has(sq.key);
      const [x, z] = sq.toLocal(lng, lat);
      for (const t of sq.stylised.groundTiles) {
        const v = t.view;
        const d = on && !t.hidden ? Math.hypot(Math.max(v.x0, Math.min(x, v.x1)) - x, Math.max(v.z0, Math.min(z, v.z1)) - z) : Infinity;
        entries.push({ d, t, sq });
      }
    }
    const want = planGroundDetail(entries, groundDetailFor(map.getZoom(), lat, window.devicePixelRatio || 1, detail));
    let up = -1, down = -1;
    let best = Infinity;
    entries.forEach((e, i) => {
      const have = e.t.ppm;
      if (have < want[i] && e.d < best) { best = e.d; up = i; }
      else if (have > want[i] && down < 0) down = i;
    });
    const i = up >= 0 ? up : down;
    if (i < 0) return false;
    entries[i].sq.stylised.paintTile(entries[i].t, want[i]);
    return true;
  }

  const layer = {
    id,
    type: "custom",
    renderingMode: "3d",
    slot: "middle", // under Mapbox labels
    onAdd(m, gl) {
      map = m;
      camera = new THREE.Camera();
      renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      renderer.localClippingEnabled = false;
    },
    render(gl, matrix) {
      const c = map.getCenter();
      const moving = map.isMoving();
      let more = false;
      if (!moving || !drawn.some((k) => squares.get(k)?.stylised)) more = buildNext();
      host.fromArray(matrix);
      renderer.resetState();
      for (const k of drawn) {
        const sq = squares.get(k);
        if (!sq?.stylised) continue;
        const [x, z] = sq.toLocal(c.lng, c.lat);
        target.set(x, 0, z);
        // Light follows the view like the stylised map (sun 110 degrees left of the view direction).
        sq.lighting.setSun(map.getBearing() - 110, light.elevation);
        sq.lighting.update(target, 600, null);
        let dist = 0;
        if (sq.clipBox) {
          const [x0, x1, z0, z1] = sq.clipBox;
          dist = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));
        }
        sq.stylised.setTreeDetail(dist <= TREE_DETAIL_M);
        proj.multiplyMatrices(host, sq.model);
        camera.projectionMatrix.copy(proj);
        camera.projectionMatrixInverse.copy(proj).invert();
        renderer.clippingPlanes = sq.planes;
        renderer.render(sq.scene, camera);
      }
      if (!moving && !more) more = refineStep(c.lng, c.lat);
      if (more || squares.size && drawn.some((k) => !squares.get(k)?.stylised)) map.triggerRepaint();
    },
    onRemove() {
      for (const sq of squares.values()) sq.stylised?.dispose();
      squares.clear();
      renderer?.dispose();
      renderer = null;
      map = null;
    },
  };

  return {
    layer,
    has: (key) => squares.has(key),
    get keys() {
      return [...squares.keys()];
    },
    add: addSquare,
    remove(key) {
      removeSquare(key);
      drawn = drawn.filter((k) => k !== key);
      map?.triggerRepaint();
    },
    // The squares to draw, nearest to the view centre first (also the build order).
    setDrawn(keys) {
      drawn = keys.filter((k) => squares.has(k));
      map?.triggerRepaint();
    },
    setLightPreset(name) {
      light = LIGHT_PRESETS[name] || LIGHT_PRESETS.day;
      for (const sq of squares.values()) applyLight(sq);
      map?.triggerRepaint();
    },
    setVisible(name, on) {
      layers[name] = on;
      for (const sq of squares.values()) if (sq.stylised) applyVisibility(sq);
      map?.triggerRepaint();
    },
  };
}
