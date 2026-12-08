import { VisitedItem, CountryResidenceStatus, AtlasVisitEvent, AtlasResidenceInterval, getResidenceStatuses } from '../types';
import { GEO_ENTITIES } from '../utils/atlasStandards';

/**
 * Single source of truth for how country records in the `visited` collection are identified.
 *
 * Several features write country records (Travel Atlas, pit-stop sync, the Expedition map, demo seed),
 * and each used to invent its own id and its own duplicate check, so one country could appear many times
 * ("United States" + "United States of America"). Every writer now goes through `countryId` /
 * `findCountryRecord`, and every reader goes through `mergeCountryRecords`, which also heals data that
 * was already written with the old ids.
 */

export const UK_CONSTITUENTS = ['GB-ENG', 'GB-SCT', 'GB-WLS', 'GB-NIR'] as const;

const UK_CONSTITUENT_NAMES: Record<string, string> = {
  'GB-ENG': 'England',
  'GB-SCT': 'Scotland',
  'GB-WLS': 'Wales',
  'GB-NIR': 'Northern Ireland',
};

/** Codes people and geocoders use for the same country. Keys are upper case. */
const CODE_ALIASES: Record<string, string> = {
  UK: 'GB',
  USA: 'US',
  GBR: 'GB',
  NLD: 'NL',
  FRA: 'FR',
  ENG: 'GB-ENG',
  SCT: 'GB-SCT',
  SCO: 'GB-SCT',
  WLS: 'GB-WLS',
  WAL: 'GB-WLS',
  NIR: 'GB-NIR',
};

/** Country *names* that geocoders return, mapped to a code when the record has no usable code. */
const NAME_ALIASES: Record<string, string> = {
  'united states': 'US',
  'united states of america': 'US',
  usa: 'US',
  'u.s.': 'US',
  'united kingdom': 'GB',
  'great britain': 'GB',
  uk: 'GB',
  england: 'GB-ENG',
  scotland: 'GB-SCT',
  wales: 'GB-WLS',
  'northern ireland': 'GB-NIR',
  holland: 'NL',
  'the netherlands': 'NL',
  netherlands: 'NL',
};

let NAME_TO_ISO: Record<string, string> | null = null;
const lookupCountryByName = (raw?: string): string => {
  const key = (raw || '').trim().toLowerCase();
  if (!key) return '';
  if (NAME_ALIASES[key]) return NAME_ALIASES[key];
  if (!NAME_TO_ISO) {
    NAME_TO_ISO = {};
    for (const [code, meta] of Object.entries(GEO_ENTITIES)) {
      NAME_TO_ISO[meta.name.toLowerCase()] = code;
    }
  }
  return NAME_TO_ISO[key] || '';
};

export const normalizeCountryCode = (raw?: string | null): string => {
  const code = (raw || '').trim().toUpperCase().replace(/_/g, '-');
  return CODE_ALIASES[code] || code;
};

/** Best-effort code for a record: valid ISO code first, then full-name/alias lookup on `code` or `name`. */
export const resolveCountryCode = (item: { code?: string; name?: string }): string => {
  const fromCode = normalizeCountryCode(item.code);
  if (/^[A-Z]{2}$/.test(fromCode) && fromCode !== 'XX') return fromCode;
  if (/^GB-(?:ENG|SCT|WLS|NIR)$/.test(fromCode)) return fromCode;
  return lookupCountryByName(item.code) || lookupCountryByName(item.name) || (fromCode && fromCode !== 'XX' ? fromCode : '');
};

export const isUKParent = (code: string) => normalizeCountryCode(code) === 'GB';
export const isUKConstituent = (code: string) => (UK_CONSTITUENTS as readonly string[]).includes(normalizeCountryCode(code));

/** The one id a country record should have. Writers pass `ownerId` for isolated per-member records (`AT-17`). */
export const countryId = (code: string, ownerId?: string) => {
  const base = `country_${normalizeCountryCode(code)}`;
  if (!ownerId) return base;
  const safeOwner = ownerId.trim().replace(/[^A-Za-z0-9._-]/g, '_');
  return safeOwner ? `${base}__${safeOwner}` : base;
};

let regionNames: Intl.DisplayNames | null | undefined;

/** Canonical English name derived from the code, so geocoder wording never leaks into the UI. */
export const canonicalCountryName = (code: string, fallback = ''): string => {
  const normalized = normalizeCountryCode(code);
  if (UK_CONSTITUENT_NAMES[normalized]) return UK_CONSTITUENT_NAMES[normalized];
  if (/^[A-Z]{2}$/.test(normalized)) {
    if (regionNames === undefined) {
      try { regionNames = new Intl.DisplayNames(['en'], { type: 'region' }); } catch { regionNames = null; }
    }
    try {
      const name = regionNames?.of(normalized);
      if (name && name !== normalized) return name;
    } catch { /* unknown region code: fall through */ }
  }
  return fallback || normalized;
};

/** Find the existing record for a country (optionally scoped to `ownerId`), whatever id or spelling it was stored with. */
export const findCountryRecord = <T extends { type?: string; code?: string; name?: string; ownerId?: string }>(
  list: T[] | null | undefined,
  code: string,
  name?: string,
  ownerId?: string,
): T | undefined => {
  const wanted = resolveCountryCode({ code, name });
  if (!wanted) return undefined;
  return (list || []).find(v =>
    v.type === 'country'
    && resolveCountryCode(v) === wanted
    && (!ownerId || !v.ownerId || v.ownerId === ownerId)
  );
};

export type MergedCountry = VisitedItem & {
  /** Ids of the other stored records that were folded into this one. */
  duplicateIds: string[];
};

const STATUS_ORDER: CountryResidenceStatus[] = ['lived_current', 'lived_past', 'visited', 'wishlist', 'layover'];
const VISIT_STATUSES: CountryResidenceStatus[] = ['visited', 'lived_past', 'lived_current'];

export interface MergeOptions {
  /**
   * Which UK nations a stored "Great Britain / United Kingdom" record stands for. Called only for UK parent
   * records. Return an empty array to fall back to England.
   */
  ukConstituentsFor?: (parent: VisitedItem) => string[];
  /** Keep the UK parent as a single country (used by consumers that do their own UK split). Default false. */
  keepUKParent?: boolean;
  /** Keep distinct owner records separate when grouping (`ATL-11`, `AT-17`). Default false for workspace rollup. */
  isolateByOwner?: boolean;
}

const combineUniqueText = (values: Array<string | undefined>): string | undefined => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const trimmed = (v || '').trim();
    if (!trimmed) continue;
    for (const part of trimmed.split(/\n---\n/)) {
      const clean = part.trim();
      const key = clean.toLowerCase();
      if (clean && !seen.has(key)) {
        seen.add(key);
        out.push(clean);
      }
    }
  }
  return out.length > 0 ? out.join('\n---\n') : undefined;
};

const unionStrings = (...lists: Array<string[] | undefined>): string[] | undefined => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const l of lists) {
    for (const v of l || []) {
      const clean = String(v || '').trim();
      if (clean && !seen.has(clean)) { seen.add(clean); out.push(clean); }
    }
  }
  return out.length > 0 ? out : undefined;
};

const unionVisitEvents = (records: VisitedItem[], hadLayover: boolean, hasVisit: boolean, code: string): AtlasVisitEvent[] | undefined => {
  const byId = new Map<string, AtlasVisitEvent>();
  for (const r of records) {
    for (const ev of r.visitEvents || []) {
      if (ev && ev.id && !byId.has(ev.id)) byId.set(ev.id, ev);
    }
    // Preserve prior transit history as an explicit transit event when superseded in primary status (`AT-14`).
    const rHadLayover = r.isTransit === true || getResidenceStatuses(r).includes('layover');
    if (hadLayover && hasVisit && rHadLayover && !(r.visitEvents || []).some(e => e.kind === 'transit')) {
      const tid = `transit_${r.id}`;
      if (!byId.has(tid)) {
        byId.set(tid, {
          id: tid,
          placeKey: `country:${code || normalizeCountryCode(r.code)}`,
          placeKind: 'country',
          kind: 'transit',
          confirmation: 'confirmed',
          precision: r.visitDate && /^\d{4}-\d{2}-\d{2}/.test(r.visitDate) ? 'day' : r.visitDate && /^\d{4}-\d{2}$/.test(r.visitDate) ? 'month' : r.visitDate && /^\d{4}$/.test(r.visitDate) ? 'year' : 'unknown',
          startDate: r.visitDate,
          provenance: 'migrated',
          note: r.notes,
          evidence: [],
        });
      }
    }
  }
  return byId.size > 0 ? Array.from(byId.values()) : undefined;
};

const unionResidences = (records: VisitedItem[]): AtlasResidenceInterval[] | undefined => {
  const byId = new Map<string, AtlasResidenceInterval>();
  for (const r of records) {
    for (const iv of r.residenceIntervals || []) {
      if (iv && iv.id && !byId.has(iv.id)) byId.set(iv.id, iv);
    }
  }
  return byId.size > 0 ? Array.from(byId.values()) : undefined;
};

/**
 * Collapse all stored country records into exactly one record per country (or per (country, owner) when isolated).
 *  - the same country under different ids, names or code spellings becomes one record;
 *  - a UK parent record ("GB") is replaced by the individual nations unless `keepUKParent` is true;
 *  - statuses are unioned lossless-ly; a visit beats layover in display status while preserving transit events (`AT-14`);
 *  - notes, visitEvents, residenceIntervals, tags, aliases, and redirects are merged losslessly (`ATL-09`, `AT-15`).
 * Pure: does not write anything.
 */
export const mergeCountryRecords = (items: VisitedItem[] | null | undefined, options: MergeOptions = {}): MergedCountry[] => {
  const groups = new Map<string, VisitedItem[]>();
  const synthesised = new WeakSet<object>(); // split from a UK parent; never the preferred survivor

  const push = (key: string, item: VisitedItem) => {
    const ownerSuffix = options.isolateByOwner && item.ownerId ? `__${item.ownerId}` : '';
    const k = `${key}${ownerSuffix}`;
    const group = groups.get(k);
    if (group) group.push(item); else groups.set(k, [item]);
  };

  // Records the user explicitly cleared are markers, not countries. A live record for the same code wins.
  const countries = (items || []).filter(i => i && i.type === 'country');
  countries.filter(i => !i.excluded).forEach(item => {
    const code = resolveCountryCode(item);
    if (!code) {
      push(`name:${(item.name || item.id).toLowerCase()}`, item);
      return;
    }
    if (code === 'GB' && !options.keepUKParent) {
      const nations = (options.ukConstituentsFor?.(item) || []).filter(isUKConstituent).map(normalizeCountryCode);
      const targets = nations.length > 0 ? Array.from(new Set(nations)) : ['GB-ENG'];
      // The first nation inherits the parent's id so an edit migrates the stored record; the rest get their own.
      targets.forEach((nation, index) => {
        const copy = { ...item, id: index === 0 ? item.id : countryId(nation, options.isolateByOwner ? item.ownerId : undefined), code: nation, name: canonicalCountryName(nation) };
        synthesised.add(copy);
        push(nation, copy);
      });
      return;
    }
    push(code, item);
  });

  const merged: MergedCountry[] = [];
  groups.forEach((records, key) => {
    const baseKey = options.isolateByOwner && key.includes('__') ? key.slice(0, key.indexOf('__')) : key;
    const isNameOnly = baseKey.startsWith('name:');
    const code = isNameOnly ? '' : baseKey;
    const ownerId = options.isolateByOwner ? records.find(r => r.ownerId)?.ownerId : undefined;
    const canonicalId = code ? countryId(code, ownerId) : '';
    const real = records.filter(r => !synthesised.has(r));
    const pool = real.length > 0 ? real : records;
    const primary =
      pool.find(r => r.id === canonicalId) ||
      pool.find(r => getResidenceStatuses(r).some(st => VISIT_STATUSES.includes(st)) && r.isManual) ||
      pool.find(r => getResidenceStatuses(r).some(st => VISIT_STATUSES.includes(st))) ||
      pool.find(r => r.isManual) ||
      pool[0];

    const allStatuses = new Set<CountryResidenceStatus>();
    records.forEach(r => getResidenceStatuses(r).forEach(s => allStatuses.add(s)));
    const hadLayover = records.some(r => r.isTransit || getResidenceStatuses(r).includes('layover'));
    if (hadLayover) allStatuses.add('layover');
    if (allStatuses.size === 0) allStatuses.add('visited');

    const hasVisit = VISIT_STATUSES.some(s => allStatuses.has(s));
    if (hasVisit) allStatuses.delete('layover');
    const statuses = STATUS_ORDER.filter(s => allStatuses.has(s));
    // A layover that is also a stored visit keeps its transit event in `visitEvents` while primary tone reflects visit.
    const isTransit = !hasVisit && statuses.includes('layover');

    const dates = records.map(r => r.visitDate).filter((d): d is string => !!d).sort();
    const primaryFirstNote = [primary.notes, ...records.filter(r => r !== primary).map(r => r.notes)];
    const notes = combineUniqueText(primaryFirstNote);
    const duplicateIds = records.filter(r => r.id !== primary.id).map(r => r.id);
    const visitEvents = unionVisitEvents(records, hadLayover, hasVisit, code);
    const residenceIntervals = unionResidences(records);
    const tags = unionStrings(...records.map(r => r.tags));
    const aliases = unionStrings(...records.map(r => r.aliases));
    const redirectIds = unionStrings(...records.map(r => r.redirectIds), duplicateIds.length > 0 ? duplicateIds : undefined);
    const ratings = records.map(r => r.rating).filter((n): n is number => typeof n === 'number' && Number.isFinite(n));
    const wishlistMeta = records.find(r => r.wishlistMeta)?.wishlistMeta;

    merged.push({
      ...primary,
      code: code || primary.code,
      name: code ? canonicalCountryName(code, primary.name) : primary.name,
      visitDate: dates.length > 0 ? dates[dates.length - 1] : primary.visitDate,
      ...(notes ? { notes } : {}),
      isManual: records.some(r => r.isManual),
      isTransit,
      residenceStatus: statuses[0],
      residenceStatuses: statuses,
      ...(visitEvents ? { visitEvents } : {}),
      ...(residenceIntervals ? { residenceIntervals } : {}),
      ...(tags ? { tags } : {}),
      ...(aliases ? { aliases } : {}),
      ...(redirectIds ? { redirectIds } : {}),
      ...(ratings.length > 0 ? { rating: Math.max(...ratings) } : {}),
      ...(wishlistMeta ? { wishlistMeta } : {}),
      duplicateIds,
    });
  });

  return merged;
};

/**
 * UK nations evidenced by tracked cities. `refine` maps a city in the UK to a nation code (geocoding's
 * refineUKCountry); it is injected so this module stays free of the geocoding bundle.
 */
export const ukNationsFromCities = (
  items: VisitedItem[] | null | undefined,
  refine: (cityName: string) => string | undefined
): string[] => {
  const nations = new Set<string>();
  (items || []).filter(i => i && i.type === 'city').forEach(city => {
    const code = normalizeCountryCode(city.countryCode);
    if (isUKConstituent(code)) nations.add(code);
    else if (code === 'GB') {
      const nation = normalizeCountryCode(refine(city.name));
      if (isUKConstituent(nation)) nations.add(nation);
    }
  });
  return Array.from(nations);
};

/** Records that must be rewritten or removed so storage matches `mergeCountryRecords`. */
/** Codes the user explicitly cleared (and that no live record contradicts). */
export const excludedCountryCodes = (items: VisitedItem[] | null | undefined): Set<string> => {
  const countries = (items || []).filter(i => i && i.type === 'country');
  const live = new Set(countries.filter(i => !i.excluded).map(resolveCountryCode));
  const out = new Set<string>();
  countries.filter(i => i.excluded).forEach(i => {
    const code = resolveCountryCode(i);
    if (code && !live.has(code)) out.add(code);
  });
  return out;
};

export interface CountryCleanupPlan {
  deleteIds: string[];
  upserts: VisitedItem[];
  /** Number of redundant stored records (for a "N duplicates" label). */
  redundant: number;
  /** Surviving record id -> the stored ids folded into it. */
  folds: Record<string, string[]>;
}

export const planCountryCleanup = (items: VisitedItem[] | null | undefined, options: MergeOptions = {}): CountryCleanupPlan => {
  const stored = (items || []).filter(i => i && i.type === 'country');
  const merged = mergeCountryRecords(stored, options);
  const storedById = new Map(stored.map(s => [s.id, s]));
  const keepIds = new Set(merged.map(m => m.id));
  const upserts: VisitedItem[] = [];
  const folds: Record<string, string[]> = {};

  merged.forEach(m => {
    const { duplicateIds, ...record } = m;
    const original = storedById.get(m.id);
    if (duplicateIds.length > 0) folds[record.id] = duplicateIds;
    const origStatuses = original ? getResidenceStatuses(original).join() : '';
    const changed = !original
      || original.code !== record.code
      || original.name !== record.name
      || duplicateIds.length > 0
      || origStatuses !== (record.residenceStatuses || []).join()
      || !!original.isTransit !== !!record.isTransit;
    if (changed) upserts.push(record);
  });

  // Anything stored that is not the surviving record of its group goes. A UK parent that was split keeps
  // its id on the first nation (see mergeCountryRecords), so it is rewritten rather than deleted.
  // Clear markers are kept unless a live record for the same country supersedes them.
  const liveCodes = new Set(merged.map(m => m.code));
  const deleteIds = stored
    .filter(s => !keepIds.has(s.id) && !(s.excluded && !liveCodes.has(resolveCountryCode(s))))
    .map(s => s.id);
  return { deleteIds, upserts, redundant: deleteIds.length, folds };
};
