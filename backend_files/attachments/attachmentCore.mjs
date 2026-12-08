// Attachments (WG-30, contract C-06, decision D-35): files a member keeps with a trip, a workout or a journal entry
// (booking e-mails and PDFs, boarding passes and Wallet passes, workout originals, photos). Pure rules: which kinds
// of files, how big, what their bytes say they are, and what a stored record looks like. The server (attachments.js)
// stores the bytes in a mounted folder by a key it makes itself, never by a name the member gave.

export const ENTITY_KINDS = Object.freeze(['trip', 'activity', 'journal']);
export const ATTACHMENT_ID = /^att-[0-9a-f-]{36}$/;
export const LIMITS = Object.freeze({ fileBytes: 25 * 1024 * 1024, ownerBytes: 2 * 1024 * 1024 * 1024, perEntity: 40, name: 160, label: 120, itemId: 120 });

/** What a member may attach, by type: label for people, whether a browser may show it in place. */
export const MEDIA_TYPES = Object.freeze({
    'application/pdf': { label: 'PDF', inline: true, ext: 'pdf' },
    'image/jpeg': { label: 'Photo', inline: true, ext: 'jpg' },
    'image/png': { label: 'Image', inline: true, ext: 'png' },
    'image/webp': { label: 'Image', inline: true, ext: 'webp' },
    'image/heic': { label: 'Photo (HEIC)', inline: false, ext: 'heic' },
    'application/vnd.apple.pkpass': { label: 'Wallet pass', inline: false, ext: 'pkpass' },
    'message/rfc822': { label: 'E-mail', inline: false, ext: 'eml' },
    'application/vnd.ant.fit': { label: 'FIT file', inline: false, ext: 'fit' },
    'application/gpx+xml': { label: 'GPX file', inline: false, ext: 'gpx' },
    'application/vnd.garmin.tcx+xml': { label: 'TCX file', inline: false, ext: 'tcx' },
    'application/gzip': { label: 'Compressed file', inline: false, ext: 'gz' },
});

/** Which kinds of entity take which files (a trip takes bookings and tickets, a workout its originals, a journal photos). */
export const ALLOWED_BY_KIND = Object.freeze({
    trip: ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'application/vnd.apple.pkpass', 'message/rfc822'],
    activity: ['application/vnd.ant.fit', 'application/gpx+xml', 'application/vnd.garmin.tcx+xml', 'application/gzip'],
    journal: ['image/jpeg', 'image/png', 'image/webp', 'image/heic'],
});

const ascii = (buf, start, end) => String.fromCharCode(...buf.subarray(start, Math.min(end, buf.length)));
const lower = (name) => String(name || '').toLowerCase();

/**
 * What the bytes are, from their first bytes (and, for zips, gzips and e-mails, the name too). Null when they are none
 * of the allowed types: a declared type or extension alone is never trusted.
 */
export function sniffType(buf, name = '') {
    if (!buf || buf.length < 4) return null;
    const n = lower(name);
    if (ascii(buf, 0, 5) === '%PDF-') return 'application/pdf';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
    if (buf.length >= 8 && buf[0] === 0x89 && ascii(buf, 1, 4) === 'PNG' && buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a) return 'image/png';
    if (buf.length >= 12 && ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 12) === 'WEBP') return 'image/webp';
    if (buf.length >= 12 && ascii(buf, 4, 8) === 'ftyp' && ['heic', 'heix', 'hevc', 'heim', 'heis', 'mif1', 'msf1'].includes(ascii(buf, 8, 12))) return 'image/heic';
    if (buf[0] === 0x50 && buf[1] === 0x4b && buf[2] === 0x03 && buf[3] === 0x04) return n.endsWith('.pkpass') ? 'application/vnd.apple.pkpass' : null;
    if (buf[0] === 0x1f && buf[1] === 0x8b) return /\.(fit|gpx|tcx)\.gz$/.test(n) ? 'application/gzip' : null;
    if (buf.length >= 12 && (buf[0] === 12 || buf[0] === 14) && ascii(buf, 8, 12) === '.FIT') return 'application/vnd.ant.fit';
    const head = ascii(buf, 0, 2048).replace(/^\xEF\xBB\xBF/, ''); // a UTF-8 byte-order mark
    if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<gpx[\s>]/.test(head)) return 'application/gpx+xml';
    if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*<TrainingCenterDatabase[\s>]/.test(head)) return 'application/vnd.garmin.tcx+xml';
    // An e-mail as saved by a mail app: header lines first, with a From or Received line among them.
    if (n.endsWith('.eml') && /^[A-Za-z][A-Za-z0-9-]*: /.test(head) && /^(From|Received|Return-Path): /m.test(head)) return 'message/rfc822';
    return null;
}

/** A file name safe to show and to send back in Content-Disposition: no paths, no control characters, bounded. */
export function safeName(name, mediaType) {
    const base = String(name || '').split(/[\\/]/).pop().normalize('NFC').replace(/[\u0000-\u001f\u007f"<>|*?:]/g, '').replace(/\s+/g, ' ').trim().slice(0, LIMITS.name);
    const ext = MEDIA_TYPES[mediaType]?.ext || 'bin';
    if (!base || base === '.' || base === '..') return `file.${ext}`;
    return base;
}

/** The query of an upload, checked: { kind, entityId, itemId, label } or { error }. */
export function readUpload(q) {
    const kind = String(q?.kind || '');
    if (!ENTITY_KINDS.includes(kind)) return { error: `kind must be one of ${ENTITY_KINDS.join(', ')}` };
    const entityId = String(q?.entity || '');
    if (!/^[A-Za-z0-9._:-]{1,160}$/.test(entityId)) return { error: 'entity must be the id of the trip, workout or journal entry' };
    const itemId = q?.item === undefined || q?.item === '' ? null : String(q.item);
    if (itemId !== null && !/^[A-Za-z0-9._:-]{1,120}$/.test(itemId)) return { error: 'item must be the id of a trip item' };
    if (itemId !== null && kind !== 'trip') return { error: 'only trip files belong to an item' };
    const label = q?.label === undefined || q?.label === '' ? null : String(q.label).trim();
    if (label !== null && (label.length > LIMITS.label || /[<>]/.test(label))) return { error: `label: plain text up to ${LIMITS.label} characters` };
    const name = String(q?.name || '').trim();
    if (!name || name.length > 400) return { error: 'name: the file name' };
    return { kind, entityId, itemId, label, name };
}

/** The problem with what a kind takes, or null. */
export const typeProblem = (kind, mediaType) => {
    if (!mediaType) return 'This kind of file is not supported here.';
    if (!ALLOWED_BY_KIND[kind]?.includes(mediaType)) return `A ${MEDIA_TYPES[mediaType]?.label || 'file of this type'} cannot be attached to a ${kind === 'activity' ? 'workout' : kind === 'journal' ? 'journal entry' : 'trip'}.`;
    return null;
};

/** The storage key of an id: two levels of folders from the id, so no folder grows too large. */
export const storageKeyFor = (id) => {
    if (!ATTACHMENT_ID.test(id)) throw new Error('bad attachment id');
    const hex = id.slice(4).replace(/-/g, '');
    return `${hex.slice(0, 2)}/${hex.slice(2, 4)}/${id}`;
};

/** The record as the app reads it (the storage key stays on the server). */
export const publicRecord = (r) => ({
    id: r.id, kind: r.kind, entityId: r.entityId, itemId: r.itemId || null, label: r.label || null, name: r.name, mediaType: r.mediaType,
    typeLabel: MEDIA_TYPES[r.mediaType]?.label || 'File', bytes: r.bytes, sha256: r.sha256, createdAt: r.createdAt,
});
