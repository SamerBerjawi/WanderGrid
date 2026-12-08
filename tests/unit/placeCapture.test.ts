import { describe, expect, it } from 'vitest';
import {
    defaultChoice, enrichRows, fileSizeProblem, isConfident, kmzProblem, matchRows, pickKmlEntry, rowStatus, rowsFromFileText, rowsFromText, saveRows,
    sharedText, withHit, type CaptureRow, type SearchHit,
} from '../../utils/placeCapture';
import { captureText } from '../../components/new/places/placeUi';
import type { PlaceRecord } from '../../backend_files/places/placeCore.mjs';

// Place capture review and save (WG-05 slice 5b). Places, links and files are made up.
const saved = (id: string, over: Partial<PlaceRecord> = {}): PlaceRecord => ({ id: `place-aaaaaaaa-${id}`, name: `Place ${id}`, lat: 10, lon: 20, ...over });
const hit = (name: string, lat: number, lon: number, over: Partial<SearchHit> = {}): SearchHit => ({ name, lat, lon, ...over });
const noNet = { resolveLink: async () => { throw new Error('no network in this test'); }, search: async () => [] as SearchHit[], wait: async () => {} };

describe('rows from pasted text and files', () => {
    it('keeps where each row came from, drops repeats and passes errors on', () => {
        const rows = rowsFromText('Made Up Tower\n10.5, 20.25\n10.5, 20.25\n95, 10\n9G8F+6X Zurich\nhttps://example.com/x');
        expect(rows.map(r => [r.where, r.kind])).toEqual([['Line 1', 'name'], ['Line 2', 'coordinates'], ['Line 4', 'coordinates'], ['Line 5', 'pluscode'], ['Line 6', 'link']]);
        expect(rows[1]).toMatchObject({ lat: 10.5, lon: 20.25, precision: 'pin' });
        expect(rows[2].error).toMatch(/latitude/);
        expect(rows[3]).toMatchObject({ pluscode: '9G8F+6X', locality: 'Zurich', name: '9G8F+6X' });
        expect(rows[4].error).toMatch(/not a supported map link/);
    });

    it('a shared short link keeps its title and waits for the server', () => {
        const [row] = rowsFromText('Made Up Tower\nhttps://maps.app.goo.gl/AbC');
        expect(row).toMatchObject({ kind: 'link', name: 'Made Up Tower', link: 'https://maps.app.goo.gl/AbC' });
        expect(rowStatus(row)).toBe('pick');
    });

    it('reads files by type and refuses others', () => {
        const csv = rowsFromFileText('list.CSV', 'name,lat,lon,note\nA,1,2,hi\n\nB,,,');
        expect(csv.rows.map(r => [r.where, r.name, r.kind])).toEqual([['Row 2', 'A', 'csv'], ['Row 4', 'B', 'csv']]);
        expect(csv.skipped).toBe(1);
        expect(csv.rows[0].note).toBe('hi');
        const kml = rowsFromFileText('map.kml', '<kml><Placemark><name>P</name><Point><coordinates>2,1</coordinates></Point></Placemark></kml>');
        expect(kml.rows[0]).toMatchObject({ where: 'Place 1', kind: 'kml', name: 'P', lat: 1, lon: 2 });
        expect(rowsFromFileText('list.txt', 'A\nB').rows.map(r => r.kind)).toEqual(['name', 'name']);
        expect(rowsFromFileText('photo.jpg', 'x').error).toMatch(/CSV, KML, KMZ/);
    });

    it('checks file and KMZ limits before reading', () => {
        expect(fileSizeProblem('a.csv', 3_000_000)).toMatch(/over 2 MB/);
        expect(fileSizeProblem('a.kml', 1000)).toBeNull();
        expect(fileSizeProblem('a.kmz', 25_000_000)).toMatch(/over 20 MB/);
        expect(fileSizeProblem('a.exe', 10)).toMatch(/Choose/);
        expect(kmzProblem(1000, [{ name: 'images/a.png', size: 10 }])).toMatch(/no KML/);
        expect(kmzProblem(1000, [{ name: 'doc.kml', size: 11_000_000 }])).toMatch(/over 10 MB/);
        expect(kmzProblem(1000, Array.from({ length: 1001 }, (_, i) => ({ name: `${i}.kml`, size: 1 })))).toMatch(/more than 1000/);
        expect(kmzProblem(1000, [{ name: 'files/x.kml', size: 10 }, { name: 'doc.kml', size: 10 }])).toBeNull();
        expect(pickKmlEntry([{ name: 'files/x.kml' }, { name: 'doc.kml' }])?.name).toBe('doc.kml');
        expect(pickKmlEntry([{ name: '../evil.kml' }])?.name).toBe('../evil.kml'); // only read from memory: a name is never a path
    });
});

describe('looking rows up', () => {
    it('expands short links on the server and keeps the shared title', async () => {
        const rows = rowsFromText('My tower\nhttps://maps.app.goo.gl/AbC');
        const seen: string[] = [];
        const out = await enrichRows(rows, { ...noNet, resolveLink: async (url) => { seen.push(url); return { url: 'x', link: { source: 'google', lat: 10.51, lon: 20.26, precision: 'pin', name: 'Made Up Tower' } }; } });
        expect(seen).toEqual(['https://maps.app.goo.gl/AbC']);
        expect(out[0]).toMatchObject({ name: 'My tower', lat: 10.51, lon: 20.26, precision: 'pin' });
        expect(out[0].link).toBeUndefined();
    });

    it('a link the server refuses becomes an error on that row only', async () => {
        const rows = rowsFromText('https://maps.app.goo.gl/A\nhttps://maps.app.goo.gl/B');
        let n = 0;
        const out = await enrichRows(rows, { ...noNet, resolveLink: async () => { n++; if (n === 1) throw new Error('The link leads somewhere other than a map'); return { url: 'x', link: { error: 'this Google Maps link has no place or position in it' } }; } });
        expect(out[0].error).toBe('The link leads somewhere other than a map');
        expect(out[1].error).toMatch(/no place or position/);
    });

    it('a short Plus Code is recovered near its town', async () => {
        const out = await enrichRows(rowsFromText('9G8F+6X Zurich'), { ...noNet, search: async () => [hit('Zurich', 47.37, 8.54, { countryCode: 'CH' })] });
        expect(out[0]).toMatchObject({ precision: 'pin', countryCode: 'CH' });
        expect(out[0].lat).toBeCloseTo(47.3656, 3);
        expect(out[0].lon).toBeCloseTo(8.5249, 3);
        const lost = await enrichRows(rowsFromText('9G8F+6X Nowhereville'), noNet);
        expect(lost[0].error).toMatch(/Couldn't find "Nowhereville"/);
    });

    it('a name is placed only when one result clearly fits; otherwise the member picks', async () => {
        const search = async (q: string) => q === 'Made Up Tower'
            ? [hit('Made Up Tower', 10, 20), hit('Made Up Tower Café', 10.001, 20)]
            : q === 'Café Central'
                ? [hit('Café Central', 48.21, 16.36), hit('Café Central', 40.4, -3.7)]
                : [];
        const waits: number[] = [];
        const out = await enrichRows(rowsFromText('Made Up Tower\nCafé Central\nNo Such Place'), { ...noNet, search, wait: async (ms) => { waits.push(ms); } });
        expect(out[0]).toMatchObject({ confident: true, hit: 0, lat: 10, lon: 20 });
        expect(out[1]).toMatchObject({ confident: false });
        expect(out[1].lat).toBeUndefined();
        expect(rowStatus(out[1])).toBe('pick');
        expect(out[2].error).toMatch(/No place found/);
        expect(waits.length).toBe(2); // a pause between searches, not before the first
        expect(rowStatus(withHit(out[1], 1))).toBe('ready');
        expect(withHit(out[1], 1)).toMatchObject({ lat: 40.4, lon: -3.7, hit: 1 });
    });

    it('stops looking names up past the batch limit', async () => {
        const rows = rowsFromText(Array.from({ length: 201 }, (_, i) => `Place ${i}`).join('\n'));
        const out = await enrichRows(rows, { ...noNet, search: async (q) => [hit(q, 1, 2)] });
        expect(out.filter(r => r.error).length).toBe(1);
        expect(out[200].error).toMatch(/200 lines|200 names/);
    });

    it('isConfident needs a close name and no same-name place elsewhere', () => {
        expect(isConfident('Tower', [])).toBe(false);
        expect(isConfident('Tower', [hit('Something Else', 1, 2)])).toBe(false);
        expect(isConfident('Tower', [hit('Tower', 1, 2), hit('Tower', 1.001, 2)])).toBe(true);
        expect(isConfident('Tower', [hit('Tower', 1, 2), hit('Tower', 5, 6)])).toBe(false);
    });
});

describe('matching and choosing', () => {
    const places = [saved('0001', { name: 'Made Up Tower', lat: 10.51, lon: 20.26, refs: [{ provider: 'google', externalId: 'ChIJmadeUpPlaceId01' }] }), saved('0002', { name: 'Imaginary Park', lat: 11, lon: 21 })];

    it('links what is surely saved, saves what is new, and leaves the rest to the member', () => {
        const rows: CaptureRow[] = matchRows([
            { key: 'a', where: 'Line 1', input: '', kind: 'link', name: 'Made Up Tower', lat: 10.51, lon: 20.26, precision: 'pin' },
            { key: 'b', where: 'Line 2', input: '', kind: 'link', name: 'Other name', lat: 30, lon: 30, refs: [{ provider: 'google', externalId: 'ChIJmadeUpPlaceId01' }], precision: 'pin' },
            { key: 'c', where: 'Line 3', input: '', kind: 'name', name: 'Imaginary Kiosk', lat: 11.0001, lon: 21, precision: 'pin' },
            { key: 'd', where: 'Line 4', input: '', kind: 'coordinates', name: 'Somewhere new', lat: 40, lon: 40, precision: 'pin' },
            { key: 'e', where: 'Line 5', input: '', kind: 'link', name: 'Map view', lat: 50, lon: 50, precision: 'view' },
            { key: 'f', where: 'Line 6', input: '', kind: 'name', name: 'X', error: 'bad' },
            { key: 'g', where: 'Line 7', input: '', kind: 'coordinates', lat: 60, lon: 60, precision: 'pin' },
        ], places);
        expect(rows.map(defaultChoice)).toEqual([places[0].id, places[0].id, null, 'new', null, null, null]);
        expect(rows[2].matches?.[0].verdict).toBe('maybe');
        expect(rowStatus(rows[6])).toBe('name');
    });
});

describe('saving', () => {
    const base: CaptureRow[] = [
        { key: 'a', where: 'Row 2', input: '', kind: 'csv', name: 'New one', lat: 1, lon: 2, precision: 'pin', note: 'from file', tags: ['x'], countryCode: 'pt' },
        { key: 'b', where: 'Row 3', input: '', kind: 'csv', name: 'Known', lat: 3, lon: 4, precision: 'pin' },
        { key: 'c', where: 'Row 4', input: '', kind: 'csv', name: 'Skipped', lat: 5, lon: 6, precision: 'pin' },
        { key: 'd', where: 'Row 5', input: '', kind: 'csv', name: 'Fails', lat: 7, lon: 8, precision: 'pin' },
    ];
    const choices = new Map([['a', 'new'], ['b', 'place-aaaaaaaa-0009'], ['c', null], ['d', 'new']]);

    it('saves row by row with provenance; a failure stays listed and a retry adds no second place', async () => {
        const created: unknown[] = [];
        const kept: [string, unknown][] = [];
        const collections: string[][] = [];
        let fail = true;
        const deps = {
            create: async (p: any) => {
                if (p.name === 'Fails' && fail) throw new Error('server said no');
                created.push(p);
                return { ...p, id: `place-aaaaaaaa-${String(created.length).padStart(4, '0')}` } as PlaceRecord;
            },
            keep: async (id: string, patch: unknown) => { kept.push([id, patch]); },
            addToCollection: async (ids: string[]) => { collections.push(ids); },
            now: () => '2026-12-08T10:00:00.000Z',
            file: 'list.csv',
        };
        const first = await saveRows(base, choices, deps);
        expect([first.created, first.linked, first.failed]).toEqual([1, 1, 1]);
        expect(created[0]).toEqual({ name: 'New one', lat: 1, lon: 2, countryCode: 'PT', capture: { kind: 'csv', at: '2026-12-08T10:00:00.000Z', file: 'list.csv' } });
        expect(kept).toEqual([['place-aaaaaaaa-0001', { note: 'from file', tags: ['x'] }], ['place-aaaaaaaa-0009', {}]]);
        expect(first.rows[3].saveError).toBe('server said no');
        expect(first.rows[2].savedAs).toBeUndefined();
        expect(collections).toEqual([['place-aaaaaaaa-0001', 'place-aaaaaaaa-0009']]);

        fail = false;
        const second = await saveRows(first.rows, choices, deps);
        expect([second.created, second.linked, second.failed]).toEqual([1, 0, 0]);
        expect(created.length).toBe(2);
        expect(second.rows[3].savedAs).toBe('place-aaaaaaaa-0002');
        expect(second.rows[3].saveError).toBeUndefined();
        expect(collections[1]).toEqual(['place-aaaaaaaa-0001', 'place-aaaaaaaa-0009', 'place-aaaaaaaa-0002']);
    });

    it('reports a collection failure without losing the saved places', async () => {
        const out = await saveRows(base.slice(0, 1), new Map([['a', 'new']]), {
            create: async (p: any) => ({ ...p, id: 'place-aaaaaaaa-0001' }),
            addToCollection: async () => { throw new Error('collection was changed'); },
        });
        expect(out.created).toBe(1);
        expect(out.rows[0].savedAs).toBe('place-aaaaaaaa-0001');
        expect(out.collectionError).toBe('collection was changed');
    });
});

describe('shared to the app (share target)', () => {
    it('joins title, text and url, dropping repeats', () => {
        expect(sharedText(new URLSearchParams('title=Made+Up+Tower&url=https%3A%2F%2Fmaps.app.goo.gl%2FAbC'))).toBe('Made Up Tower\nhttps://maps.app.goo.gl/AbC');
        // Android apps often put title and link inside text as well.
        expect(sharedText(new URLSearchParams('title=Made+Up+Tower&text=Made+Up+Tower+https%3A%2F%2Fmaps.app.goo.gl%2FAbC&url=https%3A%2F%2Fmaps.app.goo.gl%2FAbC'))).toBe('Made Up Tower https://maps.app.goo.gl/AbC');
        expect(sharedText(new URLSearchParams('source=pwa'))).toBeNull();
        expect(sharedText(new URLSearchParams('text=+++'))).toBeNull();
    });

    it('describes where a place came from', () => {
        expect(captureText({ kind: 'csv', at: '2026-12-08T10:00:00Z', file: 'harbour.csv' })).toMatch(/^From a CSV file \(harbour\.csv\) · .*2026/);
        expect(captureText({ kind: 'link', at: '2026-12-08T10:00:00Z' })).toMatch(/^From a map link · /);
    });
});
