/**
 * Hike, Bike, Run: reads single files out of a zip archive the user picked, without loading the whole archive (an
 * Apple Health export runs to gigabytes). The table of contents is read from the end of the file
 * (`utils/zipEntries.ts`), then each wanted entry is read on its own, either whole (small files) or in pieces.
 */
import { Inflate, inflateSync } from 'fflate';
import { findCentralDirectory, localDataStart, readCentralDirectory, readZip64End, TAIL_BYTES, type ZipEntry } from '../utils/zipEntries';

/** Read in pieces of this size: big enough to be quick, small enough to keep memory flat. */
const PIECE_BYTES = 4 * 1024 * 1024;

const readRange = async (file: Blob, start: number, end: number): Promise<Uint8Array> => new Uint8Array(await file.slice(start, end).arrayBuffer());

export interface ZipReader {
    entries: ZipEntry[];
    /** One entry, inflated, in memory (for small files such as a route). */
    read: (entry: ZipEntry) => Promise<Uint8Array>;
    /**
     * One entry inflated piece by piece: `onData` gets each inflated piece in order, and `onProgress` the compressed
     * bytes read so far. Memory stays at about one piece whatever the entry's size.
     */
    stream: (entry: ZipEntry, onData: (chunk: Uint8Array) => void, onProgress?: (readBytes: number) => void | Promise<void>) => Promise<void>;
}

export const openZip = async (file: Blob): Promise<ZipReader> => {
    const tailStart = Math.max(0, file.size - TAIL_BYTES);
    let dir = findCentralDirectory(await readRange(file, tailStart, file.size), file.size);
    if ('zip64EndAt' in dir) dir = readZip64End(await readRange(file, dir.zip64EndAt, dir.zip64EndAt + 56));
    const entries = readCentralDirectory(await readRange(file, dir.offset, dir.offset + dir.size));

    const dataStart = async (entry: ZipEntry) => {
        if (entry.method !== 0 && entry.method !== 8) throw new Error(`${entry.name} uses a compression this reader doesn't know`);
        return localDataStart(entry, await readRange(file, entry.headerOffset, entry.headerOffset + 30));
    };

    return {
        entries,
        read: async entry => {
            const start = await dataStart(entry);
            const raw = await readRange(file, start, start + entry.compressedSize);
            return entry.method === 0 ? raw : inflateSync(raw);
        },
        stream: async (entry, onData, onProgress) => {
            const start = await dataStart(entry);
            const inflate = entry.method === 8 ? new Inflate(chunk => onData(chunk)) : undefined;
            for (let at = 0; at < entry.compressedSize; at += PIECE_BYTES) {
                const end = Math.min(entry.compressedSize, at + PIECE_BYTES);
                const piece = await readRange(file, start + at, start + end);
                if (inflate) inflate.push(piece, end >= entry.compressedSize); else onData(piece);
                await onProgress?.(end);
            }
            if (entry.compressedSize === 0 && inflate) inflate.push(new Uint8Array(0), true);
        },
    };
};
