// Attachment core (WG-30, C-06): the type comes from the bytes, names are made safe, keys never come from the member.
// Every file here is a made-up few bytes.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../attachments/attachmentCore.mjs');
const b = (s) => Buffer.from(s, 'latin1');

test('types are read from the bytes, whatever the name says', async () => {
    const c = await load();
    assert.equal(c.sniffType(b('%PDF-1.7 made up'), 'x.png'), 'application/pdf');
    assert.equal(c.sniffType(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0]), 'x.pdf'), 'image/jpeg');
    assert.equal(c.sniffType(b('RIFF\0\0\0\0WEBPVP8 '), 'x'), 'image/webp');
    assert.equal(c.sniffType(b('\0\0\0\x18ftypheic\0\0\0\0'), 'x'), 'image/heic');
    assert.equal(c.sniffType(b('PK\x03\x04made-up'), 'pass.pkpass'), 'application/vnd.apple.pkpass');
    assert.equal(c.sniffType(b('PK\x03\x04made-up'), 'archive.zip'), null, 'a plain zip is not taken');
    assert.equal(c.sniffType(Buffer.from([0x1f, 0x8b, 8, 0]), 'ride.fit.gz'), 'application/gzip');
    assert.equal(c.sniffType(Buffer.from([0x1f, 0x8b, 8, 0]), 'stuff.tar.gz'), null);
    assert.equal(c.sniffType(Buffer.concat([Buffer.from([14, 0x10, 0, 0, 0, 0, 0, 0]), b('.FIT\0\0')]), 'x'), 'application/vnd.ant.fit');
    assert.equal(c.sniffType(b('\xEF\xBB\xBF<?xml version="1.0"?>\n<!-- made up -->\n<TrainingCenterDatabase xmlns="x">'), 'x'), 'application/vnd.garmin.tcx+xml');
    assert.equal(c.sniffType(b('Return-Path: <a@example.invalid>\nFrom: Made-up Hotel <b@example.invalid>\nSubject: Booking\n'), 'mail.eml'), 'message/rfc822');
    assert.equal(c.sniffType(b('From: x\n'), 'mail.txt'), null, 'mail headers only count in an .eml');
    assert.equal(c.sniffType(b('<svg onload=alert(1)>'), 'x.png'), null);
    assert.equal(c.sniffType(b('ab'), 'x.pdf'), null);
});

test('each kind takes its own types; names and keys are safe', async () => {
    const c = await load();
    assert.equal(c.typeProblem('trip', 'application/pdf'), null);
    assert.equal(c.typeProblem('journal', 'image/png'), null);
    assert.match(c.typeProblem('journal', 'application/pdf'), /journal entry/);
    assert.match(c.typeProblem('activity', 'image/png'), /workout/);
    assert.match(c.typeProblem('trip', null), /not supported/);
    assert.equal(c.safeName('C:\\Users\\x\\..\\Boarding "pass".pdf', 'application/pdf'), 'Boarding pass.pdf');
    assert.equal(c.safeName('..', 'image/png'), 'file.png');
    assert.equal(c.safeName('a\u0000b\nc.gpx', 'application/gpx+xml'), 'abc.gpx');
    assert.equal(c.storageKeyFor('att-0123abcd-0000-4000-8000-000000000000'), '01/23/att-0123abcd-0000-4000-8000-000000000000');
    assert.throws(() => c.storageKeyFor('../etc/passwd'));
    assert.deepEqual(c.readUpload({ kind: 'trip', entity: 't1', name: 'a.pdf', item: 'i1', label: ' Hotel ' }), { kind: 'trip', entityId: 't1', itemId: 'i1', label: 'Hotel', name: 'a.pdf' });
    assert.match(c.readUpload({ kind: 'trip', entity: '../x', name: 'a' }).error, /entity/);
    assert.match(c.readUpload({ kind: 'trip', entity: 't1', name: 'a', label: '<b>' }).error, /label/);
    assert.match(c.readUpload({ kind: 'trip', entity: 't1' }).error, /name/);
});
