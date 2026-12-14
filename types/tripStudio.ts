// Trip Studio (docs/TRIP_STUDIO.md, D-13): the shapes the app reads from /api/studio and keeps in drafts.
// Catalog record types come from the shared core (backend_files/tripStudio/packCore.d.mts).
import type {
    Climate, Destination, DestinationCard, PackManifest, PackSource, PackStatus, Place, PlaceCard, Season, SeasonStatus, Fit,
} from '../backend_files/tripStudio/packCore.mjs';
import type { DraftEdits } from '../backend_files/tripStudio/packDraftCore.mjs';
export type { DraftEdits, SeasonEdit, PlaceEdit, DestinationEdit } from '../backend_files/tripStudio/packDraftCore.mjs';

export type {
    CategoryId, Climate, ClimateMonth, Destination, DestinationCard, PackImage, PackManifest, PackSource, PackStatus, Place, PlaceCard,
    PlaceTrail, Priority, Season, SeasonHighlight, SeasonStatus, Fit, Setting, Booking, TrailDifficulty, TrailRouteType, Tri, Range,
} from '../backend_files/tripStudio/packCore.mjs';
import type { TrailDifficulty } from '../backend_files/tripStudio/packCore.mjs';

export interface StudioPackRow {
    id: string;
    bundled: boolean;
    bundledVersion: string | null;
    status: PackStatus;
    installed: { version: string; checksum: string; bytes: number; origin: 'bundled' | 'upload' | 'builder'; installedAt: string; installedBy: string | null } | null;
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
    /** The country of the place's destination (for travel advice and "Read more" searches). */
    countryCode?: string | null;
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
    difficulty?: TrailDifficulty[];
    ids?: string[];
    inSeason?: boolean;
    all?: boolean;
    limit?: number;
    offset?: number;
    brief?: StudioBrief;
}

/** Trip Studio phase 4: an outside source of live place details (backend_files/tripStudio/providersCore.mjs). */
export type StudioProviderId = 'tripadvisor' | 'google' | 'wikipedia' | 'osm' | 'commons';

export interface StudioProvider {
    id: StudioProviderId; name: string; kind: 'commercial' | 'open'; configured: boolean; needsKey: boolean;
    offers: string[]; storage: string; credit: string; terms: string; signup: string | null; notes: string;
}

/** One source's live details for one place. Absent facts are null (unknown); sources are never merged. */
export interface StudioLiveDetails {
    provider: StudioProviderId; name: string | null; url: string | null; rating: number | null; reviewCount: number | null;
    ratingImage: string | null; ranking: string | null; priceLevel: string | null; hours: string[] | null; openNow: boolean | null;
    status: string | null; website: string | null; summary: string | null; asOf: string | null;
    facts?: { label: string; value: string }[] | null; checked?: string | null;
    photos?: { file: string; thumb: string; url: string; author: string; license: string; ratio: number | null }[] | null;
}

export interface StudioLiveResult {
    provider: StudioProviderId; name: string; credit: string;
    status: 'ok' | 'no-match' | 'not-configured' | 'error';
    message?: string; details?: StudioLiveDetails;
}

/** No-key open sources (backend_files/tripStudio/openSourcesCore.mjs). */
export interface StudioSourceCredit { name: string; credit: string; url: string }
export interface StudioGuide { title: string | null; url: string; lead: string | null; sections: { title: string; text: string }[] }
export interface StudioAdvice {
    source: 'fcdo' | 'us-state'; title: string | null; url: string | null; level: number | null; updated: string | null;
    alerts?: string[]; change?: string | null; label?: string | null; summary?: string | null;
}
export interface StudioForecastDay { date: string; tmax: number | null; tmin: number | null; precipMm: number | null; precipChance: number | null; code: number | null; label: string | null }
export interface StudioTransitJourney { minutes: number; transfers: number; modes: string[]; lines: string[]; departure: string | null; arrival: string | null }
export interface StudioTransitLeg { id: string; status: 'ok' | 'none' | 'limit' | 'error' | 'invalid'; journey?: StudioTransitJourney | null }
export interface StudioLiveEvent { id: string; name: string; date: string; time: string | null; venue: string | null; category: string | null; url: string | null }

// --- Pack builder (WG-29, D-34): drafts an admin builds in the app from open sources and reviews before publishing.
export type PackDraftStatus = 'building' | 'ready' | 'failed' | 'cancelled';
export type PackFocus = 'balanced' | 'nature-hiking' | 'culture';
export interface PackDraftScope { voyageTitle: string | null; title: string | null; countries: { code: string; timezone: string }[]; localLang?: string | null; focus?: PackFocus; includeTrails?: boolean; natureRadiusKm?: number }
export interface PackDraftChanges { destinationsAdded: string[]; destinationsRemoved: string[]; placesAdded: string[]; placesRemoved: string[]; hoursChanged: string[] }
export interface PackDraftSummary {
    id: string; packId: string; title: string | null; scope: PackDraftScope; status: PackDraftStatus;
    progress: { step: string; done: number; total: number } | null; error: string | null; warnings: string[]; climateMissing: string[];
    createdAt: string; updatedAt: string; builtAt: string | null; published: { version: string; at: string; by?: string | null; counts?: Record<string, number> } | null;
    changes: PackDraftChanges | null; counts?: { destinations: number; places: number } | null;
}
/** What the rules picked (before edits): ids, Wikidata ids, and the rule behind each value. */
export interface PackDraftDestination {
    id: string; qid: string; name: string; summary: string; summaryBy?: string; kind: string; countryCode: string; timezone: string;
    nights: [number, number, number]; tags: string[]; dayTripFrom: string[]; rules?: Record<string, string>;
}
export interface PackDraftPlace {
    id: string; qid: string | null; dest: string; name: string; summary: string; summaryBy?: string; cats: string[];
    dur: [number, number, number]; setting: string | null; priority: string; gemReason?: string; score?: number; rules?: Record<string, string>;
}
export interface PackDraftReportLine { rule: string; qid?: string; title?: string; dest?: string; kept: boolean; places?: number; kind?: string; score?: number; priority?: string }
export interface PackDraftDetail extends PackDraftSummary {
    edits: DraftEdits;
    aiAvailable?: boolean;
    aiUpdated?: { destinations: number; places: number };
    gathered: { curated: { destinations: PackDraftDestination[]; activities: PackDraftPlace[] }; report: PackDraftReportLine[] } | null;
    pack: { destinations: Destination[]; places: Place[]; seasons: Season[]; climate: string[] } | null;
    check: { ok: boolean; errors: string[]; warnings: string[]; counts: Record<string, number> | null; droppedImages: string[] } | null;
}
export interface PackPublishResult { success: true; packId: string; version: string; counts: Record<string, number>; warnings: string[] }
export interface WikidataSearchResult { qid: string; label: string; description: string | null }
