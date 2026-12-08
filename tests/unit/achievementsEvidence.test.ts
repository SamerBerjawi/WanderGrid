// WG-24 (D-33): stamps from confirmed visits, travelling together and recorded workouts. All records are made up.
import { describe, expect, it } from 'vitest';
import type { SportActivitySummary, Trip } from '../../types';
import { buildEvidenceStamps, buildStamps, heritageToCheck } from '../../utils/achievements';

const TODAY = '2026-11-20';
const place = (id: string, over: Record<string, unknown> = {}) => ({ id, name: id, lat: 0, lon: 0, ...over });
const visit = (id: string, placeId: string, date: string, outcome: 'visited' | 'skipped' | 'canceled' = 'visited') => ({ id, placeId, date, outcome });
const trip = (id: string, over: Partial<Trip> = {}): Trip => ({ id, name: id, location: '', startDate: '2026-03-01', endDate: '2026-03-04', status: 'Past', participants: ['me'], ...over } as Trip);
const act = (id: string, sport: string, distanceM: number, elevationGainM: number, ownerId = 'me'): SportActivitySummary => ({ id, sport, startTime: '2026-03-02T08:00:00Z', distanceM, elevationGainM, ownerId, hasTrack: false, cellCount: 0 });
const of = (stamps: ReturnType<typeof buildEvidenceStamps>, id: string) => stamps.find(s => s.id === id);
const input = (over: Partial<Parameters<typeof buildEvidenceStamps>[0]> = {}) => ({ today: TODAY, memberId: 'me', visits: [], places: [], trips: [], activities: null, ...over }) as Parameters<typeof buildEvidenceStamps>[0];

describe('stamps from confirmed visits', () => {
    const places = [place('p-a', { category: 'nature' }), place('p-b'), place('p-old', { mergedInto: 'p-a' }), place('p-c', { category: 'nature' })] as any;
    const visits = [
        visit('v1', 'p-a', '2026-03-02'),
        visit('v2', 'p-old', '2026-05-09'), // merged into p-a: the same place, another day
        visit('v3', 'p-b', '2026-03-02'),
        visit('v4', 'p-b', '2026-03-02'), // same day again: not a return
        visit('v5', 'p-c', '2026-03-03', 'skipped'),
        visit('v6', 'p-c', '2027-01-01'), // future
    ] as any;
    const stamps = buildEvidenceStamps(input({ visits, places }));
    it('counts places went to once each, merges resolved, skipped and future visits left out', () => {
        expect(of(stamps, 'places')!.value).toBe(2);
        expect(of(stamps, 'nature')!.value).toBe(1);
        expect(of(stamps, 'nature')!.level).toBe(1);
        expect(of(stamps, 'repeat')!.value).toBe(1);
        expect(of(stamps, 'places')!.basis).toBe('visits you confirmed');
    });
    it('recomputes from the records: deleting a visit lowers the count', () => {
        const fewer = buildEvidenceStamps(input({ visits: visits.filter((v: any) => v.id !== 'v2'), places }));
        expect(of(fewer, 'repeat')!.value).toBe(0);
        expect(buildEvidenceStamps(input({ visits, places }))).toEqual(stamps);
    });
});

describe('travelling together', () => {
    it('counts past trips that name the member and another traveller or a travelling companion', () => {
        const trips = [
            trip('t-pair', { participants: ['me', 'pal'] }),
            trip('t-solo'),
            trip('t-kids', { companions: [{ id: 'c1', name: 'Kid', role: 'Child' } as any] }),
            trip('t-payer', { companions: [{ id: 'c2', name: 'Employer', role: 'Other', isPayerOnly: true } as any] }),
            trip('t-not-me', { participants: ['pal', 'other'] }),
            trip('t-unknown', { participants: [] }),
            trip('t-future', { participants: ['me', 'pal'], startDate: '2027-02-01', endDate: '2027-02-03', status: 'Upcoming' }),
            trip('t-cancelled', { participants: ['me', 'pal'], status: 'Cancelled' }),
        ];
        expect(of(buildEvidenceStamps(input({ trips })), 'together')!.value).toBe(2);
        expect(of(buildEvidenceStamps(input({ trips, memberId: 'pal' })), 'together')!.value).toBe(2);
    });
});

describe('stamps from workouts', () => {
    it('only when Moves is on; only the member\'s own workouts', () => {
        expect(of(buildEvidenceStamps(input()), 'hiking')).toBeUndefined();
        const acts = [act('a1', 'Hike', 30_000, 900), act('a2', 'Walk', 25_400, 120), act('a3', 'Run', 10_000, 100), act('a4', 'Hike', 99_000, 5000, 'pal')];
        const stamps = buildEvidenceStamps(input({ activities: acts }));
        expect(of(stamps, 'hiking')).toMatchObject({ value: 55, level: 1, next: 200 });
        expect(of(stamps, 'climb')).toMatchObject({ value: 1120, level: 1, next: 8849 });
    });
});

describe('existing stamps', () => {
    it('are unchanged and keep their ids', () => {
        const ids = buildStamps({ today: TODAY, countries: [], continentOf: () => undefined, trips: [], legs: [], flights: [] }).map(s => s.id);
        expect(ids).toEqual(['continents', 'countries', 'trips', 'nights', 'streak', 'distance', 'longest', 'aircraft', 'airlines', 'hubs', 'rail', 'sea', 'equator', 'polar']);
        const newIds = buildEvidenceStamps(input({ activities: [] })).map(s => s.id);
        expect(newIds.filter(id => ids.includes(id))).toEqual([]);
    });
});

describe('heritage stamps (WG-30)', () => {
    const d = (qid: string, label: string) => ({ qid, label, worldHeritage: qid === 'Q9259', source: 'wikidata', read: '2026-11-01' });
    const wd = (q: string) => [{ provider: 'wikidata', externalId: q }];
    const places = [
        place('p-castle', { refs: wd('Q99100001'), designations: [d('Q99199001', 'Made-up monument'), d('Q9259', 'World Heritage Site')], designationsRead: '2026-11-01' }),
        place('p-church', { refs: wd('Q99100002'), designations: [d('Q99199001', 'Made-up monument')], designationsRead: '2026-11-01' }),
        place('p-mill', { refs: wd('Q99100003') }),
        place('p-hut', { refs: wd('Q99100004'), designationsRead: '2026-09-01' }),
        place('p-cafe'),
        place('p-gate', { refs: wd('Q99100005'), designations: [d('Q9259', 'World Heritage Site')], designationsRead: '2026-11-01' }),
    ] as any;
    const visits = [visit('v1', 'p-castle', '2026-03-02'), visit('v2', 'p-church', '2026-03-02'), visit('v3', 'p-mill', '2026-03-03'), visit('v4', 'p-hut', '2026-03-03'), visit('v5', 'p-cafe', '2026-03-03'), visit('v6', 'p-gate', '2026-03-04', 'skipped')] as any;
    it('count only designations Wikidata gave, at places the member went to', () => {
        const stamps = buildEvidenceStamps(input({ visits, places }));
        expect(of(stamps, 'heritage')!.value).toBe(2);
        expect(of(stamps, 'world-heritage')!.value).toBe(1);
        expect(of(stamps, 'world-heritage')!.basis).toMatch(/World Heritage/);
    });
    it('lists the places to check: went to, with a Wikidata id, never read or read over 30 days ago', () => {
        expect(heritageToCheck(visits, places, TODAY).sort()).toEqual(['p-hut', 'p-mill']);
    });
});
