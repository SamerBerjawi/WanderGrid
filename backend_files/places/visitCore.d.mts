export declare const VISIT_ID: RegExp;
export type VisitOutcome = 'visited' | 'skipped' | 'canceled';
export type VisitPrecision = 'day' | 'month' | 'year';
export type VisitSource = 'manual' | 'trip';
export type VisitItemKind = 'activity' | 'stop' | 'stay';
export declare const VISIT_OUTCOMES: readonly VisitOutcome[];
export declare const VISIT_PRECISIONS: readonly VisitPrecision[];
export declare const VISIT_SOURCES: readonly VisitSource[];
export declare const VISIT_ITEM_KINDS: readonly VisitItemKind[];

/** Something the member did (or chose not to do) at a place: owner-only. */
export interface VisitRecord {
    id: string;
    placeId: string;
    ownerId?: string;
    outcome: VisitOutcome;
    /** YYYY-MM-DD, YYYY-MM or YYYY, by precision; the place's local date. */
    date: string;
    precision?: VisitPrecision;
    time?: string | null;
    timezone?: string | null;
    tripId?: string | null;
    itemId?: string | null;
    itemKind?: VisitItemKind | null;
    rating?: number | null;
    note?: string | null;
    source?: VisitSource;
    version?: number;
    updatedAt?: string;
}

/** A trip item linked to a place that the member takes part in. */
export interface LinkedTripItem {
    tripId: string;
    tripName: string;
    itemId: string;
    kind: VisitItemKind;
    placeId: string;
    name: string;
    date: string;
    endDate: string;
    time: string | null;
}

export interface VisitSummary { visited: number; skipped: number; canceled: number; last: VisitRecord | null; bestRating: number | null; months: Set<number> }

export declare const visitProblem: (r: unknown) => string | null;
export declare const tripItemKey: (v: { tripId?: string | null; itemId?: string | null } | null | undefined) => string | null;
export declare const sortVisits: <T extends VisitRecord>(visits: T[]) => T[];
export declare const visitYear: (v: VisitRecord | null | undefined) => number | null;
export declare const visitMonth: (v: VisitRecord | null | undefined) => number | null;
export declare const linkedTripItems: (trips: unknown[], memberId: string | null | undefined, resolve?: (id: string) => string) => LinkedTripItem[];
export declare const visitStatus: (items: LinkedTripItem[], visits: VisitRecord[], today: string) => { planned: LinkedTripItem[]; prompts: LinkedTripItem[] };
export declare const visitFromPrompt: (item: LinkedTripItem, outcome: VisitOutcome, extra?: { id?: string; rating?: number | null; note?: string | null; timezone?: string | null }) => VisitRecord;
export declare const visitSummary: (visits: VisitRecord[], resolve?: (id: string) => string) => Map<string, VisitSummary>;
