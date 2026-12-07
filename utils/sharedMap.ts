import { dataService } from '../services/mockDb';
import type { MapModel } from '../components/new/map/mapModel';
import type { MapWorkspaceMode } from './mapModes';
import { computeShortestBounds } from './mapBounds';

/**
 * Privacy-aware public read-only map snapshot helpers (STORY-04).
 * Explicit opt-in immutable snapshots served at /m/:token via /api/public/map/:token.
 * Disabled in Local/Demo mode because no persistent backend store exists there.
 */

const TOKEN_IN_PATH = /^\/m\/([A-Za-z0-9_-]{32,64})\/?$/;

export const sharedMapTokenFrom = (pathname: string): string | null =>
    pathname.match(TOKEN_IN_PATH)?.[1] ?? null;

export const sharedMapUrlFor = (token: string): string => {
    const base = typeof window !== 'undefined' ? window.location.origin : '';
    return `${base}/m/${token}`;
};

export interface ShareableRoute {
    from: [number, number];
    to: [number, number];
    mode: string;
    count: number;
    distanceKm: number;
    origin?: string;
    destination?: string;
}

export interface ShareablePlace {
    coords: [number, number];
    label: string;
    count: number;
}

export interface ShareableMapSnapshot {
    title: string;
    mode: MapWorkspaceMode;
    periodLabel?: string;
    redactPrecise: boolean;
    totals: {
        journeys: number;
        corridors: number;
        distanceKm: number;
        countriesCount: number;
    };
    routes: ShareableRoute[];
    places: ShareablePlace[];
    countries: string[];
}

export interface MapShareRecord {
    token: string;
    title: string;
    expiresAt: string | null;
    createdAt: string;
}

export interface PublicMapSharePayload {
    title: string;
    snapshot: ShareableMapSnapshot;
    expiresAt: string | null;
    createdAt: string;
}

const roundPt = (pt: [number, number], redactPrecise: boolean): [number, number] =>
    redactPrecise
        ? [Math.round(pt[0] * 10) / 10, Math.round(pt[1] * 10) / 10]
        : [Number(pt[0].toFixed(4)), Number(pt[1].toFixed(4))];

export const buildShareableMapSnapshot = (
    model: MapModel,
    opts: {
        title: string;
        mode: MapWorkspaceMode;
        periodLabel?: string;
        countries: string[];
        redactPrecise?: boolean;
        includePlaceLabels?: boolean;
    },
): ShareableMapSnapshot => {
    const redactPrecise = opts.redactPrecise !== false;
    const includePlaceLabels = opts.includePlaceLabels === true && !redactPrecise;

    const routes: ShareableRoute[] = model.routes.slice(0, 2000).map(r => ({
        from: roundPt(r.from, redactPrecise),
        to: roundPt(r.to, redactPrecise),
        mode: r.mode,
        count: r.count,
        distanceKm: Math.round(r.totalDistanceKm ?? r.distanceKm ?? 0),
        ...(includePlaceLabels ? { origin: r.origin, destination: r.destination } : {}),
    }));

    const seenPlaces = new Map<string, ShareablePlace>();
    for (const p of [...model.places, ...model.airports]) {
        if (seenPlaces.size >= 500) break;
        if (seenPlaces.has(p.id)) continue;
        seenPlaces.set(p.id, {
            coords: roundPt(p.coords, redactPrecise),
            label: includePlaceLabels ? p.label : 'Visited stop',
            count: p.count,
        });
    }

    const countries = [...new Set(opts.countries.map(c => c.trim().toUpperCase()).filter(c => /^[A-Z]{2}$/.test(c)))];

    return {
        title: opts.title.trim() || 'Shared travel map',
        mode: opts.mode,
        periodLabel: opts.periodLabel?.trim() || undefined,
        redactPrecise,
        totals: {
            journeys: model.totals.routes,
            corridors: model.routes.length,
            distanceKm: Math.round(model.totals.distanceKm),
            countriesCount: countries.length,
        },
        routes,
        places: Array.from(seenPlaces.values()),
        countries,
    };
};

export const snapshotToReadOnlyModel = (snapshot: ShareableMapSnapshot): MapModel => {
    const routes = snapshot.routes.map((r, i) => ({
        id: `pub-r-${i}`,
        corridorId: `pub-c-${i}`,
        mode: (['flight', 'rail', 'road', 'sea', 'other'].includes(r.mode) ? r.mode : 'flight') as any,
        rawMode: r.mode,
        from: r.from,
        to: r.to,
        origin: r.origin || 'Origin',
        destination: r.destination || 'Destination',
        count: r.count,
        status: 'past' as const,
        legs: [],
        distanceKm: r.distanceKm,
        totalDistanceKm: r.distanceKm,
        geometryProvenance: 'geodesic' as const,
    }));
    const places = snapshot.places.map((p, i) => ({
        id: `pub-p-${i}`,
        label: p.label,
        coords: p.coords,
        count: p.count,
        kind: 'place' as const,
    }));
    const allPts = [...routes.flatMap(r => [r.from, r.to]), ...places.map(p => p.coords)];
    return {
        legs: [],
        routes,
        airports: [],
        places,
        bounds: computeShortestBounds(allPts),
        totals: {
            routes: snapshot.totals.journeys,
            distanceKm: snapshot.totals.distanceKm,
        },
    };
};

const authToken = (): string | null => {
    if (!dataService.isDatabaseMode()) return null;
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem('wandergrid_session_token');
};

export const listMapShares = async (): Promise<MapShareRecord[]> => {
    const token = authToken();
    if (!token) return [];
    const res = await fetch('/api/map/shares', { headers: { Authorization: `Bearer ${token}` } });
    if (!res.ok) return [];
    return (await res.json()) as MapShareRecord[];
};

export const createMapShare = async (
    snapshot: ShareableMapSnapshot,
    expiresInDays = 30,
): Promise<MapShareRecord> => {
    const token = authToken();
    if (!token) throw new Error('Public map sharing requires a signed-in database session.');
    const res = await fetch('/api/map/shares', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({ snapshot, expiresInDays }),
    });
    if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Could not create public share link.');
    }
    return (await res.json()) as MapShareRecord;
};

export const revokeMapShare = async (shareToken: string): Promise<void> => {
    const token = authToken();
    if (!token) throw new Error('Requires database session.');
    const res = await fetch(`/api/map/shares/${encodeURIComponent(shareToken)}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) throw new Error('Could not revoke share link.');
};

export const fetchPublicMapShare = async (shareToken: string): Promise<PublicMapSharePayload | null> => {
    const res = await fetch(`/api/public/map/${encodeURIComponent(shareToken)}`);
    if (!res.ok) return null;
    return (await res.json()) as PublicMapSharePayload;
};
