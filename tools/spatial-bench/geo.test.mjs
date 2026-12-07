import assert from 'node:assert/strict';
import test from 'node:test';
import { boxesAround, densify, geometryContains, haversineM, pointArcM, pointLineM, prng, splitLon, wrapLon } from './geo.mjs';

test('haversine: Brussels to Paris is about 264 km', () => {
    assert.ok(Math.abs(haversineM(50.8467, 4.3525, 48.8566, 2.3522) - 264000) < 2000);
});

test('haversine across 180° is short', () => {
    assert.ok(haversineM(-16.8, 179.99, -16.8, -179.99) < 2200);
});

test('boxes around a point near 180° split in two and contain the far side', () => {
    const boxes = boxesAround(-16.8, 179.99, 5000);
    assert.equal(boxes.length, 2);
    assert.ok(boxes.some(b => -179.99 >= b.w && -179.99 <= b.e));
});

test('boxes around a pole cover every longitude', () => {
    const [b] = boxesAround(89.99, 10, 5000);
    assert.deepEqual([b.w, b.e, b.n], [-180, 180, 90]);
});

test('every point within r is inside the boxes (random check)', () => {
    const rnd = prng(3);
    for (let i = 0; i < 2000; i++) {
        const lat = Math.asin(2 * rnd() - 1) * 180 / Math.PI, lon = rnd() * 360 - 180, r = 100 + rnd() * 50000;
        const pLat = lat + (rnd() - 0.5) * 2, pLon = wrapLon(lon + (rnd() - 0.5) * 4);
        if (haversineM(lat, lon, pLat, pLon) > r) continue;
        assert.ok(boxesAround(lat, lon, r).some(b => pLat >= b.s && pLat <= b.n && pLon >= b.w && pLon <= b.e), `${lat},${lon} r=${r}`);
    }
});

test('splitLon keeps west <= east', () => {
    assert.deepEqual(splitLon(0, 1, 179, 181), [{ s: 0, n: 1, w: 179, e: 180 }, { s: 0, n: 1, w: -180, e: -179 }]);
});

test('distance to an arc: beside the middle, and past an end', () => {
    // A point 1 km north of the middle of an equator arc.
    const d = pointArcM(1000 / 6371008.8 * 180 / Math.PI, 0.5, 0, 0, 0, 1);
    assert.ok(Math.abs(d - 1000) < 0.01);
    assert.ok(Math.abs(pointArcM(0, 2, 0, 0, 0, 1) - haversineM(0, 2, 0, 1)) < 1e-6);
});

test('densified line stays on the great circle and keeps its ends', () => {
    const line = densify(-16.8, 179, -16.8, -179, 2000);
    assert.deepEqual(line[0], [-16.8, 179]);
    assert.ok(pointLineM(-16.8, 180, line) < 500); // the arc bulges ~270 m poleward of the parallel
});

test('polygon with a hole', () => {
    const g = { type: 'Polygon', coordinates: [[[0, 0], [10, 0], [10, 10], [0, 10], [0, 0]], [[4, 4], [6, 4], [6, 6], [4, 6], [4, 4]]] };
    assert.equal(geometryContains(g, 1, 1), true);
    assert.equal(geometryContains(g, 5, 5), false);
    assert.equal(geometryContains(g, 11, 5), false);
});
