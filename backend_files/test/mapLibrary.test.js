const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  KNOWN_PACKS,
  isSafePackFilename,
  scanLocalMapLibrary,
  deletePackFile,
} = require('../mapLibrary');

test('mapLibrary (INF-03): validates safe PMTiles filenames and blocks traversal', () => {
  assert.equal(isSafePackFilename('airport-overlay.pmtiles'), true);
  assert.equal(isSafePackFilename('benelux_extract-2026.pmtiles'), true);

  assert.equal(isSafePackFilename('../secret.pmtiles'), false);
  assert.equal(isSafePackFilename('sub/file.pmtiles'), false);
  assert.equal(isSafePackFilename('..\\win.pmtiles'), false);
  assert.equal(isSafePackFilename('file.json'), false);
  assert.equal(isSafePackFilename('.hidden.pmtiles'), false);
  assert.equal(isSafePackFilename('bad\0.pmtiles'), false);
});

test('mapLibrary (INF-03): inventories packs, enforces quota math, and safely removes admin packs', async () => {
  const tmpDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wg-maplib-'));
  const secondaryDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'wg-maplib-pub-'));
  try {
    await fs.promises.writeFile(path.join(tmpDir, 'map-roads.pmtiles'), Buffer.alloc(1024));
    await fs.promises.writeFile(path.join(tmpDir, 'custom-region.pmtiles'), Buffer.alloc(2048));
    await fs.promises.writeFile(path.join(secondaryDir, 'airport-overlay.pmtiles'), Buffer.alloc(512));
    await fs.promises.writeFile(path.join(tmpDir, 'ignore.txt'), 'not a pack');

    const report = await scanLocalMapLibrary([tmpDir, secondaryDir], 4096);
    assert.equal(report.packs.length, 3);
    assert.equal(report.totalBytes, 3584);
    assert.equal(report.withinQuota, true);

    const roads = report.packs.find((p) => p.filename === 'map-roads.pmtiles');
    assert.equal(roads.zoomRange, KNOWN_PACKS['map-roads.pmtiles'].zoomRange);
    assert.equal(roads.completeOfflineBasemap, false);
    assert.equal(roads.removable, true);

    const airport = report.packs.find((p) => p.filename === 'airport-overlay.pmtiles');
    assert.equal(airport.removable, false);

    // Over-quota check
    const tight = await scanLocalMapLibrary([tmpDir], 1500);
    assert.equal(tight.withinQuota, false);

    // Safe delete inside tmpDir
    const del = await deletePackFile('custom-region.pmtiles', tmpDir);
    assert.deepEqual(del, { deleted: 'custom-region.pmtiles' });
    await assert.rejects(() => deletePackFile('../escape.pmtiles', tmpDir), { statusCode: 400 });
    await assert.rejects(() => deletePackFile('missing.pmtiles', tmpDir), { statusCode: 404 });
  } finally {
    await fs.promises.rm(tmpDir, { recursive: true, force: true });
    await fs.promises.rm(secondaryDir, { recursive: true, force: true });
  }
});
