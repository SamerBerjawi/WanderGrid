// City areas builder: street lamps from OpenStreetMap (tools/city-areas/street_detail.cjs). Made-up streets.
import { describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { buildStreetDetail } = require('../../tools/city-areas/street_detail.cjs');

const node = (id: number, x: number, y: number, tags?: Record<string, string>) => ({ type: 'node', id, x, y, ...(tags ? { tags } : {}) });
const way = (id: number, nodes: number[], tags: Record<string, string>) => ({ type: 'way', id, nodes, tags });
const run = (elements: object[]) =>
    buildStreetDetail({ origin_epsg31370: { X0: 0, Y0: 0 } }, { type: 'FeatureCollection', features: [] }, elements, 500).lamps;

describe('street lamps', () => {
    it('lines residential streets about every 28 m, off the carriageway, unless tagged lit=no', () => {
        const lamps = run([node(1, 0, 0), node(2, 200, 0), way(10, [1, 2], { highway: 'residential' })]);
        expect(lamps.length).toBeGreaterThanOrEqual(6);
        expect(lamps.length).toBeLessThanOrEqual(8);
        for (const l of lamps) expect(Math.abs(l.point[1])).toBeGreaterThan(3.5);
        expect(run([node(1, 0, 0), node(2, 200, 0), way(10, [1, 2], { highway: 'residential', lit: 'no' })])).toEqual([]);
        expect(run([node(1, 0, 0), node(2, 200, 0), way(10, [1, 2], { highway: 'primary' })])).toEqual([]);
    });

    it('keeps mapped lamps and adds none right next to them', () => {
        const lamps = run([node(1, 0, 0), node(2, 30, 0), node(3, 14, -5, { highway: 'street_lamp' }), way(10, [1, 2], { highway: 'residential' })]);
        expect(lamps).toEqual([{ point: [14, 5], mapped: true }]);
    });
});
