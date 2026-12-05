// City areas (tools/city-areas: world.py, merge.py; served by GET /api/map/areas/:id) turned into
// createStylisedMap() data for the 3D city map's hybrid layer. Ported from Traquets (dashboard/stylised_area.js).
import { makeTerrainSampler, vegetationFromGrid, canopyTrees, DEFAULT_PALETTE } from "./stylisedMap.js";

export function unpackInt16(b64, scale) {
  const bytes = Uint8Array.from(atob(b64), (ch) => ch.charCodeAt(0));
  const ints = new Int16Array(bytes.buffer);
  const out = new Float32Array(ints.length);
  for (let i = 0; i < ints.length; i++) out[i] = ints[i] * scale;
  return out;
}

export function areaData(A, pal = DEFAULT_PALETTE) {
  const B = A.buildings;
  const data = {
    ...A,
    buildings: A.buildingSets
      ? A.buildingSets.map((S) => ({ kind: S.kind, named: Boolean(S.named), roof: unpackInt16(S.roof, S.scale), wall: unpackInt16(S.wall, S.scale) }))
      : B
        ? [{ roof: unpackInt16(B.roof, B.scale), wall: unpackInt16(B.wall, B.scale) }]
        : [],
    trees: A.trees || [],
    vegetation: null,
  };
  if (A.vegetation) {
    data.vegetation = vegetationFromGrid(A.vegetation, A.bounds, pal);
    // World bundles already planted trees from the canopy height map.
    if (!A.canopyPlanted) {
      data.canopyTrees = canopyTrees(data.vegetation, data);
      data.trees = [...data.trees, ...data.canopyTrees];
    }
  }
  return data;
}

// For hosts with a flat ground (Mapbox Standard without terrain): drop every building
// vertex by the terrain under it and replace the terrain with zeros, so trees, street
// objects and ground tiles (placed with heightAt at build time) sit at y = 0 too.
export function flattenAreaData(data) {
  if (!data.terrain) return data;
  const h = makeTerrainSampler(data.terrain);
  const buildings = data.buildings.map((s) => {
    const flat = (arr) => {
      if (!arr) return arr;
      const out = new Float32Array(arr.length);
      for (let i = 0; i + 2 < arr.length; i += 3) {
        out[i] = arr[i];
        out[i + 1] = arr[i + 1] - h(arr[i], arr[i + 2]);
        out[i + 2] = arr[i + 2];
      }
      return out;
    };
    return { ...s, roof: flat(s.roof), wall: flat(s.wall) };
  });
  const terrain = { ...data.terrain, heights: new Array(data.terrain.heights.length).fill(0) };
  return { ...data, buildings, terrain };
}

const R_EARTH = 6378137;

// Same local frame as tools/city-areas/world.py: Web Mercator scaled by cos(lat0),
// x east and z south in metres around (lat0, lon0).
export function makeLatLonToLocal(lat0, lon0) {
  const k = Math.cos((lat0 * Math.PI) / 180);
  const merc = (lat, lon) => [R_EARTH * ((lon * Math.PI) / 180), R_EARTH * Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360))];
  const [mx0, my0] = merc(lat0, lon0);
  return (lat, lon) => {
    const [mx, my] = merc(lat, lon);
    return [(mx - mx0) * k, -(my - my0) * k];
  };
}

// Drop buildings that carry a name in the world data (tools/city-areas/merge.py flags those sets):
// a host map with its own landmark models draws them instead.
export function withoutNamedBuildings(data) {
  return { ...data, buildings: data.buildings.filter((s) => !s.named) };
}
