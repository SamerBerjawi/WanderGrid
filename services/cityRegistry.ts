import { VisitedItem, AtlasVisitEvent } from '../types';
import { normalizeCountryCode, canonicalCountryName } from './countryRegistry';
import { compareCityIdentity, isValidCoords, toFiniteCoord } from '../utils/atlasIdentity';

/**
 * One city, one record. Cities reach the Travel Atlas from several sources (manual entries, scans of flights,
 * trips and road trips, pit stops) and each describes the same place differently: "Aarhus" with country DK
 * and "Aarhus" with an unknown country, "AMS" instead of Amsterdam, "ABU Dhabi" vs "Abu Dhabi". This module
 * folds those into a single record. Pure; nothing here writes.
 */

/** Country labels that mean "we don't know" rather than a real country name. */
const PLACEHOLDER_COUNTRIES = new Set([
  '', 'xx', 'unknown', 'imported', 'trip stop', 'road trip pit stop', 'road trip origin', 'flight arrival', 'visited country',
]);

export interface AirportInfo {
  city?: string;
  countryCode?: string;
  lat?: number;
  lng?: number;
}

export interface CityMergeOptions {
  /** Resolve a 3-letter airport code to its city; injected so this module stays free of the geocoding bundle. */
  resolveAirport?: (code: string) => AirportInfo | undefined;
  /** Same-named records with unknown country join a known one within this distance (km). */
  matchRadiusKm?: number;
}

export type MergedCity = VisitedItem & { duplicateIds: string[] };

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? parseFloat(v) : (v as number);
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};

const distanceKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
};

/** Comparison key: case, accents, punctuation and ", Country" suffixes do not make a different city. */
export const cityKey = (name: string): string =>
  (name || '')
    .split(',')[0]
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** "Akron AND Washington" is two places. Single names, and anything with a comma (a "City, Country"), are left alone. */
export const splitCombinedPlaces = (raw: string): string[] => {
  const text = (raw || '').trim();
  if (!text) return [];
  if (text.includes(',')) return [text];
  const parts = text.split(/\s+(?:and|&)\s+|\s*;\s*|\s+\/\s+/i).map(p => p.trim()).filter(p => p.length >= 2);
  return parts.length > 1 ? parts : [text];
};

const COORDINATE_NAME = /^[-+]?\d{1,3}(?:\.\d+)?\s*[°]?\s*[,;\s]\s*[-+]?\d{1,3}(?:\.\d+)?\s*[°]?$/;
const PLACEHOLDER_NAME = /^(?:(?:unknown|unnamed|untitled|no name|dropped pin|pinned (?:location|place)|custom (?:location|place)|waypoint)\b|n\/a$|\?+$|(?:stop|location|place)\s*#?\d+$)/i;

/**
 * A name that says nothing about where the place is: empty, "Unknown", "Unnamed stop", "Dropped pin", "Stop 3", or just
 * coordinates ("41.15, -8.61", or the "41.15" left once a comma-separated pair is cut at the comma). Such a record is
 * one place only together with its coordinates, so the merge never folds two of them together by name.
 */
export const isUnknownPlaceName = (name: string | undefined | null): boolean => {
  const text = (name || '').trim();
  if (!text) return true;
  if (/^[-+]?\d+(?:\.\d+)?$/.test(text)) return true;
  return COORDINATE_NAME.test(text) || PLACEHOLDER_NAME.test(text);
};

const looksLikeAirportCode = (name: string) => /^[A-Z]{3}$/.test((name || '').trim());

/** "ABU Dhabi" -> "Abu Dhabi": an all-caps word inside an otherwise mixed-case name is a casing slip, not an acronym. */
export const tidyCityName = (name: string): string => {
  const trimmed = (name || '').trim().replace(/\s+/g, ' ');
  if (!/[a-z]/.test(trimmed)) return trimmed;
  return trimmed
    .split(' ')
    .map(word => (word.length >= 3 && /^[A-Z]+$/.test(word) ? word.charAt(0) + word.slice(1).toLowerCase() : word))
    .join(' ');
};

const isUnknownCountry = (item: VisitedItem): boolean => {
  const code = normalizeCountryCode(item.countryCode);
  if (code && code !== 'XX') return false;
  return true;
};

interface Prepared {
  item: VisitedItem;
  key: string;
  country: string; // normalized code, '' when unknown
  lat?: number;
  lng?: number;
  name: string;
}

const prepare = (item: VisitedItem, opts: CityMergeOptions): Prepared => {
  let name = (item.name || '').trim();
  let country = isUnknownCountry(item) ? '' : normalizeCountryCode(item.countryCode);
  let lat = isValidCoords(item.lat, item.lng) ? toFiniteCoord(item.lat) : undefined;
  let lng = isValidCoords(item.lat, item.lng) ? toFiniteCoord(item.lng) : undefined;

  // Airport codes stored as cities ("AMS", "Flight to AGP") become the city they serve.
  if (looksLikeAirportCode(name) && opts.resolveAirport) {
    const info = opts.resolveAirport(name.toUpperCase());
    if (info?.city) {
      name = info.city;
      if (!country && info.countryCode) country = normalizeCountryCode(info.countryCode);
      if (lat === undefined && isValidCoords(info.lat, info.lng)) lat = info.lat;
      if (lng === undefined && isValidCoords(info.lat, info.lng)) lng = info.lng;
    }
  }
  // An unknown name is not an identity: such records stay apart unless they sit on the same spot (about 1 km).
  const key = isUnknownPlaceName(name)
    ? (lat !== undefined && lng !== undefined ? `unknown@${lat.toFixed(2)},${lng.toFixed(2)}` : `unknown#${item.id}`)
    : cityKey(name);
  return { item, key, country, lat, lng, name };
};

const hasCoords = (p: Prepared): p is Prepared & { lat: number; lng: number } => p.lat !== undefined && p.lng !== undefined;

const combineCityNotes = (values: Array<string | undefined>): string | undefined => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const v of values) {
    const t = (v || '').trim();
    if (!t) continue;
    for (const part of t.split(/\n---\n/)) {
      const clean = part.trim();
      const k = clean.toLowerCase();
      if (clean && !seen.has(k)) { seen.add(k); out.push(clean); }
    }
  }
  return out.length > 0 ? out.join('\n---\n') : undefined;
};

export const mergeCityRecords = (items: VisitedItem[] | null | undefined, options: CityMergeOptions = {}): MergedCity[] => {
  const radius = options.matchRadiusKm ?? 60;
  const prepared = (items || []).filter(i => i && i.type === 'city').map(i => prepare(i, options));

  // Anything still an unresolved airport code joins a named city nearby, if there is one.
  const named = prepared.filter(p => !looksLikeAirportCode(p.name) && p.key);

  const groups = new Map<string, Prepared[]>();
  const baseGroups = new Map<string, string[]>();
  const assigned = new Map<Prepared, string>();
  const push = (k: string, p: Prepared) => {
    const g = groups.get(k);
    if (g) g.push(p);
    else {
      groups.set(k, [p]);
      if (p.key && p.country) {
        const bKey = `${p.key}|${p.country}`;
        const list = baseGroups.get(bKey);
        if (list) list.push(k); else baseGroups.set(bKey, [k]);
      }
    }
    assigned.set(p, k);
  };

  // Pass 1: records with a known country group by (name, country, optional regionCode) (`ATL-05`, `AT-09`).
  const unknownCountry: Prepared[] = [];
  const airportCodes: Prepared[] = [];
  prepared.forEach(p => {
    if (!p.key) { push(`raw:${p.item.id}`, p); return; }
    if (looksLikeAirportCode(p.name)) { airportCodes.push(p); return; }
    if (p.country) {
      const reg = (p.item.regionCode || '').trim().toUpperCase();
      const base = `${p.key}|${p.country}`;
      const existingKeys = baseGroups.get(base);
      const conflictingKey = existingKeys?.find(existing => {
        const rep = groups.get(existing)?.[0];
        return rep ? compareCityIdentity({ ...rep.item, lat: rep.lat, lng: rep.lng }, { ...p.item, lat: p.lat, lng: p.lng }, radius).decision === 'different' : false;
      });
      if (conflictingKey) {
        push(reg ? `${base}|${reg}` : `${base}#${p.item.id}`, p);
      } else {
        push(reg ? `${base}|${reg}` : base, p);
      }
    } else unknownCountry.push(p);
  });

  // Pass 2: unknown-country records join a same-named known city ONLY when unambiguous (unique candidate or within radius).
  const keyPrefixIndex = new Map<string, string[]>();
  for (const k of groups.keys()) {
    const bar = k.indexOf('|');
    if (bar > 0 && bar < k.length - 1) {
      const pk = k.slice(0, bar);
      const list = keyPrefixIndex.get(pk);
      if (list) list.push(k); else keyPrefixIndex.set(pk, [k]);
    }
  }
  unknownCountry.forEach(p => {
    const candidates = keyPrefixIndex.get(p.key) || [];
    let target: string | undefined;
    if (candidates.length === 1) {
      const rep = groups.get(candidates[0])![0];
      const cmp = compareCityIdentity(
        { ...rep.item, lat: rep.lat, lng: rep.lng, countryCode: rep.country },
        { ...p.item, lat: p.lat, lng: p.lng },
        radius,
      );
      if (cmp.decision !== 'different') target = candidates[0];
    } else if (candidates.length > 1 && hasCoords(p)) {
      let best = Infinity;
      candidates.forEach(k => {
        groups.get(k)!.filter(hasCoords).forEach(c => {
          const d = distanceKm(p as any, c as any);
          if (d < best && d <= radius) { best = d; target = k; }
        });
      });
    }
    // Ambiguous matches without coordinates when >1 known city share the name remain separate (`ATL-05`).
    push(target || `${p.key}|`, p);
  });

  // Pass 3: airport codes that could not be resolved by name join the nearest named city, if there is one.
  airportCodes.forEach(p => {
    const near = hasCoords(p)
      ? named.filter(hasCoords).filter(n => assigned.has(n))
          .map(n => ({ n, d: distanceKm(p as any, n as any) }))
          .filter(x => x.d <= radius)
          .sort((a, b) => a.d - b.d)[0]?.n
      : undefined;
    push(near ? assigned.get(near)! : `${p.key}|`, p);
  });

  const merged: MergedCity[] = [];
  groups.forEach(records => {
    const rank = (r: Prepared) =>
      (r.item.isManual ? 4 : 0) + (r.country ? 2 : 0) + (hasCoords(r) ? 1 : 0)
      // A record that was only an airport code carries the airport's coordinates, not the city's.
      - (r.name !== (r.item.name || '').trim() ? 3 : 0);
    const sorted = [...records].sort((a, b) => rank(b) - rank(a) || String(a.item.id).localeCompare(String(b.item.id)));
    const primary = sorted[0];

    const country = sorted.find(r => r.country)?.country || '';
    const withCoords = sorted.find(hasCoords);
    const dates = sorted.map(r => r.item.visitDate).filter((d): d is string => !!d).sort();
    // Prefer a spelling that is not shouted: "Abu Dhabi" over "ABU Dhabi" when both exist.
    const display = tidyCityName(
      [...sorted].sort((a, b) => Number(/[a-z]/.test(b.name)) - Number(/[a-z]/.test(a.name)))[0].name
    );

    const knownCountryName = country ? canonicalCountryName(country) : '';
    const fallbackCountryName = sorted
      .map(r => (r.item.countryName || '').trim())
      .find(n => n && !PLACEHOLDER_COUNTRIES.has(n.toLowerCase()));

    const notes = combineCityNotes([primary.item.notes, ...sorted.filter(s => s !== primary).map(s => s.item.notes)]);
    const duplicateIds = sorted.filter(r => r.item.id !== primary.item.id).map(r => r.item.id);
    const evMap = new Map<string, AtlasVisitEvent>();
    for (const r of sorted) {
      for (const ev of r.item.visitEvents || []) if (ev && ev.id && !evMap.has(ev.id)) evMap.set(ev.id, ev);
    }
    const regionCode = sorted.map(r => r.item.regionCode).find(Boolean);
    const canonicalPlaceId = sorted.map(r => r.item.canonicalPlaceId).find(Boolean);

    merged.push({
      ...primary.item,
      name: display,
      code: display,
      countryCode: country || undefined,
      countryName: knownCountryName || fallbackCountryName || undefined,
      ...(regionCode ? { regionCode } : {}),
      ...(canonicalPlaceId ? { canonicalPlaceId } : {}),
      lat: withCoords?.lat,
      lng: withCoords?.lng,
      visitDate: dates.length > 0 ? dates[dates.length - 1] : primary.item.visitDate,
      ...(notes ? { notes } : {}),
      ...(evMap.size > 0 ? { visitEvents: Array.from(evMap.values()) } : {}),
      isManual: sorted.some(r => r.item.isManual),
      duplicateIds,
    });
  });

  return merged;
};

export interface CityCleanupPlan {
  deleteIds: string[];
  upserts: VisitedItem[];
  /** Surviving record id -> the stored ids folded into it (only for records that are rewritten). */
  folds: Record<string, string[]>;
}

/** Stored city records to rewrite or remove so storage matches `mergeCityRecords`. */
export const planCityCleanup = (items: VisitedItem[] | null | undefined, options: CityMergeOptions = {}): CityCleanupPlan => {
  const stored = (items || []).filter(i => i && i.type === 'city');
  const storedById = new Map(stored.map(s => [s.id, s]));
  const merged = mergeCityRecords(stored, options);
  const keep = new Set(merged.map(m => m.id));
  const upserts: VisitedItem[] = [];
  const folds: Record<string, string[]> = {};

  merged.forEach(m => {
    const { duplicateIds, ...record } = m;
    const original = storedById.get(m.id);
    // Only rewrite when duplicates were folded in; cosmetic differences alone are not worth a write.
    if (original && duplicateIds.length > 0) { upserts.push(record); folds[record.id] = duplicateIds; }
  });

  return { deleteIds: stored.filter(s => !keep.has(s.id)).map(s => s.id), upserts, folds };
};
