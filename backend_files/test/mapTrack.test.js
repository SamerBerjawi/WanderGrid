// Hike, Bike, Run (D-09): the light route copy for the activity map. Every coordinate here is made up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { decodePolyline, encodePolyline, mapTrack, cachedMapTrack } = require('../mapTrack');

// A made-up zig-zag in the ocean off 0,0: 6000 points, 5 m apart, swinging 40 m side to side.
const zigzag = Array.from({ length: 6000 }, (_, i) => [i * 0.00005, (i % 2) * 0.0004 + Math.sin(i / 300) * 0.01]);

test('encodes and decodes polylines like the client', () => {
    assert.equal(encodePolyline([[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]), '_p~iF~ps|U_ulLnnqC_mqNvxq`@');
    assert.deepEqual(decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@'), [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
    // A cut-off string stops at the last whole point instead of inventing one.
    assert.deepEqual(decodePolyline('_p~iF~ps|U_ulL'), [[38.5, -120.2]]);
});

test('simplifies a long track to the budget, keeping its ends', () => {
    const full = encodePolyline(zigzag);
    assert.ok(full.length > 15000);
    const light = mapTrack(full);
    assert.ok(light.length <= 3000, `got ${light.length}`);
    const pts = decodePolyline(light);
    assert.deepEqual(pts[0], [0, 0]);
    assert.deepEqual(pts[pts.length - 1], decodePolyline(full).at(-1));
    // The 40 m swing goes to fit the budget, the 1 km bend stays.
    assert.ok(Math.max(...pts.map(p => p[1])) > 0.009);
});

test('leaves a short track as it is and skips missing ones', () => {
    assert.equal(mapTrack('_p~iF~ps|U_ulLnnqC'), '_p~iF~ps|U_ulLnnqC');
    assert.equal(mapTrack(undefined), undefined);
    assert.equal(mapTrack(''), undefined);
    assert.equal(mapTrack('_p~iF~ps|U'), undefined);
});

test('the cache follows the record version', () => {
    const a = cachedMapTrack({ id: 'x', version: 1, track: '_p~iF~ps|U_ulLnnqC' });
    const b = cachedMapTrack({ id: 'x', version: 2, track: '_ulLnnqC_mqNvxq`@' });
    assert.notEqual(a, b);
});
