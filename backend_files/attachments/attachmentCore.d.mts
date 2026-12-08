export type AttachmentKind = 'trip' | 'activity' | 'journal';
export declare const ENTITY_KINDS: readonly AttachmentKind[];
export declare const ATTACHMENT_ID: RegExp;
export declare const LIMITS: Readonly<{ fileBytes: number; ownerBytes: number; perEntity: number; name: number; label: number; itemId: number }>;
export declare const MEDIA_TYPES: Readonly<Record<string, { label: string; inline: boolean; ext: string }>>;
export declare const ALLOWED_BY_KIND: Readonly<Record<AttachmentKind, string[]>>;
export declare function sniffType(buf: Uint8Array, name?: string): string | null;
export declare function safeName(name: string, mediaType: string): string;
export declare function readUpload(q: Record<string, unknown>): { kind: AttachmentKind; entityId: string; itemId: string | null; label: string | null; name: string; error?: undefined } | { error: string };
export declare function typeProblem(kind: AttachmentKind, mediaType: string | null): string | null;
export declare function storageKeyFor(id: string): string;
export interface Attachment { id: string; kind: AttachmentKind; entityId: string; itemId: string | null; label: string | null; name: string; mediaType: string; typeLabel: string; bytes: number; sha256: string; createdAt: string }
export declare function publicRecord(r: object): Attachment;
