export type Mood = 'great' | 'good' | 'okay' | 'tired' | 'rough';
export interface JournalMedia { kind: 'photo' | 'video' | 'file'; ref: string; caption?: string | null }
/** One member's entry for one trip day: owner-only. */
export interface JournalEntry {
    id: string;
    tripId: string;
    ownerId?: string;
    /** The trip-local day, YYYY-MM-DD. */
    date: string;
    timezone?: string | null;
    title?: string | null;
    body?: string | null;
    mood?: Mood | null;
    highlights?: string[];
    placeIds?: string[];
    visitIds?: string[];
    itemIds?: string[];
    media?: JournalMedia[];
    createdAt?: string;
    updatedAt?: string;
    version?: number;
}
export declare const JOURNAL_ID: RegExp;
export declare const MOODS: readonly Mood[];
export declare const MOOD_TEXT: Readonly<Record<Mood, string>>;
export declare const MEDIA_KINDS: readonly string[];
export declare const JOURNAL_LIMITS: Readonly<{ title: number; body: number; highlights: number; highlight: number; links: number; media: number; ref: number; caption: number }>;
export declare const journalProblem: (r: unknown) => string | null;
export declare const sortEntries: <T extends JournalEntry>(entries: T[]) => T[];
export declare const entriesByDay: <T extends JournalEntry>(entries: T[]) => Array<{ date: string; entries: T[] }>;
export declare const journalMarkdown: (tripName: string, entries: JournalEntry[], options?: { placeName?: (id: string) => string | null | undefined; dayLabel?: (date: string) => string }) => string;
