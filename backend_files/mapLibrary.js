const fs = require('fs');
const path = require('path');

/**
 * Optional local NAS Map Library (INF-03): inventories PMTiles assets on disk
 * (overview datasets, airport infrastructure, or admin-placed regional extracts)
 * and permits authenticated admins to remove packs inside the configured directory.
 *
 * Security & licensing guarantees:
 * - Never performs unrestricted remote downloads or proxies arbitrary URLs.
 * - Strictly rejects path traversal, nested paths, and non-.pmtiles filenames.
 * - Explicitly distinguishes zoom 0–10 global overview packs from full high-zoom basemaps.
 */

const KNOWN_PACKS = {
  'airport-overlay.pmtiles': {
    id: 'airport-overlay',
    title: 'Global Airport Infrastructure',
    kind: 'infrastructure',
    zoomRange: '0–16',
    coverage: 'Global airports (runways, taxiways, terminals)',
    license: 'OpenStreetMap (ODbL)',
    completeOfflineBasemap: false,
  },
  'map-roads.pmtiles': {
    id: 'map-roads',
    title: 'Global Roads Overview',
    kind: 'overview',
    zoomRange: '0–10',
    coverage: 'Global overview only (not city-level offline routing)',
    license: 'Protomaps BSD-3-Clause / OpenStreetMap (ODbL)',
    completeOfflineBasemap: false,
  },
  'map-landuse.pmtiles': {
    id: 'map-landuse',
    title: 'Global Landuse & Water Overview',
    kind: 'overview',
    zoomRange: '0–10',
    coverage: 'Global overview only (earth, water, landcover)',
    license: 'Protomaps BSD-3-Clause / OpenStreetMap (ODbL)',
    completeOfflineBasemap: false,
  },
  'map-places.pmtiles': {
    id: 'map-places',
    title: 'Global Places & Boundaries Overview',
    kind: 'overview',
    zoomRange: '0–10',
    coverage: 'Global overview only (labels & boundaries)',
    license: 'Protomaps BSD-3-Clause / OpenStreetMap (ODbL)',
    completeOfflineBasemap: false,
  },
};

const SAFE_PACK_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,95}\.pmtiles$/;

function isSafePackFilename(name) {
  if (typeof name !== 'string') return false;
  if (name.includes('..') || name.includes('/') || name.includes('\\') || name.includes('\0')) return false;
  return SAFE_PACK_RE.test(name);
}

function defaultLibraryDirs() {
  const configured = process.env.MAP_LIBRARY_DIR
    ? path.resolve(process.env.MAP_LIBRARY_DIR)
    : path.join(__dirname, 'map_library');
  const publicDir = path.join(__dirname, '..', 'public');
  return Array.from(new Set([configured, publicDir]));
}

function defaultQuotaBytes() {
  const raw = Number(process.env.MAP_LIBRARY_QUOTA_BYTES);
  // Default soft quota: 8 GiB for optional NAS PMTiles library
  return Number.isFinite(raw) && raw > 0 ? raw : 8 * 1024 * 1024 * 1024;
}

async function scanLocalMapLibrary(dirs = defaultLibraryDirs(), quotaBytes = defaultQuotaBytes()) {
  const foundByFilename = new Map();
  let totalBytes = 0;

  for (const dir of dirs) {
    let entries;
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (err) {
      if (err && err.code === 'ENOENT') continue;
      throw err;
    }

    for (const ent of entries) {
      if (!ent.isFile()) continue;
      if (!isSafePackFilename(ent.name)) continue;
      if (foundByFilename.has(ent.name)) continue;
      const fullPath = path.join(dir, ent.name);
      let stat;
      try {
        stat = await fs.promises.stat(fullPath);
      } catch {
        continue;
      }
      if (!stat.isFile()) continue;
      const meta = KNOWN_PACKS[ent.name] || {
        id: ent.name.replace(/\.pmtiles$/i, ''),
        title: ent.name,
        kind: 'custom',
        zoomRange: 'admin-provided',
        coverage: 'Administrator-provided PMTiles archive',
        license: 'See administrator attribution',
        completeOfflineBasemap: false,
      };
      totalBytes += stat.size;
      foundByFilename.set(ent.name, {
        filename: ent.name,
        ...meta,
        sizeBytes: stat.size,
        modifiedAt: stat.mtime.toISOString(),
        removable: dirs[0] === dir,
      });
    }
  }

  const packs = Array.from(foundByFilename.values()).sort((a, b) => a.filename.localeCompare(b.filename));
  return {
    packs,
    totalBytes,
    quotaBytes,
    withinQuota: totalBytes <= quotaBytes,
    notes: [
      'Overview packs (map-roads/landuse/places) cover zooms 0–10 only and are not detailed street-level offline maps.',
      'Local PMTiles on the NAS help LAN/offline server setups; disconnected mobile browsers only retain cached PWA/offline trip tiles.',
    ],
  };
}

async function deletePackFile(filename, libraryDir) {
  if (!isSafePackFilename(filename)) {
    const err = new Error('Invalid pack filename');
    err.statusCode = 400;
    throw err;
  }
  const baseDir = path.resolve(libraryDir);
  const target = path.resolve(baseDir, filename);
  if (!target.startsWith(baseDir + path.sep)) {
    const err = new Error('Path traversal rejected');
    err.statusCode = 400;
    throw err;
  }
  try {
    await fs.promises.unlink(target);
    return { deleted: filename };
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      const notFound = new Error('Pack not found in configurable map library');
      notFound.statusCode = 404;
      throw notFound;
    }
    throw err;
  }
}

function registerMapLibraryRoutes(app, { sendError, requireAdmin }) {
  app.get('/api/map/library', async (req, res) => {
    try {
      res.set('Cache-Control', 'private, no-cache');
      const report = await scanLocalMapLibrary();
      res.json(report);
    } catch (err) {
      sendError(res, err, 500, 'Failed to inspect local map library');
    }
  });

  app.delete('/api/map/library/:filename', requireAdmin, async (req, res) => {
    try {
      const dirs = defaultLibraryDirs();
      const result = await deletePackFile(req.params.filename, dirs[0]);
      res.json(result);
    } catch (err) {
      sendError(res, err, err.statusCode || 500, err.statusCode ? err.message : 'Failed to remove map pack');
    }
  });
}

module.exports = {
  KNOWN_PACKS,
  isSafePackFilename,
  scanLocalMapLibrary,
  deletePackFile,
  registerMapLibraryRoutes,
};
