// Planned route figures (WG-12): distance, ascent with a noise threshold, DIN 33466 time, difficulty, loops, thinning,
// track matching and GPX. Made-up lines only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../outdoor/plannedRouteCore.mjs');

// 0.009° of latitude is about 1 km.
const line = (n, ele) => Array.from({ length: n + 1 }, (_, i) => [46 + i * 0.009, 7, ele ? ele(i) : undefined].filter(v => v !== undefined));

test('distance from the line; no elevation means unknown climbing and flat time', async () => {
    const c = await load();
    const m = c.routeMetrics(line(8));
    assert.ok(Math.abs(m.distanceKm - 8) < 0.05, String(m.distanceKm));
    assert.equal(m.ascentM, null);
    assert.equal(m.durationMin, 120);
    assert.equal(m.difficulty.level, 'easy');
    assert.ok(m.difficulty.reasons.includes('climbing unknown'));
    assert.equal(m.loop, false);
});

test('ascent ignores small noise; DIN 33466 time; steep and long routes rate harder', async () => {
    const c = await load();
    const noisy = c.routeMetrics(line(10, i => 1000 + i * 60 + (i % 2 ? 3 : 0)));
    assert.equal(noisy.ascentM, 600);
    assert.equal(noisy.descentM, 0);
    assert.equal(noisy.durationMin, Math.round((2.5 + 2 / 2) * 60));
    assert.equal(noisy.difficulty.level, 'moderate');
    const steep = c.routeMetrics(line(3, i => 500 + i * 400));
    assert.equal(steep.difficulty.level, 'hard');
    assert.ok(steep.maxGradePct > 25);
    assert.equal(c.hikingMinutes(12, 0, 0), 180);
});

test('partial elevation (under 90 %) stays unknown', async () => {
    const c = await load();
    const pts = line(10, i => 1000 + i).map((p, i) => (i < 3 ? [p[0], p[1], null] : p));
    assert.equal(c.routeMetrics(pts).ascentM, null);
});

test('loops, thinning, track matching, GPX and validation', async () => {
    const c = await load();
    const loop = [[46, 7], [46.01, 7.01], [46.0005, 7.0005]];
    assert.equal(c.routeMetrics(loop).loop, true);
    const long = Array.from({ length: 12001 }, (_, i) => [46 + i * 1e-5, 7]);
    const thin = c.thinPoints(long);
    assert.ok(thin.length <= c.ROUTE_LIMITS.points);
    assert.deepEqual(thin[thin.length - 1], long[long.length - 1]);
    const r = line(5);
    assert.equal(c.trackMatch(r, r.map(p => [p[0] + 0.0003, p[1]])), 1);
    assert.equal(c.trackMatch(r, [[40, 3]]), 0);
    // A simplified map track keeps only the ends of a straight stretch: the line between them still counts.
    assert.equal(c.trackMatch(r, [r[0], r[r.length - 1]]), 1);
    assert.ok(c.trackMatch(r, [r[0], [r[0][0], r[0][1] + 0.05]]) < 0.2);
    const gpx = c.plannedRouteGpx({ name: 'Ridge & <loop>', points: [[46, 7, 1200.04], [46.1, 7]], waypoints: [{ lat: 46, lon: 7, name: 'Hut' }] });
    assert.match(gpx, /<rte><name>Ridge &amp; &lt;loop&gt;<\/name>/);
    assert.match(gpx, /<rtept lat="46.000000" lon="7.000000"><ele>1200<\/ele><\/rtept>/);
    assert.doesNotMatch(gpx, /<trk>/);
    assert.equal(c.plannedRouteProblem({ id: 'route-aaaaaaaa-0001', name: 'x', sport: 'hike', source: 'drawn', points: [[1, 2], [3, 4]], __proto__x: 1 }), null);
    assert.match(c.plannedRouteProblem({ id: 'route-aaaaaaaa-0001', name: '', sport: 'hike', source: 'drawn', points: [[1, 2], [3, 4]] }), /name/);
});
