// Trip Studio Phase 5 (Tier-2 pure parsers & grounded AI payload/response checks).
const { test, describe } = require('node:test');
const assert = require('node:assert/strict');

describe('tier2Core parsers and request builders', async () => {
    const t2 = await import('../tripStudio/tier2Core.mjs');

    test('geoapifyRequest and readGeoapifyPlaces sanitize text, map categories/wheelchair, and filter unsafe URLs', () => {
        const req = t2.geoapifyRequest({ lat: 43.32, lon: -1.98, key: 'gk' });
        assert.match(req.url, /api\.geoapify\.com\/v2\/places/);
        assert.match(req.url, /apiKey=gk/);
        const places = t2.readGeoapifyPlaces({
            features: [
                {
                    properties: {
                        name: 'Old Quarter Cafe <script>',
                        lat: 43.321,
                        lon: -1.982,
                        categories: ['catering.restaurant'],
                        opening_hours: 'Mo-Su 09:00-22:00',
                        website: 'https://cafe.example.org/',
                        address_line2: 'Calle Mayor 4',
                        facilities: { wheelchair: true },
                    },
                },
                {
                    properties: {
                        name: 'Old Quarter Cafe <script>',
                        lat: 43.321,
                        lon: -1.982,
                        categories: ['catering.restaurant'],
                    },
                },
                {
                    properties: {
                        name: 'City Point',
                        lat: 43.33,
                        lon: -1.97,
                        categories: ['tourism.sights'],
                        website: 'javascript:alert(1)',
                    },
                },
            ],
        });
        assert.equal(places.length, 2);
        assert.equal(places[0].name, 'Old Quarter Cafe script');
        assert.equal(places[0].type, 'eat');
        assert.equal(places[0].wheelchair, 'yes');
        assert.equal(places[0].website || places[0].url, 'https://cafe.example.org/');
        assert.equal(places[0].placeSource, 'geoapify');
        assert.equal(places[1].url, null);
    });

    test('ticketmasterRequest and readTicketmasterEvents deduplicate and validate dates/links', () => {
        const req = t2.ticketmasterRequest({ lat: 35.68, lon: 139.76, startDate: '2026-10-01', endDate: '2026-10-07', key: 'tmk' });
        assert.match(req.url, /app\.ticketmaster\.com\/discovery\/v2\/events\.json/);
        assert.match(req.url, /apikey=tmk/);
        const events = t2.readTicketmasterEvents({
            _embedded: {
                events: [
                    {
                        id: 'ev1',
                        name: 'Autumn Symphony',
                        dates: { start: { localDate: '2026-10-03', localTime: '19:30:00' } },
                        classifications: [{ segment: { name: 'Music' }, genre: { name: 'Classical' } }],
                        _embedded: { venues: [{ name: 'City Hall' }] },
                        url: 'https://tickets.example.org/ev1',
                    },
                    {
                        id: 'ev1-dup',
                        name: 'Autumn Symphony',
                        dates: { start: { localDate: '2026-10-03', localTime: '20:00:00' } },
                    },
                    {
                        id: 'ev2-bad-date',
                        name: 'Bad Event',
                        dates: { start: { localDate: 'soon' } },
                    },
                ],
            },
        });
        assert.deepEqual(events, [{
            id: 'ev1',
            name: 'Autumn Symphony',
            date: '2026-10-03',
            time: '19:30',
            venue: 'City Hall',
            category: 'Classical',
            url: 'https://tickets.example.org/ev1',
        }]);
    });

    test('buildGeminiEnrichPayload skips manually edited summaries and parseGeminiEnrichResponse guards IDs and markup', () => {
        const curated = {
            destinations: [
                { id: 'd1', name: 'Harbour', countryCode: 'ZZ', tags: ['iconic'], summary: 'Short note.' },
                { id: 'd2', name: 'Valley', countryCode: 'ZZ', tags: ['nature'], summary: 'Already edited.' },
            ],
            activities: [
                { id: 'p1', dest: 'd1', name: 'Museum', cats: ['museums-art'], priority: 'iconic', summary: 'Rule note', summaryBy: 'rule' },
                { id: 'p2', dest: 'd1', name: 'Park', cats: ['parks-gardens'], priority: 'standard', summary: 'Edited park' },
            ],
        };
        const payload = t2.buildGeminiEnrichPayload(curated, {
            destinations: { d2: { summary: 'Custom admin summary' } },
            places: { p2: { summary: 'Custom admin place summary' } },
        });
        assert.deepEqual(payload.destinations.map(d => d.id), ['d1']);
        assert.deepEqual(payload.places.map(p => p.id), ['p1']);

        const parsed = t2.parseGeminiEnrichResponse(
            '```json\n{"destinations":{"d1":{"summary":"Harbour is a scenic coastal hub anchored by historic sites."},"d99":{"summary":"Invented destination."}},"places":{"p1":{"summary":"<b>Harbour Museum</b> showcases coastal maritime heritage."}}}\n```',
            ['d1'],
            ['p1'],
        );
        assert.equal(parsed.destinations.d1.summary, 'Harbour is a scenic coastal hub anchored by historic sites.');
        assert.equal(parsed.destinations.d99, undefined);
        assert.equal(parsed.places.p1.summary, 'b Harbour Museum /b showcases coastal maritime heritage.');
    });
});
