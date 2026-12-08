'use strict';
const crypto = require('crypto');

const ATLAS_REGIONS_VERSION = '2026.1';

/**
 * Versioned built-in administrative subdivision packs (`A20-035`).
 * GeoBoundaries refresh uses strictly allowlisted ISO-3 codes and open-data HTTPS hosts;
 * local/air-gapped mode falls back cleanly to built-in versioned catalog metadata.
 */
const SUPPORTED_PACKS = {
  US: { countryCode: 'US', iso3: 'USA', label: 'States & DC', subdivisionCount: 51, overseasCount: 0, source: 'ISO 3166-2:US / geoBoundaries ADM1' },
  JP: { countryCode: 'JP', iso3: 'JP', label: 'Prefectures', subdivisionCount: 47, overseasCount: 0, source: 'ISO 3166-2:JP / geoBoundaries ADM1' },
  GB: { countryCode: 'GB', iso3: 'GBR', label: 'Constituent Nations', subdivisionCount: 4, overseasCount: 0, source: 'ISO 3166-2:GB / geoBoundaries ADM1' },
  FR: { countryCode: 'FR', iso3: 'FRA', label: 'Régions', subdivisionCount: 18, overseasCount: 5, source: 'INSEE / geoBoundaries ADM1' },
  IT: { countryCode: 'IT', iso3: 'ITA', label: 'Regioni', subdivisionCount: 20, overseasCount: 0, source: 'ISTAT / geoBoundaries ADM1' },
  ES: { countryCode: 'ES', iso3: 'ESP', label: 'Comunidades Autónomas', subdivisionCount: 19, overseasCount: 3, source: 'INE / geoBoundaries ADM1' },
  DE: { countryCode: 'DE', iso3: 'DEU', label: 'Bundesländer', subdivisionCount: 16, overseasCount: 0, source: 'ISO 3166-2:DE / geoBoundaries ADM1' },
  CA: { countryCode: 'CA', iso3: 'CAN', label: 'Provinces & Territories', subdivisionCount: 13, overseasCount: 0, source: 'StatCan / geoBoundaries ADM1' },
  PT: { countryCode: 'PT', iso3: 'PRT', label: 'Regiões & Regiões Autónomas', subdivisionCount: 7, overseasCount: 2, source: 'NUTS-2 PT / geoBoundaries ADM1' },
  AU: { countryCode: 'AU', iso3: 'AUS', label: 'States & Territories', subdivisionCount: 8, overseasCount: 0, source: 'ISO 3166-2:AU / geoBoundaries ADM1' },
};
// Ensure JP iso3 is JPN (keep clean static map)
SUPPORTED_PACKS.JP.iso3 = 'JPN';

const ALLOWED_UPSTREAM_HOSTS = new Set(['www.geoboundaries.org', 'geoboundaries.org', 'github.com', 'raw.githubusercontent.com']);

const packRuntimeState = new Map();

const buildPackEntry = (code) => {
  const base = SUPPORTED_PACKS[code];
  const state = packRuntimeState.get(code);
  return {
    countryCode: base.countryCode,
    iso3: base.iso3,
    label: base.label,
    subdivisionCount: base.subdivisionCount,
    overseasCount: base.overseasCount,
    version: state?.version || ATLAS_REGIONS_VERSION,
    source: base.source,
    status: state?.status || 'built_in',
    lastRefreshedAt: state?.lastRefreshedAt || null,
    checksumSha256: state?.checksumSha256 || null,
    boundaryYear: state?.boundaryYear || null,
  };
};

const isAllowedHttpsUrl = (raw) => {
  if (typeof raw !== 'string' || !raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && ALLOWED_UPSTREAM_HOSTS.has(u.hostname.toLowerCase());
  } catch {
    return false;
  }
};

function registerAtlasRegionRoutes(app, { sendError, requireAdmin, fetchUpstream, EXTERNAL_FETCH_TIMEOUT_MS = 5000 } = {}) {
  app.get('/api/atlas/regions/packs', (_req, res) => {
    try {
      const packs = Object.keys(SUPPORTED_PACKS).map(buildPackEntry);
      res.json({
        version: ATLAS_REGIONS_VERSION,
        packs,
      });
    } catch (err) {
      if (sendError) return sendError(res, err, 500, 'Failed to list region packs');
      res.status(500).json({ error: 'Failed to list region packs' });
    }
  });

  app.post('/api/atlas/regions/packs/:code/refresh', requireAdmin, async (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    if (!/^[A-Z]{2}$/.test(code)) {
      return res.status(400).json({ error: 'Country code must be a two-letter ISO code' });
    }
    const base = SUPPORTED_PACKS[code];
    if (!base) {
      return res.status(404).json({ error: `No region pack catalog available for ${code}` });
    }

    const metaUrl = `https://www.geoboundaries.org/api/current/gbOpen/${base.iso3}/ADM1/`;
    const fetcher = req.app?.locals?.regionPackFetcher || fetchUpstream;
    const strict = req.body?.strict === true || req.query?.strict === 'true';

    if (typeof fetcher !== 'function') {
      const pack = buildPackEntry(code);
      return res.json({ ok: true, status: 'built_in_only', pack });
    }

    try {
      const meta = await fetcher(metaUrl, {
        cacheKey: `atlas_region_pack_${base.iso3}_adm1`,
        ttlMs: 24 * 60 * 60 * 1000,
        maxBytes: 2 * 1024 * 1024,
        timeoutMs: EXTERNAL_FETCH_TIMEOUT_MS,
      });
      if (!meta || typeof meta !== 'object' || Array.isArray(meta)) {
        throw new Error('Malformed geoBoundaries metadata response');
      }
      const dlUrl = meta.simplifiedGeometryGeoJSON || meta.gjDownloadURL;
      if (dlUrl && !isAllowedHttpsUrl(dlUrl)) {
        return res.status(400).json({ error: 'Upstream geometry URL failed host allowlist verification' });
      }
      const checksumSha256 = crypto
        .createHash('sha256')
        .update(JSON.stringify({ id: meta.boundaryID || base.iso3, year: meta.boundaryYearRepresented || ATLAS_REGIONS_VERSION, dlUrl: dlUrl || '' }))
        .digest('hex');

      packRuntimeState.set(code, {
        status: 'verified',
        version: String(meta.boundaryYearRepresented || ATLAS_REGIONS_VERSION),
        lastRefreshedAt: new Date().toISOString(),
        checksumSha256,
        boundaryYear: meta.boundaryYearRepresented ? String(meta.boundaryYearRepresented) : null,
      });

      return res.json({ ok: true, status: 'verified', pack: buildPackEntry(code) });
    } catch (err) {
      if (strict) {
        return res.status(502).json({ error: err?.message || 'Unable to verify region pack upstream' });
      }
      // In local/air-gapped setups keep the built-in subdivision catalog usable without fabricating fake downloads.
      return res.json({
        ok: true,
        status: 'local_fallback',
        warning: err?.message || 'Upstream unavailable; using built-in catalog',
        pack: buildPackEntry(code),
      });
    }
  });
}

module.exports = { registerAtlasRegionRoutes, SUPPORTED_PACKS, ATLAS_REGIONS_VERSION, _resetPackStateForTest: () => packRuntimeState.clear() };
