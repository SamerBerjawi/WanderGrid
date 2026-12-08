// Recorded location history core (WG-20): parsing, cleaning, masking, gaps, stops and suggestions. Made-up tracks.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const load = () => import('../dawarich/locationCore.mjs');

const T0 = Date.parse('2027-05-07T08:00:00Z') / 1000;
// A walk north at about 5 km/h with a point a minute, then a 40-minute stop, then on.
const walk = () => {
    const pts = [];
    let lat = 41.14, t = T0;
    for (let i = 0; i < 20; i++) { pts.push({ latitude: String(lat), longitude: '-8.61', timestamp: t, accuracy: 10 }); lat += 0.00075; t += 60; }
    for (let i = 0; i < 40; i++) { pts.push({ latitude: lat + (i % 2) * 0.0001, longitude: -8.61, timestamp: t }); t += 60; }
    for (let i = 0; i < 10; i++) { lat += 0.00075; pts.push({ latitude: lat, longitude: -8.61, timestamp: t }); t += 60; }
    return pts;
};

test('parsing accepts strings, WKT and milliseconds, and refuses nonsense', async () => {
    const c = await load();
    assert.deepEqual(c.parsePoint({ latitude: '41.1', longitude: '-8.6', timestamp: 1_800_000_000 }), { t: 1_800_000_000_000, lat: 41.1, lon: -8.6 });
    assert.deepEqual(c.parsePoint({ lonlat: 'POINT (-8.6 41.1)', timestamp: 1_800_000_000_000, accuracy: 5 }), { t: 1_800_000_000_000, lat: 41.1, lon: -8.6, acc: 5 });
    assert.equal(c.parsePoint({ latitude: 0, longitude: 0, timestamp: 1 }), null);
    assert.equal(c.parsePoint({ latitude: 95, longitude: 0, timestamp: 1 }), null);
    assert.equal(c.parsePoint({ latitude: 41, longitude: -8 }), null);
});

test('cleaning drops duplicates, poor fixes, spikes and masked areas, and says so', async () => {
    const c = await load();
    const pts = walk();
    pts.push({ ...pts[3] });                                           // duplicate time
    pts.push({ latitude: 41.2, longitude: -8.61, timestamp: T0 + 630, accuracy: 900 }); // poor fix
    pts.splice(5, 0, { latitude: 42.5, longitude: -8.61, timestamp: T0 + 270 });       // spike far out and back
    const home = { lat: 41.14, lon: -8.61, radiusM: 120 };
    const { points, dropped } = c.cleanPoints(pts, { zones: [home] });
    assert.equal(dropped.duplicates, 1);
    assert.equal(dropped.accuracy, 1);
    assert.equal(dropped.spikes, 1);
    assert.ok(dropped.masked >= 1);
    assert.ok(points.every(p => !c.masked(p, [home])));
    assert.ok(points.every((p, i) => i === 0 || p.t > points[i - 1].t));
});

test('gaps and flights split the line; distance counts only within segments', async () => {
    const c = await load();
    const { points } = c.cleanPoints([
        { latitude: 41.14, longitude: -8.61, timestamp: T0 }, { latitude: 41.15, longitude: -8.61, timestamp: T0 + 600 },
        // three hours without data, then 1500 km away (a flight)
        { latitude: 50.85, longitude: 4.35, timestamp: T0 + 11400 }, { latitude: 50.86, longitude: 4.35, timestamp: T0 + 12000 },
    ]);
    const segs = c.segmentsOf(points);
    assert.equal(segs.length, 2);
    const km = c.distanceKm(segs);
    assert.ok(km > 2 && km < 2.5, String(km));
});

test('stops, suggestions (never for a rejected stop) and the stored track', async () => {
    const c = await load();
    const track = c.buildTrack(walk());
    assert.equal(track.stops.length, 1);
    const stop = track.stops[0];
    assert.ok(stop.minutes >= 38, String(stop.minutes));
    assert.equal(track.gaps, 0);
    assert.ok(track.distanceKm > 1.5 && track.distanceKm < 3, String(track.distanceKm));
    assert.match(track.method, /straight lines/);
    const cands = [
        { itemId: 'act-tiles', kind: 'activity', placeId: 'place-aaaaaaaa-0001', name: 'Made-up Tile Museum', lat: stop.lat + 0.0005, lon: stop.lon, date: '2027-05-07' },
        { itemId: 'act-other-day', kind: 'activity', name: 'Same spot, other day', lat: stop.lat, lon: stop.lon, date: '2027-05-09' },
        { itemId: 'act-far', kind: 'activity', name: 'Far', lat: stop.lat + 0.01, lon: stop.lon, date: '2027-05-07' },
    ];
    const s = c.matchStops(track.stops, cands, { zone: 'Europe/Lisbon' });
    assert.equal(s.length, 1);
    assert.equal(s[0].itemId, 'act-tiles');
    assert.ok(s[0].distanceM < 150);
    assert.deepEqual(c.matchStops(track.stops, cands, { rejected: [stop.key] }), []);
    // A stay covers its nights.
    assert.equal(c.matchStops(track.stops, [{ itemId: 'stay', kind: 'stay', name: 'Inn', lat: stop.lat, lon: stop.lon, date: '2027-05-06', endDate: '2027-05-08' }])[0].itemId, 'stay');
    assert.equal(track.segments[0][0].length, 3);
    assert.equal(c.thin(Array.from({ length: 10000 }, (_, i) => i), 100).length, 100);
});

test('masked areas typed as lines', async () => {
    const c = await load();
    const { zones, bad } = c.parseZones('41.14, -8.61, 200\n50.8 4.3\nhome');
    assert.deepEqual(zones, [{ lat: 41.14, lon: -8.61, radiusM: 200 }, { lat: 50.8, lon: 4.3, radiusM: 300 }]);
    assert.deepEqual(bad, ['home']);
});
