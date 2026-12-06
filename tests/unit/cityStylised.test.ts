// Hike, Bike, Run 3D city map: the stylised layer's pure parts (ported from Traquets tests). Made-up geometry.
import { describe, expect, it } from 'vitest';
import assert from 'node:assert/strict';
import { canopyTrees, indexGroundFeatures, makeTerrainSampler, ndviFromRampPixel } from '../../components/new/activities/city3d/stylisedMap.js';
import { areaData, flattenAreaData, makeLatLonToLocal, withoutNamedBuildings } from '../../components/new/activities/city3d/stylisedArea.js';
import { areaCellBounds, areaLngLatBounds, cellIdFor, pickArea, pickAreas } from '../../components/new/activities/city3d/hybridMap.js';
import { areaCellFor } from '../../utils/cityMapStyle';
import { standardConfig } from '../../utils/cityMap';

describe('stylised map', () => {
    it("terrain sampler interpolates and clamps", () => {
      const h = makeTerrainSampler({ x_min: 0, z_min: 0, step: 10, cols: 2, rows: 2, heights: [0, 10, 20, 30] });
      assert.equal(h(0, 0), 0);
      assert.equal(h(5, 0), 5);
      assert.equal(h(5, 5), 15);
      assert.ok(Math.abs(h(500, 500) - 30) < 0.01);
    });

    it("NDVI ramp decodes grey as bare and darker green as denser", () => {
      assert.equal(ndviFromRampPixel(60, 66), 0);
      const grass = ndviFromRampPixel(110, 150);
      const canopy = ndviFromRampPixel(25, 135);
      assert.ok(grass > 0.06 && grass < 0.23);
      assert.ok(canopy > 0.5);
    });

    it("canopy trees avoid existing trees and open lawns", () => {
      const w = 100, hgt = 100;
      const veg = { bounds: [0, 100, 0, 100], width: w, height: hgt, ndvi: new Float32Array(w * hgt).fill(0.6) };
      const lawn = [[[0, 0], [50, 0], [50, 100], [0, 100]]];
      const existing = [[75, 50, 10, 3, 0]];
      const trees = canopyTrees(veg, { trees: existing, lawns: [lawn] }, { spacing: 7, keepAway: 6 });
      assert.ok(trees.length > 20);
      for (const [x, z] of trees) {
        assert.ok(x > 50, "no trees on the lawn");
        assert.ok(Math.hypot(x - 75, z - 50) >= 6, "keeps away from existing trees");
      }
      for (let i = 0; i < trees.length; i++)
        for (let j = i + 1; j < trees.length; j++)
          assert.ok(Math.hypot(trees[i][0] - trees[j][0], trees[i][1] - trees[j][1]) >= 6);
    });

    it("ground index keeps a bounding box per feature", () => {
      const idx = indexGroundFeatures({ lawns: [[[[0, 0], [10, 0], [10, 5]]]], paths: [{ points: [[0, 0], [4, 4]], width: 2 }] });
      assert.deepEqual(idx.lawns[0].box, [0, 10, 0, 5]);
      assert.deepEqual(idx.paths[0].box, [-3, 7, -3, 7]);
    });
});

describe('city areas in the 3D city map', () => {
    const area = { id: 'sea', label: 'Open sea', origin: [0.5, 0.5] as [number, number], bounds: [-700, 700, -700, 700] as [number, number, number, number] };

    it('maps an area to a geographic box that round-trips the local frame, and the camera picks it', () => {
        const [w, s, e, n] = areaLngLatBounds(area);
        const toLocal = makeLatLonToLocal(...area.origin);
        const [x0, z0] = toLocal(s, w), [x1, z1] = toLocal(n, e);
        expect(Math.abs(x0 - area.bounds[0])).toBeLessThan(0.01);
        expect(Math.abs(x1 - area.bounds[1])).toBeLessThan(0.01);
        expect(Math.abs(z0 - area.bounds[3])).toBeLessThan(0.01);
        expect(Math.abs(z1 - area.bounds[2])).toBeLessThan(0.01);
        expect(pickArea([area], 0.5, 0.5, 17)?.id).toBe('sea');
        expect(pickArea([area], 0.5, 0.5, 12)).toBeNull();
        expect(pickArea([area], 1.5, 0.5, 17)).toBeNull();
    });

    it('draws every built square in view, nearest first, each clipped to its own grid square', () => {
        const sq = (lat: number, lon: number) => {
            const c = areaCellFor(lat, lon);
            return { id: c.id, origin: [c.lat, c.lon] as [number, number], bounds: [-c.half, c.half, -c.half, c.half] as [number, number, number, number] };
        };
        const a = sq(10.001, 20.001);
        const east = sq(10.001, 20.001 + 0.012);
        const far = sq(10.5, 20.5);
        const [, , aE] = areaCellBounds(a)!;
        const [eW] = areaCellBounds(east)!;
        expect(Math.abs(aE - eW)).toBeLessThan(1e-9); // neighbours share their edge
        expect(areaCellBounds(area)).toBeNull(); // hand-made areas are not clipped
        const view: [number, number, number, number] = [a.origin[1] - 0.01, a.origin[0] - 0.01, east.origin[1] + 0.01, a.origin[0] + 0.01];
        expect(pickAreas([far, east, a], view, a.origin[1], a.origin[0], 16).map((x) => x.id)).toEqual([a.id, east.id]);
        expect(pickAreas([far, east, a], view, a.origin[1], a.origin[0], 12)).toEqual([]);
        expect(pickAreas([east, a], view, a.origin[1], a.origin[0], 16, 14, 1).map((x) => x.id)).toEqual([a.id]);
    });

    it('replaces a hand-made area with the grid square built at its centre', () => {
        for (const [la, lo] of [[50.8418, 4.3622], [-33.86, 151.21], [40.7, -74.0]]) expect(cellIdFor(la, lo)).toBe(areaCellFor(la, lo).id);
        const c = areaCellFor(10.001, 20.001);
        const grid = { id: c.id, origin: [c.lat, c.lon] as [number, number], bounds: [-c.half, c.half, -c.half, c.half] as [number, number, number, number] };
        const hand = { id: 'old', origin: [10.0012, 20.0012] as [number, number], bounds: [-700, 700, -700, 700] as [number, number, number, number] };
        const view: [number, number, number, number] = [19.99, 9.99, 20.02, 10.02];
        expect(pickAreas([hand], view, 20.001, 10.001, 16).map((x) => x.id)).toEqual(['old']);
        expect(pickAreas([hand, grid], view, 20.001, 10.001, 16).map((x) => x.id)).toEqual([c.id]);
    });

    it('keeps named sets apart, drops them for Mapbox landmarks, and flattens to the ground', () => {
        const pack = (arr: number[]) => Buffer.from(new Int16Array(arr).buffer).toString('base64');
        const A = {
            bounds: [-10, 10, -10, 10],
            terrain: { x_min: -10, z_min: -10, step: 20, cols: 2, rows: 2, heights: [10, 10, 10, 10] },
            buildingSets: [
                { kind: 'plain', scale: 0.1, roof: pack([]), wall: pack([0, 100, 0, 10, 100, 0, 0, 200, 0]) },
                { kind: 'plain', named: true, scale: 0.1, roof: pack([]), wall: pack([0, 100, 0, 10, 100, 0, 0, 200, 0]) },
            ],
        };
        const d = areaData(A);
        expect(d.buildings.map((s: { named: boolean }) => s.named)).toEqual([false, true]);
        expect(withoutNamedBuildings(d).buildings).toHaveLength(1);
        const f = flattenAreaData(d);
        expect([...f.buildings[0].wall].map((v: number) => Math.round(v * 10) / 10)).toEqual([0, 0, 0, 1, 0, 0, 0, 10, 0]);
        expect(f.terrain.heights.every((h: number) => h === 0)).toBe(true);
    });

    it('hides Mapbox buildings, facades and trees inside an area, never its landmarks', () => {
        expect(standardConfig('day', true)).toMatchObject({ show3dBuildings: false, show3dFacades: false, show3dTrees: false, show3dLandmarks: true });
        expect(standardConfig('night')).toMatchObject({ show3dBuildings: true, show3dFacades: true, show3dTrees: true, lightPreset: 'night' });
    });
});

describe('ground detail across squares', () => {
    it('sharpens the nearest tiles first, within the radii and tile budgets', async () => {
      const { planGroundDetail } = await import('../../components/new/activities/city3d/cityHybrid.js');
      const detail = { base: 2, mid: 4, midTiles: 2, midRadius: 500, hi: 9, hiTiles: 1, hiRadius: 100 };
      const d = [900, 0, 50, 300, 400, 450, Infinity];
      const want = planGroundDetail(d.map((x) => ({ d: x })), detail);
      // 0 m: the one hi tile; 50 m: hi budget used, so mid; 300 m: mid; 400 m: mid budget used; far and hidden: base.
      expect(want).toEqual([2, 9, 4, 4, 2, 2, 2]);
    });
});

describe('ground sharpness follows the zoom', () => {
    it('keeps the base plan when zoomed out and sharpens up to 18 px/m close in, with fewer tiles', async () => {
        const { groundDetailFor, GROUND_DETAIL } = await import('../../components/new/activities/city3d/cityHybrid.js');
        expect(groundDetailFor(16, 50.8, 2)).toBe(GROUND_DETAIL);
        const close = groundDetailFor(19, 50.8, 2);
        expect(close.hi).toBe(18);
        expect(close.hiTiles).toBe(2);
        const mid = groundDetailFor(18, 50.8, 2);
        expect(mid.hi).toBeGreaterThan(GROUND_DETAIL.hi);
        expect(mid.hi).toBeLessThan(18);
    });
});
