/**
 * The pack builder's review screen (WG-29, D-34) as plain data: what the rules picked with the admin's edits on top,
 * what each rule means in words, and what was left out and why. Edits only ever hold what differs from the rules, so
 * a rebuild keeps them and "back to the rules' value" is just removing the field.
 */
import type {
    DraftEdits, DestinationEdit, PlaceEdit, PackDraftDetail, PackDraftDestination, PackDraftPlace, PackDraftReportLine,
} from '../types/tripStudio';

export type Triple = [number, number, number];

/** Words for the rule ids the rules core writes (backend_files/tripStudio/packRulesCore.mjs; TRIP_STUDIO.md section 13). */
export const RULE_TEXT: Record<string, string> = {
    'dest:voyage-cities': 'Listed under Cities on Wikivoyage',
    'dest:voyage-other': 'Listed under Other destinations on Wikivoyage',
    'dest:population': 'One of the most populous towns (no Wikivoyage list)',
    'dest:unresolved': 'Not found on Wikidata',
    'dest:outside-pack': 'In a country outside this pack',
    'dest:no-coordinates': 'Wikidata has no coordinates for it',
    'dest:limit': 'Over the limit of 12 destinations',
    'dest:no-places': 'No place near it passed the rules',
    'place:voyage-listing': 'Listed on Wikivoyage',
    'place:voyage-unlinked': 'Listed on Wikivoyage (with coordinates)',
    'place:osm-trail': 'Marked hiking trail on OpenStreetMap',
    'place:osm-nature': 'Nature reserve, park, waterfall or peak on OpenStreetMap',
    'place:unesco': 'UNESCO World Heritage Site nearby',
    'place:wikidata-nearby': 'Near the destination on Wikidata and well known',
    'place:added-by-admin': 'Added by an admin',
    'place:class-unknown': 'Not a kind of place the rules know',
    'place:too-far': 'Outside the discovery radius from the destination',
    'place:little-known': 'Fewer than 2 Wikipedia articles and not listed on Wikivoyage',
    'place:limit': 'Over the limit of 10 places per destination',
    'nights:places-per-night-4': 'One night per four places to see, 1 to 4',
    'nights:day-trip': 'A day trip from a nearby base',
    'priority:top-2-well-known': 'Top 2 here and in 20+ Wikipedias',
    'priority:top-6': 'In the top 6 here',
    'priority:heritage-few-links': 'Heritage site with few Wikipedia articles',
    'priority:rest': 'The rest',
    'priority:added': 'Added by an admin',
    'duration:default': 'Default visit length',
    'duration:trail-naismith': 'Estimated from trail distance and ascent (Naismith rule)',
};

export const ruleText = (id: string | undefined): string => {
    if (!id) return '';
    if (RULE_TEXT[id]) return RULE_TEXT[id];
    if (id.startsWith('duration:')) return `Usual time for a ${id.slice(9).replace(/-/g, ' ')}`;
    return id;
};

export const STEP_TEXT: Record<string, string> = {
    countries: 'Reading the countries',
    destinations: 'Reading Wikivoyage',
    places: 'Finding places',
    facts: 'Reading Wikidata',
    hours: 'Reading opening hours (OpenStreetMap)',
    enrich: 'Reading summaries (Wikipedia)',
    images: 'Reading image credits (Commons)',
    holidays: 'Reading holidays and trends',
    climate: 'Reading climate (Open-Meteo)',
};

export interface ReviewPlace {
    id: string; qid: string | null; dest: string; name: string; summary: string; summaryByRule: boolean;
    dur: Triple; priority: string; gemReason: string; off: boolean; added: boolean; edited: boolean;
    rules: Record<string, string>; score: number | null;
}
export interface ReviewDestination {
    id: string; qid: string; name: string; summary: string; summaryByRule: boolean; nights: Triple; kind: string;
    countryCode: string; off: boolean; edited: boolean; rules: Record<string, string>; places: ReviewPlace[];
}

const placeView = (p: PackDraftPlace, e: PlaceEdit | undefined, added: boolean): ReviewPlace => ({
    id: p.id, qid: p.qid, dest: p.dest, name: e?.name ?? p.name, summary: e?.summary ?? p.summary,
    summaryByRule: e?.summary === undefined && p.summaryBy === 'rule',
    dur: (e?.dur ?? p.dur) as Triple, priority: e?.priority ?? p.priority, gemReason: e?.gemReason ?? p.gemReason ?? '',
    off: !!e?.off, added, edited: !!e && Object.keys(e).length > 0, rules: p.rules || {}, score: typeof p.score === 'number' ? p.score : null,
});

/** Destinations with their places, as the admin sees them now (rules + edits). */
export const reviewModel = (draft: Pick<PackDraftDetail, 'gathered'>, edits: DraftEdits): ReviewDestination[] => {
    if (!draft.gathered) return [];
    const { destinations, activities } = draft.gathered.curated;
    return destinations.map((d: PackDraftDestination) => {
        const e = edits.destinations?.[d.id];
        const places = activities.filter(a => a.dest === d.id).map(a => placeView(a, edits.places?.[a.id], false));
        for (const a of edits.added || []) {
            if (a.dest !== d.id) continue;
            const entry = a.entry as Partial<PackDraftPlace>;
            places.push(placeView({ ...(entry as PackDraftPlace), id: a.id, qid: a.qid, dest: a.dest }, edits.places?.[a.id], true));
        }
        return {
            id: d.id, qid: d.qid, name: e?.name ?? d.name, summary: e?.summary ?? d.summary,
            summaryByRule: e?.summary === undefined && d.summaryBy === 'rule',
            nights: (e?.nights ?? d.nights) as Triple, kind: d.kind, countryCode: d.countryCode,
            off: !!e?.off, edited: !!e && Object.keys(e).length > 0, rules: d.rules || {}, places,
        };
    });
};

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Sets one field of a destination or place edit. A value equal to the rules' value (`original`) removes the field, and
 * an edit left empty is removed, so the saved edits stay the admin's own changes only.
 */
export function setEdit<T extends DestinationEdit | PlaceEdit>(
    edits: DraftEdits, table: 'destinations' | 'places', id: string, field: keyof T, value: unknown, original: unknown,
): DraftEdits {
    const tableEdits = { ...((edits[table] || {}) as Record<string, T>) };
    const entry: Record<string, unknown> = { ...(tableEdits[id] || {}) };
    const empty = value === undefined || value === '' || (field === 'off' && value === false);
    if (empty || same(value, original)) delete entry[field as string];
    else entry[field as string] = value;
    if (Object.keys(entry).length) tableEdits[id] = entry as T;
    else delete tableEdits[id];
    const next: DraftEdits = { ...edits, [table]: tableEdits };
    if (!Object.keys(tableEdits).length) delete next[table];
    return next;
}

/** Removes a place the admin added (and any edit on it). */
export const removeAdded = (edits: DraftEdits, id: string): DraftEdits => {
    const next: DraftEdits = { ...edits, added: (edits.added || []).filter(a => a.id !== id) };
    if (edits.places?.[id]) {
        const places = { ...edits.places };
        delete places[id];
        next.places = places;
    }
    return next;
};

export interface LeftOutGroup { rule: string; text: string; lines: PackDraftReportLine[] }

/** What the rules left out, by reason, largest group last so the short, surprising reasons come first. */
export const leftOut = (report: PackDraftReportLine[] | undefined): LeftOutGroup[] => {
    const groups = new Map<string, PackDraftReportLine[]>();
    for (const line of report || []) {
        if (line.kept) continue;
        groups.set(line.rule, [...(groups.get(line.rule) || []), line]);
    }
    return [...groups.entries()]
        .map(([rule, lines]) => ({ rule, text: ruleText(rule), lines }))
        .sort((a, b) => a.lines.length - b.lines.length || (a.rule < b.rule ? -1 : 1));
};

/** How many of the destinations and places will be published. */
export const reviewCounts = (model: ReviewDestination[]) => {
    const on = model.filter(d => !d.off);
    return { destinations: on.length, places: on.reduce((n, d) => n + d.places.filter(p => !p.off).length, 0) };
};

export const wikidataUrl = (qid: string) => `https://www.wikidata.org/wiki/${encodeURIComponent(qid)}`;

/** A season id from its label, unique among the draft's seasons. */
export const seasonId = (label: string, taken: string[]): string => {
    const base = label.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'season';
    let id = `admin-${base}`;
    for (let i = 2; taken.includes(id); i++) id = `admin-${base}-${i}`;
    return id;
};
