// Place capture parsers (places/captureCore.mjs, WG-05). All places, links and files are made up, except the Plus Code
// vectors, which come from the Open Location Code project's published test data (Apache-2.0).
const { test, before } = require('node:test');
const assert = require('node:assert/strict');

let c;
before(async () => { c = await import('../places/captureCore.mjs'); });

test('coordinates: decimal, letters, DMS and DM forms', () => {
    const cases = [
        ['50.8467, 4.3525', 50.8467, 4.3525],
        ['50.8467 4.3525', 50.8467, 4.3525],
        ['-33.8568,151.2153', -33.8568, 151.2153],
        ['50.8467° N, 4.3525° E', 50.8467, 4.3525],
        ['N50.8467 E4.3525', 50.8467, 4.3525],
        ['N 50.1 E 4.3', 50.1, 4.3],
        ['4.3525E 50.8467N', 50.8467, 4.3525], // letters put longitude first
        [`50°50'48.1"N 4°21'09.0"E`, 50.846694, 4.3525],
        ['40°26′46″S 79°58′56″W', -40.446111, -79.982222],
        [`50°50.8'N 4°21.15'E`, 50.846667, 4.3525],
        ['−12.5, −45', -12.5, -45],
    ];
    for (const [text, lat, lon] of cases) assert.deepEqual(c.parseCoordinates(text), { lat, lon }, text);
});

test('coordinates: unsafe or impossible input is refused, never swapped', () => {
    const errors = ['95, 10', '10, 190', '50N 4N', '4E 5W', '-50.1S 4E', '50.1', '50.8467,4.3525,12', `50.5°70'N 4E`, `50°20'70"N 4E`, `50.5°20'N 4E`];
    for (const text of errors) assert.ok(c.parseCoordinates(text)?.error, text);
    // Latitude 120 with no letters is not quietly read as longitude first.
    assert.match(c.parseCoordinates('120, 45').error, /latitude/);
    for (const text of ['Atomium', '12 Rue Haute', 'Café 1900', '', 'x'.repeat(500)]) assert.equal(c.parseCoordinates(text), null, text);
});

test('Plus Codes: decode matches the published decoding data', () => {
    const vectors = [
        ['7FG49Q00+', 20.375, 2.775],
        ['7FG49QCJ+2V', 20.3700625, 2.7821875],
        ['7FG49QCJ+2VX', 20.3701125, 2.782234375],
        ['8FVC2222+22', 47.0000625, 8.0000625],
        ['4VCPPQGP+Q9', -41.2730625, 174.7859375],
        ['62G20000+', 0.5, -179.5],
        ['22220000+', -89.5, -179.5],
    ];
    for (const [code, lat, lon] of vectors) {
        const d = c.decodePlusCode(code);
        assert.ok(Math.abs(d.lat - lat) < 2e-6 && Math.abs(d.lon - lon) < 2e-6, `${code}: ${JSON.stringify(d)}`);
    }
});

test('Plus Codes: encode matches the published encoding data (clipping and wrapping included)', () => {
    assert.equal(c.encodePlusCode(-41.2730625, 1254.7859375, 10), '4VCPPQGP+Q9');
    assert.equal(c.encodePlusCode(-56.7, -47.2, 14), '38MJ8R22+222222');
    assert.equal(c.encodePlusCode(-67.2, 48.6, 6), '3H4CRJ00+');
    assert.equal(c.encodePlusCode(98.43557, -184.42545, 12), 'CVXQXHXF+XRVW');
});

test('Plus Codes: short codes recover to the nearest full code', () => {
    const vectors = [
        ['+2VX', 51.3701125, -1.217765625, '9C3W9QCJ+2VX'],
        ['22+', 42.899, 9.012, '8FJFW222+'],
        ['22+', 14.95125, -23.5001, '796RXG22+'],
        ['2GGG+GG', 46.976, 8.526, '8FVC2GGG+GG'],
        ['XXXXXX+XX', -81.0, 0.0, '2CXXXXXX+XX'],
    ];
    for (const [short, lat, lon, full] of vectors) assert.equal(c.recoverPlusCode(short, lat, lon).code, full, short);
    assert.equal(c.recoverPlusCode('9G8F+6X', 'x', 1), null);
});

test('Plus Codes: validity follows the published rules', () => {
    const valid = { '8FWC2345+G6': true, '8fwc2345+': true, '84000000+': true, 'WC2345+G6g': true, '+G6': true };
    const invalid = ['G+', '+', '8FWC2345+G', '8FWC2_45+G6', '8FWC2345+G6+', '8FWC2345G6+', '8FWC2300+G6', 'WC2300+G6g', 'WC2345+G', 'WC2300+'];
    for (const code of Object.keys(valid)) assert.equal(c.isValidPlusCode(code), true, code);
    for (const code of invalid) assert.equal(c.isValidPlusCode(code), false, code);
    assert.equal(c.isFullPlusCode('8FWC2345+G6'), true);
    assert.equal(c.isFullPlusCode('2345+G6'), false);
});

test('Plus Codes in text: a short code needs its town; a full code stands alone', () => {
    assert.deepEqual(c.parsePlusCode('9G8F+6X Zurich'), { code: '9G8F+6X', full: false, locality: 'Zurich' });
    assert.deepEqual(c.parsePlusCode('CWC8+R9, Brussels, Belgium'), { code: 'CWC8+R9', full: false, locality: 'Brussels, Belgium' });
    assert.match(c.parsePlusCode('9G8F+6X').error, /town/);
    const full = c.parsePlusCode('8fvc9g8f+6x');
    assert.equal(full.code, '8FVC9G8F+6X');
    assert.equal(full.full, true);
    assert.ok(Math.abs(full.lat - 47.36556) < 1e-4 && Math.abs(full.lon - 8.52494) < 1e-4);
    for (const text of ['hello+', 'C++ guide', 'Atomium']) assert.equal(c.parsePlusCode(text), null, text);
});

test('Google Maps links: pin, query, place id, name and map view', () => {
    const pin = c.parseMapLink('https://www.google.com/maps/place/Made+Up+Tower/@10.5,20.25,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x1!8m2!3d10.51!4d20.26!16s');
    assert.deepEqual(pin, { source: 'google', lat: 10.51, lon: 20.26, precision: 'pin', name: 'Made Up Tower' });
    // Without the !3d/!4d pin, @lat,lon is only where the map looked: flagged as a view.
    assert.deepEqual(c.parseMapLink('https://www.google.com/maps/place/Made+Up+Tower/@10.5,20.25,17z'), { source: 'google', name: 'Made Up Tower', lat: 10.5, lon: 20.25, precision: 'view' });
    assert.deepEqual(c.parseMapLink('https://www.google.com/maps/search/?api=1&query=10.5,20.25&query_place_id=ChIJmadeUpPlaceId01'), { source: 'google', lat: 10.5, lon: 20.25, precision: 'pin', refs: [{ provider: 'google', externalId: 'ChIJmadeUpPlaceId01' }] });
    assert.deepEqual(c.parseMapLink('https://www.google.com/maps/search/?api=1&query=Made+Up+Museum'), { source: 'google', name: 'Made Up Museum' });
    assert.deepEqual(c.parseMapLink('https://maps.google.be/?q=10.5,20.25'), { source: 'google', lat: 10.5, lon: 20.25, precision: 'pin' });
    assert.deepEqual(c.parseMapLink('https://www.google.co.uk/maps?q=Caf%C3%A9+Imaginaire'), { source: 'google', name: 'Café Imaginaire' });
    assert.match(c.parseMapLink('https://www.google.com/maps/@91.5,4.3,17z').error, /not on Earth/);
    assert.match(c.parseMapLink('https://www.google.com/maps').error, /no place or position/);
});

test('Apple Maps, OpenStreetMap and geo: links', () => {
    assert.deepEqual(c.parseMapLink('https://maps.apple.com/?ll=10.5,20.25&q=Made+Up+Tower'), { source: 'apple', lat: 10.5, lon: 20.25, precision: 'pin', name: 'Made Up Tower' });
    assert.deepEqual(c.parseMapLink('https://maps.apple.com/place?coordinate=10.5,20.25&name=Made+Up+Tower&address=1+Fake+Street'), { source: 'apple', lat: 10.5, lon: 20.25, precision: 'pin', name: 'Made Up Tower', address: '1 Fake Street' });
    assert.deepEqual(c.parseMapLink('https://maps.apple.com/?address=1+Fake+Street'), { source: 'apple', address: '1 Fake Street' });
    assert.deepEqual(c.parseMapLink('https://www.openstreetmap.org/?mlat=10.5&mlon=20.25#map=17/10.4/20.2'), { source: 'osm', lat: 10.5, lon: 20.25, precision: 'pin' });
    assert.deepEqual(c.parseMapLink('https://www.openstreetmap.org/node/123456#map=17/10.4/20.2'), { source: 'osm', refs: [{ provider: 'osm', externalId: 'node/123456' }], lat: 10.4, lon: 20.2, precision: 'view' });
    assert.deepEqual(c.parseMapLink('geo:10.5,20.25?q=10.5,20.25(Made Up Tower)'), { source: 'geo', lat: 10.5, lon: 20.25, precision: 'pin', name: 'Made Up Tower' });
    assert.deepEqual(c.parseMapLink('geo:0,0?q=Made+Up+Tower'), { source: 'geo', name: 'Made Up Tower' });
    assert.match(c.parseMapLink('geo:95,4').error, /not on Earth/);
});

test('short links need the server; other hosts and schemes are refused clearly', () => {
    assert.deepEqual(c.parseMapLink('https://maps.app.goo.gl/AbCdEf123'), { source: 'google', needsResolve: true });
    assert.deepEqual(c.parseMapLink('https://goo.gl/maps/AbCdEf123'), { source: 'google', needsResolve: true });
    assert.deepEqual(c.parseMapLink('https://maps.apple/p/AbCdEf'), { source: 'apple', needsResolve: true });
    for (const link of ['https://example.com/maps?q=1,2', 'https://evilgoogle.com/maps?q=1,2', 'https://www.google.com.evil.example/maps?q=1,2', 'https://www.google.com/search?q=tower']) {
        assert.match(c.parseMapLink(link).error, /not a supported map link/, link);
    }
    assert.match(c.parseMapLink('javascript:alert(1)').error, /only web map links/);
    assert.match(c.parseMapLink('not a link').error, /not a link/);
    assert.match(c.parseMapLink(`https://www.google.com/maps?q=${'a'.repeat(3000)}`).error, /too long/);
    // A consent page carries the real map link in `continue`: read that, without fetching anything.
    assert.equal(c.parseMapLink('https://consent.google.com/ml?continue=https://www.google.com/maps/place/Made+Up+Tower/@10.5,20.25,17z').name, 'Made Up Tower');
});

test('resolver allowlist: only HTTPS short-link hosts to start, map pages to follow', () => {
    for (const u of ['https://maps.app.goo.gl/x', 'https://goo.gl/maps/x', 'https://maps.apple/p/x']) assert.equal(c.isResolvableStart(u), true, u);
    for (const u of ['http://maps.app.goo.gl/x', 'https://maps.app.goo.gl:444/x', 'https://user:pw@maps.app.goo.gl/x', 'https://goo.gl/other', 'https://www.google.com/maps/x', 'https://example.com', 'nonsense']) assert.equal(c.isResolvableStart(u), false, u);
    for (const u of ['https://www.google.com/maps/place/x', 'https://www.google.co.uk/maps/x', 'https://maps.google.com/?q=1', 'https://consent.google.com/ml', 'https://maps.apple.com/?q=x']) assert.equal(c.isAllowedRedirect(u), true, u);
    for (const u of ['https://www.google.com/search?q=x', 'https://accounts.google.com/x', 'http://www.google.com/maps', 'https://169.254.169.254/latest', 'https://localhost/maps', 'file:///etc/passwd']) assert.equal(c.isAllowedRedirect(u), false, u);
});

test('pasted text: one shared link with its title is one place; other text is one item per line', () => {
    const shared = c.parseCaptureText('Made Up Tower\n1 Fake Street, Nowhere\nhttps://maps.app.goo.gl/AbC');
    assert.equal(shared.length, 1);
    assert.deepEqual(shared[0], { line: 1, kind: 'link', input: 'https://maps.app.goo.gl/AbC', source: 'google', needsResolve: true, name: 'Made Up Tower', address: '1 Fake Street, Nowhere' });
    const list = c.parseCaptureText('Made Up Tower\n\n  Imaginary Park  \n10.5, 20.25\n9G8F+6X Zurich\nhttps://maps.apple.com/?ll=1,2\nhttps://example.com/x');
    assert.deepEqual(list.map(i => i.kind), ['name', 'name', 'coordinates', 'pluscode', 'link', 'link']);
    assert.equal(list[1].name, 'Imaginary Park');
    assert.equal(list[1].line, 2);
    assert.ok(list[5].error);
    const many = c.parseCaptureText(Array.from({ length: 250 }, (_, i) => `Place ${i}`).join('\n'));
    assert.equal(many.length, 201);
    assert.match(many[200].error, /200 lines/);
    assert.deepEqual(c.parseCaptureText('   \n\n'), []);
});

test('CSV: header detection, quoting, delimiters, empty rows and bad cells', () => {
    const csv = '﻿Name,Latitude,Longitude,Notes,Tags\n"Tower, the made-up one",10.5,20.25,"Said ""hello""\nthere",a;b\n\n,,,,\nImaginary Park,95,20,,\nNo Position,,,,\n';
    const { items, skipped, error } = c.parsePlaceCsv(csv);
    assert.equal(error, undefined);
    assert.equal(skipped, 2);
    assert.equal(items.length, 3);
    assert.deepEqual(items[0], { row: 2, kind: 'csv', name: 'Tower, the made-up one', note: 'Said "hello" there', tags: ['a', 'b'], lat: 10.5, lon: 20.25 });
    assert.match(items[1].error, /latitude/);
    assert.deepEqual(items[2], { row: 6, kind: 'csv', name: 'No Position' });
    const semi = c.parsePlaceCsv('naam;lat;lng\nNep Plein;10,5;20,25\nEchte;10.5;20.25');
    assert.ok(semi.items[0].error, 'a decimal comma is not read as two numbers');
    assert.equal(semi.items[1].lat, 10.5);
    const tsv = c.parsePlaceCsv('title\tcoordinates\nA\t10.5, 20.25');
    assert.deepEqual([tsv.items[0].lat, tsv.items[0].lon], [10.5, 20.25]);
});

test('CSV: saved-list exports with map links, Plus Codes and missing columns', () => {
    const list = c.parsePlaceCsv('Title,Note,URL\nMade Up Tower,,https://www.google.com/maps/place/Made+Up+Tower/data=!4m2!3m1!1s0x0:0x1\nPinned,,"https://www.google.com/maps/search/?api=1&query=10.5,20.25&query_place_id=ChIJmadeUpPlaceId01"');
    assert.deepEqual(list.items[0], { row: 2, kind: 'csv', name: 'Made Up Tower' });
    assert.deepEqual(list.items[1], { row: 3, kind: 'csv', name: 'Pinned', lat: 10.5, lon: 20.25, precision: 'pin', refs: [{ provider: 'google', externalId: 'ChIJmadeUpPlaceId01' }] });
    const plus = c.parsePlaceCsv('name,plus code\nA,8FVC9G8F+6X\nB,9G8F+6X Zurich\nC,9G8F+6X');
    assert.ok(plus.items[0].lat > 47);
    assert.deepEqual(plus.items[1], { row: 3, kind: 'csv', name: 'B', pluscode: '9G8F+6X', locality: 'Zurich' });
    assert.match(plus.items[2].error, /town/);
    assert.match(c.parsePlaceCsv('foo,bar\n1,2').error, /name the columns/);
    assert.match(c.parsePlaceCsv('name,lat\nA,1').error, /both a lat and a lon/);
    assert.match(c.parsePlaceCsv('').error, /empty|name the columns/);
    const big = c.parsePlaceCsv('name\n' + Array.from({ length: 2100 }, (_, i) => `P${i}`).join('\n'));
    assert.equal(big.items.length, 2000);
    assert.match(big.error, /2000 rows/);
    assert.match(c.parsePlaceCsv('x'.repeat(2_000_001)).error, /larger than/);
});

const kml = (body) => `<?xml version="1.0" encoding="UTF-8"?><kml xmlns="http://www.opengis.net/kml/2.2"><Document><name>Made up</name>${body}</Document></kml>`;

test('KML: point placemarks with names, notes, folders and entities; lines skipped', () => {
    const doc = kml(`
        <Folder><name>Day 1</name>
          <Placemark><name>Tower &amp; Garden</name><description><![CDATA[<b>Open</b> late & early]]></description><Point><coordinates>20.25,10.5,0</coordinates></Point></Placemark>
          <Placemark><name>Route</name><LineString><coordinates>1,2 3,4</coordinates></LineString></Placemark>
        </Folder>
        <Placemark><name>Caf&#233; &#x2764;</name><Point><coordinates> 20.3,10.6 </coordinates></Point></Placemark>
        <Placemark><name>Broken</name><Point><coordinates>200,10</coordinates></Point></Placemark>`);
    const { items, skipped, error } = c.parseKml(doc);
    assert.equal(error, undefined);
    assert.equal(skipped, 1);
    assert.deepEqual(items[0], { row: 1, kind: 'kml', name: 'Tower & Garden', note: 'Open late & early', tags: ['Day 1'], lat: 10.5, lon: 20.25 });
    assert.deepEqual(items[1], { row: 3, kind: 'kml', name: 'Café ❤', lat: 10.6, lon: 20.3 });
    assert.match(items[2].error, /no valid position/);
    const prefixed = c.parseKml('<kml:kml xmlns:kml="http://www.opengis.net/kml/2.2"><kml:Placemark><kml:name>P</kml:name><kml:Point><kml:coordinates>1,2</kml:coordinates></kml:Point></kml:Placemark></kml:kml>');
    assert.deepEqual(prefixed.items[0], { row: 1, kind: 'kml', name: 'P', lat: 2, lon: 1 });
});

test('KML: DOCTYPE/entities, non-KML, empty and oversized files are refused', () => {
    assert.match(c.parseKml('<?xml version="1.0"?><!DOCTYPE kml [<!ENTITY x SYSTEM "file:///etc/passwd">]><kml><Placemark><name>&x;</name></Placemark></kml>').error, /DOCTYPE/);
    assert.match(c.parseKml('<html><body>hi</body></html>').error, /not a KML/);
    assert.match(c.parseKml(kml('')).error, /no placemarks/);
    assert.match(c.parseKml('x'.repeat(5_000_001)).error, /larger than/);
    const many = c.parseKml(kml(Array.from({ length: 2005 }, () => '<Placemark><Point><coordinates>1,2</coordinates></Point></Placemark>').join('')));
    assert.equal(many.items.length, 2000);
    assert.match(many.error, /2000 places/);
});

test('dedupe inside one capture: same id, or same name within 25 m', async () => {
    const { haversineM } = await import('../geo/geoCore.mjs');
    const items = [
        { name: 'Tower', lat: 10, lon: 20 },
        { name: 'tower', lat: 10.0001, lon: 20 }, // 11 m away: the same
        { name: 'Tower', lat: 10.01, lon: 20 },   // 1.1 km away: a different tower
        { name: 'Park', refs: [{ provider: 'google', externalId: 'ChIJmadeUpPlaceId01' }] },
        { name: 'Park again', refs: [{ provider: 'google', externalId: 'ChIJmadeUpPlaceId01' }] },
        { name: 'Shop', address: '1 Fake Street' },
        { name: 'Shop', address: '1 fake street' },
        { name: 'Tower', error: 'bad row' },
        { lat: 30, lon: 40 },
        { lat: 30.00001, lon: 40 }, // the same unnamed position twice
        { needsResolve: true, input: 'https://maps.app.goo.gl/A' },
        { needsResolve: true, input: 'https://maps.app.goo.gl/B' }, // not known yet: both kept
    ];
    const out = c.dedupeCaptureItems(items, { distanceM: haversineM });
    assert.deepEqual(out.map(i => i.name ?? i.input ?? `${i.lat}`), ['Tower', 'Tower', 'Park', 'Shop', 'Tower', '30', 'https://maps.app.goo.gl/A', 'https://maps.app.goo.gl/B']);
});

test('capture provenance is validated', () => {
    assert.equal(c.captureProblem({ kind: 'link', at: '2026-12-08T10:00:00.000Z' }), null);
    assert.equal(c.captureProblem({ kind: 'csv', at: '2026-12-08T10:00:00Z', file: 'my places.csv' }), null);
    assert.match(c.captureProblem({ kind: 'scrape', at: '2026-12-08T10:00:00Z' }), /kind/);
    assert.match(c.captureProblem({ kind: 'link', at: 'yesterday' }), /date-time/);
    assert.match(c.captureProblem({ kind: 'link', at: '2026-12-08T10:00:00Z', url: 'https://x' }), /only kind, at and file/);
    assert.match(c.captureProblem({ kind: 'kml', at: '2026-12-08T10:00:00Z', file: 'x'.repeat(200) }), /file name/);
    assert.match(c.captureProblem('link'), /object/);
});
