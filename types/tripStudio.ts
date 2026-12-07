// Trip Studio (docs/TRIP_STUDIO.md, D-13): the shapes the app reads from /api/studio and keeps in drafts.
// Catalog record types come from the shared core (backend_files/tripStudio/packCore.d.mts).
import type {
    Climate, Destination, DestinationCard, PackManifest, PackSource, PackStatus, Place, PlaceCard, Season, SeasonStatus, Fit,
} from '../backend_files/tripStudio/packCore.mjs';

export type {
    CategoryId, Climate, ClimateMonth, Destination, DestinationCard, PackImage, PackManifest, PackSource, PackStatus, Place, PlaceCard,
    Priority, Season, SeasonHighlight, SeasonStatus, Fit, Setting, Booking, Tri, Range,
} from '../backend_files/tripStudio/packCore.mjs';

export interface StudioPackRow {
    id: string;
    bundled: boolean;
    bundledVersion: string | null;
    status: PackStatus;
    installed: { version: string; checksum: string; bytes: number; origin: 'bundled' | 'upload'; installedAt: string; installedBy: string | null } | null;
    error: string | null;
    warnings: string[];
    manifest: PackManifest | null;
}

export interface StudioDestinationsResponse {
    packs: { id: string; version: string; title?: string; coverage?: string }[];
    destinations: DestinationCard[];
}

export interface StudioDestinationDetail {
    destination: Destination;
    climate: Climate | null;
    seasons: Season[];
    seasonMonths: { id: string; months: SeasonStatus[] }[];
    year: number;
    sources: PackSource[];
}

export interface StudioPlacesResponse { total: number; offset: number; limit: number; places: PlaceCard[] }

export interface StudioPlaceDetail {
    place: Place;
    fit: Fit | null;
    seasons: Season[];
    sources: PackSource[];
    pack: { id: string; version: string | null } | null;
}

/** What the person is planning around: a month of a year, or dates. Empty means "any time". */
export interface StudioBrief {
    month?: number; year?: number; start?: string; end?: string;
    /** Planner (phase 2): nights when only a start date is set, pace, stay order, access needs, children's ages. */
    nights?: number; pace?: 'relaxed' | 'balanced' | 'intensive'; route?: 'nearest' | 'draft'; travel?: 'rail' | 'road';
    needs?: { stroller?: boolean; wheelchair?: boolean };
    travellers?: { childAges?: number[] };
}

export type StudioItemState = 'saved' | 'must' | 'skip';

/** One choice in a draft. The name and destination are copies, so a draft still reads after its pack is removed. */
export interface StudioDraftItem { placeId: string; state: StudioItemState; name?: string; destinationId?: string; note?: string }

export interface StudioDraftDestination { id: string; nights: number; name?: string }

/** A draft: the person's own (owner-only, like activities). Never a trip until it is committed (phase 3). */
export interface StudioDraft {
    id: string;
    ownerId?: string;
    name: string;
    packId: string;
    packVersion?: string;
    brief: StudioBrief;
    destinations: StudioDraftDestination[];
    items: StudioDraftItem[];
    /** Places the person fixed to a day in the planner. */
    pins?: { placeId: string; date: string }[];
    /** Times the person set between two destinations, hours (either direction). */
    transferTimes?: { from: string; to: string; hours: number }[];
    /** The trip made from this draft's plan (phase 3), if any. */
    tripId?: string;
    createdAt?: string;
    updatedAt?: string;
    version?: number;
}

export interface StudioPlaceQuery {
    destination?: string;
    pack?: string;
    q?: string;
    cats?: string[];
    setting?: 'indoor' | 'outdoor' | 'mixed';
    maxMinutes?: number;
    priority?: string[];
    kinds?: string[];
    ids?: string[];
    inSeason?: boolean;
    all?: boolean;
    limit?: number;
    offset?: number;
    brief?: StudioBrief;
}
