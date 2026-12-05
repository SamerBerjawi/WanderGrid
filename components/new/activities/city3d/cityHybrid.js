// Hike, Bike, Run 3D city map: our stylised 3D (stylisedMap.js) drawn inside the Mapbox GL JS map as a custom layer,
// sharing its WebGL context and depth buffer. Mapbox data is only rendered, never read
// back or stored: this layer draws our own open-data bundle on top.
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

// clip: [west, south, east, north] to draw only that box (a grid square, so neighbouring squares meet without seams
// or doubled buildings); without it the area's edge fades into the paper like a single map.
export function createHybridLayer({ mapboxgl, area, theme = "watercolour", id = "hbr-city-area", useHostLandmarks = true, lightPreset = "day", clip = null, onStats }) {
  const base = (THEMES[theme] || THEMES.watercolour).palette;
  const pal = theme === "atlas" ? { ...base, ...HYBRID_PALETTE } : base;
  let data = flattenAreaData(areaData(area, pal));
  // Named buildings (palace, hôtels de maître, churches...) are left to Mapbox's landmark models.
  if (useHostLandmarks) data = withoutNamedBuildings(data);
  const model = localToMercatorMatrix(mapboxgl, area.origin);
  const toLocal = lngLatToLocal(area.origin);
  let renderer, scene, camera, map, stylised, lighting;
  const target = new THREE.Vector3();
  const layers = { ground: true, buildings: true, trees: true, street: true };
  let light = LIGHT_PRESETS[lightPreset] || LIGHT_PRESETS.day;
  const applyLight = () => {
    if (!lighting) return;
    lighting.hemi.color.set(light.sky);
    lighting.hemi.groundColor.set(light.ground);
    lighting.hemi.intensity = light.fill;
    lighting.sun.color.set(light.sun);
    lighting.sun.intensity = light.sunI;
  };

  const layer = {
    id,
    type: "custom",
    renderingMode: "3d",
    slot: "middle", // under Mapbox labels
    onAdd(m, gl) {
      map = m;
      camera = new THREE.Camera();
      scene = new THREE.Scene();
      lighting = createStylisedLighting(THREE, pal);
      lighting.sun.castShadow = false;
      scene.add(lighting.group);
      applyLight();
      renderer = new THREE.WebGLRenderer({ canvas: map.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      if (clip) {
        // Scene units are the area's local metres (x east, z south) and the camera's view matrix is identity,
        // so world-space planes clip in those metres.
        const [w, so, e, n] = clip;
        const [x0, z0] = toLocal(w, n);
        const [x1, z1] = toLocal(e, so);
        renderer.clippingPlanes = [
          new THREE.Plane(new THREE.Vector3(1, 0, 0), -Math.min(x0, x1)),
          new THREE.Plane(new THREE.Vector3(-1, 0, 0), Math.max(x0, x1)),
          new THREE.Plane(new THREE.Vector3(0, 0, 1), -Math.min(z0, z1)),
          new THREE.Plane(new THREE.Vector3(0, 0, -1), Math.max(z0, z1)),
        ];
      }
      const t0 = performance.now();
      stylised = createStylisedMap(THREE, data, { palette: pal, anisotropy: renderer.capabilities.getMaxAnisotropy(), ...(clip ? { edgeFade: 0 } : {}) });
      // Lift our ground a hair over Mapbox's so the two don't fight.
      stylised.ground.position.y = 0.05;
      scene.add(stylised.root);
      applyVisibility();
      onStats?.({ ...stylised.stats, buildMs: Math.round(performance.now() - t0) });
    },
    render(gl, matrix) {
      const c = map.getCenter();
      const [x, z] = toLocal(c.lng, c.lat);
      target.set(x, 0, z);
      // Light follows the view like the stylised map (sun 110 degrees left of the view direction).
      lighting.setSun(map.getBearing() - 110, light.elevation);
      lighting.update(target, 600, null);
      camera.projectionMatrix = new THREE.Matrix4().fromArray(matrix).multiply(model);
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
      renderer.resetState();
      renderer.render(scene, camera);
      // Sharpen the ground near the view centre a few tiles per frame.
      if (layers.ground && stylised.refineGround(target)) map.triggerRepaint();
    },
    onRemove() {
      stylised?.dispose();
      renderer?.dispose();
    },
  };

  function applyVisibility() {
    if (!stylised) return;
    stylised.ground.visible = layers.ground;
    stylised.buildings.visible = layers.buildings;
    stylised.trees.visible = layers.trees;
    stylised.streetObjects.visible = layers.street;
  }

  return {
    layer,
    setLightPreset(name) {
      light = LIGHT_PRESETS[name] || LIGHT_PRESETS.day;
      applyLight();
      map?.triggerRepaint();
    },
    setVisible(name, on) {
      layers[name] = on;
      applyVisibility();
      map?.triggerRepaint();
    },
    get stats() {
      return stylised?.stats;
    },
  };
}
