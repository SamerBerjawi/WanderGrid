/**
 * Place capture (WG-05 slice 5b): from what a member pasted or picked (a link, coordinates, Plus Codes, names, a CSV,
 * KML or KMZ file) to rows they can review, then to saved places. The parsing rules live in the shared core
 * (backend_files/places/captureCore.mjs); this file adds the steps that need the app: expanding short links on the
 * server, searching names, matching against the places already saved, and saving row by row.
 *
 * Nothing is guessed silently: a searched name is pre-chosen only when one result clearly fits, a position that is
 * only where a map was looking is never pre-chosen, and a likely duplicate is left for the member to decide.
 * Saving is row by row: a failed row stays listed with its error and can be retried; saved rows stay saved.
 */
import {
    CAPTURE_LIMITS, dedupeCaptureItems, parseCaptureText, parseKml, parsePlaceCsv, recoverPlusCode,
    type CaptureItem, type CaptureKind, type LinkRead, type CaptureError, type FileRead,
} from '../backend_files/places/captureCore.mjs';
import { PLACE_CATEGORIES, findMatches, foldName, nameSimilarity, type Comparison, type PlaceCategory, type PlaceLike, type PlaceRecord, type PlaceRef } from '../backend_files/places/placeCore.mjs';
import { haversineM } from '../backend_files/geo/geoCore.mjs';

/** A search result, reduced to what a place keeps. */
export interface SearchHit { name: string; lat: number; lon: number; countryCode?: string; locality?: string; category?: PlaceCategory; subtitle?: string }

export type CaptureMatch = Comparison & { place: PlaceRecord };

export interface CaptureRow {
    key: string;
    /** "Line 3", "Row 4", "Place 2": where it came from. */
    where: string;
    /** What the member gave, shown under the row. */
    input: string;
    /** How the place came in, stored on a new place as `capture.kind`. */
    kind: CaptureKind;
    name?: string;
    lat?: number;
    lon?: number;
    /** `view`: where a map was looking, not a pinned place. */
    precision?: 'pin' | 'view';
    refs?: PlaceRef[];
    category?: PlaceCategory;
    countryCode?: string;
    locality?: string;
    address?: string;
    note?: string;
    tags?: string[];
    /** A short link still to expand. */
    link?: string;
    /** A short Plus Code still to recover near its town. */
    pluscode?: string;
    /** Search results for a name (or a link without a position); `hit` is the one in use. */
    hits?: SearchHit[];
    hit?: number;
    confident?: boolean;
    matches?: CaptureMatch[];
    error?: string;
    /** After saving: the place it became, or why it failed. */
    savedAs?: string;
    saveError?: string;
}

/** What to do with a row: link to a saved place (its id), save as `new`, or null to skip. */
export type CaptureChoice = string | null;

const CAPTURE_KIND: Record<CaptureItem['kind'], CaptureKind> = { link: 'link', coordinates: 'coordinates', pluscode: 'pluscode', name: 'name', csv: 'csv', kml: 'kml', discovery: 'discovery' };
const asCategory = (c?: string): PlaceCategory | undefined => (c && (PLACE_CATEGORIES as readonly string[]).includes(c) ? c as PlaceCategory : undefined);
const hasPos = (r: { lat?: number; lon?: number }) => typeof r.lat === 'number' && typeof r.lon === 'number';

/** Rows from parsed items, repeats inside the capture dropped. */
export const rowsFromItems = (items: CaptureItem[]): CaptureRow[] => dedupeCaptureItems(items, { fold: foldName, distanceM: haversineM }).map((item, i) => {
    const where = item.line ? `Line ${item.line}` : item.row ? (item.kind === 'kml' ? `Place ${item.row}` : `Row ${item.row}`) : `Item ${i + 1}`;
    const row: CaptureRow = {
        key: `${where}-${i}`,
        where,
        input: item.input || [item.name, item.address].filter(Boolean).join(', ') || where,
        kind: CAPTURE_KIND[item.kind],
    };
    if (item.error) return { ...row, error: item.error };
    if (item.name) row.name = item.name;
    if (item.address) row.address = item.address;
    if (item.note) row.note = item.note;
    if (item.tags?.length) row.tags = item.tags;
    const category = asCategory(item.category);
    if (category) row.category = category;
    if (item.refs?.length) row.refs = item.refs;
    if (hasPos(item)) { row.lat = item.lat; row.lon = item.lon; row.precision = item.precision || 'pin'; }
    if (item.needsResolve && item.input) row.link = item.input;
    const code = item.kind === 'pluscode' ? (item.full === false ? item.code : undefined) : item.pluscode;
    if (code && !hasPos(item)) { row.pluscode = code; row.locality = item.locality; }
    if (item.kind === 'pluscode' && item.code && !row.name) row.name = item.code;
    return row;
});

/** Rows from pasted text. */
export const rowsFromText = (text: string): CaptureRow[] => rowsFromItems(parseCaptureText(text));

export interface FileRows { rows: CaptureRow[]; skipped: number; error?: string; file: string }

/** Rows from a file read as text: `.csv`/`.tsv`, `.kml`, or `.txt` (read like pasted text). */
export const rowsFromFileText = (fileName: string, text: string): FileRows => {
    const lower = fileName.toLowerCase();
    let read: FileRead;
    if (lower.endsWith('.kml')) read = parseKml(text);
    else if (lower.endsWith('.csv') || lower.endsWith('.tsv')) read = parsePlaceCsv(text);
    else if (lower.endsWith('.txt')) read = { items: parseCaptureText(text), skipped: 0 };
    else return { rows: [], skipped: 0, error: 'Choose a CSV, KML, KMZ or text file.', file: fileName };
    return { rows: rowsFromItems(read.items), skipped: read.skipped, error: read.error, file: fileName };
};

/**
 * Whether the top search result clearly is the place named: its name fits (≥ 85 % alike) and no other result that
 * fits as well is somewhere else (over 2 km away). Two "Café Central"s in different cities: the member picks.
 */
export const isConfident = (name: string, hits: SearchHit[]): boolean => {
    const [top, ...rest] = hits;
    if (!top || nameSimilarity(name, top.name) < 0.85) return false;
    return !rest.some(h => nameSimilarity(name, h.name) >= 0.85 && haversineM(top.lat, top.lon, h.lat, h.lon) > 2000);
};

/** Uses search result `i` as the row's position and name details. */
export const withHit = (row: CaptureRow, i: number): CaptureRow => {
    const h = row.hits?.[i];
    if (!h) return row;
    return {
        ...row, hit: i, lat: h.lat, lon: h.lon, precision: 'pin',
        name: row.name || h.name, countryCode: h.countryCode || row.countryCode, locality: h.locality || row.locality,
        category: row.category || h.category,
    };
};

export interface EnrichDeps {
    /** Expands a short link on the server. */
    resolveLink: (url: string) => Promise<{ url: string; link: LinkRead | CaptureError }>;
    /** Searches places by name (the app's geocoder chain). */
    search: (query: string) => Promise<SearchHit[]>;
    /** Pause between searches, to stay inside the geocoders' fair use. */
    wait?: (ms: number) => Promise<void>;
    onProgress?: (done: number, total: number) => void;
    signal?: AbortSignal;
}

const SEARCH_PAUSE_MS = 300;
const sleep = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/**
 * Fills in what needs the network, one row at a time: expands short links, finds the town of a short Plus Code, and
 * searches names that have no position. A row that fails keeps its error; the others go on.
 */
export const enrichRows = async (rows: CaptureRow[], deps: EnrichDeps): Promise<CaptureRow[]> => {
    const wait = deps.wait || sleep;
    const out: CaptureRow[] = [];
    let searches = 0;
    const search = async (query: string) => {
        if (searches >= CAPTURE_LIMITS.lines) throw new Error(`Only ${CAPTURE_LIMITS.lines} names can be looked up at a time. Import the rest in another batch.`);
        if (searches > 0) await wait(SEARCH_PAUSE_MS);
        searches++;
        return deps.search(query);
    };
    for (const [i, original] of rows.entries()) {
        if (deps.signal?.aborted) { out.push(...rows.slice(i)); break; }
        let row = original;
        try {
            if (!row.error && row.link) {
                const { link } = await deps.resolveLink(row.link);
                if ('error' in link) row = { ...row, link: undefined, error: link.error };
                else if (link.needsResolve) row = { ...row, link: undefined, error: 'The link did not lead to a place.' };
                else {
                    row = { ...row, link: undefined, name: row.name || link.name, address: row.address || link.address, refs: link.refs || row.refs };
                    if (hasPos(link)) row = { ...row, lat: link.lat, lon: link.lon, precision: link.precision || 'pin' };
                }
            }
            if (!row.error && row.pluscode) {
                const hits = await search(row.locality || '');
                const town = hits[0];
                const full = town ? recoverPlusCode(row.pluscode, town.lat, town.lon) : null;
                row = full
                    ? { ...row, pluscode: undefined, lat: full.lat, lon: full.lon, precision: 'pin', countryCode: row.countryCode || town.countryCode, locality: town.locality || row.locality }
                    : { ...row, error: `Couldn't find "${row.locality}" to place the Plus Code.` };
            }
            if (!row.error && !hasPos(row)) {
                const query = [row.name, row.address].filter(Boolean).join(', ');
                if (!query) row = { ...row, error: 'Nothing to search for.' };
                else {
                    const hits = (await search(query)).slice(0, 5);
                    row = { ...row, hits, confident: isConfident(row.name || query, hits) };
                    if (!hits.length) row = { ...row, error: `No place found for "${query}".` };
                    else if (row.confident) row = withHit(row, 0);
                }
            }
        } catch (err) {
            row = { ...row, link: undefined, error: err instanceof Error && err.message ? err.message : 'Could not look this up.' };
        }
        out.push(row);
        deps.onProgress?.(i + 1, rows.length);
    }
    return out;
};

/** The row as a place candidate. */
export const candidateOf = (row: CaptureRow): PlaceLike => ({
    name: row.name, lat: row.lat, lon: row.lon, category: row.category, countryCode: row.countryCode, locality: row.locality, refs: row.refs,
});

/** Saved places each positioned row could be, best first (the same rules as everywhere else: placeCore). */
export const matchRows = (rows: CaptureRow[], places: PlaceRecord[]): CaptureRow[] => rows.map(row => (
    hasPos(row) || row.refs?.length ? { ...row, matches: findMatches(candidateOf(row), places, { limit: 3 }) as CaptureMatch[] } : { ...row, matches: [] }
));

/**
 * The pre-chosen action: link to a saved place that is surely the same, save a new one when nothing is close, and
 * leave the rest (a "maybe", a map view, a name with several fits, an error) for the member.
 */
export const defaultChoice = (row: CaptureRow): CaptureChoice => {
    if (row.error || row.savedAs || !hasPos(row)) return null;
    const top = row.matches?.[0];
    if (top?.verdict === 'same') return top.place.id;
    if (top?.verdict === 'maybe' || row.precision === 'view') return null;
    return row.name ? 'new' : null;
};

/** A row's state for the list: what the member still has to do. */
export const rowStatus = (row: CaptureRow): 'saved' | 'error' | 'pick' | 'name' | 'ready' => {
    if (row.savedAs) return 'saved';
    if (row.error) return 'error';
    if (!hasPos(row)) return 'pick';
    if (!row.name?.trim()) return 'name';
    return 'ready';
};

export interface SaveDeps {
    create: (place: PlaceLike & { name: string; lat: number; lon: number; capture: { kind: CaptureKind; at: string; file?: string } }) => Promise<PlaceRecord>;
    /** Adds the place to the member's own list (note and tags only for a place they hadn't kept yet). */
    keep?: (placeId: string, patch: { note?: string; tags?: string[] }) => Promise<unknown>;
    /** Puts all saved places into the chosen collection at once. */
    addToCollection?: (placeIds: string[]) => Promise<unknown>;
    now?: () => string;
    file?: string;
}

export interface SaveResult { rows: CaptureRow[]; created: number; linked: number; failed: number; collectionError?: string }

/**
 * Saves the chosen rows one by one. A row that fails keeps `saveError` and can be saved again; rows already saved are
 * skipped, so retrying never makes a second place.
 */
export const saveRows = async (rows: CaptureRow[], choices: Map<string, CaptureChoice>, deps: SaveDeps): Promise<SaveResult> => {
    const at = (deps.now || (() => new Date().toISOString()))();
    const out: CaptureRow[] = [];
    const placeIds: string[] = [];
    const kept = new Set<string>();
    let created = 0, linked = 0, failed = 0;
    for (const row of rows) {
        const choice = choices.get(row.key) ?? null;
        if (row.savedAs) { placeIds.push(row.savedAs); out.push(row); continue; }
        if (!choice || rowStatus(row) !== 'ready') { out.push(row); continue; }
        try {
            let placeId = choice;
            if (choice === 'new') {
                const place = await deps.create({
                    name: row.name!.trim().slice(0, CAPTURE_LIMITS.name), lat: row.lat!, lon: row.lon!,
                    ...(row.category ? { category: row.category } : {}), ...(row.countryCode ? { countryCode: row.countryCode.toUpperCase() } : {}),
                    ...(row.locality ? { locality: row.locality.slice(0, 120) } : {}), ...(row.refs?.length ? { refs: row.refs } : {}),
                    capture: { kind: row.kind, at, ...(deps.file ? { file: deps.file.slice(0, 120) } : {}) },
                });
                placeId = place.id;
                created++;
            } else linked++;
            if (deps.keep && !kept.has(placeId)) {
                kept.add(placeId);
                await deps.keep(placeId, { ...(row.note ? { note: row.note } : {}), ...(row.tags?.length ? { tags: row.tags } : {}) });
            }
            placeIds.push(placeId);
            out.push({ ...row, savedAs: placeId, saveError: undefined });
        } catch (err) {
            failed++;
            out.push({ ...row, saveError: err instanceof Error && err.message ? err.message : "Couldn't save." });
        }
    }
    let collectionError: string | undefined;
    if (deps.addToCollection && placeIds.length) {
        try { await deps.addToCollection([...new Set(placeIds)]); }
        catch (err) { collectionError = err instanceof Error && err.message ? err.message : "Couldn't add them to the collection."; }
    }
    return { rows: out, created, linked, failed, collectionError };
};

/** KMZ limits (the archive is read in the browser; nothing is written anywhere). */
export const kmzProblem = (size: number, entries: { name: string; size: number }[]): string | null => {
    if (size > CAPTURE_LIMITS.kmzBytes) return `KMZ files over ${CAPTURE_LIMITS.kmzBytes / 1e6} MB are not read.`;
    if (entries.length > CAPTURE_LIMITS.kmzEntries) return `This KMZ holds more than ${CAPTURE_LIMITS.kmzEntries} files.`;
    const kml = pickKmlEntry(entries);
    if (!kml) return 'This KMZ has no KML file inside.';
    if (kml.size > CAPTURE_LIMITS.kmzEntry) return `The KML inside is over ${CAPTURE_LIMITS.kmzEntry / 1e6} MB.`;
    return null;
};

/** The KML a KMZ holds: `doc.kml` at the top if there, else the first `.kml` (no path tricks: names are only read). */
export const pickKmlEntry = <T extends { name: string }>(entries: T[]): T | undefined =>
    entries.find(e => e.name.toLowerCase() === 'doc.kml') || entries.find(e => e.name.toLowerCase().endsWith('.kml'));

/** File size limits by type, checked before a file is read. */
export const fileSizeProblem = (name: string, size: number): string | null => {
    const lower = name.toLowerCase();
    if (lower.endsWith('.kmz')) return size > CAPTURE_LIMITS.kmzBytes ? `KMZ files over ${CAPTURE_LIMITS.kmzBytes / 1e6} MB are not read.` : null;
    if (lower.endsWith('.kml')) return size > CAPTURE_LIMITS.kmlBytes ? `KML files over ${CAPTURE_LIMITS.kmlBytes / 1e6} MB are not read.` : null;
    if (lower.endsWith('.csv') || lower.endsWith('.tsv') || lower.endsWith('.txt')) return size > CAPTURE_LIMITS.csvBytes ? `Files over ${CAPTURE_LIMITS.csvBytes / 1e6} MB are not read.` : null;
    return 'Choose a CSV, KML, KMZ or text file.';
};

/**
 * What a share sheet sent (the installed app's share target, WG-05c: /atlas?title=&text=&url=) as text for the capture
 * sheet. Apps put the link in `url` or inside `text`, and often repeat the title: repeats are dropped. Null when
 * nothing usable came.
 */
export const sharedText = (params: URLSearchParams): string | null => {
    const all = ['title', 'text', 'url'].map(k => (params.get(k) || '').trim().slice(0, 2000)).filter(Boolean);
    // Keep a part only when no other part already holds it.
    const parts = all.filter((v, i) => !all.some((w, j) => j !== i && w.includes(v) && (w.length > v.length || j < i)));
    return parts.length ? parts.join('\n') : null;
};
