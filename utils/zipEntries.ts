/**
 * Hike, Bike, Run: reads a zip archive's table of contents (its central directory) so single files can be read from a
 * very large archive (an Apple Health export runs to gigabytes) without loading the rest. Handles Zip64 (archives and
 * files over 4 GB). Pure functions over bytes, no I/O; `services/zipReader.ts` does the reading.
 */

export interface ZipEntry {
    name: string;
    /** 0 stored, 8 deflate; anything else is not read. */
    method: number;
    compressedSize: number;
    size: number;
    /** Where the entry's local header starts; its data follows the header (see `localDataStart`). */
    headerOffset: number;
}

const EOCD = 0x06054b50, ZIP64_LOCATOR = 0x07064b50, ZIP64_EOCD = 0x06064b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const u64 = (v: DataView, o: number) => v.getUint32(o, true) + v.getUint32(o + 4, true) * 2 ** 32;

/** How many bytes from the end of the archive hold the end record (a 22-byte record and up to 64 kB of comment). */
export const TAIL_BYTES = 22 + 0xffff + 20;

export interface CentralDirectory { offset: number; size: number; entries: number }

/**
 * Finds the central directory from the archive's last bytes (`tail`, read from `fileSize - tail.length`). Returns the
 * Zip64 end record's offset instead when the archive needs one (then call `readZip64End` on the 56 bytes there).
 */
export const findCentralDirectory = (tail: Uint8Array, fileSize: number): CentralDirectory | { zip64EndAt: number } => {
    const v = view(tail);
    for (let i = tail.length - 22; i >= 0; i--) {
        if (v.getUint32(i, true) !== EOCD) continue;
        const entries = v.getUint16(i + 10, true);
        const size = v.getUint32(i + 12, true);
        const offset = v.getUint32(i + 16, true);
        if (entries === 0xffff || size === 0xffffffff || offset === 0xffffffff) {
            const at = i - 20;
            if (at < 0 || v.getUint32(at, true) !== ZIP64_LOCATOR) throw new Error('The archive is damaged (Zip64 record missing)');
            return { zip64EndAt: u64(v, at + 8) };
        }
        if (offset + size > fileSize) throw new Error('The archive is damaged or incomplete');
        return { offset, size, entries };
    }
    throw new Error('This is not a zip archive, or it is incomplete');
};

/** The central directory named by a Zip64 end record. */
export const readZip64End = (bytes: Uint8Array): CentralDirectory => {
    const v = view(bytes);
    if (bytes.length < 56 || v.getUint32(0, true) !== ZIP64_EOCD) throw new Error('The archive is damaged (Zip64 record unreadable)');
    return { entries: u64(v, 32), size: u64(v, 40), offset: u64(v, 48) };
};

const utf8 = new TextDecoder();

/** The entries listed in a central directory. */
export const readCentralDirectory = (bytes: Uint8Array): ZipEntry[] => {
    const v = view(bytes);
    const out: ZipEntry[] = [];
    let p = 0;
    while (p + 46 <= bytes.length && v.getUint32(p, true) === CENTRAL) {
        const method = v.getUint16(p + 10, true);
        let compressedSize = v.getUint32(p + 20, true);
        let size = v.getUint32(p + 24, true);
        const nameLen = v.getUint16(p + 28, true);
        const extraLen = v.getUint16(p + 30, true);
        const commentLen = v.getUint16(p + 32, true);
        let headerOffset = v.getUint32(p + 42, true);
        const name = utf8.decode(bytes.subarray(p + 46, p + 46 + nameLen));
        // Zip64: the real values of the fields set to 0xffffffff follow in the 0x0001 extra field, in this order.
        let e = p + 46 + nameLen;
        const extraEnd = e + extraLen;
        while (e + 4 <= extraEnd) {
            const id = v.getUint16(e, true);
            const len = v.getUint16(e + 2, true);
            if (id === 0x0001) {
                let q = e + 4;
                if (size === 0xffffffff) { size = u64(v, q); q += 8; }
                if (compressedSize === 0xffffffff) { compressedSize = u64(v, q); q += 8; }
                if (headerOffset === 0xffffffff) headerOffset = u64(v, q);
            }
            e += 4 + len;
        }
        out.push({ name, method, compressedSize, size, headerOffset });
        p = extraEnd + commentLen;
    }
    return out;
};

/** Where an entry's data starts, from the first 30 bytes of its local header. */
export const localDataStart = (entry: ZipEntry, header: Uint8Array): number => {
    const v = view(header);
    if (header.length < 30 || v.getUint32(0, true) !== LOCAL) throw new Error(`The archive is damaged near ${entry.name}`);
    return entry.headerOffset + 30 + v.getUint16(26, true) + v.getUint16(28, true);
};
