// Shared spherical geometry (geo/geoCore.mjs, WG-03 / D-16). Ported with the WG-02 benchmark's checks.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');

let g;
before(async () => { g = await import('../geo/geoCore.mjs'); });

test('haversine: Brussels to Paris is about 264 km, and short across 180°', () => {
    assert.ok(Math.abs(g.haversineM(50.8467, 4.3525, 48.8566, 2.3522) - 264000) < 2000);
    assert.ok(g.haversineM(-16.8, 179.99, -16.8, -179.99) < 2200);
});

test('boxes split at 180° and cover every longitude at a pole', () => {
    const boxes = g.boxesAround(-16.8, 179.99, 5000);
    assert.equal(boxes.length, 2);
    assert.ok(boxes.some(b => -179.99 >= b.w && -179.99 <= b.e));
    const [p] = g.boxesAround(89.99, 10, 5000);
    assert.deepEqual([p.w, p.e, p.n], [-180, 180, 90]);
});

test('every point within r is inside the boxes (seeded random check)', () => {
    let seed = 7;
    const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
    for (let i = 0; i < 3000; i++) {
        const lat = Math.asin(2 * rnd() - 1) * 180 / Math.PI, lon = rnd() * 360 - 180, r = 50 + rnd() * 50000;
        const pLat = lat + (rnd() - 0.5) * 2, pLon = g.wrapLon(lon + (rnd() - 0.5) * 4);
        if (g.haversineM(lat, lon, pLat, pLon) > r) continue;
        assert.ok(g.boxesAround(lat, lon, r).some(b => pLat >= b.s && pLat <= b.n && pLon >= b.w && pLon <= b.e), `${lat},${lon} r=${r}`);
    }
});

test('distance to an arc and to a line', () => {
    const d = g.pointArcM(1000 / g.R * 180 / Math.PI, 0.5, 0, 0, 0, 1);
    assert.ok(Math.abs(d - 1000) < 0.01);
    assert.ok(Math.abs(g.pointArcM(0, 2, 0, 0, 0, 1) - g.haversineM(0, 2, 0, 1)) < 1e-6);
    assert.ok(g.pointLineM(-16.8, 180, g.densify(-16.8, 179, -16.8, -179, 2000)) < 500);
    assert.equal(g.pointLineM(0, 0, [[0, 0]]), 0);
});

test('isValidLatLon rejects strings, NaN and out-of-range values', () => {
    assert.equal(g.isValidLatLon(50.8, 4.3), true);
    for (const [a, b] of [['50', 4], [NaN, 0], [91, 0], [0, 181], [null, 0]]) assert.equal(g.isValidLatLon(a, b), false);
});
