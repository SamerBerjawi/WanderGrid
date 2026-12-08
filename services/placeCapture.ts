/**
 * Place capture (WG-05): the app side of reading files and searching names. KMZ archives are opened in the browser
 * with the zip reader the Apple Health import uses (services/zipReader.ts); only the KML inside is read, within the
 * limits of utils/placeCapture.ts, and nothing is written anywhere.
 */
import { openZip } from './zipReader';
import { searchPlaces } from './placeSearch';
import { categoryOfSearchKind } from '../components/new/places/placeUi';
import { fileSizeProblem, kmzProblem, pickKmlEntry, rowsFromFileText, type FileRows, type SearchHit } from '../utils/placeCapture';

/** Reads a picked file into rows: CSV/TSV, KML, KMZ or a text list. Size limits are checked before reading. */
export async function readCaptureFile(file: File): Promise<FileRows> {
    const sizeProblem = fileSizeProblem(file.name, file.size);
    if (sizeProblem) return { rows: [], skipped: 0, error: sizeProblem, file: file.name };
    if (!file.name.toLowerCase().endsWith('.kmz')) return rowsFromFileText(file.name, await file.text());
    try {
        const zip = await openZip(file);
        const problem = kmzProblem(file.size, zip.entries);
        if (problem) return { rows: [], skipped: 0, error: problem, file: file.name };
        const entry = pickKmlEntry(zip.entries)!;
        const text = new TextDecoder().decode(await zip.read(entry));
        return { ...rowsFromFileText('doc.kml', text), file: file.name };
    } catch {
        return { rows: [], skipped: 0, error: "This KMZ can't be opened.", file: file.name };
    }
}

/** The app's place search, reduced to what a captured place keeps. */
export async function searchHits(query: string): Promise<SearchHit[]> {
    const results = await searchPlaces(query, { limit: 5 });
    return results.map(r => ({
        name: r.name, lat: r.lat, lon: r.lng, countryCode: r.countryCode || undefined,
        locality: r.kind === 'city' ? r.name : undefined, category: categoryOfSearchKind(r.kind), subtitle: r.subtitle,
    }));
}
