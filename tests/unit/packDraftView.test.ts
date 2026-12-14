import { describe, expect, it } from 'vitest';
import { leftOut, removeAdded, reviewCounts, reviewModel, ruleText, seasonId, setEdit } from '../../utils/packDraftView';
import { countryOptions, mainZone, validZone, zonesOf } from '../../utils/countryZones';
import { editsProblem } from '../../backend_files/tripStudio/packDraftCore.mjs';
import type { DraftEdits, PackDraftDetail } from '../../types/tripStudio';

// The pack builder's review screen (WG-29): a made-up country, no real places.
const draft = {
    gathered: {
        curated: {
            destinations: [
                { id: 'harbour-town', qid: 'Q990010', name: 'Harbour Town', summary: 'Port town', kind: 'base', countryCode: 'ZZ', timezone: 'Europe/Brussels', nights: [1, 2, 3], tags: ['museum'], dayTripFrom: [], rules: { nights: 'nights:places-per-night-4', pick: 'dest:voyage-cities' } },
                { id: 'hill-village', qid: 'Q990011', name: 'Hill Village', summary: 'A destination with 2 sights picked by the pack rules.', summaryBy: 'rule', kind: 'daytrip', countryCode: 'ZZ', timezone: 'Europe/Brussels', nights: [0, 0, 1], tags: [], dayTripFrom: ['harbour-town'], rules: { nights: 'nights:day-trip' } },
            ],
            activities: [
                { id: 'harbour-museum', qid: 'Q991001', dest: 'harbour-town', name: 'Harbour Museum', summary: 'Museum', cats: ['museum'], dur: [60, 90, 150], setting: 'indoor', priority: 'iconic', score: 71, rules: { duration: 'duration:museum', priority: 'priority:top-2-well-known' } },
                { id: 'old-mill', qid: 'Q991002', dest: 'hill-village', name: 'Old Mill', summary: 'Mill', cats: ['heritage'], dur: [30, 45, 60], setting: 'outdoor', priority: 'standard' },
            ],
        },
        report: [
            { rule: 'place:too-far', qid: 'Q991009', dest: 'Q990010', kept: false },
            { rule: 'place:little-known', qid: 'Q991010', dest: 'Q990010', kept: false },
            { rule: 'place:little-known', qid: 'Q991011', dest: 'Q990010', kept: false },
            { rule: 'dest:voyage-cities', qid: 'Q990010', title: 'Harbour Town', kept: true },
        ],
    },
} as unknown as PackDraftDetail;

describe('pack builder review', () => {
    it('shows what the rules picked, with the edits on top and placeholder summaries flagged', () => {
        const edits: DraftEdits = { destinations: { 'hill-village': { summary: 'Windmills on a hill.' } }, places: { 'harbour-museum': { dur: [60, 120, 180] } } };
        const m = reviewModel(draft, edits);
        expect(m.map(d => d.name)).toEqual(['Harbour Town', 'Hill Village']);
        expect(m[1].summary).toBe('Windmills on a hill.');
        expect(m[1].summaryByRule).toBe(false);
        expect(reviewModel(draft, {})[1].summaryByRule).toBe(true);
        expect(m[0].places[0].dur).toEqual([60, 120, 180]);
        expect(m[0].places[0].edited).toBe(true);
        expect(m[0].places[0].score).toBe(71);
    });

    it('keeps only real changes in the edits: back to the rules value or empty removes the field and the entry', () => {
        let e = setEdit({}, 'places', 'harbour-museum', 'name', 'Maritime Museum', 'Harbour Museum');
        expect(e).toEqual({ places: { 'harbour-museum': { name: 'Maritime Museum' } } });
        e = setEdit(e, 'places', 'harbour-museum', 'dur', [60, 90, 150], [60, 90, 150]);
        expect(e.places?.['harbour-museum']).toEqual({ name: 'Maritime Museum' });
        e = setEdit(e, 'places', 'harbour-museum', 'name', 'Harbour Museum', 'Harbour Museum');
        expect(e).toEqual({});
        e = setEdit({}, 'destinations', 'hill-village', 'off', true, false);
        expect(e).toEqual({ destinations: { 'hill-village': { off: true } } });
        expect(setEdit(e, 'destinations', 'hill-village', 'off', false, false)).toEqual({});
        expect(editsProblem(setEdit({}, 'places', 'old-mill', 'priority', 'highlight', 'standard'))).toBeNull();
    });

    it('lists added places under their destination and removes them with their edits', () => {
        const edits: DraftEdits = {
            added: [{ id: 'sea-fort-q991020', qid: 'Q991020', dest: 'harbour-town', entry: { name: 'Sea Fort', summary: 'Fort', cats: ['heritage'], dur: [30, 60, 120], priority: 'standard', rules: { pick: 'place:added-by-admin' } } }],
            places: { 'sea-fort-q991020': { off: true } },
        };
        const m = reviewModel(draft, edits);
        const fort = m[0].places.find(p => p.qid === 'Q991020');
        expect(fort?.added).toBe(true);
        expect(fort?.off).toBe(true);
        expect(reviewCounts(m)).toEqual({ destinations: 2, places: 2 });
        expect(removeAdded(edits, 'sea-fort-q991020')).toEqual({ added: [], places: {} });
    });

    it('counts what will be published: a switched-off destination takes its places with it', () => {
        const m = reviewModel(draft, { destinations: { 'hill-village': { off: true } } });
        expect(reviewCounts(m)).toEqual({ destinations: 1, places: 1 });
    });

    it('groups what was left out by reason, in words, smallest group first', () => {
        const groups = leftOut(draft.gathered!.report);
        expect(groups.map(g => [g.rule, g.lines.length])).toEqual([['place:too-far', 1], ['place:little-known', 2]]);
        expect(groups[0].text).toBe('Outside the discovery radius from the destination');
        expect(ruleText('place:osm-trail')).toBe('Marked hiking trail on OpenStreetMap');
        expect(ruleText('place:osm-nature')).toBe('Nature reserve, park, waterfall or peak on OpenStreetMap');
        expect(ruleText('duration:trail-naismith')).toBe('Estimated from trail distance and ascent (Naismith rule)');
        expect(ruleText('duration:short-walk')).toBe('Usual time for a short walk');
        expect(ruleText('something:new')).toBe('something:new');
    });

    it('makes season ids the edits validator accepts, unique in the draft', () => {
        expect(seasonId('Fête des Lumières!', [])).toBe('admin-fete-des-lumieres');
        expect(seasonId('Fête des Lumières', ['admin-fete-des-lumieres'])).toBe('admin-fete-des-lumieres-2');
        const s = { id: seasonId('Blossom', []), kind: 'phenology' as const, label: 'Blossom', dest: ['harbour-town'], start: '03-25', end: '04-10', sourceName: 'Town office', sourceUrl: 'https://example.org/blossom' };
        expect(editsProblem({ seasons: [s] })).toBeNull();
        expect(editsProblem({ seasons: [{ ...s, sourceUrl: '' }] })).toMatch(/source/);
    });
});

describe('countries and zones for a build', () => {
    it('names countries and starts from the main zone', () => {
        expect(countryOptions().find(c => c.code === 'JP')?.name).toBe('Japan');
        expect(countryOptions().some(c => c.code === 'UK' || c.code === 'EU')).toBe(false);
        expect(mainZone('LB')).toBe('Asia/Beirut');
        expect(mainZone('ES')).toBe('Europe/Madrid');
        expect(validZone('Europe/Brussels')).toBe(true);
        expect(validZone('Mars/Olympus')).toBe(false);
        expect(Array.isArray(zonesOf('ZZ'))).toBe(true);
    });
});
