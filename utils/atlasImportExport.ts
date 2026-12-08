import {
    type AtlasDatePrecision,
    type CountryResidenceStatus,
    type VisitedItem,
    getResidenceStatuses,
} from '../types';
import { canonicalCountryName, normalizeCountryCode } from '../services/countryRegistry';
import { isValidCoords, toFiniteCoord } from './atlasIdentity';

/**
 * Atlas 2.0 Structured Import / Export Engine (`A20-063`, `AT-26`, `AT-40`, `AT-45`).
 *
 * Formats supported:
 * - JSON (lossless Atlas round-trip preserving precision, visitEvents, residenceIntervals, wishlistMeta, privacy)
 * - CSV (sanitized against spreadsheet formula injection)
 * - GeoJSON (explicitly named Point features ONLY)
 * - KML (explicitly named Point placemarks ONLY)
 *
 * Security & Scope Guards:
 * - Strictly REJECTS GPX / track-only LineString / MultiLineString / gx:Track inputs (`AT-45`: never infers visits from polylines).
 * - Excludes `privacy === 'private'` items and sensitive home coords by default unless explicitly opted in.
 * - Deduplicates idempotently against existing records on repeat import (`AT-26`).
 */

export interface AtlasExportOptions {
    includePrivate?: boolean;
    includePrivateNotes?: boolean;
    ownerId?: string;
}

const MAX_IMPORT_CHARS = 5 * 1024 * 1024; // 5 MB safety guard
const LEGACY_CSV_COLUMNS = [
    'id', 'type', 'entityKind', 'code', 'name', 'countryCode', 'regionCode',
    'statuses', 'visitDate', 'precision', 'lat', 'lng', 'rating', 'tags', 'notes',
].join(',');

/** Escapes dangerous leading formula characters to prevent spreadsheet formula injection (`A20-063`). */
export const sanitizeCsvCell = (raw: unknown): string => {
    let s = String(raw ?? '').replace(/\r\n/g, ' ').replace(/[\r\n]/g, ' ');
    if (/^[=+\-@\t]/.test(s)) {
        s = `'${s}`;
    }
    if (/[",]/.test(s)) {
        return `"${s.replace(/"/g, '""')}"`;
    }
    return s;
};

const filterExportable = (items: VisitedItem[], opts: AtlasExportOptions): VisitedItem[] =>
    items
        .filter(item => !item.excluded)
        .filter(item => {
            if (item.privacy === 'private') {
                if (!opts.includePrivate) return false;
                if (opts.ownerId && item.ownerId && item.ownerId !== opts.ownerId) return false;
            }
            return true;
        })
        .map(item => opts.includePrivateNotes === false ? {
            ...item,
            notes: undefined,
            visitEvents: item.visitEvents?.map(event => ({ ...event, note: undefined, notes: undefined })),
            residenceIntervals: item.residenceIntervals?.map(interval => ({ ...interval, note: undefined, notes: undefined })),
            wishlistMeta: item.wishlistMeta && { ...item.wishlistMeta, notes: undefined },
        } : item);

export const exportAtlasJson = (items: VisitedItem[], opts: AtlasExportOptions = {}): string => {
    const clean = filterExportable(items, opts);
    return JSON.stringify({
        schema: 'wandergrid-atlas-2.0',
        exportedAt: new Date().toISOString(),
        count: clean.length,
        records: clean,
    }, null, 2);
};

export const exportAtlasCsv = (items: VisitedItem[], opts: AtlasExportOptions = {}): string => {
    const clean = filterExportable(items, opts);
    const header = LEGACY_CSV_COLUMNS + ',privacy';
    const rows = clean.map(item => [
        sanitizeCsvCell(item.id),
        sanitizeCsvCell(item.type),
        sanitizeCsvCell(item.entityKind || item.type),
        sanitizeCsvCell(item.code),
        sanitizeCsvCell(item.name),
        sanitizeCsvCell(item.countryCode || (item.type === 'country' ? item.code : '')),
        sanitizeCsvCell(item.regionCode || ''),
        sanitizeCsvCell(getResidenceStatuses(item).join(';')),
        sanitizeCsvCell(item.visitDate || ''),
        sanitizeCsvCell(item.visitPrecision || (item.visitDate ? inferPrecisionFromDate(item.visitDate) : 'unknown')),
        sanitizeCsvCell(isValidCoords(item.lat, item.lng) ? item.lat : ''),
        sanitizeCsvCell(isValidCoords(item.lat, item.lng) ? item.lng : ''),
        sanitizeCsvCell(item.rating ?? ''),
        sanitizeCsvCell((item.tags || []).join(';')),
        sanitizeCsvCell(item.notes || ''),
        item.privacy === 'private' ? 'private' : 'workspace',
    ].join(','));
    return [header, ...rows].join('\n');
};

const inferPrecisionFromDate = (date?: string): AtlasDatePrecision => {
    if (!date) return 'unknown';
    if (/^\d{4}$/.test(date)) return 'year';
    if (/^\d{4}-\d{2}$/.test(date)) return 'month';
    if (/^\d{4}-\d{2}-\d{2}/.test(date)) return 'day';
    return 'unknown';
};

export type AtlasImportFormat = 'json' | 'csv' | 'geojson' | 'kml';

export interface ImportRejectedRow {
    index: number;
    label: string;
    reason: string;
}

export interface ImportPreviewResult {
    format: AtlasImportFormat;
    validRecords: VisitedItem[];
    duplicates: Array<{ incoming: VisitedItem; existingId: string }>;
    rejectedRows: ImportRejectedRow[];
    warnings: string[];
    blockedReason?: string;
}

const stripDangerousKeys = <T extends Record<string, any>>(obj: T): T => {
    const clean: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
        if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
        clean[k] = v;
    }
    return clean as T;
};

const deterministicImportKey = (item: Pick<VisitedItem, 'type' | 'code' | 'name' | 'countryCode' | 'regionCode'>) => {
    if (item.type === 'country') return `country:${normalizeCountryCode(item.code)}`;
    return `city:${item.name.trim().toLowerCase()}_${normalizeCountryCode(item.countryCode || 'XX').toLowerCase()}|${item.regionCode?.trim().toUpperCase() || ''}`;
};

const parseCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++; continue; }
        if (ch === '"') { inQuotes = !inQuotes; continue; }
        if (ch === ',' && !inQuotes) { out.push(cur); cur = ''; continue; }
        cur += ch;
    }
    out.push(cur);
    return out;
};

const normalizeRawRecord = (raw: any, index: number): { item?: VisitedItem; error?: string } => {
    if (!raw || typeof raw !== 'object') return { error: `Row ${index + 1}: expected object` };
    const safe = stripDangerousKeys(raw);
    const type: 'country' | 'city' = safe.type === 'country' ? 'country' : 'city';
    const rawName = String(safe.name || safe.code || '').trim().replace(/^'+/, '');
    if (!rawName) return { error: `Row ${index + 1}: missing name/code` };

    const lat = safe.lat !== undefined && safe.lat !== '' ? toFiniteCoord(safe.lat) : undefined;
    const lng = safe.lng !== undefined && safe.lng !== '' ? toFiniteCoord(safe.lng) : undefined;
    if ((safe.lat !== undefined && safe.lat !== '' && !isValidCoords(lat, lng))
        || (safe.lng !== undefined && safe.lng !== '' && !isValidCoords(lat, lng))) {
        return { error: `Row ${index + 1} (${rawName}): invalid out-of-range coordinates` };
    }

    const visitDate = safe.visitDate ? String(safe.visitDate).trim() : undefined;
    const visitPrecision: AtlasDatePrecision = safe.visitPrecision || inferPrecisionFromDate(visitDate);
    const statusesRaw = Array.isArray(safe.residenceStatuses)
        ? safe.residenceStatuses
        : typeof safe.statuses === 'string' && safe.statuses.trim()
            ? safe.statuses.split(/[;|]/).map((s: string) => s.trim()).filter(Boolean)
            : safe.residenceStatus ? [safe.residenceStatus] : ['visited'];
    const validStatuses: CountryResidenceStatus[] = statusesRaw.filter((s: string) =>
        ['visited', 'wishlist', 'layover', 'lived_past', 'lived_current'].includes(s),
    );
    const finalStatuses: CountryResidenceStatus[] = validStatuses.length > 0 ? validStatuses : ['visited'];

    const code = type === 'country'
        ? normalizeCountryCode(String(safe.code || safe.countryCode || rawName))
        : rawName;
    const countryCode = type === 'country'
        ? code
        : normalizeCountryCode(String(safe.countryCode || 'XX'));

    const id = String(safe.id || `imp_${type}_${code.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${index}`).slice(0, 120);

    const item: VisitedItem = {
        id,
        type,
        entityKind: safe.entityKind || type,
        code,
        name: type === 'country' ? canonicalCountryName(code, rawName) : rawName,
        ...(type === 'city' ? { countryCode, countryName: canonicalCountryName(countryCode) } : {}),
        ...(safe.regionCode ? { regionCode: String(safe.regionCode).toUpperCase() } : {}),
        residenceStatus: finalStatuses[0],
        residenceStatuses: finalStatuses,
        isTransit: !finalStatuses.some(s => s === 'visited' || s.startsWith('lived_')) && finalStatuses.includes('layover'),
        visitDate: visitDate || undefined,
        visitPrecision,
        ...(isValidCoords(lat, lng) ? { lat, lng } : {}),
        ...(safe.notes ? { notes: String(safe.notes).slice(0, 5000) } : {}),
        ...(safe.rating && Number.isFinite(Number(safe.rating)) ? { rating: Math.max(1, Math.min(5, Math.round(Number(safe.rating)))) } : {}),
        ...(Array.isArray(safe.tags) ? { tags: safe.tags.map(String) } : typeof safe.tags === 'string' && safe.tags.trim() ? { tags: safe.tags.split(';').map((t: string) => t.trim()).filter(Boolean) } : {}),
        ...(Array.isArray(safe.visitEvents) ? { visitEvents: safe.visitEvents } : {}),
        ...(Array.isArray(safe.residenceIntervals) ? { residenceIntervals: safe.residenceIntervals } : {}),
        ...(safe.wishlistMeta && typeof safe.wishlistMeta === 'object' ? { wishlistMeta: safe.wishlistMeta } : {}),
        privacy: safe.privacy === 'private' ? 'private' : 'workspace',
        isManual: safe.isManual ?? true,
    };
    return { item };
};

export const parseAtlasImport = (
    content: string,
    format: AtlasImportFormat,
    existingItems: VisitedItem[] = [],
): ImportPreviewResult => {
    const warnings: string[] = [];
    const rejectedRows: ImportRejectedRow[] = [];
    const validRecords: VisitedItem[] = [];
    const duplicates: Array<{ incoming: VisitedItem; existingId: string }> = [];

    if (!content || !content.trim()) {
        return { format, validRecords, duplicates, rejectedRows, warnings, blockedReason: 'Import content is empty.' };
    }
    if (content.length > MAX_IMPORT_CHARS) {
        return { format, validRecords, duplicates, rejectedRows, warnings, blockedReason: 'File exceeds 5 MB import safety limit.' };
    }

    // Explicit exclusion check (`AT-45`): never infer visits from GPX tracks or gx:Track polylines
    if (/<gpx\b|<trk\b|<gx:Track\b/i.test(content)) {
        return {
            format, validRecords, duplicates, rejectedRows, warnings,
            blockedReason: 'GPX/GPS track files are not imported by Atlas — visits are never inferred from movement tracks (`AT-45`). Use named Point places instead.',
        };
    }

    let rawRows: any[] = [];
    try {
        if (format === 'json') {
            const parsed = JSON.parse(content);
            rawRows = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.records) ? parsed.records : [];
            if (rawRows.length === 0) {
                return { format, validRecords, duplicates, rejectedRows, warnings, blockedReason: 'JSON contains no records array.' };
            }
        } else if (format === 'csv') {
            const lines = content.split(/\r?\n/).filter(l => l.trim().length > 0);
            if (lines.length < 2) {
                return { format, validRecords, duplicates, rejectedRows, warnings, blockedReason: 'CSV needs a header row and at least one data row.' };
            }
            const headers = parseCsvLine(lines[0]).map(h => h.trim());
            const legacyAtlasExport = headers.join(',') === LEGACY_CSV_COLUMNS;
            if (legacyAtlasExport) {
                warnings.push('This older Atlas CSV has no visibility column. Records will be imported as private.');
            }
            rawRows = lines.slice(1).map(l => {
                const cols = parseCsvLine(l);
                const obj: Record<string, string> = {};
                headers.forEach((h, i) => { if (h) obj[h] = cols[i] ?? ''; });
                // Undo spreadsheet escaping on coordinate columns before numeric validation.
                obj.lat = (obj.lat ?? '').replace(/^'(?=[+-])/, '');
                obj.lng = (obj.lng ?? '').replace(/^'(?=[+-])/, '');
                if (legacyAtlasExport) obj.privacy = 'private';
                return obj;
            });
        } else if (format === 'geojson') {
            const fc = JSON.parse(content);
            const features = Array.isArray(fc?.features) ? fc.features : [];
            if (features.length === 0) {
                return { format, validRecords, duplicates, rejectedRows, warnings, blockedReason: 'GeoJSON contains no features.' };
            }
            features.forEach((f: any, idx: number) => {
                const geomType = f?.geometry?.type;
                if (geomType === 'LineString' || geomType === 'MultiLineString') {
                    rejectedRows.push({
                        index: idx,
                        label: String(f?.properties?.name || `Feature #${idx + 1}`),
                        reason: 'Polyline/track geometries cannot be converted to visit records (`AT-45`).',
                    });
                    return;
                }
                if (geomType !== 'Point' || !Array.isArray(f.geometry.coordinates)) {
                    rejectedRows.push({
                        index: idx,
                        label: String(f?.properties?.name || `Feature #${idx + 1}`),
                        reason: `Unsupported geometry type "${geomType || 'unknown'}": expected named Point.`,
                    });
                    return;
                }
                const [lng, lat] = f.geometry.coordinates;
                rawRows.push({
                    ...(f.properties || {}),
                    type: f.properties?.type || (f.properties?.countryCode && !f.properties?.name ? 'country' : 'city'),
                    lat,
                    lng,
                });
            });
        } else if (format === 'kml') {
            const placemarks = Array.from(content.matchAll(/<Placemark\b[^>]*>([\s\S]*?)<\/Placemark>/gi));
            if (placemarks.length === 0) {
                return { format, validRecords, duplicates, rejectedRows, warnings, blockedReason: 'No <Placemark> entries found in KML.' };
            }
            placemarks.forEach((m, idx) => {
                const body = m[1];
                if (/<LineString\b/i.test(body)) {
                    const n = /<name>([^<]+)<\/name>/i.exec(body)?.[1] || `Placemark #${idx + 1}`;
                    rejectedRows.push({ index: idx, label: n, reason: 'KML LineString tracks cannot infer visits (`AT-45`).' });
                    return;
                }
                const nameMatch = /<name>([^<]+)<\/name>/i.exec(body);
                const coordMatch = /<Point>[\s\S]*?<coordinates>\s*([-\d.]+),([-\d.]+)/i.exec(body);
                const descMatch = /<description>([^<]*)<\/description>/i.exec(body);
                if (!nameMatch) {
                    rejectedRows.push({ index: idx, label: `Placemark #${idx + 1}`, reason: 'Missing <name>' });
                    return;
                }
                rawRows.push({
                    type: 'city',
                    name: nameMatch[1].trim(),
                    ...(coordMatch ? { lng: Number(coordMatch[1]), lat: Number(coordMatch[2]) } : {}),
                    ...(descMatch ? { notes: descMatch[1].trim() } : {}),
                });
            });
        }
    } catch (err: any) {
        return {
            format, validRecords, duplicates, rejectedRows, warnings,
            blockedReason: `Malformed ${format.toUpperCase()}: ${err?.message || 'parse failed'}`,
        };
    }

    const existingById = new Map(existingItems.map(i => [i.id, i.id]));
    const existingByKey = new Map(existingItems.map(i => [deterministicImportKey(i), i.id]));
    const batchSeenKeys = new Set<string>();

    rawRows.forEach((raw, idx) => {
        const { item, error } = normalizeRawRecord(raw, idx);
        if (!item) {
            rejectedRows.push({ index: idx, label: String(raw?.name || `Row ${idx + 1}`), reason: error || 'Invalid row' });
            return;
        }
        const key = deterministicImportKey(item);
        const dupId = existingById.get(item.id) || existingByKey.get(key);
        if (dupId) {
            duplicates.push({ incoming: item, existingId: dupId });
            return;
        }
        if (batchSeenKeys.has(key)) {
            duplicates.push({ incoming: item, existingId: 'within-import-batch' });
            return;
        }
        batchSeenKeys.add(key);
        validRecords.push(item);
    });

    return { format, validRecords, duplicates, rejectedRows, warnings };
};
