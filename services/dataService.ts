
import { parseFeedOptions, type FeedOptions } from '../utils/icsContext';
import { User, Trip, PublicHoliday, EntitlementType, SavedConfig, WorkspaceSettings, CustomEvent as TripCustomEvent, PackingItem, Carrier, BackupSelectionOptions, RestoreOptions, LeaveEntry, SportActivity, SportActivitySummary, SportActivitySource, SportActivityMapItem, StravaStatus, StravaAppInfo } from '../types';
import { withoutSource } from '../utils/activityMerge';
import { mapTrackOf } from '../utils/activityTrack';
import type { AreaQueue, CityArea } from '../utils/cityMapStyle';
import type { BuildPlace } from '../utils/cityMap';
import { convertTripLeave } from '../utils/leaveEntry';
import { convertLegacyUser, policiesFromTypes } from '../utils/leaveSettings';
import { tripKind } from '../utils/tripKind';
import { isProposed } from '../utils/tripPlan';
import { toast } from './toast';
import { IDB_COLLECTION_KEYS, isIdbAvailable, isIdbKey, idbGetAll, idbPutBatch, idbClear, resetIdbConnection } from './idbStore';
// Geocoding (~100 KB with its place-search tables) is only needed when trips are saved; load it on first
// use so it isn't part of the app's startup bundle (PERF-001).
const getCoordinates = async (query: string, bias?: { lat: number; lon: number }) => (await import('./geocoding')).getCoordinates(query, bias);

const GEO_CACHE_KEY = 'wandergrid_geo_cache_v2';

const DEFAULT_MASTER_LIST: PackingItem[] = [
    { id: 'm1', text: 'Passport / ID', category: 'Documents', isChecked: false },
    { id: 'm2', text: 'Boarding Passes', category: 'Documents', isChecked: false },
    { id: 'm3', text: 'Wallet & Cash', category: 'Misc', isChecked: false },
    { id: 'm4', text: 'Phone Charger', category: 'Electronics', isChecked: false },
    { id: 'm5', text: 'Power Bank', category: 'Electronics', isChecked: false },
    { id: 'm6', text: 'Travel Adapter', category: 'Electronics', isChecked: false },
    { id: 'm7', text: 'Headphones', category: 'Electronics', isChecked: false },
    { id: 'm8', text: 'Toothbrush & Paste', category: 'Toiletries', isChecked: false },
    { id: 'm9', text: 'Deodorant', category: 'Toiletries', isChecked: false },
    { id: 'm10', text: 'Sunscreen', category: 'Health', isChecked: false },
    { id: 'm11', text: 'Medication', category: 'Health', isChecked: false },
    { id: 'm12', text: 'Underwear', category: 'Clothing', isChecked: false },
    { id: 'm13', text: 'Socks', category: 'Clothing', isChecked: false },
    { id: 'm14', text: 'T-Shirts', category: 'Clothing', isChecked: false },
    { id: 'm15', text: 'Pajamas', category: 'Clothing', isChecked: false },
    { id: 'm16', text: 'Jacket / Hoodie', category: 'Clothing', isChecked: false },
    { id: 'm17', text: 'Sunglasses', category: 'Misc', isChecked: false },
];

const DEFAULT_WORKSPACE_SETTINGS: WorkspaceSettings = {
  orgName: 'WanderGrid Workspace',
  currency: 'USD',
  dateFormat: 'ddd D MMM, YYYY',
  autoSync: false,
  theme: 'dark',
  workingDays: [1, 2, 3, 4, 5],
  aviationStackApiKey: '',
  aeroDataBoxApiKey: '',
  aeroDataBoxEndpoint: 'rapidapi',
  openAipApiKey: '',
  brandfetchApiKey: '',
  mapboxAccessToken: '',
  masterPackingList: DEFAULT_MASTER_LIST,
  carriers: [],
  defaultTravelClass: 'Economy',
  defaultStartingAirport: '',
  defaultBasemapLight: 'liberty',
  defaultBasemapDark: 'citylights'
};

export interface ImportState {
    status: string;
    progress: number;
    isActive: boolean;
}

// --- Resilient Client Storage Helper ---
export const safeStorage = {
  getItem: (key: string): string | null => {
    try {
      return typeof localStorage !== 'undefined' ? localStorage.getItem(key) : null;
    } catch (e) {
      console.warn(`[STORAGE] Failed to read ${key}:`, e);
      return null;
    }
  },
  setItem: (key: string, value: string): boolean => {
    try {
      if (typeof localStorage === 'undefined') return false;
      localStorage.setItem(key, value);
      return true;
    } catch (e) {
      console.warn(`[STORAGE] Failed to write ${key} (possible quota exceeded):`, e);
      try {
        // Evict every regenerable cache (geo, routing, dashboard) — never primary data collections
        const REGENERABLE = /^wandergrid_(dashboard_cache|geo_cache|overland_routes|multimodal_routes|coord)/;
        for (let i = localStorage.length - 1; i >= 0; i--) {
          const k = localStorage.key(i);
          if (k && k !== key && REGENERABLE.test(k)) localStorage.removeItem(k);
        }
        localStorage.setItem(key, value);
        return true;
      } catch (retryErr) {
        console.error(`[STORAGE] Critical storage quota failure for ${key}:`, retryErr);
        return false;
      }
    }
  },
  removeItem: (key: string): void => {
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(key);
    } catch (e) {}
  }
};

// --- In-Memory Document Cache with Debounced Disk Sync (Performance Optimization) ---
const memoryCache: Record<string, any> = {};
const pendingWrites: Map<string, any> = new Map();
let writeDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let hydrationPromise: Promise<void> | null = null;

/**
 * Hydrates in-memory collection cache from IndexedDB and migrates any legacy localStorage
 * collections into IndexedDB once, reclaiming localStorage quota. No-op when IndexedDB is unavailable.
 */
export function hydrateLocalStore(): Promise<void> {
  if (!isIdbAvailable()) return Promise.resolve();
  if (!hydrationPromise) {
    hydrationPromise = (async () => {
      try {
        const idbEntries = await idbGetAll();
        for (const [k, v] of Object.entries(idbEntries)) {
          if (!pendingWrites.has(k) && v !== null && v !== undefined) {
            memoryCache[k] = v;
          }
        }
        const toMigrate: Array<[string, unknown]> = [];
        for (const k of IDB_COLLECTION_KEYS) {
          if (Object.prototype.hasOwnProperty.call(idbEntries, k)) continue;
          const raw = safeStorage.getItem(k);
          if (!raw) continue;
          try {
            const parsed = JSON.parse(raw);
            if (parsed !== null && parsed !== undefined) {
              if (!pendingWrites.has(k) && !(k in memoryCache)) {
                memoryCache[k] = parsed;
              }
              toMigrate.push([k, parsed]);
            }
          } catch (e) {
            console.warn(`[STORAGE] Failed to migrate legacy ${k}:`, e);
          }
        }
        if (toMigrate.length > 0) {
          const ok = await idbPutBatch(toMigrate);
          if (ok) {
            for (const [k] of toMigrate) {
              safeStorage.removeItem(k);
            }
          }
        }
      } catch (e) {
        console.warn('[STORAGE] IndexedDB hydration failed, falling back to localStorage:', e);
      }
    })();
  }
  return hydrationPromise;
}

function drainPendingWrites(): { idbEntries: Array<[string, unknown]>; lsEntries: Array<[string, unknown]> } {
  const idbEntries: Array<[string, unknown]> = [];
  const lsEntries: Array<[string, unknown]> = [];
  const useIdb = isIdbAvailable();
  pendingWrites.forEach((value, storageKey) => {
    if (useIdb && isIdbKey(storageKey)) {
      idbEntries.push([storageKey, value]);
    } else {
      lsEntries.push([storageKey, value]);
    }
  });
  pendingWrites.clear();
  return { idbEntries, lsEntries };
}

export function flushPendingStorageWrites() {
  if (pendingWrites.size === 0) return;
  const { idbEntries, lsEntries } = drainPendingWrites();
  for (const [storageKey, value] of lsEntries) {
    try {
      safeStorage.setItem(storageKey, JSON.stringify(value));
    } catch (e) {
      console.warn(`[STORAGE] Cache flush failure for ${storageKey}:`, e);
    }
  }
  if (idbEntries.length > 0) {
    void idbPutBatch(idbEntries).then(ok => {
      if (!ok) {
        for (const [storageKey, value] of idbEntries) {
          try { safeStorage.setItem(storageKey, JSON.stringify(value)); } catch {}
        }
      }
    });
  }
}

export async function flushPendingStorageWritesAsync(): Promise<boolean> {
  if (pendingWrites.size === 0) return true;
  const { idbEntries, lsEntries } = drainPendingWrites();
  let allOk = true;
  for (const [storageKey, value] of lsEntries) {
    try {
      if (!safeStorage.setItem(storageKey, JSON.stringify(value))) allOk = false;
    } catch (e) {
      console.warn(`[STORAGE] Cache flush failure for ${storageKey}:`, e);
      allOk = false;
    }
  }
  if (idbEntries.length > 0) {
    const idbOk = await idbPutBatch(idbEntries);
    if (!idbOk) {
      allOk = false;
      for (const [storageKey, value] of idbEntries) {
        try { safeStorage.setItem(storageKey, JSON.stringify(value)); } catch {}
      }
    }
  }
  return allOk;
}

export function clearMemoryCache() {
  if (writeDebounceTimer) {
    clearTimeout(writeDebounceTimer);
    writeDebounceTimer = null;
  }
  pendingWrites.clear();
  Object.keys(memoryCache).forEach(k => delete memoryCache[k]);
  hydrationPromise = null;
  resetIdbConnection();
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', flushPendingStorageWrites);
  window.addEventListener('pagehide', flushPendingStorageWrites);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      flushPendingStorageWrites();
    }
  });
  window.addEventListener('storage', (e) => {
    if (e.key && e.key.startsWith('wandergrid_')) {
      delete memoryCache[e.key];
      try {
        window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { key: e.key } }));
      } catch (err) {}
    }
  });
}

function getCachedStorage<T>(storageKey: string, defaultValue: T): T {
  if (storageKey in memoryCache) {
    const cached = memoryCache[storageKey];
    if (cached !== null && cached !== undefined) {
      return cached as T;
    }
  }
  const raw = safeStorage.getItem(storageKey);
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (parsed !== null && parsed !== undefined) {
        memoryCache[storageKey] = parsed;
        return parsed as T;
      }
    } catch (e) {
      console.warn(`[STORAGE] Parse error for ${storageKey}, resetting:`, e);
    }
  }
  memoryCache[storageKey] = defaultValue;
  return defaultValue;
}

function setCachedStorage<T>(storageKey: string, value: T, immediate = false) {
  memoryCache[storageKey] = value;
  pendingWrites.set(storageKey, value);

  if (immediate) {
    flushPendingStorageWrites();
    return;
  }

  if (writeDebounceTimer) {
    clearTimeout(writeDebounceTimer);
  }
  writeDebounceTimer = setTimeout(() => {
    flushPendingStorageWrites();
    writeDebounceTimer = null;
  }, 100);
}

// A local flight move spans two storage keys. Commit the destination before removing any source.
const ADOPTION_JOURNAL = 'wandergrid_pending_flight_adoption';
type LocalFlightRecord = { id: string; version?: number };

function localRecords<T>(key: string): T[] {
  return pendingWrites.get(key) ?? memoryCache[key] ?? JSON.parse(localStorage.getItem(key) || '[]');
}

function persistRecords(key: string, records: unknown[], action = 'the flight move') {
  if (!isIdbAvailable()) {
    if (!safeStorage.setItem(key, JSON.stringify(records))) throw new Error(`Unable to save ${action} on this device. Free some space and retry.`);
  } else {
    void idbPutBatch([[key, records]]).then(ok => {
      if (!ok) safeStorage.setItem(key, JSON.stringify(records));
    });
  }
  memoryCache[key] = records;
  pendingWrites.delete(key);
}

function finishLocalAdoption() {
  const raw = localStorage.getItem(ADOPTION_JOURNAL);
  if (!raw) return;
  const { tripId, adoptionId, flightIds } = JSON.parse(raw);
  const target = localRecords<Trip>('wandergrid_trips').find(t => t.id === tripId);
  if (target && target.flightAdoptionId === adoptionId) {
    const ids = new Set(flightIds);
    const adopted = new Set(target.transports?.map(leg => leg.id));
    const flights = localRecords<LocalFlightRecord>('wandergrid_flights');
    persistRecords('wandergrid_flights', flights.filter(f => !ids.has(f.id) || !adopted.has(f.id)));
  }
  localStorage.removeItem(ADOPTION_JOURNAL);
}

function withAdoptionLock<T>(run: () => T): Promise<T> {
  return navigator.locks ? navigator.locks.request(ADOPTION_JOURNAL, run) : Promise.resolve().then(run);
}

// --- Browser Security Hashing helpers (Standard Web Crypto API) ---
export async function hashPasswordInBrowser(password: string, saltHex?: string): Promise<string> {
  const isSecureContextAvailable = typeof window !== 'undefined' && 
                                   window.crypto && 
                                   window.crypto.subtle && 
                                   typeof window.crypto.subtle.digest === 'function';

  if (!isSecureContextAvailable) {
    throw new Error("[SECURITY] Web Crypto subtle digest API is unavailable in this environment.");
  }

  const encoder = new TextEncoder();
  const passwordBuffer = encoder.encode(password);
  
  let salt: Uint8Array;
  if (saltHex) {
    const hex = saltHex.match(/.{1,2}/g)?.map(byte => parseInt(byte, 16)) || [];
    salt = new Uint8Array(hex);
  } else {
    salt = window.crypto.getRandomValues(new Uint8Array(16));
  }
  
  const currentSaltHex = Array.from(salt).map(b => b.toString(16).padStart(2, '0')).join('');

  const combined = new Uint8Array(salt.length + passwordBuffer.length);
  combined.set(salt);
  combined.set(passwordBuffer, salt.length);
  
  const hashBuffer = await window.crypto.subtle.digest('SHA-256', combined);
  const hashHex = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2, '0')).join('');
  
  return `${currentSaltHex}:${hashHex}`;
}

export async function verifyPasswordInBrowser(password: string, storedHash: string): Promise<boolean> {
  if (!storedHash) return false;
  if (!storedHash.includes(':')) {
    // Backwards compatibility for plain text fallback
    return password === storedHash;
  }
  const [saltHex, originalHash] = storedHash.split(':');
  const newHashAndSalt = await hashPasswordInBrowser(password, saltHex);
  const [, newHash] = newHashAndSalt.split(':');
  return originalHash === newHash;
}

// --- Recursive Sensitive Credential Redaction for Backup Exports ---
// Redacts ONLY user authentication passwords, preserving all API keys, tokens, settings, and configs
export function removeSensitiveData(obj: any): any {
  if (!obj || typeof obj !== 'object') {
    return obj;
  }
  
  if (Array.isArray(obj)) {
    return obj.map(removeSensitiveData);
  }
  
  const cleaned: any = {};
  for (const [key, val] of Object.entries(obj)) {
    const lowerKey = key.toLowerCase();
    if (lowerKey === 'password') {
      continue;
    }
    cleaned[key] = removeSensitiveData(val);
  }
  return cleaned;
}

// Helpers for categorizing trips in backup and restore
export const isTripRoad = (t: any): boolean => {
  if (!t) return false;
  if (t.icon === '🚗') return true;
  if (t.locations && t.locations.length > 1) return true;
  const transports = t.transports || [];
  return transports.some((tr: any) => tr.mode && tr.mode !== 'Flight');
};

export const isTripAir = (t: any): boolean => {
  if (!t) return false;
  if (tripKind(t) === 'bundle' || t.icon === '✈️') return true;
  const transports = t.transports || [];
  if (transports.length === 0) return true;
  return transports.some((tr: any) => !tr.mode || tr.mode === 'Flight');
};

// API collections touched by a mutating request to `endpoint` (used to scope refetches).
const collectionsForEndpoint = (endpoint: string): string[] => {
  const first = endpoint.replace(/^\//, '').split(/[/?]/)[0];
  if (first === 'batch') return ['trips', 'flights', 'leave'];
  if (first === 'restore' || first === 'wipe' || first === 'auth') return [];
  return first ? [first] : [];
};

class DataService {
  private _importState: ImportState = { status: '', progress: 0, isActive: false };
  private _importListeners: ((state: ImportState) => void)[] = [];
  // Dev-only explicit local mode (VITE_LOCAL_MODE=true): all data lives in this browser's localStorage.
  // Without it, dev talks to the API exactly like production and never switches silently (REL-013).
  private _useApi: boolean = !(!import.meta.env.PROD && import.meta.env.VITE_LOCAL_MODE === 'true'); 
  private _isSynced: boolean = false;

  constructor() {
      try {
          localStorage.removeItem('wandergrid_api_status');
      } catch (e) {}
  }

  async login(email: string, pass: string): Promise<User | null> {
    this.settingsCache = null;
    const isProd = import.meta.env.PROD;
    if (this._useApi || isProd) {
        try {
            const response = await this.fetch<any>('/auth/login', {
                method: 'POST',
                body: JSON.stringify({ email, password: pass })
            });
            if (response && response.token) {
                localStorage.setItem('wandergrid_session_token', response.token);
                void import('./airportIndex').then(m => m.loadAirportIndex()).catch(() => {});
                void import('./carrierIndex').then(m => m.loadCarrierIndex()).catch(() => {});
                return response.user;
            }
            return response;
        } catch (err: any) {
            if (err && err.status === 401) {
                return null;
            }
            if (isProd || this._useApi) {
                throw err;
            }
            console.warn("Server auth failed, falling back to local fallback in development:", err);
        }
    }
    const users = await this.localFetch<User[]>('/users');
    for (const u of users) {
        if (u.email === email && u.password) {
            const matches = await verifyPasswordInBrowser(pass, u.password);
            if (matches) {
                return u;
            }
        }
    }
    return null;
  }

  /** The signed-in user, validated by the server (null when the session is no longer valid). */
  async getSessionUser(stored: { id?: string; email?: string }): Promise<User | null> {
    const isProd = import.meta.env.PROD;
    if (this._useApi || isProd) {
        try {
            const me = await this.fetch<any>('/auth/me');
            if (me && me.id) return me as User;
        } catch (err: any) {
            if (err?.status === 401) return null;
            if (isProd || this._useApi) throw err;
        }
    }
    const users = await this.localFetch<User[]>('/users');
    return users.find(u => u.id === stored.id || u.email?.toLowerCase().trim() === stored.email?.toLowerCase().trim()) || null;
  }

  async getCalendarFeedToken(): Promise<string> {
    return (await this.fetch<{ token: string }>('/calendar/token')).token;
  }

  /** What the person chose to sync (the "What to sync" panel). On the server it is kept per person; in local mode on this device. */
  async getCalendarFeedOptions(): Promise<FeedOptions> {
    if (!this._useApi) {
      try { return parseFeedOptions(JSON.parse(localStorage.getItem('wandergrid_calendar_feed') || '{}')); } catch { return parseFeedOptions({}); }
    }
    return parseFeedOptions((await this.fetch<{ options: Record<string, unknown> }>('/calendar/prefs')).options);
  }

  async saveCalendarFeedOptions(options: FeedOptions): Promise<void> {
    if (!this._useApi) {
      try { localStorage.setItem('wandergrid_calendar_feed', JSON.stringify(options)); } catch { /* storage unavailable: the choice lasts for this visit */ }
      return;
    }
    await this.fetch('/calendar/prefs', { method: 'PUT', body: JSON.stringify(options) });
  }

  async rotateCalendarFeedToken(): Promise<string> {
    return (await this.fetch<{ token: string }>('/calendar/token/rotate', { method: 'POST' })).token;
  }

  /** Poll a background job (202 + jobId) until it finishes; rejects with the job's error. */
  async waitForJob(jobId: string, timeoutMs = 10 * 60 * 1000, onProgress?: (percent: number) => void): Promise<any> {
    const deadline = Date.now() + timeoutMs;
    let delay = 300;
    let failedPolls = 0;
    while (Date.now() < deadline) {
        const job = await this.fetch<any>(`/jobs/status/${jobId}`).then(result => {
            failedPolls = 0;
            return result;
        }, error => {
            if (++failedPolls >= 3 || (error.status >= 400 && error.status < 500 && error.status !== 429)) throw error;
            return null;
        });
        if (typeof job?.progress === 'number') onProgress?.(job.progress);
        if (job?.status === 'Completed') return job.result;
        if (job?.status === 'Failed') throw new Error(job.error || 'The job failed');
        await new Promise(resolve => setTimeout(resolve, delay));
        delay = Math.min(delay * 1.5, 2000);
    }
    throw new Error('Timed out waiting for the server to finish');
  }

  private async startServerJob(path: '/jobs/refresh' | '/jobs/backup'): Promise<string> {
    const started = await this.fetch<{ jobId?: string }>(path, { method: 'POST' });
    if (!started?.jobId) throw new Error('The server did not start the job');
    return started.jobId;
  }

  /** Starts a background job on the server (POST, answered with 202 and a jobId) and waits for it, reporting progress. */
  async runServerJob(path: '/jobs/refresh' | '/jobs/backup', onProgress?: (percent: number) => void): Promise<any> {
    return this.waitForJob(await this.startServerJob(path), 10 * 60 * 1000, onProgress);
  }

  /** Asks the server whether a stored API key works (admin only). The key itself is never returned. */
  async testApiKey(service: 'aviationstack' | 'aerodatabox' | 'openaip' | 'brandfetch' | 'tripadvisor' | 'google' | 'geoapify' | 'ticketmaster' | 'gemini'): Promise<{ success: boolean; latencyMs: number; message: string }> {
    return this.fetch(`/integrations/test-key/${service}`, { method: 'POST' });
  }

  /**
   * "Auto-Setup & Demo Run" against the API: the server creates (or reuses) a demo account with
   * sample data and returns a session. Returns null when no API is in use (dev localStorage mode).
   */
  async demoLogin(): Promise<User | null> {
    if (!(this._useApi || import.meta.env.PROD)) return null;
    const response = await this.fetch<any>('/auth/demo', { method: 'POST' });
    if (response?.token) {
        localStorage.setItem('wandergrid_session_token', response.token);
        void import('./airportIndex').then(m => m.loadAirportIndex()).catch(() => {});
        void import('./carrierIndex').then(m => m.loadCarrierIndex()).catch(() => {});
        return response.user;
    }
    return null;
  }

  async resetPassword(email: string, code: string, password: string): Promise<void> {
    await this.fetch('/auth/reset-password', { method: 'POST', body: JSON.stringify({ email: email.trim(), code, password }) });
  }

  async createPasswordResetCode(userId: string): Promise<{ code: string; expiresAt: string }> {
    return this.fetch(`/users/${encodeURIComponent(userId)}/reset-code`, { method: 'POST' });
  }

  /** Revoke this session on the server. Uses a bare fetch so a 401 can't re-trigger the sign-out flow. */
  async logout(): Promise<void> {
    this.settingsCache = null;
    this.tripRead = null;
    this.inflightReads.clear();
    const token = localStorage.getItem('wandergrid_session_token');
    if (!token) return;
    try {
        await window.fetch('/api/auth/logout', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
    } catch (e) {}
  }

  /** Which auth screen to show: first-run admin setup, and whether public sign-up is allowed. */
  async getSetupStatus(): Promise<{ needsSetup: boolean; allowSelfRegistration: boolean }> {
    const isProd = import.meta.env.PROD;
    if (this._useApi || isProd) {
        try {
            const status = await this.fetch<any>('/auth/setup-status');
            // In dev the fetch may have fallen back to localStorage, which doesn't know this endpoint.
            if (status && typeof status.needsSetup === 'boolean') {
                return { needsSetup: status.needsSetup, allowSelfRegistration: status.allowSelfRegistration === true };
            }
        } catch (err) {
            if (isProd || this._useApi) throw err;
        }
    }
    const users = await this.localFetch<User[]>('/users');
    return { needsSetup: users.length === 0, allowSelfRegistration: true };
  }

  // The server decides id and role (the first account becomes Admin); `role` only applies to the dev localStorage fallback.
  async register(name: string, email: string, pass: string, role: 'Partner' | 'Admin' = 'Partner'): Promise<User> {
    const cleanEmail = email.trim().toLowerCase();
    const isSetupAdmin = role === 'Admin';
    
    const isProd = import.meta.env.PROD;
    if (this._useApi || isProd) {
        try {
            const userToSend = { name, email: cleanEmail, password: pass };
            const response = await this.fetch<any>('/auth/register', {
                method: 'POST',
                body: JSON.stringify(userToSend)
            });
            if (response && response.token) {
                localStorage.setItem('wandergrid_session_token', response.token);
                void import('./airportIndex').then(m => m.loadAirportIndex()).catch(() => {});
                void import('./carrierIndex').then(m => m.loadCarrierIndex()).catch(() => {});
                return response.user;
            }
            return response;
        } catch (err) {
            if (isProd || this._useApi) {
                throw err;
            }
            console.warn("Server register failed, falling back to local registration in development:", err);
        }
    }

    const hashedPassword = await hashPasswordInBrowser(pass);
    const newUser: User = {
        id: cleanEmail,
        name,
        email: cleanEmail,
        password: hashedPassword,
        role: role,
        leaveBalance: isSetupAdmin ? 30 : 25,
        takenLeave: 0,
        allowance: isSetupAdmin ? 30 : 25,
        lieuBalance: 0,
        activeYears: [new Date().getFullYear(), new Date().getFullYear() + 1, new Date().getFullYear() + 2],
        policies: [],
        holidayConfigIds: []
    };

    const users = await this.localFetch<User[]>('/users');
    const exists = users.find(u => u.email?.toLowerCase().trim() === cleanEmail);
    if (exists) throw new Error("User already exists");

    users.push(newUser);
    localStorage.setItem(`wandergrid_users`, JSON.stringify(users));
    return newUser;
  }

  public getImportState(): ImportState {
      return { ...this._importState };
  }

  public isDatabaseMode(): boolean {
      return this._useApi;
  }

  public subscribeToImport(listener: (state: ImportState) => void): () => void {
      this._importListeners.push(listener);
      listener(this._importState); 
      return () => {
          this._importListeners = this._importListeners.filter(l => l !== listener);
      };
  }

  private updateImportState(status: string, progress: number, isActive: boolean) {
      this._importState = { status, progress, isActive };
      this._importListeners.forEach(listener => listener(this._importState));
  }

  private async syncLocalDataToServer() {
      if (!this._useApi) return;
      
      const key = (k: string) => `wandergrid_${k}`;
      
      try {
          console.log('[Sync] Checking for local data to migrate to database...');
          
          // 1. Sync settings
          const localSettingsStr = localStorage.getItem(key('settings'));
          if (localSettingsStr) {
               const localSettings = JSON.parse(localSettingsStr);
               const remoteSettings = await this.getWorkspaceSettings();
               if (!remoteSettings.aviationStackApiKey && localSettings.aviationStackApiKey) {
                   await this.updateWorkspaceSettings({ ...remoteSettings, ...localSettings });
                   console.log('[Sync] Migrated workspace settings to server.');
               }
          }

          // 2. Collections to sync
          const collections = [
              { route: '/users', storage: 'users' },
              { route: '/trips', storage: 'trips' },
              { route: '/events', storage: 'events' },
              { route: '/entitlements', storage: 'entitlements' },
              { route: '/configs', storage: 'configs' },
              { route: '/flights', storage: 'flights' },
              { route: '/visited', storage: 'visited' },
              { route: '/leave', storage: 'leave' },
              { route: '/activities', storage: 'activities' }
          ];

          for (const col of collections) {
              const localItemsStr = localStorage.getItem(key(col.storage));
              if (localItemsStr) {
                  const localItems = JSON.parse(localItemsStr);
                  if (Array.isArray(localItems) && localItems.length > 0) {
                      console.log(`[Sync] Found ${localItems.length} local ${col.storage} items. Checking server...`);
                      const remoteItems = await this.fetch<any[]>(col.route);
                      const remoteIds = new Set(remoteItems.map(item => item.id));

                      let migratedCount = 0;
                      for (const item of localItems) {
                          if (item && item.id && !remoteIds.has(item.id)) {
                              await this.fetch(col.route, {
                                  method: 'POST',
                                  body: JSON.stringify(item)
                              });
                              migratedCount++;
                          }
                      }
                      
                      if (migratedCount > 0) {
                          console.log(`[Sync] Successfully migrated ${migratedCount} ${col.storage} to server database.`);
                      }
                  }
              }
          }
          console.log('[Sync] Local-to-server data migration completed.');
      } catch (err) {
          console.error('[Sync] Error migrating local-only data to database:', err);
      }
  }

  /** GETs in flight, by endpoint: pages that ask for the same collection at once share one request (audit F-08). */
  private inflightReads = new Map<string, Promise<unknown>>();
  private tripRead: { token: string; expiresAt: number; data: unknown } | null = null;

  /**
   * Workspace settings are read by most pages, so the last answer is kept for a short while instead of being
   * fetched on every page change (audit F-08). Any write, sign-in or sign-out drops it; a change made by another
   * admin shows up within SETTINGS_TTL_MS.
   */
  private settingsCache: { value: WorkspaceSettings; at: number } | null = null;
  static readonly SETTINGS_TTL_MS = 30_000;

  private async fetch<T>(endpoint: string, options?: RequestInit): Promise<T> {
      const method = (options?.method || 'GET').toUpperCase();
      if (method !== 'GET' || options?.signal) {
          // A write makes any read already in flight stale, so the next read must go to the server again.
          if (method !== 'GET') {
              this.inflightReads.clear();
              this.settingsCache = null;
              this.tripRead = null;
          }
          return this.fetchOnce<T>(endpoint, options);
      }
      const token = this._useApi ? safeStorage.getItem('wandergrid_session_token') : null;
      // Dashboard, Atlas and Calendar share this short-lived read of the same authenticated collection.
      const cacheTrips = endpoint === '/trips' && token;
      const cachedTrips = this.tripRead;
      if (cacheTrips && cachedTrips?.token === token && cachedTrips.expiresAt > Date.now()) {
          return structuredClone(cachedTrips.data) as T;
      }
      const key = JSON.stringify([token, endpoint]);
      let pending = this.inflightReads.get(key) as Promise<T> | undefined;
      if (!pending) {
          pending = this.fetchOnce<T>(endpoint, options).then(result => {
              if (cacheTrips && this.inflightReads.get(key) === pending &&
                  token === safeStorage.getItem('wandergrid_session_token')) {
                  this.tripRead = { token, data: result, expiresAt: Date.now() + 5000 };
              }
              return result;
          }).finally(() => {
              if (this.inflightReads.get(key) === pending) this.inflightReads.delete(key);
          });
          this.inflightReads.set(key, pending);
      }
      // Each caller gets its own copy, so one view changing its list cannot change another's.
      return pending.then(result => (result !== null && typeof result === 'object' ? structuredClone(result) : result));
  }

  private async fetchOnce<T>(endpoint: string, options?: RequestInit): Promise<T> {
      const isProd = import.meta.env.PROD;
      
      if (isProd) {
          this._useApi = true;
      }

      if (!this._useApi) {
          return this.localFetch<T>(endpoint, options);
      }

      const maxRetries = 3;
      let attempt = 0;
      const isIdempotent = (options?.method || 'GET').toUpperCase() !== 'POST';
      let delay = 1000; // Initial delay of 1 second

      while (true) {
          attempt++;
          try {
              // Generous timeout (10 seconds) to tolerate database query latencies or cold starts on Cloud Run
              const controller = new AbortController();
              const timeoutId = setTimeout(() => controller.abort(), 10000);

              const token = localStorage.getItem('wandergrid_session_token');
              const customHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
              if (token) {
                  customHeaders['Authorization'] = `Bearer ${token}`;
              }

              const res = await window.fetch(`/api${endpoint}`, {
                  signal: controller.signal,
                  ...options,
                  headers: {
                      ...customHeaders,
                      ...(options?.headers || {})
                  }
              });
              
              clearTimeout(timeoutId);
              
              if (!res.ok) {
                  if (res.status === 404) throw Object.assign(new Error("API Route Not Found"), { status: 404 });
                  // 401 = missing/invalid session -> sign out. 403 = signed in but not allowed -> plain error.
                  if (res.status === 401) {
                      try {
                          window.dispatchEvent(new CustomEvent('wandergrid-unauthorized'));
                          window.dispatchEvent(new CustomEvent('wandergrid:unauthorized'));
                      } catch (evErr) {
                          console.warn("Could not dispatch unauthorized event:", evErr);
                      }
                      const errObj = new Error("Unauthorized");
                      (errObj as any).status = res.status;
                      throw errObj;
                  }
                  
                  // For 5xx server issues, retry idempotent requests unless we hit maxRetries
                  if (res.status >= 500 && isIdempotent && attempt < maxRetries) {
                      console.warn(`Attempt ${attempt} failed with status ${res.status}. Retrying in ${delay}ms...`);
                      await new Promise(resolve => setTimeout(resolve, delay));
                      delay *= 2; // exponential backoff
                      continue;
                  }
                  
                  let serverMessage = '';
                  try { serverMessage = (await res.json())?.error || ''; } catch (parseErr) {}
                  const apiErr = new Error(serverMessage || `API Error: ${res.statusText}`);
                  (apiErr as any).status = res.status;
                  throw apiErr;
              }

              const contentType = res.headers.get('content-type') || '';
              if (contentType.includes('text/html')) {
                  throw new Error("API Route Not Found (HTML fallback)");
              }

              const result = await res.json();
              const isMutation = options?.method && ['POST', 'PUT', 'PATCH', 'DELETE'].includes(options.method.toUpperCase());
              if (isMutation && this.quietDepth === 0) {
                  try {
                      // Tell listeners which collections changed so unrelated views don't refetch (PERF-008).
                      window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: collectionsForEndpoint(endpoint) } }));
                  } catch (evErr) {}
              }
              return result;
          } catch (e: any) {
              const isAbortError = e.name === 'AbortError';
              const isNetworkError = e instanceof TypeError || e.message === 'Failed to fetch';
              
              // Only retry idempotent requests on network errors or timeout aborts. A POST that timed
              // out may still be running on the server; re-sending it could apply it twice.
              if ((isAbortError || isNetworkError) && isIdempotent && attempt < maxRetries) {
                  console.warn(`Attempt ${attempt} network/timeout failed. Retrying in ${delay}ms...`, e);
                  await new Promise(resolve => setTimeout(resolve, delay));
                  delay *= 2; // exponential backoff
                  continue;
              }
              
              console.warn(`Backend unavailable (${endpoint}).`, e);
              // Never fall back to localStorage mid-session: surface the problem instead.
              if (isNetworkError) throw new Error("Can't reach the WanderGrid server. Check your connection and try again.");
              if (isAbortError) throw new Error('The server took too long to respond. Please try again.');
              throw e;
          }
      }
  }

  private async localFetch<T>(endpoint: string, options?: RequestInit): Promise<T> {
      await hydrateLocalStore();
      const method = options?.method || 'GET';
      const body = options?.body ? JSON.parse(options.body as string) : null;
      const key = (k: string) => `wandergrid_${k}`;
      
      if (/^\/(trips|flights)(\/|$)/.test(endpoint) && localStorage.getItem(ADOPTION_JOURNAL)) {
          await withAdoptionLock(finishLocalAdoption);
      }
      if (endpoint === '/settings') {
          if (method === 'GET') {
              const s = getCachedStorage<any>(key('settings'), null);
              return (s ? { ...DEFAULT_WORKSPACE_SETTINGS, ...s } : { ...DEFAULT_WORKSPACE_SETTINGS }) as T;
          }
          if (method === 'PUT') {
              setCachedStorage(key('settings'), body, true);
              try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated')); } catch (e) {}
              return body as T;
          }
      }

      const collections = [
          { route: '/users', storage: 'users' },
          { route: '/trips', storage: 'trips' },
          { route: '/events', storage: 'events' },
          { route: '/entitlements', storage: 'entitlements' },
          { route: '/configs', storage: 'configs' },
          { route: '/flights', storage: 'flights' },
          { route: '/visited', storage: 'visited' },
          { route: '/leave', storage: 'leave' },
          { route: '/activities', storage: 'activities' }
      ];

       for (const col of collections) {
          if (endpoint === col.route) {
              const list = getCachedStorage<any[]>(key(col.storage), []);
              if (method === 'GET') return list as T;
              if (method === 'POST') {
                  const updated = [...list, body];
                  setCachedStorage(key(col.storage), updated);
                  try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated')); } catch (e) {}
                  return body as T;
              }
          }
          if (endpoint.startsWith(`${col.route}/`)) {
              const id = endpoint.split('/')[2];
              const list = getCachedStorage<any[]>(key(col.storage), []);
              if (method === 'PUT') {
                  const idx = list.findIndex((i: any) => i.id === id);
                  const updated = [...list];
                  if (idx >= 0) updated[idx] = body;
                  else updated.push(body); 
                  setCachedStorage(key(col.storage), updated);
                  try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated')); } catch (e) {}
                  return body as T;
              }
              if (method === 'DELETE') {
                  const newList = list.filter((i: any) => i.id !== id);
                  setCachedStorage(key(col.storage), newList);
                  try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated')); } catch (e) {}
                  return { success: true } as unknown as T;
              }
          }
      }

      if (endpoint === '/trips/bulk') {
          if (method === 'POST') {
              const list = getCachedStorage<any[]>(key('trips'), []);
              const updated = [...list];
              const payload = body as any[];
              for (const trip of payload) {
                  const idx = updated.findIndex((i: any) => i.id === trip.id);
                  if (idx >= 0) updated[idx] = trip;
                  else updated.push(trip);
              }
              setCachedStorage(key('trips'), updated);
              try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated')); } catch (e) {}
              return { success: true, count: payload.length } as unknown as T;
          }
      }

      if (endpoint === '/activities/delete' && method === 'POST') {
          const { ids: idList, source } = body as { ids: string[]; source?: SportActivitySource };
          const ids = new Set(idList);
          const list = getCachedStorage<any[]>(key('activities'), []);
          let deleted = 0, kept = 0;
          const next: any[] = [];
          for (const a of list) {
              if (!ids.has(a.id)) { next.push(a); continue; }
              const left = source ? withoutSource(a, source) : null;
              if (left === a) { next.push(a); continue; }
              if (!left || list.some((b: any) => b.id === left.id && b.id !== a.id)) { deleted++; continue; }
              next.push({ ...left, version: (Number(a.version) || 0) + 1 });
              kept++;
          }
          setCachedStorage(key('activities'), next);
          try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: ['activities'] } })); } catch (e) {}
          return { success: true, count: deleted + kept, deleted, kept } as unknown as T;
      }

      if (endpoint === '/activities/bulk' && method === 'POST') {
          const list = getCachedStorage<any[]>(key('activities'), []);
          const byId = new Map(list.map((i: any) => [i.id, i]));
          (body as any[]).forEach(a => byId.set(a.id, { ...byId.get(a.id), ...a, version: (Number(byId.get(a.id)?.version) || 0) + 1 }));
          setCachedStorage(key('activities'), Array.from(byId.values()));
          try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: ['activities'] } })); } catch (e) {}
          return { success: true, count: (body as any[]).length, versions: {} } as unknown as T;
      }

      if (endpoint === '/leave/bulk' && method === 'POST') {
          const list = getCachedStorage<any[]>(key('leave'), []);
          const byId = new Map(list.map((i: any) => [i.id, i]));
          (body as any[]).forEach(e => byId.set(e.id, e));
          setCachedStorage(key('leave'), Array.from(byId.values()));
          try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: ['leave'] } })); } catch (e) {}
          return { success: true, count: (body as any[]).length, versions: {} } as unknown as T;
      }

      if (endpoint === '/flights/bulk') {
          if (method === 'POST') {
              const list = getCachedStorage<any[]>(key('flights'), []);
              const updated = [...list];
              const payload = body as any[];
              for (const flight of payload) {
                  const idx = updated.findIndex((i: any) => i.id === flight.id);
                  if (idx >= 0) updated[idx] = flight;
                  else updated.push(flight);
              }
              setCachedStorage(key('flights'), updated);
              try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated')); } catch (e) {}
              return { success: true, count: payload.length } as unknown as T;
          }
      }

      if (endpoint === '/visited/merge' && method === 'POST') {
          const { upserts = [], deleteIds = [] } = (body || {}) as { upserts?: any[]; deleteIds?: string[] };
          const list = getCachedStorage<any[]>(key('visited'), []);
          const gone = new Set<string>(deleteIds);
          upserts.forEach(u => gone.delete(u.id));
          const byId = new Map(upserts.map(u => [u.id, u]));
          const seen = new Set<string>();
          // One pass and one storage write for the whole step, whatever its size.
          const updated = list.filter((i: any) => !gone.has(i.id)).map((i: any) => { seen.add(i.id); return byId.get(i.id) || i; });
          upserts.forEach(u => { if (!seen.has(u.id)) updated.push(u); });
          setCachedStorage(key('visited'), updated);
          if (this.quietDepth === 0) { try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: ['visited'] } })); } catch (e) {} }
          return { success: true, upserted: upserts.length, deleted: deleteIds.length, versions: {} } as unknown as T;
      }

      if (endpoint === '/visited/bulk') {
          if (method === 'POST') {
              const list = getCachedStorage<any[]>(key('visited'), []);
              const updated = [...list];
              const payload = body as any[];
              for (const item of payload) {
                  const idx = updated.findIndex((i: any) => i.id === item.id);
                  if (idx >= 0) updated[idx] = item;
                  else updated.push(item);
              }
              setCachedStorage(key('visited'), updated);
              try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated')); } catch (e) {}
              return { success: true, count: payload.length } as unknown as T;
          }
      }

      if (endpoint === '/backup') {
          const backup: any = { workspaceSettings: {} };
          collections.forEach(c => backup[c.storage] = getCachedStorage<any[]>(key(c.storage), []));
          const s = getCachedStorage<any>(key('settings'), DEFAULT_WORKSPACE_SETTINGS);
          backup.workspaceSettings = s || DEFAULT_WORKSPACE_SETTINGS;
          const cleanBackup = removeSensitiveData(backup);
          return cleanBackup as T;
      }

      if (endpoint === '/restore' && method === 'POST') {
          const rawBody = (body || {}) as any;
          const data = (rawBody.data && typeof rawBody.data === 'object') ? rawBody.data : rawBody;
          const restoreOptions = rawBody.restoreOptions || data.restoreOptions || {};
          const mode = restoreOptions.mode === 'merge' ? 'merge' : 'replace';
          const selected = restoreOptions.selectedCategories || {
              flights: true,
              roadTrips: true,
              visited: true,
              settings: true,
              users: true,
              calendar: true
          };

          const currentUserId = restoreOptions.currentUserId;
          const currentUserEmail = (restoreOptions.currentUserEmail || '').toLowerCase().trim();
          const sessionUserObj = restoreOptions.currentUser || null;

          // 1. Users
          if (selected.users !== false && data.users && Array.isArray(data.users)) {
              const keyName = key('users');
              const existingList = getCachedStorage<any[]>(keyName, []);
              const existingMap = new Map((Array.isArray(existingList) ? existingList : []).map((item: any) => [item.id, item]));
              
              let activeUserRecord: any = null;
              for (const u of existingList) {
                  if (u.id === currentUserId || (u.email && u.email.toLowerCase().trim() === currentUserEmail)) {
                      activeUserRecord = u;
                      break;
                  }
              }
              if (!activeUserRecord && sessionUserObj) {
                  activeUserRecord = sessionUserObj;
              }

              if (mode === 'replace') {
                  let sessionUserInserted = false;
                  const newList = data.users.map((item: any) => {
                      const existingUser: any = existingMap.get(item.id);
                      // Never invent a shared default password for restored users (SEC-005).
                      if (!item.password && existingUser?.password) {
                          item = { ...item, password: existingUser.password };
                      }
                      if (item.id === currentUserId || (item.email && item.email.toLowerCase().trim() === currentUserEmail)) {
                          sessionUserInserted = true;
                      }
                      return item;
                  });
                  const isDemoUser = (currentUserEmail === 'admin@wandergrid.app');
                  if (!sessionUserInserted && activeUserRecord && !isDemoUser) {
                      newList.push(activeUserRecord);
                  }
                  setCachedStorage(keyName, newList, false);

                  const primaryUser = newList.find((u: any) => (u.role || '').toLowerCase() === 'admin') || newList[0];
                  if (primaryUser) {
                      safeStorage.setItem('wandergrid_session_user', JSON.stringify(primaryUser));
                      safeStorage.removeItem('wandergrid_session_token');
                  }
              } else {
                  const isDemoUser = (currentUserEmail === 'admin@wandergrid.app');
                  const mergedMap = new Map(existingMap);
                  for (const item of data.users) {
                      const existingUser: any = existingMap.get(item.id);
                      const merged = existingUser ? { ...existingUser, ...item } : item;
                      if (!merged.password && existingUser?.password) {
                          merged.password = existingUser.password;
                      }
                      mergedMap.set(item.id, merged);
                  }
                  if (activeUserRecord && !mergedMap.has(activeUserRecord.id) && !isDemoUser) {
                      mergedMap.set(activeUserRecord.id, activeUserRecord);
                  }
                  const nextUsers = Array.from(mergedMap.values());
                  setCachedStorage(keyName, nextUsers, false);

                  if (isDemoUser && data.users.length > 0) {
                      const primaryUser = data.users.find((u: any) => (u.role || '').toLowerCase() === 'admin') || data.users[0];
                      if (primaryUser) {
                          safeStorage.setItem('wandergrid_session_user', JSON.stringify(primaryUser));
                          safeStorage.removeItem('wandergrid_session_token');
                      }
                  }
              }
          }

          // 2. Trips
          if ((selected.flights !== false || selected.roadTrips !== false) && data.trips && Array.isArray(data.trips)) {
              const keyName = key('trips');
              const existingTrips = getCachedStorage<any[]>(keyName, []);
              const existingTripsMap = new Map((Array.isArray(existingTrips) ? existingTrips : []).map((t: any) => [t.id, t]));

              const incomingTrips = data.trips.filter((t: any) => {
                  const road = isTripRoad(t);
                  const air = isTripAir(t);
                  if (selected.roadTrips && selected.flights) return true;
                  if (selected.roadTrips && road) return true;
                  if (selected.flights && air) return true;
                  return false;
              });

              if (mode === 'replace') {
                  const tripsToKeep = new Map<string, any>();
                  if (!selected.roadTrips) {
                      existingTrips.forEach((t: any) => { if (isTripRoad(t)) tripsToKeep.set(t.id, t); });
                  }
                  if (!selected.flights) {
                      existingTrips.forEach((t: any) => { if (isTripAir(t) && !isTripRoad(t)) tripsToKeep.set(t.id, t); });
                  }
                  incomingTrips.forEach((t: any) => tripsToKeep.set(t.id, t));
                  setCachedStorage(keyName, Array.from(tripsToKeep.values()), false);
              } else {
                  const mergedMap = new Map(existingTripsMap);
                  for (const t of incomingTrips) {
                      const existing = existingTripsMap.get(t.id);
                      mergedMap.set(t.id, existing ? { ...existing, ...t } : t);
                  }
                  setCachedStorage(keyName, Array.from(mergedMap.values()), false);
              }
          }

          // 3. Flights (Independent transports)
          if ((selected.flights !== false || selected.roadTrips !== false) && data.flights && Array.isArray(data.flights)) {
              const keyName = key('flights');
              const existingFlights = getCachedStorage<any[]>(keyName, []);
              const existingFlightsMap = new Map((Array.isArray(existingFlights) ? existingFlights : []).map((f: any) => [f.id, f]));

              const incomingFlights = data.flights.filter((f: any) => {
                  const isAir = !f.mode || f.mode === 'Flight';
                  if (selected.flights && isAir) return true;
                  if (selected.roadTrips && !isAir) return true;
                  return false;
              });

              if (mode === 'replace') {
                  const flightsToKeep = new Map<string, any>();
                  if (!selected.flights) {
                      existingFlights.forEach((f: any) => { if (!f.mode || f.mode === 'Flight') flightsToKeep.set(f.id, f); });
                  }
                  if (!selected.roadTrips) {
                      existingFlights.forEach((f: any) => { if (f.mode && f.mode !== 'Flight') flightsToKeep.set(f.id, f); });
                  }
                  incomingFlights.forEach((f: any) => flightsToKeep.set(f.id, f));
                  setCachedStorage(keyName, Array.from(flightsToKeep.values()), false);
              } else {
                  const mergedMap = new Map(existingFlightsMap);
                  for (const f of incomingFlights) {
                      const existing = existingFlightsMap.get(f.id);
                      mergedMap.set(f.id, existing ? { ...existing, ...f } : f);
                  }
                  setCachedStorage(keyName, Array.from(mergedMap.values()), false);
              }
          }

          // 4. Visited
          if (selected.visited !== false && data.visited && Array.isArray(data.visited)) {
              const keyName = key('visited');
              if (mode === 'replace') {
                  setCachedStorage(keyName, data.visited, false);
              } else {
                  const existingVisited = getCachedStorage<any[]>(keyName, []);
                  const map = new Map(existingVisited.map((v: any) => [v.id, v]));
                  data.visited.forEach((v: any) => map.set(v.id, v));
                  setCachedStorage(keyName, Array.from(map.values()), false);
              }
          }

          // 5. Calendar (events, entitlements, configs)
          if (selected.calendar !== false) {
              ['events', 'entitlements', 'configs', 'leave'].forEach(col => {
                  if (data[col] && Array.isArray(data[col])) {
                      const keyName = key(col);
                      if (mode === 'replace') {
                          setCachedStorage(keyName, data[col], false);
                      } else {
                          const existing = getCachedStorage<any[]>(keyName, []);
                          const map = new Map(existing.map((e: any) => [e.id, e]));
                          data[col].forEach((e: any) => map.set(e.id, e));
                          setCachedStorage(keyName, Array.from(map.values()), false);
                      }
                  }
              });
          }

          // 6. Settings
          if (selected.settings !== false && data.workspaceSettings && typeof data.workspaceSettings === 'object') {
              const currentSettings = (getCachedStorage<any>(key('settings'), {}) || {}) as any;
              const mergedSettings = mode === 'merge'
                  ? { ...DEFAULT_WORKSPACE_SETTINGS, ...currentSettings, ...data.workspaceSettings }
                  : { ...DEFAULT_WORKSPACE_SETTINGS, ...data.workspaceSettings };
              const keysToCheck = ['aviationStackApiKey', 'aeroDataBoxApiKey', 'aeroDataBoxEndpoint', 'openAipApiKey', 'brandfetchApiKey', 'mapboxAccessToken'];
              keysToCheck.forEach(k => {
                  if (!mergedSettings[k] && currentSettings && currentSettings[k]) {
                      mergedSettings[k] = currentSettings[k];
                  }
              });
              // Keys of removed integrations in old backups are ignored.
              delete mergedSettings.googleGeminiApiKey;
              delete mergedSettings.cartoApiKey;
              setCachedStorage(key('settings'), mergedSettings, false);
          }

          // 7. Activities (Hike, Bike, Run) — persisted last so large activity logs never crowd out core data in localStorage fallback
          let restoredActivitiesCount = 0;
          if (selected.activities !== false && Array.isArray(data.activities)) {
              const keyName = key('activities');
              let nextActivities: any[];
              if (mode === 'replace') {
                  nextActivities = data.activities;
              } else {
                  const existing = getCachedStorage<any[]>(keyName, []);
                  const map = new Map(existing.map((a: any) => [a.id, a]));
                  data.activities.forEach((a: any) => map.set(a.id, a));
                  nextActivities = Array.from(map.values());
              }
              restoredActivitiesCount = nextActivities.length;
              setCachedStorage(keyName, nextActivities, false);
          }

          // A backup made before leave had its own records carries leave on trips: move it into place.
          this.convertLocalLeave(true);

          const flushedOk = await flushPendingStorageWritesAsync();
          const storedInIdb = isIdbAvailable() && flushedOk;

          // Only run localStorage quota checks when IndexedDB was unavailable or fell back to localStorage.
          if (!storedInIdb) {
              if (restoredActivitiesCount > 0) {
                  const raw = safeStorage.getItem(key('activities'));
                  let persistedCount = -1;
                  try { persistedCount = raw ? (JSON.parse(raw) as any[]).length : -1; } catch {}
                  if (persistedCount !== restoredActivitiesCount) {
                      toast.info('Core data restored, but activities exceeded browser storage quota and were not saved locally.', { duration: 8000 });
                  }
              }

              // Verify primary collections actually persisted — otherwise they vanish on reload
              for (const col of ['trips', 'flights', 'users']) {
                  const expected = memoryCache[key(col)];
                  if (Array.isArray(expected) && expected.length > 0) {
                      const raw = safeStorage.getItem(key(col));
                      let persistedCount = -1;
                      try { persistedCount = raw ? (JSON.parse(raw) as any[]).length : -1; } catch (e) {}
                      if (persistedCount !== expected.length) {
                          throw new Error(`Browser storage is full: restored ${col} could not be saved. Clear site data for localhost and retry.`);
                      }
                  }
              }
          }

          try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated')); } catch (e) {}
          return { success: true, mode, selected } as unknown as T;
      }

      throw new Error(`Local Mock: Route not found ${endpoint}`);
  }

  async getUsers(): Promise<User[]> {
      if (!this._useApi && !import.meta.env.PROD) this.convertLocalLeave(false);
      return this.fetch<User[]>('/users');
  }

  // --- Optimistic concurrency (REL-005) ---
  // The server rejects writes based on an outdated `version` (409). Components often save again from
  // the snapshot they already hold, so remember the versions this tab produced: if a write is based on
  // one of them it is rebased onto our latest; a version written by someone else still conflicts.
  private versionLineage = new Map<string, { seen: Set<number>; latest: number }>();

  private rebaseVersion<T extends { id?: string; version?: number }>(collection: string, record: T): T {
    const entry = record?.id ? this.versionLineage.get(`${collection}:${record.id}`) : undefined;
    if (entry && record.version !== undefined && entry.seen.has(Number(record.version))) {
      return { ...record, version: entry.latest };
    }
    return record;
  }

  private rememberVersion(collection: string, id: string | undefined, sentVersion: number | undefined, savedVersion: number | undefined) {
    if (!id || typeof savedVersion !== 'number') return;
    const key = `${collection}:${id}`;
    const entry = this.versionLineage.get(key) || { seen: new Set<number>(), latest: savedVersion };
    if (typeof sentVersion === 'number') entry.seen.add(sentVersion);
    entry.seen.add(savedVersion);
    entry.latest = savedVersion;
    this.versionLineage.set(key, entry);
  }

  private async versionedPut<T extends { id?: string; version?: number }>(collection: string, record: T): Promise<any> {
    const body = this.rebaseVersion(collection, record);
    try {
      const saved = await this.fetch<any>(`/${collection}/${record.id}`, { method: 'PUT', body: JSON.stringify(body) });
      this.rememberVersion(collection, record.id, body.version, saved?.version);
      return saved;
    } catch (err: any) {
      if (err?.status === 409) {
        try { window.dispatchEvent(new CustomEvent('wandergrid_db_updated')); } catch (e) {} // let views reload the latest copy
      }
      throw err;
    }
  }

  // Against the API, passwords travel in plaintext over TLS and are hashed by the server only.
  // The browser hash is used solely for the dev localStorage fallback, which has no server.
  private async prepareUserForSave(user: User): Promise<User> {
      const userCopy = { ...user };
      if (this._useApi || import.meta.env.PROD) return userCopy;
      try {
          const list = getCachedStorage<any[]>('wandergrid_users', []);
          const prev = list.find((u: any) => u.id === user.id);
          if (!userCopy.password) {
              if (prev?.password) userCopy.password = prev.password;
          } else if (!prev || userCopy.password !== prev.password) {
              userCopy.password = await hashPasswordInBrowser(userCopy.password);
          }
      } catch (e) {}
      return userCopy;
  }

  async updateUser(user: User): Promise<void> {
      const userCopy = await this.prepareUserForSave(user);
      const saved = await this.versionedPut('users', userCopy);
      // Changing your own password revokes old sessions; the server returns a token for this one.
      if (saved && typeof saved.sessionToken === 'string') {
          localStorage.setItem('wandergrid_session_token', saved.sessionToken);
      }
  }

  async addUser(user: User): Promise<void> {
      const userCopy = await this.prepareUserForSave(user);
      // Local mode has no server to give a new member each leave type's default allowance: do it here.
      if (!this._useApi && !import.meta.env.PROD && !(userCopy.policies || []).length) {
          const types = await this.getEntitlementTypes().catch(() => [] as EntitlementType[]);
          userCopy.policies = policiesFromTypes(types, new Date().getFullYear());
          userCopy.legacyLeaveConverted = true;
      }
      await this.fetch('/users', { method: 'POST', body: JSON.stringify(userCopy) });
  }

  async deleteUser(id: string): Promise<void> {
      await this.fetch(`/users/${id}`, { method: 'DELETE' });
  }

  private async processGeocoding(trip: Trip): Promise<Trip> {
      const updatedTrip = { ...trip };
      if (updatedTrip.location) {
          // Ranked resolution wins (a picked suggestion resolves to its exact coordinates, typed text is ranked by
          // relevance/population/country); previously stored coordinates are only a fallback when nothing resolves.
          const coords = await getCoordinates(updatedTrip.location);
          if (coords) updatedTrip.coordinates = coords;
      }
      if (updatedTrip.locations && Array.isArray(updatedTrip.locations)) {
          updatedTrip.locations = await Promise.all(updatedTrip.locations.map(async (loc) => {
              if (loc.name) {
                  if (loc.coordinates?.lat && loc.coordinates?.lng && !isNaN(loc.coordinates.lat) && !isNaN(loc.coordinates.lng)) {
                      // Keep coordinates the user already confirmed for this stop
                      return loc;
                  }
                  const c = await getCoordinates(loc.name);
                  if (c) return { ...loc, coordinates: { lat: c.lat, lng: c.lng } };
              }
              return loc;
          }));
      }
      if (updatedTrip.transports) {
          // Ground and sea legs are looked up near the trip, so "San Sebastián" or "Airport hotel" isn't a namesake abroad.
          const { farFromTrip } = await import('./geocoding');
          const near = updatedTrip.coordinates;
          const bias = near ? { lat: near.lat, lon: near.lng } : undefined;
          const updatedTransports = await Promise.all(updatedTrip.transports.map(async (t) => {
              const u = { ...t };
              const ground = u.mode !== 'Flight';
              // Coordinates found for this exact text (picked from the place search, or looked up on an earlier
              // save) are kept: every save used to look up every leg again, and could replace a picked airport.
              // A ground leg's end far from the trip may be a namesake found before: it is replaced only by a match near the trip.
              const resolveEnd = async (name: string, lat?: number, lng?: number, key?: string) => {
                  const same = lat != null && lng != null && key === name;
                  const suspect = ground && same && farFromTrip(lat, lng, near);
                  if (same && !suspect) return null;
                  const c = await getCoordinates(name, ground ? bias : undefined);
                  return c && !(suspect && farFromTrip(c.lat, c.lng, near)) ? c : null;
              };
              if (u.origin) {
                  const c = await resolveEnd(u.origin, u.originLat, u.originLng, u.originGeoKey);
                  if (c) { u.originLat = c.lat; u.originLng = c.lng; u.originGeoKey = u.origin; }
              }
              if (u.destination) {
                  const c = await resolveEnd(u.destination, u.destLat, u.destLng, u.destGeoKey);
                  if (c) { u.destLat = c.lat; u.destLng = c.lng; u.destGeoKey = u.destination; }
              }
              if (u.waypoints && u.waypoints.length > 0) {
                  const updatedWaypoints = await Promise.all(u.waypoints.map(async (wp) => {
                      if (wp.name) {
                          const c = await getCoordinates(wp.name);
                          if (c) return { ...wp, coordinates: { lat: c.lat, lng: c.lng } };
                      }
                      return wp;
                  }));
                  u.waypoints = updatedWaypoints;
              }
              return u;
          }));

          // Automatically detect itinerary types: 'One-Way' | 'Round Trip' | 'Multi-City'
          const flights = updatedTransports.filter(t => t.mode === 'Flight');
          if (flights.length > 0) {
              // Sort flights chronologically to look at itinerary flow
              const sortedFlights = [...flights].sort((a, b) => {
                  const da = new Date(`${a.departureDate}T${a.departureTime || '00:00'}`).getTime();
                  const db = new Date(`${b.departureDate}T${b.departureTime || '00:00'}`).getTime();
                  return da - db;
              });

              let itineraryType: 'One-Way' | 'Round Trip' | 'Multi-City' = 'One-Way';
              if (sortedFlights.length > 1) {
                  const firstOrigin = sortedFlights[0].origin.trim().toUpperCase();
                  const lastDest = sortedFlights[sortedFlights.length - 1].destination.trim().toUpperCase();
                  const returnsHome = lastDest === firstOrigin;

                  if (returnsHome) {
                      itineraryType = 'Round Trip';
                  } else {
                      itineraryType = 'Multi-City';
                  }
              }

              // Update flight type and ensure a single consistent itineraryId for all flights in this trip
              const customItineraryId = flights[0].itineraryId || `itinerary-${updatedTrip.id}`;
              updatedTransports.forEach(t => {
                  if (t.mode === 'Flight') {
                      t.type = itineraryType;
                      t.itineraryId = customItineraryId;
                  }
              });
          }

          updatedTrip.transports = updatedTransports;
      }
      if (updatedTrip.locations) {
          const updatedLocations = await Promise.all(updatedTrip.locations.map(async (l) => {
              if (l.name && !l.coordinates) {
                  const c = await getCoordinates(l.name);
                  if (c) return { ...l, coordinates: { lat: c.lat, lng: c.lng } };
              }
              return l;
          }));
          updatedTrip.locations = updatedLocations;
      }
      return updatedTrip;
  }

  async getTrips(): Promise<Trip[]> { 
    const allTrips = await this.fetch<Trip[]>('/trips'); 
    
    let loggedInUser: any = null;
    try {
      const stored = localStorage.getItem('wandergrid_session_user');
      if (stored) loggedInUser = JSON.parse(stored);
    } catch (e) {}

    // Runtime guard at the API boundary: list fields that readers iterate are always arrays, even for
    // old or hand-edited records (REL-012).
    const asArray = (v: any) => (Array.isArray(v) ? v : []);
    const rawList = (Array.isArray(allTrips) ? allTrips : [])
      .filter((t: any) => t && typeof t === 'object' && typeof t.id === 'string')
      .map((t: any) => ({
        ...t,
        participants: asArray(t.participants),
        transports: asArray(t.transports),
        accommodations: asArray(t.accommodations),
        activities: asArray(t.activities),
      })) as Trip[];
    const list = rawList.map(t => {
      let changed = false;
      let tripCoords = t.coordinates;
      const isMalmoTrip = (t.location && /malm[öo]/i.test(t.location)) || (t.name && /malm[öo]/i.test(t.name));
      if (isMalmoTrip && (!tripCoords || tripCoords.lat > 57 || isNaN(tripCoords.lat))) {
        tripCoords = { lat: 55.6059, lng: 13.0007 };
        changed = true;
      }
      let locs = t.locations;
      if (locs && Array.isArray(locs)) {
        locs = locs.map(l => {
          if (l.name && /malm[öo]/i.test(l.name) && (!l.coordinates || l.coordinates.lat > 57 || isNaN(l.coordinates.lat))) {
            changed = true;
            return { ...l, coordinates: { lat: 55.6059, lng: 13.0007 } };
          }
          return l;
        });
      }
      return changed ? { ...t, coordinates: tripCoords, locations: locs } : t;
    });

    // The API already returns only the trips this user may see; filter here only for the dev
    // localStorage fallback, which has no server.
    if (this._useApi || import.meta.env.PROD) {
      return list;
    }

    if (!loggedInUser) {
      return list.filter(t => t.privacy === 'Public');
    }

    if (String(loggedInUser.role || '').toLowerCase() === 'admin') {
      return list;
    }

    // Match on id OR email (case-insensitive) — backups may key participants by either
    const userKeys = new Set(
      [loggedInUser.id, loggedInUser.email]
        .filter(Boolean)
        .map((v: any) => String(v).toLowerCase().trim())
    );

    return list.filter(t =>
      t.privacy === 'Public' ||
      (Array.isArray(t.participants) &&
        t.participants.some(p => userKeys.has(String(p).toLowerCase().trim())))
    );
  }

  async getTrip(tripId: string): Promise<Trip | undefined> {
    const trips = await this.getTrips();
    return trips.find(t => t.id === tripId);
  }

  async getTripById(tripId: string): Promise<Trip | undefined> {
    return this.getTrip(tripId);
  }

  async addTrip(trip: Trip): Promise<Trip> {
    const intelligentTrip = await this.prepareNewTrip(trip);
    return this.fetch<Trip>('/trips', { method: 'POST', body: JSON.stringify(intelligentTrip) });
  }

  /** Geocode a new trip, make the signed-in user a participant, and default it to Private. */
  private async prepareNewTrip(trip: Trip): Promise<Trip> {
    const intelligentTrip = await this.processGeocoding(trip);
    
    let loggedInUser: any = null;
    try {
      const stored = localStorage.getItem('wandergrid_session_user');
      if (stored) loggedInUser = JSON.parse(stored);
    } catch (e) {}

    if (loggedInUser) {
      if (!intelligentTrip.participants) {
        intelligentTrip.participants = [];
      }
      if (!intelligentTrip.participants.includes(loggedInUser.id)) {
        intelligentTrip.participants.push(loggedInUser.id);
      }
    }

    if (!intelligentTrip.privacy) {
      intelligentTrip.privacy = 'Private'; // Default to maximum privacy
    }

    return intelligentTrip;
  }

  async adoptFlights(trip: Trip, ids: string[], adoptionId: string, creating: boolean): Promise<Trip> {
    const prepared = creating ? await this.prepareNewTrip(trip) : await this.processGeocoding(trip);
    const target = { ...this.rebaseVersion('trips', prepared), flightAdoptionId: adoptionId };
    if (creating) target.version = 0;
    if (this.isDatabaseMode()) {
      try {
        const result = await this.fetch<{ savedTrip?: Trip }>('/batch', {
          method: 'POST',
          body: JSON.stringify({ flightAdoption: creating ? 'create' : 'edit', upsertTrips: [target], deleteFlights: ids }),
        });
        if (!result.savedTrip) throw new Error('Could not confirm the saved trip.');
        this.rememberVersion('trips', trip.id, target.version, result.savedTrip.version);
        return result.savedTrip;
      } catch (error) {
        // A dropped acknowledgement can arrive as a network error, or as a missing source on retry.
        this.tripRead = null;
        this.inflightReads.delete(JSON.stringify([safeStorage.getItem('wandergrid_session_token'), '/trips']));
        const committed = await this.getTrip(trip.id).catch(() => undefined);
        if (committed?.flightAdoptionId !== adoptionId) throw error;
        return committed;
      }
    }

    const saved = await withAdoptionLock(() => {
      finishLocalAdoption();
      const trips = localRecords<Trip>('wandergrid_trips');
      const existing = trips.find(t => t.id === trip.id);
      if (existing?.flightAdoptionId === adoptionId) return existing;
      if ((creating && existing) || (!creating && !existing)) throw new Error('This trip changed. Reload it before moving flights.');
      const flights = localRecords<LocalFlightRecord>('wandergrid_flights');
      if (!ids.every(id => flights.some(f => f.id === id) && target.transports?.some(t => t.id === id))) {
        throw new Error('A selected flight is missing or was already moved. Reload the flight log.');
      }
      localStorage.setItem(ADOPTION_JOURNAL, JSON.stringify({ tripId: trip.id, adoptionId, flightIds: ids }));
      persistRecords('wandergrid_trips', existing ? trips.map(t => t.id === trip.id ? target : t) : [...trips, target]);
      finishLocalAdoption();
      return target;
    });
    window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: ['trips', 'flights'] } }));
    return saved;
  }

  /**
   * Apply several trip/flight changes atomically (one server transaction), e.g. bundling flights
   * into a trip. Either everything is saved or nothing is, so flights can't be lost half-way.
   */
  async applyBatch(
    changes: {
      newTrips?: Trip[];
      upsertTrips?: Trip[];
      deleteTrips?: string[];
      upsertFlights?: any[];
      deleteFlights?: string[];
      upsertLeave?: LeaveEntry[];
      deleteLeave?: (string | { id: string; version: number })[];
      idempotencyKey?: string;
      guardDeleteEmptyTripIds?: string[];
    },
    options: { skipGeocoding?: boolean; strictLeaveVersions?: boolean } = {}
  ): Promise<{ leave?: Record<string, number> }> {
    const newTrips = await Promise.all((changes.newTrips || []).map(t => this.prepareNewTrip(t)));
    // `skipGeocoding`: the caller changed text only and the stored coordinates must stay as they are.
    const updatedTrips = options.skipGeocoding ? (changes.upsertTrips || []) : await Promise.all((changes.upsertTrips || []).map(t => this.processGeocoding(t)));
    const payload = {
      upsertTrips: [...updatedTrips.map(t => this.rebaseVersion('trips', t)), ...newTrips],
      deleteTrips: changes.deleteTrips || [],
      upsertFlights: (changes.upsertFlights || []).map(f => this.rebaseVersion('flights', f)),
      deleteFlights: changes.deleteFlights || [],
      upsertLeave: (changes.upsertLeave || []).map(e => options.strictLeaveVersions ? e : this.rebaseVersion('leave', e)),
      deleteLeave: changes.deleteLeave || [],
      ...(changes.idempotencyKey ? { idempotencyKey: changes.idempotencyKey } : {}),
      ...(changes.guardDeleteEmptyTripIds?.length ? { guardDeleteEmptyTripIds: changes.guardDeleteEmptyTripIds } : {}),
    };
    if (this._useApi || import.meta.env.PROD) {
      const result = await this.fetch<any>('/batch', { method: 'POST', body: JSON.stringify(payload) });
      if (result && result.success) {
        for (const t of payload.upsertTrips) this.rememberVersion('trips', t.id, t.version, result.versions?.trips?.[t.id]);
        for (const f of payload.upsertFlights) this.rememberVersion('flights', f.id, f.version, result.versions?.flights?.[f.id]);
        for (const e of payload.upsertLeave) this.rememberVersion('leave', e.id, e.version, result.versions?.leave?.[e.id]);
        return result.versions ?? {};
      }
      throw new Error('The server did not confirm the changes.');
    }
    const leaveVersions = this.applyLocalLeaveBatch(payload.upsertLeave, payload.deleteLeave);
    // Dev localStorage fallback has no transactions; apply the steps in a loss-safe order (writes first).
    if (payload.upsertTrips.length) await this.localFetch('/trips/bulk', { method: 'POST', body: JSON.stringify(payload.upsertTrips) });
    if (payload.upsertFlights.length) await this.localFetch('/flights/bulk', { method: 'POST', body: JSON.stringify(payload.upsertFlights) });
    for (const id of payload.deleteTrips) await this.localFetch(`/trips/${id}`, { method: 'DELETE' });
    for (const id of payload.deleteFlights) await this.localFetch(`/flights/${id}`, { method: 'DELETE' });
    return { leave: leaveVersions };
  }

  private applyLocalLeaveBatch(
    upserts: LeaveEntry[], deletes: (string | { id: string; version: number })[],
  ): Record<string, number> {
    if (!upserts.length && !deletes.length) return {};
    this.convertLocalLeave(false);
    const byId = new Map(localRecords<LeaveEntry>('wandergrid_leave').map(entry => [entry.id, entry]));
    const versions: Record<string, number> = {};
    for (const entry of upserts) {
      const existing = byId.get(entry.id);
      if (entry.version != null && entry.version !== (existing?.version ?? 0)) {
        throw new Error('Leave changed. Reload before trying again.');
      }
      const saved = this.stampLocal({ ...entry, version: existing?.version });
      byId.set(saved.id, saved);
      versions[saved.id] = saved.version!;
    }
    for (const item of deletes) {
      const id = typeof item === 'string' ? item : item.id;
      if (typeof item !== 'string' && byId.get(id)?.version !== item.version) {
        throw new Error('Leave changed. Reload before trying again.');
      }
      byId.delete(id);
    }
    persistRecords('wandergrid_leave', [...byId.values()], 'leave changes');
    window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { collections: ['leave'] } }));
    return versions;
  }

  async addTrips(newTrips: Trip[]): Promise<void> {
    if (this._importState.isActive) return;
    const total = newTrips.length;
    this.updateImportState(`Analyzing ${total} trips...`, 0, true);
    const existingTrips = await this.getTrips();
    const getTripSignature = (trip: Trip) => {
        if (trip.transports && trip.transports.length > 0) {
            return trip.transports.map(t => `${t.mode}|${t.provider}|${t.identifier}|${t.departureDate}`).join('||');
        }
        return `${trip.name}|${trip.startDate}|${trip.endDate}`;
    };
    const existingSignatures = new Set(existingTrips.map(t => getTripSignature(t)));
    
    let loggedInUser: any = null;
    try {
      const stored = localStorage.getItem('wandergrid_session_user');
      if (stored) loggedInUser = JSON.parse(stored);
    } catch (e) {}

    const tripsToUpsert: Trip[] = [];
    for (let i = 0; i < total; i++) {
        const trip = newTrips[i];
        const sig = getTripSignature(trip);
        const percent = Math.round(((i + 1) / total) * 100);
        if (existingSignatures.has(sig)) continue;
        this.updateImportState(`Processing ${i + 1}/${total}: ${trip.name}`, percent, true);
        
        let candidate: Trip;
        try {
            candidate = await this.processGeocoding(trip);
        } catch (e) {
            candidate = { ...trip };
        }

        if (loggedInUser) {
            if (!candidate.participants) {
                candidate.participants = [];
            }
            if (!candidate.participants.includes(loggedInUser.id)) {
                candidate.participants.push(loggedInUser.id);
            }
        }
        if (!candidate.privacy) {
            candidate.privacy = 'Private';
        }

        tripsToUpsert.push(candidate);
        existingSignatures.add(sig);
    }

    if (tripsToUpsert.length > 0) {
        this.updateImportState(`Persisting ${tripsToUpsert.length} trips...`, 99, true);
        await this.fetch('/trips/bulk', { method: 'POST', body: JSON.stringify(tripsToUpsert) });
    }

    this.updateImportState(`Successfully imported ${tripsToUpsert.length} trips.`, 100, false);
    setTimeout(() => { if (!this._importState.isActive) this.updateImportState('', 0, false); }, 3000);
  }

  async updateTrip(trip: Trip): Promise<Trip> {
    const intelligentTrip = await this.processGeocoding(trip);
    return this.versionedPut('trips', intelligentTrip);
  }

  async deleteTrip(id: string): Promise<void> { await this.fetch(`/trips/${id}`, { method: 'DELETE' }); }
  /** Archive (hide from planning boards, reversible) or restore trips in one bulk request. */
  async setTripsArchived(ids: string[], archived: boolean): Promise<void> {
    const wanted = new Set(ids);
    const updated = (await this.getTrips()).filter(t => wanted.has(t.id)).map(t => ({ ...t, archived }));
    if (updated.length === 0) return;
    const result = await this.fetch<any>('/trips/bulk', { method: 'POST', body: JSON.stringify(updated) });
    for (const t of updated) this.rememberVersion('trips', t.id, t.version, result?.versions?.[t.id]);
  }
  /* ------------------------ activities (Hike, Bike, Run) ------------------------ */

  /**
   * The caller's activities plus any others shared with them. `summary` leaves out tracks and cells (much smaller),
   * `cells` keeps the cells, and `map` swaps the track for a light copy for the activity map.
   */
  async getActivities(options: { summary?: boolean; cells?: boolean; map?: boolean } = {}): Promise<SportActivity[] | SportActivitySummary[] | SportActivityMapItem[]> {
    const fields = options.map ? 'map' : options.cells ? 'cells' : options.summary ? 'summary' : '';
    const list = (await this.fetch<any[]>(fields && this._useApi ? `/activities?fields=${fields}` : '/activities')) || [];
    if (!fields || this._useApi) return list;
    return list.map(({ track, cells, streams, ...rest }: SportActivity) => ({
      ...rest, hasTrack: !!track, cellCount: Array.isArray(cells) ? cells.length : 0, hasStreams: !!(streams && streams.d?.length > 1),
      ...(options.cells ? { cells: cells || [] } : {}),
      ...(options.map ? { mapTrack: mapTrackOf(track) } : {}),
    }));
  }
  /** One whole activity, with its track and streams (the detail view); null when it is gone or not the caller's to see. */
  async getActivity(id: string): Promise<SportActivity | null> {
    if (this._useApi) {
      try { return (await this.fetch<SportActivity>(`/activities/${encodeURIComponent(id)}`)) || null; } catch (e) {
        if (e instanceof Error && /not found|404/i.test(e.message)) return null;
        throw e;
      }
    }
    const list = ((await this.fetch<SportActivity[]>('/activities')) || []) as SportActivity[];
    return list.find(a => a.id === id) || null;
  }
  async addActivity(activity: SportActivity): Promise<SportActivity> {
    const saved = await this.fetch<SportActivity>('/activities', { method: 'POST', body: JSON.stringify(activity) });
    this.rememberVersion('activities', activity.id, undefined, saved?.version);
    return saved || activity;
  }
  /**
   * Saves many activities (an import). Sent in chunks the server accepts: at most 500 activities and about 4 MB per
   * request, since one activity with its track can be hundreds of kilobytes.
   */
  async saveActivities(activities: SportActivity[], onProgress?: (saved: number) => void): Promise<void> {
    const send = async (chunk: SportActivity[]) => {
      const result = await this.fetch<any>('/activities/bulk', { method: 'POST', body: JSON.stringify(chunk) });
      for (const a of chunk) this.rememberVersion('activities', a.id, a.version, result?.versions?.[a.id]);
    };
    let chunk: SportActivity[] = [];
    let bytes = 0;
    let saved = 0;
    for (const a of activities) {
      const size = JSON.stringify(a).length;
      if (chunk.length > 0 && (chunk.length >= 500 || bytes + size > 4_000_000)) {
        await send(chunk);
        saved += chunk.length;
        onProgress?.(saved);
        chunk = [];
        bytes = 0;
      }
      chunk.push(a);
      bytes += size;
    }
    if (chunk.length > 0) { await send(chunk); onProgress?.(saved + chunk.length); }
  }
  async updateActivity(activity: SportActivity): Promise<SportActivity> {
    return (await this.versionedPut('activities', activity)) || activity;
  }
  async deleteActivity(id: string): Promise<void> { await this.fetch(`/activities/${encodeURIComponent(id)}`, { method: 'DELETE' }); }
  /** Deletes many of the caller's activities, 500 per request (each request all or none). */
  /**
   * With `source`, removes only what that source recorded: a workout another source also recorded stays, under that
   * source. Returns how many activities were deleted and how many kept.
   */
  async deleteActivities(ids: string[], onProgress?: (done: number) => void, source?: SportActivitySource): Promise<{ deleted: number; kept: number }> {
    const total = { deleted: 0, kept: 0 };
    for (let i = 0; i < ids.length; i += 500) {
      const r = await this.fetch<{ count?: number; deleted?: number; kept?: number }>('/activities/delete', { method: 'POST', body: JSON.stringify(source ? { ids: ids.slice(i, i + 500), source } : { ids: ids.slice(i, i + 500) }) });
      total.deleted += r?.deleted ?? r?.count ?? 0;
      total.kept += r?.kept ?? 0;
      onProgress?.(Math.min(ids.length, i + 500));
    }
    return total;
  }

  /* ----------------------------- leave entries ----------------------------- */

  /** Every member's leave entries (everyone reads them; only the member or an admin writes them). */
  async getLeave(): Promise<LeaveEntry[]> {
    if (!this._useApi && !import.meta.env.PROD) this.convertLocalLeave(false);
    return (await this.fetch<LeaveEntry[]>('/leave')) || [];
  }
  async addLeave(entry: LeaveEntry): Promise<LeaveEntry> {
    const saved = await this.fetch<LeaveEntry>('/leave', { method: 'POST', body: JSON.stringify(this.stampLocal(entry)) });
    this.rememberVersion('leave', entry.id, undefined, saved?.version);
    return saved || entry;
  }
  async updateLeave(entry: LeaveEntry): Promise<LeaveEntry> {
    const saved = await this.versionedPut('leave', this._useApi || import.meta.env.PROD ? entry : this.stampLocal(entry));
    return saved || entry;
  }
  async deleteLeave(id: string): Promise<void> { await this.fetch(`/leave/${encodeURIComponent(id)}`, { method: 'DELETE' }); }

  /** Local mode has no server to stamp versions and dates; do what the server would. */
  private stampLocal<T extends LeaveEntry>(entry: T): T {
    if (this._useApi || import.meta.env.PROD) return entry;
    return { ...entry, version: (Number(entry.version) || 0) + 1, updatedAt: new Date().toISOString() };
  }

  /**
   * Local mode: moves leave still stored on trips into the leave collection, once per browser (and again after a
   * restore). The server does the same in its 0004 migration and on restore.
   */
  private convertLocalLeave(force: boolean): void {
    const k = (c: string) => `wandergrid_${c}`;
    try {
      if (force || !localStorage.getItem('wandergrid_leave_converted_v1')) {
        const trips = getCachedStorage<Trip[]>(k('trips'), []);
        const leave = getCachedStorage<LeaveEntry[]>(k('leave'), []);
        const { add, save, remove } = convertTripLeave(trips, leave);
        if (add.length || save.length || remove.length) {
          const saved = new Map(save.map(t => [t.id, t]));
          const gone = new Set(remove);
          setCachedStorage(k('trips'), trips.filter(t => !gone.has(t.id)).map(t => saved.get(t.id) || t), true);
          setCachedStorage(k('leave'), [...leave, ...add], true);
        }
        localStorage.setItem('wandergrid_leave_converted_v1', '1');
      }
      // The old yearly allowance becomes leave-type allowances (the server's 0005 migration does the same).
      const users = getCachedStorage<User[]>(k('users'), []);
      if (users.some(u => !u.legacyLeaveConverted)) {
        const year = new Date().getFullYear();
        const allLeave = getCachedStorage<LeaveEntry[]>(k('leave'), []);
        let types = getCachedStorage<EntitlementType[]>(k('entitlements'), []);
        let annual = types.find(t => t.category === 'Annual');
        const needs = users.some(u => !u.legacyLeaveConverted && !(u.policies || []).length && (Number(u.allowance ?? u.leaveBalance) > 0 || Number(u.takenLeave) > 0));
        if (!annual && needs) {
          annual = { id: 'annual-leave', name: 'Annual leave', category: 'Annual', color: 'green', accrual: { period: 'yearly', amount: 25 }, carryOver: { enabled: false, maxDays: 0, expiryType: 'none' } };
          types = [...types, annual];
          setCachedStorage(k('entitlements'), types, true);
        }
        setCachedStorage(k('users'), users.map(u => convertLegacyUser(u, annual, year, allLeave.some(e => e.memberId === u.id && e.startDate.startsWith(String(year)))) || u), true);
      }
    } catch { /* storage unavailable: try again next time */ }
  }

  async getCustomEvents(): Promise<TripCustomEvent[]> { return this.fetch<TripCustomEvent[]>('/events'); }
  async addCustomEvent(event: TripCustomEvent): Promise<void> { await this.fetch('/events', { method: 'POST', body: JSON.stringify(event) }); }
  async deleteCustomEvent(id: string): Promise<void> { await this.fetch(`/events/${id}`, { method: 'DELETE' }); }
  async getPublicHolidays(countryCode: string): Promise<PublicHoliday[]> {
    const configs = await this.getSavedConfigs();
    return configs.filter(c => c.countryCode === countryCode).flatMap(c => c.holidays);
  }
  async getEntitlementTypes(): Promise<EntitlementType[]> { return this.fetch<EntitlementType[]>('/entitlements'); }
  async saveEntitlementType(entitlement: EntitlementType): Promise<void> { await this.fetch(`/entitlements/${entitlement.id}`, { method: 'PUT', body: JSON.stringify(entitlement) }); }
  async deleteEntitlementType(id: string): Promise<void> { await this.fetch(`/entitlements/${id}`, { method: 'DELETE' }); }
  async getSavedConfigs(): Promise<SavedConfig[]> { return this.fetch<SavedConfig[]>('/configs'); }
  async saveConfig(config: SavedConfig): Promise<void> { await this.fetch(`/configs/${config.id}`, { method: 'PUT', body: JSON.stringify(config) }); }
  async deleteConfig(id: string): Promise<void> { await this.fetch(`/configs/${id}`, { method: 'DELETE' }); }
  async getFlights(): Promise<any[]> {
    const independentFlights = await this.fetch<any[]>('/flights');
    let trips: Trip[] = [];
    try {
      trips = await this.getTrips();
    } catch (e) {
      console.warn("Failed to retrieve trips in getFlights", e);
    }
    const tripFlights: any[] = [];
    trips.forEach(trip => {
      if (trip.transports) {
        trip.transports.forEach(tr => {
          // A proposed leg of a plan (not booked) isn't a flight in the log.
          if (tr.mode === 'Flight' && !isProposed(tr)) {
            tripFlights.push({
              ...tr,
              tripId: trip.id,
              tripName: trip.name
            });
          }
        });
      }
    });

    const mergedMap = new Map<string, any>();
    (independentFlights || []).filter(f => !f.mode || f.mode === 'Flight').forEach(f => {
      mergedMap.set(f.id, {
        ...f,
        tripId: f.tripId || 'unassigned'
      });
    });

    tripFlights.forEach(f => {
      if (!mergedMap.has(f.id)) {
        mergedMap.set(f.id, f);
      } else {
        const existing = mergedMap.get(f.id)!;
        mergedMap.set(f.id, {
          ...f,
          ...existing,
          tripId: f.tripId || existing.tripId
        });
      }
    });

    return Array.from(mergedMap.values());
  }
  async getRoadTrips(): Promise<any[]> {
    const independentTransports = await this.fetch<any[]>('/flights');
    let trips: Trip[] = [];
    try {
      trips = await this.getTrips();
    } catch (e) {
      console.warn("Failed to retrieve trips in getRoadTrips", e);
    }
    const tripRoadTrips: any[] = [];
    trips.forEach(trip => {
      if (trip.transports) {
        trip.transports.forEach(tr => {
          if (tr.mode && tr.mode !== 'Flight') {
            tripRoadTrips.push({
              ...tr,
              tripId: trip.id,
              tripName: trip.name
            });
          }
        });
      }
    });

    const mergedMap = new Map<string, any>();
    (independentTransports || []).filter(f => f.mode && f.mode !== 'Flight').forEach(f => {
      mergedMap.set(f.id, {
        ...f,
        tripId: f.tripId || 'unassigned'
      });
    });

    tripRoadTrips.forEach(f => {
      if (!mergedMap.has(f.id)) {
        mergedMap.set(f.id, f);
      } else {
        const existing = mergedMap.get(f.id)!;
        mergedMap.set(f.id, {
          ...f,
          ...existing,
          tripId: f.tripId || existing.tripId
        });
      }
    });

    return Array.from(mergedMap.values());
  }
  async detectAndImportRouteSegments(tripId: string, defaultMode: any): Promise<any[]> {
    const trip = await this.getTrip(tripId);
    if (!trip) throw new Error("Trip not found");

    const locations = [...(trip.locations || [])];
    if (locations.length < 2) {
      throw new Error("Trip must have at least 2 locations in the Visual Route Planner to auto-detect and import route segments.");
    }

    // Sort locations chronologically
    locations.sort((a, b) => new Date(a.startDate).getTime() - new Date(b.startDate).getTime());

    const importedSegments: any[] = [];
    const currentTransports = [...(trip.transports || [])];

    for (let i = 0; i < locations.length - 1; i++) {
      const locA = locations[i];
      const locB = locations[i + 1];

      // Check for existing transport between consecutive locations to avoid duplicating
      const alreadyExists = currentTransports.some(tr => 
        tr.origin.toLowerCase().trim() === locA.name.toLowerCase().trim() &&
        tr.destination.toLowerCase().trim() === locB.name.toLowerCase().trim()
      );

      if (!alreadyExists) {
        // Estimate distance based on speed
        const speeds: Record<string, number> = {
          'Train': 120,
          'Bus': 70,
          'Car Rental': 90,
          'Personal Car': 95,
          'Cruise': 30,
          'Ferry': 40
        };
        const avgSpeed = speeds[defaultMode] || 80;
        
        // Calculate duration based on time between locations, capped to a reasonable duration
        const dateA = new Date(locA.endDate || locA.startDate);
        const dateB = new Date(locB.startDate);
        let diffHours = Math.abs(dateB.getTime() - dateA.getTime()) / (1000 * 60 * 60);
        if (isNaN(diffHours) || diffHours <= 0) diffHours = 4; // default 4 hours
        if (diffHours > 24) diffHours = 6; // cap to 6 hours for a single transit segment

        const durationMinutes = Math.round(diffHours * 60);
        const calculatedDistance = Math.round(diffHours * avgSpeed);

        const newSegment: any = {
          id: `land-trip-${Math.random().toString(36).substring(2, 11)}`,
          itineraryId: 'route-gen',
          type: 'One-Way',
          mode: defaultMode,
          origin: locA.name,
          destination: locB.name,
          departureDate: locA.endDate || locA.startDate,
          departureTime: '10:00',
          arrivalDate: locB.startDate,
          arrivalTime: '14:00',
          provider: defaultMode === 'Train' ? 'National Rail' : (defaultMode === 'Bus' ? 'Coach Express' : 'Road Link'),
          identifier: `${defaultMode.toUpperCase()}-${Math.floor(Math.random() * 900 + 100)}`,
          confirmationCode: `AUTO-${Math.random().toString(36).substring(2, 8).toUpperCase()}`,
          cost: 45, // reasonable guess
          notes: `Automatically imported from trip visual route segment.`,
          waypoints: [],
          duration: durationMinutes,
          distance: calculatedDistance,
          tripId: trip.id
        };

        currentTransports.push(newSegment);
        importedSegments.push(newSegment);
      }
    }

    if (importedSegments.length > 0) {
      await this.updateTrip({
        ...trip,
        transports: currentTransports
      });
    }

    return importedSegments;
  }
  async addFlight(flight: any): Promise<void> { await this.fetch('/flights', { method: 'POST', body: JSON.stringify(flight) }); }
  async addFlights(flights: any[]): Promise<void> { await this.fetch('/flights/bulk', { method: 'POST', body: JSON.stringify(flights) }); }
  async updateFlight(flight: any): Promise<void> { await this.versionedPut('flights', flight); }
  async deleteFlight(id: string): Promise<void> { await this.fetch(`/flights/${id}`, { method: 'DELETE' }); }

  async getVisited(): Promise<any[]> { return this.fetch<any[]>('/visited'); }
  async addVisited(item: any): Promise<void> { await this.fetch('/visited', { method: 'POST', body: JSON.stringify(item) }); }
  async addVisitedBulk(items: any[]): Promise<void> { await this.fetch('/visited/bulk', { method: 'POST', body: JSON.stringify(items) }); }
  async updateVisited(item: any): Promise<void> { await this.versionedPut('visited', item); }
  /** One atlas merge step, atomic on the server: write `upserts`, then remove `deleteIds`. Never more than 500 records. */
  async mergeVisited(upserts: any[], deleteIds: string[]): Promise<void> {
    await this.fetch('/visited/merge', { method: 'POST', body: JSON.stringify({ upserts, deleteIds }) });
  }
  /** Records of the independent `flights` collection (flights and road trips that belong to no trip), as stored. */
  async getIndependentTransports(): Promise<any[]> { return this.fetch<any[]>('/flights'); }
  /**
   * One step of an Atlas rename: trips and independent transports in one transaction (no geocoding, coordinates stay),
   * then the stored cities. Trips and transports go first, so a failure in the second part never leaves a name half-written.
   */
  async applyNameStep(step: { trips: Trip[]; flights: any[]; visitedUpserts: any[]; visitedDeletes: string[] }): Promise<void> {
    if (step.trips.length > 0 || step.flights.length > 0) {
      await this.applyBatch({ upsertTrips: step.trips, upsertFlights: step.flights }, { skipGeocoding: true });
    }
    if (step.visitedUpserts.length > 0 || step.visitedDeletes.length > 0) await this.mergeVisited(step.visitedUpserts, step.visitedDeletes);
  }
  private quietDepth = 0;
  /**
   * Runs `fn` without the per-write `wandergrid_db_updated` events, so a batch of writes does not make every
   * mounted view refetch after each one. The caller reloads once when the batch is done.
   */
  async runQuiet<T>(fn: () => Promise<T>): Promise<T> {
    this.quietDepth++;
    try { return await fn(); } finally { this.quietDepth--; }
  }
  async deleteVisited(id: string): Promise<void> { await this.fetch(`/visited/${id}`, { method: 'DELETE' }); }
  /** The map configuration for the 3D city map: the public Mapbox token, or null when there is none. */
  async getMapConfig(): Promise<{ mapboxToken: string | null }> {
    if (this._useApi) return (await this.fetch<{ mapboxToken: string | null }>('/map/config')) || { mapboxToken: null };
    const token = String((await this.getWorkspaceSettings()).mapboxAccessToken || '').trim();
    return { mapboxToken: /^pk\.[A-Za-z0-9_.-]{20,}$/.test(token) ? token : null };
  }
  /** The 3D city map's built areas, and whether an area builder is set up (never in local mode). */
  async getMapAreas(): Promise<{ areas: CityArea[]; builder: boolean }> {
    if (!this._useApi) return { areas: [], builder: false };
    const r = await this.fetch<{ areas?: CityArea[]; builder?: boolean }>('/map/areas');
    return { areas: r?.areas || [], builder: !!r?.builder };
  }
  /** Asks the area builder for areas around places (admins): one place jumps its queue, a list is built in order. */
  async buildMapAreas(places: BuildPlace[]): Promise<void> {
    if (!this._useApi || places.length === 0) return;
    const body = places.length === 1 ? places[0] : { places };
    // Not a change to the member's data: no refetch event.
    await this.runQuiet(() => this.fetchOnce('/map/areas/build', { method: 'POST', body: JSON.stringify(body) }));
  }
  /** The area builder's progress (admins), or null when there is no builder. */
  async getMapAreaQueue(): Promise<AreaQueue | null> {
    if (!this._useApi) return null;
    const r = await this.fetchOnce<AreaQueue & { builder?: boolean }>('/map/areas/queue');
    return r?.builder ? { queued: r.queued, running: r.running, done: r.done, failed: r.failed } : null;
  }
  /* Hike, Bike, Run: the Strava API sync (backend_files/strava.js). It needs the server: local mode has none. */
  /** The caller's Strava connection, or null in local mode. */
  async getStravaStatus(): Promise<StravaStatus | null> {
    if (!this._useApi && !import.meta.env.PROD) return null;
    return this.fetchOnce<StravaStatus>('/strava/status');
  }
  /** Starts connecting: the Strava page to send the browser to. */
  async connectStrava(syncFrom: string, options?: { standalone?: boolean }): Promise<string> {
    const r = await this.runQuiet(() => this.fetchOnce<{ url: string }>('/strava/connect', {
      method: 'POST',
      body: JSON.stringify({ syncFrom, ...(options?.standalone ? { standalone: true } : {}) }),
    }));
    return r.url;
  }
  async setStravaSyncFrom(syncFrom: string): Promise<StravaStatus> {
    return this.runQuiet(() => this.fetchOnce<StravaStatus>('/strava/connection', { method: 'PATCH', body: JSON.stringify({ syncFrom }) }));
  }
  /** Asks for a sync now; it runs on the server (poll getStravaStatus for the result). */
  async syncStravaNow(): Promise<void> {
    await this.runQuiet(() => this.fetchOnce('/strava/sync', { method: 'POST', body: '{}' }));
  }
  async disconnectStrava(): Promise<void> {
    await this.runQuiet(() => this.fetchOnce('/strava/connection', { method: 'DELETE' }));
  }
  /** Admins: the workspace's Strava app and its real-time subscription. */
  async getStravaApp(): Promise<StravaAppInfo | null> {
    if (!this._useApi && !import.meta.env.PROD) return null;
    return this.fetchOnce<StravaAppInfo>('/strava/app');
  }
  async setStravaRealtime(on: boolean): Promise<void> {
    await this.runQuiet(() => this.fetchOnce('/strava/app/webhook', { method: on ? 'POST' : 'DELETE', body: on ? '{}' : undefined }));
  }
  async getWorkspaceSettings(): Promise<WorkspaceSettings> {
    const cached = this.settingsCache;
    if (cached && Date.now() - cached.at < DataService.SETTINGS_TTL_MS) return structuredClone(cached.value);
    const settings = await this.fetch<WorkspaceSettings>('/settings');
    const value = { ...DEFAULT_WORKSPACE_SETTINGS, ...settings };
    this.settingsCache = { value, at: Date.now() };
    return structuredClone(value);
  }
  /**
   * Save workspace settings. Only the fields passed are changed (PATCH), so the sidebar theme toggle and
   * the Settings page can't overwrite each other's edits (REL-005). The UI updates only after success.
   */
  async updateWorkspaceSettings(changes: Partial<WorkspaceSettings>): Promise<void> { 
    let saved: WorkspaceSettings;
    if (this._useApi || import.meta.env.PROD) {
      saved = await this.fetch<WorkspaceSettings>('/settings', { method: 'PATCH', body: JSON.stringify(changes) });
    } else {
      saved = { ...(await this.getWorkspaceSettings()), ...changes } as WorkspaceSettings;
      await this.localFetch('/settings', { method: 'PUT', body: JSON.stringify(saved) });
    }
    this.settingsCache = { value: { ...DEFAULT_WORKSPACE_SETTINGS, ...saved }, at: Date.now() };
    safeStorage.setItem('wandergrid_workspace_settings', JSON.stringify(saved));
    safeStorage.setItem('wandergrid_settings', JSON.stringify(saved));
    try {
      window.dispatchEvent(new CustomEvent('wandergrid_settings_updated', { detail: saved }));
      window.dispatchEvent(new CustomEvent('wandergrid_db_updated', { detail: { key: 'settings' } }));
    } catch (e) {}
  }
  async wipeDatabase(): Promise<void> {
      const isProd = import.meta.env.PROD;
      if (this._useApi || isProd) {
          try {
              await this.fetch('/wipe', { method: 'POST' });
          } catch (e) {
              console.warn("Wipe database endpoint failed or not found", e);
              if (isProd) throw e;
          }
      }
      
      // Clear localStorage keys
      const key = (k: string) => `wandergrid_${k}`;
      const collections = ['users', 'trips', 'events', 'entitlements', 'configs', 'flights', 'leave', 'activities', 'leave_converted_v1', 'settings', 'session_user', 'dashboard_cache_v1', 'geo_cache_v2'];
      collections.forEach(c => {
          localStorage.removeItem(key(c));
      });
      localStorage.removeItem('flightFormDraft');
      localStorage.removeItem('wandergrid_users');

      // Clear IndexedDB collections alongside memory cache
      await idbClear();

      // Clear in-memory document cache and pending writes immediately
      clearMemoryCache();
      try {
        window.dispatchEvent(new CustomEvent('wandergrid_db_updated'));
      } catch (e) {}
  }
  async exportFullState(options?: BackupSelectionOptions, onProgress?: (percent: number) => void): Promise<string> {
      const selected: BackupSelectionOptions = {
          flights: true,
          roadTrips: true,
          visited: true,
          settings: true,
          users: true,
          calendar: true,
          ...(options || {})
      };

      let geoCache: any[] = [];
      if (selected.visited !== false) {
          try {
              if (!this._useApi) await hydrateLocalStore();
              geoCache = getCachedStorage<any[]>(GEO_CACHE_KEY, []);
          } catch (e) {}
      }

      // Older servers can lack the job route. Once a job exists, only poll that job.
      const jobId = this._useApi ? await this.startServerJob('/jobs/backup').catch(error => {
          if (error.status !== 404) throw error;
          return null;
      }) : null;
      const dbState = jobId
          ? await this.waitForJob(jobId, 10 * 60 * 1000, onProgress)
          : await this.fetch<any>('/backup');
      const cleanDbState = removeSensitiveData(dbState) || {};

      // Filter trips according to granularity
      let trips = Array.isArray(cleanDbState.trips) ? cleanDbState.trips : [];
      if (selected.flights === false && selected.roadTrips === false) {
          trips = [];
      } else if (selected.flights === false && selected.roadTrips === true) {
          trips = trips.filter(isTripRoad);
      } else if (selected.flights === true && selected.roadTrips === false) {
          trips = trips.filter((t: any) => isTripAir(t) && !isTripRoad(t));
      }

      // Filter independent flights/transports according to granularity
      let flights = Array.isArray(cleanDbState.flights) ? cleanDbState.flights : [];
      if (selected.flights === false && selected.roadTrips === false) {
          flights = [];
      } else if (selected.flights === false && selected.roadTrips === true) {
          flights = flights.filter((f: any) => f.mode && f.mode !== 'Flight');
      } else if (selected.flights === true && selected.roadTrips === false) {
          flights = flights.filter((f: any) => !f.mode || f.mode === 'Flight');
      }

      // Always maintain the exact canonical JSON schema
      const state = {
          version: '3.7',
          timestamp: new Date().toISOString(),
          users: selected.users !== false && Array.isArray(cleanDbState.users) ? cleanDbState.users : [],
          trips,
          events: selected.calendar !== false && Array.isArray(cleanDbState.events) ? cleanDbState.events : [],
          entitlements: selected.calendar !== false && Array.isArray(cleanDbState.entitlements) ? cleanDbState.entitlements : [],
          configs: selected.calendar !== false && Array.isArray(cleanDbState.configs) ? cleanDbState.configs : [],
          ...(selected.calendar !== false && Array.isArray(cleanDbState.leave) ? { leave: cleanDbState.leave } : {}),
          flights,
          visited: selected.visited !== false && Array.isArray(cleanDbState.visited) ? cleanDbState.visited : [],
          activities: Array.isArray(cleanDbState.activities) ? cleanDbState.activities : [],
          workspaceSettings: selected.settings !== false && cleanDbState.workspaceSettings && typeof cleanDbState.workspaceSettings === 'object' ? cleanDbState.workspaceSettings : {},
          caches: { geo: geoCache }
      };

      return JSON.stringify(state, null, 2);
  }

  async importFullState(jsonString: string, options?: RestoreOptions): Promise<void> {
      try {
          const state = JSON.parse(jsonString.trim().replace(/^\uFEFF/, ''));

          // Retain current session identity so restore NEVER logs the user out
          let currentUserId = options?.currentUserId;
          let currentUserEmail = options?.currentUserEmail;
          let currentUser = options?.currentUser;
          if (!currentUserId || !currentUserEmail || !currentUser) {
              try {
                  const sessionUserStr = localStorage.getItem('wandergrid_session_user');
                  if (sessionUserStr) {
                      const sessionUser = JSON.parse(sessionUserStr);
                      currentUser = currentUser || sessionUser;
                      if (sessionUser?.id) currentUserId = currentUserId || sessionUser.id;
                      if (sessionUser?.email) currentUserEmail = currentUserEmail || sessionUser.email;
                  }
              } catch (e) {}
          }

          const payload = {
              data: state,
              restoreOptions: {
                  mode: options?.mode || 'replace',
                  selectedCategories: options?.selectedCategories || {
                      flights: true,
                      roadTrips: true,
                      visited: true,
                      settings: true,
                      users: true,
                      calendar: true
                  },
                  currentUserId,
                  currentUserEmail,
                  currentUser
              }
          };

          const started = await this.fetch<any>('/restore', { method: 'POST', body: JSON.stringify(payload) });
          if (started && started.jobId) {
              await this.waitForJob(started.jobId);
          }

          const selectedCats = payload.restoreOptions.selectedCategories;
          if (selectedCats.visited !== false && state.caches?.geo && Array.isArray(state.caches.geo)) {
              // Non-fatal: a quota failure on the geo cache must not abort an otherwise successful restore
              setCachedStorage(GEO_CACHE_KEY, state.caches.geo, true);
              if (isIdbAvailable()) {
                  await flushPendingStorageWritesAsync();
              }
          }

          // Clear dashboard cached stats on import to avoid stale states
          localStorage.removeItem('wandergrid_dashboard_cache_v1');
          return Promise.resolve();
      } catch (e) {
          return Promise.reject(e);
      }
  }
}

export const dataService = new DataService();
