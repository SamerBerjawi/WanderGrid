// Attached files (WG-30, C-06, D-35): the app side of /api/attachments. Files live in a folder on the server and are
// private to the member who added them. Server only, like the journal: local demo mode has no file store.
import type { Attachment, AttachmentKind } from '../backend_files/attachments/attachmentCore.mjs';
import { ALLOWED_BY_KIND, LIMITS, MEDIA_TYPES, sniffType, typeProblem } from '../backend_files/attachments/attachmentCore.mjs';
import { dataService } from './dataService';

export type { Attachment, AttachmentKind };
export { LIMITS as ATTACHMENT_LIMITS };

export interface AttachmentStatus { enabled: boolean; configured: boolean; writable: boolean }

export const attachmentsAvailable = () => import.meta.env.PROD || dataService.isDatabaseMode();

const authHeaders = (): Record<string, string> => {
    const token = localStorage.getItem('wandergrid_session_token');
    return token ? { Authorization: `Bearer ${token}` } : {};
};

async function api<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers: Record<string, string> = { ...authHeaders(), ...(init.body && typeof init.body === 'string' ? { 'Content-Type': 'application/json' } : {}), ...(init.headers as Record<string, string> || {}) };
    const res = await window.fetch(`/api${path}`, { ...init, headers });
    if (res.status === 401) window.dispatchEvent(new CustomEvent('wandergrid:unauthorized'));
    const body = await res.json().catch(() => null);
    if (!res.ok) throw new Error(body?.error || `Request failed (${res.status})`);
    return body as T;
}

/** The file pickers' accept list for a kind (types by extension, since browsers rarely know FIT or Wallet passes). */
export const acceptFor = (kind: AttachmentKind): string => {
    const exts = new Set(ALLOWED_BY_KIND[kind].map(t => `.${MEDIA_TYPES[t]?.ext}`));
    if (exts.has('.jpg')) exts.add('.jpeg');
    if (exts.has('.gz')) { exts.add('.fit.gz'); exts.add('.gpx.gz'); exts.add('.tcx.gz'); }
    return [...exts].join(',');
};

/** Checks a file in the browser before sending it: its bytes decide the type, as on the server. */
export async function checkFile(kind: AttachmentKind, file: File): Promise<string | null> {
    if (file.size > LIMITS.fileBytes) return `${file.name} is over 25 MB.`;
    if (!file.size) return `${file.name} is empty.`;
    const head = new Uint8Array(await file.slice(0, 2048).arrayBuffer());
    const problem = typeProblem(kind, sniffType(head, file.name));
    return problem ? `${file.name}: ${problem}` : null;
}

let statusCache: Promise<AttachmentStatus> | null = null;

export const attachments = {
    status: (fresh = false): Promise<AttachmentStatus> => {
        if (!attachmentsAvailable()) return Promise.resolve({ enabled: false, configured: false, writable: false });
        if (!statusCache || fresh) statusCache = api<AttachmentStatus>('/attachments/status').catch(() => { statusCache = null; return { enabled: false, configured: false, writable: false }; });
        return statusCache;
    },
    list: (kind: AttachmentKind, entity?: string) =>
        api<{ enabled: boolean; attachments: Attachment[] }>(`/attachments?${new URLSearchParams({ kind, ...(entity ? { entity } : {}) })}`).then(r => r.attachments),
    upload: (kind: AttachmentKind, entity: string, file: Blob & { name?: string }, opts: { item?: string; label?: string; name?: string } = {}) =>
        api<Attachment>(`/attachments?${new URLSearchParams({ kind, entity, name: opts.name || file.name || 'file', ...(opts.item ? { item: opts.item } : {}), ...(opts.label ? { label: opts.label } : {}) })}`, {
            method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' },
        }),
    relabel: (id: string, label: string | null) => api<Attachment>(`/attachments/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ label }) }),
    remove: (id: string) => api<unknown>(`/attachments/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    /** The file's bytes (the route needs the session, so links cannot point at it directly). */
    blob: async (id: string): Promise<Blob> => {
        const res = await window.fetch(`/api/attachments/${encodeURIComponent(id)}/file`, { headers: authHeaders() });
        if (res.status === 401) window.dispatchEvent(new CustomEvent('wandergrid:unauthorized'));
        if (!res.ok) { const body = await res.json().catch(() => null); throw new Error(body?.error || `Request failed (${res.status})`); }
        return res.blob();
    },
};

import { downloadBlob } from '../utils/downloadBlob';

/** True when the browser supports sharing this file via the native OS share sheet (iOS Wallet, Files, AirDrop). */
export function canShareBlob(blob: Blob, a: Pick<Attachment, 'name' | 'mediaType'>): boolean {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
        return false;
    }
    try {
        const type = blob.type || a.mediaType;
        const file = new File([blob], a.name, { type });
        return navigator.canShare({ files: [file] });
    } catch {
        return false;
    }
}

/** Shares a file via the native share sheet when supported (e.g. .pkpass to Apple Wallet), else downloads it. */
export async function shareBlob(blob: Blob, a: Pick<Attachment, 'name' | 'mediaType' | 'label'>): Promise<'shared' | 'downloaded' | 'cancelled'> {
    if (canShareBlob(blob, a)) {
        try {
            const type = blob.type || a.mediaType;
            const file = new File([blob], a.name, { type });
            await navigator.share({ files: [file], title: a.label || a.name });
            return 'shared';
        } catch (err: any) {
            if (err?.name === 'AbortError') return 'cancelled';
        }
    }
    showBlob(blob, a, true);
    return 'downloaded';
}

/** Opens a file in a new tab (PDFs and images) or saves it (everything else). */
export function showBlob(blob: Blob, a: Pick<Attachment, 'name' | 'mediaType'>, download = false) {
    const typed = blob.type ? blob : new Blob([blob], { type: a.mediaType });
    if (!download && MEDIA_TYPES[a.mediaType]?.inline) {
        // Only PDFs and images open in place; they cannot run script, and the new tab is cut from this one.
        const url = URL.createObjectURL(typed);
        const w = window.open(url, '_blank');
        if (w) { w.opener = null; window.setTimeout(() => URL.revokeObjectURL(url), 60_000); return; }
        URL.revokeObjectURL(url);
    }
    downloadBlob(typed, a.name);
}

export const formatBytes = (n: number) => n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
