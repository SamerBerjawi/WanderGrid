'use strict';

/**
 * Atlas 2.0 (Phase 1, A20-015): Additive, idempotent migration normalizing legacy `visited` records
 * without altering IDs, deleting notes/exclusions, or fabricating missing visit dates.
 */
function inferPrecision(raw) {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return 'day';
  if (/^\d{4}-\d{2}$/.test(s)) return 'month';
  if (/^\d{4}$/.test(s)) return 'year';
  return 'unknown';
}

function deriveStatuses(r) {
  if (Array.isArray(r.residenceStatuses) && r.residenceStatuses.length > 0) return r.residenceStatuses;
  const out = [];
  if (r.residenceStatus) out.push(r.residenceStatus);
  if (r.isTransit && !out.includes('layover')) out.push('layover');
  if (out.length === 0) out.push('visited');
  return out;
}

module.exports = {
  id: '0007_atlas_2_0_metadata',
  description: 'additively upgrade legacy visited records with Atlas 2.0 schema metadata and visitEvents',
  async up(client) {
    try { await client.query('SELECT id FROM visited LIMIT 1'); }
    catch { return; }

    const { rows } = await client.query('SELECT id, data FROM visited');
    for (const row of rows) {
      const r = row.data;
      if (!r || typeof r !== 'object') continue;
      if (Number(r.atlasSchemaVersion || 0) >= 2 && Array.isArray(r.visitEvents)) continue;

      const statuses = deriveStatuses(r);
      const precision = r.visitPrecision || inferPrecision(r.visitDate);
      const hasVisit = statuses.some(s => s === 'visited' || s === 'lived_past' || s === 'lived_current');
      const hasWishlist = statuses.includes('wishlist');
      const hasLayover = statuses.includes('layover') || r.isTransit === true;
      const cleanDate = precision === 'day'
        ? String(r.visitDate).slice(0, 10)
        : precision === 'month' || precision === 'year'
          ? String(r.visitDate).trim()
          : undefined;

      const visitEvents = Array.isArray(r.visitEvents) ? [...r.visitEvents] : [];
      if (!r.excluded && visitEvents.length === 0) {
        const placeKey = r.type === 'country'
          ? `country:${String(r.code || '').toUpperCase()}`
          : `city:${String(r.name || r.code || '').trim().toLowerCase()}_${String(r.countryCode || 'XX').toLowerCase()}`;
        if (hasVisit) {
          visitEvents.push({
            id: `mig_${row.id}`,
            placeKey,
            placeKind: r.type === 'city' ? 'city' : 'country',
            kind: statuses.some(s => s.startsWith('lived_')) ? 'residence' : 'visit',
            confirmation: 'confirmed',
            precision,
            ...(cleanDate ? { startDate: cleanDate } : {}),
            ...(r.notes ? { note: r.notes } : {}),
            provenance: r.isManual === false ? 'migrated' : 'manual',
            evidence: [],
          });
        } else if (hasLayover) {
          visitEvents.push({
            id: `mig_tr_${row.id}`,
            placeKey,
            placeKind: r.type === 'city' ? 'city' : 'country',
            kind: 'transit',
            confirmation: 'confirmed',
            precision,
            ...(cleanDate ? { startDate: cleanDate } : {}),
            ...(r.notes ? { note: r.notes } : {}),
            provenance: 'migrated',
            evidence: [],
          });
        }
      }

      const next = {
        ...r,
        entityKind: r.entityKind || (r.type === 'city' ? 'city' : 'country'),
        visitPrecision: precision,
        residenceStatuses: statuses,
        visitEvents,
        ...(hasWishlist && !r.wishlistMeta ? {
          wishlistMeta: {
            lifecycle: hasVisit ? 'fulfilled' : 'saved',
            ...(r.notes ? { notes: r.notes } : {}),
            revisitIntent: hasVisit,
          },
        } : {}),
        atlasSchemaVersion: 2,
      };

      await client.query('UPDATE visited SET data = $2 WHERE id = $1', [row.id, JSON.stringify(next)]);
    }
  },
};
