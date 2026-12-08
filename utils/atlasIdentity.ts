/**
 * Canonical Place Identity, Finite Coordinate Validation, Alias/Redirect Resolution,
 * and City Disambiguation for Atlas 2.0 (`A20-010`, `ATL-04`, `ATL-05`, `ATL-20`).
 */

import type { VisitedItem } from '../types';
import type { PlaceRecord } from '../services/places';
import { cleanCityName } from '../services/geocoding';
import { cityKey, isUnknownPlaceName } from '../services/cityRegistry';
import { normalizeCountryCode } from '../services/countryRegistry';

const EARTH_RADIUS_KM = 6371;

export const toFiniteCoord = (v: unknown): number | undefined => {
    if (v === '' || v === null || v === undefined) return undefined;
    const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
    return Number.isFinite(n) ? n : undefined;
};

/**
 * Validates finite coordinates without treating equator/prime-meridian `0` as missing (`ATL-20`, `AT-10`).
 */
export const isValidCoords = (lat: unknown, lng: unknown): boolean => {
    const la = toFiniteCoord(lat);
    const ln = toFiniteCoord(lng);
    return la !== undefined && ln !== undefined && la >= -90 && la <= 90 && ln >= -180 && ln <= 180;
};

export const normalizeCoords = (lat: unknown, lng: unknown): { lat: number; lng: number } | undefined => {
    if (!isValidCoords(lat, lng)) return undefined;
    return { lat: toFiniteCoord(lat)!, lng: toFiniteCoord(lng)! };
};

export const haversineKm = (a: { lat: number; lng: number }, b: { lat: number; lng: number }): number => {
    const rad = (d: number) => (d * Math.PI) / 180;
    const dLat = rad(b.lat - a.lat);
    const dLng = rad(b.lng - a.lng);
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
    return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(Math.min(1, s)));
};

/**
 * Resolves `PlaceRecord.mergedInto` chains safely (guarding against cycles) using the existing Places Library.
 */
export const followPlaceRedirects = (placeId: string, byId: Map<string, PlaceRecord>): PlaceRecord | undefined => {
    const seen = new Set<string>();
    let cur = byId.get(placeId);
    while (cur?.mergedInto && !seen.has(cur.id)) {
        seen.add(cur.id);
        cur = byId.get(cur.mergedInto);
    }
    return cur;
};

export const resolveCanonicalPlaceKey = (
    item: Pick<VisitedItem, 'id' | 'canonicalPlaceId' | 'type' | 'code' | 'name' | 'countryCode' | 'regionCode' | 'lat' | 'lng'>,
    placesById?: Map<string, PlaceRecord>,
): string => {
    if (item.canonicalPlaceId) {
        const resolved = placesById ? followPlaceRedirects(item.canonicalPlaceId, placesById) : undefined;
        return `place:${resolved?.id || item.canonicalPlaceId}`;
    }
    if (item.type === 'country') {
        const code = normalizeCountryCode(item.code || '');
        return `country:${code && code !== 'XX' ? code : (item.name || item.id).trim().toLowerCase()}`;
    }
    const nameKey = isUnknownPlaceName(item.name) ? `unknown#${item.id}` : cityKey(item.name);
    const cCode = normalizeCountryCode(item.countryCode || '');
    const rCode = (item.regionCode || '').trim().toUpperCase();
    const cPart = cCode && cCode !== 'XX' ? cCode : 'XX';
    return rCode ? `city:${nameKey}|${cPart}|${rCode}` : `city:${nameKey}|${cPart}`;
};

export interface ParsedPlaceFragment {
    raw: string;
    city: string;
    countryHint?: string;
}

const KNOWN_COUNTRY_HINTS: Record<string, string> = {
    japan: 'JP', 'south korea': 'KR', korea: 'KR', france: 'FR', italy: 'IT', spain: 'ES',
    portugal: 'PT', germany: 'DE', 'united kingdom': 'GB', uk: 'GB', 'united states': 'US', usa: 'US',
    canada: 'CA', mexico: 'MX', brazil: 'BR', argentina: 'AR', peru: 'PE', chile: 'CL',
    australia: 'AU', 'new zealand': 'NZ', thailand: 'TH', vietnam: 'VN', indonesia: 'ID',
    netherlands: 'NL', belgium: 'BE', switzerland: 'CH', austria: 'AT', greece: 'GR', turkey: 'TR',
    india: 'IN', china: 'CN', taiwan: 'TW', singapore: 'SG', morocco: 'MA', egypt: 'EG',
    lebanon: 'LB', norway: 'NO', sweden: 'SE', denmark: 'DK', finland: 'FI', iceland: 'IS',
};

/**
 * Splits multi-place itinerary headers (e.g. "Tokyo, Japan & Seoul, South Korea" or "Tokyo & Seoul")
 * without leaking the primary trip's countryCode into other places (`ATL-04`, `AT-08`).
 */
export const splitIndependentPlaces = (raw: string): ParsedPlaceFragment[] => {
    const text = (raw || '').trim();
    if (!text) return [];
    // Multi-segment separators: `&`, ` and `, `;`, ` / `
    const parts = text.split(/\s+(?:and|&)\s+|\s*;\s*|\s+\/\s+|\s*->\s*|\s*→\s*/i)
        .map(p => p.trim())
        .filter(p => p.length >= 2);
    const segments = parts.length > 1 ? parts : [text];
    return segments.map(seg => {
        const commaIdx = seg.indexOf(',');
        if (commaIdx === -1) return { raw: seg, city: cleanCityName(seg) };
        const left = seg.slice(0, commaIdx).trim();
        const right = seg.slice(commaIdx + 1).trim();
        const hintKey = right.toLowerCase();
        const countryHint = KNOWN_COUNTRY_HINTS[hintKey] || (/^[A-Za-z]{2}$/.test(right) ? normalizeCountryCode(right) : undefined);
        return { raw: seg, city: cleanCityName(left, countryHint), countryHint };
    });
};

export interface CityIdentityLike {
    id?: string;
    name: string;
    countryCode?: string;
    regionCode?: string;
    canonicalPlaceId?: string;
    lat?: number;
    lng?: number;
}

export interface IdentityComparison {
    decision: 'same' | 'different' | 'ambiguous';
    reason: string;
}

/**
 * Strict identity comparison preventing name-only collapsing across distinct countries, states/provinces,
 * canonical Places IDs, or distant coordinates (`ATL-05`, `AT-09`).
 */
export const compareCityIdentity = (
    a: CityIdentityLike,
    b: CityIdentityLike,
    radiusKm = 50,
): IdentityComparison => {
    if (a.canonicalPlaceId && b.canonicalPlaceId) {
        return a.canonicalPlaceId === b.canonicalPlaceId
            ? { decision: 'same', reason: 'Matching canonical place ID' }
            : { decision: 'different', reason: 'Distinct canonical place IDs' };
    }

    const nameA = isUnknownPlaceName(a.name) ? '' : cityKey(cleanCityName(a.name, a.countryCode));
    const nameB = isUnknownPlaceName(b.name) ? '' : cityKey(cleanCityName(b.name, b.countryCode));

    const ca = normalizeCoords(a.lat, a.lng);
    const cb = normalizeCoords(b.lat, b.lng);

    if (!nameA || !nameB) {
        if (ca && cb && haversineKm(ca, cb) <= 2) return { decision: 'same', reason: 'Unnamed places at same coordinates' };
        return { decision: 'different', reason: 'Unnamed place without matching spot' };
    }

    if (nameA !== nameB) return { decision: 'different', reason: 'Different city names' };

    const codeA = normalizeCountryCode(a.countryCode || '');
    const codeB = normalizeCountryCode(b.countryCode || '');
    const hasCountryA = Boolean(codeA && codeA !== 'XX');
    const hasCountryB = Boolean(codeB && codeB !== 'XX');

    if (hasCountryA && hasCountryB && codeA !== codeB) {
        return { decision: 'different', reason: `Distinct countries (${codeA} vs ${codeB})` };
    }

    const regA = (a.regionCode || '').trim().toUpperCase();
    const regB = (b.regionCode || '').trim().toUpperCase();
    if (regA && regB && regA !== regB) {
        return { decision: 'different', reason: `Distinct regions (${regA} vs ${regB})` };
    }

    if (ca && cb) {
        const dist = haversineKm(ca, cb);
        if (dist > radiusKm) return { decision: 'different', reason: `Coordinates ${Math.round(dist)}km apart` };
        return { decision: 'same', reason: `Same name within ${Math.round(dist)}km` };
    }

    if (hasCountryA && hasCountryB && codeA === codeB) {
        if ((regA && !regB) || (!regA && regB)) {
            return { decision: 'ambiguous', reason: 'Only one record specifies administrative region' };
        }
        return { decision: 'same', reason: `Same name and country (${codeA})` };
    }

    return { decision: 'ambiguous', reason: 'One or both records lack country or coordinates' };
};
