// Travel journal core (WG-18): validation, ordering, grouping and the Markdown export.
const { test } = require('node:test');
const assert = require('node:assert/strict');

const load = () => import('../journal/journalCore.mjs');
const entry = (over = {}) => ({ id: 'journal-aaaaaaaa-0001', tripId: 'trip-1', date: '2027-05-07', title: 'Harbour day', body: 'Made-up text.', ...over });

test('validation', async () => {
    const c = await load();
    assert.equal(c.journalProblem(entry()), null);
    assert.match(c.journalProblem(entry({ id: 'x' })), /journal-/);
    assert.match(c.journalProblem(entry({ tripId: '' })), /tripId/);
    assert.match(c.journalProblem(entry({ date: '2027-5-7' })), /YYYY-MM-DD/);
    assert.match(c.journalProblem(entry({ title: '', body: ' ', highlights: [] })), /needs a title/);
    assert.equal(c.journalProblem(entry({ title: '', body: '', highlights: ['Sunset'] })), null);
    assert.match(c.journalProblem(entry({ mood: 'ecstatic' })), /mood/);
    assert.match(c.journalProblem(entry({ highlights: ['a', 'b', 'c', 'd', 'e', 'f'] })), /highlights/);
    assert.match(c.journalProblem(entry({ placeIds: ['not-a-place'] })), /placeIds/);
    assert.match(c.journalProblem(entry({ visitIds: ['visit-x'] })), /visitIds/);
    assert.match(c.journalProblem(entry({ media: [{ kind: 'photo' }] })), /media/);
    assert.equal(c.journalProblem(entry({ media: [{ kind: 'photo', ref: 'attachment-123', caption: 'Quay' }] })), null);
    assert.match(c.journalProblem(entry({ body: 'x'.repeat(20001) })), /body/);
    assert.match(c.journalProblem(JSON.parse('{"id":"journal-aaaaaaaa-0001","tripId":"t","date":"2027-05-07","title":"x","__proto__":{"a":1}}')), /__proto__/);
});

test('ordering, grouping and Markdown export', async () => {
    const c = await load();
    const list = [
        entry({ id: 'journal-aaaaaaaa-0003', date: '2027-05-08', title: 'Second day', createdAt: '2027-05-08T20:00:00Z' }),
        entry({ id: 'journal-aaaaaaaa-0002', date: '2027-05-07', title: 'Evening *walk*', mood: 'great', highlights: ['Fish [grill]'], placeIds: ['place-aaaaaaaa-0001', 'place-unknown-0001'], createdAt: '2027-05-07T21:00:00Z' }),
        entry({ id: 'journal-aaaaaaaa-0001', date: '2027-05-07', title: 'Morning', createdAt: '2027-05-07T08:00:00Z', media: [{ kind: 'photo', ref: 'attachment-9' }] }),
    ];
    assert.deepEqual(c.sortEntries(list).map(e => e.id), ['journal-aaaaaaaa-0001', 'journal-aaaaaaaa-0002', 'journal-aaaaaaaa-0003']);
    assert.deepEqual(c.entriesByDay(list).map(d => [d.date, d.entries.length]), [['2027-05-07', 2], ['2027-05-08', 1]]);
    const md = c.journalMarkdown('Made-up Porto', list, { placeName: id => (id === 'place-aaaaaaaa-0001' ? 'Made-up Quay' : null), dayLabel: d => `Day ${d}` });
    assert.match(md, /^# Made-up Porto: journal\n/);
    assert.match(md, /## Day 2027-05-07\n\n### Morning\n/);
    assert.match(md, /### Evening \\\*walk\\\*\n\nMood: Great\n\nHighlights:\n- Fish \\\[grill\\\]\n/);
    assert.match(md, /Places: Made-up Quay\n/);
    assert.doesNotMatch(md, /unknown/);
    assert.match(md, /Media:\n- photo: attachment-9\n/);
    assert.ok(md.indexOf('Second day') > md.indexOf('Evening'));
});
