export declare const API_VERSION: number;
export declare const API_PREFIX: string;
export declare const TOKEN_PREFIX: string;
export declare const TOKEN_PATTERN: RegExp;
export declare const TOKEN_LIMITS: Readonly<{ nameLength: number; activePerUser: number; expiryDays: number[]; defaultExpiryDays: number }>;

export type ApiScope = 'trips:read' | 'trips:write' | 'flights:read' | 'places:read' | 'places:write' | 'visits:read' | 'visits:write' | 'activities:read';
export interface ApiScopeInfo { id: ApiScope; label: string; description: string }
export declare const API_SCOPES: readonly ApiScopeInfo[];
export declare const SCOPE_IDS: readonly ApiScope[];

export interface ScopeRule { method: string; path: string; scope: ApiScope | null; re: RegExp }
export declare const SCOPE_RULES: readonly ScopeRule[];

export declare function canonicalApiPath(path: string): string;
export declare function tokenAccess(method: string, path: string): { allowed: boolean; scope: ApiScope | null };
export declare function hasScope(scopes: readonly string[] | undefined, scope: ApiScope | null): boolean;
export declare function tokenRequestProblem(body: unknown): string | null;

/** A personal API token as the API lists it; the secret itself is shown once, at creation. */
export interface ApiTokenInfo {
    id: string;
    name: string;
    /** First characters of the secret, to tell tokens apart (`wgt_abcd`). */
    prefix: string;
    scopes: ApiScope[];
    createdAt: string;
    expiresAt: string;
    revokedAt?: string | null;
    lastUsedAt?: string | null;
}
export type ApiTokenState = 'active' | 'expired' | 'revoked';
export declare function tokenState(token: Pick<ApiTokenInfo, 'expiresAt' | 'revokedAt'> | null | undefined, now?: number): ApiTokenState;

export type ModuleId = 'activities' | 'studio' | 'map';
export interface ModuleInfo {
    id: ModuleId;
    label: string;
    /** The page it adds to the menu. */
    path: string;
    description: string;
    requires: ModuleId[];
    routes: string[];
    writeAllowed: Array<{ method: string; path: string }>;
}
export declare const MODULES: readonly ModuleInfo[];
export declare const MODULE_IDS: readonly ModuleId[];
export declare function disabledModules(settings: { modules?: { disabled?: unknown } } | null | undefined): ModuleId[];
export declare function isModuleEnabled(settings: { modules?: { disabled?: unknown } } | null | undefined, id: ModuleId): boolean;
export declare function moduleForWrite(method: string, path: string, registry?: readonly ModuleInfo[]): ModuleId | null;
export declare function modulesProblem(value: unknown, registry?: readonly ModuleInfo[]): string | null;
